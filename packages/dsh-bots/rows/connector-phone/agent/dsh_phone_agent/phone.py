import re

from dsh_android_device.errors import RpcError, unexpected_output

from . import network

MARK_FILE = "/data/local/tmp/dsh-phone-mark"
MARK = re.compile(r"[0-9a-f-]{4,64}")
ANDROID_ID = re.compile(r"[0-9a-f]{8,16}")
BATTERY = re.compile(r"^\s*level: (\d{1,3})$", re.MULTILINE)
KEYGUARD = re.compile(r"isKeyguardShowing=(true|false)")
POLL_S = 1
REFUSALS = {
    "absent": "the phone is not connected to the Host by USB, or it is off",
    "unauthorized": "the phone does not accept the Host's adb key; the owner must allow USB debugging on its screen",
    "offline": "adb sees the phone but it does not answer",
}


class Phone:
    def __init__(self, adb, clock):
        self._adb = adb
        self._clock = clock

    def connection(self) -> str:
        said = self._adb.attempt("get-state", timeout=10)
        if said.code == 0:
            return "online" if said.text().strip() == "device" else "offline"
        detail = said.detail()
        if "unauthorized" in detail:
            return "unauthorized"
        if "not found" in detail or "no devices" in detail:
            return "absent"
        if "offline" in detail:
            return "offline"
        raise RpcError("command_failed", f"adb could not read the state of the phone: {detail}")

    def state(self) -> str:
        connection = self.connection()
        if connection != "online":
            raise RpcError(f"phone_{connection}", REFUSALS[connection])
        return "running" if self._adb.shell("getprop sys.boot_completed", timeout=10).strip() == "1" else "booting"

    def start(self, wait_ms: int) -> dict:
        deadline = self._clock.now() + wait_ms / 1000
        state = self.state()
        while state == "booting" and self._clock.now() < deadline:
            self._clock.sleep(POLL_S)
            state = self.state()
        if state == "running":
            self._unlock()
        return {"state": state, "started": False}

    def inspect(self) -> dict:
        connection = self.connection()
        if connection != "online":
            return {"connection": connection}
        if self.state() == "booting":
            return {"connection": "booting"}
        android_id = self._adb.shell("settings get secure android_id").strip()
        if ANDROID_ID.fullmatch(android_id) is None:
            raise unexpected_output("the phone did not report its android_id")
        level = BATTERY.search(self._adb.shell("dumpsys battery"))
        if level is None:
            raise unexpected_output("the phone did not report its battery")
        return {"connection": "ready", "model": self._property("ro.product.model"),
                "android": self._property("ro.build.version.release"), "android_id": android_id, "mark": self.mark(),
                "battery": int(level[1]), "network": network.read(self._adb)}

    def mark(self):
        return self._adb.shell(f"if [ -e {MARK_FILE} ]; then cat {MARK_FILE}; fi").strip() or None

    def write_mark(self, mark: str):
        self._adb.shell(f"echo {mark} > {MARK_FILE}")
        if self.mark() != mark:
            raise RpcError("command_failed", "the phone did not keep the mark written to it")

    def _property(self, name: str) -> str:
        return self._adb.shell(f"getprop {name}").strip()

    def _unlock(self):
        if "mWakefulness=Awake" not in self._adb.shell("dumpsys power"):
            self._adb.shell("input keyevent KEYCODE_WAKEUP")
        if not self._locked():
            return
        self._adb.shell("wm dismiss-keyguard")
        self._clock.sleep(POLL_S)
        if self._locked():
            raise RpcError("phone_locked", "the phone has a screen lock that only a person can open; the owner must remove "
                                           "the screen lock in its settings")

    def _locked(self) -> bool:
        found = KEYGUARD.search(self._adb.shell("dumpsys window"))
        if found is None:
            raise unexpected_output("the phone did not say whether its screen is locked")
        return found[1] == "true"
