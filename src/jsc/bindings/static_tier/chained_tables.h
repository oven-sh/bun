// clang-format off
// The usual cases of a dynamic Map or Set in a program with inference. runtime/prelude.js has the layout, and does the others.

// In the order of "initializeTable".
struct __attribute__((packed, may_alias)) ChainedTable { V keys, table, buckets, size, serials, removed, oldest, values; };
struct __attribute__((packed, may_alias)) EntrySteps { V map, kind, index, serial, removed; };

// Null unless it begins with those slots.
INLINE ChainedTable* chained_table(V o) {
  if (!has_tag(o, OBJECT_TAG, OBJECT_TAG)) return 0;
  if (Shape* s = SHAPE(BODY(o)); UNLIKELY(s->count < 7 || PROPERTIES(s)[0].key != REALM->keys_key || PROPERTIES(s)[6].key != REALM->oldest_key)) return 0;
  __builtin_assume(BODY(o)->slots.word);
  return (ChainedTable*)R_P(BODY(o)->slots);
}

// The entry that was last found or stepped to, in whatever table. Its key is often looked for next.
static u32 recent_position;
// As "$$find". That has to be asked if the result is ~MAX_CHAIN.
constexpr i64 MAX_CHAIN = 32;
INLINE i64 search_chain(const ChainedTable* t, u32 hash, auto is_key) {
  u32 length = LEN(t->table), buckets = length & length >> 1;
  if (UNLIKELY(length & 1)) return ~MAX_CHAIN;
  const u32* words = (u32*)BYTES_OF(t->table);
  i64 misses = 0;
  for (u64 n = words[hash & (buckets - 1)]; n; n = words[buckets + 2 * n - 1], misses++)
    if (words[buckets + 2 * n - 2] == hash && is_key(ELEMENT(t->keys, n - 1))) return recent_position = n - 1;
  return ~std::min(misses, MAX_CHAIN);
}
OUTLINE i64 search_chain_by_content(const ChainedTable* t, V key) {
  return search_chain(t, table_hash(key), [=](V other) { return is_plainly_same(key, other) || (V_is_ref(other) && dyn_same_text(V_P(key), V_P(other))); });
}
constexpr u32 FEW_KEYS = 4;
OUTLINE i64 search_few(V keys, V key) {
  if (LEN(keys) > FEW_KEYS) return ~MAX_CHAIN;
  for (u32 n = 0; n < LEN(keys); n++) if (ELEMENT(keys, n) == key) return n;
  if (V_is_number(key)) for (u32 n = 0; n < LEN(keys); n++) if (normal_key(ELEMENT(keys, n)) == normal_key(key)) return n;
  if (has_content(key))
    for (u32 n = 0, hash = table_hash(key); n < LEN(keys); n++)
      if (V other = ELEMENT(keys, n); has_content(other) && table_hash(other) == hash && dyn_same_text(V_P(key), V_P(other))) return n;
  return -1;
}
static i64 dyn_find_key(V o, V key) {
  const ChainedTable* t = chained_table(o);
  if (UNLIKELY(!t)) return ~MAX_CHAIN;
  // One from the build may have many entries and no table, which "$$find" makes.
  if (UNLIKELY(!LEN(t->table))) return LEN(t->keys) ? search_few(t->keys, key) : -1;
  // A deleted entry has undefined.
  if (recent_position < LEN(t->keys) && ELEMENT(t->keys, recent_position) == key && key) return recent_position;
  if (has_content(key)) return search_chain_by_content(t, key);
  if (UNLIKELY(V_is_number(key) && !f64_truthy(V_f64(key)))) return search_chain(t, 0, [=](V other) { return normal_key(other) == normal_key(key); });
  return search_chain(t, hash_bits(key), [=](V other) { return other == key; });
}

// As "link", for the first entries of another table, none of which is deleted.
static void relink_chains(P to, P from, u64 count) {
  u64 buckets = LEN(to) & LEN(to) >> 1;
  u32 *heads = (u32*)BYTES_OF(to), *entries = heads + buckets, *old = (u32*)BYTES_OF(from) + (LEN(from) & LEN(from) >> 1);
  for (u64 n = 0; n < count; n++) {
    u32 hash = entries[2 * n] = old[2 * n];
    entries[2 * n + 1] = std::exchange(heads[hash & (buckets - 1)], n + 1);
  }
}

// Undefined if the constructor has more to do.
static V dyn_entry_steps(P prototype, V o, V kind) {
  const ChainedTable* t = chained_table(o);
  if (!t || LEN(t->keys) > 4 * V_f64(t->size) + 32) return 0;
  EntrySteps slots { o, kind, i64_V(-1), i64_V(-1), t->removed };
  P steps = dyn_object(REALM->entry_steps_shape, P_R(prototype), sizeof slots / 8);
  return store_all(R_P(body_of(steps)->slots), (P)&slots, sizeof slots / 8), P_V(steps);
}
OUTLINE V new_entry(V key, V value) {
  P pair = empty_array(2);
  return UNTYPED(V, DATA(pair)) = key, UNTYPED(V, DATA(pair) + 8) = value, LEN(pair) = 2, P_V(pair);
}
// Both "$$step" and "$$current", for one with that shape. The result is "end" at the end, and "unsure" if those have to do it.
static V dyn_next_entry(V o, V end, V unsure) {
  EntrySteps* steps = (EntrySteps*)R_P(BODY(o)->slots);
  const ChainedTable* t = chained_table(steps->map);
  if (UNLIKELY(!t || t->removed != steps->removed)) return unsure;
  Shape* s = SHAPE(BODY(steps->map));
  V values = s->count > 7 && PROPERTIES(s)[7].key == REALM->values_key ? t->values : t->keys;
  i64 length = LEN(t->keys), n = (i64)V_f64(steps->index) + 1;
  if (UNLIKELY(t->size != i64_V(length))) {
    // The first step keeps track of the oldest entry.
    if (!n) return unsure;
    for (const i32* hashes = (i32*)BYTES_OF(t->table) + V_i64(t->buckets); n < length && hashes[2 * n] < 0;) n++;
  }
  if (n >= length) return steps->index = i64_V(MAX_LENGTH), steps->serial = f64_V(INFINITY), end;
  if (UNLIKELY(n >= LEN(values))) return unsure;
  steps->serial = steps->index = i64_V(n), recent_position = n;
  if (UNLIKELY(t->removed != i64_V(0))) steps->serial = f64_V(n < LEN(t->serials) ? UNTYPED(f64, BYTES_OF(t->serials) + 8 * n) : n + V_f64(t->removed));
  if (char kind = *DATA(steps->kind); kind != 'e') return ELEMENT(kind == 'k' ? t->keys : values, n);
  return new_entry(ELEMENT(t->keys, n), ELEMENT(values, n));
}
