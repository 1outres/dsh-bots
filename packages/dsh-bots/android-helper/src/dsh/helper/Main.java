package dsh.helper;

import android.os.Looper;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;

public final class Main implements Methods {
    private static final long IDLE_S = 10;
    private static final long LONGEST_TYPING_S = 30;
    private final Automation automation = new Automation();
    private final ScreenReader reader = new ScreenReader(automation);
    private final FieldEditor editor = new FieldEditor(automation);
    private final BlockingQueue<String> requests = new LinkedBlockingQueue<>();
    private final ReentrantLock typing = new ReentrantLock();

    private Main() {}

    public static void main(String[] arguments) throws InterruptedException {
        Looper.prepareMainLooper();
        new Main().serve(new PrintStream(System.out, true, StandardCharsets.UTF_8));
    }

    private void serve(PrintStream out) throws InterruptedException {
        new Thread(this::receive, "dsh-helper-requests").start();
        out.println(Reply.hello());
        while (true) {
            String line = requests.poll(IDLE_S, TimeUnit.SECONDS);
            if (line == null) {
                rest();
            } else {
                out.println(Reply.to(line, this));
            }
            if (lost()) Runtime.getRuntime().halt(0);
        }
    }

    private void receive() {
        try (BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            for (String line = in.readLine(); line != null; line = in.readLine()) requests.add(line);
            typing.tryLock(LONGEST_TYPING_S, TimeUnit.SECONDS);
        } catch (IOException | InterruptedException error) {
            System.err.println("the requests ended: " + error);
        } finally {
            Runtime.getRuntime().halt(0);
        }
    }

    @Override
    public Map<String, Object> read() {
        return reader.read();
    }

    @Override
    public Map<String, Object> type(String text, boolean replace) {
        typing.lock();
        try {
            return editor.type(text, replace);
        } finally {
            typing.unlock();
        }
    }

    @Override
    public void rest() {
        reader.forget();
        automation.disconnect();
    }

    @Override
    public boolean lost() {
        return automation.lost();
    }
}
