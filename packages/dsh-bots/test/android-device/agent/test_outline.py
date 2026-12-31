import json
import sys
import threading
import unittest

sys.path[:0] = sys.argv.pop(1).split(":")

from dsh_android_device import hierarchy, outline
from dsh_android_device.adb import Adb
from dsh_android_device.commands import BoundedCommands
from dsh_android_device.errors import RpcError
from dsh_android_device.interrupt import InterruptService
from dsh_android_device.service import AndroidService
from dsh_android_device.snapshots import SnapshotStore
from dsh_android_device.watch import WatchService
from fakes import Clock, Commands, Helper, Power, node

FORM = [
    node(cls="android.widget.FrameLayout", bounds=(0, 0, 1080, 2400)),
    node(1, cls="android.widget.TextView", text="Set a password", bounds=(0, 100, 1080, 200)),
    node(1, ["clickable", "focused", "password"], (0, 300, 1080, 400), cls="android.widget.EditText", name="Device password",
         text="hunter2"),
    node(1, ["clickable"], (0, 500, 1080, 700), cls="android.widget.LinearLayout"),
    node(2, cls="android.widget.TextView", text="Wi-Fi", bounds=(0, 500, 500, 600)),
    node(2, cls="android.widget.TextView", text="On", bounds=(0, 600, 500, 700)),
    node(2, ["checkable", "checked", "clickable"], (900, 500, 1080, 700), cls="android.widget.Switch"),
    node(1, ["scrollable"], (0, 700, 1080, 900), cls="android.view.View"),
    node(1, ["clickable"], (0, 0, 0, 0), cls="android.widget.Button", text="gone"),
]


class OutlineTest(unittest.TestCase):
    def test_names_what_a_person_can_read_or_press_and_folds_the_rest(self):
        described = outline.describe(hierarchy.parse(FORM))
        self.assertEqual(described, {"omitted": 0, "elements": [
            {"role": "TextView", "label": "Set a password", "states": [], "rect": [0, 100, 1080, 100]},
            {"role": "EditText", "label": "Device password", "states": ["clickable", "focused", "password"], "rect": [0, 300, 1080, 100]},
            {"role": "LinearLayout", "label": "Wi-Fi, On", "states": ["clickable"], "rect": [0, 500, 1080, 200]},
            {"role": "Switch", "label": "", "states": ["checkable", "checked", "clickable"], "rect": [900, 500, 180, 200]}]})
        self.assertNotIn("hunter2", json.dumps(described))

    def test_stays_small(self):
        many = [node(0, ["clickable"], (0, i, 9, i + 9), text="x" * 5000) for i in range(outline.MAX_ELEMENTS + 7)]
        described = outline.describe(hierarchy.parse(many))
        self.assertEqual((len(described["elements"]), described["omitted"]), (outline.MAX_ELEMENTS, 7))
        self.assertEqual(len(described["elements"][0]["label"]), outline.MAX_LABEL + 1)


    def test_names_the_same_element_once(self):
        twice = [node(text="Next"), node(text="Next"), node(text="Next", bounds=(0, 9, 9, 18))]
        self.assertEqual(len(outline.describe(hierarchy.parse(twice))["elements"]), 2)


class WatchTest(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.helper = Helper(FORM)
        self.commands = BoundedCommands(Commands({"dumpsys activity": "", "shell input ": ""}), self.clock)
        self.operate = AndroidService(Adb(self.commands, "adb", "s"), Power(), self.clock, SnapshotStore(), self.commands,
                                      self.helper)

    def watch(self, power=None):
        return WatchService(power or Power(), self.clock, BoundedCommands(Commands({}), self.clock), Helper(), self.operate)

    def test_reads_through_the_helper_that_operates_and_disturbs_no_element_id(self):
        tree = self.operate.call("tree", {"format": "json"}, 0)
        element = tree["tree"]["elements"][1]["id"]
        for _ in range(20):
            answer = self.watch().call("outline", {}, 0)
        self.assertEqual((answer["state"], len(answer["elements"])), ("read", 4))
        self.operate.call("find", {"text": "Wi-Fi"}, 0)
        self.operate._snapshots.resolve(element)

    def test_does_not_wait_long_behind_an_operation(self):
        typing, typed = threading.Event(), threading.Event()

        def type_slowly(text, replace):
            typing.set()
            assert typed.wait(10)
            return []

        self.helper.type = type_slowly
        working = threading.Thread(target=lambda: self.operate.call("input", {"kind": "type", "text": "x"}, 0), daemon=True)
        working.start()
        self.assertTrue(typing.wait(10))
        self.assertEqual(self.watch().call("outline", {}, 0), {"state": "waiting", "problem": None})
        typed.set()
        working.join(10)
        self.assertEqual(self.watch().call("outline", {}, 0)["state"], "read")

    def test_gives_way_to_a_person_who_takes_over(self):
        reading, stopped = threading.Event(), threading.Event()

        def read():
            reading.set()
            assert stopped.wait(10)
            self.commands.checkpoint()

        self.helper.read, self.helper.stop = read, stopped.set
        answers = []
        looking = threading.Thread(target=lambda: answers.append(self.watch().call("outline", {}, 0)), daemon=True)
        looking.start()
        self.assertTrue(reading.wait(10))
        self.assertEqual(InterruptService(self.operate, self.clock).call("interrupt", {}, 0), {"idle": True})
        looking.join(10)
        self.assertEqual(answers, [{"state": "waiting", "problem": None}])

    def test_gives_a_slow_start_a_time_of_its_own(self):
        def start_slowly():
            self.clock.time += 6
            self.commands.checkpoint()
            self.assertGreater(self.commands.left(), 0)

        def read():
            self.clock.time += 4
            self.assertGreater(self.commands.left(), 0)
            return hierarchy.parse(FORM)

        self.helper.prepare, self.helper.read = start_slowly, read
        self.assertEqual(self.watch().call("outline", {}, 0)["state"], "read")

    def test_leaves_the_device_to_others_most_of_the_time_when_reading_is_slow(self):
        reads = []

        def read():
            reads.append(self.clock.time)
            self.clock.time += 3
            return hierarchy.parse(FORM)

        self.helper.read = read
        watch = self.watch()
        self.assertEqual(watch.call("outline", {}, self.clock.time)["state"], "read")
        for _ in range(29):
            self.assertEqual(watch.call("outline", {}, self.clock.time), {"state": "waiting", "problem": None})
            self.clock.time += 1
        self.clock.time += 1
        self.assertEqual(watch.call("outline", {}, self.clock.time)["state"], "read")
        self.assertEqual(len(reads), 2)

    def test_takes_neither_the_wait_nor_the_start_for_slow_reading(self):
        def start_slowly():
            self.clock.time += 6

        self.helper.prepare = start_slowly
        watch = self.watch()
        self.assertEqual(watch.call("outline", {}, 0)["state"], "read")
        self.assertEqual(watch.call("outline", {}, self.clock.time)["state"], "read")

    def test_looks_again_at_once_after_a_person_pressed(self):
        def read():
            self.clock.time += 3
            return hierarchy.parse(FORM)

        self.helper.read = read
        watch = self.watch()
        watch.call("outline", {}, 0)
        self.assertEqual(watch.call("outline", {}, self.clock.time)["state"], "waiting")
        self.operate.pressed_at = self.clock.time
        self.assertEqual(watch.call("outline", {}, self.clock.time)["state"], "read")

    def test_tries_less_often_after_each_failure_and_says_why_meanwhile(self):
        tries = []

        def refuse():
            tries.append(self.clock.time)
            raise RpcError("timed_out", "it did not answer")

        self.helper.read = refuse
        watch = self.watch()
        for _ in range(200):
            self.assertEqual(watch.call("outline", {}, self.clock.time),
                             {"state": "waiting", "problem": "timed_out: it did not answer"})
            self.clock.time += 1
        self.assertEqual(tries, [0, 5, 15, 35, 75, 135, 195])
        self.helper.read = lambda: hierarchy.parse(FORM)
        self.clock.time += 60
        self.assertEqual(watch.call("outline", {}, self.clock.time)["state"], "read")
        self.assertEqual(watch.call("outline", {}, self.clock.time)["state"], "read")

    def test_tries_again_at_once_when_the_screen_was_only_changing(self):
        answers = [RpcError("ui_not_ready", "wait"), None]

        def read():
            answer = answers.pop(0)
            if answer is not None:
                raise answer
            return hierarchy.parse(FORM)

        self.helper.read = read
        watch = self.watch()
        self.assertEqual(watch.call("outline", {}, 0), {"state": "waiting", "problem": "ui_not_ready: wait"})
        self.assertEqual(watch.call("outline", {}, 0)["state"], "read")

    def test_looks_at_no_screen_that_is_off(self):
        self.assertEqual(self.watch(Power("stopped")).call("outline", {}, 0), {"state": "stopped"})


class PressTest(unittest.TestCase):
    NEXT = {"role": "Button", "label": "NEXT", "rect": [796, 2179, 231, 126]}

    def setUp(self):
        self.clock = Clock()
        self.size = "cur=1080x2400"
        self.helper = Helper(lambda: self.screen)
        self.screen = [self.button()]
        self.commands = Commands({"dumpsys window displays": lambda _: self.size, "dumpsys activity": "", "shell input ": ""})
        bounded = BoundedCommands(self.commands, self.clock)
        self.service = AndroidService(Adb(bounded, "adb", "s"), Power(), self.clock, SnapshotStore(), bounded, self.helper)

    def button(self, states=("clickable",), bounds=(796, 2179, 1027, 2305), **change):
        return node(0, states, bounds, **{"cls": "android.widget.Button", "text": "NEXT", **change})

    def press(self, element=None, **more):
        params = {"kind": "press", "element": element or self.NEXT, "expect_screen": {"width": 1080, "height": 2400}, **more}
        return self.service.call("input", params, self.clock.now())

    def refuses(self, code, **params):
        with self.assertRaises(RpcError) as caught:
            self.press(**params)
        self.assertEqual(caught.exception.code, code)
        self.assertNotIn("NEXT", caught.exception.message)
        self.assertEqual(self.commands.sent("shell input"), [])

    def test_taps_the_centre_of_an_element_that_is_still_there(self):
        self.screen = [self.button(("clickable", "focused"))]
        self.clock.time = 7
        self.assertEqual(self.press()["point"], {"x": 911, "y": 2242})
        self.assertEqual(self.service.pressed_at, 7)
        self.assertEqual(len(self.commands.sent("shell input tap 911 2242")), 1)

    def test_taps_nothing_when_the_element_moved_changed_or_went(self):
        for screen in ([], [self.button(bounds=(796, 1422, 1027, 1548))], [self.button(text="PAY")],
                       [self.button(cls="android.widget.TextView")], [self.button(("clickable", "disabled"))], [self.button(())]):
            self.screen = screen
            self.refuses("element_changed")

    def test_taps_nothing_after_the_screen_turned(self):
        self.size = "cur=2400x1080"
        self.refuses("screen_changed")

    def test_refuses_what_names_no_element(self):
        outside = {**self.NEXT, "rect": [1000, 2179, 500, 126]}
        for wrong in (outside, {"role": "Button"}, {**self.NEXT, "rect": [1, 2]}, {**self.NEXT, "rect": [1, 2, 3, True]}, {**self.NEXT, "label": 5}):
            self.refuses("invalid_params", element=wrong)


unittest.main()
