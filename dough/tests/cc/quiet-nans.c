// With __QUIETS_NANS__, arithmetic on a double is neither dropped nor made up. So a NaN that signals can stand for what is missing.
typedef unsigned long long u64;
typedef long long i64;
int printf(const char*, ...);
#define KEEP __attribute__((noinline))
#define K (0x7ff1ull << 48)
static inline u64 bits_of(double d) { union { double d; u64 u; } x = { .d = d }; return x.u; }
static inline double f64_of(u64 u) { union { u64 u; double d; } x = { .u = u }; return x.d; }
#define IN(w) f64_of((w) ^ K)
#define OUT(d) (bits_of(d) ^ K)
volatile u64 missing;
volatile i64 many = 37;
int wrong;
static void expect(int holds, const char* what) { if (!holds) wrong++, printf("wrong: %s\n", what); }
#define QUIET(e) ({ { double x = IN(missing); u64 r = OUT(e); expect(r != 0 && IN(r) != IN(r) && (r >> 51 & 1), #e); } \
                    { double x = IN(0ull); u64 r = OUT(e); expect(r != 0 && IN(r) != IN(r) && (r >> 51 & 1), "known " #e); } })

KEEP void axpy(u64* w, const u64* v, double q, i64 n) { for (i64 i = 0; i < n; i++) w[i] = OUT(IN(w[i]) + q * IN(v[i])); }
KEEP void once(u64* w, const u64* v, i64 n) { for (i64 i = 0; i < n; i++) w[i] = OUT(IN(v[i]) * 1.0); }
KEEP void running(u64* w, i64 n) { for (i64 i = 1; i < n; i++) w[i] = OUT(IN(w[i]) + IN(w[i - 1])); }
KEEP void both(u64* w, i64 n) { for (i64 i = 2; i < n; i++) w[i] = OUT(IN(w[i - 1]) - IN(w[i - 2]) * 0.5); }
KEEP u64 above(u64 w, const double* a, i64 n, double least) { for (i64 i = 0; i < n; i++) if (a[i] > least) w = OUT(IN(w) + a[i]); return w; }
KEEP u64 aboveHeld(u64 w, const double* a, i64 n, double least) {
    double s = IN(w);
    for (i64 i = 0; i < n; i++) if (a[i] > least) s += a[i];
    return OUT(s);
}
KEEP u64 aboveTwice(u64 w, const double* a, i64 n, double least) {
    double s = IN(w);
    for (i64 k = 0; k < 3; k++) for (i64 i = 0; i < n; i++) s = a[i] > least ? s - a[i] : s;
    return OUT(s);
}
KEEP u64 round_(u64 w, const double* a, i64 n) { for (i64 i = 0; i < n; i++) w = OUT(IN(w) * 0.5 + a[i]); return w; }
KEEP u64 best(const u64* a, i64 n) {
    u64 w = 0;
    for (i64 i = 0; i < n; i++) if (w == 0 || IN(a[i]) > IN(w)) w = a[i];
    return w;
}
KEEP u64 grown(const double* a, i64 n, u64* seen) {
    u64 w = 0;
    for (i64 i = 0; i < n; i++) {
        seen[i] = w;
        w = w == 0 ? OUT(a[i]) : OUT(IN(w) + a[i]);
        if (i == 20) w = 0;
    }
    return w;
}
KEEP u64 swapped(u64 u, u64 w, i64 n) {
    for (i64 i = 0; i < n; i++) {
        u64 t = OUT(IN(u) + IN(w) * 0.25);
        u = w;
        w = t;
    }
    return u ^ w << 1;
}
KEEP u64 otherKeys(u64 w, i64 n) { for (i64 i = 0; i < n; i++) w = bits_of(f64_of(w ^ 5) + 1) ^ 3; return w; }
KEEP u64 boxed(u64 w, i64 n) {
    if (w < 1ull << 49) return 0;
    for (i64 i = 0; i < n; i++) w = bits_of(f64_of(w - (1ull << 49)) * 1.5) + (1ull << 49);
    return w;
}
KEEP void singles(unsigned* w, const unsigned* v) {
    union { unsigned u; float f; } x = { .u = v[0] ^ 0x7f900000 }, y = { .u = v[1] ^ 0x12345678 };
    x.f = x.f * y.f + 1;
    w[0] = x.u ^ 0x80000001;
}

int main(void) {
    i64 n = many;
    u64 w[40], v[40], seen[40], sum = 0;
    double a[40];
#define FILL for (int i = 0; i < 40; i++) w[i] = OUT(i * 1.5), v[i] = i % 7 == 3 ? 0 : OUT(40.0 - i), a[i] = i * 0.25 - 3
#define ADD(x) (sum = (sum ^ (x)) * 0x100000001b3ull)
#define ALL(x) for (int i = 0; i < n; i++) ADD(IN(x[i]) != IN(x[i]) ? x[i] != 0 : x[i])
    FILL; axpy(w, v, 3, n); ALL(w);
    FILL; running(w, n); ALL(w);
    FILL; both(w, n); ALL(w);
    FILL; ADD(above(OUT(1.0), a, n, 0)); ADD(aboveHeld(OUT(2.0), a, n, 1)); ADD(aboveTwice(OUT(3.0), a, n, 2)); ADD(round_(OUT(4.0), a, n));
    ADD(best(w, n)); ADD(best(v + 3, n - 3)); ADD(best(v, 0)); ADD(grown(a, n, seen)); ALL(seen); ADD(grown(a, 21, seen));
    ADD(swapped(OUT(1.0), OUT(2.0), n)); ADD(swapped(0, 7, 0)); ADD(otherKeys(bits_of(1.0), n)); ADD(round_(0, a, 0));
    ADD(boxed(bits_of(2.0) + (1ull << 49), n)); ADD(boxed(5, n));
    unsigned s[2] = { 0x3fc00000 ^ 0x7f900000, 0x40000000 ^ 0x12345678 };
    singles(s, s);
    ADD(s[0]);
    expect(sum == 1863428514916082139ull, "the sum");
#ifdef __QUIETS_NANS__
    QUIET(x * 1); QUIET(1 * x); QUIET(x / 1); QUIET(x - 0); QUIET(x + -0.0); QUIET(-0.0 + x); QUIET(x + 0); QUIET(x * -1); QUIET(x / -1);
    QUIET(0 - x); QUIET(-0.0 - x); QUIET(x * 2); QUIET(x / 2); QUIET(x - x); QUIET(-x * 1); QUIET(-(x * 1)); QUIET(__builtin_fabs(x) * 1);
    QUIET(__builtin_sqrt(x)); QUIET((double)(float)x); QUIET(x * 1 * 1); QUIET((missing ? 3.0 : x) * 1); QUIET(1.0 * (missing ? x + 1 : x));
    FILL; once(w, v, n);
    for (int i = 0; i < n; i++) expect(w[i] != 0 && (v[i] == 0 || w[i] == v[i]), "once");
    expect(above(0, a, n, 100) == 0 && aboveHeld(0, a, n, 100) == 0 && aboveTwice(0, a, n, 100) == 0, "nothing is added to what is missing");
    expect(above(0, a, n, 0) != 0 && aboveHeld(0, a, n, 0) != 0 && round_(0, a, n) != 0, "what is missing is added to");
#endif
    return wrong;
}
