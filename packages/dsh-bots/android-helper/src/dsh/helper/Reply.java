package dsh.helper;

import java.util.LinkedHashMap;
import java.util.Map;

final class Reply {
    static final int PROTOCOL = 4;

    private Reply() {}

    static String hello() {
        return Json.write(Map.of("protocol", PROTOCOL));
    }

    static String to(String line, Methods methods) {
        Request request = Request.parse(line);
        methods.serving(request.id());
        Map<String, Object> reply = answer(request, methods);
        if (methods.lost()) reply.put("last", true);
        return Json.write(reply);
    }

    private static Map<String, Object> answer(Request request, Methods methods) {
        try {
            return switch (request.method()) {
                case "read" -> reply(request.id(), "result", methods.read());
                case "still" -> reply(request.id(), "result", methods.still());
                case "type" -> reply(request.id(), "result", methods.type(request.text("text"), request.flag("replace")));
                case "keys" -> reply(request.id(), "result", methods.keys(request.text("text")));
                case "clipboard_get" -> reply(request.id(), "result", methods.clipboard(request.number("limit")));
                case "clipboard_set" -> reply(request.id(), "result", methods.setClipboard(request.text("text")));
                default -> throw Request.invalid("unknown method");
            };
        } catch (Failure failure) {
            return refusal(request.id(), failure);
        } catch (RuntimeException error) {
            methods.rest();
            return refusal(request.id(), new Failure("helper_failed", "Android answered the helper with an error ("
                    + error.getClass().getName() + "); part of the call may have been done, so look at the screen before "
                    + "repeating it"));
        }
    }

    static String of(long id, Map<String, ?> result) {
        return Json.write(reply(id, "result", result));
    }

    static String failed(long id, Failure failure) {
        return Json.write(refusal(id, failure));
    }

    private static Map<String, Object> refusal(long id, Failure failure) {
        Map<String, Object> error = new LinkedHashMap<>();
        error.put("code", failure.code);
        error.put("message", failure.getMessage());
        return reply(id, "error", error);
    }

    private static Map<String, Object> reply(long id, String key, Object value) {
        Map<String, Object> reply = new LinkedHashMap<>();
        reply.put("id", id);
        reply.put(key, value);
        return reply;
    }
}
