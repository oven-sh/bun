#include "repeat.h"
#include <float.h>
#include <math.h>
#include <stdarg.h>
#include <stdint.h>
#include <string.h>

static volatile int64_t inputs[] = { 0, 1, -1, 7, INT32_MAX, INT32_MIN, 0xffffffffll, INT64_MAX, INT64_MIN + 1 };
static volatile double reals[] = { 0.0, -0.0, 0.5, -1.5, 9.3e18, 1.8e19, 1e-310, INFINITY, NAN };
#define EACH(x) for (unsigned i_##x = 0; i_##x < sizeof inputs / sizeof *inputs; i_##x++) for (int64_t x = inputs[i_##x], once_##x = 1; once_##x; once_##x = 0)
#define EACH_REAL(x) for (unsigned i_##x = 0; i_##x < sizeof reals / sizeof *reals; i_##x++) for (double x = reals[i_##x], once_##x = 1; once_##x; once_##x = 0)
static u64 bits(double d) { u64 u; memcpy(&u, &d, 8); return d != d ? 1 : u; }

static u64 extended(void) {
  u64 h = 0;
  EACH(x) h = mix(mix(h, bits((long double)x / 3)), (uint64_t)((long double)(uint64_t)x / 2));
  EACH_REAL(x) EACH_REAL(y) h = mix(h, ((long double)x == y) | ((long double)x < y) << 1 | !((long double)x >= y) << 2);
  return h;
}

static u64 from_and_to_128_bits(void) {
  u64 h = 0;
  EACH(x) {
    __int128 wide = (__int128)x * 0x100000001 + 1, back = (long double)wide;
    h = mix(mix(h, back), back >> 64);
  }
  return h;
}

struct pair { long double a, b; };
NOINLINE static struct pair swapped(struct pair p, float f, long double c) { return (struct pair){ -p.b + f, fabsl(p.a) * c }; }
NOINLINE static long double many(int i, long double a, long double b, long double c, long double d, long double e, long double f, long double g, long double h, int j, long double k) {
  return a - b + c - d + e - f + g - h + k * (i + j);
}
static u64 passed(void) {
  struct pair p = swapped((struct pair){ -1.5L, 2.25L }, 0.5f, 3);
  return mix(mix(bits(p.a), bits(p.b)), bits(many(1, 1, 2, 4, 8, 16, 32, 64, 128, 2, 0.5L)));
}
static void print(const char *format, ...) { va_list list; va_start(list, format); vprintf(format, list); va_end(list); }

static const long double folded[] = {
  1.0L / 3, 0.1L + 0.2L, __builtin_fabsl(1e4000L * 1e-4000L), 0x1p-16445L, 0x1.8p-16446L, 0x1p-16382L / 3, 1e4932L + 1e4932L, 0.0L - 0.0L, -0.0L + -0.0L,
  18446744073709551615ull, -9223372036854775807ll - 1, 0, 3.64519953188247460253e-4951L, 18446744073709551617.0000000000000000000000001L,
};

int main(void) {
  for (int i = 0; i < sizeof folded / sizeof *folded; i++) printf("%.21Lg ", folded[i]);
  printf("\n%d %d %d %.21Lg %.21Lg %.21Lg\n", (int)sizeof(long double), LDBL_MANT_DIG, LDBL_DIG, LDBL_EPSILON, LDBL_MIN, LDBL_MAX);
  REPEAT(extended); REPEAT(from_and_to_128_bits); REPEAT(passed);
  for (int i = 0; i < 300; i++) print(i < 299 ? "" : "%d %.20Lg %g %.20Lg %s\n", i, 0.1L, 2.5, sqrtl(i), "end");
}
