package dsh.helper;

interface Target extends Pace {
    Field read();

    boolean takesEnter();

    boolean set(String text);

    void moveCaret(int caret);

    boolean enter();

    boolean paste();

    void selectAll();

    void deleteSelected();
}
