package dsh.helper;

import android.os.SystemClock;
import android.view.InputDevice;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;

final class Keyboard implements KeyTarget {
    private final Automation automation;
    private final KeyCharacterMap characters = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD);

    Keyboard(Automation automation) {
        this.automation = automation;
    }

    @Override
    public boolean press(char key) {
        KeyEvent[] events = characters.getEvents(new char[] {key});
        if (events == null) return false;
        boolean taken = true;
        for (KeyEvent event : events) taken &= send(event.getAction(), event.getKeyCode(), event.getMetaState());
        return taken;
    }

    @Override
    public long now() {
        return SystemClock.uptimeMillis();
    }

    void press(int keyCode, int metaState) {
        send(KeyEvent.ACTION_DOWN, keyCode, metaState);
        send(KeyEvent.ACTION_UP, keyCode, metaState);
    }

    private boolean send(int action, int keyCode, int metaState) {
        long time = SystemClock.uptimeMillis();
        return automation.inject(new KeyEvent(time, time, action, keyCode, 0, metaState, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0,
                InputDevice.SOURCE_KEYBOARD));
    }
}
