#include "repeat.h"

NOINLINE long through_table(const unsigned char *code, long turns) {
  static const void *const table[] = { &&add, &&twice, &&loop, &&end };
  const unsigned char *pc = code; unsigned long acc = 1; double scale = 0.5;
  goto *table[*pc++];
add: acc += 3; goto *table[*pc++];
twice: acc = acc * 2 % 1000003; scale += 0.25; goto *table[*pc++];
loop: if (--turns) pc = code; goto *table[*pc++];
end: return acc + scale;
}

struct instruction { void *handler; long operand; };
NOINLINE long threaded(struct instruction *ip, int link) {
  static void *const handlers[] = { &&add, &&multiply, &&end };
  if (link) { for (int i = 0; i < link; i++) ip[i].handler = handlers[(long)ip[i].handler]; return 0; }
  long acc = 1;
  goto *ip->handler;
add: acc += ip++->operand; goto *ip->handler;
multiply: acc *= ip++->operand; goto *ip->handler;
end: return acc;
}

NOINLINE long patched(const unsigned char *pc, int patch) {
  static void *table[] = { &&one, &&two, &&end };
  long acc = 0;
  if (patch) table[0] = table[1];
  goto *table[*pc++];
one: acc += 1; goto *table[*pc++];
two: acc += 2; goto *table[*pc++];
end: return acc;
}

NOINLINE long relative(int i) {
  static const int offsets[] = { &&a - &&a, &&b - &&a, &&c - &&a };
  goto *(&&a + offsets[i]);
a: return 10;
b: return 20;
c: return 30;
}

NOINLINE long ranges(int i) {
  static void *const table[8] = { [0 ... 7] = &&other, [1] = &&one, [5 ... 6] = &&high };
  goto *table[i];
other: return 1;
one: return 2;
high: return 3;
}

NOINLINE long behind_many_variables(void) {
  int a, b, c, d, e, f, g, h, i, j, k, l, m, n, o, p;
  void *to = &&there;
  goto *to;
there: return 4;
}

NOINLINE int by_way_of_pointers(int k) {
  static void *table[] = { &&even, &&odd };
  static void **pointer = table;
  static long long number = (long long)table;
  int n = 0;
  for (int i = 0; i < 9; i++) {
    goto *(i & 2 ? pointer : (void **)number)[(k + i) & 1];
  even: n += 2; continue;
  odd: n *= 3;
  }
  return n;
}
NOINLINE int known_distance(void) { static const int d[] = { &&b - &&a }; goto *(&&a + d[0]); a: return 1; b: return 2; }
NOINLINE int in_variable(int k) { void *p = k ? &&a : &&b; int n = 0; again: n++; goto *p; a: p = &&b; n *= 5; goto again; b: return n; }
NOINLINE int in_frame(int k) { void *t[] = { &&a, &&b, &&c }; int n = 0; goto *t[k]; a: n++; b: n++; c: return n; }
NOINLINE int known_target(int k) { if (k) goto *&&a; k = 7; a: return k; }
struct state { void *at; int i; };
NOINLINE int resumes(struct state *s) { if (s->at) goto *s->at; for (s->i = 0; s->i < 3; s->i++) { s->at = &&next; return s->i; next:; } s->at = &&end; end: return 9; }
NOINLINE int subroutine(int n) { void *back = &&one; int sum = 0; goto sub; one: back = &&two; n++; goto sub; two: return sum; sub: sum += n * n; goto *back; }
NOINLINE int recurs(int n) { void *p = n ? &&more : &&done; goto *p; more: return n + recurs(n - 1); done: return 0; }
static inline int never_called_before(int x) { static int calls; return x * 2 + (++calls > 0); }
static inline __attribute__((always_inline)) double thrice(double x) { return x * 3; }
NOINLINE double with_callees(const int *p, double x) { void *t[] = { &&a, &&b, &&c }; int y = 1; goto *t[*p++]; a: y = never_called_before(y); goto *t[*p++]; b: x = thrice(x); goto *t[*p++]; c: return x + y; }
NOINLINE int many(unsigned short i) { static const void *const t[65536] = { [0 ... 65535] = &&usual, [9] = &&rare, [100 ... 60000] = &&rare }; goto *t[i]; usual: return 1; rare: return 2; }
static u64 getting_around(void) {
  struct state s = { 0 };
  u64 h = 0;
  for (int i = 0; i < 5; i++) h = mix(h, resumes(&s));
  int all[] = { by_way_of_pointers(0), by_way_of_pointers(1), known_distance(), in_variable(0), in_variable(1), in_frame(0), in_frame(2), known_target(0), known_target(2),
    subroutine(3), recurs(10), with_callees((int[]){ 0, 1, 0, 1, 2 }, 1.5) * 2, many(8), many(9), many(99), many(100), many(60000), many(65535) };
  for (unsigned i = 0; i < sizeof all / sizeof *all; i++) h = mix(h, all[i]);
  return h;
}

static void *found[8];
NOINLINE static int told_apart(int which) {
  static void *const all[] = { &&a, &&b, &&c, &&d, &&e, &&f, &&g, &&h };
  if (which < 0) { for (int i = 0; i < 8; i++) found[i] = all[i]; return 0; }
  goto *all[which];
  a: goto out; b: goto out; c: goto d; d: return 3; e: goto d; f: __builtin_unreachable(); g: __builtin_unreachable(); h: goto a;
  out: return found[0] != 0;
}
static int are_told_apart(void) {
  int same = told_apart(-1);
  for (int i = 0; i < 8; i++) for (int j = 0; j < i; j++) same += found[i] == found[j];
  return same * 100 + told_apart(0) + told_apart(1) + told_apart(2) + told_apart(3) + told_apart(4) + told_apart(7);
}

static struct instruction program[] = { { (void *)0, 4 }, { (void *)1, 3 }, { (void *)0, 2 }, { (void *)2, 0 } };
static u64 run_threaded(void) { return threaded(program, 0); }
static u64 run_patched(void) { return patched((unsigned char[]){ 0, 1, 0, 2 }, 0); }
static u64 run_relative(void) { return relative(0) + relative(1) * 100 + relative(2) * 10000; }
static u64 run_ranges(void) { u64 h = 0; for (int i = 0; i < 8; i++) h = h * 16 + ranges(i); return h; }

int main(void) {
  for (int i = 0; i < 2; i++) printf("%ld\n", through_table((unsigned char[]){ 0, 1, 0, 2, 3 }, 200000));
  threaded(program, 4); patched((unsigned char[]){ 2 }, 1);
  REPEAT(run_threaded); REPEAT(run_patched); REPEAT(run_relative); REPEAT(run_ranges); REPEAT(getting_around);
  printf("%ld\n", behind_many_variables());
  printf("%d\n", are_told_apart());
}
