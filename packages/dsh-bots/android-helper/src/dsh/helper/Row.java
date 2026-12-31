package dsh.helper;

record Row(String text, boolean enter, int lines) {
    static Row first(String typed, boolean multiLine) {
        int end = multiLine ? -1 : typed.indexOf('\n');
        if (end >= 0) return new Row(typed.substring(0, end), true, 1);
        return new Row(typed, false, (int) typed.chars().filter(each -> each == '\n').count() + 1);
    }
}
