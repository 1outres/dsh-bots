package dsh.helper;

record Field(String text, boolean password, boolean multiLine, boolean silent, int selectionStart, int selectionEnd) {
    static String held(CharSequence shown, CharSequence hint, boolean mayShowItsHint) {
        String text = shown == null ? "" : shown.toString();
        boolean isHint = mayShowItsHint && hint != null && hint.length() > 0 && text.strip().contentEquals(hint);
        return isHint ? "" : text;
    }

    int from() {
        return caretKnown() ? Math.min(selectionStart, selectionEnd) : text.length();
    }

    int to() {
        return caretKnown() ? Math.max(selectionStart, selectionEnd) : text.length();
    }

    private boolean caretKnown() {
        return Math.min(selectionStart, selectionEnd) >= 0 && Math.max(selectionStart, selectionEnd) <= text.length();
    }
}
