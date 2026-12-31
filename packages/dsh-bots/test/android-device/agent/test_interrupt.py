import sys
import threading
import time
import unittest

sys.path[:0] = sys.argv.pop(1).split(":")

from dsh_android_device.adb import Adb
from dsh_android_device.commands import BoundedCommands, Result, SystemClock, SystemCommands
from dsh_android_device.errors import RpcError
from dsh_android_device.interrupt import InterruptService
from dsh_android_device.limits import HALT_WAIT_S, INTERRUPT_BUDGET_S
from dsh_android_device.service import AndroidService
from dsh_android_device.snapshots import SnapshotStore
from dsh_android_device.watch import WatchService
from fakes import STILL, Clock, Commands, Helper, Power


class Slow(Commands):
    def __init__(self, answers, obeys=True):
        super().__init__(answers)
        self.began = threading.Event()
        self.killed = threading.Event()
        self.obeys = obeys
        self.on_kill = lambda: None

    def kill(self):
        super().kill()
        self.on_kill()
        if self.obeys:
            self.killed.set()

    def wait(self, _):
        self.began.set()
        assert self.killed.wait(10)
        return Result(-9, b"", "")


class InterruptTest(unittest.TestCase):
    def lane(self, slow, clock, helper=None):
        commands = BoundedCommands(slow, clock)
        service = AndroidService(Adb(commands, "adb", "serial-1"), Power(), clock, SnapshotStore(), commands,
                                 helper or Helper())
        return service, InterruptService(service, clock)

    def begin(self, service, params, received):
        failure = []

        def work():
            try:
                service.call("input", params, received)
            except RpcError as error:
                failure.append(error)

        thread = threading.Thread(target=work, daemon=True)
        thread.start()
        return thread, failure

    def test_lets_a_text_that_runs_come_to_its_end_and_types_no_more(self):
        clock, helper = Clock(), Helper()
        typing, typed = threading.Event(), threading.Event()
        slow = Slow({"dumpsys activity": ""})
        service, stop = self.lane(slow, clock, helper)

        def type_slowly(text, replace):
            typing.set()
            assert typed.wait(10)
            service._commands.checkpoint()

        helper.type = type_slowly
        thread, failure = self.begin(service, {"kind": "type", "text": "BOT"}, 1)
        self.assertTrue(typing.wait(10))
        clock.time = 5
        answers = []
        stopping = threading.Thread(target=lambda: answers.append(stop.call("interrupt", {}, 5)), daemon=True)
        stopping.start()
        stopping.join(0.3)
        self.assertEqual(answers, [])
        typed.set()
        stopping.join(10)
        thread.join(10)
        self.assertEqual(answers, [{"idle": True}])
        self.assertEqual([error.code for error in failure], ["interrupted"])
        self.assertEqual(clock.time, 5)

    def test_ends_a_reading_instead_of_waiting_for_it(self):
        clock, helper = Clock(), Helper()
        reading, stopped = threading.Event(), threading.Event()
        service, stop = self.lane(Slow({}), clock, helper)

        def read():
            reading.set()
            assert stopped.wait(10)
            service._commands.checkpoint()

        helper.read, helper.stop = read, stopped.set
        failure = []

        def look():
            try:
                service.call("tree", {}, 1)
            except RpcError as error:
                failure.append(error.code)

        looking = threading.Thread(target=look, daemon=True)
        looking.start()
        self.assertTrue(reading.wait(10))
        clock.time = 5
        self.assertEqual(stop.call("interrupt", {}, 5), {"idle": True})
        looking.join(10)
        self.assertEqual((failure, clock.time), (["interrupted"], 5))

    def test_waits_for_nothing_after_a_call_that_ended_by_itself(self):
        clock = Clock()
        service, stop = self.lane(Slow({"shell input ": "", "dumpsys window displays": "cur=1080x2400", "dumpsys activity": ""}),
                                  clock)
        swipe = {"kind": "swipe", "from": {"x": 1, "y": 9}, "to": {"x": 1, "y": 1}, "duration_ms": 6000}
        service.call("input", swipe, 0)
        before = clock.time
        stop.call("interrupt", {}, before)
        self.assertEqual(clock.time, before)

    def test_refuses_what_was_asked_before_it_and_takes_what_comes_after(self):
        clock = Clock()
        service, stop = self.lane(Slow({"shell input ": "", "dumpsys activity": ""}), clock)
        clock.time = 5
        stop.call("interrupt", {}, 5)
        with self.assertRaises(RpcError) as caught:
            service.call("input", {"kind": "key", "keys": ["back"]}, 4)
        self.assertEqual(caught.exception.code, "interrupted")
        service.call("input", {"kind": "key", "keys": ["back"]}, 6)

    def test_says_when_the_lane_does_not_come_to_rest(self):
        clock = Clock()
        slow = Slow({"dumpsys activity": ""}, obeys=False)
        slow.answers["shell input "] = slow.wait
        slow.on_kill = lambda: setattr(clock, "time", clock.time + 4)
        service, stop = self.lane(slow, clock)
        thread, _ = self.begin(service, {"kind": "key", "keys": ["back"]}, 1)
        self.assertTrue(slow.began.wait(10))
        self.assertEqual(stop.call("interrupt", {}, 0), {"idle": False})
        self.assertGreaterEqual(clock.time, HALT_WAIT_S)
        slow.killed.set()
        thread.join(10)

    def test_waits_for_a_finger_that_android_still_moves(self):
        clock = Clock()
        slow = Slow({"dumpsys window displays": "cur=1080x2400", "dumpsys activity": ""})
        slow.answers["shell input "] = slow.wait
        service, stop = self.lane(slow, clock)
        swipe = {"kind": "swipe", "from": {"x": 1, "y": 9}, "to": {"x": 1, "y": 1}, "duration_ms": 6000}
        thread, _ = self.begin(service, swipe, 1)
        self.assertTrue(slow.began.wait(10))
        self.assertEqual(stop.call("interrupt", {}, 0), {"idle": True})
        self.assertGreaterEqual(clock.time, 6.5)
        thread.join(10)

    def test_waits_for_the_end_of_the_longest_swipe(self):
        clock = Clock()
        slow = Slow({"dumpsys window displays": "cur=1080x2400", "dumpsys activity": ""})
        slow.answers["shell input "] = slow.wait
        service, stop = self.lane(slow, clock)
        swipe = {"kind": "swipe", "from": {"x": 1, "y": 9}, "to": {"x": 1, "y": 1}, "duration_ms": 10_000}
        thread, _ = self.begin(service, swipe, 1)
        self.assertTrue(slow.began.wait(10))
        self.assertEqual(stop.call("interrupt", {}, 0), {"idle": True})
        thread.join(10)

    def test_leaves_a_picture_alone_that_is_taken_meanwhile(self):
        clock, taking, taken = Clock(), threading.Event(), threading.Event()
        slow = Slow({"dumpsys activity": ""})
        slow.answers["shell input "] = slow.wait
        service, stop = self.lane(slow, clock)

        def shoot():
            taking.set()
            assert taken.wait(10)
            return STILL

        looking_helper = Helper()
        looking_helper.shoot = shoot
        watching = BoundedCommands(Commands({}), clock)
        watch = WatchService(Power(), clock, watching, looking_helper, service)
        thread, failure = self.begin(service, {"kind": "key", "keys": ["back"]}, 1)
        shots = []
        looking = threading.Thread(target=lambda: shots.append(watch.call("still", {}, 0)), daemon=True)
        looking.start()
        self.assertTrue(slow.began.wait(10) and taking.wait(10))
        clock.time = 5
        self.assertEqual(stop.call("interrupt", {}, 5), {"idle": True})
        taken.set()
        looking.join(10)
        thread.join(10)
        self.assertEqual([shot["state"] for shot in shots], ["running"])
        self.assertEqual([error.code for error in failure], ["interrupted"])
        self.assertEqual((watching._commands.kills, looking_helper.stops), (0, 0))

    def test_does_not_wait_when_nothing_runs(self):
        clock = Clock()
        _, stop = self.lane(Slow({}), clock)
        self.assertEqual(stop.call("interrupt", {}, 0), {"idle": True})
        self.assertEqual(clock.time, 0)
        self.assertGreater(INTERRUPT_BUDGET_S["interrupt"], HALT_WAIT_S)


class SystemCommandsTest(unittest.TestCase):
    def test_kills_the_command_that_runs(self):
        commands, results = SystemCommands(), []
        thread = threading.Thread(target=lambda: results.append(commands.run(["sleep", "20"], 30)), daemon=True)
        started = time.monotonic()
        thread.start()
        while thread.is_alive() and time.monotonic() - started < 10:
            commands.kill()
            thread.join(0.05)
        self.assertLess(results[0].code, 0)
        self.assertLess(time.monotonic() - started, 5)
        commands.kill()

    def test_interrupts_a_real_command_through_the_service(self):
        clock = SystemClock()
        commands = BoundedCommands(SystemCommands(), clock)
        commands.begin(clock.now(), 30)
        failure = []

        def work():
            try:
                commands.run(["sleep", "20"], 30)
            except RpcError as error:
                failure.append(error.code)

        thread = threading.Thread(target=work, daemon=True)
        thread.start()
        time.sleep(0.2)
        commands.stop()
        thread.join(5)
        self.assertEqual(failure, ["interrupted"])


unittest.main()
