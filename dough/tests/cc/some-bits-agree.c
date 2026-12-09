// Comparisons of some bits, halves of words, and counts that go down.
int printf(const char*, ...);
#define APART __attribute__((noinline))
APART long nothing(unsigned long x) { return (x & ~8ul) == 2 ? x + 1 : x * 3; }
APART int nibble(unsigned x) { if ((x & 0xf0) == 0x30) return x + 1; return x * 3; }
APART int half(int x) { if ((x & 0xf800) != 0xd800) return x + 1; return x * 3; }
APART int counted(int x) { return ((x & 7) == 3) + x; }
APART int upper(int x) { return (x & -16) == -32 ? x : 7; }
APART int least(int x) { return (x & 0x80000001) == 0x80000000 ? x : 7; }
APART long wide(long x) { return (x & -0x7ffffff0l) == -0x80000000l ? x : 7; }
APART int never(int x) { return (x & 6) == 3 ? x : 7; }
APART int either(unsigned long x) { return (x | 1) == 7 ? x : 9; }
APART unsigned low(const unsigned long* p, const char* t) { return t[(unsigned)*p & 7] + (unsigned)p[1]; }
APART int take(unsigned* left) { unsigned n = *left; if (n == 0) return 1; *left = n - 1; return 2; }
APART int take_long(long* left) { long n = *left; if (n != 0) { *left = n - 1; return 2; } return 1; }
APART int take_short(unsigned short* left) { unsigned short n = *left; if (!n) return 1; *left = n - 1; return 2; }

int main(void) {
  unsigned long all = 0;
  for (long i = -70000; i < 70000; i += i > -64 && i < 64 ? 1 : 61) {
    for (int by = 0; by < 40; by += 13) {
      long x = (unsigned long)i << by;
      all = all * 31 + nothing(x) + nibble(x) + half(x) + counted(x) + upper(x) + least(x) + wide(x) + never(x) + either(x);
      unsigned long two[2] = { x, ~x };
      unsigned a = x;
      long b = x;
      unsigned short c = x;
      all = all * 31 + low(two, "abcdefgh") + take(&a) + take_long(&b) + take_short(&c);
      all += a + b + c;
    }
  }
  printf("%lx\n", all);
}
