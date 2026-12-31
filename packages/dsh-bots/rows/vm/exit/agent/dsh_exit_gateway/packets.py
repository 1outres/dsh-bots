import select
import socket
import time


def exchange(sending: socket.socket, hearing: socket.socket, frames: list[bytes], rounds: int, wait_s: float) -> list[bytes]:
    heard = []
    for _ in range(rounds):
        for frame in frames:
            sending.send(frame)
        deadline = time.monotonic() + wait_s
        while (left := deadline - time.monotonic()) > 0:
            if select.select([hearing], [], [], left)[0]:
                heard.append(hearing.recv(2048))
    return heard


def link(nic: str, protocol: int) -> socket.socket:
    opened = socket.socket(socket.AF_PACKET, socket.SOCK_RAW, socket.htons(protocol))
    opened.bind((nic, protocol))
    return opened


def mac_of(opened: socket.socket) -> bytes:
    return opened.getsockname()[4]
