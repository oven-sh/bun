// Volatile and atomic accesses to a local whose address goes nowhere.
typedef unsigned long long u64;
typedef unsigned u32;
#define APART __attribute__((noinline))
#define PAIR long s[2]; s[0] = a; s[1] = a + 1
APART void dirty(void) { volatile u64 a[64]; for (int i = 0; i < 64; i++) a[i] = 0x107777; }
APART long readVolatile(long a) { PAIR; return *(volatile long*)&s[1]; }
APART long acquire(long a) { PAIR; return __atomic_load_n(&s[1], __ATOMIC_ACQUIRE); }
APART long readRelaxed(long a) { PAIR; return __atomic_load_n(&s[1], __ATOMIC_RELAXED); }
APART long writeVolatile(long a) { PAIR; *(volatile long*)&s[1] = 77; return s[1]; }
APART long release(long a) { PAIR; __atomic_store_n(&s[1], 77, __ATOMIC_RELEASE); return s[1]; }
APART long writeRelaxed(long a) { PAIR; __atomic_store_n(&s[1], 77, __ATOMIC_RELAXED); return s[1]; }
APART long writeInOrder(long a) { PAIR; __atomic_store_n(&s[1], 77, __ATOMIC_SEQ_CST); return s[1]; }
APART long add(long a) { PAIR; __atomic_fetch_add(&s[1], 5, __ATOMIC_SEQ_CST); return s[1]; }
APART long releaseInLoop(long a) {
  PAIR; long sum = 0;
  for (int i = 0; i < a; i++) { sum += s[1]; __atomic_store_n(&s[1], i, __ATOMIC_RELEASE); }
  return sum;
}
APART long releaseAnywhere(long a) {
  long s[4];
  for (int i = 0; i < 4; i++) s[i] = a + i;
  __atomic_store_n(&s[a & 3], 82, __ATOMIC_RELEASE);
  return s[0] + s[1] * 3 + s[2] * 5 + s[3] * 7;
}

typedef union { u64 all[4]; struct { char p[24]; u64 tag; }; } U;
typedef struct { U u; u32 d, c, b, a; } S;
APART U make(int i) { U u = {{0}}; u.all[0] = i; u.tag = i + 3; return u; }
APART u64 afterCopies(int i) {
  char room[48] __attribute__((aligned(16)));
  S s = {0}; s.a = 1; s.u = make(i);
  S t = s, *p = (S*)room; *p = t;
  return __atomic_load_n(&p->u.tag, __ATOMIC_ACQUIRE) + p->u.all[0] + p->a;
}

#define IS(call, value) (dirty(), n++, (call) != (value)) ? n :
int main(void) {
  int n = 0;
  return IS(readVolatile(4), 5) IS(acquire(5), 6) IS(readRelaxed(6), 7) IS(writeVolatile(4), 77) IS(release(4), 77) IS(writeRelaxed(4), 77)
    IS(writeInOrder(4), 77) IS(add(7), 13) IS(releaseInLoop(9), 38) IS(releaseAnywhere(11), 686) IS(afterCopies(2), 8) 0;
}
