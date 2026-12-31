package dsh.helper;

import java.util.Map;

interface Methods {
    Map<String, Object> read();

    Map<String, Object> type(String text, boolean replace);

    void rest();

    boolean lost();
}
