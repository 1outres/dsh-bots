from dsh_android_device.errors import RpcError

SERIAL = "emulator-5554"
UNIT = "dsh-android-emulator.service"
ACTIVE = ("active", "activating")
POLL_S = 1
START_TIMEOUT_S = 90
LOG_TAIL_BYTES = 2000
REFUSALS_TO_BELIEVE = 3


class Emulator:
    def __init__(self, commands, adb, clock, log_path: str):
        self._commands = commands
        self._adb = adb
        self._clock = clock
        self._log_path = log_path
        self._refusals = 0

    def state(self) -> str:
        shown = self._commands.run(["systemctl", "--user", "show", "--property=ActiveState", "--value", UNIT], 10)
        if shown.code != 0:
            raise RpcError("command_failed", f"systemctl could not read {UNIT}: {shown.detail()}")
        if shown.text().strip() not in ACTIVE:
            return "stopped"
        return "running" if self._booted() else "booting"

    def _booted(self) -> bool:
        try:
            answer = self._adb.attempt("shell", "getprop sys.boot_completed", timeout=10)
        except RpcError as error:
            if error.code == "timed_out":
                return False
            raise
        refused = answer.code != 0 and "unauthorized" in answer.stderr
        self._refusals = self._refusals + 1 if refused else 0
        if self._refusals >= REFUSALS_TO_BELIEVE:
            raise RpcError("device_unauthorized", "Android does not accept this VM's adb key. It learns the key only when "
                                                  "the device starts for the first time, so waiting does not help: the "
                                                  "owner must put back the key the device was made with")
        return answer.code == 0 and answer.text().strip() == "1"

    def start(self, wait_ms: int) -> dict:
        started = False
        state = self.state()
        if state == "stopped":
            begun = self._commands.run(["systemctl", "--user", "start", UNIT], START_TIMEOUT_S)
            if begun.code != 0:
                raise RpcError("emulator_not_started", f"the Android emulator did not start: {begun.detail()}{self._log_tail()}")
            started = True
            state = self.state()
        deadline = self._clock.now() + wait_ms / 1000
        while state == "booting" and self._clock.now() < deadline:
            self._clock.sleep(POLL_S)
            state = self.state()
        if state == "stopped":
            raise RpcError("emulator_exited", f"the Android emulator exited while it was starting{self._log_tail()}")
        return {"state": state, "started": started}

    def _log_tail(self) -> str:
        try:
            with open(self._log_path, "rb") as log:
                log.seek(0, 2)
                log.seek(max(0, log.tell() - LOG_TAIL_BYTES))
                return "; the end of its log: " + log.read().decode("utf-8", "replace").strip()
        except OSError as error:
            return f"; its log cannot be read ({error.strerror})"
