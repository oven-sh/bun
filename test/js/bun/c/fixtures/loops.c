/* Loops that can take several turns at once and operations that can be done at once, with all sorts of counts, next to memory that may not be touched, and on arrays that overlap. */
#include "repeat.h"
#include <float.h>
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#else
#include <pthread.h>
#include <sys/mman.h>
#endif
typedef uint8_t u8; typedef int8_t i8; typedef uint16_t u16; typedef int16_t i16; typedef uint32_t u32; typedef int32_t i32; typedef int64_t i64;
typedef float f32; typedef double f64;
typedef struct { u8 r, g, b; } rgb; typedef struct { u8 r, g, b, a; } rgba; typedef struct { f32 re, im; } pair; typedef struct { f32 x, y, z; } point;
typedef struct { i16 l, r; } stereo; typedef struct { u32 key; u16 low; u8 flag, rest; } mixed; typedef struct { f64 a, b, c, d; } four; typedef struct { u8 it[24]; } row;

static inline int clamp(int x, int lo, int hi) { return x < lo ? lo : x > hi ? hi : x; }
static inline u8 clip(int x) { return x & ~255 ? (-x) >> 31 & 255 : x; }
static inline u8 in_byte(int x) { if ((unsigned)x > 255) { if (x < 0) return 0; if (x > 255) return 255; } return x; }
static inline i16 clip16(int x) { return (x + 0x8000u) & ~0xffff ? (x >> 31) ^ 0x7fff : x; }
static const u16 table[256] = { 3, 1, 4, 1, 5, 9, 2, 6, [100] = 53589, [200] = 7932, [255] = 65535 };
static const u8 zigzag[16] = { 0, 1, 5, 6, 2, 4, 7, 12, 3, 8, 11, 13, 9, 10, 14, 15 };
typedef unsigned __int128 u128; typedef struct { f64 a, b; } halves; typedef u64 two __attribute__((vector_size(16)));
NOINLINE static halves halves_of(f64 x) { return (halves){ x / 2, x / 4 }; }
NOINLINE static void scale_three(f32 *to, const f32 *v) { f32 x = v[0] * .5f, y = v[1] * .25f, z = v[2] * 3, w = v[3]; to[0] = x; to[1] = y; to[2] = z; to[3] = w; }
NOINLINE static void add_three(f32 *to, const f32 *v, const f32 *u) { f32 x = v[0] + u[0], y = v[1] + u[1], z = v[2] + u[2], w = v[3]; to[0] = x; to[1] = y; to[2] = z; to[3] = w; }
static inline void put_bits(two *to) { *to = (two){ 0xc000000000000000, 0x3fff }; }
static u8 hidden[4096];
static void put_at(const u8 *p) { *(hidden + p[0] + ((size_t)p[1] << 8) + ((size_t)p[2] << 16) + ((size_t)p[3] << 24)) = 2; }
NOINLINE static int put_at_bytes(const u8 *p) { hidden[5] = 1; put_at(p); return hidden[5]; }
NOINLINE static u32 put_at_sum(const i16 *p, const u32 *q) {
  u32 w = q[0] + 1, x = q[1] + 1, y = q[2] + 1, z = q[3] + 1, t[4] = { w, x, y, z };
  hidden[1020] = 1; *(u8 *)((uintptr_t)hidden + p[0] + p[1] + p[2] + p[3] + p[4] + p[5] + p[6] + p[7]) = 2; return hidden[1020] + t[w & 3] * 8;
}
static int limit;
NOINLINE static _Bool is_below(int i) { return i < limit; }
static f64 kept[8];
/* What comes of the second does not count. */
NOINLINE static void one_unset(f32 *to, const f32 *q, const f32 *p, int n) { f32 a = p[0], b, c = p[2], d = p[3]; for (int i = 0; i < n; i++, q += 4) a = a * q[0] + q[4], b = b * q[1] + q[5], c = c * q[2] + q[6], d = d * q[3] + q[7]; to[0] = a; to[1] = b; to[2] = c; to[3] = d; }

#define UP(x) (((((x * 3 + 1) * 5 + 2) * 7 + 3) * 9 + 4) * 11)
#define DOWN(x) (((((x / 3 - 1) / 5 - 2) / 7 - 3) / 9 - 4) / 11)
NOINLINE static f64 keep_halves(f64 x, f64 y, f64 w, f64 by) { by += 3; kept[0] = UP(x) + by; kept[1] = DOWN(y) + by; halves p = halves_of(x); kept[4] = UP(p.a) + by; kept[5] = DOWN(w) + by; return p.b; }
static u32 notes, *remembered, pool[4];
NOINLINE static u32 noted(u32 x) { return (notes = notes * 5 + x) & 63; }
/* Callees save but the lower halves of some registers. */
NOINLINE static f64 with_eight(u32 x) { f64 a = kept[0], b = kept[1], c = kept[2], d = kept[3], e = kept[4], f = kept[5], g = kept[6], h = kept[7], r = noted(x); return (a + r) * (b + r) + (c + r) * (d + r) + (e + r) * (f + r) + (g + r) * (h + r); }
NOINLINE static u32 top_three(u32 x) { volatile u32 v = x; while (v > 7) v /= 2; return v; }
NOINLINE static u32 assumed(u32 x, u32 q) { u32 old, m = 0; do old = m, m += x & 1, x >>= 1; while (x > 7); if (x != q) __builtin_unreachable(); return old * 100 + q; }
NOINLINE static int written_by_way_of_sum(u32 x, intptr_t at, int k) {
  char room[64]; int n = 0; for (int i = 0; i < 64; i++) room[i] = k;
  for (;;) { if (!(x & (x - 1))) break; at = (intptr_t)(room + at); x &= x - 1; n++; }
  room[3] = 1; if (n & 1) *(char *)at = 9; return room[3] + room[k];
}
NOINLINE static u32 until_sum(u32 i, u32 p, u32 q, int n) { u32 s = 0; do s += noted(i), i++; while ((int)(i * 7 + (p + q)) < n); return s; }
static char *end_of_number;
NOINLINE static char *number_in(const char *text) { char *p = malloc(8); strcpy(p, text); strtol(p, &end_of_number, 10); return p; }
NOINLINE static void remember(u32 *p) { remembered = p; }
NOINLINE static void change_kept(void) { *remembered += 3, *pool += 5; }
NOINLINE static u32 *fresh(int n) { return n > 1000 ? NULL : malloc(n * 4); }
NOINLINE static u32 *lent(int n) { u32 *p = fresh(n); remember(p); return p; }
NOINLINE static u32 *shared(int n) { return n < 1000 ? pool : fresh(n); }
static u64 bits_of(f64 x) { u64 u; memcpy(&u, &x, 8); return u; }
NOINLINE static void of_many(u8 *p, u8 *q, u8 *r, u8 *s, const u8 *t, const u8 *u, const u8 *v, const u8 *w, int n) {
  for (int i = 0; i < n; i++) p[i] = t[i] + u[i], q[i] = u[i] ^ v[i], r[i] = v[i] - w[i], s[i] = w[i] + t[i];
}
/* The first and the second may be the same. */
NOINLINE static void through_row(u32 **p, u32 **q, u32 *unused, u32 *used, u32 *to, int n) { for (int i = 0; i < n; i++) p[i] = unused, q[i] = used, to[i] = *p[i] + i; }
NOINLINE static void through_cell(u32 **p, u32 **q, u32 *unused, u32 *used, u32 *to, int n) { for (int i = 0; i < n; i++) *p = unused, q[i] = used, to[i] = **p + i; }
NOINLINE static void through_either(u32 **p, u32 **q, u32 *used, u32 *to, int n) { for (int i = 0; i < n; i++) { u32 seen = !*p; q[i] = used, to[i] = **p + seen + i; } }
NOINLINE static void into_row(u32 **p, u32 **q, u32 *unused, u32 *used, u32 *to, int n) { for (int i = 0; i < n; i++) p[i] = unused, q[i] = used, *p[i] += i, to[i] = i; }
static u16 two_at(const u8 *p) { u16 it; memcpy(&it, p, 2); return it; }
#define TIMES_4(x) x x x x
#define TIMES_24(x) TIMES_4(x x x x x x)
#define EACH for (int i = 0; i < n; i++)
#define MAP(name, D, A, B, value) X(name, D, A, B, 0, EACH d[i] = value; return 0;)
/* It does not matter if what has been written is read again. */
#define MIX(name, T, value) X(name, T, T, T, 1, EACH d[i] = value; return 0;)
#define SUM(name, S, A, B, first, step) X(name, u8, A, B, 0, S s = first; EACH step; return s;)
/* With so many elements, whichever arrays overlap. */
#define ROW(name, T, count, ...) X(name, T, T, T, 1, if (n < count) return 0; __VA_ARGS__)
/* With all sorts of lengths, but for those with which it would not end. */
#define BITS(name, T, is_left_out, ...) X(name, u32, T, u32, 0, EACH { T x = a[i] >> b[i] % (sizeof x * 8); u32 y = b[i], m = k; if (is_left_out) continue; __VA_ARGS__ d[i] = (u32)x * 5 + y * 3 + m; } return 0;)
#define TWO_SUMS(i) two t##i, u##i; memcpy(&t##i, a + 2 * i, 16), memcpy(&u##i, b + 2 * i, 16), t##i += s, u##i -= s;
#define MIX_TWO(i) s = (s ^ t##i) + u##i;
#define PUT_TWO(i) t##i ^= u##i + more, memcpy(d + 2 * i, &t##i, 16);
#define SUM_OF_SUMS(i) s += a[i], t += s;
#define HALF(p, q, r, s, m, x, y) t##p += t##q + b[m], t##s ^= t##p, t##s = t##s >> x | t##s << (64 - x), t##r += t##s, t##q ^= t##r, t##q = t##q >> y | t##q << (64 - y);
#define QUARTER(p, q, r, s) HALF(p, q, r, s, q, 32, 24) HALF(p, q, r, s, s, 16, 63)
#define FOUR(m) m(0) m(1) m(2) m(3)
#define EIGHT(m) FOUR(m) m(4) m(5) m(6) m(7)
#define SIXTEEN(m) EIGHT(m) m(8) m(9) m(10) m(11) m(12) m(13) m(14) m(15)
#define PUT(i) d[i] = t##i;
#define TAKE_SUM(i) __typeof__(*d) t##i = a[i] + b[i];
#define ADD_IN_TURN(i) d[i] = a[i] + b[i];
#define SCALE(i) d[i] *= by;
#define TAKE(i) __typeof__(*d) t##i = a[i];
#define TAKE_BACKWARDS(i) __typeof__(*d) t##i = a[7 - i] - b[i];
#define TAKE_LIMITED(i) u8 t##i = clip(a[i] * 3 - b[i] * 2);
#define TAKE_SHIFTED(i) u8 t##i = in_byte((a[i] * 70000 - b[i] * 50000 + k) >> 13);
#define TAKE_COLUMN(i) f32 t##i = a[i] * b[0] + a[i + 4] * b[1] + a[i + 8] * b[2] + a[i + 12] * b[3];
#define TAKE_LINE(i) f32 t##i = a[4 * i] * b[0] + a[4 * i + 1] * b[1] + a[4 * i + 2] * b[2] + a[4 * i + 3] * b[3];
#define TAKE_GUARDED(i) u32 t##i = b[i] & 1 ? a[i] / (b[i] & 255) : a[i];
#define TAKE_TWICE(i) u32 t##i = a[i] * 5 ^ b[i]; s = s * 3 + t##i;
#define DIFFERS(i) s |= a[i] ^ b[i];
#define PRODUCT(i) s += a[i] * b[i];
#define WIDE_PRODUCT(i) s += (i64)a[i] * b[7 - i];
#define DISTANCE(i) s += abs(a[i] - b[i]);
#define FROM_ZERO(i) __typeof__(*d) t##i = 0;
#define SLIDE(i) t##i += a[j] * b[j + i];
#define STIR(i) t##i = (t##i << 5 | t##i >> 27) * 9 + a[j + i];
#define WALSH(o, i, s) { int p = (i)[0] + (i)[s], q = (i)[0] - (i)[s], r = (i)[2 * s] + (i)[3 * s], t = (i)[2 * s] - (i)[3 * s]; (o)[0] = p + r; (o)[s] = q + t; (o)[2 * s] = p - r; (o)[3 * s] = q - t; }
#define ROWS \
  ROW(row_add, f32, 4, FOUR(TAKE_SUM) FOUR(PUT) return 0;) ROW(row_add8, u8, 16, SIXTEEN(TAKE_SUM) SIXTEEN(PUT) return 0;) ROW(row_add16, u16, 8, EIGHT(TAKE_SUM) EIGHT(PUT) return 0;) \
  ROW(row_add64, u64, 4, FOUR(TAKE_SUM) FOUR(PUT) return 0;) ROW(row_in_turn, u32, 4, FOUR(ADD_IN_TURN) return 0;) ROW(row_in_turn8, u8, 8, EIGHT(ADD_IN_TURN) return 0;) \
  ROW(row_scale, f32, 4, f32 by = k / 4.f; FOUR(SCALE) return 0;) ROW(row_scale_by_element, f32, 4, f32 by = a[2]; FOUR(SCALE) return 0;) ROW(row_copy, u16, 8, EIGHT(TAKE) EIGHT(PUT) return 0;) \
  ROW(row_backwards, u16, 8, EIGHT(TAKE_BACKWARDS) EIGHT(PUT) return 0;) ROW(row_limited, u8, 8, EIGHT(TAKE_LIMITED) EIGHT(PUT) return 0;) ROW(row_shifted, u8, 8, EIGHT(TAKE_SHIFTED) EIGHT(PUT) return 0;) \
  ROW(row_columns, f32, 16, FOUR(TAKE_COLUMN) FOUR(PUT) return 0;) ROW(row_lines, f32, 16, FOUR(TAKE_LINE) FOUR(PUT) return 0;) ROW(row_guarded, u32, 4, FOUR(TAKE_GUARDED) FOUR(PUT) return 0;) \
  ROW(row_twice, u32, 4, u32 s = 0; FOUR(TAKE_TWICE) FOUR(PUT) return s;) ROW(row_of_three, f32, 3, f32 t0 = a[0] + b[0] * 3, t1 = a[1] + b[1] * 3, t2 = a[2] + b[2] * 3; PUT(0) PUT(1) PUT(2) return 0;) \
  ROW(row_complex, f32, 2, f32 t0 = a[0] * b[0] - a[1] * b[1], t1 = a[0] * b[1] + a[1] * b[0]; PUT(0) PUT(1) return 0;) \
  ROW(row_complex64, f64, 2, f64 t0 = a[0] * b[0] - a[1] * b[1], t1 = a[0] * b[1] + a[1] * b[0]; PUT(0) PUT(1) return 0;) \
  ROW(row_signs, f32, 4, f32 t0 = a[0] - b[0], t1 = a[1] + b[1], t2 = a[2] + b[2], t3 = -a[3] - b[3]; FOUR(PUT) return 0;) \
  ROW(row_zero_signs, f32, 4, f32 t0 = a[0] - a[0], t1 = -(a[1] - a[1]), t2 = a[2] * 0.f, t3 = 0.f - (a[3] - a[3]); FOUR(PUT) return 0;) \
  ROW(row_all_but_one, u32, 4, u32 t0 = a[0] * 3 + b[0], t1 = a[1] * 3 + b[1], t2 = a[2] + b[2], t3 = a[3] * 3 + b[3]; FOUR(PUT) return 0;) \
  ROW(row_numbers, u32, 8, d[0] = 1; d[1] = 2; d[2] = 0; d[3] = -1; d[4] = d[5] = d[6] = 0; d[7] = a[0]; return 0;) \
  ROW(row_with_hole, u32, 5, u32 t0 = a[0] + 1, t1 = a[1] + 1, t3 = a[3] + 1, t4 = a[4] + 1; PUT(0) PUT(1) PUT(3) PUT(4) return 0;) \
  ROW(row_read_between, u32, 4, u32 t0 = a[0] + 1, t1 = a[1] + 1, t2 = a[2] + 1, t3 = a[3] + 1; PUT(0) PUT(1) u32 seen = b[1]; PUT(2) PUT(3) return seen;) \
  ROW(row_written_between, u32, 4, u32 t0 = a[0] + 1, t1 = a[1] + 1; d[3] = k; u32 t2 = a[2] + 1, t3 = a[3] + 1; PUT(0) PUT(1) PUT(2) return t3;) \
  ROW(row_if_long, u32, 2, u32 t0 = a[0] * 7, t1 = a[1] * 7, t2 = 0, t3 = 0; if (n >= 4) t2 = a[2] * 7, t3 = a[3] * 7; return t0 + t1 + t2 + t3;) \
  ROW(row_depends, u32, 4, u32 t0 = a[0] + b[0], t1 = t0 + b[1], t2 = t1 + b[2], t3 = t2 + b[3]; FOUR(PUT) return 0;) \
  ROW(row_differs, u8, 16, u32 s = 0; SIXTEEN(DIFFERS) return s;) ROW(row_products, i16, 8, u32 s = 0; EIGHT(PRODUCT) return s;) ROW(row_wide_products, i16, 8, i64 s = 0; EIGHT(WIDE_PRODUCT) return s;) \
  ROW(row_distances, u8, 16, int s = 0; SIXTEEN(DISTANCE) return s;) ROW(row_alternates, u16, 8, return a[0] - a[1] + a[2] - a[3] + a[4] - a[5] + a[6] - a[7] + k;) \
  ROW(row_slides, f32, 4, FOUR(FROM_ZERO) for (int j = 0; j + 4 <= n; j++) { FOUR(SLIDE) } FOUR(PUT) return 0;) \
  ROW(row_stirs, u32, 4, FOUR(FROM_ZERO) for (int j = 0; j + 4 <= n; j += 4) { FOUR(STIR) } return t0 + t1 * 3 + t2 * 5 + t3 * 7;) \
  ROW(row_walsh, u8, 16, int x[16], y[16], z[16], s = 0; for (int i = 0; i < 16; i++) x[i] = a[i] - b[i]; \
      for (int i = 0; i < 4; i++) WALSH(y + 4 * i, x + 4 * i, 1) for (int i = 0; i < 4; i++) WALSH(z + i, y + i, 4) for (int i = 0; i < 16; i++) s += abs(z[i]); return s;) \
  ROW(row_walsh_stored, i16, 16, int x[16], y[16]; for (int i = 0; i < 4; i++) WALSH(x + 4 * i, a + 4 * i, 1) for (int i = 0; i < 4; i++) WALSH(y + i, x + i, 4) for (int i = 0; i < 16; i++) d[i] = y[i]; return 0;) \
  ROW(row_transposed, u32, 16, u32 t[16]; for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) t[j * 4 + i] = a[i * 4 + j]; for (int i = 0; i < 16; i++) d[i] = t[i]; return t[6];) \
  ROW(row_butterflies, f32, 4, for (int i = 0, m = n / 4 * 2; i < m; i += 2) { \
      f32 re = d[m + i] * a[0] - d[m + i + 1] * a[1], im = d[m + i] * a[1] + d[m + i + 1] * a[0], x = d[i], y = d[i + 1]; d[m + i] = x - re; d[m + i + 1] = y - im; d[i] = x + re; d[i + 1] = y + im; } return 0;) \
  ROW(row_lane_of_stored, u32, 4, for (int i = 0; i < 4; i++) d[i] = a[i] * 3; return d[0] + d[2] * 5 + ((u8 *)d)[7] + ((u16 *)d)[5];) \
  ROW(row_unset, f32, 8, f32 t[4]; one_unset(t, a, b, 1); d[0] = t[0]; d[2] = t[2]; d[3] = t[3]; return 0;) \
  ROW(row_unset_first, u32, 4, volatile int turns = n / 4; u32 t0, t1 = b[1], t2 = b[2], t3 = b[3]; for (int j = 0, end = turns; j < end; j++) { u32 p = t1 * a[4 * j], q = t2 * a[4 * j + 1], r = t3 * a[4 * j + 2], s = t1 * a[4 * j + 3]; t0 = p; t1 = q; t2 = r; t3 = s; } FOUR(PUT) return 0;) \
  ROW(row_only_copied, u32, 4, union { f32 f[4]; u32 u[4]; } x = { { a[0] & 255, a[1] & 255, a[2] & 255 } }, y, z; x.u[3] = 0xff901020; scale_three(y.f, x.f); add_three(z.f, x.f, y.f); return y.u[3] + 3ull * z.u[3] + z.u[1];) \
  ROW(row_behind_halves, f64, 8, d[1] = keep_halves(a[0], a[1], a[2], a[3]); d[0] = kept[k & 1] + kept[4 + (k & 1)]; return 0;) \
  ROW(row_is_address, u32, 4, i16 at[8] = { 127, 128, 127, 128, 127, 128, 127, 128 }; return put_at_sum(at, a);) MAP(by_most, u64, u64, u8, a[i] * INT64_MAX) \
  ROW(row_long_double, u8, 1, union { two v; long double it; } u; put_bits(&u.v); return sizeof(long double) == 16 && LDBL_MANT_DIG == 64 ? u.it * 4 : 6;) \
  X(sign_of_least, u8, i64, u8, 0, EACH { i64 v = a[i], t = v >> 63; d[i] = (u64)t > 255 ? ~v >> 62 : t; } return 0;) \
  X(until_told, u8, u8, u8, 0, if (n < 2) return 0; u32 s = 0; int i = 0; limit = n - 1; do { s += a[i] * a[i + 1]; i++; } while (is_below(i)); return s;) \
  ROW(bytes_are_address, u8, 4, u8 at[4] = { 5, a[1] & 1 }; return put_at_bytes(at);) \
  ROW(carry_products, u64, 4, u128 s = (u128)a[0] * b[0] + (u128)a[1] * b[1] + (u128)a[2] * b[2] - (u128)a[3] * b[3]; s += s >> 44; d[0] = s; d[1] = s >> 64; return 0;) \
  ROW(carry_numbers, u64, 4, u64 top = k & 1 ? ~0xffull : 0, p = (a[0] | top) + 128, q = (a[1] | top | 0xfe) + 1, r = a[2] - 1; d[0] = b[0] + (p < 128); d[1] = b[1] + b[2] + (q == 0); d[2] = b[3] - (r < a[2]); return p ^ q ^ r;) \
  ROW(carry_borrows, u32, 4, u32 p = a[0] - b[0], q = a[1] - b[1] - (a[0] < b[0]), r = a[2] - b[2], s = a[3] + b[3] + (a[2] < b[2]); d[0] = p; d[1] = q; d[2] = r; return s;) \
  ROW(carry_three_words, u64, 4, u64 x = b[3] - (a[1] < b[1]), y = a[1] - b[1] - (a[0] < b[0]), z = a[0] - b[0], w = 0 - (u64)(a[2] < b[2]) + (a[2] - b[2]); d[0] = x; d[1] = y; d[2] = z; return w;) \
  ROW(carry_crossed, u64, 4, u64 p = a[0] + b[0], q = a[1] + b[1]; d[0] = q + b[2] + (p < b[0]); d[1] = p + b[3] + (q < b[1]); return 0;) \
  ROW(carry_behind_store, u64, 4, u64 p = a[0] + b[0], c = p < b[0]; d[1] = p; return a[1] + b[1] + c;) \
  X(carry_limbs, u64, u64, u64, 1, u64 c = 0; EACH { u128 s = (u128)a[i] + b[i] + c; d[i] = s; c = s >> 64; } return c;) \
  ROW(bytes_little, u8, 4, return a[0] | a[1] << 8 | a[2] << 16 | (u32)a[3] << 24;) ROW(bytes_big, u8, 4, return (u32)a[0] << 24 | a[1] << 16 | a[2] << 8 | a[3];) \
  ROW(bytes_three, u8, 3, return a[0] | a[1] << 8 | a[2] << 16;) ROW(bytes_signed, u8, 2, return (i16)(a[0] << 8 | a[1]);) ROW(bytes_shifted, u8, 2, return (u64)a[0] << 20 | (u64)a[1] << 28 | b[0];) \
  ROW(bytes_big64, u8, 8, u64 x = 0; for (int i = 0; i < 8; i++) x = x << 8 | a[i]; return x;) ROW(bytes_little64, u8, 8, u64 x = 0; for (int i = 0; i < 8; i++) x += (u64)a[i] << 8 * i; return x;) \
  ROW(bytes_mixed, u8, 4, return a[1] | a[0] << 8 | a[2] << 16 | (u32)a[3] << 24;) ROW(bytes_of_two, u8, 2, return a[0] | a[1] << 8 | b[0] << 16 | (u32)b[1] << 24;) \
  ROW(bytes_written_between, u8, 4, u32 x = a[0] | a[1] << 8; d[2] = k; return x | a[2] << 16 | (u32)a[3] << 24;) \
  ROW(bytes_if_long, u8, 2, u32 x = a[0] | a[1] << 8; if (n >= 4) x |= a[2] << 16 | (u32)a[3] << 24; return x;) \
  ROW(bytes_put_little, u8, 4, u32 x = k * 0x01020305u; d[0] = x; d[1] = x >> 8; d[2] = x >> 16; d[3] = x >> 24; return 0;) \
  ROW(bytes_put_big, u8, 8, u64 x = k * 0x0102030507090b0dull; for (int i = 0; i < 8; i++) d[i] = x >> (56 - 8 * i); return 0;) \
  ROW(bytes_put_signed, u8, 3, int x = (k - 50) * 70000; d[0] = x >> 16; d[1] = x >> 8; d[2] = x; return x >> 8;) \
  ROW(bytes_read_between, u8, 4, u32 x = k * 0x01020305u; d[0] = x; d[1] = x >> 8; u8 seen = a[1]; d[2] = x >> 16; d[3] = x >> 24; return seen;) \
  ROW(bytes_swapped, u8, 4, u32 x = a[0] | a[1] << 8 | a[2] << 16 | (u32)a[3] << 24; d[3] = x; d[2] = x >> 8; d[1] = x >> 16; d[0] = x >> 24; return 0;) \
  ROW(bytes_moved, u8, 4, d[0] = a[0]; d[1] = a[1]; d[2] = a[2]; d[3] = a[3]; return 0;) \
  X(block_with_gaps, u8, u8, u8, 1, for (int y = 0; y * 7 + 4 <= n; y++) { u8 *to = d + y * 7; const u8 *at = a + y * 7; int p = at[0] + at[3], q = at[1] - at[2]; to[0] = clip(p + q); to[1] = clip(p - q); to[2] = clip(q - p); to[3] = p >> 1; } return 0;) \
  X(block_backwards, u32, u32, u32, 1, for (int y = (n - 2) / 5; y >= 0 && n >= 2; y--) { u32 p = a[y * 5], q = a[y * 5 + 1]; d[y * 5] = p + q; d[y * 5 + 1] = p - q; } return 0;) \
  X(same_in_the_end, u32, u32, u32, 0, u32 s = k & 7, before = 1; EACH { s += a[i] - before; before = k; } return s * 3 + before;) \
  X(neighbours_f, f32, f32, f32, 1, for (int i = 0; i + 2 < n; i++) d[i] = a[i] + a[i + 1] * 2 + a[i + 2]; return 0;) \
  X(neighbours_in_chain, u32, u32, u32, 0, u32 s = 1; for (int i = 0; i + 1 < n; i++) s = s * s + (a[i] ^ a[i + 1]); return s;)
#define ALL ROWS \
  MIX(add8, u8, a[i] + b[i]) MIX(sub16, u16, a[i] - b[i]) MIX(add32, u32, a[i] + b[i] + k) MIX(xor64, u64, a[i] ^ ~b[i]) MIX(copy, u32, a[i]) \
  MIX(addf, f32, a[i] + b[i]) MIX(subd, f64, a[i] - b[i] * 0.5) MIX(mul8, u8, a[i] * b[i]) MIX(mul16, u16, (u32)a[i] * b[i]) MIX(mul32, u32, a[i] * b[i]) MIX(mul64, u64, a[i] * b[i]) \
  MIX(accumulate, u16, d[i] + a[i] * 3) MIX(by_constant, u32, a[i] * 9 + b[i] * 7 - a[i] * 1000) \
  MAP(widen, u32, u8, i16, a[i] + b[i]) MAP(widen64, i64, i16, i32, (i64)a[i] * b[i]) MAP(widen_unsigned, u64, u32, u32, (u64)a[i] * b[i]) MAP(widen8, i16, i8, u8, a[i] - b[i]) \
  MAP(narrow, u8, u32, u16, a[i] + b[i]) MAP(narrow64, u16, u64, u8, a[i] >> 20 ^ b[i]) MAP(high_half, u32, u32, u32, (u64)a[i] * b[i] >> 32) \
  MAP(shifts, u16, u16, i16, (a[i] >> 3) + (b[i] >> 5) + (a[i] << 2)) MAP(shift_by_k, i32, i32, u8, (a[i] >> (k & 31)) ^ (b[i] << (k & 7))) MAP(shift_each, u32, u32, u8, a[i] << (b[i] & 31) | a[i] >> (b[i] & 7)) \
  MAP(shift8, u8, u8, i8, (a[i] >> 2) + (b[i] >> 3)) MAP(shift64, i64, i64, u64, (a[i] >> 7) ^ (i64)(b[i] >> (k & 63))) MAP(rotate, u32, u32, u8, a[i] << 7 | a[i] >> 25) \
  MAP(swap16, u16, u16, u8, __builtin_bswap16(a[i])) MAP(swap64, u64, u64, u32, __builtin_bswap64(a[i]) + __builtin_bswap32(b[i])) \
  MAP(by_255, u8, u8, u8, a[i] * b[i] / 255) MAP(by_7, i32, i32, u8, a[i] / 7) MAP(modulo, u32, u32, i16, a[i] % 10 + b[i] % 8) MAP(divided, u16, u16, u8, a[i] / (b[i] | 1)) MAP(rest, i32, i16, i8, a[i] % (b[i] | 2)) \
  MAP(choose, u8, u8, u8, a[i] > b[i] ? a[i] - 1 : k) MAP(choose_wide, i64, u8, i64, a[i] & 1 ? b[i] : -1) MAP(truth, i32, u32, u32, a[i] < b[i]) MAP(truths, u8, i16, i16, (a[i] > 0 && b[i] != 0) || a[i] == b[i]) \
  MAP(least, i16, i16, i16, a[i] < b[i] ? a[i] : b[i]) MAP(most, u32, u32, u32, a[i] >= b[i] ? a[i] : b[i]) MAP(most64, i64, i64, i64, a[i] > b[i] ? a[i] : b[i]) MAP(magnitude, u16, i16, u8, abs(a[i])) \
  MAP(to_byte, u8, i16, i16, clamp(a[i] + b[i], 0, 255)) MAP(clipped, u8, i16, u8, clip(a[i] + b[i])) MAP(clipped16, i16, i32, u8, clip16(a[i] >> 8)) MAP(video, u8, u8, i8, clamp(a[i] + b[i], 16, 235)) \
  MAP(saturated, i16, i16, i16, clamp(a[i] - b[i], -32768, 32767)) MAP(saturated8, u8, u8, u8, a[i] + b[i] > 255 ? 255 : a[i] + b[i]) MAP(not_below_zero, u16, u16, u16, a[i] > b[i] ? a[i] - b[i] : 0) \
  MAP(average, u8, u8, u8, (a[i] + b[i] + 1) >> 1) MAP(average_down, u16, u16, u16, (a[i] + b[i]) >> 1) MAP(average_signed, i16, i16, i16, (a[i] + b[i]) >> 1) MAP(distance, u8, u8, u8, abs(a[i] - b[i])) \
  MAP(q15, i16, i16, i16, (a[i] * b[i] + 16384) >> 15) MAP(q15_wide, i32, i16, i16, (a[i] * b[i] + 16384) >> 15) MAP(q16, u16, u16, u16, (u32)a[i] * b[i] >> 16) MAP(q12, i16, i16, u8, a[i] * 2896 >> 12) \
  MAP(weighted, i32, i16, i16, a[i] * 4433 - b[i] * 15137 + 128) MAP(bits, u8, u32, u64, __builtin_popcount(a[i]) + __builtin_popcountll(b[i])) MAP(leading, u8, u32, u8, __builtin_clz(a[i] | 1)) \
  MAP(to_float, f32, i32, u32, (f32)a[i] + (f32)b[i]) MAP(to_double, f64, u32, i8, (f64)a[i] - b[i]) MAP(from_short, f32, i16, u8, (f32)(a[i] / 32768.0)) MAP(from_long, f64, i64, u64, (f64)a[i] + (f64)b[i]) \
  MAP(to_int, i32, f32, f64, (i32)a[i] + (i32)b[i]) MAP(to_unsigned, u32, f32, u8, (u32)(a[i] * 1e6f + 2.5e9f)) MAP(to_unsigned_from_double, u32, f64, u8, (u32)(a[i] * 1e6 + 2.5e9)) MAP(to_long, i64, f64, f32, (i64)(a[i] * 1e12) + (i64)b[i]) \
  MAP(more_digits, f64, f32, f64, a[i] * b[i]) MAP(fewer_digits, f32, f64, f32, a[i] / 3 + b[i]) MAP(rounded, f32, f32, f32, floorf(a[i]) + ceilf(b[i]) * 3 + truncf(a[i]) * 5 + rintf(b[i]) * 7) \
  MAP(rounded_double, i32, f64, f64, (i32)floor(a[i]) + (i32)ceil(b[i]) * 3 + (i32)round(a[i]) * 5 + (i32)nearbyint(b[i]) * 7) MAP(nearest, i32, f32, f64, lrintf(a[i]) + llrint(b[i]) * 3 + lroundf(a[i]) * 5 + llround(b[i]) * 7) \
  MAP(to_short, i16, f32, u8, a[i] * 99 >= 32767.f ? 32767 : a[i] * 99 <= -32768.f ? -32768 : lrintf(a[i] * 99)) MAP(root, f32, f32, u8, sqrtf(fabsf(a[i]))) MAP(signs, f64, f64, f64, fabs(a[i]) - -b[i]) \
  MAP(least_float, f32, f32, f32, a[i] < b[i] ? a[i] : b[i]) MAP(choose_float, f32, f32, f32, a[i] < 0 ? a[i] - 0.5f : b[i] + 0.5f) MAP(choose_by_int, f64, i16, f64, a[i] > k ? b[i] : 0) MAP(not_less, i8, f64, f32, !(a[i] < b[i])) \
  MAP(no_number, u8, f32, f32, isunordered(a[i] > 0 ? NAN : a[i], b[i]) + 2 * !((a[i] > 0 ? NAN : a[i]) >= b[i])) MAP(with_long_double, i32, f32, u8, (20.5L + k < a[i]) + (i32)(k + 0.5L - b[i])) \
  MAP(counted, u16, u8, u8, i * 3 + k) MAP(counted_float, f32, f32, u8, a[i] + i) MAP(filled, u64, u8, u8, k) MAP(looked_up, u32, u8, u8, table[a[i]] + zigzag[b[i] & 15]) MAP(gathered, f32, f32, u8, a[b[i] % (u32)n]) \
  MAP(reversed, u16, u16, u8, a[n - 1 - i] + b[i]) MAP(gray, u8, rgb, u8, (a[i].r * 77 + a[i].g * 150 + a[i].b * 29 + 128) >> 8) MAP(alpha, u8, rgba, u8, a[i].a) MAP(first_of_four, u32, rgba, u8, a[i].r + a[i].b) \
  MAP(norm, f32, pair, u8, a[i].re * a[i].re + a[i].im * a[i].im) MAP(only_real, f32, pair, u8, a[i].re) MAP(only_last, f32, point, u8, a[i].z) MAP(dot3, f32, point, point, a[i].x * b[i].x + a[i].y * b[i].y + a[i].z * b[i].z) \
  MAP(mono, i16, stereo, u8, (a[i].l + a[i].r) / 2) MAP(fields, u32, mixed, u8, a[i].key + a[i].low * a[i].flag) MAP(of_four, f64, four, u8, a[i].a - a[i].c + a[i].d) MAP(far_apart, u8, row, u8, a[i].it[5] + b[i]) \
  MAP(to_rgba, rgba, rgb, u8, ((rgba){ a[i].b, a[i].g, a[i].r, 255 })) MAP(to_rgb, rgb, rgba, u8, ((rgb){ a[i].r, a[i].g, a[i].b })) MAP(to_pairs, pair, f32, f32, ((pair){ a[i], b[i] })) MAP(to_points, point, f32, f32, ((point){ a[i], b[i], 1 })) \
  MAP(to_stereo, stereo, i16, i16, ((stereo){ a[i], b[i] })) MAP(to_mixed, mixed, u32, u8, ((mixed){ a[i], a[i] >> 3, b[i], 7 })) MAP(times, pair, pair, pair, ((pair){ a[i].re * b[i].re - a[i].im * b[i].im, a[i].re * b[i].im + a[i].im * b[i].re })) \
  X(with_gaps, pair, f32, u8, 0, EACH d[i].im = a[i]; return 0;) X(swapped, stereo, stereo, stereo, 1, EACH { i16 t = a[i].l; d[i].l = a[i].r; d[i].r = t; } return 0;) \
  X(backwards, u32, u32, u32, 1, for (int i = n - 1; i >= 0; i--) d[i] = a[i] + b[i]; return 0;) X(backwards_pairs, pair, pair, pair, 1, for (int i = n; i-- > 0;) { d[i].re = a[i].im; d[i].im = b[i].re; } return 0;) \
  X(pointers, u16, u16, u16, 1, const u16 *end = a + n; while (a != end) *d++ = *a++ + 1; return end - a;) X(count_down, u8, u8, u8, 1, while (n--) *d++ = *a++ ^ *b++; return n;) \
  X(at_least_once, u32, u32, u32, 1, int i = 0; if (n) do d[i] = a[i] * 3; while (++i < n); return i;) X(small_counter, u8, u8, u8, 1, for (u8 i = 0; i < (u8)n; i++) d[i] = a[i] + 1; return 0;) \
  X(unsigned_index, u32, u32, u32, 1, for (u32 i = 0; i < (u32)n; i++) d[(u32)(i + 0xfffffff0u + 16)] = a[i]; return 0;) X(stride, u16, u16, u16, 1, int by = 1 + (k & 1); for (int i = 0; i * by < n; i++) d[i * by] = a[i * by] + 5; return 0;) \
  X(every_other, u8, u8, u8, 1, for (int i = 1; i < n; i += 2) d[i] = a[i - 1] + b[i]; return 0;) X(neighbours, u16, u16, u16, 1, for (int i = 1; i + 1 < n; i++) d[i] = a[i - 1] + 2 * a[i] + a[i + 1]; return 0;) \
  X(four_behind, u32, u32, u32, 1, for (int i = 4; i < n; i++) d[i] = d[i - 4] + a[i]; return 0;) X(one_behind, u32, u32, u32, 1, for (int i = 1; i < n; i++) d[i] = d[i - 1] + a[i]; return 0;) \
  X(one_ahead, u8, u8, u8, 1, for (int i = 0; i + 1 < n; i++) d[i] = d[i + 1] + a[i]; return 0;) X(two_stores, u16, u16, u16, 1, for (int i = 0; i < n / 2; i++) { d[i] = a[i]; d[i + n / 2] = b[i] + d[i]; } return 0;) \
  X(former, u16, u16, u16, 1, u16 before = k; EACH { u16 now = a[i]; d[i] = now - before; before = now; } return before;) X(two_formers, f32, f32, f32, 1, f32 x = 1, y = 2; EACH { d[i] = (a[i] + x + y) / 4; y = x; x = b[i]; } return x + y + 5000;) \
  X(last_value, u8, u8, u8, 1, int last = -1, i; for (i = 0; i < n; i++) d[i] = last = a[i] + 1; return last * 1000 + i;) X(scattered, u32, u8, u8, 0, for (int i = 0; i < n && n >= 16; i++) d[zigzag[a[i] & 15]] = b[i] + i; return 0;) \
  X(histogram, u32, u8, u8, 0, for (int i = 0; i < n && n >= 16; i++) d[a[i] & 15]++; return 0;) X(if_greater, u32, u32, u32, 1, EACH if (a[i] > b[i]) d[i] = a[i]; return 0;) X(if_greater8, u8, u8, u8, 1, EACH if (a[i] > b[i]) d[i] = 1; return 0;) \
  X(limited_in_place, i16, i16, i16, 1, EACH if (d[i] > a[i]) d[i] = k; return 0;) X(positive_to_zero, f32, f32, f32, 1, EACH if (d[i] > a[i]) d[i] = 0; return 0;) X(if_backwards, u16, u16, u16, 1, for (int i = n; i--;) if (a[i] & 8) d[i] = b[n - 1 - i]; return 0;) \
  X(if_wide, u64, u8, u64, 0, EACH if (a[i] > 200) d[i] = b[i] + 1; return 0;) X(either_way, u16, u16, u16, 1, EACH { if (a[i] & 1) d[i] = b[i]; else if (a[i] & 2) d[i] = 7; else d[i] = a[i]; } return 0;) \
  X(read_if, u8, u8, u8, 0, EACH d[i] = i < n - 3 ? a[i + 3] : 0; return 0;) X(divide_if, u16, u16, u8, 0, EACH d[i] = b[i] ? a[i] / b[i] : 9; return 0;) X(local, u8, u8, u8, 0, u8 t[300] = { 0 }; EACH if (a[i] & 4) t[i] = b[i]; memcpy(d, t, n); return 0;) \
  X(in_memory, u32, u32, u32, 1, EACH d[0] += a[i]; return 0;) X(flag_in_memory, u32, u32, u32, 1, EACH if (a[i] == b[i]) d[0] = 1; return 0;) X(stays, u32, u32, u32, 1, EACH d[i] = a[0] + b[i]; return 0;) \
  X(trade, u64, u64, u64, 1, u64 *e = d + n / 2; EACH { u64 t = *d; *d = *e; *e = t; } return 0;) X(read_again, u16, u16, u16, 1, u32 s = 0; EACH { d[0] |= b[i]; d[i] = a[i]; s += d[0]; } return s;) \
  X(until_zero, u8, u8, u8, 1, int i = 0; for (; i < n && a[i]; i++) d[i] = a[i]; return i;) X(two_totals, u32, u16, u16, 0, u32 s = 0; u16 m = 0; EACH { s += d[i] = a[i] + b[i]; m = m > a[i] ? m : a[i]; } return (u64)s << 16 | m;) \
  SUM(sum8, u32, u8, u8, k, s += a[i]) SUM(sum_signed8, i32, i8, u8, 0, s += a[i]) SUM(sum16, i64, i16, u8, 5, s += a[i]) SUM(sum_unsigned16, u32, u16, u8, 0, s -= a[i]) SUM(sum32, u64, u32, i32, 0, s += a[i] + (u64)b[i]) \
  SUM(wraps, u8, u8, u8, 3, s += a[i]) SUM(wraps16, i16, i16, i16, 3, s += a[i] - b[i]) SUM(dot16, u32, i16, i16, 0, s += a[i] * b[i]) SUM(dot16_wide, i64, i16, i16, 0, s += a[i] * b[i]) SUM(squares, u64, i16, u8, 0, s += a[i] * a[i]) \
  SUM(dot8, u32, u8, u8, 0, s += a[i] * b[i]) SUM(dot_signed8, i32, i8, i8, 0, s += a[i] * b[i]) SUM(distances, u32, u8, u8, 0, s += abs(a[i] - b[i])) SUM(distances16, u32, i16, i16, 0, s += abs(a[i] - b[i])) \
  SUM(all_bits, u32, u64, u8, 0, s += __builtin_popcountll(a[i])) SUM(how_many, i32, u8, u8, 0, s += a[i] == b[i]) SUM(how_many_floats, u32, f32, f32, 0, if (a[i] < b[i]) s++) SUM(sum_if, u32, u16, u8, 0, if (b[i] & 1) s += a[i]) \
  SUM(smallest, i32, i16, u8, 100000, s = a[i] < s ? a[i] : s) SUM(largest, u8, u8, u8, 0, if (a[i] > s) s = a[i]) SUM(largest_magnitude, i32, i16, u8, 0, s = abs(a[i]) > s ? abs(a[i]) : s) SUM(smallest64, u64, u64, u8, -1, s = s < a[i] ? s : a[i]) \
  SUM(any, u32, u8, u32, 0, s |= a[i] & b[i]) SUM(every, u16, u16, u8, -1, s &= a[i] | 0x1234) SUM(parity, u64, u64, u8, k, s ^= a[i]) SUM(product, u32, u8, u8, 1, s *= a[i] | 1) SUM(sum_of_floats, f32, f32, u8, 1e6f, s += a[i]) \
  X(rows4, u8, row, row, 0, int s = 0; for (int y = 0; y < 4 && n >= 4; y++) for (int x = 0; x < 4; x++) s += abs(a[y].it[x + 20] - b[y].it[x]); return s;) \
  X(rows16, u8, row, row, 0, int s = k; for (int y = 0; y < n; y++) for (int x = 0; x < 16; x++) s += abs(a[y].it[x + 8] - b[y].it[x]); return s;) \
  X(rows_skipped, u8, row, row, 0, u32 s = 0; for (int y = 0; y < n; y++) { if (a[y].it[0] & 1) continue; if (y == 5) s = 9; s += y; for (int x = 0; x < 8; x++) s += a[y].it[x] * b[y].it[x + 16]; } return s;) \
  X(rows_watched, u32, row, row, 0, u32 s = 0; for (int y = 0; y < n; y++) { d[y] = s; for (int x = 0; x < 24; x++) s += a[y].it[x]; if (s > 9000) break; } return s;) \
  X(unrolled, u32, u32, u32, 0, u32 t[4] = { 1, 2, 3, 4 }; EACH for (int j = 0; j < 4; j++) t[j] = t[(j + 1) & 3] * 3 + a[i]; return t[0] + t[1] * 3 + t[2] * 5 + t[3] * 7;) \
  X(left_early, u8, row, u8, 0, u32 s = 0; EACH { int j, t = 0; for (j = 0; j < 5; j++) { t += a[i].it[j]; if (t > 300) break; } s = s * 3 + j + t; } return s;) \
  X(table_if, u32, u32, u8, 0, EACH { u32 x = a[i] >> 1, by = b[i] & 15, y = 0; if (by) y = table[x % by]; d[i] = y + x; } return 0;) \
  X(table_by_bits, u32, u32, u64, 0, EACH { u32 x = a[i] & 0xff00, low = b[i] & ~0xfeffffffull, y = 0, z = 0; if (x) y = table[__builtin_clz(x)]; if (low) z = table[__builtin_ctz(low)]; d[i] = y + z; } return 0;) \
  X(table_checked, stereo, u32, u8, 0, EACH { u32 x = a[i], y = 0; d[i].r = 0; if (x < 16) { u32 j; if (b[i] & 1) { j = x; d[i].r = 1; } else j = x + 1; y = table[j]; } d[i].l = y; } return 0;) \
  X(behind_first_loop, u8, u32, u8, 0, u32 t[640] = { 0 }, *p = t, s = 0; int i = 0; if (!n) return 0; do *p++ = a[i]; while (++i < n); for (i = 0; i < 300; i++) p[i] = t[i] + 1; for (i = 0; i < 640; i++) s = s * 3 + t[i]; return s;) \
  X(own_array, u8, u32, u8, 0, static u32 t[300]; u32 s = 0; t[0] = 1; EACH t[i] = a[i]; for (int i = 0; i < 3 && n > 2; i++) s = s * 3 + a[i]; return t[0] + s;) \
  X(own_pointers, u8, u8, u8, 0, static u32 t[16]; u32 *last = t, s = 0; t[1] = 1; EACH last = t + (a[i] & 15); *last = 7; for (int i = 0; i < 3; i++) s = s * 3 + k; return t[1] + s;) \
  X(low_half, u64, u64, u8, 0, EACH { u64 x = (a[i] & 0x0001000000010000) >> 16; d[i] = (u32)x ? x : 7; } return 0;) \
  X(half_of_double, u32, f64, u8, 0, EACH { union { f64 whole; f32 half[2]; } u = { a[i] + 0.0001220703125 }; memcpy(d + i, u.half, 4); d[i] += u.half[0] > 0; } return 0;) \
  X(divided_wide, i64, i32, i32, 0, EACH { i32 x = a[i] & 1 ? INT32_MIN : a[i], y = b[i] & 1 ? -1 : b[i] | 1; d[i] = (i64)x / y + (i64)x % y; } return 0;) \
  X(short_sum, u8, u8, u8, 0, int s = 0; for (int i = 0; i < 112 && n >= 112; i++) s += abs((a[i] | 0xfc) - (b[i] & 3)) + (a[i] | 0xf0) + (b[i] | 0xf0) - 500; return s;) \
  X(many_truths, u32, u32, u32, 0, EACH { int t = a[i] < b[i], j = 1; TIMES_24(t = (t & (a[i] > j * 99999999u)) | (t ^ (b[i] > j * 77777777u)); j++;) d[i] = t ? a[i] : b[i]; } return 0;) \
  X(many_sums, u8, u32, u32, 0, u32 s = 0; EACH { u32 j = 1; TIMES_24(s = a[i] > j * 99999999u ? s + b[i] : s + a[i]; j++;) } return s;) \
  X(transposed, row, row, u8, 0, for (int y = 0; y < 8 && n >= 8; y++) for (int x = 0; x < 8; x++) d[x].it[y] = a[y].it[x]; return 0;) \
  BITS(bits_needed, u32, 0, while (x) x >>= 1, m++;) \
  BITS(bits_needed_64, u64, 0, while (x) x >>= 1, m += 3;) \
  BITS(bits_needed_at_least_one, u32, 0, do m++; while (x >>= 1);) \
  BITS(bits_above_lowest, u16, 0, while (x > 1) m += x & 1, x >>= 1;) \
  BITS(bits_above_seven, i32, 0, while (x > 7) x >>= 1, y >>= 1, m--;) \
  BITS(bits_down_to_one, u64, !x, while (x != 1) m += x & 1, x >>= 1;) \
  BITS(bits_set, u32, 0, for (; x; x &= x - 1) m++;) \
  BITS(bits_set_64, u64, 0, for (; x; x >>= 1) m += x & 1;) \
  BITS(bits_trailing, u64, !(x >> 2), while (!(x & 4)) x >>= 1, m++;) \
  BITS(bits_leading, u32, !(x & 0xffff), while (!(x & 0x8000)) x <<= 1, m++;) \
  BITS(bits_highest, u32, !x, int at = 31; while (!(x >> at & 1)) at--; m += at;) \
  BITS(bits_next_power, u32, x > 1u << 31, u32 p = 1; while (p < x) p <<= 1, m++; y ^= p;) \
  BITS(bits_by_shift, u64, x >> 62, int s = 0; while ((u64)1 << s < x) s++; m += s;) \
  BITS(bits_up_to, u32, !x, while (x < 256) x <<= 1, m++;) \
  BITS(bits_more_turns_than_bits, u64, 0, while (x) x >>= 1, y >>= 1;) \
  BITS(bits_with_sign, i32, x < 0, while (x) x >>= 1, m++;) \
  BITS(bits_by_halving, i32, 0, while (x > 1) x /= 2, m++;) \
  BITS(bits_in_sevens, u64, 0, while (x > 127) y = y * 3 + (x & 127), x >>= 7;) \
  BITS(bits_in_fours, u32, 0, do y = y * 3 + (x & 15); while (x >>= 4);) \
  BITS(digits, i32, 0, while (x > 0) y = y * 3 + x % 10, x /= 10;) \
  BITS(bits_round_up, u32, !x, int s = y & 63; while (!(x >> (s & 31) & 1)) s++; m += s;) \
  BITS(bits_round_down, u64, !x, int s = y & 63; while (!(x >> (s & 63) & 1)) s--; m += s;) \
  BITS(bits_round_by_mask, u32, !x, int s = y & 63; while (!(x & 1u << (s & 31))) s++; m += s;) \
  BITS(bits_round_by_mask_down, u64, !x, int s = y & 63; do s--; while (!(x & 1ull << (s & 63))); m += s;) \
  BITS(bits_round_to_one, u32, !x, int s = y & 31; while (x >> (s & 31) != 1) s++; m += s;) \
  BITS(bits_round_to_sign, u32, !x, int s = y & 31; while ((i32)(x << (s & 31)) >= 0) s++; m += s;) \
  BITS(bits_round_to_size, u32, !x, int s = y & 31; while (x << (s & 31) < 256) s++; m += s;) \
  X(bits_assumed, u32, u16, u32, 0, EACH d[i] = assumed(a[i], top_three(a[i] / 2)); return 0;) \
  X(bits_address, u8, u8, u8, 0, volatile intptr_t three = 3; return written_by_way_of_sum(three * 2, three, k % 8 + 4);) \
  X(short_turns, u16, u8, u8, 1, u64 s = 0; int r = 0; EACH { if (a[i] & 3) { r++; continue; } while (r > 3) s += noted(r), r -= 4; d[i] = r + b[i]; if (noted(a[i]) == k) return s; r = 0; } return s + r;) \
  X(short_turns_two_ways, u8, u8, u8, 1, u64 s = 0; int i = 0; while (i < n) { u8 x = a[i++]; if (x < 100) continue; if (x == b[0]) { d[0] = i; continue; } for (int j = 0; j < (x & 7); j++) s = s * 3 + b[j % n]; } return s + i;) \
  X(short_turns_nested, u8, u8, u8, 1, u64 s = 0; EACH { if (a[i] & 1) continue; for (int j = 0; j < i % 9; j++) { if (b[j] & 6) { s++; continue; } s += noted(j); } d[i] = s; } return s;) \
  X(fresh_memory, u32, u32, u32, 0, u32 *p = fresh(4), *q = lent(4), *r = shared(k); *p = *q = *r = 1; change_kept(); u64 s = *p + 2 * *q + 4 * *r; free(p), free(q); return s;) \
  X(fresh_but_pointed_into, u8, u8, u8, 0, char *p = number_in("12"); p[2] = 'a'; *end_of_number = 'b'; u64 s = p[2]; free(p); return s;) \
  X(counts_down, u8, u8, u8, 1, u64 s = 0; while (n--) { if (a[n] == k) break; s += noted(d[n] = b[n]); } return s + n;) \
  X(counts_down_unseen, u8, u8, u8, 1, u64 s = 0; size_t m = n; while (m--) s += noted(*d++ = *a++); return s;) \
  X(sum_in_test, u8, u32, u32, 0, return until_sum(k % 3, k % 5, k % 7, n);) \
  X(sums_of_sums, u8, u8, u8, 0, u64 s = 1, t = 0; for (; n >= 16; n -= 16, a += 16) { SIXTEEN(SUM_OF_SUMS) } return s << 32 ^ t;) \
  ROW(rounds, u64, 16, SIXTEEN(TAKE_SUM) for (int i = 0; i < k % 3; i++) { QUARTER(0, 4, 8, 12) QUARTER(1, 5, 9, 13) QUARTER(2, 6, 10, 14) QUARTER(3, 7, 11, 15) QUARTER(0, 5, 10, 15) QUARTER(1, 6, 11, 12) QUARTER(2, 7, 8, 13) QUARTER(3, 4, 9, 14) } SIXTEEN(PUT) return 0;) \
  ROW(vectors_across_call, u64, 32, two s = { k, n }; SIXTEEN(TWO_SUMS) s[0] = t15[1] ^ u15[0]; SIXTEEN(MIX_TWO) u64 more = with_eight(s[0] ^ s[1]) > 3; SIXTEEN(PUT_TWO) return 0;) \
  MAP(low_half_with_sign, i32, i16, i16, (i16)(0xffff & (((i64)a[i] * b[i] * k + 16384) >> 15)) + noted(i)) \
  X(in_order, u8, f32, f32, 0, f32 s = k; EACH s += a[i] * b[i] * .1f; return bits_of(s);) \
  X(in_order_down, u8, f32, i16, 0, f32 s = k; for (int i = n; i--;) s -= a[i] * .1f * b[i]; return bits_of(s);) \
  X(in_order_against, u8, f64, f32, 0, f64 s = k; EACH s += a[n - 1 - i] * .1 * b[i]; return bits_of(s);) \
  X(in_order_twice, u8, pair, pair, 0, f32 s = 0, t = -0.f; EACH s += a[i].re * b[i].re * .1f - a[i].im, t = t / 2 + a[i].im * b[i].re * .3f; return bits_of(s) * 3 + bits_of(t);) \
  X(in_order_if, u8, f32, f32, 0, f32 s = .1f; EACH if (a[i] * .3f > b[i] * .7f) s += a[i] * .1f; return bits_of(s);) \
  X(in_order_limited, u8, f32, f32, 0, f32 s = .1f; EACH { f32 x = a[i] * b[i] * .1f + b[i]; s = s > 999 ? s - x : s + x; } return bits_of(s);) \
  X(in_order_in_memory, f32, f32, f32, 1, EACH d[0] = d[0] / 2 + a[i] * .01f - b[i] * .03f; return 0;) \
  X(in_order_and_written, f32, f32, f32, 1, f32 s = .1f; EACH { f32 x = a[i] * .1f - b[i] * .3f; s += x; d[i] = x; } return bits_of(s);) \
  X(in_order_so_far, f32, f32, f32, 0, f32 s = .1f; EACH d[i] = s += a[i] * b[i] * .1f; return 0;) \
  X(in_order_of_sums, u8, f32, f32, 0, f32 s = .1f, t = 0; EACH s += a[i] * b[i] * .1f, t += s * b[i]; return bits_of(t);) \
  X(in_order_with_former, u8, f32, f32, 0, f32 s = .1f, before = k; EACH s += before * b[i] * .1f, before = a[i]; return bits_of(s);) \
  X(long_double_waits, f64, f64, f64, 0, long double m = 0; EACH m += a[i]; EACH d[i] = a[i] * (a[i] * (1 / (b[i] * b[i] + 1))); return bits_of(m);) \
  X(alike, point, point, point, 1, EACH d[i].x = a[i].x / 2 - b[i].x / 4, d[i].y = a[i].y / 2 - b[i].y / 4, d[i].z = a[i].z / 2 - b[i].z / 4; return 0;) \
  X(alike_in_place, rgba, rgba, rgba, 1, EACH d[i].a += a[i].a * k, d[i].g += k * a[i].g, d[i].r += a[i].r * k, d[i].b += a[i].b * k; return 0;) \
  X(alike_wider, point, rgb, point, 0, EACH d[i].x = a[i].r * b[i].x, d[i].y = a[i].g * b[i].y, d[i].z = a[i].b * b[i].z; return 0;) \
  X(alike_looked_up, point, rgb, point, 0, EACH d[i].x = table[a[i].r] * b[i].x + k, d[i].y = table[a[i].g] * b[i].y + k, d[i].z = table[a[i].b] * b[i].z + k; return 0;) \
  X(alike_if, stereo, stereo, stereo, 1, EACH { stereo x = a[i], y = b[i]; d[i].l = y.l & 1 ? x.l / 3 : k; d[i].r = y.r & 1 ? x.r / 3 : k; } return 0;) \
  X(alike_down, stereo, stereo, stereo, 1, for (int i = n; i--;) d[i].l = a[i].l ^ b[i].l, d[i].r = a[i].r ^ b[i].r; return 0;) \
  X(alike_but_last, rgba, rgba, rgba, 1, EACH d[i].r = a[i].r | b[i].r, d[i].g = a[i].g | b[i].g, d[i].b = a[i].b | b[i].b, d[i].a = a[i].a ^ b[i].a; return 0;) \
  X(alike_but_swapped, rgb, rgb, rgb, 0, EACH d[i].r = a[i].r + b[i].r, d[i].g = a[i].b + b[i].g, d[i].b = a[i].g + b[i].b; return 0;) \
  X(alike_but_counted, stereo, stereo, u8, 0, EACH d[i].l = a[i].l ^ i, d[i].r = a[i].r ^ i; return 0;) \
  X(alike_but_shared, point, point, f32, 0, EACH d[i].x = a[i].x * b[i], d[i].y = a[i].y * b[i], d[i].z = a[i].z * b[i]; return 0;) \
  X(alike_but_fewer, stereo, rgba, rgba, 0, rgba *e = (rgba *)b; EACH { rgba x = a[i]; d[i].l = x.r, d[i].r = x.g, e[i].r = ~x.r, e[i].g = ~x.g, e[i].b = ~x.b, e[i].a = ~x.a; } return 0;) \
  X(alike_but_summed, stereo, stereo, u8, 0, u32 s = 0; EACH d[i].l = ~a[i].l, d[i].r = ~a[i].r, s += a[i].l; return s;) \
  X(alike_but_apart, u16, u8, u8, 0, u32 last = 0; for (int i = 0; i < n / 5; i++, a += 5) d[2 * i] = two_at(a) + 1, d[2 * i + 1] = two_at(a + 2) + 1, last = two_at(a + 3); return last;) \
  X(read_back_pointers, u32, u8, u8, 0, static u32 *cells[300], it; volatile int once = !!n; it = k; through_row(cells, cells, NULL, &it, d, n), through_cell(cells, cells, NULL, &it, d, once), *cells = NULL, through_either(cells, cells, &it, d, n), into_row(cells, cells, NULL, &it, d, n / 2); return it;) \
  X(read_back_partly, u32, u32, u16, 0, u32 s = 0; EACH { d[i] = a[i] * 3; memcpy((u16 *)(d + i) + 1, b + i, 2); s += d[i]; } return s;) \
  X(read_back, i16, i16, i16, 1, EACH { d[i] = a[i] / 2 + b[i] / 2; d[i] = d[i] < k ? d[i] : k; } return 0;) \
  X(read_back_other, u16, u16, u16, 1, u16 *e = (u16 *)b; EACH { d[i] = a[i] + 1; e[i] = d[i] * 3; d[i] ^= e[i] + a[i]; } return 0;) \
  X(read_back_behind, u16, u16, u16, 1, u16 *e = (u16 *)b; u32 s = 0; EACH { d[i] = a[i] + 1; e[i] = k; s += d[i]; } return s;) \
  X(read_back_more, u16, u8, u16, 0, u64 s = 0; EACH { *(u8 *)(d + i) = a[i]; s += (d[i] * 3 + b[i] * 5) / 7 ^ (d[i] | b[i]) / 9; } return s;) \
  X(read_back_bits, u32, f32, u8, 0, EACH { f32 x = a[i] * .1f; memcpy(d + i, &x, 4); d[i] ^= b[i]; } return 0;) \
  X(read_back_with_sign, u8, u8, u8, 0, i64 s = 0; EACH { d[i] = a[i] + b[i]; s += *(i8 *)(d + i); } return s;) \
  X(read_back_if, u8, u8, u8, 1, u8 *e = (u8 *)b; EACH { u8 x = e[i]; if (a[i] & 1) d[i] = x; e[i] = 7; d[i] += 3; } return 0;) \
  X(many_arrays, u8, u8, u8, 1, int m = n / 4; of_many(d, d + m, d + 2 * m, d + 3 * m, a, a + m, b + 2 * m, b + 3 * m, m); return 0;) \
  X(channels, u8, f32, u8, 0, int c = k % 6 + 1; for (int i = 0; i + c <= n; i += c) for (int j = 0; j < c; j++) d[i + j] = (int)(fabsf(a[i + j]) / 500 * 255 + .5); return 0;) \
  MAP(floor_by_hand, i32, f32, u8, (i32)a[i] - (a[i] < (i32)a[i])) MAP(ceil_by_hand, i64, f64, u8, (i64)a[i] + (a[i] > (i64)a[i])) \
  MAP(to_fraction, i32, f32, f64, (i32)(a[i] * 65536) + (i32)(b[i] * 4096) + (i32)(a[i] * .25f) + (i32)(a[i] * -8)) \
  MAP(from_fraction, f32, i32, u32, a[i] * 0x1p-31f + b[i] * 0x1p-32f + a[i] * 0x1p-33f + b[i] * -.5f) \
  MAP(from_long_fraction, f64, i64, u64, a[i] * 0x1p-64 + b[i] * 0x1p-63 + a[i] * 0x1p-65) \
  X(assumed_of_end, u64, u64, u64, 0, if (n < 8) return 0; static u64 copy[150]; u64 *e = d, *c = copy; u32 s = 0; int i = 0; do *e++ = i; while (++i < n / 2); if (!e) __builtin_unreachable(); \
    i = 0; do *c++ = a[2 * i]; while (++i < n / 2); for (i = 0; i < 3; i++) s = s * 3 + e[i + 1]; return s + copy[n / 4];) \
  X(assumed_among_rows, u8, u8, u8, 0, if (n < 8) return 0; u32 z = a[2] | b[2]; if (z == k + 256) __builtin_unreachable(); u32 x = a[0] | b[0], y = a[1] | b[1], w = a[3] | b[3], e = a[4] | b[4], f = a[5] | b[5], g = a[6] | b[6]; \
    d[0] = -x, d[1] = -y, d[2] = -z, d[3] = -w, d[4] = -e, d[5] = -f, d[6] = -g, d[7] = x; return k + 256;) \
  X(in_memory_and_behind, u32, u32, u32, 1, u32 t = latest = k; EACH { d[i] = t; d[i] = latest + 1; latest = t = a[i] + 7; } return t;)

u32 latest;

#define X(name, D, A, B, overlaps, ...) \
  NOINLINE static u64 name(void *to, const void *from, const void *other, int n, int k) { D *d = to; const A *a = from; const B *b = other; (void)d, (void)a, (void)b, (void)k; __VA_ARGS__ }
ALL
#undef X
#define KIND(T) _Generic((T *)0, f32 *: 4, pair *: 4, point *: 4, f64 *: 8, four *: 8, default: 0)
#define X(name, D, A, B, overlaps, ...) { #name, name, { sizeof(D), sizeof(A), sizeof(B) }, { KIND(D), KIND(A), KIND(B) }, overlaps },
static const struct { const char *name; u64 (*run)(void *, const void *, const void *, int, int); u8 size[3], kind[3], overlaps; } loops[] = { ALL };

enum { ROOM = 1 << 16 };
static void protect(u8 *at, int how) {
#ifdef _WIN32
  DWORD before;
  VirtualProtect(at, ROOM, how ? PAGE_READONLY : PAGE_NOACCESS, &before);
#else
  mprotect(at, ROOM, how ? PROT_READ : PROT_NONE);
#endif
}
static u8 *between_guards(void) {
#ifdef _WIN32
  u8 *all = VirtualAlloc(NULL, 3 * ROOM, MEM_RESERVE | MEM_COMMIT, PAGE_READWRITE);
#else
  u8 *all = mmap(NULL, 3 * ROOM, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
#endif
  protect(all, 0);
  protect(all + 2 * ROOM, 0);
  return all + ROOM;
}
static u64 state = 88172645463325252ull;
static u32 next(void) { state ^= state << 13; state ^= state >> 7; state ^= state << 17; return state >> 20; }
static void fill(u8 *at, int bytes, int kind) {
  static const u8 extremes[] = { 0, 0xff, 0x7f, 0x80, 1, 0xfe, 0x81, 0 };
  int is_extreme = next() & 1;
  for (int i = 0; i < bytes; i += kind ? kind : 1) {
    f32 f = (int)(next() % 8001) / 8.f - 500; f64 d = f;
    if (kind) memcpy(at + i, kind == 4 ? (void *)&f : (void *)&d, kind);
    else at[i] = is_extreme ? extremes[next() & 7] : next();
  }
}

#if defined __x86_64__ && !defined _WIN32
/* The processor keeps the order of stores. */
static volatile int turn;
static u8 told[4], heard;
NOINLINE static void pass(int to) { turn = to; }
NOINLINE static void await(int it) { while (turn != it) {} }
static void *listen(void *nothing) { await(1); heard = told[0]; pass(2); return nothing; }
NOINLINE static void tell(u32 x, int waits) { told[0] = x; told[1] = x >> 8; pass(1); await(waits); told[2] = x >> 16; told[3] = x >> 24; }
static int written_ahead_of_call(void) {
  pthread_t other;
  for (int i = 0; i < 3000; i++) tell(0, 1);
  pass(0);
  pthread_create(&other, NULL, listen, NULL);
  tell(0x11223344, 2);
  pthread_join(other, NULL);
  return heard + told[3];
}
#else
static int written_ahead_of_call(void) { return 0x55; }
#endif

int main(void) {
  static const int counts[] = { 0, 1, 2, 3, 4, 5, 7, 8, 9, 15, 16, 17, 24, 31, 32, 33, 63, 64, 65, 100, 127, 128, 129, 200, 256, 300 };
  static const int shifts[] = { 0, 1, -1, 3, -4, 8, -16, 33, -70 };
  u8 *room[3] = { between_guards(), between_guards(), between_guards() };
  for (unsigned l = 0; l < sizeof loops / sizeof *loops; l++) {
    u64 h = 0;
    for (unsigned c = 0; c < sizeof counts / sizeof *counts; c++) {
      int n = counts[c], size = loops[l].size[0], margin = 80 * size;
      for (int where = 0; where < (loops[l].overlaps ? 11 : 2); where++) {
        u8 *at[3], *first = where == 1 ? room[0] + ROOM - n * size - margin : room[0];
        int bytes = n * size + 2 * margin - (where == 1) * margin;
        fill(first, bytes, loops[l].kind[0]);
        for (int i = 0; i < 3; i++) {
          at[i] = where == 1 ? room[i] + ROOM - n * loops[l].size[i] : room[i];
          if (i) fill(at[i], n * loops[l].size[i], loops[l].kind[i]);
        }
        if (where > 1) at[0] = room[0] + margin, at[1 + (c & 1)] = at[0] + shifts[where - 2] * size;
        h = mix(h, loops[l].run(at[0], at[1], at[2], n, next() % 100));
        for (int i = 0; i < bytes; i++) h = mix(h, first[i]);
      }
    }
    printf("%s %llx\n", loops[l].name, h);
  }
  memset(room[0], 0, ROOM);
  memset(room[1], 1, ROOM);
  protect(room[0], 1);
  for (int n = 0; n < 300; n++) limited_in_place(room[0], room[1], room[2], n, 0), if_greater(room[0], room[1], room[1], n, 0), flag_in_memory(room[0], room[0], room[1], n, 0);
  puts("nothing written");
  protect(room[1] + ROOM, 1);
  memset(room[2], 0, ROOM);
  for (int n = 3; n < 300; n++) {
    u8 *end = room[1] + ROOM;
    memset(end - 16, 1, 16);
    limited_in_place(end - 6, room[2], room[2], n, 1);
    positive_to_zero(end - 12, room[2], room[2], n, 0);
  }
  puts("nothing written next to what is");
  printf("written ahead of the call %x\n", written_ahead_of_call());
}
