from .commands import Result
from .errors import RpcError

REMOTE = ("shell", "exec-out")


def _verb(command: str) -> str:
    return command.split(" ")[0]


class Adb:
    def __init__(self, commands, binary: str, serial: str):
        self._commands = commands
        self._base = [binary, "-s", serial]

    def attempt(self, *args: str, timeout: float = 30, lasts: float = 0) -> Result:
        return self._run([*self._base, *args], _verb(args[-1] if args[0] in REMOTE else args[0]), timeout, lasts=lasts)

    def _run(self, argv: list[str], verb: str, timeout: float, stdin: bytes = b"", lasts: float = 0) -> Result:
        try:
            return self._commands.run(argv, timeout, stdin, lasts)
        except RpcError as error:
            if error.code != "timed_out":
                raise
            raise RpcError("timed_out", f"{verb} did not answer in time") from None

    def shell(self, command: str, timeout: float = 30) -> str:
        return self._checked(self.attempt("shell", command, timeout=timeout), command).text()

    def act(self, command: str, lasts: float):
        self._checked(self.attempt("shell", command, lasts=lasts), command)

    def act_private(self, command: str, lasts: float):
        result = self._run([*self._base, "shell", "sh"], _verb(command), 30, f"{command} </dev/null\n".encode(), lasts)
        if result.code != 0:
            raise RpcError("command_failed", f"{_verb(command)} failed in Android (exit {result.code})")

    def read(self, command: str, timeout: float = 30) -> bytes:
        return self._checked(self.attempt("exec-out", command, timeout=timeout), command).stdout

    def _checked(self, result: Result, command: str) -> Result:
        if result.code != 0:
            raise RpcError("command_failed", f"{_verb(command)} failed in Android (exit {result.code}): {result.detail()}")
        return result
