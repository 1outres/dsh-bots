from .limits import GLANCE_BRISK_S, GLANCE_REST, GLANCE_RETRY_S, GLANCE_RETRY_MAX_S


class Pace:
    def __init__(self):
        self._tried_at = float("-inf")
        self._due_at = float("-inf")
        self._failures = 0
        self.problem = None

    def is_due(self, now: float, pressed_at: float) -> bool:
        return now >= self._due_at or (self._failures == 0 and pressed_at >= self._tried_at)

    def read(self, began: float, now: float):
        took = now - began
        self._tried_at = began
        self._due_at = now + (took * GLANCE_REST if took >= GLANCE_BRISK_S else 0)
        self._failures = 0
        self.problem = None

    def failed(self, now: float, problem: str):
        self._due_at = now + min(GLANCE_RETRY_S * 2 ** self._failures, GLANCE_RETRY_MAX_S)
        self._failures += 1
        self.problem = problem
