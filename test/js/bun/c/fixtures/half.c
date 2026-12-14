#include <stdint.h>
#include <stdio.h>
#include <string.h>

#define NOINLINE __attribute__((noinline))
typedef _Float16 half;
typedef __bf16 brain;
typedef half halfx8 __attribute__((vector_size(16)));
typedef half halfx4 __attribute__((vector_size(8)));
typedef float floatx4 __attribute__((vector_size(16)));

static uint64_t hash = 1;
static void mix(const void *bytes, int size) {
  for (int i = 0; i < size; i++) hash = (hash ^ ((const uint8_t *)bytes)[i]) * 1099511628211u;
}
#define MIX(value)                                 \
  do {                                             \
    __typeof__(value) it = (value);                \
    mix(it != it ? "" : (void *)&it, it != it ? 1 : sizeof it); \
  } while (0)
static void print(const char *name) { printf("%s %llx\n", name, (unsigned long long)hash), hash = 1; }

NOINLINE static void from(uint16_t bits) {
  half x;
  brain y;
  memcpy(&x, &bits, 2), memcpy(&y, &bits, 2);
  MIX((float)x); MIX((double)x); MIX((double)(long double)x); MIX((float)y); MIX((double)y);
  MIX(-x); MIX(!x); MIX(x ? 1 : 2); MIX((_Bool)x); MIX((half)(float)y); MIX((brain)(float)x);
  if (x < 65536 && x > -65536) { MIX((int)x); MIX((long long)x); }
  MIX(!!__builtin_isnan(x)); MIX(!!__builtin_isinf(x)); MIX(!!__builtin_isnormal(x)); MIX(!!__builtin_signbit(x));
}
NOINLINE static void to(uint64_t bits) {
  uint32_t single = (bits & 0x87fff800) | 0x30000000 | (bits >> 40 & 1);
  uint64_t twice = (bits & 0x81ffff0000000000) | 0x3e00000000000000 | (bits >> 3 & 1);
  float f;
  double d;
  memcpy(&f, &single, 4), memcpy(&d, &twice, 8);
  MIX((half)f); MIX((half)d); MIX((half)(long double)d); MIX((brain)f);
  MIX((half)(int16_t)bits); MIX((half)(int32_t)(bits >> 44)); MIX((half)(bits >> (bits & 63)));
}
NOINLINE static void compute(uint64_t bits) {
  half a, b, in_memory[2];
  brain x, y;
  memcpy(&a, &bits, 2), memcpy(&b, (char *)&bits + 2, 2), memcpy(&x, &bits, 2), memcpy(&y, (char *)&bits + 2, 2);
  MIX(a + b); MIX(a - b); MIX(a * b); MIX(a / b); MIX(a < b); MIX(a >= b); MIX(a == b); MIX(a != b);
  MIX(a + 1); MIX(a * 2.0f); MIX(a / 3.0); MIX(bits & 1 ? a : b); MIX(bits & 2 ? a : 1.5f);
  MIX(x + y); MIX(x * y); MIX(x < y);
  half t = a;
  t += b; MIX(t); t *= a; MIX(t); t++; MIX(t); MIX(t--); MIX(--t);
  in_memory[bits & 1] = a, in_memory[~bits & 1] = b;
  in_memory[1] -= a, in_memory[0]++;
  MIX(in_memory[0]); MIX(in_memory[1]);
}

struct three { half a, b, c; };
struct mixed { half a; char c; half b; };
NOINLINE static half many(int a, half b, double c, half d, half e, half f, half g, half h, half i, half j, half k, char l, half m, brain n) {
  return a + b + c + d + e + f + g + h + i + j + k + l + m * 2 + (float)n;
}
NOINLINE static struct three records(struct three x, struct mixed y) { return (struct three){x.c + y.b, x.b, x.a * y.a}; }
NOINLINE static halfx8 product(halfx8 a, halfx8 b) { return a * b; }

static half constants[] = {1.5f16, -0.0f16, 65504.0f16, 1e-7f16, 0.1, 3, 1.0f / 3, (half)2 + (half)3, 2049, 2051};
static brain others[] = {1.5, 0.1f, 3, 1e38f};

int main(void) {
  for (unsigned i = 0; i < 65536; i++) from(i);
  print("from");
  uint64_t state = 88172645463325252u;
  for (int i = 0; i < 20000; i++) state ^= state << 13, state ^= state >> 7, state ^= state << 17, to(state);
  print("to");
  for (int i = 0; i < 20000; i++) state ^= state << 13, state ^= state >> 7, state ^= state << 17, compute(state);
  print("compute");
  for (int i = 0; i < 30; i++) {
    struct three r = records((struct three){1, 2, i}, (struct mixed){4, 5, 6});
    halfx8 p = product((halfx8){1, 2, 3, 4, 5, 6, 7, i}, (halfx8){0.5, 9, -1, 4, 2, 2, 2, 100});
    halfx4 q = __builtin_convertvector(__builtin_convertvector(((halfx4){1, 2.5, -3, i}), floatx4) / 3, halfx4);
    MIX(many(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, i, 14)); MIX(r.a); MIX(r.b); MIX(r.c);
    mix(&p, 16), mix(&q, 8);
  }
  print("calls");
  for (unsigned i = 0; i < sizeof constants / 2; i++) printf("%.9g ", (double)constants[i]);
  for (unsigned i = 0; i < sizeof others / 2; i++) printf("%.9g ", (double)others[i]);
  half a = 1.5f16;
  __fp16 stored = 2.5f;
  printf("\n%d %d %d %d %d %g\n", (int)sizeof(a * a), _Generic(a * a, half: 1, float: 2), _Generic(a + 1, half: 1, float: 2),
         _Generic(a + 1.f, half: 1, float: 2), _Generic(stored * stored, half: 1, float: 2), (double)(stored * a));
  printf("%g %g %g %d\n", (double)__FLT16_MAX__, (double)__FLT16_MIN__, (double)__FLT16_DENORM_MIN__, __FLT16_MANT_DIG__);
}
