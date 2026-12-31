import socket

from .packets import exchange, link, mac_of

BROADCAST = b"\xff" * 6
PROTOCOL = 0x0806
ARP = b"\x08\x06"
IPV4_OVER_ETHERNET = b"\x00\x01\x08\x00\x06\x04"
REQUEST = b"\x00\x01"
REPLY = b"\x00\x02"
FRAME_BYTES = 42
ROUNDS = 3
ROUND_S = 0.5


def request(mac: bytes, sender: str, target: str) -> bytes:
    return b"".join([
        BROADCAST, mac, ARP, IPV4_OVER_ETHERNET, REQUEST,
        mac, socket.inet_aton(sender), bytes(6), socket.inet_aton(target),
    ])


def answered(frames: list[bytes], asked: list[str], ignored: list[str]) -> list[str]:
    bots = {bytes.fromhex(mac.replace(":", "")) for mac in ignored}
    senders = {
        socket.inet_ntoa(frame[28:32])
        for frame in frames
        if len(frame) >= FRAME_BYTES and frame[12:14] == ARP and frame[20:22] == REPLY and frame[6:12] not in bots
    }
    return [address for address in asked if address in senders]


def ask(nic: str, sender: str, addresses: list[str]) -> list[bytes]:
    with link(nic, PROTOCOL) as opened:
        questions = [request(mac_of(opened), sender, address) for address in addresses]
        return exchange(opened, opened, questions, ROUNDS, ROUND_S)
