// Vectors that are put together from integers, and then stored or taken apart.
typedef unsigned long long u64;
typedef u64 Two __attribute__((vector_size(16)));
typedef unsigned Four __attribute__((vector_size(16)));
typedef struct { void* p; unsigned len, cap; } List;
int printf(const char*, ...);
void* memcpy(void*, const void*, unsigned long);
#ifdef __x86_64__
#define APART __attribute__((noinline, target("sse4.2")))
#else
#define APART __attribute__((noinline))
#endif
APART void born(List* to, void* p, unsigned len, unsigned cap) {
  List it = { 0 };
  Two both = { (u64)p, (u64)cap << 32 };
  memcpy(&it, &both, 16);
  it.len = 0, it.cap = cap, it.len = len;
  *to = it;
}
APART void over(Four* to, Four from, unsigned a, unsigned b) { from[1] = a, from[2] = b, from[1] = b + 1; *to = from; }
APART void all(Four* to, Four from, unsigned a, unsigned b) { from[0] = a, from[3] = b, from[1] = a + b, from[2] = 5; *to = from; }
APART void some(Four* to, unsigned a) { Four it = { 1, 2, 3, 4 }; it[2] = a; *to = it; }
APART void halves(Two* to, u64 a, unsigned b) { Two it = { a, ~a }; ((Four*)&it)[0][3] = b; *to = it; }
APART u64 again(Four from, unsigned a, unsigned b) { from[1] = a, from[3] = b; return from[1] + ((Two)from)[1] + from[0] + ((Two)from)[0]; }
APART u64 twice(Four* to, unsigned a, unsigned b) { Four it = { a, b }; *to = it; it[0] = b; to[1] = it; return it[1]; }

static Four known(unsigned k) { Four it = { 0 }; it[1] = 3, it[3] = 9; return it + k; }
static Four other(unsigned k) { Four it = { 0 }; it[0] = 5, it[2] = 7; return it * k + known(k); }
APART void inlined(Four* to, unsigned k) { *to = other(k) - known(k + 1) + other(k + 2); }

int main(void) {
  u64 sum = 0;
  for (unsigned k = 1; k < 4000000000u; k += k / 2 + 1) {
    List l;
    Four f[2], from = { k, k + 1, k + 2, k + 3 };
    Two t;
#define ADD(x) for (int n = 0; n < 4; n++) sum = sum * 31 + ((unsigned*)&(x))[n]
    born(&l, (void*)(k * 0x100000001ull), k + 5, ~k); ADD(l);
    over(f, from, k * 3, k * 5); ADD(f[0]);
    all(f, from, k * 3, k * 5); ADD(f[0]);
    some(f, k); ADD(f[0]);
    inlined(f, k); ADD(f[0]);
    halves(&t, k * 0x123456789ull, k); ADD(t);
    sum += again(from, k * 7, k * 9) + twice(f, k, ~k); ADD(f[0]); ADD(f[1]);
  }
  printf("%llx\n", sum);
}
