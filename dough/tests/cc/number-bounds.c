// What follows from the bounds of floating point numbers, and tests that come to taking the greater or the lesser.
#ifdef __x86_64__
#include <emmintrin.h>
#define CUT(d) _mm_cvttsd_si64(_mm_set_sd(d))
#else
#define CUT(d) ((d) > -9e18 && (d) < 9e18 ? (i64)(d) : LEAST)
#endif
typedef unsigned char u8;
typedef unsigned long long u64;
typedef long long i64;
typedef unsigned u32;
#define KEEP __attribute__((noinline))
#define LEAST (-0x7fffffffffffffffll - 1)
#define NOTHING __builtin_nan("")
volatile int none;
u64 sum;
KEEP void note(u64 x) { sum = (sum ^ x) * 0x100000001b3ull; }
KEEP void bits(double x) { u64 b = 7; if (x == x) __builtin_memcpy(&b, &x, 8); note(b); }
static KEEP __attribute__((const)) int wrapped(double d) { return d != d ? -3 : d > 0 ? 77 : 78; }
static inline int whole(double d) { i64 i = CUT(d); return __builtin_expect(i == LEAST, 0) ? wrapped(d) : (int)i; }
static inline int clamped(double x) { return !(x > 0) ? 0 : x >= 255 ? 255 : whole(x + 0x1p52 - 0x1p52) & 255; }
static inline double max(double a, double b) { return a != a || b != b ? NOTHING : a > b || (a == b && 1 / a > 0) ? a : b; }
static inline double min(double a, double b) { return a != a || b != b ? NOTHING : a < b || (a == b && 1 / a < 0) ? a : b; }
static inline float maxf(float a, float b) { return a != a || b != b ? NOTHING : a > b || (a == b && 1 / a > 0) ? a : b; }
static inline double byJumps(double a, double b) {
    double r;
    if (!(a == a)) goto none;
    if (b == b) goto both;
none:
    return NOTHING;
both:
    if (a < b) goto first;
    if (!(a == b)) goto second;
    if (!(1 / a < 0)) goto second;
first:
    r = a;
    goto end;
second:
    r = b;
end:
    return r;
}

KEEP int find(const double* p, int n, double x) { for (int i = 0; i < n; i++) if (p[i] == x) return i; return -1; }
KEEP int count(const double* p, int n, double x) { int c = 0, i = 0; for (; i < n; i++) { if (__builtin_expect(p[i] != x, 1)) { c += i; continue; } note(i); } return c; }
KEEP int isSame(int m, double x) { return ((double)m == 3.5 * m) + 2 * (x > 1 && x != m) + 4 * (x == x && x == m) + 8 * (!(x < 1) && x == m) + 16 * (!(x < 1) && x != m); }
KEEP void two(double a, double b) { bits(max(a, b)), bits(min(a, b)), bits(maxf(a, b)), bits(min(max(a, b), a)), bits(byJumps(a, b)), bits(byJumps(1, byJumps(b, 0))); }
KEEP void zeros(double a) { bits(max(a, 0.0)), bits(max(0.0, a)), bits(max(a, -0.0)), bits(max(-0.0, a)), bits(min(a, 0.0)), bits(min(0.0, a)), bits(min(a, -0.0)), bits(min(-0.0, a)); }
KEEP void limits(double a) { bits(min(max(a, -1), 1)), bits(max(0, min(255, a))), note(whole(max(0, min(255, a)))), note(whole(min(a, 5))); }
KEEP void unguarded(double a, double b) { bits(a > b || (a == b && 1 / a > 0) ? a : b), bits(a != a ? 1 : a < b || (a == b && 1 / a < 0) ? a : b); }
KEEP void crossed(double a, double b) { bits(a != a || b != b ? 1 : a > b || (a == b && 1 / a < 0) ? a : b), bits(a != a || b != b ? 1 : a > b || (a == b && 1 / b > 0) ? a : b); }
KEEP void wholes(int m, int n) { bits(max(m, n)), bits(min(m, n)), note(whole(max(m, 3))), note(whole(min(max(m, -9), n))), bits(max(m, -0.0)), bits(min(m, -0.0)), note(whole(min(m, 2.5) * 2)); }
KEEP void shades(double x) { note(clamped(x)), note(clamped(x * 0.5)), note(clamped(-x)), note(clamped((float)x)); }
KEEP void cuts(double x) {
    note(x > 3 ? whole(x) : 3), note(x >= 3 ? whole(x) : 3), note(x < 3 ? 3 : whole(x)), note(x <= 3 ? 3 : whole(x)), note(x > 3 ? whole(x) : 4);
    note(x < 9 ? whole(x) : 9), note(!(x < 9) ? whole(x) : 9), note(x > 9 ? 9 : whole(x)), note(x < 2.5 ? whole(x) : 2), note(x > -4 && x < 4 ? whole(x) : 4);
    note(x > -4 && x < 4 ? whole(x + 0x1p52 - 0x1p52) : 9), note(x >= 0 && x < 0x1p53 ? CUT(x + 0x1p52 - 0x1p52) : 9), note(x == 3 ? whole(x) : x != 4 ? 1 : whole(x));
}
KEEP void made(u8 a, u8 b, int k, i64 w, u32 u) {
    note(whole(a * 0.3 + b * 0.7)), note(whole(a * -1e7)), note(whole(k * 4e9)), note(whole(k * 5e9)), note(whole(w * 0.5)), note(whole(w * 2.0)), note(whole(u * 0.5f));
    note(whole((double)a / b)), note(whole(a / (b + 1.0))), note(whole(__builtin_sqrt(a - 9.0))), note(whole(__builtin_sqrt((double)k * k))), note(whole(__builtin_fabs(k * 0.5)));
    note(whole((float)k)), note(whole((float)u)), note(whole(-(double)k)), note(whole(k / 3.0)), note(whole(k * 0.25)), note(whole(k / -7.0)), note(CUT(w / 3.0)), note(clamped(k)), note(clamped(255 - a));
    note(whole(a * 1e300 * 1e300 * 0)), note(whole(a * 1e300 * 1e300 - b * 1e300 * 1e300)), note(whole((float)(a * 1e38) - (float)(b * 1e38))), bits((double)k + 0x1p52 - 0x1p52), bits((double)w + 0x1p52 - 0x1p52);
}

__attribute__((noinline)) void wraps(double x, double y, double none) {
    double d = x - none, e = y * 1.5;
    const double all[] = { d > 2 ? d - 4 : d < -2 ? d + 4 : d, d < y ? d - y : d, e > 1 ? d : d + 0.5, d > e ? d + 1 : d - e, e < d ? e + -0.0 : e, x > 1 ? x - 1 : x };
    for (int i = 0; i < 6; i++) { u64 w; __builtin_memcpy(&w, all + i, 8); note(all[i] != all[i] ? 7 : w); }
}

#define IS(x) ((double)(x) <= (double)(x) ? (double)(x) >= (double)(x) : 0)
#define WHOLE(x) ((x) == (x) ? ((x) >= 9e18f || (x) <= -9e18f ? LEAST : (i64)(x)) : 0)
__attribute__((noinline)) void askedAgain(float a, float b, float c, float d, int k) {
    _Bool p = IS(a); if (p) p = IS(b);
    _Bool q = p; if (q) q = IS(c);
    _Bool r = q; if (r) r = IS(d);
    if (!r) return note(1);
    if (k) return bits(a), bits(b), bits(c), bits(d);
    note(WHOLE(a)), note(WHOLE(b)), note(WHOLE(c));
}

int main(void) {
    const double all[] = { 0.0, -0.0, 0.5, -0.5, 1.5, 2.5, 3, 3.5, 4, -4, 9, 254.5, 255, 255.5, 256, 509, 511, -1, 1, 1e-320, -1e-320, 3e9, -3e9, 0x1p51 + 0.5, 0x1p52 + 1, 1e30, -1e30, 1.0 / none, -1.0 / none, 0.0 / none };
    const i64 some[] = { 0, 1, -1, 2, 3, -3, 9, 255, 256, 0x7fffffff, -0x80000000ll, 0x7fffffc0, 0xffffffff, 1ll << 52, (1ll << 53) + 1, -(1ll << 53) - 1, 0x7fffffffffffffff, LEAST };
    for (int i = 0; i < 30; i++) {
        zeros(all[i]), limits(all[i]), shades(all[i]), cuts(all[i]), note(find(all, 30, all[i])), note(count(all, 30, all[i])), note(isSame(i % 5, all[i]));
        for (int k = 0; k < 30; k++) two(all[i], all[k]), unguarded(all[i], all[k]), crossed(all[i], all[k]), wraps(all[i], all[k], none), askedAgain(all[i], all[k], all[(i + k) % 30], all[i * k % 30], k & 1);
    }
    for (int i = 0; i < 18; i++)
        for (int k = 0; k < 18; k++) wholes(some[i], some[k]), made(some[i], some[k], some[i], some[k], some[i]);
    return sum != 10930748881794846603ull;
}
