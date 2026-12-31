import argparse
import os
import socket

from dsh_android_device.adb import Adb
from dsh_android_device.commands import BoundedCommands, SystemClock, SystemCommands
from dsh_android_device.helper import Helper, HelperPackage, HelperProcess
from dsh_android_device.interrupt import InterruptService
from dsh_android_device.limits import STILL_HELPER_IDLE_S
from dsh_android_device.server import serve
from dsh_android_device.service import AndroidService
from dsh_android_device.snapshots import SnapshotStore
from dsh_android_device.watch import WatchService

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
    parser.add_argument("--helper", required=True)
    args = parser.parse_args()
    clock = SystemClock()
    binary = os.path.join(os.environ["ANDROID_SDK_ROOT"], "platform-tools", "adb")

    def lane():
        commands = BoundedCommands(SystemCommands(), clock)
        adb = Adb(commands, binary, SERIAL)
        return commands, adb, Emulator(commands, adb, clock, args.emulator_log)

    def helper(adb, commands, ends_after=None):
        return Helper(HelperProcess(adb, commands, HelperPackage(args.helper), ends_after=ends_after))

    commands, adb, emulator = lane()
    operate = AndroidService(adb, emulator, clock, SnapshotStore(), commands, helper(adb, commands))
    commands, adb, emulator = lane()
    watch = WatchService(emulator, clock, commands, helper(adb, commands, STILL_HELPER_IDLE_S), operate)
    server = serve(args.socket, (operate, watch, InterruptService(operate, clock)))
    notify_ready()
    server.serve_forever()


main()
