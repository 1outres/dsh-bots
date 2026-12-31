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

    private static PastePlan paste(Field before, String text, boolean replace) {
        return new PastePlan(before, text, replace);
    }

    private static void holds(Held expected, PastePlan plan, String... texts) {
        for (String text : texts) same(expected + " " + text, plan.heldBy(web(text, true, 0)) + " " + text);
    }

    private static void confirmsAPasteByWhatIsAroundIt() {
        Field before = web("ab cd", true, 0);
        holds(Held.EXACT, paste(before, "X", false), "Xab cd", "abX cd", "ab cdX");
        holds(Held.NO, paste(before, "X", false), "ab cd", "aXcd", "", "Xab c", "x ab cd");
        Field selected = new Field("ab cd", false, true, true, 1, 4);
        holds(Held.EXACT, paste(selected, "X", false), "aXd");
        holds(Held.NO, paste(selected, "b c", false), "ab cd");
        Field whole = new Field("ab cd", false, true, true, 0, 5);
        holds(Held.EXACT, paste(whole, "X", false), "X");
    }

    private static void doesNotTakeALostDraftForSuccess() {
        PastePlan plan = paste(web("a long draft", true, 0), "X", false);
        holds(Held.ALONE, plan, "X", "X\n");
        holds(Held.EXACT, paste(web("\n", true, 0), "X", false), "X", "X\n");
        holds(Held.EXACT, paste(web("", true, 0), "X", false), "X");
        Screen losing = new Screen(web("a long draft", true, 0)) {
            @Override
            void afterPaste() {
                super.shown = web("X", true, 0);
            }
        };
        try {
            losing.type("X", false);
            throw new AssertionError("expected a failure");
        } catch (Failure failure) {
            same("text_unconfirmed", failure.code);
            same(true, failure.getMessage().contains("placeholder"));
            same(false, failure.getMessage().contains("old text"));
            same(true, failure.getMessage().contains("{screenshot}") && failure.getMessage().contains("clipboard"));
        }
    }

    private static void takesAHintForNoText() {
        same("", Field.held("Say something", "Say something", true));
        same("", Field.held("Say something\n", "Say something", true));
        same("Say something", Field.held("Say something", "Say something", false));
        same("Say", Field.held("Say", "Say something", true));
        same("a", Field.held("a", null, true));
        same("a", Field.held("a", "", true));
        same("", Field.held(null, null, true));
        same("", Field.held("", "", true));
    }

    private static void confirmsAReplacementOnlyByTheWholeText() {
        Field before = web("ab", true, 0);
        holds(Held.EXACT, paste(before, "X\nY", true), "X\nY");
        holds(Held.NO, paste(before, "X", true), "abX", "ab");
        same(false, paste(before, "ab", true).writes());
        same(true, paste(before, "", true).writes());
        holds(Held.EXACT, paste(before, "", true), "", "\n");
        same(false, paste(before, "", false).writes());
    }

    private static void tellsChangedSpacesFromTheSameText() {
        Field before = web("ab\n", true, 0);
        PastePlan plan = paste(before, "c  d\n\ne", false);
        holds(Held.EXACT, plan, "abc  d\n\ne", "ab\nc  d\n\ne", "abc  d\n\ne\n");
        holds(Held.RESPACED, plan, "abc d\ne\n", "ab\nc d e", "c\u200bd\ne ab", "abc\u00a0 d\n\ne");
        holds(Held.NO, plan, "abc d", "abe d c", "abcd ex", "ac d e", "ab");
        holds(Held.RESPACED, paste(before, "c  d", true), "c d\n");
        holds(Held.NO, paste(before, "c  d", true), "abc d");
        holds(Held.RESPACED, paste(web("", true, 0), "rm -rf / tmp", false), "rm -rf /tmp");
        holds(Held.RESPACED, paste(web("", true, 0), "if x:\n    y", false), "if x: y");
        PastePlan space = paste(web("ab", true, 0), "\n", false);
        holds(Held.NO, space, "ab");
        holds(Held.EXACT, space, "ab\n");
        holds(Held.RESPACED, space, "ab ");
        holds(Held.EXACT, paste(web("x".repeat(50_000), true, 0), "y", false), "x".repeat(40_000) + "y" + "x".repeat(10_000));
        Screen arranging = new Screen(web("", true, 0)) {
            @Override
            void afterPaste() {
                super.shown = web("a b", true, 0);
            }
        };
        same(new Typed(1, true, false), arranging.type("a  b", false));
    }

    private static void stopsWhenAPersonTakesOver() {
        Screen early = new Screen(web("ab", true, 0));
        early.stopsAt = 0;
        refuses("interrupted", () -> early.type("hunter2", false));
        same(List.of(), early.calls);
        same("before", early.clipboard.held);
        Screen lent = new Screen(web("ab", true, 0));
        lent.stopsAt = 100;
        refuses("interrupted", () -> lent.type("hunter2", false));
        same(List.of(), lent.calls);
        same("before", lent.clipboard.held);
        for (long stopsAt : new long[] {0, 100, 500}) {
            Screen replacing = new Screen(web("ab", true, 0));
            replacing.stopsAt = stopsAt;
            refuses("interrupted", () -> replacing.type("hunter2", true));
            same(List.of(), replacing.calls);
            same(false, replacing.selected);
            same("before", replacing.clipboard.held);
        }
        Screen pasted = new Screen(web("ab", true, 0));
        pasted.stopsAt = 700;
        pasted.obeys = false;
        refuses("interrupted", () -> pasted.type("hunter2", false));
        same(1, pasted.calls.size());
        same(null == pasted.clipboard.held, true);
        same(true, pasted.time < 2000);
        Screen set = new Screen(field("ab", 2, 2));
        set.stopsAt = 0;
        refuses("interrupted", () -> set.type("hunter2", false));
        same(List.of(), set.calls);
        Screen done = new Screen(field("", 0, 0)) {
            @Override
            public boolean set(String text) {
                super.stopsAt = 0;
                return super.set(text);
            }
        };
        refuses("interrupted", () -> done.type("a\nb", false));
        same(List.of("set a"), done.calls);
        Looks slow = new Looks(3000, "a", "b", "b");
        slow.stopsAt = 0;
        refuses("interrupted", slow::rest);
        same(3000L, slow.time);
    }

    private static void readsWhichRequestIsToStop() {
        same(java.util.OptionalLong.of(7), Request.stopped("{\"stop\": 7}"));
        for (String line : new String[] {"", "{\"id\":7,\"method\":\"type\",\"params\":{\"text\":\"{\\\"stop\\\": 7}\"}}", "{\"stop\": \"x\"}", "{\"stop\": "}) {
            same(java.util.OptionalLong.empty(), Request.stopped(line));
        }
    }

    private static final class Store implements ClipboardStore<String> {
        private final List<String> puts = new java.util.ArrayList<>();
        private String held;
        private String refused = "never";
        private boolean forgets = false;

        Store(String held) {
            this.held = held;
        }

        @Override
        public String current() {
            return held;
        }

        @Override
        public Clip look(String clip) {
            if (clip.equals("picture")) return new Clip(null, false);
            return new Clip(clip, clip.startsWith("secret"));
        }

        @Override
        public String plain(String text) {
            return text;
        }

        @Override
        public String passing(String text) {
            return text;
        }

        @Override
        public void put(String clip) {
            puts.add(clip);
            if (clip.equals(refused)) throw new SecurityException("hunter2");
            if (!forgets) held = clip;
        }

        @Override
        public void clear() {
            puts.add("(clear)");
            held = null;
        }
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
        private long stopsAt = Long.MAX_VALUE;
        private boolean selected = false;
        private long selectedAt = -1;
        private final Store clipboard = new Store("before");

        Screen(Field shown) {
            this.shown = shown;
        }

        Typed type(String text, boolean replace) {
            return new Typist(this, new Clips<>(clipboard)).type(text, replace);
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
        public boolean paste() {
            if (time < 500) throw new AssertionError("an app may still know the earlier clipboard");
            calls.add("paste " + clipboard.held);
            time += takes;
            if (obeys) shown = new Field(selected ? clipboard.held : shown.text() + clipboard.held, false, shown.multiLine(), true, 0, 0);
            selected = false;
            afterPaste();
            return answer;
        }

        void afterPaste() {}

        @Override
        public boolean stopped() {
            return time >= stopsAt;
        }

        @Override
        public void selectAll() {
            calls.add("select");
            selectedAt = time;
            selected = true;
        }

        @Override
        public void deleteSelected() {
            calls.add("delete");
            shown = new Field("", false, shown.multiLine(), true, 0, 0);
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
            same(new Typed(1, true, true), screen.type("\nhunter2", false));
            same(List.of("enter"), screen.calls);
        }
    }

    private static void setsTheTextThenTheCaretThenEnter() {
        Screen screen = new Screen(field("ad", 1, 1));
        same(new Typed(1, true, true), screen.type("bc\nx", false));
        same(List.of("set abcd", "caret 3", "enter"), screen.calls);
        screen = new Screen(password(""));
        screen.type("hunter2", false);
        same(List.of("set hunter2"), screen.calls);
    }

    private static void touchesNothingItRefuses() {
        Screen screen = new Screen(field("", 0, 0));
        screen.takesEnter = false;
        refuses("unsupported_field", () -> screen.type("hunter2\n", false));
        same(List.of(), screen.calls);
        Screen full = new Screen(password("•"));
        refuses("password_not_empty", () -> full.type("hunter2", false));
        same(List.of(), full.calls);
    }

    private static void saysAtOnceWhenTheFieldRefusesTheText() {
        for (Field field : new Field[] {field("abc", 3, 3), password("")}) {
            Screen screen = new Screen(field);
            screen.answer = false;
            screen.obeys = false;
            refuses("unsupported_field", () -> screen.type("hunter2\n", false));
            same(1, screen.calls.size());
            same(true, screen.time < 1000);
        }
    }

    private static void waitsWhenARefusalMayBeALateAnswer() {
        Screen late = new Screen(field("", 0, 0));
        late.answer = false;
        late.obeys = false;
        late.takes = 5000;
        refuses("text_unconfirmed", () -> late.type("hunter2", false));
        Screen changed = new Screen(field("", 0, 0));
        changed.answer = false;
        same(new Typed(1, true, true), changed.type("hunter2", false));
    }

    private static void doesNotPressEnterAfterATextItCannotConfirm() {
        Screen ignoring = new Screen(field("", 0, 0));
        ignoring.obeys = false;
        refuses("text_unconfirmed", () -> ignoring.type("hunter2\n", false));
        same(1, ignoring.calls.size());
        Screen gone = new Screen(field("", 0, 0)) {
            @Override
            public boolean set(String text) {
                super.focused = false;
                return super.set(text);
            }
        };
        refuses("text_unconfirmed", () -> gone.type("hunter2\n", false));
        same(1, gone.calls.size());
    }

    private static void pastesIntoWebEditorsAndGivesTheClipboardBack() {
        for (boolean multiLine : new boolean[] {true, false}) {
            Screen screen = new Screen(web("ab", multiLine, 0));
            same(new Typed(1, true, true), screen.type("日本" + SMILE, false));
            same(List.of("paste 日本" + SMILE), screen.calls);
            same(List.of("日本" + SMILE, "before"), screen.clipboard.puts);
        }
        Screen lines = new Screen(web("", true, 0));
        same(new Typed(2, true, true), lines.type("a\nb", false));
        Screen rows = new Screen(web("", false, 0));
        same(new Typed(1, true, true), rows.type("a\nb", false));
        same(List.of("paste a", "enter"), rows.calls);
        Screen replaced = new Screen(web("ab", true, 0));
        same(new Typed(1, true, true), replaced.type("X", true));
        same(List.of("select", "paste X"), replaced.calls);
        same(500L, replaced.selectedAt);
        Screen erased = new Screen(web("ab", false, 0));
        erased.type("\n", true);
        same(List.of("select", "delete", "enter"), erased.calls);
        same(List.of(), erased.clipboard.puts);
    }

    private static void neverPutsAPasswordOrAnOrdinaryTextOnTheClipboard() {
        for (Field field : new Field[] {password(""), field("", 0, 0), new Field("", true, false, true, 0, 0)}) {
            Screen screen = new Screen(field);
            screen.type("hunter2", false);
            same(List.of("set hunter2"), screen.calls);
            same(List.of(), screen.clipboard.puts);
        }
    }

    private static void emptiesTheClipboardWhenAPasteMayStillCome() {
        Screen late = new Screen(web("ab", true, 0));
        late.obeys = false;
        refuses("text_unconfirmed", () -> late.type("hunter2", false));
        same(List.of("hunter2", "(clear)"), late.clipboard.puts);
        Screen refusing = new Screen(web("ab", true, 0));
        refusing.answer = false;
        refusing.obeys = false;
        refuses("unsupported_field", () -> refusing.type("hunter2", false));
        same(null == refusing.clipboard.held, true);
        try {
            refusing.type("hunter2", false);
        } catch (Failure failure) {
            same(true, failure.getMessage().contains("clipboard"));
        }
    }

    private static void sendsTheReaderToAPictureWhereAWebPageMayAnswerWithOldText() {
        for (boolean web : new boolean[] {true, false}) {
            Screen screen = new Screen(web ? web("ab", true, 0) : field("ab", 2, 2));
            screen.obeys = false;
            try {
                screen.type("hunter2", false);
                throw new AssertionError("expected a failure");
            } catch (Failure failure) {
                same(web, failure.getMessage().contains("{screenshot}"));
                same(web, failure.getMessage().contains("clipboard"));
                same(!web, failure.getMessage().contains("{tree}"));
            }
        }
    }

    private static void saysWhenTheClipboardCannotBeGivenBack() {
        Screen screen = new Screen(web("", true, 0));
        screen.clipboard.refused = "before";
        same(new Typed(1, false, true), screen.type("x", false));
        same(List.of("x", "before", "(clear)"), screen.clipboard.puts);
        Screen empty = new Screen(web("", true, 0));
        empty.clipboard.held = null;
        same(new Typed(1, true, true), empty.type("x", false));
        same(List.of("x", "(clear)"), empty.clipboard.puts);
    }

    private static void readsTheClipboardUpToALimitAndNothingSensitive() {
        same(Map.of("text", "日本", "length", 2), new Clips<>(new Store("日本")).get(5));
        same(Map.of("text", "ab", "length", 4), new Clips<>(new Store("ab" + SMILE)).get(3));
        same(Map.of("text", "", "length", 0), new Clips<>(new Store(null)).get(5));
        refuses("clipboard_sensitive", () -> new Clips<>(new Store("secret hunter2")).get(50));
        refuses("clipboard_not_text", () -> new Clips<>(new Store("picture")).get(50));
    }

    private static void setsTheClipboardAndChecksIt() {
        Store store = new Store("before");
        new Clips<>(store).set("日本");
        same("日本", store.held);
        new Clips<>(store).set("");
        same(null == store.held, true);
        Store forgetful = new Store("before");
        forgetful.forgets = true;
        refuses("clipboard_unconfirmed", () -> new Clips<>(forgetful).set("hunter2"));
    }

    private static final class Keys implements KeyTarget {
        private final StringBuilder pressed = new StringBuilder();
        private long time = 0;
        private int refusesAfter = Integer.MAX_VALUE;

        @Override
        public boolean press(char key) {
            if (pressed.length() >= refusesAfter) return false;
            pressed.append(key);
            time += 400;
            return true;
        }

        @Override
        public long now() {
            return time;
        }
    }

    private static void pressesKeysForAShortWhileAndSaysHowMany() {
        Keys keys = new Keys();
        KeySender sender = new KeySender(keys);
        same(4, sender.send("ab~\ncdefgh"));
        same("ab~\n", keys.pressed.toString());
        same(2, sender.send("cd"));
        for (String text : new String[] {"日本", "a\tb", "hunter2é"}) refuses("unsupported_text", () -> sender.send(text));
        same("ab~\ncd", keys.pressed.toString());
        keys.refusesAfter = 7;
        same(1, sender.send("xyz"));
        refuses("keys_refused", () -> sender.send("hunter2"));
    }

    private static final class Looks implements Pace, java.util.function.Supplier<String> {
        private final long eachTakes;
        private final java.util.Iterator<String> seen;
        private long time = 0;
        private long stopsAt = Long.MAX_VALUE;

        Looks(long eachTakes, String... seen) {
            this.eachTakes = eachTakes;
            this.seen = java.util.Arrays.asList(seen).iterator();
        }

        @Override
        public String get() {
            time += eachTakes;
            return seen.hasNext() ? seen.next() : null;
        }

        @Override
        public long now() {
            return time;
        }

        @Override
        public void pause(long milliseconds) {
            time += milliseconds;
        }

        @Override
        public boolean stopped() {
            return time >= stopsAt;
        }

        String rest() {
            return Focus.atRest(this, this);
        }
    }

    private static void waitsForAFocusToRestAlsoOnASlowDevice() {
        same("a", new Looks(10, "a", "a").rest());
        same("b", new Looks(10, null, "a", "b", "b").rest());
        same("a", new Looks(1900, "a", "a").rest());
        same("b", new Looks(1000, "a", "b", "b").rest());
        same("a", new Looks(1200, null, "a", "a").rest());
        same("a", new Looks(900, "a", null, null, "a", "a").rest());
        Looks never = new Looks(10);
        same(true, never.rest() == null && never.time < 3000);
        Looks restless = new Looks(10, java.util.stream.IntStream.range(0, 200).mapToObj(String::valueOf).toArray(String[]::new));
        same(true, restless.rest() == null && restless.time < 6500);
    }

    private static final class Broken implements Methods {
        private int rests;
        private long served;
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
        public void serving(long id) {
            served = id;
        }

        @Override
        public Map<String, Object> still() {
            return new Still(new Size(4, 8), new Size(4, 8), false, new byte[] {(byte) 0xff, (byte) 0xd8}).result();
        }

        @Override
        public Map<String, Object> keys(String text) {
            return Map.of("sent", text.length());
        }

        @Override
        public Map<String, Object> clipboard(int limit) {
            return Map.of("text", "x".repeat(limit), "length", limit);
        }

        @Override
        public Map<String, Object> setClipboard(String text) {
            return Map.of();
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

    private static void makesPicturesSmallByTheirShorterSide() {
        same(new Size(480, 1067), new Size(1080, 2400).fitted(480));
        same(new Size(1067, 480), new Size(2400, 1080).fitted(480));
        same(new Size(480, 480), new Size(720, 720).fitted(480));
        same(new Size(320, 640), new Size(320, 640).fitted(480));
        same(new Size(540, 1200), new Size(1080, 2400).halved());
        same(new Size(541, 2), new Size(1081, 3).halved());
    }

    private static void answersAPictureAsText() {
        byte[] jpeg = {(byte) 0xff, (byte) 0xd8, 1};
        Map<String, Object> still = new Still(new Size(1080, 2400), new Size(480, 1067), true, jpeg).result();
        same("/9gB", still.get("data"));
        same(true, still.get("secure"));
        same(List.of(480, 1067), still.get("size"));
        same(List.of(1080, 2400), still.get("screen"));
        for (byte[] other : new byte[][] {{}, {1, 2, 3}, {(byte) 0xff}}) {
            refuses("picture_failed", () -> new Still(new Size(1, 1), new Size(1, 1), false, other).result());
        }
    }

    private static void endsOnlyAfterALongQuietAndOnlyWhenTold() {
        Quiet told = Quiet.from(new String[] {"60"});
        for (int each = 0; each < 5; each++) told.passed(10);
        same(false, told.isOver());
        told.heard();
        for (int each = 0; each < 5; each++) told.passed(10);
        same(false, told.isOver());
        told.passed(10);
        same(true, told.isOver());
        Quiet untold = Quiet.from(new String[] {});
        untold.passed(1_000_000);
        same(false, untold.isOver());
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
        same("{\"id\":4,\"result\":{\"sent\":2}}", Reply.to("{\"id\":4,\"method\":\"keys\",\"params\":{\"text\":\"ab\"}}", broken));
        same(true, Reply.to("{\"id\":5,\"method\":\"clipboard_get\",\"params\":{\"limit\":2}}", broken).contains("\"text\":\"xx\""));
        same(5L, broken.served);
        same(true, Reply.to("{\"id\":9,\"method\":\"still\",\"params\":{}}", broken).contains("\"data\":\"/9g=\""));
        same("{\"id\":6,\"result\":{}}", Reply.to("{\"id\":6,\"method\":\"clipboard_set\",\"params\":{\"text\":\"ab\"}}", broken));
        same(true, Reply.to("{\"id\":7,\"method\":\"clipboard_get\",\"params\":{\"limit\":-1}}", broken).contains("invalid_request"));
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
        confirmsAPasteByWhatIsAroundIt();
        confirmsAReplacementOnlyByTheWholeText();
        tellsChangedSpacesFromTheSameText();
        doesNotTakeALostDraftForSuccess();
        takesAHintForNoText();
        stopsWhenAPersonTakesOver();
        readsWhichRequestIsToStop();
        pastesIntoWebEditorsAndGivesTheClipboardBack();
        neverPutsAPasswordOrAnOrdinaryTextOnTheClipboard();
        emptiesTheClipboardWhenAPasteMayStillCome();
        sendsTheReaderToAPictureWhereAWebPageMayAnswerWithOldText();
        saysWhenTheClipboardCannotBeGivenBack();
        readsTheClipboardUpToALimitAndNothingSensitive();
        setsTheClipboardAndChecksIt();
        pressesKeysForAShortWhileAndSaysHowMany();
        waitsForAFocusToRestAlsoOnASlowDevice();
        readsRequestsAndWritesReplies();
        refusesWhatIsNoRequestWithoutRepeatingIt();
        sendsOnlyEnterToAFieldThatStaysAsItIs();
        setsTheTextThenTheCaretThenEnter();
        touchesNothingItRefuses();
        saysAtOnceWhenTheFieldRefusesTheText();
        waitsWhenARefusalMayBeALateAnswer();
        doesNotPressEnterAfterATextItCannotConfirm();
        makesPicturesSmallByTheirShorterSide();
        answersAPictureAsText();
        endsOnlyAfterALongQuietAndOnlyWhenTold();
        goesOnAfterAnErrorOfAndroid();
        connectsOnceUntilItIsReleased();
        releasesAConnectionThatFailedHalfway();
        leavesTheConnectionOfAnotherToolAlone();
        isLostWhenItCannotBeReleased();
        saysWhenAnAnswerIsTheLast();
        System.out.println("39 passed");
    }
}
