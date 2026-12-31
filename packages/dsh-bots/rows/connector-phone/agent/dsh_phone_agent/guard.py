import re

from dsh_android_device.errors import unexpected_output

USER = re.compile(r"^  UserInfo\{0:.*?(?=^  UserInfo\{|\Z)", re.MULTILINE | re.DOTALL)
RESTRICTIONS = re.compile(r"^ *Effective restrictions:\n((?: +[^\s:]+ *(?:\n|\Z))+)", re.MULTILINE)


class GuardService:
    budgets = {
        "restrictions": 45,
    }

    def __init__(self, adb, power, clock, commands):
        self._adb = adb
        self._power = power
        self.clock = clock
        self._commands = commands

    def call(self, method: str, _: dict, received: float) -> dict:
        self._commands.begin(received, self.budgets[method])
        self._power.state()
        return {"restrictions": read(self._adb)}


def read(adb) -> list[str]:
    user = USER.search(adb.shell("dumpsys user"))
    listed = None if user is None else RESTRICTIONS.search(user[0])
    if listed is None:
        raise unexpected_output("the phone did not list the restrictions of its owner")
    return sorted(name for name in listed[1].split() if name != "none")
