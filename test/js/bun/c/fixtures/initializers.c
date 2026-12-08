#include <stdarg.h>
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

static int x = 3, y = 4;
static int *pointers[65536] = {[0 ... 65535] = &x, [7] = &y, [100 ... 60000] = &y};
static struct { int a; int *p; } members[30000] = {[0 ... 29999].p = &x, [5 ... 29990].a = 2, [10 ... 20000].p = &y};
static int in_a_row(int k, int v) { int a[5000] = {[0 ... 4999] = v, [5] = 1}; return a[k]; }
static int apart(int k, int v) { struct { int a; char b; int c : 3; } a[200] = {[1 ... 198].b = v, [2 ... 190].c = 2, [3 ... 5].a = v + 1}; return a[k].a + a[k].b * 10 + a[k].c * 100; }
static int square(int i, int j, int v) { short a[20][20] = {[1 ... 18][2 ... 17] = v}; return a[i][j]; }
struct node { int n; struct node *kids; int *numbers; };
#define KIDS(...) (struct node[]){ __VA_ARGS__, { 0 } }
static struct node tree[] = {
  { 1, KIDS({ 2, KIDS({ 3, KIDS({ 4, KIDS({ 5, KIDS({ 6, 0, (int[]){ 7, 8 } }, { 7, 0, &x }) }, { 8 }), (int[]){ [1] = 3, 4 } }, { 9, KIDS({ 10 }) }) }, { 11 }) }, { 12 }) },
  { 13, KIDS([1] = { 15 }, [0] = { 14, KIDS({ 16, KIDS({ 17, KIDS({ 18 }) }) }) }, { 19 }) }, { 0 } };
static unsigned walk(const struct node *n, unsigned depth) { unsigned h = 0; for (; n && n->n; n++) h = h * 31 + n->n * depth + (n->numbers ? *n->numbers : 0) + walk(n->kids, depth + 1); return h; }
static struct far { _Alignas(64) char c; struct far *next; } *chain[] = { (struct far[]){ { 1, (struct far[]){ { 2, (struct far[]){ { 3, (struct far[]){ { 4 } } } } } } } } };
static int along(struct far *it) { return it ? it->c + (int)((unsigned long long)it % 64) + along(it->next) : 0; }
static double from_wide = (__int128)1 << 100; static float from_unsigned = (unsigned __int128)-1 >> 1; static __int128 to_wide = -0x1.8p100, from_long = 0x1p120L;
struct with_list { va_list list; int n; } zeroed = { 0 };
static int add_up(int n, ...) { struct with_list it = { 0 }; va_start(it.list, n); while (n--) it.n += va_arg(it.list, int); va_end(it.list); return it.n; }
struct nothing {};
static struct { struct nothing a; int b, c; } behind_nothing = { 5, 6 }; static struct { int z[0]; int b; } behind_no_elements = { 5, 7 };

int main(void) {
  printf("%u %d %d %d %llx %llx %d %d\n", walk(tree, 1), along(*chain), from_wide == 0x1p100, from_unsigned == 0x1p127, (long long)(to_wide >> 64), (long long)(from_long >> 64),
         zeroed.n + add_up(9, 1, 2, 3, 4, 5, 6, 7, 8, 9), behind_nothing.b * 100 + behind_nothing.c * 10 + behind_no_elements.b);
  printf("%d %d %d %d %d %d %d %d %d\n", *pointers[0], *pointers[7], *pointers[99], *pointers[100], *pointers[60001], *members[9].p, *members[10].p, members[4].a, members[29990].a);
  printf("%d %d %d %d %d %d %d %d %d %d %d %d\n", in_a_row(0, 7), in_a_row(5, 7), in_a_row(4999, 8), apart(0, 3), apart(1, 3), apart(4, 3), apart(190, 3), apart(199, 3),
         square(0, 5, 2), square(1, 2, 2), square(18, 17, 2), square(18, 18, 2));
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
