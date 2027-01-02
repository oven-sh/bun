// clang-format off
// From UTF-8. Nothing reads behind the end of the bytes.

// The compiler cannot make two loads of one of these.
template<typename T> INLINE T read_once(const void* at) { return ((const volatile Untyped<T>*)at)->v; }
INLINE Chunk chunk_once(const void* at) { return *(const volatile Chunk*)at; }
// Nor can it read the original in place of that copy.
INLINE void set_apart(const void* copy) { asm volatile("" : : "r"(copy) : "memory"); }

// Takes the bytes of one character, of which the first is not ASCII and has been read. Negative if they are not valid.
INLINE i32 next_code(u32 c, const u8*& at, const u8* end) {
  auto takes = [&](u8 lowest = 0x80, u8 highest = 0xbf) __attribute__((always_inline)) {
    u8 next = at < end ? read_once<u8>(at) : 0;
    return (u8)(next - lowest) <= highest - lowest && (at++, c = c << 6 | (next & 63), true);
  };
  if (c - 0xc2 > 0xf4 - 0xc2) return -1;
  if (c < 0xe0) return takes() ? c & 0x7ff : -1;
  if (c < 0xf0) return takes(c == 0xe0 ? 0xa0 : 0x80, c == 0xed ? 0x9f : 0xbf) && takes() ? c & 0xffff : -1;
  return takes(c == 0xf0 ? 0x90 : 0x80, c == 0xf4 ? 0x8f : 0xbf) && takes() && takes() ? c & 0x1fffff : -1;
}
INLINE u16* put_code(u16* out, u32 c) {
  if (c > 0xffff) *out++ = 0xd7c0 + (c >> 10), c = 0xdc00 | (c & 1023);
  return *out = c, out + 1;
}
// There is room for a unit for each byte. Returns how many it took. A strict one gives 0 in place of replacing anything.
template<B is_strict = false> OUTLINE u64 decode_any(u16* start, const u8* at, const u8* end) {
  u16* out = start;
  while (at < end) {
    if (end - at > 8) {
      u64 word = read_once<u64>(at), high = word & 0x8080808080808080;
      *(WideChunk*)out = __builtin_convertvector(__builtin_bit_cast(HalfChunk, word), WideChunk);
      if (!high && (at += 8, out += 8)) continue;
      at += __builtin_ctzl(high) / 8, out += __builtin_ctzl(high) / 8;
    }
    i32 c;
    do c = read_once<u8>(at++), c = c < 128 ? c : next_code(c, at, end), out = put_code(out, c < 0 ? 0xfffd : c);
    while (c > 127 && at < end);
    if (is_strict && c < 0) return 0;
  }
  return out - start;
}
INLINE P decode_wide(const u8* bytes, u64 length) {
  P s = str_new(length, WIDE);
  return LEN(s) = decode_any((u16*)(s + 16), bytes, bytes + length), s;
}

// What simdutf gets to convert: a copy that stays in the cache, and ends between two characters.
struct Portion {
  decltype(Desk::portion)& bytes = DESK.portion;
  u64 size;
  ALWAYS_INLINE void take(const u8* from, u64 left) {
    size = std::min(left, sizeof bytes);
    // For more at once, libc uses an instruction that is far slower on Zen at some distances.
    for (u64 n = 0; n < size; n += 2048) memcpy(bytes + n, from + n, std::min(size - n, 2048ul)), set_apart(bytes);
    if (size < left) trim();
    // Or memory would not be read while this is converted.
    if (left > 1 << 20) for (u64 n = 0; n < sizeof bytes; n += 64) __builtin_prefetch(from + sizeof bytes + n, 0, 2);
  }
  void trim() { size -= (u8)bytes[size - 1] >= 0xc0 ? 1 : (u8)bytes[size - 2] >= 0xc0 ? 2 : (u8)bytes[size - 3] >= 0xc0 ? 3 : 0; }
  u64 units() { return simdutf::utf16_length_from_utf8(bytes, size); }
  // Whatever the bytes are, that writes no more than "units" or "size". It gives 0 unless all is valid, and of that width.
  u64 convert(P to, B wide) { return wide ? simdutf::convert_utf8_to_utf16(bytes, size, (char16_t*)to) : simdutf::convert_utf8_to_latin1(bytes, size, to); }
  // Without AVX-512, two passes are faster than one where little is ASCII.
  ALWAYS_INLINE u64 convert(P to, B wide, B is_dense) {
    if (!wide || !is_dense || vector_size() == 64) return convert(to, wide);
    return simdutf::validate_utf8(bytes, size) ? simdutf::convert_valid_utf8_to_utf16(bytes, size, (char16_t*)to) : 0;
  }
};
constexpr u8 LAST_LATIN1_LEAD = 0xc3;
INLINE Chunk higher(Chunk a, Chunk b) { return __builtin_elementwise_max(a, b); }
// These give null unless the bytes are valid, and then they are more than the units. This one, for 16 to 768 of them, counts as it copies.
INLINE P decode_short(const u8* bytes, u64 length) {
  Portion portion;
  auto units_of = [](Chunk c) { return -(Chunk)(c - 0x80 >= 0x40) - (Chunk)(c >= 0xf0); };
  Chunk highest = CHUNK(portion.bytes + length - 16) = chunk_once(bytes + length - 16), units = units_of(highest) & ~first_bytes(-length % 16);
#pragma nounroll
  for (u64 n = 0; n + 16 < length; n += 16) {
    Chunk c = CHUNK(portion.bytes + n) = chunk_once(bytes + n);
    highest = higher(highest, c), units += units_of(c);
  }
  u64 room = __builtin_reduce_add(__builtin_convertvector(units, Units));
  if (portion.size = length; !room || room >= length || hits_of(highest > 0xf4)) return 0;
  P s = str_new(room, !!hits_of(highest > LAST_LATIN1_LEAD));
  return portion.convert(s + 16, IS_WIDE(s), length - room > 40) ? s : 0;
}
// In the frame that allocates, a stale word of this would keep the last result alive.
OUTLINE P convert_portions(P s, Portion portion, const u8* bytes, u64 length) {
  B wide = IS_WIDE(s);
  for (u64 n = 0, at = 0, room = LEN(s); !n || at + portion.size <= room || at + portion.units() <= room; portion.take(bytes + n, length - n)) {
    u64 count = portion.convert(s + 16 + (at << wide), wide, length - room > length / 8);
    if (!count) break;
    if (at += count; (n += portion.size) == length) return LEN(s) = at, s;
  }
  if (!PAGE_OF(s)->size) dealloc(s);
  return 0;
}
INLINE P decode_long(const u8* bytes, u64 length) {
  Portion portion;
  portion.take(bytes, length);
  auto is_wide = [](const u8* at) { return hits_of(higher(higher(CHUNK(at), CHUNK(at + 16)), higher(CHUNK(at + 32), CHUNK(at + 48))) > LAST_LATIN1_LEAD); };
  B wide = is_wide(bytes + length - 64);
  for (u64 n = 0; !wide && n + 64 < length; n += 64) wide = is_wide(bytes + n);
  // Behind the first portion, this is only a guess.
  u64 room = portion.units() + (portion.size < length ? simdutf::utf16_length_from_utf8((P)bytes + portion.size, length - portion.size) : 0);
  if (room >= length) return 0;
  return convert_portions(str_new(room, wide), portion, bytes, length);
}
INLINE P decode_few(const u8* bytes, u64 length) {
  u16 units[16], all = 0;
  u64 count = decode_any(units, bytes, bytes + length);
#pragma clang loop vectorize(disable) unroll(disable)
  for (u64 n = 0; n < count && all < 256; n++) all = units[n];
  P s = str_new(count, all > 255);
  if (all > 255) return copy_bytes(s + 16, (P)units, 2 * count), s;
#pragma clang loop vectorize(disable) unroll(disable)
  for (u64 n = 0; n < count; n++) s[16 + n] = units[n];
  return s;
}
// Invalid bytes are replaced, in a string with room for a unit for each byte.
OUTLINE P decode_exactly(const u8* bytes, u64 length, B* is_replaced = 0) {
  // As a chunk of a stream may be.
  B is_cut = bytes[0] >> 6 == 2 || bytes[length - 1] >= 0xc0 || bytes[length - 2] >= 0xe0 || bytes[length - 3] >= 0xf0;
  if (P s = is_cut ? 0 : length <= 768 ? decode_short(bytes, length) : decode_long(bytes, length)) return s;
  if (is_replaced) *is_replaced = true;
  return decode_wide(bytes, length);
}
static P str_decode(const u8* bytes, u64 length) {
  if (is_ascii((P)bytes, length)) return str_latin1((const char*)bytes, length);
  if (!HAS_PARTS && !is_bulk(length)) return decode_wide(bytes, length);
  return length < 16 ? decode_few(bytes, length) : decode_exactly(bytes, length);
}
