// The same half of a word, read as two members on two ways.
typedef unsigned u32;
typedef union { struct { u32 a; } one; struct { u32 a, b; } two; unsigned long all; } U;
#define APART __attribute__((noinline))
APART U get(int n) { return (U){ .all = 0x100000006 * n }; }
APART long f(int c, int n) { U v = get(n); long x; if (c) x = v.one.a; else x = v.two.a; return x * 2; }
APART long g(int c, U* p) {
  U v = *p; long x, y; p->all = 0;
  if (c == 3) x = v.one.a; else x = v.two.a;
  if (c == 3) y = 0; else y = v.two.b;
  return x * 2 + y;
}
int main(int n, char** v) { U u = get(n); return f(n, n) != 12 ? 1 : g(n, &u) != 13 ? 2 : 0; }
