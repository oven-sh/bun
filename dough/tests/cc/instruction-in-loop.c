#ifdef __x86_64__
#include <immintrin.h>
#define TARGET __attribute__((target("avx2,bmi2")))
#define CAN (__builtin_cpu_supports("avx2") && __builtin_cpu_supports("bmi2"))
#define of(x) _pext_u32(x, 0xff00)
#define slowly(x) ((x) >> 8 & 255)
#else
#define TARGET
#define CAN 1
#define of(x) __builtin_bitreverse32(x)
static unsigned slowly(unsigned x) { volatile unsigned r = 0; for (int i = 0; i < 32; i++) r |= (x >> i & 1) << (31 - i); return r; }
#endif
TARGET __attribute__((noinline)) static void each(unsigned* restrict to, const unsigned* restrict from, int n) { for (int i = 0; i < n; i++) to[i] = of(from[i]) + 1; }
int main(void) {
    unsigned from[40], to[40];
    if (!CAN) return 0;
    for (int i = 0; i < 40; i++) from[i] = i * 77777;
    each(to, from, 40);
    for (int i = 0; i < 40; i++) if (to[i] != slowly(from[i]) + 1) return 1;
    return 0;
}
