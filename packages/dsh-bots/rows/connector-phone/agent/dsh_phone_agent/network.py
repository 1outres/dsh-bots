import re

from dsh_android_device.errors import RpcError, unexpected_output

REPORT = ("cmd wifi status; cmd wifi list-networks; "
          "echo airplane_mode_on=$(settings get global airplane_mode_on); "
          "echo mobile_data=$(settings get global mobile_data); echo sim=$(getprop gsm.sim.state)")
WIFI = re.compile(r"^Wifi is (enabled|disabled)$", re.MULTILINE)
JOINED = re.compile(r'^Wifi is connected to "(.*)"', re.MULTILINE)
SAVED_HEAD = re.compile(r"^Network Id +SSID +Security type *$", re.MULTILINE)
SAVED = re.compile(r"^\d+ +(.*?) +\S+$", re.MULTILINE)
NONE_SAVED = re.compile(r"^No networks$", re.MULTILINE)
SIM = re.compile(r"^sim=(.*)$", re.MULTILINE)
SIM_UNKNOWN = ("", "UNKNOWN", "NOT_READY")
CLOSE = "cmd connectivity airplane-mode enable; cmd wifi set-wifi-enabled disabled"
POLL_S = 1
CLOSE_POLL_S = 0.2
CLOSE_TIMEOUT_S = 15
DATA_TIMEOUT_S = 10
JOIN_TIMEOUT_S = 45


def read(adb) -> dict:
    said = adb.shell(REPORT)
    state = WIFI.search(said)
    if state is None:
        raise unexpected_output("the phone did not report its Wi-Fi")
    joined = JOINED.search(said)
    return {"airplane": _switch(said, "airplane_mode_on"), "wifi": state[1] == "enabled",
            "ssid": None if joined is None else joined[1], "mobile_data": _switch(said, "mobile_data"),
            "saved": _saved(said), "sim": _sim(said)}


def close(adb, clock) -> dict:
    adb.shell(CLOSE)
    found, closed = _until(adb, clock, CLOSE_TIMEOUT_S, _closed, CLOSE_POLL_S)
    if not closed:
        raise RpcError("network_not_closed", "the phone did not turn its network off; unplug its access point or turn "
                                             "the phone off by hand")
    return found


def join(adb, clock, ssid: str) -> dict:
    def joined(now):
        return not now["airplane"] and now["ssid"] == ssid and not now["mobile_data"]

    found = read(adb)
    refusal = _refusal(found, ssid)
    if refusal is not None:
        if not _closed(found):
            close(adb, clock)
        raise refusal
    if joined(found):
        return found
    adb.shell("svc data disable")
    _, stopped = _until(adb, clock, DATA_TIMEOUT_S, lambda now: not now["mobile_data"])
    if not stopped:
        close(adb, clock)
        raise RpcError("mobile_data_on", "the phone did not turn mobile data off, so it was kept offline")
    adb.shell("cmd connectivity airplane-mode disable")
    adb.shell("cmd wifi set-wifi-enabled enabled")
    found, _ = _until(adb, clock, JOIN_TIMEOUT_S, lambda now: joined(now) or now["ssid"] not in (None, ssid))
    if joined(found):
        return found
    close(adb, clock)
    there = "no Wi-Fi network" if found["ssid"] is None else f'the Wi-Fi network "{found["ssid"]}"'
    raise RpcError("wrong_network", f'the phone joined {there} instead of "{ssid}", so it was taken offline')


def _until(adb, clock, seconds: float, reached, poll: float = POLL_S) -> tuple[dict, bool]:
    deadline = clock.now() + seconds
    found = read(adb)
    while not reached(found) and clock.now() < deadline:
        clock.sleep(poll)
        found = read(adb)
    return found, reached(found)


def _closed(now: dict) -> bool:
    return now["airplane"] and not now["wifi"]


def _refusal(now: dict, ssid: str):
    if now["sim"] != "none":
        why = "has a SIM or eSIM" if now["sim"] == "present" else "does not say whether it has a SIM"
        return RpcError("sim_not_absent", f"the phone {why}, and mobile data would go around its network; remove every SIM "
                                          "and eSIM")
    if now["saved"] != [ssid]:
        return RpcError("other_networks", f'the phone must have saved the Wi-Fi network "{ssid}" and no other, but it has '
                                          f'{len(now["saved"])}; correct them in its settings')
    return None


def _saved(said: str) -> list[str]:
    head = SAVED_HEAD.search(said)
    if head is None:
        if NONE_SAVED.search(said) is None:
            raise unexpected_output("the phone did not list its saved Wi-Fi networks")
        return []
    listed = said[head.end():said.index("airplane_mode_on=", head.end())]
    return list(dict.fromkeys(SAVED.findall(listed)))


def _sim(said: str) -> str:
    found = SIM.search(said)
    if found is None:
        raise unexpected_output("the phone did not report its SIM")
    states = {state.strip() for state in found[1].split(",")}
    if states == {"ABSENT"}:
        return "none"
    return "unknown" if states <= {"ABSENT", *SIM_UNKNOWN} else "present"


def _switch(said: str, name: str) -> bool:
    found = re.search(rf"^{name}=([01])$", said, re.MULTILINE)
    if found is None:
        raise unexpected_output(f"the phone did not report its setting {name}")
    return found[1] == "1"
