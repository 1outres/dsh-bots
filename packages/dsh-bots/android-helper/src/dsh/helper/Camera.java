package dsh.helper;

import android.graphics.Bitmap;
import android.hardware.HardwareBuffer;
import android.os.IBinder;
import android.view.Display;
import java.io.ByteArrayOutputStream;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;

final class Camera {
    private static final int SHORT_SIDE = 480;
    private static final int QUALITY = 70;
    private Capture capture;

    Still take() {
        if (capture == null) capture = Capture.create();
        Capture.Shot shot = capture.take();
        Bitmap whole = shot.picture();
        Size screen = new Size(whole.getWidth(), whole.getHeight());
        Size size = screen.fitted(SHORT_SIDE);
        ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
        Bitmap small = small(whole, screen, size);
        small.compress(Bitmap.CompressFormat.JPEG, QUALITY, jpeg);
        small.recycle();
        return new Still(screen, size, shot.secure(), jpeg.toByteArray());
    }

    private static Bitmap small(Bitmap whole, Size screen, Size size) {
        Size half = screen.halved();
        Bitmap closer = half.width() < size.width() ? whole : scaled(whole, half);
        if (closer != whole) whole.recycle();
        Bitmap small = scaled(closer, size);
        if (small != closer) closer.recycle();
        return small;
    }

    private static Bitmap scaled(Bitmap picture, Size size) {
        return Bitmap.createScaledBitmap(picture, size.width(), size.height(), true);
    }

    private record Capture(Object windows, Method display, Method listener, Method buffer, Method bitmap, Method secure,
            Method hardware) {
        private record Shot(Bitmap picture, boolean secure) {}

        static Capture create() {
            try {
                IBinder service = (IBinder) Class.forName("android.os.ServiceManager").getMethod("getService", String.class)
                        .invoke(null, "window");
                Class<?> manager = Class.forName("android.view.IWindowManager");
                Object windows = Class.forName("android.view.IWindowManager$Stub").getMethod("asInterface", IBinder.class)
                        .invoke(null, service);
                String capture = "android.window.ScreenCapture";
                Class<?> shot = Class.forName(capture + "$ScreenshotHardwareBuffer");
                return new Capture(windows,
                        manager.getMethod("captureDisplay", int.class, Class.forName(capture + "$CaptureArgs"),
                                Class.forName(capture + "$ScreenCaptureListener")),
                        Class.forName(capture).getMethod("createSyncCaptureListener"),
                        Class.forName(capture + "$SynchronousScreenCaptureListener").getMethod("getBuffer"),
                        shot.getMethod("asBitmap"),
                        shot.getMethod("containsSecureLayers"),
                        shot.getMethod("getHardwareBuffer"));
            } catch (InvocationTargetException error) {
                throw failed(error);
            } catch (ReflectiveOperationException error) {
                throw unsupported(error);
            }
        }

        Shot take() {
            try {
                Object waiting = listener.invoke(null);
                display.invoke(windows, Display.DEFAULT_DISPLAY, null, waiting);
                Object shot = buffer.invoke(waiting);
                if (shot == null) throw new Failure("picture_failed", "Android gave no picture of its screen");
                try (HardwareBuffer held = (HardwareBuffer) hardware.invoke(shot)) {
                    return new Shot(copied((Bitmap) bitmap.invoke(shot)), (boolean) secure.invoke(shot));
                }
            } catch (InvocationTargetException error) {
                throw failed(error);
            } catch (ReflectiveOperationException error) {
                throw unsupported(error);
            }
        }

        private static Bitmap copied(Bitmap picture) {
            if (picture == null) throw new Failure("picture_failed", "Android gave no picture of its screen");
            Bitmap copy = picture.copy(Bitmap.Config.ARGB_8888, false);
            picture.recycle();
            return copy;
        }

        private static Failure failed(InvocationTargetException error) {
            return new Failure("picture_failed", "Android refused a picture of its screen: "
                    + error.getCause().getClass().getName());
        }

        private static Failure unsupported(ReflectiveOperationException error) {
            return new Failure("helper_incompatible", "this Android does not let the helper take pictures of its screen: "
                    + error);
        }
    }
}
