import argparse
import os
import socket

from dsh_android_device.adb import Adb
from dsh_android_device.commands import BoundedCommands, SystemClock, SystemCommands
from dsh_android_device.server import serve
from dsh_android_device.service import AndroidService
from dsh_android_device.snapshots import SnapshotStore

from .emulator import SERIAL, Emulator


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
    adb = Adb(commands, os.path.join(os.environ["ANDROID_SDK_ROOT"], "platform-tools", "adb"), SERIAL)
    emulator = Emulator(commands, adb, clock, args.emulator_log)
    server = serve(args.socket, AndroidService(adb, emulator, clock, SnapshotStore(), commands))
    notify_ready()
    server.serve_forever()


main()
