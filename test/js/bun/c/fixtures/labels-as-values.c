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

static struct instruction program[] = { { (void *)0, 4 }, { (void *)1, 3 }, { (void *)0, 2 }, { (void *)2, 0 } };
static u64 run_threaded(void) { return threaded(program, 0); }
static u64 run_patched(void) { return patched((unsigned char[]){ 0, 1, 0, 2 }, 0); }
static u64 run_relative(void) { return relative(0) + relative(1) * 100 + relative(2) * 10000; }
static u64 run_ranges(void) { u64 h = 0; for (int i = 0; i < 8; i++) h = h * 16 + ranges(i); return h; }

int main(void) {
  for (int i = 0; i < 2; i++) printf("%ld\n", through_table((unsigned char[]){ 0, 1, 0, 2, 3 }, 200000));
  threaded(program, 4); patched((unsigned char[]){ 2 }, 1);
  REPEAT(run_threaded); REPEAT(run_patched); REPEAT(run_relative); REPEAT(run_ranges);
  printf("%ld\n", behind_many_variables());
}
