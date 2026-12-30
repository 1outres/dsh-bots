import threading

from . import still
from .limits import WATCH_BUDGET_S


class WatchService:
    budgets = WATCH_BUDGET_S

    def __init__(self, adb, power, clock, commands, pillow=still.PILLOW):
        self._adb = adb
        self._power = power
        self.clock = clock
        self._commands = commands
        self._pillow = pillow
        self._lock = threading.Lock()

    def call(self, method: str, p: dict, received: float) -> dict:
        with self._lock:
            self._commands.end_at(received + self.budgets[method])
            return getattr(self, method)(p)

    def still(self, _: dict) -> dict:
        state = self._power.state()
        if state != "running":
            return {"state": state}
        return {"state": state, **still.capture(self._adb, self._pillow)}
