// clang-format off
// The tokens of JSON, for "readJSON" and "writeJSON" of the prelude, which know the layouts. json.h does all of it for code in parts.

// Between two calls, the first register of the patterns has the position, and the second the last character that was taken.
enum { END_OF_JSON = -1, BAD_JSON = 0 };
// The keys of records come in the same order. These are roots, as those of "key_slice" are. They are short and have no escapes, and a guess is compared in full.
static R next_keys[256];
static u8 last_key;
// Whether the next array of a function with "use expected lengths" only needs room for two elements. It is just a hint.
static B is_next_list_short;
static B expects_short_list(void) { return is_next_list_short; }
// How many fewer than four elements it has room for.
NO_ROOT u8 unwanted_room;
static B expects_one_element(void) { return unwanted_room == 3; }
static P dyn_expected_array(void) { return empty_array(4 - unwanted_room); }
static void expect_length(u64 length) { is_next_list_short = is_frugal && (length <= 2 || length > 6), unwanted_room = is_next_list_short ? 3 - (length == 2) : 0; }
template<typename Unit> struct Tokens {
  P s;
  const Unit* units = (Unit*)DATA(s);
  u64 length = LEN(s), at = (u32)state.re_registers[0];
  ALWAYS_INLINE i32 here() { return LIKELY(at < length) ? units[at] : END_OF_JSON; }
  ALWAYS_INLINE i32 peek() {
    i32 c;
    while (UNLIKELY((c = here()) <= ' ') && (c == ' ' || c == '\n' || c == '\r' || c == '\t')) at++;
    return c;
  }
  ALWAYS_INLINE i32 take() { i32 c = peek(); return state.re_registers[0] = i64_min(at, length) + 1, state.re_registers[1] = c; }
  ALWAYS_INLINE V fail() { return state.re_registers[1] = BAD_JSON, 0; }
  // Four chunks. With its second bit flipped, a quote comes right behind the control characters.
  INLINE B are_plain(const Unit* p) {
    auto test = [](auto a, auto b, auto c, auto d) {
      auto least = __builtin_elementwise_min(__builtin_elementwise_min(a ^ 2, b ^ 2), __builtin_elementwise_min(c ^ 2, d ^ 2));
      return !hits_of((least <= 32) | (a == '\\') | (b == '\\') | (c == '\\') | (d == '\\'));
    };
    return sizeof(Unit) == 1 ? test(CHUNK(p), CHUNK(p + 16), CHUNK(p + 32), CHUNK(p + 48)) : test(*(WideChunk*)p, *(WideChunk*)(p + 8), *(WideChunk*)(p + 16), *(WideChunk*)(p + 24));
  }
  ALWAYS_INLINE void skip_plain() {
    constexpr u64 STEP = 16 / sizeof(Unit);
    for (u64 far = at + 4 * STEP; at < length; at += STEP) {
      if (UNLIKELY(at == far)) while (at + 4 * STEP < length && are_plain(units + at)) at += 4 * STEP;
      auto stops = [](auto c) { return hits_of((c < 32) | (c == '"') | (c == '\\')); };
      if (u64 hits = sizeof(Unit) == 1 ? stops(CHUNK(units + at)) : stops(*(WideChunk*)(units + at))) return (void)(at += first_of(hits) / sizeof(Unit));
    }
  }
  // From its backslash on. Negative if it is none.
  ALWAYS_INLINE i32 escaped() {
    u32 c = (at++, here()), code = 0;
    if (at++; c != 'u') return (c < 128 ? escaped_codes[c] : 0) ?: -1;
    for (u64 end = at + 4; at < end; code = code << 4 | toASCIIHexValue((char16_t)units[at++])) if (!isASCIIHexDigit((char16_t)here())) return -1;
    return code;
  }
  // Also where its closing quote is. The first pass measures it.
  OUTLINE std::pair<P, u64> unescaped(P s, u64 from) {
    Tokens t { s };
    u64 saved = 0, wide = 0;
    for (t.at = from; t.skip_plain(), t.here() != '"';) {
      i64 before = t.at, code = t.here() == '\\' ? t.escaped() : -1;
      if (code < 0) return {};
      saved += t.at - before - 1, wide |= code > 255;
    }
    u64 end = std::exchange(t.at, from), count = 0;
    if (sizeof(Unit) == 2) {
      u16 all = 0;
      for (u16 c : std::span(t.units + from, end - from)) all |= c;
      wide |= all > 255;
    }
    if (HAS_PARTS && UNLIKELY(end - from > 1 << 19) && !str_fits(end - from - saved, wide)) return {};
    P out = str_new(end - from - saved, wide);
    for (;; str_put(out, count++, t.escaped()), from = t.at) {
      t.skip_plain();
      wide == IS_WIDE(s) ? copy_bytes(out + 16 + (count << wide), (P)(t.units + from), (t.at - from) << wide) : (void)std::copy(t.units + from, t.units + t.at, (std::conditional_t<sizeof(Unit) == 1, u16, u8>*)(out + 16) + count);
      if (count += t.at - from; t.at == end) return { out, end };
    }
  }
  // From its quote on. Null if it is none.
  template<B is_key> ALWAYS_INLINE P string() {
    u64 from = ++at;
    P out;
    if (skip_plain(); UNLIKELY(here() != '"')) std::tie(out, at) = unescaped(s, from);
    else if (!is_key && sizeof(Unit) == 1 && UNLIKELY(is_frugal) && at - from - 2 < 15) out = shared_short_text((P)(units + from), at - from);
    else out = is_key ? key_slice(s, from, at) : at - from <= 24 ? str_slice(s, from, at) : str_excerpt(s, from, at);
    return at++, out;
  }
  ALWAYS_INLINE u64 digits(u64& value) {
    u64 from = at;
    for (u32 digit; (digit = here() - '0') < 10; at++) value = 10 * value + digit;
    return at - from;
  }
  ALWAYS_INLINE V number() {
    u64 from = at, value = 0, is_negative = here() == '-', whole = (at += is_negative, digits(value)), fraction = 0;
    if (!whole || (whole > 1 && units[from + is_negative] == '0') || (here() == '.' && !(at++, fraction = digits(value)))) return 0;
    if (UNLIKELY((here() | 32) == 'e')) {
      if (at++, at += here() == '+' || here() == '-'; !digits(value)) return 0;
    } else if (whole + fraction <= 15) {
      // Both are exact, so their quotient is rounded once.
      f64 size = fraction ? (i64)value / POWERS_OF_TEN[fraction] : (i64)value;
      return f64_V(is_negative ? -size : size);
    }
    Sequence piece { {}, at - from, P_R((P)(units + from)), IS_WIDE(s) };
    return f64_V(parse_number((P)&piece, true));
  }
  template<u64 size> ALWAYS_INLINE B word(const char (&text)[size]) {
    for (u64 n = 0; n < size - 1; n++, at++) if (here() != text[n]) return false;
    return true;
  }
  // Of a list that ends soon. Otherwise 3.
  OUTLINE u64 guess_length(const Unit* units, u64 rest) {
    u64 length = 1;
    for (u64 n = 1; n < std::min<u64>(rest, 48) && length < 3 && units[n] != ']';) length += units[n++] == ',';
    return length;
  }
  OUTLINE V leaf(P s) {
    Tokens t { s };
    i32 c = t.peek();
    if (c == '[' || c == '{') return expect_length(UNLIKELY(is_frugal) && c == '[' ? guess_length(t.units + t.at, t.length - t.at) : 3), t.take(), 0;
    V value = c == '"' ? P_V(t.template string<false>()) : c <= '9' ? t.number() : c == 't' ? 3 * t.word("true") : c == 'f' ? 2 * t.word("false") : t.word("null");
    return value ? (t.take(), keep(P_V(s)), value) : t.fail();
  }
  OUTLINE P key(P s) {
    Tokens t { s };
    if (t.peek() != '"') return 0;
    R& guess = next_keys[(u8)(last_key + t.units[t.at + 1])];
    P key = R_P(guess), from = (P)(t.units + t.at + 1);
    if (sizeof(Unit) == 1 && key && t.at + 1 + LEN(key) < t.length && from[LEN(key)] == '"' && !hits_of((Chunk)(CHUNK(from) != CHUNK(DATA(key))) & first_bytes(LEN(key)))) t.at += LEN(key) + 2;
    else if (u64 start = t.at; (key = t.template string<true>()) && LEN(key) <= 16 && t.at - start == LEN(key) + 2 && !(EXTRA(key) & 7) && (!HAS_PARTS || (u64)key < HEAP)) guess = P_R(key);
    last_key = (u32)P_R(key) * 0x9e3779b1 >> 24;
    return key && t.take() == ':' ? (keep(P_V(s)), key) : 0;
  }
};
// Takes a primitive and the character behind it. Or else it takes an opening bracket, if there is one, and is undefined.
static V json_leaf(P s) { return flatten(s), UNLIKELY(IS_WIDE(s)) ? Tokens<u16>::leaf(s) : Tokens<u8>::leaf(s); }
// Takes a name and its colon, or is undefined.
static P json_key(P s) { return flatten(s), UNLIKELY(IS_WIDE(s)) ? Tokens<u16>::key(s) : Tokens<u8>::key(s); }
// Takes the next character, if it is that one or that is 0.
static B json_take(P s, i64 code) {
  auto take = [code](auto t) __attribute__((always_inline)) { return (!code || t.peek() == code) && (t.take(), true); };
  return flatten(s), UNLIKELY(IS_WIDE(s)) ? take(Tokens<u16> { s }) : take(Tokens<u8> { s });
}

INLINE B takes_narrow(u64 at, u64 more) { return LIKELY(!text_wide && at + more <= text_capacity); }
OUTLINE i64 text_number_any(u64 at, f64 value) {
  WTF::NumberToStringBuffer buffer;
  auto digits = isfinite(value) ? WTF::numberToStringAndSize(value, buffer) : std::span("null", 4);
  if (is_beyond_text(at + digits.size())) return MAX_LENGTH;
  text_reserve(at, digits.size(), false);
  text_wide ? (void)std::ranges::copy(digits, (u16*)text + at) : copy_bytes(text + at, digits.data(), digits.size());
  return text_top = at + digits.size();
}
static i64 text_number(u64 at, f64 value) {
  if (!(fabs(value) < MAX_NUMERAL) || UNLIKELY(at + 16 > text_capacity)) return text_number_any(at, value);
  i64 whole = value;
  if (whole == value && (u64)whole < 10) return text_put(at, '0' + whole), text_top = at + 1;
  Numeral n = whole == value ? numeral_of(llabs(whole), whole < 0) : numeral_of_fraction(value);
  if (!n.length) return text_number_any(at, value);
  UNLIKELY(text_wide) ? (void)(*(Units*)(text + 2 * at) = __builtin_convertvector(n.chunk, Units)) : (void)(CHUNK(text + at) = n.chunk);
  return text_top = at + n.length;
}
// Of Latin-1.
INLINE i64 text_unit(u64 at, u64 code) {
  if (UNLIKELY(at >= text_capacity)) return text_copy_any(at, str_unit((u8)code));
  return text_put(at, (u8)code), text_top = at + 1;
}
OUTLINE i64 text_key_any(u64 at, u64 first, P indent, P key) {
  if (at > first) at = text_unit(at, ',');
  at = text_unit(text_quote(LEN(indent) ? text_copy(at, indent) : at, key), ':');
  return LEN(indent) ? text_unit(at, ' ') : at;
}
// All that is in front of a member's value. "first" is where the first member starts.
static i64 text_key(u64 at, u64 first, P indent, P key) {
  u64 length = LEN(key), gap = LEN(indent);
  if (!takes_narrow(at, 40) || UNLIKELY((length | gap) >= 16 || IS_WIDE(key) | IS_WIDE(indent))) return text_key_any(at, first, indent, key);
  Chunk c = CHUNK(DATA(key)), spaces = CHUNK(DATA(indent));
  if (UNLIKELY(hits_of((Chunk)((c < 32) | (c == '"') | (c == '\\')) & first_bytes(length)))) return text_key_any(at, first, indent, key);
  P all = text;
  all[at] = ',', CHUNK(all + (at += at > first)) = spaces, all[at += gap] = '"', CHUNK(all + at + 1) = c, memcpy(all + at + 1 + length, "\": ", 4);
  return text_top = at + length + 3 + !!gap;
}
