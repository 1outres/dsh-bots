package dsh.helper;

final class Failure extends RuntimeException {
    private static final long serialVersionUID = 1;
    final String code;

    Failure(String code, String message) {
        super(message);
        this.code = code;
    }
}
