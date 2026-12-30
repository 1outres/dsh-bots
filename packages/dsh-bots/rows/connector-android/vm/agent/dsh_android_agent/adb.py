from .commands import Result
from .errors import RpcError

SERIAL = "emulator-5554"
REMOTE = ("shell", "exec-out")


def _verb(command: str) -> str:
    return command.split(" ")[0]


class Adb:
    def __init__(self, commands, binary: str):
        self._commands = commands
        self._base = [binary, "-s", SERIAL]

    def attempt(self, *args: str, timeout: float = 30) -> Result:
        try:
            return self._commands.run([*self._base, *args], timeout)
        except RpcError as error:
            if error.code != "timed_out":
                raise
            raise RpcError("timed_out", f"{_verb(args[-1] if args[0] in REMOTE else args[0])} did not answer in time") from None

    def shell(self, command: str, timeout: float = 30) -> str:
        return self._checked(self.attempt("shell", command, timeout=timeout), command).text()

    def shell_private(self, command: str):
        result = self.attempt("shell", command)
        if result.code != 0:
            raise RpcError("command_failed", f"{_verb(command)} failed in Android (exit {result.code})")

    def read(self, command: str, timeout: float = 30) -> bytes:
        return self._checked(self.attempt("exec-out", command, timeout=timeout), command).stdout

    def _checked(self, result: Result, command: str) -> Result:
        if result.code != 0:
            raise RpcError("command_failed", f"{_verb(command)} failed in Android (exit {result.code}): {result.detail()}")
        return result
