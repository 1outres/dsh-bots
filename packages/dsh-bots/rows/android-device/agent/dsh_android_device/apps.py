import re
import shlex

from .errors import RpcError, invalid_params

PACKAGE = re.compile(r"[A-Za-z]\w*(\.[A-Za-z]\w*)+", re.ASCII)
COMPONENT = re.compile(r"[\w.]+/[\w.$]+", re.ASCII)
FAILED = re.compile(r"^Error:", re.MULTILINE)
LISTED = re.compile(r"package:(\S+) versionCode:(\d+)")
INSTALL_TIMEOUT_S = 300


def launch(adb, package: str) -> str:
    if PACKAGE.fullmatch(package) is None:
        raise invalid_params(f"{package!r} is not a package name like com.android.settings")
    resolved = adb.shell("cmd package resolve-activity --brief -a android.intent.action.MAIN "
                         f"-c android.intent.category.LAUNCHER {package}").strip().split("\n")[-1].strip()
    if COMPONENT.fullmatch(resolved) is None:
        raise RpcError("not_launchable", f"{package} is not installed or has no screen to open")
    said = adb.shell(f"am start -W -n {shlex.quote(resolved)}", timeout=60)
    if FAILED.search(said) is not None:
        raise RpcError("command_failed", f"Android did not open {resolved}: {said.strip()[-500:]}")
    return resolved


def install(adb, path: str) -> list[dict]:
    before = _versions(adb)
    result = adb.attempt("install", "-r", path, timeout=INSTALL_TIMEOUT_S)
    if result.code != 0 or "Success" not in result.text():
        raise RpcError("install_failed", f"Android did not install {path}: {result.detail()}")
    return [{"package": package, "version_code": version} for package, version in sorted(_versions(adb).items())
            if before.get(package) != version]


def _versions(adb) -> dict[str, int]:
    listed = adb.shell("pm list packages --show-versioncode")
    return {package: int(version) for package, version in LISTED.findall(listed)}
