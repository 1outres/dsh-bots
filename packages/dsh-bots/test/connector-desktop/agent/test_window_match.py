import subprocess
import sys
import types
import unittest

sys.path.insert(0, sys.argv.pop(1))


class _Sentinels(types.ModuleType):
    def __getattr__(self, name):
        if name.startswith("__"):
            raise AttributeError(name)
        value = f"<{self.__name__}.{name}>"
        setattr(self, name, value)
        return value


def _stub(name, **attrs):
    module = _Sentinels(name)
    for key, value in attrs.items():
        setattr(module, key, value)
    sys.modules[name] = module
    return module


gi = _stub("gi", require_version=lambda *_: None)
gi.repository = _stub("gi.repository", GLib=types.SimpleNamespace(Error=Exception))
_stub("pyatspi", Registry=types.SimpleNamespace(registerEventListener=lambda *_: None,
                                                 getDesktop=lambda index: None))
_stub("PIL")
_stub("PIL.Image")
_stub("PIL.ImageGrab")

import pyatspi  # noqa: E402

from dsh_desktop_agent import inputs, observer, windows  # noqa: E402
from dsh_desktop_agent.errors import RpcError  # noqa: E402
from dsh_desktop_agent.model import Rect  # noqa: E402

CHROME = "Privacy error - Network error - Google Chrome"


class States:
    def __init__(self, states):
        self.states = states

    def contains(self, state):
        return state in self.states


class Node:
    def __init__(self, name, role="frame", states=()):
        self.name = name
        self.role = role
        self.states = set(states) | {pyatspi.STATE_SHOWING}
        self.children = []
        self.parent = None

    @property
    def childCount(self):
        return len(self.children)

    def getChildAtIndex(self, index):
        return self.children[index]

    def add(self, child):
        child.parent = self
        self.children.append(child)
        return child

    def get_interfaces(self):
        return ["Component"]

    def getState(self):
        return States(self.states)

    def getRoleName(self):
        return self.role

    def queryComponent(self):
        return types.SimpleNamespace(
            getExtents=lambda coords: types.SimpleNamespace(x=0, y=0, width=100, height=100)
        )

    def add_state(self, state):
        self.states.add(state)


class App(Node):
    def __init__(self, name, pid):
        super().__init__(name, role="application")
        self.pid = pid

    def get_process_id(self):
        return self.pid


class Desktop(Node):
    def __init__(self, apps):
        super().__init__("", role="desktop")
        for app in apps:
            self.add(app)


class Base(unittest.TestCase):
    def setUp(self):
        self.saved = []

    def tearDown(self):
        for holder, name, value in reversed(self.saved):
            setattr(holder, name, value)

    def patch(self, holder, name, value):
        self.saved.append((holder, name, getattr(holder, name)))
        setattr(holder, name, value)


class ChromeWindows(Base):
    def setUp(self):
        super().setUp()
        self.first = Node(CHROME)
        self.second = Node(CHROME)
        self.app = App("Google Chrome", 802)
        self.app.add(self.first)
        self.app.add(self.second)
        self.desktop = Desktop([self.app])
        self.x_pid = [802]
        self.patch(observer.pyatspi.Registry, "getDesktop", lambda index: self.desktop)
        self.patch(windows, "x_active_pid", lambda: self.x_pid[0])
        self.observer = observer.Observer(Rect(0, 0, 1280, 800))

    def active(self):
        found = self.observer.active_window()
        return None if found is None else found[0]

    def test_a_window_is_active_by_pid_and_state_not_by_title(self):
        self.first.add_state(pyatspi.STATE_ACTIVE)
        self.assertEqual(self.active().name, CHROME)
        self.assertTrue(self.active().active)

    def test_two_windows_with_one_title_are_told_apart_by_their_state(self):
        self.second.add_state(pyatspi.STATE_ACTIVE)
        self.assertEqual([info.active for info, _ in self.observer.windows()], [False, True])
        found = self.observer.active_window()
        self.assertIs(found[1], self.second)

    def test_a_window_without_the_active_state_is_not_active(self):
        self.assertIsNone(self.active())

    def test_a_window_of_another_application_is_not_active(self):
        self.first.add_state(pyatspi.STATE_ACTIVE)
        self.x_pid[0] = 803
        self.assertIsNone(self.active())


class Activation(Base):
    def setUp(self):
        super().setUp()
        self.window = Node(CHROME)
        self.app = App("Google Chrome", 802)
        self.app.add(self.window)
        self.x_windows = ["11", "22", "33"]
        self.activated = []
        self.looked_up = []
        self.winner = "33"
        self.patch(windows.inputs, "visible_windows", self.visible_windows)
        self.patch(windows.inputs, "activate_window", self.activate)
        self.patch(windows, "pump", lambda ms: None)
        self.patch(windows, "x_active_pid", lambda: 802)
        self.patch(windows, "WINDOW_ACTIVATION_MS", 0)

    def visible_windows(self, pid):
        self.looked_up.append(pid)
        return self.x_windows

    def activate(self, window_id):
        self.activated.append(window_id)
        if window_id == self.winner:
            self.window.add_state(pyatspi.STATE_ACTIVE)

    def test_activates_x_windows_until_the_target_gets_the_active_state(self):
        windows.bring_to_front(self.window)
        self.assertEqual(self.looked_up, [802])
        self.assertEqual(self.activated, ["11", "22", "33"])
        self.assertIn(pyatspi.STATE_ACTIVE, self.window.states)

    def test_stops_activating_x_windows_at_the_first_success(self):
        self.winner = "22"
        windows.bring_to_front(self.window)
        self.assertEqual(self.activated, ["11", "22"])

    def test_an_active_window_is_left_alone(self):
        self.window.add_state(pyatspi.STATE_ACTIVE)
        windows.bring_to_front(self.window)
        self.assertEqual(self.activated, [])

    def test_fails_clearly_when_no_x_window_brings_it_to_the_front(self):
        self.winner = None
        with self.assertRaises(RpcError) as caught:
            windows.bring_to_front(self.window)
        self.assertEqual(caught.exception.code, "action_failed")
        self.assertIn("front", caught.exception.message)
        self.assertIn("802", caught.exception.message)
        self.assertIn(CHROME, caught.exception.message)
        self.assertEqual(self.activated, ["11", "22", "33"])

    def test_reports_an_application_with_no_visible_x_window(self):
        self.x_windows = []
        with self.assertRaises(RpcError) as caught:
            windows.bring_to_front(self.window)
        self.assertEqual(caught.exception.code, "action_failed")
        self.assertIn("no visible X window", caught.exception.message)
        self.assertEqual(self.activated, [])


class XWindows(Base):
    def setUp(self):
        super().setUp()
        self.calls = []
        self.stdout = ""
        self.stderr = b""
        self.returncode = 0
        self.patch(inputs.subprocess, "run", self.fake_run)

    def fake_run(self, argv, **kwargs):
        self.calls.append(list(argv))
        stdout = self.stdout if kwargs.get("text") else self.stdout.encode()
        return types.SimpleNamespace(returncode=self.returncode, stdout=stdout, stderr=self.stderr)

    def test_reads_the_active_window_pid(self):
        self.stdout = "802\n"
        self.assertEqual(windows.x_active_pid(), 802)
        self.assertEqual(self.calls, [["xdotool", "getactivewindow", "getwindowpid"]])

    def test_reports_no_active_window(self):
        self.returncode = 1
        self.assertIsNone(windows.x_active_pid())

    def test_lists_every_visible_x_window_of_the_pid_without_a_title(self):
        self.stdout = "11\n22\n"
        self.assertEqual(inputs.visible_windows(802), ["11", "22"])
        self.assertEqual(self.calls, [["xdotool", "search", "--all", "--onlyvisible", "--pid", "802"]])

    def test_a_search_without_a_match_is_an_empty_list(self):
        self.returncode = 1
        self.assertEqual(inputs.visible_windows(802), [])

    def test_activation_uses_the_x_window_id(self):
        inputs.activate_window("33")
        self.assertEqual(self.calls, [["xdotool", "windowactivate", "--sync", "33"]])

    def test_an_activation_the_window_manager_refuses_is_not_an_error(self):
        def refuse(argv, **kwargs):
            self.calls.append(list(argv))
            raise subprocess.TimeoutExpired(argv, 2)

        self.patch(inputs.subprocess, "run", refuse)
        inputs.activate_window("33")
        self.assertEqual(self.calls, [["xdotool", "windowactivate", "--sync", "33"]])


if __name__ == "__main__":
    unittest.main()
