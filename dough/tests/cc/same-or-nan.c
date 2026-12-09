// Two tests of a floating point number for which there is one flag: it equals another, or it is not a number.
typedef unsigned long long u64;
#define APART __attribute__((noinline))
#define SELDOM(c) __builtin_expect_with_probability(c, 1, 0.02)
static u64 sum;
APART static void note(u64 v) { sum = (sum ^ v) * 0x100000001b3ull; }
static void see(double x) { union { double d; u64 n; } it = {x}; note(x == x ? it.n : 5); }

#define ALL(T, S) \
  APART T orZero##S(T x) { if (x == 0) goto no; if (!(x == x)) goto no; return x; no: return 0; } \
  APART T orSeven##S(T x) { if (x != x) goto no; if (x == 0) goto no; return x + 1; no: return 7; } \
  APART T seldom##S(T x, T y) { T z = x - y; if (z == 0) goto no; if (SELDOM(!(z == z))) goto no; goto on; no: z = 0; on: return z * y; } \
  APART int truth##S(T x) { return x != 0 && x == x; } \
  APART int lie##S(T x) { return x == 0 || x != x; } \
  APART int pick##S(T x, int a, int b) { return x == 3 || x != x ? a : b; } \
  APART int two##S(T x, T y) { return x == y || __builtin_isunordered(x, y) ? 1 : 2; } \
  APART int other##S(T x, T y) { return x == y || x != x ? 1 : 2; } \
  APART int third##S(T x, T y) { return x == 0 || y != y ? 1 : 2; } \
  APART int apart##S(T x) { if (x == 0) return 1; if (x != x) return 2; return 3; } \
  APART int known##S(T x) { if (x == 0 || x != x) return (x == 0) + 2 * (x > 0) + 4 * (x != x); return 8 + (x == x) + 2 * (x == 0); } \
  APART int whole##S(int n) { T x = n; return x == 0 || x != x; } \
  APART int withNaN##S(T x) { return x == (T)__builtin_nan("") || x != x; } \
  APART void calls##S(T x) { if (x == 0 || x != x) note(1); else note(2); } \
  APART void row##S(T* to, const T* from, int n) { for (int i = 0; i < n; i++) { T x = from[i]; to[i] = x == 0 || x != x ? 0 : x; } } \
  APART void rowOf##S(T* to, const T* from, T or, int n) { for (int i = 0; i < n; i++) { T x = from[i]; to[i] = x != 0 && x == x ? x : or; } } \
  APART int count##S(const T* from, int n) { int k = 0; for (int i = 0; i < n; i++) k += from[i] != 0 && from[i] == from[i]; return k; } \
  static void try##S(void) { \
    static T all[40], to[40]; \
    const T some[] = {0, -(T)0, 1, -1, 3, (T)__builtin_nan(""), (T)__builtin_inf(), -(T)__builtin_inf(), 1e-30, -(T)__builtin_nan("")}; \
    for (int i = 0; i < 10; i++) { \
      T x = some[i]; \
      see(orZero##S(x)), see(orSeven##S(x)), note(truth##S(x)), note(lie##S(x)), note(pick##S(x, 4, 9)), note(apart##S(x)); \
      note(known##S(x)), note(whole##S(i - 2)), note(withNaN##S(x)), calls##S(x); \
      for (int k = 0; k < 10; k++) see(seldom##S(x, some[k])), note(two##S(x, some[k])), note(other##S(x, some[k])), note(third##S(x, some[k])); \
    } \
    for (int i = 0; i < 40; i++) all[i] = some[i * 7 % 10]; \
    for (int n = 0; n <= 40; n += 3) { \
      row##S(to, all, n); \
      for (int i = 0; i < n; i++) see(to[i]); \
      rowOf##S(to, all, 9, n); \
      for (int i = 0; i < n; i++) see(to[i]); \
      note(count##S(all, n)); \
    } \
  }
ALL(double, D)
ALL(float, F)
int main(void) {
  tryD(), tryF();
  return sum != 16231534149226077392ull;
}
