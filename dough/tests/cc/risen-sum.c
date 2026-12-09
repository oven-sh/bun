// What uses a sum leaves the loop first, then the sum, then what the sum is made of.
#include <stdio.h>

static unsigned long long total;

__attribute__((noinline)) static void take(unsigned long long v, unsigned w) { total = total * 31 + v + w; }

__attribute__((noinline)) unsigned long long turns(unsigned long long a, unsigned b, unsigned c, int n) {
  b += 2;
  for (int i = 0; i < n; i++) {
    if (total & 1) take(__builtin_bswap64(a + b), c * 77);
    else if (total & 2) take(a, i);
    else total += c * 77 + i;
  }
  return a ^ b * 3;
}

int main(int argc, char** argv) {
  printf("%llx\n", turns(0x1122334455ull * argc, 0xfffffff0u + argc, 5 * argc, 9));
  printf("%llx\n", total);
  return 0;
}
