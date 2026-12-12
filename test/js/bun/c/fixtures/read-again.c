#include "repeat.h"

/* A function means the same when it is read again, when more is known and calls are inlined. */
static volatile int never;
static int one_argument(); int another();
static u64 without_prototypes(void) {
  extern int another();
  if (never) return one_argument() + another(1, 2, 3);
  return one_argument(4) * 10 + another(5);
}
static int one_argument(int a) { return a; }
int another(int a) { return a; }

static inline int minus(void) { return -1; }
static inline int four(void) { return 4; }
static inline void *null(void) { return 0; }
#define IS_CONSTANT(x) (sizeof(int) == sizeof *(1 ? (void *)((long)(x) & 0) : (int *)8))
static u64 constants(void) {
  if (never) { int negative[minus()]; return negative[0]; }
  int a[four()], b[sizeof(four())], *p = a;
  return mix(sizeof a + sizeof b, IS_CONSTANT(sizeof a) | IS_CONSTANT(sizeof b) << 1 | IS_CONSTANT(four()) << 2
    | _Generic(never ? p : null(), void *: 8, int *: 0) | _Generic(never ? null() : p, void *: 16, int *: 0) | _Generic(never ? p : (void *)0, void *: 32, int *: 0));
}
#pragma pack(push, 2)
#pragma pack(push, 1)
static u64 packed(void) {
  struct { char a; int b; } before;
#pragma pack(pop)
  struct { char a; int b; } behind;
  return sizeof before * 16 + sizeof behind;
}
#pragma pack(pop)
static long in_loop(void) {
  __auto_type step = __builtin_choose_expr(IS_CONSTANT(four()), 1.5, 2);
  long sum = 0;
  for (int i = 0; i < 300000; i++) sum += step * four();
  return sum;
}
#define COUNTS(call) { static char small = 1; int below = n ? call(n - 1) : 0; static long long large = 1000; return below + small++ + large++; }
static inline __attribute__((always_inline)) int itself(int n) COUNTS(itself)
static inline int asks(int n) { n += __builtin_constant_p(n) * never; COUNTS(asks) }
int by_another(int);
static inline __attribute__((always_inline)) int other(int n) { return by_another(n); }
int by_another(int n) COUNTS(other)
static int while_it_is_read(void) {
  int (*volatile all[])(int) = {itself, asks, by_another}, sum = 0;
  for (int i = 0; i < 30; i++) sum += all[i % 3](i % 4);
  return sum;
}
static int label(void) __asm__("of_static");
#ifdef __ELF__
__asm__(".pushsection .text\nof_static: ret\n.popsection");
#else
static int label(void) { return 0; }
#endif

int main(void) {
  REPEAT(without_prototypes); REPEAT(constants); REPEAT(packed);
  printf("%ld %d\n", in_loop(), while_it_is_read());
  label();
}
