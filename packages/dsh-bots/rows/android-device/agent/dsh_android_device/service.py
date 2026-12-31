import threading
import time
from dataclasses import dataclass
from typing import Optional

from . import apps, hierarchy, inputs, outline, params, render, screen, text_entry
from .errors import RpcError, element_changed, invalid_params, stale_element
from .hierarchy import Element, Node, Query, Rect, TreeLimits
from .limits import CALL_BUDGET_S, GLANCE_S, GLANCE_START_S, GLANCE_WAIT_S, MAX_CLIPBOARD_CHARS, MAX_CLIPBOARD_READ

FORMATS = ("text", "json")
INPUT_KINDS = ("tap", "press", "swipe", "type", "key")
START_WAIT_MS = 10_000
SETTLE_S = 0.3
HALT_POLL_S = 0.1
DEFAULTS = TreeLimits()


@dataclass(frozen=True)
class Glance:
    roots: list[Element]
    began: float
    ended: float


class AndroidService:
    budgets = CALL_BUDGET_S

    def __init__(self, adb, power, clock, snapshots, commands, helper):
        self._adb = adb
        self._power = power
        self.clock = clock
        self._snapshots = snapshots
        self._commands = commands
        self.helper = helper
        self.pressed_at = float("-inf")
        self._lock = threading.Lock()

    def call(self, method: str, p: dict, received: float) -> dict:
        with self._lock:
            self._commands.begin(received, self.budgets[method])
            return getattr(self, method)(p)

    def glance(self) -> Optional[Glance]:
        if not self._lock.acquire(timeout=GLANCE_WAIT_S):
            return None
        try:
            asked = self.clock.now()
            self._commands.begin(asked, GLANCE_START_S)
            self.helper.prepare()
            began = self.clock.now()
            self._commands.begin(asked, began - asked + GLANCE_S)
            return Glance(self.helper.glance(), began, self.clock.now())
        except RpcError as error:
            if error.code != "interrupted":
                raise
            return None
        finally:
            self._lock.release()

    def halt(self, seconds: float) -> bool:
        deadline = self.clock.now() + seconds
        self._commands.stop()
        self.helper.stop()
        while not self._lock.acquire(timeout=HALT_POLL_S):
            if self.clock.now() >= deadline:
                return False
            self._commands.kill()
        self._lock.release()
        settles_at = self._commands.settles_at
        if settles_at > deadline:
            return False
        self.clock.sleep(max(0, settles_at - self.clock.now()))
        return True

    def status(self, _: dict) -> dict:
        state = self._power.state()
        if state != "running":
            return {"state": state}
        width, height = screen.size(self._adb)
        return {"state": state, "android": self._adb.shell("getprop ro.build.version.release").strip(),
                "screen": {"width": width, "height": height}, "foreground": screen.foreground(self._adb)}

    def start(self, _: dict) -> dict:
        progress = self._power.start(START_WAIT_MS)
        if progress["started"]:
            self._snapshots.clear()
        return progress

    def tree(self, p: dict) -> dict:
        started = time.monotonic()
        limits = TreeLimits(params.integer(p, "max_nodes", DEFAULTS.max_nodes, 1, 2000),
                            params.integer(p, "max_depth", DEFAULTS.max_depth, 1, 64))
        max_text = params.integer(p, "max_text", 80, 8, 4000)
        show = render.as_lines if params.choice(p, "format", FORMATS, "text") == "text" else render.as_dict
        geometry = params.flag(p, "geometry")
        roots = self.helper.read()
        snapshot = self._snapshots.create()
        tree = hierarchy.build(roots, snapshot, limits, render.Room(max_text).take)
        return {"snapshot": snapshot.number, "nodes": snapshot.count, "ms": _ms(started),
                "tree": show(tree, max_text, geometry)}

    def find(self, p: dict) -> dict:
        started = time.monotonic()
        query = Query(params.text(p, "role", None), params.text(p, "name", None), params.text(p, "text", None),
                      params.text(p, "resource_id", None), tuple(params.strings(p, "states", [])))
        if query == Query():
            raise invalid_params("find needs role, name, text, resource_id or states")
        limit = params.integer(p, "limit", 20, 1, 200)
        max_text = params.integer(p, "max_text", 80, 8, 4000)
        lines = params.choice(p, "format", FORMATS, "text") == "text"
        geometry = params.flag(p, "geometry")
        found, truncated = hierarchy.search(self.helper.read(), query, limit, render.Room(max_text).take)
        snapshot = self._snapshots.create()
        nodes = [Node(snapshot.add(element), element) for element in found]
        results = ("\n".join(render.line(node, max_text, geometry) for node in nodes) if lines
                   else [render.as_item(node, max_text, geometry) for node in nodes])
        return {"snapshot": snapshot.number, "matches": len(nodes), "truncated": truncated, "ms": _ms(started),
                "results": results}

    def input(self, p: dict) -> dict:
        kind = params.choice(p, "kind", INPUT_KINDS)
        done: dict = {}
        if kind == "type":
            way = text_entry.WAYS[params.choice(p, "how", tuple(text_entry.WAYS), "field")]
            notes = way(self.helper, params.text(p, "text"), params.flag(p, "replace"))
            if notes:
                done["notes"] = notes
        elif kind == "key":
            inputs.key(self._adb, params.strings(p, "keys"))
        elif kind == "tap":
            point = self._point(p, "at", self._screen(p))
            duration = params.integer(p, "duration_ms", None, 1, 10_000)
            inputs.tap(self._adb, point, duration)
            done["point"] = {"x": point[0], "y": point[1]}
        elif kind == "press":
            point = self._pressed(p, self._screen(p))
            inputs.tap(self._adb, point, None)
            done["point"] = {"x": point[0], "y": point[1]}
        else:
            size = self._screen(p)
            start, end = self._point(p, "from", size), self._point(p, "to", size)
            duration = params.integer(p, "duration_ms", 300, 1, 10_000)
            inputs.swipe(self._adb, start, end, duration)
        return {**done, "foreground": self._settled_foreground()}

    def screenshot(self, _: dict) -> dict:
        return screen.capture(self._adb)

    def launch(self, p: dict) -> dict:
        component = apps.launch(self._adb, params.text(p, "package", max_len=255))
        return {"component": component, "foreground": self._settled_foreground()}

    def install(self, p: dict) -> dict:
        return {"changed": apps.install(self._adb, params.text(p, "path"))}

    def clipboard_get(self, p: dict) -> dict:
        return self.helper.clipboard(params.integer(p, "limit", MAX_CLIPBOARD_READ, 1, MAX_CLIPBOARD_READ))

    def clipboard_set(self, p: dict) -> dict:
        text = params.text(p, "text", max_len=MAX_CLIPBOARD_CHARS)
        if any("\ud800" <= char <= "\udfff" for char in text):
            raise RpcError("unsupported_text", "the text has half of a character; the clipboard was not changed")
        self.helper.set_clipboard(text)
        return {}

    def _settled_foreground(self):
        self.clock.sleep(SETTLE_S)
        return screen.foreground(self._adb)

    def _screen(self, p: dict) -> tuple[int, int]:
        width, height = screen.size(self._adb)
        expected = params.obj(p, "expect_screen", None)
        if expected is not None and (expected.get("width"), expected.get("height")) != (width, height):
            raise RpcError("screen_changed", f"the screen is {width}x{height} now")
        return width, height

    def _point(self, p: dict, key: str, size: tuple[int, int]) -> tuple[int, int]:
        at = params.obj(p, key)
        if "element" in at:
            return self._center(params.text(at, "element", max_len=32))
        x, y = params.integer(at, "x"), params.integer(at, "y")
        if x >= size[0] or y >= size[1]:
            raise invalid_params(f"{x},{y} is outside the {size[0]}x{size[1]} screen")
        return x, y

    def _pressed(self, p: dict, size: tuple[int, int]) -> tuple[int, int]:
        element = params.obj(p, "element")
        role, label = params.text(element, "role"), params.text(element, "label")
        rect = Rect(*params.integers(element, "rect", 4))
        x, y = rect.center()
        if not (0 <= x < size[0] and 0 <= y < size[1]):
            raise invalid_params("the middle of the element is outside the screen")
        self.pressed_at = self.clock.now()
        found = outline.find(self.helper.read(), role, label, rect)
        if found is None or not outline.can_press(found):
            raise element_changed()
        return x, y

    def _center(self, element_id: str) -> tuple[int, int]:
        known = self._snapshots.resolve(element_id).identity
        if all(element.identity != known for element in hierarchy.walk(self.helper.read())):
            raise stale_element(element_id)
        return known.rect.center()


def _ms(started: float) -> int:
    return round((time.monotonic() - started) * 1000)
