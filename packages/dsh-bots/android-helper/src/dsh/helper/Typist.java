package dsh.helper;

final class Typist {
    private static final long CONFIRM_WAIT_MS = 5000;
    private static final long LATE_ANSWER_MS = 4000;
    private static final long POLL_MS = 50;
    private final Target target;

    Typist(Target target) {
        this.target = target;
    }

    int type(String text, boolean replace) {
        Field field = target.read();
        if (field == null) throw noTextField();
        EditPlan plan = EditPlan.of(field, text, replace);
        if (plan.enter() && !target.takesEnter()) {
            throw new Failure("unsupported_field", "this field takes no line break, so nothing was typed here");
        }
        if (plan.writes()) write(field, plan);
        if (plan.enter() && !target.enter()) throw unconfirmed("the text is in the field, but Enter was not accepted");
        return plan.lines();
    }

    static Failure noTextField() {
        return new Failure("no_text_field", "no text field has the focus, so nothing was typed here; tap the field first");
    }

    private void write(Field before, EditPlan plan) {
        long began = target.now();
        boolean accepted = target.set(plan.text());
        boolean answeredInTime = target.now() - began < LATE_ANSWER_MS;
        if (!accepted && answeredInTime && before.equals(target.read())) {
            throw new Failure("unsupported_field", "this field refused the text, so nothing was typed here");
        }
        confirm(plan);
        if (plan.caret() < plan.text().length()) target.moveCaret(plan.caret());
    }

    private void confirm(EditPlan plan) {
        long deadline = target.now() + CONFIRM_WAIT_MS;
        while (true) {
            Field after = target.read();
            if (after != null && plan.heldBy(after)) return;
            if (target.now() >= deadline) {
                throw unconfirmed(after == null ? "the field does not have the focus any more" : "the field does not hold it "
                        + "exactly: the app changed or refused it, or a web page may not know of it");
            }
            target.pause(POLL_MS);
        }
    }

    private static Failure unconfirmed(String reason) {
        return new Failure("text_unconfirmed", "typed, but not confirmed: " + reason + ". Read the field with {tree}, and "
                + "clear it before typing again");
    }
}
