from .errors import RpcError, invalid_params
from .limits import MAX_KEYED_CHARS, MAX_LINE_BREAKS, MAX_TYPED_CHARS


def enter(helper, text: str, replace: bool) -> list[str]:
    if any(_is_control(char) for char in text):
        raise RpcError("unsupported_text", "control characters other than line breaks cannot be typed; nothing was typed")
    _check_size(text, MAX_TYPED_CHARS)
    return helper.type(text, replace)


def send_keys(helper, text: str, replace: bool) -> list[str]:
    if any(char != "\n" and not " " <= char <= "~" for char in text):
        raise RpcError("unsupported_text", "only printable ASCII and line breaks can be sent as keys; nothing was typed")
    _check_size(text, MAX_KEYED_CHARS)
    if replace:
        raise invalid_params("keys cannot replace what a field holds; nothing was typed")
    helper.keys(text)
    return ["not_confirmed"]


WAYS = {"field": enter, "keys": send_keys}


def _check_size(text: str, most: int):
    if not 1 <= len(text) <= most or text.count("\n") > MAX_LINE_BREAKS:
        raise invalid_params(f"text must have 1 to {most} characters and at most {MAX_LINE_BREAKS} line breaks; "
                             "type it in parts; nothing was typed")


def _is_control(char: str) -> bool:
    return char != "\n" and (char < " " or "\x7f" <= char <= "\x9f" or "\ud800" <= char <= "\udfff")
