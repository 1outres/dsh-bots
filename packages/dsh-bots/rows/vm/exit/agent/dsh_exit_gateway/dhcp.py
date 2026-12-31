from collections.abc import Sequence

from .names import DNS, MTU
from .request import Link


def for_link(link: Link) -> list[str]:
    return [
        f"interface={link.nic}",
        f"dhcp-range=set:{link.nic},{link.network},static,255.255.255.0,12h",
        f"dhcp-option=tag:{link.nic},option:router,{link.gateway}",
        f"dhcp-host={link.bot_mac},{link.address}",
    ]


def config(links: Sequence[Link]) -> str:
    lines = [
        "port=0",
        "bind-interfaces",
        "no-resolv",
        "no-hosts",
        "no-ping",
        "leasefile-ro",
        "dhcp-authoritative",
        f"dhcp-option=option:dns-server,{DNS}",
        f"dhcp-option=option:mtu,{MTU}",
        *(line for link in links for line in for_link(link)),
    ]
    return "\n".join(lines) + "\n"
