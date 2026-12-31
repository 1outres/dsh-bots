package dsh.helper;

interface ClipboardStore<T> {
    T current();

    Clip look(T clip);

    T plain(String text);

    T passing(String text);

    void put(T clip);

    void clear();
}
