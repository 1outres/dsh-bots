package dsh.helper;

import java.util.Map;
import java.util.OptionalLong;

record Request(long id, String method, Map<?, ?> params) {
    private static final String STOP = "{\"stop\": ";

    static OptionalLong stopped(String line) {
        if (!line.startsWith(STOP)) return OptionalLong.empty();
        try {
            return Json.read(line) instanceof Map<?, ?> stop && stop.get("stop") instanceof Long id
                    ? OptionalLong.of(id) : OptionalLong.empty();
        } catch (Failure error) {
            return OptionalLong.empty();
        }
    }

    static Request parse(String line) {
        if (Json.read(line) instanceof Map<?, ?> request && request.get("id") instanceof Long id
                && request.get("method") instanceof String method && request.get("params") instanceof Map<?, ?> params) {
            return new Request(id, method, params);
        }
        throw invalid("a request needs id, method and params");
    }

    String text(String key) {
        if (params.get(key) instanceof String text) return text;
        throw invalid(key + " must be a string");
    }

    int number(String key) {
        if (params.get(key) instanceof Long number && number >= 0 && number <= Integer.MAX_VALUE) return number.intValue();
        throw invalid(key + " must be a number from 0");
    }

    boolean flag(String key) {
        if (params.get(key) instanceof Boolean flag) return flag;
        throw invalid(key + " must be true or false");
    }

    static Failure invalid(String message) {
        return new Failure("invalid_request", message);
    }
}
