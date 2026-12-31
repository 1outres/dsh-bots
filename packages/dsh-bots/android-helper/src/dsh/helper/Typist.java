package dsh.helper;

import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import java.util.function.Function;

final class Typist {
    private static final long CONFIRM_WAIT_MS = 5000;
    private static final long LATE_ANSWER_MS = 4000;
    private static final long POLL_MS = 50;
    private static final long CLIPBOARD_SPREAD_MS = 500;
    private static final long STOPPED_WAIT_MS = 1000;
    private static final String CLIPBOARD_EMPTIED = "The clipboard may be empty now";
    private static final String READ_AGAIN = "Read the field with {tree}, and clear it before typing again";
    private static final String LOOK_AT_THE_LOSS = "Look with {screenshot} before going on. " + CLIPBOARD_EMPTIED;
    private static final String LOOK_AGAIN = "A browser can go on answering with the old text of this editor, so look with "
            + "{screenshot}, and type again only when the text is not there. " + CLIPBOARD_EMPTIED;
    private final Target target;
    private final Lender clipboard;

    Typist(Target target, Lender clipboard) {
        this.target = target;
        this.clipboard = clipboard;
    }

    Typed type(String text, boolean replace) {
        Field field = target.read();
        if (field == null) throw noTextField();
        Row row = Row.first(text, field.multiLine());
        if (row.enter() && !target.takesEnter()) {
            throw new Failure("unsupported_field", "this field takes no line break, so nothing was typed here");
        }
        if (target.stopped()) throw Pace.interrupted();
        Typed typed = field.silent() && !field.password()
                ? paste(new PastePlan(field, row.text(), replace), row.lines())
                : set(field, EditPlan.of(field, text, replace));
        if (!row.enter()) return typed;
        if (target.stopped()) throw Pace.interrupted();
        if (!target.enter()) throw unconfirmed("the text is in the field, but Enter was not accepted", READ_AGAIN);
        return typed;
    }

    static Failure noTextField() {
        return new Failure("no_text_field", "no text field has the focus, so nothing was typed here; tap the field first");
    }

    private Typed set(Field before, EditPlan plan) {
        Typed typed = new Typed(plan.lines(), true, true);
        if (!plan.writes()) return typed;
        carryOut(before, () -> target.set(plan.text()), "");
        confirm(after -> plan.heldBy(after) ? Held.EXACT : Held.NO, READ_AGAIN);
        if (plan.caret() < plan.text().length()) target.moveCaret(plan.caret());
        return typed;
    }

    private Typed paste(PastePlan plan, int lines) {
        if (!plan.writes()) return new Typed(lines, true, true);
        if (plan.text().isEmpty()) {
            target.selectAll();
            target.deleteSelected();
            confirm(plan::heldBy, LOOK_AGAIN);
            return new Typed(lines, true, true);
        }
        AtomicReference<Held> held = new AtomicReference<>();
        boolean kept = clipboard.lend(plan.text(), this::letTheClipboardSpread, () -> {
            if (plan.replace()) target.selectAll();
            carryOut(plan.before(), target::paste, ". " + CLIPBOARD_EMPTIED);
            held.set(confirm(plan::heldBy, LOOK_AGAIN));
        });
        return new Typed(lines, kept, held.get() == Held.EXACT);
    }

    private void letTheClipboardSpread() {
        target.pause(CLIPBOARD_SPREAD_MS);
        if (target.stopped()) throw Pace.interrupted();
    }

    private void carryOut(Field before, BooleanSupplier action, String consequence) {
        long began = target.now();
        boolean accepted = action.getAsBoolean();
        boolean answeredInTime = target.now() - began < LATE_ANSWER_MS;
        if (!accepted && answeredInTime && before.equals(target.read())) {
            throw new Failure("unsupported_field", "this field refused the text, so nothing was typed here" + consequence);
        }
    }

    private Held confirm(Function<Field, Held> look, String advice) {
        long end = target.now() + CONFIRM_WAIT_MS;
        boolean stopped = false;
        while (true) {
            Field after = target.read();
            Held held = after == null ? Held.NO : look.apply(after);
            if (held == Held.EXACT || held == Held.RESPACED) return held;
            if (!stopped && target.stopped()) {
                stopped = true;
                end = Math.min(end, target.now() + STOPPED_WAIT_MS);
            }
            if (target.now() >= end) throw stopped ? Pace.interrupted() : unconfirmed(reasonOf(after, held), held == Held.ALONE ? LOOK_AT_THE_LOSS : advice);
            target.pause(POLL_MS);
        }
    }

    private static String reasonOf(Field after, Held held) {
        if (after == null) return "the field does not have the focus any more";
        if (held == Held.ALONE) {
            return "the field holds the new text, but what it showed before is gone. That is right when it was only a "
                    + "placeholder, and a loss when it was a draft";
        }
        return "the field does not hold it exactly: the app changed or refused it";
    }

    private static Failure unconfirmed(String reason, String advice) {
        return new Failure("text_unconfirmed", "typed, but not confirmed: " + reason + ". " + advice);
    }
}
