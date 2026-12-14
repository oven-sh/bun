// The order of evaluation depends neither on what is inlined nor on the registers that there are.
#include <stdio.h>
#include <string.h>
#define APART __attribute__((noinline))
#define WITHIN static inline __attribute__((always_inline))
typedef int v8 __attribute__((vector_size(32)));
typedef int v16 __attribute__((vector_size(64)));
struct small { int a, b; }; struct large { int a[20]; };
int g, slot, order, *gp; _Bool flag; double d, dslot; v8 a8, b8; v16 a16, b16; struct small s1, s2, so; struct large l1, l2, lo;
static void reset(void) { g = 1; flag = 1; d = 1; order = 0; a8 = (v8){1}; a16 = (v16){1}; s1.a = s2.a = l1.a[0] = l2.a[0] = 1; }
static void change(void) { g += 10; flag = 0; d += 10; a8 += 10; a16 += 10; s1.a += 10; s2.a += 10; l1.a[0] += 10; l2.a[0] += 10; if (gp) *gp += 10; }
APART int *t(void) { order = order * 10 + 1; change(); return &slot; }
APART double *td(void) { change(); return &dslot; }
APART v8 *t8(void) { order = order * 10 + 1; change(); return &b8; }
APART v16 *t16(void) { order = order * 10 + 1; change(); return &b16; }
APART struct small *ts(void) { order = order * 10 + 1; change(); return &so; }
APART struct large *tl(void) { order = order * 10 + 1; change(); return &lo; }
APART int f(void) { order = order * 10 + 2; change(); return 3; }
APART v8 f8(void) { order = order * 10 + 2; return a8; }
APART v8 *p8(void) { order = order * 10 + 2; return &a8; }
WITHIN int zero(void) { return 0; }
WITHIN int one(void) { return 1; }
WITHIN double oned(void) { return 1; }
WITHIN int noisy(void) { order = order * 10 + 3; return 0; }
WITHIN int four(void) { return 4; }
APART int w8(v8 a, int b) { return a[0] * 100 + b; }
APART int w16(v16 a, int b) { return a[0] * 100 + b; }
WITHIN int i8(v8 a, int b) { return a[0] * 100 + b; }
WITHIN int i16(v16 a, int b) { return a[0] * 100 + b; }
APART int u8(v8 a) { return a[0]; }
WITHIN int j8(v8 a) { return a[0]; }
APART int ws(struct small a, int b) { return a.a * 100 + b; }
APART int wl(struct large a, int b) { return a.a[0] * 100 + b; }
APART int two(int a, int b) { return a * 100 + b; }
#ifdef __linux__
#define GCC_OR_CLANG(a, b) a
#else
#define GCC_OR_CLANG(a, b) b
#endif

// The result ahead of three digits for the order of the calls, where it is to be found, and the expression.
#define ALL(X) \
  X(0, 1001, slot, *t() = zero() + g) \
  X(1, 1001, slot, *t() = g + zero()) \
  X(2, 1001, slot, *t() = g * one()) \
  X(3, 3021, slot, *t() = zero() + f()) \
  X(4, 3021, slot, *t() = f() + zero()) \
  X(5, 1001, slot, *t() = one() && flag) \
  X(6, 1001, slot, *t() = zero() || flag) \
  X(7, 1001, slot, *t() = zero() ? 7 : g) \
  X(8, 1001, slot, *t() = one() ? g : 7) \
  X(9, 1000, dslot, *td() = d * oned()) \
  X(10, 1001, slot, *t() = zero() + x) \
  X(11, 1001, slot, *t() = x - zero()) \
  X(12, 1001, slot, *t() = one() ? x : 5) \
  X(13, 11013, so.a, *ts() = noisy() ? s1 : s2) \
  X(14, 11013, lo.a[0], *tl() = noisy() ? l1 : l2) \
  X(15, 103032, slot, slot = ws(noisy() ? s1 : s2, f())) \
  X(16, 103032, slot, slot = wl(noisy() ? l1 : l2, f())) \
  X(17, 1001, slot, *t() = g << zero()) \
  X(18, 1031, slot, *t() = g | noisy()) \
  X(19, 1031, slot, *t() = noisy() | g) \
  X(20, GCC_OR_CLANG(11001, 1001), b8[0], *t8() = a8) \
  X(21, 2001, b8[0], *t8() = a8 + 1) \
  X(22, GCC_OR_CLANG(11012, 1021), b8[0], *t8() = f8()) \
  X(23, GCC_OR_CLANG(11021, 1021), b8[0], *t8() = *p8()) \
  X(24, GCC_OR_CLANG(11001, 1001), b8[0], *t8() += a8) \
  X(25, GCC_OR_CLANG(11001, 1001), b16[0], *t16() = a16) \
  X(26, GCC_OR_CLANG(11001, 1001), b16[0], *t16() += a16) \
  X(27, 103002, slot, slot = w8(a8, f())) \
  X(28, 103002, slot, slot = w16(a16, f())) \
  X(29, 103002, slot, slot = i8(a8, f())) \
  X(30, 103002, slot, slot = i16(a16, f())) \
  X(31, 1001, slot, *t() = u8(a8)) \
  X(32, 1001, slot, *t() = j8(a8)) \
  X(33, 103022, slot, slot = w8(*p8(), f())) \
  X(34, -1998, slot, slot = (a8 - f())[0]) \
  X(35, -1978, slot, slot = (*p8() - f())[0]) \
  X(36, -1998, slot, slot = ((b8 = a8) - f())[0]) \
  X(37, 1021, b8[0], *t8() = (f(), v)) \
  X(38, GCC_OR_CLANG(21021, 11021), b8[0], *t8() = (f(), a8)) \
  X(39, 403002, slot, slot = two(g ? four() : x, f())) \
  X(40, 4001, slot, *t() = ({ four(); })) \
  X(41, 3021, slot, *t() = ({ f(); })) \
  X(42, 1001, slot, *t() = (long long)(zero() + (long long)g)) \
  X(43, 1001, slot, *t() = -(zero() - g)) \
  X(44, 103002, slot, slot = two(*(int *)memcpy(&slot, &g, four()), f())) \
  X(45, 1001, slot, *t() = *(int *)memcpy(&dslot, &g, four())) \
  X(46, 1001, b8[0], *t8() = one() ? a8 : b8) \
  X(47, 1031, b8[0], *t8() = noisy() ? b8 : a8) \
  X(48, -7998, slot, slot = (f() - a8)[0]) \
  X(49, -1998, slot, slot = (a16 - f())[0]) \
  X(50, GCC_OR_CLANG(11031, 1031), slot, *t() = (noisy(), g)) \
  X(51, 3321, slot, *t() = (noisy(), 0 + f())) \
  X(52, GCC_OR_CLANG(3012, 3021), slot, *t() = 0 + f()) \
  X(53, GCC_OR_CLANG(3012, 3021), slot, *t() = 1 ? f() : g) \
  X(54, GCC_OR_CLANG(11001, 1001), slot, *t() = sizeof(f()) ? g : 1)

#define DEFINE(n, value, result, ...) \
  APART int e##n(void) { int x = 1; v8 v = {1}; gp = &x; reset(); b8 = (v8){0}; b16 = (v16){0}; __VA_ARGS__; gp = 0; return (result) * 1000 + order; }
ALL(DEFINE)
#define ROW(n, value, result, ...) {e##n, value, #__VA_ARGS__},
static const struct { int (*run)(void), value; const char *text; } all[] = {ALL(ROW)};
int main(void) {
  int count = sizeof all / sizeof *all;
  for (int k = 0; k < count; k++)
    for (int turn = 0; turn < 40; turn++) {
      int value = all[k].run();
      if (value == all[k].value) continue;
      printf("%s: %d\n", all[k].text, value);
      break;
    }
  printf("%d\n", count);
}
