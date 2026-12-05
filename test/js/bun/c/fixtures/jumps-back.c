#include <setjmp.h>
#include <stdio.h>
#include <stdlib.h>

static jmp_buf target;
static int state;

__attribute__((noinline)) static void leave_if(int x) {
  if (x % 3 == 0) longjmp(target, x + 1);
}
// What has not changed since setjmp has its value, wherever the compiler has kept it.
__attribute__((noinline)) static int in_a_loop(int n, int k) {
  int x = k, *p = malloc(sizeof *p), a[4] = { 1, 2, 3, 4 };
  volatile int sum = 0;
  for (volatile int i = 0; i < n; i++) {
    x = (x * 3 + i) & 0xffff;
    int y = x;
    double d = y * 0.5;
    int code = setjmp(target);
    if (code) {
      sum += y + *p + k + state + code + a[1] + (int)d;
      continue;
    }
    int z = y;
    *p = state = i;
    for (int j = 0; j < 5; j++) {
      z = (z * 5 + j) & 0xffff;
      leave_if(j == 3 ? i : 1);
    }
    *p = state = -1;
    sum += z & 255;
  }
  free(p);
  return sum;
}
__attribute__((noinline)) static int deep(int n, int a, int b, int c) {
  if (n == 0) leave_if(0);
  return deep(n - 1, b, c, a + n) + a;
}
__attribute__((noinline)) static int through_frames(int a, int b, int c, double d, double e) {
  int x = a * b, y = b * c, z = c * a;
  if (setjmp(target) == 0) return deep(20, x, y, z);
  return x + y + z + (int)(d * e);
}
__attribute__((noinline)) static void leave(void **buffer) { __builtin_longjmp(buffer, 1); }
__attribute__((noinline)) static int builtin(int n) {
  void *buffer[5];
  volatile int c = 0;
  int k = n * 7;
  if (__builtin_setjmp(buffer)) return k + c;
  c = 5;
  leave(buffer);
  return -1;
}
int main(void) {
  long long a = 0, b = 0, c = 0;
  for (int i = 0; i < 100; i++) a += in_a_loop(i, i), b += through_frames(i, i + 1, i + 2, i, 1.5), c += builtin(i);
  printf("%lld %lld %lld\n", a, b, c);
}
