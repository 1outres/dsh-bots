import base64
import re
import struct

from .errors import RpcError, unexpected_output

DUMP_FILE = "/data/local/tmp/dsh-android-ui.xml"
SIZE = re.compile(r"\bcur=(\d{1,5})x(\d{1,5})\b")
RESUMED = re.compile(r"ResumedActivity[=:].*? ([A-Za-z][\w.]*)/([\w.$]+)")
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def size(adb) -> tuple[int, int]:
    found = SIZE.search(adb.shell("dumpsys window displays"))
    if found is None:
        raise unexpected_output("Android did not report the size of its screen")
    return int(found[1]), int(found[2])


def foreground(adb):
    found = RESUMED.search(adb.shell("dumpsys activity activities"))
    return None if found is None else {"package": found[1], "activity": found[2]}


def hierarchy_xml(adb) -> str:
    result = adb.attempt("shell", f"rm -f {DUMP_FILE} && uiautomator dump {DUMP_FILE}", timeout=40)
    said = result.detail()
    if "could not get idle state" in said:
        raise RpcError("ui_not_idle", "the screen keeps changing (an animation or a video), so its elements cannot be "
                                      "read now; wait and try again, or use android_screenshot and coordinates")
    if "null root node" in said:
        raise RpcError("ui_not_ready", "Android has no screen to read at this moment, as while it changes between two; "
                                       "wait a second and try again")
    if result.code != 0 or "dumped to" not in said:
        raise RpcError("command_failed", f"uiautomator could not read the screen: {said}")
    return adb.read(f"cat {DUMP_FILE}").decode("utf-8", "replace")


def capture(adb) -> dict:
    data = adb.read("screencap -p")
    if len(data) < 24 or not data.startswith(PNG_SIGNATURE):
        raise unexpected_output("screencap did not answer a PNG")
    width, height = struct.unpack(">II", data[16:24])
    return {"format": "png", "width": width, "height": height, "bytes": len(data),
            "data": base64.b64encode(data).decode("ascii")}
