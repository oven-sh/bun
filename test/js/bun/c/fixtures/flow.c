// Ways through a function that are found, shortened and copied.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define APART __attribute__((noinline))

static volatile long long sink;

APART static void duff(char *to, const char *from, int count) {
  int n = (count + 3) / 4;
  switch (count % 4) {
    case 0: do { *to++ = *from++;
    case 3: *to++ = *from++;
    case 2: *to++ = *from++;
    case 1: *to++ = *from++; } while (--n > 0);
  }
}
struct resumable { int state, i, j, sum; };
APART static int resume(struct resumable *s) {
  int i = s->i, j = s->j, sum = s->sum;
  switch (s->state) {
    case 0:
      for (i = 0; i < 5; i++) {
        for (j = 0; j <= i; j++) {
          sum += i * j;
          if (sum & 1) { s->state = 1; goto out; case 1:; }
        }
        s->state = 2; goto out; case 2:;
      }
      s->state = 3;
  }
out:
  s->i = i, s->j = j, s->sum = sum;
  return s->state;
}
APART static int states(const char *text) {
  int state = 0, words = 0;
  for (;; text++) {
    switch (state) {
      case 0: if (!*text) return words; state = *text == ' ' ? 0 : *text == '"' ? 2 : 1; words += state != 0; break;
      case 1: if (!*text) return words; if (*text == ' ') state = 0; break;
      case 2: if (!*text) return -words; if (*text == '"') state = 0; break;
    }
  }
}
APART static int known_behind(int x, unsigned u) {
  int r = 0;
  if (x > 10) { if (x > 5) r += 1; if (x < 3) r += 100; if (x == 11) r += 2; }
  else if (x >= 0) r += (unsigned)x <= 10 ? 4 : 200;
  if (u < 8) r += u >> 3 ? 300 : 8;
  if (x == (int)u) r += x - (int)u + 16;
  if (x & 1) { if (x == 0) r += 400; }
  return r;
}
APART static int sparse(long long x) {
  switch (x) {
    case -5000000000: return 1;
    case -1: case 0: case 1: return 2;
    case 10 ... 20: return 3;
    case 32: case 34: case 36: case 40: case 63: return 4;
    case 100: case 101: case 102: case 103: case 105: case 106: case 107: return (int)x - 90;
    case 1000 ... 100000: return 5;
    case 5000000000: return 6;
    default: return 0;
  }
}
APART static int looked_up(unsigned x) {
  switch (x) { case 3: return 30; case 4: return -4; case 5: return 77; case 6: return 30; case 8: return 9; default: return 1; }
}
APART static int rotates(int n) {
  int a = 1, b = 2, c = 3, d = 4;
  while (n--) { int t = a; a = b, b = c, c = d, d = t + 1; }
  return a * 1000 + b * 100 + c * 10 + d;
}
APART static int behind_the_loop(int n) {
  int i = 0, former = -1;
  do former = i, i += 3; while (i < n);
  return former * 100 + i;
}
APART static int leaves_by_many_ways(const int *a, int n) {
  for (int i = 0; i < n; i++)
    for (int j = i; j < n; j++) {
      if (a[j] < 0) return -j;
      if (a[i] + a[j] == 12) goto found;
      if (a[j] == 4) break;
      continue;
    found:
      return i * 10 + j;
    }
  return 99;
}
APART static int two_turns(int a, int b) {
  for (int i = 0; i < 2; i++) { int t = a + b; a = b; b = t; }
  return a * 100 + b;
}
APART static int all_cases_alike(int x) {
  int r = 0;
  switch (x) { case 11:; case 2:; }
  if (x == 1) r = 0; else if (x == 2) r = 0; else if (x == 9) r = 0; else if (x == 12) r = 0;
  return r + x;
}
APART static int at_the_ends(long long x) {
  switch (x) { case INT64_MAX - 3: return 1; case INT64_MAX - 2: return 5; case INT64_MAX - 1: return 2; case INT64_MAX: sink = x; return 7; }
  switch (x) { case INT64_MIN: return 3; case INT64_MIN + 1: return 9; case INT64_MIN + 2: return 4; case INT64_MIN + 3: sink = x; return 8; }
  return 0;
}
static inline int divided(int a, int b) { return b == 0 || b == -1 ? a : a / b; }
static inline void differs_at_first(unsigned *q, unsigned short k) { for (unsigned long i = 1; i-- > 0;) q[3] = divided(8, k), k = 0; }
APART static int calls_it_twice(void) { unsigned q[4]; differs_at_first(q, 2); int a = q[3]; differs_at_first(q, 0); return a * 10 + q[3]; }
// What is harmless behind a test is not so ahead of it.
static const int squares[4] = { 0, 1, 4, 9 };
APART static int guarded(int x, int k, long long far, int n) {
  int s = 0;
  for (int i = 0; i < n; i++) {
    if (k > 0) s += x / (k > 0 ? k : 1) + i; else s ^= i;
    int d = k;
    if (d <= 0) d = 1, s++;
    s += x % d;
    long long j = far;
    if (j < 0 || j > 3) j = 2, s++;
    s += squares[j];
  }
  return s;
}
static int odd(unsigned n);
static int even(unsigned n) { return n ? odd(n - 1) : 1; }
static int odd(unsigned n) { return n ? even(n - 1) : 0; }
static int gcd(int a, int b) { return b ? gcd(b, a % b) : a; }
static int fib(int n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }
static int apply(int (*f)(int, int), int a, int b) { return f(a, b); }
static int first(int a, int b) { return a; }
APART static int ignores(int a, int b, int c) { return a + c; }
// What an optimized function does not look at, the same function may look at before it is optimized, or if it cannot be.
static int one, other;
APART static int clears_registers(long long a, long long b, long long c) { sink = a + b + c; return 0; }
APART static int rarely_called(int *p, int a, int b) { int unused = *p / b; return a; }
static void two_in_memory(void) { __asm__ volatile("nop" : "+m"(one), "+m"(other)); }
APART static int hard_to_optimize(int *p, int a, int b) { int unused = *p / b; two_in_memory(); return a; }
APART static int leaves_out_arguments(int n) {
  int sum = 0;
  for (int i = 0; i < n; i++) {
    sum += clears_registers(0, 0, 0);
    if (i == n - 1) sum += rarely_called(&n, i, 3), sum += clears_registers(0, 0, 0), sum += hard_to_optimize(&n, i, 3);
  }
  return sum;
}
APART static int always_with_three(int a, int three) { return a * three; }
APART static void fail(const char *why) { puts(why); exit(1); }
APART static int checked(int x) { if (x < 0) fail("negative"); return x + 1; }
APART static int many(int a, int b, int c, int d, int e, int f, int g, int h, int i, int j) { return a - b + c - d + e - f + g - h + i * j; }
APART static int passes_on(int a, int b) { return many(b, a, b, a, b, a, b, a, b, a); }
APART static uint64_t crowded(const uint64_t *p, int n) {
#define EACH(X) X(0) X(1) X(2) X(3) X(4) X(5) X(6) X(7) X(8) X(9) X(10) X(11) X(12) X(13) X(14) X(15) X(16) X(17) X(18) X(19) \
  X(20) X(21) X(22) X(23) X(24) X(25) X(26) X(27) X(28) X(29) X(30) X(31) X(32) X(33) X(34) X(35)
#define DECLARE(i) uint64_t v##i = p[i % 7] + i; double f##i = (double)i + p[1];
#define MIX(i) v##i = (v##i ^ last) * 3 + (last >> 7), last = v##i, f##i = f##i * 0.5 + (last & 7);
#define SUM(i) + v##i + (uint64_t)f##i
  EACH(DECLARE)
  uint64_t last = 1;
  for (int k = 0; k < n; k++) {
    EACH(MIX)
    if (k % 5 == 0) last += checked(k);
    last /= (v3 & 15) + 1, last <<= v4 & 7;
  }
  return 0 EACH(SUM);
}
APART static void library(const char *unknown, char *buffer) {
  printf("plain\n"), printf("%s\n", unknown), printf("%c", 'x'), printf("\n"), printf("%s", ""), printf("100%%\n");
  fprintf(stdout, "to a stream\n"), fputs("a", stdout), fputs("\n", stdout);
  printf("%d %d %d %d ", (int)strlen("four"), strcmp("a", "b") < 0, strcmp(unknown, "") > 0, !strcmp(unknown, "text"));
  printf("%d %d %d %d ", !strncmp(unknown, "tex", 3), !memcmp(unknown, "text", 5), memcmp(unknown, "tey", 3) < 0, !strncmp(unknown, "x", 0));
  printf("%s %s %d %s\n", strchr("a.b", '.'), strcpy(buffer, "copy"), !strchr(unknown, 'z'), (char *)memchr(unknown, 'x', 4));
}
APART static int shifted_twice(unsigned c) { unsigned x = c & 15; return (x << 8) | (x << 1); }
APART static int no_rotation(uint32_t x, int n) { return (x >> (n & 31)) ^ (x << (-n & 31)); }
static int low_byte(const unsigned *p) {
  unsigned x = *p;
  if (x == 0) __builtin_unreachable();
  return x & 255 ? 1 : 2;
}
APART static int assumes_a_load(const unsigned *p) { return low_byte(p); }
APART static int assumes_a_length(const unsigned char *s) {
  size_t n = strlen((const char *)s);
  if (n > 100) __builtin_unreachable();
  return n == 0 ? 0 : s[0] > 150 ? 1 : 2;
}
#define TEN(it) it it it it it it it it it it
APART static int smears(uint64_t x) {
  TEN(x |= x >> 1; x |= x >> 1; x |= x >> 1; x |= x >> 1;)
  return x ? (int)(x & 7) : -1;
}
static int takes_much_stack(int k) {
  unsigned char room[65536];
  memset(room, k, sizeof room);
  sink = (intptr_t)room;
  return room[k & 1023];
}
APART static int deep(int n, int k) { return n ? deep(n - 1, k + 1) + (n & 1) : takes_much_stack(k); }
static int takes_as_much(int k) {
  unsigned char room[65536];
  memset(room, k, sizeof room);
  sink = (intptr_t)room;
  return room[k & 1023];
}
static int by_steps(int n);
static int step(int n) { return n ? by_steps(n - 1) % 1000 * 3 + 1 : takes_as_much(n); }
static int by_steps(int n) { return step(n) ^ 1; }
__attribute__((noinline)) static int holds(unsigned x, int bit) { return x >> bit & 1; }
#define CHECK(bit) ok = ok && holds(x, bit); sum = sum * 3 + ok + 1; half = half / 2 + ok; if (holds(x, bit + 8)) seen += sum;
static int sums_across_tests(unsigned x) {
  int ok = 1, sum = 0, seen = 0;
  double half = 0;
  for (int i = 0; i < 2; i++, x >>= 3) { CHECK(0) CHECK(1) CHECK(2) CHECK(3) if (!ok && holds(x, 7)) break; ok = 1; }
  CHECK(0) CHECK(1) CHECK(2) CHECK(3) CHECK(4)
  return sum % 10007 + seen % 1009 + half * 64;
}
int main(void) {
  printf("%d %d %d\n", leaves_out_arguments(100), deep(2000, 0), by_steps(2000));
  for (int turn = 0; turn < 30; turn++) {
    char from[] = "abcdefghijk", to[12] = "", buffer[8];
    struct resumable s = { 0 };
    int pauses = 0, facts = 0, cases = 0;
    duff(to, from, 1 + turn % 11);
    while (resume(&s) != 3) pauses = pauses * 3 % 1000 + s.state;
    for (int x = -2; x < 14; x++) facts = facts * 7 % 10007 + known_behind(x, x + (x & 2)) + looked_up(x);
    static const long long keys[] = { -5000000000, -2, -1, 1, 2, 9, 10, 20, 21, 32, 33, 40, 63, 64, 100, 104, 107, 999, 1000, 100000, 100001, 5000000000, 5000000001 };
    for (unsigned i = 0; i < sizeof keys / sizeof *keys; i++) cases = cases * 5 % 10007 + sparse(keys[i]);
    for (unsigned x = 0; x < 1 << 18; x += 251) cases = (cases * 7 + sums_across_tests(x)) % 1000003;
    int a[] = { 1, 5, 4, 7, 5, -1 };
    uint64_t seeds[] = { 1, 2, 3, 5, 8, 13, 21 }, mixed = crowded(seeds, 12);
    int all[] = {
      pauses, s.sum, facts, cases, states("one two  \"three four\" five"), states("\"open"), rotates(turn), behind_the_loop(turn),
      leaves_by_many_ways(a, 3), leaves_by_many_ways(a, 5), leaves_by_many_ways(a + 4, 2), even(turn + 100), gcd(1071, 462), fib(15),
      apply(first, 8, 9), apply(gcd, 8, 12), ignores(1, fib(3), 3), always_with_three(turn, 3), always_with_three(4, 3), passes_on(turn, 3),
      two_turns(1, 2), all_cases_alike(turn), at_the_ends(INT64_MAX - turn % 5), at_the_ends(INT64_MIN + turn % 5), calls_it_twice(),
      guarded(7, 0, 1ll << 40, 5), guarded(7, 2, 3, 5), shifted_twice(turn + 5), no_rotation(0x12345678, 0), no_rotation(0x12345678, 8),
      assumes_a_load(&(unsigned){ 256 }), assumes_a_length((const unsigned char *)"\xc8z" + (turn > 99)), smears(turn),
    };
    if (turn % 29) continue;
    for (unsigned i = 0; i < sizeof all / sizeof *all; i++) printf("%d ", all[i]);
    printf("%s %llx\n", to, (unsigned long long)mixed);
    library("text", buffer);
  }
}
