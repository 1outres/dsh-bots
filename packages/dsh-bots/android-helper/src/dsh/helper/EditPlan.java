package dsh.helper;

record EditPlan(String text, int caret, boolean writes, boolean enter, int lines) {
    private static final char MASK = '\u2022';

    static EditPlan of(Field field, String typed, boolean replace) {
        Row row = Row.first(typed, field.multiLine());
        String piece = row.text();
        if (replace) return new EditPlan(piece, piece.length(), true, row.enter(), row.lines());
        if (field.password() && !field.text().isEmpty() && !piece.isEmpty()) {
            throw new Failure("password_not_empty", "the password field is not empty, and what it holds cannot be read, "
                    + "so nothing was typed; ask for the whole password to be replaced");
        }
        String before = field.text().substring(0, field.from());
        return new EditPlan(before + piece + field.text().substring(field.to()), before.length() + piece.length(),
                !piece.isEmpty(), row.enter(), row.lines());
    }

    boolean heldBy(Field after) {
        if (after.password()) return text.equals(after.text()) || isMaskOf(after.text());
        return text.equals(after.text());
    }

    private boolean isMaskOf(String shown) {
        boolean dots = shown.chars().allMatch(each -> each == MASK);
        return dots && (shown.length() == text.length() || shown.length() == text.codePointCount(0, text.length()));
    }
}
