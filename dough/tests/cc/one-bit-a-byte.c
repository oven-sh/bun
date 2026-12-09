typedef unsigned u32;
typedef unsigned long long u64;
typedef signed char Bytes __attribute__((vector_size(16)));
#ifdef __x86_64__
#include <emmintrin.h>
#define signs(a) (u32)_mm_movemask_epi8((__m128i)(a))
#else
#include <arm_neon.h>
static inline u32 signs(Bytes a) {
    uint8x16_t bits = (uint8x16_t)(a >> 7) & (uint8x16_t){ 1, 2, 4, 8, 16, 32, 64, 128, 1, 2, 4, 8, 16, 32, 64, 128 };
    return vaddvq_u16((uint16x8_t)vzip1q_u8(bits, vextq_u8(bits, bits, 8)));
}
#endif
#define ALL(F) \
    F(first, m ? __builtin_ctz(m) : -1) F(last, m ? 31 - __builtin_clz(m) : -1) F(count, __builtin_popcount(m)) F(all, m == 0xffff) F(some, (m & 0xff0) != 0) \
    F(stops, __builtin_ctz(m | 0x10000)) F(second, (m &= m - 1) ? __builtin_ctz(m) : 99) F(both, __builtin_ctz(m & n | 0x10000)) F(either, __builtin_popcount(m | n)) \
    F(differ, (m ^ n) == 0x81) F(upper, __builtin_popcount(m >> 5)) F(itself, m) F(mixed, m + __builtin_popcount(n)) F(chosen, __builtin_popcount(k ? m : n)) \
    F(inverted, __builtin_ctz(m ^ 0xffff | 0x10000)) F(each, ({ int sum = 0; for (; m; m &= m - 1) sum = sum * 3 + __builtin_ctz(m); sum; })) \
    F(noneOfTwo, (m | n << 16) == 0) F(allOfTwo, (m | ~n << 16) == -1u) F(firstOfTwo, (m | n << 16) ? __builtin_ctz(m | n << 16) : 32) F(countOfTwo, k + __builtin_popcount(m << 16 | n)) \
    F(two, (m ^ 0xff) | n << 16) F(apart, ((u64)m << 48 | n) % 1000003) F(four, (m | n << 16 | (u64)(o | p << 16) << 32) % 1000003) F(lost, (m | n << 16) << 16 >> 1) \
    F(countOfThree, __builtin_popcountll(m | (u64)n << 32 | (u64)o << 16)) F(notAll, (m ^ 0xffff | (n ^ 0xffff) << 16) != 0) F(shared, (m | m << 16) + n) F(odd, m | n << 15) \
    F(twoOfFour, m > 7 && n < 900 && k != 2 || m == n) F(threeTests, k > 0 && m != 0 && n != 0xffff ? 5 : 6) F(anyTest, k == 3 || m == 1 || n > 60000 ? m : n)
#define QUICKLY(name, e) __attribute__((noinline)) static int name(Bytes a, Bytes b, Bytes c, int k) { u32 m = signs(a == c), n = signs(b > c), o = signs(a), p = signs(a > b); return e; }
#define SLOWLY(name, e) static int name##Slowly(volatile u32 m, volatile u32 n, volatile u32 o, volatile u32 p, volatile int k) { return e; }
#define COMPARE(name, e) if (which++, name(a, b, c, k) != name##Slowly(m, n, o, p, k)) return which;
ALL(QUICKLY)
ALL(SLOWLY)
int main(void) {
    u32 seed = 1;
    for (int round = 0; round < 3000; round++) {
        Bytes a, b, c;
        u32 m = 0, n = 0, o = 0, p = 0, rare = round % 5, which = 0;
        int k = round % 4;
        for (int i = 0; i < 16; i++) {
            seed = seed * 1664525 + 1013904223;
            c[i] = seed >> 24, a[i] = c[i] + (rare == 4 ? 0 : (seed >> 8 & (1 << rare * 2) - 1) != 0), b[i] = round % 7 ? seed >> 16 : -128;
            m |= (u32)(a[i] == c[i]) << i, n |= (u32)(b[i] > c[i]) << i, o |= (u32)(a[i] < 0) << i, p |= (u32)(a[i] > b[i]) << i;
        }
        ALL(COMPARE)
    }
    return 0;
}
