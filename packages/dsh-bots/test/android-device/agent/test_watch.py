import base64
import io
import json
import sys
import threading
import unittest

sys.path[:0] = sys.argv.pop(1).split(":")

from dsh_android_device import still
from dsh_android_device.adb import Adb
from dsh_android_device.commands import BoundedCommands, Result
from dsh_android_device.errors import RpcError
from dsh_android_device.limits import CALL_BUDGET_S, WATCH_BUDGET_S
from dsh_android_device.server import converse
from dsh_android_device.service import AndroidService
from dsh_android_device.snapshots import SnapshotStore
from dsh_android_device.watch import WatchService
from fakes import Clock, Commands, Power

JPEG = b"\xff\xd8\xff\xe0 the whole screen"


class Picture:
    def __init__(self, size):
        self.size = size
        self.reduced = None

    def convert(self, _):
        return self

    def resize(self, size, reducing_gap):
        self.reduced = (size, reducing_gap)
        return Picture(size)

    def save(self, out, form, quality):
        out.write(b"\xff\xd8" + f"{form} {self.size} {quality}".encode())


class Pillow:
    def __init__(self, size=(1080, 2400), broken=False):
        self.size = size
        self.broken = broken

    def open(self, data):
        if self.broken:
            raise OSError("cannot identify image file")
        assert data.read().startswith(b"\xff\xd8")
        return Picture(self.size)


def lane(answers, clock, power=None, pillow=None):
    commands = BoundedCommands(Commands(answers), clock)
    return WatchService(Adb(commands, "adb", "serial-1"), power or Power(), clock, commands, pillow or Pillow())


class StillTest(unittest.TestCase):
    def test_makes_the_shorter_side_480_and_keeps_the_shape(self):
        for size, small in (((1080, 2400), (480, 1067)), ((2400, 1080), (1067, 480)), ((480, 800), (480, 800)),
                            ((320, 640), (320, 640))):
            shot = lane({"screencap -j": JPEG}, Clock(), pillow=Pillow(size)).call("still", {}, 0)
            data = base64.b64decode(shot["data"])
            self.assertEqual((shot["state"], shot["format"], shot["width"], shot["height"]), ("running", "jpeg", *small))
            self.assertEqual(shot["screen"], {"width": size[0], "height": size[1]})
            self.assertEqual((shot["bytes"], data), (len(data), b"\xff\xd8" + f"JPEG {small} 70".encode()))

    def test_looks_at_no_screen_that_is_off_and_starts_nothing(self):
        for state in ("stopped", "booting"):
            power = Power(state)
            self.assertEqual(lane({}, Clock(), power).call("still", {}, 0), {"state": state})
            self.assertEqual(power.now, state)

    def refuses(self, code, service):
        with self.assertRaises(RpcError) as caught:
            service.call("still", {}, 0)
        self.assertEqual(caught.exception.code, code)
        return caught.exception.message

    def test_says_which_program_is_missing_before_it_looks(self):
        service = lane({}, Clock())
        service._pillow = None
        self.assertIn("Pillow", self.refuses("pillow_missing", service))

    def test_refuses_what_is_no_picture(self):
        self.refuses("unexpected_output", lane({"screencap -j": b"usage: screencap"}, Clock()))
        self.refuses("unexpected_output", lane({"screencap -j": b""}, Clock()))
        self.refuses("unexpected_output", lane({"screencap -j": JPEG}, Clock(), pillow=Pillow(broken=True)))

    def test_shrinks_a_real_picture(self):
        self.assertIsNotNone(still.PILLOW, "these tests need Pillow for this Python (python3-pil on Debian and Ubuntu)")
        out = io.BytesIO()
        still.PILLOW.new("RGB", (1080, 2400), (10, 200, 30)).save(out, "JPEG")
        shot = lane({"screencap -j": out.getvalue()}, Clock(), pillow=still.PILLOW).call("still", {}, 0)
        small = still.PILLOW.open(io.BytesIO(base64.b64decode(shot["data"])))
        self.assertEqual((small.format, small.size), ("JPEG", (480, 1067)))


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
        operate = AndroidService(Adb(commands, "adb", "serial-1"), Power(), clock, SnapshotStore(), commands)
        requests, replies, talk = self.talk((operate, lane({"screencap -j": JPEG}, clock)))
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
        seen = Commands({"shell input ": "", "dumpsys activity": "", "screencap -j": JPEG})
        operating, watching = BoundedCommands(seen, clock), BoundedCommands(seen, clock)
        operate = AndroidService(Adb(operating, "adb", "s"), Power(), clock, SnapshotStore(), operating)
        watch = WatchService(Adb(watching, "adb", "s"), Power(), clock, watching, Pillow())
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
        converse((lane({"screencap -j": JPEG}, Clock()),), io.BytesIO(b"".join(lines)), out)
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
