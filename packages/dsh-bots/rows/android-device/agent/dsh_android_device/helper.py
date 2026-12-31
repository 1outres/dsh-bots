import base64
import hashlib
import json
import os
import secrets
import threading
import time

from . import hierarchy
from .errors import RpcError, interrupted, unexpected_output
from .hierarchy import Element
from .limits import HELPER_CLIPBOARD_S, HELPER_KEYS_S, HELPER_READ_S, HELPER_START_S, HELPER_STILL_S, HELPER_TYPE_S
from .pipes import LineProcess, ProcessEnded

PROTOCOL = 4
MAX_CRASHES = 3
DEVICE_DIR = "/data/local/tmp"
FILE_PREFIX = "dsh-android-helper-"
MAIN_CLASS = "dsh.helper.Main"
START_POLL_S = 0.2
JPEG_SIGNATURE = b"\xff\xd8"
STOP_SEND_S = 0.5
LEFT_BEHIND_MIN = 10
BOOT_ID = "cat /proc/sys/kernel/random/boot_id"


class HelperPackage:
    def __init__(self, directory: str):
        self._directory = directory

    def checked(self) -> tuple[str, str]:
        try:
            with open(os.path.join(self._directory, "helper.json"), encoding="utf-8") as facts:
                known = json.load(facts)
            path = os.path.join(self._directory, known["jar"])
            with open(path, "rb") as jar:
                found = hashlib.sha256(jar.read()).hexdigest()
        except OSError as error:
            raise _unavailable(f"its file cannot be read ({error.strerror})") from None
        if found != known["sha256"]:
            raise _unavailable("its file is damaged here, before it reaches Android; it must be installed again")
        return path, found


class HelperProcess:
    def __init__(self, adb, commands, package: HelperPackage, spawn=LineProcess, ends_after=None):
        self._adb = adb
        self._commands = commands
        self._package = package
        self._spawn = spawn
        self._main = MAIN_CLASS if ends_after is None else f"{MAIN_CLASS} {ends_after}"
        self._line = None
        self._asked = 0
        self._crashes = 0
        self._reason = ""
        self._boot = None
        self._guard = threading.Lock()
        self._current = None
        self._stopped = None

    def stop(self):
        with self._guard:
            if self._current is None:
                return
            line, asked, method = self._current
            if method != "read":
                try:
                    line.send(json.dumps({"stop": asked}), STOP_SEND_S)
                    return
                except ProcessEnded:
                    return
                except TimeoutError:
                    pass
            self._stopped = line
            line.kill()

    def prepare(self):
        self._running()

    def request(self, method: str, params: dict, seconds: float, counted: bool = True) -> dict:
        line = self._running()
        self._asked += 1
        with self._guard:
            self._current = (line, self._asked, method)
        try:
            answer = self._exchange(line, json.dumps({"id": self._asked, "method": method, "params": params}), seconds, counted)
        finally:
            with self._guard:
                self._current = None
            if line is self._stopped:
                self._end()
        if counted:
            self._crashes = 0
        if answer.get("last") is True:
            self._end()
        self._commands.checkpoint()
        if "error" in answer:
            raise RpcError(answer["error"]["code"], answer["error"]["message"])
        return answer["result"]

    def _exchange(self, line, request: str, seconds: float, counted: bool) -> dict:
        waits = min(seconds, self._commands.left())
        began = time.monotonic()
        try:
            line.send(request, waits)
            return _answer(line.receive(max(0, waits - (time.monotonic() - began))), self._asked)
        except ProcessEnded:
            if line is self._stopped:
                raise interrupted() from None
            self._crashes += counted
            raise self._failed("helper_crashed", "it ended") from None
        except TimeoutError:
            raise self._failed("timed_out", "it did not answer in time and was stopped") from None
        except ValueError:
            self._crashes += counted
            raise self._failed("helper_crashed", "it answered something else than an answer and was stopped") from None

    def _running(self):
        if self._line is not None and self._line.alive:
            return self._line
        self._end()
        try:
            boot = self._adb.shell(BOOT_ID).strip()
            if boot != self._boot:
                self._boot, self._crashes = boot, 0
            if self._crashes >= MAX_CRASHES:
                raise _unavailable(f"it failed {self._crashes} times in a row ({self._reason}), so it is not started again "
                                   "until Android restarts")
            self._line = self._started()
        except RpcError as error:
            if error.code not in ("command_failed", "timed_out"):
                raise
            raise _unavailable(error.message) from None
        return self._line

    def _started(self):
        path, checksum = self._package.checked()
        place = f"{DEVICE_DIR}/{FILE_PREFIX}{checksum}.jar"
        if not self._is_there(place, checksum):
            self._put(path, place)
            if not self._is_there(place, checksum):
                raise RpcError("helper_incompatible", "Android did not keep the helper's file as it was sent, so it was not started")
            self._adb.shell(f'for old in {DEVICE_DIR}/{FILE_PREFIX}*.jar; do [ "$old" = {place} ] || rm -f "$old"; done')
        self._adb.shell(f"find {DEVICE_DIR} -maxdepth 1 -name '{FILE_PREFIX}*.jar.*' -mmin +{LEFT_BEHIND_MIN} -delete")
        self._commands.left()
        line = self._spawn(self._adb.argv("shell", f"CLASSPATH={place} exec app_process / {self._main}"))
        try:
            self._greet(line)
        except BaseException:
            line.close()
            raise
        return line

    def _is_there(self, place: str, checksum: str) -> bool:
        return self._adb.shell(f"sha256sum {place} 2>/dev/null || true").split(" ")[0].strip() == checksum

    def _put(self, path: str, place: str):
        passing = f"{place}.{secrets.token_hex(4)}"
        pushed = self._adb.attempt("push", path, passing, timeout=30)
        if pushed.code != 0:
            self._adb.shell(f"rm -f {passing}")
            raise _unavailable(f"Android did not take its file: {pushed.detail()}")
        self._adb.shell(f"mv -f {passing} {place}")

    def _greet(self, line):
        waits = round(HELPER_START_S / START_POLL_S)
        for _ in range(waits):
            self._commands.left()
            try:
                hello = json.loads(line.receive(START_POLL_S))
            except TimeoutError:
                continue
            except ProcessEnded as error:
                raise _unavailable(f"it did not start: {error}") from None
            except ValueError:
                raise _unavailable(f"it did not start: {line.said}") from None
            if hello != {"protocol": PROTOCOL}:
                raise RpcError("helper_incompatible", f"the helper speaks another protocol than this agent ({PROTOCOL})")
            return
        raise _unavailable(f"it did not start within {HELPER_START_S} s: {line.said}")

    def _failed(self, code: str, reason: str) -> RpcError:
        self._reason = reason
        self._end()
        return RpcError(code, f"the helper in Android failed: {reason}. Part of the call may have been done, so look at "
                              "the screen before repeating it; the next call starts the helper again")

    def _end(self):
        if self._line is not None:
            self._line.close()
            self._line = None


class Helper:
    def __init__(self, process: HelperProcess):
        self._process = process

    def read(self) -> list[Element]:
        return hierarchy.parse(self._process.request("read", {}, HELPER_READ_S).get("nodes"))

    def prepare(self):
        self._process.prepare()

    def glance(self) -> list[Element]:
        return hierarchy.parse(self._process.request("read", {}, HELPER_READ_S, counted=False).get("nodes"))

    def still(self) -> dict:
        answer = self._process.request("still", {}, HELPER_STILL_S)
        picture, size, screen, secure = (answer.get(key) for key in ("data", "size", "screen", "secure"))
        if not isinstance(picture, str) or not _is_size(size) or not _is_size(screen) or type(secure) is not bool:
            raise unexpected_output("the helper did not answer a picture")
        try:
            jpeg = base64.b64decode(picture, validate=True)
        except ValueError:
            raise unexpected_output("the helper did not answer a picture") from None
        if not jpeg.startswith(JPEG_SIGNATURE):
            raise unexpected_output("the helper did not answer a JPEG")
        return {"format": "jpeg", "width": size[0], "height": size[1], "bytes": len(jpeg), "data": picture, "secure": secure,
                "screen": {"width": screen[0], "height": screen[1]}}

    def type(self, text: str, replace: bool) -> list[str]:
        rows = text.split("\n")
        done = 0
        notes: list[str] = []
        while done == 0 or (left := rows[done:]) not in ([], [""]):
            rest = "\n".join(rows if done == 0 else left)
            try:
                result = self._process.request("type", {"text": rest, "replace": replace and done == 0}, HELPER_TYPE_S)
            except RpcError as error:
                if done == 0:
                    raise
                raise RpcError(error.code, f"line {done + 1}: {error.message} (the {done} before it went in, with Enter)") from None
            lines, kept, exact = (result.get(key) for key in ("lines", "clipboard_kept", "exact"))
            if type(lines) is not int or not 1 <= lines <= len(rows) - done or not (type(kept) is type(exact) is bool):
                raise unexpected_output("the helper did not say how many lines went in")
            done += lines
            notes += [note for note, fine in (("clipboard_cleared", kept), ("spacing_changed", exact)) if not fine and note not in notes]
        return notes

    def keys(self, text: str):
        done = 0
        while done < len(text):
            try:
                sent = self._process.request("keys", {"text": text[done:]}, HELPER_KEYS_S).get("sent")
            except RpcError as error:
                if done == 0:
                    raise
                raise RpcError(error.code, f"{error.message} (after at least {done} of {len(text)} characters)") from None
            if type(sent) is not int or not 1 <= sent <= len(text) - done:
                raise unexpected_output("the helper did not say how many keys were sent")
            done += sent

    def clipboard(self, limit: int) -> dict:
        answer = self._process.request("clipboard_get", {"limit": limit}, HELPER_CLIPBOARD_S)
        text, length = answer.get("text"), answer.get("length")
        if not isinstance(text, str) or type(length) is not int or not len(text) <= min(length, limit):
            raise unexpected_output("the helper did not say what the clipboard holds")
        return {"text": text, "length": length}

    def set_clipboard(self, text: str):
        self._process.request("clipboard_set", {"text": text}, HELPER_CLIPBOARD_S)

    def stop(self):
        self._process.stop()


def _is_size(value) -> bool:
    return isinstance(value, list) and len(value) == 2 and all(type(side) is int and side > 0 for side in value)


def _unavailable(reason: str) -> RpcError:
    return RpcError("helper_unavailable", f"the helper in Android cannot be used: {reason}")


def _answer(line: str, asked: int) -> dict:
    answer = json.loads(line)
    if not isinstance(answer, dict) or answer.get("id") != asked:
        raise ValueError
    error = answer.get("error")
    known = isinstance(answer.get("result"), dict) or (
        isinstance(error, dict) and isinstance(error.get("code"), str) and isinstance(error.get("message"), str))
    if not known:
        raise ValueError
    return answer
