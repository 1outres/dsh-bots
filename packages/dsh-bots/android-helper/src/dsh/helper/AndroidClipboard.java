package dsh.helper;

import android.content.AttributionSource;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.ContextWrapper;
import android.os.Handler;
import android.os.Looper;
import android.os.PersistableBundle;
import java.lang.reflect.Constructor;

final class AndroidClipboard implements ClipboardStore<ClipData> {
    private static final int SHELL_UID = 2000;
    private static final String SHELL_PACKAGE = "com.android.shell";
    private static final String NO_OVERLAY = "com.android.systemui.SUPPRESS_CLIPBOARD_OVERLAY";
    private ClipboardManager manager;

    @Override
    public ClipData current() {
        return manager().getPrimaryClip();
    }

    @Override
    public Clip look(ClipData clip) {
        PersistableBundle extras = clip.getDescription().getExtras();
        boolean sensitive = extras != null && extras.getBoolean(ClipDescription.EXTRA_IS_SENSITIVE);
        CharSequence text = clip.getItemCount() == 0 ? null : clip.getItemAt(0).getText();
        return new Clip(text == null ? null : text.toString(), sensitive);
    }

    @Override
    public ClipData plain(String text) {
        return ClipData.newPlainText("", text);
    }

    @Override
    public ClipData passing(String text) {
        ClipData clip = plain(text);
        PersistableBundle extras = new PersistableBundle();
        extras.putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true);
        clip.getDescription().setExtras(extras);
        return clip;
    }

    @Override
    public void put(ClipData clip) {
        PersistableBundle known = clip.getDescription().getExtras();
        PersistableBundle extras = known == null ? new PersistableBundle() : new PersistableBundle(known);
        extras.putBoolean(NO_OVERLAY, true);
        clip.getDescription().setExtras(extras);
        manager().setPrimaryClip(clip);
    }

    @Override
    public void clear() {
        manager().clearPrimaryClip();
    }

    private ClipboardManager manager() {
        if (manager == null) manager = create();
        return manager;
    }

    private static ClipboardManager create() {
        try {
            Class<?> activityThread = Class.forName("android.app.ActivityThread");
            Object thread = activityThread.getMethod("systemMain").invoke(null);
            Context system = (Context) activityThread.getMethod("getSystemContext").invoke(thread);
            Constructor<ClipboardManager> constructor =
                    ClipboardManager.class.getDeclaredConstructor(Context.class, Handler.class);
            constructor.setAccessible(true);
            return constructor.newInstance(new ShellContext(system), new Handler(Looper.getMainLooper()));
        } catch (ReflectiveOperationException error) {
            throw new Failure("helper_incompatible", "this Android does not let the helper use its clipboard: " + error);
        }
    }

    private static final class ShellContext extends ContextWrapper {
        ShellContext(Context system) {
            super(system);
        }

        @Override
        public String getPackageName() {
            return SHELL_PACKAGE;
        }

        @Override
        public String getOpPackageName() {
            return SHELL_PACKAGE;
        }

        @Override
        public AttributionSource getAttributionSource() {
            return new AttributionSource.Builder(SHELL_UID).setPackageName(SHELL_PACKAGE).build();
        }

        @Override
        public Context getApplicationContext() {
            return this;
        }
    }
}
