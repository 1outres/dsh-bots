package dsh.helper;

import android.content.ClipData;
import android.os.Looper;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.OptionalLong;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;

public final class Main implements Methods {
    private static final long IDLE_S = 10;
    private static final long LONGEST_TYPING_S = 30;
    private final Automation automation = new Automation();
    private final ScreenReader reader = new ScreenReader(automation);
    private final Camera camera = new Camera();
    private final Keyboard keyboard = new Keyboard(automation);
    private final Clips<ClipData> clips = new Clips<>(new AndroidClipboard());
    private final FieldEditor editor = new FieldEditor(automation, keyboard, clips, this::stopped);
    private final BlockingQueue<String> requests = new LinkedBlockingQueue<>();
    private final ReentrantLock typing = new ReentrantLock();
    private volatile long serving = 0;
    private volatile long stopped = -1;

    private final Quiet quiet;

    private Main(Quiet quiet) {
        this.quiet = quiet;
    }

    public static void main(String[] arguments) throws InterruptedException {
        Looper.prepareMainLooper();
        new Main(Quiet.from(arguments)).serve(new PrintStream(System.out, true, StandardCharsets.UTF_8));
    }

    private void serve(PrintStream out) throws InterruptedException {
        new Thread(this::receive, "dsh-helper-requests").start();
        out.println(Reply.hello());
        while (true) {
            String line = requests.poll(IDLE_S, TimeUnit.SECONDS);
            if (line == null) {
                rest();
                quiet.passed(IDLE_S);
            } else {
                quiet.heard();
                out.println(Reply.to(line, this));
            }
            if (lost() || quiet.isOver()) Runtime.getRuntime().halt(0);
        }
    }

    private void receive() {
        try (BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            for (String line = in.readLine(); line != null; line = in.readLine()) take(line);
            typing.tryLock(LONGEST_TYPING_S, TimeUnit.SECONDS);
        } catch (IOException | InterruptedException error) {
            System.err.println("the requests ended: " + error);
        } finally {
            Runtime.getRuntime().halt(0);
        }
    }

    private void take(String line) {
        OptionalLong stop = Request.stopped(line);
        if (stop.isPresent()) {
            stopped = stop.getAsLong();
        } else {
            requests.add(line);
        }
    }

    private boolean stopped() {
        return stopped == serving;
    }

    @Override
    public void serving(long id) {
        serving = id;
    }

    @Override
    public Map<String, Object> read() {
        return reader.read();
    }

    @Override
    public Map<String, Object> still() {
        return camera.take().result();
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
    public Map<String, Object> keys(String text) {
        return Map.of("sent", new KeySender(keyboard).send(text));
    }

    @Override
    public Map<String, Object> clipboard(int limit) {
        return clips.get(limit);
    }

    @Override
    public Map<String, Object> setClipboard(String text) {
        clips.set(text);
        return Map.of();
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
