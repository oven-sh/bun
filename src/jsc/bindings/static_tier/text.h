// clang-format off
// Strings (Latin-1 or UTF-16), number formatting and the regular expression matcher.

// A string's `extra` is hash << 3 with these. A view keeps the string that has its characters alive.
// A buffer is only seen through views, and has its capacity in place of the hash.
enum { WIDE = 1, VIEW = 2, BUFFER = 4 };
#define STRING_TAG 8
#define IS_WIDE(s) (EXTRA(s) & WIDE)
typedef struct Owner { R string; } Owner;
#define OWNER(s) (((Owner*)((s) + 16))->string)
#define EMPTY ((P)IMAGE + 256 * 20)

INLINE B is_string(V v) { return V_is_ref(v) && TAG(v) == STRING_TAG; }
OUTLINE void str_free(P s) {
  if (EXTRA(s) & VIEW && unref(R_P(OWNER(s)))) dealloc(R_P(OWNER(s)));
  if (LIKELY(PAGE_OF(s)->size)) free_cell(s);
  else dealloc(s);
}
INLINE void str_release(P s) {
  if (unref(s)) str_free(s);
}
INLINE P str_new(u64 length, u32 wide) {
  if (length >= MAX_LENGTH) die("out of memory: string too long");
  P s = alloc(16 + (length << wide));
  *(Sequence*)s = Sequence { { ONE | STRING_TAG }, length, P_R(s + 16), wide };
  return s;
}
// Up to 16 Latin-1 characters move as one vector, whatever their number. Both the heap and the image end in padding.
typedef u8 Chunk __attribute__((vector_size(16), aligned(1), may_alias));
#define CHUNK(p) (*(Chunk*)(p))
INLINE Chunk first_bytes(u8 count) { return (Chunk)(Chunk { 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15 } < count); }
INLINE Chunk followed_by(Chunk chunk, u64 count, P s) { return (chunk & first_bytes(count)) | (CHUNK(DATA(s) - count) & ~first_bytes(count)); }
INLINE P str_short(Chunk chunk, u64 length) {
  P s = new_cell(32, false);
  *(Sequence*)s = Sequence { { ONE | STRING_TAG }, length, P_R(s + 16), 0 };
  CHUNK(s + 16) = chunk;
  return s;
}
INLINE i64 str_code(P s, u64 n) { return UNLIKELY(IS_WIDE(s)) ? ((u16*)DATA(s))[n] : ((u8*)DATA(s))[n]; }
INLINE void str_put(P s, u64 n, u32 code) {
  if (IS_WIDE(s)) ((u16*)DATA(s))[n] = code;
  else DATA(s)[n] = code;
}
OUTLINE P str_wide_unit(u32 code) {
  P s = str_new(1, WIDE);
  str_put(s, 0, code);
  return s;
}
INLINE P str_unit(u16 code) { return LIKELY(code < 256) ? (P)IMAGE + code * 20 : str_wide_unit(code); }
static P str_latin1(const char* text, u64 length) {
  P s = str_new(length, 0);
  copy_bytes(DATA(s), text, length);
  return s;
}
static P str_ascii(const char* text) { return str_latin1(text, strlen(text)); }
INLINE P str_view(P owner, P data, u64 length) {
  P s = new_cell(20, false);
  *(Sequence*)s = Sequence { { ONE | STRING_TAG }, length, P_R(data), IS_WIDE(owner) | VIEW };
  OWNER(s) = P_R(owner);
  return s;
}
INLINE void str_copy(P to, u64 at, P from) {
  if (LIKELY(IS_WIDE(to) == IS_WIDE(from))) copy_bytes(DATA(to) + (at << IS_WIDE(to)), DATA(from), LEN(from) << IS_WIDE(to));
  else for (u64 n = 0, length = LEN(from); n < length; n++) ((u16*)DATA(to))[at + n] = ((u8*)DATA(from))[n];
}
OUTLINE P str_slice_any(P s, i64 from, i64 to) {
  from = i64_max(from, 0);
  i64 length = i64_min(to, LEN(s)) - from;
  if (length <= 1) return length == 1 ? str_unit(str_code(s, from)) : EMPTY;
  if (length == LEN(s)) return retain(s), s;
  P data = DATA(s) + (from << IS_WIDE(s));
  if (length <= 16 && !IS_WIDE(s)) return str_short(CHUNK(data), length);
  if (length > 24) {
    P owner = EXTRA(s) & VIEW ? R_P(OWNER(s)) : s;
    retain(owner);
    return str_view(owner, data, length);
  }
  if (!IS_WIDE(s)) return str_latin1(data, length);
  u32 all = 0;
  for (i64 n = 0; n < length; n++) all |= ((u16*)data)[n];
  P out = str_new(length, all > 255);
  for (i64 n = 0; n < length; n++) str_put(out, n, ((u16*)data)[n]);
  return out;
}
INLINE B has_short_cell(void) { return state.current[bin_of(32)]->free; }
static P str_slice(P s, i64 from, i64 to) {
  u64 length = to - from;
  if (length - 2 > 14 || from < 0 || to > LEN(s) || length == LEN(s) || IS_WIDE(s) || !has_short_cell()) return str_slice_any(s, from, to);
  return str_short(CHUNK(DATA(s) + from), length);
}
// Appending to the view that ends where its buffer ends writes in place, which makes `s += x` amortized O(|x|).
INLINE P concat(u64 count, P* parts) {
  u64 length = 0, at = 0;
  u32 wide = 0;
  for (u64 n = 0; n < count; n++) length += LEN(parts[n]), wide |= IS_WIDE(parts[n]);
  P first = parts[0], out;
  if (length <= 16 && !wide) {
    Chunk chunk = CHUNK(DATA(first));
    for (u64 n = 1; n < count; n++) chunk = followed_by(chunk, at += LEN(parts[n - 1]), parts[n]);
    return str_short(chunk, length);
  }
  if (LEN(first) < 96) {
    out = str_new(length, wide);
    for (u64 n = 0; n < count; at += LEN(parts[n++])) str_copy(out, at, parts[n]);
    return out;
  }
  out = EXTRA(first) & VIEW ? R_P(OWNER(first)) : first;
  B growing = EXTRA(out) & BUFFER && DATA(first) + (LEN(first) << IS_WIDE(out)) == DATA(out) + (LEN(out) << IS_WIDE(out));
  B fits = growing && wide == IS_WIDE(out) && LEN(out) - LEN(first) + length <= EXTRA(out) >> 3;
  if (fits) retain(out);
  else {
    out = str_new(growing && length < MAX_LENGTH / 2 ? 2 * length : length, wide);
    EXTRA(out) |= LEN(out) << 3 | BUFFER;
    LEN(out) = 0;
  }
  for (u64 n = fits; n < count; LEN(out) += LEN(parts[n++])) str_copy(out, LEN(out), parts[n]);
  return str_view(out, DATA(out) + ((LEN(out) - length) << wide), length);
}
OUTLINE P str_concat(u64 count, P* parts) { return concat(count, parts); }
OUTLINE P str_add_any(P a, P b) {
  P parts[] = { a, b };
  if (LEN(a) && LEN(b)) return concat(2, parts);
  retain(a = LEN(a) ? a : b);
  return a;
}
static P str_add(P a, P b) {
  if (!LEN(a) || !LEN(b) || LEN(a) + LEN(b) > 16 || IS_WIDE(a) | IS_WIDE(b) || !has_short_cell()) return str_add_any(a, b);
  return str_short(followed_by(CHUNK(DATA(a)), LEN(a), b), LEN(a) + LEN(b));
}
// Appends to a string that has one owner, who is about to give it up.
INLINE B str_extend(P a, P b) {
  if (HEADER(a) != (ONE | STRING_TAG) || IS_WIDE(a) < IS_WIDE(b)) return false;
  u64 length = LEN(a) + LEN(b);
  if (EXTRA(a) & VIEW) {
    P buffer = R_P(OWNER(a));
    if (!(EXTRA(buffer) & BUFFER) || LEN(buffer) + LEN(b) > EXTRA(buffer) >> 3) return false;
    if (DATA(a) + (LEN(a) << IS_WIDE(a)) != DATA(buffer) + (LEN(buffer) << IS_WIDE(a))) return false;
    LEN(buffer) += LEN(b);
  } else if (16 + (length << IS_WIDE(a)) > PAGE_OF(a)->size) return false;
  if (LEN(b) == 1 && !IS_WIDE(a)) DATA(a)[LEN(a)] = *DATA(b);
  else str_copy(a, LEN(a), b);
  LEN(a) = length;
  EXTRA(a) &= 7;
  return true;
}
OUTLINE P str_add_with_room(P a, P b) {
  u64 length = LEN(a) + LEN(b);
  if (length > 512 || length <= 8 || !LEN(a) || !LEN(b)) return str_add(a, b);
  P out = str_new(2 * length + 4, IS_WIDE(a) | IS_WIDE(b));
  LEN(out) = length;
  str_copy(out, 0, a);
  str_copy(out, LEN(a), b);
  return out;
}
// Consumes `a`.
OUTLINE P str_append_any(P a, P b, B repeats) {
  if (str_extend(a, b)) return a;
  P sum = repeats ? str_add_with_room(a, b) : str_add(a, b);
  str_release(a);
  return sum;
}
OUTLINE P str_replace_any(P a, P b) { return str_extend(a, b) ? (retain(a), a) : str_add_with_room(a, b); }
// The common case of the next two needs no frame.
INLINE B str_push(P a, P b) {
  if (HEADER(a) != (ONE | STRING_TAG) || (EXTRA(a) & 7) | IS_WIDE(b) || LEN(b) != 1 || 16 + LEN(a) >= PAGE_OF(a)->size) return false;
  char unit = *DATA(b);
  u32 length = LEN(a)++;
  EXTRA(a) = 0;
  a[16 + length] = unit;
  return true;
}
static P str_append(P a, P b, B repeats) { return a == EMPTY ? (retain(b), b) : str_push(a, b) ? a : str_append_any(a, b, repeats); }
// `a` is borrowed from the place that the result is about to overwrite.
static P str_replace(P a, P b) { return a == EMPTY ? (retain(b), b) : str_push(a, b) ? (HEADER(a) += ONE, a) : str_replace_any(a, b); }
PURE B str_matches(P s, P part, i64 at) {
  if (at < 0 || at + LEN(part) > LEN(s)) return false;
  if (LEN(part) <= 16 && !(IS_WIDE(s) | IS_WIDE(part))) return !__builtin_bit_cast(unsigned __int128, (CHUNK(DATA(s) + at) ^ CHUNK(DATA(part))) & first_bytes(LEN(part)));
  if (IS_WIDE(s) == IS_WIDE(part)) return same_bytes(DATA(s) + (at << IS_WIDE(s)), DATA(part), LEN(part) << IS_WIDE(s));
  for (u64 n = 0; n < LEN(part); n++)
    if (str_code(s, at + n) != str_code(part, n)) return false;
  return true;
}
INLINE B str_equals(P a, P b) { return a == b || (LEN(a) == LEN(b) && ((u64)a | (u64)b) >= HEAP && str_matches(a, b, 0)); }
PURE i64 str_compare(P a, P b) {
  u64 n = 0, length = i64_min(LEN(a), LEN(b));
  for (; n < length && !(IS_WIDE(a) | IS_WIDE(b)); n += 8)
    if (u64 differs = UNTYPED(u64, DATA(a) + n) ^ UNTYPED(u64, DATA(b) + n)) {
      n += __builtin_ctzl(differs) >> 3;
      break;
    }
  for (; n < length; n++)
    if (str_code(a, n) != str_code(b, n)) return str_code(a, n) - str_code(b, n);
  return (i64)LEN(a) - LEN(b);
}
PURE i64 str_find(P s, P part, i64 from) {
  from = i64_min(i64_max(from, 0), LEN(s));
  if (!LEN(part)) return from;
  if (!IS_WIDE(s) && !IS_WIDE(part)) {
    // A call of libc costs more than a short search.
    for (int round = 0; round < 4; round++) {
      auto hits = __builtin_bit_cast(unsigned __int128, CHUNK(DATA(s) + from) == (u8)*DATA(part));
      from += hits ? __builtin_ctzg(hits) >> 3 : 16;
      if (from + LEN(part) > LEN(s)) return -1;
      if (hits && (LEN(part) == 1 || str_matches(s, part, from))) return from;
      from += !!hits;
    }
    P found = LEN(part) == 1 ? (P)memchr(DATA(s) + from, *DATA(part), LEN(s) - from) : (P)memmem(DATA(s) + from, LEN(s) - from, DATA(part), LEN(part));
    return found ? found - DATA(s) : -1;
  }
  for (i64 first = str_code(part, 0); from < LEN(s); from++)
    if (str_code(s, from) == first && str_matches(s, part, from)) return from;
  return -1;
}
// Where the next character is that a JSON string has to escape.
INLINE i64 str_plain_end(P s, u64 at) {
  for (; at < LEN(s) && !IS_WIDE(s); at += 16) {
    Chunk c = CHUNK(DATA(s) + at);
    if (auto found = __builtin_bit_cast(unsigned __int128, (c < 32) | (c == '"') | (c == '\\'))) return i64_min(at + (__builtin_ctzg(found) >> 3), LEN(s));
  }
  for (u32 c; at < LEN(s) && (c = str_code(s, at)) >= 32 && c != '"' && c != '\\';) at++;
  return i64_min(at, LEN(s));
}
INLINE i64 mix(u64 bits) { return (bits ^ bits >> 32) * 0x9e3779b97f4a7c15 >> 35; }
// image.ts computes the same.
OUTLINE i64 str_rehash(P s) {
  u32 hash = 1;
  if (IS_WIDE(s)) for (u64 n = 0; n < LEN(s); n++) hash = hash * 257 + ((u16*)DATA(s))[n];
  else for (u64 n = 0; n < LEN(s); n++) hash = hash * 257 + ((u8*)DATA(s))[n];
  hash = (hash ^ hash >> 15) * 0x9e3779b1;
  return (EXTRA(s) |= (hash ^ hash >> 16) << 3) >> 3;
}
INLINE i64 str_hash(P s) { return EXTRA(s) >> 3 ?: str_rehash(s); }
// Undefined unless `s` is ASCII.
static P str_case(P s, B upper) {
  u32 all = 0, changes = 0, first = upper ? 'a' : 'A';
  for (u64 n = 0; n < LEN(s); n++) all |= str_code(s, n), changes |= (u32)str_code(s, n) - first < 26;
  if (all > 127) return 0;
  if (!changes) return retain(s), s;
  P out = str_new(LEN(s), 0);
  for (u64 n = 0; n < LEN(s); n++) {
    u32 c = str_code(s, n);
    DATA(out)[n] = c - first < 26 ? c ^ 32 : c;
  }
  return out;
}

// A stack of strings under construction. It is Latin-1 until something needs more, and again once it is empty.
static char* text;
static u64 text_top, text_capacity;
static B text_wide;
RARE void text_grow(u64 length) {
  if (length >= MAX_LENGTH || !(text = (P)realloc(text, 2 * (text_capacity = i64_min(2 * length + 64, MAX_LENGTH - 1))))) die("out of memory");
}
OUTLINE void text_widen(u64 length) {
  while (length--) ((u16*)text)[length] = (u8)text[length];
  text_wide = true;
}
INLINE void text_reserve(u64 at, u64 more, B wide) {
  if (UNLIKELY(at + more > text_capacity)) text_grow(at + more);
  if (UNLIKELY(wide > text_wide)) text_widen(at);
}
INLINE void text_put(u64 at, u32 code) {
  if (text_wide) ((u16*)text)[at] = code;
  else text[at] = code;
}
INLINE i64 text_begin(void) {
  if (!text_top) text_wide = false;
  return text_top;
}
INLINE void text_reset(u64 at) { text_top = at; }
OUTLINE i64 text_copy_any(u64 at, P s) {
  u64 length = LEN(s);
  text_reserve(at, length, IS_WIDE(s));
  if (LIKELY(IS_WIDE(s) == text_wide)) copy_bytes(text + (at << text_wide), DATA(s), length << text_wide);
  else for (u64 n = 0; n < length; n++) ((u16*)text)[at + n] = ((u8*)DATA(s))[n];
  return text_top = at + length;
}
static i64 text_copy(u64 at, P s) {
  u64 length = LEN(s);
  if (length > 16 || IS_WIDE(s) || text_wide || at + 16 > text_capacity) return text_copy_any(at, s);
  CHUNK(text + at) = CHUNK(DATA(s));
  return text_top = at + length;
}
OUTLINE P text_end(u64 from, u64 to) {
  text_top = from;
  if (to == from) return EMPTY;
  if (!text_wide) return str_latin1(text + from, to - from);
  u16 all = 0, *units = (u16*)text + from;
  for (u64 n = 0; n < to - from; n++) all |= units[n];
  P s = str_new(to - from, all > 255);
  if (all > 255) memcpy(s + 16, units, 2 * (to - from));
  else for (u64 n = 0; n < to - from; n++) s[16 + n] = units[n];
  return s;
}
static P str_join(P list, P between) {
  const R* items = (R*)DATA(list);
  if (LEN(list) == 1) return retain(R_P(*items)), R_P(*items);
  u64 start = text_begin(), at = start;
  for (u64 n = 0, count = LEN(list), separates = LEN(between); n < count; n++) at = text_copy(n && separates ? text_copy(at, between) : at, R_P(items[n]));
  return text_end(start, at);
}
INLINE B is_pair(P s, u64 n) { return n + 1 < LEN(s) && str_code(s, n) >> 10 == 0x36 && str_code(s, n + 1) >> 10 == 0x37; }
static i64 text_quote(u64 at, P s) {
  u64 n = 0, length = LEN(s);
  text_reserve(at, 6 * length + 18, IS_WIDE(s));
  text_put(at++, '"');
  if (!text_wide) {
    n = str_plain_end(s, 0);
    for (u64 done = 0; done < n; done += 16) CHUNK(text + at + done) = CHUNK(DATA(s) + done);
    at += n;
  }
  for (; n < length; n++) {
    u32 c = str_code(s, n);
    if (c >= 32 && c != '"' && c != '\\' && c >> 11 != 0x1b) text_put(at++, c);
    else if (is_pair(s, n)) text_put(at++, c), text_put(at++, str_code(s, ++n));
    else {
      char letter = c - 8 < 6 ? "btnufr"[c - 8] : c == '"' || c == '\\' ? c : 'u';
      text_put(at++, '\\');
      text_put(at++, letter);
      for (int shift = 12; letter == 'u' && shift >= 0; shift -= 4) text_put(at++, "0123456789abcdef"[c >> shift & 15]);
    }
  }
  text_put(at++, '"');
  return text_top = at;
}
static P str_decode(const u8* bytes, u64 length) {
  u8 all = 0;
  for (u64 n = 0; n < length; n++) all |= bytes[n];
  if (all < 128) return str_latin1((const char*)bytes, length);
  P s = str_new(length, WIDE);
  u64 at = 0;
  for (u64 n = 0; n < length;) {
    u32 c = bytes[n++], more = c < 0xc2 || c > 0xf4 ? 0 : c < 0xe0 ? 1 : c < 0xf0 ? 2 : 3;
    u8 lo = c == 0xe0 ? 0xa0 : c == 0xf0 ? 0x90 : 0x80, hi = c == 0xed ? 0x9f : c == 0xf4 ? 0x8f : 0xbf;
    c = more ? c & 0x3f >> more : c < 128 ? c : 0xfffd;
    for (; more && n < length && bytes[n] >= lo && bytes[n] <= hi; more--, lo = 0x80, hi = 0xbf) c = c << 6 | (bytes[n++] & 63);
    if (more) c = 0xfffd;
    if (c > 0xffff) str_put(s, at++, 0xd7c0 + (c >> 10)), c = 0xdc00 | (c & 1023);
    str_put(s, at++, c);
  }
  LEN(s) = at;
  return s;
}
// Returns NUL-terminated UTF-8 for `dealloc`.
static char* str_encode(P s, u64* length = nullptr) {
  char *bytes = alloc(3ul * LEN(s) + 1), *out = bytes;
  for (u64 n = 0; n < LEN(s); n++) {
    u32 c = str_code(s, n);
    if (c >> 11 == 0x1b) c = is_pair(s, n) ? (c - 0xd7c0) << 10 | (str_code(s, ++n) & 1023) : 0xfffd;
    int more = (c > 127) + (c > 0x7ff) + (c > 0xffff);
    *out++ = more ? 0xff80 >> more | c >> 6 * more : c;
    while (more--) *out++ = 0x80 | (c >> 6 * more & 63);
  }
  *out = 0;
  if (length) *length = out - bytes;
  return bytes;
}

// Numbers

static P str_number(f64);
OUTLINE P str_integer(i64 value) {
  if ((u64)value < 10) return str_unit('0' + value);
  if (llabs(value) > SAFE) return str_number(value);
  if ((u64)value < 100000000) {
    u64 packed = 0, length = 0;
    for (u32 rest = value; rest; rest /= 10, length++) packed = packed << 8 | ('0' + rest % 10);
    return str_short(__builtin_bit_cast(Chunk, (unsigned __int128)packed), length);
  }
  char digits[24], *end = digits + 24, *at = end;
  for (u64 rest = llabs(value); rest; rest /= 10) *--at = '0' + rest % 10;
  if (value < 0) *--at = '-';
  return str_latin1(at, end - at);
}
static P str_number(f64 value) {
  if (fabs(value) <= SAFE && value == (i64)value) return str_integer(value);
  WTF::NumberToStringBuffer buffer;
  auto digits = WTF::numberToStringAndSize(value, buffer);
  return str_latin1(digits.data(), digits.size());
}
static P num_fixed(f64 value, u64 digits) {
  if (!(fabs(value) < 1e21) || digits > 100) return str_number(value);
  WTF::NumberToStringBuffer buffer;
  auto fixed = WTF::numberToFixedWidthString(value, digits, buffer);
  return str_latin1(fixed.data(), fixed.size());
}
static P num_exponential(f64 value, u64 digits) {
  if (!isfinite(value) || digits > 100) return str_number(value);
  // 800 digits are exact, so they show whether this is a tie.
  char out[832];
  sprintf(out, "%.800e", fabs(value));
  B tie = out[digits + 2] == '5' && out[digits + 3 + strspn(out + digits + 3, "0")] == 'e';
  if (tie) fesetround(value < 0 ? FE_DOWNWARD : FE_UPWARD);
  sprintf(out, "%.*e", (int)digits, value ? value : 0);
  fesetround(FE_TONEAREST);
  char* e = strchr(out, 'e');
  sprintf(e, "e%+d", atoi(e + 1));
  return str_ascii(out);
}
INLINE B is_space(u32 c) {
  return c == 32 || c - 9 < 5 || c == 0xa0 || c == 0x1680 || c - 0x2000 < 11 || c - 0x2028 < 2 || c == 0x202f || c == 0x205f || c == 0x3000 || c == 0xfeff;
}
static f64 parse_number(P s, B whole) {
  u64 from = 0, to = LEN(s);
  if (to && !IS_WIDE(s)) {
    const u8* bytes = (u8*)DATA(s);
    u64 count = 0, integer = 0;
    for (; to < 10 && count < to && isASCIIDigit(bytes[count]); count++) integer = integer * 10 + (bytes[count] - '0');
    if (count == to) return (i64)integer;
    if (isASCIIDigit(bytes[to > 1 && bytes[0] == '-'])) {
      size_t parsed;
      f64 value = WTF::parseDouble(std::span { (const Latin1Character*)bytes, to }, parsed);
      if (parsed == to || !whole) return value;
    }
  }
  while (from < to && is_space(str_code(s, from))) from++;
  while (from < to && is_space(str_code(s, to - 1))) to--;
  if (from == to) return whole ? 0 : NAN;
  char *ascii = alloc(to - from + 1), *end = ascii + (to - from), *at = ascii;
  for (u64 n = from; n < to; n++) ascii[n - from] = i64_min(str_code(s, n), 127);
  *end = 0;
  f64 value = 0;
  int letter = whole && to - from > 2 && *ascii == '0' ? ascii[1] | 32 : 0;
  u32 radix = letter == 'x' ? 16 : letter == 'o' ? 8 : letter == 'b' ? 2 : 0;
  char* digits = ascii + (*ascii == '-' || *ascii == '+');
  if (radix) {
    long double sum = 0;
    for (at += 2; isASCIIHexDigit(*at) && (*at & 15) + (*at > '9') * 9 < radix; at++) sum = sum * radix + (*at & 15) + (*at > '9') * 9;
    value = sum;
  } else if (!strncmp(digits, "Infinity", 8)) value = *ascii == '-' ? -INFINITY : INFINITY, at = digits + 8;
  else {
    ascii[strspn(ascii, "+-.0123456789eE")] = 0;
    value = strtod(ascii, &at);
  }
  if (at == ascii || (whole && at != end)) value = NAN;
  dealloc(ascii);
  return value;
}
static f64 str_float(P s) { return parse_number(s, false); }

// Regular expressions. regexp.js has the instruction formats.

enum { RE_MATCH, RE_CHAR, RE_RUN, RE_FORK, RE_FORK_LAZY, RE_JUMP, RE_SAVE, RE_UNSET, RE_PROGRESS, RE_START, RE_END, RE_BOUNDARY, RE_BACKREF, RE_LOOK, RE_PEEK, RE_STEP, RE_POINT };
OUTLINE __attribute__((pure)) B in_wide_set(const i32* run, u32 c) {
  for (u32 lo = 0, hi = (run[1] - 12) / 2; lo < hi;) {
    u32 middle = (lo + hi) / 2;
    if (c < run[12 + 2 * middle]) hi = middle;
    else if (c > run[13 + 2 * middle]) lo = middle + 1;
    else return true;
  }
  return false;
}
INLINE B in_set(const i32* run, u32 c) { return LIKELY(c < 256) ? run[4 + (c >> 5)] >> (c & 31) & 1 : in_wide_set(run, c); }
INLINE B is_newline(u32 c) { return c == 10 || c == 13 || c - 0x2028 < 2; }
INLINE B is_word(P s, u64 n) {
  u32 c = n < LEN(s) ? str_code(s, n) : 0;
  return (c | 32) - 'a' < 26 || c - '0' < 10 || c == '_';
}
// 2 asks for the boundary of a code point.
INLINE B at_boundary(P s, i64 at, int kind) { return kind == 2 ? !at || !is_pair(s, at - 1) : (is_word(s, at - 1) != is_word(s, at)) == kind; }
// These three return the new position, or -1.
static i64 step_back(P s, i64 at, B unicode) { return at - 1 - (unicode && at > 1 && is_pair(s, at - 2)); }
static i64 match_point(const i32* run, P s, i64 at) {
  if (at >= LEN(s)) return -1;
  u32 c = str_code(s, at);
  if (is_pair(s, at)) c = (c - 0xd7c0) << 10 | (str_code(s, ++at) & 1023);
  return in_set(run, c) ? at + 1 : -1;
}
// The low bit of `group` ignores case.
static i64 match_again(P s, i64 at, u32 group) {
  for (i64 n = state.re_registers[group & ~1]; n >= 0 && n < state.re_registers[group | 1]; n++, at++) {
    if (at >= LEN(s)) return -1;
    u32 a = str_code(s, at), b = str_code(s, n);
    if (a == b) continue;
    if (group & 1 && a > 127 && b > 127 && u_toupper(a) == u_toupper(b)) continue;
    if (!(group & 1) || (a ^ b) != 32 || (a | 32) - 'a' >= 26) return -1;
  }
  return at;
}

INLINE void re_push(i32 where, i32 at, i32 lowest) {
  if (UNLIKELY(state.re_stack.length + 3 > state.re_stack.capacity)) vector_grow(&state.re_stack);
  u32* top = state.re_stack.items + (state.re_stack.length += 3);
  top[-3] = where, top[-2] = at, top[-1] = lowest;
}
// Whether the instructions at `pc` are sure to fail on the next character, which is -1 at the end.
INLINE B re_rejects(const i32* pc, i32 c) {
  while (1 << *pc & (1 << RE_SAVE | 1 << RE_UNSET | 1 << RE_BOUNDARY | 1 << RE_START)) pc += 2;
  return *pc == RE_CHAR ? pc[1] != c : *pc == RE_RUN ? pc[2] && (c < 0 || !in_set(pc, c)) : *pc == RE_END && !pc[1] && c >= 0;
}
template<typename Unit> static i64 re_run(const i32* code, const i32* pc, P s, i64 at) {
  u64 bottom = state.re_stack.length;
  const Unit* units = (Unit*)DATA(s);
  auto next = [&, length = LEN(s)] { return at < length ? units[at] : -1; };
  for (i64 length = LEN(s);;) {
    B ok = true;
    switch (*pc) {
    case RE_MATCH: state.re_stack.length = bottom; return at;
    case RE_CHAR: ok = at < length && units[at++] == pc[1]; break;
    case RE_RUN: {
      i64 lowest = at + pc[2], limit = i64_min(length, at + pc[3]);
      while (at < limit && in_set(pc, units[at])) at++;
      if (!(ok = at >= lowest)) break;
      pc += pc[1];
      if (at > lowest) re_push(pc - code, at - 1, lowest);
      continue;
    }
    case RE_PEEK:
    case RE_FORK: {
      i32 c = next();
      while (*pc == RE_PEEK ? pc[3] != c : *pc == RE_FORK && re_rejects(pc + 2, c)) pc += pc[1];
      if (*pc != RE_PEEK && *pc != RE_FORK) continue;
      re_push(pc + pc[1] - code, at, at);
      break;
    }
    case RE_FORK_LAZY:
      if (re_rejects(pc + pc[1], next())) break;
      re_push(pc + 2 - code, at, at);
      [[fallthrough]];
    case RE_JUMP: pc += pc[1]; continue;
    case RE_SAVE:
    case RE_UNSET:
      re_push(~pc[1], state.re_registers[pc[1]], 0);
      state.re_registers[pc[1]] = *pc == RE_SAVE ? at : -1;
      break;
    case RE_PROGRESS: ok = state.re_registers[pc[1]] != at; break;
    case RE_START: ok = !at || (pc[1] && is_newline(str_code(s, at - 1))); break;
    case RE_END: ok = at == length || (pc[1] && is_newline(str_code(s, at))); break;
    case RE_BOUNDARY: ok = at_boundary(s, at, pc[1]); break;
    case RE_BACKREF: ok = (at = match_again(s, at, pc[1])) >= 0; break;
    case RE_STEP: ok = (at = step_back(s, at, pc[1])) >= 0; break;
    case RE_POINT:
      ok = (at = match_point(pc, s, at)) >= 0;
      pc += pc[1] - 2;
      break;
    case RE_LOOK:
      if (!(ok = (!re_rejects(pc + 3, next()) && re_run<Unit>(code, pc + 3, s, at) >= 0) == pc[2])) break;
      pc += pc[1];
      continue;
    }
    pc += 2;
    while (!ok) {
      if (state.re_stack.length == bottom) return -1;
      i32* top = (i32*)state.re_stack.items + state.re_stack.length - 3;
      if ((ok = top[0] >= 0)) pc = code + top[0], at = top[1];
      else state.re_registers[~top[0]] = top[1];
      if (!ok || top[1]-- == top[2]) state.re_stack.length -= 3;
    }
  }
}
// A program is its number of groups, a set with the characters a match can start with, the instructions,
// and the number of its compiled form or 0.
OUTLINE i64 re_search(P pattern, P s, i64 from, B sticky) {
  const i32 *code = (i32*)DATA(pattern), *first = code + 1, *start = first + first[1];
  for (int n = 2; n < 2 * code[0]; n++) state.re_registers[n] = -1;
  i64 last = LEN(s) - (i64)first[2];
  if (sticky || (*start == RE_START && !start[1])) last = i64_min(last, from);
  if (code[LEN(pattern) - 1]) return generated<i64>(program.match, s, i64_max(from, 0), last, code[LEN(pattern) - 1]);
  for (from = i64_max(from, 0); from <= last; from++) {
    if (first[2] && !in_set(first, str_code(s, from))) continue;
    if ((state.re_registers[1] = (IS_WIDE(s) ? re_run<u16> : re_run<u8>)(code, start, s, from)) >= 0) return state.re_registers[0] = from;
  }
  return -1;
}
