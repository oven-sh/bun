// clang-format off
// Properties that are found by key at run time.

// A key is an integer n as 2n + 1, a string or symbol of the image, or a heap string that equals none of those.
// Every name that the program mentions is in the image, so it compares by address.
typedef u32 Key;
#define HOLE 4
INLINE B key_on_heap(Key key) { return !(key & 1) && key >= HEAP; }
INLINE B fits_key(i64 n) { return (u64)n + (1 << 30) < 1u << 31; }
INLINE void key_release(Key key) {
  if (key_on_heap(key)) str_release(R_P(key));
}
// The integer of at most ten digits that prints as `s`, or INT64_MIN.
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
// Borrowed from `s`, or in the image.
INLINE P interned(P s) {
  if ((u64)s < HEAP) return s;
  for (u32 hash = str_hash(s), at = hash;; at++) {
    P atom = R_P(((R*)R_P(program.atoms))[at & program.atom_mask]);
    if (!atom) return s;
    if (EXTRA(atom) >> 3 == hash && LEN(atom) == LEN(s) && str_matches(atom, s, 0)) return atom;
  }
}
// A slice that needs no allocation if the program mentions it.
static P key_slice(P s, u64 from, u64 to) {
  static R recent[256];
  if (from >= to || to > LEN(s)) return EMPTY;
  R* guess = &recent[(str_code(s, from) * 31 + str_code(s, to - 1) * 7 + to - from) & 255];
  if (*guess && LEN(R_P(*guess)) == to - from && str_matches(s, R_P(*guess), from)) return R_P(*guess);
  P slice = str_slice(s, from, to), atom = interned(slice);
  if ((u64)atom >= HEAP) return slice;
  str_release(slice);
  return R_P(*guess = P_R(atom));
}
OUTLINE Key other_key(V name);
INLINE Key key_of(V name) {
  if (!V_is_ref(name)) return V_is_number(name) && V_i64(name) == V_f64(name) && fits_key(V_i64(name)) ? 2 * V_i64(name) + 1 : other_key(name);
  P s = V_P(name);
  if (TAG(s) != STRING_TAG) return name;
  if (UNLIKELY(LEN(s) && (u8)(*DATA(s) - '-') <= '9' - '-') && fits_key(spelled_integer(s))) return 2 * spelled_integer(s) + 1;
  retain(s = interned(s));
  return P_R(s);
}
OUTLINE Key other_key(V name) {
  P s = to_string(name);
  Key key = key_of(P_V(s));
  str_release(s);
  return key;
}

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
OUTLINE u64 name_index(V name) {
  Key key = key_of(name);
  if (key & 1) return (i32)key >> 1;
  if (image_lookup(program.sequence_keys, key)) die("unsupported: a computed name on an array or a primitive");
  key_release(key);
  return NO_INDEX;
}

// Side tables hold the properties that have no fixed offset, in insertion order. A deleted entry has no key.

typedef struct __attribute__((packed)) Entry { Key key; V value; } Entry;
typedef struct Table { u32 length, capacity; R index; Entry entries[]; } Table;
typedef struct TableRef { R table; } TableRef;
#define TABLE(ref) ((Table*)R_P((ref)->table))
#define SMALL_TABLE 10
#define EACH_ENTRY(e, t) \
  if (t) \
    for (Entry* e = (t)->entries; e < (t)->entries + (t)->length; e++) \
      if (e->key)

INLINE u32 entry_hash(Key key) { return key_on_heap(key) ? EXTRA(R_P(key)) >> 3 : key_hash(key); }
INLINE B same_key(Key a, Key b) {
  return a == b || (key_on_heap(a) && key_on_heap(b) && entry_hash(a) == entry_hash(b) && str_equals(R_P(a), R_P(b)));
}
INLINE u32 index_mask(Table* t) { return ~0u >> (__builtin_clz(t->capacity) - 1); }
static void index_insert(Table* t, Entry* e) {
  u32 *index = (u32*)R_P(t->index), at = entry_hash(e->key);
  while (index[at & index_mask(t)]) at++;
  index[at & index_mask(t)] = P_R((P)e);
}
OUTLINE Entry* table_search(Table* t, Key key) {
  if (t->length <= SMALL_TABLE) {
    EACH_ENTRY(e, t) if (same_key(key, e->key)) return e;
    return 0;
  }
  if (!t->index) {
    u64 bytes = 4 * (index_mask(t) + 1ul);
    t->index = P_R((P)memset(alloc(bytes), 0, bytes));
    EACH_ENTRY(e, t) index_insert(t, e);
  }
  for (u32 at = entry_hash(key);; at++) {
    Entry* e = (Entry*)R_P(((u32*)R_P(t->index))[at & index_mask(t)]);
    if (!e || same_key(key, e->key)) return e;
  }
}
INLINE Entry* table_find(Table* t, Key key) {
  if (!t) return 0;
  if (key_on_heap(key) || t->length > (t->index ? SMALL_TABLE : 2 * SMALL_TABLE)) return table_search(t, key);
  for (Entry* e = t->entries; e < t->entries + t->length; e++)
    if (e->key == key) return e;
  return 0;
}
OUTLINE V table_get_slow(Table* t, Key key, u32 hint) {
  Entry* e = table_find(t, key);
  if (e) state.table_hints[hint] = e - t->entries;
  return e ? e->value : HOLE;
}
INLINE void table_dealloc(Table* t) {
  if (t && t->index) dealloc(R_P(t->index));
  if ((u64)t >= HEAP) dealloc((P)t);
}
OUTLINE Table* table_grow(Table* t) {
  u64 capacity = 2;
  EACH_ENTRY(e, t) capacity += 2;
  Table* grown = (Table*)alloc(sizeof(Table) + capacity * sizeof(Entry));
  *grown = Table { 0, capacity };
  EACH_ENTRY(e, t) grown->entries[grown->length++] = *e;
  table_dealloc(t);
  return grown;
}
OUTLINE void table_set(TableRef* ref, Key key, u32 hint, V value) {
  Table* t = TABLE(ref);
  if (!t) {
    ref->table = P_R((P)(t = (Table*)alloc(sizeof(Table) + 4 * sizeof(Entry))));
    *t = Table { 0, 4 };
  } else {
    u32 n = state.table_hints[hint];
    Entry* found = n < t->length && t->entries[n].key == key ? &t->entries[n] : table_find(t, key);
    if (found) {
      V old = found->value;
      found->value = value;
      return V_release(old, 0);
    }
    if (t->length == t->capacity) ref->table = P_R((P)(t = table_grow(t)));
  }
  if (key_on_heap(key)) retain(R_P(key));
  t->entries[state.table_hints[hint] = t->length++] = Entry { key, value };
  if (t->index) index_insert(t, &t->entries[t->length - 1]);
}
static void table_delete(TableRef* ref, Key key) {
  Entry* e = table_find(TABLE(ref), key);
  if (!e) return;
  key_release(e->key);
  e->key = 0;
  V_release(e->value, 0);
}
OUTLINE void table_destroy(Table* t, int depth) {
  EACH_ENTRY(e, t) {
    key_release(e->key);
    V_release(e->value, depth);
  }
  table_dealloc(t);
}
INLINE void table_visit(TableRef* ref, void visit(P)) {
  EACH_ENTRY(e, TABLE(ref)) if (V_is_ref(e->value)) visit(V_P(e->value));
}
// An array keeps what is stored at a negative index in its side table.
INLINE B is_negative_key(u64 n) { return n >= -(1ul << 30); }
OUTLINE __attribute__((pure)) V negative_get(Table* t, u64 n) {
  if (!t || !is_negative_key(n)) return HOLE;
  Key key = 2 * n + 1;
  Entry* found = t->index ? table_search(t, key) : 0;
  if (!t->index) EACH_ENTRY(e, t) if (e->key == key) found = e;
  return found ? found->value : HOLE;
}

// Reflection, for the classes that are accessed by computed key or enumerated.

enum { REP_B, REP_R, REP_i32, REP_N32, REP_i64, REP_N, REP_f64, REP_V, REP_WEAK };
enum { UNLISTED = 1, READ_ONLY = 2, PERMANENT = 4, ACCESSOR = 8, CLOSED = 16 };
typedef struct Member { Key key; u32 offset; u16 rep, flags; } Member;
typedef struct Description {
  // `index` leads from a key to its member. `builtins` has the keys of built-in prototypes, whose values are not compiled in.
  R members, index, builtins, proto;
  u32 table, attributes;
  // The keys that an error does not list, and those of own properties that have no member. Either may be 0.
  R error, implicit;
  // Leads from some of the keys of `builtins` to what stands for their values.
  R inherited;
  u32 unordered, delegates, weakly_held;
  R name;
} Description;
#define DESCRIPTIONS ((const Description*)R_P(program.descriptions))
static B is_weakly_held(P o) { return DESCRIPTIONS[TAG(o)].weakly_held; }
INLINE const Description* DESCRIPTION(P o) {
  if (UNLIKELY(!DESCRIPTIONS[TAG(o)].index)) die("unsupported: a computed member of a host API");
  return &DESCRIPTIONS[TAG(o)];
}
#define EACH_MEMBER(m, o) for (const Member* m = (Member*)R_P(DESCRIPTION(o)->members); m->key; m++)

INLINE V member_get(P o, const Member* m) {
  if (m->flags & ACCESSOR) die("unsupported: a computed access to an accessor");
  o += m->offset;
  if (LIKELY(m->rep == REP_R)) return UNTYPED(R, o);
  switch (m->rep) {
  case REP_B: return 2 + *o;
  case REP_i32: return i64_V(UNTYPED(i32, o));
  case REP_N32: return N_V(N32_N(UNTYPED(N32, o)));
  case REP_f64: return f64_V(UNTYPED(f64, o));
  case REP_WEAK: return weak_load(UNTYPED(R, o), program.weak_rule);
  case REP_V: return UNTYPED(V, o);
  }
  return N_V(UNTYPED(N, o));
}
INLINE B member_exists(P o, const Member* m) { return m->flags & ACCESSOR || (m->rep == REP_WEAK ? UNTYPED(R, o + m->offset) : member_get(o, m)) != HOLE; }
static void member_set(P o, const Member* m, V value) {
  if (m->rep == REP_WEAK) {
    UNTYPED(R, o + m->offset) = weak_replace(UNTYPED(R, o + m->offset), V_P(value));
    return V_release(value, 0);
  }
  V old = member_get(o, m);
  o += m->offset;
  switch (m->rep) {
  case REP_B: *o = value == 3; break;
  case REP_R: UNTYPED(R, o) = value; break;
  case REP_i32:
  case REP_N32: UNTYPED(N32, o) = N_N32(V_N(value)); break;
  case REP_f64: UNTYPED(f64, o) = V_f64(value); break;
  case REP_V: UNTYPED(V, o) = value; break;
  default: UNTYPED(N, o) = V_N(value);
  }
  V_release(old, 0);
}
INLINE const Member* find_member(P o, Key key) { return (Member*)R_P(image_lookup(DESCRIPTION(o)->index, key)); }
INLINE TableRef* table_ref(P o) { return (TableRef*)(o + DESCRIPTION(o)->table); }
INLINE Table* table_of(P o) { return DESCRIPTION(o)->table ? TABLE(table_ref(o)) : 0; }
INLINE P prototype_of(P o) {
  if (UNLIKELY(DESCRIPTION(o)->delegates)) die("unsupported: a computed access through a prototype made at run time");
  return R_P(DESCRIPTION(o)->proto);
}
INLINE V lookup(P o, Key key, B own, B presence, B skips_builtins = false) {
  for (;; o = R_P(DESCRIPTION(o)->proto)) {
    const Member* m = find_member(o, key);
    Entry* e = m ? 0 : table_find(table_of(o), key);
    V value = m ? (presence && member_exists(o, m) ? 0 : member_get(o, m)) : e ? e->value : HOLE;
    if (value != HOLE || own) return value;
    if (prototype_of(o)) continue;
    if (!image_lookup(DESCRIPTION(o)->builtins, key)) return HOLE;
    if (presence || skips_builtins) return 0;
    if (R member = image_lookup(DESCRIPTION(o)->inherited, key)) return member;
    die("unsupported: a computed read of a member of a built-in prototype");
  }
}
enum { ANYWHERE, KNOWN_OWN, WITHOUT_BUILTINS };
OUTLINE V reflect_get(P o, V name, u32 mode) {
  Key key = key_of(name);
  B known_own = mode == KNOWN_OWN;
  V value = lookup(o, key, known_own, false, mode == WITHOUT_BUILTINS);
  key_release(key);
  if (known_own && value == HOLE) die("unsupported: a property was deleted while a built-in was walking the object");
  return value == HOLE ? 0 : value;
}
INLINE void check_explicit(P o, Key key) {
  if (UNLIKELY(DESCRIPTION(o)->implicit) && image_lookup(DESCRIPTION(o)->implicit, key)) die("unsupported: reflecting on a built-in property");
}
OUTLINE B reflect_has(P o, V name, B own) {
  Key key = key_of(name);
  V value = lookup(o, key, own, true);
  if (value == HOLE) check_explicit(o, key);
  key_release(key);
  return value != HOLE;
}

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
  if (UNLIKELY(t)) flags |= listed_flags(t, key);
  return flags | (DESCRIPTION(o)->error && image_lookup(DESCRIPTION(o)->error, key) && !table_find(t, key) ? UNLISTED : 0);
}
[[noreturn]] RARE void read_only(void) { die("unsupported: changing a read-only property, or an object that is not extensible"); }
OUTLINE B refuses_change(TableRef* attributes, V name, B exists, B deletes) {
  Key key = key_of(name);
  B refuses = listed_flags(TABLE(attributes), key) & (deletes ? exists * PERMANENT : exists ? READ_ONLY : READ_ONLY | CLOSED);
  if (deletes && !refuses) table_delete(attributes, key);
  key_release(key);
  return refuses;
}
static i64 get_attributes(P o, V name) {
  Key key = name ? key_of(name) : WHOLE;
  check_explicit(o, key);
  u32 flags = flags_of(o, key, find_member(o, key));
  key_release(key);
  return flags;
}
static void set_attributes(P o, V name, u32 flags) {
  Key key = key_of(name);
  const Member* m = find_member(o, key);
  if (m && m->flags) read_only();
  if (flags || DESCRIPTION(o)->error) table_set(attributes_ref(o), key, 0, flags & 7);
  else table_delete(attributes_ref(o), key);
  key_release(key);
}

// The attributes of the property that a store would change or hide.
INLINE u32 flags_for_store(P o, Key key, const Member* m, B defines) {
  for (;; m = find_member(o = R_P(DESCRIPTION(o)->proto), key)) {
    if (m ? m->flags || member_exists(o, m) : (DESCRIPTION(o)->attributes || DESCRIPTION(o)->proto) && table_find(table_of(o), key)) return flags_of(o, key, m);
    if (defines) return 0;
    if (DESCRIPTION(o)->proto) continue;
    u32 flags = image_lookup(DESCRIPTION(o)->builtins, key);
    return flags && !table_find(table_of(o), key) ? flags : 0;
  }
}
INLINE void store_key(P o, Key key, V value, B defines) {
  const Member* own = find_member(o, key);
  if (flags_for_store(o, key, own, defines) & (READ_ONLY | ACCESSOR)) die("unsupported: a computed store to an accessor or read-only property");
  if (own) member_set(o, own, value);
  else if (DESCRIPTION(o)->table) table_set(table_ref(o), key, 0, value);
  else dead_code();
}
OUTLINE void reflect_set(P o, V name, V value, B defines) {
  Key key = key_of(name);
  store_key(o, key, value, defines);
  key_release(key);
}
OUTLINE void reflect_delete(P o, V name) {
  Key key = key_of(name);
  const Member* m = find_member(o, key);
  if (m && m->flags) read_only();
  if (m) member_set(o, m, HOLE);
  else if (DESCRIPTION(o)->table) table_delete(table_ref(o), key);
  key_release(key);
}
static void copy_property(P to, Key key, V value, B defines) {
  if (UNLIKELY(DESCRIPTION(to)->attributes) && flags_of(to, key, 0) & (lookup(to, key, true, true) == HOLE ? CLOSED : READ_ONLY)) read_only();
  if (V_is_ref(value)) retain(V_P(value));
  store_key(to, key, value, defines);
}
OUTLINE void reflect_copy(P to, P from, B defines) {
  EACH_MEMBER(m, from) if (!(flags_of(from, m->key, m) & UNLISTED)) copy_property(to, m->key, member_get(from, m), defines);
  Table* t = table_of(from);
  EACH_ENTRY(e, t) if (!(flags_of(from, e->key, 0) & UNLISTED)) copy_property(to, e->key, e->value, defines);
}

enum { INHERITED = 1, ALSO_UNLISTED = 2, SYMBOLS = 4 };
INLINE u64 key_position(Key key) {
  u64 n = key & 1 ? (i32)key >> 1 : TAG(R_P(key)) == STRING_TAG && LEN(R_P(key)) == 10 ? spelled_integer(R_P(key)) : -1;
  return n < UINT32_MAX ? n : UINT32_MAX;
}
static int by_position(const void* a, const void* b) { return key_position(UNTYPED(R, a)) < key_position(UNTYPED(R, b)) ? -1 : 1; }
INLINE void add_key(P out, P receiver, P holder, Key key, const Member* m, u32 mode) {
  if ((!(key & 1) && TAG(R_P(key)) != STRING_TAG) != !!(mode & SYMBOLS)) return;
  if (!(mode & ALSO_UNLISTED) && flags_of(holder, key, m) & UNLISTED) return;
  for (; receiver != holder; receiver = R_P(DESCRIPTION(receiver)->proto))
    if (lookup(receiver, key, true, true) != HOLE) return;
  array_reserve(out, LEN(out) + 1, 4);
  UNTYPED(R, DATA(out) + 4ul * LEN(out)++) = key;
}
OUTLINE void reflect_keys(P out, P receiver, u32 mode) {
  for (P o = receiver; o; o = mode & INHERITED ? prototype_of(o) : 0) {
    if (DESCRIPTION(o)->unordered) die("unsupported: listing the keys of an object with accessors and deletions");
    u64 start = LEN(out);
    Table* t = table_of(o);
    EACH_MEMBER(m, o) add_key(out, receiver, o, m->key, m, mode);
    EACH_ENTRY(e, t) add_key(out, receiver, o, e->key, 0, mode);
    // Indices go first, in ascending order. The names keep theirs.
    P first = DATA(out) + 4 * start, end = DATA(out) + 4ul * LEN(out), names = end;
    for (P at = end - 4; at >= first; at -= 4) {
      Key key = UNTYPED(R, at);
      if (key_position(key) != UINT32_MAX) continue;
      UNTYPED(R, at) = UNTYPED(R, names -= 4);
      UNTYPED(R, names) = key;
    }
    if (names > first) qsort(first, (names - first) / 4, 4, by_position);
    for (P at = first; at < end; at += 4) {
      Key key = UNTYPED(R, at);
      if (key & 1) UNTYPED(R, at) = P_R(str_integer((i32)key >> 1));
      else retain(R_P(key));
    }
  }
}
