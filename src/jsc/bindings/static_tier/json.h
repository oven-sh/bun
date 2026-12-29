// clang-format off
// JSON of plain data. Neither side runs any code of the program, so either can give up and leave all of it to the prelude.

#include "drafts.h"

constexpr u32 MAX_JSON_DEPTH = 500;
// A long text is written where it stays, in pages that begin with room for a header.
struct Sheet {
  P start, end;
  B has_pages = false, is_owned = false;
  // Of the bytes of a draft. It is 0 once the heap has had no room: the rest is then written over the start, and the writer has to give up.
  u32 most = MAX_LENGTH / 2;
  [[gnu::noinline]] P grow(P at, u64 more) {
    u64 used = at - start, bytes = usable_size(used + i64_max(more, used / 2));
    if (!has_pages || !grow_in_place(start, bytes)) {
      B is_refused = !most || !has_room(bytes) || (STRESSING && stress.seed > 1 && !FENCING && !stress.below(16));
      if (is_refused && start + 16 + more <= end) return most = 0, start + 16;
      P pages = (collect_before(bytes), alloc_pages(bytes, false));
      // Or each collection would search all of it. The strings that a draft refers to stay alive with the value.
      PAGE_OF(pages)->has_only_numbers = true;
      has_pages ? hand_over(pages, start, used) : (void)memcpy(pages, start, used);
      abandon(), start = pages;
    }
    return has_pages = true, is_owned = false, end = start + bytes, start + used;
  }
  // With fences, there is one behind the most that has been reserved.
  u32 reserved = 0;
  P reserve_with_fence(P at, u64 more) {
    if (at + more <= start + reserved) return at;
    if (drop_fence(); at + more + FENCE > end) at = grow(at, more + FENCE);
    return set_fence(start, at - start, reserved = at + more - start, end - start), at;
  }
  void drop_fence() {
    if (FENCING) lift_fences(start, end - start);
  }
  P limit() { return FENCING ? start + reserved : end; }
  ALWAYS_INLINE P reserve(P at, u64 more) { return FENCING ? reserve_with_fence(at, more) : LIKELY(at + more <= end) ? at : grow(at, more); }
  void abandon() {
    if (drop_fence(); has_pages) dealloc(start);
  }
  V finish(P at, u32 wide, Home home) {
    u64 bytes = at - start, length = (bytes - 16) >> wide, margin = bytes > MIN_WITH_MARGIN * 2 && length < MAX_LENGTH / 2 ? 1024 : 0;
    u64 pages = (i64_min(bytes + margin, end - start) + PAGE - 1) / PAGE;
    if (drop_fence(); has_pages && bytes > (wide ? 128 : 24) << 10) {
      if (u64 spare = std::exchange(PAGE_OF(start)->count, pages) - pages) until_collection += spare * PAGE, free_pages(PAGE_OF(start)->head + pages, spare);
      PAGE_OF(start)->is_string = true;
      *(Sequence*)start = Sequence { { STRING_TAG }, length, P_R(start + 16), wide };
      if (!margin || bytes + 64 > pages * PAGE) return P_V(start);
      // A line end or the like can then be added without a second copy of it all.
      PAGE_OF(start)->outgrown = MAX_OUTGROWN, EXTRA(start) |= (pages * PAGE - 64) >> wide << 3 | BUFFER;
      return P_V(str_view(start, start + 16, length));
    }
    if (is_owned) return LEN(start) = length, P_V(start);
    if (P s = home == IN_REGION ? owned_text(length, wide) : 0) return copy_bytes(s + 16, start + 16, length << wide), abandon(), P_V(s);
    P s = wide ? str_narrowed((u16*)(start + 16), length) : str_latin1(start + 16, length);
    return abandon(), P_V(s);
  }
};
// It first writes a draft in Latin-1, which has a zero and a reference in place of each long or wide string.
// Then the width of the result is known, and roughly its length.
struct JSONWriter {
  static constexpr u64 MAX_DRAFTED = 96, MEMBER_ROOM = 2 * (6 * MAX_DRAFTED + 8) + ESCAPE_SLACK, PIECE = 512;
  Home home;
  u64 gap, postponed = 0, gaps = 0;
  u32 wide = 0, kind = 0;
  Sheet draft { DESK.sheets[0], std::end(DESK.sheets[0]) };
  // An item that starts in front of this has room, and needs no line of its own.
  P limit = gap ? 0 : draft.limit() - MEMBER_ROOM;
  [[gnu::noinline]] P characters(P at, P s) {
    if (LEN(s) <= MAX_DRAFTED * !IS_WIDE(s)) return escape(at, false, s, 0, LEN(s));
    return postponed += LEN(s), gaps++, wide |= IS_WIDE(s), __builtin_prefetch(R_P(((Sequence*)s)->data_word)), *at = 0, UNTYPED(R, at + 1) = P_R(s), at + 5;
  }
  [[gnu::noinline]] P any_string(P at, P s) {
    // A compressed one stays as it is.
    if (is_rope(s) && !is_compressed(s)) flatten_in_turn(s);
    return *at = '"', *(at = characters(at + 1, s)) = '"', at + 1;
  }
  ALWAYS_INLINE P string(P at, P s) {
    u64 length = LEN(s);
    // No rope is this short.
    if (UNLIKELY(length > 32 || IS_WIDE(s))) return any_string(at, s);
    P data = DATA(s);
    auto copy = [&](u64 n) __attribute__((always_inline)) {
      Chunk c = CHUNK(at + 1 + n) = CHUNK(data + n);
      return (Chunk)(((c ^ 2) <= 32) | (c == '\\'));
    };
    u64 n = 0;
    Chunk odd {};
    if (UNLIKELY(length > 16)) odd = copy(0), n = 16;
    if (UNLIKELY(hits_of(odd | (copy(n) & first_bytes(length - n))))) return any_string(at, s);
    return *at = at[length + 1] = '"', at + length + 2;
  }
  [[gnu::noinline]] static P fraction(P at, f64 x) {
    if (!isfinite(x)) return (P)memcpy(at, "null", 4) + 4;
    if (Numeral n = numeral_of_fraction(x); n.length) return CHUNK(at) = n.chunk, at + n.length;
    auto digits = WTF::numberToStringAndSize(x, *new (at) WTF::NumberToStringBuffer);
    return (P)memmove(at, digits.data(), digits.size()) + digits.size();
  }
  [[gnu::noinline]] static P number(P at, f64 x) { return fabs(x) <= SAFE && x == (i64)x ? std::to_chars(at, at + 24, (i64)x).ptr : fraction(at, x); }
  [[gnu::noinline]] P line(P at, u32 depth) {
    *(at = draft.reserve(at, gap * depth + MEMBER_ROOM)) = '\n';
    return (P)memset(at + 1, ' ', gap * depth) + gap * depth;
  }
  static B is_omitted(V v) { return !v || v == HOLE || is_tagged(v, SYMBOL_TAG, SYMBOL_TAG) || (is_callable(v) && !look(v, parts.to_json_key)); }
  // These return null to give up.
  ALWAYS_INLINE P value(P at, V v, u32 depth, V ancestor) {
    if (V_is_ref(v)) return is_text(v) ? string(at, V_P(v)) : members(at, v, depth, ancestor);
    if (V_is_number(v)) {
      u64 n = V_i64(v);
      if (n >= 1000000 || i64_V(n) != v) return number(at, V_f64(v));
      Numeral digits = numeral_of(n, false);
      return CHUNK(at) = digits.chunk, at + digits.length;
    }
    static constexpr char words[][8] = { "null", "null", "false", "true" };
    return (P)memcpy(at, words[v & 3], 8) + 4 + (v == 2);
  }
  // Of an object with "toJSON".
  [[gnu::noinline]] P date(P at, V v) { return begins_like(v, shapes.date) && has_plain_json(v) ? string(at, date_text(time_of(v))) : 0; }
  // A cycle soon leads back to the ancestor, which is the one at the last depth that is a power of two.
  P members(P at, V v, u32 depth, V ancestor) {
    B is_array = is_regular(v);
    V given = v;
    if (depth > MAX_JSON_DEPTH || v == ancestor || !(is_array || is_in_order(v, ACCESSOR) || is_in_order(v = unpacked(v), ACCESSOR)) || look(given, parts.to_json_key)) return date(at, given);
    ancestor = depth & (depth - 1) ? ancestor : given;
    return is_array ? items<true>(at, v, depth, ancestor) : items<false>(at, v, depth, ancestor);
  }
  [[gnu::noinline]] P before_item(P at, u32 depth) {
    // The prelude knows what is too long.
    if (UNLIKELY(at - draft.start >= draft.most)) return 0;
    if (gap) return line(at, depth);
    return at = draft.reserve(at, MEMBER_ROOM), note_limit(), at;
  }
  void note_limit() { limit = gap ? 0 : std::min(draft.limit() - MEMBER_ROOM, draft.start + draft.most); }
  template<B is_array> ALWAYS_INLINE P items(P at, V v, u32 depth, V ancestor) {
    if (!is_array && UNLIKELY(SHAPE(BODY(v))->count > 64)) squeeze_properties(BODY(v));
    const Property* p = is_array ? 0 : PROPERTIES(SHAPE(BODY(v)));
    *at++ = is_array ? '[' : '{';
    for (P slot = is_array ? DATA(v) : R_P(BODY(v)->slots), end = slot + 8ul * (is_array ? LEN(v) : SHAPE(BODY(v))->count); slot < end; slot += 8, p += !is_array) {
      V item = UNTYPED(V, slot);
      if (!is_array && UNLIKELY(!is_listed(*p))) {
        if (p->key == parts.primitive_key) return 0;
        continue;
      }
      B is_string = is_text(item);
      if (!is_string && UNLIKELY(is_omitted(item)) && (item = 1, !is_array)) continue;
      if (UNLIKELY(at >= limit) && !(at = before_item(at, depth + 1))) return 0;
      if (!is_array) at = (P)memcpy(string(at, R_P(p->key)), ": ", 2) + 1 + !!gap;
      if (is_string) at = string(at, V_P(item));
      else if (!(at = V_is_ref(item) ? members(at, item, depth + 1, ancestor) : value(at, item, 0, 0))) return 0;
      *at++ = ',';
    }
    if (at[-1] == ',' && (at--, UNLIKELY(gap))) at = line(at, depth);
    if (UNLIKELY(at >= limit)) at = draft.reserve(at, 32), note_limit();
    return keep(v), *at = is_array ? ']' : '}', at + 1;
  }
  V fill_in(P end) {
    Sheet sheet { DESK.sheets[1], std::end(DESK.sheets[1]) };
    u64 expected = (end - draft.start + postponed + postponed / 8) << wide, room = (6 * PIECE + ESCAPE_SLACK) << wide;
    if (!has_room(16 + expected + room)) return 0;
    if (P s = home == IN_REGION && expected > 2 * MAX_SMALL ? owned_text((expected + room + 64) >> wide, wide) : 0) sheet = { .start = s, .end = s + size_of_cell(P_R(s)) - 64, .is_owned = true };
    P at = sheet.reserve(sheet.start + 16, expected + room), from = draft.start + 16;
    for (*end = 0;; from += 5) {
      for (u64 count = 16; count == 16; from += count, at += count << wide) {
        Chunk c = CHUNK(from);
        if (at = sheet.reserve(at, 32); wide) *(Units*)at = __builtin_convertvector(c, Units);
        else CHUNK(at) = c;
        u64 zeros = hits_of(c == 0);
        count = zeros ? first_of(zeros) : 16;
      }
      if (UNLIKELY((at - sheet.start) >> wide >= MAX_LENGTH)) return sheet.abandon(), 0;
      if (from == end) return sheet.most ? sheet.finish(at, wide, home) : (sheet.abandon(), 0);
      P s = R_P(UNTYPED(R, from + 1));
      for (u64 n = 0; n < LEN(s) && (at - sheet.start) >> wide < MAX_LENGTH;)
        at = sheet.reserve(at, room), at = escape_some(at, wide, s, n, LEN(s), (((sheet.limit() - at) >> wide) - ESCAPE_SLACK) / 6);
    }
  }
  B suits_draft(P end) {
    u64 drafted = end - draft.start, least = drafted - 16 - 5 * gaps + postponed;
    if (!suits_rope(CHECKING ? least : least / 4) || drafted + 6 * postponed >= MAX_LENGTH || 3 * (drafted + 16 * gaps) > 2 * least << wide) return false;
    // Each gap takes as long as so many characters.
    if (!CHECKING && least < 128 * gaps) return false;
    u8& eager = eager_texts[kind = std::bit_width(least)];
    return !eager || (eager--, false);
  }
  V as_draft(P end) {
    TextSize size;
    collect_before_rope(0);
    V strings = new_list(FIRST_GAP + 2 * gaps);
    while (LEN(strings) < FIRST_GAP) ELEMENT(strings, LEN(strings)++) = i64_V(0);
    *end = 0;
    for (P at = draft.start + 16;; at += 5) {
      for (u64 plain = 16; plain == 16; at += plain, size.length += plain)
        plain = __builtin_ctz(bits_of(CHUNK(at) == 0) | 1 << 16), size.more_bytes += std::popcount(bits_of(CHUNK(at) > 127) & ((1 << plain) - 1));
      if (at == end) break;
      P s = as_piece(R_P(UNTYPED(R, at + 1)));
      for (V item : { P_V(s), i64_V(LEN(s)) }) ELEMENT(strings, LEN(strings)++) = item;
      u64 before = size.length;
      size.add_escaped(s);
      UNTYPED(u32, at + 1) = size.length - before;
    }
    V text = draft.finish(end, 0, IN_HEAP);
    P s = new_cell(sizeof(Rope), true);
    *ROPE(s) = Rope { { { STRING_TAG }, size.length, 0, wide | VIEW }, text, strings, size.length + size.more_bytes, 0, kind };
    // Reading it can neither collect nor throw.
    u64 bytes = 16 + (size.length << wide);
    return UNLIKELY(cannot_get_pages_for(bytes + ROOM_FOR_ERROR)) && !makes_room(bytes) && bytes >= 1 << 20 ? 0 : P_V(s);
  }
  // Or 0.
  V whole(V v) {
    P end = value(draft.start + 16, v, 0, 0);
    if (!draft.most) end = 0;
    if (end && !postponed) return draft.finish(end, 0, home);
    if (end && suits_draft(end)) return as_draft(end);
    V result = end && postponed < MAX_LENGTH / 2 ? fill_in(end) : 0;
    return draft.abandon(), result;
  }
};
MAKER(stringify) {
  NEED(b < 2 && is_position(c) && !JSONWriter::is_omitted(a));
  V result = JSONWriter { home, clamped(c, 10, 0) }.whole(a);
  NEED(result);
  return keep(a), result;
}

static struct JSONStep { R from; Key key; R to; } json_steps[512];
// The latest of those for short keys in ASCII, by their first bytes. With the text up to the colon, neither the end of a key nor its string is needed.
static struct { u8 text[32]; R from, to; u16 size, place; } json_leaps[256];
static u8 json_leap_numbers[2048], last_json_leap;
// While the source is a draft: its strings, and how far they have been taken.
static struct DraftGaps {
  V strings;
  u32 item;
  // Or null, if it has been lengthened in place.
  P next() {
    expect_size(item < LEN(strings));
    V s = ELEMENT(strings, item);
    return LEN(s) == V_i64(ELEMENT(strings, item + 1)) ? V_P(s) : nullptr;
  }
  // The string itself, unless reading its characters would have given a better one.
  template<typename Unit> static V as_read(P s) {
    std::span units((const Unit*)DATA(s), LEN(s));
    return shared_text(units.data(), units.size(), [&] {
      P best = sizeof(Unit) == 2 && WTF::charactersAreAllLatin1(std::span((const char16_t*)DATA(s), LEN(s))) ? str_narrowed(DATA(s), LEN(s)) : s;
      return LEN(s) > 24 || sizeof(Unit) == 1 ? best : interned(best == s ? str_narrowed(DATA(s), LEN(s)) : best);
    });
  }
  static V as_read(P s) { return is_rope(s) ? P_V(s) : IS_WIDE(s) ? as_read<u16>(s) : as_read<u8>(s); }
} draft_gaps;
// With "is_utf8", the source is a range of bytes, so nothing may become a view of it.
// With "is_tight", the result might not fit, so it looks at the heap after each stretch of the text.
template<typename Unit, B is_utf8 = false, B is_tight = false> struct JSONReader {
  // The values of the objects and arrays that are open.
  V source, stack;
  u64 at { 0 };
  B has_changed { false }, is_refused { false };
  u8 last_leap { 0 };
  u32 next_look { 0 };
  static constexpr u64 STRETCH = 1 << 16, MARGIN = 4 << 20;
  [[gnu::noinline, gnu::cold]] B finds_room(u64 bytes) {
    is_refused = is_refused || is_nearly_full() || !has_room(bytes + std::min(bytes / 4, MARGIN));
    return next_look = is_refused ? 0 : at + STRETCH, !is_refused;
  }
  ALWAYS_INLINE B may_go_on() { return !is_tight || LIKELY(at <= next_look) || finds_room(0); }
  ALWAYS_INLINE B fits(u64 bytes) { return !is_tight || LIKELY(bytes <= STRETCH) || finds_room(bytes); }
  ALWAYS_INLINE B push(V list, V v) { return (!is_tight || LIKELY(LEN(list) < EXTRA(list) >> 2) || (is_refused |= LEN(list) == MAX_LENGTH, fits(16ul * LEN(list)))) && part_push(list, v) != HOLE; }
  ALWAYS_INLINE P characters() { return is_utf8 ? BYTES_OF(source) : DATA(source); }
  ALWAYS_INLINE B goes_on_with(P key) { return is_utf8 ? !IS_WIDE(key) && same_bytes(characters() + at, DATA(key), LEN(key)) : str_matches(V_P(source), key, at); }
  i32 unit() { return at < LEN(source) ? ((Unit*)characters())[at] : -1; }
  static Unit once(const Unit* unit) { return is_utf8 ? read_once<Unit>(unit) : *unit; }
  i32 peek() {
    for (;; at++) if (i32 c = unit(); c > 32 || (c != 32 && c != 10 && c != 13 && c != 9)) return c;
  }
  B eat(i32 c) { return peek() == c && ++at; }
  B digits() {
    u64 from = at;
    while (unit() - '0' + 0u < 10) at++;
    return at > from;
  }
  typedef i8 Signed __attribute__((vector_size(16)));
  // See "is_plain_line".
  static Chunk is_odd(Chunk c) { return (is_utf8 ? (Signed)(c ^ 2) <= 32 : (c < 32) | (c == '"')) | (c == '\\'); }
  static u64 odd_ones(Chunk c) { return hits_of(is_odd(c)); }
  u64 plain_end() { return plain_end(at); }
  ALWAYS_INLINE u64 plain_end(u64 at) {
    if (!is_utf8) return str_plain_end(V_P(source), at);
    auto odd = [&](u64 n) __attribute__((always_inline)) { return is_odd(CHUNK(characters() + n)); };
    u64 n = at, end = LEN(source);
    if (u64 hits = hits_of(odd(n))) return i64_min(n + first_of(hits), end);
    for (n += 16; n + 16 < end && !hits_of(odd(n) | odd(n + 16));) n += 32;
    for (; n < end; n += 16) if (u64 hits = hits_of(odd(n))) return i64_min(n + first_of(hits), end);
    return end;
  }
  // Of bytes that have just been plain.
  ALWAYS_INLINE P checked_copy(const u8* bytes, u64 length) {
    P s = str_new(length, 0);
    auto copy = [&](u64 n) __attribute__((always_inline)) { return is_odd(CHUNK(s + 16 + n) = chunk_once(bytes + n)); };
    Chunk odd;
    if (length < 16) {
      Chunk c = chunk_once(bytes);
      copy_bytes(s + 16, (P)&c, length), odd = is_odd(c) & first_bytes(length);
    } else {
      u64 n = 0;
      for (odd = Chunk {}; n + 64 < length; n += 64) odd |= copy(n) | copy(n + 16) | copy(n + 32) | copy(n + 48);
      for (; n + 16 < length; n += 16) odd |= copy(n);
      odd |= copy(length - 16);
    }
    return UNLIKELY(hits_of(odd)) ? (has_changed = true, EMPTY) : s;
  }
  // It is a copy, or it would keep the whole text alive.
  V plain_string(u64 from, u64 length) {
    const Unit* units = (Unit*)characters() + from;
    if (is_utf8 && length == 1) {
      u8 c = once(units);
      if (UNLIKELY((i8)(c ^ 2) <= 32 || c == '\\')) has_changed = true;
      return P_V(str_unit(c));
    }
    return shared_text(units, length, [&] __attribute__((always_inline)) { return new_string(units, length); });
  }
  [[gnu::noinline]] P new_string(const Unit* units, u64 length) {
    if (!fits(length * sizeof(Unit))) return EMPTY;
    P s = is_utf8 ? checked_copy((u8*)units, length) : sizeof(Unit) == 1 ? str_latin1((P)units, length) : str_narrowed(units, length);
    return length <= 24 ? interned(s) : s;
  }
  // These return a hole for an error.
  V string() {
    if (!may_go_on()) return HOLE;
    u64 from = std::exchange(at, plain_end());
    return unit() == '"' ? plain_string(from, at++ - from) : (at = from, escaped_string());
  }
  // As "shared_text", for the start of a chunk. The rest of that is zero.
  ALWAYS_INLINE static V short_string(Chunk c, u64 length) {
    auto [low, high] = std::bit_cast<std::array<u64, 2>>(c);
    u32 hash = mix(low + high * 0x85ebca6b);
    auto& recent = recent_texts[hash % std::size(recent_texts)];
    P s = R_P(recent.string);
    if (recent.hash == hash && s && LEN(s) == length && !IS_WIDE(s) && !hits_of((Chunk)((CHUNK(DATA(s)) & first_bytes(length)) != c))) return P_V(s);
    return new_short_string(c, length, hash);
  }
  [[gnu::noinline]] static V new_short_string(Chunk c, u64 length, u32 hash) {
    P s = find_atom(str_short(c, length));
    return recent_texts[hash % std::size(recent_texts)] = { P_R(s), hash }, has_recent_texts = true, P_V(s);
  }
  // As "string", for a caller that has its own position, which is at the quote.
  ALWAYS_INLINE V string_at(const Unit* units, u64& n, u64 end) {
    if (is_tight && (at = n, !may_go_on())) return HOLE;
    u64 from = n + 1, to = from;
    if (LIKELY(from + 16 * (sizeof(Unit) - 1) < end)) {
      Chunk c = is_utf8 ? chunk_once((u8*)units + from) : saturated(units + from);
      u64 quotes = hits_of(c == '"'), hits = hits_of(sizeof(Unit) == 1 ? is_odd(c) : is_odd(c) | (Chunk)(c == 255));
      if (hits & -hits & quotes) {
        u64 length = first_of(quotes);
        if (LIKELY((n = from + length + 1) <= end)) return length > 1 ? short_string(c & first_bytes(length), length) : P_V(length ? str_unit(c[0]) : EMPTY);
      }
      if (!hits) to += 16;
    }
    if (to < end && (to = plain_end(to)) < end && units[to] == '"') [[clang::always_inline]] return n = to + 1, plain_string(from, to - from);
    V v = (at = from, escaped_string());
    return n = at, v;
  }
  // The same for "value". Most integers need no call either.
  ALWAYS_INLINE V value_at(const Unit* units, u64& n, u64 end, u32 depth) {
    Unit c = n < end ? once(units + n) : 0;
    if (c == '"') return string_at(units, n, end);
    if (u64 whole = c - '0', digit; whole - 1 < 9 && n + 16 < end)
#pragma unroll 5
      for (u64 k = 1; k < 16; k++, whole = 10 * whole + digit) {
        if (digit = (c = once(units + n + k)) - '0'; digit < 10) continue;
        if (c == '.' || (c | 32) == 'e') break;
        return n += k, i64_V(whole);
      }
    if (sizeof(Unit) == 1 && n + 5 <= end && c >= 'f' && c <= 't') {
      if (!memcmp(units + n, "true", 4)) return n += 4, boolean(true);
      if (!memcmp(units + n, "false", 5)) return n += 5, boolean(false);
      if (!memcmp(units + n, "null", 4)) return n += 4, 1;
    }
    V v = is_tight || (c | 32) != '{' || depth >= 8 ? (at = n, value(depth)) : (at = n + 1, c == '[' ? array(depth) : record(depth));
    return n = at, v;
  }
  // Copies up to what is neither plain nor an escape of one letter, or until the room is used up.
  template<typename To> u64 unescape(u64 to) {
    const Unit *start = (Unit*)characters(), *from = start + at, *last = start + i64_min(LEN(source), at + text_capacity - to) - 17;
    To* out = (To*)text + to;
#if CPU(X86_64)
    if constexpr (sizeof(Unit) == 1) if (last - from > 128 && vector_size() == 64) std::tie(out, from) = unescape_by_lines(out, from, last, is_utf8);
#endif
    while (from < last) {
      Sixteen<Unit> units;
      if constexpr (is_utf8) units = chunk_once(from);
      else memcpy(&units, from, sizeof units);
      auto copy = __builtin_convertvector(units, Sixteen<To>);
      memcpy(out, &copy, sizeof copy);
      u64 odd = odd_ones(saturated((Unit*)&units));
      if (!odd && (from += 16, out += 16)) continue;
      from += first_of(odd), out += first_of(odd);
      Unit letter = once(from + 1);
      if (*from != '\\' || letter > 127 || !escaped_codes[letter]) break;
      *out++ = escaped_codes[letter], from += 2;
    }
    return at = from - start, out - (To*)text;
  }
  // From a byte that is not ASCII. Returns how many units that has added, or 0 for an error.
  [[gnu::noinline]] u64 decode(u64 to) {
    const u8 *start = (u8*)characters(), *from = start + at, *end = start + LEN(source);
    Portion portion;
    u64 size = 0, most = std::min<u64>(end - from, sizeof portion.bytes), found = 0;
    for (; size < most && !found; size += 16) {
      Chunk c = CHUNK(portion.bytes + size) = chunk_once(from + size);
      found = hits_of(((c ^ 2) <= 32) | (c == '\\'));
    }
    portion.size = std::min(found ? size - 16 + first_of(found) : size, most);
    if (portion.size == sizeof portion.bytes) portion.trim();
    text_reserve(to, portion.size, true), at += portion.size;
    const u8* copy = (u8*)portion.bytes;
    return portion.size < 16 ? decode_any<true>((u16*)text + to, copy, copy + portion.size) : portion.convert(text + 2 * to, true);
  }
  // Behind the zero. The result then shares the string with the value that was written.
  [[gnu::noinline]] V string_of_gap() {
    P s = draft_gaps.strings ? draft_gaps.next() : 0;
    if (!s) return HOLE;
    if (draft_gaps.item += 2, at += 5; unit() == ':') flatten(s);
    return DraftGaps::as_read(s);
  }
  [[gnu::noinline]] V escaped_string() {
    for (u64 start = text_begin(), to = start;;) {
      text_reserve(to, 1, sizeof(Unit) - 1);
      to = sizeof(Unit) == 2 || text_wide ? unescape<u16>(to) : unescape<Unit>(to);
      i32 c = unit(), code = c < 32 ? -1 : c;
      if (is_utf8 && c > 127) {
        u64 count = decode(to);
        if (to += count; count) continue;
        return text_reset(start), HOLE;
      }
      auto make = [&] { return !fits((to - start) << text_wide) ? EMPTY : text_end(start, to) ?: (die("out of memory"), EMPTY); };
      if (at++; c == '"') return text_reset(start), text_wide ? shared_text((u16*)text + start, to - start, make) : shared_text((u8*)text + start, to - start, make);
      if (c == '\\') {
        c = unit(), at++;
        code = c == 'n' ? 10 : c == '"' || c == '\\' || c == '/' ? c : c == 't' ? 9 : c == 'r' ? 13 : c == 'b' ? 8 : c == 'f' ? 12 : c == 'u' ? 0 : -1;
        for (int n = 0; c == 'u' && n < 4 && code >= 0; n++, at++) {
          u16 digit = unit();
          code = isASCIIHexDigit(digit) ? code << 4 | toASCIIHexValue(digit) : -1;
        }
      }
      if (code < 0) return text_reset(start), sizeof(Unit) == 1 && !is_utf8 && !c ? string_of_gap() : HOLE;
      text_reserve(to, 1, code > 255), text_put(to++, code);
    }
  }
  [[gnu::noinline]] static V number_from_copy(P bytes, u64 length) {
    Latin1Character few[64];
    if (length > sizeof few) return f64_V(parse_number(str_latin1(bytes, length), true));
    copy_chunks((P)few, bytes, length), set_apart(few);
    size_t parsed;
    f64 x = WTF::parseDouble(std::span<const Latin1Character>(few, length), parsed);
    return parsed == length && x == x ? f64_V(x) : HOLE;
  }
  V value(u32 depth) {
    i32 c = peek();
    if (c == '"') return at++, string();
    if (c == '{' || c == '[') return at++, depth > MAX_JSON_DEPTH || !may_go_on() ? HOLE : c == '[' ? array(depth) : depth < 8 ? record(depth) : object(depth, REALM->empty_shape, true);
    if (c == 't') return word("true", boolean(true));
    if (c == 'f') return word("false", boolean(false));
    if (c == 'n') return word("null", 1);
    const Unit *units = (Unit*)characters(), *first = units + at + (c == '-'), *next = first, *end = units + LEN(source);
    u64 whole = 0;
    auto take_digits = [&] __attribute__((always_inline)) {
      const Unit* from = next;
      for (u32 digit; next < end && (digit = once(next) - '0') < 10; next++) whole = 10 * whole + digit;
      return next - from;
    };
    u64 count = take_digits();
    if (UNLIKELY(!count || (count > 1 && *first == '0'))) return any_number(c);
    Unit behind = next < end ? *next : 0;
    u64 places = behind == '.' ? (next++, take_digits()) : 0;
    if (places < (behind == '.') || count + places > 19) return any_number(c);
    if (UNLIKELY(next < end && (*next | 32) == 'e')) {
      Unit sign = ++next < end ? *next : 0;
      u64 significant = std::exchange(whole, 0);
      if (next += sign == '+' || sign == '-'; take_digits() - 1ul > 3) return any_number(c);
      places += sign == '-' ? whole : -whole, whole = significant;
    }
    if (UNLIKELY(whole >> 53 || places >= std::size(POWERS_OF_TEN))) return at = next - units, long_decimal(whole, places, c == '-');
    // Both are exact, so their quotient is rounded once.
    f64 size = places ? (i64)whole / POWERS_OF_TEN[places] : (i64)whole;
    return at = next - units, f64_V(c == '-' ? -size : size);
  }
  [[gnu::noinline]] static V long_decimal(u64 whole, i64 places, B is_negative) {
    f64 x;
    return fast_float::to_float(is_negative, fast_float::compute_float<fast_float::binary_format<f64>>(-places, whole), x), f64_V(x);
  }
  template<u64 size> ALWAYS_INLINE V word(const char (&text)[size], V meaning) {
    return at + size - 1 <= LEN(source) && std::equal(text, text + size - 1, (Unit*)characters() + at) ? (at += size - 1, meaning) : HOLE;
  }
  [[gnu::noinline]] V any_number(i32 c) {
    u64 from = at;
    at = from + (c == '-');
    if (!(unit() == '0' ? ++at : digits()) || (unit() == '.' && (at++, !digits())) || ((unit() | 32) == 'e' && (at++, at += unit() == '+' || unit() == '-', !digits()))) return HOLE;
    if (is_utf8) return fits(at - from) ? number_from_copy(characters() + from, at - from) : HOLE;
    Sequence piece { {}, at - from, P_R(characters() + from * sizeof(Unit)), sizeof(Unit) - 1 };
    if (size_t parsed; sizeof(Unit) == 2) return f64_V(WTF::parseDouble(std::span((const char16_t*)DATA(&piece), at - from), parsed));
    return f64_V(parse_number((P)&piece, true));
  }
  static constexpr u32 LONG_SOURCE = 64 << 10;
  [[gnu::noinline]] static V read_in_frame(V source) {
    V stack = new_list(28), result = JSONReader { source, stack }.whole();
    // A stale word could keep it.
    if (UNLIKELY(EXTRA(stack) >> 2 > 1 << 20)) discard_list(stack);
    return result;
  }
  // Much of the reader's frames is never written. What earlier calls have left there would keep the last document alive while this one grows.
  ALWAYS_INLINE static V read(V source) {
    if (UNLIKELY(LEN(source) > LONG_SOURCE)) {
      scrub_stack();
      // No text takes that much for each character.
      if (LEN(source) > 1 << 20 && (lacks_pages_for(64ul * LEN(source)) || STRESSING)) return JSONReader<Unit, is_utf8, true>::read_in_frame(source);
    }
    return read_in_frame(source);
  }
  // They have just been stored, so a wider read would have to wait.
  ALWAYS_INLINE static void copy_stored(V* to, V* from, u64 count) { while (count--) UNTYPED(V, to + count) = read_once<V>(from + count); }
  [[gnu::noinline]] V array(u32 depth) {
    u32 bottom = LEN(stack);
    const Unit* units = (Unit*)characters();
    if (peek() != ']')
      for (u64 n = at, end = LEN(source);;) {
        if (!push(stack, value_at(units, n, end, depth + 1))) return HOLE;
        if (LIKELY(n < end && units[n] == ',')) n++;
        else if (n < end && units[n] == ']' && (at = n)) break;
        else if (at = n; eat(',')) n = at;
        else break;
        if (n < end && units[n] <= ' ') at = n, peek(), n = at;
      }
    if (!eat(']') || !fits(8ul * (LEN(stack) - bottom))) return HOLE;
    V out = new_list(LEN(stack) - bottom);
    V *from = (V*)DATA(stack) + bottom, *to = (V*)DATA(out);
    if (u64 count = LEN(out) = LEN(stack) - bottom; count > 8) hand_over((P)to, (P)from, 8 * count);
    else copy_stored(to, from, count);
    return LEN(stack) = bottom, out;
  }
  // Reads a key, if that leads to another shared shape. One that has come behind this shape before only needs comparing.
  Shape* follow(Shape* shape) {
    u64 end = plain_end(), length = end - at;
    const Unit* units = (Unit*)characters();
    if (end == LEN(source) || units[end] != '"') return sizeof(Unit) == 1 && !is_utf8 && draft_gaps.strings && !units[at] ? follow_gap(shape) : 0;
    JSONStep& step = json_steps[mix((u64)shape + (length << 16 | units[at] << 8 | units[end - 1])) % std::size(json_steps)];
    if (UNLIKELY(step.from != P_R((P)shape) || LEN(R_P(step.key)) != length || !goes_on_with(R_P(step.key))) && !learn_step(step, shape, key_of(plain_string(at, length)))) return 0;
    return at = end + 1, (Shape*)R_P(step.to);
  }
  INLINE B learn_step(JSONStep& step, Shape* shape, Key key) {
    Shape* next = !(key & 1) && shape->count < i64_min(MAX_SHARED_KEYS, 96) && shape_find(shape, key) < 0 ? transition(shape, key, 0) : 0;
    if (next) step = { P_R((P)shape), PROPERTIES(next)[shape->count].key, P_R((P)next) };
    return next;
  }
  [[gnu::noinline]] Shape* follow_gap(Shape* shape) {
    P s = draft_gaps.next();
    JSONStep& step = json_steps[mix((u64)shape + ((u64)s << 16)) % std::size(json_steps)];
    if (!s || is_rope(s) || ((step.from != P_R((P)shape) || R_P(step.key) != s) && !learn_step(step, shape, key_of(DraftGaps::as_read(s))))) return 0;
    return draft_gaps.item += 2, at += 6, (Shape*)R_P(step.to);
  }
  // As "follow", and past the colon.
  [[gnu::noinline]] R learn_leap(R from, u32 place) {
    Shape* next = follow((Shape*)R_P(from));
    if (!next || !eat(':')) return 0;
    P key = R_P(PROPERTIES(next)[next->count - 1].key);
    u8 text[32];
    if (LEN(key) + 2 > sizeof text || IS_WIDE(key)) return P_R((P)next);
    // All readers share these, and the source may have changed.
    memset(text, 'a', sizeof text), copy_bytes((P)text, DATA(key), LEN(key));
    if (using Strict = JSONReader<u8, true>; hits_of(Strict::is_odd(CHUNK(text)) | Strict::is_odd(CHUNK(text + 16)))) return P_R((P)next);
    u8& number = json_leap_numbers[place];
    auto& leap = json_leaps[json_leaps[number].place == place ? number : number = ++last_json_leap];
    memcpy(leap.text, text, sizeof text), memcpy(leap.text + LEN(key), "\":", 2);
    return leap.from = from, leap.size = LEN(key) + 2, leap.place = place, leap.to = P_R((P)next);
  }
  // The usual object has few keys, which have come in this order before. Its values wait in this frame.
  [[gnu::noinline]] V record(u32 depth) {
    V values[32];
    const Unit* units = (Unit*)characters();
    u64 n = at, end = LEN(source), count = 0;
    R shape = REALM->empty_shape;
    // Skips white space.
    auto comes = [&](u8 c) __attribute__((always_inline)) {
      for (; n < end; n++) if (Unit b = units[n]; LIKELY(b > 32) || (b != 32 && b != 10 && b != 13 && b != 9)) return b == c;
      return false;
    };
    while (comes('"') && count < std::size(values)) {
      const Unit* key = units + n + 1;
      auto leaps = [&](auto& leap) __attribute__((always_inline)) {
        u64 size = leap.size, head = std::min(size, 16ul);
        auto differences = [&](u64 k) __attribute__((always_inline)) { return (Chunk)(saturated(key + k) != CHUNK(leap.text + k)); };
        if (UNLIKELY(leap.from != shape || n + (sizeof(Unit) == 1 ? size : std::max(size, 8ul)) >= end || hits_of((differences(0) | differences(size - head)) & first_bytes(head)))) return false;
        return shape = leap.to, n += size + 1, true;
      };
      // The keys of a text were mostly learned in a row. That guess need not wait for the text.
      if (!leaps(json_leaps[++last_leap])) {
        u32 start = sizeof(Unit) == 1 ? UNTYPED(u32, key) & 0xffffff : key[0] | key[1] << 8 | (u32)key[2] << 16, place = (shape * 0x85ebca6b + start) * 0x9e3779b1 >> 21;
        if (!leaps(json_leaps[last_leap = json_leap_numbers[place]])) {
          R next = (at = n + 1, learn_leap(shape, place));
          if (!next) break;
          shape = next, n = at;
        }
      }
      V v = (comes('"'), value_at(units, n, end, depth + 1));
      if (v == HOLE) return HOLE;
      if (values[count++] = v; comes(',') && ++n) continue;
      if (!comes('}')) return HOLE;
      V out = new_object(shape, count, with());
      return copy_stored((V*)R_P(BODY(out)->slots), values, count), at = n + 1, out;
    }
    for (V v : std::span(values, count)) if (!push(stack, v) && is_tight) return HOLE;
    return at = n, object(depth, shape, count == std::size(values));
  }
  // The stack gets the values of the shape, and then any other keys with their values. If it has some already, a comma has been read.
  V object(u32 depth, R so_far, B follows) {
    Shape *shape = (Shape*)R_P(so_far), *next = follows ? shape : 0;
    u32 bottom = LEN(stack) - shape->count;
    if (shape->count || peek() != '}') do {
      if (!eat('"')) return HOLE;
      if (next && (next = follow(shape))) shape = next;
      else if (!push(stack, string())) return HOLE;
      else if (UNLIKELY(LEN(stack) - bottom > (STRESSING ? 40 : 1 << 17)) && short_index(V_P(ELEMENT(stack, LEN(stack) - 1))) >= 0) return long_object(depth, shape, bottom);
      if (!eat(':') || !push(stack, value(depth + 1))) return HOLE;
    } while (eat(','));
    return eat('}') ? gather(shape, bottom) : HOLE;
  }
  // The name of an index is not kept, so it should not wait on the stack. It starts behind a key.
  [[gnu::noinline, gnu::cold]] V long_object(u32 depth, Shape* shape, u32 bottom) {
    V out = eat(':') && push(stack, value(depth + 1)) ? gather(shape, bottom) : HOLE;
    if (!push(stack, out)) return HOLE;
    for (u64 count = 1; eat(','); count++, LEN(stack) -= 2) {
      if (!eat('"') || !push(stack, string()) || !eat(':') || !push(stack, value(depth + 1))) return HOLE;
      if (count % 8192 == 1 && !fits(64ul * SHAPE(BODY(out))->count)) return HOLE;
      put_member(out, ELEMENT(stack, bottom + 1), ELEMENT(stack, bottom + 2));
    }
    return LEN(stack) = bottom, eat('}') ? out : HOLE;
  }
  // The stack has the values for the shape, and then pairs.
  ALWAYS_INLINE V gather(Shape* shape, u32 bottom) {
    u32 others = bottom + shape->count;
    V out = new_object(P_R((P)shape), room_for_record(shape->count + (LEN(stack) - others) / 2 ?: 2), with());
    copy_bytes(R_P(BODY(out)->slots), DATA(stack) + 8ul * bottom, 8ul * shape->count);
    for (u32 n = others; n < LEN(stack); n += 2) {
      // Its slots, its keys and their index may all double.
      if (u64 count = (n - others) / 2 + 1; UNLIKELY(!(count % 8192)) && !fits(64 * count)) return HOLE;
      put_member(out, ELEMENT(stack, n), ELEMENT(stack, n + 1));
    }
    return LEN(stack) = bottom, out;
  }
  // Without room it gives up too. The prelude needs less for a long string, and otherwise throws.
  V whole() {
    V result = value(0);
    return peek() < 0 && !has_changed && !(is_tight && is_refused) ? result : HOLE;
  }
};
// Apart from "part_parse", whose own frame has room for a reader.
[[gnu::noinline]] static V parse_long_json(SIX) {
  V result = IS_WIDE(a) ? JSONReader<u16>::read(a) : JSONReader<u8>::read(a);
  NEED(result != HOLE);
  return keep(a), result;
}
// A draft of JSONWriter is read as it is, so its text is never written out.
OUTLINE V parse_draft(P s) {
  if (!is_draft(s) || is_compressed(s) || is_repeat(s) || !program.reads_drafts) return HOLE;
  // Only a new string can be shelved before the job ends.
  if (is_heap_crowded()) return HOLE;
  V draft = P_V(R_P(ROPE(s)->left)), strings = P_V(R_P(ROPE(s)->right));
  // There is little to gain if it is short and has few characters in its gaps.
  if (LEN(s) < 1 << 19 && LEN(draft) > LEN(s) - LEN(s) / 8 && !CHECKING) return HOLE;
  // Wide strings may be copied as narrow ones.
  if ((IS_WIDE(s) && !has_room(LEN(s))) || !str_can_be_flat(V_P(draft))) return HOLE;
  flatten(draft), draft_gaps = { strings, FIRST_GAP };
  V result = JSONReader<u8>::read(draft);
  return draft_gaps = {}, keep(draft), keep(strings), result;
}
SHORTCUT(parse) {
  NEED(is_text(a) && !b);
  if (UNLIKELY(is_rope(a))) {
    if (V result = parse_draft(V_P(a)); result != HOLE) return result;
    NEED(str_can_be_flat(V_P(a)));
  }
  flatten(a);
  if (UNLIKELY(LEN(a) > JSONReader<u8>::LONG_SOURCE)) TAIL parse_long_json(f, self, a, b, c, d);
  V stack = new_list(28), result = IS_WIDE(a) ? JSONReader<u16> { a, stack }.whole() : JSONReader<u8> { a, stack }.whole();
  NEED(result != HOLE);
  return keep(a), result;
}
// Of a range of a Buffer or a Uint8Array. Undefined for any error, and for UTF-8 that is not valid.
SHORTCUT(parse_bytes) {
  NEED((is_tagged(a, BUFFER_TAG, BUFFER_TAG) || is_tagged(a, U8_TAG, U8_TAG)) && V_is_number(b) && V_is_number(c));
  i64 from = clamped(b, LEN(a), 0), length = clamped(c, LEN(a), 0) - from;
  NEED(length > 0 && length < MAX_LENGTH / 2);
  Typed range { {}, length, BYTES_OF(a) + from };
  V result = JSONReader<u8, true>::read((V)&range);
  return keep(a), result == HOLE ? 0 : result;
}
