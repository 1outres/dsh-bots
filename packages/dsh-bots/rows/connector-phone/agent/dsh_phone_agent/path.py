import re

from dsh_android_device.errors import unexpected_output

REPORT = 'echo "route=$(ip -4 route get 1.1.1.1 2>/dev/null)"; ip -o link show; ip -o addr show'
ROUTE = re.compile(r"^route=(.*)$", re.MULTILINE)
FOUND = re.compile(r"\bvia ([0-9.]+) dev (\S+)")
LINK = re.compile(r"^\d+: ([^:@\s]+)[^:]*: .*?link/ether ([0-9a-f:]{17})", re.MULTILINE)
GLOBAL = re.compile(r"^\d+: \S+ +inet6? ([0-9a-f.:]+)/\d+ .*\bscope global\b", re.MULTILINE)
POLL_S = 1
LEASE_S = 25


def read(adb, clock) -> dict:
    deadline = clock.now() + LEASE_S
    found = _now(adb)
    while found["gateway"] is None and clock.now() < deadline:
        clock.sleep(POLL_S)
        found = _now(adb)
    return found


def _now(adb) -> dict:
    said = adb.shell(REPORT)
    route = ROUTE.search(said)
    if route is None:
        raise unexpected_output("the phone did not report its route")
    way = FOUND.search(route[1])
    macs = dict(LINK.findall(said))
    return {"mac": None if way is None else macs.get(way[2]), "addresses": GLOBAL.findall(said),
            "gateway": None if way is None else way[1]}
