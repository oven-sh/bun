// clang-format off
// The methods of Set that take another set.

// Whether its "size", "has" and "keys" are the built-in ones, so that its table says it all.
static B is_plain_set(V v) {
  if (!V_is_ref(v) || LAYOUT(v + 4) != layout_of(shapes.tables[SET_TABLE], parts.set_prototype)) return false;
  Body* above = BODY((V)parts.set_prototype);
  i64 size = shape_find(SHAPE(above), parts.size_key);
  if (size < 0 || !(PROPERTIES(SHAPE(above))[size].flags & ACCESSOR) || ELEMENT(SLOT(above, size), 0) != parts.set_size) return false;
  auto has_member = [](V o, Key key, V member) { return look_up(o, key) == member; };
  return has_member(v, parts.has_key, parts.set_has) && has_member(v, parts.keys_key, parts.set_iterator) && has_member(parts.set_cursor_prototype, parts.next_key, parts.set_cursor_next)
    && has_member(parts.set_cursor_prototype, parts.close_key, 0);
}
INLINE u32 size_of_set(V set) { return FIELD(set, 0) ? TABLE_SIZE(FIELD(set, 0)) : 0; }
OUTLINE B is_in_set(V set, V key) { return search_table(FIELD(set, 0), key, 0); }
// Whether each key of "set" is in the other, or none is.
OUTLINE B are_all_in(V set, V other, B wanted) {
  for (V t = FIELD(set, 0), n = 0; t && n < LEN(t); n++) if (V key = ELEMENT(t, n); key != HOLE && is_in_set(other, key) != wanted) return false;
  return true;
}
// Adds the keys of "set" that are in the other, or those that are not. The result is 0 if they are too many.
OUTLINE V add_those_in(V out, V set, V other, B wanted) {
  for (V t = FIELD(set, 0), n = 0; t && n < LEN(t); n++) if (V key = ELEMENT(t, n); key != HOLE && (!other || is_in_set(other, key) == wanted) && !put_entry(out, SET_TABLE, key, 0)) return 0;
  return out;
}
INLINE V empty_set(void) { return new_object(shapes.tables[SET_TABLE], 1, with(0ul), parts.set_prototype); }
#define NEED_SETS NEED(begins_like(self, shapes.tables[SET_TABLE]) && is_plain_set(a))
SHORTCUT(set_union) {
  NEED_SETS;
  V out = add_those_in(copy_table<SET_TABLE>(empty_set(), self), a, 0, true) ?: too_long();
  PROPAGATE;
  return out;
}
SHORTCUT(set_intersection) { NEED_SETS; return size_of_set(a) < size_of_set(self) ? add_those_in(empty_set(), a, self, true) : add_those_in(empty_set(), self, a, true); }
template<B is_symmetric> static V set_difference(SIX) {
  NEED_SETS;
  V out = empty_set();
  if (2 * size_of_set(a) > size_of_set(self)) add_those_in(out, self, a, false);
  else {
    copy_table<SET_TABLE>(out, self);
    for (V t = FIELD(a, 0), n = 0; t && n < LEN(t); n++) if (ELEMENT(t, n) != HOLE) on_table(TABLE_DELETE, SET_TABLE, out, ELEMENT(t, n), 0);
  }
  if (is_symmetric && !add_those_in(out, a, self, false)) {
    too_long();
    PROPAGATE;
  }
  return out;
}
constexpr auto part_set_difference = set_difference<false>, part_symmetric_difference = set_difference<true>;
SHORTCUT(is_subset) { NEED_SETS; return boolean(size_of_set(self) <= size_of_set(a) && are_all_in(self, a, true)); }
SHORTCUT(is_superset) { NEED_SETS; return boolean(size_of_set(self) >= size_of_set(a) && are_all_in(a, self, true)); }
SHORTCUT(is_disjoint) { NEED_SETS; return boolean(size_of_set(a) < size_of_set(self) ? are_all_in(a, self, false) : are_all_in(self, a, false)); }
#undef NEED_SETS
