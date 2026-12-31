import io
import json
import os
import sys
import tempfile
import unittest

sys.path[:0] = [sys.argv.pop(1)]

from dsh_exit_gateway import arp, dhcp, echo, rules, uplink
from dsh_exit_gateway.errors import GatewayFailure
from dsh_exit_gateway.gateway import Gateway, Paths
from dsh_exit_gateway.program import answer
from dsh_exit_gateway.request import Link, Relay, parse_links, parse_setup
from dsh_exit_gateway.system import Result

KEY = "dwdtCnMYpX08FsFyUbJmRd9ML4frwJkqsXf7pR25LCo="
PUBLIC = "hSDwCYkwp1R0i33ctD73Wg2/Og0mOBr066SpjqqbTmo="
RELAY_KEY = "3p7bfXt9wbTTW2HC7OQ1Nz+DQ8hbeGdNrfx+FG+IK08="
WAN = "10:66:6a:00:00:aa"
LAN1 = "10:66:6a:00:00:b1"
LAN2 = "10:66:6a:00:00:b2"
BOT = {"slot": 1, "nic_mac": LAN1, "bot_mac": "10:66:6a:00:00:01"}
OTHER = {"slot": 2, "nic_mac": LAN2, "bot_mac": "10:66:6a:00:00:02"}
RELAY = Relay("192.0.2.1", 51820, RELAY_KEY)
RULES = {"nftables": [{"metainfo": {"version": "1"}}, {"table": {"family": "inet", "name": "dsh_exit", "handle": 4}}]}


def listed_chain(hook):
    return {"chain": {"family": "inet", "table": "dsh_exit", "name": hook, "handle": 1, "type": "filter",
                      "hook": hook, "prio": 0, "policy": "drop"}}


def listed_rule(chain, key):
    match = {"match": {"op": "==", "left": {"meta": {"key": key}}, "right": "lo"}}
    return {"rule": {"family": "inet", "table": "dsh_exit", "chain": chain, "handle": 4,
                     "expr": [match, {"accept": None}]}}


LOCKED = {"nftables": [
    *RULES["nftables"],
    *(listed_chain(hook) for hook in ("input", "forward", "output")),
    listed_rule("input", "iif"),
    listed_rule("output", "oif"),
]}


def setup(**change):
    body = {
        "wan_mac": WAN,
        "tunnel": {
            "private_key": KEY,
            "address": "10.64.1.2",
            "relay": {"address": "192.0.2.1", "port": 51820, "public_key": RELAY_KEY},
        },
        "links": [BOT],
    }
    body.update(change)
    return body


def tunnel(**change):
    return {**setup()["tunnel"], **change}


class Clock:
    def __init__(self):
        self.at = 1000.0

    def now(self):
        return self.at

    def sleep(self, seconds):
        self.at += seconds


class Machine:
    def __init__(self):
        self.calls = []
        self.fails = {}
        self.links = {"enp5s0": WAN, "enp6s0": LAN1, "enp7s0": LAN2}
        self.tunnel = False
        self.rules = "none"
        self.uplink = True
        self.neighbours = {}
        self.dhcp = "inactive"
        self.dhcp_starts = True

    def macs(self):
        return {name: mac for name, mac in self.links.items()}

    def run(self, argv, stdin=b"", timeout=30.0):
        line = " ".join(argv)
        self.calls.append((line, stdin.decode()))
        for start, failure in self.fails.items():
            if line.startswith(start):
                return failure
        return Result(0, self.output(argv, line, stdin), "")

    def output(self, argv, line, stdin):
        if line.startswith("nft -j list ruleset"):
            return json.dumps(LOCKED if self.rules == "locked" else {**RULES, "loaded": self.rules})
        if argv[0] == "nft":
            self.rules = "locked" if argv[-1].endswith("locked.nft") else stdin.decode()
        if line.startswith("ip neighbour replace"):
            self.neighbours[argv[7]] = (argv[3], argv[5])
        if line.startswith("ip link set dev lan") and argv[-1] == "down":
            self.neighbours.pop(argv[4], None)
        if line == "ip -j -4 neighbour show nud permanent":
            return json.dumps([{"dst": ip, "lladdr": mac, "dev": nic} for nic, (ip, mac) in self.neighbours.items()])
        if line.startswith("systemctl restart"):
            self.dhcp = "active" if self.dhcp_starts else "failed"
        if line.startswith("systemctl stop"):
            self.dhcp = "inactive"
        if line.startswith("systemctl is-active"):
            return self.dhcp + "\n"
        if line == "ip link add wg0 type wireguard":
            self.tunnel = True
        if line == "ip link delete wg0":
            self.tunnel = False
        if line.startswith("ip link set dev ") and " name " in line:
            self.links[argv[-1]] = self.links.pop(argv[4])
        if line.startswith("ip -j route get"):
            return json.dumps([{"dst": "192.0.2.1", "dev": "wan0" if self.uplink else "wg0"}])
        if line == "ip -j -4 route show default":
            return json.dumps([{"dst": "default", "dev": "wg0"}])
        if line.startswith("ip -j -4 address show dev"):
            return json.dumps([{"addr_info": [{"local": "10.64.1.2"}]}])
        if line == "wg show interfaces":
            return "wg0\n" if self.tunnel else "\n"
        if line == "wg show wg0 public-key":
            return PUBLIC + "\n"
        if line == "wg show wg0 endpoints":
            return f"{RELAY_KEY}\t192.0.2.1:51820\n"
        if line == "wg show wg0 latest-handshakes":
            return f"{RELAY_KEY}\t980\n"
        return ""

    def lines(self):
        return [line for line, _ in self.calls]

    def at(self, start):
        return next(index for index, line in enumerate(self.lines()) if line.startswith(start))


class GatewayCase(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.machine = Machine()
        self.paths = Paths(
            run=os.path.join(directory.name, "run"),
            network=os.path.join(directory.name, "network"),
            locked="/opt/dsh-exit/nft/locked.nft",
            forward=os.path.join(directory.name, "ip_forward"),
        )
        self.gateway = Gateway(self.machine, self.paths, Clock(), self.machine.macs)

    def forwarding(self):
        with open(self.paths.forward) as file:
            return file.read().strip()

    def written(self):
        found = {}
        for top in (self.paths.run, self.paths.network):
            for directory, _, names in os.walk(top):
                for name in names:
                    with open(os.path.join(directory, name)) as file:
                        found[name] = file.read()
        return found

    def assert_locked(self):
        self.assertEqual(self.machine.rules, "locked")
        self.assertFalse(self.machine.tunnel)
        self.assertEqual(self.forwarding(), "0")
        self.assertEqual(self.gateway.status()["state"], "locked")

    def cut_off(self, start):
        original = self.machine.output

        def output(argv, line, stdin):
            if line.startswith(start):
                self.gateway._close = lambda: None
                raise SystemExit(1)
            return original(argv, line, stdin)

        self.machine.output = output
        with self.assertRaises(SystemExit):
            self.gateway.apply(parse_setup(setup()))
        self.machine.output = original


class ApplyTest(GatewayCase):
    def test_opens_the_exit(self):
        status = self.gateway.apply(parse_setup(setup()))
        self.assertEqual(status["state"], "open")
        self.assertEqual(status["public_key"], PUBLIC)
        self.assertEqual(status["relay"], {"address": "192.0.2.1", "port": 51820, "public_key": RELAY_KEY})
        self.assertEqual(status["address"], "10.64.1.2")
        self.assertEqual(status["links"], [BOT])
        self.assertEqual(status["handshake_age_s"], 20)
        self.assertEqual(status["default_route"], "tunnel")
        self.assertEqual(self.forwarding(), "1")
        self.assertEqual(self.machine.links, {"wan0": WAN, "lan1": LAN1, "enp7s0": LAN2})

    def test_locks_first_and_brings_the_tunnel_up_after_its_rules(self):
        self.gateway.apply(parse_setup(setup()))
        self.assertIn("locked.nft", self.machine.lines()[0])
        opened = self.machine.at("nft -f -")
        for step in ("ip link add wg0", "wg set wg0", "systemctl restart"):
            self.assertLess(self.machine.at(step), opened)
        for step in ("ip link set dev wg0", "ip route replace default"):
            self.assertGreater(self.machine.at(step), opened)

    def test_forwards_nothing_until_every_step_is_done(self):
        original = self.machine.output

        def output(argv, line, stdin):
            if line == "ip route replace default dev wg0":
                self.assertEqual(self.forwarding(), "0")
            return original(argv, line, stdin)

        self.machine.output = output
        self.gateway.apply(parse_setup(setup()))
        self.assertEqual(self.forwarding(), "1")

    def test_gives_the_key_only_to_wireguard_on_standard_input(self):
        self.gateway.apply(parse_setup(setup()))
        holders = [line for line, stdin in self.machine.calls if KEY in stdin]
        self.assertEqual(len(holders), 1)
        self.assertTrue(holders[0].startswith("wg set wg0 private-key /dev/stdin peer "))
        self.assertNotIn(KEY, "\n".join(self.machine.lines()))
        self.assertNotIn(KEY, json.dumps(self.written()))

    def test_locks_again_when_any_step_fails(self):
        steps = ("ip link set", "networkctl", "ip link add", "wg set", "ip address", "ip neighbour", "ip route replace",
                 "systemctl restart", "nft -f -")
        for step in steps:
            with self.subTest(step):
                self.setUp()
                self.machine.fails[step] = Result(1, "", f"bad key: {KEY}" if step == "wg set" else "refused")
                with self.assertRaises(GatewayFailure) as caught:
                    self.gateway.apply(parse_setup(setup()))
                self.assertNotIn(KEY, str(caught.exception))
                self.assert_locked()

    def test_locks_when_the_relay_is_not_behind_the_uplink(self):
        self.machine.uplink = False
        with self.assertRaises(GatewayFailure) as caught:
            self.gateway.apply(parse_setup(setup()))
        self.assertEqual(caught.exception.code, "no_uplink")
        self.assert_locked()

    def test_locks_when_a_nic_is_missing(self):
        del self.machine.links["enp6s0"]
        with self.assertRaises(GatewayFailure) as caught:
            self.gateway.apply(parse_setup(setup()))
        self.assertEqual(caught.exception.code, "no_nic")
        self.assert_locked()

    def test_fixes_the_mac_of_every_member_before_the_rules_open(self):
        self.gateway.apply(parse_setup(setup(links=[BOT, OTHER])))
        self.assertEqual(self.machine.neighbours, {
            "lan1": ("10.241.1.10", BOT["bot_mac"]),
            "lan2": ("10.241.2.10", OTHER["bot_mac"]),
        })
        for line in self.machine.lines():
            if line.startswith("ip neighbour replace"):
                self.assertTrue(line.endswith("nud permanent"))
        self.assertLess(self.machine.at("ip neighbour replace"), self.machine.at("nft -f -"))

    def test_locks_when_dhcp_does_not_run(self):
        self.machine.dhcp_starts = False
        with self.assertRaises(GatewayFailure) as caught:
            self.gateway.apply(parse_setup(setup()))
        self.assertEqual(caught.exception.code, "no_dhcp")
        self.assert_locked()

    def test_says_open_only_after_forwarding_is_on(self):
        seen = []
        forward = self.gateway._forward

        def watched(on):
            seen.append((on, os.path.exists(self.paths.state)))
            forward(on)

        self.gateway._forward = watched
        self.gateway.apply(parse_setup(setup()))
        self.assertEqual(seen[-1], (True, False))

    def test_locks_when_it_is_told_to_stop(self):
        original = self.machine.output

        def output(argv, line, stdin):
            if line.startswith("ip route replace"):
                raise SystemExit(1)
            return original(argv, line, stdin)

        self.machine.output = output
        with self.assertRaises(SystemExit):
            self.gateway.apply(parse_setup(setup()))
        self.assert_locked()

    def test_is_broken_not_open_when_it_was_killed(self):
        for step in ("ip link set dev wg0", "ip route replace"):
            with self.subTest(step):
                self.setUp()
                self.cut_off(step)
                self.assertEqual(self.gateway.status()["state"], "broken")

    def test_can_be_applied_again(self):
        self.gateway.apply(parse_setup(setup()))
        status = self.gateway.apply(parse_setup(setup(links=[BOT, OTHER])))
        self.assertEqual(status["links"], [BOT, OTHER])


class LinksTest(GatewayCase):
    def test_changes_the_bots_without_touching_the_tunnel(self):
        self.gateway.apply(parse_setup(setup()))
        self.machine.calls.clear()
        status = self.gateway.set_links(parse_links({"links": [OTHER]}))
        self.assertEqual(status["links"], [OTHER])
        self.assertFalse([line for line in self.machine.lines() if "wg0" in line and line.startswith(("ip link", "wg set"))])
        self.assertIn(OTHER["bot_mac"], self.machine.rules)
        self.assertNotIn(BOT["bot_mac"], self.machine.rules)

    def test_takes_down_the_nic_of_a_bot_that_left(self):
        self.gateway.apply(parse_setup(setup(links=[BOT, OTHER])))
        self.gateway.set_links(parse_links({"links": [OTHER]}))
        self.assertIn("ip link set dev lan1 down", self.machine.lines())
        self.assertEqual(list(self.machine.neighbours), ["lan2"])

    def test_leaves_the_nic_of_a_bot_that_stays_up(self):
        self.gateway.apply(parse_setup(setup()))
        self.machine.calls.clear()
        self.gateway.set_links(parse_links({"links": [BOT, OTHER]}))
        self.assertNotIn("ip link set dev lan1 down", self.machine.lines())

    def test_is_refused_while_locked(self):
        with self.assertRaises(GatewayFailure) as caught:
            self.gateway.set_links(parse_links({"links": [BOT]}))
        self.assertEqual(caught.exception.code, "locked")

    def test_locks_when_the_rules_do_not_load(self):
        self.gateway.apply(parse_setup(setup()))
        self.machine.fails["nft -f -"] = Result(1, "", "syntax error")
        with self.assertRaises(GatewayFailure):
            self.gateway.set_links(parse_links({"links": [OTHER]}))
        self.assert_locked()


class LockTest(GatewayCase):
    def test_locks_an_open_exit(self):
        self.gateway.apply(parse_setup(setup()))
        self.assertEqual(self.gateway.lock()["state"], "locked")
        self.assert_locked()

    def test_still_drops_the_tunnel_when_the_rules_do_not_load(self):
        self.gateway.apply(parse_setup(setup()))
        self.machine.fails["nft -f /opt"] = Result(1, "", "busy")
        with self.assertRaises(GatewayFailure):
            self.gateway.lock()
        self.assertFalse(self.machine.tunnel)
        self.assertEqual(self.forwarding(), "0")
        status = self.gateway.status()
        self.assertEqual(status["state"], "broken")
        self.assertIn("rules", status)


class StatusTest(GatewayCase):
    def test_is_locked_only_with_exactly_the_lock(self):
        self.assertTrue(rules.is_locked(json.dumps(LOCKED)))
        other = json.loads(json.dumps(LOCKED))
        other["nftables"].append({"table": {"family": "ip", "name": "nat", "handle": 9}})
        accepting = json.loads(json.dumps(LOCKED))
        accepting["nftables"][3]["chain"]["policy"] = "accept"
        extra = json.loads(json.dumps(LOCKED))
        extra["nftables"].append({"rule": {"family": "inet", "table": "dsh_exit", "chain": "forward", "handle": 8,
                                           "expr": [{"accept": None}]}})
        for listing in (RULES, {"nftables": []}, other, accepting, extra):
            self.assertFalse(rules.is_locked(json.dumps(listing)))

    def test_is_broken_when_an_open_exit_changed(self):
        changes = {
            "rules": lambda: setattr(self.machine, "rules", "changed"),
            "tunnel": lambda: setattr(self.machine, "tunnel", False),
            "neighbour": lambda: self.machine.neighbours.update(lan1=("10.241.1.10", OTHER["bot_mac"])),
            "forwarding": lambda: self.gateway._forward(False),
        }
        for name, change in changes.items():
            with self.subTest(name):
                self.setUp()
                self.gateway.apply(parse_setup(setup()))
                change()
                status = self.gateway.status()
                self.assertEqual(status["state"], "broken")
                self.assertTrue(status["reason"])

    def test_names_a_stopped_dhcp_server(self):
        self.gateway.apply(parse_setup(setup()))
        self.assertEqual(self.gateway.status()["dhcp"], "active")
        self.machine.dhcp = "failed"
        self.assertEqual(self.gateway.status()["dhcp"], "inactive")

    def test_digest_ignores_handles_and_sees_other_changes(self):
        first = rules.digest(json.dumps(RULES))
        moved = json.loads(json.dumps(RULES))
        moved["nftables"][1]["table"]["handle"] = 9
        self.assertEqual(rules.digest(json.dumps(moved)), first)
        moved["nftables"][1]["table"]["name"] = "other"
        self.assertNotEqual(rules.digest(json.dumps(moved)), first)

    def test_digest_ignores_the_order_of_a_set(self):
        def listed(elements):
            return json.dumps({"nftables": [{"set": {"name": "members", "elem": elements}}]})

        self.assertEqual(rules.digest(listed(["a", "b"])), rules.digest(listed(["b", "a"])))

    def test_names_another_default_route(self):
        self.gateway.apply(parse_setup(setup()))
        original = self.machine.output

        def output(argv, line, stdin):
            if line == "ip -j -4 route show default":
                return json.dumps([{"dev": "wg0"}, {"dev": "wan0"}])
            return original(argv, line, stdin)

        self.machine.output = output
        self.assertEqual(self.gateway.status()["default_route"], "other")


class RequestTest(unittest.TestCase):
    def test_refuses_what_it_does_not_know(self):
        relay = tunnel()["relay"]
        bad = {
            "a list": [],
            "a missing field": {key: value for key, value in setup().items() if key != "links"},
            "an extra field": setup(extra=1),
            "a bad MAC": setup(wan_mac='x"; drop'),
            "the uplink's NIC as a bot's": setup(links=[{**BOT, "nic_mac": WAN}]),
            "a bad key": setup(tunnel=tunnel(private_key=KEY[:-2])),
            "a bad relay key": setup(tunnel=tunnel(relay={**relay, "public_key": "x"})),
            "a host name": setup(tunnel=tunnel(relay={**relay, "address": "relay.example"})),
            "a port as text": setup(tunnel=tunnel(relay={**relay, "port": "51820"})),
            "a port as a flag": setup(tunnel=tunnel(relay={**relay, "port": True})),
            "no bot": setup(links=[]),
            "a slot twice": setup(links=[BOT, {**OTHER, "slot": 1}]),
            "a NIC twice": setup(links=[BOT, {**OTHER, "nic_mac": LAN1}]),
            "a bot twice": setup(links=[BOT, {**OTHER, "bot_mac": BOT["bot_mac"]}]),
            "slot 0": setup(links=[{**BOT, "slot": 0}]),
            "slot 255": setup(links=[{**BOT, "slot": 255}]),
            "a slot as text": setup(links=[{**BOT, "slot": "1"}]),
        }
        for name, body in bad.items():
            with self.subTest(name), self.assertRaises(GatewayFailure) as caught:
                parse_setup(body)
            self.assertEqual(caught.exception.code, "bad_request")
            self.assertNotIn(KEY[:12], str(caught.exception))

    def test_takes_at_most_eight_bots(self):
        def bots(count):
            return {"links": [
                {"slot": slot, "nic_mac": f"10:66:6a:00:01:{slot:02x}", "bot_mac": f"10:66:6a:00:02:{slot:02x}"}
                for slot in range(1, count + 1)
            ]}

        self.assertEqual(len(parse_links(bots(8))), 8)
        with self.assertRaises(GatewayFailure) as caught:
            parse_links(bots(9))
        self.assertEqual(caught.exception.message, "the links must be a list of 1 to 8")

    def test_hides_the_key_when_it_is_printed(self):
        self.assertNotIn(KEY[:12], repr(parse_setup(setup())))


class RulesTest(unittest.TestCase):
    links = [Link(**BOT), Link(**OTHER)]

    def test_opens_only_the_relay_outside(self):
        text = rules.opened(RELAY, self.links)
        outside = [line.strip() for line in text.splitlines() if '"wan0"' in line]
        self.assertEqual(outside, [
            'iifname "wan0" ip saddr 192.0.2.1 udp sport 51820 accept',
            'iifname "wan0" udp sport 67 udp dport 68 accept',
            'oifname "wan0" ip daddr 192.0.2.1 udp dport 51820 accept',
            'oifname "wan0" udp sport 68 udp dport 67 accept',
        ])

    def test_drops_by_default_in_every_filter_chain(self):
        for text in (rules.opened(RELAY, self.links), rules.locked()):
            for hook in ("input", "forward", "output"):
                self.assertIn(f"type filter hook {hook} priority filter; policy drop;", text)

    def test_replaces_the_table_in_one_transaction(self):
        for text in (rules.opened(RELAY, self.links), rules.locked()):
            self.assertTrue(text.startswith("table inet dsh_exit\ndelete table inet dsh_exit\ntable inet dsh_exit {"))

    def test_the_image_boots_with_the_same_lock(self):
        path = os.path.join(sys.path[0], "..", "nft", "locked.nft")
        with open(path) as file:
            self.assertEqual(file.read(), rules.locked())

    def test_ties_each_bot_to_its_own_nic(self):
        text = rules.opened(RELAY, self.links)
        self.assertIn('elements = { "lan1" . 10:66:6a:00:00:01 . 10.241.1.10, "lan2" . 10:66:6a:00:00:02 . 10.241.2.10 }', text)
        self.assertIn('elements = { 10.241.1.10 . "lan1", 10.241.2.10 . "lan2" }', text)

    def test_forwards_only_between_a_bot_and_the_tunnel(self):
        text = rules.opened(RELAY, self.links)
        forward = text[text.index("chain forward"):text.index("chain outbound")]
        passing = [line.strip() for line in forward.splitlines() if line.endswith(("accept", "jump outbound"))]
        self.assertEqual(passing, [
            'iifname "wg0" ip daddr . oifname @replies ct state established,related accept',
            'oifname "wg0" iifname . ether saddr . ip saddr @links jump outbound',
        ])


class DhcpTest(unittest.TestCase):
    def test_serves_each_bot_on_its_own_network(self):
        lines = dhcp.config([Link(**BOT), Link(**OTHER)]).splitlines()
        for line in (
            "port=0",
            "bind-interfaces",
            "interface=lan1",
            "interface=lan2",
            "dhcp-range=set:lan2,10.241.2.0,static,255.255.255.0,12h",
            "dhcp-option=tag:lan2,option:router,10.241.2.1",
            "dhcp-host=10:66:6a:00:00:02,10.241.2.10",
            "dhcp-option=option:dns-server,10.64.0.1",
            "dhcp-option=option:mtu,1380",
        ):
            self.assertIn(line, lines)


class UplinkTest(unittest.TestCase):
    def test_takes_no_route_and_no_dns_but_the_relays(self):
        text = uplink.network(WAN, RELAY)
        for line in ("UseRoutes=no", "UseGateway=no", "UseDNS=no", "LinkLocalAddressing=no", "IPv6AcceptRA=no"):
            self.assertIn(line, text)
        self.assertIn("[Route]\nDestination=192.0.2.1/32\nGateway=_dhcp4\n", text)


class ArpTest(unittest.TestCase):
    ours = bytes.fromhex("10666a0000bb")
    host = bytes.fromhex("aabbccddeeff")

    def reply(self, mac, address):
        request = arp.request(mac, address, "10.241.1.1")
        return self.ours + mac + request[12:20] + b"\x00\x02" + mac + request[28:32] + self.ours + bytes(4)

    def test_names_who_answered(self):
        asked = ["10.225.2.2", "10.225.2.3"]
        frames = [self.reply(self.host, "10.225.2.2"), b"short", self.reply(self.host, "10.9.9.9")]
        self.assertEqual(arp.answered(frames, asked, "aa:bb:cc:dd:ee:ff"), ["10.225.2.2"])

    def test_ignores_everyone_but_the_bridge_of_the_host(self):
        for other in ("10666a000001", "00005e0053aa"):
            frames = [self.reply(bytes.fromhex(other), "10.225.2.2")]
            self.assertEqual(arp.answered(frames, ["10.225.2.2"], "aa:bb:cc:dd:ee:ff"), [])


class EchoTest(unittest.TestCase):
    bridge = bytes.fromhex("aabbccddeeff")
    ours = bytes.fromhex("10666a0000bb")

    def reply(self, ident):
        frame = echo.request(self.bridge, self.ours, "10.240.81.20", "10.240.81.1", ident)
        return frame[:34] + bytes([0]) + frame[35:]

    def test_sends_a_whole_ping_to_the_bridge(self):
        frame = echo.request(self.bridge, self.ours, "10.240.81.20", "10.240.81.1", 7)
        self.assertEqual(frame[:14], self.bridge + self.ours + b"\x08\x00")
        self.assertEqual(int.from_bytes(frame[16:18], "big"), len(frame) - 14)
        self.assertEqual(echo.checksum(frame[14:34]), 0)
        self.assertEqual(echo.checksum(frame[34:]), 0)
        self.assertEqual(frame[26:34], bytes([10, 240, 81, 20, 10, 240, 81, 1]))

    def ping(self, ident):
        return echo.request(self.bridge, self.ours, "10.241.1.1", "10.240.81.20", ident)

    def test_tells_the_ways_through_the_host_apart(self):
        marks = echo.Marks(host=7, beyond=8, back=9)
        self.assertEqual(echo.ways([], marks), [])
        self.assertEqual(echo.ways([b"short", self.reply(6), self.ping(7), self.ping(8)], marks), [])
        self.assertEqual(echo.ways([self.reply(7)], marks), ["input"])
        self.assertEqual(echo.ways([self.reply(8)], marks), ["forward"])
        self.assertEqual(echo.ways([self.ping(9)], marks), ["forward"])
        self.assertEqual(echo.ways([self.reply(8), self.reply(7), self.ping(9)], marks), ["input", "forward"])

    def test_asks_the_host_the_relay_and_itself(self):
        ends = echo.Ends(wan="10.240.81.20", uplink="10.240.81.1", lan="10.241.1.1", relay="192.0.2.1")
        frames = echo.questions(self.bridge, self.ours, ends, echo.Marks(host=7, beyond=8, back=9))
        pairs = [(frame[26:30], frame[30:34], int.from_bytes(frame[38:40], "big")) for frame in frames]
        wan, uplink, lan, relay = (bytes(map(int, end.split("."))) for end in vars(ends).values())
        self.assertEqual(pairs, [(wan, uplink, 7), (wan, relay, 8), (lan, wan, 9)])


class ProgramTest(unittest.TestCase):
    def ask(self, command, stdin, handlers):
        out = io.StringIO()
        answer(command, io.BytesIO(stdin), out, handlers)
        return json.loads(out.getvalue())

    def test_answers_with_the_result(self):
        self.assertEqual(self.ask("status", b"", {"status": lambda body: {"got": body}}),
                         {"ok": True, "result": {"got": None}})
        self.assertEqual(self.ask("apply", b'{"a": 1}', {"apply": lambda body: body}), {"ok": True, "result": {"a": 1}})

    def test_never_repeats_its_input(self):
        def broken(_):
            raise ValueError(f"cannot use {KEY}")

        for stdin in (f'{{"k": "{KEY}"}}'.encode(), f"not json {KEY}".encode()):
            reply = self.ask("apply", stdin, {"apply": broken})
            self.assertFalse(reply["ok"])
            self.assertNotIn(KEY, json.dumps(reply))

    def test_refuses_an_unknown_command(self):
        self.assertEqual(self.ask("open", b"", {})["error"]["code"], "unknown_command")


unittest.main()
