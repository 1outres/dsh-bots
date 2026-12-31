import hashlib
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

sys.path[:0] = sys.argv.pop(1).split(":")

from dsh_android_device.adb import Adb
from dsh_android_device.commands import BoundedCommands, Result, SystemClock, SystemCommands
from dsh_android_device.errors import RpcError
from dsh_android_device.helper import MAX_CRASHES, PROTOCOL, Helper, HelperPackage, HelperProcess
from dsh_android_device.limits import CALL_BUDGET_S, HALT_WAIT_S, HELPER_CLIPBOARD_S, MAX_CLIPBOARD_CHARS
from dsh_android_device.pipes import LineProcess, ProcessEnded
from dsh_android_device.service import AndroidService
from dsh_android_device.snapshots import SnapshotStore
from dsh_android_device.watch import WatchService
from fakes import Clock, Commands, Power, node

JAR = b"the helper"
SHA = hashlib.sha256(JAR).hexdigest()
PLACE = f"/data/local/tmp/dsh-android-helper-{SHA}.jar"
HELLO = json.dumps({"protocol": PROTOCOL})


class Device:
    def __init__(self, content=None, keeps=lambda data: data):
        self.content = content
        self.keeps = keeps
        self.pushes = 0

    def sum(self, _):
        if self.content is None:
            return ""
        return f"{hashlib.sha256(self.content).hexdigest()}  {PLACE}\n"

    def push(self, _):
        self.pushes += 1
        self.content = self.keeps(JAR)
        return ""


class Line:
    def __init__(self, answers, hello=HELLO):
        self.answers = answers
        self.waiting = [] if hello is None else [hello]
        self.sent = []
        self.ended = False
        self.closed = False
        self.said = "s_gl noise"
        self.killed = threading.Event()
        self.writing = threading.Event()
        self.stuck = False
        self.stops = []

    @property
    def alive(self):
        return not self.ended and not self.closed

    def send(self, line, timeout):
        if self.stuck:
            self.writing.set()
            if not self.killed.wait(0 if timeout < 1 else 10):
                raise TimeoutError
            raise ProcessEnded("exit -9: hunter2")
        request = json.loads(line)
        if "stop" in request:
            self.stops.append(request["stop"])
            return
        self.sent.append(request)
        answer = self.answers(request)
        if isinstance(answer, Exception):
            self.waiting.append(answer)
        elif isinstance(answer, dict):
            self.waiting.append(json.dumps({"id": request["id"], **answer}))
        else:
            self.waiting.append(answer)

    def receive(self, timeout):
        if not self.waiting:
            raise TimeoutError
        answer = self.waiting.pop(0)
        if isinstance(answer, Exception):
            self.ended = isinstance(answer, ProcessEnded)
            raise answer
        return answer

    def kill(self):
        self.killed.set()

    def close(self):
        self.closed = True


class Stuck(Line):
    def __init__(self):
        super().__init__(lambda _: None)
        self.reading = threading.Event()

    def receive(self, timeout):
        if self.waiting[0] is not None:
            return super().receive(timeout)
        self.reading.set()
        assert self.killed.wait(10)
        self.ended = True
        raise ProcessEnded("exit -9: hunter2")


class HelperTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = directory.name
        self.write(JAR)
        self.clock = Clock()
        self.boot = "boot-1\n"
        self.ends_after = None

    def write(self, data):
        with open(os.path.join(self.directory, "dsh-android-helper.jar"), "wb") as jar:
            jar.write(data)
        with open(os.path.join(self.directory, "helper.json"), "w") as facts:
            json.dump({"jar": "dsh-android-helper.jar", "sha256": SHA}, facts)

    def helper(self, lines, device=None):
        self.device = device or Device(JAR)
        self.commands = Commands({"boot_id": lambda _: self.boot, "sha256sum": self.device.sum, " push ": self.device.push, "mv -f": "", "find ": "", "rm -f": ""})
        self.bounded = BoundedCommands(self.commands, self.clock)
        self.bounded.begin(0, 60)
        self.spawned = []

        def spawn(argv):
            self.spawned.append(argv)
            return lines.pop(0)

        adb = Adb(self.bounded, "adb", "serial-1")
        return Helper(HelperProcess(adb, self.bounded, HelperPackage(self.directory), spawn, self.ends_after))

    def refuses(self, code, work):
        with self.assertRaises(RpcError) as caught:
            work()
        self.assertEqual(caught.exception.code, code, caught.exception.message)
        self.assertNotIn("hunter2", caught.exception.message)
        return caught.exception.message

    def test_starts_once_from_the_checked_file_and_reads(self):
        line = Line(lambda _: {"result": {"nodes": [node(name="OK")]}})
        helper = self.helper([line])
        for _ in range(2):
            self.assertEqual(helper.read()[0].identity.name, "OK")
        self.assertEqual(self.spawned, [["adb", "-s", "serial-1", "shell",
                                        f"CLASSPATH={PLACE} exec app_process / dsh.helper.Main"]])
        self.assertEqual([request["method"] for request in line.sent], ["read", "read"])
        self.assertNotEqual(line.sent[0]["id"], line.sent[1]["id"])
        self.assertEqual(self.device.pushes, 0)

    def test_puts_the_file_there_when_it_is_missing_or_another_and_removes_old_ones(self):
        for content in (None, b"broken"):
            helper = self.helper([Line(lambda _: {"result": {"nodes": []}})], Device(content))
            helper.read()
            self.assertEqual(self.device.pushes, 1)
            self.assertEqual(len(self.commands.sent("rm -f")), 1)

    def test_never_starts_a_file_that_is_not_the_checked_one(self):
        helper = self.helper([], Device(None, keeps=lambda data: data[:-1]))
        self.refuses("helper_incompatible", helper.read)
        self.write(b"cut")
        helper = self.helper([], Device(None))
        self.refuses("helper_unavailable", helper.read)
        self.assertEqual((self.device.pushes, self.spawned), (0, []))

    def test_says_why_it_cannot_be_put_or_started(self):
        helper = self.helper([], Device(None))
        self.commands.answers[" push "] = Result(1, b"", "No space left on device")
        self.assertIn("No space left", self.refuses("helper_unavailable", helper.read))
        ended = Line(None, hello=None)
        ended.waiting = [ProcessEnded("Error: could not find class")]
        self.assertIn("could not find class", self.refuses("helper_unavailable", self.helper([ended]).read))
        silent = Line(None, hello=None)
        self.refuses("helper_unavailable", self.helper([silent]).read)
        self.assertTrue(silent.closed)
        self.refuses("helper_unavailable", self.helper([Line(None, hello="Killed")]).read)
        self.refuses("helper_incompatible", self.helper([Line(None, hello='{"protocol":99}')]).read)

    def test_does_not_repeat_what_ran_when_it_crashed_but_starts_for_the_next_call(self):
        crashing = Line(lambda _: ProcessEnded("hunter2"))
        helper = self.helper([crashing, Line(lambda _: {"result": {"nodes": []}})])
        self.assertIn("may have been done", self.refuses("helper_crashed", lambda: helper.type("hunter2", False)))
        self.assertEqual(len(self.spawned), 1)
        self.assertEqual(helper.read(), [])
        self.assertEqual(len(self.spawned), 2)

    def test_starts_again_without_a_word_when_it_ended_while_nothing_ran(self):
        first = Line(lambda _: {"result": {"nodes": []}})
        helper = self.helper([first, Line(lambda _: {"result": {"nodes": []}})])
        helper.read()
        first.ended = True
        self.assertEqual(helper.read(), [])

    def test_stops_starting_after_crashes_in_a_row(self):
        crash = lambda: Line(lambda _: ProcessEnded("x"))
        lines = [crash(), crash(), Line(lambda request: {"result": {"nodes": []}} if request["id"] == 3 else ProcessEnded("x"))]
        lines += [crash() for _ in range(2 * MAX_CRASHES)]
        helper = self.helper(lines)
        for _ in range(2):
            self.refuses("helper_crashed", helper.read)
        helper.read()
        for _ in range(MAX_CRASHES):
            self.refuses("helper_crashed", helper.read)
        begun = len(self.spawned)
        for _ in range(2):
            self.assertIn("in a row", self.refuses("helper_unavailable", helper.read))
        self.assertEqual(len(self.spawned), begun)
        self.boot = "boot-2\n"
        for _ in range(MAX_CRASHES):
            self.refuses("helper_crashed", helper.read)
        self.assertIn("restarts", self.refuses("helper_unavailable", helper.read))

    def test_counts_no_crash_of_an_earlier_start_of_android(self):
        crash = lambda: Line(lambda _: ProcessEnded("x"))
        helper = self.helper([crash() for _ in range(MAX_CRASHES + 1)])
        for _ in range(MAX_CRASHES - 1):
            self.refuses("helper_crashed", helper.read)
        self.boot = "boot-2\n"
        for _ in range(2):
            self.refuses("helper_crashed", helper.read)

    def test_starts_again_however_often_a_slow_screen_gave_no_answer(self):
        helper = self.helper([Line(lambda _: TimeoutError()) for _ in range(MAX_CRASHES + 2)])
        for _ in range(MAX_CRASHES + 2):
            self.refuses("timed_out", helper.read)

    def test_ends_a_reading_that_is_stuck_when_a_person_takes_over(self):
        lines = [Stuck() for _ in range(MAX_CRASHES + 1)]
        helper = self.helper([*lines, Line(lambda _: {"result": {"nodes": []}})])
        for number, line in enumerate(lines):
            failure = []

            def read():
                try:
                    helper.read()
                except RpcError as error:
                    failure.append(error)

            reading = threading.Thread(target=read, daemon=True)
            reading.start()
            self.assertTrue(line.reading.wait(10))
            self.clock.time = number + 1
            if number % 2 == 0:
                self.bounded.stop()
            helper.stop()
            reading.join(10)
            self.assertEqual([error.code for error in failure], ["interrupted"])
            self.assertNotIn("hunter2", failure[0].message)
            self.assertTrue(line.closed)
            self.bounded.begin(self.clock.time + 0.5, 60)
        self.assertEqual(helper.read(), [])

    def test_lets_a_text_and_an_idle_helper_be_when_a_reading_is_to_stop(self):
        line = Line(lambda request: helper.stop() or {"result": {"lines": 1, "clipboard_kept": True, "exact": True} if request["method"] == "type" else {"nodes": []}})
        helper = self.helper([line])
        helper.stop()
        helper.type("x", False)
        self.assertFalse(line.killed.is_set())

    def test_starts_another_helper_after_one_that_said_goodbye(self):
        gone = {"error": {"code": "helper_failed", "message": "m"}, "last": True}
        lines = [Line(lambda _: gone) for _ in range(MAX_CRASHES + 1)]
        helper = self.helper([*lines, Line(lambda _: {"result": {"nodes": []}})])
        for line in lines:
            self.refuses("helper_failed", helper.read)
            self.assertTrue(line.closed)
        self.assertEqual(helper.read(), [])

    def test_tells_the_helper_to_stop_only_the_text_it_puts_in(self):
        line = Line(lambda request: helper.stop() or {"error": {"code": "interrupted", "message": "stopped"}})
        helper = self.helper([line])
        self.refuses("interrupted", lambda: helper.type("hunter2", False))
        self.assertEqual(line.stops, [line.sent[0]["id"]])
        self.assertFalse(line.killed.is_set())
        helper.stop()
        self.assertEqual(len(line.stops), 1)

    def test_ends_a_helper_that_does_not_take_its_request_when_a_person_takes_over(self):
        line = Line(None)
        helper = self.helper([line, Line(lambda _: {"result": {"nodes": []}})])
        line.stuck = True
        failure = []

        def work():
            try:
                helper.set_clipboard("hunter2")
            except RpcError as error:
                failure.append(error)

        setting = threading.Thread(target=work, daemon=True)
        setting.start()
        self.assertTrue(line.writing.wait(10))
        self.clock.time = 1
        self.bounded.stop()
        helper.stop()
        setting.join(10)
        self.assertEqual([error.code for error in failure], ["interrupted"])
        self.assertNotIn("hunter2", failure[0].message)
        self.bounded.begin(2, 60)
        self.assertEqual(helper.read(), [])

    def test_uses_no_helper_again_that_was_ended_as_its_answer_came(self):
        ended = Line(lambda _: helper.stop() or {"result": {"nodes": []}})
        helper = self.helper([ended, Line(lambda _: {"result": {"nodes": []}})])
        self.assertEqual(helper.read(), [])
        self.assertTrue(ended.closed)
        self.assertEqual(helper.read(), [])
        self.assertEqual(len(self.spawned), 2)

    def test_ends_a_helper_that_does_not_answer_or_answers_nonsense(self):
        for answer, code in ((TimeoutError(), "timed_out"), ("hunter2", "helper_crashed"), ('{"id":99,"result":{}}', "helper_crashed"),
                             ('{"id":1}', "helper_crashed"), ("[]", "helper_crashed")):
            line = Line(lambda _: answer)
            helper = self.helper([line])
            self.refuses(code, lambda: helper.type("hunter2", False))
            self.assertTrue(line.closed)

    def test_passes_on_what_the_helper_refuses(self):
        helper = self.helper([Line(lambda _: {"error": {"code": "automation_busy", "message": "another tool"}})])
        self.assertEqual(self.refuses("automation_busy", helper.read), "another tool")

    def test_types_line_by_line_where_the_field_has_one_line(self):
        line = Line(lambda _: {"result": {"lines": 1, "clipboard_kept": True, "exact": True}})
        helper = self.helper([line])
        helper.type("ab\n\ncd\n", True)
        self.assertEqual([request["params"] for request in line.sent],
                         [{"text": "ab\n\ncd\n", "replace": True}, {"text": "\ncd\n", "replace": False},
                          {"text": "cd\n", "replace": False}])
        line = Line(lambda _: {"result": {"lines": 3, "clipboard_kept": True, "exact": True}})
        self.helper([line]).type("ab\ncd\n", False)
        self.assertEqual(len(line.sent), 1)
        for lines in (0, 4, None, True):
            self.refuses("unexpected_output", lambda: self.helper([Line(lambda _: {"result": {"lines": lines, "clipboard_kept": True, "exact": True}})]).type("a\nb", False))

    def test_says_when_any_line_cost_the_clipboard(self):
        kept = [True, False, True]
        helper = self.helper([Line(lambda _: {"result": {"lines": 1, "clipboard_kept": kept.pop(0), "exact": True}})])
        self.assertEqual(helper.type("a\nb\nc", False), ["clipboard_cleared"])
        exact = [True, False]
        helper = self.helper([Line(lambda _: {"result": {"lines": 1, "clipboard_kept": True, "exact": exact.pop(0)}})])
        self.assertEqual(helper.type("a\nb", False), ["spacing_changed"])
        self.assertEqual(self.helper([Line(lambda _: {"result": {"lines": 1, "clipboard_kept": True, "exact": True}})]).type("a", False), [])
        self.refuses("unexpected_output", lambda: self.helper([Line(lambda _: {"result": {"lines": 1, "clipboard_kept": True}})]).type("a", False))

    def test_sends_keys_in_turns_until_all_are_sent(self):
        line = Line(lambda request: {"result": {"sent": min(4, len(request["params"]["text"]))}})
        self.helper([line]).keys("hunter2 x")
        self.assertEqual([(request["method"], request["params"]["text"]) for request in line.sent],
                         [("keys", "hunter2 x"), ("keys", "er2 x"), ("keys", "x")])
        for sent in (0, 10, None, True):
            self.refuses("unexpected_output", lambda: self.helper([Line(lambda _: {"result": {"sent": sent}})]).keys("hunter2 x"))

    def test_says_how_many_keys_were_sent_when_it_ends_early(self):
        def stopped(_):
            self.clock.time = 5
            self.bounded.stop()
            return {"result": {"sent": 4}}

        def slow(_):
            self.clock.time += 40
            return {"result": {"sent": 4}}

        answers = [{"result": {"sent": 4}}, {"error": {"code": "keys_refused", "message": "Android took no key"}}]
        self.assertIn("after at least 4 of 9", self.refuses("keys_refused", lambda: self.helper([Line(lambda _: answers.pop(0))]).keys("hunter2 x")))
        line = Line(stopped)
        self.refuses("interrupted", lambda: self.helper([line]).keys("hunter2 x"))
        self.assertEqual(len(line.sent), 1)
        self.clock.time = 0
        self.assertIn("after at least 8 of 9", self.refuses("deadline_exceeded", lambda: self.helper([Line(slow)]).keys("hunter2 x")))

    def test_takes_a_picture_and_checks_what_it_got(self):
        good = {"data": "/9g=", "size": [480, 1067], "screen": [1080, 2400], "secure": True}
        helper = self.helper([Line(lambda _: {"result": good})])
        self.assertEqual(helper.still(), {"format": "jpeg", "width": 480, "height": 1067, "bytes": 2, "data": "/9g=",
                                          "secure": True, "screen": {"width": 1080, "height": 2400}})
        for wrong in ({}, {"data": 5}, {"data": "hunter2!"}, {"data": "aGk="}, {"size": [480]}, {"size": [0, 5]}, {"screen": [True, 2]},
                      {"secure": None}, {"secure": 1}):
            self.refuses("unexpected_output", self.helper([Line(lambda _: {"result": {**good, **wrong} if wrong else {}})]).still)
        self.refuses("timed_out", self.helper([Line(lambda _: TimeoutError())]).still)
        self.refuses("helper_crashed", self.helper([Line(lambda _: ProcessEnded("x"))]).still)

    def test_counts_no_crash_of_a_glance_against_the_bot(self):
        lines = [Line(lambda _: ProcessEnded("x")) for _ in range(2 * MAX_CRASHES)]
        helper = self.helper([*lines, Line(lambda _: {"result": {"nodes": []}})])
        for _ in range(MAX_CRASHES + 1):
            self.refuses("helper_crashed", helper.glance)
        for _ in range(MAX_CRASHES - 1):
            self.refuses("helper_crashed", helper.read)
        self.assertEqual(helper.read(), [])

    def test_forgives_the_bot_nothing_because_of_a_glance(self):
        glancing = Line(lambda request: {"result": {"nodes": []}} if len(glancing.sent) == 1 else ProcessEnded("x"))
        lines = [Line(lambda _: ProcessEnded("x")) for _ in range(MAX_CRASHES - 1)]
        helper = self.helper([*lines, glancing])
        for _ in range(MAX_CRASHES - 1):
            self.refuses("helper_crashed", helper.read)
        self.assertEqual(helper.glance(), [])
        self.refuses("helper_crashed", helper.read)
        self.refuses("helper_unavailable", helper.read)

    def test_starts_ahead_of_a_glance_only_when_it_must(self):
        helper = self.helper([Line(lambda _: {"result": {"nodes": []}})])
        helper.prepare()
        helper.prepare()
        helper.glance()
        self.assertEqual(len(self.spawned), 1)

    def test_clears_away_what_a_broken_push_left_but_not_a_push_that_runs(self):
        helper = self.helper([Line(lambda _: {"result": {"nodes": []}})])
        helper.read()
        cleared = self.commands.sent("find /data/local/tmp")
        self.assertEqual(len(cleared), 1)
        self.assertIn("-name 'dsh-android-helper-*.jar.*' -mmin +10", cleared[0])

    def test_can_be_told_to_end_when_nobody_needs_it(self):
        self.ends_after = 60
        helper = self.helper([Line(lambda _: {"result": {"nodes": []}})])
        helper.read()
        self.assertTrue(self.spawned[0][-1].endswith("dsh.helper.Main 60"))

    def test_never_shows_half_of_its_file_to_another_helper_that_starts(self):
        helper = self.helper([Line(lambda _: {"result": {"nodes": []}})], Device(None))
        helper.read()
        pushed = self.commands.sent(" push ")[0].split(" ")[-1]
        self.assertTrue(pushed.startswith(PLACE + "."))
        self.assertFalse(pushed.endswith(".jar"))
        self.assertEqual(len(self.commands.sent(f"mv -f {pushed} {PLACE}")), 1)
        again = self.helper([Line(lambda _: {"result": {"nodes": []}})], Device(None))
        again.read()
        self.assertNotEqual(self.commands.sent(" push ")[0].split(" ")[-1], pushed)

    def test_reads_and_sets_the_clipboard(self):
        line = Line(lambda request: {"result": {"text": "日本", "length": 5} if request["method"] == "clipboard_get" else {}})
        helper = self.helper([line])
        self.assertEqual(helper.clipboard(2), {"text": "日本", "length": 5})
        helper.set_clipboard("hunter2")
        self.assertEqual([request["method"] for request in line.sent], ["clipboard_get", "clipboard_set"])
        self.assertNotIn("hunter2", json.dumps([self.spawned, self.commands.argvs]))
        self.refuses("helper_crashed", lambda: self.helper([Line(lambda _: ProcessEnded("hunter2"))]).set_clipboard("hunter2"))
        for wrong in ({}, {"text": 5, "length": 1}, {"text": "hunter2", "length": 7}, {"text": "ab", "length": 1}):
            self.refuses("unexpected_output", lambda: self.helper([Line(lambda _: {"result": wrong})]).clipboard(2))

    def test_says_which_line_did_not_go_in(self):
        answers = [{"result": {"lines": 1, "clipboard_kept": True, "exact": True}}, {"error": {"code": "no_text_field", "message": "nothing was typed here"}}]
        helper = self.helper([Line(lambda _: answers.pop(0))])
        message = self.refuses("no_text_field", lambda: helper.type("ab\nhunter2", False))
        self.assertTrue(message.startswith("line 2: "))
        self.assertIn("1 before it", message)

    def test_types_nothing_after_a_person_stopped_it(self):
        def stopped(_):
            self.clock.time = 5
            self.bounded.stop()
            return {"result": {"lines": 1, "clipboard_kept": True, "exact": True}}

        line = Line(stopped)
        helper = self.helper([line])
        self.refuses("interrupted", lambda: helper.type("ab\ncd", False))
        self.assertEqual(len(line.sent), 1)
        self.assertTrue(line.alive)

    def test_waits_no_longer_than_the_call_may_take(self):
        waits = []
        line = Line(lambda _: {"result": {"nodes": []}})
        receive = line.receive
        line.receive = lambda timeout: (waits.append(timeout), receive(timeout))[1]
        helper = self.helper([line])
        helper.read()
        self.clock.time = 57
        helper.read()
        self.assertAlmostEqual(waits[-1], 3, 1)
        self.clock.time = 60
        self.refuses("deadline_exceeded", helper.read)
        self.assertTrue(line.alive)

    def test_leaves_no_answer_behind_for_the_next_call(self):
        def slow(_):
            self.clock.time += 61
            return {"result": {"nodes": []}}

        helper = self.helper([Line(slow)])
        helper.read()
        self.bounded.begin(self.clock.time, 60)
        self.assertEqual(helper.read(), [])

    def test_puts_no_typed_text_into_the_arguments_of_a_process(self):
        helper = self.helper([Line(lambda _: {"result": {"lines": 1, "clipboard_kept": True, "exact": True}})])
        helper.type("hunter2", False)
        self.assertNotIn("hunter2", json.dumps([self.spawned, self.commands.argvs]))


class LineProcessTest(unittest.TestCase):
    def test_talks_line_by_line_and_keeps_what_was_said_aside(self):
        line = LineProcess([sys.executable, "-I", "-c", "import sys\nfor line in sys.stdin:\n"
                            " sys.stderr.write('aside\\n'); sys.stderr.flush(); sys.stdout.write(line * 2); sys.stdout.flush()"])
        self.assertTrue(line.alive)
        line.send("日本 😀", 10)
        self.assertEqual((line.receive(10), line.receive(10)), ("日本 😀", "日本 😀"))
        with self.assertRaises(TimeoutError):
            line.receive(0.05)
        line.close()
        self.assertFalse(line.alive)

    def test_says_how_a_process_ended(self):
        line = LineProcess(["sh", "-c", "echo why >&2; exit 3"])
        with self.assertRaises(ProcessEnded) as caught:
            line.receive(10)
        self.assertIn("why", str(caught.exception))
        self.assertFalse(line.alive)
        with self.assertRaises(ProcessEnded):
            line.send("x", 10)
        line.close()

    def test_waits_no_longer_than_told_for_a_process_that_does_not_read(self):
        line = LineProcess(["sleep", "20"])
        started = time.monotonic()
        with self.assertRaises(TimeoutError):
            line.send("語" * 300_000, 0.3)
        self.assertLess(time.monotonic() - started, 3)
        line.close()
        line = LineProcess(["sleep", "20"])
        ended = []

        def write():
            try:
                line.send("語" * 300_000, 20)
            except ProcessEnded:
                ended.append(True)

        writing = threading.Thread(target=write, daemon=True)
        writing.start()
        time.sleep(0.2)
        with self.assertRaises(TimeoutError):
            line.send("stop", 0.2)
        line.kill()
        writing.join(10)
        self.assertEqual(ended, [True])
        line.close()

    def test_sends_a_long_line_whole_to_a_process_that_reads_slowly(self):
        line = LineProcess([sys.executable, "-I", "-c", "import sys, time\ntime.sleep(0.3)\n"
                            "print(len(sys.stdin.buffer.readline()), flush=True)"])
        line.send("語" * 300_000, 10)
        self.assertEqual(line.receive(10), "900001")
        line.close()

    def test_ends_a_process_that_says_too_much_or_ignores_its_input(self):
        line = LineProcess(["sh", "-c", "exec yes | tr -d '\\n'"], max_line=100_000)
        with self.assertRaises(ProcessEnded):
            line.receive(10)
        started = time.monotonic()
        line = LineProcess(["sleep", "20"])
        line.close()
        self.assertFalse(line.alive)
        self.assertLess(time.monotonic() - started, 5)


STUCK_ADB = """#!/bin/sh
case "$4" in
  *boot_id*) echo boot-1;;
  sha256sum*) echo "%s  x";;
  CLASSPATH*) echo '{"protocol": %d}'; exec sleep 60;;
  *) echo mCurrentFocus;;
esac
"""


SLOW_ADB = """#!/bin/sh
case "$4" in
  *boot_id*) echo boot-1;;
  sha256sum*) echo "%s  x";;
  CLASSPATH*) echo x >> %s; exec %s -I -u -c '
import json, sys, time
time.sleep(%s)
print(json.dumps({"protocol": %d}))
for line in sys.stdin:
    time.sleep(%s)
    print(json.dumps({"id": json.loads(line)["id"], "result": {"nodes": []}}))
';;
  *) echo mCurrentFocus;;
esac
"""


class StuckDeviceTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        place = directory.name
        with open(os.path.join(place, "h.jar"), "wb") as jar:
            jar.write(JAR)
        with open(os.path.join(place, "helper.json"), "w") as facts:
            json.dump({"jar": "h.jar", "sha256": SHA}, facts)
        adb = os.path.join(place, "adb")
        with open(adb, "w") as script:
            script.write(STUCK_ADB % (SHA, PROTOCOL))
        os.chmod(adb, 0o755)
        self.clock = SystemClock()
        commands = BoundedCommands(SystemCommands(), self.clock)
        device = Adb(commands, adb, "serial-1")
        self.helper = Helper(HelperProcess(device, commands, HelperPackage(place)))
        self.service = AndroidService(device, Power(), self.clock, SnapshotStore(), commands, self.helper)
        self.watch = WatchService(Power(), self.clock, BoundedCommands(SystemCommands(), self.clock), None, self.service)
        self.adb, self.starts = adb, os.path.join(place, "starts")
        self.text = "語" * MAX_CLIPBOARD_CHARS

    def outline(self):
        with mock.patch("dsh_android_device.service.GLANCE_S", 0.6):
            return self.watch.call("outline", {}, self.clock.now())

    def started(self):
        with open(self.starts) as starts:
            return len(starts.readlines())

    def slow(self, start, read):
        with open(self.adb, "w") as script:
            script.write(SLOW_ADB % (SHA, self.starts, sys.executable, start, PROTOCOL, read))

    def test_lists_the_elements_after_a_start_that_takes_longer_than_a_reading_may(self):
        self.slow(1.2, 0)
        self.assertEqual(self.outline()["state"], "read")
        self.assertEqual(self.started(), 1)

    def test_leaves_a_device_alone_that_reads_too_slowly_for_the_panel(self):
        self.slow(0, 1.2)
        self.assertIn("timed_out", self.outline()["problem"])
        began = time.monotonic()
        for _ in range(5):
            self.assertIn("timed_out", self.outline()["problem"])
        self.service.call("input", {"kind": "key", "keys": ["back"]}, self.clock.now())
        self.assertLess(time.monotonic() - began, 1)
        self.assertEqual(self.started(), 1)
        self.assertEqual(self.service.call("tree", {}, self.clock.now())["nodes"], 0)

    def set_clipboard(self, seconds):
        received = self.clock.now() - CALL_BUDGET_S["clipboard_set"] + seconds
        with self.assertRaises(RpcError) as caught:
            self.service.call("clipboard_set", {"text": self.text}, received)
        return caught.exception.code

    def test_gives_up_in_time_and_takes_the_next_call(self):
        started = time.monotonic()
        self.assertEqual(self.set_clipboard(1), "timed_out")
        self.assertLess(time.monotonic() - started, 5)
        self.service.call("input", {"kind": "key", "keys": ["back"]}, self.clock.now())

    def test_lets_a_person_take_over_meanwhile(self):
        self.assertLess(HELPER_CLIPBOARD_S, HALT_WAIT_S)
        codes = []
        setting = threading.Thread(target=lambda: codes.append(self.set_clipboard(30)), daemon=True)
        setting.start()
        time.sleep(0.4)
        started = time.monotonic()
        self.assertTrue(self.service.halt(HALT_WAIT_S))
        self.assertLess(time.monotonic() - started, 4)
        setting.join(10)
        self.assertEqual(codes, ["interrupted"])


unittest.main()
