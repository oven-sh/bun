/* Loops that can take several turns at once, with all sorts of counts, next to memory that may not be touched, and on arrays that overlap. */
#include "repeat.h"
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#else
#include <sys/mman.h>
#endif
typedef uint8_t u8; typedef int8_t i8; typedef uint16_t u16; typedef int16_t i16; typedef uint32_t u32; typedef int32_t i32; typedef int64_t i64;
typedef float f32; typedef double f64;
typedef struct { u8 r, g, b; } rgb; typedef struct { u8 r, g, b, a; } rgba; typedef struct { f32 re, im; } pair; typedef struct { f32 x, y, z; } point;
typedef struct { i16 l, r; } stereo; typedef struct { u32 key; u16 low; u8 flag, rest; } mixed; typedef struct { f64 a, b, c, d; } four; typedef struct { u8 it[24]; } row;

static inline int clamp(int x, int lo, int hi) { return x < lo ? lo : x > hi ? hi : x; }
static inline u8 clip(int x) { return x & ~255 ? (-x) >> 31 & 255 : x; }
static inline i16 clip16(int x) { return (x + 0x8000u) & ~0xffff ? (x >> 31) ^ 0x7fff : x; }
static const u16 table[256] = { 3, 1, 4, 1, 5, 9, 2, 6, [100] = 53589, [200] = 7932, [255] = 65535 };
static const u8 zigzag[16] = { 0, 1, 5, 6, 2, 4, 7, 12, 3, 8, 11, 13, 9, 10, 14, 15 };

#define TIMES_4(x) x x x x
#define TIMES_24(x) TIMES_4(x x x x x x)
#define EACH for (int i = 0; i < n; i++)
#define MAP(name, D, A, B, value) X(name, D, A, B, 0, EACH d[i] = value; return 0;)
/* It does not matter if what has been written is read again. */
#define MIX(name, T, value) X(name, T, T, T, 1, EACH d[i] = value; return 0;)
#define SUM(name, S, A, B, first, step) X(name, u8, A, B, 0, S s = first; EACH step; return s;)
#define ALL \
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
  X(transposed, row, row, u8, 0, for (int y = 0; y < 8 && n >= 8; y++) for (int x = 0; x < 8; x++) d[x].it[y] = a[y].it[x]; return 0;)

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
}
