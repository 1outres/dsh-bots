package dsh.helper;

import java.util.function.Supplier;

final class Connection<T extends Link> {
    static final String BUSY = "automation_busy";
    private final Supplier<T> links;
    private T connected;
    private boolean lost;

    Connection(Supplier<T> links) {
        this.links = links;
    }

    T get() {
        if (connected != null) return connected;
        T link = links.get();
        try {
            link.connect();
            link.configure();
        } catch (RuntimeException error) {
            if (!belongsToAnotherTool(error)) release(link);
            throw error;
        }
        connected = link;
        return link;
    }

    void release() {
        if (connected == null) return;
        T closing = connected;
        connected = null;
        release(closing);
    }

    boolean lost() {
        return lost;
    }

    private void release(T link) {
        try {
            link.disconnect();
        } catch (RuntimeException error) {
            System.err.println("the connection cannot be released: " + error);
            lost = true;
        }
    }

    private static boolean belongsToAnotherTool(RuntimeException error) {
        return error instanceof Failure failure && failure.code.equals(BUSY);
    }
}
