package dsh.helper;

import android.os.Bundle;
import android.os.SystemClock;
import android.text.InputType;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction;
import java.util.Map;

final class FieldEditor {
    private static final long FOCUS_WAIT_MS = 2000;
    private static final long FOCUS_REST_MS = 250;
    private static final String WEB_ROLE = "AccessibilityNodeInfo.chromeRole";
    private static final String WEB_CONTAINER = "genericContainer";
    private final Automation automation;

    FieldEditor(Automation automation) {
        this.automation = automation;
    }

    Map<String, Object> type(String text, boolean replace) {
        AccessibilityNodeInfo node = focusedAtRest();
        if (WEB_CONTAINER.equals(node.getExtras().getString(WEB_ROLE))) {
            throw new Failure("unsupported_field", "this is an editor of a web page (contenteditable) that would show the "
                    + "text without the page knowing of it, so nothing was typed");
        }
        return Map.of("lines", new Typist(new FocusedNode(node)).type(text, replace));
    }

    private AccessibilityNodeInfo focusedAtRest() {
        long deadline = SystemClock.uptimeMillis() + FOCUS_WAIT_MS;
        AccessibilityNodeInfo before = focused();
        while (SystemClock.uptimeMillis() < deadline) {
            SystemClock.sleep(FOCUS_REST_MS);
            AccessibilityNodeInfo now = focused();
            if (now != null && now.equals(before)) return now;
            before = now;
        }
        throw Typist.noTextField();
    }

    private AccessibilityNodeInfo focused() {
        return deepest(automation.rootNow());
    }

    private static AccessibilityNodeInfo deepest(AccessibilityNodeInfo node) {
        if (node == null) return null;
        for (int index = node.getChildCount() - 1; index >= 0; index--) {
            AccessibilityNodeInfo found = deepest(node.getChild(index));
            if (found != null) return found;
        }
        return node.isFocused() && node.isEditable() ? node : null;
    }

    private static Field fieldOf(AccessibilityNodeInfo node) {
        CharSequence text = node.isShowingHintText() ? null : node.getText();
        return new Field(text == null ? "" : text.toString(), node.isPassword(), node.isMultiLine(),
                mayNotTellItsPage(node), node.getTextSelectionStart(), node.getTextSelectionEnd());
    }

    private static boolean mayNotTellItsPage(AccessibilityNodeInfo node) {
        return node.getExtras().containsKey(WEB_ROLE) && node.getInputType() == InputType.TYPE_NULL;
    }

    private final class FocusedNode implements Target {
        private final AccessibilityNodeInfo node;

        FocusedNode(AccessibilityNodeInfo node) {
            this.node = node;
        }

        @Override
        public Field read() {
            AccessibilityNodeInfo now = focused();
            return node.equals(now) ? fieldOf(now) : null;
        }

        @Override
        public boolean takesEnter() {
            return node.getActionList().contains(AccessibilityAction.ACTION_IME_ENTER);
        }

        @Override
        public boolean set(String text) {
            Bundle value = new Bundle();
            value.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
            return node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, value);
        }

        @Override
        public void moveCaret(int caret) {
            Bundle selection = new Bundle();
            selection.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, caret);
            selection.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, caret);
            node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, selection);
        }

        @Override
        public boolean enter() {
            return node.performAction(AccessibilityAction.ACTION_IME_ENTER.getId());
        }

        @Override
        public long now() {
            return SystemClock.uptimeMillis();
        }

        @Override
        public void pause(long milliseconds) {
            SystemClock.sleep(milliseconds);
        }
    }
}
