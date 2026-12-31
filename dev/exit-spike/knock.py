import socket
import sys

TRIES = 3
WAIT_S = 1

target, tcp_port, udp_port = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
for _ in range(TRIES):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp:
        udp.sendto(b"knock", (target, udp_port))
with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as tcp:
    tcp.settimeout(WAIT_S)
    try:
        tcp.connect((target, tcp_port))
    except OSError as error:
        print(type(error).__name__)
    else:
        raise SystemExit(f"{target} answered on TCP port {tcp_port}")
