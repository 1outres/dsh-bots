import argparse
import sys

from dsh_android_device.adb import Adb
from dsh_android_device.commands import BoundedCommands, SystemClock, SystemCommands
from dsh_android_device.interrupt import InterruptService
from dsh_android_device.server import converse
from dsh_android_device.snapshots import SnapshotStore
from dsh_android_device.watch import WatchService

from .phone import Phone
from .service import PhoneService


def main():
    parser = argparse.ArgumentParser(prog="dsh-phone-agent")
    parser.add_argument("--adb", required=True)
    parser.add_argument("--serial", required=True)
    args = parser.parse_args()
    clock = SystemClock()

    def lane():
        commands = BoundedCommands(SystemCommands(), clock)
        adb = Adb(commands, args.adb, args.serial)
        return commands, adb, Phone(adb, clock)

    commands, adb, phone = lane()
    operate = PhoneService(adb, phone, clock, SnapshotStore(), commands)
    commands, adb, phone = lane()
    converse((operate, WatchService(adb, phone, clock, commands), InterruptService(operate, clock)), sys.stdin.buffer, sys.stdout.buffer)


main()
