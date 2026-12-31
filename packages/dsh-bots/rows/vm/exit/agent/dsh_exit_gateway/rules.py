import hashlib
import json
from collections.abc import Sequence

from .names import DNS, LAN_PREFIX, MTU, TUNNEL, WAN
from .request import Link, Relay

TABLE = "table inet dsh_exit"
REPLACE = f"{TABLE}\ndelete {TABLE}\n"
IPV4_TCP_HEADERS = 40
PRIVATE = (
    "0.0.0.0/8",
    "10.0.0.0/8",
    "100.64.0.0/10",
    "127.0.0.0/8",
    "169.254.0.0/16",
    "172.16.0.0/12",
    "192.168.0.0/16",
    "198.18.0.0/15",
    "224.0.0.0/3",
)


def block(head: str, lines: list[str]) -> str:
    return "\n".join([f"\t{head} {{", *(f"\t\t{line}" for line in lines), "\t}"])


def table(blocks: list[str]) -> str:
    return REPLACE + "\n".join([f"{TABLE} {{", *blocks, "}"]) + "\n"


def filtered(hook: str, lines: list[str]) -> str:
    return block(f"chain {hook}", [f"type filter hook {hook} priority filter; policy drop;", *lines])


def locked() -> str:
    return table([filtered("input", ['iif "lo" accept']), filtered("forward", []), filtered("output", ['oif "lo" accept'])])


def known(name: str, types: str, elements: list[str]) -> str:
    return block(f"set {name}", [f"type {types};", f"elements = {{ {', '.join(elements)} }}"])


def opened(relay: Relay, links: Sequence[Link]) -> str:
    dns = "meta l4proto { tcp, udp } th dport 53"
    bots = f'"{LAN_PREFIX}*"'
    return table([
        known("links", "ifname . ether_addr . ipv4_addr", [
            f'"{link.nic}" . {link.bot_mac} . {link.address}' for link in links
        ]),
        known("replies", "ipv4_addr . ifname", [f'{link.address} . "{link.nic}"' for link in links]),
        block("chain resolve", [
            "type nat hook prerouting priority dstnat; policy accept;",
            f'iifname {bots} {dns} dnat ip to {DNS}',
        ]),
        block("chain translate", [
            "type nat hook postrouting priority srcnat; policy accept;",
            f'oifname "{TUNNEL}" masquerade',
        ]),
        filtered("input", [
            'iif "lo" accept',
            f'iifname "{WAN}" ip saddr {relay.address} udp sport {relay.port} accept',
            f'iifname "{WAN}" udp sport 67 udp dport 68 accept',
            f'iifname {bots} udp sport 68 udp dport 67 accept',
            f'iifname "{TUNNEL}" ct state established,related accept',
        ]),
        filtered("forward", [
            f"tcp flags syn tcp option maxseg size set {MTU - IPV4_TCP_HEADERS}",
            f'iifname "{TUNNEL}" ip daddr . oifname @replies ct state established,related accept',
            f'oifname "{TUNNEL}" iifname . ether saddr . ip saddr @links jump outbound',
        ]),
        block("chain outbound", [
            f"ip daddr {DNS} {dns} accept",
            f"ip daddr {{ {', '.join(PRIVATE)} }} drop",
            "accept",
        ]),
        filtered("output", [
            'oif "lo" accept',
            f'oifname "{WAN}" ip daddr {relay.address} udp dport {relay.port} accept',
            f'oifname "{WAN}" udp sport 68 udp dport 67 accept',
            f'oifname {bots} udp sport 67 udp dport 68 accept',
            f'oifname {bots} icmp type {{ destination-unreachable, time-exceeded }} accept',
            f'oifname "{TUNNEL}" accept',
        ]),
    ])


def settled(value):
    if isinstance(value, dict):
        kept = {key: settled(item) for key, item in value.items() if key not in ("handle", "metainfo")}
        if isinstance(kept.get("elem"), list):
            kept["elem"] = sorted(kept["elem"], key=lambda item: json.dumps(item, sort_keys=True))
        return kept
    if isinstance(value, list):
        return [settled(item) for item in value]
    return value


def digest(listing: str) -> str:
    text = json.dumps(settled(json.loads(listing)), sort_keys=True)
    return hashlib.sha256(text.encode()).hexdigest()


def is_locked(listing: str) -> bool:
    lock = [{"table": {"family": "inet", "name": "dsh_exit"}}]
    for hook in ("input", "forward", "output"):
        lock.append({"chain": {
            "family": "inet", "table": "dsh_exit", "name": hook,
            "type": "filter", "hook": hook, "prio": 0, "policy": "drop",
        }})
    for chain, key in (("input", "iif"), ("output", "oif")):
        loopback = {"match": {"op": "==", "left": {"meta": {"key": key}}, "right": "lo"}}
        lock.append({"rule": {
            "family": "inet", "table": "dsh_exit", "chain": chain, "expr": [loopback, {"accept": None}],
        }})
    return [item for item in settled(json.loads(listing))["nftables"] if item] == lock
