#include <fenv.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#define APART __attribute__((noinline))
#define DIFFERS(set, value) set(FE_UPWARD); double a = value; set(FE_DOWNWARD); double b = value; set(FE_TONEAREST); return a > b;

static volatile double one = 1;
static volatile float large = 1e19f;
static volatile unsigned long long many = 0xffffffffffffffee, sink;
static int (*volatile unknown)(int) = fesetround;

APART static double third(double x) { return x / 3; }
static void set(int mode) { fesetround(mode); }
APART static int divides(double x) { DIFFERS(fesetround, x / 3) }
APART static int calls(double x) { DIFFERS(fesetround, third(x)) }
APART static int converts(unsigned long long x) { DIFFERS(fesetround, (double)x) }
APART static int wraps(double x) { DIFFERS(set, x / 3) }
APART static int says_so(double x) {
#pragma STDC FENV_ACCESS ON
  DIFFERS(unknown, x / 3)
}
APART static int says_so_in_a_macro(double x) { _Pragma("STDC FENV_ACCESS ON") DIFFERS(unknown, x / 3) }
APART static int has_constants(void) { const double x = 1, y = 3; DIFFERS(fesetround, x / y) }
static inline __attribute__((always_inline)) double third_in(double x, int mode) {
#pragma STDC FENV_ACCESS ON
  unknown(mode);
  return x / 3;
}
APART static int inlines(double x) {
  double a = third_in(x, FE_UPWARD), b = third_in(x, FE_DOWNWARD);
  unknown(FE_TONEAREST);
  return a > b;
}
APART static void set_or_abort(int mode) { if (fesetround(mode)) abort(); }
APART static int checks(double x) { DIFFERS(set_or_abort, x / 3) }
APART static int keeps_the_address(double x) { int (*volatile own)(int) = fesetround; DIFFERS(own, x / 3) }
#define DEFINE(name) APART static int name(double x) { _Pragma("STDC FENV_ACCESS ON") DIFFERS(unknown, x / 3) }
DEFINE(comes_from_a_macro)
#ifdef __x86_64__
#include <xmmintrin.h>
#define SET(mode) _MM_SET_ROUNDING_MODE(mode == FE_UPWARD ? _MM_ROUND_UP : mode == FE_DOWNWARD ? _MM_ROUND_DOWN : _MM_ROUND_NEAREST)
#else
#define SET(mode) __asm__ volatile("msr FPCR, %0" : : "r"(mode == FE_UPWARD ? 1ull << 22 : mode == FE_DOWNWARD ? 2ull << 22 : 0))
#endif
APART static int sets_the_register(double x) { DIFFERS(SET, x / 3) }
#pragma GCC push_options
#pragma STDC FENV_ACCESS ON
#pragma GCC pop_options
APART static int has_been_told(double x) { DIFFERS(unknown, x / 3) }
APART static int raises(double x) {
  feclearexcept(FE_ALL_EXCEPT);
  sink = (unsigned long long)x;
  return fetestexcept(FE_INEXACT) != 0;
}
static inline __attribute__((always_inline)) double over(double x, double y) { return x / y; }
static inline __attribute__((always_inline)) int less(double x, double y) { return x < y; }
#define OF_CONSTANTS(name, value) APART static int name(void) { DIFFERS(unknown, value) }
OF_CONSTANTS(quotient, 1.0 / 3) OF_CONSTANTS(root, sqrt(2.0)) OF_CONSTANTS(from_integer, (double)9007199254740993ll) OF_CONSTANTS(to_float, (float)0.1)
OF_CONSTANTS(sign_of_zero, __builtin_copysign(1, 1.0 - 1.0)) OF_CONSTANTS(of_arguments, over(2, 3))
OF_CONSTANTS(from_128_bits, (double)((__int128)one << 100 | 1)) OF_CONSTANTS(length, sizeof(char[1 + (one / 3 * 3 > 1)]))
APART static int needs_constants(void) {
  static double third = 1.0 / 3; enum { three = (int)(10.0 / 3) }; char bytes[(int)(7.0 / 2)] = { 1 };
  switch (three) { case (int)(10.0 / 3): return sizeof bytes + (third > 0) + !!(char[]){ [(int)1.0] = 1 }[1]; }
  return 0;
}
#define RAISES(e) (feclearexcept(FE_ALL_EXCEPT), (void)(e), '0' + !!fetestexcept(FE_INVALID) + 2 * !!fetestexcept(FE_DIVBYZERO) + 4 * !!fetestexcept(FE_OVERFLOW))
APART static void exceptions(char *to, double none, float nothing, long double huge) {
  *to++ = RAISES(none < 1), *to++ = RAISES(!(none >= 1)), *to++ = RAISES(none == 1), *to++ = RAISES(__builtin_isless(none, 1.0)), *to++ = RAISES(nothing > nothing);
  *to++ = RAISES(sink = none < 1 ? 3 : 4), *to++ = RAISES(__builtin_isfinite(none)), *to++ = RAISES(less(none, 2)), *to++ = RAISES(__builtin_nan("") < 1);
  *to++ = RAISES(1.0 / 0.0), *to++ = RAISES(0.0 / 0.0), *to++ = RAISES(0x1p1000 * 0x1p1000), *to++ = RAISES((float)0x1p200), *to++ = RAISES(over(1, 0));
  *to++ = RAISES(sink = large), *to++ = RAISES(__builtin_signbit(huge)), *to++ = RAISES(sink ? 0 : (int)(1 / (one - 1)));
  *to++ = RAISES(sink = __builtin_constant_p(none < 1) + __builtin_constant_p((int)nothing)), *to = 0;
}
#pragma STDC FENV_ACCESS OFF
static int signs = !!__builtin_signbit(-1.0) + !!__builtin_signbit(-0.0f) + !!__builtin_signbit(-2.0L) + !!__builtin_signbit(2.0L);
APART static unsigned long long whole(float x, double y, long double z) {
  fegetround();
  return (unsigned long long)x + (unsigned long long)y + (unsigned long long)z;
}
int main(void) {
  for (int turn = 0; turn < 30; turn++) {
    int all[] = { divides(one), calls(one), converts(many), wraps(one), says_so(one), has_been_told(one), raises(one * 12), raises(one / 2),
      says_so_in_a_macro(one), inlines(one), sets_the_register(one), checks(one), keeps_the_address(one), comes_from_a_macro(one), has_constants(),
      quotient(), root(), from_integer(), to_float(), sign_of_zero(), of_arguments(), from_128_bits(), length(), needs_constants(), signs };
    char raised[32];
    exceptions(raised, __builtin_nan(""), __builtin_nanf(""), __LDBL_MAX__);
    unsigned long long sums[] = { whole(large, large, large), whole(one, one, one) };
    if (turn % 29) continue;
    for (unsigned i = 0; i < sizeof all / sizeof *all; i++) printf("%d ", all[i]);
    printf("%llu %llu %s\n", sums[0], sums[1], raised);
  }
}
