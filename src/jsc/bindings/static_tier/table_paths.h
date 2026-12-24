// clang-format off
// The usual ways through get, has, set, add and delete of tables.h.
//
// The kind of the key is told once, and each kind has a path of its own that saves no register. What is left goes to "access_any_entry".

#define ACCESS template<TableOp op, u32 kind>
ACCESS OUTLINE V access_any_entry(V o, V key, V value) { return op == TABLE_PUT ? put_entry(o, kind, key, kind == WEAK_SET_TABLE ? 0 : value) : on_table(op, kind, o, key, value); }
OUTLINE V narrow_table(V o, u32 kind) { return rebuild_table(o, kind, 2 * TABLE_SIZE(FIELD(o, 0))), boolean(true); }
ACCESS INLINE V use_entry(V o, P at, V value) {
  if (op == TABLE_DELETE) {
    V t = FIELD(o, 0);
    return remove_entry(t, at, width_of(kind)), UNLIKELY(is_mostly_holes(t, width_of(kind))) ? narrow_table(o, kind) : boolean(true);
  }
  if (op == TABLE_PUT && width_of(kind) && kind != WEAK_SET_TABLE) part_store(P_V(at) + 8, value);
  return op == TABLE_PUT ? o : op == TABLE_HAS ? boolean(true) : UNTYPED(V, at + 8);
}
// The key is normal and new, and the table is full.
template<u32 kind> OUTLINE V add_to_full(V o, V key, V value) {
  constexpr u32 width = kind != SET_TABLE, least = MAX_UNINDEXED / 2;
  V t = FIELD(o, 0);
  if (V full = t; LEN(full) == least << width && TABLE_SIZE(full) == least) {
    // All entries keep their places, and so their prints and serial numbers.
    t = empty_table(kind, MAX_UNINDEXED << width);
    memcpy(DATA(t), DATA(full), 8 * least << width), memset(DATA(full), 0, 8 * least << width);
    LEN(t) = least << width, TABLE_SIZE(t) = TABLE_SIZE(full), PRINTS(t) = PRINTS(full), SERIALS(t) = SERIALS(full), set_field(o, 0, t);
  } else t = widen_table(o, kind, full);
  return append_entry(t, key, kind == WEAK_SET_TABLE ? 0 : value, width), o;
}
template<u32 kind> OUTLINE V add_first_entry(V o, V key, V value) {
  V t = empty_table(kind, MAX_UNINDEXED / 2 << width_of(kind));
  return set_field(o, 0, t), append_entry(t, normal_key(key), kind == WEAK_SET_TABLE ? 0 : value, width_of(kind)), o;
}
// "enter" notes the entry of that number in the index or among the prints.
ACCESS INLINE V lack_entry(V o, V t, V key, V value, auto enter) {
  if (op != TABLE_PUT) return op == TABLE_GET ? 0 : boolean(false);
  u32 used = LEN(t), width = width_of(kind);
  if (UNLIKELY(used == EXTRA(t) >> 2)) return add_to_full<kind>(o, key, value);
  P at = DATA(t) + 8ul * used;
  enter(used >> width), LEN(t) = used + 1 + width, TABLE_SIZE(t)++;
  STORED(at) = key;
  if (width) STORED(at + 8) = kind == WEAK_SET_TABLE ? 0 : value;
  return o;
}
INLINE B has_index(V t, u32 kind) { return room_in(t, width_of(kind)) > MAX_UNINDEXED; }
// The entry has another string, which is likely to be equal.
ACCESS OUTLINE V compare_with_entry(V o, V key, V value, P at) {
  V other = UNTYPED(V, at);
  B is_same = LIKELY(LEN(key) <= sizeof(Chunk) && !(IS_WIDE(key) | IS_WIDE(other))) ? LEN(key) == LEN(other) && is_same_word(other, key) : is_same_short_text(V_P(key), V_P(other));
  return LIKELY(is_same) ? use_entry<op, kind>(o, at, value) : access_any_entry<op, kind>(o, key, value);
}
ACCESS OUTLINE V access_by_probes(V o, V key, V value, u32 hash) {
  V t = FIELD(o, 0);
  // As in "index_entry", a key that has been deleted gets its word back.
  u32 width = width_of(kind), mask = (EXTRA(t) >> 2 << (1 - width)) - 1, *vacant = 0;
  Probe probe { index_in(t), mask, hash };
#pragma nounroll
  while (u32 word = *probe) {
    if (LIKELY((word ^ hash) <= mask)) {
      P at = DATA(t) + ((word & mask) - 1ul) * (8 << width);
      V other = UNTYPED(V, at);
      if (LIKELY(other == key)) return use_entry<op, kind>(o, at, value);
      if (other != HOLE) return is_text(key) && is_text(other) ? compare_with_entry<op, kind>(o, key, value, at) : access_any_entry<op, kind>(o, key, value);
      vacant = &*probe;
    }
    if (probe.step()) return access_any_entry<op, kind>(o, key, value);
  }
  return lack_entry<op, kind>(o, t, key, value, [&](u32 n) { *(vacant ?: &*probe) = (hash & ~mask) | (n + 1); });
}
// Mostly one of the first two words tells. A branch for which one would often be mispredicted.
ACCESS INLINE V access_by_index(V o, V t, V key, V value, u32 hash, B is_by_text) {
  u32 width = width_of(kind), mask = (EXTRA(t) >> 2 << (1 - width)) - 1, *index = index_in(t), word = index[hash & mask];
  u32 second = index[(hash + 1) & mask], is_passed = !!word & ((word ^ hash) > mask);
  word ^= (word ^ second) & -is_passed;
  if (!word) return lack_entry<op, kind>(o, t, key, value, [&](u32 n) { index[(hash + is_passed) & mask] = (hash & ~mask) | (n + 1); });
  if (LIKELY((word ^ hash) <= mask)) {
    P at = DATA(t) + ((word & mask) - 1ul) * (8 << width);
    V other = UNTYPED(V, at);
    if (LIKELY(other == key)) return use_entry<op, kind>(o, at, value);
    if (is_by_text && LIKELY(is_text(other))) return compare_with_entry<op, kind>(o, key, value, at);
  }
  return access_by_probes<op, kind>(o, key, value, hash);
}
ACCESS INLINE V access_by_print(V o, V t, V key, V value, u32 print) {
  for (u64 left = matches_of(PRINTS(t), print); left; left &= left - 1) {
    P at = DATA(t) + ((__builtin_ctzl(left) - 7ul) << width_of(kind));
    V other = UNTYPED(V, at);
    if (LIKELY(other == key)) return use_entry<op, kind>(o, at, value);
    // A BigInt has an address there.
    if (other != HOLE && LEN(other) == LEN(key) && std::max(other, key) >= HEAP) return compare_with_entry<op, kind>(o, key, value, at);
  }
  return lack_entry<op, kind>(o, t, key, value, [=](u32 n) { add_print(t, n, key, print); });
}
// Such keys often have the same print, as paths do.
ACCESS OUTLINE V access_by_samples(V o, V key, V value, V t) {
  if (P at = find_same_bits(t, key, width_of(kind))) return use_entry<op, kind>(o, at, value);
  return access_by_print<op, kind>(o, t, key, value, print_by_samples(key));
}
// It has its hash, or needs none.
ACCESS INLINE V access_by_text(V o, V t, V key, V value) {
  if (has_index(t, kind)) return access_by_index<op, kind>(o, t, key, value, EXTRA(key) >> 3, true);
  if (UNLIKELY(!is_printed_by_hash(key))) return access_by_samples<op, kind>(o, key, value, t);
  return access_by_print<op, kind>(o, t, key, value, print_by_hash(EXTRA(key) >> 3));
}
ACCESS OUTLINE V access_by_new_text(V o, V key, V value, V t) {
  if (is_printed_by_hash(key) || has_index(t, kind)) {
    if (UNLIKELY(!is_easy_to_hash(V_P(key)))) return access_any_entry<op, kind>(o, key, value);
    hash_easily(V_P(key));
  }
  return access_by_text<op, kind>(o, t, key, value);
}
// Only the very same bits are equal to it.
ACCESS INLINE V access_by_bits(V o, V t, V key, V value) {
  if (has_index(t, kind)) return access_by_index<op, kind>(o, t, key, value, hash_bits(key), false);
  if (P at = find_same_bits(t, key, width_of(kind))) return use_entry<op, kind>(o, at, value);
  return lack_entry<op, kind>(o, t, key, value, [](u32) {});
}
ACCESS OUTLINE V access_by_reference(V o, V key, V value, V t) {
  if (!V_is_ref(key)) __builtin_unreachable();
  return UNLIKELY(SHORT_TAG(key) >= BIGINT_TAG) ? access_any_entry<op, kind>(o, key, value) : access_by_bits<op, kind>(o, t, key, value);
}
ACCESS OUTLINE V access_by_number(V o, V key, V value, V t) {
  if (UNLIKELY(!f64_truthy(V_f64(key)))) key = normal_key(key);
  return access_by_bits<op, kind>(o, t, key, value);
}
ACCESS INLINE V access_entry(V o, V key, V value) {
  V t = FIELD(o, 0);
  if (UNLIKELY(!t)) return op == TABLE_PUT ? add_first_entry<kind>(o, key, value) : op == TABLE_GET ? 0 : boolean(false);
  if (UNLIKELY(!V_is_ref(key))) return access_by_number<op, kind>(o, key, value, t);
  if (UNLIKELY(!is_text(key))) return access_by_reference<op, kind>(o, key, value, t);
  if (UNLIKELY(!(EXTRA(key) >> 3))) return access_by_new_text<op, kind>(o, key, value, t);
  return access_by_text<op, kind>(o, t, key, value);
}
#undef ACCESS
