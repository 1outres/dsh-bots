package dsh.helper;

import java.util.OptionalLong;

final class Quiet {
    private final OptionalLong longest;
    private long lasted = 0;

    private Quiet(OptionalLong longest) {
        this.longest = longest;
    }

    static Quiet from(String[] arguments) {
        return new Quiet(arguments.length == 0 ? OptionalLong.empty() : OptionalLong.of(Long.parseLong(arguments[0])));
    }

    void heard() {
        lasted = 0;
    }

    void passed(long seconds) {
        lasted += seconds;
    }

    boolean isOver() {
        return longest.isPresent() && lasted >= longest.getAsLong();
    }
}
