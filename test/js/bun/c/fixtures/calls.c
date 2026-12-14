#include "repeat.h"
#include <stdarg.h>
#include <stdint.h>
#include <stdlib.h>

struct floats { float x, y, z; };
struct doubles { double a[2]; struct { double c, d; }; };
NOINLINE static struct floats scaled(struct floats v, float by) { return (struct floats){ v.z * by, v.x * by, v.y * by }; }
NOINLINE static struct doubles turned(double a, struct doubles v, struct floats w, struct doubles spilled, float last) {
  return (struct doubles){ { v.d + a, v.c + w.x }, v.a[1] + spilled.d, v.a[0] + last + w.z + spilled.a[0] };
}
static u64 in_floating_point_registers(void) {
  struct floats v = scaled((struct floats){ 1, 2, 3 }, 2);
  struct doubles d = turned(1, (struct doubles){ { 10, 20 }, 30, 40 }, v, (struct doubles){ { 100, 200 }, 300, 400 }, 5);
  return mix(mix(mix(v.x, v.y), mix(v.z, d.a[0])), mix(mix(d.a[1], d.c), d.d));
}

NOINLINE static long narrow(long a, long b, long c, long d, long e, long f, long g, long h, signed char i, short j, signed char k, int l, unsigned char m, long n, struct floats o, _Bool p) {
  return a + b + c + d + e + f + g + h + i * 3 + j * 5 + k * 7 + l * 11 + m * 13 + n * 17 + (long)o.z * 19 + p * 23;
}
NOINLINE static long old_style(a, b, c, d, e, f, g, h, i, j, k) long a, b, c, d, e, f, g, h; signed char i, j; float k; { return a + h + i * 3 + j * 5 + k * 2; }
static u64 on_the_stack(void) {
  return mix(narrow(1, 2, 3, 4, 5, 6, 7, 8, -9, -10, 11, -12, 200, 14, (struct floats){ 0, 0, 15 }, 1), old_style(1L, 2L, 3L, 4L, 5L, 6L, 7L, 8L, -9, 10, 1.5));
}

struct large { long a[5]; };
NOINLINE static struct large changed(struct large v, __int128 w, int odd, __int128 x) { v.a[0] += w >> 64; v.a[4] += (long)x + odd; return v; }
static u64 in_memory(void) {
  struct large v = { { 1, 2, 3, 4, 5 } }, w = changed(v, (__int128)7 << 64, 1, 9);
  return mix(mix(v.a[0], v.a[4]), mix(w.a[0], w.a[4]));
}

struct empty {};
struct __attribute__((aligned(64))) aligned { long a; };
struct mixed { char c; double d; };
NOINLINE static u64 unnamed(int n, ...) {
  va_list list, copy; u64 h = 0;
  va_start(list, n); va_copy(copy, list);
  while (n--) {
    h = mix(h, va_arg(copy, int)); va_arg(copy, struct empty);
    h = mix(mix(h, va_arg(copy, struct floats).z), va_arg(copy, struct mixed).d);
    h = mix(mix(h, va_arg(copy, __int128) >> 64), va_arg(copy, struct large).a[4]);
    h = mix(mix(h, va_arg(copy, struct aligned).a), va_arg(copy, double));
  }
  va_end(copy); va_end(list);
  return h;
}
#define SOME(i) i, (struct empty){}, (struct floats){ 0, 0, i + 1 }, (struct mixed){ 0, i + 2 }, (__int128)(i + 3) << 64, (struct large){ { [4] = i + 4 } }, (struct aligned){ i + 5 }, i + 6.0
static u64 variable_arguments(void) { return unnamed(4, SOME(10), SOME(20), SOME(30), SOME(40)); }

NOINLINE static struct aligned where(int odd, struct aligned v) { volatile uintptr_t address = (uintptr_t)&v; v.a += address % 64 + odd; return v; }
static u64 aligned_beyond_the_stack(void) { return mix(where(1, (struct aligned){ 5 }).a, where(2, where(3, (struct aligned){ 7 })).a); }

struct padded { signed char bits : 6; short s; };
struct partly { char set, unset; short also_set; float f; };
static inline __attribute__((always_inline)) struct padded make_padded(long x) { struct padded p; p.bits = x; p.s = x * 3; return p; }
NOINLINE static long take_partly(struct partly p) { return p.set + p.also_set + p.f; }
NOINLINE static long fill_registers(long a, long b, long c, long d, long e, long f) { return a & b & c & d & e & f; }
NOINLINE static long pass_partly(long x) { struct partly p; p.set = x; p.also_set = x * 2; p.f = x; return take_partly(p); }
static u64 bytes_that_are_never_set(void) {
  long all = fill_registers(-1, -1, -1, -1, -1, -1);
  struct padded p = make_padded(all + 6);
  fill_registers(-1, -1, -1, -1, -1, -1);
  return mix(mix(p.bits, p.s), pass_partly(4));
}

union either { __int128 wide; long double real; };
struct late { short : 4; long l; };
NOINLINE static long classes(union either e, struct late l, long last) { return (long)(e.wide >> 64) + l.l * 3 + last * 5; }
static u64 unusual_classes(void) { return classes((union either){ (__int128)1 << 64 }, (struct late){ 2 }, 3); }

enum small : uint8_t { none, most = 255 };
typedef enum : long { negative = -1 } wide;
struct bits { enum small kind : 3; enum small : 2; };
enum { top = 1ull << 63, all = 0xffffffffffffffffull };
enum { beyond_int = 0x80000000, below_zero = -1 };
NOINLINE static unsigned enumerators(unsigned x, int never) { return never ? (x >> -1) & 255 : x + most + (x < most) + (top > 0) + (all > x) + sizeof(all) + sizeof(beyond_int) + sizeof(below_zero); }
static u64 of_the_library(void) { ldiv_t l = ldiv(1000003, 7); div_t d = div(-17, 5); return mix(mix(l.quot, l.rem), mix(d.quot, d.rem)); }

extern inline __attribute__((gnu_inline, always_inline)) u64 defined_again(void) { return 6; }
#define DEFINE_AGAIN u64 defined_again(void) { return 7; }
DEFINE_AGAIN
u64 (*volatile to_defined_again)(void) = defined_again;

int main(int argc, char **argv) {
  REPEAT(in_floating_point_registers); REPEAT(on_the_stack); REPEAT(in_memory); REPEAT(variable_arguments);
  REPEAT(aligned_beyond_the_stack); REPEAT(bytes_that_are_never_set); REPEAT(unusual_classes); REPEAT(of_the_library); REPEAT(to_defined_again);
  char text[200];
  snprintf(text, sizeof text, "%d %g %s %ld %c %g %d %g %d %g %d %g %g %g %g %g %lld", 1, 2.5, "3", 4L, '5', 6.5, 7, 8.5, 9, 10.5, 11, 12.5, 13.5, 14.5, 15.5, 16.5, 17LL);
  printf("%s\n%d %d %d %d %d\n", text, (int)sizeof(enum small), (int)sizeof(most), (int)sizeof(wide), negative < 0, (int)sizeof(struct bits));
  __builtin___memset_chk(text, 'x', 9, __builtin_object_size(text, 0));
  __builtin___strcpy_chk(text + 3, "yz", __builtin_object_size(text, 1));
  __builtin___snprintf_chk(text + 5, 9, 0, __builtin_object_size(text, 1), "%d", 42);
  __builtin___memcpy_chk(text + 1, (char[]){ 'a', 'b' }, 2, __builtin_object_size(text, 0));
  *(char *)__builtin_mempcpy(text, text + 8, argc > 9) = 'x';
  __builtin___printf_chk(1, "%s ", text);
  printf("%u\n", enumerators(7, argc > 9));
  if (argc > 9) return ((__int128)1 << 127) / -1 + (__int128)5 % 0;
}
