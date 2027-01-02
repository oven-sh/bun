// clang-format off
// The value of a BigInt is a Latin-1 string: two's complement in as few 64-bit words as will do, and at least one, with the lowest first.
// So equal numbers are equal strings. These return null for what is too large for these methods, or an error. The engine does those.

typedef __int128 i128;
typedef unsigned __int128 u128;
// Only what takes linear time goes beyond twice the first. The second is well below the engine's limit.
constexpr u64 MAX_WORDS = 4096, MAX_LINEAR_WORDS = 1 << 22;
#define WORD_COUNT(s) (LEN(s) / 8ul)
INLINE B big_is_negative(P s) { return (i8)CHARS(s)[LEN(s) - 1] < 0; }
INLINE u64 big_word(P s, u64 n) { return n < WORD_COUNT(s) ? UNTYPED(u64, CHARS(s) + 8 * n) : -(u64)big_is_negative(s); }
INLINE P big_small(i128 x) { return str_short(__builtin_bit_cast(Chunk, x), x == (i64)x ? 8 : 16); }
INLINE i128 big_low(P s) { return (u128)big_word(s, 1) << 64 | big_word(s, 0); }
INLINE P big_trimmed(P s) {
  while (LEN(s) > 8 && UNTYPED(i64, s + 8 + LEN(s)) == UNTYPED(i64, s + LEN(s)) >> 63) LEN(s) -= 8;
  return s;
}
template<typename Next> INLINE P big_new(u64 count, Next next) {
  P s = str_new(8 * count, 0);
#pragma clang loop unroll(disable) vectorize(disable)
  for (u64 n = 0; n < count; n++) UNTYPED(u64, s + 16 + 8 * n) = next(n);
  return big_trimmed(s);
}
// As `big_word`, for loops.
INLINE auto words_of(P s) { return [data = CHARS(s), count = WORD_COUNT(s), fill = -(u64)big_is_negative(s)](u64 n) { return n < count ? UNTYPED(u64, data + 8 * n) : fill; }; }
INLINE u64 add_words(u64 a, u64 b, u64* carry) {
  u128 sum = (u128)a + b + *carry;
  return *carry = sum >> 64, sum;
}
// Words in a string are only aligned to four bytes.
typedef u64 Limb __attribute__((aligned(4), may_alias));
// Möller and Granlund's division by a word whose top bit is set. The same divisor mostly comes many times.
struct Divisor {
  u64 word, inverse;
  static Divisor of(u64 word) {
    NO_ROOT Divisor last;
    return last.word == word ? last : last = { word, (u64)(((u128)~word << 64 | UINT64_MAX) / word) };
  }
  // `high` is less than the divisor, and becomes the remainder.
  u64 divide(u64* high, u64 low) const {
    u128 guess = (u128)inverse * *high + ((u128)*high << 64 | low);
    u64 digit = (guess >> 64) + 1, rest = low - digit * word, over = -(u64)(rest > (u64)guess);
    if (digit += over, rest += word & over; UNLIKELY(rest >= word)) digit++, rest -= word;
    return *high = rest, digit;
  }
};
// Adds or subtracts `count` words times `factor`, and returns the carry or the borrow.
template<B subtracts> INLINE u64 accumulate(Limb* to, const Limb* from, u64 count, u64 factor) {
  u64 carry = 0;
  for (u64 n = 0; n < count; n++) {
    u128 sum = (u128)from[n] * factor + (subtracts ? ~to[n] : to[n]) + carry;
    to[n] = subtracts ? ~(u64)sum : (u64)sum, carry = sum >> 64;
  }
  return carry;
}
template<B subtracts> static void combine_words(Limb* to, const Limb* end, const Limb* from, u64 count) {
  u64 carry = accumulate<subtracts>(to, from, count, 1);
  for (to += count; carry && to < end; to++) carry = subtracts ? !(*to)-- : !++*to;
}
// Fills `m + n` words. Long factors go by Karatsuba's method.
static void multiply_words(Limb* out, const Limb* x, u64 m, const Limb* y, u64 n) {
  if (m < n) std::swap(x, y), std::swap(m, n);
  // That is 256 bits.
  if (m == 4 && n == 4) {
    u64 words[8] {};
#pragma clang loop unroll(full)
    for (u64 j = 0; j < 4; j++) words[4 + j] = accumulate<false>(words + j, x, 4, y[j]);
    return (void)__builtin_memcpy(out, words, sizeof words);
  }
  if (n < 40) {
    u128 product = 0;
    for (u64 i = 0, first = y[0]; i < m; i++, product >>= 64) out[i] = product += (u128)x[i] * first;
    out[m] = product;
    for (u64 j = 1; j < n; j++) out[m + j] = accumulate<false>(out + j, x, m, y[j]);
    return;
  }
  u64 half = (m + 1) / 2, size = half + 1;
  Limb *middle = (Limb*)__builtin_alloca(32 * size), *a = middle + 2 * size, *b = a + size, *end = out + m + n;
  if (n <= half) {
    multiply_words(out, x, half, y, n), multiply_words(middle, x + half, m - half, y, n);
    memset(out + half + n, 0, 8 * (m - half));
    return combine_words<false>(out + half, end, middle, m - half + n);
  }
  multiply_words(out, x, half, y, half), multiply_words(out + 2 * half, x + half, m - half, y + half, n - half);
  memcpy(a, x, 8 * half), memcpy(b, y, 8 * half), a[half] = b[half] = 0;
  combine_words<false>(a, b, x + half, m - half), combine_words<false>(b, b + size, y + half, n - half);
  multiply_words(middle, a, size, b, size);
  combine_words<true>(middle, a, out, 2 * half), combine_words<true>(middle, a, out + 2 * half, m + n - 2 * half);
  combine_words<false>(out + half, end, middle, std::min(2 * size, m + n - half));
}
INLINE void negate_words(Limb* to, const Limb* from, u64 count) {
  for (u64 n = 0, carry = 1; n < count; n++) to[n] = add_words(~from[n], 0, &carry);
}
// `s` is new, and has a magnitude in all but its last word.
INLINE P big_signed(P s, B is_negative) {
  UNTYPED(u64, DATA(s) + LEN(s) - 8) = 0;
  if (is_negative) negate_words((Limb*)DATA(s), (Limb*)DATA(s), WORD_COUNT(s));
  return big_trimmed(s);
}
// The magnitude of `s`, in at least one word. `room` is only used if it is negative.
INLINE const Limb* magnitude_of(P s, void* room, u64* count) {
  const Limb* words = (Limb*)CHARS(s);
  if (big_is_negative(s)) negate_words((Limb*)room, words, WORD_COUNT(s)), words = (Limb*)room;
  return *count = WORD_COUNT(s) - (LEN(s) > 8 && !words[WORD_COUNT(s) - 1]), words;
}
INLINE void shift_words(Limb* to, const Limb* from, u64 count, int shift) {
  u64 carry = 0;
#pragma clang loop unroll(disable) vectorize(disable)
  for (u64 n = 0, word; n < count; n++) word = from[n], to[n] = word << shift | carry, carry = word >> 1 >> (63 - shift);
  to[count] = carry;
}
struct Magnitude {
  u64 count, words[2 * MAX_WORDS + 2];
  Magnitude(u64 zeros) : count(zeros) { memset(words, 0, 8 * count); }
  Magnitude(P s) : count(WORD_COUNT(s)) {
    for (u64 n = 0, carry = big_is_negative(s), flip = -carry; n < count; n++) words[n] = add_words(big_word(s, n) ^ flip, 0, &carry);
    trim();
  }
  void trim() { while (count && !words[count - 1]) count--; }
  P signed_as(u64 carry) { return big_new(count + 1, [&, flip = -carry](u64 n) { return add_words((n < count ? words[n] : 0) ^ flip, 0, &carry); }); }
  // The result has one more word.
  void scale(u64 factor, u64 carry) {
    for (u64 n = 0; n < count; n++) {
      u128 product = (u128)words[n] * factor + carry;
      words[n] = product, carry = product >> 64;
    }
    words[count++] = carry;
  }
  u64 divide(u64 divisor) {
    int shift = __builtin_clzl(divisor);
    Divisor by = Divisor::of(divisor << shift);
    u64 rest = 0;
    if (shift) shift_words(words, words, count, shift), rest = words[count];
    for (u64 n = count; n--;) words[n] = by.divide(&rest, words[n]);
    return trim(), rest >> shift;
  }
};
RARE P big_multiply_long(P a, P b) {
  if (LEN(a) < LEN(b)) std::swap(a, b);
  if (WORD_COUNT(b) > MAX_WORDS / 2 || WORD_COUNT(a) > MAX_LINEAR_WORDS) return 0;
  u64 m, n, piece[MAX_WORDS];
  WTF::Vector<u64> room(big_is_negative(a) ? WORD_COUNT(a) : 0);
  const Limb *x = magnitude_of(a, room.mutableSpan().data(), &m), *y = magnitude_of(b, __builtin_alloca(LEN(b)), &n);
  P out = str_new(8 * (m + n + 1), 0);
  Limb* to = (Limb*)DATA(out);
  for (u64 at = 0; at < m; at += MAX_WORDS) {
    u64 count = std::min(MAX_WORDS, m - at);
    if (at) memcpy(piece, to + at, 8 * n);
    multiply_words(to + at, x + at, count, y, n);
    if (at) combine_words<false>(to + at, to + at + count + n, piece, n);
  }
  return big_signed(out, big_is_negative(a) != big_is_negative(b));
}
OUTLINE P big_multiply(P a, P b) {
  if (WORD_COUNT(a) + WORD_COUNT(b) > 2 * MAX_WORDS) return big_multiply_long(a, b);
  u64 m, n;
  const Limb *x = magnitude_of(a, __builtin_alloca(LEN(a)), &m), *y = magnitude_of(b, __builtin_alloca(LEN(b)), &n);
  P out = str_new(8 * (m + n + 1), 0);
  multiply_words((Limb*)DATA(out), x, m, y, n);
  return big_signed(out, big_is_negative(a) != big_is_negative(b));
}
// The primes of most elliptic curves are just below a power of two. With such a divisor, this takes 2n + 1 words to n + 1 that leave the same rest.
INLINE B fold_words(Limb* u, const Limb* v, u64 n) {
  for (u64 i = 1; i < n; i++)
    if (~v[i]) return false;
  if (!v[0] || u[2 * n]) return false;
  u128 carry = (u128)accumulate<false>(u, u + n, n, -v[0]) * -v[0];
  for (u64 i = 0; i < n; i++, carry >>= 64) u[i] = carry += u[i];
  return u[n] = carry, true;
}
// Knuth's algorithm D.
INLINE P big_divide_in(Limb* u, P a, P b, B wants_rest) {
  u64 m, n;
  Limb* v = u + WORD_COUNT(a) + 1;
  const Limb *x = magnitude_of(a, u, &m), *y = magnitude_of(b, v, &n);
  if (!y[n - 1]) return 0;
  if (m < n || (m == n && x[n - 1] < y[n - 1])) return wants_rest ? a : big_small(0);
  int shift = __builtin_clzl(y[n - 1]);
  shift_words(u, x, m, shift), shift_words(v, y, n, shift);
  if (wants_rest && m == 2 * n && n > 1 && fold_words(u, v, n)) m = n;
  Divisor top = Divisor::of(v[n - 1]);
  for (Limb* at = u + m - n; at >= u; at--) {
    u64 high = at[n], rest = high, digit = UINT64_MAX;
    if (LIKELY(high < top.word)) {
      digit = top.divide(&rest, at[n - 1]);
      digit -= n > 1 && (u128)digit * v[n - 2] > ((u128)rest << 64 | at[n - 2]);
    }
    if (digit) for (high -= accumulate<true>(at, v, n, digit); UNLIKELY(high); digit--) high += accumulate<false>(at, v, n, 1);
    at[n] = digit;
  }
  P out = str_new(8 * (wants_rest ? n + 1 : m - n + 2), 0);
  if (!wants_rest) return copy_bytes(DATA(out), (P)(u + n), LEN(out) - 8), big_signed(out, big_is_negative(a) != big_is_negative(b));
  u[n] = 0;
#pragma clang loop unroll(disable) vectorize(disable)
  for (u64 i = 0; i < n; i++) ((Limb*)(out + 16))[i] = u[i] >> shift | u[i + 1] << 1 << (63 - shift);
  return big_signed(out, big_is_negative(a));
}
OUTLINE P big_divide(P a, P b, B wants_rest) { return big_divide_in((Limb*)__builtin_alloca(LEN(a) + LEN(b) + 16), a, b, wants_rest); }
OUTLINE P big_divide_long(P a, P b, B wants_rest) {
  if (WORD_COUNT(b) > 512 && WORD_COUNT(a) > WORD_COUNT(b) + 512) return 0;
  return big_divide_in(WTF::Vector<u64>(WORD_COUNT(a) + WORD_COUNT(b) + 2).mutableSpan().data(), a, b, wants_rest);
}
// A small result must not keep the memory of a long operand.
RARE P big_compact(P s, u64 room) {
  if (!s || WORD_COUNT(s) > room / 2) return s;
  return str_latin1(CHARS(s), LEN(s));
}
static P big_shift(P a, i64 left) {
  i64 from = -left >> 6, count = i64_max(WORD_COUNT(a) - from, 1);
  auto word = [words = words_of(a)](i64 n) { return n < 0 ? 0 : words(n); };
  if (UNLIKELY(count > 2 * MAX_WORDS)) {
    if (LEN(a) == 8 && !word(0)) return big_small(0);
    if (count > MAX_LINEAR_WORDS) return 0;
  }
  return big_new(count, [&](i64 n) { return (u64)(((u128)word(from + n + 1) << 64 | word(from + n)) >> (-left & 63)); });
}
static P big_power(P a, u64 exponent) {
  if (u64 base = big_word(a, 0); exponent > 64 && LEN(a) == 8 && !big_is_negative(a) && std::has_single_bit(base)) return big_shift(a, __builtin_ctzl(base) * (exponent - 1));
  P out = big_small(1);
  auto times = [&](P factor) { if (out) out = big_multiply(out, factor); };
  for (int bit = std::bit_width(exponent); bit--;)
    if (times(out); exponent >> bit & 1) times(a);
  return out;
}
// It subtracts if all bits of `flip` are set.
OUTLINE P big_sum(P a, P b, u64 flip) {
  u64 common = i64_min(WORD_COUNT(a), WORD_COUNT(b)), count = WORD_COUNT(a) + WORD_COUNT(b) - common, carry = flip & 1, n = 0;
  P s = str_new(8 * (count + 1), 0);
  Limb *out = (Limb*)(s + 16), *x = (Limb*)CHARS(a), *y = (Limb*)CHARS(b);
  u64 above_x = -(u64)big_is_negative(a), above_y = -(u64)big_is_negative(b) ^ flip;
  for (; n < common; n++) out[n] = add_words(x[n], y[n] ^ flip, &carry);
  for (u64 end = WORD_COUNT(a); n < end; n++) out[n] = add_words(x[n], above_y, &carry);
  for (; n < count; n++) out[n] = add_words(above_x, y[n] ^ flip, &carry);
  return out[n] = above_x + above_y + carry, big_trimmed(s);
}
template<B is_long = false> OUTLINE P big_operate_any(u64 op, P a, P b) {
  u64 count = i64_max(WORD_COUNT(a), WORD_COUNT(b));
  auto left = words_of(a), right = words_of(b);
  i64 y = right(0);
  B is_count = WORD_COUNT(b) == 1 && y == (i32)y;
  if (!is_long && UNLIKELY(count > 2 * MAX_WORDS)) return count > MAX_LINEAR_WORDS ? 0 : big_compact(big_operate_any<true>(op, a, b), count);
  switch (op) {
  case '+': return big_sum(a, b, 0);
  case '-': return big_sum(a, b, -1);
  case '*': return big_multiply(a, b);
  case '/': return (is_long ? big_divide_long : big_divide)(a, b, false);
  case '%': return (is_long ? big_divide_long : big_divide)(a, b, true);
  case '&': return big_new(big_is_negative(b) ? count : WORD_COUNT(b), [&](u64 n) { return left(n) & right(n); });
  case '|': return big_new(count, [&](u64 n) { return left(n) | right(n); });
  case '^': return big_new(count, [&](u64 n) { return left(n) ^ right(n); });
  case '<': return is_count ? big_shift(a, y) : 0;
  case '>': return is_count ? big_shift(a, -y) : 0;
  case 'p': return is_count && y >= 0 ? big_power(a, y) : 0;
  }
  return 0;
}
// Code for integers of 64 bits has up to two words, since one without a sign may take both.
OUTLINE P big_operate_wide(u64 op, P a, P b) {
  if (LEN(b) > 16 || UNLIKELY(!has_short_cell())) return big_operate_any(op, a, b);
  i128 x = big_low(a), y = big_low(b), result;
  if (op == '&' && (y >= 0 || LEN(a) <= 16)) return big_small(x & y);
  if (LEN(a) <= 16) switch (op) {
  case '+': if (!__builtin_add_overflow(x, y, &result)) return big_small(result); break;
  case '-': if (!__builtin_sub_overflow(x, y, &result)) return big_small(result); break;
  case '*': if (!((x | y) >> 64) && (result = (u128)(u64)x * (u64)y) >= 0) return big_small(result); break;
  case '|': return big_small(x | y);
  case '^': return big_small(x ^ y);
  case '/': if (x >= 0 && y > 0) return big_small((u128)x / y); break;
  case '%': if (x >= 0 && y > 0) return big_small((u128)x % y); break;
  case '<': if ((u128)y < 128 && (result = x << y) >> y == x) return big_small(result); break;
  case '>': if ((u128)y < 128) return big_small(x >> y);
  }
  return big_operate_any(op, a, b);
}
INLINE P big_operate_in_line(u64 op, P a, P b) {
  if (LEN(a) + LEN(b) != 16 || UNLIKELY(!has_short_cell())) return big_operate_wide(op, a, b);
  i64 x = UNTYPED(i64, DATA(a)), y = UNTYPED(i64, DATA(b));
  switch (op) {
  case '+': return big_small((i128)x + y);
  case '-': return big_small((i128)x - y);
  case '*': return big_small((i128)x * y);
  case '&': return big_small(x & y);
  case '|': return big_small(x | y);
  case '^': return big_small(x ^ y);
  case '/': case '%':
    if (y <= 0) break;
    return (x | y) >> 32 ? big_small(op == '/' ? x / y : x % y) : big_small(op == '/' ? (u32)x / (u32)y : (u32)x % (u32)y);
  case '<': case '>': if ((u64)y < 64) return big_small(op == '<' ? (i128)x << y : x >> y);
  }
  return big_operate_wide(op, a, b);
}
// `op` is the first character of the operator, or 'p' for a power.
static P big_operate(u64 op, P a, P b) { return big_operate_in_line(op, a, b); }
static i64 big_compare(P a, P b) {
  if (i64 x = big_word(a, 0), y = big_word(b, 0); LEN(a) + LEN(b) == 16) return (x > y) - (x < y);
  if (big_is_negative(a) != big_is_negative(b)) return big_is_negative(a) ? -1 : 1;
  for (u64 n = i64_max(WORD_COUNT(a), WORD_COUNT(b)); n--;)
    if (big_word(a, n) != big_word(b, n)) return big_word(a, n) < big_word(b, n) ? -1 : 1;
  return 0;
}
static P big_truncate(P a, u64 bits, B is_signed) {
  if (u64 spare = 64 - bits; spare < 64) return big_small(is_signed ? (i128)((i64)big_word(a, 0) << spare >> spare) : big_word(a, 0) << spare >> spare);
  if (UNLIKELY(bits > 64 * MAX_WORDS)) {
    if (bits > 64 * MAX_LINEAR_WORDS) return 0;
    if (bits >= 64 * WORD_COUNT(a) && (is_signed || !big_is_negative(a))) return a;
  }
  u64 fill = is_signed && bits ? -(big_word(a, (bits - 1) / 64) >> (bits - 1) % 64 & 1) : 0, high = UINT64_MAX << bits % 64;
  return big_new(bits / 64 + 1, [&](u64 n) { return n < bits / 64 ? big_word(a, n) : (big_word(a, n) & ~high) | (fill & high); });
}
// `x` is an integer.
static P big_of_number(f64 x) {
  if (!(fabs(x) >= 0x1p63 && isfinite(x))) return big_small(f64_i64(x));
  int exponent;
  P mantissa = big_small((i64)ldexp(frexp(x, &exponent), 53));
  return big_shift(mantissa, exponent - 53);
}
static f64 big_number(P a) {
  u64 below = WORD_COUNT(a) - 2, sticky = 0;
  if (WORD_COUNT(a) == 1) return (i64)big_word(a, 0);
  for (u64 n = 0; n < below; n++) sticky |= !!big_word(a, n);
  return ldexp((f64)(i128)((u128)big_word(a, below + 1) << 64 | big_word(a, below) | sticky), 64 * i64_min(below, 32));
}
// For a base that is a power of two.
RARE P big_text_by_bits(P a, u64 bits) {
  WTF::Vector<u64> room(WORD_COUNT(a));
  u64 count, sign = big_is_negative(a);
  const Limb* words = magnitude_of(a, room.mutableSpan().data(), &count);
  u64 digits = (64 * count - __builtin_clzl(words[count - 1]) + bits - 1) / bits;
  P s = str_new(sign + digits, 0), to = DATA(s) + LEN(s);
  *DATA(s) = '-';
  for (u64 at = 0; at < digits * bits; at += bits)
    *--to = "0123456789abcdefghijklmnopqrstuv"[((u128)(at / 64 + 1 < count ? words[at / 64 + 1] : 0) << 64 | words[at / 64]) >> at % 64 & ((1 << bits) - 1)];
  return s;
}
// As the engine has it.
OUTLINE P big_of_magnitude(std::span<const uintptr_t> words, B is_negative) {
  u64 carry = is_negative;
  return big_new(words.size() + 1, [&](u64 n) { return add_words((n < words.size() ? words[n] : 0) ^ -(u64)is_negative, 0, &carry); });
}
// The way to the engine is through base 16, which works for any size.
static P big_text(P a, u64 radix) {
  if (radix - 2 > 34) return 0;
  if (radix != 16 && UNLIKELY(WORD_COUNT(a) > 64)) {
    if (std::has_single_bit(radix) && WORD_COUNT(a) <= MAX_LINEAR_WORDS) return big_text_by_bits(a, __builtin_ctzl(radix));
    if (WORD_COUNT(a) > MAX_WORDS) return 0;
  }
  u64 room = (WORD_COUNT(a) + 1) * (radix == 16 ? 16 : 64) + 64;
  P text = alloc(room, OF_NUMBERS), end = text + room, at = end;
  auto emit = [&](u64 word, int digits, auto radix) { for (; digits--; word /= radix) *--at = "0123456789abcdefghijklmnopqrstuvwxyz"[word % radix]; };
  if (radix == 16) for (u64 n = 0, carry = big_is_negative(a), flip = -carry; n < WORD_COUNT(a); n++) emit(add_words(big_word(a, n) ^ flip, 0, &carry), 16, 16u);
  else {
    Magnitude x(a);
    u64 unit = 1, digits = 0;
    for (u64 next; !__builtin_mul_overflow(unit, radix, &next); unit = next) digits++;
    do radix == 10 ? emit(x.divide(unit), digits, std::integral_constant<u64, 10>()) : emit(x.divide(unit), digits, radix);
    while (x.count);
  }
  while (*at == '0' && at + 1 < end) at++;
  if (big_is_negative(a)) *--at = '-';
  P s = str_latin1(at, end - at);
  return dealloc(text), s;
}
constexpr u64 MAX_SHORT_DIGITS = 38;
// Takes up to so many decimal digits.
INLINE P big_parse_short(P s) {
  u128 x = 0;
  for (u64 n = 0; n < LEN(s); n++) {
    if (!isASCIIDigit(str_code(s, n))) return 0;
    x = 10 * x + (str_code(s, n) - '0');
  }
  return big_small(x);
}
// Takes digits, perhaps behind a minus.
static P big_parse(P s, u64 radix) {
  u64 from = LEN(s) && str_code(s, 0) == '-', carry = from;
  auto digit = [&](u64 n) { return isASCIIHexDigit(str_code(s, n)) ? toASCIIHexValue(str_code(s, n)) : 99u; };
  for (u64 n = from; n < LEN(s); n++) if (digit(n) >= radix) return 0;
  if (from == LEN(s) || radix > 16 || (radix != 16 && LEN(s) > 16 * MAX_WORDS)) return 0;
  if (radix == 16)
    return big_new(LEN(s) / 16 + 1, [&](i64 n) {
      u64 word = 0;
      for (i64 end = LEN(s) - 16 * n, at = i64_max(end - 16, from); at < end; at++) word = word << 4 | digit(at);
      return add_words(word ^ -from, 0, &carry);
    });
  Magnitude x(0ul);
  for (u64 n = from; n < LEN(s);) {
    u64 unit = 1, word = 0;
    for (; n < LEN(s) && unit < 1ul << 60; unit *= radix) word = word * radix + digit(n++);
    x.scale(unit, word), x.trim();
  }
  return x.signed_as(from);
}
