import json
import os
from collections.abc import Callable
from dataclasses import asdict, dataclass

from . import dhcp, rules, uplink
from .echo import Ends
from .errors import GatewayFailure
from .names import DHCP_SERVICE, KEEPALIVE_S, LAN_PREFIX, MTU, TUNNEL, WAN
from .request import Link, Relay, Setup
from .system import Result, write_file

UPLINK_WAIT_S = 30
UPLINK_STEP_S = 0.5


@dataclass(frozen=True)
class Paths:
    run: str = "/run/dsh-exit"
    network: str = "/run/systemd/network"
    locked: str = "/opt/dsh-exit/nft/locked.nft"
    forward: str = "/proc/sys/net/ipv4/ip_forward"

    @property
    def state(self) -> str:
        return os.path.join(self.run, "state.json")

    @property
    def dhcp(self) -> str:
        return os.path.join(self.run, "dhcp.conf")

    @property
    def uplink(self) -> str:
        return os.path.join(self.network, "10-dsh-exit-uplink.network")


class Gateway:
    def __init__(self, commands, paths: Paths, clock, macs: Callable[[], dict[str, str]]):
        self._commands = commands
        self._paths = paths
        self._clock = clock
        self._macs = macs

    def apply(self, setup: Setup) -> dict:
        self._close()
        try:
            self._open(setup)
        except BaseException:
            self._close()
            raise
        return self.status()

    def set_links(self, links: tuple[Link, ...]) -> dict:
        state = self._state()
        if state is None:
            raise GatewayFailure("locked", "the gateway is locked and has no tunnel")
        try:
            self._admit(Relay(**state["relay"]), links)
        except BaseException:
            self._close()
            raise
        return self.status()

    def lock(self) -> dict:
        self._close()
        return self.status()

    def status(self) -> dict:
        listing = self._run("nft", "-j", "list", "ruleset")
        digest = rules.digest(listing)
        state = self._state()
        if state is None:
            if rules.is_locked(listing):
                return {"state": "locked", "rules": digest}
            return self._broken(digest, "it is not set up, but its rules are not the lock")
        problem = self._problem(state, digest)
        if problem is not None:
            return self._broken(digest, problem)
        return {
            "state": "open",
            "rules": digest,
            "public_key": self._run("wg", "show", TUNNEL, "public-key").strip(),
            "relay": self._relay(),
            "address": self._address(TUNNEL),
            "links": state["links"],
            "handshake_age_s": self._handshake_age(),
            "default_route": self._default_route(),
            "dhcp": "active" if self._serves_dhcp() else "inactive",
        }

    def links(self) -> tuple[Link, ...]:
        state = self._state()
        if state is None:
            raise GatewayFailure("locked", "the gateway is locked and has no links")
        return tuple(Link(**link) for link in state["links"])

    def ends(self, link: Link) -> Ends:
        relay = self._relay()["address"]
        (route,) = json.loads(self._run("ip", "-j", "route", "get", relay))
        return Ends(wan=self._address(WAN), uplink=route["gateway"], lan=link.gateway, relay=relay)

    def _broken(self, digest: str, reason: str) -> dict:
        return {"state": "broken", "rules": digest, "reason": reason}

    def _problem(self, state: dict, digest: str) -> str | None:
        links = [Link(**link) for link in state["links"]]
        if state["rules"] != digest:
            return "its rules changed"
        if not self._has_tunnel():
            return "its tunnel is gone"
        if self._pinned() != {(link.nic, link.address, link.bot_mac) for link in links}:
            return "the MAC of a bot is not fixed"
        with open(self._paths.forward) as file:
            return None if file.read().strip() == "1" else "it does not forward"

    def _open(self, setup: Setup) -> None:
        tunnel, relay = setup.tunnel, setup.tunnel.relay
        self._name_nic(setup.wan_mac, WAN)
        self._connect_uplink(setup.wan_mac, relay)
        self._run("ip", "link", "add", TUNNEL, "type", "wireguard")
        self._run(
            "wg", "set", TUNNEL, "private-key", "/dev/stdin", "peer", relay.public_key,
            "allowed-ips", "0.0.0.0/0", "endpoint", f"{relay.address}:{relay.port}",
            "persistent-keepalive", str(KEEPALIVE_S),
            secret=tunnel.private_key,
        )
        self._run("ip", "address", "add", f"{tunnel.address}/32", "dev", TUNNEL)
        self._connect(relay, setup.links)
        self._run("ip", "link", "set", "dev", TUNNEL, "mtu", str(MTU), "up")
        self._run("ip", "route", "replace", "default", "dev", TUNNEL)
        self._forward(True)
        self._remember(relay, setup.links)

    def _admit(self, relay: Relay, links: tuple[Link, ...]) -> None:
        self._connect(relay, links)
        self._remember(relay, links)

    def _connect(self, relay: Relay, links: tuple[Link, ...]) -> None:
        self._disconnect_others(links)
        for link in links:
            self._name_nic(link.nic_mac, link.nic)
            self._run("ip", "address", "replace", f"{link.gateway}/24", "dev", link.nic)
            self._run(
                "ip", "neighbour", "replace", link.address, "lladdr", link.bot_mac, "dev", link.nic, "nud", "permanent"
            )
        self._serve_dhcp(links)
        self._load(rules.opened(relay, links))

    def _disconnect_others(self, links: tuple[Link, ...]) -> None:
        wanted = {link.nic for link in links}
        for nic in self._macs():
            if nic.startswith(LAN_PREFIX) and nic not in wanted:
                self._run("ip", "link", "set", "dev", nic, "down")

    def _serve_dhcp(self, links: tuple[Link, ...]) -> None:
        write_file(self._paths.dhcp, dhcp.config(links), 0o644)
        self._run("systemctl", "restart", DHCP_SERVICE)
        if not self._serves_dhcp():
            raise GatewayFailure("no_dhcp", "the gateway's DHCP server does not run")

    def _serves_dhcp(self) -> bool:
        return self._commands.run(["systemctl", "is-active", DHCP_SERVICE]).stdout.strip() == "active"

    def _remember(self, relay: Relay, links: tuple[Link, ...]) -> None:
        state = {
            "rules": rules.digest(self._run("nft", "-j", "list", "ruleset")),
            "relay": asdict(relay),
            "links": [asdict(link) for link in links],
        }
        write_file(self._paths.state, json.dumps(state), 0o600)

    def _close(self) -> None:
        failures = []
        for step in (self._load_lock, self._stop_forwarding, self._forget, self._drop_tunnel, self._stop_dhcp):
            try:
                step()
            except (GatewayFailure, OSError) as failure:
                failures.append(failure)
        if failures:
            raise GatewayFailure("not_locked", f"the gateway could not be locked: {failures[0]}")

    def _load_lock(self) -> None:
        self._run("nft", "-f", self._paths.locked)

    def _stop_forwarding(self) -> None:
        self._forward(False)

    def _drop_tunnel(self) -> None:
        if self._has_tunnel():
            self._run("ip", "link", "delete", TUNNEL)

    def _has_tunnel(self) -> bool:
        return TUNNEL in self._run("wg", "show", "interfaces").split()

    def _pinned(self) -> set[tuple[str, str, str]]:
        found = json.loads(self._run("ip", "-j", "-4", "neighbour", "show", "nud", "permanent"))
        return {(entry["dev"], entry["dst"], entry["lladdr"]) for entry in found}

    def _stop_dhcp(self) -> None:
        self._run("systemctl", "stop", DHCP_SERVICE)

    def _forget(self) -> None:
        if os.path.exists(self._paths.state):
            os.unlink(self._paths.state)

    def _load(self, text: str) -> None:
        self._run("nft", "-f", "-", stdin=text)

    def _forward(self, on: bool) -> None:
        with open(self._paths.forward, "w") as file:
            file.write("1\n" if on else "0\n")

    def _name_nic(self, mac: str, name: str) -> None:
        current = next((nic for nic, found in self._macs().items() if found == mac), None)
        if current is None:
            raise GatewayFailure("no_nic", f"the gateway has no NIC for {name}")
        if current != name:
            self._run("ip", "link", "set", "dev", current, "down")
            self._run("ip", "link", "set", "dev", current, "name", name)
        self._run("ip", "link", "set", "dev", name, "up")

    def _connect_uplink(self, mac: str, relay: Relay) -> None:
        write_file(self._paths.uplink, uplink.network(mac, relay), 0o644)
        self._run("networkctl", "reload")
        self._run("networkctl", "reconfigure", WAN)
        deadline = self._clock.now() + UPLINK_WAIT_S
        while not self._reaches(relay):
            if self._clock.now() >= deadline:
                raise GatewayFailure("no_uplink", "the gateway got no address or route on its uplink")
            self._clock.sleep(UPLINK_STEP_S)

    def _reaches(self, relay: Relay) -> bool:
        found = self._commands.run(["ip", "-j", "route", "get", relay.address])
        return found.code == 0 and [route.get("dev") for route in json.loads(found.stdout)] == [WAN]

    def _state(self) -> dict | None:
        if not os.path.exists(self._paths.state):
            return None
        with open(self._paths.state) as file:
            return json.load(file)

    def _relay(self) -> dict:
        public_key, endpoint = self._run("wg", "show", TUNNEL, "endpoints").split()
        address, port = endpoint.rsplit(":", 1)
        return {"address": address, "port": int(port), "public_key": public_key}

    def _address(self, nic: str) -> str:
        (found,) = json.loads(self._run("ip", "-j", "-4", "address", "show", "dev", nic))
        (address,) = found["addr_info"]
        return address["local"]

    def _handshake_age(self) -> int | None:
        _, at = self._run("wg", "show", TUNNEL, "latest-handshakes").split()
        return None if at == "0" else max(0, int(self._clock.now()) - int(at))

    def _default_route(self) -> str:
        routes = json.loads(self._run("ip", "-j", "-4", "route", "show", "default"))
        return "tunnel" if [route.get("dev") for route in routes] == [TUNNEL] else "other"

    def _run(self, *argv: str, stdin: str = "", secret: str | None = None) -> str:
        data = stdin if secret is None else f"{secret}\n"
        result: Result = self._commands.run(list(argv), data.encode())
        if result.code == 0:
            return result.stdout
        detail = "" if secret is not None else f": {result.stderr.strip()[-500:]}"
        raise GatewayFailure("command_failed", f"{argv[0]} {argv[1]} failed (exit {result.code}){detail}")
