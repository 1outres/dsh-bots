package dsh.helper;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.UiAutomation;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.view.InputEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;

final class Automation {
    private static final int FLAGS = AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
            | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
            | AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
    private static final long POLL_MS = 50;
    private final HandlerThread events = new HandlerThread("dsh-helper-events");
    private final Connection<AndroidLink> connection = new Connection<>(AndroidLink::new);

    Automation() {
        events.start();
    }

    AccessibilityNodeInfo rootNow() {
        UiAutomation automation = connection.get().automation;
        automation.clearCache();
        return automation.getRootInActiveWindow();
    }

    AccessibilityNodeInfo rootWithin(long milliseconds) {
        long deadline = SystemClock.uptimeMillis() + milliseconds;
        AccessibilityNodeInfo root = rootNow();
        while (root == null) {
            if (SystemClock.uptimeMillis() >= deadline) {
                throw new Failure("ui_not_ready", "Android has no screen to read at this moment, as while it changes "
                        + "between two; wait a second and try again");
            }
            SystemClock.sleep(POLL_MS);
            root = rootNow();
        }
        return root;
    }

    boolean inject(InputEvent event) {
        return connection.get().automation.injectInputEvent(event, true);
    }

    void disconnect() {
        connection.release();
    }

    boolean lost() {
        return connection.lost();
    }

    private final class AndroidLink implements Link {
        private final UiAutomation automation = create();

        @Override
        public void connect() {
            call("connect", UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
        }

        @Override
        public void configure() {
            AccessibilityServiceInfo info = automation.getServiceInfo();
            if (info == null) throw new IllegalStateException("Android names no service for the connection");
            info.flags |= FLAGS;
            automation.setServiceInfo(info);
        }

        @Override
        public void disconnect() {
            call("disconnect");
        }

        private void call(String name, int... argument) {
            try {
                if (argument.length == 0) {
                    UiAutomation.class.getDeclaredMethod(name).invoke(automation);
                } else {
                    UiAutomation.class.getDeclaredMethod(name, int.class).invoke(automation, argument[0]);
                }
            } catch (InvocationTargetException error) {
                throw causeOf(error);
            } catch (ReflectiveOperationException error) {
                throw unsupported(error);
            }
        }
    }

    private UiAutomation create() {
        try {
            Class<?> link = Class.forName("android.app.IUiAutomationConnection");
            Constructor<UiAutomation> constructor = UiAutomation.class.getDeclaredConstructor(Looper.class, link);
            constructor.setAccessible(true);
            return constructor.newInstance(events.getLooper(),
                    Class.forName("android.app.UiAutomationConnection").getConstructor().newInstance());
        } catch (ReflectiveOperationException error) {
            throw unsupported(error);
        }
    }

    private static RuntimeException causeOf(InvocationTargetException error) {
        Throwable cause = error.getCause();
        if (String.valueOf(cause.getMessage()).contains("already registered")) {
            return new Failure(Connection.BUSY, "another tool reads this device's screen now (Android takes one "
                    + "UiAutomation at a time); stop it and try again");
        }
        return cause instanceof RuntimeException known ? known : new IllegalStateException(cause);
    }

    private static Failure unsupported(Throwable error) {
        return new Failure("helper_incompatible", "this Android does not let the helper read its screen: " + error);
    }
}
