import secrets
from collections import OrderedDict

from .errors import stale_element

KEPT = 8


class Snapshot:
    def __init__(self, session: str, number: int):
        self._session = session
        self.number = number
        self.count = 0
        self.elements: dict = {}

    def add(self, element) -> str:
        self.count += 1
        element_id = f"{self._session}-{self.number}:{self.count}"
        self.elements[element_id] = element
        return element_id


class SnapshotStore:
    def __init__(self, session: str | None = None, kept: int = KEPT):
        self._session = secrets.token_hex(3) if session is None else session
        self._kept = kept
        self._next = 1
        self._snapshots: OrderedDict[int, Snapshot] = OrderedDict()

    def create(self) -> Snapshot:
        snapshot = Snapshot(self._session, self._next)
        self._next += 1
        self._snapshots[snapshot.number] = snapshot
        while len(self._snapshots) > self._kept:
            self._snapshots.popitem(last=False)
        return snapshot

    def clear(self):
        self._snapshots.clear()

    def resolve(self, element_id: str):
        for snapshot in self._snapshots.values():
            if element_id in snapshot.elements:
                return snapshot.elements[element_id]
        raise stale_element(element_id)
