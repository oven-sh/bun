// clang-format off
// A long result of JSON.stringify is mostly measured, hashed or turned into UTF-8, and then it is never written out as a string.
//
// It is a rope. "left" is the draft of JSONWriter, with a zero and the escaped length in place of each long or wide string. "right" lists those
// with their lengths, and "split" is the size in UTF-8. It holds no object, so nothing that the program does later can change it.

// In front of that list, where the latest read has got to: in the text, in the draft and in the list.
// Then the same within a string: in the text, which tells what string that is, and in the string.
enum { READ_TO, DRAFT_READ_TO, LIST_READ_TO, ESCAPED_TO, STRING_ESCAPED_TO, FIRST_GAP };

#if CPU(X86_64)
// The backslashes, below the bytes of UTF-8 that are not first ones. Or -1 for a surrogate or an unusual control character.
template<typename Unit> WITH_AVX512 i64 measure_by_lines(const Unit* at, const Unit* end) {
  constexpr u64 COUNT = 64 / sizeof(Unit);
  typedef Unit Line __attribute__((vector_size(64)));
  typedef bool Mask __attribute__((ext_vector_type(COUNT)));
#define BITS(hits) __builtin_bit_cast(std::conditional_t<COUNT == 64, u64, u32>, __builtin_convertvector(hits, Mask))
  u64 slashes = 0, bytes = 0;
  for (const auto spaces = (__m512i)(Line {} + 32); at < end; at += COUNT) {
    u64 present = _bzhi_u64(-1, i64_min(end - at, COUNT));
    Line c = (Line)(COUNT == 64 ? _mm512_mask_loadu_epi8(spaces, present, at) : _mm512_mask_loadu_epi16(spaces, present, at));
    if (UNLIKELY(BITS((c < 32) & (c - 9 >= 2) & (c != '\r')))) return -1;
    slashes += std::popcount(BITS(((c ^ 2) <= 32) | (c == '\\'))), bytes += std::popcount(BITS(c > 127));
    if constexpr (COUNT == 32) if (bytes += std::popcount(BITS(c > 0x7ff)); UNLIKELY(BITS(c >> 11 == 0x1b))) return -1;
  }
#undef BITS
  return bytes << 32 | slashes;
}
#endif
struct TextSize {
  u64 length = 0, more_bytes = 0;
  // As "escape" writes them. The string is flat or compressed.
  ALWAYS_INLINE void add_escaped(P s);
  template<typename Unit> void add_escaped(const Unit* start, u64 count) {
    length += count;
#if CPU(X86_64)
    if (i64 both = vector_size() == 64 ? measure_by_lines(start, start + count) : -1; both >= 0) return (void)(length += (u32)both, more_bytes += both >> 32);
#endif
    for (u64 n = 0; n < count; n += 16) {
      Sixteen<Unit> units {};
      count - n > 8 || sizeof(Unit) == 1 ? memcpy(&units, start + n, sizeof units) : memcpy(&units, start + n, 16);
      u32 present = (1 << i64_min(count - n, 16)) - 1;
      Chunk c = saturated((Unit*)&units);
      u32 escaped = bits_of((c == '"') | (c == '\\') | (c - 9 < 2) | (c == '\r')) & present, rare = bits_of(c - 32 >= 96) & ~escaped & present;
      if (length += std::popcount(escaped); LIKELY(!rare)) continue;
      more_bytes += std::popcount(bits_of(c > 127) & present), rare &= bits_of(c < 32);
      if constexpr (sizeof(Unit) == 2) more_bytes += std::popcount(bits_of(units > 0x7ff) & present), rare |= bits_of(units >> 11 == 0x1b) & present;
      for (; rare; rare &= rare - 1)
        if (u64 at = n + __builtin_ctz(rare), code = start[at]; code < 32) length += code == '\b' || code == '\f' ? 1 : 5;
        else if (code < 0xdc00 ? at + 1 < count && start[at + 1] >> 10 == 0x37 : at && start[at - 1] >> 10 == 0x36) more_bytes--;
        else length += 5, more_bytes -= 2;
    }
  }
};
// See cold.h.
static void write_cold(P s, u64 from, u64 to, auto take);
INLINE P escape_some(P out, B wide, P s, u64& n, u64 end, u64 most);
// Gives it a range in order, while it returns true, as strings that only last for the call. No pair is split between two of them.
OUTLINE void write_draft(P s, i64 from, i64 to, auto take) {
  if (is_compressed(s)) return write_cold(s, from, to, take);
  if (is_repeat(s)) return write_repeat(s, from, to, take);
  constexpr u64 STEP = 1024;
  static_assert(sizeof DESK.escaped >= 2 * (6 * STEP + ESCAPE_SLACK));
  // The stack may be the engine's, which no string can point to.
  P draft = R_P(ROPE(s)->left), room = DESK.escaped, out = room;
  flatten(draft);
  // The range counts from the start of the room.
  auto flush = [&](u32 wide) {
    i64 count = (std::exchange(out, room) - room) >> wide, first = i64_max(from, 0), last = i64_min(to, count);
    if (Sequence piece { {}, last - first, P_R(room + (first << wide)), wide }; first < last && !take((P)&piece)) to = 0;
    from -= count, to -= count;
  };
  u64 at = 0, item = FIRST_GAP, strings = ROPE(s)->right, start = from;
  auto note = [&](u32 n) -> V& { return UNTYPED(V, DATA(strings) + 8 * n); };
  if (i64 passed = V_i64(note(READ_TO)); passed && passed <= from) from -= passed, to -= passed, at = V_i64(note(DRAFT_READ_TO)), item = V_i64(note(LIST_READ_TO));
  for (; to > 0; at += 5, item += 2) {
    for (u64 plain = 16; plain == 16; at += plain, out += plain) {
      if (out - room > 5 * STEP) flush(0);
      Chunk c = CHUNK(out) = CHUNK(DATA(draft) + at);
      plain = __builtin_ctz(bits_of(c == 0) | 1 << i64_min(LEN(draft) - at, 16));
    }
    if (at == LEN(draft)) break;
    // The next read may start where this one does, or a little before its end.
    if (out - room <= from || to > 16 * (i64)STEP) note(READ_TO) = i64_V(start - from + (out - room)), note(DRAFT_READ_TO) = i64_V(at), note(LIST_READ_TO) = i64_V(item);
    if (i64 skipped = out - room + UNTYPED(u32, DATA(draft) + at + 1); skipped <= from && (from -= skipped, to -= skipped, out = room)) continue;
    u64 n = 0;
    if (i64 skipped = V_i64(note(ESCAPED_TO)) - (start - from); skipped > out - room && skipped <= from) from -= skipped, to -= skipped, out = room, n = V_i64(note(STRING_ESCAPED_TO));
    // Otherwise a string is escaped from its start, which should not happen twice in a long one.
    if (from > LEN(s) / 16 + 6 * (i64)STEP) ROPE(s)->uses = MAX_USES;
    P inner = V_P(ELEMENT(strings, item));
    if (item + 2 < LEN(strings)) __builtin_prefetch(V_P(ELEMENT(strings, item + 2)));
    for (u64 end = V_i64(ELEMENT(strings, item + 1)), wide = IS_WIDE(inner); n < end && to > 0;) {
      if (wide || out - room > 5 * STEP) flush(0);
      if (n && out == room && to > 0) note(ESCAPED_TO) = i64_V(start - from), note(STRING_ESCAPED_TO) = i64_V(n);
      if (out = escape_some(out, wide, inner, n, end, STEP); wide) flush(WIDE);
    }
  }
  flush(0), keep(P_V(s));
}
// Measuring is wasted on a text that gets read. So many more of its kind, which is the logarithm of its size, are written at once.
static u8 eager_texts[32];
// Or one mistake in "add_escaped" would write too far, or leave old bytes in the result.
INLINE void expect_size(B holds) {
  if (UNLIKELY(!holds)) die("a text was measured wrongly");
}
static void copy_draft(P to, u32 wide, P s, u64 from, u64 count) {
  if (is_repeat(s)) return copy_range(to, wide, s, from, count);
  u32 at = 0;
  write_draft(s, from, from + count, [&](P piece) { return copy_range(to + (at << wide), wide, piece, 0, LEN(piece)), at += LEN(piece), true; });
  if (expect_size(at == count); count == LEN(s) && !is_compressed(s)) eager_texts[ROPE(s)->kind] = CHECKING ? 0 : 15;
}

// UTF-8 of any rope

// Gives it each draft and each flat piece, while it returns true. False also if they lie too deep.
static B every_piece(P s, u32 length, auto&& take, u32 depth = 0) {
  if (is_rope(s) && is_compressed(s) && (length < LEN(s) || !ROPE(s)->split)) flatten(s);
  if (!is_rope(s)) {
    Sequence piece { {}, length, P_R(DATA(s)), IS_WIDE(s) };
    return take((P)&piece);
  }
  Rope r = *ROPE(s);
  // To read a repetition flattens its unit, and there may be many. So once memory is short, it gets the pieces of the unit, which is shallow. The last round may end early.
  if (is_repeat(s) && (length < LEN(s) || (is_collection_owed && is_rope(unit_of(s))))) {
    for (u32 count; (count = std::min(length, r.split)); length -= count)
      if (!every_piece(R_P(r.left), count, take)) return false;
    return true;
  }
  if (is_draft(s)) return take(s);
  return depth < 64 && every_piece(R_P(r.left), std::min(length, r.split), take, depth + 1) && (length <= r.split || every_piece(R_P(r.right), length - r.split, take, depth + 1));
}
static B is_whole_piece(P s) { return is_rope(s) ? !is_repeat(s) || has_whole_units(s) : !IS_WIDE(s) || simdutf::validate_utf16((char16_t*)DATA(s), LEN(s)); }
static B has_whole_pieces(P s) { return every_piece(s, LEN(s), [](P piece) { return is_whole_piece(piece); }); }
static u64 size_of_piece(P s) {
  if (is_rope(s) && is_repeat(s)) {
    Sequence unit = start_of_unit(s, ROPE(s)->split), rest = start_of_unit(s, LEN(s) % unit.length);
    return LEN(s) / unit.length * size_of_piece((P)&unit) + (rest.length ? size_of_piece((P)&rest) : 0);
  }
  return is_rope(s) ? ROPE(s)->split : IS_WIDE(s) ? simdutf::utf8_length_from_utf16((char16_t*)DATA(s), LEN(s)) : simdutf::utf8_length_from_latin1(DATA(s), LEN(s));
}
// For the "split" of a compressed string, where 0 is for unknown.
static u32 size_to_keep(P s) { return LEN(s) <= UINT32_MAX / 3 && is_whole_piece(s) ? size_of_piece(s) : 0; }
static u64 size_of_rope(P s) {
  u64 size = 0;
  return every_piece(s, LEN(s), [&](P piece) { return size += size_of_piece(piece), true; }), size;
}
static void write_rope(P s, auto take) {
  expect_size(every_piece(s, LEN(s), [&](P piece) { return is_rope(piece) && stays_draft(piece, LEN(piece)) ? write_draft(piece, 0, LEN(piece), [&](P part) { return take(part), true; }) : (flatten(piece), take(piece)), true; }));
}
static void encode_rope(P to, u64 size, P s) {
  P end = to + size;
  // Repeated ASCII is copied, as it would be if it were flat.
  B is_copied = size == LEN(s) && is_mostly_repeated(s);
  write_rope(s, [&](P piece) {
    if (is_copied && !IS_WIDE(piece)) return expect_size(to + LEN(piece) <= end), copy_bytes(std::exchange(to, to + LEN(piece)), DATA(piece), LEN(piece));
    expect_size(to + 3ul * LEN(piece) <= end || to + size_of_piece(piece) <= end);
    to += IS_WIDE(piece) ? simdutf::convert_valid_utf16_to_utf8((char16_t*)DATA(piece), LEN(piece), to) : simdutf::convert_latin1_to_utf8(DATA(piece), LEN(piece), to);
  });
  expect_size(to == end);
}
static void hash_rope(P context, u64 size, P s) { write_rope(s, [&](P piece) { bytes_hash_text(context, size, piece); }); }
