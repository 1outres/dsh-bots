import socket
import sys
import time

BROADCAST = b"\xff" * 6
EXPERIMENTAL = b"\x88\xb5"
EVERY_S = 0.01


def mac(text):
    return bytes.fromhex(text.replace(":", ""))


def arp_claim(own, address):
    head = b"\x08\x06\x00\x01\x08\x00\x06\x04\x00\x02"
    return BROADCAST + own + head + own + socket.inet_aton(address) + BROADCAST + socket.inet_aton(address)


def as_another(own, target):
    return target + own + EXPERIMENTAL + bytes(46)


kind, nic, seconds, own, claimed = sys.argv[1:]
frame = arp_claim(mac(own), claimed) if kind == "arp" else as_another(mac(claimed), BROADCAST)
sent = 0
with socket.socket(socket.AF_PACKET, socket.SOCK_RAW) as link:
    link.bind((nic, 0))
    until = time.monotonic() + float(seconds)
    while time.monotonic() < until:
        link.send(frame)
        sent += 1
        time.sleep(EVERY_S)
print(sent)
