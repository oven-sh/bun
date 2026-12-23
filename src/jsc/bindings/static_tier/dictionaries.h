// clang-format off
// The shortest ways to the properties of an object with a shape of its own.

// Whether the string has its hash now. This makes no call. What may be an integer needs none.
INLINE B gets_hash(V name) { return LIKELY(EXTRA(name) >> 3) || (is_easy_to_hash(V_P(name)) && !isASCIIDigit(*DATA(name)) && hash_easily(V_P(name))); }
// Where such a shape has that string of the heap. Negative if a first look does not tell.
INLINE i64 guess_text_key(const Shape* s, V name) {
  // A loop over a larger one is better off without its index.
  if (!s->has_heap_keys || !(s->flags & UNIQUE) || !s->index || s->count > 8192) return -1;
  u32 hash = EXTRA(name) >> 3, mask = shape_mask(s), *index = (u32*)R_P(s->index), first = index[hash & mask], second = index[(hash + 1) & mask];
  u32 word = __builtin_unpredictable((first ^ hash) <= mask) ? first : second, n = (word & mask) - 1;
  if ((word ^ hash) > mask || !word) return -1;
  V key = PROPERTIES(s)[n].key;
  if (LIKELY(key == name)) return n;
  if (!key_on_heap(key) || LEN(key) != LEN(name) || LEN(key) > sizeof(Chunk) || IS_WIDE(key) || IS_WIDE(name)) return -1;
  return hits_of((Chunk)(CHUNK(DATA(key)) != CHUNK(DATA(name))) & first_bytes(LEN(key))) ? -1 : (i64)n;
}

RARE void find_order(Shape* s) {
  s->name = ASCENDING;
  for (u32 n = 1; n < s->count; n++) if (!ascends(PROPERTIES(s)[n - 1].key, PROPERTIES(s)[n].key)) s->name = NOT_ASCENDING;
}
// Adds an index that is greater than all that the object and its prototypes have. So a table that is filled in order is never searched.
INLINE B append_index(Body* b, u64 index, V value) {
  Shape* s = SHAPE(b);
  if (s->flags != UNIQUE || index >= MAX_LENGTH) return false;
  for (Body* above = b;; above = (Body*)(R_P(above->proto) + 4)) {
    Shape* keys = SHAPE(above);
    if ((keys->flags & (+UNIQUE | EXOTIC | DECLARED)) != UNIQUE) return false;
    if (UNLIKELY(!keys->name)) find_order(keys);
    if (keys->name != ASCENDING || (keys->count && !ascends(PROPERTIES(keys)[keys->count - 1].key, 2 * index + 1))) return false;
    if (!above->proto || (above->proto == REALM->object && !state.list_flags)) break;
    if (TAG(R_P(above->proto)) != OBJECT_TAG) return false;
  }
  if (UNLIKELY(s->count == s->capacity || b->room >> 1 <= s->count || s->index)) return add_property(b, 2 * index + 1, value, 0), true;
  SLOT(b, s->count) = value, PROPERTIES(s)[s->count++] = { 2 * index + 1, 0 };
  return s->has_plain_names = false, true;
}
