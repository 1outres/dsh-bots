from .request import Relay


def network(mac: str, relay: Relay) -> str:
    return f"""[Match]
MACAddress={mac}

[Network]
DHCP=ipv4
LinkLocalAddressing=no
IPv6AcceptRA=no
LLMNR=no
MulticastDNS=no

[DHCPv4]
UseRoutes=no
UseGateway=no
UseDNS=no
UseNTP=no
UseHostname=no
UseDomains=no

[Route]
Destination={relay.address}/32
Gateway=_dhcp4
"""
