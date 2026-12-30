// @minic-graphics
// Space 切换本地时间和 UTC，H 切换 12 / 24 小时制，R 重新编译。
// 角度单位为 0.1 度，表盘顶端为 0，正方向为顺时针。
void radial(int angle, int start, int end, int thick, int color) {
    int x1 = 280 + PolarX(start, angle);
    int y1 = 286 + PolarY(start, angle);
    int x2 = 280 + PolarX(end, angle);
    int y2 = 286 + PolarY(end, angle);
    Line(x1, y1, x2, y2, thick, color);
}

void dial(int ink, int accent, int faint) {
    Circle(280, 291, 230, RGB(216, 228, 227));
    Circle(280, 286, 230, RGB(255, 255, 255));
    for (int k = 0; k < 60; k++) {
        if (k % 5 == 0) {
            radial(k * 60, 186, 206, 5, ink);
        } else {
            radial(k * 60, 197, 206, 2, faint);
        }
    }
    Number(12, 2, 280, 129, 30, ink);
    Number(3, 1, 437, 286, 30, ink);
    Number(6, 1, 280, 443, 30, ink);
    Number(9, 1, 123, 286, 30, ink);
    Circle(280, 78, 4, accent);
}

int main() {
    int utc = Toggle(32);
    int shortFormat = Toggle(72);
    int h = TimePart(0, utc);
    int m = TimePart(1, utc);
    int s = TimePart(2, utc);
    int ms = TimePart(3, utc);
    int ink = RGB(15, 48, 64);
    int accent = RGB(0, 137, 121);
    int coral = RGB(238, 101, 67);
    int muted = RGB(83, 112, 124);

    ClearScreen(RGB(237, 246, 244));
    dial(ink, accent, RGB(153, 183, 186));
    int hourAngle = (h % 12) * 300 + m * 5 + s / 12;
    int minuteAngle = m * 60 + s;
    int secondAngle = s * 60 + ms * 60 / 1000;
    radial(hourAngle, -14, 108, 13, ink);
    radial(minuteAngle, -20, 164, 8, accent);
    radial(secondAngle, -35, 176, 3, coral);
    Circle(280 + PolarX(176, secondAngle), 286 + PolarY(176, secondAngle), 5, coral);
    Circle(280, 286, 11, ink);
    Circle(280, 286, 5, coral);

    // 年、月、日和时区标记。Glyph 接受可打印 ASCII 字符。
    Number(TimePart(4, utc), 4, 174, 30, 20, muted);
    Glyph(47, 216, 30, 20, muted);
    Number(TimePart(5, utc), 2, 244, 30, 20, muted);
    Glyph(47, 272, 30, 20, muted);
    Number(TimePart(6, utc), 2, 300, 30, 20, muted);
    if (utc == 1) {
        Glyph(85, 370, 30, 20, accent);
        Glyph(84, 388, 30, 20, accent);
        Glyph(67, 406, 30, 20, accent);
    } else {
        Glyph(76, 352, 30, 20, accent);
        Glyph(79, 370, 30, 20, accent);
        Glyph(67, 388, 30, 20, accent);
        Glyph(65, 406, 30, 20, accent);
        Glyph(76, 424, 30, 20, accent);
    }
    int displayHour = h;
    if (shortFormat == 1) {
        displayHour = (h + 11) % 12 + 1;
        if (h < 12) {
            Glyph(65, 453, 585, 20, accent);
        } else {
            Glyph(80, 453, 585, 20, accent);
        }
        Glyph(77, 472, 585, 20, accent);
    }
    Number(displayHour, 2, 170, 582, 60, ink);
    Glyph(58, 225, 580, 50, accent);
    Number(m, 2, 280, 582, 60, ink);
    Glyph(58, 335, 580, 50, accent);
    Number(s, 2, 390, 582, 60, ink);
    Line(130, 639, 430, 639, 4, RGB(203, 222, 220));
    if (secondAngle > 11) {
        Line(130, 639, 130 + secondAngle / 12, 639, 4, accent);
    }
    return 0;
}
