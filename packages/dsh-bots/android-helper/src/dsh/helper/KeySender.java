package dsh.helper;

final class KeySender {
    private static final long TURN_MS = 1500;
    private final KeyTarget target;

    KeySender(KeyTarget target) {
        this.target = target;
    }

    int send(String text) {
        if (!text.chars().allMatch(each -> each == '\n' || each >= ' ' && each <= '~')) {
            throw new Failure("unsupported_text", "only printable ASCII and line breaks can be sent as keys; nothing was sent");
        }
        long end = target.now() + TURN_MS;
        int sent = 0;
        while (sent < text.length() && (sent == 0 || target.now() < end)) {
            if (!target.press(text.charAt(sent))) break;
            sent++;
        }
        if (sent == 0 && !text.isEmpty()) throw new Failure("keys_refused", "Android took no key");
        return sent;
    }
}
