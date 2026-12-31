package dsh.helper;

import android.os.SystemClock;
import java.util.function.BooleanSupplier;

class DevicePace implements Pace {
    private final BooleanSupplier stopped;

    DevicePace(BooleanSupplier stopped) {
        this.stopped = stopped;
    }

    @Override
    public long now() {
        return SystemClock.uptimeMillis();
    }

    @Override
    public void pause(long milliseconds) {
        SystemClock.sleep(milliseconds);
    }

    @Override
    public boolean stopped() {
        return stopped.getAsBoolean();
    }
}
