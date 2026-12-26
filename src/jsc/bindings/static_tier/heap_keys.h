// clang-format off
// Keys that the program makes or reads while it runs, and does not mention. See "Keys on the heap" in DESIGN.md.
//
// No site has one, and only the memos that add one. In a program in parts, or while a heap fills up, objects that keep getting the same ones share a shape all the same.
// Such a shape only has lasting keys: copies that never move or die, and of which each text has only one.

// Lasting keys

static struct { Key* index; u32 mask, count; } lasting_keys;
PROCESS_VARIABLES
// By hash, with the last two places where a shape had it. There are also the atoms that strings of the heap have turned out to spell.
static struct { Key key; u16 position, earlier; } recent_keys[256];
KEPT_VARIABLES
INLINE u32 hash_of_text(Key key) { return EXTRA(R_P(key)) >> 3; }
INLINE auto& recent_key(Address text) { return recent_keys[(EXTRA(text) >> 3) % std::size(recent_keys)]; }
// The lasting key or the atom with the text of that string of the heap, if a first look tells. Otherwise 0.
INLINE Key recognized_key(V name) {
  Key recent = recent_key(name).key;
  V key = recent;
  if (key == name) return recent;
  // That is the hash and the width.
  if (UNLIKELY(!key) || (EXTRA(key) ^ EXTRA(name)) & (~7u | WIDE) || UNLIKELY(LEN(key) != LEN(name))) return 0;
  if (UNLIKELY(LEN(name) > sizeof(Chunk) || IS_WIDE(name))) return is_same_short_text(V_P(key), V_P(name)) ? recent : Key(0);
  return UNLIKELY(hits_of((Chunk)(CHUNK(DATA(key)) != CHUNK(DATA(name))) & first_bytes(LEN(name)))) ? Key(0) : recent;
}
// Where the shape has that lasting key without attributes. Negative if a first look does not tell.
INLINE i64 guess_lasting_key(const Shape* s, Key key, V name) {
  for (u64 n : { recent_key(name).position, recent_key(name).earlier })
    if (LIKELY(n < s->count && UNTYPED(u64, PROPERTIES(s) + n) == key.word)) return n;
  return -1;
}
INLINE i64 note_position(Key lasting, u32 n) { return recent_key(lasting) = { lasting, (u16)n, recent_key(lasting).position }, n; }
INLINE void note_atom(V name, Key atom) {
  if (EXTRA(name) >> 3) recent_key(name).key = atom;
}
// Where it is, or would go.
static Key& place_of_lasting(Key key) {
  Probe at { (u32*)lasting_keys.index, lasting_keys.mask, hash_of_text(key) };
  while (*at && !same_key(key, *at)) at.next(key);
  return (Key&)*at;
}
[[clang::preserve_most]] OUTLINE Key search_lasting_keys(Key key) {
  Key found = place_of_lasting(key);
  return found ? recent_key(key).key = found : Key(0);
}
// The one with the same text, or 0.
INLINE Key lasting_key(Key key) {
  Key recent = recent_key(key).key;
  if (recent == key || (recent.word >= HEAP && hash_of_text(recent) == hash_of_text(key) && is_same_short_text(R_P(key), R_P(recent)))) return recent;
  return lasting_keys.count && lasting_keys.index[hash_of_text(key) & lasting_keys.mask] ? search_lasting_keys(key) : Key(0);
}
static void grow_lasting_keys(void) {
  std::span old(lasting_keys.index, lasting_keys.count ? lasting_keys.mask + 1 : 0);
  lasting_keys.mask = (2 * lasting_keys.mask + 1) | 63;
  lasting_keys.index = (Key*)calloc(lasting_keys.mask + 1, sizeof(Key));
  if (!lasting_keys.index) die("out of memory");
  for (Key key : old) if (key) place_of_lasting(key) = key;
  free(old.data());
}
// This does not collect.
RARE void add_lasting_key(P key) {
  if (3 * lasting_keys.count >= lasting_keys.mask) grow_lasting_keys();
  u32 bytes = LEN(key) << IS_WIDE(key), bin = bin_of(16 + bytes);
  if (!has_cell(bin)) next_run(bin, NEVER);
  P copy = take_from_run(bin);
  *(Sequence*)copy = Sequence { { IMMORTAL | STRING_TAG }, LEN(key), P_R(copy + 16), EXTRA(key) & ~VIEW };
  copy_bytes(copy + 16, DATA(key), bytes), make_permanent(copy), charge_for_shape(48 + bytes);
  place_of_lasting(P_R(copy)) = P_R(copy), lasting_keys.count++;
}

// Searching. These take any string of the heap that has its hash. One that is no key, since it spells an integer or the image has the same, is not found.

OUTLINE i64 search_shared_by_text(Shape* s, Key given) {
  Key key = lasting_key(given);
  if (!key) return -1;
  auto& [_, position, earlier] = recent_key(given);
  if (position < s->count && PROPERTIES(s)[position].key == key) return position;
  if (earlier < s->count && PROPERTIES(s)[earlier].key == key) return earlier;
  // It is about to be added.
  if (s->index && PROPERTIES((Shape*)R_P(s->index))[s->count].key == key) return position = s->count, -1;
  i64 n = search_in_strides(s, key);
  return n < 0 ? n : (earlier = position, position = n);
}
OUTLINE i64 compare_texts_from(const Shape* s, Key key, u32 n) {
  for (; n < s->count; n++) if (same_key(key, PROPERTIES(s)[n].key)) return n;
  return -1;
}
OUTLINE i64 search_unique_by_text(Shape* s, Key key) {
  u32 hash = hash_of_text(key);
  auto is_it = [=](Key other) __attribute__((always_inline)) { return other == key || (key_on_heap(other) && is_same_short_text(R_P(key), R_P(other))); };
  if (s->count > MAX_UNINDEXED_KEYS) return search_indexed(s, key, hash, is_it);
#pragma nounroll
  for (u32 n = 0; n < s->count; n++)
    if (Key other = PROPERTIES(s)[n].key; key_on_heap(other) && hash_of_text(other) == hash) return LIKELY(is_it(other)) ? n : compare_texts_from(s, key, n);
  return -1;
}
INLINE i64 search_by_text(Shape* s, Key key) { return s->flags & UNIQUE ? search_unique_by_text(s, key) : search_shared_by_text(s, key); }

// Which steps get a shape
//
// Anyone may have chosen the keys, and a shared shape is never freed. So a step has to be asked for a number of times first,
// and that number doubles with every few kilobytes that such shapes and their keys take. That leaves room for one more that is asked for often enough.

constexpr u32 FIRST_PRICE = 32, BYTES_PER_DOUBLING = 16 << 10, MAX_DOUBLINGS = 24, MAX_LASTING_LENGTH = 96;
static_assert(2 * MAX_LASTING_LENGTH <= MAX_SHORT_TEXT);
// A shared shape has no index, so an object with more keys is better off with a shape of its own.
constexpr u32 MAX_LATE_KEYS = 128;
// For how many of so many values a new record has room in its own cell. "follow" in json.h needs as many as it has read.
INLINE u32 room_for_record(u64 count) { return count <= MAX_LATE_KEYS ? count : 96; }
PROCESS_VARIABLES
static u32 bytes_of_late_shapes, bytes_of_free_shapes;
// A step takes a vote from another if both of its entries are taken, so those that never come again do not add up. With one entry, two steps could block each other for good.
// Neither half is large enough to look like an address.
static struct { u32 step, count; } votes_for_steps[256];
KEPT_VARIABLES
// A heap that fills up gets some for free.
static void charge_for_shape(u64 bytes) { (is_frugal && bytes_of_free_shapes < i64_min(state.used_pages * PAGE / 256, 2 << 20) ? bytes_of_free_shapes : bytes_of_late_shapes) += bytes; }
// While steps are made that have been earned together.
static B grants_steps;
INLINE B earns_shape(Shape* from, Key key, u32 flags) {
  if (UNLIKELY(grants_steps)) return true;
  if (from->count >= MAX_LATE_KEYS && flags != GAP && (from->has_heap_keys || key_on_heap(key))) return false;
  u32 step = (((u32)P_R((P)from) + flags) * 0x85ebca6b + entry_hash(key)) * 0x9e3779b1 >> 4, doublings = bytes_of_late_shapes / BYTES_PER_DOUBLING;
  auto &first = votes_for_steps[step >> 20], &second = votes_for_steps[step >> 12 & 255], &votes = first.step == step || (second.step != step && !first.count) ? first : second;
  if (votes.step != step && votes.count) return votes.count--, false;
  // Where a step has only just been granted, the next one is most likely as regular.
  u32 price = STRESSING ? 1 + step % 2 : is_late(from) && !from->index ? FIRST_PRICE / 8 : FIRST_PRICE;
  if (votes.step = step; doublings > MAX_DOUBLINGS || ++votes.count < price << doublings) return false;
  return votes.count = 0, true;
}
// The key has to be earned first, like the step.
OUTLINE Shape* transition_by_text(Shape* from, Key key, u32 flags) {
  if (Key lasting = lasting_key(key)) return latest_successor(from, lasting, flags) ?: find_transition(from, lasting, flags);
  if (LEN(R_P(key)) <= MAX_LASTING_LENGTH && earns_shape(from, key, flags)) add_lasting_key(R_P(key));
  return 0;
}
