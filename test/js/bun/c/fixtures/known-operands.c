// What is computed with an operand that the compiler knows has to equal what is computed with one that it does not.
#include <stdint.h>
#include <stdio.h>

static const uint64_t values[] = {
  0, 1, 2, 3, 5, 6, 7, 9, 10, 63, 64, 127, 128, 255, 256, 641, 1000, 32767, 32768, 65535, 65536, 0x7ffffffe, 0x7fffffff,
  0x80000000, 0x80000001, 0xfffffffe, 0xffffffff, 0x100000000, 0x123456789abcdef, 0x7ffffffffffffffe, 0x7fffffffffffffff,
  0x8000000000000000, 0x8000000000000001, 0xaaaaaaaaaaaaaaaa, 0xfffffffffffffff9, 0xfffffffffffffffe, 0xffffffffffffffff,
};
#define COUNT (sizeof values / sizeof *values)
static int wrong, checked;

static void report(const char *what, uint64_t x, uint64_t got, uint64_t expected) {
  checked++;
  if (got != expected && wrong++ < 10)
    printf("%s, x = %llx: %llx, not %llx\n", what, (unsigned long long)x, (unsigned long long)got, (unsigned long long)expected);
}
#define WITH(T, c, e) do { \
    volatile T hidden = (T)(c); \
    uint64_t got, expected; \
    { const T k = (T)(c); got = (uint64_t)(e); } \
    { T k = hidden; expected = (uint64_t)(e); } \
    report(#T " " #e " for " #c, (uint64_t)x, got, expected); \
  } while (0)

#define DIVISORS(X, T) X(T, 1) X(T, 2) X(T, 3) X(T, 5) X(T, 6) X(T, 7) X(T, 10) X(T, 12) X(T, 14) X(T, 16) X(T, 25) X(T, 28) X(T, 100) \
  X(T, 125) X(T, 127) X(T, 641) X(T, 1000) X(T, 65536) X(T, 65537) X(T, 1000000007) X(T, 0x7fffffff) X(T, -2) X(T, -3) X(T, -7) X(T, -16) X(T, -100)
#define WIDE_DIVISORS(X, T) X(T, 0x80000000) X(T, 0xffffffff) X(T, 0x100000001) X(T, 1000000000000) X(T, 0x7fffffffffffffff) X(T, 0x8000000000000000)
#define DIVIDE(T, c) WITH(T, c, x / k); WITH(T, c, x % k); WITH(T, c, x % k == 0); WITH(T, c, x / k * k);
#define MULTIPLY(T, c) WITH(T, c, x * k); WITH(T, c, x * k + y); WITH(T, c, y - x * k); WITH(T, c, (x + k) * k);
#define COUNTS(X, T) X(T, 0) X(T, 1) X(T, 2) X(T, 3) X(T, 4) X(T, 7) X(T, 8) X(T, 15) X(T, 16) X(T, 24) X(T, 31)
#define WIDE_COUNTS(X, T) X(T, 32) X(T, 33) X(T, 48) X(T, 56) X(T, 63)
#define SHIFT_RIGHT(T, c) WITH(T, c, x >> k); WITH(T, c, (x >> k) & 1); WITH(T, c, (x >> k) & 255); WITH(T, c, (uint64_t)(x >> k) + y); \
  WITH(T, c, (x >> k) ^ y); WITH(T, c, (int8_t)(x >> k)); WITH(T, c, (uint16_t)(x >> k)); WITH(T, c, (x >> k) != 0); WITH(T, c, (x & 0xff0) >> k);
#define SHIFT_LEFT(T, c) WITH(T, c, x << k); WITH(T, c, (x << k) | y); WITH(T, c, (x << k) >> k); WITH(T, c, (x >> k) << k); \
  WITH(T, c, y - (x << k)); WITH(T, c, (x << k) | (x >> (-k & (sizeof x * 8 - 1)))); WITH(T, c, x & (((T)1 << k) - 1)); \
  WITH(T, c, (x & ~((T)15 << k)) | ((y & 15) << k)); WITH(T, c, (x & ((T)1 << k)) != 0); WITH(T, c, (T)(uint8_t)x << k);
#define MASKS(X, T) X(T, 0) X(T, 1) X(T, 3) X(T, 0xf0) X(T, 255) X(T, 0xff00) X(T, 0xffff) X(T, 0x55555555) X(T, 0x7fffffff) X(T, 0x80000000) \
  X(T, 0xfffff000) X(T, 0xffffffff) X(T, 0xff00ff00ff00ff00) X(T, 0x8000000000000000) X(T, -256) X(T, -2) X(T, -1) X(T, 4095) X(T, 4096) X(T, 4097)
#define COMBINE(T, c) WITH(T, c, x & k); WITH(T, c, x | k); WITH(T, c, x ^ k); WITH(T, c, (x & k) == k); WITH(T, c, (x & k) != 0); \
  WITH(T, c, (x | k) & y); WITH(T, c, (x & k) | (y & ~k)); WITH(T, c, (x ^ k) & k); WITH(T, c, ~x & k);
#define ADD(T, c) WITH(T, c, x + k); WITH(T, c, x - k); WITH(T, c, k - x); WITH(T, c, x + k < x); WITH(T, c, x + k == y); WITH(T, c, (T)(x - k) <= 9);
#define COMPARE(T, c) WITH(T, c, x < k); WITH(T, c, x <= k); WITH(T, c, x > k); WITH(T, c, x >= k); WITH(T, c, x == k); WITH(T, c, x < k ? x : k); \
  WITH(T, c, x > k ? y : x); WITH(T, c, x == k || y == k); WITH(T, c, x > k && y < k); WITH(T, c, (uint8_t)x < k); WITH(T, c, (int16_t)x > k); \
  WITH(T, c, x != k ? 5 : 6); WITH(T, c, x < k ? -1 : 0); WITH(T, c, x >= k ? y + 1 : y);

#define FOR(T, name, ...) __attribute__((noinline)) static void name(T x, T y) { __VA_ARGS__ }
FOR(int32_t, divide_i32, DIVISORS(DIVIDE, int32_t))
FOR(uint32_t, divide_u32, DIVISORS(DIVIDE, uint32_t))
FOR(int64_t, divide_i64, DIVISORS(DIVIDE, int64_t) WIDE_DIVISORS(DIVIDE, int64_t))
FOR(uint64_t, divide_u64, DIVISORS(DIVIDE, uint64_t) WIDE_DIVISORS(DIVIDE, uint64_t))
FOR(uint8_t, divide_u8, DIVISORS(DIVIDE, int32_t))
FOR(int16_t, divide_i16, DIVISORS(DIVIDE, int32_t))
FOR(uint32_t, multiply_u32, DIVISORS(MULTIPLY, uint32_t))
FOR(uint64_t, multiply_u64, DIVISORS(MULTIPLY, uint64_t) WIDE_DIVISORS(MULTIPLY, uint64_t))
FOR(int32_t, shift_i32, COUNTS(SHIFT_RIGHT, int32_t))
FOR(uint32_t, shift_u32, COUNTS(SHIFT_RIGHT, uint32_t) COUNTS(SHIFT_LEFT, uint32_t))
FOR(int64_t, shift_i64, COUNTS(SHIFT_RIGHT, int64_t) WIDE_COUNTS(SHIFT_RIGHT, int64_t))
FOR(uint64_t, shift_u64, COUNTS(SHIFT_RIGHT, uint64_t) WIDE_COUNTS(SHIFT_RIGHT, uint64_t) COUNTS(SHIFT_LEFT, uint64_t) WIDE_COUNTS(SHIFT_LEFT, uint64_t))
FOR(int32_t, bits_i32, MASKS(COMBINE, int32_t) MASKS(COMPARE, int32_t))
FOR(uint32_t, bits_u32, MASKS(COMBINE, uint32_t) MASKS(ADD, uint32_t) MASKS(COMPARE, uint32_t))
FOR(int64_t, bits_i64, MASKS(COMBINE, int64_t) MASKS(COMPARE, int64_t))
FOR(uint64_t, bits_u64, MASKS(COMBINE, uint64_t) MASKS(ADD, uint64_t) MASKS(COMPARE, uint64_t))

#define NUMBERS(X, T) X(T, 0.0) X(T, -0.0) X(T, 1.0) X(T, -1.0) X(T, 2.0) X(T, 0.5) X(T, 3.0) X(T, 1e30) X(T, __builtin_inf()) X(T, __builtin_nan(""))
static uint64_t bits(double d) {
  union { double d; uint64_t u; } it = { d };
  return d != d ? 1 : it.u;
}
#define FLOATING(T, c) WITH(T, c, bits(f + k)); WITH(T, c, bits(f - k)); WITH(T, c, bits(k - f)); WITH(T, c, bits(f * k)); WITH(T, c, bits(f / k)); \
  WITH(T, c, f < k); WITH(T, c, !(f >= k)); WITH(T, c, f == k); WITH(T, c, f != k); WITH(T, c, bits(f < k ? f : k)); WITH(T, c, bits(f > k ? f : k));
__attribute__((noinline)) static void floating_64(uint64_t x, double f) { NUMBERS(FLOATING, double) }
__attribute__((noinline)) static void floating_32(uint64_t x, float f) { NUMBERS(FLOATING, float) }

int main(void) {
  for (unsigned i = 0; i < COUNT; i++) {
    uint64_t x = values[i], y = values[(i * 7 + 3) % COUNT] & 0x3fffffff;
    divide_i32(x, y), divide_u32(x, y), divide_i64(x, y), divide_u64(x, y), divide_u8(x, y), divide_i16(x, y);
    multiply_u32(x, y), multiply_u64(x, y);
    shift_i32(x, y), shift_u32(x, y), shift_i64(x, y), shift_u64(x, y);
    bits_i32(x, y), bits_u32(x, y), bits_i64(x, y), bits_u64(x, y);
    union { uint64_t u; double d; } it = { x };
    floating_64(x, it.d), floating_64(x, (double)(int64_t)x), floating_32(x, (float)it.d), floating_32(x, (float)x);
  }
  printf("%d checked, %d wrong\n", checked, wrong);
}
