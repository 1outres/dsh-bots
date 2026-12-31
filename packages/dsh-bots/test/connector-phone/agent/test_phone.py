import io
import json
import sys
import unittest

sys.path[:0] = sys.argv.pop(1).split(":")

from dsh_android_device.adb import Adb
from dsh_android_device.commands import BoundedCommands, Result
from dsh_android_device.errors import RpcError
from dsh_android_device.server import converse
from dsh_android_device.snapshots import SnapshotStore
from dsh_phone_agent.phone import Phone
from dsh_phone_agent.service import PhoneService
from fakes import Clock, Commands


def failed(message):
    return Result(1, b"", message)


class Device:
    def __init__(self):
        self.clock = Clock()
        self.connection = "device\n"
        self.booted = "1\n"
        self.awake = True
        self.locked = False
        self.has_pin = False
        self.mark = ""
        self.airplane = True
        self.wifi = False
        self.data = True
        self.data_until = float("inf")
        self.joins = "bot-1"
        self.joins_at = 0.0
        self.obeys = True
        self.saved = ["bot-1"]
        self.sim = "ABSENT,ABSENT"
        self.commands = Commands({
            "cmd wifi status;": self.network_report,
            "get-state": lambda _: self.connection,
            "getprop sys.boot_completed": lambda _: self.booted,
            "getprop ro.product.model": "A001T\n",
            "getprop ro.build.version.release": "16\n",
            "settings get secure android_id": "0123456789abcdef\n",
            "dumpsys battery": "Current Battery Service state:\n  AC powered: false\n  level: 83\n  scale: 100\n",
            "dumpsys power": lambda _: f"  mWakefulness={'Awake' if self.awake else 'Asleep'}\n",
            "dumpsys window displays": "cur=1080x2400",
            "dumpsys window": lambda _: f"    isKeyguardShowing={str(self.locked).lower()}\n",
            "KEYCODE_WAKEUP": self.wake,
            "wm dismiss-keyguard": self.dismiss,
            "echo ": self.write_mark,
            "cat ": lambda _: self.mark + "\n",
            "airplane-mode enable; cmd wifi set-wifi-enabled disabled": self.shut,
            "airplane-mode": self.set_airplane,
            "set-wifi-enabled": self.set_wifi,
            "svc data disable": self.stop_data,
        })
        bounded = BoundedCommands(self.commands, self.clock)
        adb = Adb(bounded, "adb", "S1")
        self.service = PhoneService(adb, Phone(adb, self.clock), self.clock, SnapshotStore(), bounded, None)

    def wake(self, _):
        self.awake = True
        return ""

    def dismiss(self, _):
        self.locked = self.locked and self.has_pin
        return ""

    def write_mark(self, line):
        self.mark = line.split("echo ")[1].split(" ")[0]
        return ""

    def set_airplane(self, line):
        if self.obeys:
            self.airplane = "enable" in line.split("airplane-mode ")[1]
        return ""

    def set_wifi(self, line):
        if self.obeys:
            self.wifi = line.endswith("enabled")
            self.joins_at += self.clock.now()
        return ""

    def shut(self, _):
        if self.connection != "device\n":
            return failed("error: no answer")
        if self.obeys:
            self.airplane, self.wifi = True, False
        return ""

    def stop_data(self, _):
        self.data_until = self.clock.now() + 2
        return ""

    def network_report(self, _):
        listed = "Network Id      SSID                         Security type\n" + "".join(
            f"{i}            {ssid:<32} wpa2-psk\n{i}            {ssid:<32} wpa3-sae^\n" for i, ssid in enumerate(self.saved))
        data = self.data and self.clock.now() < self.data_until
        return (f"{self.wifi_status()}{listed if self.saved else 'No networks'}\nairplane_mode_on={int(self.airplane)}\n"
                f"mobile_data={int(data)}\nsim={self.sim}\n")

    def wifi_status(self):
        if not self.wifi:
            return "Wifi is disabled\n"
        joined = self.joins is not None and self.clock.now() >= self.joins_at
        return "Wifi is enabled\n" + (f'Wifi is connected to "{self.joins}"\n' if joined else "Wifi is not connected\n")

    def call(self, method, **params):
        return self.service.call(method, params, self.clock.now())


class PhoneTest(unittest.TestCase):
    def refuses(self, code, device, method, **params):
        with self.assertRaises(RpcError) as caught:
            device.call(method, **params)
        self.assertEqual(caught.exception.code, code)
        return caught.exception.message

    def test_names_what_keeps_the_phone_from_answering(self):
        for said, connection, code in (
                (failed("error: device 'S1' not found"), "absent", "phone_absent"),
                (failed("error: device unauthorized.\nThis adb server's $ADB_VENDOR_KEYS is not set"), "unauthorized",
                 "phone_unauthorized"),
                (failed("error: device offline"), "offline", "phone_offline"),
                ("recovery\n", "offline", "phone_offline"),
                (failed("error: something new"), None, "command_failed")):
            device = Device()
            device.connection = said
            if connection is None:
                self.refuses(code, device, "inspect")
            else:
                self.assertEqual(device.call("inspect"), {"connection": connection})
            self.refuses(code, device, "start")
            self.refuses(code, device, "offline")

    def test_inspects_a_phone(self):
        device = Device()
        self.assertEqual(device.call("inspect"), {
            "connection": "ready", "model": "A001T", "android": "16", "android_id": "0123456789abcdef", "mark": None,
            "battery": 83, "network": {"airplane": True, "wifi": False, "ssid": None, "mobile_data": True, "saved": ["bot-1"], "sim": "none"}})
        device.booted = "\n"
        self.assertEqual(device.call("inspect"), {"connection": "booting"})

    def test_does_not_take_an_unread_answer_for_a_fact(self):
        good = Device().network_report("")
        for part, said in (("settings get secure android_id", "null\n"), ("dumpsys battery", ""),
                           ("cmd wifi status;", good.replace("airplane_mode_on=1", "airplane_mode_on=null")),
                           ("cmd wifi status;", good.replace("mobile_data=1", "mobile_data=")),
                           ("cmd wifi status;", good.replace("Wifi is disabled", "No shell command implementation.")),
                           ("cmd wifi status;", good.replace("Network Id ", "Sorry ")),
                           ("cmd wifi status;", good.replace("sim=", "sam="))):
            device = Device()
            device.commands.answers[part] = said
            self.refuses("unexpected_output", device, "inspect")

    def test_marks_a_phone_and_reads_the_mark_back(self):
        device = Device()
        self.assertEqual(device.call("mark", mark="8c1f-22"), {"mark": "8c1f-22"})
        self.assertEqual(device.call("inspect")["mark"], "8c1f-22")
        self.refuses("invalid_params", device, "mark", mark="x; reboot")
        device.commands.answers["echo "] = ""
        self.refuses("command_failed", device, "mark", mark="ffff-1")

    def test_wakes_and_unlocks_the_screen_before_a_call(self):
        device = Device()
        device.awake, device.locked = False, True
        self.assertEqual(device.call("start"), {"state": "running", "started": False})
        self.assertEqual((device.awake, device.locked), (True, False))
        device.awake, device.locked, device.has_pin = False, True, True
        self.assertIn("screen lock", self.refuses("phone_locked", device, "start"))

    def test_waits_for_a_phone_that_boots(self):
        device = Device()
        device.booted = "\n"
        self.assertEqual(device.call("start"), {"state": "booting", "started": False})
        self.assertGreaterEqual(device.clock.now(), 10)

    def test_goes_offline_and_proves_it(self):
        device = Device()
        device.airplane, device.wifi = False, True
        network = device.call("offline")["network"]
        self.assertEqual((network["airplane"], network["wifi"], network["ssid"]), (True, False, None))
        device.airplane, device.obeys = False, False
        self.refuses("network_not_closed", device, "offline")

    def test_sends_offline_first_and_in_one_command(self):
        device = Device()
        device.airplane, device.wifi = False, True
        device.call("offline")
        self.assertIn("airplane-mode enable; cmd wifi set-wifi-enabled disabled", device.commands.calls[0])
        self.assertEqual(len(device.commands.calls), 2)

    def test_goes_online_on_its_own_network_only_and_without_mobile_data(self):
        device = Device()
        device.joins_at = 5
        self.assertEqual(device.call("online", ssid="bot-1")["network"],
                         {"airplane": False, "wifi": True, "ssid": "bot-1", "mobile_data": False, "saved": ["bot-1"],
                          "sim": "none"})
        order = [line.split("shell ")[1] for line in device.commands.calls if "status;" not in line and
                 any(word in line for word in ("svc data", "airplane-mode ", "set-wifi"))]
        self.assertEqual(order, ["svc data disable", "cmd connectivity airplane-mode disable",
                                 "cmd wifi set-wifi-enabled enabled"])
        device.commands.calls.clear()
        device.call("online", ssid="bot-1")
        self.assertEqual(device.commands.sent("set-wifi"), [])

    def test_closes_the_network_again_when_it_is_the_wrong_one(self):
        for joins in ("home", None):
            device = Device()
            device.joins = joins
            message = self.refuses("wrong_network", device, "online", ssid="bot-1")
            self.assertIn("bot-1", message)
            self.assertEqual((device.airplane, device.wifi), (True, False))

    def test_leaves_a_wrong_network_as_soon_as_it_sees_it(self):
        device = Device()
        device.joins = "home"
        self.refuses("wrong_network", device, "online", ssid="bot-1")
        self.assertLess(device.clock.now(), 5)

    def test_opens_nothing_while_another_network_is_saved(self):
        for saved in (["bot-1", "home"], ["home"], []):
            device = Device()
            device.saved = saved
            device.commands.answers["svc data disable"] = lambda _: self.fail("it began to open the network")
            message = self.refuses("other_networks", device, "online", ssid="bot-1")
            self.assertIn("bot-1", message)
            self.assertEqual((device.airplane, device.wifi), (True, False))
            self.assertEqual(device.commands.sent("airplane-mode disable"), [])

    def test_closes_an_open_network_once_another_one_is_saved(self):
        device = Device()
        device.call("online", ssid="bot-1")
        device.saved.append("cafe with spaces")
        self.assertEqual(device.call("network")["network"]["saved"], ["bot-1", "cafe with spaces"])
        self.refuses("other_networks", device, "online", ssid="bot-1")
        self.assertEqual((device.airplane, device.wifi), (True, False))

    def test_opens_nothing_unless_the_phone_says_that_it_has_no_sim(self):
        for state, sim in (("LOADED,ABSENT", "present"), ("ABSENT,READY", "present"), ("PIN_REQUIRED", "present"),
                           ("ABSENT,UNKNOWN", "unknown"), ("NOT_READY", "unknown"), ("", "unknown")):
            device = Device()
            device.sim = state
            self.assertEqual(device.call("network")["network"]["sim"], sim)
            self.refuses("sim_not_absent", device, "online", ssid="bot-1")
            self.assertEqual(device.commands.sent("airplane-mode disable"), [])

    def test_does_not_go_online_while_mobile_data_stays_on(self):
        device = Device()
        device.commands.answers["svc data disable"] = ""
        self.refuses("mobile_data_on", device, "online", ssid="bot-1")
        self.assertTrue(device.airplane)

    def test_speaks_over_its_standard_input_and_output(self):
        device = Device()
        out = io.BytesIO()
        converse((device.service,), io.BytesIO(b'{"id":1,"method":"inspect"}\n{"id":2,"method":"state"}\n'), out)
        first, second = [json.loads(line) for line in out.getvalue().splitlines()]
        self.assertEqual(first["result"]["connection"], "ready")
        self.assertEqual(second["error"]["code"], "method_not_found")


unittest.main()
