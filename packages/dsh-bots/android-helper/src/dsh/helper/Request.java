package dsh.helper;

import java.util.Map;

record Request(long id, String method, Map<?, ?> params) {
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

    boolean flag(String key) {
        if (params.get(key) instanceof Boolean flag) return flag;
        throw invalid(key + " must be true or false");
    }

    static Failure invalid(String message) {
        return new Failure("invalid_request", message);
    }
}
