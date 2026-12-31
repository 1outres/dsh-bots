package dsh.helper;

import java.util.Base64;
import java.util.Map;

record Still(Size screen, Size size, boolean secure, byte[] jpeg) {
    Map<String, Object> result() {
        if (jpeg.length < 2 || jpeg[0] != (byte) 0xff || jpeg[1] != (byte) 0xd8) {
            throw new Failure("picture_failed", "Android did not make a JPEG of its screen");
        }
        return Map.of("data", Base64.getEncoder().encodeToString(jpeg), "size", size.sides(), "screen", screen.sides(),
                "secure", secure);
    }
}
