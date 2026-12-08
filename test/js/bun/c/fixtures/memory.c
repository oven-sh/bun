// Accesses that overlap, or seem to.
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define APART __attribute__((noinline))

static int global, table[8], never_written = 7, *escaped;
static volatile int zero;
struct pair { int a, b; };

APART static int same_or_not(int *p, int *q) { *p = 1; *q = 2; return *p; }
APART static int bytes_of_a_word(uint32_t *p) { *p = 0x01020304; ((uint8_t *)p)[1] = 9; return *p; }
APART static int other_type(float *f, uint32_t *u) { *f = 1.0f; *u += 1; return *f > 1.0f; }
APART static void bump(void) { global++; }
APART static void keep(int *p) { escaped = p; }
APART static void bump_kept(void) { ++*escaped; }
APART static int only_reads(const int *p) { return *p + global; }
APART static int across_calls(void) {
  int kept = 1, own = 1;
  keep(&kept);
  global = 5, bump(), bump_kept();
  own += only_reads(&own);
  return kept * 100 + own * 10 + global;
}
APART static int sum_in_memory(int *sum, const int *from, int n) {
  for (int i = 0; i < n; i++) *sum += from[i];
  return *sum;
}
APART static int counts_in_global(int n) {
  global = 0;
  for (int i = 0; i < n; i++) {
    global += i;
    if (i == 5) bump();
    if (global > 1000) return -global;
  }
  return global;
}
APART static int written_on_some_ways(int *p, int n) {
  for (int i = 0; i < n; i++) if (i & zero) *p = i;
  return n;
}
APART static int read_on_some_ways(const int *p, int n) {
  int sum = 0;
  for (int i = 0; i < n; i++) if (p) sum += *p;
  return sum;
}
APART static int divides_on_some_ways(int a, int b, int n) {
  int sum = 0;
  for (int i = 0; i < n; i++) if (b) sum += a / b;
  return sum;
}
APART static int overwritten(struct pair *p, int x) {
  p->a = 1, p->b = 2;
  if (x) p->a = 3;
  memset(&p->b, 0, 2);
  return p->a;
}
APART static int neighbours(int *p, int i) { p[i] = 1; p[i + 1] = 2; p[2 * i] = 3; return p[i] + p[i + 1] * 10; }
APART static struct pair swapped(struct pair p) { return (struct pair){ p.b, p.a }; }
APART static int pieces(int x) {
  union { uint64_t whole; uint32_t halves[2]; uint8_t bytes[8]; } u = { 0 };
  struct pair p = { x, x + 1 }, q = p, *r = x & 1 ? &p : &q;
  u.halves[1] = x, u.bytes[0] = 5, r->a += 10, q = swapped(q);
  return (int)(u.whole >> 32) + u.bytes[0] + p.a * 3 + q.a * 5 + q.b * 7;
}
APART static int shares_the_stack(int n) {
  int sum = 0;
  for (int i = 0; i < n; i++) {
    { int a[4] = { i, i + 1 }; keep(a); bump_kept(); sum += a[0] + a[3]; }
    { int b[4] = { 9, 9, 9, 9 }; keep(b + 3); bump_kept(); sum += b[0] + b[3]; }
  }
  return sum;
}
APART static int fresh(int n) {
  int *a = malloc(8), *b = calloc(2, 4), *unused = malloc(100);
  a[0] = n, b[1] = n + 1, a[1] = b[0], *unused = 3;
  int *moved = realloc(a, 4096), sum = moved[0] + moved[1] + b[1];
  free(moved), free(b), free(unused);
  return sum;
}
APART static int of_the_last_turn(int n, int k) {
  int sum = 0, *cleared = NULL, *former = NULL;
  for (int i = 0; i < n; i++) {
    int *q = calloc(4, 4);
    if (i >= k) sum += cleared[0];
    q[0] = 5;
    free(cleared);
    cleared = q;
  }
  for (int i = 0; i < n; i++) {
    int *now = malloc(16);
    if (i >= k) sum += former[2];
    now[2] = 7;
    free(former);
    former = now;
  }
  free(cleared), free(former);
  return sum;
}
APART static int by_way_of_numbers(uintptr_t align, uintptr_t off) {
  char a[64], b[8];
  a[0] = 2, b[0] = 3;
  *(char *)((uintptr_t)a / align * align + off) = 5;
  *(char *)((uintptr_t)a + ((uintptr_t)b - (uintptr_t)a) / align * align) = 6;
  return a[0] * 10 + b[0];
}
APART static int moves(char *text) {
  memmove(text + 1, text, 9);
  memmove(text, text + 2, 7);
  memcpy(text + 12, text, 3);
  return text[0] + text[1] * 2 + text[13];
}
APART static int reads_a_line(void) {
  char line[8];
  ungetc('\n', stdin);
  char *same = fgets(line, sizeof line, stdin);
  line[0] = 1, same[0] = 2;
  return line[0];
}
APART static int distance(void) {
  int a[4] = { 0 }, *p = a, *q = table;
  uintptr_t step = (uintptr_t)q - (uintptr_t)p;
  table[1] = 1;
  ((int *)((uintptr_t)p + step))[1] = 2;
  return table[1] + a[1];
}
APART static int shifts_itself(int *p, int n) {
  for (int i = 1; i < n; i++) p[i] = p[i - 1] + 1;
  for (int i = 0; i + 1 < n; i++) p[i] = p[i + 1] * 2;
  return p[0] + p[n - 2] + p[n - 1];
}
APART static int swaps_blocks(int k) {
  int *block = calloc(4, 4);
  if (!k) {
    int *other = calloc(4, 4);
    free(block);
    block = other;
    block[0] = 0;
  }
  free(block);
  return 31;
}
APART static void write_to_what_is_named(const char *text) {
  void *p;
  if (sscanf(text, "%p", &p) == 1) *(int *)p += 5;
}
APART static int by_way_of_text(int k) {
  int x;
  char text[32];
  snprintf(text, sizeof text, "%p", (void *)&x);
  x = k;
  write_to_what_is_named(text);
  return x;
}
static int *from_the_list;
APART static void keep_both(int *named, ...) {
  va_list more;
  va_start(more, named);
  escaped = named, from_the_list = va_arg(more, int *);
  va_end(more);
}
APART static void bump_both(void) { *escaped += 1, *from_the_list += 20; }
APART static int by_way_of_a_list(int k) {
  int x, y;
  keep_both(&x, &y);
  x = y = k;
  bump_both();
  return x + y;
}
typedef float four __attribute__((vector_size(16)));
typedef float four_anywhere __attribute__((vector_size(16), aligned(1)));
APART static int aligned_or_not(const float *p, four k) {
  four v;
  if ((uintptr_t)p % 16 == 0) v = *(const four *)p;
  else v = *(const four_anywhere *)p;
  return (k + v)[1];
}
APART static int aligned_on_some_ways(int at, int n, four sum) {
  static _Alignas(16) float some[8] = { 1, 2, 3, 4, 5, 6, 7, 8 };
  const float *p = some + (at & 3);
  for (int i = 0; i < n; i++)
    if ((uintptr_t)p % 16 == 0) sum += *(const four *)p;
  return sum[0];
}
#define TAG 0x8000000000000000
static int tagged[4] = { 1, 2, 3, 4 };
APART static int untags(uint64_t v) { return *(int *)(v + TAG) * 10 + *(int *)(v - TAG + 4); }
APART static uint64_t tags_a_global(void) { return (uint64_t)tagged + TAG; }
APART static int tags_a_local(void) { int own[2] = { 5, 6 }; return untags((uint64_t)own + TAG); }
APART static void tagged_or_not(uint64_t v, int is_tagged) { if (is_tagged) *(int *)(v + TAG) = 7, *(int *)(v + TAG + 4) = 8; else *(int *)(v + 8) = 9; }
static int far_offsets(void) { tagged_or_not(tags_a_global(), 1), tagged_or_not((uint64_t)tagged, 0); return untags(tags_a_global()) * 1000 + tags_a_local() * 10 + tagged[2]; }

int main(void) {
  static _Alignas(16) float floats[8] = { 1, 2, 3, 4, 5 };
  for (int turn = 0; turn < 30; turn++) {
    int x = 0, y = 0, a[40] = { 1, 2, 3, 4 };
    uint32_t word;
    union { float f; uint32_t u; } both;
    struct pair p;
    char text[] = "abcdefghijklmnop";
    int all[] = {
      same_or_not(&x, &y), same_or_not(&x, &x), bytes_of_a_word(&word), other_type(&both.f, &both.u), across_calls(),
      sum_in_memory(&y, a, 4), sum_in_memory(a + 2, a, 4), counts_in_global(4), counts_in_global(20), counts_in_global(90),
      written_on_some_ways(NULL, 9), read_on_some_ways(NULL, 9), read_on_some_ways(&never_written, 3), divides_on_some_ways(7, 0, 5),
      divides_on_some_ways(7, 2, 5), overwritten(&p, 0), overwritten(&p, 1), p.b, neighbours(a, 0), neighbours(a, 1), neighbours(a, 2),
      pieces(2), pieces(3), shares_the_stack(5), fresh(4), of_the_last_turn(zero + 5, zero + 1), by_way_of_numbers(zero + 1, zero), moves(text), reads_a_line(), distance(), shifts_itself(a, 37),
      swaps_blocks(zero), swaps_blocks(zero + 1), by_way_of_text(zero + 2), by_way_of_a_list(zero + 2), aligned_or_not(floats, (four){ 1, 1 }),
      aligned_or_not(floats + 1, (four){ 1, 1 }), aligned_on_some_ways(zero, 3, (four){ 0 }), aligned_on_some_ways(zero + 1, 3, (four){ 0 }),
      far_offsets(),
    };
    if (turn % 29) continue;
    for (unsigned i = 0; i < sizeof all / sizeof *all; i++) printf("%d ", all[i]);
    puts(text);
  }
}
