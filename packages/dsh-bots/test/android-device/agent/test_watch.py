import io
import json
import sys
import threading
import unittest

sys.path[:0] = sys.argv.pop(1).split(":")

from dsh_android_device.adb import Adb
from dsh_android_device.commands import BoundedCommands, Result
from dsh_android_device.errors import RpcError
from dsh_android_device.limits import CALL_BUDGET_S, WATCH_BUDGET_S
from dsh_android_device.server import converse
from dsh_android_device.service import AndroidService
from dsh_android_device.snapshots import SnapshotStore
from dsh_android_device.watch import WatchService
from fakes import STILL, Clock, Commands, Helper, Power

def lane(helper, clock, power=None):
    return WatchService(power or Power(), clock, BoundedCommands(Commands({}), clock), helper, None)


class StillTest(unittest.TestCase):
    def test_takes_the_picture_through_the_helper_and_no_command(self):
        self.assertEqual(lane(Helper(), Clock()).call("still", {}, 0), {"state": "running", **STILL})

    def test_looks_at_no_screen_that_is_off_and_starts_nothing(self):
        for state in ("stopped", "booting"):
            power, helper = Power(state), Helper()
            helper.shoot = lambda: self.fail("it took a picture")
            self.assertEqual(lane(helper, Clock(), power).call("still", {}, 0), {"state": state})
            self.assertEqual(power.now, state)

    def test_passes_on_why_there_is_no_picture(self):
        helper = Helper()

        def refuse():
            raise RpcError("helper_unavailable", "it did not start")

        helper.shoot = refuse
        with self.assertRaises(RpcError) as caught:
            lane(helper, Clock()).call("still", {}, 0)
        self.assertEqual(caught.exception.code, "helper_unavailable")


class LanesTest(unittest.TestCase):
    def talk(self, services):
        requests, here = Requests(), Replies()
        talk = threading.Thread(target=converse, args=(services, requests, here), daemon=True)
        talk.start()
        return requests, here, talk

    def test_answers_a_still_while_a_long_input_runs(self):
        clock, release, began = Clock(), threading.Event(), threading.Event()

        def slow(_):
            began.set()
            assert release.wait(10)
            return ""

        commands = BoundedCommands(Commands({"shell input ": slow, "dumpsys activity": ""}), clock)
        operate = AndroidService(Adb(commands, "adb", "serial-1"), Power(), clock, SnapshotStore(), commands, Helper())
        requests, replies, talk = self.talk((operate, lane(Helper(), clock)))
        requests.put(1, "input", {"kind": "key", "keys": ["back"]})
        self.assertTrue(began.wait(10))
        requests.put(2, "still")
        requests.put(3, "nope")
        requests.put(4, "still")
        self.assertEqual([replies.next()["id"], replies.next()["id"]], [2, 4])
        release.set()
        self.assertEqual([replies.next()["id"], replies.next()["id"]], [1, 3])
        requests.close()
        talk.join(10)
        self.assertFalse(talk.is_alive())

    def test_keeps_the_time_of_one_lane_apart_from_the_other(self):
        clock = Clock()
        seen = Commands({"shell input ": "", "dumpsys activity": ""})
        operating, watching = BoundedCommands(seen, clock), BoundedCommands(seen, clock)
        operate = AndroidService(Adb(operating, "adb", "s"), Power(), clock, SnapshotStore(), operating, Helper())
        helper = Helper()
        helper.shoot = lambda: watching.left() and STILL
        watch = WatchService(Power(), clock, watching, helper, operate)
        watch.call("still", {}, clock.now())
        clock.time += WATCH_BUDGET_S["still"] + 1
        operate.call("input", {"kind": "key", "keys": ["back"]}, 0)
        with self.assertRaises(RpcError) as caught:
            watch.call("still", {}, 0)
        self.assertEqual(caught.exception.code, "deadline_exceeded")
        operate.call("input", {"kind": "key", "keys": ["back"]}, 0)
        self.assertNotIn("still", CALL_BUDGET_S)


class ParseTest(unittest.TestCase):
    def test_goes_on_after_lines_that_are_no_requests(self):
        lines = [b'\xff\xfe{"id":1}\n', b'{"id":"\xc3\x28"}\n', b"[" * 100_000 + b"\n", b"nope\n", b'["still"]\n',
                 b'{"id":7,"method":"still"}\n']
        out = io.BytesIO()
        converse((lane(Helper(), Clock()),), io.BytesIO(b"".join(lines)), out)
        replies = [json.loads(line) for line in out.getvalue().splitlines()]
        self.assertEqual([reply["error"]["code"] for reply in replies[:-1]], ["invalid_params"] * 5)
        self.assertEqual((replies[-1]["id"], replies[-1]["result"]["state"]), (7, "running"))


class Requests:
    def __init__(self):
        self.lines = []
        self.ready = threading.Condition()

    def put(self, number, method, p=None):
        self._add(json.dumps({"id": number, "method": method, "params": p or {}}).encode() + b"\n")

    def close(self):
        self._add(b"")

    def _add(self, line):
        with self.ready:
            self.lines.append(line)
            self.ready.notify()

    def readline(self, _):
        with self.ready:
            assert self.ready.wait_for(lambda: self.lines, 10)
            return self.lines.pop(0)


class Replies:
    def __init__(self):
        self.lines = []
        self.ready = threading.Condition()

    def write(self, line):
        with self.ready:
            self.lines.append(json.loads(line))
            self.ready.notify()

    def flush(self):
        pass

    def next(self):
        with self.ready:
            assert self.ready.wait_for(lambda: self.lines, 10)
            return self.lines.pop(0)


unittest.main()
