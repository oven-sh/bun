// What functions have in common is called, with the address to return to on their stack.
#include <setjmp.h>
#include <stdarg.h>
#include <stdio.h>
#define APART __attribute__((noinline))
typedef struct { long a, b, c, d; } Four;
static volatile long seen;
static jmp_buf back;
static APART long many(long a, long b, long c, long d, long e, long f, long g, long h, Four k) { return a + b * c - d + e * f - g * 3 + h * 5 + k.a - k.d; }
static APART void fill(Four *to, long by) { *to = (Four){ by, by + 1, by * 2, by - 7 }; }
static APART long sum(int n, ...) {
    va_list all;
    long s = 0;
    va_start(all, n);
    while (n-- > 0) s = s * 3 + va_arg(all, long);
    s += (long)va_arg(all, double);
    va_end(all);
    return s;
}
static APART __attribute__((cold, noreturn)) void leave(int why) { char text[32]; snprintf(text, 32, "%f", why * 1.5); longjmp(back, text[0]); }
#define ONE(n) \
    static APART long f##n(long x, long y) { \
        Four p, q[5]; \
        fill(&p, x); fill(&q[4], y); fill(&q[0], n); \
        if (p.a > 1000) leave(3); \
        long r = many(x, y, p.a, p.b, q[4].c, q[0].d, p.c + y, q[4].a ^ x, p); \
        switch ((r + n) & 7) { \
        case 0: r += q[0].a; break; \
        case 1: r ^= p.d; seen += r; break; \
        case 2: return sum(2, r, y, 1.5); \
        case 3: r = sum(7, r, x, y, p.a, p.b, p.c, p.d, 2.5); break; \
        case 4: fill(&p, r); return p.c + q[4].d; \
        case 5: for (int k = 0; k < 4; k++) r += (&p.a)[k] * k; break; \
        default: r -= n; \
        } \
        if (__builtin_expect(y == 5, 0)) { fill(&q[2], r); r = many(q[2].a, q[2].b, q[2].c, q[2].d, x, y, r, n, q[2]); seen ^= r; } \
        return r + seen; \
    }
#define FOUR(m, n) m(n##0) m(n##1) m(n##2) m(n##3)
FOUR(ONE, 1) FOUR(ONE, 2) FOUR(ONE, 3)
#define NAME(n) f##n,
static long (*const all[])(long, long) = { FOUR(NAME, 1) FOUR(NAME, 2) FOUR(NAME, 3) };
int main(void) {
    unsigned long s = 0;
    for (int k = 0; k < 12; k++)
        for (long x = 0; x < 9; x++)
            for (long y = 0; y < 9; y++) s = s * 31 + all[k](x, y);
    volatile int left = 0;
    if (setjmp(back) == '4') left++;
    if (left < 12) all[left](1001, 0);
    return s != 7158324003126913047u;
}
