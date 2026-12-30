import shlex

from .errors import RpcError, invalid_params
from .limits import MAX_LINE_BREAKS, MAX_TYPE_COMMANDS

TEXT_CHUNK = 500
KEYS = {
    "back": "BACK", "home": "HOME", "recents": "APP_SWITCH", "enter": "ENTER", "tab": "TAB", "escape": "ESCAPE",
    "backspace": "DEL", "delete": "FORWARD_DEL", "up": "DPAD_UP", "down": "DPAD_DOWN", "left": "DPAD_LEFT",
    "right": "DPAD_RIGHT", "page_up": "PAGE_UP", "page_down": "PAGE_DOWN", "move_home": "MOVE_HOME",
    "move_end": "MOVE_END", "menu": "MENU", "volume_up": "VOLUME_UP", "volume_down": "VOLUME_DOWN", "wake": "WAKEUP",
}


def tap(adb, point: tuple[int, int], duration_ms):
    if duration_ms is None:
        adb.shell(f"input tap {point[0]} {point[1]}")
    else:
        swipe(adb, point, point, duration_ms)


def swipe(adb, start: tuple[int, int], end: tuple[int, int], duration_ms: int):
    adb.shell(f"input swipe {start[0]} {start[1]} {end[0]} {end[1]} {duration_ms}")


def key(adb, names: list[str]):
    unknown = [name for name in names if name not in KEYS]
    if unknown:
        raise invalid_params(f"unknown keys: {', '.join(unknown)}; known: {', '.join(KEYS)}")
    for name in names:
        adb.shell(f"input keyevent KEYCODE_{KEYS[name]}")


def text(adb, value: str):
    if any(char != "\n" and not " " <= char <= "~" for char in value):
        raise RpcError("unsupported_text", "only printable ASCII and line breaks can be typed; nothing was typed")
    if value.count("\n") > MAX_LINE_BREAKS:
        raise invalid_params(f"text has more than {MAX_LINE_BREAKS} line breaks; nothing was typed")
    commands = _type_commands(value)
    if len(commands) > MAX_TYPE_COMMANDS:
        raise invalid_params("text needs too many separate inputs (%s is typed in two); type it in parts; nothing was typed")
    for command in commands:
        adb.shell_private(command)


def _type_commands(value: str) -> list[str]:
    commands: list[str] = []
    for index, row in enumerate(value.split("\n")):
        if index > 0:
            commands.append("input keyevent KEYCODE_ENTER")
        commands.extend("input text " + shlex.quote(part.replace(" ", "%s")) for part in _parts(row))
    return commands


def _parts(row: str) -> list[str]:
    pieces = row.split("%s")
    whole = [("s" if index > 0 else "") + piece + ("%" if index < len(pieces) - 1 else "")
             for index, piece in enumerate(pieces)]
    return [piece[at:at + TEXT_CHUNK] for piece in whole for at in range(0, len(piece), TEXT_CHUNK)]
