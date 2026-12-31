import argparse
import sys

from dsh_android_device.adb import Adb
from dsh_android_device.commands import BoundedCommands, SystemClock, SystemCommands
from dsh_android_device.helper import Helper, HelperPackage, HelperProcess
from dsh_android_device.interrupt import InterruptService
from dsh_android_device.server import converse
from dsh_android_device.snapshots import SnapshotStore
from dsh_android_device.watch import WatchService

from .guard import GuardService
from .phone import Phone
from .service import PhoneService


def main():
    parser = argparse.ArgumentParser(prog="dsh-phone-agent")
    parser.add_argument("--adb", required=True)
    parser.add_argument("--serial", required=True)
    parser.add_argument("--helper", required=True)
    args = parser.parse_args()
    clock = SystemClock()

    def lane():
        commands = BoundedCommands(SystemCommands(), clock)
        adb = Adb(commands, args.adb, args.serial)
        return commands, adb, Phone(adb, clock)

    commands, adb, phone = lane()
    helper = Helper(HelperProcess(adb, commands, HelperPackage(args.helper)))
    operate = PhoneService(adb, phone, clock, SnapshotStore(), commands, helper)
    commands, adb, phone = lane()
    watch = WatchService(adb, phone, clock, commands)
    commands, adb, phone = lane()
    guard = GuardService(adb, phone, clock, commands)
    converse((operate, watch, guard, InterruptService(operate, clock)), sys.stdin.buffer, sys.stdout.buffer)


main()
