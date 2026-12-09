// Vectors that are known in both halves, tests for zero in other words, and choices by one comparison.
#define APART __attribute__((noinline)) static
typedef unsigned char u8x16 __attribute__((vector_size(16)));
typedef unsigned long u64x2 __attribute__((vector_size(16)));
APART u64x2 joined(int how) {
    u64x2 a = {0x0123456789abcdefUL, 0xff00ff00f0f0f0f0UL}, b = {0xffff0000ffff0000UL, 0x0f0f0f0f0f0f0f0fUL};
    return how == 0 ? a & b : how == 1 ? a | b : a ^ b;
}
APART int ofSum(unsigned x) { unsigned v = x + 256; return v ? __builtin_clz(v) : 32; }
APART int ofDifference(unsigned x, unsigned y) { unsigned v = x - y; return v ? __builtin_clz(v) : 32; }
APART int ofLongSum(unsigned long x) { unsigned long v = x + 0x100000000UL; return v ? __builtin_ctzl(v) : 64; }
APART int notOfIt(unsigned x) { return x + 255 ? __builtin_clz((x + 256) | 0x10) : 32; }
APART int nearMiss(unsigned x) { unsigned v = x + 256; return x != -255u ? (v ? __builtin_clz(v) : 7) : 32; }
APART unsigned chosen(const unsigned* p, const unsigned* q, unsigned* to, int n) {
    unsigned range = 200, sum = 1;
    for (int i = 0; i < n; i++) {
        unsigned product = range * (p[i] & 255), is = product < q[i], size = is ? (range << 8 | 255) - product : product + 256;
        range = (size >> 8 | 128) - 1;
        sum = is ? sum - product : sum;
        to[i & 3] += is ? p[i + 1] : q[i + 1];
    }
    return range + sum;
}
#ifdef __x86_64__
#include <immintrin.h>
typedef unsigned char u8x32 __attribute__((vector_size(32)));
static const u8x16 order = {0, 128, 1, 128, 2, 128, 3, 128, 15, 14, 13, 12, 11, 10, 9, 8};
__attribute__((target("avx2,lzcnt,bmi"))) APART void wide(unsigned char* p) {
    u8x16 local = {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 0};
    u8x32 a = (u8x32)_mm256_broadcastsi128_si256((__m128i)order), b = (u8x32)_mm256_broadcastsi128_si256((__m128i)local);
    __m256i v = _mm256_loadu_si256((__m256i*)p);
    _mm256_storeu_si256((__m256i*)p, _mm256_shuffle_epi8(v, (__m256i)(a | (u8x32)_mm256_set1_epi8(4))));
    _mm256_storeu_si256((__m256i*)(p + 32), (__m256i)(a ^ b));
    _mm_storeu_si128((__m128i*)(p + 64), _mm_or_si128(_mm_cvtsi32_si128(-2), _mm_slli_si128(_mm_cvtsi64_si128(-3), 8)));
    _mm_storeu_si128((__m128i*)(p + 80), _mm_xor_si128(_mm_castps_si128(_mm_set_ss(-1.0f)), _mm_castpd_si128(_mm_set_sd(2.0))));
}
__attribute__((target("avx2,lzcnt,bmi"))) APART int counted(unsigned x, unsigned y) {
    unsigned v = x + 65536, w = x - y;
    return (v ? __builtin_clz(v) : 32) + 100 * (w ? __builtin_clz(w) : 32);
}
static int isWideRight(void) {
    unsigned char p[96];
    for (int i = 0; i < 96; i++) p[i] = 100 + i;
    if (!__builtin_cpu_supports("avx2")) return 1;
    wide(p);
    for (int i = 0; i < 32; i++) {
        int from = order[i & 15] | 4;
        if (p[i] != (from & 128 ? 0 : 100 + (i & 16) + from) || p[32 + i] != (order[i & 15] ^ (i + 1 & 15))) return 0;
    }
    unsigned long* q = (unsigned long*)(p + 64);
    if (q[0] != 0xfffffffeUL || q[1] != -3UL || q[2] != 0x40000000bf800000UL || q[3] != 0) return 0;
    return counted(-65536, -65536) == 3232 && counted(0, -1) == 3115 && counted(-65535, 0) == 31;
}
#else
static int isWideRight(void) { return 1; }
#endif
int main(void) {
    if (joined(0)[0] != 0x0123000089ab0000UL || joined(0)[1] != 0x0f000f0000000000UL) return 1;
    if (joined(1)[0] != 0xffff4567ffffcdefUL || joined(1)[1] != 0xff0fff0fffffffffUL) return 2;
    if (joined(2)[0] != 0xfedc45677654cdefUL || joined(2)[1] != 0xf00ff00fffffffffUL) return 3;
    if (ofSum(-256) != 32 || ofSum(-255) != 31 || ofSum(0) != 23) return 4;
    if (ofDifference(5, 5) != 32 || ofDifference(5, 4) != 31 || ofDifference(4, 5) != 0) return 5;
    if (ofLongSum(-0x100000000UL) != 64 || ofLongSum(0) != 32 || ofLongSum(0x100000000UL) != 33) return 6;
    if (notOfIt(-255) != 32 || notOfIt(-256) != 27 || nearMiss(-255) != 32 || nearMiss(-256) != 7) return 7;
    unsigned p[65], q[65], to[4] = {0}, seed = 1;
    for (int i = 0; i < 65; i++) p[i] = (seed = seed * 1664525 + 1013904223) >> 8, q[i] = seed >> 16;
    unsigned found = chosen(p, q, to, 64);
    if (found != 4294434571u || (to[0] ^ to[1] * 3 ^ to[2] * 5 ^ to[3] * 7) != 159755354u) return 8;
    return isWideRight() ? 0 : 9;
}
