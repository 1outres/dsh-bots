import base64
import io

from .errors import RpcError, unexpected_output

try:
    from PIL import Image as PILLOW
except ImportError:
    PILLOW = None

JPEG_SIGNATURE = b"\xff\xd8"
SHORT_SIDE = 480
QUALITY = 70


def capture(adb, pillow) -> dict:
    if pillow is None:
        raise RpcError("pillow_missing", "Python has no Pillow here, which makes the pictures of the screen small enough")
    taken = adb.read("screencap -j")
    if not taken.startswith(JPEG_SIGNATURE):
        raise unexpected_output("screencap did not answer a JPEG")
    try:
        picture = pillow.open(io.BytesIO(taken))
        small = picture.convert("RGB").resize(_fitted(picture.size), reducing_gap=2.0)
    except OSError as error:
        raise unexpected_output(f"the picture of the screen could not be read: {error}") from None
    out = io.BytesIO()
    small.save(out, "JPEG", quality=QUALITY)
    data = out.getvalue()
    return {"format": "jpeg", "width": small.size[0], "height": small.size[1], "bytes": len(data),
            "data": base64.b64encode(data).decode("ascii"),
            "screen": {"width": picture.size[0], "height": picture.size[1]}}


def _fitted(size: tuple[int, int]) -> tuple[int, int]:
    scale = min(1, SHORT_SIDE / min(size))
    return round(size[0] * scale), round(size[1] * scale)
