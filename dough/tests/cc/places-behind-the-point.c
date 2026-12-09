typedef unsigned long long u64;
static u64 seed = 1;
static u64 next(void) { return seed = seed * 6364136223846793005ull + 1442695040888963407ull; }
#define NEVER __attribute__((noinline)) static
#define TO_NUMBER(T, name, A, by) NEVER T name(A x) { return (T)x * by; } NEVER int name##s(void) { \
    A in[37]; T out[37]; for (int i = 0; i < 37; i++) in[i] = next() >> (i & 63); for (int i = 0; i < 37; i++) out[i] = (T)in[i] * by; \
    for (int i = 0; i < 37; i++) { volatile T whole = in[i], factor = by; if (out[i] != whole * factor || name(in[i]) != out[i]) return 1; } return 0; }
#define TO_INTEGER(T, name, A, by, least) NEVER T name(A x) { return x * by; } NEVER int name##s(void) { \
    A in[37]; T out[37]; for (int i = 0; i < 37; i++) in[i] = ((int)(next() >> 52) + least) / (A)7; for (int i = 0; i < 37; i++) out[i] = in[i] * by; \
    for (int i = 0; i < 37; i++) { volatile A factor = by, product = in[i] * factor; if (out[i] != (T)product || name(in[i]) != out[i]) return 1; } return 0; }
#define ROUNDED(T, name, A, how, least) NEVER T name(A x) { return how(x); } NEVER int name##s(void) { \
    for (int i = least; i < 40; i++) { volatile A whole = how(i / (A)4); if (name(i / (A)4) != (T)whole) return 1; } return 0; }
#define ALL(N, I, R) \
    N(double, a, unsigned, 0x1p-32) N(double, b, int, 0x1p-31) N(float, c, int, 0x1p-8f) N(float, d, unsigned, 0x1p-32f) N(double, e, u64, 0x1p-64) N(double, f, long long, 0x1p-53) \
    N(double, g, unsigned, 0x1p-33) N(double, h, int, 0x1p3) N(double, j, int, -0x1p-3) N(float, k, long long, 0x1p-40f) N(double, l, u64, 0x1p-65) \
    I(int, m, double, 0x1p16, -2000) I(int, n, float, 0x1p8f, -2000) I(unsigned, o, double, 0x1p20, 0) I(long long, p, double, 0x1p40, -2000) I(u64, q, double, 0x1p54, 0) \
    I(int, r, double, 0x1p-2, -2000) I(int, s, double, 3.0, -2000) I(long long, t, float, 0x1p33f, -2000) \
    R(int, u, double, __builtin_floor, -40) R(long long, v, double, __builtin_ceil, -40) R(int, w, float, __builtin_floorf, -40) R(unsigned, x, double, __builtin_ceil, 0) \
    R(int, y, double, __builtin_trunc, -40) R(int, z, double, __builtin_round, -40) R(int, A, double, __builtin_rint, -40) R(u64, B, float, __builtin_floorf, 0)
ALL(TO_NUMBER, TO_INTEGER, ROUNDED)
#define RUN(T, name, ...) if (which++, name##s()) return which;
int main(void) {
    int which = 0;
    ALL(RUN, RUN, RUN)
    return 0;
}
