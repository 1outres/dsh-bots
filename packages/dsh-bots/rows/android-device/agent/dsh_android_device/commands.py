import os
import selectors
import subprocess
import time
from dataclasses import dataclass

from .errors import RpcError
from .limits import SETTLE_MARGIN_S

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
        self._child = None

    def kill(self):
        child = self._child
        if child is not None:
            child.kill()

    def run(self, argv: list[str], timeout: float, stdin: bytes = b"") -> Result:
        name = os.path.basename(argv[0])
        with subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as child:
            self._child = child
            try:
                _give(child, stdin)
                out, err = self._collect(child, name, time.monotonic() + timeout)
                code = child.wait(timeout)
            except subprocess.TimeoutExpired:
                child.kill()
                raise RpcError("timed_out", f"{name} took longer than {timeout:g} s") from None
            except RpcError:
                child.kill()
                raise
            finally:
                self._child = None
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


def _give(child, stdin: bytes):
    try:
        with child.stdin as pipe:
            pipe.write(stdin)
    except BrokenPipeError:
        return


class BoundedCommands:
    def __init__(self, commands, clock):
        self._commands = commands
        self._clock = clock
        self._asked = float("inf")
        self._end = float("inf")
        self._stopped = float("-inf")
        self.settles_at = float("-inf")

    def begin(self, asked: float, seconds: float):
        self._asked = asked
        self._end = asked + seconds
        self._refuse_stopped()

    def stop(self):
        self._stopped = self._clock.now()
        self._commands.kill()

    def kill(self):
        self._commands.kill()

    def run(self, argv: list[str], timeout: float, stdin: bytes = b"", lasts: float = 0) -> Result:
        self._refuse_stopped()
        left = self._end - self._clock.now()
        if left <= 0:
            raise RpcError("deadline_exceeded", "the call took too long and was stopped; part of it may have been done, "
                                                "so check the screen before repeating it")
        if lasts > 0:
            self.settles_at = self._clock.now() + lasts + SETTLE_MARGIN_S
        try:
            result = self._commands.run(argv, min(timeout, left), stdin)
        finally:
            self._refuse_stopped()
        if lasts > 0 and result.code == 0:
            self.settles_at = float("-inf")
        return result

    def _refuse_stopped(self):
        if self._asked <= self._stopped:
            raise RpcError("interrupted", "a person operates the device and stopped this call; part of it may have been done")


class SystemClock:
    def now(self) -> float:
        return time.monotonic()

    def sleep(self, seconds: float):
        time.sleep(seconds)
