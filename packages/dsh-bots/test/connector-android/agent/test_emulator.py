import os
import sys
import tempfile
import unittest

sys.path.insert(0, sys.argv.pop(1))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from dsh_android_agent.adb import Adb
from dsh_android_agent.commands import Result
from dsh_android_agent.emulator import Emulator
from dsh_android_agent.errors import RpcError
from fakes import Clock, Commands

OFFLINE = Result(1, b"", "error: device offline")


class Machine:
    def __init__(self, boots_at=5.0, exits_at=None, active="inactive", start=Result(0, b"", "")):
        self.clock = Clock()
        self.active = active
        self.boots_at = boots_at
        self.exits_at = exits_at
        self.start_result = start
        self.commands = Commands({"systemctl --user show": self.show, "systemctl --user start": self.start,
                                  "getprop sys.boot_completed": self.boot})
        self.log = tempfile.NamedTemporaryFile("w", suffix=".log")
        self.log.write("INFO | starting\nPANIC: broken AVD\n")
        self.log.flush()
        self.emulator = Emulator(self.commands, Adb(self.commands, "adb"), self.clock, self.log.name)

    def show(self, _):
        if self.exits_at is not None and self.clock.now() >= self.exits_at:
            self.active = "failed"
        return self.active + "\n"

    def start(self, _):
        if self.start_result.code == 0:
            self.active = "active"
        return self.start_result

    def boot(self, _):
        return "1\n" if self.clock.now() >= self.boots_at else OFFLINE


class EmulatorTest(unittest.TestCase):
    def test_reads_the_state_without_starting_anything(self):
        for active, boots_at, state in (("inactive", 0, "stopped"), ("failed", 0, "stopped"), ("active", 9, "booting"),
                                        ("activating", 9, "booting"), ("active", 0, "running")):
            machine = Machine(active=active, boots_at=boots_at)
            self.assertEqual(machine.emulator.state(), state)
            self.assertEqual(machine.commands.sent("start"), [])

    def test_starts_a_stopped_emulator_and_waits_for_the_boot(self):
        machine = Machine(boots_at=5)
        self.assertEqual(machine.emulator.start(10_000), {"state": "running", "started": True})
        self.assertEqual(machine.commands.sent("start"), ["systemctl --user start dsh-android-emulator.service"])

    def test_answers_booting_when_the_wait_runs_out_and_does_not_start_twice(self):
        machine = Machine(boots_at=15)
        self.assertEqual(machine.emulator.start(10_000), {"state": "booting", "started": True})
        self.assertEqual(machine.emulator.start(10_000), {"state": "running", "started": False})
        self.assertEqual(len(machine.commands.sent("start")), 1)

    def test_leaves_a_running_emulator_alone(self):
        machine = Machine(active="active", boots_at=0)
        self.assertEqual(machine.emulator.start(10_000), {"state": "running", "started": False})
        self.assertEqual(machine.commands.sent("start"), [])

    def test_fails_with_the_log_when_the_emulator_exits(self):
        machine = Machine(boots_at=60, exits_at=3)
        with self.assertRaises(RpcError) as caught:
            machine.emulator.start(10_000)
        self.assertEqual(caught.exception.code, "emulator_exited")
        self.assertIn("PANIC: broken AVD", caught.exception.message)

    def test_takes_an_adb_that_hangs_while_android_boots_for_booting(self):
        machine = Machine(boots_at=5)
        real = machine.boot

        def hang(line):
            if machine.clock.now() < 3:
                raise RpcError("timed_out", "getprop took longer than 10 s")
            return real(line)

        machine.commands.answers["getprop sys.boot_completed"] = hang
        self.assertEqual(machine.emulator.start(10_000), {"state": "running", "started": True})

        def broken(_):
            raise RpcError("deadline_exceeded", "no time left")

        machine.commands.answers["getprop sys.boot_completed"] = broken
        with self.assertRaises(RpcError):
            machine.emulator.state()

    def test_says_soon_that_android_refuses_the_adb_key(self):
        machine = Machine(active="active")
        machine.commands.answers["getprop sys.boot_completed"] = Result(1, b"", "adb: device unauthorized.\nThis adb server's $ADB_VENDOR_KEYS is not set")
        with self.assertRaises(RpcError) as caught:
            machine.emulator.start(10_000)
        self.assertEqual(caught.exception.code, "device_unauthorized")
        self.assertLess(machine.clock.now(), 5)
        with self.assertRaises(RpcError):
            machine.emulator.state()

    def test_waits_when_android_refuses_the_key_for_a_moment_only(self):
        machine = Machine(active="active")
        refused = Result(1, b"", "adb: device unauthorized.")
        answers = [refused, refused, OFFLINE, refused, refused, "1\n"]
        machine.commands.answers["getprop sys.boot_completed"] = lambda _: answers.pop(0)
        self.assertEqual(machine.emulator.start(10_000), {"state": "running", "started": False})

    def test_fails_when_systemd_refuses_to_start_it(self):
        machine = Machine(start=Result(5, b"", "Unit not found."))
        with self.assertRaises(RpcError) as caught:
            machine.emulator.start(10_000)
        self.assertEqual(caught.exception.code, "emulator_not_started")
        self.assertIn("Unit not found.", caught.exception.message)


unittest.main()
