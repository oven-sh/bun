#include "repeat.h"

NOINLINE static void ratios(double *to, const double *a, const double *b, int n) {
  for (int i = 0; i < n; i++) {
    double x = a[i], y = b[i];
    if (x > y) x = y / x + 1; else x = x / y;
    to[i] = x;
  }
}

static u64 guarded(void) {
  double a[64], b[64], c[64];
  for (int i = 0; i < 64; i++) a[i] = i & 1, b[i] = ~i & 1;
  ratios(c, a, b, 64);
  return c[0] + c[1] * 2 + c[63] * 4;
}

static void mask_exceptions(unsigned which) {
#ifdef __x86_64__
  __asm__ volatile("ldmxcsr %0" : : "m"(which));
#endif
}

int main(void) {
  mask_exceptions(0x1d00);
  REPEAT(guarded);
  mask_exceptions(0x1f80);
}
