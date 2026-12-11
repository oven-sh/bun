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
  if (V_is_ref(name) && TAG(V_P(name)) == STRING_TAG && LEN(V_P(name))) {
    u16 first = str_code(V_P(name), 0);
    if (first > '9') return NO_INDEX;
    if (LEN(V_P(name)) == 1 && first >= '0') return first - '0';
  }
  Key key = key_of(name);
  if (key & 1) return (i32)key >> 1;
  P s = R_P(key);
  u64 index = 0, digits = 0;
  if (TAG(s) == STRING_TAG && LEN(s) == 10)
    for (; digits < 10 && isASCIIDigit((u16)str_code(s, digits)); digits++) index = index * 10 + str_code(s, digits) - '0';
  key_release(key);
  return index >= 1000000000 && index < 0xffffffff ? index : NO_INDEX;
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
// An array keeps what is stored under a key that is no index in its side table.
OUTLINE V stray_get(Table* t, V name) {
  Key key = key_of(name);
  Entry* found = table_find(t, key);
  key_release(key);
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
  key_release(key);
}
// A typed array has no property whose name spells a number.
static B spells_number(P s) {
  if (TAG(s) != STRING_TAG || !LEN(s) || str_code(s, 0) > 'N') return false;
  f64 value = parse_number(s, true);
  P spelling = !value && signbit(value) ? str_ascii("-0") : str_number(value);
  B same = LEN(s) == LEN(spelling) && str_matches(s, spelling, 0);
  str_release(spelling);
  return same;
}

// Sparse arrays
static void far_set(TableRef* ref, u32* far, u64 index, V value) {
  P name = str_integer(index);
  *far = std::max<u32>(*far, index + 1);
  stray_set(ref, P_V(name), value);
  str_release(name);
}
static void far_resize(TableRef* ref, u32* far, u64 length) {
  WTF::Vector<Key> removed;
  if (length < *far) EACH_ENTRY(e, TABLE(ref)) {
    u64 index = e->key & 1 ? (i32)e->key >> 1 : name_index(e->key);
    if (index >= length && index < 0xffffffff) removed.append(e->key);
  }
  *far = length > MAX_LENGTH ? length : 0;
  for (Key key : removed) table_delete(ref, key);
}

OUTLINE V inherited_get(R members, V name) {
  Key key = key_of(name);
  V member = image_lookup(members, key);
  key_release(key);
  return member;
}

PURE i64 array_find(P list, P item) {
  const wchar_t *items = (wchar_t*)DATA(list), *found = LEN(list) ? wmemchr(items, P_R(item), LEN(list)) : 0;
  return found ? found - items : -1;
}

// Reflection, for the classes that are accessed by computed key or enumerated.

enum { REP_B, REP_R, REP_i32, REP_N32, REP_i64, REP_N, REP_f64, REP_V, REP_WEAK };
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
  u32 delegate, weakly_held;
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
  if (m->flags & ACCESSOR) dead_code();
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
INLINE P prototype_of(P o) { return R_P(UNLIKELY(DESCRIPTION(o)->delegate) ? UNTYPED(R, o + DESCRIPTION(o)->delegate) : DESCRIPTION(o)->proto); }
INLINE V lookup(P o, Key key, B own, B presence, B skips_builtins = false) {
  for (;; o = prototype_of(o)) {
    const Member* m = find_member(o, key);
    Entry* e = m ? 0 : table_find(table_of(o), key);
    V value = m ? (presence && member_exists(o, m) ? 0 : member_get(o, m)) : e ? e->value : HOLE;
    if (value != HOLE || own) return value;
    if (prototype_of(o)) continue;
    if (presence) return image_lookup(DESCRIPTION(o)->builtins, key) ? 0 : HOLE;
    return skips_builtins ? 0 : image_lookup(DESCRIPTION(o)->inherited, key);
  }
}
enum { ANYWHERE, OWN, WITHOUT_BUILTINS };
// The own property under a name of the image, if it is quick to find. Such a name is its own key, unless it spells an integer.
INLINE V quick_get(P o, V name) {
  const Description* d = &DESCRIPTIONS[TAG(o)];
  if (name - IMAGE >= CODE - IMAGE || !d->index) return HOLE;
  if (const Member* m = (Member*)R_P(image_lookup(d->index, name))) return m->flags & ACCESSOR ? HOLE : m->rep == REP_R ? UNTYPED(R, o + m->offset) : m->rep == REP_V ? UNTYPED(V, o + m->offset) : HOLE;
  Table* t = d->table ? TABLE((TableRef*)(o + d->table)) : 0;
  for (u32 n = 0; t && t->length <= SMALL_TABLE && n < t->length; n++)
    if (t->entries[n].key == name) return t->entries[n].value;
  return HOLE;
}
OUTLINE V reflect_get_any(P o, V name, u32 mode) {
  Key key = key_of(name);
  V value = lookup(o, key, mode == OWN, false, mode == WITHOUT_BUILTINS);
  key_release(key);
  return value == HOLE ? 0 : value;
}
INLINE u32 implicit_flags(P o, Key key) { return UNLIKELY(DESCRIPTION(o)->implicit) ? image_lookup(DESCRIPTION(o)->implicit, key) : 0; }
OUTLINE B reflect_has_any(P o, V name, B own) {
  Key key = key_of(name);
  B found = lookup(o, key, own, true) != HOLE || implicit_flags(o, key);
  key_release(key);
  return found;
}
static V reflect_get(P o, V name, u32 mode) {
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
  return flags | (DESCRIPTION(o)->error && image_lookup(DESCRIPTION(o)->error, key) && !table_find(t, key) ? UNLISTED : 0);
}
OUTLINE B refuses_change(TableRef* attributes, V name, B exists, B deletes) {
  Key key = key_of(name);
  B refuses = listed_flags(TABLE(attributes), key) & (deletes ? exists * PERMANENT : exists ? READ_ONLY : READ_ONLY | CLOSED);
  if (deletes && !refuses) table_delete(attributes, key);
  key_release(key);
  return refuses;
}
static i64 get_attributes(P o, V name) {
  Key key = name ? key_of(name) : WHOLE;
  u32 flags = flags_of(o, key, find_member(o, key)) | implicit_flags(o, key);
  key_release(key);
  return flags;
}
static void close_object(TableRef* attributes, u32 flags) { table_set(attributes, WHOLE, 0, (listed_flags(TABLE(attributes), WHOLE) | flags) & 7); }
static void set_attributes(P o, V name, u32 flags) {
  Key key = key_of(name);
  const Member* m = find_member(o, key);
  if (flags || (m && m->flags) || DESCRIPTION(o)->error) table_set(attributes_ref(o), key, 0, flags & 7);
  else table_delete(attributes_ref(o), key);
  key_release(key);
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
// These three return the flags that forbid the change, or 0. Only a store that succeeds takes `value`.
INLINE u32 store_key(P o, Key key, V value, B defines) {
  const Member* own = find_member(o, key);
  u32 flags = flags_for_store(o, key, own, defines) & (READ_ONLY | ACCESSOR | PROTO_SETTER);
  if (UNLIKELY(flags)) {
    B is_prototype = value == 1 || (V_is_ref(value) && TAG(V_P(value)) != STRING_TAG);
    if (!(flags & PROTO_SETTER) || is_prototype) return flags;
    V_release(value, 0);
  } else if (own) member_set(o, own, value);
  else if (DESCRIPTION(o)->table) table_set(table_ref(o), key, 0, value);
  else dead_code();
  return 0;
}
OUTLINE u32 reflect_set(P o, V name, V value, B defines) {
  Key key = key_of(name);
  u32 refused = store_key(o, key, value, defines);
  key_release(key);
  return refused;
}
static u32 copy_property(P to, Key key, V value, B defines) {
  if (UNLIKELY(DESCRIPTION(to)->attributes) && flags_of(to, key, 0) & (lookup(to, key, true, true) == HOLE ? CLOSED : READ_ONLY)) return READ_ONLY;
  if (V_is_ref(value)) retain(V_P(value));
  u32 refused = store_key(to, key, value, defines);
  if (refused) V_release(value, 0);
  return refused;
}
OUTLINE u32 reflect_copy(P to, P from, B defines) {
  u32 refused = 0;
  EACH_MEMBER(m, from) if (!refused && !(flags_of(from, m->key, m) & UNLISTED)) refused = copy_property(to, m->key, member_get(from, m), defines);
  Table* t = table_of(from);
  EACH_ENTRY(e, t) if (!refused && !(flags_of(from, e->key, 0) & UNLISTED)) refused = copy_property(to, e->key, e->value, defines);
  return refused;
}
OUTLINE void reflect_delete(P o, V name) {
  Key key = key_of(name);
  const Member* m = find_member(o, key);
  if (m) member_set(o, m, HOLE);
  else if (DESCRIPTION(o)->table) table_delete(table_ref(o), key);
  key_release(key);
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
  for (; receiver != holder; receiver = prototype_of(receiver))
    if (lookup(receiver, key, true, true) != HOLE) return;
  array_reserve(out, LEN(out) + 1, 4);
  UNTYPED(R, DATA(out) + 4ul * LEN(out)++) = key;
}
// For an object without attributes of its own, whose keys are all strings that cannot be indices.
INLINE B plain_keys(P out, P o) {
  const Description* d = DESCRIPTION(o);
  if (d->error || (d->attributes && attributes_ref(o)->table)) return false;
  Table* t = table_of(o);
  u64 count = t ? t->length : 0, n = 0;
  EACH_MEMBER(m, o) count++;
  array_reserve(out, LEN(out) + count, 4);
  Key* keys = (Key*)DATA(out) + LEN(out);
  EACH_MEMBER(m, o) if (m->offset && !(m->flags & UNLISTED)) keys[n++] = m->key;
  EACH_ENTRY(e, t) keys[n++] = e->key;
  for (u64 at = 0; at < n; at++)
    if (keys[at] & 1 || TAG(R_P(keys[at])) != STRING_TAG || (LEN(R_P(keys[at])) == 10 && isASCIIDigit(*DATA(R_P(keys[at]))))) return false;
  for (u64 at = 0; at < n; at++) if (keys[at] >= HEAP) retain(R_P(keys[at]));
  LEN(out) += n;
  return true;
}
OUTLINE void reflect_keys(P out, P receiver, u32 mode) {
  for (P o = receiver; o; o = mode & INHERITED ? prototype_of(o) : 0) {
    if (o == receiver && mode <= INHERITED && plain_keys(out, o)) continue;
    u64 start = LEN(out);
    Table* t = table_of(o);
    // An accessor without an offset has its place in the table.
    EACH_MEMBER(m, o) if (m->offset) add_key(out, receiver, o, m->key, m, mode);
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
