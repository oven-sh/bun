// _Float32 and its like. GCC has built this one.
#define __STDC_WANT_IEC_60559_TYPES_EXT__
#include <fenv.h>
#include <float.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#define NOINLINE __attribute__((noinline))
#define IS(value, type) _Generic(value, type: 1, default: 0)
#define CHECK(holds) ((holds) || printf("line %d\n", __LINE__))

_Static_assert(IS(1.f32, _Float32) && IS(1.F64, _Float64) && IS(1.f32x, _Float32x) && !IS(1.f32, float) && !IS(1., _Float64), "");
_Static_assert(IS(1.f32 + 1.f, _Float32) && IS(1.f64 + 1., _Float64) && IS(1.f32x + 1., double) && IS(1.f32x + 1.f64, _Float64), "");
_Static_assert(IS(1.f32 * 1., double) && IS(1.f * 1.f32x, _Float32x) && IS(1 + 1.f32, _Float32), "");
_Static_assert(IS(1.L - 1.f64, long double) == LDBL_MANT_DIG > 53, "");
_Static_assert(IS(1.f32 + 1.fi, _Complex _Float32) && IS(__builtin_sqrtf32(4), _Float32) && IS(__builtin_fabsf64(4), _Float64), "");
_Static_assert(FLT32_MANT_DIG == 24 && FLT64_MANT_DIG == 53 && FLT32X_MANT_DIG == 53 && IS(FLT32_MAX, _Float32), "");
_Static_assert(!__builtin_types_compatible_p(_Float32 *, float *) && sizeof(_Float32x) == 8, "");

NOINLINE static double not_promoted(int count, ...) {
  va_list list;
  double sum = 0;
  va_start(list, count);
  while (count--) sum = sum * 10 + va_arg(list, _Float32), sum = sum * 10 + va_arg(list, double);
  va_end(list);
  return sum;
}
NOINLINE static _Float64 old(a, b) _Float32 a; float b; { return a * 10 + b; }

#ifdef __linux__
typedef _Float128 quad;
typedef unsigned __int128 u128;
typedef float by_mode __attribute__((mode(TF)));
_Static_assert(sizeof(quad) == 16 && _Alignof(quad) == 16 && sizeof(by_mode) == 16 && FLT128_MANT_DIG == 113, "");
_Static_assert(IS(1.f128 + 1.L, quad) && IS(1.f64x + 1.L, long double) && IS(1.f64x + 1., _Float64x) && !IS(1.L, quad), "");
_Static_assert(__builtin_isinf(__builtin_inff128()) && !__builtin_isnan(1.f128) && !__builtin_isnormal(1e-4940f128), "");
_Static_assert(__builtin_fabsf128(-2.f128) == 2 && __builtin_copysignf128(3.f128, -0.f128) == -3, "");
_Static_assert(1.f128 / 3 > 0.33333333333333333333333333333333f128 && (int)2.9f128 == 2 && !(0.f128 / 1), "");

static uint64_t hash = 1;
static void mix(const void *bytes, int size) {
  for (int i = 0; i < size; i++) hash = (hash ^ ((const uint8_t *)bytes)[i]) * 1099511628211u;
}
#define MIX(value)                                              \
  do {                                                          \
    __typeof__(value) it = (value);                             \
    mix(it != it ? "" : (void *)&it, it != it ? 1 : sizeof it); \
  } while (0)
#define HASH_IS(wanted) (hash == wanted##u || printf("line %d: %llx\n", __LINE__, (unsigned long long)hash), hash = 1)

#define VALUES(X)                                                                                                       \
  X(0.f128) X(-0.f128) X(1.f128) X(-3.f128) X(0.1f128) X(0x1.ffffffffffffffffffffffffffffp0f128) X(FLT128_MAX)          \
  X(FLT128_MIN) X(FLT128_TRUE_MIN) X(0x1.00000000000008p0f128) X(0x1.00000000000008000001p0f128) X(0x1.000001p-127f128) \
  X(0x1.0000000000000001p0f128) X(0x1.0000000000000003p0f128) X(0x1.ffffffffffffffff8p16383f128) X(65519.999f128)       \
  X(0x0.ffffffffffffffff8p-16382f128) X(0x1p-16446f128) X(__builtin_inff128()) X(__builtin_nanf128("")) X(1e30f128)
#define ONE(x)                                                                                                    \
  MIX(-(x)); MIX(!(x)); MIX((_Bool)(x)); MIX((float)(x)); MIX((double)(x)); MIX((_Float16)(x)); MIX((x) ? 1 : 2); \
  MIX(!!__builtin_isnan(x)); MIX(__builtin_isinf_sign(x)); MIX(!!__builtin_isnormal(x));                          \
  MIX(__builtin_fabsf128(x)); MIX(__builtin_fpclassify(0, 1, 2, 3, 4, x)); TWO(x, 7.25f128) TWO(1e-4000f128, x)
#define TWO(x, y)                                                                                 \
  MIX((x) + (y)); MIX((x) - (y)); MIX((x) * (y)); MIX((x) / (y)); MIX((x) < (y)); MIX((x) >= (y)); \
  MIX((x) == (y)); MIX((x) != (y)); MIX(__builtin_isunordered(x, y)); MIX(__builtin_islessgreater(x, y));
#define ELEMENT(x) x,
static volatile quad values[] = {VALUES(ELEMENT)};
enum { COUNT = sizeof values / sizeof *values };

NOINLINE static void known(void) { VALUES(ONE) }
NOINLINE static void one(quad x) { ONE(x) }
NOINLINE static void two(quad x, quad y) { TWO(x, y) MIX(__builtin_copysignf128(x, y)); MIX(!!__builtin_signbit(y)); }
NOINLINE static void integers(u128 n) {
  MIX((quad)n); MIX((quad)(__int128)n); MIX((quad)(uint64_t)n); MIX((quad)(int64_t)n); MIX((quad)(uint32_t)n);
  MIX((quad)(int32_t)n); MIX((quad)(int8_t)n); MIX((u128)(quad)(n >> 1)); MIX((__int128)-(quad)(n >> 2));
  MIX((uint64_t)((quad)(uint64_t)n + 0.75f128)); MIX((int64_t)((quad)(int64_t)n / 3)); MIX((uint32_t)(quad)(uint32_t)n);
  MIX((int32_t)((quad)(int32_t)n / 2)); MIX((uint8_t)(quad)(uint8_t)n); MIX((quad)(float)n); MIX((quad)(double)n);
}

struct alone { quad x; };
struct with_more { char c; quad x; };
NOINLINE static struct alone pass(int a, quad b, double c, struct alone d, struct with_more e, _Complex _Float128 f,
                                  quad g, quad h, quad i, quad j, quad k, float l, quad m, ...) {
  va_list list;
  va_start(list, m);
  quad n = va_arg(list, quad), o = va_arg(list, int), p = va_arg(list, struct alone).x;
  va_end(list);
  quad all[] = {a, b, c, d.x, e.c, e.x, __real__ f, __imag__ f, g, h, i, j, k, l, m, n, o, p}, sum = 0;
  for (int at = 0; at < 18; at++) sum = sum * 32 + all[at];
  return (struct alone){sum};
}
NOINLINE static quad in_registers(int count, ...) {
  va_list list;
  quad sum = 0;
  va_start(list, count);
  while (count--) sum = sum * 8 + va_arg(list, quad), sum += va_arg(list, double);
  va_end(list);
  return sum;
}
NOINLINE static _Complex _Float128 square(_Complex _Float128 z) { return z * z / 2 - 1; }

static void quadruple(void) {
  known();
  HASH_IS(0x7d701df408d161ea);
  for (int i = 0; i < COUNT; i++) one(values[i]);
  HASH_IS(0x7d701df408d161ea);
  for (int i = 0; i < COUNT * COUNT; i++) two(values[i / COUNT], values[i % COUNT]);
  HASH_IS(0xa9008dcfa3f707d1);
  for (u128 n = 1, i = 0; i < 200; i++) integers(n >> i % 128), integers(-n), n = n * 6364136223846793005u + 1442695040888963407u;
  HASH_IS(0x4fc233403ab6fb5a);
  struct alone sum = pass(1, 2, 3, (struct alone){4}, (struct with_more){5, 6}, 7 + 8.f128i, 9, 10, 11, 12, 13, 14, 15,
                          16.f128, 17, (struct alone){18});
  CHECK((u128)sum.x == ((u128)0x22190a << 64 | 0x63a12a5b1ae7c232u));
  CHECK(in_registers(3, 1.f128, 2., 3.f128, 4., 5.f128, 6.) == 259);
  CHECK(square(3 + 4.f128i) == -4.5f128 + 12.f128i);
  quad x = values[2];
  x++, x *= 3, x -= 0.5f, --x, x /= 2;
  _Atomic quad shared = x;
  shared += 1;
  volatile quad above_tie = 0x1.0100000000000000000000000001p0f128, none = __builtin_nanf128("");
  feclearexcept(FE_INVALID);
  CHECK(__builtin_isnan(none) && !fetestexcept(FE_INVALID) && (float)(__bf16)above_tie == 0x1.02p0f);
  CHECK(x == 2.25 && shared == 3.25 && __builtin_issignaling(__builtin_nansf128("")));
#ifdef __x86_64__
  _Static_assert(IS(1.q, __float128) && IS(1.f128, __float128) && IS(1.W, __float80) && IS(1.L, __float80), "");
  for (int i = 0; i < COUNT; i++) {
    volatile long double extended = values[i];
    MIX((quad)extended);
  }
  HASH_IS(0x222a0deffce4dbb3);
#define THERE_AND_BACK(x) MIX((quad)(long double)(x));
  VALUES(THERE_AND_BACK)
  HASH_IS(0x222a0deffce4dbb3);
  CHECK(__builtin_fabsq(-2.q) == 2 && __builtin_copysignq(__builtin_infq(), -1) < -FLT128_MAX);
#endif
}
#else
static void quadruple(void) {}
#endif

int main(void) {
  printf("%g %g\n", not_promoted(2, 1.f32, 2.f, 3.f32, 4.), (double)old(5.f32, 6.f));
  quadruple();
}
