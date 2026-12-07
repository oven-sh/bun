#include <fenv.h>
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
#pragma STDC FENV_ACCESS OFF
APART static unsigned long long whole(float x, double y, long double z) {
  fegetround();
  return (unsigned long long)x + (unsigned long long)y + (unsigned long long)z;
}
int main(void) {
  for (int turn = 0; turn < 30; turn++) {
    int all[] = { divides(one), calls(one), converts(many), wraps(one), says_so(one), has_been_told(one), raises(one * 12), raises(one / 2),
      says_so_in_a_macro(one), inlines(one), sets_the_register(one), checks(one), keeps_the_address(one), comes_from_a_macro(one), has_constants() };
    unsigned long long sums[] = { whole(large, large, large), whole(one, one, one) };
    if (turn % 29) continue;
    for (unsigned i = 0; i < sizeof all / sizeof *all; i++) printf("%d ", all[i]);
    printf("%llu %llu\n", sums[0], sums[1]);
  }
}
