import os
import selectors
import subprocess
import threading
import time

CHUNK = 1 << 16
MAX_LINE = 32 << 20
KEPT_ASIDE = 1000
END_WAIT_S = 2


class ProcessEnded(Exception):
    pass


class LineProcess:
    def __init__(self, argv: list[str], max_line: int = MAX_LINE):
        self._child = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                       bufsize=0)
        self._max_line = max_line
        os.set_blocking(self._child.stdin.fileno(), False)
        self._sending = threading.Lock()
        self._taken = bytearray()
        self._aside = bytearray()
        self._waiting = selectors.DefaultSelector()
        for pipe, keep in ((self._child.stdout, self._take), (self._child.stderr, self._put_aside)):
            self._waiting.register(pipe, selectors.EVENT_READ, keep)

    @property
    def alive(self) -> bool:
        return self._child.poll() is None

    @property
    def said(self) -> str:
        return self._aside.decode("utf-8", "replace").strip()

    def send(self, line: str, timeout: float):
        deadline = time.monotonic() + timeout
        if not self._sending.acquire(timeout=timeout):
            raise TimeoutError
        try:
            self._write(line.encode() + b"\n", deadline)
        except (BrokenPipeError, ValueError):
            raise self._ended() from None
        finally:
            self._sending.release()

    def _write(self, data: bytes, deadline: float):
        left = memoryview(data)
        with selectors.DefaultSelector() as ready:
            ready.register(self._child.stdin, selectors.EVENT_WRITE)
            while left:
                waits = deadline - time.monotonic()
                if waits <= 0 or not ready.select(waits):
                    raise TimeoutError
                try:
                    left = left[os.write(self._child.stdin.fileno(), left[:CHUNK]):]
                except BlockingIOError:
                    continue

    def receive(self, timeout: float) -> str:
        deadline = time.monotonic() + timeout
        while (end := self._taken.find(b"\n")) < 0:
            if len(self._taken) > self._max_line:
                self.close()
                raise ProcessEnded("it answered too much and was stopped")
            if self._child.stdout.closed or self._child.stdout not in self._waiting.get_map():
                raise self._ended()
            left = deadline - time.monotonic()
            if left <= 0:
                raise TimeoutError
            for key, _ in self._waiting.select(left):
                chunk = os.read(key.fd, CHUNK)
                if not chunk:
                    self._waiting.unregister(key.fileobj)
                key.data(chunk)
        line = bytes(self._taken[:end])
        del self._taken[:end + 1]
        return line.decode("utf-8", "replace")

    def kill(self):
        self._child.kill()

    def close(self):
        self._child.kill()
        self._child.wait()
        self._waiting.close()
        self._child.stdout.close()
        self._child.stderr.close()
        try:
            self._child.stdin.close()
        except BrokenPipeError:
            return

    def _take(self, chunk: bytes):
        self._taken += chunk

    def _put_aside(self, chunk: bytes):
        self._aside = (self._aside + chunk)[-KEPT_ASIDE:]

    def _ended(self) -> ProcessEnded:
        try:
            code = self._child.wait(END_WAIT_S)
        except subprocess.TimeoutExpired:
            self._child.kill()
            code = self._child.wait()
        return ProcessEnded(f"exit {code}: {self.said}")
