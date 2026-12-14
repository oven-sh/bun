#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#define START(function) (thread[i] = CreateThread(0, 0, function, 0, 0, 0))
#define JOIN() WaitForSingleObject(thread[i], INFINITE)
typedef HANDLE thread_t;
typedef DWORD result_t;
#else
#include <pthread.h>
#define START(function) pthread_create(&thread[i], 0, function, 0)
#define JOIN() pthread_join(thread[i], 0)
typedef pthread_t thread_t;
typedef void *result_t;
#endif

enum { THREADS = 4, TURNS = 5000 };
typedef unsigned __int128 u128;
struct three { uint8_t a, b, c; };
struct tagged { int *pointer; uint64_t tag; };
struct large { uint64_t a, b, c; };
struct loose { uint32_t a, b, c, d; };

static int numbers[THREADS * TURNS + 1];
static _Atomic u128 wide;
static u128 plain_wide;
static _Atomic float single;
static _Atomic double twice;
static _Atomic long double extended;
static _Atomic unsigned product = 1;
static int *_Atomic pointer = numbers;
static _Atomic(int *) other_pointer = numbers;
static _Atomic struct three three;
static _Atomic struct tagged tagged = (struct tagged){numbers, 0};
static _Atomic struct large large;
static struct { _Alignas(16) uint32_t pad; struct loose it; } loose;
static int highest, torn;
static uint8_t toggled;

static result_t work(void *unused) {
  for (int i = 0; i < TURNS; i++) {
    wide += (u128)1 << 64 | UINT64_MAX;
    __atomic_fetch_add(&plain_wide, (u128)1 << 63, __ATOMIC_RELAXED);
    single += 1, twice -= 0.5, extended++;
    product *= 3;
    pointer++;
    atomic_fetch_add(&other_pointer, 1);
    __atomic_fetch_max(&highest, i, __ATOMIC_SEQ_CST);
    __atomic_nand_fetch(&toggled, 0xff, __ATOMIC_SEQ_CST);
    struct three t = three;
    while (!atomic_compare_exchange_weak(&three, &t, ((struct three){t.a + 1, t.b + 2, t.c + 3}))) {}
    struct tagged g = atomic_load(&tagged);
    while (!atomic_compare_exchange_strong(&tagged, &g, ((struct tagged){g.pointer + 1, g.tag + 1}))) {}
    struct large l = large;
    while (!atomic_compare_exchange_weak(&large, &l, ((struct large){l.a + 1, l.b + 1, l.c + 1}))) {}
    struct loose o, next;
    __atomic_load(&loose.it, &o, __ATOMIC_ACQUIRE);
    do next = (struct loose){o.a + 1, o.b + 1, o.c + 1, o.d + 1};
    while (!__atomic_compare_exchange(&loose.it, &o, &next, 0, __ATOMIC_SEQ_CST, __ATOMIC_RELAXED));
    if (g.pointer - numbers != (long long)g.tag || l.a != l.c || o.a != o.d) __atomic_store_n(&torn, 1, __ATOMIC_RELAXED);
  }
  return 0;
}

// Two threads take turns.
struct turn { int number, pad; };
static volatile struct turn whole;
static struct { volatile int number; } with_member;
static int plain;
#ifdef __aarch64__
#define BARRIER(x) __asm__ volatile("dmb ish" : "+r"(x) : : "memory")
#else
#define BARRIER(x) __asm__ volatile("mfence" : "+r"(x) : : "memory")
#endif
static void take_turns(int first) {
  long long any = 0;
  for (int i = first; i < 6; i += 2) {
    for (struct turn seen = whole; seen.number != i; seen = whole) {}
    whole = (struct turn){i + 1};
  }
  for (int i = first; i < 6; i += 2) {
    for (__typeof__(with_member) seen = with_member; *(int *)&seen != i; seen = with_member) {}
    with_member = (__typeof__(with_member)){i + 1};
  }
  for (int i = first; i < 6; i += 2) {
    while (plain != i) BARRIER(any);
    plain = i + 1;
    BARRIER(any);
  }
}
static result_t take_odd_turns(void *unused) { take_turns(1); return 0; }

// Each thread writes to elements of its own. One never writes to the counter.
static int marks[256], hits;
static uint8_t owners[256];
static atomic_int arrived, lost;
static __attribute__((noinline)) void mark(int me) { for (int i = 0; i < 256; i++) if (owners[i] == me) marks[i]++; }
static __attribute__((noinline)) void count(int me) { for (int i = 0; i < 256; i++) if (owners[i] == me + 1) hits++; }
static result_t mark_own(void *unused) {
  int me = arrived++;
  while (arrived < 2) {}
  for (int turn = 0; turn < 4 * TURNS; turn++) mark(me), count(me);
  for (int i = me; i < 256; i += 2) if (marks[i] != 4 * TURNS) lost++;
  return 0;
}

static void print(u128 value) { printf("%llx %llx\n", (unsigned long long)(value >> 64), (unsigned long long)value); }

int main(void) {
  thread_t thread[THREADS];
  for (int i = 0; i < THREADS; i++) START(work);
  for (int i = 0; i < THREADS; i++) JOIN();
  int i = 0;
  START(take_odd_turns), take_turns(0), JOIN();
  for (int at = 0; at < 256; at++) owners[at] = at & 1;
  START(mark_own), mark_own(0), JOIN();
  printf("%d %d\n", lost, hits);
  print(wide), print(plain_wide);
  struct three t = three;
  struct tagged g = tagged;
  struct large l = large;
  printf("%g %g %g %x %d %d\n", (double)single, twice, (double)extended, product, (int)(pointer - numbers), (int)(other_pointer - numbers));
  printf("%d %d %d %d %d %d %d %d %d %d\n", t.a, t.b, t.c, (int)g.tag, (int)l.b, (int)loose.it.c, highest, toggled, torn, (int)_Alignof(_Atomic struct tagged));

  print(atomic_exchange(&wide, ~(u128)5)), print(wide++), print(--wide), print(wide <<= 70), print(atomic_fetch_xor(&wide, -1)), print(wide);
  print(__sync_val_compare_and_swap(&plain_wide, 1, 2)), print(__sync_bool_compare_and_swap(&plain_wide, plain_wide, 7));
  print(__sync_lock_test_and_set(&plain_wide, 9)), print(__sync_or_and_fetch(&plain_wide, (u128)3 << 100));
  __sync_lock_release(&plain_wide), print(__atomic_load_n(&plain_wide, __ATOMIC_ACQUIRE));
  atomic_store(&twice, 1.5), atomic_init(&single, 2.5f);
  printf("%g %g %g %g\n", atomic_exchange(&twice, 4), atomic_load(&twice), atomic_load(&single), (double)atomic_exchange(&extended, 1));
  l = atomic_exchange(&large, ((struct large){1, 2, 3}));
  struct large now = large = (struct large){4, 5, 6};
  t = three = (struct three){7, 8, 9};
  printf("%d %d %d %d\n", (int)l.a, (int)now.c, (int)atomic_load(&large).b, atomic_load(&three).b + t.c);
  static _Alignas(4) uint8_t padded[4] = {1, 2, 3, 4};
  t = (struct three){1, 2, 3};
  printf("%d ", atomic_compare_exchange_strong((_Atomic struct three *)padded, &t, ((struct three){5, 6, 7})));
  printf("%d %d %d\n", padded[1], __sync_bool_compare_and_swap(&plain_wide, 0, 4, torn), __atomic_always_lock_free(sizeof loose.it, &loose.it));
  _Atomic _Bool flag = 0;
  _Atomic short narrow = -1;
  flag += 2, narrow >>= 1, narrow /= -1;
  atomic_uintptr_t address = UINTPTR_MAX;
  printf("%d %d %d %d %d %d\n", flag, narrow, address == UINTPTR_MAX, atomic_is_lock_free(&tagged), atomic_is_lock_free(&large), _Generic(+narrow, int: 1));
}
