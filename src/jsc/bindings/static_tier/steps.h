// clang-format off
// Iteration, generators and promises of a program in parts. The objects are the prelude's, and the positions here follow its stores.

// The captures of a frame.
enum { FRAME_STATE, FRAME_RESULT, FRAME_VALUE, FRAME_PROMISE };
INLINE V set_capture(V f, u64 n, V value) { return part_store(f + 24 + 8 * n, value); }
// That of a part needs no barrier while it runs. See boxes.h.
#define OF_RUNNING(frame, n) UNTYPED(V, &CAPTURE(frame, n))
// Empties the slots of a frame that have a bit.
static V part_forget(V first, V bits) {
  for (; bits; bits &= bits - 1) UNTYPED(V, first + 8 * std::countr_zero(bits)), UNTYPED(V, first + 8 * std::countr_zero(bits)) = 0;
  return 0;
}
// As "lend_pair", for code that reads both members at once.
INLINE V lend_result(V value, B is_done) {
  P o = (P)state.pair;
  HEADER(o) = IMMORTAL | OBJECT_TAG, set_body(o + 4, parts.result_shape, object_prototype, P_R(o + 20), 2 << 1);
  return UNTYPED(V, o + 20) = value, UNTYPED(V, o + 28) = boolean(is_done), P_V(o);
}
template<Home home = IN_HEAP> static V step_result(V value, B is_done) { return new_object<home>(parts.result_shape, 2, with(value, boolean(is_done))); }

// Generators

enum { GENERATOR_FRAME, GENERATOR_IS_DONE, GENERATOR_IS_RUNNING };
struct FrameState {
  // The return address of the `yield*` that it is suspended in, if that has a generator. The result of the frame is then that generator.
  u32 relays_at : 31;
  // Only a loop or a `yield*` has its generator, which then ends with it.
  u32 is_owned : 1;
} __attribute__((may_alias));
#define RELAYS_AT(frame) ((FrameState*)((frame) + 28))->relays_at
#define IS_OWNED(frame) ((FrameState*)((frame) + 28))->is_owned
SHORTCUT(new_generator) { return boxed_object(shapes.generator, is_tagged(b, OBJECT_TAG, BYTES_TAG) ? b : parts.generator_prototype, a, 2ul, 2ul); }
INLINE B is_suspended(V g) { return FIELD(g, GENERATOR_IS_RUNNING) == 2 && FIELD(g, GENERATOR_IS_DONE) == 2 && !is_stack_low(); }
INLINE B can_resume(V g) { return has_shape(g, shapes.generator) && is_suspended(g); }
struct Resumed { V value; B is_done; };
INLINE void drop_generator(V g) { drop_box(g, 20 + 8 * 3); }
// The generator of a relay is left to "part_relay_step" to drop, since the frame still has it as an operand.
template<B is_relayed = false> OUTLINE V end_generator(V g) {
  V frame = FIELD(g, GENERATOR_FRAME), result = CAPTURE(frame, FRAME_RESULT);
  FIELD(g, GENERATOR_IS_DONE) = 3, FIELD(g, GENERATOR_FRAME) = 0;
  if (!is_relayed && IS_OWNED(frame)) drop_generator(g);
  return drop_closure(frame), result;
}
// The last ones are only for a `yield*` whose generator has ended. The result of the frame is then what that has returned or thrown.
enum { BY_NEXT, BY_RETURN, BY_THROW, AFTER_END = 4, AFTER_THROW = 8, WAS_OWNED = 16 };
template<B is_relayed> OUTLINE Resumed pass_on(V g, V sent);
template<B is_relayed> INLINE Resumed resume_frame(V g, V sent, u32 mode) {
  V frame = FIELD(g, GENERATOR_FRAME);
  FIELD(g, GENERATOR_IS_RUNNING) = 3;
  V yields = call_known<2>(frame, 0, f64_V(mode), sent);
  FIELD(g, GENERATOR_IS_RUNNING) = 2;
  if (UNLIKELY(yields != 3 || *throwing)) return { end_generator<is_relayed>(g), true };
  V value = CAPTURE(frame, FRAME_VALUE);
  return CAPTURE(frame, FRAME_VALUE) = 0, Resumed { value, false };
}
template<B is_relayed = false> INLINE Resumed resume_generator(V g, V sent, u32 mode = BY_NEXT) {
  return mode == BY_NEXT && RELAYS_AT(FIELD(g, GENERATOR_FRAME)) ? pass_on<is_relayed>(g, sent) : resume_frame<is_relayed>(g, sent, mode);
}
// The frame would only hand the step to the inner generator and its value back, so it stays suspended until that one has ended.
template<B is_relayed> OUTLINE Resumed pass_on(V g, V sent) {
  V frame = FIELD(g, GENERATOR_FRAME), inner = CAPTURE(frame, FRAME_RESULT);
  u32 mode = BY_NEXT;
  if (LIKELY(can_resume(inner))) {
    Relay relay { innermost_relay, (u64)__builtin_frame_address(0), RELAYS_AT(frame) };
    innermost_relay = &relay, FIELD(g, GENERATOR_IS_RUNNING) = 3;
    B is_owned = IS_OWNED(FIELD(inner, GENERATOR_FRAME));
    Resumed step = resume_generator<true>(inner, sent);
    innermost_relay = relay.outer, FIELD(g, GENERATOR_IS_RUNNING) = 2;
    if (LIKELY(!step.is_done)) return step;
    mode = AFTER_END | (*throwing ? AFTER_THROW : 0) | (is_owned ? WAS_OWNED : 0), sent = 0;
    set_capture(frame, FRAME_RESULT, *throwing ? part_catch() : step.value);
  }
  return resume_frame<is_relayed>(g, sent, mode);
}
// Before the program may get to see it.
INLINE void disown(V g) {
  if (has_shape(g, shapes.generator) && FIELD(g, GENERATOR_FRAME)) IS_OWNED(FIELD(g, GENERATOR_FRAME)) = false;
}
template<u32 mode, Home home = IN_HEAP, Home = IN_HEAP> static V generator_method(SIX) {
  NEED(can_resume(self));
  auto [value, is_done] = resume_generator(self, a, mode);
  if (is_done) PROPAGATE;
  return step_result<home>(value, is_done);
}
WITH_HOMES(generator_next, generator_method, BY_NEXT)
constexpr auto part_generator_return = generator_method<BY_RETURN>, part_generator_throw = generator_method<BY_THROW>;

// Built-in iterators

INLINE V next_of_cursor(V cursor) { return ((Place*)&FIELD(cursor, CURSOR_PLACE))->width ? parts.cursor_next : parts.set_cursor_next; }
MAKER(cursor_next) {
  NEED(has_shape(self, shapes.cursor) && f == next_of_cursor(self));
  V value = step_cursor(self);
  return step_result<home>(value == HOLE ? 0 : value, value == HOLE);
}
constexpr auto part_set_cursor_next = part_cursor_next, part_owned_set_cursor_next = part_owned_cursor_next;
SHORTCUT(own_iterator) { NEED(is_tagged(self, OBJECT_TAG, OBJECT_TAG)); return self; }
// An IndexSteps, whose kind is "keys", "values" or "entries".
enum { STEPS_LIST, STEPS_KIND, STEPS_INDEX };
template<Home home = IN_HEAP> INLINE V new_index_steps(V list, V kind) { return new_object<home>(shapes.index, 3, with(list, kind, f64_V(-1)), parts.index_prototype); }
// An empty one may be detached.
INLINE B is_attached_view(V v) { return is_tagged(v, I8_TAG, BUFFER_TAG) && LEN(v); }
INLINE B is_index_steps(V v) {
  return has_shape(v, shapes.index) && BODY(v)->proto == parts.index_prototype && (is_regular(FIELD(v, STEPS_LIST)) || is_attached_view(FIELD(v, STEPS_LIST)));
}
// A hole at the end.
INLINE V step_index(V steps) {
  u64 list = FIELD(steps, STEPS_LIST), n = V_i64(FIELD(steps, STEPS_INDEX)) + 1, kind = *DATA(FIELD(steps, STEPS_KIND));
  UNTYPED(V, &FIELD(steps, STEPS_INDEX)) = i64_V(n < LEN(list) ? n : 1ul << 32);
  if (n >= LEN(list)) return HOLE;
  V item = SHORT_TAG(list) == ARRAY_TAG ? element_or_undefined(list, n) : typed_get(V_P(list), n);
  return kind == 'v' ? item : kind == 'k' ? i64_V(n) : array_of(i64_V(n), item);
}
MAKER(array_entries) { NEED(is_usual(self)); return new_index_steps<home>(self, parts.entries_text); }
SHORTCUT(array_keys) { NEED(is_usual(self)); return new_index_steps(self, parts.keys_key); }
SHORTCUT(array_values) { NEED(is_usual(self)); return new_index_steps(self, parts.values_text); }
// The next of the values of a plain array. A hole if there is none, or if these are other steps.
INLINE V peek_element(V steps) {
  if (!V_is_ref(steps) || LAYOUT(steps + 4) != layout_of(shapes.index, parts.index_prototype)) return HOLE;
  u64 list = FIELD(steps, STEPS_LIST), n = V_i64(FIELD(steps, STEPS_INDEX)) + 1;
  if (!is_plain_list(list) || n >= LEN(list) || *DATA(FIELD(steps, STEPS_KIND)) != 'v') return HOLE;
  return ELEMENT(list, n);
}
INLINE void pass_element(V steps) { UNTYPED(V, &FIELD(steps, STEPS_INDEX)) = f64_V(V_f64(FIELD(steps, STEPS_INDEX)) + 1); }
INLINE V next_element(V steps) {
  V value = peek_element(steps);
  if (value != HOLE) pass_element(steps);
  return value;
}
OUTLINE V any_index_next(SIX) {
  NEED(is_index_steps(self));
  V value = step_index(self);
  return step_result(value == HOLE ? 0 : value, value == HOLE);
}
SHORTCUT(index_next) {
  if (V value = next_element(self); LIKELY(value != HOLE)) [[clang::always_inline]] return step_result(value, false);
  TAIL any_index_next(f, self, a, b, c, d);
}
OUTLINE V delegate_to_generator(SIX) {
  auto [value, is_done] = resume_generator(a, d);
  if (is_done) {
    PROPAGATE;
  } else if (self && !CAPTURE(self, FRAME_RESULT)) RELAYS_AT(self) = OWN_RETURN_ADDRESS, OF_RUNNING(self, FRAME_RESULT) = a;
  return lend_result(value, is_done);
}
INLINE V throw_sent(SIX) { return throw_counted(d); }
OUTLINE V delegate_to_other(SIX) {
  disown(a), self = 0, state.call = 4;
  B is_cursor = has_shape(a, shapes.cursor) && b == next_of_cursor(a);
  NEED(c == f64_V(0) && (is_cursor || (b == parts.index_next && is_index_steps(a))));
  V value = is_cursor ? step_cursor(a) : step_index(a);
  return lend_result(value == HOLE ? 0 : value, value == HOLE);
}
// Of a `yield*`. It gets the iterator, its `next`, the mode and what was sent. The receiver is the frame, or 0.
INLINE V delegate(SIX) {
  if (LIKELY(c == f64_V(BY_NEXT))) {
    if (b == parts.generator_next && can_resume(a)) TAIL delegate_to_generator(f, self, a, b, c, d);
    if (V value = b == parts.index_next ? next_element(a) : HOLE; value != HOLE) return lend_result(value, false);
  }
  TAIL delegate_to_other(f, self, a, b, c, d);
}
SHORTCUT(delegate_step) { TAIL delegate(f, 0, a, b, c, d); }
// Generated code passes its frame, for which "pass_on" may then stand in.
static V part_relay_step(SIX) {
  if (RELAYS_AT(self)) {
    V outcome = CAPTURE(self, FRAME_RESULT), mode = V_i64(c);
    RELAYS_AT(self) = 0, CAPTURE(self, FRAME_RESULT) = 0;
    if (mode & WAS_OWNED) drop_generator(a);
    if (mode & AFTER_THROW) TAIL counted<throw_sent>(0ul, 0ul, 0ul, 0ul, 0ul, outcome);
    if (mode & AFTER_END) return lend_result(outcome, true);
  }
  TAIL delegate(f, self, a, b, c, d);
}
SHORTCUT(same_object) { NEED(is_tagged(a, OBJECT_TAG, BYTES_TAG)); return a; }

// Iteration. A plain array stands for its own iterator.

// Whether that is the `next` of a built-in iterator, whose steps then need no result objects.
INLINE B is_own_next(V o, V next) {
  R shape = BODY(o)->shape;
  return shape == shapes.generator ? next == parts.generator_next : shape == shapes.cursor ? next == next_of_cursor(o) : shape == shapes.index && next == parts.index_next;
}
// Or 0. A new cursor is made at the given place, if there is one.
static V plain_steps(V v, P at) {
  if (has_usual_protocol(v)) return v;
  if (!is_tagged(v, OBJECT_TAG, OBJECT_TAG)) return 0;
  if (is_sealed_cursor(v)) return v;
  B is_known = is_sealed_table(v, SET_TABLE) || is_sealed_table(v, MAP_TABLE);
  V shape = BODY(v)->shape, method = is_known ? HOLE : look(v, parts.iterator_symbol);
  if (method == parts.own_iterator) return is_own_next(v, look(v, parts.next_key)) ? v : 0;
  B is_set = shape == shapes.tables[SET_TABLE];
  if ((!is_known && method != (is_set ? parts.set_iterator : parts.map_iterator)) || (!is_set && shape != shapes.tables[MAP_TABLE])) return 0;
  if (!is_known && look(is_set ? parts.set_cursor_prototype : parts.cursor_prototype, parts.next_key) != (is_set ? parts.set_cursor_next : parts.cursor_next)) return 0;
  return cursor_at(at ?: part_alloc(CURSOR_SIZE), v, is_set ? TABLE_KEYS : TABLE_ENTRIES, !is_set);
}
enum { STEPS_TEXT, STEPS_TO, STEPS_FROM };
INLINE B texts_iterate_plainly(void) { return look(parts.string_prototype, parts.iterator_symbol) == parts.text_iterator && look(parts.text_steps_prototype, parts.next_key) == parts.text_next; }
INLINE B is_text_steps(V steps) { return has_shape(steps, shapes.text_steps) && BODY(steps)->proto == parts.text_steps_prototype && is_text(FIELD(steps, STEPS_TEXT)); }
// A ProtocolSteps, which stands for any other iterator.
enum { STEPS_ITERATOR, STEPS_NEXT, STEPS_LAST };
INLINE B is_protocol_steps(V steps) { return LAYOUT(steps + 4) == layout_of(shapes.protocol, parts.protocol_prototype); }
// Its Symbol.iterator, if that is a method of the program. Otherwise 0.
INLINE V own_iterator_method(V v) {
  V method = is_tagged(v, OBJECT_TAG, OBJECT_TAG) ? look(v, parts.iterator_symbol) : 0;
  return is_of_part(method) && !is_at_limit() ? method : 0;
}
OUTLINE V other_steps(V source) {
  if (is_attached_view(source) && look(source, parts.iterator_symbol) == parts.view_values && look(parts.index_prototype, parts.next_key) == parts.index_next)
    return new_index_steps(source, parts.values_text);
  V method = own_iterator_method(source);
  if (!method) return helper(ITERATE, source);
  V iterator = (release_region(), call<0>(method, source));
  if (*throwing) return 0;
  V next = is_tagged(iterator, OBJECT_TAG, OBJECT_TAG) ? look(iterator, parts.next_key) : 0;
  if (is_of_part(next)) return new_object(shapes.protocol, 3, with(iterator, next, 0ul), parts.protocol_prototype);
  return next && is_own_next(iterator, next) ? iterator : helper(STEPS_OF, iterator);
}
COUNTED(iterate, V source) {
  if (are_plain_matches(source)) return source;
  if (is_text(source) && texts_iterate_plainly()) return new_object<IN_HEAP>(shapes.text_steps, 3, with(source, f64_V(0), f64_V(0)), parts.text_steps_prototype);
  return plain_steps(source) ?: other_steps(source);
}
OUTLINE V steps_of(V source) { return iterate_counted(source); }
// Whether that neither fails nor runs a getter.
OUTLINE B is_surely_iterable(V v) {
  if (is_text(v)) return texts_iterate_plainly();
  return plain_steps(v, CursorRoom().bytes) || own_iterator_method(v) || (is_attached_view(v) && look(v, parts.iterator_symbol) == parts.view_values);
}
// In a loop, which counts its rounds, a typed array stands for its iterator as an array does.
OUTLINE V iterate_other(V source) {
  if (is_attached_view(source) && LEN(source) < MAX_LENGTH && !state.list_flags && look(source, parts.iterator_symbol) == parts.view_values) return source;
  TAIL counted<iterate_counted>(source);
}
INLINE V steps_of_view(V view, u64 done) { return new_object(shapes.index, 3, with(view, parts.values_text, i64_V(done - 1)), parts.index_prototype); }
// Whether the first memo says that it has this member.
INLINE B surely_has(V o, Key key, V member) {
  Memo* m = first_memo(READS, LAYOUT(o + 4), key);
  return is_for(m, LAYOUT(o + 4), key) && value_by(m, BODY(o)) == member;
}
OUTLINE V iterate_table(V source) {
  B is_set = BODY(source)->shape == shapes.tables[SET_TABLE];
  if (LIKELY(surely_has(source, parts.iterator_symbol, is_set ? parts.set_iterator : parts.map_iterator)))
    if (LIKELY(surely_has(is_set ? parts.set_cursor_prototype : parts.cursor_prototype, parts.next_key, is_set ? parts.set_cursor_next : parts.cursor_next)))
      if (P at = ready_cell(CURSOR_SIZE)) return cursor_at(at, source, is_set ? TABLE_KEYS : TABLE_ENTRIES, !is_set);
  TAIL counted<iterate_counted>(source);
}
static V part_iterate(V source) {
  if (LIKELY(is_plain_list(source))) return source;
  if (has_shape(source, shapes.tables[MAP_TABLE]) || has_shape(source, shapes.tables[SET_TABLE])) TAIL iterate_table(source);
  if (has_shape(source, shapes.cursor) && surely_has(source, parts.iterator_symbol, parts.own_iterator) && surely_has(source, parts.next_key, next_of_cursor(source))) return source;
  TAIL iterate_other(source);
}
// Only in a sealed program.
template<Home home> static V iterate_in(V source) {
  if (LIKELY(is_plain_list(source))) return source;
  if (has_shape(source, shapes.tables[SET_TABLE]) && BODY(source)->proto == parts.set_prototype) return on_table<home>(TABLE_KEYS, SET_TABLE, source, 0, 0);
  if (has_shape(source, shapes.tables[MAP_TABLE]) && BODY(source)->proto == parts.map_prototype) return on_table<home>(TABLE_ENTRIES, MAP_TABLE, source, 0, 0);
  if (has_shape(source, shapes.cursor) && BODY(source)->proto == (next_of_cursor(source) == parts.cursor_next ? parts.cursor_prototype : parts.set_cursor_prototype)) return source;
  TAIL iterate_other(source);
}
constexpr auto part_owned_iterate = iterate_in<IN_REGION>;
// These two get what a generator function has just returned.
template<auto read> INLINE B is_usual_generator(V g) { return read(g, parts.iterator_symbol) == parts.own_iterator && read(g, parts.next_key) == parts.generator_next; }
OUTLINE V own_if_usual(V g) { return IS_OWNED(FIELD(g, GENERATOR_FRAME)) = is_usual_generator<look>(g); }
static V part_own_generator(V g) {
  if (UNLIKELY(!is_usual_generator<glance>(g))) TAIL own_if_usual(g);
  return IS_OWNED(FIELD(g, GENERATOR_FRAME)) = true;
}
static V part_iterate_own(V g) {
  if (LIKELY(part_own_generator(g))) return g;
  TAIL counted<iterate_counted>(g);
}
// For a loop that has the code of its generator inlined, and no object yet. See generators.ts. These get what it would inherit from.
OUTLINE V inherits_usual_steps(V above) { return is_usual_generator<look>(above); }
static V part_inherits_steps(V above) {
  if (!is_tagged(above, OBJECT_TAG, OBJECT_TAG)) return false;
  if (LIKELY(is_usual_generator<glance>(above))) return true;
  TAIL inherits_usual_steps(above);
}
static V part_inherits_return(V above) { return look(above, parts.close_key) == parts.generator_return; }
static V part_blank_frame(V info) { return part_frame(info, 24 + 8 * ((FunctionInfo*)info)->captures, 0, 0, 0); }
// A Taker, for a pattern.
enum { TAKER_STEPS, TAKER_HAS_MORE };
COUNTED(take, V source) {
  if (is_tagged(source, ARRAY_TAG, ARGUMENTS_TAG)) return enter_helper(TAKE, source);
  V steps = steps_of(source);
  return *throwing ? 0 : new_object(shapes.taker, 2, with(steps, boolean(true)), parts.taker_prototype);
}
static V part_take(V source) {
  if (LIKELY(is_usual(source))) return source;
  TAIL counted<take_counted>(source);
}
INLINE V step_generator(V g, V) {
  auto [value, is_done] = resume_generator(g, 0);
  return is_done ? HOLE : value;
}
INLINE V failed_step(V, V) { return 0; }
OUTLINE V next_of_generator(V g, V) {
  auto [value, is_done] = resume_generator(g, 0);
  if (is_done && *throwing) TAIL counted<failed_step>(0ul, 0ul);
  return is_done ? HOLE : value;
}
INLINE B can_call_next(V steps) { return is_protocol_steps(steps) && is_callable(FIELD(steps, STEPS_NEXT)) && !is_at_limit(); }
OUTLINE V call_next(V steps, V) {
  V result = (release_region(), call<0>(FIELD(steps, STEPS_NEXT), FIELD(steps, STEPS_ITERATOR)));
  if (UNLIKELY(*throwing)) return HOLE;
  if (has_shape(result, parts.result_shape)) return is_true(FIELD(result, 1)) ? HOLE : +FIELD(result, 0);
  if (UNLIKELY(!is_tagged(result, OBJECT_TAG, BYTES_TAG))) return helper(CHECK_RESULT, result);
  auto read = [=](Key key) __attribute__((always_inline)) {
    V found = look(result, key);
    return LIKELY(found != HOLE) ? found : get_named(result, key, 0);
  };
  V is_done = read(parts.done_key);
  return *throwing || is_true(is_done) ? HOLE : read(parts.value_key);
}
OUTLINE V step_stage(V stage);
// A hole at the end, which the helper tells by returning its second argument.
COUNTED(next, V steps, V n) {
  if (V names = SHORT_TAG(steps) == ARRAY_TAG ? names_behind_positions(V_P(steps)) : 0) {
    u64 count = dyn_length(V_P(steps));
    return n < count ? P_V(str_integer(n)) : n - count < LEN(names) ? +ELEMENT(names, n - count) : HOLE;
  }
  if (SHORT_TAG(steps) == ARRAY_TAG) return n < LEN(steps) && ELEMENT(steps, n) != HOLE ? +ELEMENT(steps, n) : (i64)n < dyn_length(V_P(steps)) ? dyn_get(steps, f64_V(n)) : HOLE;
  if (has_shape(steps, shapes.cursor)) return step_cursor(steps);
  if (can_resume(steps)) return step_generator(steps, n);
  if (is_index_steps(steps)) return step_index(steps);
  if (is_text_steps(steps)) {
    u64 s = FIELD(steps, STEPS_TEXT), at = V_i64(FIELD(steps, STEPS_TO));
    if (at >= LEN(s)) return HOLE;
    if (!is_pair(V_P(s), at)) return FIELD(steps, STEPS_TO) = i64_V(at + 1), P_V(str_unit(str_code(V_P(s), at)));
  }
  if (can_call_next(steps)) return call_next(steps, n);
  if (can_match_next(steps)) return next_match(steps);
  if (has_shape(steps, shapes.stage)) return step_stage(steps);
  // A SegmentSteps, which has a fourth slot.
  if (begins_like(steps, shapes.index) && is_plain_list(FIELD(steps, 0)) && *DATA(FIELD(steps, 1)) == 'v')
    if (u64 n = V_i64(FIELD(steps, 2)) + 1; n < LEN(FIELD(steps, 0))) return FIELD(steps, 2) = i64_V(n), element_or_undefined(FIELD(steps, 0), n);
  V value = helper(NEXT, steps, parts.helpers[NEXT]);
  return value == parts.helpers[NEXT] ? HOLE : value;
}
OUTLINE V next_item(V steps, u64 n = 0) { return next_counted(steps, n); }
// The next entry of a cursor, which moves on. Null if it has to skip one or to find its place, or is at the end.
INLINE P next_entry(V cursor) {
  Place& place = *(Place*)&FIELD(cursor, CURSOR_PLACE);
  V t = FIELD(cursor, CURSOR_TABLE), n = place.at;
  if (UNLIKELY(!t || t != FIELD(FIELD(cursor, CURSOR_OWNER), 0) || n >= LEN(t) || ELEMENT(t, n) == HOLE)) return 0;
  return place.at = n + 1 + place.width, DATA(t) + 8 * n;
}
INLINE B ends_cursor(V cursor) {
  Place& place = *(Place*)&FIELD(cursor, CURSOR_PLACE);
  V t = FIELD(cursor, CURSOR_TABLE);
  if (t != FIELD(FIELD(cursor, CURSOR_OWNER), 0) || (t && place.at < LEN(t))) return false;
  return place.at = ~0u, FIELD(cursor, CURSOR_TABLE) = 0, true;
}
OUTLINE V next_of_table(V steps, V) { return ends_cursor(steps) ? HOLE : step_cursor(steps); }
// These two expect the position to be the count of the loop, which is at hand sooner. STEPS_FROM only matters within a step of the prelude.
OUTLINE V next_of_text(V steps, V n) {
  if (V s = FIELD(steps, STEPS_TEXT); is_text_steps(steps) && FIELD(steps, STEPS_TO) == i64_V(n)) {
    if (n >= LEN(s)) return HOLE;
    if (P unit = is_rope(s) || U16_IS_LEAD(str_code(V_P(s), n)) ? 0 : ready_unit(str_code(V_P(s), n))) return UNTYPED(V, &FIELD(steps, STEPS_TO)) = i64_V(n + 1), P_V(unit);
  }
  TAIL counted<next_counted>(steps, n);
}
OUTLINE V next_of_view(V steps, V n) {
  if (V view = FIELD(steps, 0); is_tagged(view, I8_TAG, BYTES_TAG) && n < LEN(view) && FIELD(steps, 2) == i64_V((i64)n - 1) && *DATA(FIELD(steps, 1)) == 'v')
    return UNTYPED(V, &FIELD(steps, 2)) = i64_V(n), typed_get(V_P(view), n);
  if (V value = next_element(steps); value != HOLE) return value;
  if (V list = FIELD(steps, STEPS_LIST); is_plainly_sparse(list) && BODY(steps)->proto == parts.index_prototype && *DATA(FIELD(steps, STEPS_KIND)) == 'v')
    if (u64 at = V_i64(FIELD(steps, STEPS_INDEX)) + 1ul; at < (u64)dyn_length(V_P(list)))
      if (V value = get_far(V_P(list), at); value != HOLE) return pass_element(steps), value;
  TAIL counted<next_counted>(steps, n);
}
RARE V next_of_detached(V view, V n) { return next_item(steps_of_view(view, n)); }
static V part_next(V steps, V n) {
  if (BODY(steps)->shape == shapes.cursor) {
    const Place& place = *(Place*)&FIELD(steps, CURSOR_PLACE);
    if (P at = place.op == TABLE_ENTRIES ? 0 : next_entry(steps)) return UNTYPED(V, at + 8 * (place.op == TABLE_VALUES ? place.width : 0));
    TAIL next_of_table(steps, n);
  }
  if (LIKELY(SHORT_TAG(steps) == ARRAY_TAG && (n < LEN(steps) ? ELEMENT(steps, n) != HOLE : !is_sparse(V_P(steps))))) return n < LEN(steps) ? +ELEMENT(steps, n) : HOLE;
  if (BODY(steps)->shape == shapes.generator && is_suspended(steps)) TAIL next_of_generator(steps, n);
  if (BODY(steps)->shape == shapes.text_steps) TAIL next_of_text(steps, n);
  if (BODY(steps)->shape == shapes.index) TAIL next_of_view(steps, n);
  if (SHORT_TAG(steps) >= I8_TAG) {
    if (LIKELY(LEN(steps))) return n < LEN(steps) ? typed_get(V_P(steps), n) : HOLE;
    TAIL counted<next_of_detached>(steps, n);
  }
  if (can_call_next(steps)) TAIL counted<call_next>(steps, n);
  TAIL counted<next_counted>(steps, n);
}
// It is outside of the heap, and lasts until the next one. What is being iterated over holds the values.
INLINE V lend_pair(V first, V second) {
  P pair = (P)state.pair;
  *(Sequence*)pair = Sequence { { IMMORTAL | ARRAY_TAG }, 2, P_R(pair + 32), 2 << 2 };
  LAYOUT(pair + 16) = list_layout, UNTYPED(V, pair + 32) = first, UNTYPED(V, pair + 40) = second;
  return P_V(pair);
}
// For a loop that takes each item apart at once.
OUTLINE V next_pair_of_table(V steps, V) { return ends_cursor(steps) ? HOLE : step_cursor<lend_pair>(steps); }
static V part_next_pair(V steps, V n) {
  if (LIKELY(state.plain_layout == list_layout)) {
    if (has_shape(steps, shapes.cursor)) {
      const Place& place = *(Place*)&FIELD(steps, CURSOR_PLACE);
      if (P at = place.op == TABLE_ENTRIES ? next_entry(steps) : 0) return lend_pair(UNTYPED(V, at), UNTYPED(V, at + 8 * place.width));
      TAIL next_pair_of_table(steps, n);
    }
    if (has_shape(steps, shapes.index) && is_plain_list(FIELD(steps, 0)) && *DATA(FIELD(steps, 1)) == 'e') {
      u64 list = FIELD(steps, 0), at = V_i64(FIELD(steps, 2)) + 1;
      UNTYPED(V, &FIELD(steps, 2)) = i64_V(at < LEN(list) ? at : INT32_MAX);
      return at < LEN(list) ? lend_pair(i64_V(at), element_or_undefined(list, at)) : HOLE;
    }
  }
  TAIL part_next(steps, n);
}
COUNTED(taken, V taker, V n) {
  // At a hole. A default or a target of the pattern may have made the array irregular.
  if (SHORT_TAG(taker) == ARRAY_TAG) return is_regular(taker) ? 0 : dyn_get(taker, f64_V(n));
  if (UNLIKELY(!has_shape(taker, shapes.taker))) return helper(TAKEN, taker);
  if (FIELD(taker, TAKER_HAS_MORE) != boolean(true)) return 0;
  // An iterator that throws is not closed.
  FIELD(taker, TAKER_HAS_MORE) = boolean(false);
  V value = next_item(FIELD(taker, TAKER_STEPS));
  return *throwing || value == HOLE ? 0 : (FIELD(taker, TAKER_HAS_MORE) = boolean(true), value);
}
static V part_taken(V taker, V n) {
  if (LIKELY(SHORT_TAG(taker) == ARRAY_TAG)) {
    if (n >= LEN(taker)) return 0;
    if (LIKELY(ELEMENT(taker, n) != HOLE)) return ELEMENT(taker, n);
    if (LIKELY(is_plain_list(taker))) return 0;
  }
  TAIL counted<taken_counted>(taker, n);
}
// Only a loop passes "done", and only a loop has a typed array for its steps.
COUNTED(close, V steps, V done) {
  if (is_tagged(steps, I8_TAG, BUFFER_TAG)) {
    if (LIKELY(!look(parts.index_prototype, parts.close_key))) return 0;
    steps = steps_of_view(steps, done);
  }
  if (has_shape(steps, shapes.taker)) {
    if (FIELD(steps, TAKER_HAS_MORE) != boolean(true)) return 0;
    steps = FIELD(steps, TAKER_STEPS);
  }
  B is_builtin = has_shape(steps, shapes.cursor) || is_text_steps(steps) || is_index_steps(steps);
  if (is_builtin ? !look(steps, parts.close_key) : is_protocol_steps(steps) && !look(FIELD(steps, STEPS_ITERATOR), parts.close_key)) return 0;
  if (can_resume(steps) && look(steps, parts.close_key) == parts.generator_return) return resume_generator(steps, 0, 1), 0;
  return disown(steps), helper(CLOSE, steps);
}
static V part_close(V steps, V done) {
  if (LIKELY(SHORT_TAG(steps) == ARRAY_TAG || (has_shape(steps, shapes.cursor) && !look(steps, parts.close_key)))) return 0;
  TAIL counted<close_counted>(steps, done);
}
// Throws the exception again.
ONLY_COUNTED(abandon, V steps, V error, V done) {
  if (is_tagged(steps, I8_TAG, BUFFER_TAG)) steps = steps_of_view(steps, done);
  if (SHORT_TAG(steps) != ARRAY_TAG) disown(steps), helper(ABANDON, steps);
  return *throwing ? 0 : throw_counted(error);
}
OUTLINE B append_characters(V list, V s) {
  return LEN(list) + LEN(s) <= MAX_LENGTH && texts_iterate_plainly() && add_characters(list, s, true);
}
// A match takes far more than its text.
INLINE B lacks_room_for_match(V list, V steps) { return (LEN(list) % 4096 == 0 || LEN(list) == EXTRA(list) >> 2) && has_shape(steps, shapes.matches) && !has_room_for_piece(list); }
COUNTED(append, V list, V source) {
  CursorRoom room;
  V steps = is_plain_list(source) || SHORT_TAG(list) == ARGUMENTS_TAG ? source : plain_steps(source, room.bytes);
  if (!steps && are_plain_matches(source)) steps = source;
  if (!steps && own_iterator_method(source) && (steps = other_steps(source), *throwing)) return 0;
  if (!steps) return is_text(source) && append_characters(list, source) ? list : helper(APPEND, list, source);
  if (has_shape(steps, shapes.cursor)) return has_room_to_drain(list, steps) ? (drain_cursor(list, steps), list) : too_long();
  if (SHORT_TAG(steps) != ARRAY_TAG) {
    for (V value; (value = next_counted(steps, 0)) != HOLE && !*throwing;)
      if ((UNLIKELY(LEN(list) >> 16) && lacks_room_for_match(list, steps)) || !pushes(list, value)) return too_long();
    return list;
  }
  if (UNLIKELY(!list_takes(V_P(list), LEN(source)))) return too_long();
  for (u32 n = 0, at = LEN(list), count = LEN(source); n < count; n++) UNTYPED(V, DATA(list) + 8ul * (at + n)) = element_or_undefined(source, n);
  return note_stores(DATA(list) + 8ul * LEN(list), 8ul * LEN(source)), LEN(list) += LEN(source), list;
}
OUTLINE V append_items(V list, V source) { return append_counted(list, source); }
// From an array or a set.
static V part_append(V list, V source) {
  B is_list = is_plain_list(source);
  if (!is_list && !is_sealed_table(source, SET_TABLE)) TAIL counted<append_counted>(list, source);
  V from = is_list ? source : +FIELD(source, 0);
  if (!from || !LEN(from)) return list;
  if (UNLIKELY(LEN(from) + LEN(list) > 1024)) TAIL counted<append_counted>(list, source);
  array_reserve(V_P(list), LEN(list) + LEN(from), 8);
  P first = DATA(list) + 8 * LEN(list), to = first;
#pragma nounroll
  for (P at = DATA(from), end = at + 8 * LEN(from); at < end; at += 8)
    if (V v = UNTYPED(V, at); LIKELY(v != HOLE) || (v = 0, is_list)) UNTYPED(V, to) = v, to += 8;
  return note_stores(first, to - first), LEN(list) += (to - first) >> 3, list;
}
// The list of `f(...source)`. Up to four arguments are in registers before anything can change it.
COUNTED(spread_alone, V source, V, V) {
  V list = new_list(4);
  return append_items(list, source), list;
}
static V part_spread_alone(V source, V f, V self) {
  if (LIKELY(is_plain_list(source) && (LEN(source) <= 4 || reads_at_once(f, self, source)))) {
    u32 n = 0;
    while (n < LEN(source) && ELEMENT(source, n) != HOLE) n++;
    if (n == LEN(source)) return source;
  }
  TAIL counted<spread_alone_counted>(source, f, self);
}
OUTLINE B has_plain_steps(V v) { return plain_steps(v, CursorRoom().bytes); }

// Asynchronous context. This is the handle of the latest one, or the current one itself in a program that has runtime/system.

static V context_handle;
static V part_context(void) { return context_handle; }
static V part_set_context(V context) { return context == context_handle ? 0 : part_store((V)&context_handle, context), 0; }
static V dyn_context(void) { return context_handle; }
static void dyn_enter(V context) { part_set_context(context); }
OUTLINE V context_of_engine(void) {
  JSObject* context = !is_connected() ? nullptr : BRIDGE.realm->m_asyncContextData->getInternalField(0).getObject();
  if (context && (!context_handle || BRIDGE.hosts[V_i64(FIELD(context_handle, 0))].get() != context)) part_store((V)&context_handle, helper(CONTEXT));
  return context ? context_handle : 0;
}
INLINE V current_context(void) { return LIKELY(program.has_system) ? context_handle : context_of_engine(); }
// A job starts in none.
INLINE void enter_context(V handle) {
  if (handle && (part_set_context(handle), !program.has_system)) host_enter(V_i64(FIELD(handle, 0)));
}
INLINE void switch_context(V handle) {
  program.has_system ? (void)part_set_context(handle) : (host_enter(0), enter_context(handle));
}
// AsyncResource.bind. Its captures are the function and the context, and its slots are behind them.
SHORTCUT(bind_context) {
  V length = state.call == 1 && is_tagged(a, FUNCTION_TAG, FUNCTION_TAG) && shape_find(SHAPE(BODY(a)), parts.length_key) == 0 ? +FIELD(a, 0) : 0;
  NEED(V_is_number(length));
  V context = current_context();
  PROPAGATE;
  V bound = new_closure(parts.in_context, 4, with(a, context, length, (V)parts.bound_name));
  return BODY(bound)->slots = bound + 40, BODY(bound)->room = 2 << 1, bound;
}
ONLY_COUNTED(in_context, SIX) {
  auto [count, args] = std::pair { argument_count(), state.arguments };
  V outer = is_stack_low() ? overflow_counted(0) : current_context();
  if (*throwing) return 0;
  state.call = count, state.arguments = args;
  switch_context(CAPTURE(f, 1));
  V result = DIRECT(CAPTURE(f, 0))(CAPTURE(f, 0), self, a, b, c, d);
  return switch_context(outer), result;
}
static u64 disablings;
static void dyn_disabled_storage(void) { disablings++; }
SHORTCUT(get_store) {
  NEED(is_record(self) && is_callable(look(self, parts.make_real_key)) && !disablings && !is_stack_low());
  auto [count, args] = std::pair { state.call, state.arguments };
  V context = look(self, parts.real_key) ? current_context() : 0;
  PROPAGATE;
  if (!context) return 0;
  i64 at = shape_find(SHAPE(BODY(context)), parts.stores_key);
  if (V stores = at < 0 ? 0 : +FIELD(context, at); is_plain_list(stores))
    for (u32 n = 0; n + 1 < LEN(stores); n += 2) if (ELEMENT(stores, n) == self) return ELEMENT(stores, n + 1);
  state.call = count, state.arguments = args;
  SLOWLY;
}

// Jobs. The loop of the prelude leaves them to this one for as long as nothing else has happened.

// While "job" runs, it has no caller but the loop.
static struct { V job; u64 engine; B stops_at_tick; } job_loop;
INLINE u64 state_of_engine(void) { return UNLIKELY(is_connected()) ? (u64)BRIDGE.turns << 32 | host_microtasks() << 1 | 1 : 0; }
INLINE B may_run_jobs(void) { return job_loop.job && job_loop.engine == state_of_engine() && !(job_loop.stops_at_tick && LEN(R_P(parts.ticks))); }
static void dyn_stop_jobs(void) { job_loop.engine = 2; }
static void dyn_react(V record);
// This and `part_await` are aligned for the same reason as `frames_capture`.
[[gnu::aligned(32)]] static void dyn_run_jobs(u64 stops_at_tick) {
  P jobs = R_P(parts.jobs);
  job_loop = { 0, state_of_engine(), !!stops_at_tick };
  // One comparison finds a function, with enough stack to call it.
  u8 last_other_tag = is_stack_low() ? 0xff : CELL_TAG;
  asm("" : "+r"(last_other_tag));
  do {
    V job = ELEMENT(jobs, 0);
    if (--LEN(jobs)) shift_data(jobs, 8), EXTRA(jobs) = (EXTRA(jobs) - 4) | SHIFTED;
    job_loop.job = job;
    SHORT_TAG(job) > last_other_tag ? (void)call<0>(job, 0) : LIKELY(last_other_tag == CELL_TAG) ? dyn_react(job) : (void)overflow_counted(0);
    if (keep(job), UNLIKELY(*throwing)) break;
    context_handle = 0, pause_between_jobs(allowance >> 3);
  } while (LEN(jobs) && may_run_jobs());
  job_loop.job = 0;
  if (UNLIKELY(has_shown_targets) && !*throwing) end_showings_if_idle();
}
// The usual case of a stub tests for this first. It then calls nothing, and so saves no registers.
INLINE B has_room_for_job(void) { return LIKELY(LEN(R_P(parts.jobs)) < EXTRA(R_P(parts.jobs)) >> 2); }
INLINE void append_job(V job) { append_job_to(R_P(parts.jobs), job); }
SHORTCUT(queue_microtask) {
  NEED(state.call <= 4 && is_of_part(a) && program.has_system && !context_handle);
  return queue_job(a), 0;
}

// Promises. See promises.h.

INLINE V promise_with(u32 outcome, V value) {
  P o = part_alloc(28);
  HEADER(o) = OBJECT_TAG | outcome << STRUCT_SHIFT, set_body(o + 4, shapes.promise, parts.promise_prototype, P_R(o + 20), 2);
  return with(value)(o + 20), P_V(o);
}
static V new_promise(void) { return promise_with(IS_PENDING, 0); }
OUTLINE B check_promises(void) {
  Body* b = BODY((V)parts.promise_prototype);
  auto has = [&](Key key, V value) {
    i64 n = shape_find(SHAPE(b), key);
    return n >= 0 && SLOT(b, n) == value;
  };
  return SHAPE(b)->flags & BUILTIN && has(parts.then_key, parts.promise_then) && has(REALM->constructor_key, parts.promise_constructor) && (plain_promises = layout_of(shapes.promise, parts.promise_prototype));
}
// Whether Promise.prototype has its original "then" and "constructor". That is looked up again after each change to a built-in.
INLINE B are_promises_plain(void) { return LIKELY(plain_promises != NO_LAYOUT) || check_promises(); }
INLINE B is_surely_plain(V v) { return check_alive(v), V_is_ref(v) && LAYOUT(v + 4) == plain_promises; }
// Calling its `then` would run nothing of the program's.
OUTLINE B has_usual_then(V v) {
  return is_promise(v) && BODY(v)->proto == parts.promise_prototype && look(v, parts.then_key) == parts.promise_then
    && look(v, REALM->constructor_key) == parts.promise_constructor && are_promises_plain();
}
INLINE B is_plain_promise(V v) { return is_surely_plain(v) || (is_tagged(v, OBJECT_TAG, OBJECT_TAG) && BODY(v)->proto == parts.promise_prototype && has_usual_then(v)); }
// Whether a handler is no news to the engine or to a listener. One that has been reported has another shape.
INLINE B takes_handler_quietly(V promise) { return !is_rejected(promise) || (has_shape(promise, shapes.promise) && handling_of(promise) != IS_COPIED); }
OUTLINE B has_usual_constructor(V promise) { return has_usual_then(promise) || look(promise, REALM->constructor_key) == parts.promise_constructor; }
// Whether a promise has the usual fields, and then only properties of the program's, such as `cancel`.
OUTLINE B has_only_additions(V promise) {
  Shape *shape = SHAPE(BODY(promise)), *usual = (Shape*)R_P(shapes.promise);
  if (shape->count - usual->count > 8u) return false;
  for (u32 n = 0; n < shape->count; n++)
    if (Key key = PROPERTIES(shape)[n].key; n < usual->count ? key != PROPERTIES(usual)[n].key : !key || is_hidden(key)) return false;
  return true;
}
INLINE B has_promise_fields(V v) { return has_shape(v, shapes.promise) || (is_promise(v) && has_only_additions(v)); }
INLINE B can_subscribe(V v) { return (LIKELY(is_surely_plain(v)) || (has_promise_fields(v) && has_usual_constructor(v))) && takes_handler_quietly(v); }
// If the latest rejection never has its handler yet, those before it would keep their stores until the jobs run out.
static u32 squeezed_contexts;
RARE void squeeze_rejection_contexts(void) {
  P list = R_P(parts.rejection_contexts);
  for (u32 n = 0, end = std::exchange(LEN(list), 0); n < end; n += 2) {
    V promise = ELEMENT(list, n), context = ELEMENT(list, n + 1);
    ELEMENT(list, n) = 0, ELEMENT(list, n + 1) = 0;
    if (!(marks_of(promise) & IS_HANDLED)) part_push(P_V(list), promise), part_push(P_V(list), context);
  }
  squeezed_contexts = LEN(list);
}
// In parts, `exposedIds` of host.js once the engine has got a pending promise.
static V ids_of_promises;
// The job that settles its copy has just been added to the promise of this id. See reactions.h.
static void host_share_promise(P ids, u64 id) {
  if (HAS_PARTS && P_V(ids) < HEAP && begins_like(P_V(ids), shapes.tables[MAP_TABLE])) ids_of_promises = P_V(ids);
  BRIDGE.static_reactions.remove(table_key(id));
}
static void dyn_watch_leads(V promise) { if (is_pending(promise_only(promise)) && !has_lead_mark(promise)) add_reaction(promise, CALLS, parts.helpers[LEAD_MARK], 0); }
OUTLINE void note_shared_reaction(V promise) {
  if (V id = dyn_table(TABLE_GET, 0, ids_of_promises, promise, 0)) host_note_reaction(V_i64(id));
}
OUTLINE void subscribe_with_care(V promise, u32 kind, V target, V detail) {
  if (add_marks(promise, IS_HANDLED); is_rejected(promise)) {
    for (P list = R_P(parts.rejections); LEN(list) && handling_of(ELEMENT(list, LEN(list) - 1));) ELEMENT(list, --LEN(list)) = 0;
    for (P list = R_P(parts.rejection_contexts); LEN(list) && marks_of(ELEMENT(list, LEN(list) - 2)) & IS_HANDLED; LEN(list) -= 2)
      ELEMENT(list, LEN(list) - 1) = 0, ELEMENT(list, LEN(list) - 2) = 0;
    if (UNLIKELY(LEN(R_P(parts.rejection_contexts)) > 2 * squeezed_contexts + 128)) squeeze_rejection_contexts();
  } else if (UNLIKELY(ids_of_promises)) note_shared_reaction(promise);
  add_reaction(promise, kind, target, detail);
}
INLINE void subscribe_behind(V promise, u32 kind, V target, V detail) {
  if (is_rejected(promise) || UNLIKELY(ids_of_promises) || has_lead_mark(promise)) return subscribe_with_care(promise, kind, target, detail);
  add_marks(promise, IS_HANDLED), add_to_ring(promise, { kind, target, detail });
}
OUTLINE void subscribe_again(V promise, u32 kind, V target, V detail) { subscribe_behind(promise, kind, target, detail); }
OUTLINE void call_behind(V promise, V f) { subscribe_behind(promise, CALLS, f, 0); }
INLINE void subscribe_with(V promise, Reaction r) { is_vacant(promise) ? subscribe_to_vacant(promise, r) : subscribe_again(promise, r.kind, r.target, r.detail); }
static void subscribe(V promise, V f) { is_vacant(promise) ? subscribe_to_vacant(promise, { CALLS, f, 0 }) : call_behind(promise, f); }
static V fulfill(V promise, V value) { return conclude(promise, IS_FULFILLED, value); }
template<auto read = look> INLINE B has_no_then(V v) {
  return !is_tagged(v, OBJECT_TAG, BYTES_TAG) || (BODY(v)->shape != shapes.promise && !read(v, parts.then_key) && !is_promise(v));
}
SHORTCUT(new_promise) { return new_promise(); }
// The prelude gives an error of the system library the frames of those that await it. Such an error has a code.
INLINE B is_usual_reason(V v) { return is_object(v) ? !(dyn_state(v) & EXOTIC) && shape_find(shape_of(V_P(v)), parts.code_key) < 0 : !host_is_stopping(); }
// As "keepRejectionContext" of the prelude, to which a context of the engine's is left.
INLINE B can_keep_context(void) { return LIKELY(program.has_system) || !is_connected() || !BRIDGE.realm->m_asyncContextData->getInternalField(0).isObject(); }
INLINE V keep_rejection_context(V promise) {
  if (context_handle && program.has_system) part_push(parts.rejection_contexts, promise), part_push(parts.rejection_contexts, context_handle);
  return promise;
}
SHORTCUT(reject_promise) {
  NEED(has_shape(a, shapes.promise) && is_usual_reason(b) && can_keep_context());
  if (!(marks_of(a) & IS_HANDLED)) keep_rejection_context(a);
  if (!handling_of(a)) part_push(parts.rejections, a);
  return pass_context_behind(a), conclude(a, IS_REJECTED, b);
}
INLINE void resolve_or_reject(V promise, V value, B fails) { call_known<2>(fails ? parts.helpers[REJECT] : parts.resolve_promise, 0, promise, value); }

// Futures. The outcome of an async call goes to a "sink", which is its promise, or the frame that awaits the call at once.

// Of a frame that waits, this is the return address of its `await`, and its value is the promise if there is one. The other states are below.
#define AWAITS_AT(frame) UNTYPED(u32, (frame) + 28)
// A frame IS_CALLING until it suspends. An item is the value of a step, without the object around it. With any of these, the capture passes for a number.
enum { IS_CALLING, HAS_VALUE = 1 << (ADDRESS_BITS - 32), HAS_ITEM, HAS_PROMISE };
// In Bun, a `for await` over a generator or a synchronous iterable goes on in the context that ended the step. Its AWAITS_AT has this bit.
constexpr u32 FOLLOWS_CONTEXT = 1u << 31;
INLINE B is_frame(V sink) { return SHORT_TAG(sink) == FUNCTION_TAG; }
// Comes right before the call, unless the callee is known to take the offer. The frame has these bits.
enum { TAKES_ITEM = 1, IS_UNSEALED };
OUTLINE V offer_after_lookup(V, V frame) {
  if (look(parts.promise_prototype, REALM->constructor_key) != parts.promise_constructor) return 0;
  if (look(parts.promise_prototype, parts.then_key) == parts.promise_then) check_promises();
  return state.waiter = frame & ~IS_UNSEALED, 0;
}
// Tracers replace `then` for good, which an `await` does not call.
OUTLINE V offer_if_usual(V f, V frame) {
  V then = glance(parts.promise_prototype, parts.then_key);
  if (then == HOLE || then == parts.promise_then || glance(parts.promise_prototype, REALM->constructor_key) != parts.promise_constructor) TAIL offer_after_lookup(f, frame);
  return state.waiter = frame & ~IS_UNSEALED, 0;
}
static V part_offer_frame(V f, V frame) {
  if (!is_tagged(f, FUNCTION_TAG, FUNCTION_TAG)) return 0;
  if (INFO(f)->kind()->proto == parts.async_function_prototype && is_in_part(INFO(f)->direct + 1)) frame &= ~TAKES_ITEM;
  else if (f != parts.async_next && f != parts.lifted_next) return 0;
  if (UNLIKELY(plain_promises == NO_LAYOUT && frame & IS_UNSEALED)) TAIL offer_if_usual(f, frame);
  return state.waiter = frame & ~IS_UNSEALED, 0;
}
// The callee returns this too.
static V part_sink(void) {
  V frame = std::exchange(state.waiter, 0);
  return frame && program.has_system ? AWAITS_AT(frame) = IS_CALLING, CAPTURE(frame, FRAME_VALUE) = 0, frame : new_promise();
}
template<auto queue = queue_job> INLINE V hand_over(V frame, V value, u32 kind = HAS_VALUE) {
  if (std::exchange(AWAITS_AT(frame), kind) == IS_CALLING) return OF_RUNNING(frame, FRAME_VALUE) = value, 0;
  return set_capture(frame, FRAME_VALUE, value), queue(frame), 0;
}
INLINE void pass_context(V frame) {
  if (AWAITS_AT(frame) & FOLLOWS_CONTEXT) set_capture(frame, FRAME_RESULT, context_handle);
}
// For any other outcome. All is then as if there had been one from the start.
static V dyn_promise_for(V sink) {
  if (!sink || !is_frame(sink)) return sink;
  // Settling it has thrown, and now it is to be rejected. With a second promise, the frame would also be resumed after its drop.
  if (CAPTURE(sink, FRAME_VALUE) > TAKES_ITEM) return CAPTURE(sink, FRAME_VALUE);
  V promise = new_promise();
  set_capture(sink, FRAME_VALUE, promise);
  return AWAITS_AT(sink) == IS_CALLING ? (void)(AWAITS_AT(sink) = HAS_PROMISE) : subscribe(promise, sink), promise;
}
// Its sink was resolved with a promise. It runs twice: to subscribe, and as the reaction.
OUTLINE void react_by_following(V job) {
  V sink = RECORDED(job, REACTION_TARGET), value = RECORDED(job, REACTION_VALUE);
  if (is_pending(job)) {
    if (dyn_follow_fulfilled(job)) return;
    if (takes_handler_quietly(value) || (helper(NOTE_HANDLER, value), !*throwing)) subscribe_with(value, { FOLLOWS, sink, 0 });
  } else if (is_rejected(job)) resolve_or_reject(dyn_promise_for(sink), value, true);
  else if (is_frame(sink)) pass_context(sink), hand_over(sink, value);
  else if (has_shape(sink, shapes.promise)) pass_context_behind(sink), fulfill(sink, value);
  else helper(FULFILL, sink, value);
  drop_reaction(job);
}
INLINE B can_follow(V v) { return has_shape(v, shapes.promise) && is_plain_promise(v); }
static V follow(V sink, V inner) { return dyn_follow_later(inner, sink), 0; }
OUTLINE V resolve_with_any(SIX) {
  if (LIKELY(has_shape(a, shapes.promise) && has_no_then(b))) return fulfill(a, b);
  NEED(a != b && can_follow(b));
  return follow(a, b);
}
INLINE B can_fulfill_quickly(V promise) { return has_shape(promise, shapes.promise) && has_room_for_job(); }
SHORTCUT(resolve_promise) {
  if (LIKELY(can_fulfill_quickly(a) && has_no_then<glance>(b))) return conclude<append_job>(a, IS_FULFILLED, b);
  TAIL resolve_with_any(parts.resolve_promise, 0, a, b, 0, 0);
}
COUNTED(deliver, V sink, V value) {
  B is_usual = is_frame(sink) || has_shape(sink, shapes.promise);
  if (is_usual && has_no_then(value)) return is_frame(sink) ? hand_over(sink, value) : fulfill(sink, value);
  if (is_usual && sink != value && can_follow(value)) return follow(sink, value);
  return call_known<2>(parts.resolve_promise, 0, dyn_promise_for(sink), value);
}
static V part_deliver(V sink, V value) {
  if (LIKELY(has_no_then<glance>(value))) {
    if (is_frame(sink) && (AWAITS_AT(sink) == IS_CALLING || has_room_for_job())) return hand_over<append_job>(sink, value);
    if (can_fulfill_quickly(sink)) return conclude<append_job>(sink, IS_FULFILLED, value);
  }
  TAIL counted<deliver_counted>(sink, value);
}
ONLY_COUNTED(deliver_error, V sink, V error) { return resolve_or_reject(dyn_promise_for(sink), error, true), 0; }

// The members of Promise

SHORTCUT(promise_of) {
  NEED(self == parts.promise_constructor);
  if (is_plain_promise(a)) return a;
  NEED(has_no_then(a));
  return promise_with(IS_FULFILLED, a);
}
SHORTCUT(rejection) {
  NEED(self == parts.promise_constructor && !host_is_stopping() && can_keep_context());
  return part_push(parts.rejections, keep_rejection_context(promise_with(IS_REJECTED, a)));
}
// Of the two functions of an executor, the first has the promise until one is called. The second captures the first.
INLINE V first_resolver(V f) { return CAPTURE(f, 0) && SHORT_TAG(+CAPTURE(f, 0)) == FUNCTION_TAG ? +CAPTURE(f, 0) : f; }
static V part_resolver(SIX) {
  V first = first_resolver(f), promise = CAPTURE(first, 0);
  if (!promise) return 0;
  CAPTURE(first, 0) = 0, state.call = 2;
  if (f == first) TAIL part_resolve_promise(parts.resolve_promise, 0, promise, a, 0, 0);
  TAIL part_reject_promise(parts.helpers[REJECT], 0, promise, a, 0, 0);
}
struct Resolvers { V promise, resolve, reject; };
INLINE Resolvers new_resolvers(void) {
  V promise = promise_with(IS_PENDING, 0), resolve = new_closure(parts.resolver, 1, with(promise));
  return { promise, resolve, new_closure(parts.resolver, 1, with(resolve)) };
}
SHORTCUT(with_resolvers) {
  NEED(self == parts.promise_constructor);
  auto [promise, resolve, reject] = new_resolvers();
  return new_object(parts.resolvers_shape, 3, with(promise, resolve, reject));
}
SHORTCUT(promise) {
  NEED(new_target() == f && can_call(a));
  auto [promise, resolve, reject] = new_resolvers();
  call_in_frame<PROMISE_FRAME, 2>(a, 0, resolve, reject);
  if (*throwing && !is_stopping()) call_known<1>(reject, 0, part_catch());
  PROPAGATE;
  return promise;
}
OUTLINE void react_finally(V job) {
  if (is_long_reaction(job)) enter_context(RECORDED(job, REACTION_CONTEXT));
  V result = call<0>(RECORDED(job, REACTION_DETAIL), 0), next = RECORDED(job, REACTION_TARGET), value = RECORDED(job, REACTION_VALUE);
  if (*throwing) resolve_or_reject(next, part_catch(), true);
  else if (!has_no_then(result) || !has_shape(next, shapes.promise)) helper(AFTER_FINALLY, promise_with(outcome_of(job), value), next, result);
  else if (is_fulfilled(job)) fulfill(next, value);
  else resolve_or_reject(next, value, true);
  drop_reaction(job, is_long_reaction(job));
}
template<B is_long> OUTLINE void react_with_handler(V job) {
  B fails = is_rejected(job);
  V handler = RECORDED(job, REACTION_DETAIL + (is_long && fails));
  if (is_long) enter_context(RECORDED(job, REACTION_CONTEXT));
  if (is_long ? !is_callable(handler) : fails != (kind_of_reaction(job) == HANDLES_ERROR)) handler = 0;
  else __builtin_assume(handler);
  V value = RECORDED(job, REACTION_VALUE);
  if (handler && (value = call<1>(handler, 0, value), fails = *throwing)) value = part_catch();
  V next = RECORDED(job, REACTION_TARGET);
  if (LIKELY(!fails && (!is_long || next) && can_fulfill_quickly(next) && has_no_then<glance>(value))) conclude<append_job>(next, IS_FULFILLED, value);
  else if (!is_long || next || fails) resolve_or_reject(is_long && !next ? new_promise() : next, value, fails);
  drop_reaction(job, is_long);
}
static B has_other_species;
static void dyn_distrust_species(void) { has_other_species = true; }
INLINE V add_handlers(V promise, V on_value, V on_error, V context, u32 kind = HANDLES_VALUE) {
  V next = promise_with(IS_PENDING, 0);
  return subscribe_with(promise, reaction_with(next, on_value, on_error, context, kind)), next;
}
OUTLINE V any_then(SIX) {
  NEED(can_subscribe(self) && !has_other_species);
  V context = current_context();
  PROPAGATE;
  return add_handlers(self, a, b, context);
}
OUTLINE V then_with_record(SIX) {
  V next = promise_with(IS_PENDING, 0);
  return subscribe_with(self, { IN_RECORD, new_reaction(HANDLES_VALUE, 0ul, next, a, b, (V)context_handle), 0 }), next;
}
SHORTCUT(then) {
  if (UNLIKELY(!is_surely_plain(self) || is_rejected(self) || has_other_species || !program.has_system)) TAIL any_then(f, self, a, b, c, d);
  if (context_handle || (a && b) || !is_callable(a | b)) TAIL then_with_record(f, self, a, b, c, d);
  Reaction r { a ? HANDLES_VALUE : HANDLES_ERROR, 0, a | b };
  return r.target = promise_with(IS_PENDING, 0), subscribe_with(self, r), r.target;
}
SHORTCUT(promise_catch) {
  NEED(is_plain_promise(self) && can_subscribe(self));
  state.call = 2;
  TAIL part_then(parts.promise_then, self, 0, a, 0, 0);
}
SHORTCUT(promise_finally) {
  NEED(are_promises_plain() && is_surely_plain(self) && takes_handler_quietly(self) && is_callable(a) && !has_other_species && program.has_system);
  return add_handlers(self, a, 0, context_handle, HANDLES_EITHER);
}
OUTLINE void react_by_arriving(V job) {
  V record = RECORDED(job, REACTION_TARGET), value = RECORDED(job, REACTION_VALUE);
  if (!RECORDED(record, GATHERED_PROMISE)) return drop_reaction(job);
  B fails = is_rejected(job);
  u32 kind = marks_of(record) % STRUCT_BIAS;
  V list = kind == GATHERS_NOTHING ? 0 : +RECORDED(record, GATHERED_LIST);
  if (kind == GATHERS_OUTCOMES) value = new_object(fails ? parts.rejected_shape : parts.fulfilled_shape, 2, with(V(fails ? parts.rejected_text : parts.fulfilled_text), value)), fails = false;
  if (list && fails == (kind == GATHERS_ERRORS)) {
    ELEMENT(list, V_i64(RECORDED(job, REACTION_DETAIL))) = value, value = list;
    if (dyn_count_items(record, -1)) return drop_reaction(job);
  }
  enter_context(RECORDED(record, GATHERED_CONTEXT));
  V promise = dyn_end_gathering(record);
  if (fails && kind == GATHERS_ERRORS && (value = helper(AGGREGATE, list), *throwing)) value = part_catch();
  resolve_or_reject(promise, value, fails), drop_reaction(job);
}
static void dyn_react(V record) {
  u32 kind = kind_of_reaction(record);
  if (kind == HANDLES_VALUE || kind == HANDLES_ERROR) return is_long_reaction(record) ? react_with_handler<true>(record) : react_with_handler<false>(record);
  kind == FOLLOWS ? react_by_following(record) : kind == ARRIVES ? react_by_arriving(record) : react_finally(record);
}
// Whether the program could see none of the steps.
static B can_gather(V items) {
  for (u32 n = 0; n < LEN(items); n++)
    if (V item = ELEMENT(items, n); item == HOLE || !(is_plain_promise(item) ? takes_handler_quietly(item) : has_no_then(item))) return false;
  return has_no_then(items);
}
// The items of a set, a map or an iterator of one, if they can be gathered. Otherwise 0, and the iterator stays where it is.
OUTLINE V items_to_gather(V source) {
  CursorRoom room;
  V cursor = plain_steps(source, room.bytes);
  if (!has_shape(cursor, shapes.cursor)) return 0;
  V before[] = { FIELD(cursor, 0), FIELD(cursor, 1), FIELD(cursor, 2) }, items = new_list(4);
  if (drain_cursor(items, cursor); can_gather(items)) return items;
  for (u32 n = 0; n < std::size(before); n++) FIELD(cursor, n) = before[n];
  return 0;
}
OUTLINE V gather(V items, Gathering kind) {
  u32 count = LEN(items);
  V list = kind == GATHERS_NOTHING ? 0 : new_list(count);
  if (!count) return promise_with(list ? IS_FULFILLED : IS_PENDING, list);
  V promise = new_promise(), record = new_gathering(promise, context_handle, list, count, kind);
  for (u32 n = 0; n < count; n++) {
    V item = ELEMENT(items, n);
    if (list) part_push(list, 0);
    is_promise(item) ? subscribe_with(item, { ARRIVES, record, i64_V(n) }) : queue_job(job_for({ ARRIVES, record, i64_V(n) }, IS_FULFILLED, item));
  }
  return promise;
}
template<Gathering kind> static V combinator(SIX) {
  NEED(self == parts.promise_constructor && program.has_system && !has_other_species && !is_stack_low() && are_promises_plain() && look(self, parts.resolve_key) == parts.promise_of);
  V items = !is_plain_list(a) ? items_to_gather(a) : can_gather(a) ? a : 0;
  NEED(items && (kind != GATHERS_ERRORS || LEN(items)));
  return gather(items, kind);
}
constexpr auto part_promise_all = combinator<GATHERS_VALUES>, part_promise_all_settled = combinator<GATHERS_OUTCOMES>;
constexpr auto part_promise_any = combinator<GATHERS_ERRORS>, part_promise_race = combinator<GATHERS_NOTHING>;
// A frame is its own reaction. It keeps its context as its result, and as its value the promise or what needed none.
COUNTED(await, V frame, V value) {
  if (value == frame && AWAITS_AT(frame) != HAS_PROMISE) {
    AWAITS_AT(frame) == IS_CALLING ? AWAITS_AT(frame) = OWN_RETURN_ADDRESS : (queue_job(frame), 0);
    return set_capture(frame, FRAME_RESULT, context_handle);
  }
  if (value == frame) value = CAPTURE(frame, FRAME_VALUE);
  B is_promise = can_subscribe(value);
  AWAITS_AT(frame) = OWN_RETURN_ADDRESS;
  if (!is_promise && !has_no_then(value)) return set_capture(frame, FRAME_VALUE, helper(AWAIT, value, frame));
  if (!is_promise) AWAITS_AT(frame) = HAS_VALUE;
  if (set_capture(frame, FRAME_RESULT, current_context()), *throwing) return 0;
  return is_promise ? subscribe(value, frame) : queue_job(frame), set_capture(frame, FRAME_VALUE, value);
}
COUNTED(await_step, V frame, V value, V is_direct) {
  await_counted(frame, value);
  if (is_direct == 3 && AWAITS_AT(frame) > HAS_PROMISE) AWAITS_AT(frame) |= FOLLOWS_CONTEXT;
  return 0;
}
// The usual cases of those.
INLINE B awaits_quickly(V frame, V value, u32 place) {
  auto can_queue = [] { return has_room_for_job() && LIKELY(program.has_system); };
  auto wait_at = [&](u32 at) { AWAITS_AT(frame) = at, OF_RUNNING(frame, FRAME_VALUE) = value; };
  if (value == frame) {
    if (AWAITS_AT(frame) == IS_CALLING) AWAITS_AT(frame) = place;
    else if (can_queue() && LIKELY(AWAITS_AT(frame) != HAS_PROMISE)) append_job(frame);
    else return false;
  } else if (!can_queue()) return false;
  else if (is_surely_plain(value)) {
    if (is_fulfilled(value)) append_job(frame), add_marks(value, IS_HANDLED);
    else if (is_vacant(value)) set_own_reaction(value, { CALLS, frame, 0 }, IS_HANDLED);
    else return false;
    wait_at(place);
  } else if (has_no_then<glance>(value)) append_job(frame), wait_at(HAS_VALUE);
  else return false;
  return OF_RUNNING(frame, FRAME_RESULT) = context_handle, true;
}
[[gnu::aligned(32)]] static V part_await(V frame, V value) {
  if (LIKELY(awaits_quickly(frame, value, OWN_RETURN_ADDRESS))) return 0;
  TAIL counted<await_counted>(frame, value);
}
static V part_await_step(V frame, V value, V is_direct) {
  if (LIKELY(awaits_quickly(frame, value, OWN_RETURN_ADDRESS | (is_direct == 3 ? FOLLOWS_CONTEXT : 0)))) return 0;
  TAIL counted<await_step_counted>(frame, value, is_direct);
}
static void pass_context_to_first(V promise) {
  V frame = LIKELY(kind_of_reaction(promise) == CALLS) ? +PROMISED(promise) : first_reaction(promise).kind == CALLS ? first_reaction(promise).target : 0;
  if (is_tagged(frame, FUNCTION_TAG, FUNCTION_TAG) && INFO(frame)->to && INFO(frame)->captures > FRAME_VALUE && CAPTURE(frame, FRAME_VALUE) == promise) pass_context(frame);
}
OUTLINE V ready_value(V, V value, V) { return can_subscribe(value) ? is_fulfilled(value) ? +PROMISED(value) : HOLE : has_no_then(value) ? value : HOLE; }
// As `goesOn` of loop.js. The result of the `await`, or a hole.
static V part_go_on(V is_job, V value, V frame) {
  if (is_job != 3 || LEN(R_P(parts.jobs)) || (job_loop.job == frame ? !may_run_jobs() : LEN(R_P(parts.ticks)) || is_connected())) return HOLE;
  if (value == frame) return AWAITS_AT(frame) == HAS_VALUE ? value = CAPTURE(frame, FRAME_VALUE), CAPTURE(frame, FRAME_VALUE) = 0, value : HOLE;
  if (!V_is_ref(value)) return value;
  if (is_surely_plain(value)) return is_fulfilled(value) ? +PROMISED(value) : HOLE;
  TAIL ready_value(is_job, value, frame);
}
static V part_awaited(V frame);
OUTLINE V awaited_in_engine(V frame) {
  enter_context(std::exchange(OF_RUNNING(frame, FRAME_RESULT), 0));
  TAIL part_awaited(frame);
}
static V part_awaited(V frame) {
  if (V context = CAPTURE(frame, FRAME_RESULT)) {
    if (UNLIKELY(!program.has_system)) TAIL awaited_in_engine(frame);
    part_set_context(context);
  }
  V value = CAPTURE(frame, FRAME_VALUE);
  memset(V_P(frame) + 24 + 8 * FRAME_RESULT, 0, 16);
  if (AWAITS_AT(frame) <= HAS_ITEM) return value;
  if (is_promise(value) && is_fulfilled(value)) return PROMISED(value);
  TAIL counted<helped<AWAITED, V>>(value);
}
// Whether the frame that runs as a job has queued itself as the next one. It then goes on without returning to "dyn_run_jobs".
static V part_take_turn(V frame) {
  P jobs = R_P(parts.jobs);
  if (job_loop.job != frame || LEN(jobs) != 1 || ELEMENT(jobs, 0) != frame || !may_run_jobs() || wants_pause(allowance >> 3)) return false;
  return LEN(jobs) = 0, context_handle = 0, true;
}
// The item, or a hole that leaves the step to the above.
static V part_stepped(V frame) {
  if (AWAITS_AT(frame) != HAS_ITEM) return HOLE;
  TAIL part_awaited(frame);
}
// The keys of frames.h for those that await a promise, or that of a frame. Undefined if there are none. A frame of evaluator.h stands for its key.
static V dyn_awaits(V o, u64 limit) {
  P out = nullptr;
  o = o ?: job_loop.job;
  // The prelude captures typed objects too, whose tags do not fit in a byte.
  auto is_closure = [](V f) { return V_is_ref(f) && TAG(f) == FUNCTION_TAG; };
  auto find_capture = [&](V f, auto test) -> V {
    // A cell of the prelude is no dynamic value, and the low byte of its tag may be any.
    for (u32 n = 0; is_closure(f) && !INFO(f)->to && n < INFO(f)->captures; n++) if (V found = has_tag(CAPTURE(f, n), OBJECT_TAG, FUNCTION_TAG) ? test(CAPTURE(f, n)) : 0) return found;
    return 0;
  };
  auto settled_by = [&](V f) -> V {
    return is_closure(f) && (u64)INFO(f) == parts.resolver ? +CAPTURE(first_resolver(f), 0) : find_capture(f, [](V v) { return is_promise(v) ? v : 0; });
  };
  WTF::Vector<V, 16> seen;
  for (u64 n = 0; n < 4 * limit; n++) {
    if (is_promise(o)) {
      Reaction r = first_reaction(o);
      o = r.kind == CALLS ? r.target : r.kind == ARRIVES ? +RECORDED(r.target, GATHERED_PROMISE) : 0;
    // Those of a subclass subscribe with a function that settles their own promise.
    } else if (n && is_closure(o) && !INFO(o)->to) o = (u64)INFO(o) == parts.unwrapper ? 0 : find_capture(o, settled_by);
    else if (!is_closure(o) || INFO(o)->captures <= FRAME_PROMISE || (n && !is_evaluated_frame(o) && (AWAITS_AT(o) & ~FOLLOWS_CONTEXT) - CODE > program.code_size)) break;
    else {
      // A function may await itself.
      if (!seen.appendIfNotContains(o)) break;
      if (n) out = out ?: dyn_array(i64_min(limit, 12)), array_reserve(out, LEN(out) + 1, 8), ELEMENT(out, LEN(out)++) = is_evaluated_frame(o) ? o : i64_V(AWAITS_AT(o) | AWAITS_THERE);
      o = CAPTURE(o, FRAME_PROMISE);
    }
  }
  return P_V(out);
}
// The promises that wait for one. That is among them if a reaction does not tell what it settles.
static WTF::Vector<V> leads_of(V first) {
  WTF::Vector<V> sinks { first }, found;
  HashSet<V> seen { first };
  auto is_closure = [](V f) { return has_tag(f, FUNCTION_TAG, FUNCTION_TAG); };
  auto add = [&](V sink) { return V_is_ref(sink) && (!seen.add(sink).isNewEntry || (sinks.append(sink), true)); };
  // The prelude's reactions capture the next promise. Its Promise.all has that behind a handler, which is not itself a resolver.
  auto add_captured = [&](this auto&& again, V f, V promise, B is_handler, u32 depth) -> B {
    if (!is_closure(f)) return f != promise && is_promise(f) && add(f);
    if ((u64)INFO(f) == parts.resolver) return !is_handler && add(CAPTURE(first_resolver(f), 0));
    if (is_of_part(f) || is_evaluated_frame(f)) return !is_handler && INFO(f)->captures > FRAME_PROMISE && CAPTURE(f, FRAME_VALUE) == promise && add(f);
    B has_any = false, is_reaction = false;
    for (u32 n = 0; n < INFO(f)->captures; n++) is_reaction |= CAPTURE(f, n) == promise;
    for (u32 n = 0; depth && !INFO(f)->to && n < INFO(f)->captures; n++) has_any |= again(CAPTURE(f, n), promise, is_reaction, depth - 1);
    return has_any;
  };
  B is_lost = false;
  for (u32 at = 0; at < sinks.size(); at++) {
    V sink = sinks[at];
    if (at && is_promise(sink)) found.append(sink);
    if (is_closure(sink) && INFO(sink)->captures > FRAME_PROMISE) add(CAPTURE(sink, FRAME_PROMISE));
    if (is_promise(sink)) each_reaction(sink, [&](Reaction r) {
      if (r.kind == ARRIVES) marks_of(r.target) % STRUCT_BIAS <= GATHERS_OUTCOMES && add(RECORDED(r.target, GATHERED_PROMISE));
      else if (r.kind != CALLS) add(r.target), r.kind != HANDLES_ERROR && add_captured(r.detail, sink, true, 2);
      else if (is_closure(r.target) && (u64)INFO(r.target) == parts.unwrapper) add(CAPTURE(r.target, 0));
      else is_lost |= r.target != parts.helpers[LEAD_MARK] && !add_captured(r.target, sink, false, 4);
    });
  }
  if (is_lost) found.append(first);
  return found;
}
// Cells may move while the list is made, so it looks twice.
static V dyn_leads(V first) {
  V out = P_V(dyn_array(leads_of(first).size()));
  for (V promise : leads_of(first)) part_push(out, promise);
  return out;
}

// Async generators, while they have one request at a time.

enum { ASYNC_FRAME, ASYNC_QUEUE, ASYNC_PHASE, ASYNC_PROMISE, ASYNC_MODE, ASYNC_SENT };
enum { IS_NEW, IS_WAITING, IS_BUSY, IS_DONE };
// A generator has the same first key.
INLINE B is_async_generator(V v) {
  auto second_key = [](R shape) { return PROPERTIES((Shape*)R_P(shape))[ASYNC_QUEUE].key; };
  return LIKELY(has_shape(v, shapes.async_generator)) || (begins_like(v, shapes.async_generator) && SHAPE(BODY(v))->count > ASYNC_SENT && second_key(BODY(v)->shape) == second_key(shapes.async_generator));
}
SHORTCUT(async_new) {
  NEED(is_tagged(a, OBJECT_TAG, OBJECT_TAG));
  return new_object(shapes.async_generator, 6, with(0ul, 0ul, f64_V(IS_NEW), 0ul, f64_V(0), 0ul), a);
}
SHORTCUT(async_adopt) { NEED(has_shape(a, shapes.async_generator)); return set_field(a, ASYNC_FRAME, b); }
// A LiftedSteps, which stands for a synchronous iterator.
enum { LIFTED_ITERATOR, LIFTED_NEXT };
SHORTCUT(async_iterate) {
  NEED(is_tagged(a, OBJECT_TAG, ARRAY_TAG));
  V method = look(a, parts.async_iterator_symbol);
  if (method == parts.own_async_iterator) return a;
  V steps = method ? 0 : plain_steps(a);
  NEED(steps);
  if (SHORT_TAG(steps) == ARRAY_TAG) steps = new_index_steps(steps, parts.values_text);
  return new_object(shapes.lifted, 2, with(steps, look(steps, parts.next_key)), parts.lifted_prototype);
}
// It gets the iterable, its iterator and the `next` of that.
SHORTCUT(steps_directly) {
  if (c != parts.async_next || a != b) return boolean(c == parts.lifted_next);
  NEED(has_shape(a, shapes.async_generator));
  return boolean(true);
}
// Until it has a value, a frame has the bit of its offer.
INLINE V sink_of_step(V offer) {
  if (!offer || !program.has_system) return promise_with(IS_PENDING, 0);
  V frame = offer & ~TAKES_ITEM;
  return AWAITS_AT(frame) = IS_CALLING, OF_RUNNING(frame, FRAME_VALUE) = offer & TAKES_ITEM, frame;
}
SHORTCUT(async_next) {
  V offer = std::exchange(state.waiter, 0);
  // That of a stream has a property of its own. The room on the stack is that of "$needStack" in the prelude.
  NEED(is_async_generator(self) && FIELD(self, ASYNC_PHASE) < f64_V(IS_BUSY) && is_callable(FIELD(self, ASYNC_FRAME)) && !is_stack_low(LIBRARY_STACK + SEGMENT));
  V promise = sink_of_step(offer);
  auto* fields = &FIELD(self, 0);
  fields[ASYNC_PROMISE] = promise, fields[ASYNC_MODE] = f64_V(BY_NEXT), fields[ASYNC_PHASE] = f64_V(IS_BUSY);
  if (fields[ASYNC_SENT] != a) fields[ASYNC_SENT] = a;
  call_known<0>(FIELD(self, ASYNC_FRAME), 0);
  PROPAGATE;
  return promise;
}
INLINE B has_one_request(V g) {
  V sink = is_async_generator(g) && !FIELD(g, ASYNC_QUEUE) ? +FIELD(g, ASYNC_PROMISE) : 0;
  return sink && (is_frame(sink) || has_shape(sink, shapes.promise));
}
static void give_step(V sink, V value, B is_done) {
  B is_item = is_frame(sink) && CAPTURE(sink, FRAME_VALUE) == TAKES_ITEM && !is_done;
  if (!is_item) value = step_result(value, is_done);
  is_frame(sink) ? (pass_context(sink), hand_over(sink, value, is_item ? HAS_ITEM : HAS_VALUE)) : (pass_context_behind(sink), fulfill(sink, value));
}
INLINE V answer_request(V g, V value, B is_done) {
  V sink = FIELD(g, ASYNC_PROMISE);
  FIELD(g, ASYNC_PROMISE) = 0, FIELD(g, ASYNC_PHASE) = f64_V(is_done ? IS_DONE : IS_WAITING);
  return give_step(sink, value, is_done), 2;
}
OUTLINE V yield_to_any(SIX) {
  self = c = d = 0, state.call = 2;
  NEED(has_one_request(a));
  return answer_request(a, b, false);
}
// It is a loop, which has not suspended yet.
INLINE B calls_for_item(V sink) { return is_frame(sink) && AWAITS_AT(sink) == IS_CALLING && CAPTURE(sink, FRAME_VALUE) == TAKES_ITEM; }
SHORTCUT(async_yield) {
  auto* fields = &FIELD(a, 0);
  V sink = fields[ASYNC_PROMISE];
  if (fields[ASYNC_QUEUE] || !sink || !calls_for_item(sink)) TAIL yield_to_any(f, self, a, b, c, d);
  fields[ASYNC_PROMISE] = 0, fields[ASYNC_PHASE] = f64_V(IS_WAITING);
  return AWAITS_AT(sink) = HAS_ITEM, OF_RUNNING(sink, FRAME_VALUE) = b, boolean(false);
}
// Whether the sink is a frame that is about to suspend, as is each of its callers, and no other job comes before the next one that is queued.
// A job that would only hand it a value can then be left out.
INLINE B waits_alone(V sink) {
  if (LEN(R_P(parts.jobs))) return false;
  for (u32 depth = 0; depth < 16 && is_tagged(sink, FUNCTION_TAG, FUNCTION_TAG) && AWAITS_AT(sink) == IS_CALLING; depth++) {
    if (sink == job_loop.job) return may_run_jobs();
    if (sink = CAPTURE(sink, FRAME_PROMISE); has_shape(sink, shapes.async_generator)) sink = FIELD(sink, ASYNC_PROMISE);
  }
  return false;
}
// As "part_go_on", for the operand of a `yield`.
static V part_go_on_to_yield(V is_job, V value, V frame) {
  V g = CAPTURE(frame, FRAME_PROMISE);
  if (is_job == 3) TAIL part_go_on(is_job, value, frame);
  if (value == frame || FIELD(g, ASYNC_QUEUE) || !waits_alone(FIELD(g, ASYNC_PROMISE))) return HOLE;
  if (!V_is_ref(value)) return value;
  TAIL ready_value(is_job, value, frame);
}
SHORTCUT(async_finish) { NEED(has_one_request(a)); return answer_request(a, b, true), set_field(a, ASYNC_SENT, 0), set_field(a, ASYNC_FRAME, 0); }
SHORTCUT(async_mode) { return FIELD(a, ASYNC_MODE); }
SHORTCUT(async_given) { return FIELD(a, ASYNC_SENT); }

// The steps of a synchronous iterator in `for await` or in the `yield*` of an async generator.

// The captures of the job that answers one. It has no iterator if that is done. "waits" says whether the value is a promise for the real one.
enum { UNWRAPPED_SINK, UNWRAPPED_VALUE, UNWRAPPED_WAITS, UNWRAPPED_ITERATOR, UNWRAPPED_CONTEXT };
OUTLINE void fail_step(V sink, V iterator, V error) {
  if (iterator && (helper(RETURN_QUIETLY, iterator), *throwing)) return;
  resolve_or_reject(dyn_promise_for(sink), error, true);
}
INLINE B are_steps_thenable(void) { return look(object_prototype, parts.then_key); }
static V part_unwrapper(SIX) {
  V sink = CAPTURE(f, UNWRAPPED_SINK), value = CAPTURE(f, UNWRAPPED_VALUE), iterator = CAPTURE(f, UNWRAPPED_ITERATOR);
  B waits = CAPTURE(f, UNWRAPPED_WAITS) == 3, fails = waits && is_rejected(value);
  if (waits) value = PROMISED(value);
  enter_context(CAPTURE(f, UNWRAPPED_CONTEXT));
  if (fails) fail_step(sink, iterator, value);
  else if (are_steps_thenable()) resolve_or_reject(dyn_promise_for(sink), step_result(value, !iterator), false);
  else give_step(sink, value, !iterator);
  PROPAGATE;
  return drop_closure(f);
}
OUTLINE void unwrap_later(V sink, V iterator, V value) {
  B waits = !has_no_then(value);
  V job = box_of(parts.unwrapper, sink, value, boolean(waits), iterator, context_handle);
  if (!waits) return queue_job(job);
  if (can_subscribe(value)) return subscribe(value, job);
  V promise = helper(AWAIT, value, job);
  *throwing ? fail_step(sink, iterator, part_catch()) : (void)set_capture(job, UNWRAPPED_VALUE, promise);
}
OUTLINE V any_lifted_next(SIX) {
  V offer = std::exchange(state.waiter, 0);
  NEED(has_shape(self, shapes.lifted) && program.has_system);
  V steps = FIELD(self, LIFTED_ITERATOR);
  NEED(is_own_next(steps, FIELD(self, LIFTED_NEXT)));
  Resumed step = { next_element(steps), false };
  if (step.value == HOLE && can_resume(steps)) step = resume_generator(steps, a);
  else if (step.value == HOLE) {
    NEED(has_shape(steps, shapes.cursor) || is_index_steps(steps));
    V value = next_item(steps);
    step = { value == HOLE ? 0 : value, value == HOLE };
  }
  B fails = *throwing;
  V value = fails ? part_catch() : step.value, sink = sink_of_step(offer);
  if (fails) fail_step(sink, 0, value);
  else if (V ready = !waits_alone(sink) || are_steps_thenable() ? HOLE : V_is_ref(value) ? ready_value(0, value, 0) : value; ready != HOLE) give_step(sink, ready, step.is_done);
  else unwrap_later(sink, step.is_done ? 0 : steps, value);
  PROPAGATE;
  return sink;
}
SHORTCUT(lifted_next) {
  V frame = job_loop.job;
  B is_next = state.waiter == (frame | TAKES_ITEM) && !LEN(R_P(parts.jobs)) && may_run_jobs() && program.has_system && !glance(object_prototype, parts.then_key);
  V steps = is_next && has_shape(self, shapes.lifted) && FIELD(self, LIFTED_NEXT) == parts.index_next ? +FIELD(self, LIFTED_ITERATOR) : 0, value = peek_element(steps);
  if (value == HOLE || !has_no_then<glance>(value)) TAIL any_lifted_next(f, self, a, b, c, d);
  return pass_element(steps), state.waiter = 0, AWAITS_AT(frame) = HAS_ITEM, OF_RUNNING(frame, FRAME_VALUE) = value, frame;
}

template<TableKind kind> static V table_each(SIX) {
  NEED(begins_like(self, shapes.tables[kind]) && can_call(a));
  CursorRoom room;
  V cursor = cursor_at(room.bytes, self, TABLE_KEYS, width_of(kind));
  while (!*throwing) {
    P at = next_entry(cursor);
    if (UNLIKELY(!at)) {
      if (next_of_table(cursor, 0) == HOLE) break;
      at = DATA(FIELD(self, 0)) + 8ul * (((Place*)&FIELD(cursor, CURSOR_PLACE))->at - 1 - width_of(kind));
    }
    call_in_frame<1 + EACH, 3>(a, b, UNTYPED(V, at + 8 * width_of(kind)), UNTYPED(V, at), self);
  }
  PROPAGATE;
  return 0;
}
constexpr auto part_map_each = table_each<MAP_TABLE>, part_set_each = table_each<SET_TABLE>;
