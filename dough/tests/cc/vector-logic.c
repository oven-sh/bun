#include <immintrin.h>
typedef unsigned u32;
typedef u32 U __attribute__((vector_size(32)));
typedef int S __attribute__((vector_size(32)));
typedef unsigned short H __attribute__((vector_size(32)));
typedef unsigned short Half __attribute__((vector_size(16)));
#define WIDE __attribute__((target("avx2,bmi,bmi2"), noinline))
WIDE static void chosen(const U* p, U* q) { U m = (U)((S)p[0] > (S)p[1]); *q = p[2] & m | p[3] & ~m; }
WIDE static void bySign(const U* p, U* q) { U m = (U)((S)p[0] >> 31); *q = p[2] & m | p[3] & ~m; }
WIDE static void byPart(const U* p, U* q) { U m = (U)((S)p[0] >> 30); *q = p[2] & m | p[3] & ~m; }
WIDE static void repeated(U* q) { *q = (U)_mm256_broadcastsi128_si256((__m128i)((Half){ 0 } + 0x41)); }
WIDE static void times(const U* p, U* q) { q[0] = *p * 6, q[1] = *p * 8, q[2] = *p * 7, q[3] = *p * 0x80000001; }
WIDE static void widened(const char* p, H* q) {
    *q = (H)_mm256_cvtepu8_epi16(_mm256_castsi256_si128(_mm256_broadcastsi128_si256(_mm_loadu_si128((const __m128i*)p))));
}
WIDE static int stopped(u32 x) { return __builtin_ctzll(x | 1ull << 32) * 100 + __builtin_ctzll(x + (1ull << 32)); }
typedef unsigned char B __attribute__((vector_size(32)));
WIDE static void spread(unsigned char* p, B* q) {
    unsigned char before = p[2];
    p[2] = 9;
    q[0] = (B){ 0 } + before, q[1] = (B)((H){ 0 } + (unsigned short)p[1]), q[2] = (B){ 0 } + p[2];
}
WIDE static unsigned long lowest(unsigned long e, unsigned long b, unsigned char* p) {
    p[0] = e >> 8, p[1] = (u32)e >> 28;
    if ((e & 255) > 200) return 1;
    return (e & 255) > 29 ? 2 : b & (1ul << (e & 255)) - 1;
}
WIDE static unsigned long upper(unsigned long h, u32 s, u32* p) {
    unsigned long slot = (u32)(h >> 32) >> (s & 31);
    p[0] = p[1] - ((h & 0xff000000) + p[2]);
    return slot;
}
WIDE static unsigned long higher(unsigned long h, u32 s) { return ((u32)(h >> 33) >> (s & 31)) + ((u32)(h >> 40) >> (s & 15)); }
WIDE static unsigned long thrice(unsigned long* p, int n) {
    unsigned long s = 0;
    for (int i = 0; i < n; i += 3) s += (p[i] >> 32) * p[i] + (p[i + 1] >> 32) * p[i + 1] + ((long)p[i + 2] >> 32) * p[i + 2];
    return s;
}
WIDE static unsigned long cleared(unsigned long x, int n) {
    unsigned long s = 0;
    for (; n > 0; n--, x = x * 3 + s) {
        s += (((x & 63) ^ 63) >> 3) + (~x & 0xf0) + ((x ^ 0xff) & 0x3c) + ((x ^ 0xf) & 0x3c) + (~x & 0xff00000000 + 0) + (~(u32)x & 0x80000001);
        if (((x & 6) ^ 6) == 0) s++;
    }
    return s;
}
static unsigned long clearedPlainly(volatile unsigned long x, int n) {
    unsigned long s = 0;
    for (; n > 0; n--, x = x * 3 + s) {
        s += (63 - x % 64) / 8 + (0xf0 - (x & 0xf0)) + (0x3c - (x & 0x3c)) + (x & 0x30) + (12 - (x & 12));
        s += 0xff00000000 - (x & 0xff00000000) + (0x80000001 - (x & 0x80000001)) + (x % 8 >= 6);
    }
    return s;
}
WIDE static long tally(const u32* p, long n, unsigned long x, U* v) {
    long s = 0;
    u32 t = 100;
    for (long i = 0; i < n; i++) s += p[i] != 0, t -= p[i] != 0, s += p[i] == 0, s += p[i] != 0, t -= (p[i] & 2) == 0;
    u32 signs = __builtin_ia32_movmskps256((float __attribute__((vector_size(32))))v[0]);
    return s * 1000 + t + 1000000 * (__builtin_popcountll(x & 255) & 7) + 10000000 * (signs & 127) + (__builtin_ctz(signs + 256) & 7);
}

int main(void) {
    if (!__builtin_cpu_supports("avx2") || !__builtin_cpu_supports("bmi2")) return 0;
    volatile u32 one = 1;
    U p[4], q[4];
    for (u32 i = 0; i < 32; i++) p[i / 8][i % 8] = (i + one) * 0x9e3779b1u;
    for (int i = (chosen(p, q), 0); i < 8; i++) if (q[0][i] != p[(int)p[0][i] > (int)p[1][i] ? 2 : 3][i]) return 1;
    for (int i = (bySign(p, q), 0); i < 8; i++) if (q[0][i] != p[(int)p[0][i] < 0 ? 2 : 3][i]) return 2;
    for (int i = (byPart(p, q), 0); i < 8; i++) if (q[0][i] != (p[2][i] & (int)p[0][i] >> 30 | p[3][i] & ~((int)p[0][i] >> 30))) return 3;
    for (int i = (repeated(q), 0); i < 8; i++) if (q[0][i] != 0x410041) return 4;
    for (int i = (times(p, q), 0); i < 8; i++)
        if (q[0][i] != p[0][i] * 6 || q[1][i] != p[0][i] * 8 || q[2][i] != p[0][i] * 7 || q[3][i] != p[0][i] * 0x80000001) return 5;
    for (int i = (widened((char*)p + 1, (H*)q), 0); i < 16; i++) if (((H*)q)[0][i] != ((unsigned char*)p)[i + 1]) return 6;
    unsigned char some[3] = { 0, 200 + one, 7 };
    if (spread(some, (B*)q), q[0][7] != 0x07070707 || q[1][7] != 0x00c900c9 || q[2][0] != 0x09090909) return 7;
    if (lowest(0x7f0001204 + one, -one, some) != 31 || some[0] != 0x12 || some[1] != 15) return 8;
    if (lowest(0xc8 + one, 5, some) != 1 || lowest(0x17f + one, 5, some) != 2 || lowest(0x11c + one, -1ul, some) != 0x1fffffff) return 9;
    u32 three[3] = { 0, 5, one };
    if (upper(0xfedcba9876543210 + one, 64 + 4 * one, three) != 0xfedcba9 || three[0] != 5 - 0x76000001) return 10;
    if (upper(-1ul, 31 * one, three) != 1 || upper(-1ul, one - 1, three) != 0xffffffff) return 11;
    unsigned long halves[3] = { 2ul << 32 | one, 3ul << 32, -1ul << 32 };
    if (higher(-1ul, 31 * one) != 0x1ff || higher(-1ul, 30 * one) != 0x400 || thrice(halves, 3 * one) != (14ul << 32) + 2) return 12;
    u32 four[4] = { 0, one, 2 * one, -one };
    U signs[2] = { { 0, 0, 0, 0, 0, 0, 0, -one }, { -one, 0, 0, 0, 0, 0, 0, 0 } };
    if (tally(four, 4 * one, 254 + one, signs) != 7102 || tally(four, one, 127 * one, signs + 1) != 17001099) return 13;
    if (cleared(0x123456789 + one, 40 * one) != clearedPlainly(0x123456789 + one, 40)) return 14;
    return stopped(one - 1) != 3232 || stopped(one << 31) != 3131 || stopped(one) != 0;
}
