// clang-format off
// Built-ins of a sealed program whose result only goes to another one, and is never made. See src/parts/idioms.ts.

// A literal pattern has a variable for its object, and a list from src/parts/link.ts. The last element of that passes for a number.
enum { LITERAL_CODE = 2, LITERAL_MATCHER = 4, LITERAL_IS_QUIET = 6 };
struct __attribute__((may_alias)) Matcher { u32 address : 31, is_simple : 1; u16 groups; };
static_assert(STATE <= 1u << 31);
INLINE Matcher matcher_of(V literal) { return *(Matcher*)(DATA(literal) + 8 * LITERAL_MATCHER); }
INLINE B finds(V literal, V s) {
  u32 address = matcher_of(literal).address;
  P code = V_P(ELEMENT(literal, LITERAL_CODE));
  if (!matcher_of(literal).is_simple && takes_detour(code, V_P(s))) return re_detour(code, V_P(s), 0, false, address) >= 0;
  return (LIKELY(address) ? generated<i64>(address, s, 0l, 0l) : re_interpret(code, V_P(s), 0, false)) >= 0;
}
// For a literal whose matcher has no number of groups. So it is not compiled, or it is quiet.
OUTLINE V test_with_object(SIX) {
  if (LEN(self) > LITERAL_IS_QUIET && is_text(a)) return boolean(finds(self, a));
  self = has_shape(UNTYPED(V, b), shapes.regexp) ? UNTYPED(V, b) : pattern_counted(b, self);
  PROPAGATE;
  TAIL invoke_other<1>(f, self, a, 0, 0, 0);
}
// The key, the list, the subject and the variable.
SHORTCUT(test_literal) {
  if (UNLIKELY(!is_text(a) || !matcher_of(self).groups)) TAIL test_with_object(f, self, a, b, 0, 0);
  return boolean(finds(self, a) && (dyn_matched(a, matcher_of(self).groups), true));
}
// Whether it surely has no match. What has one is searched again, so this is not for long ones.
static V part_misses(V literal, V s) { return is_text(s) && LEN(s) < 256 && matcher_of(literal).address && !finds(literal, s); }

// These add to a new list what a spread would, or return false.
template<TableOp op> static V append_of_map(V list, V map) {
  if (UNLIKELY(!is_standard(map, A_MAP))) return false;
  if (CursorRoom room; FIELD(map, 0)) drain_cursor(list, cursor_at(room.bytes, map, op, 1));
  return true;
}
constexpr auto part_append_keys = append_of_map<TABLE_KEYS>, part_append_values = append_of_map<TABLE_VALUES>, part_append_entries = append_of_map<TABLE_ENTRIES>;
static V part_append_distinct(V list, V source) {
  if (!is_usual(source) || LEN(source) > MAX_UNINDEXED) return false;
  for (u32 n = 0, first = LEN(list); n < LEN(source); n++) {
    V key = normal_key(element_or_undefined(source, n));
    u32 at = first;
    while (at < LEN(list) && ELEMENT(list, at) != key && !(has_content(key) && part_seq(key, ELEMENT(list, at)))) at++;
    if (at == LEN(list)) part_push(list, key);
  }
  return true;
}
OUTLINE V append_of_set(V list, V set) {
  if (CursorRoom room; FIELD(set, 0)) drain_cursor(list, cursor_at(room.bytes, set, TABLE_KEYS, 0));
  return list;
}
static V part_sealed_append(V list, V source) {
  if (LIKELY(is_plain_list(source))) {
    u64 from = LEN(list), count = LEN(source);
    if (from + count > EXTRA(list) >> 2) TAIL part_append(list, source);
#pragma nounroll
    for (u64 n = 0; n < count; n++) ELEMENT(list, from + n) = element_or_undefined(source, n);
    return LEN(list) = from + count, list;
  }
  if (is_standard(source, A_SET)) TAIL append_of_set(list, source);
  TAIL part_append(list, source);
}
constexpr auto part_sealed_iterate = iterate_in<IN_HEAP>, part_owned_sealed_iterate = part_owned_iterate;
