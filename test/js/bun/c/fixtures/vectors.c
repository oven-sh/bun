#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#define NOINLINE __attribute__((noinline))
#define VECTOR(T, n) T __attribute__((vector_size(sizeof(T) * (n))))

static uint64_t state = 88172645463325252u;
static uint64_t random_bits(void) {
  state ^= state << 13;
  state ^= state >> 7;
  state ^= state << 17;
  return state >> (state & 63) ^ -(state >> 40 & 1);
}
static int mistakes;
static void differs(const char *type, const char *what) {
  if (mistakes++ < 20) printf("%s: %s is wrong\n", type, what);
}

#define LANES(v) (int)(sizeof(v) / sizeof((v)[0]))
#define CHECK(name, value, lane)                         \
  do {                                                   \
    __auto_type got = (value);                           \
    for (int i = 0; i < LANES(got); i++)                 \
      if (got[i] != (__typeof__(got[0]))(lane)) {        \
        differs(name, #value);                           \
        break;                                           \
      }                                                  \
  } while (0)
#define COMPARISONS(name)                    \
  CHECK(name, a == b, -(a[i] == b[i]));      \
  CHECK(name, a != b, -(a[i] != b[i]));      \
  CHECK(name, a < b, -(a[i] < b[i]));        \
  CHECK(name, a <= b, -(a[i] <= b[i]));      \
  CHECK(name, a > b, -(a[i] > b[i]));        \
  CHECK(name, a >= b, -(a[i] >= b[i]))
#define LANE_BY_LANE(name, T, n)                                   \
  __typeof__(a) c = a;                                             \
  c[n - 1] = b[0];                                                 \
  CHECK(name, c, i == n - 1 ? b[0] : a[i]);                        \
  c = a, c[at] = b[0];                                             \
  CHECK(name, c, i == at ? b[0] : a[i]);                           \
  CHECK(name, __builtin_convertvector(a, VECTOR(double, n)), a[i])

#define INTEGERS(T, n)                                                                      \
  typedef VECTOR(T, n) T##x##n;                                                             \
  NOINLINE static void check_##T##x##n(T##x##n a, T##x##n b, int by, int at) {              \
    const char *name = #T "x" #n;                                                           \
    typedef VECTOR(__typeof__(_Generic((T)0, int8_t: (uint8_t)0, int16_t: (uint16_t)0, int32_t: (uint32_t)0, int64_t: (uint64_t)0, default: (T)0)), n) U; \
    CHECK(name, (U)a + (U)b, (uint64_t)a[i] + b[i]);                                        \
    CHECK(name, (U)a - (U)b, (uint64_t)a[i] - b[i]);                                        \
    CHECK(name, (U)a * (U)b, (uint64_t)a[i] * b[i]);                                        \
    CHECK(name, -(U)a, -(uint64_t)a[i]);                                                    \
    CHECK(name, ~a, ~a[i]);                                                                 \
    CHECK(name, a & b, a[i] & b[i]);                                                        \
    CHECK(name, a | b, a[i] | b[i]);                                                        \
    CHECK(name, a ^ b, a[i] ^ b[i]);                                                        \
    CHECK(name, a & ~b, a[i] & ~b[i]);                                                      \
    CHECK(name, (U)a + 3, (uint64_t)a[i] + 3);                                              \
    CHECK(name, (U)a << 3, (uint64_t)a[i] << 3);                                            \
    CHECK(name, a >> 3, a[i] >> 3);                                                         \
    CHECK(name, (U)a << by, (uint64_t)a[i] << by);                                          \
    CHECK(name, a >> by, a[i] >> by);                                                       \
    T##x##n counts = b & (T)(sizeof(T) * 8 - 1), divisor = (b & 63) + 1;                    \
    CHECK(name, (U)a << (U)counts, (uint64_t)a[i] << counts[i]);                            \
    CHECK(name, a >> counts, a[i] >> counts[i]);                                            \
    CHECK(name, a / divisor, a[i] / divisor[i]);                                            \
    CHECK(name, a % divisor, a[i] % divisor[i]);                                            \
    COMPARISONS(name);                                                                      \
    CHECK(name, __builtin_convertvector(a, VECTOR(int8_t, n)), a[i]);                       \
    CHECK(name, __builtin_convertvector(a, VECTOR(uint16_t, n)), a[i]);                     \
    CHECK(name, __builtin_convertvector(a, VECTOR(int32_t, n)), a[i]);                      \
    CHECK(name, __builtin_convertvector(a, VECTOR(uint64_t, n)), a[i]);                     \
    CHECK(name, __builtin_convertvector(a, VECTOR(float, n)), a[i]);                        \
    LANE_BY_LANE(name, T, n);                                                               \
  }
#define FLOATS(T, n)                                                           \
  typedef VECTOR(T, n) T##x##n;                                                \
  NOINLINE static void check_##T##x##n(T##x##n a, T##x##n b, int by, int at) { \
    const char *name = #T "x" #n;                                              \
    CHECK(name, a + b, a[i] + b[i]);                                           \
    CHECK(name, a - b, a[i] - b[i]);                                           \
    CHECK(name, a * b, a[i] * b[i]);                                           \
    CHECK(name, a / (b * b + 1), a[i] / (T)((T)(b[i] * b[i]) + 1));            \
    CHECK(name, -a, -a[i]);                                                    \
    CHECK(name, 2 * a, 2 * a[i]);                                              \
    COMPARISONS(name);                                                         \
    CHECK(name, __builtin_convertvector(a, VECTOR(int32_t, n)), a[i]);         \
    CHECK(name, __builtin_convertvector(a, VECTOR(int64_t, n)), a[i]);         \
    CHECK(name, __builtin_convertvector(a, VECTOR(float, n)), a[i]);           \
    CHECK(name, __builtin_convertvector(a * a, VECTOR(uint32_t, n)), a[i] * a[i]); \
    a /= a - a;                                                                \
    COMPARISONS(name);                                                         \
    a = b;                                                                     \
    LANE_BY_LANE(name, T, n);                                                  \
  }
#define ALL(I, F)                                                                                             \
  I(int8_t, 2) I(uint8_t, 4) I(int8_t, 8) I(int8_t, 16) I(uint8_t, 16) I(uint8_t, 32) I(int16_t, 2)           \
  I(uint16_t, 4) I(int16_t, 8) I(uint16_t, 8) I(int16_t, 16) I(int32_t, 2) I(int32_t, 4) I(uint32_t, 4)       \
  I(uint32_t, 8) I(int32_t, 16) I(int64_t, 1) I(int64_t, 2) I(uint64_t, 2) I(int64_t, 4) F(float, 2)          \
  F(float, 4) F(float, 8) F(float, 16) F(double, 1) F(double, 2) F(double, 4)
ALL(INTEGERS, FLOATS)

#define CALL(T, n, value)                                                \
  {                                                                      \
    T##x##n a, b;                                                        \
    for (int i = 0; i < n; i++) a[i] = value, b[i] = i & 2 ? a[i] : value; \
    check_##T##x##n(a, b, turn % (sizeof(T) * 8), turn % n);             \
  }
#define CALL_INTEGERS(T, n) CALL(T, n, (T)random_bits())
#define CALL_FLOATS(T, n) CALL(T, n, (T)(int16_t)random_bits() / 4)
static void operators(void) {
  for (unsigned turn = 0; turn < 64; turn++) { ALL(CALL_INTEGERS, CALL_FLOATS) }
}

static void print(const char *name, const void *vector, int size) {
  printf("%s", name);
  for (int i = 0; i < size; i++) printf(" %x", ((const uint8_t *)vector)[i]);
  printf("\n");
}
#define PRINT(value)                   \
  do {                                 \
    __auto_type it = (value);          \
    print(#value, &it, sizeof it);     \
  } while (0)
#define S __builtin_shufflevector

NOINLINE static void shuffles(uint8_tx16 a, uint8_tx16 b, int is_last) {
  uint16_tx8 h = (uint16_tx8)a, H = (uint16_tx8)b;
  uint32_tx4 w = (uint32_tx4)a, W = (uint32_tx4)b;
  uint64_tx2 d = (uint64_tx2)a, D = (uint64_tx2)b;
  uint8_tx16 all[] = {
      S(a, a, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0),
      S(a, b, 0, 16, 1, 17, 2, 18, 3, 19, 4, 20, 5, 21, 6, 22, 7, 23),
      S(a, b, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20),
      S(a, b, 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30),
      S(a, b, 31, 3, 17, 3, 0, 9, 30, 2, 2, 16, 15, 29, 1, 1, 20, 7),
      S(a, a, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3),
      (uint8_tx16)S(h, H, 4, 12, 5, 13, 6, 14, 7, 15),
      (uint8_tx16)S(h, H, 0, 9, 2, 11, 4, 13, 6, 15),
      (uint8_tx16)S(h, h, 1, 0, 3, 2, 5, 4, 7, 6),
      (uint8_tx16)S(w, W, 1, 0, 7, 6),
      (uint8_tx16)S(w, W, 4, 1, 2, 3),
      (uint8_tx16)S(w, W, 6, 2, 5, 1),
      (uint8_tx16)S(w, w, 3, 2, 1, 0),
      (uint8_tx16)S(d, D, 1, 2),
      (uint8_tx16)S(d, D, 3, 1),
  };
  if (!is_last) return;
  for (int i = 0; i < LANES(all); i++) print("shuffle", &all[i], 16);
  PRINT(S(w, W, 5, 2));
  PRINT(S(w, W, 0, 1, 2, 3, 4, 5, 6, 7));
  PRINT(S(S(w, W, 7, 6, 5, 4, 3, 2, 1, 0), S(w, W, 0, 1, 2, 3, 4, 5, 6, 7), 1, 9, 6, 14, 3, 3, 15, 0));
}

static int32_tx4 global = {1, 2, 3};
static const struct { char c; floatx4 v[2]; } nested = {1, {{1.5f, 2.5f}, {3, 4, 5, 6}}};
static int32_tx4 folded = (int32_tx4){1, 2, 3, 4} * 3 + 1;
typedef float float3 __attribute__((ext_vector_type(3)));
typedef int int4 __attribute__((ext_vector_type(4)));

static void objects(void) {
  PRINT(global);
  PRINT(nested.v[0] + nested.v[1]);
  PRINT(folded);
  volatile int32_tx4 watched = global;
  watched += 1;
  PRINT(watched);
  int32_tx4 *pointer = &global;
  (*pointer)[3] = 9, pointer[0][0]++, global[1] <<= 4;
  PRINT(global);
  int *lane = (int *)&global + 2;
  *lane = 77;
  PRINT(global);
  PRINT(((int16_tx2){1, 2} + (int16_tx2){3, 4}));
  PRINT(((int64_t)(int32_tx2){1, 2}));
  PRINT((int32_tx2)0x100000002ll);
  PRINT((unsigned __int128)global >> 8);
  PRINT((__int128 __attribute__((vector_size(16))))((unsigned __int128)global >> 8));
  PRINT((int4)5);
  float3 three = {1, 2, 3};
  three *= three;
  printf("%d %d %g %g %g\n", (int)sizeof three, (int)_Alignof(floatx4), three[0], three[1], three[2]);
  struct __attribute__((packed)) { char c; int32_tx4 v; } askew = {1, {2, 3, 4, 5}};
  askew.v += askew.v;
  PRINT(askew);
}

struct one { floatx4 v; };
struct two { floatx4 v, w; };
struct mixed { floatx2 v; int n; };
union either { doublex2 v; double lanes[2]; };
NOINLINE static floatx4 many(floatx4 a, int n, floatx2 b, doublex2 c, floatx4 d, floatx4 e, floatx4 f, floatx4 g,
                             floatx4 h, char k, floatx4 i, floatx2 j, uint8_tx4 l, floatx8 m) {
  return a + d * 2 + e * 3 + f * 4 + g * 5 + h * 6 + i * 7 + S(b, j, 0, 1, 2, 3) + (float)c[1] + (float)(n + k + l[3]) + m[7];
}
NOINLINE static struct two records(struct one a, struct two b, struct mixed c, union either d) {
  return (struct two){a.v + b.w + (float)c.n, b.v * c.v[1] + (float)(d.v * d.v)[1] + (float)d.lanes[0]};
}
NOINLINE static union either swapped(union either it) { return (union either){S(it.v, it.v, 1, 0)}; }
NOINLINE static floatx4 sum(int n, ...) {
  va_list list;
  va_start(list, n);
  floatx4 all = {0};
  while (n--) all += va_arg(list, floatx4), all += (float)va_arg(list, int);
  va_end(list);
  return all;
}
NOINLINE static floatx4 kept_over_calls(floatx4 a, floatx4 b) {
  floatx4 c = a * b, d = sum(1, a, 1);
  return c + d + sum(1, b, 2) + a;
}
static void calls(int is_last) {
  floatx4 v = {1, 2, 3, 4};
  floatx4 a = many(v, 1, (floatx2){5, 6}, (doublex2){7, 8}, v + 1, v + 2, v + 3, v + 4, v + 5, 2, v + 6, (floatx2){9, 10},
                   (uint8_tx4){1, 2, 3, 4}, (floatx8){1, 2, 3, 4, 5, 6, 7, 8});
  struct two b = records((struct one){v}, (struct two){v + 1, v + 2}, (struct mixed){{3, 4}, 5}, (union either){{6, 7}});
  union either c = swapped((union either){{1, 2}});
  floatx4 d = sum(10, v, 1, v, 2, v, 3, v, 4, v, 5, v, 6, v, 7, v, 8, v, 9, v, 10), e = kept_over_calls(v, v + 1);
  if (is_last)
    printf("%g %g %g %g %g %g %g %g %g %g %g %g\n", a[0], a[3], b.v[0], b.v[3], b.w[0], b.w[3], c.lanes[0], c.lanes[1], d[0], d[3], e[0], e[3]);
}

struct __attribute__((aligned(64))) line { char bytes[64]; };
NOINLINE static int rest(const void *p, int align) { return (uintptr_t)p % align; }
NOINLINE static int takes_line(int n, struct line it) { return it.bytes[63] + n; }
NOINLINE static int alignment(int depth) {
  char shifts[depth + 1];
  _Alignas(32) char a = 1;
  _Alignas(128) int b[3] = {2};
  struct line c = {{[63] = 3}};
  floatx8 d = {4};
  shifts[0] = 0;
  return rest(&a, 32) + rest(b, 128) + rest(&c, 64) + rest(&d, _Alignof(floatx8)) + rest(shifts, 1) + a + b[0] +
         takes_line(depth, c) + (int)d[0] + (depth ? alignment(depth - 1) : 0);
}

NOINLINE static uint32_tx4 under_pressure(const uint32_tx4 *in, int turns) {
#define EACH(X) X(0) X(1) X(2) X(3) X(4) X(5) X(6) X(7) X(8) X(9) X(10) X(11) X(12) X(13) X(14) X(15) X(16) X(17) X(18) X(19) \
    X(20) X(21) X(22) X(23) X(24) X(25) X(26) X(27) X(28) X(29) X(30) X(31) X(32) X(33) X(34) X(35)
#define LOAD(n) uint32_tx4 v##n = in[n % 4] + n;
#define MIX(n) last = v##n = (v##n << 7 | v##n >> 25) + last;
#define FOLD(n) last ^= v##n;
  EACH(LOAD)
  uint32_tx4 last = {0};
  while (turns--) { EACH(MIX) }
  EACH(FOLD)
  return last;
}

#define ODD(t, n) typedef t t##n __attribute__((ext_vector_type(n))); \
  static unsigned odd_##t##n(void) { t##n a, b; unsigned h = 0; for (int i = 0; i < n; i++) a[i] = 9 + i * 3 % 11, b[i] = 1 + i % 5; a = a / b + a % b; for (int i = 0; i < n; i++) h = h * 31 + a[i]; return h; }
ODD(char, 17) ODD(short, 9) ODD(int, 5) ODD(int, 11) ODD(unsigned, 7)

int main(void) {
  operators();
  for (int i = 0; i < 30; i++) if (odd_char17() + odd_short9() + odd_int5() + odd_int11() + odd_unsigned7() != 221939788u) mistakes++;
  printf("mistakes %d\n", mistakes);
  uint8_tx16 a, b;
  for (int i = 0; i < 16; i++) a[i] = i, b[i] = i + 16;
  for (int i = 0; i < 30; i++) shuffles(a, b, i == 29), calls(i == 29);
  objects();
  int total = 0;
  for (int i = 0; i < 30; i++) total += alignment(i % 5);
  printf("alignment %d\n", total);
  uint32_tx4 in[4] = {{1, 2, 3, 4}, {5, 6, 7, 8}, {9, 10, 11, 12}, {13, 14, 15, 16}};
  PRINT(under_pressure(in, 100));
}
