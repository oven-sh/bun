// clang-format off
// Methods of built-ins in a program that cannot change those. As for "invoke_with", "f" is the key.

// The first four are by TableKind.
enum Receiver { A_MAP, A_SET, A_WEAK_MAP, A_WEAK_SET, A_TEXT, A_LIST, A_PATTERN };
// It has the standard prototype, and no method of its own.
INLINE B is_standard(V v, Receiver receiver) {
  if (receiver == A_TEXT || receiver == A_LIST) return receiver == A_TEXT ? is_text(v) : is_usual(v);
  if (receiver == A_PATTERN) return has_shape(v, shapes.regexp) && BODY(v)->proto == parts.regexp_prototype;
  return has_shape(v, shapes.tables[receiver]) && BODY(v)->proto == (&parts.map_prototype)[receiver];
}
template<u32 n> OUTLINE V invoke_other(SIX) {
  release_region();
  TAIL invoke_with<n>(f, self, a, b, c, d);
}
template<auto shortcut, u32 n, Receiver receiver> [[gnu::flatten]] static V sealed_method(SIX) {
  if (LIKELY(is_standard(self, receiver))) {
    state.call = n;
    TAIL shortcut(f, self, FIRST(n));
  }
  [[clang::noinline]] TAIL invoke_other<n>(f, self, a, b, c, d);
}
#define Y(X, name, count, receiver) constexpr auto part_sealed_##name##count = sealed_method<part_##name, count, receiver>;
SEALED_METHODS(Y, )
#undef Y

#define Z(Y, X, how, name, count, receiver) constexpr auto part_##how##_sealed_##name##count = sealed_method<part_##how##_##name, count, receiver>;
OWNED_METHODS(Z, , )
#undef Z

// A closure on the stack has only its header, its description and its captures. What may keep it gets a copy.
OUTLINE V part_escaped(V f) {
  // One of owned.h is whole, and may be compared.
  if (f - STACK_BOTTOM >= HEAP - STACK_BOTTOM || HEADER(f) > 0) return f;
  return part_closure((V)INFO(f), INFO(f)->captures, f + 24);
}
template<u32 n> OUTLINE V walk_other(SIX) { TAIL invoke_other<n>(f, self, part_escaped(a), b, 0, 0); }
template<auto shortcut, u32 n = 1> static V sealed_walk(SIX) {
  if (UNLIKELY(!is_usual(self) || !can_call(a) || (u64)currentStackPointer() < STACK_BOTTOM + STACK_GUARD + SEGMENT / 2)) TAIL walk_other<n>(f, self, a, b, c, d);
  if (n > 1) state.call = n;
  TAIL shortcut(f, self, a, n > 1 ? b : 0, c, d);
}
constexpr auto part_sealed_reduce2 = sealed_walk<part_reduce, 2>;
#define Y(X, name) constexpr auto part_sealed_##name##1 = sealed_walk<part_##name>;
WALKS(Y, )
#undef Y
constexpr auto part_owned_sealed_map1 = sealed_walk<part_owned_map>, part_owned_sealed_filter1 = sealed_walk<part_owned_filter>, part_owned_sealed_flat_map1 = sealed_walk<part_owned_flat_map>;
// For a walk in generated code, where the array has no element. A hole if that is skipped.
ONLY_COUNTED(walk_item, V list, V n, V visits_all) {
  if (is_regular(list) || !(visits_all || dyn_has(list, f64_V(n), false))) return visits_all ? 0 : HOLE;
  return *throwing ? 0 : dyn_get(list, f64_V(n));
}
static V part_list(V room) { return new_list(room); }
