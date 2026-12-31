package dsh.helper;

import android.graphics.Rect;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class ScreenReader {
    private static final long ROOT_WAIT_MS = 1000;
    private static final long NEW_WINDOW_WAIT_MS = 500;
    private static final int MAX_NODES = 20000;
    private static final int NO_WINDOW = -1;
    private final Automation automation;
    private int window = NO_WINDOW;

    ScreenReader(Automation automation) {
        this.automation = automation;
    }

    void forget() {
        window = NO_WINDOW;
    }

    Map<String, Object> read() {
        AccessibilityNodeInfo root = automation.rootWithin(ROOT_WAIT_MS);
        if (root.getWindowId() != window) {
            new Reading(boundsOf(root)).add(root, 0);
            SystemClock.sleep(NEW_WINDOW_WAIT_MS);
            root = automation.rootWithin(ROOT_WAIT_MS);
        }
        Reading reading = new Reading(boundsOf(root));
        reading.add(root, 0);
        window = root.getWindowId();
        return Map.of("nodes", reading.nodes);
    }

    private static final class Reading {
        private final List<Map<String, Object>> nodes = new ArrayList<>();
        private final Rect screen;

        Reading(Rect screen) {
            this.screen = screen;
        }

        void add(AccessibilityNodeInfo node, int depth) {
            if (node == null || !node.isVisibleToUser()) return;
            if (nodes.size() == MAX_NODES) throw new Failure("too_much_output", "the screen has more than " + MAX_NODES + " elements");
            nodes.add(described(node, depth, screen));
            for (int index = 0; index < node.getChildCount(); index++) add(node.getChild(index), depth + 1);
        }
    }

    private static Map<String, Object> described(AccessibilityNodeInfo node, int depth, Rect screen) {
        Rect bounds = boundsOf(node);
        if (!bounds.intersect(screen)) bounds.setEmpty();
        Map<String, Object> described = new LinkedHashMap<>();
        described.put("depth", depth);
        described.put("package", plain(node.getPackageName()));
        described.put("class", plain(node.getClassName()));
        described.put("id", plain(node.getViewIdResourceName()));
        described.put("text", node.isPassword() ? "" : plain(node.getText()));
        described.put("name", plain(node.getContentDescription()));
        described.put("bounds", List.of(bounds.left, bounds.top, bounds.right, bounds.bottom));
        described.put("states", states(node));
        return described;
    }

    private static Rect boundsOf(AccessibilityNodeInfo node) {
        Rect bounds = new Rect();
        node.getBoundsInScreen(bounds);
        return bounds;
    }

    private static List<String> states(AccessibilityNodeInfo node) {
        List<String> states = new ArrayList<>();
        if (!node.isEnabled()) states.add("disabled");
        if (node.isCheckable()) states.add("checkable");
        if (node.isChecked()) states.add("checked");
        if (node.isClickable()) states.add("clickable");
        if (node.isFocused()) states.add("focused");
        if (node.isLongClickable()) states.add("long-clickable");
        if (node.isPassword()) states.add("password");
        if (node.isScrollable()) states.add("scrollable");
        if (node.isSelected()) states.add("selected");
        return states;
    }

    private static String plain(CharSequence text) {
        return text == null ? "" : text.toString();
    }
}
