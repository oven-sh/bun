// The optimizer takes it for granted that the sum does not overflow.
#include <limits.h>
#include <stdio.h>
#define WRAPS(name) static int name(int x) { return x < 0 ? 7 : (long long)(x + 1) < 0; }

__attribute__((optnone, noinline)) WRAPS(a)
__attribute__((optimize("O0"))) WRAPS(b)
__attribute__((optimize(0), noinline)) WRAPS(c)
__attribute__((optimize("wrapv"))) WRAPS(d)
__attribute__((optimize("-fwrapv", "O3"))) static int e(int x);
WRAPS(e)
#pragma GCC push_options
#pragma GCC optimize("O0")
WRAPS(f)
#pragma GCC pop_options
#pragma clang optimize off
WRAPS(g)
#pragma clang optimize on
#pragma optimize("", off)
WRAPS(h)
#pragma optimize("", on)
#define static
__attribute__((weak, optimize("wrapv"))) WRAPS(weak)
#undef static

static volatile int most = INT_MAX;
int main(void) {
  int sum = 0;
  for (int i = 0; i < 30; i++) sum += a(most) + b(most) + c(most) + d(most) + e(most) + f(most) + g(most) + h(most) + weak(most);
  printf("%d\n", sum);
}
