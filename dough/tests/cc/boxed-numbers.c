// Words that are integers or numbers with fractions, by their upper bits.
typedef unsigned long long u64;
typedef long long i64;
int printf(const char*, ...);
#define WHOLE 0xFFFE000000000000ull
#define MORE 0x0002000000000000ull
#ifdef __x86_64__
#define WIDE __attribute__((noinline, target("avx2,bmi2")))
#define RUNS __builtin_cpu_supports("avx2")
#else
#define WIDE __attribute__((noinline))
#define RUNS 1
#endif
static inline u64 bits(double d) { union { double d; u64 u; } x = { .d = d }; return x.u; }
static inline double number(u64 u) { union { u64 u; double d; } x = { .u = u }; return x.d; }
#define BOX(d) ({ double d_ = (d); int i_ = (int)(i64)d_; u64 w_ = WHOLE | (unsigned)i_, f_ = bits(d_) + MORE; bits((double)i_) == bits(d_) ? w_ : f_; })
#define UNBOX(w, from) ({ u64 w_ = (w), i_ = bits((double)(int)w_), f_ = w_ - MORE; number(w_ >= (from) ? i_ : f_); })
#define ALL(name, how) \
  how u64 box_##name(double d) { return BOX(d); } \
  how void put_##name(u64* to, double d) { *to = BOX(d); } \
  how u64 both_##name(u64* to, double a, double b) { return *to = BOX(a + b); } \
  how void part_##name(u64* to, double d) { if (bits(d) & 0x1fffff) *to = bits(d) + MORE; } \
  how double unbox_##name(u64 w) { return UNBOX(w, WHOLE); } \
  how double get_##name(const u64* at) { return UNBOX(*at, WHOLE); } \
  how double other_##name(const u64* at) { return UNBOX(*at, 0x8001000000000000ull); } \
  how double low_##name(const u64* at) { return UNBOX(*at, 0x7FFE000000000000ull); } \
  how double odd_##name(const u64* at) { return UNBOX(*at, WHOLE + 5); } \
  how double tested_##name(const u64* at) { u64 w = *at; return w < MORE ? -1.5 : UNBOX(w, WHOLE); } \
  how u64 leaks_##name(double d, int* out) { int i = (int)(i64)d; *out = i; return bits((double)i) == bits(d) ? WHOLE | (unsigned)i : bits(d) + MORE; } \
  how void two_##name(u64* to, double a, double b) { to[0] = BOX(a); to[1] = BOX(b); } \
  how void turned_##name(u64* to, u64 i, double a, double b) { to[i + 1] = BOX(b); to[i] = BOX(a); } \
  how void three_##name(u64* to, double a, double b) { to[0] = BOX(a); to[1] = BOX(b); to[2] = BOX(a + b); } \
  how void parts_##name(u64* to, double a, double b) { to[1] = bits(b) + MORE; to[0] = bits(a) + MORE; } \
  how void unlike_##name(u64* to, double a, double b) { to[0] = BOX(a); to[1] = bits(b) + MORE; to[2] = bits(a) + 2 * MORE; } \
  how void apart_##name(u64* to, u64* other, double a, double b) { to[0] = BOX(a); other[1] = BOX(b); to[2] = BOX(b); } \
  how void seen_##name(u64* to, u64* other, double a, double b) { to[0] = BOX(a); u64 w = *other; to[1] = BOX(b); to[3] = w; } \
  how void crossed_##name(u64* to, double a, double b) { int i = (int)(i64)a; to[0] = bits((double)i) == bits(a) ? WHOLE | (unsigned)i : bits(b) + MORE; to[1] = BOX(b); } \
  how u64 wrong_way_##name(double d) { int i = (int)(i64)d; u64 w = WHOLE | (unsigned)i; return bits((double)i) == bits(d) ? bits(d) + MORE : w; }
ALL(wide, WIDE)
ALL(plain, __attribute__((noinline)))

int main(void) {
  static const double some[] = { 0, -0.0, 1, -1, 0.5, 1e-310, -1e-310, 2147483647, 2147483648.0, -2147483648.0, -2147483649.0, 4294967296.0, 4294967297.0,
    -4294967295.0, 1e15, 2147483647.5, -2147483648.5, 123456.789, 9007199254740993.0 };
  static const u64 words[] = { 0, 2, 10, MORE - 1, MORE, MORE + 1, 0x7FFDFFFFFFFFFFFFull, 0x7FFE000000000000ull, 0x8000FFFFFFFFFFFFull, 0x8001000000000000ull,
    0x8002000000000000ull, 0xFFFDFFFFFFFFFFFFull, WHOLE, WHOLE + 4, WHOLE + 5, WHOLE + 0x7fffffff, WHOLE + 0x80000000, WHOLE + 0xffffffff, WHOLE + 0x100000001, -1ull };
  int differ = 0;
  u64 all = 0;
#define SAME(x, y) (all = all * 31 + (y), differ += RUNS && (x) != (y))
  for (int k = 0; k < sizeof some / 8; k++) {
    double d = some[k];
    u64 a = 7, b = 7;
    int i = 0, j = 0;
    SAME(box_wide(d), box_plain(d));
    SAME((put_wide(&a, d), a), (put_plain(&b, d), b));
    SAME(both_wide(&a, d, 0.5) ^ a << 1, both_plain(&b, d, 0.5) ^ b << 1);
    SAME((part_wide(&a, d), a), (part_plain(&b, d), b));
    SAME(leaks_wide(d, &i) + i, leaks_plain(d, &j) + j);
    SAME(wrong_way_wide(d), wrong_way_plain(d));
    for (int l = 0; l < sizeof some / 8; l++) {
      double e = some[l];
#define ROW(name, ...) { u64 r[2][5] = { { 1, 2, 3, 4, 5 }, { 1, 2, 3, 4, 5 } }, *p = r[0] + 1; \
      if (RUNS) name##_wide(__VA_ARGS__); p = r[1] + 1; name##_plain(__VA_ARGS__); for (int n = 0; n < 5; n++) SAME(r[0][n], r[1][n]); }
      ROW(two, p, d, e) ROW(turned, p, l & 1, d, e) ROW(three, p, d, e) ROW(parts, p, d, e) ROW(unlike, p, d, e) ROW(apart, p, p - (l & 1), d, e) ROW(crossed, p, d, e)
      ROW(seen, p, p + (l & 1), d, e)
    }
  }
  for (int k = 0; k < sizeof words / 8; k++) {
    SAME(bits(unbox_wide(words[k])), bits(unbox_plain(words[k])));
    SAME(bits(get_wide(words + k)), bits(get_plain(words + k)));
    SAME(bits(other_wide(words + k)), bits(other_plain(words + k)));
    SAME(bits(low_wide(words + k)), bits(low_plain(words + k)));
    SAME(bits(odd_wide(words + k)), bits(odd_plain(words + k)));
    SAME(bits(tested_wide(words + k)), bits(tested_plain(words + k)));
  }
  printf("%d %llx\n", differ, all);
  return differ != 0;
}
