#include <float.h>
#include <stdbit.h>
#include <stdckdint.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#define NOINLINE __attribute__((noinline))
typedef unsigned __int128 u128;
typedef __int128 i128;
typedef int intx4 __attribute__((vector_size(16)));
typedef float floatx4 __attribute__((vector_size(16)));
typedef signed char charx8 __attribute__((vector_size(8)));

static uint64_t hash;
static void mix(u128 value) { hash = ((hash ^ (uint64_t)value) * 0x100000001b3 ^ (uint64_t)(value >> 64)) * 0x100000001b3; }
static void print(const char *what) { printf("%s %016llx\n", what, (unsigned long long)hash), hash = 0; }
#define MIX_BYTES(value)                                           \
  do {                                                             \
    __auto_type all = (value);                                     \
    for (unsigned i = 0; i < sizeof all; i++) mix(((uint8_t *)&all)[i]); \
  } while (0)

#define BITS(T, x)                                                                                            \
  mix(__builtin_clzg((T)x, 200)), mix(__builtin_ctzg((T)x, -1)), mix(__builtin_popcountg((T)x)),               \
      mix(__builtin_stdc_leading_ones((T)x)), mix(__builtin_stdc_trailing_ones((T)x)),                         \
      mix(__builtin_stdc_first_leading_one((T)x)), mix(__builtin_stdc_first_trailing_zero((T)x)),              \
      mix(__builtin_stdc_count_zeros((T)x)), mix(__builtin_stdc_has_single_bit((T)x)),                         \
      mix(__builtin_stdc_bit_width((T)x)), mix(__builtin_stdc_bit_floor((T)x)), mix(__builtin_stdc_bit_ceil((T)((T)x / 2)))
NOINLINE static void bits(u128 x, unsigned by) {
  BITS(uint8_t, x), BITS(uint16_t, x), BITS(uint32_t, x), BITS(uint64_t, x), BITS(u128, x);
  mix(__builtin_rotateleft8(x, by)), mix(__builtin_rotateright16(x, by)), mix(__builtin_rotateleft32(x, by));
  mix(__builtin_rotateright32(x, by)), mix(__builtin_rotateleft64(x, by)), mix(__builtin_rotateright64(x, by));
  mix(__builtin_bitreverse8(x)), mix(__builtin_bitreverse16(x)), mix(__builtin_bitreverse32(x)), mix(__builtin_bitreverse64(x));
  mix(stdc_leading_zeros_us(x)), mix(stdc_bit_width((unsigned char)x));
  uint32_t low = x;
  uint64_t high = x >> 64;
  by = by % 31 + 1;
  mix(low << by | low >> (32 - by)), mix(low >> by | low << (-by & 31)), mix(high >> (64 - by) | high << by), mix(low << by | low >> (31 - by));
}

#define OVERFLOW(R, A, B)                                                       \
  do {                                                                          \
    R r;                                                                        \
    mix(__builtin_add_overflow((A)x, (B)y, &r)), mix(r);                        \
    mix(__builtin_sub_overflow((A)x, (B)y, &r)), mix(r);                        \
    mix(__builtin_mul_overflow((A)x, (B)y, &r)), mix(r);                        \
  } while (0)
NOINLINE static void overflow(u128 x, u128 y) {
  OVERFLOW(i128, i128, i128);
  OVERFLOW(u128, u128, u128);
  OVERFLOW(i128, u128, int64_t);
  OVERFLOW(u128, i128, int8_t);
  OVERFLOW(int64_t, i128, uint64_t);
  OVERFLOW(uint8_t, int32_t, u128);
  OVERFLOW(i128, uint64_t, uint64_t);
  int i;
  unsigned u, carry;
  long long ll;
  unsigned long long ull, wide_carry;
  mix(__builtin_sadd_overflow(x, y, &i)), mix(i), mix(__builtin_usub_overflow(x, y, &u)), mix(u);
  mix(__builtin_smulll_overflow(x, y, &ll)), mix(ll), mix(__builtin_umulll_overflow(x, y, &ull)), mix(ull);
  mix(__builtin_addc(x, y, x >> 40 & 1, &carry)), mix(carry), mix(__builtin_subc(x, y, y >> 40 & 1, &carry)), mix(carry);
  mix(__builtin_addcll(x, ~x, y & 1, &wide_carry)), mix(wide_carry), mix(__builtin_subcll(x, x, y & 1, &wide_carry)), mix(wide_carry);
  mix(ckd_add(&i, (uint32_t)x, (int8_t)y)), mix(i), mix(ckd_mul(&ll, (int32_t)x, (uint64_t)y)), mix(ll);
}

NOINLINE static void classes(float f, double d, long double l) {
  mix(__builtin_fpclassify(0, 1, 2, 3, 4, f)), mix(__builtin_fpclassify(0, 1, 2, 3, 4, d)), mix(__builtin_fpclassify(0, 1, 2, 3, 4, l));
  mix(__builtin_issignaling(f)), mix(__builtin_issignaling(d)), mix(__builtin_issignaling(l));
  mix(__builtin_issubnormal(f)), mix(__builtin_iszero(d));
  for (int i = 0; i < 1; i++) mix(__builtin_isfpclass(f, 0x003)), mix(__builtin_isfpclass(f, 0x0f0)), mix(__builtin_isfpclass(d, 0x30d));
}

NOINLINE static void elements(intx4 a, intx4 b, floatx4 f, floatx4 g, charx8 c, charx8 d) {
  MIX_BYTES(__builtin_elementwise_max(a, b));
  MIX_BYTES(__builtin_elementwise_min(c, d));
  MIX_BYTES(__builtin_elementwise_abs(a));
  MIX_BYTES(__builtin_elementwise_abs(f));
  MIX_BYTES(__builtin_elementwise_add_sat(a, b));
  MIX_BYTES(__builtin_elementwise_sub_sat(c, d));
  MIX_BYTES(__builtin_elementwise_sub_sat((unsigned)a[0], (unsigned)b[0]));
  MIX_BYTES(__builtin_elementwise_popcount(c));
  MIX_BYTES(__builtin_elementwise_bitreverse(a));
  MIX_BYTES(__builtin_elementwise_fshl(a, b, a));
  MIX_BYTES(__builtin_elementwise_fshr(c, d, d));
  MIX_BYTES(__builtin_elementwise_floor(f));
  MIX_BYTES(__builtin_elementwise_ceil(g));
  MIX_BYTES(__builtin_elementwise_trunc(f));
  MIX_BYTES(__builtin_elementwise_rint(f));
  MIX_BYTES(__builtin_elementwise_round(f));
  MIX_BYTES(__builtin_elementwise_sqrt(f * f));
  MIX_BYTES(__builtin_elementwise_fma(f, g, f));
  MIX_BYTES(__builtin_elementwise_copysign(f, g));
  MIX_BYTES(__builtin_elementwise_maximum(f, g));
  MIX_BYTES(__builtin_elementwise_minimum(f * 0, g * 0));
  MIX_BYTES(__builtin_reduce_add(a >> 4));
  MIX_BYTES(__builtin_reduce_xor(c));
  MIX_BYTES(__builtin_reduce_max(d));
  MIX_BYTES(__builtin_reduce_min(f));
}

enum {
  leading = __builtin_clzg((unsigned char)1),
  rotated = __builtin_rotateleft8(0x81, 1),
  reversed = __builtin_bitreverse16(1),
  width = __builtin_stdc_bit_width(1000u),
  lanes = __builtin_vectorelements(charx8),
};
static float nans[] = {__builtin_nanf(""), __builtin_nanf("0x123"), __builtin_nansf(""), __builtin_nansf("7")};
static double more_nans[] = {__builtin_nan("0777"), __builtin_nans("")};
static double folded = __builtin_sqrt(6.25) + __builtin_floor(-0.5) + __builtin_copysign(1, -2.0);
static double with_payload[] = {__builtin_nanf("0x7fc00000"), __builtin_nanf("1")};
static uint32_t one = __builtin_bit_cast(uint32_t, 1.0f);
struct pair { short a, b; };

int main(void) {
  uint64_t state = 88172645463325252u;
  u128 some[40] = {0, 1, -1, (u128)1 << 127, ~((u128)1 << 127), (u128)1 << 64, UINT64_MAX, INT64_MAX, (i128)INT64_MIN, 128, 255, 256, 65536};
  for (int i = 13; i < 40; i++) {
    state ^= state << 13, state ^= state >> 7, state ^= state << 17;
    some[i] = (i128)((u128)state << 64 | state * 31) >> state % 128;
  }
  for (int i = 0; i < 40; i++) bits(some[i], i * 7);
  print("bits");
  for (int i = 0; i < 1600; i++) overflow(some[i / 40], some[i % 40]);
  print("overflow");
  for (int sign = 1; sign >= -1; sign -= 2) {
    classes(sign * 0.f, sign * 0., sign * 0.L);
    classes(sign * FLT_TRUE_MIN, sign * DBL_TRUE_MIN, sign * LDBL_TRUE_MIN);
    classes(sign * FLT_MIN, sign * DBL_MAX, sign * LDBL_MIN);
    classes(sign * __builtin_inff(), sign * __builtin_inf(), sign * __builtin_infl());
  }
  classes(nans[1], more_nans[0], __builtin_nanl("5"));
  classes(nans[2], more_nans[1], __builtin_nansl(""));
  print("classes");
  for (int i = 0; i < 36; i++) {
    intx4 a = __builtin_bit_cast(intx4, some[i]), b = __builtin_bit_cast(intx4, some[i + 4]);
    elements(a, b, __builtin_convertvector(a >> 22, floatx4) / 4, __builtin_convertvector(b >> 24, floatx4) / 8 + 0.0625f,
             __builtin_bit_cast(charx8, (uint64_t)some[i + 1]), __builtin_bit_cast(charx8, (uint64_t)some[i + 2]));
  }
  print("elements");

  printf("%d %d %d %d %d %x\n", leading, rotated, reversed, width, lanes, one);
  for (int i = 0; i < 4; i++) printf("%x ", __builtin_bit_cast(unsigned, nans[i]));
  for (int i = 0; i < 2; i++) printf("%llx ", __builtin_bit_cast(unsigned long long, more_nans[i]));
  struct pair halves = __builtin_bit_cast(struct pair, 0x10002);
  printf("\n%d %d %x\n", halves.a, halves.b, __builtin_bit_cast(unsigned, halves));
  volatile double x = 2.5;
  volatile int n = -3;
  printf("%g %g %g %g %g\n", __builtin_powi(x, n), __builtin_powif(x, 0), (double)__builtin_powil(x, 3), __builtin_cbrt(x * x * x), __builtin_hypotf(3, 4));
  printf("%g %g %g %lld %g\n", __builtin_exp2f(n), (double)__builtin_fmodl(x, 2), __builtin_remainder(x, 2), __builtin_llround(x), (double)__builtin_sqrtf16(6.25f16));
  int exponent;
  float fraction = __builtin_frexpf(x, &exponent);
  printf("%g %d %g %d\n", fraction, exponent, __builtin_ldexpf(x, 2), FLT_ROUNDS);
  char *aligned = __builtin_alloca_with_align(n + 10, 1024);
  printf("%d %d %d %d\n", (int)((uintptr_t)aligned % 128), (int)(__builtin_align_up(aligned + 1, 32) - aligned), __builtin_align_down(77, 8), __builtin_is_aligned(aligned + 8, 16));
  int calls = 0;
  __builtin_assume(n < 0);
  printf("%d %d %ld %s %d\n", __builtin_clzg((unsigned short)++calls), __builtin_addressof(calls) == &calls, __builtin_expect_with_probability(n, 1, 0.9), __builtin_FUNCTION(), __builtin_LINE());
  const char *volatile payload = "";
  printf("%d %g %d\n", calls, folded, __builtin_isnan(__builtin_nanf(payload) + with_payload[0] + with_payload[1]));
}
