// Floor and ceiling that are made of a conversion and a comparison.
#define APART __attribute__((noinline)) static
APART int down(double x) { return (int)x - (x < (int)x); }
APART int up(double x) { return (int)x + (x > (int)x); }
APART unsigned downAround(double x) { return (unsigned)(int)x - (x < (int)x); }
APART unsigned upAround(double x) { return (unsigned)(int)x + (x > (int)x); }
APART long downLong(float x) { long w = x; return x < w ? w - 1 : w; }
APART long upLong(float x) { long w = x; return x > w ? w + 1 : w; }
APART int notQuite(double x) { return (int)x - (x <= (int)x); }
APART int otherWay(double x) { return (int)x + (x < (int)x); }
APART float half(float x) { return x / 2; }
APART float tiny(float x) { return x / 0x1p127f; }

int main(void) {
    static volatile double x[] = { -2.5, -2, -0.0, 0.25, 7, 7.5, -2147483648.5, 2147483647.5 };
    static const int floors[] = { -3, -2, 0, 0, 7, 7 }, ceilings[] = { -2, -2, 0, 1, 7, 8 };
    for (int i = 0; i < 6; i++) {
        if (down(x[i]) != floors[i] || up(x[i]) != ceilings[i] || downLong(x[i]) != floors[i] || upLong(x[i]) != ceilings[i]) return 1;
        if (notQuite(x[i]) != (int)x[i] - (i != 3 && i != 5) || otherWay(x[i]) != (int)x[i] + (i == 0)) return 2;
    }
    if (downAround(x[6]) != 0x7fffffff || upAround(x[7]) != 0x80000000) return 3;
    return half(0x1p-149f * (float)x[4]) != 0x1p-147f || tiny(0x1p126f * (float)x[1]) != -1 ? 4 : 0;
}
