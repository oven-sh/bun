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

int main(void) {
  REPEAT(without_prototypes); REPEAT(constants); REPEAT(packed);
  printf("%ld\n", in_loop());
}
