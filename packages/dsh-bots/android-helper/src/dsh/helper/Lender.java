package dsh.helper;

interface Lender {
    boolean lend(String text, Runnable prepare, Runnable use);
}
