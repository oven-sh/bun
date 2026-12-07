// What one instruction does in place of two, and what only looks as if it could.
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#define APART __attribute__((noinline))

static volatile int zero;
static uint64_t mix(uint64_t h, uint64_t x) { return (h ^ x) * 0x100000001b3 + (h >> 29); }
static uint64_t bits(double d) {
  uint64_t u;
  memcpy(&u, &d, 8);
  return d != d ? 1 : u;
}

APART static long long reads_around(const long long *p, long long *q) { long long a = p[0]; *q = 7; return a * 10 + p[1]; }
APART static int writes_around(int *p, const int *q, int k) { p[0] = k; int seen = *q; p[1] = k + 1; return seen; }
APART static void writes_over(int *p, int *q, int k) { p[1] = k; *q = 5; p[0] = k + 1; }
APART static long long extends(const int *p, int *q) { long long a = p[1]; *q = -3; long long b = p[0]; return a * 3 + b; }
APART static double of_a_table(int i, double x) {
  static const double table[][2] = { { 1, 2 }, { 3, 5 }, { 7, 11 } };
  return i & 4 ? table[i & 1][0] : x * table[i & 1][0] + table[i & 1][1];
}
APART static const long long *follows_itself(const long long *const *p, long long *sum) { *sum = *p[1]; p = (const long long *const *)p[0]; return (const long long *)p; }
APART static void steps(int *to, const int *from, int n) {
  for (; n > 0; n--, from += 70, to += 3) to[2] = from[0] / 3, to[0] = from[69] / 5, to[1] = from[1] / 7 + from[35];
}
APART static void steps_back(short *to, const short *from, int n) {
  for (; n > 0; n--, from -= 5, to -= 2) to[0] = from[0] % 9 + from[-4], to[-1] = from[3] % 11 + to[2];
}
struct odd { char bytes[43]; };
APART static void copies(struct odd *to, const struct odd *from) { *to = *from; }
struct state { uint32_t low, range, count; };
APART static uint32_t keeps_state(struct state *s, unsigned char *out, const unsigned char *in, int n) {
  for (int i = 0; i < n; i++) s->low += s->range >> 3, s->range = s->range * 5 + in[i], out[i] = s->low, s->count++;
  return s->low ^ s->range;
}
static uint64_t pairs(void) {
  long long wide[4] = { 1, 2, 3, 4 }, sum;
  int a[4] = { -1, -2, -3, -4 }, many[300], to[12];
  short few[40];
  uint64_t h = reads_around(wide, wide + 2);
  h = mix(h, reads_around(wide, wide + 1));
  for (int i = 0; i < 3; i++) h = mix(h, writes_around(a, a + i, i + 20)), writes_over(a, a + i, i), h = mix(mix(h, a[0]), a[1]), h = mix(h, extends(a, a + i));
  for (int i = 0; i < 6; i++) h = mix(h, bits(of_a_table(i, 1.5)));
  const long long *both[] = { wide + 3, wide };
  h = mix(h, *follows_itself(both, &sum)), h = mix(h, sum);
  for (int i = 0; i < 300; i++) many[i] = i * i - 999;
  for (int i = 0; i < 40; i++) few[i] = i * 37 - 500;
  steps(to, many, 4), steps(many + 69, many, 3), steps_back(few + 30, few + 33, zero + 6);
  for (int i = 0; i < 12; i++) h = mix(mix(mix(h, to[i]), many[69 + i]), few[19 + i]);
  struct odd x, y;
  for (int i = 0; i < 43; i++) x.bytes[i] = i + 1;
  copies(&y, &x), copies(&y, &y);
  for (int i = 0; i < 43; i++) h = mix(h, y.bytes[i]);
  union { struct state s; unsigned char bytes[12]; } it = { { 1, 2, 3 } };
  unsigned char out[12];
  h = mix(h, keeps_state(&it.s, out, (unsigned char *)x.bytes, zero + 12));
  h = mix(h, keeps_state(&it.s, it.bytes, it.bytes, 12));
  return mix(h, it.s.count);
}

APART static int either(int a, int b, int c) { if (a < 3 || b == 9 || c > a) return zero + 4; return a - c; }
APART static int all(unsigned a, int b, long long c) { if (a > 2 && b < 0 && c != -31) return zero + 1; return b; }
APART static int of_reals(double a, double b, float c) { if (a < b || !(c >= 1) || a == c) return zero + 2; return 3; }
APART static int guards(const int *p, int a, int b) { if (!p || *p < a || !b || a / b > 1) return zero + 6; return *p; }
APART static int shares(int a, int b, int c) { int k = a * b + c; return c & 1 ? k * 3 + 1 : k * 3 - b; }
APART static int negates(int a, int b) { return -(a > b ? 1 : -1) * 3 + -(a ? 5 : 1000); }
APART static void read_if_written(int *p, int a, int b) { int v = b; if (a) v = *p; *p = v + 1; }
APART static int read_behind_a_call(int *p, int a, void (*leave)(int **), int **slot) { int v = 0; if (a) v = *p; leave(slot); return v + **slot; }
static int spare = 3;
static void replace(int **slot) { *slot = &spare; }
static uint64_t tests(void) {
  static const double reals[] = { -1, 0, 1, 2.5, INFINITY, NAN };
  uint64_t h = 0;
  for (int a = -2; a < 11; a++) for (int b = -2; b < 11; b++) {
    int cell = a, *slot = NULL;
    h = mix(mix(h, either(a, b, a ^ b)), all(a, b, a * 31 * b / 2));
    h = mix(mix(h, guards(a & 1 ? &b : NULL, a, b)), shares(a, b, a + b));
    read_if_written(&cell, b & 1, b);
    h = mix(mix(mix(h, negates(a, b)), cell), read_behind_a_call(b & 1 ? &cell : NULL, b & 1, replace, &slot));
  }
  for (int i = 0; i < 216; i++) h = mix(h, of_reals(reals[i % 6], reals[i / 6 % 6], reals[i / 36]));
  return h;
}

APART static float absolute(float x) { return fabs(x); }
APART static float negative(float x) { return -(double)x; }
APART static float below(float x) { return floor(x); }
APART static float nearest(float x) { return round(x); }
APART static int is_small(float x) { return fabs(x) < 0.5; }
APART static int is_smaller(float x) { return fabs(x) < 0.1; }
APART static int is_below(float x, double y) { return ceil(x) < y; }
APART static long long whole(float x) { return (long long)(double)x; }
APART static uint64_t natural(float x) { return (uint64_t)(double)x; }
APART static long long narrowed(double x) { return (long long)(float)x; }
APART static float distance(float x, float y) { return fabsf(x - y); }
APART static float converts(const int *p, const unsigned *q) { return (float)*p + (float)*q; }
APART static void truncates(int *p, uint64_t *q, float x, double y) { *p = x, *q = y; }
APART static uint64_t halves(long long x, long long y) { return (uint64_t)(x & 0xffffffff) * (y & 0xffffffff) ^ (x >> 32) * (y >> 32) ^ (x >> 32) * (y & 0xffffffff) ^ (x >> 31) * (y >> 40); }
static uint64_t numbers(void) {
  static const float reals[] = { 0, -0.f, 0.1f, -0.1f, 0.49999997f, 0.5f, -0.5f, 2.5f, -8388607.5f, 16777216, 1e18f, 1.5e19f, INFINITY, NAN };
  uint64_t h = 0;
  for (unsigned i = 0; i < sizeof reals / sizeof *reals; i++) {
    float x = reals[i];
    h = mix(mix(mix(mix(h, bits(absolute(x))), bits(negative(x))), bits(below(x))), bits(nearest(x)));
    h = mix(mix(h, is_small(x) + 2 * is_smaller(x) + 4 * is_below(x, 3.0000000001) + 8 * is_below(x, 1)), bits(distance(x, 0.25f)));
    if (fabsf(x) < 9e18f) h = mix(mix(h, whole(x)), narrowed(x + 16777217.));
    if (x >= 0 && x < 1.8e19f) h = mix(h, natural(x));
    int low = i * 0x13579bdf;
    uint64_t high;
    h = mix(mix(h, bits(converts(&low, (unsigned *)&low))), halves(h, mix(h, i)));
    if (fabsf(x) < 2e9f) truncates(&low, &high, x, fabs(x) * 9e9), h = mix(mix(h, low), high);
  }
  return h;
}

APART static void runs_on(int *a, const int *b, int rows, int n) {
  for (int r = 0; r < rows; r++)
    for (int i = 1; i < n; i++) a[i] = a[i - 1] * 3 + b[i + r];
}
APART static int moves_on(int **cell, int *others, int rows, int n) {
  int sum = 0, *p = *cell;
  for (int r = 0; r < rows; r++) {
    for (int i = 0; i < n; i++) sum += *p, *p = sum & 255, p = others + (sum & 3);
    if (r & 1) p = *cell;
  }
  return sum + *p;
}
APART static void writes_some(float *to, const float *from, int n) { for (int i = 0; i < n; i++) if (from[i] > 0) to[i] = from[i] * 3 + i; }
APART static void far_apart(int *p, int n) { for (int i = 0; i < n; i++) p[i] = p[i + 3] + p[i + 300] + p[i + 239] + p[i + 240] + p[i + 51]; }
static uint64_t turns(void) {
  int a[400], others[4] = { 1, 2, 3, 4 }, first = 9, *cell = &first;
  float x[40], y[40];
  for (int i = 0; i < 400; i++) a[i] = i * 7 % 13;
  for (int i = 0; i < 40; i++) x[i] = i, y[i] = i % 3 - 1.f;
  runs_on(a, a + 20, 3, 9), runs_on(a + 40, a + 39, 2, 8), far_apart(a + 50, zero + 37), writes_some(x, y, 37), writes_some(y + 1, y, 30);
  uint64_t h = moves_on(&cell, others, zero + 5, zero + 3);
  for (int i = 0; i < 100; i++) h = mix(mix(h, a[i]), bits(x[i % 40] + y[i % 40]));
  return h;
}

int main(void) {
  for (int turn = 0; turn < 30; turn++) {
    unsigned long long results[] = { pairs(), tests(), numbers(), turns() };
    if (turn % 29 == 0) printf("%llx %llx %llx %llx\n", results[0], results[1], results[2], results[3]);
  }
}
