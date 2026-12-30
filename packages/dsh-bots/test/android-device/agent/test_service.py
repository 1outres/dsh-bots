import base64
import json
import os
import re
import socket
import struct
import sys
import tempfile
import threading
import time
import unittest

sys.path[:0] = sys.argv.pop(1).split(":")

from dsh_android_device.adb import Adb
from dsh_android_device.commands import BoundedCommands, Result, SystemCommands
from dsh_android_device.errors import RpcError
from dsh_android_device.limits import CALL_BUDGET_S, MAX_LINE_BREAKS, MAX_TYPED_CHARS
from dsh_android_device.server import serve
from dsh_android_device.service import AndroidService
from dsh_android_device.snapshots import SnapshotStore
from fakes import Clock, Commands, Field, Power


def xml(label="OK", top=100):
    return (f'<hierarchy rotation="0"><node class="android.widget.Button" package="com.x" text="{label}" '
            f'resource-id="com.x:id/ok" content-desc="" enabled="true" clickable="true" '
            f'bounds="[0,{top}][200,{top + 100}]"/></hierarchy>')


PNG = b"\x89PNG\r\n\x1a\n" + struct.pack(">I4sII", 13, b"IHDR", 1080, 2400) + b"rest"


def service(power=None, **answers):
    base = {
        "getprop ro.build.version.release": "16\n",
        "uiautomator dump": "UI hierchary dumped to: /data/local/tmp/dsh-android-ui.xml\n",
        "exec-out cat": xml(),
        "dumpsys window displays": "  init=1080x2400 420dpi cur=1080x2400 app=1080x2274\n",
        "dumpsys activity activities": "  topResumedActivity=ActivityRecord{1a u0 com.x/.Main t9}\n",
        "shell input ": "",
    }
    commands = Commands({**{key.replace("__", " "): value for key, value in answers.items()}, **{
        key: value for key, value in base.items() if key not in {k.replace("__", " ") for k in answers}}})
    clock = Clock()
    bounded = BoundedCommands(commands, clock)
    adb = Adb(bounded, "adb", "serial-1")
    return AndroidService(adb, power or Power(), clock, SnapshotStore(), bounded), commands


ONE_ID = re.compile(r"[0-9a-f]{6}-[0-9]+:[0-9]+")


def id_of(result):
    return ONE_ID.search(json.dumps(result)).group()


HERE = {"package": "com.x", "activity": ".Main"}


class ServiceTest(unittest.TestCase):
    def refuses(self, code, call, params):
        with self.assertRaises(RpcError) as caught:
            call(params)
        self.assertEqual(caught.exception.code, code)
        return caught.exception.message

    def test_status(self):
        agent, _ = service()
        self.assertEqual(agent.status({}), {"state": "running", "android": "16",
                                            "screen": {"width": 1080, "height": 2400}, "foreground": HERE})
        agent, commands = service(Power("stopped"))
        self.assertEqual(agent.status({}), {"state": "stopped"})
        self.assertEqual(commands.calls, [])

    def test_tree_and_find_give_ids(self):
        agent, _ = service()
        tree = agent.tree({})
        self.assertEqual((tree["snapshot"], tree["nodes"]), (1, 1))
        self.assertEqual(tree["tree"], f'[{id_of(tree)}] Button text="OK" id=com.x:id/ok clickable')
        found = agent.find({"text": "ok", "format": "json"})
        self.assertEqual((found["matches"], found["truncated"], found["snapshot"]), (1, False, 2))
        self.assertRegex(found["results"][0]["id"], ONE_ID)
        self.assertNotEqual(id_of(found), id_of(tree))
        self.refuses("invalid_params", agent.find, {})

    def test_says_when_the_screen_does_not_come_to_rest(self):
        agent, _ = service(**{"uiautomator dump": Result(0, b"", "ERROR: could not get idle state.")})
        self.assertIn("{screenshot}", self.refuses("ui_not_idle", agent.tree, {}))
        agent, _ = service(**{"uiautomator dump":
                              Result(0, b"", "ERROR: null root node returned by UiTestAutomationBridge.")})
        self.assertIn("try again", self.refuses("ui_not_ready", agent.tree, {}))
        agent, _ = service(**{"uiautomator dump": Result(137, b"", "Killed")})
        self.assertIn("Killed", self.refuses("command_failed", agent.tree, {}))

    def test_taps_the_centre_of_an_element_that_is_still_there(self):
        agent, commands = service()
        element = id_of(agent.tree({}))
        self.assertEqual(agent.input({"kind": "tap", "at": {"element": element}}),
                         {"foreground": HERE, "point": {"x": 100, "y": 150}})
        self.assertEqual(len(commands.sent("shell input tap 100 150")), 1)

    def test_does_not_tap_when_the_element_moved_or_changed(self):
        screens = [xml(), xml(top=300)]
        agent, commands = service(**{"exec-out cat": lambda _: screens.pop(0)})
        element = id_of(agent.tree({}))
        self.refuses("stale_element", agent.input, {"kind": "tap", "at": {"element": element}})
        self.assertEqual(commands.sent("shell input"), [])

    def test_long_press_and_swipe(self):
        agent, commands = service()
        agent.input({"kind": "tap", "at": {"x": 5, "y": 6}, "duration_ms": 800})
        agent.input({"kind": "swipe", "from": {"x": 5, "y": 900}, "to": {"x": 5, "y": 100}, "duration_ms": 300})
        self.assertEqual([line.split("shell ")[1] for line in commands.sent("shell input")],
                         ["input swipe 5 6 5 6 800", "input swipe 5 900 5 100 300"])

    def test_refuses_points_of_another_screen_size(self):
        agent, commands = service()
        self.refuses("screen_changed", agent.input,
                     {"kind": "tap", "at": {"x": 1, "y": 1}, "expect_screen": {"width": 2400, "height": 1080}})
        self.refuses("invalid_params", agent.input, {"kind": "tap", "at": {"x": 1080, "y": 1}})
        self.assertEqual(commands.sent("shell input"), [])

    def test_refuses_text_it_cannot_type(self):
        agent, commands = service()
        for text in ("日本", "a\tb", "é"):
            self.refuses("unsupported_text", agent.input, {"kind": "type", "text": text})
        self.assertEqual(commands.sent("shell input"), [])

    def test_presses_known_keys_only(self):
        agent, commands = service()
        agent.input({"kind": "key", "keys": ["back", "wake"]})
        self.assertEqual([line.split("shell ")[1] for line in commands.sent("shell input")],
                         ["input keyevent KEYCODE_BACK", "input keyevent KEYCODE_WAKEUP"])
        self.refuses("invalid_params", agent.input, {"kind": "key", "keys": ["back", "rm"]})
        self.assertEqual(len(commands.sent("shell input")), 2)

    def test_screenshot(self):
        agent, _ = service(**{"exec-out screencap": PNG})
        shot = agent.screenshot({})
        self.assertEqual((shot["format"], shot["width"], shot["height"], shot["bytes"]), ("png", 1080, 2400, len(PNG)))
        self.assertEqual(base64.b64decode(shot["data"]), PNG)
        agent, _ = service(**{"exec-out screencap": b"error"})
        self.refuses("unexpected_output", agent.screenshot, {})

    def test_launches_the_app_the_launcher_would(self):
        agent, commands = service(**{"cmd package resolve-activity": "priority=0\ncom.x/.Main$1\n",
                                     "am start": "Status: ok\nComplete\n"})
        self.assertEqual(agent.launch({"package": "com.x"}), {"component": "com.x/.Main$1", "foreground": HERE})
        self.assertTrue(commands.sent("am start")[0].endswith("am start -W -n 'com.x/.Main$1'"))
        agent, _ = service(**{"cmd package resolve-activity": "No activity found\n"})
        self.refuses("not_launchable", agent.launch, {"package": "com.y"})
        self.refuses("invalid_params", agent.launch, {"package": "com.y; reboot"})
        agent, _ = service(**{"cmd package resolve-activity": "com.x/.Main\n",
                              "am start": "Starting: Intent\nError: Activity not started\n"})
        self.refuses("command_failed", agent.launch, {"package": "com.x"})

    def test_installs_and_names_what_changed(self):
        lists = ["package:com.x versionCode:1\n", "package:com.x versionCode:1\npackage:org.new versionCode:42\n"]
        agent, commands = service(**{"pm list packages": lambda _: lists.pop(0), "adb -s serial-1 install": "Success\n"})
        self.assertEqual(agent.install({"path": "/home/bot/workspace/a.apk"}),
                         {"changed": [{"package": "org.new", "version_code": 42}]})
        self.assertEqual(commands.sent(" install "), ["adb -s serial-1 install -r /home/bot/workspace/a.apk"])
        agent, _ = service(**{"pm list packages": "", "adb -s serial-1 install":
                              Result(1, b"", "adb: failed to install a.apk: Failure [INSTALL_FAILED_VERSION_DOWNGRADE]")})
        self.assertIn("VERSION_DOWNGRADE", self.refuses("install_failed", agent.install, {"path": "/a.apk"}))

    def test_an_id_never_means_another_element_after_android_started_again(self):
        power = Power()
        state = {"label": "Cancel"}
        agent, commands = service(power, **{"exec-out cat": lambda _: xml(state["label"])})
        cancel = id_of(agent.tree({}))
        power.now = "stopped"
        state["label"] = "Delete all"
        self.assertTrue(agent.start({})["started"])
        delete = id_of(agent.tree({}))
        self.assertNotEqual(cancel, delete)
        self.refuses("stale_element", agent.input, {"kind": "tap", "at": {"element": cancel}})
        self.assertEqual(commands.sent("shell input"), [])

    def test_an_id_never_means_another_element_after_the_agent_started_again(self):
        before, _ = service(**{"exec-out cat": xml("Cancel")})
        after, commands = service(**{"exec-out cat": xml("Delete all")})
        cancel = id_of(before.tree({}))
        after.tree({})
        self.refuses("stale_element", after.input, {"kind": "tap", "at": {"element": cancel}})
        self.assertEqual(commands.sent("shell input"), [])

    def test_refuses_text_that_takes_too_many_commands_before_typing_any(self):
        agent, commands = service()
        for text in ("\n" * 6, "x" * 201):
            self.refuses("invalid_params", agent.input, {"kind": "type", "text": text})
        self.assertEqual(commands.sent("shell input"), [])

    def test_never_puts_typed_text_into_an_error(self):
        agent, _ = service(**{"exec-out cat": Field().xml(), "shell input ": Result(1, b"", "sh: hunt: not found")})
        self.assertNotIn("hunt", self.refuses("command_failed", agent.input, {"kind": "type", "text": "hunter2"}))

    def test_opens_an_app_whose_activity_is_named_error(self):
        agent, _ = service(**{"cmd package resolve-activity": "com.x/.ErrorReportActivity\n",
                              "am start": "Starting: Intent { cmp=com.x/.ErrorReportActivity }\nStatus: ok\n"})
        self.assertEqual(agent.launch({"package": "com.x"})["component"], "com.x/.ErrorReportActivity")

    def test_keeps_the_largest_answer_the_arguments_allow_within_the_hosts_limit(self):
        nodes = "".join(f'<node class="a.TextView" package="p" text="{chr(92) * 4000}" resource-id="{"r" * 4000}" '
                        f'content-desc="{"d" * 4000}" enabled="true" bounds="[0,{i}][9,{i + 9}]"/>' for i in range(200))
        agent, _ = service(**{"exec-out cat": f"<hierarchy>{nodes}</hierarchy>"})
        for form in ("text", "json"):
            most = {"format": form, "max_text": 4000, "geometry": True}
            tree = agent.tree({**most, "max_nodes": 2000, "max_depth": 64})
            found = agent.find({**most, "role": "TextView", "limit": 200})
            for answer in (tree["tree"], found["results"]):
                size = len(answer) if form == "text" else len(json.dumps(answer, separators=(",", ":")))
                self.assertLess(size, 400_000)
            self.assertIn("more not shown" if form == "text" else "omitted", json.dumps(tree["tree"]))
            self.assertTrue(found["truncated"])

    def test_stops_in_the_middle_when_the_time_of_a_call_is_over(self):
        agent, commands = service()

        def slow(_):
            agent.clock.time += (CALL_BUDGET_S["input"] - 20) / 2
            return ""

        commands.answers["shell input "] = slow
        with self.assertRaises(RpcError) as caught:
            agent.call("input", {"kind": "key", "keys": ["back"] * 20}, agent.clock.now())
        self.assertEqual(caught.exception.code, "deadline_exceeded")
        self.assertEqual(len(commands.sent("shell input")), 3)
        self.assertEqual(commands.timeouts, [30, 30, 20])

    def test_has_time_for_the_longest_text_it_takes_on_a_slow_screen(self):
        field = Field(seconds_per_key=1)
        agent, commands = service(**{"exec-out cat": field.xml})

        def slow_input(line):
            words = line.split(" ")
            agent.clock.time += len(words[-1]) if "input text" in line else 1
            return field.input(line)

        def slow_dump(_):
            agent.clock.time += 3
            return "dumped to: x"

        commands.answers["shell input "] = slow_input
        commands.answers["uiautomator dump"] = slow_dump
        width = (MAX_TYPED_CHARS - MAX_LINE_BREAKS) // (MAX_LINE_BREAKS + 1)
        text = "\n".join(["x" * width] * MAX_LINE_BREAKS + ["x" * (MAX_TYPED_CHARS - MAX_LINE_BREAKS * (width + 1))])
        self.assertEqual((len(text), text.count("\n")), (MAX_TYPED_CHARS, MAX_LINE_BREAKS))
        agent.call("input", {"kind": "type", "text": text}, agent.clock.now())
        self.assertEqual(field.content, text)

    def test_does_not_begin_a_call_that_waited_too_long(self):
        agent, commands = service()
        agent.clock.time = 1000
        with self.assertRaises(RpcError) as caught:
            agent.call("input", {"kind": "key", "keys": ["back"]}, 0)
        self.assertEqual(caught.exception.code, "deadline_exceeded")
        self.assertEqual(commands.calls, [])


class SystemCommandsTest(unittest.TestCase):
    def test_runs_a_command_and_keeps_both_outputs_apart(self):
        done = SystemCommands().run(["sh", "-c", "echo out; echo err >&2; exit 3"], 10)
        self.assertEqual((done.code, done.stdout, done.stderr), (3, b"out\n", "err\n"))

    def test_stops_a_command_that_answers_too_much_or_too_late(self):
        started = time.monotonic()
        for script in ("yes", "yes >&2"):
            with self.assertRaises(RpcError) as caught:
                SystemCommands(max_output=100_000).run(["sh", "-c", f"exec {script}"], 10)
            self.assertEqual(caught.exception.code, "too_much_output")
        with self.assertRaises(RpcError) as caught:
            SystemCommands().run(["sleep", "20"], 0.2)
        self.assertEqual(caught.exception.code, "timed_out")
        self.assertLess(time.monotonic() - started, 8)


class ServerTest(unittest.TestCase):
    def test_answers_line_by_line_over_a_private_socket(self):
        agent, _ = service()
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "agent.sock")
            server = serve(path, (agent,))
            threading.Thread(target=server.serve_forever, daemon=True).start()
            self.assertEqual(os.stat(path).st_mode & 0o777, 0o600)
            with socket.socket(socket.AF_UNIX) as client:
                client.connect(path)
                client.sendall(b'{"id":1,"method":"status","params":{}}\n{"id":2,"method":"__init__"}\nnope\n'
                               b'{"id":4,"method":"input","params":{"kind":"type","text":5}}\n')
                reader = client.makefile()
                replies = [json.loads(reader.readline()) for _ in range(4)]
            server.shutdown()
            server.server_close()
        self.assertEqual(replies[0]["result"]["state"], "running")
        self.assertEqual([reply["error"]["code"] for reply in replies[1:]],
                         ["method_not_found", "invalid_params", "invalid_params"])

    def test_counts_the_time_a_request_waited_behind_another(self):
        agent, commands = service()

        def slow(_):
            time.sleep(0.3)
            agent.clock.time += CALL_BUDGET_S["input"]
            return ""

        commands.answers["shell input "] = slow
        key = b'{"id":%d,"method":"input","params":{"kind":"key","keys":["back"]}}\n'
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "agent.sock")
            server = serve(path, (agent,))
            threading.Thread(target=server.serve_forever, daemon=True).start()
            with socket.socket(socket.AF_UNIX) as client:
                client.connect(path)
                client.sendall(key % 1 + key % 2)
                reader = client.makefile()
                replies = [json.loads(reader.readline()) for _ in range(2)]
            server.shutdown()
            server.server_close()
        self.assertEqual([reply["error"]["code"] for reply in replies], ["deadline_exceeded"] * 2)
        self.assertEqual(len(commands.sent("shell input")), 1)


unittest.main()
