import hashlib
import json
import os
import sys
import tempfile
import threading
import time
import unittest

sys.path[:0] = sys.argv.pop(1).split(":")

from dsh_android_device.adb import Adb
from dsh_android_device.commands import BoundedCommands, Result
from dsh_android_device.errors import RpcError
from dsh_android_device.helper import MAX_CRASHES, PROTOCOL, Helper, HelperPackage, HelperProcess
from dsh_android_device.pipes import LineProcess, ProcessEnded
from fakes import Clock, Commands, node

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

    @property
    def alive(self):
        return not self.ended and not self.closed

    def send(self, line):
        request = json.loads(line)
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

    def write(self, data):
        with open(os.path.join(self.directory, "dsh-android-helper.jar"), "wb") as jar:
            jar.write(data)
        with open(os.path.join(self.directory, "helper.json"), "w") as facts:
            json.dump({"jar": "dsh-android-helper.jar", "sha256": SHA}, facts)

    def helper(self, lines, device=None):
        self.device = device or Device(JAR)
        self.commands = Commands({"boot_id": lambda _: self.boot, "sha256sum": self.device.sum, " push ": self.device.push, "rm -f": ""})
        self.bounded = BoundedCommands(self.commands, self.clock)
        self.bounded.begin(0, 60)
        self.spawned = []

        def spawn(argv):
            self.spawned.append(argv)
            return lines.pop(0)

        adb = Adb(self.bounded, "adb", "serial-1")
        return Helper(HelperProcess(adb, self.bounded, HelperPackage(self.directory), spawn))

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
            self.assertEqual(self.commands.sent(" push ")[0].split(" ")[-1], PLACE)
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
            helper.stop_reading()
            reading.join(10)
            self.assertEqual([error.code for error in failure], ["interrupted"])
            self.assertNotIn("hunter2", failure[0].message)
            self.assertTrue(line.closed)
            self.bounded.begin(self.clock.time + 0.5, 60)
        self.assertEqual(helper.read(), [])

    def test_lets_a_text_and_an_idle_helper_be_when_a_reading_is_to_stop(self):
        line = Line(lambda request: helper.stop_reading() or {"result": {"lines": 1} if request["method"] == "type" else {"nodes": []}})
        helper = self.helper([line])
        helper.stop_reading()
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

    def test_uses_no_helper_again_that_was_ended_as_its_answer_came(self):
        ended = Line(lambda _: helper.stop_reading() or {"result": {"nodes": []}})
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
        line = Line(lambda _: {"result": {"lines": 1}})
        helper = self.helper([line])
        helper.type("ab\n\ncd\n", True)
        self.assertEqual([request["params"] for request in line.sent],
                         [{"text": "ab\n\ncd\n", "replace": True}, {"text": "\ncd\n", "replace": False},
                          {"text": "cd\n", "replace": False}])
        line = Line(lambda _: {"result": {"lines": 3}})
        self.helper([line]).type("ab\ncd\n", False)
        self.assertEqual(len(line.sent), 1)
        for lines in (0, 4, None, True):
            self.refuses("unexpected_output", lambda: self.helper([Line(lambda _: {"result": {"lines": lines}})]).type("a\nb", False))

    def test_says_which_line_did_not_go_in(self):
        answers = [{"result": {"lines": 1}}, {"error": {"code": "no_text_field", "message": "nothing was typed here"}}]
        helper = self.helper([Line(lambda _: answers.pop(0))])
        message = self.refuses("no_text_field", lambda: helper.type("ab\nhunter2", False))
        self.assertTrue(message.startswith("line 2: "))
        self.assertIn("1 before it", message)

    def test_types_nothing_after_a_person_stopped_it(self):
        def stopped(_):
            self.clock.time = 5
            self.bounded.stop()
            return {"result": {"lines": 1}}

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
        self.assertEqual(waits[-1], 3)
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
        helper = self.helper([Line(lambda _: {"result": {"lines": 1}})])
        helper.type("hunter2", False)
        self.assertNotIn("hunter2", json.dumps([self.spawned, self.commands.argvs]))


class LineProcessTest(unittest.TestCase):
    def test_talks_line_by_line_and_keeps_what_was_said_aside(self):
        line = LineProcess([sys.executable, "-I", "-c", "import sys\nfor line in sys.stdin:\n"
                            " sys.stderr.write('aside\\n'); sys.stderr.flush(); sys.stdout.write(line * 2); sys.stdout.flush()"])
        self.assertTrue(line.alive)
        line.send("日本 😀")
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
            line.send("x")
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


unittest.main()
