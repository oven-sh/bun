#include <stdio.h>
#ifdef _WIN32
#include <malloc.h>
#else
#include <alloca.h>
#endif

/* Often enough for `f` to be optimized on the way. The result has to stay what it was at first. */
#define REPEAT(f) do { \
    unsigned long long first = (f)(); int same = 1; \
    for (int repeat = 0; repeat < 3000; repeat++) same &= (f)() == first; \
    printf("%s %llx %s\n", #f, first, same ? "same" : "CHANGED"); \
  } while (0)
#define NOINLINE __attribute__((noinline))
typedef unsigned long long u64;
static inline u64 mix(u64 h, u64 v) { return (h ^ v) * 0x100000001b3ull + (h >> 41); }
