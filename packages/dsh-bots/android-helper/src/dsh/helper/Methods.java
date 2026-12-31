package dsh.helper;

import java.util.Map;

interface Methods {
    void serving(long id);

    Map<String, Object> read();

    Map<String, Object> still();

    Map<String, Object> type(String text, boolean replace);

    Map<String, Object> keys(String text);

    Map<String, Object> clipboard(int limit);

    Map<String, Object> setClipboard(String text);

    void rest();

    boolean lost();
}
