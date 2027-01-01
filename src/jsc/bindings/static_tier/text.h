// clang-format off
// Strings (Latin-1 or UTF-16), number formatting and the regular expression matcher.

// A string's `extra` is hash << 3 with these. A view keeps the string that has its characters alive.
// A buffer is only seen through views, and has its capacity in place of the hash, or less than MAX_LENGTH of it.
enum { WIDE = 1, VIEW = 2, BUFFER = 4 };
#define IS_WIDE(s) (EXTRA(s) & WIDE)
typedef struct Owner { R string; } Owner;
#define OWNER(s) (((Owner*)((s) + 16))->string)
#define EMPTY ((P)IMAGE + 256 * 20)
// A long string may have no characters yet. DATA is for one that is known to be short, new or flattened. See ropes.h.
INLINE B is_rope(auto s) { return !((Sequence*)s)->data_word; }
RARE __attribute__((preserve_most)) void flatten_rope(P);
// Few strings are ropes, so a test takes a detour wherever one might have been.
OUTLINE void provoke_detour(void);
INLINE void flatten(auto s) {
  if (STRESSING) provoke_detour();
  if (UNLIKELY(is_rope(s))) flatten_rope((P)s);
  if (is_rope(s)) __builtin_unreachable();
}
// The same at the start of an operation, where nothing is half done. It may collect.
RARE __attribute__((preserve_most)) void flatten_rope_first(P);
INLINE void flatten_first(auto s) {
  if (UNLIKELY(is_rope(s))) flatten_rope_first((P)s);
  if (is_rope(s)) __builtin_unreachable();
}
RARE __attribute__((preserve_most)) void drop_parcel(P);
// One of many, between which the operation may collect.
// It may well come back to this one, which is spared another expansion. It still has to flatten it again: one that was thawed earlier may turn back into a rope.
INLINE void flatten_in_turn(P s) { if (UNLIKELY(is_rope(s))) flatten(s), drop_parcel(s), collect_between_items(); }
#define CHARS(s) (flatten(s), DATA(s))

INLINE B is_string(V v) { return V_is_ref(v) && TAG(v) == STRING_TAG; }
// All strings so far, and in parts all views, have been shorter than this, or than IMAGE. See "may_be_length".
static u32 reached_length;
RARE void forget_everything(void);
RARE void reach_length(u64 length) {
  if (length >= MAX_TEXT) die("out of memory: string too long");
  if (length < reached_length) return;
  if (reached_length = length < HEAP ? HEAP : MAX_TEXT; program.realm) forget_everything();
}
// Before there is a string of that length, or a buffer with room for one.
INLINE void note_length(u64 length) { if (UNLIKELY(length >= IMAGE)) reach_length(length); }
INLINE P str_padded(u64 length, u32 wide, u64 padding) {
  note_length(length);
  P s = alloc_packed_text(16 + ((length + padding) << wide));
  set_sequence(s, STRING_TAG, length, P_R(s + 16), wide);
  return s;
}
INLINE P str_new(u64 length, u32 wide) { return str_padded(length, wide, 0); }
// The engine counts the bytes of a string and of its header in 32 bits.
INLINE B str_fits(u64 length, u64 wide) { return length < TOO_LONG && 24 + (length << wide) <= UINT32_MAX && has_room(16 + (length << wide)); }
// Up to 16 Latin-1 characters move as one vector, whatever their number. Both the heap and the image end in padding.
typedef u16 WideChunk __attribute__((vector_size(16), aligned(1), may_alias));
typedef u8 HalfChunk __attribute__((vector_size(8), aligned(1), may_alias));
// Eight characters, of either width.
INLINE WideChunk units_at(P s, u64 n) { return IS_WIDE(s) ? *(WideChunk*)(DATA(s) + 2 * n) : __builtin_convertvector(*(HalfChunk*)(DATA(s) + n), WideChunk); }
INLINE u64 first_hit(auto hits) { return __builtin_ctzg(__builtin_bit_cast(unsigned __int128, hits), 128) >> 4; }
// HIT_BITS bits for each byte of a comparison that holds.
#if CPU(X86_64)
constexpr u64 HIT_BITS = 1;
INLINE u64 hits_of(auto bytes) { return (u32)_mm_movemask_epi8((__m128i)bytes); }
INLINE Chunk look_up(Chunk table, Chunk nibbles) { return (Chunk)_mm_shuffle_epi8((__m128i)table, (__m128i)nibbles); }
#else
constexpr u64 HIT_BITS = 4;
INLINE u64 hits_of(auto bytes) { return vget_lane_u64((uint64x1_t)vshrn_n_u16((uint16x8_t)bytes, 4), 0); }
INLINE Chunk look_up(Chunk table, Chunk nibbles) { return (Chunk)vqtbl1q_u8((uint8x16_t)table, (uint8x16_t)nibbles); }
#endif
INLINE u64 first_of(u64 hits) { return __builtin_ctzl(hits) / HIT_BITS; }
INLINE Chunk first_bytes(u64 count) { return CHUNK(state.mask + 16 - count); }
constexpr Chunk PLACES = { 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15 };
#include "vectors.h"

// Each byte moves up by so many places, around the end.
INLINE Chunk rotated(Chunk chunk, u64 count) {
  alignas(32) static constexpr Chunk twice[] = { PLACES, PLACES };
  return look_up(chunk, CHUNK((P)twice + 16 - count));
}
INLINE Chunk blended(Chunk first, u64 count, Chunk rest) { return (first & first_bytes(count)) | (rest & ~first_bytes(count)); }
// A string that was just made is read where it was written. A load across two stores has to wait for both to reach the cache.
INLINE Chunk followed_by(Chunk chunk, u64 count, P s) { return blended(chunk, count, rotated(CHUNK(DATA(s)), count)); }
INLINE P str_short(Chunk chunk, u64 length) {
  P s = new_cell(32, false);
  set_sequence(s, STRING_TAG, length, P_R(s + 16), 0);
  CHUNK(s + 16) = chunk;
  return s;
}
// Up to this length, concatenation copies.
constexpr u64 MAX_COPIED = 256;
// For a Latin-1 string that `copy_chunks` fills.
INLINE u32 roomy_bin(u64 length) { return bin_of((length + 47) & -16); }
INLINE P str_in(u32 bin, u64 length) {
  P s = FENCING ? alloc_text(cell_size(bin)) : take_cell(bin);
  set_sequence(s, STRING_TAG, length, P_R(s + 16), 0);
  return s;
}
INLINE i64 str_code(P s, u64 n) { return flatten(s), UNLIKELY(IS_WIDE(s)) ? ((u16*)DATA(s))[n] : ((u8*)DATA(s))[n]; }
INLINE void str_put(P s, u64 n, u32 code) {
  if (IS_WIDE(s)) ((u16*)DATA(s))[n] = code;
  else DATA(s)[n] = code;
}
INLINE P find_atom(P);
OUTLINE P str_wide_unit(u32 code) {
  P s = (P)WIDE_UNITS + 20 * code;
  if (UNLIKELY(!HEADER(s))) {
    set_sequence(s, IMMORTAL | STRING_TAG, 1, P_R(s + 16), WIDE);
    str_put(s, 0, code);
    point_data(s, find_atom(s) + 16);
  }
  return DATA(s) - 16;
}
INLINE P str_unit(u16 code) { return LIKELY(code < 256) ? (P)IMAGE + code * 20 : str_wide_unit(code); }
// The same if that needs no call, or else null.
INLINE P ready_unit(u16 code) {
  P wide = (P)WIDE_UNITS + 20 * code;
  return LIKELY(code < 256) ? (P)IMAGE + code * 20 : HEADER(wide) ? DATA(wide) - 16 : 0;
}
static P str_latin1(const char* text, u64 length) {
  P s = str_new(length, 0);
  copy_bytes(DATA(s), text, length);
  return s;
}
// Latin-1 if that will do.
static P str_narrowed(const void* data, u64 length) {
  u16 all = 0;
  for (u64 at = 0; at < length && all < 256; at += 256)
    for (u64 n = at, end = std::min(at + 256, length); n < end; n++) all |= UNTYPED(u16, (P)data + 2 * n);
  P s = str_new(length, all > 255);
  if (all > 255) memcpy(s + 16, data, 2 * length);
  else for (u64 n = 0; n < length; n++) s[16 + n] = UNTYPED(u16, (P)data + 2 * n);
  return s;
}
static P str_ascii(const char* text) { return str_latin1(text, strlen(text)); }
constexpr u64 HUGE_TEXT = 1 << 21, MIN_WITH_MARGIN = 1 << 16;
// Leaves a string to the collector. That is for whatever keeps one, or returns it in place of a new one, so that no proof has to know.
INLINE void unpile(P s) {
  if (UNLIKELY(HEADER(s) & IS_PILED)) HEADER(s) -= IS_PILED;
}
INLINE P unowned(P s) {
  if (UNLIKELY(HEADER(s) & IS_PILED)) unpile(s), unpile(EXTRA(s) & VIEW ? R_P(OWNER(s)) : s);
  return s;
}
INLINE P str_view(P owner, P data, u64 length, B is_owned = false) {
  P s = is_owned ? take_owned<VIEWS>(VIEW_SIZE) : (unpile(owner), new_cell(VIEW_SIZE, false));
  if (UNLIKELY(LEN(owner) >= HUGE_TEXT)) PAGE_OF(data)->starts_view = true;
  set_sequence(s, STRING_TAG | is_owned * IS_PILED, length, P_R(data), IS_WIDE(owner) | VIEW);
  OWNER(s) = P_R(owner);
  return s;
}
OUTLINE void copy_range(P to, u32 wide, P s, u64 from, u64 count);
INLINE void str_copy(P to, u64 at, P from) {
  if (LIKELY(IS_WIDE(to) == IS_WIDE(from) && !is_rope(from))) copy_bytes(DATA(to) + (at << IS_WIDE(to)), DATA(from), LEN(from) << IS_WIDE(to));
  else copy_range(DATA(to) + (at << IS_WIDE(to)), IS_WIDE(to), from, 0, LEN(from));
}
constexpr u32 MAX_OUTGROWN = 3;
INLINE B are_sums_kept(void);
INLINE u32 as_buffer(u64 capacity) { return std::min<u64>(capacity, MAX_LENGTH - 1) << 3 | BUFFER; }
// The least in which a text can grow to that length by whole chunks.
INLINE u64 size_of_buffer(u64 length, u64 wide) { return 16 + ((length + 16) << wide); }
// The length that such a text gets room for, given the usual one. See stops.h.
INLINE u64 length_at_stop(u64 length, u64 usual, u64 wide = 0) { return (next_stop(text_stops, size_of_buffer(length, wide), size_of_buffer(usual, wide)) - size_of_buffer(0, wide)) >> wide; }
// Whether the pages of a buffer have room for so many more characters, although its header cannot tell.
RARE B has_far_room(P buffer, u64 more, u64 length) {
  u64 end = (u64)DATA(buffer) + ((LEN(buffer) + more) << IS_WIDE(buffer)) + 16;
  return !FENCING && !PAGE_OF(buffer)->size && (u64)buffer >= HEAP && end <= (u64)buffer + PAGE_OF(buffer)->count * PAGE && (note_length(length), true);
}
// See common_text.h. Such a string has pages of its own.
INLINE B may_be_common(u64 length, B is_wide) { return UNLIKELY(length << is_wide > MAX_MEDIUM); }
INLINE Address first_own(void);
INLINE B can_be_common(P owner) { return may_be_common(LEN(owner), IS_WIDE(owner)) && (u64)owner >= first_own(); }
INLINE Page* pages_of_common(P owner) {
  if (CHECKING && (!can_be_common(owner) || PAGE_OF(owner)->size || PAGE_OF(owner)->count < 4)) die("a cell is taken for a common one, and cannot be");
  return PAGE_OF(owner);
}
constexpr u32 COMMON_CELL = 1, REPORTED_CELL = 2;
// Zero or one of those. While the engine has the cell, its pages are added to the second. Its third page has no other use for this.
#define SHARING(owner) (pages_of_common(owner)[2].next)
// What has been done with a common one. See common_ropes.h.
struct __attribute__((may_alias)) TextHistory {
  // Once its room has gone to a sum that did not last, so many of the latest sums stay ropes.
  u8 sums_above;
  // After a rope over it has been read, so many more are flattened before they cross. That doubles with each such read in a row.
  u8 flat_sums, reads;
  // Whether its small parts cross without a copy, and whether it has crossed as a piece of a rope.
  B shares_parts : 1, is_piece : 1;
};
static_assert(sizeof(TextHistory) <= sizeof(Page::next));
#define HISTORY(owner) (*(TextHistory*)&pages_of_common(owner)[3].next)
constexpr u64 MAX_SUMS_ABOVE = 128;
INLINE B is_common(P owner) { return can_be_common(owner) && SHARING(owner); }
// Where a sum goes. Its main operand is flat, and gives it "middle" characters.
struct Growth {
  P main;
  u64 before, middle, length, wide, after = length - before - middle;
  P buffer = EXTRA(main) & VIEW ? R_P(OWNER(main)) : main, data = 0;
  u64 offset = (DATA(main) - DATA(buffer)) >> IS_WIDE(buffer), front = (DATA(buffer) - buffer - 16) >> IS_WIDE(buffer);
  B growing = EXTRA(buffer) & BUFFER && (!before || !offset) && (!after || offset + middle == LEN(buffer));
  ALWAYS_INLINE B claims_room() {
    if (!growing || wide != IS_WIDE(buffer) || before > front) return false;
    u64 used = LEN(buffer) + before + after, capacity = (EXTRA(buffer) >> 3) + before;
    if (used > capacity && (LIKELY(used < MAX_LENGTH) || used >= TOO_LONG || !has_far_room(buffer, after, length))) return false;
    if (LEN(buffer) = used; before) shift_data(buffer, -(i64)(before << wide)), EXTRA(buffer) = as_buffer(capacity) | wide;
    return data = DATA(main) - (before << wide), true;
  }
  // Whether a new buffer is to have room. Several sums may be tried before one of them goes on, but not all of those in a loop should copy.
  ALWAYS_INLINE B outgrows() {
    if (growing && LEN(buffer) << IS_WIDE(buffer) >= MAX_SMALL && (growing = PAGE_OF(buffer)->outgrown < MAX_OUTGROWN)) PAGE_OF(buffer)->outgrown++;
    return growing;
  }
  ALWAYS_INLINE void move(auto make) {
    // Text that is wrapped twice seldom goes on growing. A huge one that grows by a sixth has paid for its copy.
    u64 room = !growing || (length > 32 * HUGE_TEXT && 6 * (before + after) >= middle) ? 0 : length >= TOO_LONG / 2 ? i64_max(TOO_LONG - 1 - length, 0) : before && !front && LEN(buffer) == EXTRA(buffer) >> 3 ? length / 8 : length;
    // Where such sums fill the heap, a short append only takes the next power of two, which wastes nothing of a page.
    if (room && UNLIKELY(are_sums_kept()) && length < MAX_SMALL && after < length / 32 && !before && !front) room = ((std::bit_ceil((length << wide) + 64) - 32) >> wide) - length;
    if (UNLIKELY(text_stops) && !before && !front) room = ((next_stop(text_stops, size_of_buffer(length, wide), ((length + room) << wide) + 16) - 16) >> wide) - length;
    // The collector cannot trim a cell that the engine has, so it only gets room for 16 such appends, and the rest of its last page.
    B stays_common = growing && is_common(buffer) && may_be_common(length, wide);
    if (stays_common && length < 32 * HUGE_TEXT) room = ((((((length + std::clamp(16 * (before + after), length / 16, length)) << wide) + 32) | (PAGE - 1)) - 31) >> wide) - length;
    if (UNLIKELY(length > HUGE_TEXT) && growing && length < TOO_LONG) room = lasting_room(length, wide, room);
    if (UNLIKELY(room > MAX_SMALL) && is_near_end((length + room) << wide)) room = affordable_room(length << wide, room << wide) >> wide;
    u8 sums_above = stays_common ? HISTORY(buffer).sums_above : 0;
    front = before || front ? room / 2 : 0, buffer = make(length + room, wide);
    if (stays_common) SHARING(buffer) = COMMON_CELL, HISTORY(buffer).sums_above = sums_above;
    shift_data(buffer, front << wide), EXTRA(buffer) |= as_buffer(length + room - front), LEN(buffer) = length, data = DATA(buffer);
  }
};
// A large heap that grows takes the time to share slices of two characters, and to make parsed data compact, as the engine does. See "Little memory" in DESIGN.md.
static B is_frugal;
#include "ropes.h"
// From 17 to 24 characters.
INLINE P str_of_two_chunks(P data, u64 length) {
  Chunk first = CHUNK(data);
  u64 rest = UNTYPED(u64, data + 16);
  P s = str_in(bin_of(40), length);
  return CHUNK(s + 16) = first, UNTYPED(u64, s + 32) = rest, s;
}
// A text may be taking memory without new pages. See "lasting_room".
NO_ROOT B has_lasting_room;
OUTLINE P shared_short_text(P data, u64 length);
INLINE u64 least_fresh_slice(void) { return 2 + is_frugal; }
OUTLINE P str_slice_any(P s, i64 from, i64 to) {
  from = i64_max(from, 0);
  i64 length = i64_min(to, LEN(s)) - from;
  if (length <= 1) return length == 1 ? str_unit(str_lone_code(s, from)) : EMPTY;
  if (length == LEN(s)) return unowned(s);
  if (P slice = UNLIKELY(is_rope(s)) ? slice_of_rope(s, from, length) ?: slice_for_lack_of_room(s, from, length) : 0) return slice;
  P data = CHARS(s) + (from << IS_WIDE(s));
  if (length <= 16 && !IS_WIDE(s)) return length < least_fresh_slice() ? shared_short_text(data, length) : str_short(CHUNK(data), length);
  if (length > 24) {
    P owner = EXTRA(s) & VIEW ? R_P(OWNER(s)) : s;
    return str_view(owner, data, length);
  }
  if (!IS_WIDE(s)) return str_of_two_chunks(data, length);
  // Each of these starts inside of the slice.
  auto units = [&](i64 n) __attribute__((always_inline)) { return (WideChunk)(CHUNK(data + 2 * i64_min(n, length)) & first_bytes(2 * std::clamp(length - n, 0l, 8l))); };
  WideChunk a = units(0), b = units(8), c = units(16);
  if (hits_of((a | b | c) > 255)) {
    P out = str_in(bin_of(32 + (2 * length - 1) / 16 * 16), length);
    return copy_chunks(out + 16, data, 2 * length), EXTRA(out) = WIDE, out;
  }
  auto narrow = [](WideChunk x, WideChunk y) { return __builtin_shufflevector((Chunk)x, (Chunk)y, 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30); };
  if (length <= 16) return str_short(narrow(a, b), length);
  Chunk both[] = { narrow(a, b), narrow(c, c) };
  return str_of_two_chunks((P)both, length);
}
INLINE B has_short_cell(void) { return has_cell(bin_of(32)); }
// A slice that needs no call, and so no collection. Otherwise null. The range is inside of the text, which is flat.
template<B wide> INLINE P ready_slice(P s, u64 from, u64 length) {
  P data = DATA(s) + (from << wide);
  if (length < (wide ? 2 : least_fresh_slice())) return !length ? EMPTY : length > 1 ? 0 : ready_unit(wide ? UNTYPED(u16, data) : (u8)*data);
  if (length == LEN(s)) return unowned(s);
  if (length > 24) return LIKELY(has_cell(bin_of(VIEW_SIZE))) ? str_view(EXTRA(s) & VIEW ? R_P(OWNER(s)) : s, data, length) : 0;
  if (length > 16) return !wide && LIKELY(has_cell(bin_of(40))) ? str_of_two_chunks(data, length) : 0;
  if (UNLIKELY(!has_short_cell())) return 0;
  if (!wide) return str_short(CHUNK(data), length);
  Chunk a = CHUNK(data), b = CHUNK(data + (length > 8 ? 16 : 0));
  if (hits_of((Chunk)(__builtin_shufflevector(a, b, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31) != 0) & first_bytes(length))) return 0;
  return str_short(__builtin_shufflevector(a, b, 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30), length);
}
INLINE P ready_slice(P s, u64 from, u64 length) { return UNLIKELY(IS_WIDE(s)) ? ready_slice<true>(s, from, length) : ready_slice<false>(s, from, length); }
static P str_slice(P s, i64 from, i64 to) {
  P slice = UNLIKELY((u64)to > LEN(s) || (u64)from > to || is_rope(s)) ? 0 : ready_slice(s, from, to - from);
  return LIKELY(slice) ? slice : str_slice_any(s, from, to);
}
// Where a view starts in the string that has its characters, modulo 2 ** 31. A sum goes by its longer operand. Otherwise -1.
static i64 str_offset(P s) {
  if (!(EXTRA(s) & VIEW)) return -1;
  u64 before = 0;
  while (is_sum(s))
    if (ROPE(s)->split >= LEN(s) / 2) s = R_P(ROPE(s)->left);
    else before += ROPE(s)->split, s = R_P(ROPE(s)->right);
  return is_rope(s) ? -1 : ((EXTRA(s) & VIEW ? (DATA(s) - DATA(R_P(OWNER(s)))) >> IS_WIDE(s) : 0) - before) & INT32_MAX;
}
INLINE P without_owner(P s);
// A slice that keeps little else alive, for where the engine makes a new string. A field often outlives its document.
static P str_excerpt(P s, u64 from, u64 to) {
  u64 length = to - from;
  if (HAS_PARTS && !from && to == LEN(s)) return without_owner(unowned(s));
  if (HAS_PARTS || length <= 24 || from > to || to > LEN(s)) return str_slice(s, from, to);
  flatten(s);
  P owner = EXTRA(s) & VIEW ? R_P(OWNER(s)) : s;
  if ((u64)owner < HEAP || LEN(owner) <= 2 * length + !is_frugal * MAX_COPIED) return str_slice(s, from, to);
  P piece = str_new(length, IS_WIDE(s));
  return copy_bytes(DATA(piece), DATA(s) + (from << IS_WIDE(s)), length << IS_WIDE(s)), piece;
}
// Returns where the copy ends, and writes up to a chunk past that.
INLINE P copy_wide(P to, P s) {
  u64 length = LEN(s);
#pragma nounroll
  for (u64 n = 0; n < length; n += 8) *(WideChunk*)(to + 2 * n) = units_at(s, n);
  return to + 2 * length;
}
// None of them is a rope.
INLINE void copy_wide_parts(P to, P* part, P* end) {
#pragma nounroll
  while (part < end) to = copy_wide(to, *part++);
}
INLINE void copy_parts(P to, P* part, P* end) {
#pragma nounroll
  for (; part < end; part++) {
    u64 length = LEN(*part);
    copy_chunks(to, CHARS(*part), length);
    to += length;
  }
}
OUTLINE B str_matches_any(P s, P part, i64 at);
// As in "if ((s + line).length < most) s += line", an earlier sum may have put the same characters behind the first part. Otherwise null.
OUTLINE P repeated_sum(u64 count, P* parts, u64 after, u32 wide) {
  // A sum of the others might write to this very buffer.
  P main = *parts, rest = count == 2 ? parts[1] : str_new(after, wide);
  for (u64 n = 1, to = 0; count > 2 && n < count; to += LEN(parts[n++])) str_copy(rest, to, parts[n]);
  P chars = CHARS(rest), buffer = R_P(OWNER(main));
  u64 end = ((DATA(main) - DATA(buffer)) >> IS_WIDE(buffer)) + LEN(main), same = std::min(after, LEN(buffer) - end);
  if (Sequence start { {}, same, P_R(chars), IS_WIDE(rest) }; !str_matches_any(buffer, (P)&start, end)) return 0;
  P sum = str_view(buffer, DATA(main), LEN(main) + same);
  return same == after ? sum : concat(2, std::array { sum, str_slice(rest, same, after) }.data());
}
INLINE P concat_short(u64 count, P* parts, u64 length) {
  Chunk chunk = CHUNK(DATA(*parts));
#pragma nounroll
  for (u64 n = 1, at = 0; n < count; n++) chunk = followed_by(chunk, at += LEN(parts[n - 1]), parts[n]);
  return str_short(chunk, length);
}
OUTLINE P concat_wide(u64 count, P* parts, u64 length) {
  P out = str_in(roomy_bin(2 * length), length);
  return copy_wide_parts(out + 16, parts, parts + count), EXTRA(out) = WIDE, out;
}
// Adding to a view at an edge of its buffer writes in place, which makes `s + x` and `x + s` amortized O(|x|).
OUTLINE P concat(u64 count, P* parts) {
  u64 length = 0, at = 0;
  u32 wide = 0;
#pragma nounroll
  for (u64 n = 0; n < count; n++) length += LEN(parts[n]), wide |= IS_WIDE(parts[n]);
  P out;
  if (length <= 16 && !wide) return concat_short(count, parts, length);
  if (length <= MAX_COPIED && !wide) return out = str_in(roomy_bin(length), length), copy_parts(out + 16, parts, parts + count), out;
  if (length < 96) return concat_wide(count, parts, length);
  u64 longest = 0, before = 0;
#pragma nounroll
  for (u64 n = 0, sum = 0; n < count; sum += LEN(parts[n++]))
    if (LEN(parts[n]) > LEN(parts[longest])) longest = n, before = sum;
  P main = parts[longest];
  B is_short = LEN(main) < (longest ? MAX_COPIED : 96);
  if (is_short && wide && length <= MAX_SMALL / 4) return concat_wide(count, parts, length);
  // A little is put around a string that has room for it.
  if (longest && !is_short && !wide && length - LEN(main) <= MAX_COPIED && EXTRA(main) & VIEW && !is_rope(main))
    if (Growth sum { main, before, LEN(main), length, 0 }; sum.claims_room()) {
      P to = sum.data;
#pragma nounroll
      for (u64 n = 0; n < count; n++)
        if (P start = std::exchange(to, to + LEN(parts[n])); n != longest) copy_bytes(start, DATA(parts[n]), to - start);
      return str_view(sum.buffer, sum.data, length);
    }
  if (is_short) {
    out = str_new(length, wide);
    for (u64 n = 0; n < count; at += LEN(parts[n++])) str_copy(out, at, parts[n]);
    return out;
  }
  if (UNLIKELY(count == 2 && parts[0] == parts[1]) && (out = doubled_as_rope(main))) return out;
  u64 after = length - before - LEN(main);
  if (is_rope(main) && (grows_in_pieces(main, length) || !is_ripe(main) || !gets_flat(main))) return rope_of(count, parts, longest);
  flatten(main);
  // A small piece is copied all the same, or it would keep the whole buffer.
  if (Growth sum { main, before, LEN(main), length, wide }; !longest && EXTRA(sum.buffer) & BUFFER && !sum.growing && after < LEN(main) / 4 && LEN(main) >= LEN(sum.buffer) / 2)
    if ((out = repeated_sum(count, parts, after, wide))) return out;
  Growth sum { main, before, LEN(main), length, wide };
  B fits = sum.claims_room();
  // A huge string that grows by half at once gains nothing from a buffer.
  if (!fits && (!sum.outgrows() || (length > (STRESSING ? 4 * MAX_SMALL : 2 * HUGE_TEXT) && 2 * length >= 3ul * LEN(main)) || grows_in_pieces(main, length)))
    if (suits_rope(length) && (suits_piece(main) || (LEN(main) > 8 * MAX_SMALL && is_often_copied(main)))) return rope_of(count, parts, longest);
  if (!fits && is_shared_operand(main, length, sum.growing)) return rope_of(count, parts, longest);
  // It may never be read.
  if (!fits && UNLIKELY(length > HUGE_TEXT) && suits_rope(length) && !finds_room((length + length / 32) << wide)) return rope_of(count, parts, longest);
  if (!fits) sum.move(str_new);
  at = (sum.data - DATA(sum.buffer)) >> wide;
  for (u64 n = 0; n < count; at += LEN(parts[n++]))
    if (!fits || n != longest) str_copy(sum.buffer, at, parts[n]);
  return str_view(sum.buffer, sum.data, length);
}
constexpr u64 ANY_WIDE = 1ul << 56;
// More than any length if one of them is wide.
INLINE u64 narrow_length(u64 count, P* parts) {
  u64 length = 0, extras = 0;
#pragma clang loop unroll(disable) vectorize(disable)
  for (u64 n = 0; n < count; n++) length += LEN(parts[n]), extras |= EXTRA(parts[n]);
  return length | (extras & WIDE) * ANY_WIDE;
}
// A shelved rope has its buffer but no address, so it never does.
static_assert(2 * MAX_LENGTH < HEAP);
INLINE B ends_buffer(P s, P buffer, u32 wide) { return R_P(((Sequence*)s)->data()) + (LEN(s) << wide) == DATA(buffer) + (LEN(buffer) << wide); }
// A string that is added to over and over is a view of a buffer with room. Each step makes a new view, so nothing has to own the old one.
INLINE B can_grow(P s, u64 more, u32 wide = 0) {
  P buffer = (EXTRA(s) & 7) == (VIEW | wide) ? R_P(OWNER(s)) : EMPTY;
  return EXTRA(buffer) & BUFFER && LEN(buffer) + more + 16 <= EXTRA(buffer) >> 3 && ends_buffer(s, buffer, wide);
}
// A small piece of a buffer would take the room of the string that grows there, and keep all of it.
INLINE B can_grow_wide(P s, u64 more) { return LEN(s) > MAX_COPIED && can_grow(s, more, WIDE) && LEN(s) >= LEN(R_P(OWNER(s))) / 2; }
INLINE P grown_wide(P s, u64 more, P* part, P* end) {
  P buffer = R_P(OWNER(s));
  return LEN(buffer) += more, copy_wide_parts(DATA(s) + 2 * LEN(s), part, end), str_view(buffer, DATA(s), LEN(s) + more);
}
INLINE P grown(P s, u64 more, P* part, P* end) {
  P buffer = R_P(OWNER(s));
  return LEN(buffer) += more, copy_parts(DATA(s) + LEN(s), part, end), str_view(buffer, DATA(s), LEN(s) + more);
}
INLINE P concat_quickly(u64 count, P* parts, u64 length) {
  if (u64 more = length - LEN(*parts); UNLIKELY(length > MAX_COPIED))
    return more <= MAX_COPIED && can_grow(*parts, more) ? grown(*parts, more, parts + 1, parts + count) : concat(count, parts);
  if (length <= 16) return concat_short(count, parts, length);
  P out = str_in(roomy_bin(length), length);
  return copy_parts(out + 16, parts, parts + count), out;
}
OUTLINE P str_concat(u64 count, P* parts) { return concat_quickly(count, parts, narrow_length(count, parts)); }
OUTLINE P str_add_any(P a, P b) {
  if (u64 length = LEN(a) + LEN(b); length < 96 && IS_WIDE(a) | IS_WIDE(b)) {
    P out = str_in(roomy_bin(2 * length), length);
    return copy_wide(copy_wide(out + 16, a), b), EXTRA(out) = WIDE, out;
  }
  if (LEN(a) > MAX_COPIED && LEN(b) <= MAX_COPIED && !IS_WIDE(b) && can_grow(a, LEN(b))) return grown(a, LEN(b), &b, &b + 1);
  if (LEN(b) - 1u < MAX_COPIED && can_grow_wide(a, LEN(b))) return grown_wide(a, LEN(b), &b, &b + 1);
  if (LEN(a) - 1u < MAX_COPIED && LEN(b) > MAX_COPIED && !(IS_WIDE(a) | IS_WIDE(b)) && !is_rope(b))
    if (Growth sum { b, LEN(a), LEN(b), LEN(a) + LEN(b), 0 }; sum.claims_room()) return copy_bytes(sum.data, DATA(a), LEN(a)), str_view(sum.buffer, sum.data, sum.length);
  P parts[] = { a, b };
  if (LEN(a) && LEN(b)) return concat(2, parts);
  return unowned(LEN(a) ? a : b);
}
static P str_add(P a, P b) {
  u64 left = LEN(a), right = LEN(b), length = left + right;
  if (!left || !right) return unowned(left ? a : b);
  if (UNLIKELY(IS_WIDE(a) | IS_WIDE(b) || length > MAX_COPIED)) return str_add_any(a, b);
  if (length <= 16) return LIKELY(has_short_cell()) ? str_short(followed_by(CHUNK(DATA(a)), left, b), length) : str_add_any(a, b);
  u32 bin = state.bins[(length + 47) / 16 * 4];
  if (UNLIKELY(!has_cell(bin))) return str_add_any(a, b);
  P out = str_in(bin, length);
  copy_chunks(out + 16, DATA(a), left);
  copy_chunks(out + 16 + left, DATA(b), right);
  return out;
}
constexpr u64 MIN_GROWING = 48;
OUTLINE P str_concat_onto(u64 count, P* parts) {
  u64 length = narrow_length(count, parts);
  P first = parts[0];
  if (u64 more = length - LEN(first); can_grow(first, more)) return grown(first, more, parts + 1, parts + count);
  if (u64 more = length - ANY_WIDE - LEN(first); more <= MAX_COPIED && can_grow_wide(first, more)) return grown_wide(first, more, parts + 1, parts + count);
  if (length > MAX_COPIED || LEN(first) < MIN_GROWING) return str_concat(count, parts);
  u64 most = length_at_stop(length, 3 * length);
  P buffer = str_in(roomy_bin(most), length);
  EXTRA(buffer) = (most + 16) << 3 | BUFFER;
  return copy_parts(buffer + 16, parts, parts + count), str_view(buffer, buffer + 16, length);
}
OUTLINE P str_append_any(P a, P b) { return LEN(b) ? str_concat_onto(2, std::array { a, b }.data()) : unowned(a); }
static P str_append(P a, P b) {
  u64 left = LEN(a), right = LEN(b);
  if (left < MIN_GROWING) return str_add(a, b);
  if (UNLIKELY(IS_WIDE(b) || !can_grow(a, right) || !has_cell(bin_of(VIEW_SIZE)))) return str_append_any(a, b);
  P buffer = R_P(OWNER(a)), data = DATA(a), view = str_view(buffer, data, left + right);
  return LEN(buffer) += right, copy_chunks(data + left, CHARS(b), right), view;
}
// Nothing but the caller has "own", and it does not need the first operand any more. See src/builders.ts.
INLINE B grows_own(P s, u64 more) {
  if (LIKELY(!(EXTRA(s) & (VIEW | WIDE))) ? LEN(s) + more + 32 > room_of_cell((P)s) : !can_grow(s, more) || (LEN(R_P(OWNER(s))) += more, false)) return false;
  return LEN(s) += more, EXTRA(s) &= 7, true;
}
INLINE B grows_own_wide(P s, u64 more) {
  if ((EXTRA(s) & 7) == WIDE ? 2 * (LEN(s) + more) + 32 > room_of_cell(s) : !can_grow(s, more, WIDE) || (LEN(R_P(OWNER(s))) += more, false)) return false;
  return LEN(s) += more, EXTRA(s) &= 7, true;
}
OUTLINE P extend_wide(u64 count, P* parts, u64 length) {
  P out = *parts;
  u64 left = LEN(out);
  if (length - left <= MAX_COPIED && grows_own_wide(out, length - left)) return copy_wide_parts(DATA(out) + 2 * left, parts + 1, parts + count), out;
  if (length > MAX_COPIED || length - left > 8) return str_concat_onto(count, parts);
  // It may be kept, so it only gets a quarter more.
  out = str_in(roomy_bin(2 * length + length / 2), length), EXTRA(out) = WIDE;
  return copy_wide_parts(out + 16, parts, parts + count), out;
}
// Nothing else has the result.
OUTLINE P str_extend_all(u64 count, P* parts, P own) {
  u64 length = narrow_length(count, parts), left = LEN(parts[0]);
  if (UNLIKELY(length >= ANY_WIDE) && parts[0] == own) return extend_wide(count, parts, length - ANY_WIDE);
  if (parts[0] == own && grows_own(own, length - left)) return copy_parts(DATA(own) + left, parts + 1, parts + count), own;
  if (UNLIKELY(length > MAX_COPIED || (parts[0] != own && EXTRA(parts[0]) & VIEW))) return str_concat_onto(count, parts);
  P out = str_in(roomy_bin(parts[0] == own ? length_at_stop(length, 2 * length + 32) : length + 16), length);
  return copy_parts(out + 16, parts, parts + count), out;
}
OUTLINE P str_extend_any(P a, P b, P own) {
  P buffer = (EXTRA(a) & 7) == (VIEW | WIDE) ? R_P(OWNER(a)) : EMPTY;
  u64 more = LEN(b), used = LEN(buffer), left = LEN(a);
  if (LIKELY(more <= MAX_COPIED) && grows_own_wide(a, more)) return copy_wide(DATA(a) + 2 * left, b), a;
  if ((EXTRA(buffer) & 7) == (BUFFER | WIDE) && used + more <= EXTRA(buffer) >> 3 && DATA(a) + 2ul * LEN(a) == DATA(buffer) + 2 * used)
    return LEN(buffer) += more, str_copy(buffer, used, b), LEN(a) += more, EXTRA(a) &= 7, a;
  return more ? str_extend_all(2, std::array { a, b }.data(), own) : a;
}
// The same, unless it is one of the operands.
static P str_extend(P a, P b, P own) {
  if (a != own) return str_append(a, b);
  u64 left = LEN(a), right = LEN(b);
  if (right == 1 && !(IS_WIDE(b) | EXTRA(a)) && LIKELY(left + 17 <= room_of_cell(a))) return DATA(a)[left] = *DATA(b), LEN(a) = left + 1, a;
  return LIKELY(!IS_WIDE(b) && !is_rope(b) && grows_own(a, right)) ? (copy_chunks(DATA(a) + left, DATA(b), right), a) : str_extend_any(a, b, own);
}

[[clang::preserve_most]] RARE B lacks_room_to_compare(P s, P part) {
  auto is_plain = [](P s) { return !is_rope(s) || is_sum(s) || is_repeat(s); };
  auto stays = [](P s) { return is_rope(s) && !flattens_in_place(s); };
  return is_plain(s) && is_plain(part) && cannot_get_pages_for(is_rope(s) * size_when_flat(s) + is_rope(part) * size_when_flat(part) + ROOM_FOR_ERROR) && (stays(s) || stays(part));
}
RARE B matches_in_pieces(P s, P part, u64 at) {
  constexpr u64 STEP = 1024;
  alignas(16) char ours[2 * STEP + 32], theirs[2 * STEP + 32];
  u32 wide = IS_WIDE(s) | IS_WIDE(part);
  for (u64 n = 0, count; (count = std::min(STEP, LEN(part) - n)); n += count)
    if (copy_range(ours, wide, s, at + n, count), copy_range(theirs, wide, part, n, count); memcmp(ours, theirs, count << wide)) return false;
  return true;
}
OUTLINE B str_matches_any(P s, P part, i64 at) {
  // Compressed strings have their hashes.
  if (UNLIKELY(is_rope(part)) && LEN(s) == LEN(part) && EXTRA(s) >> 3 && EXTRA(part) >> 3 && (EXTRA(s) ^ EXTRA(part)) >> 3) return false;
  if (at < 0 || at + LEN(part) > LEN(s)) return false;
  Sequence window { {}, LEN(part), P_R(DESK.window), IS_WIDE(s) };
  if (UNLIKELY(is_rope(s)) && fills_window(s, at, LEN(part))) s = (P)&window, at = 0;
  if (UNLIKELY(stays_shelved(s) || stays_shelved(part))) return matches_on_shelf(s, part, at);
  if (UNLIKELY(is_rope(s) || is_rope(part)) && (lacks_room_to_compare(s, part) || (STRESSING && stress.seed && !is_rope(part) && (is_sum(s) || is_repeat(s)) && !stress.below(4)))) return matches_in_pieces(s, part, at);
  flatten(s), flatten(part);
  if (IS_WIDE(s) == IS_WIDE(part)) return same_bytes(DATA(s) + (at << IS_WIDE(s)), DATA(part), LEN(part) << IS_WIDE(s));
  for (u64 n = 0; n < LEN(part); n += 8)
    if (u64 hits = hits_of(units_at(s, at + n) != units_at(part, n))) return n + first_of(hits) / 2 >= LEN(part);
  return true;
}
// The part ends inside of the text. A short one needs no frame.
OUTLINE B str_matches_inside(P s, P part, u64 at) {
  if (LEN(part) > 32 || is_rope(s)) return str_matches_any(s, part, at);
#pragma nounroll
  for (u64 n = 0; n < LEN(part); n += 8)
    if (u64 hits = hits_of(units_at(s, at + n) != units_at(part, n))) return n + first_of(hits) / 2 >= LEN(part);
  return true;
}
INLINE B str_matches(P s, P part, i64 at) {
  u64 length = LEN(part);
  if (at < 0 || at + length > LEN(s)) return false;
  if (UNLIKELY(length > 16 || IS_WIDE(s) | IS_WIDE(part) || is_rope(s))) return str_matches_inside(s, part, at);
  return !hits_of((Chunk)(CHUNK(DATA(s) + at) != CHUNK(DATA(part))) & first_bytes(length));
}
constexpr u64 MAX_SHORT_TEXT = 192;
static_assert(MAX_SHORT_TEXT <= MAX_COPIED, "it could be a rope");
// Makes no call. False also for equal strings of more bytes than that, or of two widths.
INLINE B is_same_short_text(P a, P b) {
  u64 bytes = (u64)LEN(a) << IS_WIDE(a), head = std::min(bytes, 16ul);
  if (LEN(a) != LEN(b) || bytes > MAX_SHORT_TEXT || IS_WIDE(a) != IS_WIDE(b)) return false;
  auto differences = [=](u64 at) __attribute__((always_inline)) { return (Chunk)(CHUNK(DATA(a) + at) != CHUNK(DATA(b) + at)); };
  Chunk found = differences(0) | differences(bytes - head);
#pragma nounroll
  for (u64 at = 16; at + 16 < bytes; at += 16) found |= differences(at);
  return !hits_of(found & first_bytes(head));
}
INLINE B str_equals(P a, P b) { return a == b || (LEN(a) == LEN(b) && ((u64)a | (u64)b) >= HEAP && str_matches(a, b, 0)); }
OUTLINE i64 str_compare_any(P a, P b) {
  flatten(a), flatten(b);
  u64 n = 0, length = i64_min(LEN(a), LEN(b));
  for (; n < length && !(IS_WIDE(a) | IS_WIDE(b)); n += 8)
    if (u64 differs = UNTYPED(u64, DATA(a) + n) ^ UNTYPED(u64, DATA(b) + n)) {
      n += __builtin_ctzl(differs) >> 3;
      break;
    }
  if (IS_WIDE(a) | IS_WIDE(b)) while (n + 8 <= length && !hits_of(units_at(a, n) != units_at(b, n))) n += 8;
  for (; n < length; n++)
    if (str_code(a, n) != str_code(b, n)) return str_code(a, n) - str_code(b, n);
  return (i64)LEN(a) - LEN(b);
}
static i64 str_compare(P a, P b) {
  if (UNLIKELY(IS_WIDE(a) | IS_WIDE(b) || is_rope(a) || is_rope(b))) return str_compare_any(a, b);
  const u8 *x = (u8*)DATA(a), *y = (u8*)DATA(b);
#pragma nounroll
  for (u64 n = 0, length = std::min(LEN(a), LEN(b)); n < length; n += 16)
    if (u64 hits = hits_of(CHUNK(x + n) != CHUNK(y + n)); hits && (n += first_of(hits)) < length) return x[n] - y[n];
  return (i64)LEN(a) - LEN(b);
}
OUTLINE i64 str_find_wide(P s, P part, i64 from) {
  u16 units[64 + 8];
  if (!IS_WIDE(part)) copy_wide((P)units, part);
  i64 found = highway_memmem16((u16*)DATA(s) + from, LEN(s) - from, IS_WIDE(part) ? (u16*)DATA(part) : units, LEN(part));
  return found < 0 ? -1 : from + found;
}
// How many characters a search may compare in vain. Samples of a long part rule most places out for less. Both are flat.
INLINE i64 patience_for(P part) { return (1 << 16) + 64l * LEN(part); }
INLINE B matches_within(P s, P part, i64 at, i64& patience) {
  u64 length = LEN(part);
  auto differs = [&](u64 n) __attribute__((always_inline)) { return str_code(s, at + n) ^ str_code(part, n); };
  if (length > 64 && at >= 0 && at + length <= LEN(s) && differs(length / 4) | differs(length / 2) | differs(length - 2)) return patience -= 16, false;
  return patience -= length, str_matches(s, part, at);
}
// In linear time, where a long part has almost matched over and over.
RARE i64 str_find_between(P s, P part, u64 from, u64 to, B is_last) {
  std::vector<u16> units(IS_WIDE(s) == IS_WIDE(part) ? 0 : LEN(part));
  u8* bytes = units.size() ? (u8*)units.data() : (u8*)DATA(part);
  for (u64 n = 0; n < units.size(); n++)
    if (u16 code = str_code(part, n); IS_WIDE(s)) units[n] = code;
    else if (bytes[n] = code; code > 255) return -1;
  P start = DATA(s) + (from << IS_WIDE(s)), hit = IS_WIDE(s) || is_last ? 0 : (P)memmem(start, to - from, bytes, LEN(part));
  i64 found = IS_WIDE(s) ? (is_last ? highway_memrmem16 : highway_memmem16)((u16*)start, to - from, (u16*)bytes, LEN(part))
    : is_last ? highway_memrmem((u8*)start, to - from, bytes, LEN(part)) : hit ? hit - start : -1;
  return found < 0 ? -1 : from + found;
}
// A search cannot collect. So it leaves a sum as it is if a copy would have to wait for that, or if it is huge and may not be read again.
[[clang::preserve_most]] RARE B is_searched_in_pieces(P s, P part) {
  u64 bytes = size_when_flat(s);
  if (!is_sum(s) || LEN(part) - 1u >= MAX_COPIED / 2) return false;
  if (STRESSING && stress.seed && !stress.below(4)) return true;
  if (!is_shallow(s, 5)) return cannot_get_pages_for(bytes + ROOM_FOR_ERROR) && !flattens_in_place(s);
  if (flattens_in_place(s)) return false;
  return (LEN(s) > HUGE_TEXT && is_seldom_read(s, LEN(s))) || lacks_pages_for(bytes + ROOM_FOR_ERROR) || is_collection_urgent(bytes);
}
// Of a match that lies between these two positions.
RARE i64 find_in_pieces(P s, P part, i64 from, i64 to, B is_last) {
  // A seam has the matches that cross from the left piece into the right one.
  struct Stretch { P piece; i64 start, from, to; B is_seam; };
  WTF::Vector<Stretch, 12> rest;
  auto add = [&](Stretch s) { if (s.to - s.from >= LEN(part)) rest.append(s); };
  for (add({ s, 0, from, to }); rest.size();) {
    auto [piece, start, from, to, is_seam] = rest.takeLast();
    if (is_sum(piece) && !is_seam) {
      i64 split = start + ROPE(piece)->split, reach = LEN(part) - 1;
      Stretch sides[] = { { R_P(ROPE(piece)->left), start, from, i64_min(to, split) }, { R_P(ROPE(piece)->right), split, i64_max(from, split), to } };
      add(sides[!is_last]), add({ piece, start, i64_max(from, split - reach), i64_min(to, split + reach), true }), add(sides[is_last]);
      continue;
    }
    // A repetition stays unwritten. Its nearest match starts within one unit, which goes through the window bit by bit.
    if (is_rope(piece) && is_repeat(piece)) {
      i64 reach = LEN(part) - 1, length = i64_min(to - from, ROPE(piece)->split + reach), step = i64_min(length, MAX_COPIED);
      if (is_seam = true; is_last) add({ piece, start, to - length, to - step + reach }), from = to - step;
      else add({ piece, start, from + step - reach, from + length }), to = from + step;
    }
    Sequence seam { {}, to - from, P_R(DESK.window), IS_WIDE(piece) };
    if (is_seam) copy_range(DESK.window, IS_WIDE(piece), piece, from - start, to - from), piece = (P)&seam, start = from;
    if (i64 at = (flatten(piece), str_find_between(piece, part, from - start, to - start, is_last)); at >= 0) return start + at;
  }
  return -1;
}
OUTLINE i64 str_find_any(P s, P part, i64 from);
// Only looks into the left piece of a rope, if that is flat. Without a match, "from" moves to where the search has to go on.
INLINE i64 find_in_left(P s, P part, i64& from) {
  P left = R_P(ROPE(s)->left);
  if (is_rope(left) || from >= ROPE(s)->split || !is_seldom_read(s, 1)) return -1;
  i64 at = str_find_any(left, part, from);
  return at >= 0 && at + LEN(part) <= ROPE(s)->split ? at : (from = i64_max(from, (i64)ROPE(s)->split - LEN(part)), -1);
}
OUTLINE i64 str_find_any(P s, P part, i64 from) {
  from = i64_min(i64_max(from, 0), LEN(s));
  if (!LEN(part)) return from;
  if (UNLIKELY(is_rope(s)) && is_compressed(s) && LEN(part) <= MAX_COPIED && is_seldom_read(s, LEN(s) - from)) return find_in_cold(s, part, from);
  if (UNLIKELY(is_rope(s)) && is_draft(s) && LEN(s) - from <= LEN(s) / 4 && is_seldom_read(s, LEN(s) - from)) {
    P rest = long_string(LEN(s) - from, IS_WIDE(s));
    i64 at = (copy_draft(DATA(rest), IS_WIDE(s), s, from, LEN(rest)), str_find_any(rest, part, 0));
    return dealloc(rest), at < 0 ? at : from + at;
  }
  if (i64 at = UNLIKELY(is_rope(s)) && (is_sum(s) || has_long_unit(s)) ? find_in_left(s, part, from) : -1; at >= 0) return at;
  if (UNLIKELY(is_rope(s)) && is_searched_in_pieces(s, part)) return find_in_pieces(s, part, from, LEN(s), false);
  flatten(s), flatten(part);
  if (!IS_WIDE(s) && !IS_WIDE(part)) {
    for (u64 last = LEN(part) - 1, misses = 0, far = is_bulk(LEN(s) - from - 64) ? from + 64 : UINT32_MAX; last && misses < 64 && from < far;) {
      u64 hits = hits_of((CHUNK(DATA(s) + from) == (u8)*DATA(part)) & (CHUNK(DATA(s) + i64_min(from + last, LEN(s))) == (u8)DATA(part)[last]));
      if ((from += hits ? first_of(hits) : 16) + last >= LEN(s)) return -1;
      if (hits && (misses++, str_matches(s, part, from++))) return from - 1;
    }
    P found = LEN(part) == 1 ? (P)memchr(DATA(s) + from, *DATA(part), LEN(s) - from) : (P)memmem(DATA(s) + from, LEN(s) - from, DATA(part), LEN(part));
    return found ? found - DATA(s) : -1;
  }
  if (!IS_WIDE(s) && str_code(part, 0) > 255) return -1;
  if (IS_WIDE(s) && (IS_WIDE(part) || LEN(part) <= 64) && is_bulk(LEN(s) - from)) {
    for (i64 near = from + 64; from < near; from += 8)
      if (u64 hits = hits_of(units_at(s, from) == (u16)str_code(part, 0))) return str_matches(s, part, from += first_of(hits) / 2) ? from : str_find_wide(s, part, from);
    return str_find_wide(s, part, from);
  }
  if (LEN(s) - from <= 128) {
    for (u16 first = str_code(part, 0), last = str_code(part, LEN(part) - 1); from + LEN(part) <= LEN(s);) {
      u64 hits = hits_of((units_at(s, from) == first) & (units_at(s, from + LEN(part) - 1) == last));
      if (!hits) from += 8;
      else if (from += first_of(hits) / 2; str_matches(s, part, from++)) return from - 1;
    }
    return -1;
  }
  i64 patience = patience_for(part);
  for (u16 first = str_code(part, 0), last = str_code(part, LEN(part) - 1); from + LEN(part) <= LEN(s);) {
    if (UNLIKELY(patience < 0)) return str_find_between(s, part, from, LEN(s), false);
    auto hits = [&](i64 at) __attribute__((always_inline)) { return (units_at(s, at) == first) & (units_at(s, at + LEN(part) - 1) == last); };
    while (from + 32 + LEN(part) <= LEN(s) && !__builtin_bit_cast(unsigned __int128, hits(from) | hits(from + 8) | hits(from + 16) | hits(from + 24))) from += 32;
    u64 skipped = first_hit(hits(from));
    if (from += skipped; skipped < 8 && matches_within(s, part, from++, patience)) return from - 1;
  }
  return -1;
}
INLINE i64 str_find(P s, P part, i64 from) {
  if (LEN(part) != 1 || UNLIKELY(from < 0 || IS_WIDE(s) | IS_WIDE(part) || is_rope(s))) return str_find_any(s, part, from);
  // A call of libc costs more than a short search.
#pragma nounroll
  for (i64 end = i64_min(LEN(s), from + 128); from < end; from += 16)
    if (u64 hits = hits_of(CHUNK(DATA(s) + from) == (u8)*DATA(part))) return (from += first_of(hits)) < LEN(s) ? from : -1;
  return LIKELY(from >= LEN(s)) ? -1 : str_find_any(s, part, from);
}
OUTLINE i64 str_find_last_any(P s, P part, i64 at) {
  if (UNLIKELY(is_rope(s)) && is_searched_in_pieces(s, part)) return find_in_pieces(s, part, 0, i64_min(at, (i64)LEN(s) - LEN(part)) + LEN(part), true);
  flatten(s), flatten(part);
  at = i64_min(at, (i64)LEN(s) - LEN(part));
  for (i64 far = at - 256, patience = patience_for(part); at >= 0 && LEN(part);) {
    if (UNLIKELY(patience < 0)) return str_find_between(s, part, 0, at + LEN(part), true);
    if (!IS_WIDE(s)) {
      if (UNLIKELY(at < far) && !IS_WIDE(part) && is_bulk(at)) return highway_memrmem((u8*)DATA(s), at + LEN(part), (u8*)DATA(part), LEN(part));
      u64 hits = hits_of(CHUNK(DATA(s) + at - 15) == (u8)*DATA(part));
      if (at -= hits ? 15 - (63 - __builtin_clzl(hits)) / HIT_BITS : 16; !hits) continue;
    } else if (u16 first = str_code(part, 0); at >= 8 && ((u16*)DATA(s))[at] != first) {
      u16 last = str_code(part, LEN(part) - 1);
      u64 hits = 0;
      for (P end = DATA(s) + 2 * (LEN(part) - 8l); at >= 8; at -= 8)
        if (auto starts = units_at(s, at - 7) == first; hits_of(starts) && (hits = hits_of(starts & (*(WideChunk*)(end + 2 * at) == last)))) break;
      if (hits && (at -= 7 - (63 - __builtin_clzl(hits)) / HIT_BITS / 2, LEN(part) <= 2)) break;
    }
    if (at >= 0 && str_code(s, at) == str_code(part, 0) && matches_within(s, part, at, patience)) break;
    at--;
  }
  return i64_max(at, -1);
}
static i64 str_find_last(P s, P part, i64 at) {
  if (LEN(part) - 1u >= 16 || IS_WIDE(s) | IS_WIDE(part) || is_rope(s)) return str_find_last_any(s, part, at);
  at = i64_min(at, (i64)LEN(s) - LEN(part));
  for (i64 far = i64_max(at - 256, 0); at >= far;) {
    u64 hits = hits_of(CHUNK(DATA(s) + at - 15) == (u8)*DATA(part));
    if (!hits) at -= 16;
    else if ((at -= 15 - (63 - __builtin_clzl(hits)) / HIT_BITS) < 0) break;
    else if (!hits_of((Chunk)(CHUNK(DATA(s) + at) != CHUNK(DATA(part))) & first_bytes(LEN(part)))) return at;
    else at--;
  }
  return at < 0 ? -1 : is_bulk(at) ? highway_memrmem((u8*)DATA(s), at + LEN(part), (u8*)DATA(part), LEN(part)) : str_find_last_any(s, part, at);
}
#include "repeats.h"
// From `from` up to the next separator, or to the end.
OUTLINE P str_piece_any(P s, P separator, i64 from) {
  i64 to = str_find(s, separator, from);
  return str_slice(s, from, to < 0 ? LEN(s) : to);
}
static P str_piece(P s, P separator, u64 from) {
  if (UNLIKELY(LEN(separator) != 1 || from > LEN(s) || IS_WIDE(s) | IS_WIDE(separator) || is_rope(s))) return str_piece_any(s, separator, from);
  Chunk chunk = CHUNK(DATA(s) + from);
  u64 hits = hits_of(chunk == (u8)*DATA(separator)), length = i64_min(hits ? first_of(hits) : 17, LEN(s) - from);
  if (length < least_fresh_slice()) return length > 1 ? shared_short_text(DATA(s) + from, length) : length ? str_unit(chunk[0]) : EMPTY;
  return LIKELY(length <= 16 && has_short_cell()) ? str_short(chunk, length) : str_piece_any(s, separator, from);
}
// How often one character occurs, or 0 if that is not quick to tell.
PURE i64 str_count(P s, P part) {
  u64 count = 0;
  if (LEN(part) != 1 || IS_WIDE(part) || is_rope(s) || (IS_WIDE(s) && LEN(s) > MAX_COPIED)) return 0;
  u64 size = LEN(s) << IS_WIDE(s), at = 0;
  auto add_up = [&](auto hits) __attribute__((always_inline)) {
#pragma nounroll
    for (; at + 16 < size; at += 16) count += __builtin_popcountl(hits_of(hits()));
    return (count + __builtin_popcountl(hits_of((Chunk)hits() & first_bytes(size - at)))) / HIT_BITS;
  };
  u8 c = *DATA(part);
  return UNLIKELY(IS_WIDE(s)) ? add_up([&] { return *(WideChunk*)(DATA(s) + at) == (u16)c; }) / 2 : add_up([&] { return CHUNK(DATA(s) + at) == c; });
}
template<typename Unit, typename Element> OUTLINE i64 split_at(P out, P s, u8 separator) {
  const Unit* units = (Unit*)DATA(s);
  u64 from = 0, length = LEN(s), count = LEN(out), room = EXTRA(out) >> 2;
  for (u64 at = 0;; at += 16 / sizeof(Unit)) {
    constexpr u64 BITS = HIT_BITS * sizeof(Unit);
    u64 hits = (sizeof(Unit) == 1 ? hits_of(CHUNK(units + at) == separator) : hits_of(*(WideChunk*)(units + at) == (u16)separator)) & ~0ul / ((1 << BITS) - 1);
    if (length - at < 16 / sizeof(Unit)) hits |= 1ul << (length - at) * BITS;
    for (; hits; hits &= hits - 1) {
      if (UNLIKELY(count >= room)) return from;
      u64 to = at + __builtin_ctzl(hits) / BITS;
      P piece = sizeof(Unit) == 1 && to - from >= least_fresh_slice() && to - from <= 16 && LIKELY(has_short_cell()) ? str_short(CHUNK(units + from), to - from) : str_slice(s, from, to), place = DATA(out) + sizeof(Element) * count;
      UNTYPED(Element, place) = (u64)piece, note_store(place), LEN(out) = ++count;
      if ((from = to + 1) > length) return keep(P_V(s)), from;
    }
  }
}
// Adds as many pieces as a list has room for, whose elements have that size. Returns where the next one starts.
static i64 str_split(P out, P s, P separator, u64 size) {
  if (LEN(separator) != 1 || IS_WIDE(separator) || is_rope(s)) return 0;
  // A search finds the end of a long piece sooner.
  if (LEN(s) > MAX_COPIED && (IS_WIDE(s) || LEN(s) / 128 > EXTRA(out) >> 2)) return 0;
  u8 c = *DATA(separator);
  if (UNLIKELY(IS_WIDE(s))) return size == 4 ? split_at<u16, R>(out, s, c) : split_at<u16, V>(out, s, c);
  return size == 4 ? split_at<u8, R>(out, s, c) : split_at<u8, V>(out, s, c);
}

// Where the next character is that a JSON string has to escape.
INLINE i64 str_plain_end(P s, u64 at) {
  flatten(s);
  for (; at < LEN(s) && !IS_WIDE(s); at += 16) {
    Chunk c = CHUNK(DATA(s) + at);
    if (u64 found = hits_of((c < 32) | (c == '"') | (c == '\\'))) return i64_min(at + first_of(found), LEN(s));
  }
  for (; at < LEN(s); at += 8) {
    WideChunk c = units_at(s, at);
    if (u64 found = hits_of((c < 32) | (c == '"') | (c == '\\'))) return i64_min(at + first_of(found) / 2, LEN(s));
  }
  return i64_min(at, LEN(s));
}
INLINE i64 mix(u64 bits) { return (bits ^ bits >> 32) * 0x9e3779b97f4a7c15 >> 35; }
// For the keys of a Map or a Set, as "hashOfBits" in src/primitives.ts. With the factor of "mix", 6000 integers in a row take 5.5 steps each.
// This one, found by search, takes 1.2 at every size up to a million. It is worse for some distances between addresses.
INLINE i64 hash_bits(V v) { return V_is_number(v) ? (v ^ v >> 32) * 0xc375d3390972e715 >> 35 : mix(v); }
// image.ts computes the same.
OUTLINE i64 str_rehash(P s) {
  // The mover indexes a table again, and the hash of a shelved key happens to be zero.
  if (UNLIKELY(is_rope(s)) && is_collecting) return 0;
  flatten(s);
  u32 hash = LEN(s);
#pragma nounroll
  for (u64 at = 0, length = LEN(s); at < length; at += 8) {
    u64 mask = UNTYPED(u64, state.mask + 16 - i64_min(length - at, 8)), word = UNTYPED(u64, DATA(s) + at) & mask;
    auto add = [&](u64 eight) { hash = ((hash ^ hash >> 15) + (u32)eight * 0x85ebca6b + __builtin_rotateleft32((u32)(eight >> 32) * 0xc2b2ae35, 13)) * 0x9e3779b1; };
    if (UNLIKELY(IS_WIDE(s))) {
      word = __builtin_bit_cast(u64, __builtin_convertvector(units_at(s, at), HalfChunk)) & mask;
      if (u64 high = __builtin_bit_cast(u64, __builtin_convertvector(units_at(s, at) >> 8, HalfChunk)) & mask) add(high);
    }
    add(word);
  }
  hash = (hash ^ hash >> 15) * 0x9e3779b1;
  return (EXTRA(s) |= (hash ^ hash >> 16) << 3) >> 3;
}
INLINE i64 str_hash(P s) { return EXTRA(s) >> 3 ?: str_rehash(s); }
// Of a few of the bytes, of which there are at least two.
INLINE u32 hash_of_samples(P data, u64 size) {
  if (size < 8) return mix(size < 4 ? UNTYPED(u16, data) | (u8)data[size - 1] << 16 | size << 24 : UNTYPED(u32, data) + 0x85ebca6bul * UNTYPED(u32, data + size - 4) + size);
  return mix((UNTYPED(u64, data) * 0x85ebca6b + UNTYPED(u64, data + (size - 8) / 2)) * 0xc2b2ae35 + UNTYPED(u64, data + size - 8) + size);
}
// See "shared_text" in json_tokens.h. The collector takes out those that die or may move.
PROCESS_VARIABLES
static struct { R string; u32 hash; } recent_texts[2048];
static B has_recent_texts;
// While it finds none, it only looks now and then.
INLINE B is_worth_a_look(u64& misses) { return ++misses <= 256 || misses % 31 == 0; }
// From 2 to 16 characters of Latin-1. It reads a whole chunk.
OUTLINE P shared_short_text(P data, u64 length) {
  Chunk chunk = CHUNK(data) & first_bytes(length);
  auto [low, high] = std::bit_cast<std::array<u64, 2>>(chunk);
  u32 hash = mix(low + high * 0x85ebca6b);
  auto& recent = recent_texts[hash % std::size(recent_texts)];
  P s = R_P(recent.string);
  if (recent.hash == hash && s && LEN(s) == length && !IS_WIDE(s) && !hits_of((Chunk)((CHUNK(DATA(s)) & first_bytes(length)) != chunk))) return s;
  if (length > 8) s = str_short(chunk, length);
  else s = str_in(bin_of(24), length), UNTYPED(u64, s + 16) = low;
  return recent = { P_R(s), hash }, has_recent_texts = true, s;
}
KEPT_VARIABLES
// Punctuation, arrows, boxes, Chinese, Japanese, Korean and emoji.
INLINE u16 has_no_case(u16 c) {
  auto within = [c](u16 from, u16 to) { return (u16)((u16)(c - from) < (u16)(to - from)); };
  return within(0x2000, 0x2100) | within(0x2190, 0x2400) | within(0x2500, 0x2c00) | within(0x3000, 0xa000) | within(0xac00, 0xd800) | within(0xd83c, 0xe000);
}
// "table" has what each of the first characters turns into, or 0xffff. Undefined if that does not tell.
static P str_map_case(P s, P table) {
  const u16* changed = (u16*)BYTES_OF(table);
  auto map = [&, count = LEN(table), length = LEN(s)](const auto* units) -> P {
    auto at = [&](u64 n) __attribute__((always_inline)) -> u16 { return LIKELY(units[n] < count) ? changed[units[n]] : has_no_case(units[n]) ? units[n] : 0xffff; };
    u16 highest = 0, changes = 0;
    for (u64 n = 0; n < length; n++) highest = std::max(highest, at(n)), changes |= at(n) ^ units[n];
    if (highest == 0xffff || (length > HUGE_TEXT && !str_fits(length, WIDE))) return 0;
    if (!changes || length == 1) return changes ? str_unit(highest) : str_excerpt(s, 0, length);
    P out = str_new(length, highest > 255);
    auto fill = [&](auto* to) { for (u64 n = 0; n < length; n++) to[n] = at(n); };
    return highest > 255 ? fill((u16*)(out + 16)) : fill(out + 16), keep(P_V(s)), out;
  };
  return flatten(s), IS_WIDE(s) ? map((u16*)DATA(s)) : map((u8*)DATA(s));
}
// Undefined if `s` may have other letters than those of ASCII.
OUTLINE P str_wide_case(P s, u16 first) {
  const u16* units = (u16*)DATA(s);
  u16 all = 0, others = 0, changes = 0;
  u64 length = LEN(s);
  for (u16 c : std::span(units, length)) all |= c, changes |= (u16)(c - first) < 26, others |= !((c < 128) | has_no_case(c));
  if (others) return 0;
  if (!changes && all > 127) return s;
  P out = str_new(length, all > 127);
  auto fill = [&](auto* to) { for (u64 n = 0; n < length; n++) to[n] = units[n] ^ ((u16)(units[n] - first) < 26) * 32; };
  return all > 127 ? fill((u16*)(out + 16)) : fill(out + 16), out;
}
OUTLINE P str_case_any(P s, B upper) {
  flatten_first(s);
  u8 first = upper ? 'a' : 'A';
  if (UNLIKELY(IS_WIDE(s))) return str_wide_case(s, first);
  u64 length = LEN(s);
  Chunk all = {}, changes = {};
#pragma nounroll
  for (u64 at = 0; at < length; at += 16) {
    Chunk c = CHUNK(DATA(s) + at) & first_bytes(i64_min(length - at, 16));
    all |= c, changes |= (Chunk)(c - first < 26);
  }
  if (hits_of(all > 127)) return 0;
  if (!hits_of(changes)) return s;
  if (length == 1) return str_unit((u8)(*DATA(s) ^ 32));
  if (!has_room(length)) return 0;
  P out = str_padded(length, 0, -length & 15);
#pragma nounroll
  for (u64 at = 0; at < length; at += 16) CHUNK(out + 16 + at) = CHUNK(DATA(s) + at) ^ ((Chunk)(CHUNK(DATA(s) + at) - first < 26) & 32);
  return out;
}
static P str_case(P s, B upper) {
  u64 length = LEN(s);
  if (length > 16 || UNLIKELY(IS_WIDE(s))) return str_case_any(s, upper);
  Chunk c = CHUNK(DATA(s)) & first_bytes(length), changes = (Chunk)(c - (u8)(upper ? 'a' : 'A') < 26);
  if (UNLIKELY(hits_of(c > 127))) return 0;
  return !hits_of(changes) ? s : length == 1 ? str_unit(c[0] ^ 32) : LIKELY(has_short_cell()) ? str_short(c ^ (changes & 32), length) : str_case_any(s, upper);
}

// A stack of strings under construction. It is Latin-1 until something needs more, and again once it is empty.
static char* text;
static u64 text_top, text_capacity;
static B text_wide, is_text_mapped;
INLINE void start_text(void) { is_text_mapped = false, text = DESK.text, text_capacity = (HAS_PARTS ? FIRST_STORAGE : sizeof DESK.text) / 2; }
INLINE u64 next_text_capacity(u64 length) { return i64_min(length + (lean.is_on && length > 1 << 20 ? length / 8 : length) + 64, TOO_LONG - 1); }
// For a lean process. What can give up asks first.
RARE B text_may_grow(u64 length) { return !lean.is_on || FENCING || length < 1 << 20 || makes_room_beside_heap(2 * (next_text_capacity(length) - text_capacity)); }
INLINE B is_beyond_text(u64 length) { return UNLIKELY(length > text_capacity) && (length >= TOO_LONG || !text_may_grow(length)); }
RARE void text_grow(u64 length) {
  text_may_grow(length);
  if (FENCING && length < TOO_LONG) return fence_text(length);
  if (length >= TOO_LONG) die("out of memory");
  u64 before = 2 * text_capacity, size = 2 * (text_capacity = next_text_capacity(length));
  if (!is_text_mapped && (size < 4 * SEGMENT || is_prebuilding)) {
    if (!(text = (P)grow_storage(text, before, size))) die("out of memory");
    return;
  }
  // A mapping of its own grows without a copy, and has no pages for the half that Latin-1 leaves empty. A vector may be read past the end.
  P old = text;
  if (i64 more = (size - before) >> !text_wide; (fresh_bytes += more) > FIRST_CHECK) check_memory(more);
  text = (P)(is_text_mapped ? mremap(old, before + SEGMENT, size + SEGMENT, MREMAP_MAYMOVE) : mmap(0, size + SEGMENT, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0));
  if (text == MAP_FAILED) die("out of memory");
  if (!std::exchange(is_text_mapped, true)) madvise(text, size + SEGMENT, MADV_NOHUGEPAGE), memcpy(text, old, before), release_storage(old, before);
}
OUTLINE void text_widen(u64 length) {
  P all = text;
  while (length >= 16) length -= 16, *(Units*)(all + 2 * length) = __builtin_convertvector(CHUNK(all + length), Units);
  while (length--) ((u16*)all)[length] = (u8)all[length];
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
  if (FENCING && !text_top) fence_text(0);
  return text_top;
}
INLINE void text_reset(u64 at) { text_top = at; }
OUTLINE i64 text_copy_any(u64 at, P s) {
  u64 length = LEN(s);
  if (is_beyond_text(at + length)) return TOO_LONG;
  text_reserve(at, length, IS_WIDE(s));
  if (LIKELY(IS_WIDE(s) == text_wide && !is_rope(s))) copy_bytes(text + (at << text_wide), DATA(s), length << text_wide);
  else if (length > 16) copy_range(text + (at << text_wide), text_wide, s, 0, length);
  else for (u64 n = 0; n < length; n++) ((u16*)text)[at + n] = ((u8*)DATA(s))[n];
  return text_top = at + length;
}
static i64 text_copy(u64 at, P s) {
  u64 length = LEN(s);
  if (UNLIKELY(length > MAX_COPIED || IS_WIDE(s) || text_wide || at + length + 16 > text_capacity)) return text_copy_any(at, s);
  copy_chunks(text + at, DATA(s), length);
  return text_top = at + length;
}
OUTLINE i64 text_copy_range_any(u64 at, P s, i64 from, i64 to) {
  if ((from = i64_max(from, 0)) >= (to = i64_min(to, LEN(s)))) return at;
  Sequence piece { {}, to - from, P_R(CHARS(s) + (from << IS_WIDE(s))), IS_WIDE(s) };
  if (text_wide && to - from <= MAX_COPIED && at + (to - from) + 16 <= text_capacity) return copy_wide(text + 2 * at, (P)&piece), text_top = at + (to - from);
  return text_copy_any(at, (P)&piece);
}
INLINE B copies_quickly(u64 at, P s, u64 from, u64 to, u64 more) {
  return LIKELY(from <= to && to <= LEN(s) && to - from + more <= MAX_COPIED && !(IS_WIDE(s) | text_wide) && !is_rope(s) && at + (to - from + more) + 16 <= text_capacity);
}
INLINE i64 text_copy_range(u64 at, P s, i64 from, i64 to) {
  if (!copies_quickly(at, s, from, to, 0)) return text_copy_range_any(at, s, from, to);
  return copy_chunks(text + at, DATA(s) + from, to - from), text_top = at + (to - from);
}
// The text between two matches, and what replaces the second.
OUTLINE i64 text_replace_any(u64 at, P s, i64 from, i64 to, P piece) { return text_copy_range_any(text_copy_range_any(at, s, from, to), piece, 0, LEN(piece)); }
static i64 text_replace(u64 at, P s, i64 from, i64 to, P piece) {
  u64 length = to - from, more = LEN(piece);
  if (!copies_quickly(at, s, from, to, more) || UNLIKELY(IS_WIDE(piece))) return text_replace_any(at, s, from, to, piece);
  P out = text + at;
  return copy_chunks(out, DATA(s) + from, length), copy_chunks(out + length, DATA(piece), more), text_top = at + length + more;
}
// A copy, if it would keep a much longer text alive.
INLINE P without_owner(P s) {
  if (LIKELY(!(EXTRA(s) & VIEW)) || is_rope(s)) return s;
  P owner = R_P(OWNER(s));
  u64 length = LEN(s);
  if ((u64)owner < HEAP || LEN(owner) <= 2 * length + MAX_COPIED || (length > HUGE_TEXT && !str_fits(length, IS_WIDE(s)))) return s;
  P out = str_new(length, IS_WIDE(s));
  return str_copy(out, 0, s), out;
}
// Whether a long sum might not fit, with a spare half and a flattened operand.
INLINE B is_tight_sum(u64 length, auto... parts) { return UNLIKELY(length > HUGE_TEXT / 16) && (lacks_pages_for(4 * length << (IS_WIDE(parts) | ...)) || (STRESSING && stress.seed > 1 && stress.below(2))); }
// It makes no rope, which could not be refused later, and no more spare room than there is. Null if it does not fit.
RARE P tight_sum(P first, P second, P third, P fourth = EMPTY) {
  u64 length = (u64)LEN(first) + LEN(second) + LEN(third) + LEN(fourth), wide = IS_WIDE(first) | IS_WIDE(second) | IS_WIDE(third) | IS_WIDE(fourth);
  if (LEN(first) == length) return unowned(first);
  if (!LEN(first)) return tight_sum(second, third, fourth);
  Growth sum { is_rope(first) ? EMPTY : first, 0, LEN(first), length, wide };
  if (!sum.claims_room()) {
    u64 most = sum.after < length / 8 ? std::min<u64>(2 * length, TOO_LONG - 1) : length, room = most - length;
    auto size = [&](u64 room) { return ((length + room) << wide) + (1 << 20); };
    if (!has_room(size(room / 16))) return 0;
    while (room && lacks_pages_for(size(room))) room /= 2;
    sum.buffer = str_new(length + room, wide), sum.data = DATA(sum.buffer);
    EXTRA(sum.buffer) |= as_buffer(length + room), LEN(sum.buffer) = length, str_copy(sum.buffer, 0, first);
  }
  for (u64 at = sum.middle; P part : { second, third, fourth }) copy_range(sum.data + (at << wide), wide, part, 0, LEN(part)), at += LEN(part);
  return keep(P_V(first)), str_view(sum.buffer, sum.data, length);
}
// For a built-in that adds up its result. Null if that is too long, or does not fit.
static P str_add_up(P a, P b, P c, P d) {
  u64 length = (u64)LEN(a) + LEN(b) + LEN(c) + LEN(d), wide = IS_WIDE(a) | IS_WIDE(b) | IS_WIDE(c) | IS_WIDE(d);
  return length >= TOO_LONG ? 0 : is_tight_sum(length, a, b, c, d) ? tight_sum(a, b, c, d) : concat_quickly(4, std::array { a, b, c, d }.data(), length | wide * ANY_WIDE);
}
// Many edits of one text share it, as many sums do. "rest" is how much of it stays, and "more" how much is new.
INLINE B is_shared_by_edits(P s, u64 rest, u64 more) { return UNLIKELY(rest > MAX_COPIED) && rest >= LEN(s) / 4 * 3 && is_shared_operand(s, rest) && may_defer(rest + more); }
OUTLINE P spliced_rope(P s, u64 from, u64 to, P piece) {
  auto add = [](P a, P b) { return LEN(a) && LEN(b) && LEN(a) + LEN(b) > MAX_COPIED ? rope_of_two(a, b) : str_add(a, b); };
  if (from + LEN(piece) + LEN(s) - to >= TOO_LONG) return 0;
  collect_before_rope(LEN(s) << IS_WIDE(s));
  return add(add(str_slice(s, 0, from), as_piece(piece)), str_slice(s, to, LEN(s)));
}
// With "piece" in place of a range. Null if that is too long, or does not fit.
static P str_splice(P s, u64 from, u64 to, P piece) {
  if (from > to || to > LEN(s)) return 0;
  u64 more = LEN(piece), rest = LEN(s) - to, length = from + more + rest;
  if (length >= TOO_LONG) return 0;
  // A lexer may take each token off the rest of its input.
  if (!from && !more && rest > 1024 + to) return str_slice(s, to, LEN(s));
  if (!more && (!from || !rest)) return without_owner(from ? str_slice(s, 0, from) : str_slice(s, to, LEN(s)));
  if (!from && !rest) return without_owner(unowned(piece));
  if (length > MAX_COPIED || IS_WIDE(s) | IS_WIDE(piece) || is_rope(s)) {
    if (is_tight_sum(length, s, piece)) return tight_sum(str_slice(s, 0, from), piece, str_slice(s, to, LEN(s)));
    if (is_shared_by_edits(s, from + rest, more)) return spliced_rope(s, from, to, piece);
    return str_add(str_add(str_slice(s, 0, from), piece), str_slice(s, to, LEN(s)));
  }
  P out = str_in(roomy_bin(length), length);
  return copy_chunks(out + 16, DATA(s), from), copy_chunks(out + 16 + from, DATA(piece), more), copy_chunks(out + 16 + from + more, DATA(s) + to, rest), out;
}
RARE B text_fits(u64 from, u64 to) {
  return !lacks_pages_for(16 + 2 * (to - from)) || str_fits(to - from, text_wide && std::any_of((u16*)text + from, (u16*)text + to, [](u16 c) { return c > 255; }));
}
// Takes the start of a result, and how much of all of its source that has come from.
static B text_is_much(P s, u64 done, u64 all) {
  NO_ROOT u64 asked;
  u64 bytes = std::min<u64>(LEN(s) * all / (done + 1), MAX_LENGTH) << IS_WIDE(s);
  return std::exchange(asked, std::bit_floor(LEN(s))) != std::bit_floor(LEN(s)) && (bytes > 256 << 20 || is_much(bytes / 2));
}
RARE P text_hand_over(u64 from, u64 to) {
  B narrows = text_wide && WTF::charactersAreAllLatin1(std::span((const char16_t*)text + from, to - from));
  P s = str_new(to - from, text_wide && !narrows), start = text + (from << text_wide);
  u64 size = (to - from) << text_wide;
  if (narrows) hand_over_by(start, size, size, [&](u64 at, u64 end) { return std::copy((u16*)(start + at), (u16*)(start + end), DATA(s) + at / 2) - 1; });
  else hand_over_by(start, size, size, [&](u64 at, u64 end) { return memcpy(DATA(s) + at, start + at, end - at), DATA(s) + end - 1; }, DATA(s));
  return s;
}
// For a lean process, which needs the addresses back: first those that the text does not use, then all.
RARE P text_end_and_unmap(u64 length) {
  u64 size = 2 * text_capacity + SEGMENT, used = (length << text_wide) + SEGMENT;
  if (mremap(text, size, used, 0) != MAP_FAILED) size = used, text_capacity = (used - SEGMENT) / 2;
  P s = !text_fits(0, length) ? 0 : text_hand_over(0, length);
  return munmap(text, size), start_text(), s;
}
// Only the growth of the stack counts as fresh memory. So it does not keep room whose pages have gone back.
RARE P text_end_mapped(u64 from, u64 to) {
  B is_long = to << text_wide > tolerated_pages() * PAGE;
  P s = text_hand_over(from, to);
  if (is_long && !from && !FENCING && was_absent(DATA(s) + ((u64)LEN(s) << IS_WIDE(s)) - 1)) munmap(text, 2 * text_capacity + SEGMENT), start_text();
  return s;
}
RARE P text_give_up(void) {
  if (lean.is_on && !text_top && is_text_mapped && !FENCING) munmap(text, 2 * text_capacity + SEGMENT), start_text();
  return 0;
}
// Null if the heap has no room for it, or if it got too long, for which the position is TOO_LONG.
OUTLINE P text_end(u64 from, u64 to) {
  text_top = from;
  if (to == TOO_LONG) return text_give_up();
  if (to == from) return EMPTY;
  if (u64 length = to - from; !text_wide && length <= MAX_COPIED) {
    P s = str_in(bin_of((length + 31) & -16), length);
    return copy_chunks(s + 16, text + from, length), s;
  }
  if (UNLIKELY(to > 1 << 20) && lean.is_on && !from && is_text_mapped && !FENCING && 32 * to > last_heap_end() - HEAP) return text_end_and_unmap(to);
  if (UNLIKELY(to - from > HUGE_TEXT) && !text_fits(from, to)) return 0;
  if (UNLIKELY(to - from > MAX_SMALL) && is_text_mapped) return text_end_mapped(from, to);
  if (!text_wide) return str_latin1(text + from, to - from);
  return str_narrowed((u16*)text + from, to - from);
}
// For a lean process, which may not have room for a long text twice. It gives the list if the text is short.
RARE P join_in_place(P list, P between) {
  auto item = [&](u64 n) { return R_P(((const R*)DATA(list))[n]); };
  u64 length = LEN(between) * (LEN(list) - 1ul), wide = IS_WIDE(between), at = 0;
  for (u64 n = 0; n < LEN(list); n++) length += LEN(item(n)), wide |= IS_WIDE(item(n));
  if (32 * length < last_heap_end() - HEAP || length < 1 << 20) return list;
  if (!str_fits(length, wide)) return 0;
  P out = str_new(length, wide);
  for (u64 n = 0; n < LEN(list); at += LEN(item(n++))) {
    if (n) str_copy(out, at, between), at += LEN(between);
    str_copy(out, at, item(n));
  }
  return out;
}
static P str_join(P list, P between) {
  const R* items = (R*)DATA(list);
  if (LEN(list) == 1) return R_P(*items);
  if (u64 count = LEN(list), gap = LEN(between), length = gap * (count - 1), extras = EXTRA(between); count - 1 < 1024) {
#pragma clang loop unroll(disable) vectorize(disable)
    for (u64 n = 0; n < count; n++) length += LEN(R_P(items[n])), extras |= EXTRA(R_P(items[n]));
    if (!(extras & WIDE) && gap <= 16 && length < MAX_SMALL - 64) {
      P out = str_in(roomy_bin(length), length), to = out + 16;
      Chunk separator = CHUNK(DATA(between));
#pragma nounroll
      for (u64 n = 0; n < count; n++, to += gap) {
        u64 size = LEN(R_P(items[n]));
        copy_chunks(to, CHARS(R_P(items[n])), size);
        CHUNK(to += size) = separator;
      }
      return out;
    }
  }
  if (P out = UNLIKELY(lean.is_on) && LEN(list) ? join_in_place(list, between) : list; out != list) return out;
  u64 start = text_begin(), at = start;
  for (u64 n = 0, count = LEN(list), separates = LEN(between); n < count; n++) at = text_copy(n && separates ? text_copy(at, between) : at, R_P(items[n]));
  return text_end(start, at);
}
INLINE B is_pair(P s, u64 n) { return n + 1 < LEN(s) && str_code(s, n) >> 10 == 0x36 && str_code(s, n + 1) >> 10 == 0x37; }
OUTLINE i64 text_quote_any(u64 at, P s) {
  u64 length = LEN(s);
  if (at + length >= TOO_LONG) return TOO_LONG;
  // Room for the worst case would be too much for a long string.
  u64 most = length < 1 << 20 ? 6 * length : 0;
  for (u64 i = most, c; i < length; i++) c = str_code(s, i), most += c == '"' || c == '\\' || (c - 8 < 6 && c != 11) ? 2 : c < 32 ? 6 : c >> 11 != 0x1b ? 1 : is_pair(s, i) ? (i++, 2) : 6;
  if (is_beyond_text(at + most + 2 + ESCAPE_SLACK)) return TOO_LONG;
  text_reserve(at, most + 2 + ESCAPE_SLACK, IS_WIDE(s));
  text_put(at++, '"');
  at = (escape(text + (at << text_wide), text_wide, s, 0, length) - text) >> text_wide;
  text_put(at++, '"');
  return text_top = at;
}
#include "decoding.h"
// There is room for three bytes for each character, or unless it is bulk, for the result. Returns the end.
static P encode_to(P bytes, P s) {
  flatten(s);
  P out = bytes;
  if (is_bulk(LEN(s))) out += IS_WIDE(s) ? simdutf::convert_utf16_to_utf8((char16_t*)DATA(s), LEN(s), out) : simdutf::convert_latin1_to_utf8(DATA(s), LEN(s), out);
  auto encode = [&, length = (u64)LEN(s)]<typename Unit>(const Unit* units) __attribute__((always_inline)) {
    for (u64 n = 0; n < length;) {
      u32 c = units[n];
      if (c < 128 && n + 8 <= length) {
        WideChunk eight = sizeof(Unit) == 2 ? *(WideChunk*)(units + n) : __builtin_convertvector(*(HalfChunk*)(units + n), WideChunk);
        *(HalfChunk*)out = __builtin_convertvector(eight, HalfChunk);
        u64 hits = hits_of(eight > 127);
        if (!hits && (n += 8, out += 8)) continue;
        n += first_of(hits) / 2, out += first_of(hits) / 2, c = units[n];
      }
      if (n++; c >> 11 == 0x1b) c = is_pair(s, n - 1) ? (c - 0xd7c0) << 10 | (units[n++] & 1023) : 0xfffd;
      if (c < 128) *out++ = c;
      else {
        if (c > 0xffff) *out++ = 0xf0 | c >> 18, *out++ = 0x80 | (c >> 12 & 63);
        else if (c > 0x7ff) *out++ = 0xe0 | c >> 12;
        *out++ = (c > 0x7ff ? 0x80 : 0xc0) | (c >> 6 & 63), *out++ = 0x80 | (c & 63);
      }
    }
  };
  if (out == bytes) IS_WIDE(s) ? encode((u16*)DATA(s)) : encode((u8*)DATA(s));
  return out;
}
static B str_is_well_formed(P s) {
  if (!IS_WIDE(s) || !LEN(s)) return true;
  u64 last = LEN(s) - 1;
  if (str_code(s, 0) >> 10 == 0x37 || str_code(s, last) >> 10 == 0x36) return false;
  for (u64 at = 0; at < last; at += 8)
    if (u64 hits = hits_of((units_at(s, at) >> 10 == 0x36) != (units_at(s, at + 1) >> 10 == 0x37))) return at + first_of(hits) / 2 >= last;
  return true;
}
// Of one that is not.
static P str_well_formed(P s) {
  P out = str_new(LEN(s), WIDE);
  return simdutf::to_well_formed_utf16((char16_t*)CHARS(s), LEN(s), (char16_t*)DATA(out)), out;
}
// In UTF-8, of a string that is not a rope. A lone surrogate takes three bytes.
INLINE u64 encoded_size(P s) {
  u64 more = 0;
  for (u64 at = 0; at < LEN(s); at += 8) {
    WideChunk c = units_at(s, at) & (WideChunk)first_bytes(2 * i64_min(LEN(s) - at, 8));
    more += std::popcount(hits_of(c > 127)) + std::popcount(hits_of(c > 0x7ff));
    if (UNLIKELY(hits_of(c >> 10 == 0x36))) more -= 2 * std::popcount(hits_of((Chunk)((c >> 10 == 0x36) & (units_at(s, at + 1) >> 10 == 0x37)) & first_bytes(2 * i64_min(LEN(s) - at - 1, 8))));
  }
  return LEN(s) + more / (2 * HIT_BITS);
}
OUTLINE u64 encoded_size_in_bulk(P s) {
  if (!IS_WIDE(s)) return simdutf::utf8_length_from_latin1(DATA(s), LEN(s));
  return simdutf::validate_utf16((char16_t*)DATA(s), LEN(s)) ? simdutf::utf8_length_from_utf16((char16_t*)DATA(s), LEN(s)) : encoded_size(s);
}
static i64 str_utf8_size(P s) { return stays_rope(s) ? size_of_rope(s) : !IS_WIDE(s) && is_ascii(DATA(s), LEN(s)) ? LEN(s) : is_bulk(LEN(s)) ? encoded_size_in_bulk(s) : encoded_size(s); }
// There are as many bytes as that gives.
static void str_utf8_into(P s, P bytes) { stays_rope(s) ? encode_rope(BYTES_OF(bytes), LEN(bytes), s) : (void)encode_to(BYTES_OF(bytes), s); }
// Returns NUL-terminated UTF-8 for `dealloc`.
static char* str_encode(P s, u64* length = nullptr) {
  char *bytes = alloc(3ul * LEN(s) + 1, OF_NUMBERS), *out = encode_to(bytes, s);
  *out = 0;
  if (length) *length = out - bytes;
  return bytes;
}

INLINE i64 text_quote(u64 at, P s) {
  u64 length = LEN(s);
  if (UNLIKELY(IS_WIDE(s) || length > MAX_COPIED || text_wide || at + length + 32 > text_capacity)) return text_quote_any(at, s);
  P to = text + at, from = DATA(s);
#pragma nounroll
  for (u64 n = 0; n < length; n += 16) {
    Chunk c = CHUNK(to + 1 + n) = CHUNK(from + n);
    if (u64 hits = hits_of((c < 32) | (c == '"') | (c == '\\')); hits && n + first_of(hits) < length) return text_quote_any(at, s);
  }
  to[0] = to[length + 1] = '"';
  return text_top = at + length + 2;
}

enum { UNRESERVED = 1, RESERVED = 2 };
static constexpr auto uri_kinds = [] {
  std::array<u8, 128> all {};
  for (u8 c = 0; c < 128; c++) all[c] = isASCIIAlphanumeric((char)c) || std::string_view("-_.!~*'()").contains(c) ? UNRESERVED : RESERVED * std::string_view(";/?:@&=+$,#").contains(c);
  return all;
}();
// Undefined if an escape is not valid. In parts, the result is empty if it does not fit.
static P str_unescape_uri(P s, B keeps_reserved) {
  auto next_sign = [&](i64 from) __attribute__((always_inline)) { return str_find(s, str_unit('%'), from); };
  i64 sign = next_sign(0), from = 0;
  if (sign < 0) return str_excerpt(s, 0, LEN(s));
  auto byte_at = [s, length = LEN(s)](i64 n) __attribute__((always_inline)) -> i32 {
    P data = CHARS(s);
    B wide = IS_WIDE(s);
    auto at = [&](i64 k) -> char16_t { return UNLIKELY(wide) ? ((u16*)data)[n + k] : (u8)data[n + k]; };
    return n + 2 < length && at(0) == '%' && isASCIIHexDigit(at(1)) && isASCIIHexDigit(at(2)) ? toASCIIHexValue(at(1), at(2)) : -1;
  };
  i64 start = text_begin(), at = start;
  P out = EMPTY;
  // As in "replaceMatches", what is long is added up. The result is shorter than the text.
  auto add_up = [&](i64 to) {
    P buffered = text_end(start, at);
    if (!buffered) out = 0;
    else if (is_tight_sum(LEN(out) + to - from, out, buffered, s)) out = tight_sum(out, buffered, str_excerpt(s, from, to));
    else out = str_add(out, buffered), out = str_add(out, str_excerpt(s, from, to));
    return from = to, start = at = text_begin(), !!out;
  };
  for (i64 end; sign >= 0; sign = next_sign(end)) {
    i32 c = byte_at(sign);
    if (end = sign + 3; c > 127) {
      u8 rest[3], count = 1 + (c >= 0xe0) + (c >= 0xf0);
      for (u32 n = 0; n < count; n++, end += 3) rest[n] = byte_at(end);
      const u8* next = rest;
      c = next_code(c, next, rest + count);
    }
    if (c < 0) return text_reset(start), nullptr;
    if (keeps_reserved && c < 128 && uri_kinds[c] & RESERVED) continue;
    if (UNLIKELY(sign - from > 512 || at - start > 4096) && !add_up(sign)) return EMPTY;
    if ((at = text_copy_range(at, s, std::exchange(from, end), sign)) + 2 >= TOO_LONG) return text_reset(start), EMPTY;
    if (text_reserve(at, 2, c > 255); c > 0xffff) text_put(at++, 0xd7c0 + (c >> 10)), c = 0xdc00 | (c & 1023);
    text_put(at++, c), text_top = at;
  }
  if (UNLIKELY(LEN(out) || LEN(s) - from > 512)) return add_up(LEN(s)) ? out : EMPTY;
  return text_end(start, text_copy_range(at, s, from, LEN(s))) ?: EMPTY;
}
constexpr u64 MAX_SHORT_URI = 113;
// Undefined if there is a lone surrogate.
// The result is empty if it does not fit.
template<B is_short> INLINE P escape_uri(P s, B keeps_reserved) {
  u64 n = 0, length = LEN(s);
  u8 kept = UNRESERVED | keeps_reserved * RESERVED;
  auto is_kept = [&](u32 c) { return c < 128 && uri_kinds[c] & kept; };
  auto code_at = [data = CHARS(s), wide = IS_WIDE(s)](u64 n) -> u32 { return UNLIKELY(wide) ? ((u16*)data)[n] : (u8)data[n]; };
  while (n < length && is_kept(code_at(n))) n++;
  if (n == length) return without_owner(s);
  // A long result is measured, and then written in its place.
  P whole = 0;
  if (u64 size = n; !is_short && length > 1 << 18) {
    u8 sizes[256];
    for (u32 c = 0; c < 256; c++) sizes[c] = is_kept(c) ? 1 : c < 128 ? 3 : 6;
    if (!IS_WIDE(s)) for (auto* codes = (const u8*)DATA(s); n < length; n++) size += sizes[codes[n]];
    else for (auto* codes = (const u16*)DATA(s); n < length; n++) size += codes[n] < 256 ? sizes[codes[n]] : codes[n] < 0x800 || codes[n] >> 11 == 0x1b ? 6 : 9;
    if (!str_fits(size, 0)) return EMPTY;
    whole = str_new(size, 0);
  } else if (!is_short && !has_room(9 * length)) return EMPTY;
  char few[9 * MAX_SHORT_URI], *start = is_short ? few : whole ? DATA(whole) : alloc(9 * length, OF_NUMBERS), *out = start;
  auto escape = [&](u8 byte) { *out++ = '%', *out++ = "0123456789ABCDEF"[byte >> 4], *out++ = "0123456789ABCDEF"[byte & 15]; };
  for (n = 0; n < length; n++) {
    u32 c = code_at(n);
    if (LIKELY(c < 128)) {
      is_kept(c) ? (void)(*out++ = c) : escape(c);
      continue;
    }
    if (c >> 11 == 0x1b && !is_pair(s, n)) break;
    if (c >> 11 == 0x1b) c = (c - 0xd7c0) << 10 | (str_code(s, ++n) & 1023);
    int more = (c > 127) + (c > 0x7ff) + (c > 0xffff);
    for (escape(more ? 0xff80 >> more | c >> 6 * more : c); more--;) escape(0x80 | (c >> 6 * more & 63));
  }
  if (whole) return n < length ? 0 : whole;
  P escaped = n < length ? 0 : !is_short && !str_fits(out - start, 0) ? EMPTY : str_latin1(start, out - start);
  if (!is_short) dealloc(start);
  return escaped;
}
OUTLINE P escape_long_uri(P s, B keeps_reserved) { return escape_uri<false>(s, keeps_reserved); }
static P str_escape_uri(P s, B keeps_reserved) { return LIKELY(LEN(s) <= MAX_SHORT_URI) ? escape_uri<true>(s, keeps_reserved) : escape_long_uri(s, keeps_reserved); }
// As the global "escape" does, or for a form, whose text is well-formed.
static i64 text_escape(u64 at, P s, B is_form) {
  static constexpr auto kept = [] {
    std::array<u8, 128> all {};
    for (u8 c = 0; c < 128; c++) all[c] = isASCIIAlphanumeric((char)c) || std::string_view("*-._").contains(c) ? 2 : std::string_view("@+/").contains(c);
    return all;
  }();
  flatten(s);
  for (u64 n = 0, length = LEN(s); n < length;) {
    char few[512], *out = few;
    auto digits = [&](u8 byte) { *out++ = upperNibbleToASCIIHexDigit(byte), *out++ = lowerNibbleToASCIIHexDigit(byte); };
    B wide = IS_WIDE(s);
    for (P data = DATA(s); n < length && out + 12 <= std::end(few); n++) {
      u32 c = wide ? ((u16*)data)[n] : (u8)data[n];
      if (c < 128 && kept[c] > is_form) *out++ = c;
      else if (c == ' ' && is_form) *out++ = '+';
      else if (*out++ = '%'; c < (is_form ? 128 : 256)) digits(c);
      else if (!is_form) *out++ = 'u', digits(c >> 8), digits(c);
      else {
        if (c >> 10 == 0x36 && n + 1 < length) c = (c - 0xd7c0) << 10 | (((u16*)data)[++n] & 1023);
        int more = 1 + (c > 0x7ff) + (c > 0xffff);
        for (digits(0xff80 >> more | c >> 6 * more); more--;) *out++ = '%', digits(0x80 | (c >> 6 * more & 63));
      }
    }
    if (is_beyond_text(at + (out - few))) return TOO_LONG;
    text_reserve(at, out - few, false);
    text_wide ? (void)std::copy(few, out, (u16*)text + at) : copy_bytes(text + at, few, out - few);
    text_top = at += out - few;
  }
  return at;
}
// These two give null if there is no room.
static P str_unescape(P s) {
  i64 sign = str_find(s, str_unit('%'), 0), from = 0, length = LEN(s);
  if (sign < 0) return str_excerpt(s, 0, length);
  i64 start = text_begin(), at = start;
  if (flatten(s); is_beyond_text(start + length)) return 0;
  for (; sign >= 0; sign = str_find(s, str_unit('%'), i64_max(from, sign + 1))) {
    i64 is_long = sign + 1 < length && str_code(s, sign + 1) == 'u', n = sign + 1 + is_long, end = n + (2 << is_long), c = 0;
    for (char16_t digit; n < end && n < length && isASCIIHexDigit(digit = str_code(s, n)); n++) c = 16 * c + toASCIIHexValue(digit);
    if (n < end) continue;
    at = text_copy_range(at, s, std::exchange(from, end), sign);
    if (is_beyond_text(at + 1)) return text_end(start, TOO_LONG);
    text_reserve(at, 1, c > 255), text_put(at++, c), text_top = at;
  }
  return text_end(start, text_copy_range(at, s, from, length));
}
static P str_decode_form(P s) {
  u64 size = (flatten(s), encoded_size(s));
  if (size > HUGE_TEXT && !has_room(size + 64)) return 0;
  char few[1024], *start = size + 64 <= sizeof few ? few : alloc(size + 64, OF_NUMBERS), *out = start;
  for (P at = start, end = encode_to(start, s); at < end; at++)
    if (*at == '%' && at + 2 < end && isASCIIHexDigit(at[1]) && isASCIIHexDigit(at[2])) *out++ = toASCIIHexValue(at[1], at[2]), at += 2;
    else *out++ = *at == '+' ? ' ' : *at;
  P decoded = (size = out - start) <= HUGE_TEXT || str_fits(size, !is_ascii(start, size)) ? str_decode((u8*)start, size) : 0;
  if (start != few) dealloc(start);
  return decoded;
}

// Numbers

// A digit in each byte, the highest first.
INLINE u64 eight_digits(u32 value) {
  u64 all = value / 10000 | (u64)(value % 10000) << 32, high = all * 10486 >> 20 & 0x7f0000007f;
  all = (all - 100 * high) << 16 | high, high = all * 103 >> 10 & 0xf000f000f000f;
  return (all - 10 * high) << 8 | high;
}
// The same for six digits, which most numbers fit. It takes a third of the time.
INLINE u64 six_digits(u32 value) {
  static constexpr auto triples = [] {
    std::array<u32, 1000> triples;
    for (u32 n = 0; n < 1000; n++) triples[n] = n / 100 | n / 10 % 10 << 8 | n % 10 << 16;
    return triples;
  }();
  return triples[value / 1000] | (u64)triples[value % 1000] << 24;
}
struct Numeral { Chunk chunk; u64 length; };
constexpr u64 MAX_NUMERAL = 100000000000000;
// The point is in front of the last "fraction" digits, of which there are at most 13. To trim them, not all may be zero.
INLINE Numeral numeral_of(u64 value, B is_negative, u64 fraction = 0, B trims = false) {
  typedef u64 Halves __attribute__((vector_size(16)));
  if (!fraction && !is_negative && value < 1000000) {
    u64 digits = six_digits(value), zeros = __builtin_ctzl(digits | 1ul << 40) / 8;
    return { (Chunk)Halves { (digits >> 8 * zeros) + 0x303030303030 }, 6 - zeros };
  }
  Chunk digits = (Chunk)(value < 100000000 ? Halves { 0, eight_digits(value) } : Halves { eight_digits(value / 100000000), eight_digits(value % 100000000) });
  u64 shown = hits_of(digits != 0) | 1ul << (15 - fraction) * HIT_BITS, length = 16 - first_of(shown) + is_negative;
  u8 point = length - fraction;
  // The sign takes the place of a zero.
  Chunk chunk = look_up(digits, PLACES + (u8)(16 - length) + (fraction ? (Chunk)(PLACES > point) : Chunk {})) + '0' - (Chunk)Halves { is_negative * (u64)('0' - '-') };
  if (!fraction) return { chunk, length };
  return { PLACES == point ? Chunk {} + '.' : chunk, length + 1 - trims * (15 - (63 - __builtin_clzl(shown)) / HIT_BITS) };
}
INLINE P str_numeral(Numeral n) { return str_short(n.chunk, n.length); }
// Of what is not an integer. Its length is 0 unless six decimals give the very number. No two numerals of up to 15 digits do, so none is shorter.
INLINE Numeral numeral_of_fraction(f64 value) {
  i64 millionths = fabs(value) < 1e8 ? (i64)(fabs(value) * 1e6 + 0.5) : 0;
  if (millionths / 1e6 != fabs(value)) return {};
  if (value < 0 || value >= 1e6) return numeral_of(millionths, value < 0, 6, true);
  u64 whole = (i64)value, decimals = six_digits(millionths - 1000000 * whole), digits = six_digits(whole), zeros = __builtin_ctzl(digits | 1ul << 40) / 8;
  Chunk all = std::bit_cast<Chunk>(std::array { (digits + 0x2e303030303030) << 8, decimals + 0x303030303030 });
  return { look_up(all, PLACES + (u8)(zeros + 1)), 15 - zeros - __builtin_clzl(decimals) / 8 };
}
static P str_number(f64);
OUTLINE P str_new_integer(i64 value) {
  if ((u64)value < 10) return str_unit('0' + value);
  if (llabs(value) > SAFE) return str_number(value);
  if ((u64)llabs(value) < MAX_NUMERAL) return str_numeral(numeral_of(llabs(value), value < 0));
  char digits[24], *end = digits + 24, *at = end;
  for (u64 rest = llabs(value); rest; rest /= 10) *--at = '0' + rest % 10;
  if (value < 0) *--at = '-';
  return str_latin1(at, end - at);
}
static R small_integers[1024];
OUTLINE P str_keep_integer(i64 value) {
  // These never move. Made one by one amid garbage, each would keep a page.
  u32 count = program.moves && value >= 64 && !is_prebuilding ? 64 : 1;
  for (u32 n = value & -count, end = n + count; n < end; n++) {
    if (small_integers[n]) continue;
    P s = str_new_integer(n);
    if (small_integers[n] = P_R(s); n > 9) HEADER(s) |= IMMORTAL, make_permanent(s);
  }
  return R_P(small_integers[value]);
}
INLINE P str_integer(i64 value) { return (u64)value >= std::size(small_integers) ? str_new_integer(value) : R_P(small_integers[value]) ?: str_keep_integer(value); }
static P str_number(f64 value) {
  if (fabs(value) <= SAFE && value == (i64)value) return str_integer(value);
  if (Numeral n = numeral_of_fraction(value); n.length) return str_numeral(n);
  WTF::NumberToStringBuffer buffer;
  auto digits = WTF::numberToStringAndSize(value, buffer);
  return str_latin1(digits.data(), digits.size());
}
constexpr f64 POWERS_OF_TEN[] = { 1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15 };
static P num_fixed(f64 value, u64 digits) {
  // Rounding the product cannot take it past a half, only onto one.
  if (f64 scaled = digits <= 13 ? fabs(value) * POWERS_OF_TEN[digits] : NAN; scaled < MAX_NUMERAL - 1)
    if (f64 half = (i64)scaled + 0.5; scaled != half) return str_numeral(numeral_of((i64)scaled + (scaled > half), value < 0, digits));
  if (!(fabs(value) < 1e21) || digits > 100) return str_number(value);
  WTF::NumberToStringBuffer buffer;
  auto fixed = WTF::numberToFixedWidthString(value, digits, buffer);
  return str_latin1(fixed.data(), fixed.size());
}
// With -1, as many digits as it takes.
static P num_exponential(f64 value, i64 digits) {
  if (!isfinite(value) || digits < -1 || digits > 100) return str_number(value);
  WTF::NumberToStringBuffer buffer;
  WTF::double_conversion::StringBuilder builder { std::span<char> { buffer } };
  WTF::double_conversion::DoubleToStringConverter::EcmaScriptConverter().ToExponential(value, digits, &builder);
  auto made = builder.Finalize();
  return str_latin1(made.data(), made.size());
}
static P num_precision(f64 value, u64 digits) {
  if (!isfinite(value) || digits - 1 >= 100) return str_number(value);
  WTF::NumberToStringBuffer buffer;
  auto made = WTF::numberToFixedPrecisionString(value, digits, buffer, false);
  return str_latin1(made.data(), made.size());
}
static P num_digits(u32 value, u32 radix) {
  char digits[48], *end = digits + 32, *at = end;
  radix = std::clamp(radix, 2u, 36u);
  if (radix == 16 && value > 15) {
    u64 skipped = __builtin_clz(value) / 4;
    WideChunk pairs = __builtin_convertvector(__builtin_bit_cast(HalfChunk, (u64)__builtin_bswap32(value << 4 * skipped)), WideChunk);
    return str_short(look_up(CHUNK("0123456789abcdef"), (Chunk)(pairs >> 4 | pairs << 8) & 15), 8 - skipped);
  }
  do {
    u32 rest = radix & (radix - 1) ? value / radix : value >> __builtin_ctz(radix), digit = value - rest * radix;
    *--at = digit + (digit < 10 ? '0' : 'a' - 10);
    value = rest;
  } while (value);
  return at + 1 == end ? str_unit(*at) : str_latin1(at, end - at);
}
// What `parseInt` gives for a safe integer with nothing in front, or else -1.
PURE i64 str_digits(P s, u64 radix) {
  u64 value = 0, n = 0;
  if (IS_WIDE(s) || is_rope(s) || radix - 2 > 34 || (LEN(s) > 1 && (DATA(s)[1] | 32) == 'x')) return -1;
#pragma nounroll
  for (; n < LEN(s) && value < 1ul << 53; n++) {
    u32 c = (u8)DATA(s)[n], digit = c - '0' < 10 ? c - '0' : (c | 32) - 'a' < 26 ? (c | 32) - 'a' + 10 : 99;
    if (digit >= radix) break;
    value = value * radix + digit;
  }
  return n && value < 1ul << 53 ? value : -1;
}
INLINE B is_space(u32 c) {
  return c == 32 || c - 9 < 5 || c == 0xa0 || c == 0x1680 || c - 0x2000 < 11 || c - 0x2028 < 2 || c == 0x202f || c == 0x205f || c == 0x3000 || c == 0xfeff;
}
static f64 parse_number(P s, B whole) {
  flatten(s);
  u64 from = 0, to = LEN(s);
  if (to && !IS_WIDE(s)) {
    const u8* bytes = (u8*)DATA(s);
    u64 sign = bytes[0] == '-', count = sign, integer = 0;
    auto digits = [&] { for (; to < 16 && count < to && isASCIIDigit(bytes[count]); count++) integer = integer * 10 + (bytes[count] - '0'); return count; };
    u64 point = digits(), places = count < to && bytes[count] == '.' ? (count++, digits() - point - 1) : 0;
    if (point > sign && (count == to || (!whole && (bytes[count] | 32) != 'e'))) {
      // Both are exact, so their quotient is rounded once.
      f64 size = places ? (i64)integer / POWERS_OF_TEN[places] : (i64)integer;
      return sign ? -size : size;
    }
    if (bytes[0] > '9' && bytes[0] < 128 && bytes[0] != 'I') return NAN;
    if (isASCIIDigit(bytes[to > 1 && bytes[0] == '-'])) {
      size_t parsed;
      f64 value = WTF::parseDouble(std::span { (const Latin1Character*)bytes, to }, parsed);
      if (parsed == to || !whole) return value;
    }
  }
  while (from < to && is_space(str_code(s, from))) from++;
  while (from < to && is_space(str_code(s, to - 1))) to--;
  if (from == to) return whole ? 0 : NAN;
  // A scanner may pass all of the text that it has left.
  for (u64 n = from; n < to; n++)
    if (u16 c = str_code(s, n); !isASCIIHexDigit(c) && (c > 127 || c != '.' && (c == '+' || c == '-' ? n > from && (str_code(s, n - 1) | 32) != 'e' : !strchr("xXoOInity", c)))) to = n + 1;
  char *ascii = alloc(to - from + 1, OF_NUMBERS), *end = ascii + (to - from), *at = ascii;
  for (u64 n = from; n < to; n++) ascii[n - from] = i64_min(str_code(s, n), 127);
  *end = 0;
  f64 value = 0;
  int letter = whole && to - from > 2 && *ascii == '0' ? ascii[1] | 32 : 0;
  u32 radix = letter == 'x' ? 16 : letter == 'o' ? 8 : letter == 'b' ? 2 : 0;
  char* digits = ascii + (*ascii == '-' || *ascii == '+');
  if (radix) {
    for (at += 2; isASCIIHexDigit(*at) && (*at & 15) + (*at > '9') * 9 < radix; at++) value = value * radix + ((*at & 15) + (*at > '9') * 9);
    // The engine adds these up from the last digit, and so rounds more than once.
    if (f64 unit = 1; value >= 0x1p53) {
      value = 0;
      for (char* digit = at; --digit > ascii + 1; unit *= radix) if (*digit != '0') value += toASCIIHexValue(*digit) * unit;
    }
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

enum { RE_MATCH, RE_CHAR, RE_RUN, RE_FORK, RE_FORK_LAZY, RE_JUMP, RE_SAVE, RE_UNSET, RE_PROGRESS, RE_START, RE_END, RE_BOUNDARY, RE_BACKREF, RE_LOOK, RE_PEEK, RE_STEP, RE_POINT, RE_TICK };
OUTLINE __attribute__((pure)) B in_wide_set(const i32* run, u32 c) {
  // See "withSharedSets" of src/patterns.ts.
  if (run[1] == 13) run = (const i32*)(u64)run[12];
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
// 2 asks for the boundary of a code point. With 4, the two characters that fold to ASCII letters are of words too.
INLINE B at_boundary(P s, i64 at, int kind) {
  auto word = [&](u64 n) { return is_word(s, n) || (kind & 4 && n < LEN(s) && (str_code(s, n) == 0x17f || str_code(s, n) == 0x212a)); };
  return kind == 2 ? !at || !is_pair(s, at - 1) : (word(at - 1) != word(at)) == (kind & 1);
}
// These three return the new position, or -1.
static i64 step_back(P s, i64 at, B unicode) { return at - 1 - (unicode && at > 1 && is_pair(s, at - 2)); }
static i64 match_point(const i32* run, P s, i64 at) {
  if (at >= LEN(s)) return -1;
  u32 c = str_code(s, at);
  if (is_pair(s, at)) c = (c - 0xd7c0) << 10 | (str_code(s, ++at) & 1023);
  return in_set(run, c) ? at + 1 : -1;
}
RARE B is_newer_letter(u32 c) { return c == 0xa7dd || c == 0xa7e2 || c - 0xab6c < 2 || c - 0x1df00 < 256; }
// Of two cases of a letter that ICU knows. Patterns go by the tables of Yarr, which are from Unicode 17.
INLINE B is_newer_pair(u32 a, u32 b) { return UNLIKELY((a | b) & 0x8000) && is_newer_letter(std::max(a, b)); }
// The low bit of `group` ignores case.
// In the operand of a BACKREF, for the flags "i" and "u" together.
// As the most of a run. See UNBOUNDED in runtime/regexp.js.
constexpr i32 RE_UNBOUNDED = 1 << 29;
constexpr u32 FOLDS_POINTS = 2 * RE_REGISTERS;
static i64 match_folded(P s, i64 at, const i32* range) {
  auto next = [&](i64& n) {
    u32 c = str_code(s, n++);
    return U16_IS_LEAD(c) && n < LEN(s) && U16_IS_TRAIL(str_code(s, n)) ? (n++, U16_GET_SUPPLEMENTARY(c, str_code(s, n - 1))) : c;
  };
  for (i64 n = range[0]; n >= 0 && n < range[1];) {
    if (at >= LEN(s)) return -1;
    if (u32 a = next(at), b = next(n); a != b && (u_foldCase(a, U_FOLD_CASE_DEFAULT) != u_foldCase(b, U_FOLD_CASE_DEFAULT) || is_newer_pair(a, b))) return -1;
  }
  return at;
}
static i64 match_again(P s, i64 at, u32 group) {
  if (group & FOLDS_POINTS) return match_folded(s, at, state.re_registers + (group - FOLDS_POINTS));
  if (i32* range = state.re_registers + (group & ~1); range[0] >= 0 && at + range[1] - range[0] > LEN(s)) return -1;
  for (i64 n = state.re_registers[group & ~1]; n >= 0 && n < state.re_registers[group | 1]; n++, at++) {
    if (at >= LEN(s)) return -1;
    u32 a = str_code(s, at), b = str_code(s, n);
    if (a == b) continue;
    // The capital of a letter with a subscript iota is two letters.
    if (group & 1 && a > 127 && b > 127 && u_toupper(a) == u_toupper(b) && !is_newer_pair(a, b) && (a < 0x1f80 || u_charType(u_toupper(a)) != U_TITLECASE_LETTER)) continue;
    if (!(group & 1) || (a ^ b) != 32 || (a | 32) - 'a' >= 26) return -1;
  }
  return at;
}

// What this search may still spend before Yarr takes over. Each character that a run could give back costs 1.
static i64 re_budget;
static B re_is_early;
// Where it has started.
static u64 re_origin;
// Behind the letters is "stacksRounds" of runtime/regexp.js.
static u32 re_flags;
// In words, which is more than Yarr would take. It takes over from there. As in src/patterns.ts.
INLINE u64 re_max_stack(u32 flags) { return 1 << (flags >> 26 & 1 ? 27 : 21); }
RARE B re_grow_stack(void) {
  if (state.re_stack.length > re_max_stack(re_flags) && re_budget < INT64_MAX / 2) return re_budget = -1, re_is_early = false;
  return vector_grow(&state.re_stack), true;
}
// The entry is left out if that has spent the budget, since nothing goes back after that.
INLINE void re_push(i32 where, i32 at, i32 lowest) {
  if (UNLIKELY(state.re_stack.length + 3 > state.re_stack.capacity) && !re_grow_stack()) return;
  u32* top = state.re_stack.items + (state.re_stack.length += 3);
  top[-3] = where, top[-2] = at, top[-1] = lowest;
}
// Whether the instructions at `pc` are sure to fail on the next character, which is -1 at the end.
INLINE B re_rejects(const i32* pc, i32 c) {
  while (1 << *pc & (1 << RE_SAVE | 1 << RE_UNSET | 1 << RE_BOUNDARY | 1 << RE_START)) pc += 2;
  return *pc == RE_CHAR ? pc[1] != c : *pc == RE_RUN ? pc[2] && (c < 0 || !in_set(pc, c)) : *pc == RE_END && !pc[1] && c >= 0;
}
// The instruction behind the pattern's first choice, if that is a run without a bound, and where that run has last ended.
static const i32* re_behind_lead;
static i64 re_lead_end;
constexpr i64 RE_ROUND_COST = 4, RE_RETRY_COST = 2;
template<typename Unit> __attribute__((aligned(64))) static i64 re_run(const i32* code, const i32* pc, P s, i64 at) {
  u64 bottom = state.re_stack.length;
  const Unit* units = (Unit*)DATA(s);
  auto next = [&, length = LEN(s)] { return at < length ? units[at] : -1; };
  for (i64 length = LEN(s);;) {
    B ok = true;
    switch (*pc) {
    case RE_MATCH: state.re_stack.length = bottom; return at;
    case RE_CHAR: ok = at < length && units[at++] == pc[1]; break;
    case RE_RUN: {
      i64 lowest = at + pc[2], limit = pc[3] == RE_UNBOUNDED ? length : i64_min(length, at + pc[3]);
      while (at < limit && in_set(pc, units[at])) at++;
      if (!(ok = at >= lowest)) break;
      pc += pc[1];
      if (at == lowest) continue;
      if (UNLIKELY((re_budget -= at - lowest) < 0)) return state.re_stack.length = bottom, -1;
      if (pc == re_behind_lead) re_lead_end = at;
      if (*pc == RE_CHAR) while (at > lowest && next() != pc[1]) at--;
      if (at > lowest) re_push(pc - code, at - 1, lowest);
      continue;
    }
    case RE_PEEK:
    case RE_FORK: {
      i32 c = next();
      while (*pc == RE_PEEK ? pc[3] != c : *pc == RE_FORK && re_rejects(pc + 2, c)) pc += pc[1];
      if (*pc != RE_PEEK && *pc != RE_FORK) continue;
      re_push(pc + pc[1] - code, at, at);
      *pc == RE_PEEK ? at++, pc += 4 : pc += 2;
      continue;
    }
    case RE_FORK_LAZY:
      if (const i32* rest = pc + pc[1]; re_rejects(*rest == RE_LOOK ? rest + rest[1] : rest, next())) break;
      re_push(pc + 2 - code, at, at);
      [[fallthrough]];
    case RE_JUMP:
      if (pc[1] < 0 && UNLIKELY((re_budget -= RE_ROUND_COST) < 0)) return state.re_stack.length = bottom, -1;
      pc += pc[1];
      continue;
    case RE_TICK:
      if (UNLIKELY((re_budget -= RE_ROUND_COST * (1 + re_is_early * pc[1])) < 0)) return state.re_stack.length = bottom, -1;
      break;
    case RE_SAVE:
    case RE_UNSET:
      re_push(~pc[1], state.re_registers[pc[1]], 0);
      state.re_registers[pc[1]] = *pc == RE_SAVE ? at : -1;
      break;
    case RE_PROGRESS: ok = state.re_registers[pc[1]] != at; break;
    case RE_START: ok = !at || (pc[1] && is_newline(str_code(s, at - 1))); break;
    case RE_END: ok = at == length || (pc[1] && is_newline(str_code(s, at))); break;
    case RE_BOUNDARY: ok = at_boundary(s, at, pc[1]); break;
    case RE_BACKREF: {
      i64 begin = std::exchange(at, match_again(s, at, pc[1]));
      if ((ok = at >= 0) && UNLIKELY((re_budget -= at - begin) < 0)) return state.re_stack.length = bottom, -1;
      break;
    }
    case RE_STEP: ok = (at = step_back(s, at, pc[1])) >= 0; break;
    case RE_POINT:
      ok = (at = match_point(pc, s, at)) >= 0;
      pc += pc[1] - 2;
      break;
    case RE_LOOK:
      if (!(ok = (!re_rejects(pc + 3, next()) && re_run<Unit>(code, pc + 3, s, at) >= 0) == pc[2])) break;
      pc += pc[1];
      continue;
    default: __builtin_unreachable();
    }
    pc += 2;
    while (!ok) {
      if (state.re_stack.length == bottom) return -1;
      i32* top = (i32*)state.re_stack.items + state.re_stack.length - 3;
      if ((ok = top[0] >= 0)) pc = code + top[0], at = top[1];
      else state.re_registers[~top[0]] = top[1];
      if (ok && top[1]-- != top[2]) break;
      state.re_stack.length -= 3;
      if (ok && UNLIKELY((re_budget -= RE_RETRY_COST) < 0)) return state.re_stack.length = bottom, -1;
    }
  }
}
// Where the first Latin-1 character outside of a set is, or `to`. `set` has a bit for each high nibble, in a byte for each low one and half.
PURE i64 re_skip(P set, P data, i64 at, i64 to) {
#pragma nounroll
  for (; at < to; at += 16) {
    Chunk c = CHUNK(data + at), row = look_up(CHUNK(set), c & 0x8f) | look_up(CHUNK(set + 16), (c ^ 0x80) & 0x8f);
    if (u64 outside = hits_of((row & look_up(CHUNK(set + 32), c >> 4)) == 0)) return i64_min(at + first_of(outside), to);
  }
  return to;
}

// Goes back over the chunks that lack the character, but not past `lowest`.
PURE i64 re_back(P data, i64 lowest, i64 at, i64 code) {
  while (at - 16 >= lowest && !hits_of(CHUNK(data + at - 15) == (u8)code)) at -= 16;
  return at;
}
// Where three characters in a row may be in their sets, or `to`. A set has a byte for each low and each high nibble, which share a bit. The text goes on for two more.
PURE i64 re_seek(P sets, P data, i64 at, i64 to) {
#pragma nounroll
  for (; at < to; at += 16) {
    auto test = [&](u64 n) __attribute__((always_inline)) { return look_up(CHUNK(sets + 32 * n), CHUNK(data + at + n) & 15) & look_up(CHUNK(sets + 32 * n + 16), CHUNK(data + at + n) >> 4); };
    if (u64 found = hits_of((test(0) != 0) & (test(1) != 0) & (test(2) != 0))) return i64_min(at + first_of(found), to);
  }
  return to;
}

// The same two for wide texts, where 255 stands for all that are above it. They leave the last characters to the caller.
PURE i64 re_skip_wide(P set, P data, i64 at, i64 to) {
#pragma nounroll
  for (; at + 16 <= to; at += 16) {
    Chunk c = saturated((u16*)data + at), row = look_up(CHUNK(set), c & 0x8f) | look_up(CHUNK(set + 16), (c ^ 0x80) & 0x8f);
    if (u64 outside = hits_of((row & look_up(CHUNK(set + 32), c >> 4)) == 0)) return at + first_of(outside);
  }
  return at;
}
PURE i64 re_seek_wide(P sets, P data, i64 at, i64 to) {
#pragma nounroll
  for (; at + 16 <= to; at += 16) {
    auto test = [&](u64 n) __attribute__((always_inline)) {
      Chunk c = saturated((u16*)data + at + n);
      return look_up(CHUNK(sets + 32 * n), c & 15) & look_up(CHUNK(sets + 32 * n + 16), c >> 4);
    };
    if (u64 found = hits_of((test(0) != 0) & (test(1) != 0) & (test(2) != 0))) return at + first_of(found);
  }
  return at;
}
INLINE B has_wide_members(const i32* run) { return run[1] > 12 && run[run[1] - 1] > 255; }
// Where the first member of a set of the interpreter is, or "to".
template<typename Unit> PURE i64 re_find_member(const i32* run, const Unit* units, i64 at, i64 to) {
  Chunk low = CHUNK(run + 4), high = CHUNK(run + 8), bits = { 1, 2, 4, 8, 16, 32, 64, 128 };
  if (sizeof(Unit) == 2 && has_wide_members(run)) high[15] |= 128;
#pragma nounroll
  for (; at + (sizeof(Unit) - 1) * 8 < to; at += 16) {
    Chunk c = saturated(units + at), place = (c >> 3 & 15) | (c & 128);
    u64 hits = hits_of(((look_up(low, place) | look_up(high, place ^ 128)) & look_up(bits, c & 7)) != 0) & (HIT_BITS == 1 ? ~0ul : ~0ul / 15);
    for (; hits; hits &= hits - 1) if (sizeof(Unit) == 1 || in_set(run, units[at + first_of(hits)])) return i64_min(at + first_of(hits), to);
  }
  while (at < to && !in_set(run, units[at])) at++;
  return i64_min(at, to);
}
INLINE i64 re_find_start(const i32* first, P s, i64 from, i64 last) {
  if (!first[2] || in_set(first, str_code(s, from))) return from;
  return from == last ? from + 1 : IS_WIDE(s) ? re_find_member(first, (u16*)DATA(s), from, last + 1) : re_find_member(first, (u8*)DATA(s), from, last + 1);
}

// Where the instructions end.
INLINE u64 re_end(const i32* code, u64 size) { return size - 1 - (code[size - 3] ? (code[size - 3] + 5) / 2 : 0); }
// A pattern is often made again with another flag or spelling. `compiled` has the end, the address and the last index of each program that has machine code.
static void re_adopt(P pattern, const u32* compiled) {
  for (u64 end = re_end((i32*)BYTES_OF(pattern), LEN(pattern)); *compiled; compiled += 3)
    if (*compiled == end && !memcmp(BYTES_OF(pattern), R_P(compiled[1]), 4 * end)) UNTYPED(u32, BYTES_OF(pattern) + 4ul * (LEN(pattern) - 1)) = UNTYPED(u32, R_P(compiled[1]) + 4ul * compiled[2]);
}

constexpr i32 YARR_MARK = 255;
static i64 yarr_search(P code, P s, i64 from, B sticky);
INLINE void note_search(P pattern, P s);
// Less than this also says how many positions to skip.
constexpr i64 RE_GO_ON = -2;
constexpr u64 RE_IS_INTERPRETED = 1ul << 40;
RARE i64 re_hand_over(const i32* code, u64 size_and_bits, P data, u64 origin_and_length, i64 from, i64 last);
// What src/patterns.ts knows of a compiled pattern. It is only worth finding out once a search has taken a while.
struct Shortcuts {
  // If the pattern fails behind this first repetition, it does from anywhere in it.
  const i32* lead;
  // The most characters between the start of a match and the end of the text.
  i64 farthest;
  B is_anchored, has_prefix, suits_wide, refers_back;
  char prefix[96];
};
OUTLINE Shortcuts re_study(const i32* code, u64 size) {
  // `offsets` has a bit for each number of characters below three that can have been matched so far.
  struct Fact { u32 farthest; u8 offsets; B is_instruction, is_anchored; };
  Fact* facts = (Fact*)memset(__builtin_alloca(size * sizeof(Fact)), 0, size * sizeof(Fact));
  Shortcuts out { code, 0, false, true, true };
  u32 sets[3][8] = {};
  auto is_set = [&](u64 pc) { return code[pc] == RE_RUN || code[pc] == RE_POINT; };
  auto successors = [&](u64 pc) -> std::array<u64, 2> {
    u64 next = pc + (is_set(pc) || code[pc] == RE_JUMP || code[pc] == RE_LOOK ? code[pc + 1] : 2);
    return { next, code[pc] == RE_FORK || code[pc] == RE_FORK_LAZY || code[pc] == RE_PEEK ? pc + code[pc + 1] : next };
  };
  while (*out.lead == RE_SAVE || (*out.lead == RE_BOUNDARY && out.lead[1] == 2)) out.lead += 2;
  const i32* set = out.lead + 2;
  B forks_to_set = (*out.lead == RE_FORK || *out.lead == RE_FORK_LAZY) && is_set(set - code) && set[2] == 1 && set[3] == 1;
  if (forks_to_set && set[set[1]] == RE_JUMP && set[set[1] + 1] == -2 - set[1]) out.lead = set;
  else if (*out.lead != RE_RUN || out.lead[3] != RE_UNBOUNDED) out.lead = 0;
  facts[0].offsets = 1;
  for (B grows = true; std::exchange(grows, false);)
    for (u64 pc = 0; pc < size; pc += is_set(pc) ? code[pc + 1] : code[pc] == RE_LOOK ? 3 : 2) {
      u32 op = code[pc], offsets = facts[pc].offsets, least = is_set(pc) ? code[pc + 2] : op == RE_CHAR, most = is_set(pc) ? code[pc + 3] : least, after = 0;
      facts[pc].is_instruction = true;
      if (op == RE_BACKREF) out.lead = 0, out.refers_back = true;
      if (offsets && (op == RE_MATCH || op == RE_BACKREF || op == RE_STEP)) out.has_prefix = offsets = 0;
      for (u32 n = 0; offsets && n <= most; n++, offsets = offsets << 1 & 7) {
        if (n >= least) after |= offsets;
        out.suits_wide &= op != RE_POINT;
        for (u32 at = 0; at < 3 && n < most && (is_set(pc) ? has_wide_members(code + pc) : code[pc + 1] > 255); at++) sets[at][7] |= offsets >> at << 31;
        for (u32 at = 0; at < 3 && n < most; at++)
          for (u32 word = 0; offsets >> at & 1 && word < 8; word++) sets[at][word] |= is_set(pc) ? code[pc + 4 + word] : (u32)(code[pc + 1] >> 5 == word) << (code[pc + 1] & 31);
      }
      if (after) for (u64 to : successors(pc)) grows |= to < pc && after & ~facts[to].offsets, facts[to].offsets |= after;
    }
  for (u64 pc = size; pc--;) {
    if (!facts[pc].is_instruction) continue;
    auto [a, b] = successors(pc);
    u32 op = code[pc], own = op == RE_RUN ? code[pc + 3] : op == RE_POINT ? 2 : op == RE_CHAR;
    B is_open = op == RE_MATCH || op == RE_BACKREF || a < pc;
    facts[pc].farthest = is_open || own == RE_UNBOUNDED ? INT32_MAX : op == RE_END && !code[pc + 1] ? 0 : i64_min(own + std::max(facts[a].farthest, facts[b].farthest), INT32_MAX);
    facts[pc].is_anchored = !is_open && ((op == RE_START && !code[pc + 1]) || (facts[a].is_anchored && facts[b].is_anchored));
  }
  for (u32 at = 0; at < 3 && out.has_prefix; at++)
    for (u32 high = 0; high < 16; high++) {
      char bit = out.prefix[32 * at + 16 + high] = 1 << (high & 7);
      for (u16 row = sets[at][high / 2] >> 16 * (high & 1); row; row &= row - 1) out.prefix[32 * at + __builtin_ctz(row)] |= bit;
    }
  out.suits_wide &= !((sets[0][7] & sets[1][7] & sets[2][7]) >> 31);
  return out.farthest = facts[0].farthest, out.is_anchored = facts[0].is_anchored, out;
}
// Looks for the longest text that every match has, and goes back over the characters that can be in front of it.
// Returns the first position at which a match may start, and in the upper half from where on it is worth asking again.
OUTLINE i64 re_require(const i32* code, P s, i64 from) {
  std::array<u32, 8> seen {}, at_start, before;
  u32 start = 0, best = 0, length = 0;
  for (i64 pc = 1 + code[2], optional_until = 0, count = 0; code[pc] != RE_MATCH;) {
    u32 op = code[pc], operand = code[pc + 1];
    if (op != RE_CHAR || pc < optional_until || operand > 255) count = 0;
    else if (!count++) start = pc, at_start = seen;
    if (count > length) best = start, length = count, before = at_start;
    B is_set = op == RE_RUN || op == RE_POINT;
    if (op == RE_CHAR && operand < 256) seen[operand >> 5] |= 1u << (operand & 31);
    for (u32 n = 0; n < 8 && (is_set || op == RE_BACKREF); n++) seen[n] |= is_set ? code[pc + 4 + n] : ~0u;
    if (op == RE_FORK || op == RE_FORK_LAZY || op == RE_PEEK || op == RE_JUMP) optional_until = i64_max(optional_until, pc + (i32)operand);
    pc += is_set || op == RE_LOOK ? operand : 2;
  }
  if (!length) return from | (i64)INT32_MAX << 32;
  // Not on the heap, since in parts an allocation could free the pattern.
  Sequence text { { IMMORTAL | STRING_TAG }, std::min(length, 32u), P_R(DESK.re_text), 0 };
  for (u32 n = 0; n < text.length; n++) DESK.re_text[n] = code[best + 2 * n + 1];
  i64 found = str_find_any(s, (P)&text, from), at = found;
  if (found < 0) return LEN(s) + 1l;
  for (u32 c; at > from && ((c = str_code(s, at - 1)) > 255 || before[c >> 5] >> (c & 31) & 1);) at--;
  // Such a text is common.
  return at | (at - from < 64 ? found + 1024 + 8 * best : found) << 32;
}
INLINE B re_attempt(const i32* code, P s, i64 from) {
  return (state.re_registers[1] = (IS_WIDE(s) ? re_run<u16> : re_run<u8>)(code, code + 1 + code[2], s, from)) >= 0 && re_budget >= 0;
}
// Some of the programs that have been handed over, which Yarr keeps compiled. Another may have that address by now.
// Yarr has had no quick answer for a text whose length is `hard_below` this. If waiting has not helped either, the next searches are `hasty`.
NO_ROOT struct Handed { const i32* code; struct YarrProgram* yarr; u32 hard_below, hasty; } re_handed[16];
// Whether the second part of this search's budget is the large one.
NO_ROOT B re_is_patient;
INLINE Handed& handed_at(const i32* code) { return re_handed[(u32)(u64)code * 0x9e3779b1 >> 28]; }
// About what it takes Yarr to compile the source, and to fill its table for the whole text. It comes in two parts, and the early one needs no table.
INLINE void re_grant(const i32* code, u64 size, P s, B is_early) {
  u64 weight = code[size - 2] < 0 ? size : std::min(size, 4ul * code[size - 3]);
  re_is_early = is_early;
  if (!is_early && re_is_patient) re_budget = 128 * (512 + size) + 256l * LEN(s);
  else re_budget = (handed_at(code).code == code ? std::max<u64>(1024, weight / 4) : 128 * (512 + weight)) + (is_early ? 16l : 64l) * LEN(s);
}
// The attempt at `from` has used up the budget. With RE_GO_ON, it is to be made again.
RARE i64 re_overspend(const i32* code, u64 size, P s, i64 from, i64 last) {
  i64 at = re_hand_over(code, RE_IS_INTERPRETED + 4 * size + 2 * IS_WIDE(s) + re_is_early, DATA(s), re_origin << 32 | LEN(s), from, last);
  if (at <= RE_GO_ON) re_grant(code, size, s, false), std::fill_n(state.re_registers, 2 * code[0], -1);
  return at;
}
// What a template without names stands for, at the match in the registers. Null if it or a piece is long, and so is better not copied.
static P re_expand(P how, P s, u64 groups) {
  if (LEN(how) > 64) return 0;
  const i32* range = state.re_registers;
  i64 start = text_begin(), at = start, done = 0, length = LEN(how);
  for (i64 sign = 0; sign + 1 < length; sign++) {
    if (str_code(how, sign) != '$') continue;
    u64 c = str_code(how, sign + 1), first = c - '0', second = sign + 2 < length ? str_code(how, sign + 2) - '0' : 10;
    B is_long = first < 10 && second < 10 && 10 * first + second < groups;
    u64 n = is_long ? 10 * first + second : first < 10 ? first : 0;
    if (n ? n >= groups : c != '$' && c != '&' && c != '`' && c != '\'') continue;
    at = text_copy_range(at, how, done, sign + (c == '$'));
    i64 from = c == '`' || c == '$' ? 0 : range[c == '\'' ? 1 : 2 * n], to = c == '$' ? 0 : c == '\'' ? (i64)LEN(s) : range[c == '`' ? 0 : 2 * n + 1];
    if (to - from > (i64)MAX_COPIED) return text_reset(start), nullptr;
    at = text_copy_range(at, s, from, to);
    done = (sign += 1 + is_long) + 1;
  }
  return text_end(start, text_copy_range(at, how, done, length));
}
// See "firstChoice" of src/patterns.ts.
static const i32* re_first_choice(const i32* pc, i64& offset) {
  for (;; pc += *pc == RE_RUN || *pc == RE_LOOK ? pc[1] : 2)
    if (*pc == RE_CHAR || (*pc == RE_RUN && pc[2] == pc[3])) offset += *pc == RE_RUN ? pc[2] : 1;
    else if (!(1 << *pc & (1 << RE_SAVE | 1 << RE_START | 1 << RE_END | 1 << RE_BOUNDARY | 1 << RE_LOOK | 1 << RE_TICK))) return pc;
}
// `from` is not the start of the text.
OUTLINE i64 re_search_far(const i32* code, u64 size, P s, i64 from, i64 last) {
  Shortcuts known = re_study(code + 1 + code[2], re_end(code, size) - 1 - code[2]);
  i64 required = 0, offset = 0;
  const i32* lead = re_first_choice(code + 1 + code[2], offset);
  re_behind_lead = *lead == RE_RUN && lead[3] == RE_UNBOUNDED && !known.refers_back ? lead + lead[1] : 0, re_lead_end = 0;
  for (from = i64_max(from, LEN(s) - known.farthest); from <= last && !known.is_anchored; from++) {
    if (from > required >> 32 && (from = (u32)(required = re_require(code, s, from))) > last) break;
    if (known.has_prefix && !IS_WIDE(s) && (from = re_seek(known.prefix, DATA(s), from, LEN(s) - 2l)) >= LEN(s) - 2l) break;
    if (known.has_prefix && known.suits_wide && IS_WIDE(s)) from = re_seek_wide(known.prefix, DATA(s), from, LEN(s) - 2l);
    if ((from = re_find_start(code + 1, s, from, last)) > last) break;
    if (re_attempt(code, s, from)) return state.re_registers[0] = from;
    if (re_budget < 0) {
      i64 at = re_overspend(code, size, s, from, last);
      if (at > RE_GO_ON) return at;
      from += RE_GO_ON - at - 1;
      continue;
    }
    if (!known.lead) {
      from = i64_max(from, re_lead_end - offset - 1);
      continue;
    }
    if (*known.lead == RE_RUN) while (from + 1 < LEN(s) && in_set(known.lead, str_code(s, from))) from++;
    else if (at_boundary(s, from, 2)) for (i64 to; (to = match_point(known.lead, s, from)) >= 0 && to < LEN(s);) from = to;
  }
  return -1;
}
// A program is its number of groups, a set with the characters a match can start with, the instructions,
// and the address of its compiled form or 0. In front of that may be the source in UTF-16, its length, and a bit for each letter among the flags.
OUTLINE i64 re_search(P pattern, P s, i64 from, B sticky) {
  flatten_first(s);
  if (UNLIKELY(((i32*)BYTES_OF(pattern))[1] == YARR_MARK)) return yarr_search(pattern, s, from, sticky);
  note_search(pattern, s);
  const i32 *code = (i32*)BYTES_OF(pattern), *first = code + 1, *start = first + first[1];
  for (int n = 2; n < 2 * code[0]; n++) state.re_registers[n] = -1;
  i64 last = LEN(s) - (i64)first[2];
  if (sticky || (*start == RE_START && !start[1])) last = i64_min(last, from);
  from = i64_max(from, 0);
  if (code[LEN(pattern) - 3]) re_grant(code, LEN(pattern), s, true), re_origin = from, re_flags = code[LEN(pattern) - 2];
  else re_budget = INT64_MAX;
  auto starts_with_anything = [&] { return *start == RE_RUN && start[3] == RE_UNBOUNDED && in_set(start, ' ') && in_set(start, 'a'); };
  for (i64 cost = 256 + 2 * LEN(pattern), patience = from + cost; from <= last; from++) {
    if (UNLIKELY(from > patience) && from + (starts_with_anything() ? 48 : cost) < last && LEN(pattern) < 1 << 16) return re_search_far(code, LEN(pattern), s, from, last);
    // The pattern may turn out to need none of the rest.
    i64 horizon = i64_min(last, from + 256 * cost), before = std::exchange(from, re_find_start(first, s, from, horizon));
    if (patience += (from - before) * 7 / 8; from > horizon) {
      from--;
      continue;
    }
    if (re_attempt(code, s, from)) return state.re_registers[0] = from;
    if (re_budget < 0) {
      i64 at = re_overspend(code, LEN(pattern), s, from, last);
      if (at > RE_GO_ON) return at;
      from += RE_GO_ON - at - 1;
    }
    patience -= starts_with_anything() ? 200 : 16;
  }
  return -1;
}
