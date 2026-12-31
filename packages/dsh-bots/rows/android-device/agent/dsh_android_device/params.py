from .errors import invalid_params

_REQUIRED = object()


def _get(p: dict, key: str, kind, default):
    if key not in p or p[key] is None:
        if default is _REQUIRED:
            raise invalid_params(f"{key} is required")
        return default
    value = p[key]
    if not isinstance(value, kind) or (kind is int and isinstance(value, bool)):
        raise invalid_params(f"{key} must be {kind.__name__}")
    return value


def text(p: dict, key: str, default=_REQUIRED, max_len: int = 4000):
    value = _get(p, key, str, default)
    if value is not None and len(value) > max_len:
        raise invalid_params(f"{key} is longer than {max_len}")
    return value


def integer(p: dict, key: str, default=_REQUIRED, lo: int = 0, hi: int = 1 << 31):
    value = _get(p, key, int, default)
    if value is not None and not lo <= value <= hi:
        raise invalid_params(f"{key} must be from {lo} to {hi}")
    return value


def flag(p: dict, key: str) -> bool:
    return _get(p, key, bool, False)


def choice(p: dict, key: str, options, default=_REQUIRED) -> str:
    value = text(p, key, default)
    if value not in options:
        raise invalid_params(f"{key} must be one of {', '.join(options)}")
    return value


def strings(p: dict, key: str, default=_REQUIRED, max_items: int = 32) -> list:
    value = _get(p, key, list, default)
    if len(value) > max_items or not all(isinstance(v, str) for v in value):
        raise invalid_params(f"{key} must be a list of at most {max_items} strings")
    return value


def integers(p: dict, key: str, count: int) -> list:
    value = _get(p, key, list, _REQUIRED)
    if len(value) != count or not all(type(v) is int for v in value):
        raise invalid_params(f"{key} must be a list of {count} integers")
    return value


def obj(p: dict, key: str, default=_REQUIRED):
    return _get(p, key, dict, default)
