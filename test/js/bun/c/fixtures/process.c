#define _GNU_SOURCE
#include "repeat.h"
#include <dlfcn.h>
#include <errno.h>
#include <fenv.h>
#include <limits.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static atomic_long total; static _Thread_local long own = 5; static long guarded; static atomic_flag lock = ATOMIC_FLAG_INIT;
NOINLINE static long step(long x) { return x * 3 % 1001; }
static void *work(void *start) {
  long x = (long)start;
  for (int i = 0; i < 20000; i++) {
    x = step(x + i); own++; atomic_fetch_add(&total, 2); total -= 1;
    while (atomic_flag_test_and_set(&lock)) sched_yield();
    guarded++; atomic_flag_clear(&lock);
  }
  return (void *)(x + own);
}

static volatile sig_atomic_t signals;
static void handler(int number) { signals += number == SIGUSR1; }
static int descending(const void *a, const void *b) { return *(const int *)b - *(const int *)a; }
static u64 in_child(void) { return step(77) + 1; }
static u64 keeps_errno(void) { errno = 33; step(1); return errno; }
/* Each calls a function that nothing has called yet. */
NOINLINE static long number(const char *s) { return strtol(s, 0, 10); }
NOINLINE static size_t span(const char *s) { return strspn(s, "./"); }
NOINLINE static size_t other_span(const char *s) { return strcspn(s, "./"); }
static void error_of_loader(void) {
  printf("%d ", dlerror() == 0);
  dlopen("./no-such-library", RTLD_NOW);
  number("1");
  const char *error = dlerror();
  span("./a");
  printf("%d ", error && strstr(error, "no-such-library"));
  printf("%d ", dlerror() == 0);
#if defined __GLIBC__ || defined __APPLE__
  dlopen("./no-such-library", RTLD_NOW);
  other_span("a.");
#endif
  dlopen(0, RTLD_NOW);
  printf("%d ", dlerror() == 0);
  printf("%d ", dlsym(RTLD_NEXT, "strlen") != 0);
  printf("%d ", dlsym(RTLD_DEFAULT, "dlopen") == (void *)dlopen && dlsym(RTLD_DEFAULT, "dlerror") == (void *)dlerror);
  printf("%d\n", !dlsym(RTLD_DEFAULT, "no_such_symbol") && strstr(dlerror(), "no_such_symbol"));
}
static u64 folded(void) { static const double tenth = 1.0 / 10.0; double literal = 0.1; u64 a, b; memcpy(&a, &tenth, 8); memcpy(&b, &literal, 8); return mix(a, b); }
static u64 atomics(void) {
  signed char c = 1; short s = -2; int i = 3; long l = 4, expected = 9; void *p = 0;
  u64 h = mix(__atomic_fetch_add(&c, 127, 5), __atomic_sub_fetch(&s, 32767, 5));
  h = mix(mix(h, __atomic_exchange_n(&i, -1, 5)), __atomic_compare_exchange_n(&l, &expected, 7, 0, 5, 5));
  h = mix(mix(h, __sync_val_compare_and_swap(&i, -1, -5)), __sync_bool_compare_and_swap(&p, 0, &c) + __sync_fetch_and_xor(&l, 6) + __atomic_or_fetch(&c, 3, 0));
  return mix(h, c + s + (unsigned)i + l + expected);
}

static u64 atomic_operators(void) {
  _Atomic double d = 1.5; _Atomic float f; _Atomic unsigned char c = 250; _Atomic short s = -3; signed char n = -3, seen = -3;
  f = 2.5f; d += f; d *= 4; f /= 2;
  u64 h = mix(mix(d, f * 4), c += 10);
  h = mix(mix(mix(h, s *= 20000), s <<= 1), c--);
  return mix(mix(h, __atomic_compare_exchange_n(&n, &seen, 7, 0, 5, 5)), __sync_val_compare_and_swap(&n, 3, 9) + n);
}
static _Atomic unsigned product = 1;
static void *multiply(void *unused) { for (int i = 0; i < 20000; i++) product *= 3; return 0; }

static int order; static _Alignas(256) _Thread_local char aligned;
__attribute__((constructor)) static void third(void);
__attribute__((constructor)) static void third(void) { order = order * 10 + 3; }
__attribute__((constructor(200))) static void second(void) { order = order * 10 + 2; }
__attribute__((constructor(101))) static void first(void) { order = order * 10 + 1; }
__attribute__((constructor)) void sync(void);

static void *nothing(void *it) { return it; }

/* The C library uses these in place of its own. */
#ifdef __linux__
int optind, opterr = 0; char *optarg, *__progname;
#else
#define __progname getprogname()
#endif
#ifdef __GLIBC__
#include <argp.h>
#include <error.h>
static int calls;
static void version(FILE *to, struct argp_state *state) { calls += 10; }
static void name(void) { calls++; }
void (*argp_program_version_hook)(FILE *, struct argp_state *) = version;
void (*error_print_progname)(void) = name;
static int hooks(void) {
  FILE *former = stderr; stderr = fopen("/dev/null", "w");
  error(0, 0, "x"), argp_parse(0, 2, (char *[]){"x", "--version", 0}, ARGP_NO_EXIT, 0, 0);
  fclose(stderr); stderr = former;
  return calls;
}
#else
static int hooks(void) { return 11; }
#endif
static void variables_of_library(void) {
  int first = getopt(4, (char *[]){"x", "-a", "value", "rest", 0}, "a:");
  printf("%c %s %d %d %d\n", first, optarg, optind, __progname != 0, hooks());
}

int main(void) {
  variables_of_library();
  printf("%d %ld\n", order, (long)&aligned & 255);
  pthread_attr_t small; pthread_attr_init(&small); pthread_attr_setstacksize(&small, PTHREAD_STACK_MIN);
  pthread_t threads[4];
  printf("%d\n", pthread_create(threads, &small, nothing, 0) || pthread_join(*threads, 0));
  pthread_attr_setstacksize(&small, 1 << 17);
  for (long i = 0; i < 4; i++) pthread_create(&threads[i], &small, work, (void *)i);
  for (int i = 0; i < 4; i++) { void *result; pthread_join(threads[i], &result); printf("%ld ", (long)result); }
  printf("%ld %ld %ld\n", (long)total, guarded, own);

  signal(SIGUSR1, handler);
  for (int i = 0; i < 2000; i++) raise(SIGUSR1);
  int numbers[3000];
  for (int i = 0; i < 3000; i++) numbers[i] = i * 7919 % 3001;
  qsort(numbers, 3000, sizeof *numbers, descending);
  printf("%d %d %d %d\n", signals, numbers[0], numbers[1500], numbers[2999]);

  error_of_loader();
  REPEAT(keeps_errno); REPEAT(atomics); REPEAT(atomic_operators);
  for (int i = 0; i < 4; i++) pthread_create(&threads[i], 0, multiply, 0);
  for (int i = 0; i < 4; i++) pthread_join(threads[i], 0);
  printf("%u\n", product);
  fflush(stdout);
  pid_t child = fork();
  if (!child) { REPEAT(in_child); fflush(stdout); _exit(9); }
  int status; waitpid(child, &status, 0);
  printf("%d\n", WEXITSTATUS(status));

  fesetround(FE_DOWNWARD);
  REPEAT(folded);
  printf("%d\n", fegetround() == FE_DOWNWARD);
}
