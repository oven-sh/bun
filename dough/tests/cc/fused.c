// Products that are added to without rounding, whichever operand is needed again or lies in memory.
typedef unsigned long long u64;
volatile int one = 1;
u64 sum;
__attribute__((noinline)) void note(double x) { u64 bits; __builtin_memcpy(&bits, &x, 8); sum = (sum ^ bits) * 0x100000001b3ull; }
#ifdef __x86_64__
#define FUSES __attribute__((noinline, target("fma")))
#define WIDE __attribute__((noinline, target("fma,avx512f,avx512vl,avx512dq,avx512bw")))
#else
#define FUSES __attribute__((noinline))
#define WIDE FUSES
#endif
#define ALL(T, f, how, n) \
    how T n##kept(T a, T b, T c, T* to) { to[0] = f(a, b, c), to[1] = f(b, c, a), to[2] = f(c, a, b); return a + b * 2 + c * 4; } \
    how T n##spent(T a, T b, T c) { T x = f(a, b, c), y = f(x, x, x), z = f(y, a, a); return f(a, z, z) + f(z, z, b); } \
    how T n##loaded(const T* p, T a, T b) { return f(p[0], a, b) + f(a, p[1], b) * 3 + f(a, b, p[2]) * 5 + f(p[3], p[4], a) + f(p[5], b, p[6]) + f(p[7], p[0], p[1]); } \
    how T n##numbers(T a) { return f(a, f(a, f(a, (T)0.25, (T)-0.5), (T)1), (T)0) + f((T)3, (T)5, a) + f(a, (T)0, (T)7); } \
    how T n##stored(T* p, T a) { T x = p[0]; p[0] = a; T y = f(x, a, p[1]); p[1] = y; return f(y, p[0], x); } \
    how T n##turns(const T* p, int count, T a) { T s = 0, t = 1; for (int i = 0; i < count; i++) s = f(p[i], a, s), t = f(t, (T)0.5, p[i]); return s + t; } \
    how T n##many(const T* p, int count) { T v[20]; for (int k = 0; k < 20; k++) v[k] = p[k & 7]; \
        for (int i = 0; i < count; i++) { _Pragma("unroll") for (int k = 0; k < 20; k++) v[k] = f(v[k], p[i & 7], v[(k + 3) % 20]); } \
        T s = 0; for (int k = 0; k < 20; k++) s += v[k]; return s; } \
    void n##all(T a, T b, T c) { T p[8] = { a, b / 3, c / 7, a * b, 1 / (T)3, -c, b, (T)0.1 }, to[3]; \
        note(n##kept(a, b, c, to)), note(to[0]), note(to[1]), note(to[2]), note(n##spent(a, b, c)), note(n##loaded(p, a, b)); \
        note(n##numbers(a)), note(n##turns(p, 8 * one, c)), note(n##many(p, 5 * one)), note(n##stored(p, c)), note(p[0] + p[1]); }
ALL(double, __builtin_fma, FUSES, d)
ALL(float, __builtin_fmaf, FUSES, f)
ALL(double, __builtin_fma, WIDE, wd)
ALL(float, __builtin_fmaf, WIDE, wf)
__attribute__((noinline)) int top(u64 x) { return ((int)((unsigned)(x >> 52) << 20) >> 20) + ((int)((unsigned)(x >> 51) << 20) >> 20) * 3 + (int)(x >> 40 << 8 >> 32); }

int main(void) {
    for (int k = 0; k < 64; k += one) note(top(1ull << k)), note(top(~0ull << k));
#ifdef __x86_64__
    if (!__builtin_cpu_supports("fma") || !__builtin_cpu_supports("avx512vl")) return 0;
#endif
    for (int k = 1; k < 9; k += one) dall(k / 3.0, 0.7 - k, k * 0.11), fall(k / 3.0, 0.7 - k, k * 0.11), wdall(k / 7.0, k, -0.3), wfall(k / 7.0, k, -0.3);
    return sum != 5308084785721456840ull;
}
