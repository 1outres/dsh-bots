package dsh.helper;

import android.os.Bundle;
import android.text.InputType;
import android.view.KeyEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction;
import java.util.Map;
import java.util.function.BooleanSupplier;

final class FieldEditor {
    private static final String WEB_ROLE = "AccessibilityNodeInfo.chromeRole";
    private final Automation automation;
    private final Keyboard keyboard;
    private final Lender clipboard;
    private final BooleanSupplier stopped;

    FieldEditor(Automation automation, Keyboard keyboard, Lender clipboard, BooleanSupplier stopped) {
        this.automation = automation;
        this.keyboard = keyboard;
        this.clipboard = clipboard;
        this.stopped = stopped;
    }

    Map<String, Object> type(String text, boolean replace) {
        Typed typed = new Typist(new FocusedNode(focusedAtRest()), clipboard).type(text, replace);
        return Map.of("lines", typed.lines(), "clipboard_kept", typed.clipboardKept(), "exact", typed.exact());
    }

    private AccessibilityNodeInfo focusedAtRest() {
        AccessibilityNodeInfo node = Focus.atRest(this::focused, new DevicePace(stopped));
        if (node == null) throw Typist.noTextField();
        return node;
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
        boolean silent = mayNotTellItsPage(node);
        CharSequence text = node.isShowingHintText() ? null : node.getText();
        return new Field(Field.held(text, node.getHintText(), silent), node.isPassword(), node.isMultiLine(), silent,
                node.getTextSelectionStart(), node.getTextSelectionEnd());
    }

    private static boolean mayNotTellItsPage(AccessibilityNodeInfo node) {
        return node.getExtras().containsKey(WEB_ROLE) && node.getInputType() == InputType.TYPE_NULL;
    }

    private final class FocusedNode extends DevicePace implements Target {
        private final AccessibilityNodeInfo node;

        FocusedNode(AccessibilityNodeInfo node) {
            super(stopped);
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
        public boolean paste() {
            return node.performAction(AccessibilityNodeInfo.ACTION_PASTE);
        }

        @Override
        public void selectAll() {
            keyboard.press(KeyEvent.KEYCODE_A, KeyEvent.META_CTRL_ON | KeyEvent.META_CTRL_LEFT_ON);
        }

        @Override
        public void deleteSelected() {
            keyboard.press(KeyEvent.KEYCODE_DEL, 0);
        }
    }
}
