#include <stdio.h>

struct tail { int n; char bytes[]; };
static struct tail without_braces = {1, 2, 3}, again = {.bytes = "abcd", .bytes[0] = 'x'}, unordered = {.bytes[2] = 'c', .bytes[0] = 'a'};
static int behind = 7;
static int from_literal[] = (int[]){[2] = 6, 7}, from_sized[] = (int[3]){1};
static int cube[][2][4] = {[2 ... 4][0 ... 1][2 ... 3] = 1, [2] = 2, [2][0][2] = 3};
static struct { int a; struct { int b : 3, c[3], d; } in[3]; int e; } rows[] = {[0 ... 2].in[1 ... 2].c[0 ... 1] = 4, 5, 6, 7, [0 ... 1].in[0].b = 3};
static const char *names[4] = {[0 ... 3] = "none", [2] = "two"};
static unsigned tag = "riff"[0] << 8 | "riff"[1];
static struct { int v; } scalar = {(int){9}};

static int sum(const int *p, int n) {
  int all = 0;
  for (int i = 0; i < n; i++) all = all * 3 + p[i] & 0xffffff;
  return all;
}
static int outlives(int n) {
  char *p;
  {
    char array[n];
    p = __builtin_alloca(8);
    array[0] = p[0] = 1;
  }
  __builtin_memset(__builtin_alloca(64), 0, 64);
  return p[0];
}
struct shadowed { char c; };
static int scopes(void) {
  int n = 0;
  if ((n = sizeof(struct shadowed { int i[2]; }))) n += sizeof(struct shadowed { int i[4]; });
  else n = sizeof(struct shadowed);
  while (sizeof(enum { shadowed = 1 }) == 0) {}
  return n * 10 + sizeof(struct shadowed);
}
void declared(int k, int a[1 + k]);

#define NOTHING for (;;) break;
static int behind_many_labels(void) {
  NOTHING NOTHING NOTHING NOTHING NOTHING NOTHING NOTHING NOTHING NOTHING NOTHING NOTHING NOTHING
  struct { int a, b, c; } it = { ({ NOTHING 6; }) };
  return it.a + it.c;
}

static int stores_of_its_own(int never) {
  struct { int a, b, c; } small = { ({ small.b = 5; int seen = small.b; small.b = 0; seen + small.b; }) };
  struct { int v[14], last; } large = { { 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14 }, ({ if (never) large.v[0] = 77; 3; }) };
  return small.a * 100 + small.b * 10 + large.v[0];
}

int main(void) {
  printf("%d %d %s %c%d%c %d\n", without_braces.bytes[0], without_braces.bytes[1], again.bytes, unordered.bytes[0],
         unordered.bytes[1], unordered.bytes[2], behind);
  printf("%d %d %d %d\n", (int)sizeof from_literal, sum(from_literal, 4), (int)sizeof from_sized, sum(from_sized, 3));
  printf("%d %d %d %d\n", (int)sizeof cube, sum(**cube, 40), (int)sizeof rows, sum(&rows->a, sizeof rows / 4));
  printf("%s %s %s %x %d\n", names[0], names[2], names[3], tag, scalar.v);
  int calls = 0, local[3][2] = {[0 ... 2][0 ... 1] = ++calls, [1][0] = 5};
  struct { int a : 4, b; } bits[3] = {[0 ... 2].a = -2, 8};
  printf("%d %d %d %d %d\n", calls, sum(*local, 6), bits[0].a, bits[0].b, bits[2].b);

  int i = 0, j = 0, k = 0;
  void *p = 0;
  j = ++i, (void)(__typeof__((int (*)[k = ++i])p))p;
  __auto_type q = (int (*)[++i])0;
  (void)sizeof(int (*)[++i]), (void)_Alignof(int[++i]), (void)sizeof(int[++i]);
  printf("%d %d %d %d\n", i, j, k, (int)sizeof *q);
  printf("%d %d %d\n", outlives(48), scopes(), ({ __label__ here; here: &&here; }) != 0);
  printf("%d %d\n", behind_many_labels(), stores_of_its_own(0));
}
