#include "repeat.h"
#include <stdarg.h>
#include <stddef.h>
#include <string.h>

struct c3 { char a, b, c; };
struct if_ { int i; float f; };
struct ff { float x, y; };
struct dl { double d; long l; };
struct ld { long l; double d; };
struct f3 { float x, y, z; };
struct big { long a[5]; };
struct huge { char a[300]; };
struct wide { long double x; };
union pun { float f; unsigned u; unsigned char b[4]; };
struct bits { unsigned a : 3; int b : 5; unsigned : 0; unsigned long long c : 40; _Bool d : 1; signed char e : 2; };
struct __attribute__((packed)) packed { char a; int b; short c; long long d; };
struct flexible { int n; short tail[]; };
struct nested { struct { int x; union { short s; char c[3]; }; }; struct ff p[2]; };

NOINLINE struct c3 c3(struct c3 v) { return (struct c3){ v.c, v.a, v.b + 1 }; }
NOINLINE struct if_ if_(struct if_ v) { v.i += v.f; v.f *= 2; return v; }
NOINLINE struct ff ff(struct ff v, struct ff w) { return (struct ff){ v.x + w.y, v.y + w.x }; }
NOINLINE struct dl dl(struct ld v) { return (struct dl){ v.d, v.l }; }
NOINLINE struct ld ld(struct dl v) { return (struct ld){ v.l + 1, v.d / 2 }; }
NOINLINE struct f3 f3(struct f3 v) { return (struct f3){ v.z, v.x, v.y }; }
NOINLINE struct big big(int k, struct big v) { for (int i = 0; i < 5; i++) v.a[i] *= k; return v; }
NOINLINE int huge(struct huge v) { v.a[0]++; return v.a[0] + v.a[299]; }
NOINLINE struct wide wide(struct wide v) { v.x *= 3; return v; }
NOINLINE long spills(long a, long b, long c, long d, long e, struct ld f, struct dl g, struct big h, struct c3 i) { return a + b + c + d + e + f.l + g.l + h.a[4] + i.c + (long)(f.d + g.d); }
NOINLINE double variadic(int n, ...) {
  va_list ap, copy; va_start(ap, n); va_copy(copy, ap);
  double s = 0;
  for (int i = 0; i < n; i++) { struct dl v = va_arg(ap, struct dl); s += v.d * v.l; s += va_arg(ap, int); s += va_arg(ap, double); }
  s += va_arg(ap, struct big).a[2] + va_arg(copy, struct dl).l;
  va_end(ap); va_end(copy);
  return s;
}

static u64 calls(void) {
  struct c3 a = c3((struct c3){ 1, 2, 3 }); struct if_ b = if_((struct if_){ 4, 2.5f });
  struct ff c = ff((struct ff){ 1, 2 }, (struct ff){ 3, 4 }); struct ld d = ld(dl((struct ld){ 7, 9.0 }));
  struct f3 e = f3(f3((struct f3){ 1, 2, 3 })); struct big f = big(3, (struct big){ { 1, 2, 3, 4, 5 } });
  struct dl v = { 1.5, 2 };
  u64 h = mix(mix(mix(a.a * 100 + a.b * 10 + a.c, b.i * b.f), c.x * c.y), d.l * d.d);
  h = mix(mix(mix(h, e.x * 100 + e.y * 10 + e.z), f.a[4]), spills(1, 2, 3, 4, 5, d, v, f, a));
  return mix(h, variadic(5, v, 1, 2.0, v, 3, 4.0, v, 5, 6.0, v, 7, 8.0, v, 9, 10.0, f));
}

static u64 in_memory(void) {
  struct huge g = { { 5, [299] = 6 } };
  return mix(huge(g) + g.a[0], wide((struct wide){ 1.25L }).x * 4);
}

static u64 bit_fields(void) {
  struct bits s = { 7, -16, 0xffffffffffull, 1, -2 };
  u64 h = mix(mix(s.a, s.b), s.c + s.d + s.e);
  s.a++; s.b--; s.c += 2; s.d = 4; s.e ^= 1;
  h = mix(mix(mix(h, s.a), s.b), mix(s.c, s.d * 8 + s.e));
  struct packed p = { 1, 0x01020304, -2, 1ll << 40 };
  p.b >>= 8; p.d += p.c;
  union pun u = { .f = 1.0f }; u.b[0] = 1;
  return mix(mix(mix(h, p.b + p.d), u.u), sizeof s * 1000000 + sizeof p * 1000 + offsetof(struct packed, d));
}

static struct flexible flexible = { 3, { 10, 20, 30 } };
static struct nested nested[] = { [1] = { .s = 5, .p[1].y = 2.5f, .x = 9 }, [0].c = "ab", [2].p = { { 1, 2 }, { 3 } } };
static const char *const words[][2] = { { "a", "bc" }, [2] = { [1] = "def" } };
static int range[8] = { [1 ... 4] = 7, [3] = 1, 2 };
static int *pointers[] = { &range[3], range + 7, (int[]){ 4, 5, 6 } + 1 };
static char text[2][4] = { "abc", "wxyz" };

static u64 initializers(void) {
  u64 h = sizeof nested / sizeof *nested + sizeof words;
  for (int i = 0; i < 3; i++) h = mix(mix(h, flexible.tail[i] + *pointers[i]), nested[i].x + nested[i].s + nested[i].p[1].y * 2 + nested[i].p[0].y);
  for (int i = 0; i < 8; i++) h = mix(h, range[i] + text[i / 4][i % 4]);
  struct nested local = { .p = { [1] = { .y = 1 } }, .c = { 1, 2, 3 } }, copy = local;
  int sparse[40] = { [30] = 1, [2] = 2, [2] = 3 }; char name[10] = "hi";
  copy.c[1] = 9;
  for (int i = 0; i < 40; i++) h = mix(h, sparse[i] + name[i % 10]);
  return mix(mix(h, local.s + copy.s + local.x), strlen(words[2][1]) + !words[1][0] + memcmp(&local.p, &copy.p, sizeof local.p));
}

static u64 overlapping_moves(void) {
  char up[32] = "0123456789abcdefghijklmnopqrstu", down[32] = "0123456789abcdefghijklmnopqrstu";
  u64 h = 0;
  memmove(up + 8, up, 16); memmove(down + 1, down + 9, 16); memmove(up + 25, up + 23, 4);
  for (int i = 0; i < 32; i++) h = mix(mix(h, up[i]), down[i]);
  return h;
}

struct declares { struct inner { int x; }; int y; };
static u64 tag_without_member(void) { return sizeof(struct declares); }

static const int count = 3, table[] = { 5, 7, count }; static const struct { signed char c; float f; unsigned long long u; } record = { -2, 1.5f, -1ull };
static int sized[count], derived = table[1] * count + record.c; static double half = record.f / count;
extern const int later; static u64 constant_objects(void) { switch (derived) { case count: return 0; } return mix(mix(sizeof sized + derived, half * 4), record.u + later); } const int later = 9;

int main(void) { REPEAT(tag_without_member); REPEAT(constant_objects); REPEAT(overlapping_moves); REPEAT(calls); REPEAT(in_memory); REPEAT(bit_fields); REPEAT(initializers); }
