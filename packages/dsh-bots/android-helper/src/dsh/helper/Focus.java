package dsh.helper;

import java.util.function.Supplier;

final class Focus {
    private static final long APPEARS_WITHIN_MS = 2000;
    private static final long COMES_TO_REST_WITHIN_MS = 6000;
    private static final long REST_MS = 250;

    private Focus() {}

    static <T> T atRest(Supplier<T> look, Pace pace) {
        long began = pace.now();
        T before = look.get();
        boolean seen = before != null;
        while (pace.now() - began < (seen ? COMES_TO_REST_WITHIN_MS : APPEARS_WITHIN_MS)) {
            if (pace.stopped()) throw Pace.interrupted();
            pace.pause(REST_MS);
            T now = look.get();
            if (now != null && now.equals(before)) return now;
            before = now;
            seen |= now != null;
        }
        return null;
    }
}
