from .errors import invalid_params
from .limits import KEY_LASTS_S

KEYS = {
    "back": "BACK", "home": "HOME", "recents": "APP_SWITCH", "enter": "ENTER", "tab": "TAB", "escape": "ESCAPE",
    "backspace": "DEL", "delete": "FORWARD_DEL", "up": "DPAD_UP", "down": "DPAD_DOWN", "left": "DPAD_LEFT",
    "right": "DPAD_RIGHT", "page_up": "PAGE_UP", "page_down": "PAGE_DOWN", "move_home": "MOVE_HOME",
    "move_end": "MOVE_END", "menu": "MENU", "volume_up": "VOLUME_UP", "volume_down": "VOLUME_DOWN", "wake": "WAKEUP",
}


def tap(adb, point: tuple[int, int], duration_ms):
    if duration_ms is None:
        adb.act(f"input tap {point[0]} {point[1]}", KEY_LASTS_S)
    else:
        swipe(adb, point, point, duration_ms)


def swipe(adb, start: tuple[int, int], end: tuple[int, int], duration_ms: int):
    adb.act(f"input swipe {start[0]} {start[1]} {end[0]} {end[1]} {duration_ms}", duration_ms / 1000)


def key(adb, names: list[str]):
    unknown = [name for name in names if name not in KEYS]
    if unknown:
        raise invalid_params(f"unknown keys: {', '.join(unknown)}; known: {', '.join(KEYS)}")
    for name in names:
        adb.act(f"input keyevent KEYCODE_{KEYS[name]}", KEY_LASTS_S)
