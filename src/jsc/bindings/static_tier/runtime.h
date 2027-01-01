// clang-format off
// BunStaticTier.cpp includes this twice, the second time for --check. primitives.ts has the paths that are generated in line.

INLINE f64 from_bits(u64 bits) { return __builtin_bit_cast(f64, bits); }
#if CPU(X86_64)
INLINE i64 f64_i64(f64 x) { return _mm_cvttsd_si64(_mm_set_sd(x)); }
#else
INLINE i64 f64_i64(f64 x) { return fabs(x) < 0x1p63 ? (i64)x : INT64_MIN; }
#endif
INLINE P R_P(Address x) { return (P)x; }
INLINE Address P_R(P x) { return (u64)x; }
INLINE V P_V(P x) { return (V)x; }
INLINE P V_P(V x) { return (P)x; }
INLINE B P_is_ref(P x) { return (u64)x >= 16; }
INLINE u32 argument_count(void) { return state.call % (1 << TARGET_SHIFT); }
INLINE V new_target(void) { return state.call >> TARGET_SHIFT; }
INLINE B V_is_ref(V x) { return x - 16 < (1ul << ADDRESS_BITS) - 16; }
INLINE B V_is_number(V x) { return x >> ADDRESS_BITS; }
INLINE V f64_V(f64 x) {
  V v = __builtin_bit_cast(u64, x) + (1ul << ADDRESS_BITS);
  __builtin_assume(v >> ADDRESS_BITS);
  return v;
}
INLINE f64 V_f64(V x) { return from_bits(x - (1ul << ADDRESS_BITS)); }
INLINE V i64_V(i64 x) { return f64_V(x); }
INLINE i64 V_i64(V x) { return f64_i64(V_f64(x)); }
INLINE B N_is_int(N x) { return x >= INT64_MIN + 8; }
INLINE B N_is_number(N x) { return x >= INT64_MIN + 5; }
INLINE N P_N(P x) { return INT64_MIN + (u64)x; }
INLINE N N32_N(N32 x) { return LIKELY(x >= INT32_MIN + 8) ? x : INT64_MIN + (x & 7); }
INLINE N32 N_N32(N x) { return LIKELY(N_is_int(x)) ? x : INT32_MIN + (x & 7); }
static const f64 special_numbers[8] = { NAN, 0, 0, 1, NAN, NAN, -0.0 };
INLINE f64 N_f64(N x) { return LIKELY(N_is_int(x)) ? x : special_numbers[x & 7]; }
INLINE N f64_N(f64 x) { return x != x ? INT64_MIN + 5 : !x && signbit(x) ? INT64_MIN + 6 : f64_i64(x); }
INLINE V N_V(N x) { return N_is_number(x) ? f64_V(N_f64(x)) : x & 7; }
INLINE N V_N(V x) { return V_is_number(x) ? f64_N(V_f64(x)) : P_N(V_P(x)); }

INLINE i64 i64_min(i64 a, i64 b) { return a < b ? a : b; }
INLINE i64 i64_max(i64 a, i64 b) { return a > b ? a : b; }
INLINE f64 f64_min(f64 a, f64 b) { return a < b ? a : b < a ? b : a != b ? NAN : signbit(a) ? a : b; }
INLINE f64 f64_max(f64 a, f64 b) { return a > b ? a : b > a ? b : a != b ? NAN : signbit(a) ? b : a; }
INLINE f64 f64_mod(f64 a, f64 b) {
  i64 x = f64_i64(a), y = f64_i64(b);
  if (UNLIKELY(x < 0 || y <= 0 || x != a || y != b)) return y > 0 && y == b && fabs(a) < 0x1p53 ? copysign(x % y + (a - x), a) : fmod(a, b);
  return x < y ? a : x >> 32 ? x % y : (u32)x % (u32)y;
}
// Small integer exponents go by squaring, to round as JavaScriptCore does.
static f64 f64_pow(f64 a, f64 b) {
  if (i64 n = f64_i64(b); a == 2 && n == b && (u64)n + 1022 < 2046) return std::bit_cast<f64>((n + 1023) << 52);
  if (b != b || (fabs(a) == 1 && isinf(b))) return NAN;
  if (fabs(b) == 0.5 && a > 0) return b > 0 ? sqrt(a) : 1 / sqrt(a);
  if (b < 0 || b > 1000 || b != (int)b) return pow(a, b);
  f64 result = 1;
  for (int n = b; n; n >>= 1, a *= a)
    if (n & 1) result *= a;
  return result;
}
INLINE f64 round_half_up(f64 x) { return copysign(ceil(x) - (ceil(x) - 0.5 > x), x); }
INLINE i64 round_counter(i64 x) {
  if (LIKELY((u64)x + SAFE <= 2 * SAFE)) return x;
  if (llabs(x) >= 1l << 62) die("unsupported: an integer counter passed 2^62");
  return f64_i64(x);
}
RARE __attribute__((const)) i32 wrap_int32(f64 x) { return isfinite(x) ? (i64)fmod(x, 4294967296.0) : 0; }
#define X(name) static f64 math_##name(f64 x) { return name(x); }
X(cbrt) X(sin) X(cos) X(tan) X(asin) X(acos) X(atan) X(sinh) X(cosh) X(tanh) X(asinh) X(acosh) X(atanh) X(exp) X(expm1) X(log) X(log2) X(log10) X(log1p)
#undef X
static f64 math_atan2(f64 y, f64 x) { return atan2(y, x); }
// As std::hypot rounds in JavaScriptCore. Here, its products would be fused with their sums on ARM64.
static f64 math_hypot3(f64 x, f64 y, f64 z) {
  if (isinf(x) || isinf(y) || isinf(z)) return INFINITY;
  if (x != x || y != y || z != z) return NAN;
  f64 most = std::max(std::max(fabs(x), fabs(y)), fabs(z));
  return most ? (x /= most, y /= most, z /= most, most * sqrt(x * x + y * y + z * z)) : 0;
}
static f64 math_hypot(f64 x, f64 y) { return hypot(x, y); }
[[noreturn]] RARE void dead_code(void) { die("reached code that was inferred to be dead"); }

// See prebuilt.h.
static B is_prebuilding, has_finished;
[[noreturn]] RARE void leave_step(const char* reason, u64 subject);

// For tracing.h, in bytes: the pages that may be taken between two collections, what is left of those, and how far the heap may outgrow what is live.
static i64 allowance, until_collection, headroom, largest_allocation;
static i64 marked_bytes;
// One of the PROCESS_VARIABLES, wherever it is. It is for a time, a seed or the like, half of which would pass for a reference for as long as it lasts.
#define NO_ROOT [[gnu::section(".bss.static_tier_numbers")]] static
KEPT_VARIABLES
#include "heap.h"
#include "region.h"
#include "returns.h"
#include "text.h"

// Values whose type is not known at compile time

INLINE i64 num_clamp(f64 x) { return fabs(x) < MAX_POSITION ? (i64)x : x > 0 ? MAX_POSITION : x < 0 ? -MAX_POSITION : 0; }
INLINE B f64_truthy(f64 x) { return x < 0 || x > 0; }
OUTLINE f64 other_to_number(V v) {
  if (v < 16) return special_numbers[v];
  if (!is_string(v)) die("unsupported: this conversion of an object to a number");
  return parse_number(V_P(v), true);
}
INLINE f64 to_number(V v) { return LIKELY(V_is_number(v)) ? V_f64(v) : other_to_number(v); }
// Also makes property keys: a symbol passes through.
static P to_string(V v) {
  if (V_is_number(v)) return str_number(V_f64(v));
  if (v < 16) return EMPTY + (v == 0 ? 16 : v == 1 ? 44 : v == 2 ? 64 : 88);
  return V_P(v);
}
OUTLINE V add_slow(V a, V b) {
  if (!is_string(a) && !is_string(b)) return f64_V(to_number(a) + to_number(b));
  P x = to_string(a), y = to_string(b), sum = str_add(x, y);
  return P_V(sum);
}
static B loose_equals(V a, V b) {
  if (a < 2 || b < 2) return a < 2 && b < 2;
  return is_string(a) && is_string(b) ? str_equals(V_P(a), V_P(b)) : to_number(a) == to_number(b);
}
INLINE i64 hash_value(V v) {
  if (V_is_number(v)) return f64_truthy(V_f64(v)) ? hash_bits(v) : 0;
  // The collector only knows how to mend the tables of tables.h.
  if (UNLIKELY(program.moves) && !is_string(v)) program.moves = false;
  return is_string(v) ? str_hash(V_P(v)) : hash_bits(v);
}

#include "object.h"
#include "bits.h"
#include "source.h"
#include "dynamic.h"
#include "heap_keys.h"
#include "elements.h"
#include "parts.h"
#include "owned.h"
#include "frames.h"
#include "replaced.h"
#include "bridge.h"
#include "bigint.h"
static B sys_is_terminal(u64 fd);
PROCESS_VARIABLES
#include "system.h"
#include "rooms.h"
KEPT_VARIABLES
#include "patterns.h"
#include "json_tokens.h"
#include "wording.h"
#include "headroom.h"
#include "pressure.h"
#include "unmapping.h"
#include "survey.h"
#include "rest.h"

#include "symbols.h"

// Buffers. These clamp their ranges, and take the length of any typed array for its number of bytes, which is no more.

static P bytes_text(P bytes, u64 from, u64 to, B utf8) {
  to = std::min<u64>(to, LEN(bytes));
  if (from >= to) return EMPTY;
  return utf8 ? str_decode((u8*)BYTES_OF(bytes) + from, to - from) : str_latin1(BYTES_OF(bytes) + from, to - from);
}
// For bytes that have just been decoded into this text, and that nothing will read again.
static void bytes_give_way(P bytes, P text) {
  if (u64 size = LEN(bytes), room = (u64)LEN(text) << IS_WIDE(text); room)
    hand_over_by(BYTES_OF(bytes), size, size, [&](u64, u64 end) { return DATA(text) + (room - 1) * end / size; });
}
// There are 16 digits or 64.
static P bytes_digits(P bytes, u64 from, u64 to, P digits, B pads) {
  to = std::min<u64>(to, LEN(bytes));
  if (from >= to) return EMPTY;
  u64 count = to - from, length = LEN(digits) == 16 ? 2 * count : (count + 2) / 3 * 4;
  P s = str_new(length, 0), out = s + 16, table = DATA(digits);
  const u8 *in = (u8*)BYTES_OF(bytes) + from, *end = in + count;
  if (LEN(digits) == 16) {
    for (; end - in >= 8; in += 8, out += 16) {
      WideChunk pairs = __builtin_convertvector(*(HalfChunk*)in, WideChunk);
      CHUNK(out) = look_up(CHUNK(table), (Chunk)(pairs >> 4 | pairs << 8) & 15);
    }
    for (; in < end; in++) *out++ = table[*in >> 4], *out++ = table[*in & 15];
    return s;
  }
  if (u64 whole = count / 3 * 3; is_bulk(whole))
    out += simdutf::binary_to_base64((P)in, whole, out, table[63] == '/' ? simdutf::base64_default : simdutf::base64_url), in += whole;
  // From a value to its digit: for the capitals, the other letters, and each of the last twelve.
  Chunk distances = CHUNK(table + 50) - PLACES - 50;
  distances[0] = 'A';
  for (; end - in >= 16; in += 12, out += 16) {
    typedef u32 Four __attribute__((vector_size(16)));
    Four x = (Four)look_up(CHUNK(in), Chunk { 2, 1, 0, 0, 5, 4, 3, 3, 8, 7, 6, 6, 11, 10, 9, 9 });
    Chunk six = (Chunk)((x >> 18 & 63) | (x >> 4 & 63 << 8) | (x << 10 & 63 << 16) | (x << 24 & 63 << 24));
    CHUNK(out) = six + look_up(distances, __builtin_elementwise_sub_sat(six, Chunk {} + 51) - (Chunk)(six > 25));
  }
  for (; in < end; in += 3, out += 4) {
    u32 three = in[0] << 16 | (in + 1 < end ? in[1] << 8 : 0) | (in + 2 < end ? in[2] : 0);
    UNTYPED(u32, out) = table[three >> 18] | table[three >> 12 & 63] << 8 | table[three >> 6 & 63] << 16 | table[three & 63] << 24;
  }
  for (; in > end; in--) *--out = '=', LEN(s) -= !pads;
  return s;
}
// Undefined unless `values` has a digit of that many bits for each character.
static P str_undigits(P s, P values, u64 bits) {
  flatten(s);
  u64 end = LEN(s), held = 0, count = 0;
  while (bits == 6 && end && str_code(s, end - 1) == '=') end--;
  P binary = str_new(end * bits / 8, 0), out = binary + 16;
  u64 n = 0;
  // simdutf skips spaces, and then comes up short.
  if (u64 whole = end & -4; bits == 6 && !IS_WIDE(s) && is_bulk(whole))
    if (auto made = simdutf::base64_to_binary(DATA(s), whole, out); !made.error && made.count == whole / 4 * 3) n = whole, out += made.count;
  for (; bits == 4 && !IS_WIDE(s) && n + 16 <= end; n += 16, out += 8) {
    Chunk c = CHUNK(DATA(s) + n), is_letter = (Chunk)((c | 32) - 'a' < 6);
    if (hits_of(~is_letter & (Chunk)(c - '0' > 9))) break;
    WideChunk pairs = (WideChunk)((c & 15) + (is_letter & 9));
    *(HalfChunk*)out = __builtin_convertvector(pairs << 4 | pairs >> 8, HalfChunk);
  }
  for (; bits == 6 && !IS_WIDE(s) && n + 16 <= end; n += 16, out += 12) {
    typedef u32 Four __attribute__((vector_size(16)));
    Chunk c = CHUNK(DATA(s) + n);
    // One more than its value, of either alphabet.
    Chunk six = ((c - ('A' - 1)) & (Chunk)(c - 'A' < 26)) | ((c - ('a' - 27)) & (Chunk)(c - 'a' < 26)) | ((c + (53 - '0')) & (Chunk)(c - '0' < 10)) | (63 & (Chunk)((c == '+') | (c == '-'))) | (64 & (Chunk)((c == '/') | (c == '_')));
    if (hits_of(six == 0)) break;
    Four x = (Four)(((WideChunk)(six - 1) & 255) << 6 | (WideChunk)(six - 1) >> 8);
    Chunk bytes = look_up((Chunk)(x << 12 | x >> 16), Chunk { 2, 1, 0, 6, 5, 4, 10, 9, 8, 14, 13, 12 });
    memcpy(out, &bytes, 12);
  }
  if (bits == 6 && !IS_WIDE(s) && LEN(values) >= 123)
    for (const u8 *in = (u8*)DATA(s), *table = (u8*)BYTES_OF(values); n + 4 <= end && std::max({ in[n], in[n + 1], in[n + 2], in[n + 3] }) < 123; n += 4, out += 3) {
      u32 a = table[in[n]], b = table[in[n + 1]], c = table[in[n + 2]], d = table[in[n + 3]];
      if ((a | b | c | d) > 63) break;
      out[0] = a << 2 | b >> 4, out[1] = b << 4 | c >> 2, out[2] = c << 6 | d;
    }
  for (; n < end; n++) {
    u32 c = str_code(s, n), digit = c < LEN(values) ? (u8)BYTES_OF(values)[c] : 255;
    if (digit >> bits) return nullptr;
    held = held << bits | digit;
    if ((count += bits) >= 8) *out++ = held >> (count -= 8);
  }
  return binary;
}
static i64 bytes_move(P target, u64 at, P source, u64 from, u64 to) {
  to = std::min<u64>(to, LEN(source));
  if (from >= to || at >= LEN(target)) return 0;
  u64 count = std::min(to - from, LEN(target) - at);
  memmove(BYTES_OF(target) + at, BYTES_OF(source) + from, count);
  return count;
}
static void bytes_fill(P bytes, u64 from, u64 to, u64 value) {
  to = std::min<u64>(to, LEN(bytes));
  if (from < to) memset(BYTES_OF(bytes) + from, value, to - from);
}
static i64 bytes_compare(P a, P b) {
  i64 order = (LEN(a) && LEN(b) ? memcmp(BYTES_OF(a), BYTES_OF(b), i64_min(LEN(a), LEN(b))) : 0) ?: (i64)LEN(a) - LEN(b);
  return (order > 0) - (order < 0);
}
static i64 bytes_write(P target, u64 at, P s) {
  flatten(s);
  if (Typed bytes { {}, LEN(s), DATA(s) }; !IS_WIDE(s)) return bytes_move(target, at, (P)&bytes, 0, LEN(s));
  u64 count = 0;
  for (; count < LEN(s) && at < LEN(target); count++) BYTES_OF(target)[at++] = str_code(s, count);
  return count;
}
// Step 0 starts a hash, 1 adds the bytes, and 2 writes the digest over them.
static void bytes_hash(P context, u64 size, u64 step, P bytes) {
  auto run = [&]<typename Context>(int (*start)(Context*), auto add, auto finish) {
    // Copying it takes longer than a short input does.
    Context copy, *c = (u64)BYTES_OF(context) % alignof(Context) ? &copy : (Context*)BYTES_OF(context);
    RELEASE_ASSERT(LEN(context) >= sizeof copy && (step != 2 || LEN(bytes) == size));
    if (UNLIKELY(c == &copy)) memcpy(c, BYTES_OF(context), sizeof copy);
    step == 0 ? start(c) : step == 1 ? add(c, BYTES_OF(bytes), LEN(bytes)) : finish((u8*)BYTES_OF(bytes), c);
    if (UNLIKELY(c == &copy)) memcpy(BYTES_OF(context), c, sizeof copy);
  };
  if (size == 16) run(MD5_Init, MD5_Update, MD5_Final);
  if (size == 20) run(SHA1_Init, SHA1_Update, SHA1_Final);
  if (size == 28) run(SHA224_Init, SHA224_Update, SHA224_Final);
  if (size == 48) run(SHA384_Init, SHA384_Update, SHA384_Final);
  if (size == 32) run(SHA256_Init, SHA256_Update, SHA256_Final);
  if (size == 64) run(SHA512_Init, SHA512_Update, SHA512_Final);
}
// Adds the first block of an HMAC.
static void bytes_hash_key(P context, u64 size, P key, u64 mask) {
  u32 length = size > 32 ? 128 : 64, count = std::min<u32>(LEN(key), length);
  P room = alloc(length, OF_NUMBERS), from = BYTES_OF(key);
  memset(room, mask, length);
  for (u32 n = 0; n < count; n++) room[n] ^= from[n];
  Typed block { {}, length, room };
  bytes_hash(context, size, 1, (P)&block);
  dealloc(room);
}
// Adds the UTF-8 of a string, in pieces that stay in the cache.
static void bytes_hash_text(P context, u64 size, P s) {
  if (stays_rope(s)) return hash_rope(context, size, s);
  if (Typed bytes { {}, LEN(s), DATA(s) }; !IS_WIDE(s) && is_ascii(DATA(s), LEN(s))) return bytes_hash(context, size, 1, (P)&bytes);
  constexpr u64 STEP = 2048;
  P room = alloc(3 * i64_min(LEN(s), STEP) + 1, OF_NUMBERS);
  for (u64 from = 0, to; from < LEN(s); from = to) {
    to = LEN(s) - from <= STEP ? LEN(s) : from + STEP - is_pair(s, from + STEP - 1);
    Sequence piece { {}, to - from, P_R(DATA(s) + (from << IS_WIDE(s))), IS_WIDE(s) };
    Typed bytes { {}, encode_to(room, (P)&piece) - room, room };
    bytes_hash(context, size, 1, (P)&bytes);
  }
  dealloc(room);
}
static P str_utf8(P s) {
  if (P binary = stays_rope(s) ? str_new(size_of_rope(s), 0) : 0) return encode_rope(DATA(binary), LEN(binary), s), binary;
  if (!IS_WIDE(s) && is_ascii(DATA(s), LEN(s))) return s;
  if (auto* units = (char16_t*)DATA(s); IS_WIDE(s) && is_bulk(LEN(s)) && simdutf::validate_utf16(units, LEN(s))) {
    P binary = str_new(simdutf::utf8_length_from_utf16(units, LEN(s)), 0);
    return (void)simdutf::convert_valid_utf16_to_utf8((char16_t*)DATA(s), LEN(s), DATA(binary)), binary;
  }
  if (P binary = is_bulk(LEN(s)) ? 0 : str_new(encoded_size(s), 0)) return encode_to(binary + 16, s), binary;
  u64 length;
  char* bytes = str_encode(s, &length);
  P binary = str_latin1(bytes, length);
  dealloc(bytes);
  return binary;
}
// Whether the result of "str_utf8" can be made.
static B str_utf8_fits(P s) {
  if (LEN(s) < TOO_LONG / 3 && !lacks_pages_for(2 * PAGE + 6ul * LEN(s))) return true;
  if (stays_rope(s)) return str_fits(size_of_rope(s), 0);
  if (!IS_WIDE(s) && is_ascii(DATA(s), LEN(s))) return true;
  u64 size = IS_WIDE(s) ? simdutf::utf8_length_from_utf16_with_replacement((char16_t*)DATA(s), LEN(s)).count : simdutf::utf8_length_from_latin1(DATA(s), LEN(s));
  // The others go through "str_encode".
  return IS_WIDE(s) && str_is_well_formed(s) ? str_fits(size, 0) : size < TOO_LONG && has_room(2 * PAGE + 3ul * LEN(s) + size);
}
// The same for the text of some bytes. The encoding is a BufferEncodingType.
static B bytes_text_fits(P bytes, u64 from, u64 to, i64 encoding) {
  to = std::min<u64>(to, LEN(bytes)), from = std::min(from, to);
  u64 count = to - from;
  if (encoding) return str_fits(encoding == 7 ? 2 * count : encoding > 4 ? (count + 2) / 3 * 4 : count >> (encoding == 2), encoding == 2);
  if (count < TOO_LONG && !lacks_pages_for(16 + 2 * count)) return true;
  P start = BYTES_OF(bytes) + from;
  if (!simdutf::validate_utf8(start, count)) return str_fits(count, WIDE);
  u8 highest = 0;
  for (u8 byte : std::span(start, count)) highest = std::max(highest, byte);
  return str_fits(simdutf::utf16_length_from_utf8(start, count), highest > 0xc3);
}

// The process

static B sys_is_terminal(u64 fd) {
  static u8 standard[3];
  return fd > 2 ? isatty(fd) : (standard[fd] ?: (standard[fd] = 1 + isatty(fd))) - 1;
}
// In the order of DATE_FIELDS in host.js, for a valid time. https://howardhinnant.github.io/date_algorithms.html#civil_from_days
INLINE i64 date_field(f64 time, u64 field) {
  u64 biased = f64_i64(time) + 700 * 146097 * 86400000l;
  u32 days = biased / 86400000, ms = biased % 86400000;
  if (field > 2) return field == 3 ? ms / 3600000 : field == 4 ? ms / 60000 % 60 : field == 5 ? ms / 1000 % 60 : field == 6 ? ms % 1000 : (days + 4) % 7;
  // As Neri and Schneider do, in years that begin with March.
  u32 quarters = 4 * (days + 719468) + 3;
  u64 years = 2939745ul * (quarters % 146097 | 3);
  u32 in_year = (u32)years / 11758980, months = 2141 * in_year + 197913, is_next = in_year >= 306;
  return field == 2 ? (u16)months / 2141 + 1 : field ? (months >> 16) - 1 - 12 * is_next : quarters / 146097 * 100l + (i64)(years >> 32) + is_next - 280000;
}
// For toISOString, in the years 0 to 9999.
static P date_text(f64 time) {
  P s = str_ascii("0000-00-00T00:00:00.000Z");
#pragma unroll
  for (u32 field = 0; field < 7; field++)
    for (u32 n = field ? 2 + (field == 6) : 4, at = 3 + 3 * field + (field == 6), rest = date_field(time, field) + (field == 1); n--; rest /= 10) s[16 + at--] += rest % 10;
  return s;
}
// Of ASCII. Infinity if the time is local, unless that is expected.
// What "toISOString" makes, also without the milliseconds or without the time. Or NaN.
INLINE f64 usual_date(P s) {
  constexpr char form[] = "0000-00-00T00:00:00.000Z";
  if (LEN(s) != 10 && ((LEN(s) != 20 && LEN(s) != 24) || DATA(s)[LEN(s) - 1] != 'Z')) return NAN;
  u32 fields[8] = {}, *field = fields;
#pragma unroll
  for (u32 n = 0; n < 23; n++) {
    if ((n == 10 && LEN(s) == 10) || (n == 19 && LEN(s) == 20)) break;
    u8 digit = DATA(s)[n] - form[n];
    if (digit > (form[n] == '0' ? 9 : 0)) return NAN;
    form[n] == '0' ? (void)(*field = 10 * *field + digit) : (void)field++;
  }
  auto [year, month, day, hour, minute, second, rest, _] = fields;
  if (!year || month - 1 > 11 || day - 1 >= (month == 2 ? 28 : 30 + ((month ^ month >> 3) & 1)) || hour > 23 || minute > 59 || second > 59) return NAN;
  // In years that begin with March.
  year -= month < 3;
  i32 days = 365 * year + year / 4 - year / 100 + year / 400 + (153 * ((month + 9) % 12) + 2) / 5 + day - 719469;
  return days * 864e5 + ((hour * 60 + minute) * 60 + second) * 1e3 + rest;
}
static f64 parsed_date(P s, B& is_local) {
  f64 time = usual_date(s);
  return is_local = false, time == time ? time : v8::ParseDateTimeString((u8*)CHARS(s), LEN(s), is_local);
}
static f64 date_parse(P s, B expects_local) {
  B is_local;
  f64 time = parsed_date(s, is_local);
  return time != time ? NAN : is_local > expects_local ? INFINITY : time;
}
static P sys_directory(void) {
  if (const char* known = program.has_system ? Natives::Processes::directoryForProgram() : nullptr) return str_decode((u8*)known, strlen(known));
  char path[PATH_MAX];
  return getcwd(path, sizeof path) ? str_decode((u8*)path, strlen(path)) : 0;
}
static P sys_hostname(void) {
  char name[HOST_NAME_MAX + 1];
  return gethostname(name, sizeof name) ? 0 : str_decode((u8*)name, strlen(name));
}
static struct { u64 day; f64 first, last; } zone_offsets[251];
// In milliseconds. NaN where libc and the engine, which has tables of its own, are not known to agree.
static f64 sys_zone_offset(f64 time) {
  static const B agrees = [] {
    const char* zone = getenv("TZ");
    char path[PATH_MAX] = {};
    // If libc cannot open the file, it stays with UTC for good.
    if (errno = 0, tzset(); errno == EMFILE || errno == ENFILE) return false;
    // Its allocator leaves this error behind even if it succeeds, whenever the break has come to lie among our addresses.
    if (errno == ENOMEM) {
      void* volatile probe = malloc(64 << 10);
      if (!probe) return false;
      free(probe);
    }
    // Its tables may have been replaced.
    if (strcmp(tzname[0], "UTC") && (getenv("ICU_DATA") || getenv("ICU_TIMEZONE_FILES_DIR"))) return false;
    // The engine goes by the link's name, and a container may have another zone mounted over its UTC file.
    if (!zone) return readlink("/etc/localtime", path, sizeof path - 1) > 0 ? !strstr(path, "UTC") || !strcmp(tzname[0], "UTC") : errno == ENOENT;
    snprintf(path, sizeof path, "/usr/share/zoneinfo/%s", zone);
    return !strcmp(zone, "UTC") || (isASCIIUpper(*zone) && strchr(zone, '/') && !strchr(zone, '.') && !getenv("TZDIR") && !access(path, R_OK));
  }();
  static const B is_universal = agrees && !strcmp(tzname[0], "UTC");
  if (is_universal && time == time) return 0;
  if (!agrees || !(time >= 0 && time < 2e12)) return NAN;
  auto offset_at = [](time_t second) {
    struct tm local;
    return localtime_r(&second, &local) && !(local.tm_gmtoff % 60) ? local.tm_gmtoff * 1000.0 : NAN;
  };
  // No zone has changed its offset and changed it back within a day.
  auto& recent = zone_offsets;
  u64 day = (u64)f64_i64(time) / 86400000;
  auto& entry = recent[day % std::size(recent)];
  if (entry.day != day + 1) entry = { day + 1, offset_at(86400 * day), offset_at(86400 * day + 86399) };
  return entry.first == entry.last ? entry.first : offset_at(time / 1000);
}
static i64 sys_argc(void) { return argumentCount; }
static P sys_arg(i64 n) { return str_decode((u8*)arguments[n], strlen(arguments[n])); }
static P sys_environment(i64 n) {
  char* entry = Natives::Processes::startupEnvironment()[n];
  return entry ? str_decode((u8*)entry, strlen(entry)) : 0;
}
static void assume_unset(P name) {
  char* bytes = str_encode(name);
  if (getenv(bytes)) die(str_encode(str_add(str_ascii("this program was built for an environment without "), name)));
  dealloc(bytes);
}
// Returns 0 or minus the error.
static i64 write_all(int fd, const char* bytes, u64 length) {
  for (u64 at = 0; at < length;) {
    i64 written = write(fd, bytes + at, length - at);
    pollfd writable { fd, POLLOUT, 0 };
    if (written >= 0) at += written;
    else if (errno == EAGAIN) poll(&writable, 1, -1);
    else if (errno != EINTR) return -errno;
  }
  return 0;
}
// A long text in ASCII is written from where it is. It may be the sum of a few pieces, as a line and its end are.
struct PlainText {
  static constexpr u32 MAX_DEPTH = 3;
  iovec pieces[1 << MAX_DEPTH];
  u32 count = 0;
  B add(P s, u32 length, u32 depth) {
    if (!is_rope(s)) return pieces[count++] = { DATA(s), length }, !IS_WIDE(s) && is_ascii(DATA(s), length);
    Rope r = *ROPE(s);
    return !is_draft(s) && depth < MAX_DEPTH && add(R_P(r.left), r.split, depth + 1) && add(R_P(r.right), length - r.split, depth + 1);
  }
  B takes(P s) { return LEN(s) > 1 << 16 && add(s, LEN(s), 0); }
  // One call, so that nothing of another process gets between the pieces.
  i64 write_to(int fd) {
    i64 result = writev(fd, pieces, count);
    if (result < 0 && errno != EAGAIN && errno != EINTR) return -errno;
    u64 written = i64_max(result, 0);
    for (auto [start, size] : std::span(pieces, count)) {
      u64 done = std::min(written, size);
      if (i64 error = write_all(fd, (P)start + done, size - done)) return error;
      written -= done;
    }
    return 0;
  }
};
static B str_is_plain(P s) { return PlainText().takes(s); }
static i64 sys_write_text(int fd, P s) {
  if (PlainText plain; plain.takes(s)) return plain.write_to(fd);
  u64 length;
  char* bytes = str_encode(s, &length);
  i64 result = write_all(fd, bytes, length);
  return dealloc(bytes), result;
}
static void sys_write(int fd, P s) { sys_write_text(fd, s); }
static int read_error;
static P sys_read_error(void) { return str_ascii(Bun__errnoName(read_error) ?: "UNKNOWN"); }
static P sys_read(P path) {
  u64 length;
  char* name = str_encode(path, &length);
  errno = EINVAL;
  FILE* file = strlen(name) == length ? fopen(name, "rb") : 0;
  read_error = errno;
  dealloc(name);
  if (!file) return 0;
  Vector bytes = {};
  for (length = 0; length == bytes.capacity * 4; length += fread((u8*)bytes.items + length, 1, bytes.capacity * 4 - length, file)) vector_grow(&bytes);
  read_error = errno;
  P s = ferror(file) ? 0 : str_decode((u8*)bytes.items, length);
  fclose(file);
  release_storage(bytes.items, 4 * bytes.capacity);
  return s;
}
static f64 started;
static void host_wake(f64 due, u64 news) { Natives::Guest::wakeAt(due + started, news | (careful_switches ? Natives::Guest::HasAskedToCollect : 0)); }
static void host_leave_turn(u64 steps, u64 timers) { Natives::Guest::restOfTurn = { (uint8_t)steps, (uint8_t)(steps >> 8), (uint32_t)timers }; }
static f64 sys_clock(B monotonic) {
  if (UNLIKELY(is_prebuilding)) leave_step("sys_clock", 0);
  struct timespec now;
  clock_gettime(monotonic ? CLOCK_MONOTONIC : CLOCK_REALTIME, &now);
  return now.tv_sec * 1e3 + now.tv_nsec / 1e6 - monotonic * started;
}
static f64 sys_random(void) {
  NO_ROOT u64 seed;
  while (!seed)
    if (syscall(SYS_getrandom, &seed, 8, 0) < 0 && errno != EINTR) {
      int fd = open("/dev/urandom", O_RDONLY | O_CLOEXEC);
      if (fd < 0 || syscall(SYS_read, fd, &seed, 8) != 8) die("unsupported: a system without getrandom or /dev/urandom");
      close(fd);
    }
  seed ^= seed >> 12, seed ^= seed << 25, seed ^= seed >> 27;
  return (seed * 0x2545f4914f6cdd1d >> 11) * 0x1p-53;
}
static void verify_exit(void), print_attic(void);
RARE void print_bales(const char* occasion);
[[noreturn]] static void sys_exit(int code) {
  if (INSPECTS(THE_REST)) Fast::inspect_end();
  if (FENCING) end_fences();
  end_survey();
  if (FINDS_DANGLING) search_dangling();
  if (program.heap_size && getenv(names.leftovers)) weigh_leftovers("exit");
  if (getenv(names.statistics)) fprintf(stderr, "collections: %lu\n", collections);
  if (const char* wanted = finished_tours ? getenv(names.statistics) : nullptr; wanted && !strcmp(wanted, "tours")) fprintf(stderr, "tours: %lu\n", finished_tours);
  if (const char* wanted = getenv(names.statistics); wanted && !strcmp(wanted, "attic")) print_attic();
  if (const char* wanted = program.has_bales ? getenv(names.statistics) : nullptr; wanted && !strcmp(wanted, "bales")) print_bales("the exit");
  if (Natives::Loop::beforeExit) Natives::Loop::beforeExit();
  if (program.has_system) Natives::Processes::finish();
  verify_exit();
  _exit(code);
}
[[noreturn]] RARE void sys_trap(P what) { die(str_encode(str_add(str_ascii("unsupported: "), what))); }

[[noreturn]] RARE void sys_broken(P rule) { die(str_encode(str_add(rule, str_ascii(" does not hold")))); }

#include "builtins.h"
#include "numbers.h"
#include "views.h"
#include "calls.h"
#include "equality.h"
#include "chained_tables.h"
#include "web.h"
#include "files.h"
#include "rows.h"
#include "documents.h"
PROCESS_VARIABLES
// All that follows is of the process.
#undef KEPT_VARIABLES
#include "services.h"
#include "prebuilt.h"
#include "stress.h"
BEGIN_UNSANITIZED
#include "stale.h"
END_UNSANITIZED
#include "tracing.h"
#include "twins.h"
#include "targets.h"
#include "common_text.h"
#include "common_ropes.h"
#include "weak.h"
#include "idle.h"
#include "mortal.h"
#include "suspicion.h"
#include "reviews.h"
#include "scout.h"
#include "appraisal.h"
#include "lull.h"
#include "ebbs.h"
#include "dikes.h"
#include "hibernation.h"
#include "leftovers.h"
BEGIN_UNSANITIZED
#include "census.h"
#include "doubts.h"
#include "fences.h"
#include "dangling.h"
END_UNSANITIZED
#include "borrowers.h"
#include "sweeping.h"
#include "joint.h"
#include "pending.h"
#include "webassembly.h"

// Inlined, this would leave foreign addresses in registers, which the program's outer frames would save. Returns the inspector's seed.
OUTLINE u32 prepare_start(void) {
  startOfClock = started = sys_clock(true);
  state.memos = memos;
  void** function = state.functions;
#define X(name, effects) *function++ = (void*)name;
  RUNTIME_FUNCTIONS(X)
#undef X
  if (program.prebuilt != PREBUILDS) forbid_stores((u64)state.functions, STATE + sizeof(State));
  for (Page*& page : state.current) page = &no_page;
  for (u64 size = 0; size <= MAX_TABULATED; size += 4) state.bins[size / 4] = computed_bin(size);
  memset(state.mask, 255, 16);
  auto lend = [n = 0]<typename T>(VectorOf<T>& v) mutable { v = { (T*)state.first_storage[n++], 0, FIRST_STORAGE / sizeof(T) }; };
  lend(state.re_stack), lend(retired_shapes), lend(weak_lists), lend(permanent_cells[0]), lend(unique_bodies[0]), lend(arena_chunks);
  start_text();
  start_tracing();
  if (program.prebuilt != RESTORES) leave_gap();
  if (CAN_STRESS) start_stress();
  // What is restored from the build has to be there, and nothing else.
  u32 seed = std::exchange(program.inspects, 0) * !CHECKING;
  if (seed && program.prebuilt == PREBUILDS) program.inspects = INSPECTS_THE_BUILD;
  else if (seed && program.prebuilt != RESTORES) Fast::start_inspector(seed);
  if (CHECKING && program.finds_dangling && program.prebuilt != PREBUILDS && program.prebuilt != RESTORES) move_heap_for_dangling();
  allow_whole_stack();
  if (program.parts) start_parts();
  return seed;
}
static void* start(void) {
  first_frame = (P)__builtin_frame_address(0);
  u32 seed = prepare_start();
  if (CHECKING && program.finds_dangling && program.prebuilt == RESTORES) move_heap_for_dangling();
  if (CHECKING && program.finds_dangling && program.prebuilt != PREBUILDS) start_dangling((P)alloca(LENT_FRAMES * LENT_SIZE));
  if (seed && program.prebuilt == RESTORES) Fast::start_inspector(seed);
  if (program.prebuilt != RESTORES) generated(program.set_globals);
  // The outer frames may have slots that nothing writes.
  Fast::scrub_stack();
  generated(program.run);
  if (CHECKING) collect(0), collect_all();
  sys_exit(0);
}
