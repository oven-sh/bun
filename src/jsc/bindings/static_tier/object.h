// clang-format off
// Properties that are found by key at run time.

// A key is an integer n as 2n + 1, a string or symbol of the image, or a heap string that equals none of those.
// Every name that the program mentions is in the image, so it compares by address.
typedef u32 Key;
INLINE B key_on_heap(Key key) { return !(key & 1) && key >= HEAP; }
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
INLINE P find_atom_in(R table, u32 mask, P s, u32 hash) {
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
  if (!V_is_ref(name)) return V_is_number(name) && V_i64(name) == V_f64(name) && fits_key(V_i64(name)) ? 2 * V_i64(name) + 1 : other_key(name);
  P s = V_P(name);
  if (TAG(s) != STRING_TAG) return name;
  if (UNLIKELY(LEN(s) && (u8)(*CHARS(s) - '-') <= '9' - '-') && fits_key(spelled_integer(s))) return 2 * spelled_integer(s) + 1;
  return P_R(interned(s));
}
OUTLINE Key other_key(V name) { return key_of(P_V(to_string(name))); }

// A set of keys in the image: a mask, then pairs of a key and a number that is not 0.
INLINE u32 key_hash(Key key) { return key * 0x9e3779b1 >> 7; }
INLINE u32 image_lookup(R set, Key key) {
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
  if (key & 1) return (i32)key >> 1;
  P s = R_P(key);
  u64 index = 0, digits = 0;
  if (TAG(s) == STRING_TAG && LEN(s) == 10)
    for (; digits < 10 && isASCIIDigit((u16)str_code(s, digits)); digits++) index = index * 10 + str_code(s, digits) - '0';
  return index >= 1000000000 && index < 0xffffffff ? index : NO_INDEX;
}

static u64 name_index(V name) {
  if (is_string(name) && LEN(V_P(name))) {
    u16 first = str_code(V_P(name), 0);
    if (first > '9') return NO_INDEX;
    if (LEN(V_P(name)) == 1 && first >= '0') return first - '0';
    if (i64 n = short_index(V_P(name)); n >= 0) return n;
  }
  return long_name_index(name);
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
  [[gnu::always_inline]] void next_for(Key key) { next(key_on_heap(key) ? key : key + (1ul << 32)); }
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

INLINE u32 entry_hash(Key key) { return key_on_heap(key) ? EXTRA(R_P(key)) >> 3 : key_hash(key); }
INLINE u64 key_bit(Key key) { return 1ul << (entry_hash(key) >> 19 & 63); }
INLINE B same_key(Key a, Key b) {
  return a == b || (key_on_heap(a) && key_on_heap(b) && entry_hash(a) == entry_hash(b) && str_equals(R_P(a), R_P(b)));
}
INLINE u32 index_mask(Table* t) { return ~0u >> (__builtin_clz(t->capacity) - 1); }
static void index_insert(Table* t, Entry* e) {
  Probe at { (u32*)R_P(t->index), index_mask(t), entry_hash(e->key) };
  while (*at && (!at.is_far() || ((Entry*)R_P(*at))->key)) at.next_for(e->key);
  *at = P_R((P)e);
}
OUTLINE Entry* table_search(Table* t, Key key) {
  if (t->length <= SMALL_TABLE) {
    EACH_ENTRY(e, t) if (same_key(key, e->key)) return e;
    return 0;
  }
  if (!t->index) {
    u64 bytes = 4 * (index_mask(t) + 1ul);
    t->index = P_R((P)memset(alloc(bytes), 0, bytes)), note_store(&t->index);
    EACH_ENTRY(e, t) index_insert(t, e);
  }
  for (Probe at { (u32*)R_P(t->index), index_mask(t), entry_hash(key) };; at.next_for(key)) {
    Entry* e = (Entry*)R_P(*at);
    if (!e || same_key(key, e->key)) return e;
  }
}
INLINE Entry* table_find(Table* t, Key key) {
  if (!t || !(t->seen & key_bit(key))) return 0;
  if (key & 1 && key >> 1 < t->length && t->entries[key >> 1].key == key) return t->entries + (key >> 1);
  if (key_on_heap(key) || t->length > (t->index ? SMALL_TABLE : 3 * SMALL_TABLE)) return table_search(t, key);
  for (Entry* e = t->entries; e < t->entries + t->length; e++)
    if (e->key == key) return e;
  return 0;
}
OUTLINE V table_get_slow(Table* t, Key key, u32 hint) {
  Entry* e = table_find(t, key);
  if (e) state.table_hints[hint] = e - t->entries;
  return e ? e->value : HOLE;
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
  return now.named == count && now.first < count ? listed_at(now.first) : 0;
}
INLINE void table_dealloc(Table* t) {
  forget_tally(t);
  if (t && t->index) dealloc(R_P(t->index));
  if ((u64)t >= HEAP) dealloc((P)t);
}
OUTLINE Table* table_grow(Table* t) {
  u64 capacity = 2;
  EACH_ENTRY(e, t) capacity += 2 + (t->length < 16);
  Table* grown = (Table*)alloc(sizeof(Table) + capacity * sizeof(Entry));
  *grown = Table { 0, capacity, 0, t->seen };
  EACH_ENTRY(e, t) grown->entries[grown->length++] = *e;
  table_dealloc(t);
  return grown;
}
// Its object may be on the stack, in a loop that allocates nothing else. So this may collect, unlike other storage.
INLINE Table* table_new(u64 capacity) {
  if (UNLIKELY(until_collection < 0) && !HAS_PARTS) collect(AMID_OBJECT);
  Table* t = (Table*)alloc(sizeof(Table) + capacity * sizeof(Entry));
  return *t = Table { 0, capacity }, t;
}
OUTLINE void table_set_any(TableRef* ref, Key key, u32 hint, V value) {
  Table* t = TABLE(ref);
  if (!t) t = table_new(5), note_store(ref), ref->table = P_R((P)t);
  else {
    u32 n = state.table_hints[hint];
    Entry* found = n < t->length && t->entries[n].key == key ? &t->entries[n] : table_find(t, key);
    if (found) {
      STORED((P)found + 4) = value;
      return;
    }
    if (t->length == t->capacity) note_store(ref), ref->table = P_R((P)(t = table_grow(t)));
  }
  note_stores(t->entries + t->length, sizeof(Entry));
  t->entries[state.table_hints[hint] = t->length++] = Entry { key, value };
  t->seen |= key_bit(key);
  if (t->index) index_insert(t, &t->entries[t->length - 1]);
}
INLINE void table_set(TableRef* ref, Key key, u32 hint, V value) {
  Table* t = TABLE(ref);
  u64 bit = key_bit(key);
  if (u32 bin = bin_of(sizeof(Table) + 5 * sizeof(Entry)); !t && has_cell(bin)) note_store(ref), ref->table = P_R((P)&(*(t = (Table*)take_from_run(bin)) = Table { 0, 5 }));
  if (!t || t->seen & bit || t->length == t->capacity || t->index) return table_set_any(ref, key, hint, value);
  t->seen |= bit;
  note_stores(t->entries + t->length, sizeof(Entry));
  t->entries[state.table_hints[hint] = t->length++] = Entry { key, value };
}
static void table_delete(TableRef* ref, Key key) {
  Entry* e = table_find(TABLE(ref), key);
  if (!e) return;
  if (tally.of == TABLE(ref) && e < TABLE(ref)->entries + tally.walked) tally.listed -= is_text_key(key);
  e->key = 0;
}
// An array keeps what is stored under a key that is no index in its side table.
OUTLINE V stray_get(Table* t, V name) {
  Key key = key_of(name);
  Entry* found = table_find(t, key);
  return found ? found->value : HOLE;
}
OUTLINE __attribute__((pure)) V stray_at(Table* t, Key key) {
  Entry* found = t->index ? table_search(t, key) : 0;
  if (!t->index) EACH_ENTRY(e, t) if (e->key == key) found = e;
  return found ? found->value : HOLE;
}
OUTLINE void stray_set(TableRef* ref, V name, V value) {
  Key key = key_of(name);
  value == HOLE ? table_delete(ref, key) : table_set(ref, key, 0, value);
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
  else UNTYPED(u32, DATA(a) + 4 * index) = rep == AS_N32 && (i64)bits < INT64_MIN + 8 ? bits + (1u << 31) : bits;
}
static void far_pad(P a, u64 rep, u64 length) {
  array_reserve(a, length, rep >= AS_N ? 8 : 4);
  for (u64 n = std::exchange(LEN(a), length); n < length; n++) far_store(a, rep, n, HOLE);
}
static void far_gather(P a, TableRef* ref, u32* far, u64 rep) {
  if (*far > MAX_LENGTH) die("unsupported: an array of more than 2^29 elements in a built-in");
  far_pad(a, rep, std::exchange(*far, 0));
  B is_empty = true;
  EACH_ENTRY(e, TABLE(ref)) {
    if (u64 index = e->key & 1 ? (i32)e->key >> 1 : -1; index < LEN(a)) far_store(a, rep, index, e->value), e->key = 0;
    else is_empty = false;
  }
  if (is_empty && ref->table) table_dealloc((Table*)R_P(std::exchange(ref->table, 0)));
}
static void far_set(P a, TableRef* ref, u32* far, u64 rep, u64 index, V value) {
  if (!*far && !is_far_index(index, LEN(a))) return far_pad(a, rep, index + 1), far_store(a, rep, index, value);
  stray_set(ref, f64_V(index), value);
  if (index < UINT32_MAX) *far = i64_max(*far, index + 1);
  if (!is_far(*far, LEN(a), TABLE(ref)->length)) far_gather(a, ref, far, rep);
}
static void far_resize(P a, TableRef* ref, u32* far, u64, u64 length) {
  WTF::Vector<Key> removed;
  if (length < *far) EACH_ENTRY(e, TABLE(ref)) {
    u64 index = e->key & 1 ? (i32)e->key >> 1 : name_index(e->key);
    if (index >= length && index < 0xffffffff) removed.append(e->key);
  }
  *far = (*far ? length > MIN_FAR + 1 && length > LEN(a) : is_far_length(length, LEN(a))) ? length : 0;
  for (Key key : removed) table_delete(ref, key);
}

OUTLINE V inherited_get(R members, V name) {
  Key key = key_of(name);
  V member = image_lookup(members, key);
  return member;
}

PURE i64 array_find(P list, P item) {
  const wchar_t *items = (wchar_t*)DATA(list), *found = LEN(list) ? wmemchr(items, P_R(item), LEN(list)) : 0;
  return found ? found - items : -1;
}

PURE i64 array_find_integer(P list, i64 item, u64 size) {
  P found = size == 1 ? (u64)item > 255 ? 0 : (P)memchr(DATA(list), item, LEN(list)) : (P)wmemchr((wchar_t*)DATA(list), item, LEN(list));
  return found ? (found - DATA(list)) >> size / 2 : -1;
}
// For elements that own nothing.
static B array_append(P out, P list, u64 from, u64 to, u64 size) {
  if (from > to || to > LEN(list) || LEN(out) + to - from > EXTRA(out) >> 2) return false;
  note_stores(memcpy(DATA(out) + LEN(out) * size, DATA(list) + from * size, (to - from) * size), (to - from) * size);
  return LEN(out) += to - from, true;
}

// Reflection, for the classes that are accessed by computed key or enumerated.

enum { REP_B, REP_R, REP_i32, REP_N32, REP_i64, REP_N, REP_f64, REP_V };
enum { UNLISTED = 1, READ_ONLY = 2, PERMANENT = 4, ACCESSOR = 8, CLOSED = 16, PROTO_SETTER = 32 };
typedef struct Member { Key key; u32 offset; u16 rep, flags; } Member;
typedef struct Description {
  // `index` leads from a key to its member. `builtins` has the keys of built-in prototypes, whose values are not compiled in.
  R members, index, builtins, proto;
  u32 table, attributes;
  // The keys that an error does not list, and the flags of own properties that have no member. Either may be 0.
  R error, implicit;
  // Leads from some of the keys of `builtins` to what stands for their values.
  R inherited;
  // `delegate` is the offset of a prototype made at run time, or 0.
  u32 delegate;
  // The number of listed members and their keys. 0 if one of them may be an index, or for an error.
  R listed;
  // Unless it is 0, a store under any key but this one meets no attributes and no prototype of the program.
  Key guarded;
  u32 padding[4];
} Description;
#define DESCRIPTIONS ((const Description*)R_P(program.descriptions))
// What a plain object is given under a computed "__proto__" is in its side table, under a key that is no string and is never listed.
// Nothing is inherited from it, since no read has the types of its members.
#define GIVEN_PROTOTYPE ((Key)program.descriptions)
INLINE const Description* DESCRIPTION(P o) {
  if (UNLIKELY(!DESCRIPTIONS[TAG(o)].index)) die("unsupported: a computed member of a host API");
  return &DESCRIPTIONS[TAG(o)];
}
#define EACH_MEMBER(m, o) for (const Member* m = (Member*)R_P(DESCRIPTION(o)->members); m->key; m++)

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
  case REP_R: UNTYPED(R, o) = value, note_store(o); break;
  case REP_i32:
  case REP_N32: UNTYPED(N32, o) = N_N32(V_N(value)); break;
  case REP_f64: UNTYPED(f64, o) = V_f64(value); break;
  case REP_V: STORED(o) = value; break;
  default: UNTYPED(N, o) = V_N(value);
  }
}
INLINE const Member* find_member(P o, Key key) { return DESCRIPTION(o), key_on_heap(key) ? 0 : (Member*)R_P(image_lookup(DESCRIPTION(o)->index, key)); }
INLINE TableRef* table_ref(P o) { return (TableRef*)(o + DESCRIPTION(o)->table); }
INLINE Table* table_of(P o) { return DESCRIPTION(o)->table ? TABLE(table_ref(o)) : 0; }
INLINE P prototype_of(P o) { return R_P(UNLIKELY(DESCRIPTION(o)->delegate) ? UNTYPED(R, o + DESCRIPTION(o)->delegate) : DESCRIPTION(o)->proto); }
INLINE V lookup(P o, Key key, B own, B presence, B skips_builtins = false) {
  for (;; o = prototype_of(o)) {
    const Member* m = find_member(o, key);
    Entry* e = m ? 0 : table_find(table_of(o), key);
    // A store under the same key often follows.
    if (e) state.table_hints[0] = e - table_of(o)->entries;
    V value = m ? (presence && member_exists(o, m) ? 0 : member_get(o, m)) : e ? e->value : HOLE;
    if (value != HOLE || own) return value;
    if (prototype_of(o)) continue;
    if (key_on_heap(key)) return HOLE;
    if (UNLIKELY(key == DESCRIPTION(o)->guarded) && (e = table_find(table_of(o), GIVEN_PROTOTYPE))) return e->value == 1 ? HOLE : e->value;
    if (presence) return image_lookup(DESCRIPTION(o)->builtins, key) ? 0 : HOLE;
    return skips_builtins ? 0 : image_lookup(DESCRIPTION(o)->inherited, key);
  }
}
enum { ANYWHERE, OWN, WITHOUT_BUILTINS };
// A loop over the keys of an object asks for the very same strings, in order. `name` is a reference.
INLINE i64 next_listed(const auto* entries, u32 count, V name) {
  static u32 last;
  for (u32 n : { last + 1, last, 0u }) if (n < count && entries[n].key == name) return last = n;
  return -1;
}
// The own property under a name, if it is quick to find. One of the image is its own key, unless it spells an integer.
INLINE V quick_get(P o, V name) {
  const Description* d = &DESCRIPTIONS[TAG(o)];
  if (!V_is_ref(name) || !d->index) return HOLE;
  if (const Member* m = name < HEAP ? (Member*)R_P(image_lookup(d->index, name)) : 0) return m->flags & ACCESSOR ? HOLE : m->rep == REP_R ? UNTYPED(R, o + m->offset) : m->rep == REP_V ? UNTYPED(V, o + m->offset) : m->rep == REP_i32 ? i64_V(UNTYPED(i32, o + m->offset)) : HOLE;
  Table* t = d->table ? TABLE((TableRef*)(o + d->table)) : 0;
  if (!t) return HOLE;
  if (t->length > SMALL_TABLE || name >= HEAP) {
    i64 n = next_listed(t->entries, t->length, name);
    return n < 0 ? HOLE : t->entries[n].value;
  }
  for (u32 n = 0; t->seen & key_bit(name) && n < t->length; n++)
    if (t->entries[n].key == name) return t->entries[n].value;
  return HOLE;
}
// As `key_of` for what is sure to be a name. Otherwise 0.
INLINE Key name_key(V name) { return is_string(name) && (u8)(*CHARS(V_P(name)) - '-') > '9' - '-' ? P_R(interned(V_P(name))) : 0; }
OUTLINE V reflect_get_any(P o, V name, u32 mode) {
  Key key = name_key(name) ?: key_of(name);
  V value = lookup(o, key, mode == OWN, false, mode == WITHOUT_BUILTINS);
  return value == HOLE ? 0 : value;
}
INLINE u32 implicit_flags(P o, Key key) { return UNLIKELY(DESCRIPTION(o)->implicit) ? image_lookup(DESCRIPTION(o)->implicit, key) : 0; }
OUTLINE B reflect_has_any(P o, V name, B own) {
  Key key = key_of(name);
  B found = lookup(o, key, own, true) != HOLE || implicit_flags(o, key);
  return found;
}
INLINE Key index_key(V name) { return V_is_number(name) && (u64)V_i64(name) < MAX_LENGTH && V_i64(name) == V_f64(name) ? 2 * V_i64(name) + 1 : 0; }
OUTLINE V reflect_get_index(P o, V name, u32 mode) {
  const Description* d = &DESCRIPTIONS[TAG(o)];
  Key key = index_key(name);
  if (!key || !d->guarded) return reflect_get_any(o, name, mode);
  if (R m = d->listed ? 0 : image_lookup(d->index, key)) return member_get(o, (Member*)R_P(m)) == HOLE ? 0 : member_get(o, (Member*)R_P(m));
  Table* t = d->table ? TABLE((TableRef*)(o + d->table)) : 0;
  Entry* e = table_find(t, key);
  return e ? (state.table_hints[0] = e - t->entries, e->value) : 0;
}
static V reflect_get(P o, V name, u32 mode) {
  if (V_is_number(name)) return reflect_get_index(o, name, mode);
  V value = quick_get(o, name);
  return value != HOLE ? value : reflect_get_any(o, name, mode);
}
static B reflect_has(P o, V name, B own) { return quick_get(o, name) != HOLE || reflect_has_any(o, name, own); }

// Attributes that differ between the objects of a class are in a second table, where WHOLE stands for every key.

#define WHOLE 2
INLINE TableRef* attributes_ref(P o) { return (TableRef*)(o + DESCRIPTION(o)->attributes); }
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
  Key key = name ? key_of(name) : WHOLE;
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
INLINE u32 store_key(P o, Key key, V value, B defines) {
  const Member* own = find_member(o, key);
  Key guarded = DESCRIPTION(o)->guarded;
  u32 flags = LIKELY(guarded && key != guarded) ? 0 : flags_for_store(o, key, own, defines) & (READ_ONLY | ACCESSOR | PROTO_SETTER);
  if (UNLIKELY(flags)) {
    B is_prototype = value == 1 || (V_is_ref(value) && TAG(V_P(value)) != STRING_TAG);
    if (flags & PROTO_SETTER && !own && DESCRIPTION(o)->table && value != P_V(o)) {
      Entry* given = table_find(table_of(o), GIVEN_PROTOTYPE);
      B has_setter = !given || given->value != 1;
      if (is_prototype || !has_setter) return table_set(table_ref(o), has_setter ? GIVEN_PROTOTYPE : key, 0, value), 0;
    }
    if (!(flags & PROTO_SETTER) || is_prototype) return flags;
  } else if (own) member_set(o, own, value);
  else if (DESCRIPTION(o)->table) table_set(table_ref(o), key, 0, value);
  else dead_code();
  return 0;
}
OUTLINE u32 reflect_set_any(P o, V name, V value, B defines) {
  Key key = key_of(name);
  u32 refused = store_key(o, key, value, defines);
  return refused;
}
static u32 reflect_set(P o, V name, V value, B defines) {
  const Description* d = &DESCRIPTIONS[TAG(o)];
  Key key = !d->guarded || !d->table ? 0 : index_key(name) ?: name_key(name);
  if (!key || key == d->guarded) return reflect_set_any(o, name, value, defines);
  if (R own = key < HEAP ? image_lookup(d->index, key) : 0) member_set(o, (Member*)R_P(own), value);
  else table_set((TableRef*)(o + d->table), key, 0, value);
  return 0;
}
static u32 copy_property(P to, Key key, V value, B defines) {
  if (UNLIKELY(DESCRIPTION(to)->attributes) && flags_of(to, key, 0) & (lookup(to, key, true, true) == HOLE ? CLOSED : READ_ONLY)) return READ_ONLY;
  u32 refused = store_key(to, key, value, defines);
  return refused;
}
// Fills the side table of a plain object that has none, with no searches.
INLINE B copy_at_once(P to, P from) {
  const Description *d = DESCRIPTION(to), *source = DESCRIPTION(from);
  if (!d->guarded || !d->table || table_of(to) || !source->guarded || !source->listed || to == from) return false;
  Table* given = table_of(from);
  u64 count = given ? given->length : 0;
  EACH_MEMBER(m, from) if (count++, m->flags) return false;
  if (count < 4 || lookup(from, d->guarded, true, true) != HOLE) return false;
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
  EACH_ENTRY(e, t) if (!refused && e->key != GIVEN_PROTOTYPE && !(flags_of(from, e->key, 0) & UNLISTED)) refused = copy_property(to, e->key, e->value, defines);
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
  u64 n = key & 1 ? (i32)key >> 1 : TAG(R_P(key)) == STRING_TAG && LEN(R_P(key)) == 10 ? spelled_integer(R_P(key)) : -1;
  return n < UINT32_MAX ? n : UINT32_MAX;
}
static int by_position(const void* a, const void* b) { return key_position(UNTYPED(R, a)) < key_position(UNTYPED(R, b)) ? -1 : 1; }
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
  copy_chunks(keys, R_P(d->listed) + 4, 4 * n);
  EACH_ENTRY(e, t) note_store(keys + 4 * n), UNTYPED(Key, keys + 4 * n++) = e->key;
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
    if (names > first && !std::is_sorted((R*)first, (R*)names, [](R a, R b) { return key_position(a) < key_position(b); })) qsort(first, (names - first) / 4, 4, by_position);
    for (LEN(out) = start; first < end; note_store(first), first += 4, LEN(out)++)
      if (Key key = UNTYPED(R, first); key & 1) UNTYPED(R, first) = P_R(str_integer((i32)key >> 1));
    keep(P_V(o));
  }
}

// How many keys an object that is no array has, or -1 if it takes a list to tell.
static i64 reflect_count(P o) {
  const Description* d = &DESCRIPTIONS[TAG(o)];
  if (!d->index || !d->listed || (d->attributes && attributes_ref(o)->table)) return -1;
  Table* t = table_of(o);
  return UNTYPED(u32, R_P(d->listed)) + (t ? count_listed(t, t->length, [t](u32 n) { return is_text_key(t->entries[n].key); }) : 0);
}
// Adds nothing unless that is quick to find.
OUTLINE void reflect_first_key(P out, P o) {
  const Description* d = DESCRIPTION(o);
  if (!d->listed || (d->attributes && attributes_ref(o)->table)) return;
  Table* t = table_of(o);
  Key key = t ? first_listed(t, t->length, [t](u32 n) { return is_text_key(t->entries[n].key) ? t->entries[n].key : 0; }) : 0;
  if ((key || !t) && UNTYPED(u32, R_P(d->listed))) key = UNTYPED(Key, R_P(d->listed) + 4);
  if (key) array_reserve(out, LEN(out) + 1, 4), note_store(DATA(out) + 4ul * LEN(out)), UNTYPED(Key, DATA(out) + 4ul * LEN(out)++) = key;
}
static void reflect_keys(P out, P o, u32 mode) {
  if (mode & ONLY_FIRST) return reflect_first_key(out, o);
  if (mode > INHERITED || (mode && prototype_of(o)) || !plain_keys(out, o)) reflect_any_keys(out, o, mode);
  if (Table* t = table_of(o); UNLIKELY(t && t->length > 4 * LEN(out) + 64 && mode <= INHERITED && (u64)t >= HEAP)) note_store(table_ref(o)), table_ref(o)->table = P_R((P)table_grow(t));
}
