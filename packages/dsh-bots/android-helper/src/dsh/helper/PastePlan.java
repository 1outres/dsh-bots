package dsh.helper;

record PastePlan(Field before, String text, boolean replace) {
    private static final String SPACING = "[\\s\\u00a0\\u200b\\ufeff]+";

    boolean writes() {
        return replace ? !before.text().equals(text) : !text.isEmpty();
    }

    Held heldBy(Field after) {
        String now = after.text();
        if (now.equals(before.text())) return Held.NO;
        return replace ? replaced(now) : inserted(now);
    }

    private Held replaced(String now) {
        if (now.equals(text) || text.isEmpty() && characters(now).isEmpty()) return Held.EXACT;
        return characters(now).equals(characters(text)) ? Held.RESPACED : Held.NO;
    }

    private Held inserted(String now) {
        String earlier = before.text();
        if (isInserted(now, text, earlier) || earlier.endsWith("\n") && isInserted(now, text, withoutLastBreak(earlier))) {
            return Held.EXACT;
        }
        String wanted = characters(text);
        boolean longer = !wanted.isEmpty() || now.length() > earlier.length();
        if (longer && isInsertedByCharacters(characters(now), wanted)) return Held.RESPACED;
        return !wanted.isEmpty() && characters(now).equals(wanted) ? Held.ALONE : Held.NO;
    }

    private boolean isInserted(String now, String wanted, String earlier) {
        int from = Math.min(before.from(), earlier.length());
        int to = Math.min(before.to(), earlier.length());
        return now.equals(earlier.substring(0, from) + wanted + earlier.substring(to)) || isInsertedSomewhere(now, wanted, earlier);
    }

    private boolean isInsertedByCharacters(String now, String wanted) {
        String earlier = before.text();
        return now.equals(characters(earlier.substring(0, before.from())) + wanted + characters(earlier.substring(before.to())))
                || isInsertedSomewhere(now, wanted, characters(earlier));
    }

    private static boolean isInsertedSomewhere(String now, String wanted, String earlier) {
        if (now.length() != earlier.length() + wanted.length()) return false;
        int sameStart = 0;
        while (sameStart < earlier.length() && now.charAt(sameStart) == earlier.charAt(sameStart)) sameStart++;
        for (int at = sameStart; at >= 0; at--) {
            if (now.startsWith(wanted, at) && now.endsWith(earlier.substring(at))) return true;
        }
        return false;
    }

    private static String withoutLastBreak(String text) {
        return text.substring(0, text.length() - 1);
    }

    private static String characters(String text) {
        return text.replaceAll(SPACING, "");
    }
}
