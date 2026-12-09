// A comparison with a quotient of a large number is made without dividing.
typedef unsigned long u64;
typedef long i64;
#define APART __attribute__((noinline)) static
#define ALL(N, C) \
    APART int N(u64 x, u64 y, u64 c) { \
        int tests = (x > C / y) | (x <= C / y) << 1 | (C / y < x) << 2 | ((i64)x > (i64)(C / y)) << 3 | ((i64)x <= (i64)(C / y)) << 4; \
        return tests | ((i64)x < (i64)(0 - C / y)) << 5 | ((i64)x >= (i64)(0 - C / y)) << 6 | (x < C / y) << 7 | (x >= 0 - C / y) << 8; \
    }
ALL(most, 0x7ffffffffffffffful)
ALL(least, 0x8000000000000000ul)
ALL(full, 0xfffffffffffffffful)
ALL(odd, 0x123456789abul)
ALL(high, 0xc000000000000001ul)
ALL(plain, c)
int main(void) {
    static const u64 limits[] = { 0x7ffffffffffffffful, 0x8000000000000000ul, 0xfffffffffffffffful, 0x123456789abul, 0xc000000000000001ul };
    int (*const ways[])(u64, u64, u64) = { most, least, full, odd, high };
    static const u64 by[] = { 1, 2, 3, 7, 10, 0xffffffff, 0x100000000, 0x100000001, 0x123456789ab, 1ul << 62, -1ul >> 1, 1ul << 63, -2ul, -1ul };
    for (int k = 0; k < 5; k++)
        for (int n = 0; n < 14; n++)
            for (i64 more = -2; more <= 2; more++) {
                u64 c = limits[k], y = by[n], all[] = { c / y, 0 - c / y, 0, 1ul << 63, 1ul << 32, y, 0 - y };
                for (int m = 0; m < 7; m++) if (ways[k](all[m] + more, y, c) != plain(all[m] + more, y, c)) return 1;
            }
}
