package dsh.helper;

import java.util.List;

record Size(int width, int height) {
    Size fitted(int shortSide) {
        double scale = Math.min(1, (double) shortSide / Math.min(width, height));
        return new Size((int) Math.round(width * scale), (int) Math.round(height * scale));
    }

    Size halved() {
        return new Size((width + 1) / 2, (height + 1) / 2);
    }

    List<Integer> sides() {
        return List.of(width, height);
    }
}
