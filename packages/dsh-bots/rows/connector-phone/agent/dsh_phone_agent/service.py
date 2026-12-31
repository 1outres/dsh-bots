from dsh_android_device import params
from dsh_android_device.errors import RpcError, invalid_params
from dsh_android_device.limits import CALL_BUDGET_S
from dsh_android_device.service import AndroidService

from . import network, path
from .phone import MARK

PHONE_BUDGET_S = {
    "inspect": 60,
    "mark": 45,
    "network": 45,
    "path": 60,
    "online": 120,
    "offline": 60,
}


class PhoneService(AndroidService):
    budgets = {**CALL_BUDGET_S, **PHONE_BUDGET_S}

    def inspect(self, _: dict) -> dict:
        return self._power.inspect()

    def mark(self, p: dict) -> dict:
        mark = params.text(p, "mark", max_len=64)
        if MARK.fullmatch(mark) is None:
            raise invalid_params("a mark has 4 to 64 of 0-9, a-f and -")
        self._power.state()
        self._power.write_mark(mark)
        return {"mark": mark}

    def network(self, _: dict) -> dict:
        self._power.state()
        return {"network": network.read(self._adb)}

    def path(self, _: dict) -> dict:
        self._power.state()
        return path.read(self._adb, self.clock)

    def online(self, p: dict) -> dict:
        ssid = params.text(p, "ssid", max_len=32)
        self._power.state()
        return {"network": network.join(self._adb, self.clock, ssid)}

    def offline(self, _: dict) -> dict:
        try:
            return {"network": network.close(self._adb, self.clock)}
        except RpcError as error:
            if error.code == "command_failed":
                self._power.state()
            raise
