import threading

from . import outline
from .errors import RpcError
from .limits import WATCH_BUDGET_S
from .pace import Pace


class WatchService:
    budgets = WATCH_BUDGET_S

    def __init__(self, power, clock, commands, helper, operating):
        self._power = power
        self.clock = clock
        self._commands = commands
        self._helper = helper
        self._operating = operating
        self._pace = Pace()
        self._lock = threading.Lock()

    def call(self, method: str, p: dict, received: float) -> dict:
        with self._lock:
            self._commands.begin(received, self.budgets[method])
            return getattr(self, method)(p)

    def still(self, _: dict) -> dict:
        state = self._power.state()
        return {"state": state, **(self._helper.still() if state == "running" else {})}

    def outline(self, _: dict) -> dict:
        state = self._power.state()
        if state != "running":
            return {"state": state}
        if not self._pace.is_due(self.clock.now(), self._operating.pressed_at):
            return _waiting(self._pace.problem)
        try:
            glance = self._operating.glance()
        except RpcError as error:
            problem = f"{error.code}: {error.message}"
            if error.code != "ui_not_ready":
                self._pace.failed(self.clock.now(), problem)
            return _waiting(problem)
        if glance is None:
            return _waiting(None)
        self._pace.read(glance.began, glance.ended)
        return {"state": "read", **outline.describe(glance.roots)}


def _waiting(problem) -> dict:
    return {"state": "waiting", "problem": problem}
