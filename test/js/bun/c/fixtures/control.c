#include "repeat.h"
#include <setjmp.h>
#include <string.h>

int counter;
NOINLINE int two_entries(int skip, int n) {
  int s = counter;
  if (skip) goto second;
first: n--;
second: s += counter++;
  if (n > 0) goto first;
  return s;
}
static u64 loop_with_two_entries(void) { counter = 1; u64 h = two_entries(0, 5); counter = 1; return mix(h, two_entries(1, 5)); }

NOINLINE void duff(char *to, const char *from, int n) {
  int turns = (n + 3) / 4;
  switch (n % 4) { case 0: do { *to++ = *from++; case 3: *to++ = *from++; case 2: *to++ = *from++; case 1: *to++ = *from++; } while (--turns > 0); }
}
static int classify(unsigned x) {
  switch (x) { case 0: return 1; case 1 ... 9: return 2; case 50 ... 20: return 9; case 100: x++; case 101: return x; case 0x80000000u: return 5; case 0xfffffff0u ... 0xffffffffu: return 6; default: return 7; }
}
static int dense(long long x) { switch (x) { case -2: return 3; case -1: return 1; case 0: return 4; case 1: return 1; case 2: return 5; case 3: return 9; case 1ll << 40: return 2; } return 6; }
static u64 switches(void) {
  char to[16] = { 0 }; u64 h = classify(60) + dense(7);
  for (int n = 1; n < 10; n++) { duff(to, "abcdefghij", n); h = mix(h, strlen(to) + to[n - 1]); }
  static const unsigned xs[] = { 0, 5, 30, 100, 101, 0x80000000u, 0xfffffff5u, 0x7fffffffu };
  for (int i = 0; i < 8; i++) h = mix(mix(h, classify(xs[i])), dense(i - 3) + dense((long long)i << 40));
  return h;
}

static jmp_buf target;
NOINLINE static void thrower(int depth) { if (depth) thrower(depth - 1); longjmp(target, 7); }
static u64 jumps(void) { volatile int stage = 1; if (setjmp(target) != 7) { stage *= 3; thrower(3); } return stage * 5; }

static u64 trace;
static void note(int *p) { trace = mix(trace, *p); }
static u64 cleanups(void) {
  trace = 0;
  for (int i = 0; i < 4; i++) {
    __attribute__((cleanup(note))) int a = i;
    if (i == 1) continue;
    { __attribute__((cleanup(note))) int b = i + 10; if (i == 2) goto out; b++; }
  }
out: ;
  __attribute__((cleanup(note))) int last = 99;
  return trace;
}

NOINLINE static long sum(long a, long b, long c, long d, long e, long f, int *g, int *h, int *i, int *j, int *k, int *l, int *m, int *n, int *o, int *p, int *q, int *r) { return a + b + c + d + e + f + *g + *h + *i + *j + *k + *l + *m + *n + *o + *p + *q + *r; }
NOINLINE static long matrix(int rows, int columns, int m[rows][columns]) { long s = sizeof m[0]; for (int i = 0; i < rows; i++) s = s * 3 + m[i][columns - 1 - i]; return s; }
static u64 variable_sizes(void) {
  u64 h = 0;
  for (int n = 1; n < 5; n++) {
    int m[n][n + 1]; char *extra = alloca(n * 8);
    for (int i = 0; i < n; i++) for (int j = 0; j <= n; j++) m[i][j] = i * 10 + j;
    memset(extra, n, n * 8);
    _Alignas(64) char aligned[3] = { n };
    h = mix(mix(h, matrix(n, n + 1, m) + sizeof m + extra[n * 8 - 1]), (unsigned long)aligned % 64 + aligned[0]);
  }
  return h;
}
static int globals[6] = { 1, 2, 3, 4, 5, 6 };
static u64 many_addresses(void) {
  int l[6] = { 6, 5, 4, 3, 2, 1 }, v[globals[2]];
  v[0] = 8;
  return sum(1, 2, 3, 4, 5, v[0], l, l + 1, l + 2, l + 3, l + 4, l + 5, globals, globals + 1, globals + 2, globals + 3, globals + 4, globals + 5);
}

#define KIND(x) _Generic((x), int: 1, long: 2, char *: 3, const char *: 4, double: 5, default: 6)
#define MAX(a, b) ({ __typeof__(a) a_ = (a); __typeof__(b) b_ = (b); a_ > b_ ? a_ : b_; })
extern int nowhere __attribute__((weak));
static int order;
static int next(void) { return ++order; }
static int even(unsigned n), odd(unsigned n);
static int even(unsigned n) { return n ? odd(n - 1) : 1; }
static int odd(unsigned n) { return n ? even(n - 1) : 0; }
static int element(int wanted, long index) { int a[2] = { 1, 2 }; if (wanted) a[index] = 3; return wanted ? a[200000000] : a[1]; }
static u64 expressions(void) {
  order = 0;
  int a = (next(), next()), b = next() ?: 9, c = 0 && next(), d = 1 || next(), e[3] = { 0 }, *p = e;
  *p++ = MAX(next(), 2); *p++ += ({ int s = 0; for (int i = 0; i < 5; i++) s += i; s; }); p[0] |= 4; --*p;
  return mix(mix(mix(a * 1000 + b * 100 + c * 10 + d, e[0] * 10000 + e[1] * 100 + e[2]), KIND(1) * 10000 + KIND(1L) * 1000 + KIND("s") * 100 + KIND(1.0) * 10 + KIND(1.0f)),
    (&nowhere ? nowhere : 7) + element(!globals[0], -100000) + even(31) + order);
}

struct extent { int rows, columns; long long more[3]; };
NOINLINE static int product(int n, int m, int a[n][m], int b[m][n]) { int s = 0; for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) for (int k = 0; k < m; k++) s += a[i][k] * b[k][j]; return s; }
NOINLINE static int by_member(struct extent e, char a[e.rows][e.columns + e.more[2]]) { return sizeof a[0] + e.rows++; }
NOINLINE static int in_old_style(x, a) float x; char a[1][(int)x]; { return sizeof a[0]; }
NOINLINE static int like_another(long long order, __typeof__(order) b, int (*f)(int n, char c[n][order]), char d[order++]) { return sizeof b + order; }
static int at(int width, int (*p)[width], int i) { return p[i][1]; }
static int first(int n, int *a) { return n; }
NOINLINE static int (*only_its_own(int a[next()]))(int n, int b[next()]) { return first; }
static u64 parameters_in_types(void) {
  int m[2][3] = { { 1, 2, 3 }, { 4, 5, 6 } };
  order = 0;
  void never_defined(struct extent e, int a[e.rows][next()]);
  u64 h = mix(mix(product(2, 3, m, (void *)m), by_member((struct extent){ 2, 3, { [2] = 4 } }, 0)), mix(in_old_style(5.0, 0), like_another(6, 0, 0, 0)));
  h = mix(h, at(3, m, 1) * 10 + at(2, (void *)m, 1));
  h = mix(h, only_its_own(0)(7, 0));
  return mix(h, order);
}

static int *volatile somewhere = globals;
static int first_global(void) { return globals[0]; }
static int by_reference(void) __attribute__((weakref("first_of_all")));
static void to_nothing(void) __attribute__((weakref, alias("is_nowhere")));
void weak_at_last(void); extern __typeof__(weak_at_last) weak_at_last __attribute__((weak));
int first_of_all(void) { return first_global() + 1; }
static u64 code_that_is_taken_back(void) {
  int r = 0, effects = 0;
  if (somewhere) r = sizeof r ? somewhere[1] > 5 || somewhere[2] : ({ if (0) r++; 5; });
  for (int i = 0; i < 3 && (!somewhere || *somewhere); ({ if (0) r--; i++; })) r += 2;
  return mix(mix(r, __builtin_constant_p((effects++, 17)) + effects), by_reference() + (!to_nothing + !weak_at_last) * 10 + __PIC__ * 100);
}

NOINLINE static const char *literal(void) { return "literal"; }
static const char *name(void) { return __func__; }
static u64 addresses_of_literals(void) {
  static const char *first[2];
  static char copy[] = "literal";
  if (!first[0]) first[0] = literal(), first[1] = name();
  return (first[0] == literal()) * 100 + (first[1] == name()) * 10 + !strcmp(copy, literal());
}

#define NEXT(x) ((x) + 1)
#define WITH_LINE(x) (inlined(x) * 1000 + __LINE__)
static int inlined(int x) { return NEXT(x); }
static u64 line_behind_an_inlined_call(void) { return WITH_LINE(1); }

static int defined_later(void);
NOINLINE static int (*leaf_that_names_a_later_function(int *a, int n))(void) {
  for (int i = 0; i < n; i++) { if (a[i] == 3) break; if (a[i] == 1) continue; a[i] = 0; }
  return defined_later;
}
static int defined_later(void) { return 7; }
static u64 later_function(void) {
  int a[4] = { 1, 2, 3, 4 }, seven = leaf_that_names_a_later_function(a, 4)();
  return seven * 10000 + a[0] * 1000 + a[1] * 100 + a[2] * 10 + a[3];
}

#define TEN(f, x) f(x##0) f(x##1) f(x##2) f(x##3) f(x##4) f(x##5) f(x##6) f(x##7) f(x##8) f(x##9)
#define FORTY(f) TEN(f, 1) TEN(f, 2) TEN(f, 3) TEN(f, 4)
#define LOCAL(n) int v##n = same(n);
#define TERM(n) v##n +
#define PARAMETER(n) int v##n,
#define ARGUMENT(n) n,
NOINLINE static int same(int x) { return x; }
static int long_arms(int which) { FORTY(LOCAL) return 1 + (same(which) ? FORTY(TERM) 1 : FORTY(TERM) FORTY(TERM) 2); }
NOINLINE static double late_registers(FORTY(PARAMETER) double d, double e) { double s = 0; for (int i = 0; i < v13; i++) s += d * e + d; return s + v49; }
static u64 many_operands(void) { return mix(mix(long_arms(0), long_arms(1)), late_registers(FORTY(ARGUMENT) 1.5, 2.0) * 2); }

#define WIDE(high, low) ((unsigned __int128)(high) << 64 | (low))
NOINLINE static int with_sign(__int128 w) {
  int n = 0;
  switch (w) {
  case -1: return 1;
  case ~0ull: return 2;
  case 3: n++;
  case (__int128)WIDE(1, 3): n += 10; break;
  case 10 ... 20: return 4;
  case -(__int128)WIDE(5, 0) ... -(__int128)WIDE(4, 0): return 5;
  default: for (int i = 0; i < 40; i++) n += i;
  }
  return n;
}
NOINLINE static int without_sign(unsigned __int128 w) {
  switch (w) { case -1: return 1; case ~0ull: return 2; case WIDE(1ull << 63, 0) ... WIDE(1ull << 63, 9): return 3; case 0 ... 5: switch (w + 1) { case 2: return 7; } return 4; }
  return 0;
}
static u64 wide_switches(void) {
  static const __int128 all[] = { -1, WIDE(0, ~0ull), 3, WIDE(1, 3), WIDE(2, 3), 9, 10, 20, 21, WIDE(1, 15), -(__int128)WIDE(5, 0), -(__int128)WIDE(5, 1), -(__int128)WIDE(4, 0),
    -(__int128)WIDE(4, 0) + 1, WIDE(1ull << 63, 0), WIDE(1ull << 63, 9), WIDE(1ull << 63, 10), WIDE(~0ull >> 1, ~0ull), 0, 1 };
  u64 h = 0;
  for (unsigned i = 0; i < sizeof all / sizeof *all; i++) h = mix(mix(h, with_sign(all[i])), without_sign(all[i]));
  return h;
}

int main(void) { REPEAT(wide_switches); REPEAT(many_operands); REPEAT(later_function); REPEAT(line_behind_an_inlined_call); REPEAT(loop_with_two_entries); REPEAT(switches); REPEAT(jumps); REPEAT(cleanups); REPEAT(variable_sizes); REPEAT(many_addresses); REPEAT(expressions); REPEAT(parameters_in_types); REPEAT(code_that_is_taken_back); REPEAT(addresses_of_literals); }
