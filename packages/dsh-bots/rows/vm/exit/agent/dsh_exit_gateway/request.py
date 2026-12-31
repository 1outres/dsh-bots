import ipaddress
import re
from dataclasses import dataclass, field

from .errors import bad_request
from .names import LAN_PREFIX, MAX_LINKS, MAX_SLOT

MAC = re.compile(r"[0-9a-f]{2}(?::[0-9a-f]{2}){5}")
KEY = re.compile(r"[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=")
MAX_HOSTS = 16


@dataclass(frozen=True)
class Relay:
    address: str
    port: int
    public_key: str


@dataclass(frozen=True)
class Link:
    slot: int
    nic_mac: str
    bot_mac: str

    @property
    def nic(self) -> str:
        return f"{LAN_PREFIX}{self.slot}"

    @property
    def network(self) -> str:
        return f"10.241.{self.slot}.0"

    @property
    def gateway(self) -> str:
        return f"10.241.{self.slot}.1"

    @property
    def address(self) -> str:
        return f"10.241.{self.slot}.10"


@dataclass(frozen=True)
class Tunnel:
    private_key: str = field(repr=False)
    address: str
    relay: Relay


@dataclass(frozen=True)
class Setup:
    wan_mac: str
    tunnel: Tunnel
    links: tuple[Link, ...]


def fields(value, what: str, names: tuple[str, ...]) -> list:
    if not isinstance(value, dict) or set(value) != set(names):
        raise bad_request(f"{what} must have exactly: {', '.join(names)}")
    return [value[name] for name in names]


def matching(value, pattern: re.Pattern, what: str) -> str:
    if not isinstance(value, str) or pattern.fullmatch(value) is None:
        raise bad_request(f"{what} is not valid")
    return value


def ipv4(value, what: str) -> str:
    try:
        if isinstance(value, str) and str(ipaddress.IPv4Address(value)) == value:
            return value
    except ipaddress.AddressValueError:
        pass
    raise bad_request(f"{what} is not an IPv4 address")


def parse_relay(value) -> Relay:
    address, port, public_key = fields(value, "the relay", ("address", "port", "public_key"))
    if type(port) is not int or not 0 < port < 65536:
        raise bad_request("the relay's port is not valid")
    return Relay(ipv4(address, "the relay's address"), port, matching(public_key, KEY, "the relay's key"))


def parse_tunnel(value) -> Tunnel:
    private_key, address, relay = fields(value, "the tunnel", ("private_key", "address", "relay"))
    return Tunnel(
        matching(private_key, KEY, "the private key"),
        ipv4(address, "the tunnel's address"),
        parse_relay(relay),
    )


def parse_link(value) -> Link:
    slot, nic_mac, bot_mac = fields(value, "a link", ("slot", "nic_mac", "bot_mac"))
    if type(slot) is not int or not 0 < slot <= MAX_SLOT:
        raise bad_request("a link's slot is not valid")
    return Link(slot, matching(nic_mac, MAC, "a link's NIC"), matching(bot_mac, MAC, "a bot's MAC"))


def parse_link_list(value) -> tuple[Link, ...]:
    if not isinstance(value, list) or not 0 < len(value) <= MAX_LINKS:
        raise bad_request(f"the links must be a list of 1 to {MAX_LINKS}")
    links = tuple(parse_link(item) for item in value)
    for values in zip(*((link.slot, link.nic_mac, link.bot_mac) for link in links)):
        if len(set(values)) != len(values):
            raise bad_request("two links have the same slot, NIC or bot")
    return links


def parse_setup(body) -> Setup:
    wan_mac, tunnel, links = fields(body, "the setup", ("wan_mac", "tunnel", "links"))
    setup = Setup(matching(wan_mac, MAC, "the uplink's MAC"), parse_tunnel(tunnel), parse_link_list(links))
    if any(link.nic_mac == setup.wan_mac for link in setup.links):
        raise bad_request("the uplink's NIC is also a link's")
    return setup


def parse_links(body) -> tuple[Link, ...]:
    (links,) = fields(body, "the request", ("links",))
    return parse_link_list(links)


def parse_url(body) -> str:
    (url,) = fields(body, "the request", ("url",))
    return matching(url, re.compile(r"https?://[A-Za-z0-9.:-]+/[A-Za-z0-9./-]*"), "the URL")


def parse_host_question(body) -> tuple[list[str], dict[int, str]]:
    addresses, bridges = fields(body, "the request", ("addresses", "bridges"))
    if not isinstance(addresses, list) or not 0 < len(addresses) <= MAX_HOSTS:
        raise bad_request(f"the addresses must be a list of 1 to {MAX_HOSTS}")
    if not isinstance(bridges, list) or not 0 < len(bridges) <= MAX_LINKS:
        raise bad_request(f"the bridges must be a list of 1 to {MAX_LINKS}")
    asked = [ipv4(address, "an address") for address in addresses]
    pairs = [fields(bridge, "a bridge", ("slot", "mac")) for bridge in bridges]
    return asked, {slot: matching(mac, MAC, "a bridge's MAC") for slot, mac in pairs}
