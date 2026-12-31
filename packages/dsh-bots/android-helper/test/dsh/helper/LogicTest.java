package dsh.helper;

import java.util.List;
import java.util.Map;

public final class LogicTest {
    private static final String SMILE = "\uD83D\uDE00";

    private static Field field(String text, int start, int end) {
        return new Field(text, false, false, false, start, end);
    }

    private static Field lines(String text) {
        return new Field(text, false, true, false, -1, -1);
    }

    private static Field password(String text) {
        return new Field(text, true, false, false, -1, -1);
    }

    private static Field web(String text, boolean multiLine, int caret) {
        return new Field(text, false, multiLine, true, caret, caret);
    }

    private static void same(Object expected, Object actual) {
        if (!expected.equals(actual)) throw new AssertionError("expected " + expected + " but got " + actual);
    }

    private static void refuses(String code, Runnable work) {
        try {
            work.run();
        } catch (Failure failure) {
            same(code, failure.code);
            if (failure.getMessage().contains("hunter")) throw new AssertionError("the text is in the error");
            return;
        }
        throw new AssertionError("expected " + code);
    }

    private static void insertsAtTheCaretOrInPlaceOfTheSelection() {
        same(new EditPlan("abXcd", 3, true, false, 1), EditPlan.of(field("abcd", 2, 2), "X", false));
        same(new EditPlan("aXd", 2, true, false, 1), EditPlan.of(field("abcd", 1, 3), "X", false));
        same(new EditPlan("aXd", 2, true, false, 1), EditPlan.of(field("abcd", 3, 1), "X", false));
        same(new EditPlan("日本" + SMILE + "語", 4, true, false, 1), EditPlan.of(field("日本語", 2, 2), SMILE, false));
        same(new EditPlan("new", 3, true, false, 1), EditPlan.of(field("abcd", 2, 2), "new", true));
    }

    private static void addsAtTheEndWhenAndroidNamesNoCaret() {
        same(new EditPlan("abcdX", 5, true, false, 1), EditPlan.of(field("abcd", -1, -1), "X", false));
        same(new EditPlan("abcdX", 5, true, false, 1), EditPlan.of(field("abcd", 9, 9), "X", false));
        same(new EditPlan("X", 1, true, false, 1), EditPlan.of(field("", -1, -1), "X", false));
    }

    private static void takesLineBreaksAsTextOnlyInAFieldOfManyLines() {
        same(new EditPlan("a\nb\n", 4, true, false, 3), EditPlan.of(lines(""), "a\nb\n", false));
        same(new EditPlan("a", 1, true, true, 1), EditPlan.of(field("", 0, 0), "a\nb\n", false));
        same(new EditPlan("ab", 2, false, true, 1), EditPlan.of(field("ab", 2, 2), "\nc", false));
    }

    private static void typesIntoAnEmptyPasswordOnlyUnlessAskedToReplace() {
        same(new EditPlan("hunter2", 7, true, false, 1), EditPlan.of(password(""), "hunter2", false));
        refuses("password_not_empty", () -> EditPlan.of(password("••"), "hunter2", false));
        same(new EditPlan("hunter2", 7, true, false, 1), EditPlan.of(password("••"), "hunter2", true));
        for (String typed : new String[] {"\n", "\nhunter2"}) {
            EditPlan plan = EditPlan.of(password("••"), typed, false);
            same(false, plan.writes());
            same(true, plan.enter());
        }
        same(true, EditPlan.of(password("••"), "\n", true).writes());
    }

    private static void confirmsOnlyTheWholeText() {
        EditPlan plan = EditPlan.of(field("ad", 1, 1), "bc", false);
        same(true, plan.heldBy(field("abcd", 3, 3)));
        for (String other : new String[] {"ad", "abd", "ABCD", "abcd ", ""}) same(false, plan.heldBy(field(other, 0, 0)));
    }

    private static void countsTheDotsOfAPassword() {
        EditPlan plan = EditPlan.of(password(""), "ab" + SMILE, false);
        for (String shown : new String[] {"•••", "••••", "ab" + SMILE}) same(true, plan.heldBy(password(shown)));
        for (String shown : new String[] {"", "••", "•••••", "abcd", "•••x"}) same(false, plan.heldBy(password(shown)));
    }

    private static void doesNotTrustAWebEditorWhoseCaretStayed() {
        for (boolean multiLine : new boolean[] {true, false}) {
            EditPlan plan = EditPlan.of(web("", multiLine, 0), "abc", false);
            for (int caret : new int[] {-1, 0, 1, 2}) same(false, plan.heldBy(web("abc", multiLine, caret)));
            same(true, plan.heldBy(web("abc", multiLine, 3)));
            EditPlan middle = EditPlan.of(web("ad", multiLine, 1), "bc", false);
            same(false, middle.heldBy(web("abcd", multiLine, 0)));
            same(true, middle.heldBy(web("abcd", multiLine, 4)));
            same(false, EditPlan.of(web("", multiLine, 0), "a", false).heldBy(web("a", multiLine, 1)));
            same(true, EditPlan.of(web("abc", multiLine, 3), "abc", true).writes());
        }
        same(false, EditPlan.of(web("abc", false, 3), "\n", true).heldBy(web("", false, 0)));
        same(true, EditPlan.of(field("", 0, 0), "a", false).heldBy(field("a", 0, 0)));
    }

    private static class Screen implements Target {
        private final List<String> calls = new java.util.ArrayList<>();
        private Field shown;
        private boolean focused = true;
        private boolean takesEnter = true;
        private boolean answer = true;
        private boolean obeys = true;
        private long takes = 0;
        private long time = 0;

        Screen(Field shown) {
            this.shown = shown;
        }

        @Override
        public Field read() {
            return focused ? shown : null;
        }

        @Override
        public boolean takesEnter() {
            return takesEnter;
        }

        @Override
        public boolean set(String text) {
            calls.add("set " + text);
            time += takes;
            if (obeys) shown = new Field(shown.password() ? "•".repeat(text.length()) : text, shown.password(), shown.multiLine(), shown.silent(), text.length(), text.length());
            return answer;
        }

        @Override
        public void moveCaret(int caret) {
            calls.add("caret " + caret);
        }

        @Override
        public boolean enter() {
            calls.add("enter");
            return true;
        }

        @Override
        public long now() {
            return time;
        }

        @Override
        public void pause(long milliseconds) {
            time += milliseconds;
        }
    }

    private static void sendsOnlyEnterToAFieldThatStaysAsItIs() {
        for (Field field : new Field[] {password("•••"), field("abc", 1, 1), field("", 0, 0), web("abc", false, 0)}) {
            Screen screen = new Screen(field);
            same(1, new Typist(screen).type("\nhunter2", false));
            same(List.of("enter"), screen.calls);
        }
    }

    private static void setsTheTextThenTheCaretThenEnter() {
        Screen screen = new Screen(field("ad", 1, 1));
        same(1, new Typist(screen).type("bc\nx", false));
        same(List.of("set abcd", "caret 3", "enter"), screen.calls);
        screen = new Screen(password(""));
        new Typist(screen).type("hunter2", false);
        same(List.of("set hunter2"), screen.calls);
    }

    private static void touchesNothingItRefuses() {
        Screen screen = new Screen(field("", 0, 0));
        screen.takesEnter = false;
        refuses("unsupported_field", () -> new Typist(screen).type("hunter2\n", false));
        same(List.of(), screen.calls);
        Screen full = new Screen(password("•"));
        refuses("password_not_empty", () -> new Typist(full).type("hunter2", false));
        same(List.of(), full.calls);
    }

    private static void saysAtOnceWhenTheFieldRefusesTheText() {
        for (Field field : new Field[] {field("abc", 3, 3), password("")}) {
            Screen screen = new Screen(field);
            screen.answer = false;
            screen.obeys = false;
            refuses("unsupported_field", () -> new Typist(screen).type("hunter2\n", false));
            same(1, screen.calls.size());
            same(true, screen.time < 1000);
        }
    }

    private static void waitsWhenARefusalMayBeALateAnswer() {
        Screen late = new Screen(field("", 0, 0));
        late.answer = false;
        late.obeys = false;
        late.takes = 5000;
        refuses("text_unconfirmed", () -> new Typist(late).type("hunter2", false));
        Screen changed = new Screen(field("", 0, 0));
        changed.answer = false;
        same(1, new Typist(changed).type("hunter2", false));
    }

    private static void doesNotPressEnterAfterATextItCannotConfirm() {
        Screen ignoring = new Screen(field("", 0, 0));
        ignoring.obeys = false;
        refuses("text_unconfirmed", () -> new Typist(ignoring).type("hunter2\n", false));
        same(1, ignoring.calls.size());
        Screen gone = new Screen(field("", 0, 0)) {
            @Override
            public boolean set(String text) {
                super.focused = false;
                return super.set(text);
            }
        };
        refuses("text_unconfirmed", () -> new Typist(gone).type("hunter2\n", false));
        same(1, gone.calls.size());
    }

    private static final class Broken implements Methods {
        private int rests;
        private boolean lost;

        @Override
        public Map<String, Object> read() {
            throw new IllegalStateException("hunter2");
        }

        @Override
        public Map<String, Object> type(String text, boolean replace) {
            throw new Failure("no_text_field", "m");
        }

        @Override
        public void rest() {
            rests++;
        }

        @Override
        public boolean lost() {
            return lost;
        }
    }

    private static final class Attempt implements Link {
        private final List<String> calls = new java.util.ArrayList<>();
        private final RuntimeException connecting;
        private final RuntimeException configuring;
        private final RuntimeException disconnecting;

        Attempt(RuntimeException connecting, RuntimeException configuring, RuntimeException disconnecting) {
            this.connecting = connecting;
            this.configuring = configuring;
            this.disconnecting = disconnecting;
        }

        @Override
        public void connect() {
            carryOut("connect", connecting);
        }

        @Override
        public void configure() {
            carryOut("configure", configuring);
        }

        @Override
        public void disconnect() {
            carryOut("disconnect", disconnecting);
        }

        private void carryOut(String name, RuntimeException error) {
            calls.add(name);
            if (error != null) throw error;
        }
    }

    private static Connection<Attempt> connection(Attempt... attempts) {
        return new Connection<>(List.of(attempts).iterator()::next);
    }

    private static void fails(RuntimeException expected, Connection<Attempt> connection) {
        try {
            connection.get();
        } catch (RuntimeException error) {
            same(expected, error);
            return;
        }
        throw new AssertionError("expected " + expected);
    }

    private static void connectsOnceUntilItIsReleased() {
        Attempt first = new Attempt(null, null, null);
        Attempt second = new Attempt(null, null, null);
        Connection<Attempt> connection = connection(first, second);
        connection.release();
        same(first, connection.get());
        same(first, connection.get());
        connection.release();
        connection.release();
        same(List.of("connect", "configure", "disconnect"), first.calls);
        same(second, connection.get());
        same(false, connection.lost());
    }

    private static void releasesAConnectionThatFailedHalfway() {
        RuntimeException error = new IllegalStateException("late");
        for (Attempt failing : new Attempt[] {new Attempt(error, null, null), new Attempt(null, error, null)}) {
            Attempt next = new Attempt(null, null, null);
            Connection<Attempt> connection = connection(failing, next);
            fails(error, connection);
            same("disconnect", failing.calls.get(failing.calls.size() - 1));
            same(false, connection.lost());
            same(next, connection.get());
        }
    }

    private static void leavesTheConnectionOfAnotherToolAlone() {
        Failure busy = new Failure("automation_busy", "m");
        Attempt refused = new Attempt(busy, null, null);
        Connection<Attempt> connection = connection(refused, new Attempt(null, null, null));
        fails(busy, connection);
        same(List.of("connect"), refused.calls);
        same(false, connection.lost());
        connection.get();
    }

    private static void isLostWhenItCannotBeReleased() {
        RuntimeException error = new IllegalStateException("late");
        RuntimeException connecting = new IllegalStateException("still connecting");
        Connection<Attempt> halfway = connection(new Attempt(error, null, connecting));
        fails(error, halfway);
        same(true, halfway.lost());
        Connection<Attempt> whole = connection(new Attempt(null, null, connecting));
        whole.get();
        whole.release();
        same(true, whole.lost());
    }

    private static void saysWhenAnAnswerIsTheLast() {
        Broken broken = new Broken();
        String line = "{\"id\":1,\"method\":\"read\",\"params\":{}}";
        same(false, Reply.to(line, broken).contains("last"));
        broken.lost = true;
        same(true, Reply.to(line, broken).endsWith(",\"last\":true}"));
    }

    private static void goesOnAfterAnErrorOfAndroid() {
        Broken broken = new Broken();
        String said = Reply.to("{\"id\":1,\"method\":\"read\",\"params\":{}}", broken);
        same(true, said.contains("\"code\":\"helper_failed\"") && said.contains("IllegalStateException"));
        same(false, said.contains("hunter2"));
        same(1, broken.rests);
        said = Reply.to("{\"id\":2,\"method\":\"type\",\"params\":{\"text\":\"x\",\"replace\":false}}", broken);
        same(Reply.failed(2, new Failure("no_text_field", "m")), said);
        same(1, broken.rests);
        same(true, Reply.to("{\"id\":3,\"method\":\"x\",\"params\":{}}", broken).contains("invalid_request"));
    }

    private static void readsRequestsAndWritesReplies() {
        Request request = Request.parse("{\"id\":7,\"method\":\"type\",\"params\":{\"text\":\"a\\n\\\"日\\ud83d\\ude00\\\\\",\"replace\":true}}");
        same(7L, request.id());
        same("type", request.method());
        same("a\n\"日" + SMILE + "\\", request.text("text"));
        same(true, request.flag("replace"));
        same("{\"id\":7,\"result\":{\"lines\":[1,\"\\u0001\\n\\\"日" + SMILE + "\",true,null]}}",
                Reply.of(7, Map.of("lines", java.util.Arrays.asList(1, "\u0001\n\"日" + SMILE, true, null))));
        same("{\"id\":8,\"error\":{\"code\":\"no_text_field\",\"message\":\"m\"}}", Reply.failed(8, new Failure("no_text_field", "m")));
        same("{\"result\":[\"\\ud83d x\"]}", Json.write(Map.of("result", List.of("\uD83D x"))));
    }

    private static void refusesWhatIsNoRequestWithoutRepeatingIt() {
        for (String line : new String[] {"", "hunter2", "[]", "{\"id\":\"hunter\"}", "{\"id\":1}", "{\"id\":1,\"method\":\"x\"} hunter",
                "{\"id\":1,\"method\":\"type\",\"params\":\"hunter\"}", "{\"id\":1,\"method\":\"hunter"}) {
            refuses("invalid_request", () -> Request.parse(line));
        }
        Request request = Request.parse("{\"id\":1,\"method\":\"type\",\"params\":{\"text\":5}}");
        refuses("invalid_request", () -> request.text("text"));
        refuses("invalid_request", () -> request.flag("replace"));
    }

    public static void main(String[] arguments) {
        insertsAtTheCaretOrInPlaceOfTheSelection();
        addsAtTheEndWhenAndroidNamesNoCaret();
        takesLineBreaksAsTextOnlyInAFieldOfManyLines();
        typesIntoAnEmptyPasswordOnlyUnlessAskedToReplace();
        confirmsOnlyTheWholeText();
        countsTheDotsOfAPassword();
        doesNotTrustAWebEditorWhoseCaretStayed();
        readsRequestsAndWritesReplies();
        refusesWhatIsNoRequestWithoutRepeatingIt();
        sendsOnlyEnterToAFieldThatStaysAsItIs();
        setsTheTextThenTheCaretThenEnter();
        touchesNothingItRefuses();
        saysAtOnceWhenTheFieldRefusesTheText();
        waitsWhenARefusalMayBeALateAnswer();
        doesNotPressEnterAfterATextItCannotConfirm();
        goesOnAfterAnErrorOfAndroid();
        connectsOnceUntilItIsReleased();
        releasesAConnectionThatFailedHalfway();
        leavesTheConnectionOfAnotherToolAlone();
        isLostWhenItCannotBeReleased();
        saysWhenAnAnswerIsTheLast();
        System.out.println("21 passed");
    }
}
