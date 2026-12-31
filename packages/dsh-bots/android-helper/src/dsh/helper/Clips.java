package dsh.helper;

import java.util.Map;

final class Clips<T> implements Lender {
    private final ClipboardStore<T> store;

    Clips(ClipboardStore<T> store) {
        this.store = store;
    }

    Map<String, Object> get(int limit) {
        T current = store.current();
        if (current == null) return Map.of("text", "", "length", 0);
        Clip clip = store.look(current);
        if (clip.sensitive()) {
            throw new Failure("clipboard_sensitive", "what the clipboard holds is marked as sensitive, such as a password, "
                    + "so it is not read");
        }
        if (clip.text() == null) throw new Failure("clipboard_not_text", "the clipboard holds something other than text");
        String text = clip.text();
        int end = Math.min(limit, text.length());
        if (end > 0 && end < text.length() && Character.isHighSurrogate(text.charAt(end - 1))) end--;
        return Map.of("text", text.substring(0, end), "length", text.length());
    }

    void set(String text) {
        if (text.isEmpty()) {
            store.clear();
        } else {
            store.put(store.plain(text));
        }
        T current = store.current();
        String held = current == null ? "" : store.look(current).text();
        if (!text.equals(held)) {
            throw new Failure("clipboard_unconfirmed", "the clipboard does not hold the text after it was set");
        }
    }

    @Override
    public boolean lend(String text, Runnable prepare, Runnable use) {
        T before = store.current();
        store.put(store.passing(text));
        try {
            prepare.run();
        } catch (RuntimeException error) {
            giveBack(before);
            throw error;
        }
        boolean used = false;
        try {
            use.run();
            used = true;
        } finally {
            if (!used) store.clear();
        }
        return giveBack(before);
    }

    private boolean giveBack(T before) {
        if (before == null) {
            store.clear();
            return true;
        }
        try {
            store.put(before);
            return true;
        } catch (RuntimeException error) {
            store.clear();
            return false;
        }
    }
}
