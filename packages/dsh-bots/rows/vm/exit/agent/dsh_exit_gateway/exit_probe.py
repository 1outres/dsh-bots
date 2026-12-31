import json
import urllib.request

TIMEOUT_S = 10
MAX_BYTES = 1 << 16


def probe(url: str) -> dict:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(url, timeout=TIMEOUT_S) as response:
            body = json.loads(response.read(MAX_BYTES))
    except (OSError, ValueError) as error:
        return {"kind": "unreachable", "reason": f"{type(error).__name__}: {error}"[:300]}
    ip = body.get("ip") if isinstance(body, dict) else None
    mullvad = body.get("mullvad_exit_ip") if isinstance(body, dict) else None
    if not isinstance(ip, str) or not isinstance(mullvad, bool):
        return {"kind": "unreachable", "reason": "the check service gave an unknown answer"}
    return {"kind": "answered", "ip": ip, "mullvad": mullvad}
