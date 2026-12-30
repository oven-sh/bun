// clang-format off
// Properties that are found by key at run time.

// A key is an integer n as 2n + 1, a symbol, a string of the image, or a heap string that equals none of those.
// Every name that the program mentions is in the image, so it compares by address.
typedef Word<true> Key;
// Whether it is such a string. A symbol may be there too: see symbols.h.
INLINE B key_on_heap(Key key) { return !(key & 1) && key.word >= HEAP && LIKELY(TAG(R_P(key)) == STRING_TAG); }
INLINE B fits_key(i64 n) { return (u64)n + (1 << 30) < 1u << 31; }
// The integer of at most ten digits that prints as `s`, or INT64_MIN.
// Of up to eight digits in Latin-1, all at once. Otherwise -1.
INLINE i64 short_index(P s) {
  if (LEN(s) - 1 >= 8 || IS_WIDE(s) || (LEN(s) > 1 && *DATA(s) == '0')) return -1;
  u64 x = (UNTYPED(u64, DATA(s)) ^ 0x3030303030303030) << (64 - 8 * LEN(s));
  if ((x | (x + 0x0606060606060606)) & 0xf0f0f0f0f0f0f0f0) return -1;
  x = (x * 10 + (x >> 8)) & 0x00ff00ff00ff00ff;
  x = (x * 100 + (x >> 16)) & 0x0000ffff0000ffff;
  return (u32)(x * 10000 + (x >> 32));
}
PURE i64 spelled_integer(P s) {
  if (i64 n = short_index(s); n >= 0) return n;
  u64 sign = LEN(s) && str_code(s, 0) == '-';
  if (LEN(s) - sign - 1 >= 10 || (LEN(s) > 1 && str_code(s, sign) == '0')) return INT64_MIN;
  i64 value = 0;
  for (u64 n = sign; n < LEN(s); n++) {
    u64 digit = str_code(s, n) - '0';
    if (digit > 9) return INT64_MIN;
    value = value * 10 + digit;
  }
  return sign ? -value : value;
}
// The lane of a program that records. profile.ts has the other side.
static u32* marks;
INLINE void count_as_built(u32 cause) { state.counting = { cause ? 0 : 2u, !!cause, cause }; }
INLINE void note_use(u32 hash) {
  if (UNLIKELY(marks) && !state.counting.cause) marks[(hash * 0x9e3779b1 >> 7) % MARKS] = 1;
}
INLINE P find_atom_in(u32 table, u32 mask, P s, u32 hash) {
  for (u32 at = hash;; at++) {
    // The top of the hash is there too, so that a miss touches no other page.
    u32 entry = ((u32*)R_P(table))[at & mask];
    if (!entry) return 0;
    P atom = (P)IMAGE + 4 * ((entry >> 7) - 1);
    if ((entry & 127) == hash >> 22 && EXTRA(atom) >> 3 == hash && LEN(atom) == LEN(s) && str_matches(atom, s, 0)) return note_use(hash), atom;
  }
}
OUTLINE P find_rare_atom(P s, u32 hash) { return find_atom_in(program.rare_atoms, program.rare_atom_mask, s, hash) ?: s; }
// Those that no run of the profile has looked up have a table of their own, and a Bloom filter in front of it.
INLINE P find_atom(P s) {
  u32 hash = str_hash(s), mixed = hash * 0x9e3779b1;
  if (P atom = find_atom_in(program.atoms, program.atom_mask, s, hash)) return atom;
  if (!HAS_PARTS || !program.rare_atoms) return s;
  u32 word = ((u32*)R_P(program.atom_filter))[(u64)hash * program.atom_filter_size >> 29];
  return word >> (mixed >> 27) & word >> (mixed >> 22 & 31) & word >> (mixed >> 17 & 31) & word >> (mixed >> 12 & 31) & 1 ? find_rare_atom(s, hash) : s;
}
// Itself, or its equal in the image.
INLINE P interned(P s) { return (u64)s < HEAP ? s : UNLIKELY(LEN(s) == 1) ? str_unit(str_code(s, 0)) : find_atom(s); }

// A slice that needs no allocation if the program mentions it.
static P key_slice(P s, u64 from, u64 to) {
  static R recent[256];
  if (from >= to || to > LEN(s)) return EMPTY;
  R* guess = &recent[(str_code(s, from) * 31 + str_code(s, to - 1) * 7 + to - from) & 255];
  if (*guess && LEN(R_P(*guess)) == to - from && str_matches(s, R_P(*guess), from)) return R_P(*guess);
  P slice = str_excerpt(s, from, to), atom = interned(slice);
  // The records of a document share their keys, even if the program does not mention those.
  if ((u64)atom >= HEAP && (HAS_PARTS || EXTRA(atom) & VIEW)) return atom;
  return R_P(*guess = P_R(atom));
}
OUTLINE Key other_key(V name);
INLINE Key key_of(V name) {
  if (!V_is_ref(name)) return V_is_number(name) && V_i64(name) == V_f64(name) && fits_key(V_i64(name)) ? Key(2 * (u32)V_i64(name) + 1) : other_key(name);
  P s = V_P(name);
  if (TAG(s) != STRING_TAG) return name;
  if (UNLIKELY(LEN(s) && (u8)(*CHARS(s) - '-') <= '9' - '-') && fits_key(spelled_integer(s))) return 2 * (u32)spelled_integer(s) + 1;
  return P_R(interned(s));
}
OUTLINE Key other_key(V name) { return key_of(P_V(to_string(name))); }

// A set of keys in the image: a mask, then pairs of a key and a number that is not 0.
INLINE u32 key_hash(Key key) { return key * 0x9e3779b1 >> 7; }
INLINE u32 image_lookup(u32 set, Key key) {
  const u32* words = (u32*)R_P(set);
  for (u32 at = key_hash(key);; at++) {
    const u32* pair = words + 1 + 2 * (at & words[0]);
    if (pair[0] == key || !pair[0]) return pair[1];
  }
}

// What is not an integer is out of bounds as an index.
#define NO_INDEX ((u64)INT64_MIN)
OUTLINE u64 long_name_index(V name) {
  Key key = key_of(name);
  if (key & 1) return (i32)key.word >> 1;
  P s = R_P(key);
  u64 index = 0, digits = 0;
  if (TAG(s) == STRING_TAG && LEN(s) == 10)
    for (; digits < 10 && isASCIIDigit((u16)str_code(s, digits)); digits++) index = index * 10 + str_code(s, digits) - '0';
  return index >= 1000000000 && index < 0xffffffff ? index : NO_INDEX;
}

OUTLINE u64 any_name_index(V name) {
  if (is_string(name) && LEN(V_P(name))) {
    if (str_code(V_P(name), 0) > '9') return NO_INDEX;
    if (i64 n = short_index(V_P(name)); n >= 0) return n;
  }
  return long_name_index(name);
}
static u64 name_index(V name) {
  P s = V_P(name);
  if (!is_string(name) || !LEN(s) || is_rope(s) || IS_WIDE(s)) return any_name_index(name);
  u8 first = *DATA(s);
  return first > '9' ? NO_INDEX : LEN(s) == 1 && first >= '0' ? first - '0' : any_name_index(name);
}

// The image has hashes, so they can have no seed, and anyone can choose keys that collide. So a search only looks at so many
// neighbors in an index, and then takes steps that depend on the key and a secret.
INLINE u32 most_neighbors(void) { return STRESSING ? 2 : 64; }
[[clang::preserve_most]] RARE u32 stride_of(const u32* index, V key);
struct Probe {
  u32 *index, mask, hash, at = hash, stride = 1;
  [[gnu::always_inline]] u32& operator*() const { return index[at & mask]; }
  [[gnu::always_inline]] B step(void) { return UNLIKELY((at += stride) == hash + most_neighbors()); }
  [[gnu::always_inline]] void next(V key) { if (step()) stride = stride_of(index, key); }
  [[gnu::always_inline]] void next_for(Key key) { next(key_on_heap(key) ? +key : key.word + (1ul << ADDRESS_BITS)); }
  // From here on, the word of a deleted entry is used again. Or a key that comes and goes would leave a longer and longer trail.
  [[gnu::always_inline]] B is_far(void) const { return UNLIKELY(at - hash >= most_neighbors() / 2); }
};

// Side tables hold the properties that have no fixed offset, in insertion order. A deleted entry has no key.

typedef struct __attribute__((packed)) Entry { Key key; V value; } Entry;
// `seen` has the `key_bit` of each key, so that most misses need no search.
typedef struct __attribute__((packed, aligned(4))) Table { u32 length, capacity; R index; u64 seen; Entry entries[]; } Table;
typedef struct TableRef { R table; } TableRef;
#define TABLE(ref) ((Table*)R_P((ref)->table))
#define SMALL_TABLE 10
#define EACH_ENTRY(e, t) \
  if (t) \
    for (Entry* e = (t)->entries; e < (t)->entries + (t)->length; e++) \
      if (e->key)

// In place of a table, an object may have a tray of values, whose keys are in a table that never changes. See trays.h.
// The usual reads and stores take it for an empty table, with more room than any has.
typedef struct __attribute__((packed, aligned(4), may_alias)) Tray { u32 length; R keys; V values[]; } Tray;
static_assert(2 * MAX_LENGTH <= HEAP);
INLINE B is_tray(Table* t) { return UNLIKELY(t->capacity >= HEAP); }
INLINE B has_free_entry(Table* t) { return t->capacity - t->length - 1 < (u32)HEAP - 1; }
INLINE Table* keys_of(Table* t) { return t && is_tray(t) ? (Table*)R_P(((Tray*)t)->keys) : t; }
// Takes an entry of its keys.
INLINE V entry_value(Table* t, Entry* e) { return is_tray(t) ? ((Tray*)t)->values[e - keys_of(t)->entries] : e->value; }
INLINE void each_in_table(Table* t, auto visit) { EACH_ENTRY(e, keys_of(t)) visit(Key(e->key), entry_value(t, e)); }
OUTLINE u32 tray_set(TableRef*, Key, u32 hint, V);
OUTLINE void tray_delete(TableRef*, Key), end_tray(TableRef*);
// For the elements of an array.
INLINE void need_table(TableRef* ref) { if (ref->table && is_tray(TABLE(ref))) end_tray(ref); }

// "key_hash" with more bits above its 25, which a large index needs. Any more, and its words would pass for addresses.
INLINE u32 long_key_hash(Key key) { return key * 0x9e3779b1ul >> 7 & (MAX_LENGTH - 1); }
INLINE u32 entry_hash(Key key) { return key_on_heap(key) ? EXTRA(R_P(key)) >> 3 : long_key_hash(key); }
INLINE u64 key_bit(Key key) { return 1ul << (entry_hash(key) >> 19 & 63); }
// The engine compares a key once, however often it is looked up. Only a collection frees or moves a string that is not on the pile.
RARE B same_long_key(Key a, Key b) {
  NO_ROOT struct { Key a, b; u32 length; u64 collection; } equal[32];
  auto& known = equal[(a.word + b.word) * 0x9e3779b1u >> 27];
  if (known.a == a && known.b == b && known.length == LEN(R_P(a)) && known.length == LEN(R_P(b)) && known.collection == collections) return true;
  if (!str_equals(R_P(a), R_P(b))) return false;
  if (!((HEADER(R_P(a)) | HEADER(R_P(b))) & IS_PILED)) known = { a, b, LEN(R_P(a)), collections };
  return true;
}
INLINE B same_key(Key a, Key b) {
  return a == b || (key_on_heap(a) && key_on_heap(b) && entry_hash(a) == entry_hash(b) && (UNLIKELY(LEN(R_P(a)) > MAX_SMALL) ? same_long_key(a, b) : str_equals(R_P(a), R_P(b))));
}
INLINE u32 index_mask(Table* t) { return ~0u >> (__builtin_clz(t->capacity) - 1); }
// The index has offsets.
// The offset counts words, since a table may have over 4 GB.
INLINE Entry* entry_at(Table* t, u32 offset) { return (Entry*)((u32*)t + offset); }
static void index_insert(Table* t, Entry* e) {
  Probe at { (u32*)R_P(t->index), index_mask(t), entry_hash(e->key) };
  while (*at && (!at.is_far() || entry_at(t, *at)->key)) at.next_for(e->key);
  *at = ((P)e - (P)t) >> 2;
}
OUTLINE void index_table(Table* t) {
  u64 bytes = 4 * (index_mask(t) + 1ul);
  t->index = P_R((P)memset(alloc(bytes), 0, bytes)), note_store(&t->index);
  EACH_ENTRY(e, t) index_insert(t, e);
}
constexpr i64 NEEDS_INDEX = -2;
// From the first number of keys on, it is worth finding out that they are integers in ascending order. From the second, that beats an index even with gaps.
constexpr u32 MANY_KEYS = 1 << 12, MOST_INDEXED_IN_ORDER = 1 << 24;
// Behind so many of them, a few names are no reason for an index either.
constexpr u32 MIN_BEFORE_NAMES = 1 << 18, MAX_LAST_NAMES = 8;
// The position among such keys, or -1. Those at both ends are there, and this one is between them.
template<typename T> OUTLINE i64 search_in_order(const T* all, u64 count, Key key) {
  for (u64 low = 0, high = count - 1, round = 0;; round++) {
    if (high - low < 2) return all[low].key == key ? low : all[high].key == key ? high : -1;
    u64 n = std::clamp(low + (round & 1 ? (high - low) / 2 : (high - low) * (key.word - all[low].key.word) / (all[high].key.word - all[low].key.word)), low + 1, high - 1);
    if (!all[n].key || all[n].key == key) return all[n].key ? n : NEEDS_INDEX;
    (all[n].key.word < key.word ? low : high) = n;
  }
}
// A table of the heap with room for MANY_KEYS has a word behind its entries: how many of them are known to ascend.
#define ASCENDING_ENTRIES(t) UNTYPED(u32, (P)((t)->entries + (t)->capacity))
INLINE Table* table_alloc(u64 capacity, u64 seen) {
  u64 size = sizeof(Table) + capacity * sizeof(Entry) + 4 * (capacity >= MANY_KEYS);
  Table* t = (Table*)alloc(size);
  if (size > MAX_SMALL) note_rows((P)t, 0);
  *t = Table { 0, capacity, 0, seen };
  if (capacity >= MANY_KEYS) ASCENDING_ENTRIES(t) = 0;
  return t;
}
OUTLINE Entry* search_unindexed(Table*, Key);
OUTLINE Entry* table_search(Table* t, Key key) {
  if (t->length <= SMALL_TABLE) {
    EACH_ENTRY(e, t) if (same_key(key, e->key)) return e;
    return 0;
  }
  if (!t->index) return search_unindexed(t, key);
  for (Probe at { (u32*)R_P(t->index), index_mask(t), entry_hash(key) };; at.next_for(key)) {
    if (!*at) return 0;
    if (Entry* e = entry_at(t, *at); same_key(key, e->key)) return e;
  }
}
// As "search_ascending".
INLINE i64 search_ascending_entries(Table* t, Key key, u32 most_indexed = MOST_INDEXED_IN_ORDER) {
  const Entry* all = t->entries;
  u32 count = t->length, first = all->key.word;
  while (UNLIKELY(count > MIN_BEFORE_NAMES) && first & 1 && !(all[count - 1].key & 1) && t->length - count < MAX_LAST_NAMES)
    if (same_key(key, all[--count].key)) return count;
  u32 last = all[count - 1].key.word;
  if (count < MANY_KEYS || (u64)t < HEAP || !(first & last & 1)) return NEEDS_INDEX;
  for (u32 n = ASCENDING_ENTRIES(t) ?: 1; n < count; n++)
    if (!(all[n - 1].key & 1) || all[n].key.word <= all[n - 1].key.word) return NEEDS_INDEX;
  ASCENDING_ENTRIES(t) = count;
  if (!(key & 1) || key.word < first || key.word > last) return -1;
  for (u32 n : { (key.word - first) / 2, count - 1 }) if (n < count && all[n].key == key) return n;
  return count > most_indexed ? search_in_order(all, count, key) : NEEDS_INDEX;
}
OUTLINE Entry* search_unindexed(Table* t, Key key) {
  i64 n = search_ascending_entries(t, key);
  return n == NEEDS_INDEX ? index_table(t), table_search(t, key) : n < 0 ? 0 : t->entries + n;
}
// Where a key with this hash was last found. The records of a list have it in the same place.
static u8 key_places[256];
// For a key that is not on the heap. It ends in one of the three, so its caller needs no frame.
INLINE auto table_glance(Table* t, Key key, auto found, auto missing, auto unsure) {
  u32 hash = long_key_hash(key);
  if (!t || !(t->seen >> (hash >> 19 & 63) & 1)) return missing();
  u32 n = key & 1 ? key.word >> 1 : key_places[u8(hash >> 17)];
  if (n < t->length && t->entries[n].key == key) return found(t->entries + n);
  if (t->index) {
#pragma nounroll
    for (u32 at = hash, mask = index_mask(t); at != hash + std::min<u32>(4, most_neighbors()); at++) {
      u32 offset = ((u32*)R_P(t->index))[at & mask];
      if (!offset) return missing();
      Entry* e = entry_at(t, offset);
      if (e->key == key) return found(e);
    }
    return unsure();
  }
  if (t->length > 3 * SMALL_TABLE) return unsure();
#pragma nounroll
  for (n = 0; n < t->length; n++)
    if (t->entries[n].key == key) return key_places[u8(hash >> 17)] = n, found(t->entries + n);
  return missing();
}
INLINE Entry* table_find(Table* t, Key key) {
  if (key_on_heap(key)) return t && t->seen & key_bit(key) ? table_search(t, key) : 0;
  return table_glance(t, key, [](Entry* e) { return e; }, [] { return (Entry*)0; }, [=] { return table_search(t, key); });
}
OUTLINE V table_get_any(Table* t, Key key, u32 hint) {
  Entry* e = table_find(t, key);
  if (e) state.table_hints[hint] = e - t->entries;
  return e ? e->value : HOLE;
}
OUTLINE V tray_get(Table* tray, Key key, u32 hint) {
  Table* keys = (Table*)R_P(((Tray*)tray)->keys);
  Entry* e = table_find(keys, key);
  return e ? ((Tray*)tray)->values[state.table_hints[hint] = e - keys->entries] : HOLE;
}
OUTLINE V table_get_slow(Table* t, Key key, u32 hint) {
  if (!is_tray(t)) return table_get_any(t, key, hint);
  u32 n = state.table_hints[hint];
  return n < keys_of(t)->length && keys_of(t)->entries[n].key == key ? ((Tray*)t)->values[n] : tray_get(t, key, hint);
}
// How many of the first entries of one large table or shape are listed, so that counting them again takes no walk.
// Those before `first` are not, and those before `named` are no indices.
static struct Tally { const void* of; u32 walked, listed, first, named; } tally;
INLINE B is_text_key(Key key) { return key & 1 || (key && TAG(R_P(key)) == STRING_TAG); }
INLINE void forget_tally(const void* of) { if (UNLIKELY(tally.of == of)) tally.of = 0; }
INLINE u32 count_listed(const void* of, u32 count, auto is_listed) {
  auto now = tally.of == of ? tally : Tally { of };
#pragma nounroll
  while (now.walked < count) now.listed += is_listed(now.walked++);
  if (count > 16) tally = now;
  return now.listed;
}
INLINE B may_be_index(Key key) { return key & 1 || (LEN(R_P(key)) == 10 && isASCIIDigit(*DATA(R_P(key)))); }
// 0 if there is none, or if an index may come before it. `listed_at` gives a key or 0.
INLINE Key first_listed(const void* of, u32 count, auto listed_at) {
  Tally now = tally.of == of ? tally : Tally { of };
  while (now.named < count && !(listed_at(now.named) && may_be_index(listed_at(now.named)))) now.named++;
  while (now.first < count && !listed_at(now.first)) now.first++;
  if (count > 16) tally = now;
  return now.named == count && now.first < count ? listed_at(now.first) : Key(0);
}
INLINE void table_dealloc(Table* t) {
  forget_tally(t);
  if (t && t->index) dealloc(R_P(t->index));
  if ((u64)t >= HEAP) dealloc((P)t);
}
OUTLINE Table* table_grow(Table* t) {
  u64 capacity = 2;
  EACH_ENTRY(e, t) capacity += 2 + (t->length < 16);
  if (capacity >= 2 * MAX_LENGTH) die("out of memory: too many properties");
  // Just above a power of two, its index would be twice as large.
  Table* grown = table_alloc(capacity >> 24 ? std::bit_floor(capacity + capacity / 4) - 1 : capacity, t->seen);
  EACH_ENTRY(e, t) grown->entries[grown->length++] = *e;
  table_dealloc(t);
  return grown;
}
// Its object may be on the stack, in a loop that allocates nothing else. So this may collect, unlike other storage.
INLINE Table* table_new(u64 capacity) {
  if (UNLIKELY(until_collection < 0) && !HAS_PARTS) collect(AMID_OBJECT);
  return table_alloc(capacity, 0);
}
INLINE void entry_set(Entry* e, V value) { e->value = value, note_card((P)e + 4); }
INLINE void table_append(Table* t, Key key, u32 hint, V value) {
  t->seen |= key_bit(key);
  Entry* e = t->entries + (state.table_hints[hint] = t->length++);
  *e = Entry { key, value }, note_card(e), note_card((P)e + 4);
}
// These return 0, as a store that nothing has refused.
OUTLINE u32 table_set_any(TableRef* ref, Key key, u32 hint, V value) {
  Table* t = TABLE(ref);
  if (!t) t = table_new(5), note_store(ref), ref->table = P_R((P)t);
  else {
    if (is_tray(t)) return tray_set(ref, key, hint, value);
    if (Entry* found = table_find(t, key)) return state.table_hints[hint] = found - t->entries, entry_set(found, value), 0;
    if (t->length == t->capacity) note_store(ref), ref->table = P_R((P)(t = table_grow(t)));
  }
  table_append(t, key, hint, value);
  if (t->index) index_insert(t, &t->entries[t->length - 1]);
  return 0;
}
INLINE u32 table_set(TableRef* ref, Key key, u32 hint, V value) {
  Table* t = TABLE(ref);
  if (u32 bin = OF_WORDS + bin_of(sizeof(Table) + 5 * sizeof(Entry)); !t) {
    if (UNLIKELY(!has_cell(bin))) return table_set_any(ref, key, hint, value);
    u64 bit = key_bit(key);
    *(t = (Table*)take_from_run(bin)) = Table { 1, 5, 0, bit };
    t->entries[state.table_hints[hint] = 0] = Entry { key, value };
    return note_card(t->entries), note_card((P)t->entries + 4), note_card(ref), ref->table = P_R((P)t), 0;
  }
  if (t->seen & key_bit(key)) {
    if (u32 n = state.table_hints[hint]; n < t->length && t->entries[n].key == key) return entry_set(t->entries + n, value), 0;
  } else if (has_free_entry(t) && !t->index) return table_append(t, key, hint, value), 0;
  return table_set_any(ref, key, hint, value);
}
// For generated code, whose keys are not on the heap.
static void table_put(TableRef* ref, Key key, u32 hint, V value) {
  Table* t = TABLE(ref);
  if (u32 n = state.table_hints[hint]; t && n < t->length && t->entries[n].key == key) return entry_set(t->entries + n, value);
  key < HEAP ? table_set(ref, key, hint, value) : table_set_any(ref, key, hint, value);
}
static void table_delete(TableRef* ref, Key key) {
  if (ref->table && is_tray(TABLE(ref))) return tray_delete(ref, key);
  Entry* e = table_find(TABLE(ref), key);
  if (!e) return;
  if (tally.of == TABLE(ref) && e < TABLE(ref)->entries + tally.walked) tally.listed -= is_text_key(key);
  e->key = 0;
}
// An array keeps what is stored under a key that is no index in its side table.
OUTLINE V stray_get(Table* t, V name) {
  Key key = key_of(name);
  Entry* found = table_find(keys_of(t), key);
  return found ? entry_value(t, found) : HOLE;
}
// Elements that were appended are in order. This does not search.
INLINE Entry* guess_stray(Table* t, Key key) {
  if (!t || !t->index || !t->length) return 0;
  u32 n = t->length - 1 + (key.word >> 1) - (t->entries[t->length - 1].key.word >> 1);
  return n < t->length && t->entries[n].key == key ? t->entries + n : 0;
}
OUTLINE __attribute__((pure)) V stray_at(Table* own, Key key) {
  if (Entry* guessed = guess_stray(own, key)) return guessed->value;
  Table* t = keys_of(own);
  // It cannot make an index.
  if (i64 n; UNLIKELY(!t->index && t->length >= MANY_KEYS) && (n = search_ascending_entries(t, key, 0)) != NEEDS_INDEX) return n < 0 ? HOLE : entry_value(own, t->entries + n);
  Entry* found = t->index ? table_search(t, key) : 0;
  if (!t->index) EACH_ENTRY(e, t) if (e->key == key) found = e;
  return found ? entry_value(own, found) : HOLE;
}
OUTLINE void stray_set(TableRef* ref, V name, V value) {
  Key key = key_of(name);
  if (Entry* e = value == HOLE && tally.of != TABLE(ref) ? guess_stray(TABLE(ref), key) : 0) return (void)(e->key = 0);
  need_table(ref), value == HOLE ? table_delete(ref, key) : (void)table_set(ref, key, 0, value);
  if (Table* t = TABLE(ref); t && !t->index && t->length > 3 * SMALL_TABLE) index_table(t);
}
// A typed array has no property whose name spells a number.
static B spells_number(P s) {
  if (TAG(s) != STRING_TAG || !LEN(s) || str_code(s, 0) > 'N') return false;
  f64 value = parse_number(s, true);
  P spelling = !value && signbit(value) ? str_ascii("-0") : str_number(value);
  B same = LEN(s) == LEN(spelling) && str_matches(s, spelling, 0);
  return same;
}

// Sparse arrays. "far" is the length while there are elements in the side table, and otherwise 0.
enum { AS_R, AS_N32, AS_N, AS_V };
INLINE void far_store(P a, u64 rep, u64 index, V value) {
  u64 bits = rep == AS_R || rep == AS_V ? value : V_N(value);
  note_store(DATA(a) + (rep >= AS_N ? 8 : 4) * index);
  if (rep >= AS_N) UNTYPED(u64, DATA(a) + 8 * index) = bits;
  else if (rep == AS_R) UNTYPED(R, DATA(a) + 4 * index) = bits;
  else UNTYPED(u32, DATA(a) + 4 * index) = rep == AS_N32 && (i64)bits < INT64_MIN + 8 ? bits + (1u << 31) : bits;
}
static void far_pad(P a, u64 rep, u64 length) {
  array_reserve(a, length, rep >= AS_N ? 8 : 4);
  u64 from = std::exchange(LEN(a), length);
  if (from >= length) return;
  far_store(a, rep, from, HOLE);
  auto repeat = [=](auto* elements) { std::fill(elements + from + 1, elements + length, +elements[from]); };
  rep >= AS_N ? repeat((u64*)DATA(a)) : repeat((u32*)DATA(a));
}
// It stays as it is if there is no room.
static void far_gather(P a, TableRef* ref, u32* far, u64 rep) {
  if (*far > MAX_LENGTH || (*far > MAX_PADDED / 4 && cannot_get_pages_for((rep >= AS_N ? 9ul : 5ul) * *far))) return;
  need_table(ref), far_pad(a, rep, std::exchange(*far, 0));
  B is_empty = true;
  EACH_ENTRY(e, TABLE(ref)) {
    if (u64 index = e->key & 1 ? (i32)e->key.word >> 1 : -1; index < LEN(a)) far_store(a, rep, index, e->value), e->key = 0;
    else is_empty = false;
  }
  if (is_empty && ref->table) table_dealloc((Table*)R_P(std::exchange(ref->table, 0)));
}
static void far_set(P a, TableRef* ref, u32* far, u64 rep, u64 index, V value) {
  if (!*far && !is_far_index(index, LEN(a))) return far_pad(a, rep, index + 1), far_store(a, rep, index, value);
  // "stray_at" cannot make an index.
  if (Table* t = TABLE(ref); *far && index >= *far && index < 1 << 30 && value != HOLE && t && t->index && has_free_entry(t))
    table_append(t, 2 * index + 1, 0, value), index_insert(t, t->entries + t->length - 1);
  else stray_set(ref, f64_V(index), value);
  if (index < UINT32_MAX) *far = i64_max(*far, index + 1);
  if (!stays_far(*far, LEN(a), TABLE(ref)->length)) far_gather(a, ref, far, rep);
}
// The same for what can throw.
static B far_stores(P a, TableRef* ref, u32* far, u64 rep, u64 index, V value) {
  u64 size = rep >= AS_N ? 8 : 4;
  B fits = *far ? !TABLE(ref) || takes_far_element(*far, LEN(a), TABLE(ref)->length, size) : index < EXTRA(a) >> 2 || index > LEN(a) + 256 || index >= MAX_LENGTH || array_grows(a, index + 1, size);
  return fits && (far_set(a, ref, far, rep, index, value), true);
}
static void far_thin(P a, TableRef* ref, u32* far, u64 rep, u64 deleted) {
  auto thin = [&]<typename T>(T hole) {
    if (!is_thin(a, hole)) return;
    for (u64 n = MIN_FAR + 1; n < LEN(a); n++)
      if (T bits = ((T*)DATA(a))[n]; bits != hole) stray_set(ref, f64_V(n), rep == AS_N32 ? N_V(N32_N(bits)) : rep == AS_N ? N_V(bits) : sizeof(T) == 4 ? address_for((u32)bits) : bits), ((T*)DATA(a))[n] = hole;
    *far = i64_max(*far, LEN(a)), cut_thin(a, sizeof(T));
  };
  rep >= AS_N ? thin(((u64*)DATA(a))[deleted]) : thin(((u32*)DATA(a))[deleted]);
}
static void far_resize(P a, TableRef* ref, u32* far, u64, u64 length) {
  WTF::Vector<Key> removed;
  if (need_table(ref); length < *far) EACH_ENTRY(e, TABLE(ref)) {
    u64 index = e->key & 1 ? (i32)e->key.word >> 1 : name_index(e->key);
    if (index >= length && index < 0xffffffff) removed.append(e->key);
  }
  *far = (*far ? length > MIN_FAR + 1 && length > LEN(a) : is_far_length(a, length)) ? length : 0;
  for (Key key : removed) table_delete(ref, key);
}

OUTLINE V inherited_get(u32 members, V name) {
  Key key = key_of(name);
  V member = image_lookup(members, key);
  return member;
}

PURE i64 array_find(P list, P item) {
  const wchar_t *items = (wchar_t*)DATA(list), *found = LEN(list) ? wmemchr(items, word_for(P_R(item)), LEN(list)) : 0;
  return found ? found - items : -1;
}

// Another thread may be filling a buffer. glibc's SSE2 memchr reads twice, and may then return a place that never had the byte.
static i64 find_byte(const u8* bytes, u64 from, u64 to, u8 wanted, B is_last) {
  auto* found = (const volatile u8*)(is_last ? memrchr(bytes + from, wanted, to - from) : memchr(bytes + from, wanted, to - from));
  if (!found) return -1;
  if (LIKELY(found >= bytes + from && found < bytes + to && *found == wanted)) return found - bytes;
  for (u64 n = from; n < to; n++)
    if (u64 at = is_last ? to - 1 - (n - from) : n; ((const volatile u8*)bytes)[at] == wanted) return at;
  return -1;
}
PURE i64 array_find_integer(P list, i64 item, u64 size) {
  P items = is_typed(list) ? BYTES_OF(list) : DATA(list);
  if (size == 1) return (u64)item > 255 ? -1 : find_byte((u8*)items, 0, LEN(list), item, false);
  P found = (P)wmemchr((wchar_t*)items, item, LEN(list));
  return found ? (found - items) >> size / 2 : -1;
}
// For elements that have no single owner. It leaves a range with a `hole` alone, unless that is 0.
static B array_append(P out, P list, u64 from, u64 to, u64 size, u64 hole) {
  if (from > to || to > LEN(list) || LEN(out) + to - from > EXTRA(out) >> 2) return false;
  auto has_hole = [&]<typename T>(T* elements) {
    T found = 0;
    for (u64 n = from; n < to; n++) found |= elements[n] == (T)hole;
    return !!found;
  };
  if (hole && (size == 4 ? has_hole((u32*)DATA(list)) : has_hole((u64*)DATA(list)))) return false;
  note_stores(memcpy(DATA(out) + LEN(out) * size, DATA(list) + from * size, (to - from) * size), (to - from) * size);
  return LEN(out) += to - from, true;
}

// Reflection, for the classes that are accessed by computed key or enumerated.

enum { REP_B, REP_R, REP_i32, REP_N32, REP_i64, REP_N, REP_f64, REP_V };
enum { UNLISTED = 1, READ_ONLY = 2, PERMANENT = 4, ACCESSOR = 8, CLOSED = 16, PROTO_SETTER = 32 };
enum { IS_LITERAL = 2 };
typedef struct Member { Key key; u32 offset; u16 rep, flags; } Member;
typedef struct Description {
  // `index` leads from a key to its member. `builtins` has the keys of built-in prototypes, whose values are not compiled in.
  u32 members, index, builtins; R proto;
  u32 table, attributes;
  // The keys that an error does not list, and the flags of own properties that have no member. Either may be 0.
  u32 error, implicit;
  // Leads from some of the keys of `builtins` to what stands for their values.
  u32 inherited;
  // `delegate` is the offset of a prototype made at run time, or 0.
  u32 delegate;
  // The number of listed members and their keys. 0 if one of them may be an index, or for an error. With `loses_members`, all are listed.
  R listed;
  // Unless it is 0, a store under any key but this one meets no attributes and no prototype of the program.
  Key guarded;
  // The same for an object that has been given no attributes.
  Key guarded_at_first;
  // Whether it has no elements in its side table, which may then be a tray. It is IS_LITERAL if its objects may be those of records.h.
  u32 is_record;
  // Whether a member that has been deleted is no member of that object any more. Its key may come back in the side table.
  u32 loses_members;
  // Of a symbol or a bigint, even where all the rest is 0.
  u32 is_primitive;
} Description;
#define DESCRIPTIONS ((const Description*)R_P(program.descriptions))
// What an object is given under a computed "__proto__" is in its side table, under a key that is no string and is never listed.
// Nothing is inherited from it, since no read has the types of its members.
#define GIVEN_PROTOTYPE ((Key)program.descriptions)
INLINE const Description* DESCRIPTION(P o) {
  if (UNLIKELY(!DESCRIPTIONS[TAG(o)].index)) die("unsupported: a computed member of a host API");
  return &DESCRIPTIONS[TAG(o)];
}

INLINE V member_get(P o, const Member* m) {
  if (m->flags & ACCESSOR) dead_code();
  o += m->offset;
  if (LIKELY(m->rep == REP_R)) return UNTYPED(R, o);
  switch (m->rep) {
  case REP_B: return 2 + *o;
  case REP_i32: return i64_V(UNTYPED(i32, o));
  case REP_N32: return N_V(N32_N(UNTYPED(N32, o)));
  case REP_f64: return f64_V(UNTYPED(f64, o));
  case REP_V: return UNTYPED(V, o);
  }
  return N_V(UNTYPED(N, o));
}
INLINE B member_exists(P o, const Member* m) { return m->flags & ACCESSOR || member_get(o, m) != HOLE; }
static void member_set(P o, const Member* m, V value) {
  o += m->offset;
  switch (m->rep) {
  case REP_B: *o = value == 3; break;
  case REP_R: UNTYPED(R, o) = value, note_card(o); break;
  case REP_i32:
  case REP_N32: UNTYPED(N32, o) = N_N32(V_N(value)); break;
  case REP_f64: UNTYPED(f64, o) = V_f64(value); break;
  case REP_V: STORED(o) = value; break;
  default: UNTYPED(N, o) = V_N(value);
  }
}
INLINE B has_lost(P o, const Member* m) {
  if (LIKELY(!DESCRIPTIONS[TAG(o)].loses_members)) return false;
  P at = o + m->offset;
  return m->rep == REP_V ? UNTYPED(V, at) == HOLE : m->rep == REP_N ? UNTYPED(N, at) == V_N(HOLE) : UNTYPED(u32, at) == (m->rep == REP_R ? (u32)HOLE : (u32)N_N32(V_N(HOLE)));
}
#define EACH_MEMBER(m, o) \
  for (const Member* m = (Member*)R_P(DESCRIPTION(o)->members); m->key; m++) \
    if (!has_lost(o, m))
INLINE const Member* find_member(P o, const Description* d, Key key) {
  const Member* m = key_on_heap(key) ? 0 : (Member*)R_P(image_lookup(d->index, key));
  return m && !has_lost(o, m) ? m : 0;
}
INLINE const Member* find_member(P o, Key key) { return find_member(o, DESCRIPTION(o), key); }
INLINE TableRef* table_ref(P o) { return (TableRef*)(o + DESCRIPTION(o)->table); }
INLINE Table* table_or_tray(P o) { return DESCRIPTION(o)->table ? TABLE(table_ref(o)) : 0; }
// Of a tray, it only has the keys.
INLINE Table* table_of(P o) { return keys_of(table_or_tray(o)); }
#include "trays.h"
INLINE P prototype_of(P o) { return R_P(UNLIKELY(DESCRIPTION(o)->delegate) ? UNTYPED(R, o + DESCRIPTION(o)->delegate) : DESCRIPTION(o)->proto); }
// For a key that has found a member of a built-in prototype.
OUTLINE V given_or_inherited(P o, Key key, V member) {
  Entry* given = table_find(table_of(o), GIVEN_PROTOTYPE);
  if (!given || !(image_lookup(DESCRIPTION(o)->builtins, key) & PROTO_SETTER)) return member;
  return given->value == 1 ? 0 : given->value;
}
INLINE V builtin_member(P o, const Description* d, Key key) {
  V member = image_lookup(d->inherited, key);
  return UNLIKELY(member && d->table) ? given_or_inherited(o, key, member) : member;
}
INLINE V lookup(P o, Key key, B own, B presence, B skips_builtins = false) {
  for (;; o = prototype_of(o)) {
    const Member* m = find_member(o, key);
    Entry* e = m ? 0 : table_find(table_of(o), key);
    // A store under the same key often follows.
    if (e) state.table_hints[0] = e - table_of(o)->entries;
    V value = m ? (presence && member_exists(o, m) ? 0 : member_get(o, m)) : e ? entry_value(table_or_tray(o), e) : HOLE;
    if (value != HOLE || own) return value;
    if (prototype_of(o)) continue;
    if (key_on_heap(key)) return HOLE;
    if (UNLIKELY(key == DESCRIPTION(o)->guarded) && (e = table_find(table_of(o), GIVEN_PROTOTYPE))) return e->value == 1 ? HOLE : e->value;
    if (presence) return image_lookup(DESCRIPTION(o)->builtins, key) ? 0 : HOLE;
    return skips_builtins ? 0 : builtin_member(o, DESCRIPTION(o), key);
  }
}
enum { ANYWHERE, OWN, WITHOUT_BUILTINS };
// A loop over the keys of an object asks for the very same strings, in order. `name` is a reference.
INLINE i64 next_listed(const auto* entries, u32 count, V name) {
  static u32 last;
  for (u32 n : { last + 1, last, 0u }) if (n < count && entries[n].key == name) return last = n;
  return -1;
}
// As `key_of` for what is sure to be a name. Otherwise 0.
INLINE Key name_key(V name) { return is_string(name) && (u8)(*CHARS(V_P(name)) - '-') > '9' - '-' ? P_R(interned(V_P(name))) : 0; }
// Of a string or symbol of the image: whether it is its own key, which it is not if it spells an integer.
INLINE B is_own_key(P name) { return TAG(name) != STRING_TAG || (u8)(*DATA(name) - '-') > '9' - '-'; }
INLINE B is_in_image(V name) { return name - 16 < HEAP - 16; }
INLINE Key index_key(V name) { return V_is_number(name) && (u64)V_i64(name) < MAX_LENGTH && V_i64(name) == V_f64(name) ? 2 * V_i64(name) + 1 : 0; }
INLINE u32 implicit_flags(P o, Key key) { return UNLIKELY(DESCRIPTION(o)->implicit) ? image_lookup(DESCRIPTION(o)->implicit, key) : 0; }
// Reads a property, or tells whether there is one. Each of these only calls at its end, so the usual cases save no registers.
template<typename Result, B presence = std::is_same_v<Result, B>> struct Reflect {
  OUTLINE Result anywhere(P o, Key key, u32 mode) {
    V value = lookup(o, key, mode == OWN, presence, mode == WITHOUT_BUILTINS);
    return presence ? value != HOLE || implicit_flags(o, key) : value == HOLE ? 0 : value;
  }
  INLINE Result found(P o, Key key, u32 mode, V value) { return UNLIKELY(value == HOLE) ? anywhere(o, key, mode) : presence ? 1 : value; }
  // A store under the same key often follows.
  INLINE Result found(P o, Key key, u32 mode, Table* t, Entry* e) { return state.table_hints[0] = e - t->entries, found(o, key, mode, e->value); }
  OUTLINE Result not_own(P o, Key key, u32 mode) {
    const Description* d = &DESCRIPTIONS[TAG(o)];
    if ((mode != OWN && (d->proto || d->delegate || key == d->guarded)) || (presence && d->implicit)) return anywhere(o, key, mode);
    if (mode != ANYWHERE || key_on_heap(key)) return 0;
    return presence ? !!image_lookup(d->builtins, key) : builtin_member(o, d, key);
  }
  OUTLINE Result searched(P o, Key key, u32 mode, Table* t) {
    Entry* e = table_search(t, key);
    return e ? found(o, key, mode, t, e) : not_own(o, key, mode);
  }
  INLINE Result no_member(P o, Key key, u32 mode, const Description* d) {
    Table* t = d->table ? TABLE((TableRef*)(o + d->table)) : 0;
    return t ? in_table(o, key, mode, t) : not_own(o, key, mode);
  }
  OUTLINE Result hole(P o, Key key, u32 mode) { return DESCRIPTIONS[TAG(o)].loses_members ? no_member(o, key, mode, &DESCRIPTIONS[TAG(o)]) : anywhere(o, key, mode); }
  INLINE Result member(P o, Key key, u32 mode, V value) { return UNLIKELY(value == HOLE) ? hole(o, key, mode) : presence ? 1 : value; }
  OUTLINE Result in_member(P o, Key key, u32 mode, const Member* m) { return member(o, key, mode, member_get(o, m)); }
  OUTLINE Result in_tray(P o, Key key, u32 mode, Table* tray) {
    i64 n = next_listed(keys_of(tray)->entries, keys_of(tray)->length, key);
    V value = n < 0 ? tray_get(tray, key, 0) : ((Tray*)tray)->values[n];
    return value == HOLE ? not_own(o, key, mode) : presence ? 1 : value;
  }
  OUTLINE Result in_table(P o, Key key, u32 mode, Table* t) {
    if (is_tray(t)) return in_tray(o, key, mode, t);
    if (i64 n = !(key & 1) && t->length > SMALL_TABLE ? next_listed(t->entries, t->length, key) : -1; n >= 0) return found(o, key, mode, t, t->entries + n);
    return table_glance(t, key, [=](Entry* e) { return found(o, key, mode, t, e); }, [=] { return not_own(o, key, mode); }, [=] { return searched(o, key, mode, t); });
  }
  // The key is not on the heap. If it `is_name`, it may yet turn out to spell an integer.
  INLINE Result by_key(P o, Key key, u32 mode, B is_name) {
    const Description* d = &DESCRIPTIONS[TAG(o)];
    if (UNLIKELY(!d->index)) return anywhere(o, key, mode);
    if (const Member* m = (Member*)R_P(image_lookup(d->index, key))) {
      P at = o + m->offset;
      if (UNLIKELY(m->flags & ACCESSOR)) return anywhere(o, key, mode);
      if (LIKELY(m->rep == REP_R)) return member(o, key, mode, UNTYPED(R, at));
      return m->rep == REP_V ? member(o, key, mode, UNTYPED(V, at)) : m->rep == REP_i32 ? member(o, key, mode, i64_V(UNTYPED(i32, at))) : in_member(o, key, mode, m);
    }
    if (is_name && UNLIKELY(!is_own_key(R_P(key)))) return by_any(o, key, mode);
    return no_member(o, key, mode, d);
  }
  OUTLINE Result by_any(P o, V name, u32 mode) {
    Key key = key_of(name);
    if (!key_on_heap(key)) return by_key(o, key, mode, false);
    Table* t = table_or_tray(o);
    if (t && is_tray(t)) return in_tray(o, key, mode, t);
    Entry* e = table_find(t, key);
    return e ? found(o, key, mode, t, e) : not_own(o, key, mode);
  }
  OUTLINE Result by_integer(P o, Key key, u32 mode) {
    const Description* d = &DESCRIPTIONS[TAG(o)];
    if (!d->guarded || !d->listed) return by_key(o, key | 1, mode, false);
    // The class has no member with such a key.
    Table* t = d->table ? TABLE((TableRef*)(o + d->table)) : 0;
    if (t && is_tray(t)) return in_tray(o, key | 1, mode, t);
    return table_glance(t, key | 1, [=](Entry* e) { return found(o, key, mode, t, e); }, [=] { return presence ? not_own(o, key, mode) : Result(); }, [=] { return searched(o, key, mode, t); });
  }
  INLINE Result by_name(P o, V name, u32 mode) {
    if (LIKELY(is_in_image(name))) return by_key(o, name, mode, true);
    if (Key key = index_key(name)) return by_integer(o, key, mode);
    const Description* d = &DESCRIPTIONS[TAG(o)];
    Table* t = V_is_ref(name) && d->table ? TABLE((TableRef*)(o + d->table)) : 0;
    i64 n = t ? next_listed(t->entries, t->length, name) : -1;
    return n < 0 ? by_any(o, name, mode) : found(o, name, mode, t->entries[n].value);
  }
};
static V reflect_get(P o, V name, u32 mode) { return Reflect<V>::by_name(o, name, mode); }
// Those that end in "_at" take the key of an integer.
static V reflect_get_at(P o, Key key, u32 mode) { return Reflect<V>::by_integer(o, key, mode); }
static B reflect_has_at(P o, Key key, B own) { return Reflect<B>::by_integer(o, key, own ? OWN : ANYWHERE); }
static B reflect_has(P o, V name, B own) { return Reflect<B>::by_name(o, name, own ? OWN : ANYWHERE); }

// Attributes that differ between the objects of a class are in a second table, where WHOLE stands for every key.

#define WHOLE 2
INLINE TableRef* attributes_ref(P o) { return (TableRef*)(o + DESCRIPTION(o)->attributes); }
INLINE B has_attributes(P o) { return DESCRIPTION(o)->attributes && attributes_ref(o)->table; }
static u32 listed_flags(Table* t, Key key) {
  Entry *e = table_find(t, key), *whole = table_find(t, WHOLE);
  return (e ? e->value : 0) | (whole ? whole->value | CLOSED : 0);
}
INLINE u32 flags_of(P o, Key key, const Member* m) {
  u32 flags = m ? m->flags : 0;
  Table* t = DESCRIPTION(o)->attributes ? TABLE(attributes_ref(o)) : 0;
  if (UNLIKELY(t)) flags = (table_find(t, key) ? flags & ACCESSOR : flags) | listed_flags(t, key);
  // 1, or where the error has a boolean that is true if its constructor did not make the property. Only true is odd, however that is stored.
  u32 at = DESCRIPTION(o)->error ? image_lookup(DESCRIPTION(o)->error, key) : 0;
  return flags | (at && (at == 1 || !(o[at] & 1)) && !table_find(t, key) ? UNLISTED : 0);
}
OUTLINE B refuses_change(TableRef* attributes, V name, B exists, B deletes) {
  Key key = key_of(name);
  B refuses = listed_flags(TABLE(attributes), key) & (deletes ? exists * PERMANENT : exists ? READ_ONLY : READ_ONLY | CLOSED);
  if (deletes && !refuses) table_delete(attributes, key);
  return refuses;
}
static i64 get_attributes(P o, V name) {
  Key key = name ? key_of(name) : Key(WHOLE);
  u32 flags = flags_of(o, key, find_member(o, key)) | implicit_flags(o, key);
  return flags;
}
static void close_object(TableRef* attributes, u32 flags) { table_set(attributes, WHOLE, 0, (listed_flags(TABLE(attributes), WHOLE) | flags) & 7); }
static void set_attributes(P o, V name, u32 flags) {
  Key key = key_of(name);
  const Member* m = find_member(o, key);
  if (flags || (m && m->flags) || DESCRIPTION(o)->error) table_set(attributes_ref(o), key, 0, flags & 7);
  else table_delete(attributes_ref(o), key);
}

// The attributes of the property that a store would change or hide.
INLINE u32 flags_for_store(P o, Key key, const Member* m, B defines) {
  for (;; m = find_member(o = prototype_of(o), key)) {
    if (m ? m->flags || member_exists(o, m) : (DESCRIPTION(o)->attributes || prototype_of(o)) && table_find(table_of(o), key)) return flags_of(o, key, m);
    if (defines) return 0;
    if (prototype_of(o)) continue;
    u32 flags = image_lookup(DESCRIPTION(o)->builtins, key);
    return flags && !table_find(table_of(o), key) ? flags : 0;
  }
}
// These three return the flags that forbid the change, or 0.
OUTLINE u32 store_key(P o, Key key, V value, B defines) {
  const Member* own = find_member(o, key);
  u32 flags = flags_for_store(o, key, own, defines) & (READ_ONLY | ACCESSOR | PROTO_SETTER);
  if (UNLIKELY(flags)) {
    B is_prototype = value == 1 || (V_is_ref(value) && TAG(V_P(value)) != STRING_TAG && !DESCRIPTIONS[TAG(V_P(value))].is_primitive);
    if (flags & PROTO_SETTER && !own && DESCRIPTION(o)->table && value != P_V(o)) {
      Entry* given = table_find(table_of(o), GIVEN_PROTOTYPE);
      B has_setter = !given || given->value != 1;
      if (is_prototype || !has_setter) return table_set(table_ref(o), has_setter ? GIVEN_PROTOTYPE : key, 0, value), 0;
    }
    if (!(flags & PROTO_SETTER) || is_prototype) return flags;
  } else if (own) member_set(o, own, value);
  else if (DESCRIPTION(o)->table) set_entry(o, table_ref(o), key, value);
  else dead_code();
  return 0;
}
INLINE Key guarded_key(P o) {
  const Description* d = &DESCRIPTIONS[TAG(o)];
  return d->guarded ?: d->guarded_at_first && !UNTYPED(R, o + d->attributes) ? d->guarded_at_first : Key(0);
}
INLINE u32 store_plainly(P o, Key key, V value, B defines) {
  const Description* d = &DESCRIPTIONS[TAG(o)];
  if (Key guarded = guarded_key(o); !guarded || key == guarded) return store_key(o, key, value, defines);
  if (const Member* own = find_member(o, d, key)) return member_set(o, own, value), 0;
  if (!d->table) dead_code();
  return set_entry(o, (TableRef*)(o + d->table), key, value);
}
OUTLINE u32 reflect_set_at(P o, Key key, V value, B defines) { return store_plainly(o, key | 1, value, defines); }
OUTLINE u32 reflect_set_any(P o, V name, V value, B defines) { return store_plainly(o, key_of(name), value, defines); }
static u32 reflect_set(P o, V name, V value, B defines) {
  if (is_in_image(name) && is_own_key(V_P(name))) return store_plainly(o, name, value, defines);
  if (Key key = index_key(name)) return reflect_set_at(o, key, value, defines);
  return reflect_set_any(o, name, value, defines);
}
INLINE u32 copy_property(P to, Key key, V value, B defines) {
  if (UNLIKELY(has_attributes(to)) && flags_of(to, key, 0) & (lookup(to, key, true, true) == HOLE ? CLOSED : READ_ONLY)) return READ_ONLY;
  return store_plainly(to, key, value, defines);
}
// Fills the side table of a plain object that has none, with no searches.
INLINE B copy_at_once(P to, P from) {
  const Description *d = DESCRIPTION(to), *source = DESCRIPTION(from);
  if (!guarded_key(to) || !d->table || table_of(to) || !guarded_key(from) || !source->listed || to == from) return false;
  Table* given = table_or_tray(from);
  if (UNLIKELY(makes_trays) || (given && is_tray(given))) return false;
  u64 count = given ? given->length : 0;
  EACH_MEMBER(m, from) if (count++, m->flags) return false;
  if (count < 4 || lookup(from, guarded_key(to), true, true) != HOLE) return false;
  Table* t = table_new(count + 2);
  note_store(table_ref(to)), table_ref(to)->table = P_R((P)t);
  auto add = [&, has_members = ((Member*)R_P(d->members))->key](Key key, V value) __attribute__((always_inline)) {
    if (const Member* own = has_members ? find_member(to, key) : 0) return member_set(to, own, value);
    t->entries[t->length++] = Entry { key, value }, t->seen |= key_bit(key);
  };
  EACH_MEMBER(m, from) add(m->key, member_get(from, m));
  EACH_ENTRY(e, given) if (e->key != GIVEN_PROTOTYPE) add(e->key, e->value);
  return true;
}
OUTLINE u32 reflect_copy(P to, P from, B defines) {
  if (copy_at_once(to, from)) return 0;
  u32 refused = 0;
  EACH_MEMBER(m, from) if (!refused && !(flags_of(from, m->key, m) & UNLISTED)) refused = copy_property(to, m->key, member_get(from, m), defines);
  Table* t = table_of(from);
  EACH_ENTRY(e, t) if (!refused && e->key != GIVEN_PROTOTYPE && !(flags_of(from, e->key, 0) & UNLISTED)) refused = copy_property(to, e->key, entry_value(table_or_tray(from), e), defines);
  return refused;
}
OUTLINE void reflect_delete(P o, V name) {
  Key key = key_of(name);
  const Member* m = find_member(o, key);
  if (m) member_set(o, m, HOLE);
  else if (DESCRIPTION(o)->table) table_delete(table_ref(o), key);
}

enum { INHERITED = 1, ALSO_UNLISTED = 2, SYMBOLS = 4, ALSO_SYMBOLS = 8, ONLY_FIRST = 16 };
INLINE u64 key_position(Key key) {
  u64 n = key & 1 ? (i32)key.word >> 1 : TAG(R_P(key)) == STRING_TAG && LEN(R_P(key)) == 10 ? spelled_integer(R_P(key)) : -1;
  return n < UINT32_MAX ? n : UINT32_MAX;
}
template<typename T> static int by_position(const void* a, const void* b) { return key_position(UNTYPED(T, a)) < key_position(UNTYPED(T, b)) ? -1 : 1; }
INLINE void add_key(P out, P receiver, P holder, Key key, const Member* m, u32 mode) {
  if (!(mode & ALSO_SYMBOLS) && (!(key & 1) && TAG(R_P(key)) != STRING_TAG) != !!(mode & SYMBOLS)) return;
  if (!(mode & ALSO_UNLISTED) && flags_of(holder, key, m) & UNLISTED) return;
  for (; receiver != holder; receiver = prototype_of(receiver))
    if (lookup(receiver, key, true, true) != HOLE) return;
  UNTYPED(R, DATA(out) + 4ul * LEN(out)++) = key;
}
// For an object without attributes of its own, whose keys are all strings that cannot be indices.
INLINE B plain_keys(P out, P o) {
  const Description* d = DESCRIPTION(o);
  if (!d->listed || (d->attributes && attributes_ref(o)->table)) return false;
  Table* t = table_of(o);
  EACH_ENTRY(e, t) if (e->key & 1 || e->key == GIVEN_PROTOTYPE || TAG(R_P(e->key)) != STRING_TAG || (LEN(R_P(e->key)) == 10 && isASCIIDigit(*DATA(R_P(e->key))))) return false;
  u64 n = UNTYPED(u32, R_P(d->listed));
  array_reserve(out, LEN(out) + n + (t ? t->length : 0) + 4, 4);
  P keys = DATA(out) + 4ul * LEN(out);
  if (UNLIKELY(d->loses_members)) {
    n = 0;
    EACH_MEMBER(m, o) UNTYPED(Key, keys + 4 * n++) = m->key;
  } else copy_chunks(keys, R_P(d->listed) + 4, 4 * n);
  EACH_ENTRY(e, t) note_card(keys + 4 * n), UNTYPED(Key, keys + 4 * n++) = e->key;
  LEN(out) += n;
  return true;
}
OUTLINE void reflect_any_keys(P out, P receiver, u32 mode) {
  for (P o = receiver; o; o = mode & INHERITED ? prototype_of(o) : 0) {
    if (o == receiver && mode <= INHERITED && plain_keys(out, o)) continue;
    u64 start = LEN(out);
    Table* t = table_of(o);
    // A collection must not see an index that is no string yet.
    u64 most = t ? t->length : 0;
    EACH_MEMBER(m, o) most++;
    array_reserve(out, start + most, 4);
    // An accessor without an offset has its place in the table.
    EACH_MEMBER(m, o) if (m->offset) add_key(out, receiver, o, m->key, m, mode);
    EACH_ENTRY(e, t) if (e->key != GIVEN_PROTOTYPE) add_key(out, receiver, o, e->key, 0, mode);
    // Indices go first, in ascending order. The names keep theirs.
    P first = DATA(out) + 4 * start, end = DATA(out) + 4ul * LEN(out), names = end;
    for (P at = end - 4; at >= first; at -= 4) {
      Key key = UNTYPED(R, at);
      if (key_position(key) != UINT32_MAX) continue;
      UNTYPED(R, at) = UNTYPED(R, names -= 4);
      UNTYPED(R, names) = key;
    }
    if (names > first && !std::is_sorted((R*)first, (R*)names, [](R a, R b) { return key_position(a) < key_position(b); })) qsort(first, (names - first) / 4, 4, by_position<Key>);
    for (LEN(out) = start; first < end; note_store(first), first += 4, LEN(out)++)
      if (Key key = UNTYPED(R, first); key & 1) UNTYPED(R, first) = P_R(str_integer((i32)key.word >> 1));
    keep(P_V(o));
  }
}

// For a record that has just been parsed.
static void reflect_trim(P o) {
  if (LIKELY(!is_frugal) || TAG(o) >= program.tags || !OUTLINE_OF(o).tables[0]) return;
  auto* ref = (TableRef*)(o + OUTLINE_OF(o).tables[0]);
  Table* t = TABLE(ref);
  if (!t || !t->length || t->length == t->capacity || t->length > 64) return;
  if (makes_trays && OUTLINE_OF(o).element_size && make_tray(ref)) return;
  u64 size = sizeof(Table) + t->length * sizeof(Entry);
  Table* tight = (Table*)alloc(size);
  copy_bytes((P)tight, (P)t, size), tight->capacity = t->length, tight->index = 0, table_dealloc(t);
  note_store(ref), ref->table = P_R((P)tight);
}
// How many keys an object that is no array has, or -1 if it takes a list to tell.
static i64 reflect_count(P o) {
  const Description* d = &DESCRIPTIONS[TAG(o)];
  if (!d->index || !d->listed || (d->attributes && attributes_ref(o)->table)) return -1;
  Table* t = table_of(o);
  u32 members = d->loses_members ? 0 : UNTYPED(u32, R_P(d->listed));
  if (UNLIKELY(d->loses_members)) EACH_MEMBER(m, o) members++;
  return members + (t ? count_listed(t, t->length, [t](u32 n) { return is_text_key(t->entries[n].key); }) : 0);
}
// Adds nothing unless that is quick to find.
OUTLINE void reflect_first_key(P out, P o) {
  const Description* d = DESCRIPTION(o);
  if (!d->listed || (d->attributes && attributes_ref(o)->table)) return;
  Table* t = table_of(o);
  Key key = t ? first_listed(t, t->length, [t](u32 n) { return is_text_key(t->entries[n].key) ? t->entries[n].key : Key(0); }) : Key(0);
  if (UNLIKELY(d->loses_members)) {
    if (key || !t) EACH_MEMBER(m, o) { key = m->key; break; }
  } else if ((key || !t) && UNTYPED(u32, R_P(d->listed))) key = UNTYPED(Key, R_P(d->listed) + 4);
  if (key) array_reserve(out, LEN(out) + 1, 4), note_store(DATA(out) + 4ul * LEN(out)), UNTYPED(Key, DATA(out) + 4ul * LEN(out)++) = key;
}
OUTLINE void list_keys(P out, P o, u32 mode) {
  if (mode & ONLY_FIRST) return reflect_first_key(out, o);
  if (mode > INHERITED || (mode && prototype_of(o)) || !plain_keys(out, o)) reflect_any_keys(out, o, mode);
  if (Table* t = table_or_tray(o); UNLIKELY(t && t->length > 4 * LEN(out) + 64 && mode <= INHERITED && (u64)t >= HEAP)) note_store(table_ref(o)), table_ref(o)->table = P_R((P)table_grow(t));
}
static void reflect_keys(P out, P o, u32 mode) {
  const Description* d = &DESCRIPTIONS[TAG(o)];
  if (mode > INHERITED || !d->guarded || !d->listed || d->loses_members || (d->table && UNTYPED(R, o + d->table))) return list_keys(out, o, mode);
  // The object has the keys of its class and no others.
  u64 count = UNTYPED(u32, R_P(d->listed)), length = LEN(out);
  if (length + count + 4 > EXTRA(out) >> 2) return list_keys(out, o, mode);
  copy_chunks(DATA(out) + 4 * length, R_P(d->listed) + 4, 4 * count), LEN(out) = length + count;
}
