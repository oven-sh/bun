// clang-format off
// The mover replaces a long string that has got old with a rope that has it compressed. See "Cold strings" in DESIGN.md.
//
// "left" and "right" are the two parts of a parcel, and "split" is the size in UTF-8, or 0 with a lone surrogate. To ropes.h it is a draft.
// - Between two jobs, any string of more than MAX_COPIED characters may become a rope again, unless it is pinned. It has its hash.
//   With thawed.h, one that has been compressed may do so in any collection.
// - Like the flat string that it was, it may be longer than its share of a sum or a draft.
// - No view has it as its owner, and nothing reads its characters during a collection until all references are mended.

// Each block has the first characters of the next too, so that every pair is whole in one, and every short text that is searched for.
INLINE u64 cold_block(void) { return STRESSING ? 1000 : COLD_BLOCK; }
INLINE u64 count_blocks(P s) { return (LEN(s) - 1) / cold_block() + 1; }
INLINE u64 length_of_block(P s, u64 n) { return std::min(LEN(s) - n * cold_block(), cold_block() + MAX_COPIED); }
// The characters of a string. Its end is in a second one, behind the mark again, since a cell of just any size would be a quarter empty.
struct __attribute__((packed, may_alias)) Parcel {
  static constexpr u32 MARK = 0xfd9cb51f;
  // The first byte of a block. Wide characters go to zstd as their low bytes and then their high ones.
  enum Method : char { ZSTD, BASE64 };
  // As "TextSize" has them. The last of the starts is the end.
  u32 mark, escaped_length, escaped_more_bytes, starts[];
};
INLINE const Parcel& parcel_of(P s) { return *(Parcel*)DATA(R_P(ROPE(s)->left)); }
// The rest of a block of base64, which has any padding, is kept as it is.
INLINE u64 count_quartets(u64 length) { return (length - 1) / 4; }

INLINE u64 bytes_of_text(P s) { return (u64)LEN(s) << IS_WIDE(s); }
#include "shelf.h"
INLINE B was_compressed(P s) { return has_objects(*PAGE_OF(s)) && is_compressed(s); }
constexpr u64 MIN_COMPRESSED = 768;
// It takes milliseconds to expand. So only a rest compresses it, and only once.
INLINE B is_tome(P s) { return bytes_of_text(s) >= HUGE_TEXT; }
constexpr u64 MAX_TOME = 16 << 20;
static B suits_compression(P s, B takes_tomes = false) {
  if (LEN(s) <= MAX_COPIED || EXTRA(s) & BUFFER || UNTYPED(u32, DATA(s)) == Parcel::MARK) return false;
  if (is_tome(s)) return takes_tomes && bytes_of_text(s) < MAX_TOME && !was_compressed(s);
  return STRESSING || bytes_of_text(s) >= MIN_COMPRESSED;
}

constexpr u64 BLOCK_ROOM = sizeof DESK.cold.bytes, PARCEL_ROOM = HUGE_TEXT + BLOCK_ROOM;
// Returns the end, or null.
static P pack_block(P out, P s, u64 n) {
  u64 length = length_of_block(s, n), wide = IS_WIDE(s), quartets = count_quartets(length);
  P from = DATA(s) + (n * cold_block() << wide), bytes = DESK.cold.bytes;
  for (u64 k = 0; wide && k < length; k++) bytes[k] = from[2 * k], bytes[length + k] = from[2 * k + 1];
  u64 size = Bun__StaticCodec__compress({ wide ? bytes : from, length << wide }, { out + 1, BLOCK_ROOM - 1 });
  // That is about as small, and ten times as fast to read. Padding or white space would make for fewer bytes.
  if (!wide && 3 * size > 2 * length)
    if (auto made = simdutf::base64_to_binary(from, 4 * quartets, bytes); !made.error && made.count == 3 * quartets)
      return *out = Parcel::BASE64, std::copy(from + 4 * quartets, from + length, std::copy_n(bytes, made.count, out + 1));
  return *out = Parcel::ZSTD, size ? out + 1 + size : 0;
}
// Of a flat string or a view. Returns the size of the parcel, or 0 if that saves too little.
static u64 pack_text(P room, P s) {
  Parcel& parcel = *(Parcel*)room;
  u64 count = count_blocks(s);
  P out = room + sizeof parcel + 4 * (count + 1);
  for (u64 n = 0; parcel.starts[n] = out - room, n < count; n++)
    if (!(out = pack_block(out, s, n)) || out - room > bytes_of_text(s) - bytes_of_text(s) / 8) return 0;
  TextSize size;
  size.add_escaped(s);
  return parcel.mark = Parcel::MARK, parcel.escaped_length = size.length, parcel.escaped_more_bytes = size.more_bytes, out - room;
}
// Going by a few blocks. Otherwise each rest would try all of it again.
static B may_shrink(P room, P s) {
  u64 size = 0, bytes = 0;
  for (u64 k = 0, n; n = k * count_blocks(s) / 4, k < 4; k++) size += (pack_block(room, s, n) ?: room + BLOCK_ROOM) - room, bytes += length_of_block(s, n) << IS_WIDE(s);
  return size < bytes - bytes / 5;
}
// What stands for the string once it is packed. The function makes a Latin-1 string of some bytes.
static Rope cold_rope(P s, P room, u64 size, auto make) {
  u64 cell = 16 + size, first = cell <= 1536 ? size : (cell > PAGE ? cell & -PAGE : std::bit_floor(cell)) - 16;
  if (first <= ((Parcel*)room)->starts[0]) first = size;
  R left = P_R(make(room, first)), right = first < size ? (UNTYPED(u32, room + first - 4) = Parcel::MARK, P_R(make(room + first - 4, size - first + 4))) : 0;
  return Rope { { { STRING_TAG }, LEN(s), 0, EXTRA(s) | VIEW }, left, right, size_to_keep(s), 0, COMPRESSED };
}

// Of unpacking so many characters, roughly in nanoseconds.
INLINE u64 cost_of(char method, u64 length) { return method == Parcel::BASE64 ? length / 16 : length + 3000; }
// Returns the cost.
static u64 unpack_block(P to, P s, u64 n) {
  if (is_collecting) die("a collection reads a compressed string");
  if (is_shelved(s)) return state.cold_key = 0, memcpy(to, shelved_characters(s) + (n * cold_block() << IS_WIDE(s)), length_of_block(s, n) << IS_WIDE(s)), 0;
  P first = R_P(ROPE(s)->left), bytes = DESK.cold.bytes;
  u64 start = parcel_of(s).starts[n], size = parcel_of(s).starts[n + 1] - start, length = length_of_block(s, n), wide = IS_WIDE(s), quartets = count_quartets(length);
  P from = DATA(first) + start;
  if (state.cold_key = 0; start + size > LEN(first)) {
    u64 here = i64_max((i64)LEN(first) - start, 0);
    from = (P)memcpy(wide ? DESK.cold.text : bytes, from, here), memcpy(from + here, DATA(R_P(ROPE(s)->right)) + 4 + (start + here - LEN(first)), size - here);
  }
  if (*from++ == Parcel::BASE64) return memcpy(to + simdutf::binary_to_base64(from, 3 * quartets, to), from + 3 * quartets, length - 4 * quartets), cost_of(Parcel::BASE64, length);
  if (!Bun__StaticCodec__expand({ from, size - 1 }, { wide ? bytes : to, length << wide })) die("out of memory");
  for (u64 k = 0; wide && k < length; k++) ((u16*)to)[k] = (u8)bytes[k] | bytes[length + k] << 8;
  return cost_of(Parcel::ZSTD, length);
}
// As "long_string", it leaves the runs alone. A page is its own until the next collection.
static P string_apart(u64 length, u32 wide) {
  static struct { u32 page, collections; } open[BINS];
  if (16 + (length << wide) > MAX_SMALL) return long_string(length, wide);
  u32 bin = bin_of(16 + (length << wide)), &n = open[bin].page;
  if (std::exchange(open[bin].collections, collections) != (u32)collections || SWEPT(state.pages[n]) == state.pages[n].carved) n = new_page(bin) - state.pages;
  P s = PAGE_START(n) + std::exchange(SWEPT(state.pages[n]), SWEPT(state.pages[n]) + state.pages[n].size);
  return *(Sequence*)s = Sequence { { STRING_TAG }, length, P_R(s + 16), wide }, s;
}
// In place of "uses": the reads since some collection, the sixteenths that slices have copied, and how often it has lately been expanded.
struct __attribute__((may_alias)) ColdUses { u16 reads : 5, collection : 3, sliced : 5, thaws : 3; };
INLINE ColdUses& cold_uses(P s) { return (ColdUses&)ROPE(s)->uses; }
// The expanded strings that still have their parcels. See thawed.h.
struct Thawed { u32 string, flat, left, right; };
NO_ROOT struct ThawedStrings {
  Thawed* items;
  u32 length, capacity;
  // In milliseconds of the thread, or 0.
  f64 paid_at;
  // Since the last collection, as "cost_of".
  u64 cost;
  std::span<Thawed> all(void) { return { items, length }; }
} thawed;
// So many take about as long as to compress the string anew. After that it stays flat.
constexpr u32 MAX_THAWS = 5, MAX_THAWED = 1 << 14;
INLINE B can_refreeze(void) {
  return program.refreezes && program.compresses_at_work && !program.tours && !the_bridge && !upper_size && !lean.is_on && !is_prebuilding && !has_finished && !doubts && !census && !FENCING && !FINDS_DANGLING;
}
static void keep_parcel(P s, P flat) {
  if (thawed.length == thawed.capacity) {
    SetForScope keeps(errno, +errno);
    u32 capacity = 2 * thawed.capacity ?: 64;
    auto* items = capacity > MAX_THAWED ? nullptr : (Thawed*)realloc(thawed.items, capacity * sizeof(Thawed));
    if (!items) return;
    thawed.items = items, thawed.capacity = capacity;
  }
  cold_uses(s).thaws++, thawed.items[thawed.length++] = { P_R(s), P_R(flat), ROPE(s)->left.word, ROPE(s)->right.word };
}
// Of a string that has just been flattened.
RARE __attribute__((preserve_most)) void drop_parcel(P s) { thawed.length -= thawed.length && thawed.all().back().string == P_R(s); }
INLINE void view_all_of(P s, P flat) { point_data(s, DATA(flat)), ROPE(s)->left = P_R(flat), ROPE(s)->right = 0; }
static void expand(P s) {
  if (is_shelved(s)) return take_from_shelf(s);
  B is_brief = can_refreeze() && cold_uses(s).thaws < MAX_THAWS && !is_tome(s);
  // Then the address of its end has to keep it too.
  P flat = string_apart(LEN(s) + is_brief, IS_WIDE(s));
  LEN(flat) = LEN(s), diary.expanded += bytes_of_text(s);
  for (u64 n = 0; n < count_blocks(s); n++) thawed.cost += is_brief * unpack_block(DATA(flat) + (n * cold_block() << IS_WIDE(s)), s, n);
  if (is_brief) keep_parcel(s, flat);
  view_all_of(s, flat), note_store(s + 16);
}

// Reading a string that stays compressed

// That gets about 0.5% of the time, and what is read beyond is expanded. The more a string saves for its cost, the more debt it may run up.
static i64 reading_credit;
static B has_reading_credit(P s) {
  static MonotonicTime paid_at;
  if (is_shelved(s)) return STRESSING && stress.seed ? stress.below(4) : shelf.has_been_full;
  if (!program.compresses_at_work) return false;
  if (STRESSING && stress.seed) return stress.below(16);
  if (reading_credit > 0) return true;
  auto now = MonotonicTime::now();
  reading_credit = i64_max(reading_credit, -(32 << 20)) + std::min(now - std::exchange(paid_at, now), 3_s).seconds() * (6 << 20);
  const Parcel& parcel = parcel_of(s);
  return -reading_credit < (i64)((bytes_of_text(s) - parcel.starts[count_blocks(s)]) * (4 << 20) / cost_of(((P)&parcel)[parcel.starts[0]], LEN(s)));
}
// As "is_seldom_read".
static B stays_cold(P s, u64 count) {
  auto& uses = cold_uses(s);
  if (uses.collection != collections % 8) uses.collection = collections, uses.reads = 0;
  return (uses.reads = std::min(uses.reads + 1 + 4 * count / LEN(s), MAX_USES)) < MAX_USES && has_reading_credit(s);
}
// Many slices take less room as views.
static B may_copy_cold(P s, u64 count) {
  auto& uses = cold_uses(s);
  return (uses.sliced = std::min(uses.sliced + 1 + 16 * count / LEN(s), 31ul)) < 31;
}
// For owners.h, once "thawed" is sorted by "flat". Each expansion may lead to more copies, where a flat string would have served all slices.
// So they get a quarter of it in all, apart from tiny ones.
static B may_copy_thawed(Marker& m, Address flat, u64 bytes) {
  auto all = thawed.all();
  auto t = std::ranges::lower_bound(all, flat, {}, &Thawed::flat);
  if (t == all.end() || t->flat != flat || !m.refreezes || m.is_dead(t->string)) return true;
  auto& uses = cold_uses(R_P(t->string));
  u64 share = (32 * bytes / bytes_of_text(R_P(flat)) + 1) / 2;
  return !share || (uses.sliced + share <= 4 && (uses.sliced += share));
}
// The characters from there to the end of their block, which is not within a pair. They last until another string is unpacked.
static Sequence cold_piece(P s, u64 from, B overlaps = false) {
  u64 n = from / cold_block(), skipped = from - n * cold_block(), key = collections << 52 | n << 32 | word_for(P_R(s));
  if (key != state.cold_key) reading_credit -= unpack_block(DESK.cold.text, s, n), state.cold_key = key;
  Sequence piece { {}, length_of_block(s, n) - skipped, P_R(DESK.cold.text + (skipped << IS_WIDE(s))), IS_WIDE(s) };
  if (u64 own = cold_block() - skipped; !overlaps && piece.length > own) piece.length = own + is_pair((P)&piece, own - 1);
  return piece;
}
// The part has at most MAX_COPIED characters.
static i64 find_in_cold(P s, P part, u64 from) {
  for (; from < LEN(s); from += cold_block() - from % cold_block()) {
    Sequence piece = cold_piece(s, from, true);
    if (i64 at = str_find_any((P)&piece, part, 0); at >= 0) return from + at;
  }
  return -1;
}
// As "write_draft".
static void write_cold(P s, u64 from, u64 to, auto take) {
  for (Sequence piece; from < std::min<u64>(to, LEN(s)); from += piece.length)
    if (piece = cold_piece(s, from), piece.length = std::min<u64>(piece.length, to - from); !take((P)&piece)) return;
}
// Escapes at most so many characters of a flat or compressed string, but no half of a pair, and advances the position.
INLINE P escape_some(P out, B wide, P s, u64& n, u64 end, u64 most) {
  Sequence piece;
  u64 from = n, count = end - n;
  if (UNLIKELY(is_rope(s)) && !n && !has_reading_credit(s)) flatten(s);
  if (UNLIKELY(is_rope(s))) piece = cold_piece(s, n), s = (P)&piece, from = 0, count = std::min<u64>(count, piece.length);
  if (count > most) count = most - is_pair(s, from + most - 1);
  return n += count, escape(out, wide, s, from, from + count);
}
void TextSize::add_escaped(P s) {
  if (UNLIKELY(is_rope(s)) && !is_shelved(s)) return (void)(length += parcel_of(s).escaped_length, more_bytes += parcel_of(s).escaped_more_bytes);
  P characters = UNLIKELY(is_rope(s)) ? shelved_characters(s) : DATA(s);
  IS_WIDE(s) ? add_escaped((u16*)characters, LEN(s)) : add_escaped((u8*)characters, LEN(s));
}

// When the mover compresses

// The bytes of old long strings, compressed or not.
static i64 old_text(void) {
  i64 bytes = 0;
  for (u64 n = first_own() / PAGE; n < page_top; n++)
    if (Page& page = state.pages[n]; page_state[n] != USED) continue;
    else if (!page.size) bytes += page.is_string && page.count * PAGE <= HUGE_TEXT && is_old(n * PAGE) ? page.count * PAGE : 0, n += page.count - 1;
    else if (page.bin < BINS && page.size >= MIN_COMPRESSED) bytes += count_bits(ripe_bits, n) * page.size;
  return bytes;
}
// The least of that since the last move, less what "note_freed_text" has counted. And when that move was.
static i64 text_after_move;
static MonotonicTime text_moved_at;
static u32 text_moves;
constexpr i64 MAX_TEXT_AT_WORK = 32 << 20;
// The bytes that a move may compress. That takes 50 ms at most, and about 2% of the time unless the program rests.
static i64 compression_credit(u32 reason) {
  if (!program.compresses || !program.has_ropes) return 0;
  if (!text_moved_at) text_moved_at = MonotonicTime::now();
  if (reason & TIGHTLY || STRESSING) return 16 << 20;
  if (!program.compresses_at_work) return 0;
  // A job that expands them all has the parcels too, which would be a new peak.
  if (reason & MOVING && old_text() > MAX_TEXT_AT_WORK) return 0;
  return std::min(MonotonicTime::now() - text_moved_at, 1_s).seconds() * (8 << 20);
}
// For what owners.h frees. It counts as if it had stayed, or a program that keeps parts of its texts would seldom get a move, which also merges strings and closes holes.
// A server needs that time for its clients.
static void note_freed_text(i64 bytes) { if (HAS_PARTS && (typed_at || !Natives::Network::hasAccepted)) text_after_move -= bytes; }
static B is_compression_due(void) {
  i64 step = (384 << 10) + marked_bytes / 32;
  if (compression_credit(0) < 2 * step) return false;
  // A run of under a second would spend several percent on that little.
  if (!text_moves && MonotonicTime::now() < text_moved_at + 1_s) step += 1536 << 10;
  i64 bytes = old_text();
  return bytes > (text_after_move = std::min(text_after_move, bytes)) + step && bytes <= MAX_TEXT_AT_WORK;
}

// For "Probe". It is odd, and so gets to every word. The mover calls this too, so it must not allocate.
[[clang::preserve_most]] RARE u32 stride_of(const u32* index, V key) {
  // The build has had no secret.
  if ((u64)index < HEAP + program.heap_size || !state.secrets[0]) return 1;
  auto add = [](u64 hash, u64 word) {
    auto product = (unsigned __int128)(hash ^ word) * (state.secrets[1] | 1);
    return (u64)product ^ (u64)(product >> 64);
  };
  u64 hash = state.secrets[0];
  if (!has_content(key)) return add(add(hash, key), 0) | 1;
  // One that has a hash is flat or compressed.
  P s = SHORT_TAG(key) == STRING_TAG ? V_P(key) : R_P(UNTYPED(R, key + 4)), text = is_rope(s) ? DESK.cold.text : DATA(s);
  SetForScope mayUnpack(is_collecting, false);
  for (u64 n = 0, at = 0; n < LEN(s); n++, at++) {
    if (is_rope(s) && n % cold_block() == 0) unpack_block(text, s, n / cold_block()), at = 0;
    hash = add(hash, IS_WIDE(s) ? ((u16*)text)[at] : (u8)text[at]);
  }
  return add(hash, 0) | 1;
}
// For "secretHashOf" in the prelude.
static i64 str_secret_hash(P s) { return flatten(s), stride_of((u32*)HEAP_END, P_V(s)) >> 3; }
static i64 num_secret_hash(f64 x) { return stride_of((u32*)HEAP_END, f64_V(purify(x + 0.0))) >> 3; }
