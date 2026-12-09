// Whether a number comes back from a shift to the left is asked of a product.
typedef unsigned long u64;
typedef long i64;
#define APART __attribute__((noinline)) static
#define BOTH(K) \
    APART int wide##K(i64 x) { return (i64)((u64)x << K) >> K != x; } \
    APART int narrow##K(int x) { if (x == (int)((unsigned)x << K) >> K) return 7; return 9; }
BOTH(1) BOTH(10) BOTH(16) BOTH(24) BOTH(30) BOTH(31)
APART i64 kept(i64 x) { i64 back = (i64)((u64)x << 10) >> 10; return back == x ? back + 1 : back; }
int main(void) {
    int (*const wide[])(i64) = { wide1, wide10, wide16, wide24, wide30, wide31 }, (*const narrow[])(int) = { narrow1, narrow10, narrow16, narrow24, narrow30, narrow31 };
    static const int by[] = { 1, 10, 16, 24, 30, 31 };
    for (int k = 0; k < 6; k++)
        for (int bit = 0; bit < 64; bit++)
            for (i64 more = -2; more <= 2; more++)
                for (int sign = 0; sign < 2; sign++) {
                    i64 x = (sign ? 0 - (1ul << bit) : 1ul << bit) + more, most = 1l << (63 - by[k]), less = 1l << (31 - by[k]);
                    if (wide[k](x) != (x < -most || x >= most) || narrow[k](x) != ((int)x < -less || (int)x >= less ? 9 : 7)) return 1;
                }
    return kept(5) != 6 || kept(1l << 53) != -(1l << 53) || kept((1l << 60) + 3) != 3;
}
