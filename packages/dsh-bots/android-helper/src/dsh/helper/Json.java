package dsh.helper;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class Json {
    private static final int MAX_DEPTH = 16;
    private final String source;
    private int at;

    private Json(String source) {
        this.source = source;
    }

    static Object read(String source) {
        Json json = new Json(source);
        Object value = json.value(0);
        json.space();
        if (json.at != source.length()) throw json.broken();
        return value;
    }

    static String write(Object value) {
        StringBuilder out = new StringBuilder();
        write(value, out);
        return out.toString();
    }

    private static void write(Object value, StringBuilder out) {
        if (value instanceof Map<?, ?> map) {
            out.append('{');
            String separator = "";
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                out.append(separator);
                quote(entry.getKey().toString(), out);
                out.append(':');
                write(entry.getValue(), out);
                separator = ",";
            }
            out.append('}');
        } else if (value instanceof List<?> list) {
            out.append('[');
            String separator = "";
            for (Object item : list) {
                out.append(separator);
                write(item, out);
                separator = ",";
            }
            out.append(']');
        } else if (value == null || value instanceof Number || value instanceof Boolean) {
            out.append(value);
        } else {
            quote(value.toString(), out);
        }
    }

    private static void quote(String text, StringBuilder out) {
        out.append('"');
        for (int index = 0; index < text.length(); index++) {
            char each = text.charAt(index);
            if (each == '"' || each == '\\') {
                out.append('\\').append(each);
            } else if (each == '\n') {
                out.append("\\n");
            } else if (each < ' ' || isAlone(text, index)) {
                out.append(String.format("\\u%04x", (int) each));
            } else {
                out.append(each);
            }
        }
        out.append('"');
    }

    private static boolean isAlone(String text, int index) {
        char each = text.charAt(index);
        if (Character.isHighSurrogate(each)) return index + 1 == text.length() || !Character.isLowSurrogate(text.charAt(index + 1));
        return Character.isLowSurrogate(each) && (index == 0 || !Character.isHighSurrogate(text.charAt(index - 1)));
    }

    private Object value(int depth) {
        if (depth > MAX_DEPTH) throw broken();
        space();
        char first = peek();
        if (first == '{') return map(depth);
        if (first == '[') return list(depth);
        if (first == '"') return string();
        if (first == '-' || Character.isDigit(first)) return number();
        for (Object[] word : new Object[][] {{"true", true}, {"false", false}, {"null", null}}) {
            if (source.startsWith((String) word[0], at)) {
                at += ((String) word[0]).length();
                return word[1];
            }
        }
        throw broken();
    }

    private Map<String, Object> map(int depth) {
        Map<String, Object> map = new LinkedHashMap<>();
        at++;
        space();
        if (took('}')) return map;
        do {
            space();
            String key = string();
            space();
            expect(':');
            map.put(key, value(depth + 1));
            space();
        } while (took(','));
        expect('}');
        return map;
    }

    private List<Object> list(int depth) {
        List<Object> list = new ArrayList<>();
        at++;
        space();
        if (took(']')) return list;
        do {
            list.add(value(depth + 1));
            space();
        } while (took(','));
        expect(']');
        return list;
    }

    private String string() {
        expect('"');
        StringBuilder text = new StringBuilder();
        while (peek() != '"') {
            char each = source.charAt(at++);
            text.append(each == '\\' ? escaped() : each);
        }
        at++;
        return text.toString();
    }

    private char escaped() {
        char each = peek();
        at++;
        if (each == 'u') {
            if (at + 4 > source.length()) throw broken();
            at += 4;
            try {
                return (char) Integer.parseInt(source.substring(at - 4, at), 16);
            } catch (NumberFormatException error) {
                throw broken();
            }
        }
        int known = "\"\\/bfnrt".indexOf(each);
        if (known < 0) throw broken();
        return "\"\\/\b\f\n\r\t".charAt(known);
    }

    private Long number() {
        int start = at++;
        while (at < source.length() && Character.isDigit(source.charAt(at))) at++;
        try {
            return Long.valueOf(source.substring(start, at));
        } catch (NumberFormatException error) {
            throw broken();
        }
    }

    private void space() {
        while (at < source.length() && " \t\r\n".indexOf(source.charAt(at)) >= 0) at++;
    }

    private char peek() {
        if (at >= source.length()) throw broken();
        return source.charAt(at);
    }

    private boolean took(char wanted) {
        if (peek() != wanted) return false;
        at++;
        return true;
    }

    private void expect(char wanted) {
        if (!took(wanted)) throw broken();
    }

    private Failure broken() {
        return new Failure("invalid_request", "the request is not the JSON this helper reads, at character " + at);
    }
}
