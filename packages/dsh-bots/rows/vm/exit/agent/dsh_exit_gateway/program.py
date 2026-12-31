import fcntl
import json
import os
import signal
import sys

from . import arp, echo, exit_probe
from .errors import GatewayFailure, bad_request
from .gateway import Gateway, Paths
from .names import WAN
from .request import parse_host_question, parse_links, parse_setup, parse_url
from .system import SystemClock, SystemCommands, ethernet_macs

MAX_INPUT = 1 << 20
IN_TURN = ("status", "lock", "apply", "links")


def body_of(stdin):
    data = stdin.read(MAX_INPUT + 1)
    if len(data) > MAX_INPUT:
        raise bad_request("the request is too large")
    if not data:
        return None
    try:
        return json.loads(data)
    except ValueError:
        raise bad_request("the request is not JSON") from None


def reply_to(command: str, stdin, handlers: dict) -> dict:
    handler = handlers.get(command)
    try:
        if handler is None:
            raise GatewayFailure("unknown_command", "the gateway does not know this command")
        return {"ok": True, "result": handler(body_of(stdin))}
    except GatewayFailure as failure:
        return {"ok": False, "error": {"code": failure.code, "message": failure.message}}
    except Exception as error:
        return {"ok": False, "error": {"code": "internal", "message": f"unexpected {type(error).__name__}"}}


def answer(command: str, stdin, stdout, handlers: dict) -> None:
    stdout.write(json.dumps(reply_to(command, stdin, handlers)) + "\n")


def handlers_of(gateway: Gateway) -> dict:
    def probe_host(body) -> dict:
        addresses, bridges = parse_host_question(body)
        links = {link.slot: link for link in gateway.links()}
        if not bridges.keys() <= links.keys():
            raise GatewayFailure("unknown_link", "the gateway has no such link")
        answered, passed = set(), set()
        for slot, bridge_mac in bridges.items():
            link = links[slot]
            frames = arp.ask(link.nic, link.gateway, addresses)
            answered.update(arp.answered(frames, addresses, [link.bot_mac]))
            passed.update(echo.ways_through_host(link.nic, WAN, bridge_mac, gateway.ends(link)))
        return {"answered": sorted(answered), "passed": sorted(passed)}

    return {
        "status": lambda _: gateway.status(),
        "lock": lambda _: gateway.lock(),
        "apply": lambda body: gateway.apply(parse_setup(body)),
        "links": lambda body: gateway.set_links(parse_links(body)),
        "probe-exit": lambda body: exit_probe.probe(parse_url(body)),
        "probe-host": probe_host,
    }


def stop_on_request() -> None:
    def stop(number, _frame):
        signal.signal(number, signal.SIG_IGN)
        raise SystemExit(128 + number)

    signal.signal(signal.SIGTERM, stop)


def perform(command: str, stdin, stdout, gateway: Gateway, run: str) -> None:
    stop_on_request()
    if command not in IN_TURN:
        answer(command, stdin, stdout, handlers_of(gateway))
        return
    os.makedirs(run, mode=0o755, exist_ok=True)
    with open(os.path.join(run, "turn"), "w") as turn:
        fcntl.flock(turn, fcntl.LOCK_EX)
        answer(command, stdin, stdout, handlers_of(gateway))


def main() -> None:
    paths = Paths()
    gateway = Gateway(SystemCommands(), paths, SystemClock(), ethernet_macs)
    command = sys.argv[1] if len(sys.argv) == 2 else ""
    perform(command, sys.stdin.buffer, sys.stdout, gateway, paths.run)
