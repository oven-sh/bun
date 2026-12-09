// A number that is added behind several ways meets those that have been added on them.
#define APART __attribute__((noinline)) static
APART long slowly(long x) { return x * 3; }
APART long found(long x, int isNear) { long at = __builtin_expect(isNear, 1) ? x + 1 : slowly(x); return at - 1; }
APART unsigned wraps(unsigned x, int how) { unsigned at = how == 0 ? x - 7 : how == 1 ? 3 : slowly(x); return at + 7; }
APART long again(long* p, long x, int c) { if (c) *p = x + 2; else slowly(*p), *p = slowly(x); long y = *p - 2; return y * 100 + *p; }
APART int lowest(unsigned x) { unsigned long wide = x & 0xfff; return wide ? __builtin_ctzl(wide) & 15 : -1; }
int main(void) {
    long p = 0;
    if (found(5, 1) != 5 || found(5, 0) != 14 || wraps(3, 0) != 3 || wraps(3, 1) != 10 || wraps(-1, 2) != 4) return 1;
    if (again(&p, 4, 1) != 406 || again(&p, 4, 0) != 1012) return 2;
    return lowest(0x1000) != -1 || lowest(0x1800) != 11 || lowest(3) != 0;
}
