// clang-format off
// Shortcuts, as in builtins.h, for typed arrays. An empty one may be detached, which is left to the prelude.

// The prelude asks whether there is room for a longer one.
constexpr u64 MAX_USUAL_VIEW = 1 << 20;
INLINE B is_usual_count(u64 count) { return count <= MAX_USUAL_VIEW && plainly_fits(count); }
INLINE u64 element_size(V view) { return format_size(format_of(V_P(view))); }
INLINE R prototype_of_views(u32 tag) { return UNTYPED(R, (P)&parts + offsetof(Parts, i8_prototype) + sizeof(R) * (tag - I8_TAG)); }
// Its species is the class of its tag. GUARDS of the prelude sees to that.
INLINE B is_plain_view(V v) {
  Body* b = (Body*)(v + 16);
  return is_tagged(v, I8_TAG, F64_TAG) && LEN(v) && !state.list_flags && b->proto == prototype_of_views(SHORT_TAG(v)) && (b->shape == REALM->empty_shape || b->shape == shapes.view);
}
INLINE B is_count(V v, u64 most) { return (u64)V_i64(v) <= most && i64_V(V_i64(v)) == v; }
// These two give 0 for what is unusual. A view only gets its buffer when that is first needed.
INLINE V buffer_of(V view) { return is_attached_view(view) && ((Body*)(view + 16))->shape == shapes.view ? +SLOT((Body*)(view + 16), 0) : 0; }
INLINE P contents_of(V buffer) {
  if (!is_tagged(buffer, OBJECT_TAG, OBJECT_TAG) || !has_shape(buffer, shapes.array_buffer)) return 0;
  return is_tagged(FIELD(buffer, 0), BYTES_TAG, BYTES_TAG) && LEN(FIELD(buffer, 0)) ? V_P(FIELD(buffer, 0)) : 0;
}
INLINE P empty_view(i32 tag, R prototype, V buffer = 0) {
  P view = new_cell(40, true);
  *(Typed*)view = Typed { { tag }, 0, view + 32 };
  UNTYPED(V, view + 32) = buffer, set_body(view + 16, buffer ? shapes.view : REALM->empty_shape, prototype, P_R(view + 32), 1 << 1);
  return view;
}
static P new_view(i32 tag, R prototype, u64 count) {
  P view = empty_view(tag, prototype);
  if (count) array_zeroed(view, count, format_size(format_of(view)));
  return view;
}
// 0 if it does not fit.
static V view_over(i32 tag, R prototype, V buffer, u64 offset, u64 count) {
  P view = empty_view(tag, prototype, buffer);
  return bytes_view(view, V_P(FIELD(buffer, 0)), offset, count, format_size(format_of(view))) ? P_V(view) : 0;
}

// Constructors

OUTLINE V view_of_items(i32 tag, V items) {
  B is_list = is_plain_list(items);
  if (!(is_list || is_attached_view(items)) || !is_usual_count(LEN(items))) return 0;
  P view = new_view(tag, prototype_of_views(tag), LEN(items));
  if (is_list) return dyn_copy_numbers(view, 0, V_P(items)) == LEN(items) ? P_V(view) : 0;
  return typed_convert(view, format_of(view), 0, V_P(items), format_of(V_P(items))), P_V(view);
}
OUTLINE V view_of_arguments(i32 tag, V source, V start, V count) {
  if (is_count(source, MAX_USUAL_VIEW)) return is_usual_count(V_i64(source)) ? P_V(new_view(tag, prototype_of_views(tag), V_i64(source))) : 0;
  P bytes = contents_of(source);
  if (!bytes) return view_of_items(tag, source);
  if ((start && !is_count(start, LEN(bytes))) || (count && !is_count(count, LEN(bytes)))) return 0;
  u64 offset = start ? V_i64(start) : 0, size = format_size(tag - I8_TAG);
  if ((offset | (count ? 0 : LEN(bytes))) & (size - 1)) return 0;
  return view_over(tag, prototype_of_views(tag), source, offset, count ? V_i64(count) : (LEN(bytes) - offset) >> std::countr_zero(size));
}
template<i32 tag> static V construct_view(SIX) {
  V view = state.call >> 32 == f ? view_of_arguments(tag, a, b, c) : 0;
  NEED(view);
  return view;
}
constexpr auto part_i8_new = construct_view<I8_TAG>, part_u8_new = construct_view<U8_TAG>, part_clamped_new = construct_view<CLAMPED_TAG>,
  part_i16_new = construct_view<I16_TAG>, part_u16_new = construct_view<U16_TAG>, part_i32_new = construct_view<I32_TAG>,
  part_u32_new = construct_view<U32_TAG>, part_f32_new = construct_view<F32_TAG>, part_f64_new = construct_view<F64_TAG>;
// It may throw.
INLINE V as_number(V v) { return LIKELY(V_is_number(v)) || *throwing ? v : operate_counted<TO_NUMBER>(v, f64_V(1)); }
// What can be iterated over is all read before the first call.
OUTLINE V mapped_view(V source, V map, V tag) {
  B is_record = SHORT_TAG(source) == OBJECT_TAG;
  u64 layout = LAYOUT(source + 4);
  V items = is_record ? source : append_items(new_list<IN_HEAP>(LEN(source)), source);
  P view = *throwing ? 0 : new_view(tag, prototype_of_views(tag), is_record ? V_i64(FIELD(source, 0)) : LEN(items));
  for (u32 n = 0; !*throwing && n < LEN(view); n++) {
    V item = !is_record ? +ELEMENT(items, n) : LAYOUT(source + 4) == layout && !state.list_flags ? 0 : dyn_get(source, f64_V(n));
    if (!*throwing) item = as_number(call<2>(map, 0, item, f64_V(n)));
    if (!*throwing) typed_set(view, n, V_f64(item));
  }
  return P_V(view);
}
// 0 unless it is one of the built-in classes.
INLINE i32 tag_of_instances(V f) {
  V prototype = is_tagged(f, FUNCTION_TAG, FUNCTION_TAG) && !state.list_flags ? look(f, REALM->prototype_key) : 0;
  for (i32 tag = I8_TAG; tag <= F64_TAG; tag++)
    if (prototype == prototype_of_views(tag)) return look(prototype, REALM->constructor_key) == f ? tag : 0;
  return 0;
}
SHORTCUT(typed_from) {
  i32 tag = tag_of_instances(self);
  B is_list = is_plain_list(a) || is_plain_view(a);
  if (V view = tag && is_list && !b ? view_of_items(tag, a) : 0) return view;
  NEED(tag && can_call(b) && !c);
  if (is_list || (is_text(a) && texts_iterate_plainly())) { NEED(is_usual_count(LEN(a))); }
  else NEED(has_only_length(a) && is_count(FIELD(a, 0), MAX_USUAL_VIEW) && is_usual_count(V_i64(FIELD(a, 0))) && !look(a, parts.iterator_symbol));
  TAIL within_frame<FROM_FRAME, mapped_view>(f, self, a, b, tag, d);
}
SHORTCUT(data_view_new) {
  P bytes = contents_of(a);
  NEED(state.call >> 32 == f && bytes && (!b || is_count(b, LEN(bytes))) && (!c || is_count(c, LEN(bytes))));
  u64 offset = b ? V_i64(b) : 0;
  V view = view_over(U8_TAG, parts.bytes_prototype, a, offset, c ? V_i64(c) : LEN(bytes) - offset);
  NEED(view);
  return new_object(shapes.data_view, 1, with(view), parts.data_view_prototype);
}
SHORTCUT(buffer_alloc) {
  NEED(state.call == 1 && is_count(a, MAX_USUAL_VIEW));
  return P_V(new_view(BUFFER_TAG, parts.buffer_prototype, V_i64(a)));
}

// Members

SHORTCUT(is_view) {
  if (is_tagged(a, I8_TAG, BUFFER_TAG)) return boolean(true);
  NEED(!is_object(a) || is_record(a) || SHORT_TAG(a) == ARRAY_TAG);
  // A DataView may have got any prototype. Its first key is an internal slot.
  if (is_record(a)) {
    Shape* s = SHAPE(BODY(a));
    NEED(BODY(a)->proto == object_prototype && !(s->count && PROPERTIES(s)->key && is_hidden(PROPERTIES(s)->key)));
  }
  return boolean(false);
}
SHORTCUT(typed_bytes) { NEED(is_attached_view(self)); return i64_V(LEN(self) * element_size(self)); }
SHORTCUT(typed_buffer) { NEED(buffer_of(self)); return buffer_of(self); }
SHORTCUT(typed_offset) {
  if (is_attached_view(self) && ((Body*)(self + 16))->shape == REALM->empty_shape) return f64_V(0);
  P bytes = contents_of(buffer_of(self));
  NEED(bytes);
  return i64_V(bytes_offset(V_P(self), bytes));
}
INLINE V part_of_view(V view, i32 tag, V start, V end) {
  P bytes = contents_of(buffer_of(view));
  i64 from = relative(start, LEN(view), 0), count = i64_max(relative(end, LEN(view), LEN(view)) - from, 0);
  if (!bytes) return 0;
  u64 size = tag == BUFFER_TAG ? 1 : element_size(view);
  P part = empty_view(tag, ((Body*)(view + 16))->proto, SLOT((Body*)(view + 16), 0));
  return bytes_view(part, bytes, BYTES_OF(view) - BYTES_OF(bytes) + from * size, count, size) ? P_V(part) : 0;
}
SHORTCUT(typed_subarray) {
  V view = is_plain_view(self) && is_position(a) && is_position(b) ? part_of_view(self, SHORT_TAG(self), a, b) : 0;
  NEED(view);
  return view;
}
SHORTCUT(buffer_view) {
  V view = has_bytes(self) && LAYOUT(self + 16) == layout_of(shapes.view, parts.buffer_prototype) && is_position(a) && is_position(b) ? part_of_view(self, BUFFER_TAG, a, b) : 0;
  NEED(view);
  return view;
}
SHORTCUT(typed_slice) {
  NEED(is_plain_view(self) && is_position(a) && is_position(b));
  u64 from = relative(a, LEN(self), 0), count = i64_max(relative(b, LEN(self), LEN(self)) - from, 0);
  NEED(is_usual_count(count));
  P out = dyn_view_like(V_P(self), count);
  return typed_move(out, 0, V_P(self), from, count, element_size(self)), P_V(out);
}
SHORTCUT(typed_put) {
  NEED(is_attached_view(self) && (!b || is_count(b, LEN(self))) && (is_attached_view(a) || is_plain_list(a)));
  u64 at = b ? V_i64(b) : 0;
  NEED(LEN(a) <= LEN(self) - at);
  if (SHORT_TAG(a) != ARRAY_TAG) return typed_convert(V_P(self), format_of(V_P(self)), at, V_P(a), format_of(V_P(a))), keep(a), keep(self), 0;
  // The prelude stores the same numbers once more.
  NEED(dyn_copy_numbers(V_P(self), at, V_P(a)) == LEN(a));
  return 0;
}
SHORTCUT(buffer_copy) {
  NEED(has_bytes(self) && is_attached_view(a) && (SHORT_TAG(a) == BUFFER_TAG || SHORT_TAG(a) == U8_TAG));
  NEED((!b || is_count(b, INT32_MAX)) && (!c || is_count(c, LEN(self))) && (!d || is_count(d, UINT32_MAX)));
  return i64_V(bytes_move(V_P(a), b ? V_i64(b) : 0, V_P(self), c ? V_i64(c) : 0, d ? V_i64(d) : LEN(self)));
}
SHORTCUT(buffer_equals) {
  NEED(has_bytes(self) && has_bytes(a));
  return boolean(LEN(self) == LEN(a) && !memcmp(BYTES_OF(self), BYTES_OF(a), LEN(a)));
}

// Walks. A callback may detach the buffer.

RARE V as_number_rarely(V v) { return as_number(v); }
INLINE V item_of_view(V view, u64 n) { return n < LEN(view) ? typed_get(V_P(view), n) : 0; }
template<Walk walk> static V typed_walk(SIX) {
  NEED((walk == MAP ? is_plain_view(self) && LEN(self) <= MAX_USUAL_VIEW : is_attached_view(self)) && can_call(a));
  P out = walk == MAP ? dyn_view_like(V_P(self), LEN(self)) : 0;
  for (u32 n = 0, length = LEN(self); n < length; n++) {
    V item = item_of_view(self, n), result = call_in_frame<1 + walk, 3>(a, b, item, f64_V(n), self);
    if (walk == MAP && !V_is_number(result)) result = in_frame<1 + walk>(as_number_rarely(result));
    PROPAGATE;
    if (walk == MAP) typed_set(out, n, V_f64(result));
    else if (walk != EACH && is_true(result) != (walk == EVERY)) return walk == FIND ? item : walk == FIND_INDEX ? f64_V(n) : boolean(walk == SOME);
  }
  return walk == MAP ? P_V(out) : walk == FIND_INDEX ? f64_V(-1) : walk == SOME || walk == EVERY ? boolean(walk == EVERY) : 0;
}
constexpr auto part_typed_each = typed_walk<EACH>, part_typed_some = typed_walk<SOME>, part_typed_every = typed_walk<EVERY>,
  part_typed_first = typed_walk<FIND>, part_typed_find_index = typed_walk<FIND_INDEX>, part_typed_map = typed_walk<MAP>;
SHORTCUT(typed_reduce) {
  NEED(is_attached_view(self) && can_call(a) && state.call - 1 < 2);
  if (state.call == 1) b = item_of_view(self, 0);
  for (u32 n = state.call == 1, length = LEN(self); n < length; n++) {
    b = call_in_frame<REDUCE_FRAME, 4>(a, 0, b, item_of_view(self, n), f64_V(n), self);
    PROPAGATE;
  }
  return b;
}
