#define _GNU_SOURCE
#include "repeat.h"
#include <fenv.h>
#include <math.h>

volatile float zero; volatile double huge = 1e300, negative = -4;
NOINLINE static float out_of_loop(const float *a, float by, int n) { float sum = 0; for (int i = 0; i < n; i++) if (a[i] > 5) sum += 1 / by; else sum += a[i]; return sum; }
NOINLINE static int chosen(int c, double x) { return c ? (int)x : 0; }
NOINLINE static void by_element(float *to, const float *a, const float *b, int n) { for (int i = 0; i < n; i++) to[i] = b[i] != 0 ? a[i] / b[i] : 0; }
NOINLINE static double root(double x) { return x >= 0 ? sqrt(x) : -1; }
NOINLINE static double in_two_cases(double x, int which) { switch (which) { case 0: return x * x; case 1: return x * x + 1; default: return 0; } }

static u64 guarded(void) {
  float a[64] = { 1, 2, 3 }, b[64] = { 1, 0, 3 }, c[64];
  by_element(c, a, b, 64);
  return out_of_loop(a, zero, 64) + chosen(0, huge) + c[0] + c[1] + c[2] + root(negative) + in_two_cases(huge, 2);
}

int main(void) {
#ifdef __GLIBC__
  feenableexcept(FE_DIVBYZERO | FE_INVALID | FE_OVERFLOW);
#endif
  REPEAT(guarded);
#ifdef __GLIBC__
  fedisableexcept(FE_ALL_EXCEPT);
#endif
}
