// clang-format off
// Iteration, generators and promises of a program in parts. The objects are the prelude's, and the positions here follow its stores.

// The captures of a frame.
enum { FRAME_STATE, FRAME_RESULT, FRAME_VALUE, FRAME_PROMISE };
INLINE V set_capture(V f, u64 n, V value) { return part_store(f + 24 + 8 * n, value); }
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
// Of a frame: whether only a loop or a `yield*` has its generator, which then ends with it.
#define IS_OWNED(frame) UNTYPED(u32, (frame) + 28)
SHORTCUT(new_generator) { return boxed_object(shapes.generator, is_tagged(b, OBJECT_TAG, BYTES_TAG) ? b : parts.generator_prototype, a, 2ul, 2ul); }
INLINE B can_resume(V g) { return has_shape(g, shapes.generator) && FIELD(g, GENERATOR_IS_RUNNING) == 2 && FIELD(g, GENERATOR_IS_DONE) == 2 && !is_stack_low(); }
struct Resumed { V value; B is_done; };
INLINE Resumed resume_generator(V g, V sent, u32 mode = 0) {
  V frame = FIELD(g, GENERATOR_FRAME);
  FIELD(g, GENERATOR_IS_RUNNING) = 3;
  V yields = call<2>(frame, 0, f64_V(mode), sent);
  FIELD(g, GENERATOR_IS_RUNNING) = 2;
  if (!*throwing && yields == 3) {
    V value = CAPTURE(frame, FRAME_VALUE);
    return CAPTURE(frame, FRAME_VALUE) = 0, Resumed { value, false };
  }
  V result = CAPTURE(frame, FRAME_RESULT);
  FIELD(g, GENERATOR_IS_DONE) = 3, FIELD(g, GENERATOR_FRAME) = 0;
  if (IS_OWNED(frame)) drop_box(g, 20 + 8 * 3);
  return drop_closure(frame), Resumed { result, true };
}
// Before the program may get to see it.
INLINE void disown(V g) {
  if (has_shape(g, shapes.generator) && FIELD(g, GENERATOR_FRAME)) IS_OWNED(FIELD(g, GENERATOR_FRAME)) = false;
}
MAKER(generator_next) {
  NEED(can_resume(self));
  auto [value, is_done] = resume_generator(self, a);
  PROPAGATE;
  return step_result<home>(value, is_done);
}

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
SHORTCUT(array_values) { NEED(is_usual(self)); return new_index_steps(self, parts.values_text); }
SHORTCUT(index_next) {
  NEED(is_index_steps(self));
  V value = step_index(self);
  return step_result(value == HOLE ? 0 : value, value == HOLE);
}
// Of a `yield*`. It gets the iterator, its `next`, the mode and what was sent.
SHORTCUT(delegate_step) {
  if (c == f64_V(0) && b == parts.generator_next && can_resume(a)) {
    auto [value, is_done] = resume_generator(a, d);
    PROPAGATE;
    return lend_result(value, is_done);
  }
  disown(a);
  B is_cursor = has_shape(a, shapes.cursor) && b == next_of_cursor(a);
  NEED(c == f64_V(0) && (is_cursor || (b == parts.index_next && is_index_steps(a))));
  V value = is_cursor ? step_cursor(a) : step_index(a);
  return lend_result(value == HOLE ? 0 : value, value == HOLE);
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
  if (is_usual(v)) return v;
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
enum { STEPS_ITERATOR, STEPS_NEXT };
INLINE B is_protocol_steps(V steps) { return LAYOUT(steps + 4) == layout_of(shapes.protocol, parts.protocol_prototype); }
// Its Symbol.iterator, if that is a method of the program. Otherwise 0.
INLINE V own_iterator_method(V v) {
  V method = is_tagged(v, OBJECT_TAG, OBJECT_TAG) ? look(v, parts.iterator_symbol) : 0;
  return is_of_part(method) && !is_stack_low() ? method : 0;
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
static V part_iterate(V source) {
  if (LIKELY(is_plain_list(source))) return source;
  TAIL counted<iterate_counted>(source);
}
// Only in a sealed program.
template<Home home> static V iterate_in(V source) {
  if (LIKELY(is_plain_list(source))) return source;
  if (has_shape(source, shapes.tables[SET_TABLE]) && BODY(source)->proto == parts.set_prototype) return on_table<home>(TABLE_KEYS, SET_TABLE, source, 0, 0);
  if (has_shape(source, shapes.tables[MAP_TABLE]) && BODY(source)->proto == parts.map_prototype) return on_table<home>(TABLE_ENTRIES, MAP_TABLE, source, 0, 0);
  if (has_shape(source, shapes.cursor) && BODY(source)->proto == (next_of_cursor(source) == parts.cursor_next ? parts.cursor_prototype : parts.set_cursor_prototype)) return source;
  TAIL counted<iterate_counted>(source);
}
constexpr auto part_owned_iterate = iterate_in<IN_REGION>;
// These two get what a generator function has just returned.
static V part_own_generator(V g) { return IS_OWNED(FIELD(g, GENERATOR_FRAME)) = plain_steps(g) == g; }
static V part_iterate_own(V g) {
  if (LIKELY(part_own_generator(g))) return g;
  TAIL counted<iterate_counted>(g);
}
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
INLINE B can_call_next(V steps) { return is_protocol_steps(steps) && can_call(FIELD(steps, STEPS_NEXT)); }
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
// A hole at the end, which the helper tells by returning its second argument.
COUNTED(next, V steps, V n) {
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
OUTLINE V next_of_table(V steps, V) { return step_cursor(steps); }
// These two expect the position to be the count of the loop, which is at hand sooner. STEPS_FROM only matters within a step of the prelude.
OUTLINE V next_of_text(V steps, V n) {
  if (V s = FIELD(steps, STEPS_TEXT); is_text_steps(steps) && FIELD(steps, STEPS_TO) == i64_V(n)) {
    if (n >= LEN(s)) return HOLE;
    if (u64 code = is_rope(V_P(s)) ? 256 : IS_WIDE(s) ? ((u16*)DATA(s))[n] : (u8)DATA(s)[n]; code < 256) return UNTYPED(V, &FIELD(steps, STEPS_TO)) = i64_V(n + 1), IMAGE + 20 * code;
  }
  TAIL counted<next_counted>(steps, n);
}
OUTLINE V next_of_view(V steps, V n) {
  if (V view = FIELD(steps, 0); is_tagged(view, I8_TAG, BYTES_TAG) && n < LEN(view) && FIELD(steps, 2) == i64_V((i64)n - 1) && *DATA(FIELD(steps, 1)) == 'v')
    return UNTYPED(V, &FIELD(steps, 2)) = i64_V(n), typed_get(V_P(view), n);
  TAIL counted<next_counted>(steps, n);
}
static V part_next(V steps, V n) {
  if (BODY(steps)->shape == shapes.cursor) {
    const Place& place = *(Place*)&FIELD(steps, CURSOR_PLACE);
    if (P at = place.op == TABLE_ENTRIES ? 0 : next_entry(steps)) return UNTYPED(V, at + 8 * (place.op == TABLE_VALUES ? place.width : 0));
    TAIL next_of_table(steps, n);
  }
  if (LIKELY(SHORT_TAG(steps) == ARRAY_TAG && (n < LEN(steps) ? ELEMENT(steps, n) != HOLE : !is_sparse(V_P(steps))))) return n < LEN(steps) ? +ELEMENT(steps, n) : HOLE;
  if (BODY(steps)->shape == shapes.text_steps) TAIL next_of_text(steps, n);
  if (BODY(steps)->shape == shapes.index) TAIL next_of_view(steps, n);
  if (can_resume(steps)) TAIL counted<step_generator>(steps, n);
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
OUTLINE V next_pair_of_table(V steps, V) { return step_cursor<lend_pair>(steps); }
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
COUNTED(taken, V taker, V) {
  if (UNLIKELY(!has_shape(taker, shapes.taker))) return helper(TAKEN, taker);
  if (FIELD(taker, TAKER_HAS_MORE) != boolean(true)) return 0;
  // An iterator that throws is not closed.
  FIELD(taker, TAKER_HAS_MORE) = boolean(false);
  V value = next_item(FIELD(taker, TAKER_STEPS));
  return *throwing || value == HOLE ? 0 : (FIELD(taker, TAKER_HAS_MORE) = boolean(true), value);
}
static V part_taken(V taker, V n) {
  if (LIKELY(SHORT_TAG(taker) == ARRAY_TAG)) return n < LEN(taker) ? element_or_undefined(taker, n) : 0;
  TAIL counted<taken_counted>(taker, n);
}
COUNTED(close, V steps) {
  if (has_shape(steps, shapes.taker)) {
    if (FIELD(steps, TAKER_HAS_MORE) != boolean(true)) return 0;
    steps = FIELD(steps, TAKER_STEPS);
  }
  B is_builtin = has_shape(steps, shapes.cursor) || is_text_steps(steps) || is_index_steps(steps);
  if (is_builtin ? !look(steps, parts.close_key) : is_protocol_steps(steps) && !look(FIELD(steps, STEPS_ITERATOR), parts.close_key)) return 0;
  if (can_resume(steps) && look(steps, parts.close_key) == parts.generator_return) return resume_generator(steps, 0, 1), 0;
  return disown(steps), helper(CLOSE, steps);
}
static V part_close(V steps) {
  if (LIKELY(SHORT_TAG(steps) == ARRAY_TAG || (has_shape(steps, shapes.cursor) && !look(steps, parts.close_key)))) return 0;
  TAIL counted<close_counted>(steps);
}
// Throws the exception again.
ONLY_COUNTED(abandon, V steps, V error) {
  if (SHORT_TAG(steps) != ARRAY_TAG) disown(steps), helper(ABANDON, steps);
  return *throwing ? 0 : throw_counted(error);
}
OUTLINE B append_characters(V list, V s) {
  if (!texts_iterate_plainly()) return false;
  array_reserve(V_P(list), LEN(list) + LEN(s), 8);
  for (u32 n = 0; n < LEN(s); n++) part_push(list, UNLIKELY(is_pair(V_P(s), n)) ? (n++, slice_of(s, n - 1, n + 1)) : P_V(str_unit(str_code(V_P(s), n))));
  return true;
}
COUNTED(append, V list, V source) {
  CursorRoom room;
  V steps = is_plain_list(source) || SHORT_TAG(list) == ARGUMENTS_TAG ? source : plain_steps(source, room.bytes);
  if (!steps && own_iterator_method(source) && (steps = other_steps(source), *throwing)) return 0;
  if (!steps) return is_text(source) && append_characters(list, source) ? list : helper(APPEND, list, source);
  if (has_shape(steps, shapes.cursor)) return drain_cursor(list, steps), list;
  if (SHORT_TAG(steps) != ARRAY_TAG) {
    for (V value; (value = next_counted(steps, 0)) != HOLE && !*throwing;) part_push(list, value);
    return list;
  }
  array_reserve(V_P(list), LEN(list) + LEN(source), 8);
  for (u32 n = 0; n < LEN(source); n++) ELEMENT(list, LEN(list)++) = element_or_undefined(source, n);
  return list;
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
static V current_context(void) {
  if (program.has_system) return context_handle;
  JSObject* context = !is_connected() ? nullptr : BRIDGE.realm->m_asyncContextData->getInternalField(0).getObject();
  if (context && (!context_handle || BRIDGE.hosts[V_i64(FIELD(context_handle, 0))].get() != context)) part_store((V)&context_handle, helper(CONTEXT));
  return context ? context_handle : 0;
}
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
  auto [count, args] = std::pair { (u32)state.call, state.arguments };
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
static void dyn_run_jobs(u64 stops_at_tick) {
  P jobs = R_P(parts.jobs);
  job_loop = { 0, state_of_engine(), !!stops_at_tick };
  do {
    V job = job_loop.job = ELEMENT(jobs, 0);
    if (--LEN(jobs)) ((Sequence*)jobs)->data += 8, EXTRA(jobs) = (EXTRA(jobs) - 4) | SHIFTED;
    is_stack_low() ? overflow_counted(0) : call<0>(job, 0);
    if (keep(job), UNLIKELY(*throwing)) break;
    part_set_context(0), pause_between_jobs(allowance / 8);
  } while (LEN(jobs) && may_run_jobs());
  job_loop.job = 0;
}

// Promises. One that is rejected, or has a second reaction, has another shape.

enum { PROMISE_STATE, PROMISE_IS_HANDLED, PROMISE_REACTION, PROMISE_VALUE };
static V new_promise(void) { return new_object(shapes.promise, 4, with(f64_V(0), 2ul, 0ul, 0ul), parts.promise_prototype); }
INLINE B is_fulfilled(V promise) { return FIELD(promise, PROMISE_STATE) == f64_V(1); }
// Once that is sealed, the prototype whose members need not be looked up.
static R trusted_promises = 1;
static void dyn_trust_promises(void) {
  V p = parts.promise_prototype;
  if (look(p, parts.then_key) == parts.promise_then && look(p, REALM->constructor_key) == parts.promise_constructor) trusted_promises = p;
}
INLINE B can_subscribe(V v) {
  return has_shape(v, shapes.promise) && !FIELD(v, PROMISE_REACTION) && (LIKELY(BODY(v)->proto == trusted_promises) || look(v, REALM->constructor_key) == parts.promise_constructor);
}
static void subscribe(V promise, V reaction) {
  FIELD(promise, PROMISE_IS_HANDLED) = 3;
  is_fulfilled(promise) ? part_push(parts.jobs, reaction) : set_field(promise, PROMISE_REACTION, reaction);
}
static V fulfill(V promise, V value) {
  set_field(promise, PROMISE_VALUE, value), FIELD(promise, PROMISE_STATE) = f64_V(1);
  return FIELD(promise, PROMISE_REACTION) && part_push(parts.jobs, FIELD(promise, PROMISE_REACTION)), set_field(promise, PROMISE_REACTION, 0);
}
INLINE B has_no_then(V v) { return !is_tagged(v, OBJECT_TAG, BYTES_TAG) || (BODY(v)->shape != shapes.promise && !look(v, parts.then_key) && !begins_like(v, shapes.promise)); }
SHORTCUT(new_promise) { return new_promise(); }
// Calling its `then` would run nothing of the program's.
OUTLINE B has_usual_then(V v) {
  return begins_like(v, shapes.promise) && BODY(v)->proto == parts.promise_prototype && look(v, parts.then_key) == parts.promise_then && look(v, REALM->constructor_key) == parts.promise_constructor;
}
INLINE B is_plain_promise(V v) { return LIKELY(has_shape(v, shapes.promise) && BODY(v)->proto == trusted_promises) || has_usual_then(v); }
static void subscribe_to_any(V promise, V reaction) {
  has_shape(promise, shapes.promise) && !FIELD(promise, PROMISE_REACTION) ? subscribe(promise, reaction) : (void)helper(SUBSCRIBE, promise, reaction);
}
static void dyn_pass_context(V promise);

// Futures. The outcome of an async call goes to a "sink", which is its promise, or the frame that awaits the call at once.

// Of a frame that waits, this is the return address of its `await`, and its value is the promise if there is one. The other states are below.
#define AWAITS_AT(frame) UNTYPED(u32, (frame) + 28)
// A frame IS_CALLING until it suspends. An item is the value of a step, without the object around it.
enum { IS_CALLING, HAS_VALUE, HAS_ITEM, HAS_PROMISE };
// In Bun, a `for await` over a generator or a synchronous iterable goes on in the context that ended the step. Its AWAITS_AT has this bit.
constexpr u32 FOLLOWS_CONTEXT = 1u << 31;
INLINE B is_frame(V sink) { return SHORT_TAG(sink) == FUNCTION_TAG; }
// Whether Promise.prototype still has its constructor. That is mostly where it was last time.
INLINE B has_promise_constructor(void) {
  static u32 n;
  Body* b = BODY((V)parts.promise_prototype);
  if (UNLIKELY(n >= SHAPE(b)->count || PROPERTIES(SHAPE(b))[n].key != REALM->constructor_key)) return n = shape_find(SHAPE(b), REALM->constructor_key), false;
  return SLOT(b, n) == parts.promise_constructor;
}
// Comes right before the call, unless the callee is known to take the offer. The frame has these bits.
enum { TAKES_ITEM = 1, IS_UNSEALED };
static V part_offer_frame(V f, V frame) {
  if (f != parts.async_next && (frame &= ~TAKES_ITEM, !is_tagged(f, FUNCTION_TAG, FUNCTION_TAG) || INFO(f)->kind()->proto != parts.async_function_prototype || !is_in_part(INFO(f)->direct + 1))) return 0;
  if (!(frame & IS_UNSEALED) || has_promise_constructor()) state.waiter = frame & ~IS_UNSEALED;
  return 0;
}
// The callee returns this too.
static V part_sink(void) {
  V frame = std::exchange(state.waiter, 0);
  return frame && program.has_system ? AWAITS_AT(frame) = IS_CALLING, CAPTURE(frame, FRAME_VALUE) = 0, frame : new_promise();
}
INLINE V hand_over(V frame, V value, u32 kind = HAS_VALUE) {
  if (set_capture(frame, FRAME_VALUE, value); std::exchange(AWAITS_AT(frame), kind) != IS_CALLING) part_push(parts.jobs, frame);
  return 0;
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
// It captures a sink and the promise that this was resolved with. It runs twice: to subscribe, and as the reaction.
static V part_follower(SIX) {
  V sink = CAPTURE(f, 0), inner = CAPTURE(f, 1), is_last = CAPTURE(f, 2);
  if (!is_last) CAPTURE(f, 2) = 3, subscribe_to_any(inner, f);
  else if (is_frame(sink) && is_fulfilled(inner)) pass_context(sink), hand_over(sink, FIELD(inner, PROMISE_VALUE));
  else if (has_shape(sink, shapes.promise) && is_fulfilled(inner)) dyn_pass_context(sink), fulfill(sink, FIELD(inner, PROMISE_VALUE));
  else helper(FOLLOW, dyn_promise_for(sink), inner);
  if (is_last) drop_closure(f);
  PROPAGATE;
  return 0;
}
INLINE B can_follow(V v) { return has_shape(v, shapes.promise) && is_plain_promise(v); }
static V follow(V sink, V inner) { return part_push(parts.jobs, box_of(parts.follower, sink, inner, 0ul)), 0; }
SHORTCUT(resolve_promise) {
  if (LIKELY(has_shape(a, shapes.promise) && has_no_then(b))) return fulfill(a, b);
  NEED(a != b && can_follow(b));
  return follow(a, b);
}
COUNTED(deliver, V sink, V value) {
  B is_usual = is_frame(sink) || has_shape(sink, shapes.promise);
  if (is_usual && has_no_then(value)) return is_frame(sink) ? hand_over(sink, value) : fulfill(sink, value);
  if (is_usual && sink != value && can_follow(value)) return follow(sink, value);
  return call<2>(parts.resolve_promise, 0, dyn_promise_for(sink), value);
}
static V part_deliver(V sink, V value) {
  if (is_frame(sink) && AWAITS_AT(sink) == IS_CALLING && !V_is_ref(value)) return hand_over(sink, value);
  TAIL counted<deliver_counted>(sink, value);
}
ONLY_COUNTED(deliver_error, V sink, V error) { return helper(REJECT, dyn_promise_for(sink), error); }

// The members of Promise

SHORTCUT(promise_of) {
  NEED(self == parts.promise_constructor);
  if (is_plain_promise(a)) return a;
  NEED(has_no_then(a));
  V promise = new_promise();
  return fulfill(promise, a), promise;
}
// Of the two functions of an executor, the first has the promise until one is called. The second captures the first.
INLINE V first_resolver(V f) { return +CAPTURE(f, 1) ?: f; }
static V part_resolver(SIX) {
  V first = first_resolver(f), promise = CAPTURE(first, 0);
  if (promise) CAPTURE(first, 0) = 0, call<2>(f == first ? parts.resolve_promise : parts.helpers[REJECT], 0, promise, a);
  PROPAGATE;
  return 0;
}
SHORTCUT(promise) {
  NEED(state.call >> 32 == f && can_call(a));
  V promise = new_promise(), resolve = closure_of(parts.resolver, promise, 0ul), reject = closure_of(parts.resolver, 0ul, resolve);
  call_in_frame<PROMISE_FRAME, 2>(a, 0, resolve, reject);
  if (*throwing) call<1>(reject, 0, part_catch());
  PROPAGATE;
  return promise;
}
// It captures the promise, the next one if any, both handlers and the context.
static V part_reaction(SIX) {
  V promise = CAPTURE(f, 0), next = CAPTURE(f, 1), fails = !is_fulfilled(promise), handler = CAPTURE(f, 2 + fails);
  V value = fails ? get_named(promise, parts.reason_key, 0) : FIELD(promise, PROMISE_VALUE);
  enter_context(CAPTURE(f, 4));
  if (is_callable(handler) && (value = call<1>(handler, 0, value), fails = *throwing)) value = part_catch();
  if (next || fails) call<2>(fails ? parts.helpers[REJECT] : parts.resolve_promise, 0, next ?: new_promise(), value);
  PROPAGATE;
  return drop_closure(f);
}
static B has_other_species;
static void dyn_distrust_species(void) { has_other_species = true; }
SHORTCUT(then) {
  NEED(can_subscribe(self) && !has_other_species);
  V context = current_context();
  PROPAGATE;
  V next = new_promise();
  return subscribe(self, box_of(parts.reaction, self, next, a, b, context)), next;
}
SHORTCUT(promise_catch) {
  NEED(can_subscribe(self) && look(self, parts.then_key) == parts.promise_then);
  state.call = 2;
  TAIL part_then(parts.promise_then, self, 0, a, 0, 0);
}
// The reactions of Promise.all or Promise.race share a record, which has the promise until that is resolved. A race has no list.
enum { GATHERED_PROMISE, GATHERED_LIST, GATHERED_CONTEXT, GATHERED_LEFT };
#define GATHERED(record, n) STORED((record) + 8 + 8 * (n))
// It captures that record, its item and its position, which is negative if the item is no promise.
static V part_arrival(SIX) {
  V record = CAPTURE(f, 0), value = CAPTURE(f, 1), promise = GATHERED(record, GATHERED_PROMISE), list = GATHERED(record, GATHERED_LIST);
  if (!promise) return drop_closure(f);
  i64 at = V_i64(CAPTURE(f, 2));
  B fails = at >= 0 && !is_fulfilled(value);
  if (at >= 0) value = fails ? get_named(value, parts.reason_key, 0) : FIELD(value, PROMISE_VALUE);
  if (list && !fails) {
    part_store(P_V(DATA(list)) + 8 * (at < 0 ? ~at : at), value), value = list;
    if ((GATHERED(record, GATHERED_LEFT) = f64_V(V_f64(GATHERED(record, GATHERED_LEFT)) - 1)) != f64_V(0)) return drop_closure(f);
  }
  enter_context(GATHERED(record, GATHERED_CONTEXT));
  for (u32 n : { GATHERED_PROMISE, GATHERED_LIST, GATHERED_CONTEXT }) part_store(record + 8 + 8 * n, 0);
  call<2>(fails ? parts.helpers[REJECT] : parts.resolve_promise, 0, promise, value);
  PROPAGATE;
  return drop_closure(f);
}
// Undefined if the program could see any of the steps.
static V dyn_gather(V items, u64 is_race) {
  if (!program.has_system || !is_plain_list(items) || is_stack_low() || look(parts.promise_constructor, parts.resolve_key) != parts.promise_of) return 0;
  u32 count = LEN(items);
  // A handler for a rejected one may be news to the engine.
  for (u32 n = 0; n < count; n++)
    if (V item = ELEMENT(items, n); item == HOLE || !(is_plain_promise(item) ? FIELD(item, PROMISE_STATE) != f64_V(2) : has_no_then(item))) return 0;
  V promise = new_promise(), list = is_race ? 0 : new_list(count);
  if (!is_plain_promise(promise) || !has_no_then(list)) return 0;
  if (!count) return list && fulfill(promise, list), promise;
  V record = new_record(4, with(promise, list, context_handle, f64_V(count)));
  for (u32 n = 0; n < count && !*throwing; n++) {
    V item = ELEMENT(items, n), waits = begins_like(item, shapes.promise), reaction = box_of(parts.arrival, record, item, i64_V(waits ? (i64)n : ~(i64)n));
    if (list) part_push(list, 0);
    waits ? subscribe_to_any(item, reaction) : (void)part_push(parts.jobs, reaction);
  }
  return *throwing ? 0 : promise;
}
// A frame is its own reaction. It keeps its context as its result, and as its value the promise or what needed none.
ONLY_COUNTED(await, V frame, V value) {
  if (value == frame && AWAITS_AT(frame) != HAS_PROMISE) {
    AWAITS_AT(frame) == IS_CALLING ? AWAITS_AT(frame) = (u64)__builtin_return_address(0) : part_push(parts.jobs, frame);
    return set_capture(frame, FRAME_RESULT, context_handle);
  }
  if (value == frame) value = CAPTURE(frame, FRAME_VALUE);
  B is_promise = can_subscribe(value);
  AWAITS_AT(frame) = (u64)__builtin_return_address(0);
  if (!is_promise && !has_no_then(value)) return set_capture(frame, FRAME_VALUE, helper(AWAIT, value, frame));
  if (!is_promise) AWAITS_AT(frame) = HAS_VALUE;
  if (set_capture(frame, FRAME_RESULT, current_context()), *throwing) return 0;
  return is_promise ? subscribe(value, frame) : (void)part_push(parts.jobs, frame), set_capture(frame, FRAME_VALUE, value);
}
ONLY_COUNTED(await_step, V frame, V value, V is_direct) {
  await_counted(frame, value);
  if (is_direct == 3 && AWAITS_AT(frame) > HAS_PROMISE) AWAITS_AT(frame) |= FOLLOWS_CONTEXT;
  return 0;
}
static void dyn_pass_context(V promise) {
  V frame = program.has_system && begins_like(promise, shapes.promise) ? +FIELD(promise, PROMISE_REACTION) : 0;
  if (is_tagged(frame, FUNCTION_TAG, FUNCTION_TAG) && INFO(frame)->to && INFO(frame)->captures > FRAME_VALUE && CAPTURE(frame, FRAME_VALUE) == promise) pass_context(frame);
}
// As `goesOn` of loop.js. The result of the `await`, or a hole.
static V part_go_on(V is_job, V value, V frame) {
  if (is_job != 3 || LEN(R_P(parts.jobs)) || (job_loop.job == frame ? !may_run_jobs() : LEN(R_P(parts.ticks)) || is_connected())) return HOLE;
  if (value == frame) return AWAITS_AT(frame) == HAS_VALUE ? value = CAPTURE(frame, FRAME_VALUE), CAPTURE(frame, FRAME_VALUE) = 0, value : HOLE;
  return can_subscribe(value) ? is_fulfilled(value) ? +FIELD(value, PROMISE_VALUE) : HOLE : has_no_then(value) ? value : HOLE;
}
static V part_awaited(V frame) {
  V value = CAPTURE(frame, FRAME_VALUE);
  enter_context(CAPTURE(frame, FRAME_RESULT));
  memset(V_P(frame) + 24 + 8 * FRAME_RESULT, 0, 16);
  if (AWAITS_AT(frame) <= HAS_ITEM) return value;
  if (begins_like(value, shapes.promise) && is_fulfilled(value)) return FIELD(value, PROMISE_VALUE);
  TAIL counted<helped<AWAITED, V>>(value);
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
    if (is_closure(f) && (u64)INFO(f) == parts.arrival) return GATHERED(CAPTURE(f, 0), GATHERED_PROMISE);
    return is_closure(f) && (u64)INFO(f) == parts.resolver ? +CAPTURE(first_resolver(f), 0) : find_capture(f, [](V v) { return V_is_ref(v) && TAG(v) == OBJECT_TAG && begins_like(v, shapes.promise) ? v : 0; });
  };
  for (u64 n = 0; n < 4 * limit; n++) {
    if (begins_like(o, shapes.promise)) o = FIELD(o, PROMISE_REACTION);
    else if (is_closure(o) && (u64)INFO(o) == parts.arrival) o = n ? +GATHERED(CAPTURE(o, 0), GATHERED_PROMISE) : 0;
    // Promise.all and the like subscribe with a function that settles their own promise.
    else if (n && is_closure(o) && !INFO(o)->to) o = (u64)INFO(o) == parts.reaction ? 0 : find_capture(o, settled_by);
    else if (!is_closure(o) || INFO(o)->captures <= FRAME_PROMISE || (n && !is_evaluated_frame(o) && (AWAITS_AT(o) & ~FOLLOWS_CONTEXT) - CODE > program.code_size)) break;
    else {
      if (n) out = out ?: dyn_array(4), array_reserve(out, LEN(out) + 1, 8), ELEMENT(out, LEN(out)++) = is_evaluated_frame(o) ? o : i64_V(AWAITS_AT(o) | AWAITS_THERE);
      o = CAPTURE(o, FRAME_PROMISE);
    }
  }
  return P_V(out);
}

// Async generators, while they have one request at a time.

enum { ASYNC_FRAME, ASYNC_QUEUE, ASYNC_PHASE, ASYNC_PROMISE, ASYNC_MODE, ASYNC_SENT };
enum { IS_NEW, IS_WAITING, IS_BUSY, IS_DONE };
SHORTCUT(async_new) {
  NEED(is_tagged(a, OBJECT_TAG, OBJECT_TAG));
  return new_object(shapes.async_generator, 6, with(0ul, 0ul, f64_V(IS_NEW), 0ul, f64_V(0), 0ul), a);
}
SHORTCUT(async_adopt) { NEED(has_shape(a, shapes.async_generator)); return set_field(a, ASYNC_FRAME, b); }
SHORTCUT(async_iterate) { NEED(has_shape(a, shapes.async_generator) && look(a, parts.async_iterator_symbol) == parts.own_async_iterator); return a; }
SHORTCUT(async_next) {
  V offer = std::exchange(state.waiter, 0);
  NEED(has_shape(self, shapes.async_generator) && FIELD(self, ASYNC_PHASE) < f64_V(IS_BUSY) && can_call(FIELD(self, ASYNC_FRAME)));
  V promise = (state.waiter = offer & ~TAKES_ITEM, part_sink());
  // Until it has a value.
  if (is_frame(promise)) CAPTURE(promise, FRAME_VALUE) = offer & TAKES_ITEM;
  set_field(self, ASYNC_PROMISE, promise), set_field(self, ASYNC_SENT, a), FIELD(self, ASYNC_MODE) = f64_V(0), FIELD(self, ASYNC_PHASE) = f64_V(IS_BUSY);
  call<0>(FIELD(self, ASYNC_FRAME), 0);
  PROPAGATE;
  return promise;
}
INLINE B has_one_request(V g) {
  V sink = has_shape(g, shapes.async_generator) && !FIELD(g, ASYNC_QUEUE) ? +FIELD(g, ASYNC_PROMISE) : 0;
  return sink && (is_frame(sink) || has_shape(sink, shapes.promise));
}
INLINE V answer_request(V g, V value, B is_done) {
  V sink = FIELD(g, ASYNC_PROMISE);
  B is_item = is_frame(sink) && CAPTURE(sink, FRAME_VALUE) == TAKES_ITEM && !is_done;
  if (!is_item) value = step_result(value, is_done);
  is_frame(sink) ? (pass_context(sink), hand_over(sink, value, is_item ? HAS_ITEM : HAS_VALUE)) : (dyn_pass_context(sink), fulfill(sink, value));
  return set_field(g, ASYNC_PROMISE, 0), FIELD(g, ASYNC_PHASE) = f64_V(is_done ? IS_DONE : IS_WAITING), 2;
}
SHORTCUT(async_yield) { NEED(has_one_request(a)); return answer_request(a, b, false); }
SHORTCUT(async_finish) { NEED(has_one_request(a)); return answer_request(a, b, true), set_field(a, ASYNC_SENT, 0), set_field(a, ASYNC_FRAME, 0); }
#define NEED_NEXT NEED(has_shape(a, shapes.async_generator) && FIELD(a, ASYNC_MODE) == f64_V(0))
SHORTCUT(async_sent) { NEED_NEXT; return FIELD(a, ASYNC_SENT); }
SHORTCUT(async_returns) { NEED_NEXT; return 2; }
SHORTCUT(async_mode) { NEED(has_shape(a, shapes.async_generator)); return FIELD(a, ASYNC_MODE); }
SHORTCUT(async_given) { NEED(has_shape(a, shapes.async_generator)); return FIELD(a, ASYNC_SENT); }
template<TableKind kind> static V table_each(SIX) {
  NEED(begins_like(self, shapes.tables[kind]) && can_call(a));
  CursorRoom room;
  V cursor = cursor_at(room.bytes, self, TABLE_KEYS, width_of(kind));
  for (V key; !*throwing && (key = step_cursor(cursor)) != HOLE;)
    call_in_frame<1 + EACH, 3>(a, b, +ELEMENT(FIELD(self, 0), ((Place*)&FIELD(cursor, CURSOR_PLACE))->at - 1), key, self);
  PROPAGATE;
  return 0;
}
constexpr auto part_map_each = table_each<MAP_TABLE>, part_set_each = table_each<SET_TABLE>;
