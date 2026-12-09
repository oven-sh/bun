#include <stdarg.h>
#include <stdio.h>
#include <tgmath.h>

#define NOINLINE __attribute__((noinline))
#define INF __builtin_inf()
_Static_assert((int)fabs(-2.0) + (int)floor(2.5) + (int)sqrt(4.0) == 6, "");
_Static_assert(sizeof fmax(1, fmax(2, fmax(3, fmax(4, pow(5, 6))))) == 8 && _Generic(ldexp(1, (_Float32x)2), double: 1), "");
#define SHOW(z) show(#z, __real__(z), __imag__(z))
#define TYPE(z) \
  _Generic((z), _Complex float: "cf", _Complex double: "cd", _Complex long double: "cl", _Complex int: "ci", \
    _Complex short: "cs", _Complex unsigned long long: "cu", float: "f", double: "d", long double: "l", default: "?")

static void show(const char *what, double real, double imaginary) {
  printf("%s %g %g\n", what, real != real ? 777 : real, imaginary != imaginary ? 777 : imaginary);
}

static _Complex double folded = (1.0 + 2.0i) * (3 - 4.0i) / (0.5 + 0.5i) - 1;
static _Complex long double longest = 1.1L + 2.0Li * 0.1L;
static _Complex float from_integer = 3, pair = {1, 2};
static const _Complex int whole = (7 + 4i) / (1 + 2i);
static struct { char c; _Complex short s; _Complex double d[2]; } record = {1, 2 + 3i, {4, 5.0i}};
static double real_only = 6 + 7.0i;
static int compared[1.5L > 1.25L && (int)2.9L == 2 ? 2 : -1];

NOINLINE static _Complex float floats(int a, _Complex float b, double c, _Complex float d) { return b * d + a + c; }
NOINLINE static _Complex double doubles(_Complex double a, _Complex double b, _Complex double c, _Complex double d,
                                        _Complex double e) { return a + b * 2 + c * 3 + d * 4 + e / a; }
NOINLINE static _Complex long double longs(_Complex long double a, char b, _Complex long double c) { return a / c - b; }
NOINLINE static _Complex int integers(_Complex char a, _Complex short b, _Complex int c, _Complex long long d) {
  return a * b + c - d;
}
NOINLINE static _Complex _Float16 halves(_Complex _Float16 a, _Complex _Float16 b) { return a * b + ~a; }
NOINLINE static _Complex double sum(int n, ...) {
  va_list list;
  va_start(list, n);
  _Complex double all = 0;
  while (n--) all += va_arg(list, _Complex float), all += va_arg(list, _Complex double), all += va_arg(list, _Complex long double);
  va_end(list);
  return all;
}
NOINLINE static int escapes_after(_Complex double c) {
  _Complex double z = 0;
  int i = 0;
  for (; i < 300 && __real__ z * __real__ z + __imag__ z * __imag__ z < 4; i++) z = z * z + c;
  return i;
}

#define SPECIAL(T)                                                                                      \
  NOINLINE static void special_##T(void) {                                                              \
    static volatile double of[] = {0, -0.0, 1, -2.5, INF, -INF, __builtin_nan("")};                       \
    unsigned hash = 0;                                                                                  \
    for (int i = 0; i < 7 * 7 * 7 * 7; i++) {                                                           \
      __typeof__((T)0 + 0.fi) a = __builtin_complex((T)of[i % 7], (T)of[i / 7 % 7]);                                   \
      __typeof__(a) b = __builtin_complex((T)of[i / 49 % 7], (T)of[i / 343]);                                \
      __typeof__(a) all[] = {a * b, a / b, a * __real__ b, a / __real__ b, __real__ a - b, __real__ a / b}; \
      for (int k = 0; k < 12; k++) {                                                                    \
        T x = ((T *)all)[k];                                                                            \
        hash = hash * 31 + (x != x ? 1 : __builtin_isinf(x) ? 2 + (x < 0) : 4 + !!__builtin_signbit(x) + (int)(x * 64)); \
      }                                                                                                 \
      hash = hash * 31 + (a == b) + 2 * (a != __real__ b) + 4 * !a + 8 * (_Bool)b;                        \
    }                                                                                                   \
    printf(#T " %08x\n", hash);                                                                         \
  }
typedef long double longer;
SPECIAL(float)
SPECIAL(double)
SPECIAL(longer)

int main(void) {
  SHOW(folded), SHOW(longest), SHOW(from_integer), SHOW(pair), SHOW(whole), SHOW(record.s), SHOW(record.d[1]), SHOW(real_only);
  printf("%d %d %d %d %d\n", (int)sizeof record, (int)_Alignof(_Complex float), (int)sizeof(_Complex char),
         (int)sizeof compared, __builtin_constant_p(1.0i));
  printf("%s %s %s %s %s %s %s %s\n", TYPE(1.0fi), TYPE(1.0if + 1.0), TYPE(1.0Lj), TYPE(2i), TYPE(record.s * record.s),
         TYPE(2ulli), TYPE(__real__ 1.0fi), TYPE(1 ? 1.0f : 2i));

  SHOW(floats(1, 2 + 3.0fi, 4, 5 - 6.0fi));
  SHOW(doubles(1 + 1.0i, 2, 3.0i, 4 - 1.0i, 5 + 5.0i));
  SHOW(longs(4 + 2.0Li, 1, 1 - 1.0Li));
  SHOW(integers(1 + 2i, 3 + 4i, 5 + 6i, 7 + 8i));
  SHOW(halves(1 + 2i, 0.5f16 - 3i));
  SHOW(sum(5, 1.0fi, 2.0i, 3.0Li, 1 + 1.0fi, 2 + 2.0i, 3 + 3.0Li, 1.0fi, 2.0i, 3.0Li, 1.0fi, 2.0i, 3.0Li, 1.0fi, 2.0i, 3.0Li));

  int turns = 0;
  for (int y = -10; y <= 10; y++)
    for (int x = -20; x <= 10; x++) turns += escapes_after(x / 10.0 + y / 10.0 * 1.0i);
  printf("%d\n", turns);
  special_float(), special_double(), special_longer();

  volatile double huge = 0x1p1023, tiny = 0x1p-1060;
  SHOW((huge + huge * 1.0i) / (huge + huge * 1.0i));
  SHOW((tiny + tiny * 1.0i) / (tiny - tiny * 1.0i));
  SHOW((1 + 1.0i) / (1 + huge * 1.0i) * huge);

  _Complex double z = 1 + 2.0i, *p = &z, old = z++;
  __imag__ *p *= 3, __real__ record.d[0] = 9, *&__imag__ record.d[0] = 8;
  __int128 wide[2] = {3, 4}, *next = wide, got = __real__ *next++;
  printf("%d %d\n", (int)got, (int)(next - wide));
  SHOW(z), SHOW(old), SHOW(record.d[0]), SHOW(-z), SHOW(~z), SHOW(turns ? z : 5), SHOW(turns ? 5 : z), SHOW(({ z * 2; }));
  int n = 10;
  short shorts[] = {3};
  n *= 2.5 + 1.0i, shorts[0] += z, z /= 2, z -= 1.0i;
  printf("%d %d %d %d\n", n, shorts[0], (int)(__int128)z, 1.0i && z);
  _Atomic _Complex double shared = 1.0i;
  shared *= 2 + 1.0i;
  SHOW(old = shared);
  printf("%g %g %g\n", __builtin_creal(z), __builtin_cimagf(z), (double)__builtin_cimagl(__builtin_conjl(z)));

  printf("%s %s %s %s %g\n", TYPE(sqrt(1.0f)), TYPE(sqrt(1)), TYPE(pow(1.0f, 2)), TYPE(fma(1.0f, 1.0f, 1.0L)), fabs(-2.5f));
#ifndef _WIN32
  z = sqrt(CMPLX(-4, 0)) + fabs(3 + 4 * I) + conj(CMPLXF(1, 1)) + creal(2);
  if (z != 8 + I || TYPE(exp(I))[1] != 'f' || TYPE(pow(I, 2))[1] != 'd' || cimagl(csqrtl(-9)) != 3) puts("library");
#endif
}
