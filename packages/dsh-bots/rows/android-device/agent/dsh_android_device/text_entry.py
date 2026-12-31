import shlex
from typing import Callable, Optional

from . import inputs
from .errors import RpcError, invalid_params
from .hierarchy import MASK, Element, walk
from .limits import CHAR_LASTS_S, MAX_LINE_BREAKS, MAX_TYPED_CHARS, TYPE_CHUNK

TEXT_FIELDS = ("EditText", "AutoCompleteTextView")


def enter(adb, read: Callable[[], list[Element]], text: str):
    _check(text)
    rows = text.split("\n")
    for index, row in enumerate(rows):
        last = index == len(rows) - 1
        if last and index > 0 and not row:
            return
        try:
            _enter_row(adb, read, row)
            if not last:
                inputs.key(adb, ["enter"])
        except RpcError as error:
            if index == 0:
                raise
            raise RpcError(error.code, f"line {index + 1}: {error.message} (the {index} before it went in, with Enter)") from None


def _check(text: str):
    if any(char != "\n" and not " " <= char <= "~" for char in text):
        raise RpcError("unsupported_text", "only printable ASCII and line breaks can be typed; nothing was typed")
    if len(text) > MAX_TYPED_CHARS or text.count("\n") > MAX_LINE_BREAKS:
        raise invalid_params(f"text has more than {MAX_TYPED_CHARS} characters or {MAX_LINE_BREAKS} line breaks; "
                             "type it in parts; nothing was typed")


def _enter_row(adb, read: Callable[[], list[Element]], row: str):
    before = _focused_field(read())
    if before is None:
        raise RpcError("no_text_field", "no text field has the focus, so nothing was typed here; tap the field first")
    if not row:
        return
    for part in _parts(row):
        adb.act_private("input text " + shlex.quote(part.replace(" ", "%s")), len(part) * CHAR_LASTS_S)
    try:
        after = _focused_field(read())
    except RpcError as error:
        if error.code in ("deadline_exceeded", "interrupted"):
            raise
        raise _unconfirmed(f"the screen could not be read afterwards ({error.code})") from None
    if after is None or not _same_field(before, after):
        raise _unconfirmed("the field does not have the focus any more")
    password = "password" in before.states
    if not _holds(before.content, after.content, MASK * len(row) if password else row, password):
        raise _unconfirmed("the field does not hold it exactly: characters are missing, or the app changed them")


def _unconfirmed(reason: str) -> RpcError:
    return RpcError("text_unconfirmed", f"typed, but not confirmed: {reason}. Read the field with {{tree}}, and "
                                        "clear it before typing again")


def _focused_field(roots: list[Element]) -> Optional[Element]:
    fields = [element for element in walk(roots) if "focused" in element.states and element.role.endswith(TEXT_FIELDS)]
    return fields[-1] if fields else None


def _same_field(before: Element, after: Element) -> bool:
    a, b = before.identity, after.identity
    return (a.package, a.cls, a.resource_id) == (b.package, b.cls, b.resource_id)


def _holds(before: Optional[str], after: Optional[str], typed: str, password: bool) -> bool:
    if before is None or after is None or after == before:
        return False
    if after == typed and not password:
        return True
    end = len(typed)
    return any(after[at:at + end] == typed and after[:at] + after[at + end:] == before
               for at in range(len(after) - end + 1))


def _parts(row: str) -> list[str]:
    pieces = row.split("%s")
    whole = [("s" if index > 0 else "") + piece + ("%" if index < len(pieces) - 1 else "")
             for index, piece in enumerate(pieces)]
    return [piece[at:at + TYPE_CHUNK] for piece in whole for at in range(0, len(piece), TYPE_CHUNK)]
