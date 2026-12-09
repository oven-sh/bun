// What is computed ahead of the test that guards it promises nothing, and no table is read with it.
#define APART __attribute__((noinline))
static const int table[64] = { 3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5, 8, 9, 7, 9, 3, 2, 3, 8, 4, 6, 2, 6, 4, 3, 3, 8, 3, 2, 7, 9, 5 };
APART long far(void) { return 0x7000000000000000; }
APART int leading(unsigned x, long junk) { return x ? table[__builtin_clz(x)] : junk > 0; }
APART int trailing(unsigned long x, long junk) { return x ? table[__builtin_ctzl(x)] : junk > 0; }
APART int quotient(unsigned x, unsigned by) { return by ? table[(x & 63) / by] : -1; }
static inline int chosen(unsigned k) {
  switch (k & 7) { case 0: return 11; case 1: return 5; case 2: return 77; case 3: return 2; case 4: return 19; case 5: return 8; case 6: return 41; }
  return 13;
}
APART int inLoop(unsigned x, int n) { int s = 0; for (int i = 0; i < n; i++) if (x) s += chosen(__builtin_clz(x) >> 2) + table[__builtin_ctz(x)]; else s++; return s; }
APART int scaled(int x, int n) { int s = 0; if (x < 0) return 0; for (int i = 0; i < n; i++) if (x < 8 - i) s += chosen(x * (1 << 28) >> 28); else s++; return s; }
APART long wraps(int x, int c) { if (x < 0) return 0; int r = c ? (x + 100) >> 4 : 7, t = (int)((unsigned)x + 100u) >> 4; return (t < 0) * 1000 + r; }
APART long wrapsInLoop(int x, int c, int n) {
  long s = 0;
  if (x < 0) return 0;
  for (int i = 0; i < n; i++) if (i < c) s += (x + 100) >> 4; else s += ((int)((unsigned)x + 100u) >> 4) < 0;
  return s;
}
#define IS(call, value) (n++, (call) != (value)) ? n :
int main(void) {
  int n = 0;
  return IS(leading(0, far()), 1) IS(leading(1, far()), 5) IS(trailing(0, far()), 1) IS(trailing(4, far()), 4) IS(quotient(9, 0), -1) IS(quotient(10, 2), 9)
    IS(inLoop(0, 3), 3) IS(inLoop(2, 3), 42) IS(scaled(12, 3), 3) IS(scaled(2, 3), 231) IS(wraps(0x7fffffff, 0), 1007) IS(wrapsInLoop(0x7fffffff, 0, 3), 3) 0;
}
