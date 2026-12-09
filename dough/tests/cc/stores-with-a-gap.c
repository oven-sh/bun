#include <stdio.h>

__attribute__((noinline)) static void fill(int *restrict to, const int *restrict from, int n) {
  for (int i = 0; i < n; i++) {
    to[i * 2] = from[i] + 1;
    to[i * 2 + 5] = from[i] + 2;
    to[i * 2 + 6] = from[i] + 3;
    to[i * 2 + 7] = from[i] + 4;
  }
}

int main(void) {
  static int to[256], from[100];
  for (int i = 0; i < 100; i++) from[i] = i * 3;
  fill(to, from, 100);
  long sum = 0;
  for (int i = 0; i < 256; i++) sum = sum * 31 % 1000003 + to[i];
  printf("%ld\n", sum);
  return sum != 806640;
}
