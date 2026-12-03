#include "repeat.h"
#include <limits.h>
#include <math.h>
#include <stdint.h>
#include <string.h>

static volatile int64_t inputs[] = { 0, 1, -1, 7, -7, 255, 256, 65535, INT32_MAX, INT32_MIN, 0xffffffffll, 1ll << 40, INT64_MAX, INT64_MIN + 1 };
static volatile double reals[] = { 0.0, -0.0, 0.5, -1.5, 1e9, 4294967295.0, 9.3e18, 1.8e19, 1e-310, INFINITY, NAN };
#define EACH(x) for (unsigned i_##x = 0; i_##x < sizeof inputs / sizeof *inputs; i_##x++) for (int64_t x = inputs[i_##x], once_##x = 1; once_##x; once_##x = 0)
#define EACH_REAL(x) for (unsigned i_##x = 0; i_##x < sizeof reals / sizeof *reals; i_##x++) for (double x = reals[i_##x], once_##x = 1; once_##x; once_##x = 0)
static u64 bits(double d) { u64 u; memcpy(&u, &d, 8); return d != d ? 1 : u; }

static u64 conversions(void) {
  u64 h = 0;
  EACH(x) {
    h = mix(mix(mix(h, (int8_t)x), (uint8_t)x), mix((int16_t)x, (uint16_t)x));
    h = mix(mix(mix(h, (int32_t)x), (uint32_t)x), (_Bool)x);
    h = mix(mix(mix(h, bits(x)), bits((uint64_t)x)), mix(bits((float)x), bits((float)(uint64_t)x)));
    h = mix(h, bits((uint32_t)x));
  }
  EACH_REAL(d) {
    if (d >= 0 && d < 1.8446e19) h = mix(h, (uint64_t)d);
    if (fabs(d) < 9e18) h = mix(h, (int64_t)d);
    if (fabs(d) < 2e9) h = mix(mix(h, (int)d), (int)(float)d);
    h = mix(mix(h, bits((float)d)), bits(-d) + (_Bool)d + !d);
  }
  return h;
}

static u64 extended(void) {
  u64 h = 0;
  EACH(x) h = mix(mix(h, bits((long double)x / 3)), (uint64_t)((long double)(uint64_t)x / 2));
  EACH_REAL(x) EACH_REAL(y) h = mix(h, ((long double)x == y) | ((long double)x < y) << 1 | !((long double)x >= y) << 2);
  return h;
}

static u64 division(void) {
  u64 h = 0;
  EACH(x) {
    int32_t s = x; uint32_t u = x;
    h = mix(mix(mix(h, s / 3), s % 7), mix(s / -5, s / 16 + s % 16));
    h = mix(mix(mix(h, u / 3), u % 7), mix(u / 641, u / 16 + u % 16));
    h = mix(mix(mix(h, x / 10), x % 1000003), mix((uint64_t)x / 7, (uint64_t)x % 0x100000001ull));
    EACH(y) if (y) h = mix(mix(h, x / y + x % y), (uint64_t)x / y + (uint64_t)x % y);
  }
  return h;
}

NOINLINE static int masks(const int64_t *p) {
  int r = 0;
  if (*p & -16777216ll) r |= 1;
  if (*p & INT32_MIN) r |= 2;
  if (*p & 0xff00) r |= 4;
  if ((int32_t)*p & INT32_MIN) r |= 8;
  return r;
}
static u64 shifts_and_bits(void) {
  u64 h = 0;
  EACH(x) h = mix(h, masks(&x));
  EACH(x) for (int n = 1; n < 32; n += 5) {
    uint32_t u = x; uint64_t w = x;
    h = mix(mix(mix(h, u << n), u >> n), mix((int32_t)u >> n, u << n | u >> (32 - n)));
    h = mix(mix(mix(h, w << 2 * n), w >> 2 * n), mix(x >> 2 * n, w >> 13 | w << 51));
    h = mix(mix(h, __builtin_popcountll(w) + __builtin_parity(u) + __builtin_ffs(u) + __builtin_clrsb(u)), __builtin_bswap64(w) + __builtin_bswap32(u) + __builtin_bswap16(u));
    if (u) h = mix(h, __builtin_clz(u) * 64 + __builtin_ctz(u));
    if (w) h = mix(h, __builtin_clzll(w) * 64 + __builtin_ctzll(w));
  }
  return h;
}

static u64 comparisons(void) {
  u64 h = 0;
  EACH(x) EACH(y) h = mix(h, (x < y) | ((uint64_t)x < (uint64_t)y) << 1 | ((int)x <= (int)y) << 2 | ((unsigned)x > (unsigned)y) << 3 | (x == y) << 4 | ((short)x < (unsigned char)y) << 5 | (x && y) << 6 | (x || y) << 7 | (u64)(x < y ? x : y) << 8);
  EACH_REAL(x) EACH_REAL(y) h = mix(h, (x < y) | (x <= y) << 1 | (x == y) << 2 | (x != y) << 3 | !(x > y) << 4 | !(x >= y) << 5 | isunordered(x, y) << 6 | islessgreater(x, y) << 7 | ((float)x < (float)y) << 8 | !!signbit(x) << 10 | !!isinf(x) << 11 | !!isnormal(y) << 12);
  return h;
}

static u64 wide(void) {
  u64 h = 0;
  EACH(x) EACH(y) {
    __int128 p = (__int128)x * y; unsigned __int128 q = (unsigned __int128)(uint64_t)x * (uint64_t)y;
    h = mix(mix(mix(h, p), p >> 64), mix(q >> 61, (q << 7) >> 64));
    h = mix(mix(h, p < (__int128)q), mix(-p >> 70, ~q / 1000003 + p % 97));
    int32_t a; uint64_t b; int64_t c; uint8_t d;
    h = mix(h, __builtin_add_overflow(x, y, &a) | __builtin_sub_overflow(x, y, &b) << 1 | __builtin_mul_overflow(x, y, &c) << 2 | __builtin_add_overflow(x, y, &d) << 3);
    h = mix(mix(h, a + b), (u64)c + d + bits((double)p));
  }
  return h;
}

static char far;
static u64 addresses(void) {
  char near; volatile uintptr_t a = (uintptr_t)&far, b = (uintptr_t)&near;
  return mix(mix(a - ((uintptr_t)&far - 0x7fff0000), (uintptr_t)&far + 0x7fff0000 - a), (uintptr_t)&near + 0x100000000 - b);
}

static const long double folded[] = {
  1.0L / 3, 0.1L + 0.2L, 1e4000L * 1e-4000L, 0x1p-16445L, 0x1.8p-16446L, 0x1p-16382L / 3, 1e4932L + 1e4932L, 0.0L - 0.0L, -0.0L + -0.0L,
  18446744073709551615ull, -9223372036854775807ll - 1, 0, 3.64519953188247460253e-4951L, 18446744073709551617.0000000000000000000000001L,
};
static const double narrowed[] = { 0.1L, 1e400L, 0x1.fffffffffffff8p0L, 0x1p-1075L, 0x1.8p-1075L, 0x.8p1, 0x1.00000000000008000001p0, 4.9e-324, 1. };
static const float narrowest[] = { 0.1L, 0x1.000001p0L, 0x1.000003p0f, 16777217.0000000001f, 1e-46f, .5e1f };

int main(void) {
  for (int i = 0; i < sizeof folded / sizeof *folded; i++) printf("%.21Lg ", folded[i]);
  for (int i = 0; i < sizeof narrowed / sizeof *narrowed; i++) printf("%.17g ", narrowed[i]);
  for (int i = 0; i < sizeof narrowest / sizeof *narrowest; i++) printf("%.9g ", narrowest[i]);
  puts("");
  REPEAT(conversions); REPEAT(extended); REPEAT(division); REPEAT(shifts_and_bits); REPEAT(comparisons); REPEAT(wide); REPEAT(addresses);
  printf("%d %u %ld %.20Lg %a %d %d\n", 'a' + '\377', 017u + 0x1fu + 0b11u, -9223372036854775807L - 1, 0.1L, 0x1.8p1, (int)sizeof(1 ? 'a' : 1L), CHAR_BIT);
}
