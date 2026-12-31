package dsh.helper;

interface Target {
    Field read();

    boolean takesEnter();

    boolean set(String text);

    void moveCaret(int caret);

    boolean enter();

    long now();

    void pause(long milliseconds);
}
