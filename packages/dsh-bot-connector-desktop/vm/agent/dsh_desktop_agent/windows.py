import subprocess
import time
from typing import Optional

import pyatspi

from . import atspi_access as ax
from . import inputs
from .errors import RpcError
from .limits import WINDOW_ACTIVATION_MS, WINDOW_ACTIVATION_POLL_MS
from .loop import pump


def x_active_pid() -> Optional[int]:
    proc = subprocess.run(["xdotool", "getactivewindow", "getwindowpid"],
                          capture_output=True, text=True, timeout=5)
    lines = proc.stdout.splitlines()
    if proc.returncode != 0 or not lines:
        return None
    return int(lines[0])


def window_pid(win) -> int:
    return win.parent.get_process_id()


def in_front(win, pid: int, x_pid: Optional[int]) -> bool:
    return x_pid == pid and win.getState().contains(pyatspi.STATE_ACTIVE)


def bring_to_front(win):
    pid = window_pid(win)
    if in_front(win, pid, x_active_pid()):
        return
    x_windows = inputs.visible_windows(pid)
    if not x_windows:
        raise RpcError("action_failed", f"{ax.role(win)} {ax.name(win)!r} has no visible X window (pid {pid})")
    for x_window in x_windows:
        inputs.activate_window(x_window)
        if _wait_until_in_front(win, pid):
            return
    raise RpcError("action_failed",
                   f"no visible X window of pid {pid} brought {ax.role(win)} {ax.name(win)!r} to the front")


def _wait_until_in_front(win, pid: int) -> bool:
    deadline = time.monotonic() + WINDOW_ACTIVATION_MS / 1000
    while True:
        pump(WINDOW_ACTIVATION_POLL_MS)
        if in_front(win, pid, x_active_pid()):
            return True
        if time.monotonic() >= deadline:
            return False
