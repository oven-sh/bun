/* Each function is called once, and is optimized while its loop runs. */
#include "repeat.h"
#include <alloca.h>
#include <stdarg.h>
#define TURNS 300000

NOINLINE static void bump(int *p) { ++*p; }
struct state { int a; double b; unsigned short c; long d; };

NOINLINE static long registers(signed char c, short s, int i, long l, float f, double d) {
  for (int n = 0; n < TURNS; n++) { c += 3; s ^= n; i += c; l += i; f = f / 2 + 1; d += f; }
  return c + s + i + l + f + d;
}
NOINLINE static long volatile_counter(void) { volatile int i; long s = 0; for (i = 0; i < TURNS; i++) s += i & 3; return s; }
NOINLINE static long pointed_to(void) { int x = 0, *p = &x, a[4] = { 1, 2, 3, 4 }, *q = a + 2; for (int n = 0; n < TURNS; n++) { bump(p); *q += x & 1; a[n & 3]++; } return x + a[0] + a[1] + a[2] + a[3]; }
NOINLINE static struct state pieces(struct state s) { struct state t = s; for (int n = 0; n < TURNS; n++) { t.a += n & 7; t.b += 0.5; t.c++; s.d += t.c; } t.d = s.d; return t; }
NOINLINE static long nested(int n) { long s = 0; for (int i = 0; i < 3; i++) { int outer = i * n; for (int j = 0; j < TURNS; j++) { if (j == outer) continue; s += j ^ outer; } s *= 3; } return s; }
NOINLINE static long allocated(int n) { int *first = alloca(n * sizeof *first); first[n - 1] = 5; long s = 0; for (int i = 0; i < TURNS; i++) { s += first[n - 1]; if (i % 100000 == 0) { int *more = alloca(64); more[3] = i; s += more[3]; } } return s; }
NOINLINE static long variable_length(int n) { long s = 0; for (int i = 0; i < TURNS; i++) { signed char a[n + 1 + (i & 7)]; a[n] = i; s += a[n] + sizeof a; } return s; }
NOINLINE static long restarts(int n, ...) { long s = 0; for (int i = 0; i < TURNS / 4; i++) { va_list ap; va_start(ap, n); for (int j = 0; j < n; j++) s += va_arg(ap, int); s += va_arg(ap, double); va_end(ap); } return s; }
NOINLINE static long on_stack(long a, long b, long c, long d, long e, long f, long g, struct state h) { for (int i = 0; i < TURNS; i++) { g += a; h.d += g; bump(&h.a); } return b + c + d + e + f + g + h.d + h.a; }
NOINLINE static long in_expression(int k) { return k * 3 + ({ long s = k; for (int i = 0; i < TURNS; i++) s += i % 5; s; }) + k; }
NOINLINE static long double extended(void) { long double x = 0; for (int i = 0; i < TURNS; i++) x += 0.1L; return x; }
NOINLINE static unsigned __int128 wide(void) { unsigned __int128 x = 1; for (int i = 0; i < TURNS; i++) x = x * 3 + i; return x; }
NOINLINE static long recursive(int depth) { long s = 0; for (int i = 0; i < TURNS / 2; i++) { s += i & 1; if (i == 10 && depth) s += recursive(depth - 1); } return s; }
NOINLINE static long by_goto(void) { long s = 0; int i = 0; again: s += i; if (++i < TURNS) goto again; return s; }
NOINLINE static int kept(void) { static int calls; int before = calls; for (int i = 0; i < TURNS; i++) calls++; return calls - before; }

int main(void) {
  struct state s = pieces((struct state){ 1, 2, 3, 4 });
  printf("%ld %ld %ld %d %g %d %ld\n", registers(1, 2, 3, 4, 5, 6), volatile_counter(), pointed_to(), s.a, s.b, s.c, s.d);
  printf("%ld %ld %ld %ld\n", nested(7), allocated(3), variable_length(0), restarts(7, 1, 2, 3, 4, 5, 6, 7, 8.0));
  printf("%ld %ld %.6Lf %llx\n", on_stack(1, 2, 3, 4, 5, 6, 7, s), in_expression(5), extended(), (u64)(wide() >> 50));
  printf("%ld %ld %d\n", recursive(3), by_goto(), kept() + kept());
}
