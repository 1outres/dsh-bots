from .limits import HALT_WAIT_S, INTERRUPT_BUDGET_S


class InterruptService:
    budgets = INTERRUPT_BUDGET_S

    def __init__(self, operating, clock):
        self._operating = operating
        self.clock = clock

    def call(self, method: str, p: dict, _: float) -> dict:
        return getattr(self, method)(p)

    def interrupt(self, _: dict) -> dict:
        return {"idle": self._operating.halt(HALT_WAIT_S)}
