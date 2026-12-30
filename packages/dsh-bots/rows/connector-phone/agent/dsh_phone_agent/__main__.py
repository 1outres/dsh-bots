import argparse
import sys

from dsh_android_device.adb import Adb
from dsh_android_device.commands import BoundedCommands, SystemClock, SystemCommands
from dsh_android_device.server import converse
from dsh_android_device.snapshots import SnapshotStore

from .phone import Phone
from .service import PhoneService


def main():
    parser = argparse.ArgumentParser(prog="dsh-phone-agent")
    parser.add_argument("--adb", required=True)
    parser.add_argument("--serial", required=True)
    args = parser.parse_args()
    clock = SystemClock()
    commands = BoundedCommands(SystemCommands(), clock)
    adb = Adb(commands, args.adb, args.serial)
    service = PhoneService(adb, Phone(adb, clock), clock, SnapshotStore(), commands)
    converse(service, sys.stdin.buffer, sys.stdout.buffer)


main()
