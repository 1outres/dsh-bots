package dsh.helper;

interface Pace {
    long now();

    void pause(long milliseconds);

    boolean stopped();

    static Failure interrupted() {
        return new Failure("interrupted", "a person operates the device and stopped this call");
    }
}
