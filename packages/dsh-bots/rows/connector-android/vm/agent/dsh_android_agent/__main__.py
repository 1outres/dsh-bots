import argparse
import os
import socket

from .adb import Adb
from .commands import BoundedCommands, SystemClock, SystemCommands
from .emulator import Emulator
from .server import serve
from .service import AndroidService
from .snapshots import SnapshotStore


def notify_ready():
    path = os.environ["NOTIFY_SOCKET"]
    address = "\0" + path[1:] if path.startswith("@") else path
    with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as s:
        s.connect(address)
        s.sendall(b"READY=1")


def main():
    parser = argparse.ArgumentParser(prog="dsh-android-agent")
    parser.add_argument("--socket", required=True)
    parser.add_argument("--emulator-log", required=True)
    args = parser.parse_args()
    clock = SystemClock()
    commands = BoundedCommands(SystemCommands(), clock)
    adb = Adb(commands, os.path.join(os.environ["ANDROID_SDK_ROOT"], "platform-tools", "adb"))
    emulator = Emulator(commands, adb, clock, args.emulator_log)
    server = serve(args.socket, AndroidService(adb, emulator, clock, SnapshotStore(), commands))
    notify_ready()
    server.serve_forever()


main()
