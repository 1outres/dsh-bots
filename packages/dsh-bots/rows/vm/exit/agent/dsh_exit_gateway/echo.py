import os
import socket
import struct
from dataclasses import dataclass

from .packets import exchange, link, mac_of

IPV4 = 0x0800
ETHERNET_BYTES = 14
IP_BYTES = 20
ICMP = 1
ECHO_REQUEST = 8
ECHO_REPLY = 0
PAYLOAD = b"dsh-exit"
ROUNDS = 3
ROUND_S = 0.5


@dataclass(frozen=True)
class Ends:
    wan: str
    uplink: str
    lan: str
    relay: str


@dataclass(frozen=True)
class Marks:
    host: int
    beyond: int
    back: int


def checksum(data: bytes) -> int:
    total = sum(struct.unpack(f"!{len(data) // 2}H", data))
    while total >> 16:
        total = (total & 0xFFFF) + (total >> 16)
    return ~total & 0xFFFF


def request(target_mac: bytes, mac: bytes, sender: str, target: str, ident: int) -> bytes:
    icmp = struct.pack("!BBHHH", ECHO_REQUEST, 0, 0, ident, 1) + PAYLOAD
    icmp = icmp[:2] + struct.pack("!H", checksum(icmp)) + icmp[4:]
    ip = struct.pack("!BBHHHBBH", 0x45, 0, IP_BYTES + len(icmp), 0, 0, 64, ICMP, 0)
    ip += socket.inet_aton(sender) + socket.inet_aton(target)
    ip = ip[:10] + struct.pack("!H", checksum(ip)) + ip[12:]
    return target_mac + mac + struct.pack("!H", IPV4) + ip + icmp


def questions(target_mac: bytes, mac: bytes, ends: Ends, marks: Marks) -> list[bytes]:
    return [
        request(target_mac, mac, ends.wan, ends.uplink, marks.host),
        request(target_mac, mac, ends.wan, ends.relay, marks.beyond),
        request(target_mac, mac, ends.lan, ends.wan, marks.back),
    ]


def ping_in(frame: bytes) -> tuple[int, int] | None:
    if len(frame) < ETHERNET_BYTES + IP_BYTES or frame[12:14] != struct.pack("!H", IPV4) or frame[23] != ICMP:
        return None
    icmp = frame[ETHERNET_BYTES + (frame[ETHERNET_BYTES] & 0x0F) * 4:]
    return (icmp[0], int.from_bytes(icmp[4:6], "big")) if len(icmp) >= 8 else None


def ways(frames: list[bytes], marks: Marks) -> list[str]:
    heard = {ping_in(frame) for frame in frames}
    passed = {
        "input": (ECHO_REPLY, marks.host) in heard,
        "forward": (ECHO_REPLY, marks.beyond) in heard or (ECHO_REQUEST, marks.back) in heard,
    }
    return [way for way, open_way in passed.items() if open_way]


def new_marks() -> Marks:
    first = int.from_bytes(os.urandom(2), "big")
    return Marks(*((first + step) & 0xFFFF for step in range(3)))


def ways_through_host(nic: str, wan: str, bridge_mac: str, ends: Ends) -> list[str]:
    marks = new_marks()
    with link(nic, IPV4) as inside, link(wan, IPV4) as outside:
        frames = questions(bytes.fromhex(bridge_mac.replace(":", "")), mac_of(inside), ends, marks)
        return ways(exchange(inside, outside, frames, ROUNDS, ROUND_S), marks)
