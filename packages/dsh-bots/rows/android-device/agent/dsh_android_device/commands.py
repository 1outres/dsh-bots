import os
import selectors
import subprocess
import time
from dataclasses import dataclass

from .errors import RpcError

MAX_OUTPUT = 32 << 20
CHUNK = 1 << 16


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
    def __init__(self, max_output: int = MAX_OUTPUT):
        self._max_output = max_output

    def run(self, argv: list[str], timeout: float) -> Result:
        name = os.path.basename(argv[0])
        with subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as child:
            try:
                out, err = self._collect(child, name, time.monotonic() + timeout)
                code = child.wait(timeout)
            except subprocess.TimeoutExpired:
                child.kill()
                raise RpcError("timed_out", f"{name} took longer than {timeout:g} s") from None
            except RpcError:
                child.kill()
                raise
        return Result(code, out, err.decode("utf-8", "replace"))

    def _collect(self, child, name: str, deadline: float) -> tuple[bytes, bytes]:
        taken = {child.stdout: bytearray(), child.stderr: bytearray()}
        with selectors.DefaultSelector() as waiting:
            for pipe in taken:
                waiting.register(pipe, selectors.EVENT_READ)
            while waiting.get_map():
                left = deadline - time.monotonic()
                if left <= 0:
                    raise subprocess.TimeoutExpired(name, 0)
                for key, _ in waiting.select(left):
                    chunk = os.read(key.fd, CHUNK)
                    if not chunk:
                        waiting.unregister(key.fileobj)
                    taken[key.fileobj] += chunk
                    if len(taken[key.fileobj]) > self._max_output:
                        raise RpcError("too_much_output", f"{name} answered more than {self._max_output} bytes")
        return bytes(taken[child.stdout]), bytes(taken[child.stderr])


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
