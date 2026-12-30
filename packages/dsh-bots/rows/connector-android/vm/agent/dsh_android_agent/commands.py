import os
import subprocess
import time
from dataclasses import dataclass

from .errors import RpcError


@dataclass(frozen=True)
class Result:
    code: int
    stdout: bytes
    stderr: str

    def text(self) -> str:
        return self.stdout.decode("utf-8", "replace")

    def detail(self) -> str:
        return " ".join(part for part in (self.stderr.strip(), self.text().strip()) if part)[-1000:]


class SystemCommands:
    def run(self, argv: list[str], timeout: float) -> Result:
        try:
            done = subprocess.run(argv, stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout, check=False)
        except subprocess.TimeoutExpired:
            raise RpcError("timed_out", f"{os.path.basename(argv[0])} took longer than {timeout:g} s")
        return Result(done.returncode, done.stdout, done.stderr.decode("utf-8", "replace"))


class BoundedCommands:
    def __init__(self, commands, clock):
        self._commands = commands
        self._clock = clock
        self._end = float("inf")

    def end_at(self, end: float):
        self._end = end

    def run(self, argv: list[str], timeout: float) -> Result:
        left = self._end - self._clock.now()
        if left <= 0:
            raise RpcError("deadline_exceeded", "the call took too long and was stopped; part of it may have been done, "
                                                "so check the screen before repeating it")
        return self._commands.run(argv, min(timeout, left))


class SystemClock:
    def now(self) -> float:
        return time.monotonic()

    def sleep(self, seconds: float):
        time.sleep(seconds)
