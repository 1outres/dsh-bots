import os
import subprocess
import tempfile
import time
from dataclasses import dataclass

NICS = "/sys/class/net"
ETHERNET = "1"


@dataclass(frozen=True)
class Result:
    code: int
    stdout: str
    stderr: str


class SystemClock:
    def now(self) -> float:
        return time.time()

    def sleep(self, seconds: float) -> None:
        time.sleep(seconds)


class SystemCommands:
    def run(self, argv: list[str], stdin: bytes = b"", timeout: float = 30.0) -> Result:
        try:
            done = subprocess.run(argv, input=stdin, capture_output=True, timeout=timeout, check=False)
        except subprocess.TimeoutExpired:
            return Result(124, "", f"it took longer than {timeout:g} s")
        except FileNotFoundError:
            return Result(127, "", "it is not installed")
        return Result(done.returncode, done.stdout.decode("utf-8", "replace"), done.stderr.decode("utf-8", "replace"))


def read(path: str) -> str:
    with open(path) as file:
        return file.read().strip()


def ethernet_macs() -> dict[str, str]:
    return {
        name: read(os.path.join(NICS, name, "address"))
        for name in os.listdir(NICS)
        if name != "lo" and read(os.path.join(NICS, name, "type")) == ETHERNET
    }


def write_file(path: str, text: str, mode: int) -> None:
    directory = os.path.dirname(path)
    os.makedirs(directory, mode=0o755, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(dir=directory, prefix=".dsh-exit-")
    with os.fdopen(descriptor, "w") as file:
        file.write(text)
    os.chmod(temporary, mode)
    os.replace(temporary, path)
