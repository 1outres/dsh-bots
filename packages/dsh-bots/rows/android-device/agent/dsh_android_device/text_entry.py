from .errors import RpcError, invalid_params
from .limits import MAX_LINE_BREAKS, MAX_TYPED_CHARS


def enter(helper, text: str, replace: bool):
    if any(_is_control(char) for char in text):
        raise RpcError("unsupported_text", "control characters other than line breaks cannot be typed; nothing was typed")
    if not 1 <= len(text) <= MAX_TYPED_CHARS or text.count("\n") > MAX_LINE_BREAKS:
        raise invalid_params(f"text must have 1 to {MAX_TYPED_CHARS} characters and at most {MAX_LINE_BREAKS} line breaks; "
                             "type it in parts; nothing was typed")
    helper.type(text, replace)


def _is_control(char: str) -> bool:
    return char != "\n" and (char < " " or "\x7f" <= char <= "\x9f" or "\ud800" <= char <= "\udfff")
