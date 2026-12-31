package dsh.helper;

interface KeyTarget {
    boolean press(char key);

    long now();
}
