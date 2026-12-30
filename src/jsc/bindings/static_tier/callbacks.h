// clang-format off
// Shortcuts of the built-ins that go through any iterable, and the entry of a call that is guessed to walk over an array.

// All that "body" calls is inside of that frame. Like the prelude, it makes nothing in the region.
template<u32 key, auto body> OUTLINE V within_frame(SIX) {
  release_region();
  V result = in_frame<key>(body(a, b, c));
  keep(a), keep(b), keep(c);
  PROPAGATE;
  return result;
}
// As a loop with `of`. "visit" gets each item and its position, and may throw.
template<typename Visit> INLINE void visit_items(V source, Visit visit) {
  V steps = steps_of(source), item;
  for (u64 n = 0; !*throwing && (item = next_item(steps, n)) != HOLE && !*throwing; n++)
    if (visit(item, i64_V(n)); UNLIKELY(*throwing) && !is_stopping()) abandon_counted(steps, part_catch(), 0);
  keep(steps);
}

// Array.from

OUTLINE V mapped_items(V source, V map, V self) {
  u64 room = is_tagged(source, ARRAY_TAG, ARGUMENTS_TAG) ? LEN(source) : 4;
  if (!list_fits(room)) return too_long();
  V list = new_list(room);
  visit_items(source, [=](V item, V n) {
    if (map) item = call<2>(map, self, item, n);
    if (LIKELY(!*throwing) && !pushes(list, item)) too_long();
  });
  return list;
}
// As in `Array.from({ length }, f)`, where the literal may have an internal slot too.
INLINE B has_only_length(V o) {
  if (!is_record(o) || BODY(o)->proto != object_prototype || state.list_flags) return false;
  const Shape* s = SHAPE(BODY(o));
  const Property* p = PROPERTIES(s);
  return !(s->flags & UNIQUE) && (s->count == 1 || (s->count == 2 && is_hidden(p[1].key))) && p->key == parts.length_key && !p->flags;
}
OUTLINE V mapped_positions(V source, V map, V self) {
  u64 length = V_i64(FIELD(source, 0)), layout = LAYOUT(source + 4), list = new_list(length);
  for (u64 n = 0; n < length && !*throwing; n++) {
    V item = LIKELY(LAYOUT(source + 4) == layout && !state.list_flags) ? 0 : dyn_get(source, i64_V(n));
    if (map && LIKELY(!*throwing)) item = call<2>(map, self, item, i64_V(n));
    if (LIKELY(!*throwing)) part_push(list, item);
  }
  return list;
}
// For the same loop in generated code. Zero leaves the call to the built-in.
static u64 part_range_length(V self, V source) {
  if (self != parts.array_constructor || !has_only_length(source) || look(source, parts.iterator_symbol)) return 0;
  f64 length = V_f64(FIELD(source, 0));
  return length >= 1 && length <= 1 << 24 && length < state.sure_elements ? (release_region(), length) : 0;
}
MAKER(array_from) {
  // The prelude has a loop for typed arrays.
  NEED((self == parts.array_constructor || !self || is_record(self)) && (!b || can_call(b)) && !is_tagged(a, I8_TAG, BYTES_TAG));
  if (!b && (is_text(a) ? texts_iterate_plainly() : has_plain_steps(a) || are_plain_matches(a))) {
    V list = append_items(new_list<home>(home == IN_HEAP ? 4 : OWNED_ROOM), a);
    PROPAGATE;
    return list;
  }
  if (is_surely_iterable(a)) TAIL within_frame<FROM_FRAME, mapped_items>(f, self, a, b, c, d);
  NEED(has_only_length(a) && V_f64(FIELD(a, 0)) >= 0 && V_f64(FIELD(a, 0)) <= 1 << 24 && !look(a, parts.iterator_symbol));
  NEED_ROOM(list_fits(V_i64(FIELD(a, 0))));
  TAIL within_frame<FROM_FRAME, mapped_positions>(f, self, a, b, c, d);
}

// Map.groupBy and Object.groupBy

template<B makes_object> OUTLINE V grouped(V source, V key_for, V) {
  V groups = new_object(shapes.tables[MAP_TABLE], 1, with(0ul), parts.map_prototype);
  visit_items(source, [=](V item, V n) {
    V key = call<2>(key_for, 0, item, n);
    if (makes_object && !*throwing && !is_text(key)) key = is_simple(key) ? P_V(to_string(key)) : helper(TO_KEY, key);
    if (UNLIKELY(*throwing)) return;
    V list = on_table(TABLE_GET, MAP_TABLE, groups, key, 0);
    list ? part_push(list, item) : put_entry(groups, MAP_TABLE, key, array_of(item)) ?: too_long();
  });
  if (!makes_object || *throwing) return groups;
  V out = P_V(dyn_create(1)), t = FIELD(groups, 0);
  for (u32 n = 0; t && n < LEN(t); n += 2) put_member(out, ELEMENT(t, n), ELEMENT(t, n + 1));
  return keep(groups), out;
}
template<B makes_object> static V group_by(SIX) {
  NEED(can_call(b) && is_surely_iterable(a));
  TAIL within_frame<GROUP_FRAME, grouped<makes_object>>(f, self, a, b, c, d);
}
constexpr auto part_group_in_map = group_by<false>, part_group_in_object = group_by<true>;

// Guessed walks. See `#callWalk` in src/parts/emit.ts.

// The guess is the built-in, above the address of the cell for that member of Array.prototype. If this holds, its shortcut cannot give up.
INLINE B is_right_guess(u64 guess, V list) {
  return UNTYPED(V, (u64)(u32)guess) == guess >> 32 && is_usual(list) && (u64)currentStackPointer() >= STACK_BOTTOM + STACK_GUARD + SEGMENT / 2;
}
// Each of these gets the guess in place of the callee, and n arguments.
template<u32 n> OUTLINE V walk_unexpectedly(SIX) {
  u64 cell = (u32)f;
  Key key = ((BuiltinCell*)cell)->key;
  if (UNTYPED(V, cell) == HOLE) look(REALM->array, key), fill_builtin_cell(cell);
  TAIL invoke_other<n>(key, self, FIRST(n));
}
template<u32 n> static V guessed_walk(SIX) {
  if (UNLIKELY(!is_right_guess(f, self))) TAIL walk_unexpectedly<n>(f, self, a, b, c, d);
  state.call = n, f >>= 32;
  TAIL DIRECT(f)(f, self, FIRST(n));
}
// These get the description of the callback in its place, and its captures behind the arguments.
template<u32 n> OUTLINE V walk_with_new_closure(SIX) {
  u32 count = ((PartInfo*)a)->captures;
  a = new_closure(a, count, [=](P at) __attribute__((always_inline)) {
    if (count > 0) with(n > 1 ? c : b)(at);
    if (count > 1) with(n > 1 ? d : c)(at + 8);
    if (count > 2) with(d)(at + 16);
  });
  TAIL walk_unexpectedly<n>(f, self, FIRST(n));
}
// Its frame has only the closure. A saved register would need padding, in which an earlier call may have left an address.
template<u32 n> OUTLINE V walk_with_lent_closure(SIX) {
  V result;
  {
    u32 given = n + ((PartInfo*)a)->captures;
    V rest[] = { given > 1 ? b : 0, given > 2 ? c : 0, given > 3 ? d : 0, 0 };
    // As `#closure` makes one on the stack.
    V closure[] = { 1u << 31 | FUNCTION_TAG, 0, a << 32, rest[n - 1], rest[n], rest[n + 1] };
    state.call = n, f >>= 32;
    result = DIRECT(f)(f, self, (V)closure, n > 1 ? b : 0, 0, 0);
  }
  PROPAGATE;
  return result;
}
template<u32 n> static V lend_to_walk(SIX) {
  if (UNLIKELY(!is_right_guess(f, self))) TAIL walk_with_new_closure<n>(f, self, a, b, c, d);
  TAIL walk_with_lent_closure<n>(f, self, a, b, c, d);
}
constexpr auto part_walk1 = guessed_walk<1>, part_walk2 = guessed_walk<2>, part_lend_to_walk1 = lend_to_walk<1>, part_lend_to_walk2 = lend_to_walk<2>;
