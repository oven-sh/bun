// clang-format off
// The common cases of built-ins, for code in parts. A shortcut is the direct code of a function of the prelude, to which it leaves the rest.
// It has to decide that before it changes anything or calls a function. SHORTCUTS in layout.h says which function each stands for.

#include "owned_text.h"

#define SHORTCUT(name) static V part_##name(SIX)
// One whose result may be owned. With "all_owned", so are the new values in that.
#define WITH_HOMES(name, make, ...) constexpr auto part_##name = make<__VA_ARGS__ __VA_OPT__(,) IN_HEAP, IN_HEAP>; \
  [[maybe_unused]] constexpr auto part_owned_##name = make<__VA_ARGS__ __VA_OPT__(,) IN_REGION, IN_HEAP>, part_all_owned_##name = make<__VA_ARGS__ __VA_OPT__(,) IN_REGION, IN_REGION>;
#define MAKER(name) template<Home, Home> static V make_##name(SIX); WITH_HOMES(name, make_##name) template<Home home, Home inner> static V make_##name(SIX)
#define SLOWLY TAIL call_slowly(f, self, a, b, c, d)
#define NEED(condition) if (UNLIKELY(!(condition))) SLOWLY
#define NEED_ROOM(condition) if (UNLIKELY(!(condition))) TAIL counted<too_long<V, V, V, V, V, V>>(0ul, 0ul, 0ul, 0ul, 0ul, 0ul)
#define PROPAGATE if (UNLIKELY(*throwing)) TAIL counted<has_thrown>(0ul, 0ul, 0ul, 0ul, 0ul, 0ul)
#define BODY(v) ((Body*)((v) + 4))
#define FIELD(v, n) SLOT(BODY(v), n)

// The shapes of the prelude's MODELS, or that its own stores lead to. The first four are by TableKind.
static struct { R tables[4], cursor, generator, promise, async_generator, regexp, match, index, data_view, view, array_buffer, text_steps, protocol, taker, date, matches, lifted, stage; } shapes;
INLINE B has_shape(V v, R shape) { return check_alive(v), V_is_ref(v) && BODY(v)->shape == shape; }
INLINE V set_field(V o, u64 n, V value) { return part_store(BODY(o)->slots + 8 * n, value); }
INLINE void store_all(P to, P from, u64 count) { copy_bytes(to, from, 8 * count), note_stores(to, 8 * count); }
INLINE V boolean(B x) { return 2 + x; }
INLINE B is_true(V v) { return v < 16 ? v == 3 : part_truthy(v); }
INLINE B is_record(V v) { return is_tagged(v, OBJECT_TAG, OBJECT_TAG) && !(SHAPE(BODY(v))->flags & (EXOTIC | BUILTIN)); }
INLINE B is_regular(V v) { return is_tagged(v, ARRAY_TAG, ARRAY_TAG) && (LAYOUT(v + 16) == state.plain_layout || !(list_flags(V_P(v)) & IRREGULAR)); }
// It may be frozen, or the result of a match.
INLINE B is_usual(V v) {
  Body* b = (Body*)(v + 16);
  return LIKELY(is_plain_list(v)) || (is_regular(v) && b->proto == REALM->array && (!SHAPE(b)->count || b->shape == shapes.match));
}
// It may have any other names too. With a constructor or an iterator of its own, it would not be regular.
INLINE B has_usual_protocol(V v) { return LIKELY(is_plain_list(v)) || (is_regular(v) && ((Body*)(v + 16))->proto == REALM->array); }
INLINE B is_changeable(V v) { return is_tagged(v, ARRAY_TAG, ARRAY_TAG) && !list_flags(V_P(v)); }
// Whether a shortcut may make so many elements, and a copy of them. Otherwise the prelude asks for room.
INLINE B plainly_fits(u64 count) { return LIKELY(count <= 1 << 17) || (count <= MAX_LENGTH && (page_top + 4) * PAGE + 16 * count < heap_end()); }
INLINE B can_call(V f) { return is_callable(f) && !is_stack_low(); }
// In place of a count that is already in the state.
constexpr u32 AS_ANNOUNCED = ~0u;
// For a frame or a function of the prelude.
template<u32 count> INLINE V call_known(V f, V self, V a = 0, V b = 0, V c = 0, V d = 0) {
  if (count != AS_ANNOUNCED) state.call = count;
  return DIRECT(f)(f, self, a, b, c, d);
}
// Any other may be a shortcut that reads a rope, and does not return to generated code. It could collect at its start, so its caller is prepared for that.
template<u32 count> INLINE V call(V f, V self, V a = 0, V b = 0, V c = 0, V d = 0) { return collect_between_items(), call_known<count>(f, self, a, b, c, d); }
// The same for a shortcut that has a frame in stack traces. An instruction that does nothing has its place in SHORTCUT_FRAMES of src/frames.ts.
enum { REDUCE_FRAME = 10, PROMISE_FRAME, FROM_FRAME, GROUP_FRAME, REPLACE_FRAME, REPLACE_ALL_FRAME, EMIT_FRAME };
// These come behind NO_TAIL_CALL.
enum { CONSTRUCT_FRAME = EMIT_FRAME + 2, SORT_FRAME, TO_SORTED_FRAME, REDUCE_RIGHT_FRAME };
// Takes the result of the call that has just returned.
template<u32 key> INLINE V in_frame(V result) {
#if CPU(X86_64)
  if constexpr (!!key) asm volatile(".byte 0x0f, 0x1f, 0x80; .long %c0" : : "i"((i32)(FRAME_MARK | key << 5)) : "memory");
#else
  if constexpr (!!key) asm volatile(".inst %c0" : : "i"((u64)FRAME_MARK | key << 5) : "memory");
#endif
  return result;
}
template<u32 key, u32 count, typename... Values> INLINE V call_in_frame(Values... values) { return in_frame<key>(call<count>(values...)); }
INLINE B is_of_part(V f) { return is_tagged(f, FUNCTION_TAG, FUNCTION_TAG) && is_in_part(INFO(f)->direct + 1); }
INLINE B is_position(V v) { return !v || V_is_number(v); }
INLINE i64 clamped(V v, i64 length, i64 absent) { return v ? std::clamp(num_clamp(V_f64(v)), 0l, length) : absent; }
INLINE i64 relative(V v, i64 length, i64 absent) {
  i64 n = v ? num_clamp(V_f64(v)) : absent;
  return n < 0 ? i64_max(n + length, 0) : i64_min(n, length);
}
INLINE B same_value_zero(V a, V b) { return a == b || part_seq(a, b) || (V_is_number(a) && V_is_number(b) && V_f64(a) != V_f64(a) && V_f64(b) != V_f64(b)); }
// Its argument is kept, which a pointer to its characters would not do.

// Functions

#include "tails.h"
// A recursion of accessors, conversions or bound built-ins has no check that node:vm could stop it at.
// The system library makes such calls too and has to go on, so this only stops one that leads to very many others.
RARE V call_at_limit(V f, V self, u64 count, const V* args, V target) {
  static u32 depth, calls;
  calls = depth ? calls + 1 : 0;
  if (is_stack_low() || (!setups && is_stopping() && (calls > 100000 || (!state.is_in_message && is_overdue())))) return overflow_counted(0);
  SetForScope deeper(depth, depth + 1);
  V result = call_unchecked(f, self, count, args, target);
  return keep((V)args), result;
}
SHORTCUT(function_call) {
  NEED(is_callable(self) && state.call);
  V fifth = --state.call >= 4 ? UNTYPED(V, ++state.arguments + 3) : 0;
  TAIL DIRECT(self)(self, a, b, c, d, fifth);
}
// Where its direct entry leads. That is a veneer if the runtime is out of reach of a call.
INLINE void* entry_behind(V f) {
  u64 direct = INFO(f)->direct, count = std::size(state.functions), n = (direct - (parts.code - VENEER * count)) / VENEER;
  return n < count ? state.functions[n] : (void*)direct;
}
template<f64 choose(f64, f64)> static V extreme(SIX);
SHORTCUT(array_push);
// Whether the elements of the list can stand for the arguments of that call, which reads them before anything can change them.
INLINE B reads_at_once(V f, V self, V list) {
  if (LIKELY(is_of_part(f)) || !is_tagged(f, FUNCTION_TAG, FUNCTION_TAG)) return is_of_part(f);
  auto entry = (V (*)(SIX))entry_behind(f);
  if (entry == part_array_push) return is_changeable(self) && self != list;
  if (entry != extreme<f64_max> && entry != extreme<f64_min>) return false;
  for (u32 n = 0; n < LEN(list); n++) if (!V_is_number(ELEMENT(list, n))) return false;
  return true;
}
// A long list is rare, and so is a deep stack.
template<B is_method, B is_rare = false> static V apply_to(SIX) {
  if (!is_rare && is_stack_deep()) TAIL apply_to<is_method, true>(f, self, a, b, c, d);
  V callee = is_method ? self : a, list = is_method ? b : c;
  NEED(is_rare ? can_call(callee) : is_callable(callee));
  B is_list = is_tagged(list, ARRAY_TAG, ARGUMENTS_TAG) && !list_flags(V_P(list));
  if (is_rare && is_stack_deep() && (is_list ? LEN(list) < 1024 || !lacks_room_for(LEN(list)) : is_method && list < 2) && may_loop(OWN_FRAME, callee, is_method ? a : b))
    TAIL counted<tail_apply_counted>(callee, is_method ? a : b, list, 0ul, 0ul, 0ul);
  NEED(is_list);
  if (LEN(list) > 4) {
    if constexpr (is_rare) {
      // The prelude would copy the list twice before it refuses.
      refuses_arguments(LEN(list));
      PROPAGATE;
    } else if (UNLIKELY(LEN(list) >= 1024)) TAIL apply_to<is_method, true>(f, self, a, b, c, d);
    NEED(reads_at_once(callee, is_method ? a : b, list) && !lacks_room_for(LEN(list)));
    u64 holes = 0;
    for (u64 n = 0, length = LEN(list); n < length; n++) holes += ELEMENT(list, n) == HOLE;
    NEED(!holes);
    if constexpr (is_rare) {
      V result = call_on_many(callee, is_method ? a : b, list, 0);
      keep(list);
      PROPAGATE;
      return result;
    }
    state.arguments = (V*)DATA(list);
  }
#define AT(n) n < LEN(list) ? element_or_undefined(list, n) : 0
  state.call = LEN(list);
  // As a jump, a list that applies itself would never overflow the stack.
  V result = DIRECT(callee)(callee, is_method ? a : b, AT(0), AT(1), AT(2), AT(3));
#undef AT
  keep(list);
  PROPAGATE;
  return result;
}
constexpr auto part_function_apply = apply_to<true>, part_reflect_apply = apply_to<false>;
// Its captures are the target, "this" and the arguments. Most share their slots with all others of that length. See "b" in link.ts.
OUTLINE V bind_any(SIX) {
  NEED(is_tagged(self, FUNCTION_TAG, FUNCTION_TAG) && state.call <= 5 && BODY(self)->proto - IMAGE < CODE - IMAGE);
  Shape* s = SHAPE(BODY(self));
  i64 length_at = shape_find(s, parts.length_key), name_at = shape_find(s, parts.name_key);
  NEED(length_at >= 0 && name_at >= 0);
  V length = FIELD(self, length_at), name = FIELD(self, name_at), count = state.call - !!state.call;
  NEED(V_f64(length) >= 0 && (PROPERTIES(s)[name_at].flags & LAZY ? !name && !is_bound(V_P(self)) : is_text(name)));
  V given[] = { self, a, b, c, d, count > 3 ? UNTYPED(V, state.arguments + 4) : 0 }, info = parts.bound_infos + sizeof(PartInfo) * (2 * count + !!INFO(self)->kind()->constructs);
  f64 left = fmax(trunc(V_f64(length)) - count, 0) + 0.0;
  B shares = !name && left < SHARED_LENGTHS;
  V bound = new_closure(info, count + (shares ? 2 : 5), with_all(count + 2, (V)given, count + 2)), slots = (V)&CAPTURE(bound, count + 2);
  if (!shares) with(f64_V(left), name, 0ul)(V_P(slots));
  return set_body(V_P(bound) + 4, INFO(bound)->kind()->shape, BODY(self)->proto, shares ? BODY(bound)->slots + 24 * (u32)left : slots, shares ? 0 : 3 << 1), bound;
}
// The same for a function that has a short `length` and its `name` in the usual places.
template<typename... Values> INLINE V bind_usual(V self, Values... given) {
  constexpr u32 count = sizeof...(given) - 1;
  V info = parts.bound_infos + sizeof(PartInfo) * (2 * count + !!INFO(self)->kind()->constructs), left = i64_max(V_i64(FIELD(self, 0)) - count, 0), name = FIELD(self, 1);
  V bound = name ? new_closure(info, count + 5, with(self, given..., i64_V(left), name, 0ul)) : new_closure(info, count + 2, with(self, given...));
  return set_body(V_P(bound) + 4, BODY(bound)->shape, BODY(self)->proto, name ? (V)&CAPTURE(bound, count + 2) : BODY(bound)->slots + 24 * left, name ? 3 << 1 : 0), bound;
}
SHORTCUT(bind) {
  if (LIKELY(state.call - 1 < 3 && is_tagged(self, FUNCTION_TAG, FUNCTION_TAG) && BODY(self)->proto - IMAGE < CODE - IMAGE && SHAPE(BODY(self))->count >= 2)) {
    const Property* p = PROPERTIES(SHAPE(BODY(self)));
    V length = V_i64(FIELD(self, 0)), name = FIELD(self, 1);
    if (LIKELY(p[0].key == parts.length_key && p[1].key == parts.name_key && length < SHARED_LENGTHS && i64_V(length) == FIELD(self, 0) && (p[1].flags & LAZY ? !name && !is_bound(V_P(self)) : is_text(name))))
      return state.call == 1 ? bind_usual(self, a) : state.call == 2 ? bind_usual(self, a, b) : bind_usual(self, a, b, c);
  }
  TAIL bind_any(f, self, a, b, c, d);
}
// To be read before anything is allocated: state.arguments is no root, and nothing else may point at their list.
INLINE const V* all_arguments(const V* first) { return argument_count() > 4 ? state.arguments : first; }
COUNTED(bound, SIX) {
  const V first[] = { a, b, c, d }, *args = all_arguments(first);
  V callee = CAPTURE(f, 0), target = new_target();
  // Or it would only be shifted later on, and the collector would not know it until then.
  asm volatile("" : "+r"(target));
  V list = new_list(argument_count() + 4);
  for (u32 n = 2; n < INFO(f)->captures; n++) part_push(list, CAPTURE(f, n));
  for (u32 n = 0, count = argument_count(); n < count; n++) part_push(list, UNTYPED(V, args + n));
  V result = call_on_list(callee, target ? 0 : +CAPTURE(f, 1), list, target == f ? callee : target);
  return keep(list), result;
}
static V part_bound(SIX) {
  u64 count = INFO(f)->captures - 2;
  if (UNLIKELY(state.call + count > 4)) TAIL counted<bound_counted>(f, self, a, b, c, d);
  for (state.call += count; count; count--) d = c, c = b, b = a, a = CAPTURE(f, 1 + count);
  TAIL DIRECT(CAPTURE(f, 0))(CAPTURE(f, 0), CAPTURE(f, 1), a, b, c, d);
}
// In a program that names node:vm.
static V part_stoppable_bound(SIX) {
  if (UNLIKELY(is_stopping())) TAIL counted<bound_counted>(f, self, a, b, c, d);
  TAIL part_bound(f, self, a, b, c, d);
}
OUTLINE V new_wrapper(SIX);
// For all but a plain call of String or Number.
template<B is_primitive(V)> OUTLINE V wrap_if_new(SIX) {
  NEED(state.call == (f << TARGET_SHIFT | 1) && is_primitive(a));
  TAIL new_wrapper(f, self, a, b, c, d);
}
MAKER(to_object) {
  NEED(state.call == 1);
  if (LIKELY(is_tagged(a, OBJECT_TAG, BYTES_TAG))) return a;
  if (a < 2) return new_object<home>(REALM->empty_shape, 2, with());
  NEED(is_simple(a));
  TAIL new_wrapper(f, self, a, b, c, d);
}
SHORTCUT(to_text) {
  if (UNLIKELY(state.call - 1 >= 4 || !is_simple(a))) TAIL wrap_if_new<is_text>(f, self, a, b, c, d);
  return V_is_number(a) ? numeral(a) : P_V(to_string(a));
}
SHORTCUT(to_boolean) { NEED(state.call <= 4); return boolean(is_true(a)); }
SHORTCUT(date_now) { return f64_V(floor(sys_clock(false))); }
SHORTCUT(clock) { return f64_V(sys_clock(true)); }
template<f64 choose(f64, f64)> static V extreme(SIX) {
  if (UNLIKELY(state.call - 5 < MAX_LENGTH)) {
    f64 x = V_f64(a);
    for (V v : std::span(state.arguments, state.call)) {
      NEED(V_is_number(v));
      x = choose(x, V_f64(v));
    }
    return f64_V(x);
  }
  NEED(state.call - 2 < 3 && V_is_number(a) && V_is_number(b) && (state.call == 2 || (V_is_number(c) && (state.call == 3 || V_is_number(d)))));
  f64 x = choose(V_f64(a), V_f64(b));
  return f64_V(c ? choose(x, d ? choose(V_f64(c), V_f64(d)) : V_f64(c)) : x);
}
constexpr auto part_max = extreme<f64_max>, part_min = extreme<f64_min>;
SHORTCUT(is_finite) { return boolean(isfinite(V_f64(a))); }
SHORTCUT(floor) { NEED(V_is_number(a)); return f64_V(floor(V_f64(a))); }
SHORTCUT(ceil) { NEED(V_is_number(a)); return f64_V(ceil(V_f64(a))); }
SHORTCUT(round) { NEED(V_is_number(a)); return f64_V(ceil(V_f64(a)) - (ceil(V_f64(a)) - 0.5 > V_f64(a))); }
SHORTCUT(abs) { NEED(V_is_number(a)); return f64_V(fabs(V_f64(a))); }
#define X(name) SHORTCUT(name) { NEED(V_is_number(a)); return f64_V(name(V_f64(a))); }
X(sqrt) X(trunc) X(sin) X(cos) X(tan) X(asin) X(acos) X(atan) X(exp) X(log) X(log2) X(log10)
#undef X
SHORTCUT(atan2) { NEED(V_is_number(a) && V_is_number(b)); return f64_V(atan2(V_f64(a), V_f64(b))); }
SHORTCUT(hypot) {
  NEED(V_is_number(a) && V_is_number(b) && (state.call == 2 || (state.call == 3 && V_is_number(c))));
  return f64_V(state.call == 2 ? hypot(V_f64(a), V_f64(b)) : math_hypot3(V_f64(a), V_f64(b), V_f64(c)));
}
SHORTCUT(sign) { NEED(V_is_number(a)); return V_f64(a) < 0 ? f64_V(-1) : V_f64(a) > 0 ? f64_V(1) : a; }
SHORTCUT(random) { NEED(!is_prebuilding); return f64_V(sys_random()); }
SHORTCUT(to_number) {
  if (state.call == 1 && is_bigint(a)) return f64_V(big_number(R_P(UNTYPED(R, a + 4))));
  if (UNLIKELY(state.call - 1 >= 4 || !is_simple(a))) TAIL wrap_if_new<V_is_number>(f, self, a, b, c, d);
  f64 x = to_number(a);
  return keep(a), f64_V(x);
}
SHORTCUT(is_safe) { return boolean(fabs(V_f64(a)) < 0x1p53 && V_f64(a) == V_i64(a)); }
SHORTCUT(raise) { NEED(V_is_number(a) && V_is_number(b)); return f64_V(f64_pow(V_f64(a), V_f64(b))); }
SHORTCUT(is_integer) { return boolean(V_f64(a) - trunc(V_f64(a)) == 0); }
SHORTCUT(is_nan) { return boolean(V_is_number(a) && V_f64(a) != V_f64(a)); }
SHORTCUT(is_no_number) { NEED(V_is_number(a)); return boolean(V_f64(a) != V_f64(a)); }
SHORTCUT(same_value) { return boolean(a == b || (same_value_zero(a, b) && V_f64(a) != 0)); }
SHORTCUT(clz32) { NEED(V_is_number(a)); return f64_V(std::countl_zero((u32)to_int32(V_f64(a)))); }
SHORTCUT(imul) { NEED(V_is_number(a) && V_is_number(b)); return f64_V((i32)((u32)to_int32(V_f64(a)) * to_int32(V_f64(b)))); }

// Arrays

SHORTCUT(is_array) {
  NEED(!is_tagged(a, OBJECT_TAG, HOST_TAG) || !(SHAPE(BODY(a))->flags & EXOTIC));
  return boolean(is_tagged(a, ARRAY_TAG, ARRAY_TAG));
}
OUTLINE V push_far(SIX) {
  i64 length = state.call == 1 ? dyn_push_far(self, a) : 0;
  NEED(length);
  return f64_V(length);
}
SHORTCUT(array_push) {
  if (UNLIKELY(!is_changeable(self))) TAIL push_far(f, self, a, b, c, d);
  if (LIKELY(state.call == 1)) {
    NEED_ROOM(pushes(self, a));
    return f64_V(LEN(self));
  }
  const V first[] = { a, b, c, d }, *args = all_arguments(first);
  NEED_ROOM(list_takes(V_P(self), argument_count()));
  for (u32 n = 0, count = argument_count(); n < count; n++) ELEMENT(self, LEN(self)++) = UNTYPED(V, args + n);
  return f64_V(LEN(self));
}
SHORTCUT(array_pop) {
  NEED(is_changeable(self));
  if (!LEN(self)) return 0;
  // The collector may search all the storage of an array that the stack points to.
  P data = DATA(self);
  V last = std::exchange(UNTYPED(V, data + 8ul * --LEN(self)), 0);
  return last == HOLE ? 0 : last;
}
SHORTCUT(array_shift) {
  NEED(is_changeable(self) && LEN(self) - 1 < 16);
  V first = element_or_undefined(self, 0);
  return note_stores(DATA(self), 8 * LEN(self)), memmove(DATA(self), DATA(self) + 8, 8 * --LEN(self)), first;
}
SHORTCUT(array_unshift) {
  NEED(is_plain_list(self) && state.call == 1 && LEN(self) < 64);
  part_push(self, a);
  note_stores(DATA(self), 8 * LEN(self)), memmove(DATA(self) + 8, DATA(self), 8 * (LEN(self) - 1));
  return UNTYPED(V, DATA(self)) = a, i64_V(LEN(self));
}
SHORTCUT(array_reverse) {
  NEED(is_plain_list(self));
  for (P low = DATA(self), high = low + 8 * (u64)LEN(self) - 8; low < high; low += 8, high -= 8) {
    V first = UNTYPED(V, low);
    UNTYPED(V, low) = UNTYPED(V, high), UNTYPED(V, high) = first;
  }
  return note_stores(DATA(self), 8 * (u64)LEN(self)), self;
}
SHORTCUT(take_nothing) { NEED(is_usual(a)); return 0; }
// So that it may get an owned object. See src/parts/lending.ts.
SHORTCUT(throw_about) { NEED(!state.call); return 0; }
// Of strings, for which it cannot show whether the sort is stable.
template<Home home> OUTLINE V concat_any(SIX) {
  NEED(is_usual(self) && state.call <= 4);
  u64 count = state.call + 1, length = 0;
  V all[] = { self, a, b, c, d };
  for (V v : std::span(all, count)) {
    NEED(is_simple(v) || ((is_usual(v) || is_tagged(v, OBJECT_TAG, OBJECT_TAG)) && !look(v, parts.spreadable_symbol)));
    length += is_usual(v) ? LEN(v) : 1;
  }
  NEED(length < 1 << 20);
  NEED_ROOM(list_fits(length));
  V out = new_list<home>(length);
  for (V v : std::span(all, count))
    if (!is_usual(v)) ELEMENT(out, LEN(out)++) = v;
    else note_stores(memcpy(DATA(out) + 8 * LEN(out), DATA(v), 8 * LEN(v)), 8 * LEN(v)), LEN(out) += LEN(v);
  return out;
}
MAKER(array_concat) {
  B is_short = state.call == 1 && is_plain_list(self) && is_plain_list(a) && (u64)LEN(self) + LEN(a) <= 28;
  if (!is_short || UNLIKELY(look(self, parts.spreadable_symbol))) TAIL concat_any<home>(f, self, a, b, c, d);
  V out = new_list<home>(LEN(self) + LEN(a));
  P to = DATA(out);
  for (V list : { self, a })
#pragma clang loop unroll(disable) vectorize(disable)
    for (P from = DATA(list), end = from + 8 * LEN(list); from < end; from += 8, to += 8) UNTYPED(V, to) = UNTYPED(V, from);
  return LEN(out) = LEN(self) + LEN(a), out;
}
// By a comparator that only subtracts, which is not called. Without NaN and -0, numbers that tie cannot be told apart.
OUTLINE V sort_by_function(SIX);
OUTLINE V sort_numbers(SIX) {
  u64 count = LEN(self), flipped = INFO(a)->kind()->direction < 0 ? ~0ul : 0, sign = 1ul << 63;
  if (count > 1 << 24 || (count > 1 << 17 && lacks_pages_for(8 * count + (16 << 20)))) {
    if (sort_by_difference(V_P(self), INFO(a)->kind()->direction, FORM_OF_VALUES)) return self;
    TAIL sort_by_function(f, self, a, b, c, d);
  }
  for (u64 n = 0; n < count; n++) NEED(V_f64(ELEMENT(self, n)) == V_f64(ELEMENT(self, n)) && ELEMENT(self, n) != f64_V(-0.0));
  u64 few[256], *keys = count < std::size(few) ? few : (u64*)alloc(8 * count, OF_NUMBERS);
  for (u64 n = 0; n < count; n++) if (u64 x = std::bit_cast<u64>(V_f64(ELEMENT(self, n))); true) keys[n] = (x & sign ? -x : x | sign) ^ flipped;
  // The first run is often most of the array.
  u64* end = keys + count;
  std::reverse(keys, std::is_sorted_until(keys, end, std::greater {}));
  u64* rest = std::is_sorted_until(keys, end);
  (u64)(end - rest) < std::size(few) ? std::sort(rest, end) : sort_many(rest, end - rest);
  for (u64 n = 0, *first = keys, *second = rest; n < count; n++) {
    u64 x = (second == end || (first < rest && *first <= *second) ? *first++ : *second++) ^ flipped;
    UNTYPED(V, DATA(self) + 8 * n) = f64_V(from_bits(x & sign ? x ^ sign : -x));
  }
  if (keys != few) dealloc((P)keys);
  return self;
}
SHORTCUT(array_sort) {
  if (is_changeable(self) && is_tagged(a, FUNCTION_TAG, FUNCTION_TAG) && is_in_part(INFO(a)->direct + 1) && INFO(a)->kind()->direction && LEN(self) > 1) TAIL sort_numbers(f, self, a, b, c, d);
  NEED(is_changeable(self) && (a ? is_callable(a) : LEN(self) < 256));
  if (a && LEN(self) > 1) TAIL sort_by_function(f, self, a, b, c, d);
  for (u32 n = 0; LEN(self) > 1 && n < LEN(self); n++) {
    V s = ELEMENT(self, n);
    NEED(is_text(s));
    flatten_in_turn(V_P(s));
  }
  if (LEN(self) < 2) return self;
  // The first characters, above the reference, mostly decide.
  u64 keys[256], count = LEN(self), wide = 0;
  for (u64 n = 0; n < count; n++) {
    V s = ELEMENT(self, n);
    keys[n] = (__builtin_bswap64(UNTYPED(u32, CHARS(s))) & ~(~0ul >> 8 * i64_min(LEN(s), 4))) | word_for(s), wide |= IS_WIDE(s);
  }
  std::sort(keys, keys + count, [wide](u64 x, u64 y) { return !wide && (x ^ y) >> 32 ? x < y : str_compare(R_P(address_for(x)), R_P(address_for(y))) < 0; });
  note_stores(DATA(self), 8 * count);
  for (u64 n = 0; n < count; n++) ELEMENT(self, n) = address_for(keys[n]);
  return self;
}
SHORTCUT(array_at) {
  NEED(is_usual(self) && V_is_number(a));
  i64 n = num_clamp(V_f64(a));
  return (u64)(n += n < 0 ? LEN(self) : 0) < LEN(self) ? element_or_undefined(self, n) : 0;
}
MAKER(array_new) {
  u64 length = V_i64(a);
  NEED((state.call == 1 || state.call == (f << TARGET_SHIFT | 1)) && length <= 1024 && i64_V(length) == a && !state.list_flags);
  V list = length <= 4 ? new_list<home>(4) : new_list<home>(length);
#pragma clang loop unroll(disable) vectorize(disable)
  for (u64 n = 0; n < length; n++) ELEMENT(list, n) = HOLE;
  return LEN(list) = length, list;
}
// The frame of the library's version has slots that it seldom writes, and what they point at would grow old.
[[clang::preserve_most]] OUTLINE void scrub_for_library(void) { scrub_stack(); }
MAKER(filled) {
  u64 length = V_i64(a);
  if (UNLIKELY(length > 4096)) scrub_for_library();
  NEED(length <= 1024 && i64_V(length) == a && !state.list_flags);
  V list = new_list<home>(i64_max(length, 4));
  for (u64 n = 0; n < length; n++) ELEMENT(list, n) = b;
  return LEN(list) = length, list;
}
MAKER(take_rest) {
  NEED(is_usual(a));
  u64 from = i64_min(V_i64(b), LEN(a)), length = LEN(a) - from;
  NEED_ROOM(list_fits(length));
  V list = new_list<home>(i64_max(length, 4));
  for (u64 n = 0; n < length; n++) ELEMENT(list, n) = element_or_undefined(a, from + n);
  return keep(a), LEN(list) = length, list;
}
MAKER(array_slice) {
  NEED((has_usual_protocol(self) || (is_tagged(self, ARGUMENTS_TAG, ARGUMENTS_TAG) && !list_flags(V_P(self)))) && is_position(a) && is_position(b));
  i64 from = relative(a, LEN(self), 0), count = i64_max(relative(b, LEN(self), LEN(self)) - from, 0);
  NEED_ROOM(list_fits(count));
  V out = list_of<home>(count, DATA(self) + 8 * from);
  return keep(self), out;
}
// Only adds two, and moves few.
MAKER(array_splice) {
  NEED(state.call - 1 < 1024 && is_plain_list(self) && V_is_number(a) && is_position(b));
  u64 from = relative(a, LEN(self), 0), count = state.call == 1 ? LEN(self) - from : clamped(b, LEN(self) - from, 0), rest = LEN(self) - from - count;
  u64 added = i64_max(state.call - 2, 0), moved = added == count ? 0 : rest;
  // Near the front of a long array, the prelude moves that instead.
  NEED((moved <= (from ? 2048 : 128) || 64 * from >= LEN(self)) && count <= 1024 && LEN(self) < MAX_LENGTH / 2);
  const V* given = state.arguments;
  if (added) release_region(), array_reserve(V_P(self), from + added + rest, 8);
  V out = added ? new_list(count) : new_list<home>(count);
  P at = DATA(self) + 8 * from, vacated = at + 8 * (added + rest);
  store_all(DATA(out), at, LEN(out) = count);
  // Moving the front makes a long array creep through room that it has never touched.
  if (added < count && moved > 128 + 2 * from && LEN(self) < 1 << 14 && EXTRA(self) & OWNS_DATA) {
    u64 gap = count - added;
    note_stores(memmove(DATA(self) + 8 * gap, DATA(self), 8 * from), 8 * from), vacated = DATA(self);
    set_data(V_P(self), DATA(self) + 8 * gap), EXTRA(self) = (EXTRA(self) - (gap << 2)) | SHIFTED, at += 8 * gap, moved = 0;
  }
  if (moved) memmove(at + 8 * added, at + 8 * count, 8 * moved);
  // As in "array_pop".
  if (count == added + 1) UNTYPED(V, vacated) = 0;
  else if (count > added) memset(vacated, 0, 8 * (count - added));
  if (added > 2) copy_bytes(at, (P)(given + 2), 8 * added);
  else if (added) UNTYPED(V, at + 8 * (added - 1)) = d, UNTYPED(V, at) = c;
  return note_stores(at, 8 * (added + moved)), LEN(self) = from + added + rest, out;
}
SHORTCUT(array_fill) {
  NEED(is_changeable(self) && is_position(b) && is_position(c));
  i64 from = relative(b, LEN(self), 0), count = i64_max(relative(c, LEN(self), LEN(self)) - from, 0);
  P at = DATA(self) + 8 * from;
  for (i64 n = 0; n < count; n++) UNTYPED(V, at + 8 * n) = a;
  if (V_is_ref(a)) note_stores(at, 8 * count);
  return self;
}
MAKER(array_flat) {
  NEED(is_usual(self) && (!a || a == f64_V(1)));
  u64 count = 0;
  for (u32 n = 0; n < LEN(self); n++) {
    V item = ELEMENT(self, n);
    NEED(!is_tagged(item, OBJECT_TAG, BYTES_TAG) || is_regular(item) || is_record(item));
    count += is_regular(item) ? LEN(item) : 1;
  }
  NEED(count < MAX_LENGTH / 8);
  NEED_ROOM(list_fits(count));
  V out = new_list<home>(count);
  for (u32 n = 0; n < LEN(self); n++)
    for (V item = ELEMENT(self, n), nests = is_regular(item), at = 0; at < (nests ? LEN(item) : 1); at++)
      if (V value = nests ? ELEMENT(item, at) : item; value != HOLE) ELEMENT(out, LEN(out)++) = value;
  return out;
}
// Each item of its length may be a rope.
template<B wants_index> OUTLINE V array_search_long_text(SIX) {
  for (u32 n = 0; n < LEN(self); n++) {
    V item = ELEMENT(self, n);
    if (!is_text(item) || LEN(item) != LEN(a)) continue;
    if (str_equals(V_P(a), V_P(item))) return wants_index ? f64_V(n) : 3;
    collect_between_items();
  }
  return wants_index ? f64_V(-1) : 2;
}
template<B wants_index> OUTLINE V array_search_any(SIX) {
  NEED(is_regular(self) && !b);
  if (!a && !wants_index) {
    for (u32 n = 0; n < LEN(self); n++) if (!element_or_undefined(self, n)) return 3;
    return 2;
  }
  B is_unique = a < 16 || is_tagged(a, OBJECT_TAG, SYMBOL_TAG) || f64_truthy(V_f64(a));
  if (UNLIKELY(is_unique && LEN(self) > 24)) {
    i64 at = dyn_find(V_P(self), a, 0, 1);
    return wants_index ? f64_V(at) : boolean(at >= 0);
  }
  if (!is_unique && is_text(a) && UNLIKELY(LEN(a) > MAX_COPIED)) TAIL array_search_long_text<wants_index>(f, self, a, b, c, d);
  for (u32 n = 0; n < LEN(self); n++)
    if (V item = ELEMENT(self, n); is_unique ? item == a : wants_index ? part_seq(a, item) : same_value_zero(a, item)) return wants_index ? f64_V(n) : 3;
  return wants_index ? f64_V(-1) : 2;
}
// Latin-1 that takes one chunk.
INLINE B is_word(V v) { return is_text(v) && LEN(v) - 1 < sizeof(Chunk) && !IS_WIDE(v); }
// They have the same length.
INLINE B is_same_word(V a, V b) { return !hits_of((Chunk)(CHUNK(DATA(a)) != CHUNK(DATA(b))) & first_bytes(LEN(b))); }
template<B wants_index> OUTLINE V array_search_word(SIX) {
  if (UNLIKELY(!is_word(a))) TAIL array_search_any<wants_index>(f, self, a, b, c, d);
#pragma nounroll
  for (u32 n = 0; n < LEN(self); n++)
    if (V item = ELEMENT(self, n); is_text(item) && LEN(item) == LEN(a)) {
      if (UNLIKELY(IS_WIDE(item))) TAIL array_search_any<wants_index>(f, self, a, b, c, d);
      if (is_same_word(item, a)) return wants_index ? f64_V(n) : 3;
    }
  return wants_index ? f64_V(-1) : 2;
}
// A string is mostly one of the image, among others of the image.
template<B wants_index> static V array_search(SIX) {
  if (UNLIKELY(!is_plain_list(self) || !V_is_ref(a) || b || LEN(self) > 64)) TAIL array_search_any<wants_index>(f, self, a, b, c, d);
#pragma nounroll
  for (u32 n = 0; n < LEN(self); n++) {
    V item = ELEMENT(self, n);
    if (item == a) return wants_index ? f64_V(n) : 3;
    if (std::max(item, a) >= HEAP && (SHORT_TAG(a) != STRING_TAG || (V_is_ref(item) && LEN(item) == LEN(a)))) TAIL array_search_word<wants_index>(f, self, a, b, c, d);
  }
  return wants_index ? f64_V(-1) : 2;
}
constexpr auto part_array_includes = array_search<false>, part_array_index_of = array_search<true>;
// Unless an element is an object, the same for a list of their texts.
template<auto join> OUTLINE V join_converted(SIX) {
  NEED(LEN(self) <= 64);
  for (u32 n = 0; n < LEN(self); n++) NEED(is_simple(ELEMENT(self, n)));
  V texts = new_list(LEN(self));
  for (u32 n = 0; n < LEN(self); n++) part_push(texts, P_V(element_or_undefined(self, n) < 2 ? EMPTY : to_string(ELEMENT(self, n))));
  TAIL join(f, texts, a, b, c, d);
}
MAKER(array_join) {
  if (UNLIKELY(!a)) a = P_V(str_unit(','));
  NEED(is_regular(self) && is_text(a));
  if (!LEN(self)) return P_V(EMPTY);
  u64 length = (u64)LEN(a) * (LEN(self) - 1), at = 0;
  u32 wide = IS_WIDE(a);
  for (u32 n = 0; n < LEN(self); length += LEN(ELEMENT(self, n)), wide |= IS_WIDE(ELEMENT(self, n)), n++)
    if (UNLIKELY(!is_text(ELEMENT(self, n)))) TAIL join_converted<make_array_join<IN_HEAP, IN_HEAP>>(f, self, a, b, c, d);
  if (LEN(self) == 1 || !length) return ELEMENT(self, 0);
  if (!wide && LEN(a) <= 16 && length < std::min(MAX_SMALL - 64ul, 128ul * LEN(self))) {
    P out = roomy_text<home>(length), to = out + 16;
#pragma nounroll
    for (u32 n = 0; n < LEN(self); n++, to += LEN(a)) copy_chunks(to, CHARS(ELEMENT(self, n)), LEN(ELEMENT(self, n))), CHUNK(to += LEN(ELEMENT(self, n))) = CHUNK(DATA(a));
    return P_V(out);
  }
  NEED(str_fits(length, wide));
  P out = new_text<home>(length, wide);
  for (u32 n = 0; n < LEN(self); at += LEN(ELEMENT(self, n)), n++) {
    if (n) str_copy(out, at, V_P(a)), at += LEN(a);
    str_copy(out, at, V_P(ELEMENT(self, n)));
  }
  return P_V(out);
}
// Does all of a loop that copies.ts found, or nothing.
static V part_copy_elements(V first, V end, V to, V to_offset, V from, V from_offset) {
  if (!is_tagged(to, I8_TAG, F64_TAG) || !is_tagged(from, I8_TAG, F64_TAG) || SHORT_TAG(to) != SHORT_TAG(from)) return boolean(false);
  for (V n : { first, end, to_offset, from_offset })
    if (!V_is_number(n) || !(V_f64(n) >= 0 && V_f64(n) <= UINT32_MAX) || i64_V(V_i64(n)) != n) return boolean(false);
  i64 start = V_i64(first), count = V_i64(end) - start, a = start + V_i64(to_offset), b = start + V_i64(from_offset);
  if (count <= 0 || a + count > LEN(to) || b + count > LEN(from)) return boolean(false);
  i64 size = "\1\1\1\2\2\4\4\4\10"[SHORT_TAG(to) - I8_TAG];
  P target = BYTES_OF(to) + a * size, source = BYTES_OF(from) + b * size;
  // There, the loop reads what it has written.
  if (target > source && target < source + count * size) return boolean(false);
  memmove(target, source, count * size);
  // Reading a NaN drops its payload.
  auto purify_all = [=]<typename T>(T) { for (P at = target; at < target + count * size; at += sizeof(T)) if (UNLIKELY(isnan(UNTYPED(T, at)))) UNTYPED(T, at) = purify(UNTYPED(T, at)); };
  if (SHORT_TAG(to) >= F32_TAG) size == 4 ? purify_all(0.f) : purify_all(0.);
  return boolean(true);
}
SHORTCUT(typed_fill) {
  NEED(is_tagged(self, I8_TAG, F64_TAG) && LEN(self) && V_is_number(a) && is_position(b) && is_position(c));
  i64 from = relative(b, LEN(self), 0), size = "\1\1\1\2\2\4\4\4\10"[SHORT_TAG(self) - I8_TAG], total = (relative(c, LEN(self), LEN(self)) - from) * size;
  if (total > 0) typed_set(V_P(self), from, V_f64(a));
  for (i64 done = size; done < total; done *= 2) copy_bytes(BYTES_OF(self) + from * size + done, BYTES_OF(self) + from * size, i64_min(done, total - done));
  return self;
}
// One that is detached is empty.
INLINE B has_bytes(V v) { return is_tagged(v, BUFFER_TAG, BUFFER_TAG) && LEN(v); }
template<B is_backward, B wants_index> static V search_buffer(SIX) {
  NEED(has_bytes(self) && (!b || (V_is_number(b) && V_f64(b) >= 0)) && !c && !d);
  NEED(V_is_number(a) || has_bytes(a) || (is_text(a) && LEN(a) - 1 < MAX_COPIED && !IS_WIDE(a) && is_ascii(DATA(a), LEN(a))));
  P part = V_is_number(a) ? str_unit((u8)to_int32(V_f64(a))) : V_P(a);
  i64 at = find_in_bytes(V_P(self), start_of_bytes(part), LEN(part), clamped(b, LEN(self), is_backward * LEN(self)), is_backward);
  return wants_index ? i64_V(at) : boolean(at >= 0);
}
constexpr auto part_buffer_index_of = search_buffer<false, true>, part_buffer_last_index_of = search_buffer<true, true>, part_buffer_includes = search_buffer<false, false>;
SHORTCUT(buffer_text) {
  B is_utf8 = !a || a == parts.utf8_text || a == parts.utf_8_text;
  NEED((is_utf8 || a == parts.latin1_text || a == parts.hex_text) && has_bytes(self) && (!b || V_f64(b) >= 0) && (!c || V_f64(c) >= 0) && LEN(self) < MAX_LENGTH);
  i64 from = clamped(b, LEN(self), 0), to = clamped(c, LEN(self), LEN(self));
  NEED(to - from <= (i64)MAX_SMALL);
  P text = a == parts.hex_text ? bytes_digits(V_P(self), from, to, R_P(parts.hex_digits), false) : bytes_text(V_P(self), from, to, is_utf8);
  return keep(self), P_V(text);
}
enum Walk { EACH, SOME, EVERY, FIND, FIND_INDEX, FIND_LAST, FIND_LAST_INDEX, MAP, FILTER, FLAT_MAP };
// Appends what a callback of flatMap has returned.
ONLY_COUNTED(flatten, V out, V result) {
  if ((dyn_state(result) | state.list_flags) & (EXOTIC | IRREGULAR)) result = call<1>(parts.flattened, 0, result);
  if (*throwing) return 0;
  if (!is_tagged(result, ARRAY_TAG, ARRAY_TAG)) return pushes(out, result) ? 0 : too_long();
  for (u32 n = 0; n < LEN(result); n++) if (ELEMENT(result, n) != HOLE && !pushes(out, ELEMENT(result, n))) return too_long();
  return keep(result), 0;
}
template<Walk walk, Home home = IN_HEAP> static V array_walk(SIX) {
  NEED((walk >= MAP ? has_usual_protocol(self) : is_regular(self)) && can_call(a));
  u32 length = LEN(self);
  NEED_ROOM(walk != MAP || list_fits(length));
  V out = walk >= MAP ? new_list<home>(walk == MAP ? length : i64_min(length, home == IN_HEAP ? 4 : 32)) : 0;
  for (u32 step = 0; step < length; step++) {
    u32 n = walk == FIND_LAST || walk == FIND_LAST_INDEX ? length - 1 - step : step;
    V item = n < LEN(self) ? +ELEMENT(self, n) : HOLE;
    if (UNLIKELY(item == HOLE && !is_regular(self))) {
      if ((walk >= FIND && walk < MAP) || dyn_has(self, f64_V(n), false)) item = dyn_get(self, f64_V(n));
      PROPAGATE;
    }
    if (UNLIKELY(item == HOLE)) {
      if (walk == MAP) part_push(out, HOLE);
      if (walk < FIND || walk >= MAP) continue;
      item = 0;
    }
    V result = call_in_frame<walk == FLAT_MAP ? 0 : 1 + walk, 3>(a, b, item, f64_V(n), self);
    if (walk == FLAT_MAP && !*throwing) flatten_counted(out, result);
    PROPAGATE;
    if (walk == FLAT_MAP) continue;
    if (walk == MAP) part_push(out, result);
    else if (walk == EACH || is_true(result) == (walk == EVERY)) continue;
    else if (walk == FILTER) { NEED_ROOM(pushes(out, item)); }
    else return walk <= EVERY ? boolean(walk == SOME) : walk == FIND || walk == FIND_LAST ? item : f64_V(n);
  }
  return walk == SOME || walk == EVERY ? boolean(walk == EVERY) : walk == FIND_INDEX || walk == FIND_LAST_INDEX ? f64_V(-1) : out;
}
constexpr auto part_for_each = array_walk<EACH>, part_some = array_walk<SOME>, part_every = array_walk<EVERY>, part_find = array_walk<FIND>, part_find_index = array_walk<FIND_INDEX>,
  part_find_last = array_walk<FIND_LAST>, part_find_last_index = array_walk<FIND_LAST_INDEX>, part_map = array_walk<MAP>, part_filter = array_walk<FILTER>, part_flat_map = array_walk<FLAT_MAP>;
constexpr auto part_owned_map = array_walk<MAP, IN_REGION>, part_owned_filter = array_walk<FILTER, IN_REGION>, part_owned_flat_map = array_walk<FLAT_MAP, IN_REGION>;
template<B from_right> static V reduce_array(SIX) {
  NEED(is_regular(self) && can_call(a) && (state.call == 2 || (state.call == 1 && LEN(self) && ELEMENT(self, from_right ? LEN(self) - 1 : 0) != HOLE)));
  if (state.call == 1) b = ELEMENT(self, from_right ? LEN(self) - 1 : 0);
  for (u32 passed = state.call == 1, length = LEN(self); passed < length; passed++) {
    u32 n = from_right ? length - 1 - passed : passed;
    V item = n < LEN(self) ? +ELEMENT(self, n) : HOLE;
    if (UNLIKELY(item == HOLE && !is_regular(self))) {
      if (dyn_has(self, f64_V(n), false)) item = dyn_get(self, f64_V(n));
      PROPAGATE;
    }
    if (item != HOLE) b = call_in_frame<from_right ? +REDUCE_RIGHT_FRAME : REDUCE_FRAME, 4>(a, 0, b, item, f64_V(n), self);
    PROPAGATE;
  }
  return b;
}
constexpr auto part_reduce = reduce_array<false>, part_reduce_right = reduce_array<true>;

// Objects

// Whether the order of its properties is that of their listing, and none has any attribute in "refused".
INLINE B is_in_order(V o, u32 refused) {
  if (!is_record(o)) return false;
  Shape* s = SHAPE(BODY(o));
  u32 found = known_summary(s);
  if (refused && UNLIKELY(fact_rows)) note_detours(s, s->count);
  return !(found & (refused | WATCHED));
}
INLINE B is_listed(Property p) { return !(p.flags & UNLISTED) && is_text(p.key); }
// For a record that has indices, which come first.
OUTLINE V list_with_indices(V o, B keys, B values) {
  release_region();
  Shape* s = SHAPE(BODY(o));
  V out = new_list(s->count);
  u64 *order = (u64*)alloc(8 * s->count + 8), count = 0;
  for (u32 n = 0; n < s->count; n++)
    if (Property p = PROPERTIES(s)[n]; is_listed_name(p)) order[count++] = key_position(p.key) << 27 | n;
  count < 256 ? std::sort(order, order + count) : sort_many(order, count);
  for (u64 place : std::span(order, count)) {
    u32 n = place % (1 << 27);
    V name = keys ? key_value(PROPERTIES(s)[n].key) : 0, item = !values ? name : !keys ? +FIELD(o, n) : array_of(name, +FIELD(o, n));
    ELEMENT(out, LEN(out)++) = item;
  }
  return dealloc((P)order), keep(o), out;
}
template<B keys, B values> OUTLINE V list_unordered(SIX) {
  NEED(is_record(a) && (!values || !is_packed(V_P(a))));
  u32 live = 0;
  for (Property p : std::span(PROPERTIES(SHAPE(BODY(a))), SHAPE(BODY(a))->count)) {
    NEED(!values || !(p.flags & ACCESSOR));
    live += !!p.key;
  }
  // The prelude squeezes out what has been deleted.
  NEED(SHAPE(BODY(a))->count <= 4 * live + 64);
  return list_with_indices(a, keys, values);
}
// The keys of a short plain array. The prelude is as quick for a long one.
template<Home home> OUTLINE V list_positions(SIX) {
  NEED(is_plain_list(a) && LEN(a) <= 64);
  V out = new_list<home>(LEN(a) - std::count((V*)DATA(a), (V*)DATA(a) + LEN(a), HOLE));
  for (u32 n = 0; n < LEN(a); n++) if (ELEMENT(a, n) != HOLE) part_push(out, numeral(i64_V(n)));
  return out;
}
template<B keys, B values, Home home, Home inner> static V list_properties(SIX) {
  if (!values && UNLIKELY(is_tagged(a, ARRAY_TAG, ARRAY_TAG))) TAIL list_positions<home>(f, self, a, b, c, d);
  if (V_is_ref(a)) a = values ? unpacked(a) : with_same_keys(a);
  if (UNLIKELY(!is_in_order(a, values ? ACCESSOR : 0))) TAIL list_unordered<keys, values>(f, self, a, b, c, d);
  Shape* s = SHAPE(BODY(a));
  V out = new_list<home>(s->count);
  B are_all_listed = s->flags & UNIQUE ? s->has_plain_names : !(s->uses & (UNLISTED | HAS_GAPS));
  if (!keys && are_all_listed) return store_all(DATA(out), R_P(BODY(a)->slots), LEN(out) = s->count), keep(a), out;
  if (!values && are_all_listed) {
    V* to = (V*)DATA(out);
#pragma clang loop vectorize(disable) unroll(disable)
    for (Property p : std::span(PROPERTIES(s), LEN(out) = s->count)) UNTYPED(V, to++) = p.key;
    if (UNLIKELY(s->flags & UNIQUE)) note_stores(DATA(out), 8 * LEN(out));
    return keep(a), out;
  }
  for (u32 n = 0; n < s->count; n++)
    if (Property p = PROPERTIES(s)[n]; are_all_listed || is_listed(p)) {
      V item = !values ? +p.key : !keys ? FIELD(a, n) : (inner == IN_HEAP ? array_of<V, V> : owned_array_of<V, V>)((V)p.key, (V)FIELD(a, n));
      ELEMENT(out, LEN(out)++) = item;
    }
  return keep(a), out;
}
WITH_HOMES(keys, list_properties, true, false) WITH_HOMES(values, list_properties, false, true) WITH_HOMES(entries, list_properties, true, true)
// Object.keys, for code that only reads the list.
static struct { R shape, list; } lent_keys[256];
SHORTCUT(lend_keys) {
  if (UNLIKELY(!is_tagged(a, OBJECT_TAG, OBJECT_TAG))) [[clang::noinline]] TAIL part_keys(f, self, a, b, c, d);
  a = with_same_keys(a);
  auto& known = lent_keys[BODY(a)->shape * SHAPE_FACTOR >> 24];
  if (LIKELY(known.shape == BODY(a)->shape)) return known.list;
  if (is_prebuilding || SHAPE(BODY(a))->flags & UNIQUE || !is_in_order(a, 0)) [[clang::noinline]] TAIL part_keys(f, self, a, b, c, d);
  V list = part_keys(f, self, a, b, c, d);
  return known = { BODY(a)->shape, list }, list;
}
#include "for_in.h"
INLINE V list_names(SIX) {
  if (b == 3 && UNLIKELY(is_plain_list(a)) && !dyn_inherits_keys(V_P(a))) TAIL list_positions<IN_HEAP>(f, self, a, b, c, d);
  NEED(b == 3 && is_record(with_same_keys(a)));
  if (UNLIKELY(dyn_inherits_keys(V_P(a)))) TAIL names_with_inherited(f, self, a, b, c, d);
  TAIL part_lend_keys(f, self, a, b, c, d);
}
OUTLINE V list_many_names(SIX) {
  if (V names = b == 3 ? positions_and_names(V_P(a)) : 0) return names;
  TAIL list_names(f, self, a, b, c, d);
}
SHORTCUT(names_of) {
  B is_long = is_tagged(a, OBJECT_TAG, OBJECT_TAG) ? !is_packed(V_P(a)) && SHAPE(BODY(a))->count > MAX_LISTED_POSITIONS
    : (is_tagged(a, ARRAY_TAG, ARRAY_TAG) || is_tagged(a, I8_TAG, BUFFER_TAG)) && LEN(a) > MAX_LISTED_POSITIONS;
  if (UNLIKELY(is_long)) TAIL list_many_names(f, self, a, b, c, d);
  TAIL list_names(f, self, a, b, c, d);
}
// The search may make an index, and a pointer to the shape does not keep its object.
INLINE B has_key(V o, Key key) {
  i64 n = shape_find(SHAPE(BODY(o)), key);
  return keep(o), n >= 0;
}
// Of any kind, but no proxy, handle or built-in.
INLINE B is_ordinary(V o) { return is_tagged(o, OBJECT_TAG, ARGUMENTS_TAG) && !(shape_of(V_P(o))->flags & (EXOTIC | BUILTIN)); }
// Whether a loop over the keys of a record has come to that one.
INLINE B is_next_key(V o, V name) { return V_is_ref(name) && is_record(o) && !is_packed(V_P(o)) && next_listed(PROPERTIES(SHAPE(BODY(o))), SHAPE(BODY(o))->count, name) >= 0; }
// A pattern has a `lastIndex` and an error a `stack`, although their shapes may not.
INLINE B may_be_unseen(V key) { return key == parts.last_index_key || key == REALM->stack_key; }
// The usual test for a plain object asks it for "isPrototypeOf".
template<B is_method> OUTLINE V search_object_prototype(SIX) {
  V name = is_method ? a : b;
  NEED(name < HEAP && is_text(name) && has_key(object_prototype, name));
  return 3;
}
PROCESS_VARIABLES
// Whether a shared shape has an atom, in the lowest bit.
static u64 owned_atoms[256];
KEPT_VARIABLES
INLINE u64 own_question(R shape, Key key) { return shape.word | (u64)key.word << 32; }
INLINE u64& own_answer(u64 question) { return owned_atoms[question * ((u64)SHAPE_FACTOR << 32 | 0x7f4a7c15) >> 56]; }
INLINE B has_atom(V o, Key key) {
  if (SHAPE(BODY(o))->flags & UNIQUE) return has_key(o, key);
  u64 question = own_question(BODY(o)->shape, key), &answer = own_answer(question);
  if (UNLIKELY(answer - question > 1)) answer = question + (shape_search(SHAPE(BODY(o)), key) >= 0);
  return answer & 1;
}
template<B is_method> OUTLINE V search_own(SIX) {
  V o = with_same_keys(is_method ? self : a), name = is_method ? a : b;
  if (UNLIKELY(o == object_prototype)) TAIL search_object_prototype<is_method>(f, self, a, b, c, d);
  NEED(is_text(name) || V_is_number(name) || is_tagged(name, SYMBOL_TAG, SYMBOL_TAG));
  if (u64 n = V_i64(name); V_is_number(name) && is_tagged(o, ARRAY_TAG, ARRAY_TAG) && n < LEN(o) && i64_V(n) == name && ELEMENT(o, n) != HOLE) return 3;
  if (is_text(o) && is_plain_name(name)) return boolean(name == parts.length_key);
  NEED(is_ordinary(o));
  Key key = key_of(name);
  B is_found = SHORT_TAG(o) >= ARRAY_TAG ? own_flags(V_P(o), key) >= 0 : is_atom(key) && !may_be_unseen(key) ? has_atom(o, key) : has_key(o, key);
  NEED(is_found || !may_be_unseen(key));
  // A long search that comes again and again is worth a memo.
  if (static u8 turn; SHORT_TAG(o) == OBJECT_TAG && is_atom(key) && !SHAPE(BODY(o))->flags && SHAPE(BODY(o))->count > MAX_UNINDEXED_KEYS && !++turn) remember_if_suited(is_method ? self : a, key);
  return keep(o), boolean(is_found);
}
template<B is_method> OUTLINE V search_own_text(SIX) {
  V o = is_method ? self : a, name = is_method ? a : b;
  if (guess_text_key(SHAPE(BODY(o)), name) >= 0 || find_heap_key(SHAPE(BODY(o)), V_P(name)) >= 0) return keep(o), 3;
  Key key = key_of(name);
  NEED(!may_be_unseen(key));
  return boolean(is_atom(key) ? has_atom(o, key) : key & 1 && has_key(o, key));
}
template<B is_method> OUTLINE V search_own_in_dictionary(SIX) {
  V o = is_method ? self : a, name = is_method ? a : b;
  if (SHORT_TAG(name) != SYMBOL_TAG && UNLIKELY(!is_plain_name(name) || may_be_unseen(name))) TAIL search_own<is_method>(f, self, a, b, c, d);
  Shape* s = SHAPE(BODY(o));
  i64 n = s->count <= MAX_UNINDEXED_KEYS ? search_by_address(s, name) : search_indexed(s, name, long_key_hash(name), [=](Key other) { return other == name; });
  return keep(o), boolean(n >= 0);
}
template<B is_method> static V has_own(SIX) {
  V o = is_method ? self : a, name = is_method ? a : b;
  if (LIKELY(is_tagged(o, OBJECT_TAG, FUNCTION_TAG))) {
    if (name - IMAGE < CODE - IMAGE) {
      u64 question = own_question(BODY(o)->shape, name), answer = own_answer(question) - question;
      if (LIKELY(answer <= 1)) return 2 + answer;
      if (is_next_key(o, name)) return 3;
      // Mostly the program reads it too.
      if (Memo* m = first_memo(READS, LAYOUT(BODY(o)), name); is_for(m, LAYOUT(BODY(o)), name) && !(SHAPE(BODY(o))->flags & (EXOTIC | BUILTIN)) && !may_be_unseen(name)) return boolean(is_own(m));
      if ((SHAPE(BODY(o))->flags & (UNIQUE | EXOTIC | BUILTIN)) == UNIQUE) TAIL search_own_in_dictionary<is_method>(f, self, a, b, c, d);
    } else if (is_next_key(o, name)) return 3;
    else if (is_text(name) && !(SHAPE(BODY(o))->flags & (EXOTIC | BUILTIN))) TAIL search_own_text<is_method>(f, self, a, b, c, d);
  }
  TAIL search_own<is_method>(f, self, a, b, c, d);
}
constexpr auto part_has_own = has_own<false>, part_has_own_property = has_own<true>;
SHORTCUT(prepare_private) { NEED(is_tagged(a, OBJECT_TAG, OBJECT_TAG) && b == boolean(false)); return 0; }
// The prelude describes the exports of a namespace that the loader has marked. See src/namespaces.ts.
INLINE B may_be_export(V o, i64 flags) {
  if (LIKELY((flags & (UNLISTED | PERMANENT)) != PERMANENT)) return false;
  // A shared shape has no index.
  Shape* s = shape_of(V_P(o));
  return (s->flags & UNIQUE || known_summary(s) & WITH_SLOT) && shape_search(s, parts.export_rules_key) >= 0;
}
SHORTCUT(lookup_getter) {
  NEED(is_plain_name(a) && !may_be_unseen(a));
  for (V o = self; is_record(o) && !is_packed(V_P(o)); o = BODY(o)->proto)
    if (i64 n = shape_find(SHAPE(BODY(o)), a); n >= 0) {
      u32 flags = PROPERTIES(SHAPE(BODY(o)))[n].flags;
      if (!(flags & ACCESSOR)) return 0;
      NEED(!may_be_export(o, flags));
      return ELEMENT(FIELD(o, n), 0);
    }
  SLOWLY;
}
// Other built-ins may stand for objects of the engine's. See "isInstance" in runtime/open/objects.js.
SHORTCUT(has_instance) {
  V wanted = is_tagged(self, FUNCTION_TAG, FUNCTION_TAG) && !is_bound(V_P(self)) && DIRECT(self) != part_call_counted ? recall(BODY(self), REALM->prototype_key) : 0;
  NEED(is_tagged(wanted, OBJECT_TAG, OBJECT_TAG));
  if (!is_tagged(a, OBJECT_TAG, BYTES_TAG)) return boolean(false);
  for (V o = a; o && o != object_prototype;) {
    NEED(is_record(o) || o == parts.emitter_prototype || (is_tagged(o, OBJECT_TAG, OBJECT_TAG) && !(dyn_state(o) & EXOTIC) && has_key(o, parts.twin_key)));
    if ((o = body_of(V_P(o))->proto) == wanted) return boolean(true);
  }
  return boolean(false);
}
SHORTCUT(has_private) { NEED(is_record(a) && b < HEAP); return boolean(has_atom(a, b)); }
OUTLINE V search_listed(SIX) {
  V o = with_same_keys(a);
  auto is_there = [&](Key key) { return has_key(o, key) || inherits_listed(a, key); };
  NEED(is_record(o) ? is_text(b) && (is_next_inherited(a, b) || is_there(own_key(b))) : is_regular(a) && element_named(a, b) != HOLE);
  return 3;
}
SHORTCUT(is_still_listed) {
  if (LIKELY(is_next_key(a, b))) return 3;
  TAIL search_listed(f, self, a, b, c, d);
}
SHORTCUT(object_create) { NEED(!b && (a == 1 || is_tagged(a, OBJECT_TAG, OBJECT_TAG))); return P_V(dyn_create(a)); }
static B assign_at_once(V to, V from);
// It takes one source at a time, and may leave the others to the prelude.
SHORTCUT(assign) {
  V keys = with_same_keys(b), count = state.call;
  NEED(count - 1 < 4 && is_record(with_same_keys(a)));
  if (count == 1) return a;
  if (!V_is_ref(b) || assign_at_once(a, b)) {
    if (count == 2) return a;
    state.call = count - 1;
    TAIL part_assign(f, self, a, c, d, 0);
  }
  NEED(is_record(keys) && is_in_order(keys, is_packed(V_P(b)) ? 0 : ACCESSOR) && !(SHAPE(BODY(keys))->flags & UNIQUE));
  Shape* s = SHAPE(BODY(keys));
  // Symbols have a second round.
  for (u32 step = 0, steps = s->uses & WITH_SYMBOL ? 2 * s->count : s->count; step < steps && !*throwing; step++) {
    u32 n = step < s->count ? step : step - s->count;
    Key key = PROPERTIES(s)[n].key;
    if (s->uses & (UNLISTED | HAS_GAPS) && (is_hidden(key) || is_text(key) != (n == step) || (shape_of(V_P(b)) == s && PROPERTIES(s)[n].flags & UNLISTED))) continue;
    // A setter may have changed the source.
    if (shape_of(V_P(b)) != s && own_flags(V_P(b), key) & UNLISTED) continue;
    const Field* f = field_of(V_P(b), key);
    if (V value = f ? list_field(V_P(b), f) : SHAPE(BODY(b)) == s && !is_packed(V_P(b)) ? FIELD(b, n) : get_named(b, key, 0); !*throwing) set_quickly(a, key, value, false, 0);
  }
  PROPAGATE;
  state.call = count - 1;
  TAIL part_assign(f, self, a, c, d, 0);
}
// Of a plain object that is being made. Takes the value.
static void put_member(V o, V name, V value) {
  Key key = key_of(name);
  i64 old = shape_find(SHAPE(BODY(o)), key);
  old < 0 ? add_property(BODY(o), key, value, 0) : replace_at(R_P(BODY(o)->slots) + 8 * old, value);
}
static u32 keys_of_object_prototype;
// Of a key that is new, with attributes that need not be booleans.
OUTLINE V define_loosely(SIX) {
  NEED(is_tagged(a, OBJECT_TAG, FUNCTION_TAG) && !dyn_state(a) && is_record(c));
  NEED(!BODY(c)->proto || (BODY(c)->proto == object_prototype && shape_of(R_P(object_prototype))->count == keys_of_object_prototype));
  NEED(b < HEAP && b != parts.last_index_key && (is_text(b) ? *DATA(b) > '9' || *DATA(b) == '$' : is_tagged(b, SYMBOL_TAG, SYMBOL_TAG)) && shape_find(SHAPE(BODY(a)), b) < 0);
  V value = 0, get = 0, set = 0;
  u32 flags = UNLISTED | READ_ONLY | PERMANENT, is_data = false;
  for (u32 n = 0; n < SHAPE(BODY(c))->count; n++) {
    auto [key, attributes] = PROPERTIES(SHAPE(BODY(c)))[n];
    V x = FIELD(c, n);
    B is_accessor = key == parts.get_key || key == parts.set_key;
    NEED(!(attributes & ACCESSOR) && (!is_accessor || !x || is_callable(x)));
    is_data |= key == parts.value_key || key == parts.writable_key;
    if (is_accessor) (key == parts.get_key ? get : set) = x, flags = (flags & ~READ_ONLY) | ACCESSOR;
    else if (key == parts.value_key) value = x;
    else if (key && !is_hidden(key) && is_true(x)) flags &= ~(key == parts.writable_key ? READ_ONLY : key == parts.enumerable_key ? UNLISTED : key == parts.configurable_key ? PERMANENT : 0);
  }
  NEED(!is_data || !(flags & ACCESSOR));
  // See "complete_descriptor".
  NEED(b != REALM->stack_key || (!(flags & (READ_ONLY | PERMANENT)) && (value || flags & ACCESSOR)));
  return add_property(BODY(a), b, flags & ACCESSOR ? array_of(get, set) : value, flags), a;
}

// What copying the properties of one shape into another leads to, and where each goes. "except" has keys to leave out.
struct CopyPlan { R to, from, except, result; u8* positions; u8 before, after; B has_getters, appends; u8 refusals; };
// As "except", FIELDS takes private names too, and getters as they are.
constexpr u8 LEFT_OUT = 255, FIELDS = 1;
OUTLINE void plan_copy(CopyPlan* plan, R to, R from, R except) {
  Shape *result = (Shape*)R_P(to), *source = (Shape*)R_P(from);
  *plan = { to, from, except, 0, plan->positions, result->count };
  // The address of a unique shape may become that of a shared one, which then has no plan either.
  if (result->flags || source->flags & (UNIQUE | EXOTIC | BUILTIN)) return;
  if (!(plan->positions = (u8*)realloc(plan->positions, source->count + 1))) die("out of memory");
  Property added[MAX_SHARED_KEYS];
  u32 count = 0;
  B has_symbol = false;
  for (u32 n = 0; n < source->count; n++) {
    auto [key, flags] = PROPERTIES(source)[n];
    plan->positions[n] = LEFT_OUT;
    if (except != FIELDS && (flags & UNLISTED || is_hidden(key) || (except && shape_find((Shape*)R_P(except), key) >= 0))) continue;
    if (key & 1 || (flags & ACCESSOR && !is_text(key)) || may_have_unseen(result, key)) return;
    u32 kept = except == FIELDS ? flags : 0;
    i64 at = shape_find(result, key);
    if (at >= 0 ? PROPERTIES(result)[at].flags || is_hidden(key) || kept : result->count + count >= MAX_SHARED_KEYS) return;
    if (at < 0) at = result->count + count, added[count++] = { key, kept };
    plan->positions[n] = at;
    B is_getter = flags & ~kept & ACCESSOR;
    // A symbol is read after any name.
    if (is_getter && has_symbol) return;
    plan->has_getters |= is_getter, has_symbol |= !is_text(key);
  }
  // A large index is a string, but is read before any name.
  if (plan->has_getters && summary_of(source) & WATCHED) return;
  B is_same = to == REALM->empty_shape && !source->flags && !is_of_struct(source) && count == source->count && !memcmp(added, PROPERTIES(source), 8 * count);
  if (!(result = is_same ? source : transition(result, { added, count }))) return;
  plan->result = P_R((P)result);
  plan->after = result->count, plan->appends = !plan->has_getters && result->count == plan->before + source->count;
}
alignas(64) static CopyPlan copy_plans[1024];
INLINE CopyPlan* plan_of(R to, R from, R except) {
  u32 at = (to.word + 7 * from.word + except.word) * SHAPE_FACTOR >> 22;
  auto fits = [=](CopyPlan* plan) { return plan->to == to && plan->from == from && plan->except == except; };
  CopyPlan* plan = copy_plans + at;
  if (UNLIKELY(!fits(plan)) && (std::swap(*plan, copy_plans[at ^ 1]), !fits(plan))) plan_copy(plan, to, from, except);
  return plan;
}
INLINE void begin_copy(Body* b, R shape, u32 before, u32 after, u32 spare) {
  if (UNLIKELY(b->room >> 1 < after)) {
    P slots = alloc_slots(b, after + spare);
    copy_bytes(slots, R_P(b->slots), 8 * before);
    if (b->room & 1) dealloc(R_P(b->slots));
    set_slots(b, slots, after + spare);
  }
  set_shape(b, LIKELY(before || may_have_shape(b, (Shape*)R_P(shape))) ? shape : undeclared((Shape*)R_P(shape)));
}
INLINE void copy_values(V to, const CopyPlan* plan, P values) {
  u32 before = plan->before;
  if (LIKELY(plan->appends)) return store_all(R_P(BODY(to)->slots) + 8 * before, values, plan->after - before);
  for (u32 n = 0, count = ((Shape*)R_P(plan->from))->count; n < count; n++)
    if (u32 at = plan->positions[n]; at < before) set_field(to, at, UNTYPED(V, values + 8 * n));
    else if (at != LEFT_OUT) FIELD(to, at) = UNTYPED(V, values + 8 * n);
}
// The keys of "shape", for a literal or an instance.
COUNTED(define_all, V to, V shape, V count, V values, V spare) {
  Body* b = BODY(to);
  wakes_up(V_P(to));
  if (R filled = b->shape == REALM->empty_shape ? R(shape) : SHORT_TAG(to) == OBJECT_TAG ? filled_shape(SHAPE(b), shape) : R(0)) begin_copy(b, filled, 0, count, spare), store_all(R_P(b->slots), V_P(values), count);
  else if (CopyPlan* plan = SHORT_TAG(to) == OBJECT_TAG ? plan_of(b->shape, shape, FIELDS) : 0; LIKELY(plan && plan->result && (b->proto == object_prototype || plan->after <= b->room >> 1)))
    begin_copy(b, plan->result, plan->before, plan->after, spare), copy_values(to, plan, V_P(values));
  else for (u32 n = 0; n < count && !*throwing; n++) {
    auto [key, flags] = PROPERTIES((Shape*)shape)[n];
    V value = UNTYPED(V, values + 8 * n);
    flags ? dyn_member(V_P(to), key, ELEMENT(value, 0), 1, 0) : set_key(to, key, value, true, 0);
  }
  return wipe(count, values), 0;
}
// Mostly these are the first fields of an instance.
static V part_define_all(V to, V shape, V count, V values, V spare) {
  if (Body* b = BODY(to); LIKELY(SHORT_TAG(to) == OBJECT_TAG && !is_packed(V_P(to)) && is_of_struct(SHAPE(b)) && count - 1 < CARD / 8 && count <= b->room >> 1))
    if (const Struct& s = structs[SHAPE(b)->declared]; LIKELY(b->shape == s.root && s.fields == shape && s.filled && may_have_shape(b, (Shape*)R_P(s.filled)))) {
      P slots = R_P(b->slots);
      return set_shape(b, s.filled), with_all(count, values, count)(slots), note_store(slots), note_store(slots + 8 * count - 1), 0;
    }
  TAIL through<define_all_counted>(to, shape, count, values, spare);
}
PROCESS_VARIABLES
static Shape* recent_shapes_of_copies[16];
KEPT_VARIABLES
// The copies of a small dictionary earn a shape, as objects do that get the same names one by one.
static Shape* shape_for_copies(Shape* source) {
  u32 count = source->count;
  if (count - 1 >= MAX_LATE_KEYS) return 0;
  Property* p = PROPERTIES(source);
  Shape*& recent = recent_shapes_of_copies[(entry_hash(p[count - 1].key) + count) % std::size(recent_shapes_of_copies)];
  if (recent && recent->count == count && !memcmp(p, PROPERTIES(recent), 8 * count)) return recent;
  Shape* s = (Shape*)R_P(REALM->empty_shape);
  for (u32 n = 0; s && n < count; n++) s = transition(s, p[n].key, 0);
  // It takes the lasting keys, which have the same texts, so that the next copy only compares addresses.
  if (s && !is_prebuilding) memcpy(p, PROPERTIES(recent = s), 8 * count), note_stores(p, 8 * count);
  return s;
}
// Into an empty object, from one that has only plain names.
static void copy_dictionary(Body* to, const Body* from, u32 spare) {
  Shape* source = SHAPE(from);
  u32 count = source->count;
  if (Shape* shared = spare ? 0 : shape_for_copies(source))
    return begin_copy(to, P_R((P)shared), 0, count, 0), store_all(R_P(to->slots), R_P(from->slots), count);
  begin_copy(to, to->shape, 0, count, spare);
  Shape* s = make_unique(to);
  // Each capacity up to the next power of two has the same index.
  s->capacity = std::max(count + spare + 4, source->capacity <= 2 * count + 4 ? std::bit_floor<u32>(source->capacity) : 0);
  dealloc(R_P(std::exchange(s->properties, copy_properties(source, s->capacity)))), note_store(&s->properties), note_stores(PROPERTIES(s), 8 * count);
  // One of the build has other strides.
  if (u64 bytes = 4 * (shape_mask(s) + 1ul); source->index >= HEAP + program.heap_size && shape_mask(s) == shape_mask(source))
    s->index = P_R((P)memcpy(alloc(bytes), R_P(source->index), bytes)), note_store(&s->index);
  store_all(R_P(to->slots), R_P(from->slots), count);
  s->count = count, s->has_heap_keys = s->has_plain_names = true, s->ascends = false;
}
// From an object with a shape of its own or with keys on the heap, or process.env, to an empty one. False if that could run code.
OUTLINE B spread_dictionary(V to, V from, Shape* except, u32 spare, u32 most_shared = 0) {
  Body* b = BODY(to);
  B needs_own_shape = false;
  if (from == environment) from = FIELD(from, 0);
  if (b->shape != REALM->empty_shape || !is_record(from) || is_packed(V_P(from))) return false;
  squeeze_properties(BODY(from));
  std::span all(PROPERTIES(SHAPE(BODY(from))), SHAPE(BODY(from))->count);
  if (Shape* source = SHAPE(BODY(from)); source->flags & UNIQUE && source->has_heap_keys && !except && known_summary(source) == UNIQUE) return copy_dictionary(b, BODY(from), spare), keep(from), true;
  u32 flags = 0, count = spare;
  for (Property p : all) if (flags |= p.flags; p.key && !(p.flags & UNLISTED)) count++, needs_own_shape |= key_on_heap(p.key);
  if (flags & ACCESSOR) return false;
  begin_copy(b, b->shape, 0, count, 0);
  if (needs_own_shape && count > most_shared && SHAPE(BODY(from))->flags & UNIQUE) {
    Shape* s = make_unique(b);
    dealloc(R_P(std::exchange(s->properties, copy_properties(s, count + 4)))), s->capacity = count + 4, note_store(&s->properties);
  }
  for (u32 n = 0; n < all.size(); n++)
    if (auto [key, attributes] = all[n]; key && !(attributes & UNLISTED) && !is_hidden(key) && (!except || shape_find(except, key) < 0))
      add_property(b, key, FIELD(from, n), 0);
  return keep(from), true;
}
OUTLINE V spread_again(V to, V from, V except, V spare);
// "to" is a literal that is being made, and "spare" the number of its later keys.
ONLY_COUNTED(spread, V to, V from, V except, V spare) {
  Body *b = BODY(to), *source = BODY(from);
  if (!V_is_ref(from) || source->shape == REALM->empty_shape) return 0;
  // Its function may have waited since.
  wakes_up(V_P(to));
  if (SHORT_TAG(from) == OBJECT_TAG && UNLIKELY(SHAPE(source)->flags & UNIQUE) && spread_dictionary(to, from, (Shape*)except, spare)) return 0;
  CopyPlan* plan = SHORT_TAG(from) == OBJECT_TAG ? plan_of(b->shape, source->shape, except) : 0;
  if (V copy = UNLIKELY(plan && (!plan->result || plan->has_getters)) ? unpacked(from) : from; copy != from) return spread_again(to, copy, except, spare);
  if (UNLIKELY(!plan || !plan->result)) {
    if (plan && (SHAPE(b)->has_heap_keys || SHAPE(source)->has_heap_keys)) {
      // The result may have earned a shape since.
      if (++plan->refusals % 32 == 0) plan->to = 0;
      if (spread_dictionary(to, from, (Shape*)except, spare)) return 0;
    }
    if (!except) return dyn_spread(V_P(to), from) ? 0 : helper(SPREAD, to, from);
    V keys = new_list(0);
    for (Property p : std::span(PROPERTIES((Shape*)except), ((Shape*)except)->count)) part_push(keys, p.key);
    return helper(COPY_EXCEPT, to, from, keys);
  }
  Shape* s = SHAPE(source);
  if (UNLIKELY(fact_rows)) note_detours(s, s->count);
  u32 before = plan->before, after = plan->after;
  begin_copy(b, plan->result, before, after, spare);
  if (LIKELY(!plan->has_getters)) return copy_values(to, plan, R_P(source->slots)), 0;
  // A getter may replace the plan, or change the source. What earlier calls have left in the rest of these would be roots while it runs.
  u8 positions[MAX_SHARED_KEYS] {};
  memcpy(positions, plan->positions, s->count);
  memset(R_P(b->slots) + 8 * before, 0, 8 * (after - before));
  for (u32 n = 0; n < s->count && !*throwing; n++) {
    auto [key, flags] = PROPERTIES(s)[n];
    if (positions[n] == LEFT_OUT) continue;
    if (SHAPE(source) != s && own_flags(V_P(from), key) & UNLISTED) positions[n] < before || remove_own(V_P(to), key);
    else if (V value = SHAPE(source) != s || is_packed(V_P(from)) ? get_named(from, key, 0) : flags & ACCESSOR ? call_getter(SLOT(source, n), from) : SLOT(source, n); !*throwing) set_field(to, positions[n], value);
  }
  return 0;
}
OUTLINE V spread_again(V to, V from, V except, V spare) { return spread_counted(to, from, except, spare); }
COUNTED(clone, V from, V spare) {
  V to = new_object(REALM->empty_shape, spare + (is_record(from) ? i64_min(SHAPE(BODY(from))->count, MAX_SHARED_KEYS) : 0) ?: 4, with());
  return spread_counted(to, from, 0, spare), to;
}
OUTLINE V clone_instance(V from, V spare) {
  CopyPlan* plan = plan_of(REALM->empty_shape, BODY(from)->shape, 0);
  if (UNLIKELY(!plan->result || !plan->appends)) TAIL counted<clone_counted>(from, spare);
  u32 count = plan->after;
  V to = new_object(plan->result, count + spare ?: 4, [=](P at) { copy_bytes(at, R_P(BODY(from)->slots), 8 * count); });
  return keep(from), to;
}
// A literal that begins with a spread.
template<Home home> static V clone_in(V from, V spare) {
  Shape* s = is_in_order(from, (UNIQUE - 1) | HAS_GAPS) ? SHAPE(BODY(from)) : 0;
  if (UNLIKELY(!s) && V_is_ref(from) && has_plain_copy(V_P(from))) TAIL copy_of_packed<home>(from, spare);
  if (UNLIKELY(!s || s->flags)) TAIL counted<clone_counted>(from, spare);
  if (UNLIKELY(is_of_struct(s))) TAIL clone_instance(from, spare);
  V to = new_object<home>(P_V((P)s), s->count + spare ?: 4, [=](P at) { copy_bytes(at, R_P(BODY(from)->slots), 8 * s->count); });
  return keep(from), to;
}
constexpr auto part_clone = clone_in<IN_HEAP>, part_owned_clone = clone_in<IN_REGION>;

// Strings

// Only a rope needs a frame.
template<B of_rope> OUTLINE V code_in_text(SIX) {
  u64 n = a ? V_i64(a) : 0;
  NEED(is_text(self) && n < LEN(self));
  if (!of_rope && UNLIKELY(is_rope(self))) TAIL code_in_text<true>(f, self, a, b, c, d);
  i64 code = of_rope ? str_rope_code(V_P(self), n) : str_code(V_P(self), n);
  NEED(code >> 10 != 0x36);
  return f64_V(code);
}
constexpr auto part_code_at = code_in_text<false>;
SHORTCUT(char_at) {
  NEED(is_text(self));
  if (LIKELY((u64)V_i64(a) < LEN(self))) return P_V(str_unit(str_lone_code(V_P(self), V_i64(a))));
  NEED(V_f64(a) >= LEN(self) || V_f64(a) <= -1);
  return P_V(EMPTY);
}
static V part_wide_letter(V code) { return P_V(str_wide_unit(code)); }
#define NEED_TEXTS NEED(is_text(self) && is_text(a) && is_position(b))
SHORTCUT(from_code) { NEED(state.call == 1 && V_is_number(a)); return P_V(str_unit(to_int32(V_f64(a)))); }
SHORTCUT(from_point) { NEED(state.call == 1 && i64_V((u16)V_i64(a)) == a); return P_V(str_unit(V_i64(a))); }
// These two are mostly used to get to UTF-8 and back, so they only take Latin-1.
INLINE B is_plain_bytes(V s) { return is_text(s) && !IS_WIDE(s) && !is_rope(s) && LEN(s) < HUGE_TEXT; }
SHORTCUT(old_escape) {
  NEED(is_plain_bytes(a));
  static constexpr auto sizes = [] {
    std::array<u8, 256> sizes;
    for (u32 c = 0; c < 256; c++) sizes[c] = isASCIIAlphanumeric((char)c) || std::string_view("@*_+-./").contains((char)c) ? 1 : 3;
    return sizes;
  }();
  u64 length = 0;
  for (u8 c : std::span(DATA(a), LEN(a))) length += sizes[c];
  if (length == LEN(a)) return P_V(unowned(V_P(a)));
  P out = str_new(length, 0), to = DATA(out);
  for (u8 c : std::span(DATA(a), LEN(a)))
    if (sizes[c] == 1) *to++ = c;
    else *to++ = '%', *to++ = upperNibbleToASCIIHexDigit(c), *to++ = lowerNibbleToASCIIHexDigit(c);
  return P_V(out);
}
SHORTCUT(old_unescape) {
  NEED(is_plain_bytes(a));
  auto is_escape = [](P at, P end) { return *at == '%' && end - at > 2 && isASCIIHexDigit(at[1]) && isASCIIHexDigit(at[2]); };
  u64 length = 0;
  for (P at = DATA(a), end = at + LEN(a); at < end; at += is_escape(at, end) ? 3 : 1, length++) NEED(*at != '%' || end - at < 6 || at[1] != 'u');
  if (length == LEN(a)) return P_V(unowned(V_P(a)));
  P out = str_new(length, 0);
  for (P to = DATA(out), at = DATA(a), end = at + LEN(a); at < end;)
    if (is_escape(at, end)) *to++ = toASCIIHexValue(at[1], at[2]), at += 3;
    else *to++ = *at++;
  return P_V(length == 1 ? str_unit((u8)*DATA(out)) : out);
}
static B sys_has_usual_locale(void);
SHORTCUT(collate) {
  i64 order = is_text(self) && is_text(a) && !b && !c && !is_prebuilding && sys_has_usual_locale() ? str_collate(V_P(self), V_P(a), 0) : 2;
  NEED(order < 2);
  return i64_V(order);
}
template<B wants_index> OUTLINE V find_far(V s, V part, i64 from) {
  if (UNLIKELY(is_rope(s)) && is_draft(V_P(s)) && !is_compressed(V_P(s)) && LEN(part) && from < LEN(s) / 2) {
    if (i64 at = has_long_unit(V_P(s)) ? find_in_left(V_P(s), V_P(part), from) : -1; at >= 0) return wants_index ? i64_V(at) : boolean(true);
    // The rest of the search flattens it, and could not make room for that.
    flatten_first(s);
  }
  i64 at = str_find_any(V_P(s), V_P(part), from);
  return wants_index ? i64_V(at) : boolean(at >= 0);
}
// The part is Latin-1 and not empty. Both are flat.
template<B wants_index> OUTLINE V find_in_wide(V s, V part, i64 from) {
  const u16* units = (u16*)DATA(s);
  u16 first = (u8)*DATA(part), last = (u8)DATA(part)[LEN(part) - 1];
#pragma nounroll
  for (i64 far = from + 96; from + LEN(part) <= LEN(s); from += 8) {
    u64 hits = hits_of((*(WideChunk*)(units + from) == first) & (*(WideChunk*)(units + from + LEN(part) - 1) == last));
    if (hits && (from += first_of(hits) / 2) + LEN(part) > LEN(s)) break;
    if (hits && LEN(part) <= 2) return wants_index ? i64_V(from) : 3;
    if (hits || from >= far) return find_far<wants_index>(s, part, from);
  }
  return wants_index ? f64_V(-1) : 2;
}
// Most searches end within 32 characters, and then need no frame and no loop.
template<B wants_index> static V find_text(SIX) {
  NEED_TEXTS;
  i64 from = clamped(b, LEN(self), 0), last = LEN(a) - 1l, places = LEN(self) - from - last;
  if (places <= 0) return wants_index ? f64_V(-1) : 2;
  if (UNLIKELY(last < 0 || IS_WIDE(a) || is_rope(self) || is_rope(a))) return find_far<wants_index>(self, a, from);
  if (UNLIKELY(IS_WIDE(self))) return find_in_wide<wants_index>(self, a, from);
  auto first_in = [&](i64 n) __attribute__((always_inline)) {
    P at = DATA(self) + from + n;
    return n + __builtin_ctzg(hits_of((CHUNK(at) == (u8)*DATA(a)) & (CHUNK(at + last) == (u8)DATA(a)[last])), 64 * (int)HIT_BITS) / HIT_BITS;
  };
  i64 at = i64_min(i64_min(first_in(0), first_in(places > 16 ? 16 : 0)), 32);
  if (at >= places) return wants_index ? f64_V(-1) : 2;
  return at == 32 || last > 1 ? find_far<wants_index>(self, a, from + at) : wants_index ? i64_V(from + at) : 3;
}
constexpr auto part_includes = find_text<false>, part_index_of = find_text<true>;
SHORTCUT(starts_with) { NEED_TEXTS; return boolean(str_matches(V_P(self), V_P(a), clamped(b, LEN(self), 0))); }
SHORTCUT(ends_with) { NEED_TEXTS; return boolean(str_matches(V_P(self), V_P(a), clamped(b, LEN(self), LEN(self)) - LEN(a))); }
SHORTCUT(last_index_of) {
  NEED(is_text(self) && is_text(a) && LEN(a) && (!b || V_f64(b) >= 0));
  return i64_V(str_find_last(V_P(self), V_P(a), b ? num_clamp(V_f64(b)) : LEN(self)));
}
MAKER(slice) { NEED(is_text(self) && is_position(a) && is_position(b)); return slice_of<home>(self, relative(a, LEN(self), 0), relative(b, LEN(self), LEN(self))); }
MAKER(substring) {
  NEED(is_text(self) && is_position(a) && is_position(b));
  i64 from = clamped(a, LEN(self), 0), to = clamped(b, LEN(self), LEN(self));
  return slice_of<home>(self, i64_min(from, to), i64_max(from, to));
}
template<B at_start, B at_end, Home home = IN_HEAP, Home = IN_HEAP> static V trim(SIX) {
  NEED(is_text(self));
  i64 from = 0, to = LEN(self);
  while (at_start && from < to && is_space(str_code(V_P(self), from))) from++;
  while (at_end && from < to && is_space(str_code(V_P(self), to - 1))) to--;
  return to - from == LEN(self) ? self : slice_of<home>(self, from, to);
}
WITH_HOMES(trim, trim, true, true)
// These get no owned operand.
constexpr auto part_trim_start = trim<true, false>, part_trim_end = trim<false, true>;
SHORTCUT(same_text) { NEED(is_text(self)); return self; }
SHORTCUT(substr) {
  if (u64 from = V_i64(a), count = V_i64(b); LIKELY(is_text(self) && from < LEN(self) && count <= LEN(self) - from)) return slice_of(self, from, from + count);
  NEED(is_text(self) && is_position(a) && is_position(b));
  i64 from = relative(a, LEN(self), 0);
  return slice_of(self, from, from + clamped(b, LEN(self) - from, LEN(self) - from));
}
SHORTCUT(text_at) {
  NEED(is_text(self) && V_is_number(a));
  i64 n = num_clamp(V_f64(a));
  return (u64)(n += n < 0 ? LEN(self) : 0) < LEN(self) ? P_V(str_unit(str_lone_code(V_P(self), n))) : 0;
}
template<B at_start> static V pad(SIX) {
  NEED(is_text(self) && V_is_number(a) && V_f64(a) <= MAX_COPIED && (!b || is_text(b)));
  i64 count = num_clamp(V_f64(a)) - LEN(self);
  if (count <= 0) return self;
  P padding = str_repeat(b ? V_P(b) : str_unit(' '), count);
  return at_start ? add_texts(P_V(padding), self) : add_texts(self, P_V(padding));
}
constexpr auto part_pad_start = pad<true>, part_pad_end = pad<false>;
SHORTCUT(repeat) {
  NEED(is_text(self) && V_is_number(a) && V_f64(a) >= 0 && V_f64(a) * LEN(self) < MAX_SMALL);
  return P_V(str_repeat(V_P(self), num_clamp(V_f64(a)) * LEN(self)));
}
SHORTCUT(parse_integer) {
  // The text of such a number has no exponent.
  if (f64 size = fabs(V_f64(a)); (size >= 1 || a == f64_V(0)) && size < 1e15 && (!b || b == f64_V(10))) return i64_V(V_i64(a));
  i64 value = is_text(a) && is_position(b) ? str_digits(V_P(a), (b ? to_int32(V_f64(b)) : 0) ?: 10) : -1;
  NEED(value >= 0);
  return i64_V(value);
}
SHORTCUT(parse_float) {
  // The text of a number has all of it but the sign of a zero.
  if (V_is_number(a)) return f64_V(V_f64(a) + 0.0);
  NEED(is_text(a));
  f64 x = str_float(V_P(a));
  return keep(a), f64_V(x);
}
SHORTCUT(number_text) {
  NEED(V_is_number(self));
  if (!a || a == f64_V(10)) return numeral(self);
  u32 value = to_int32(V_f64(self));
  NEED(V_is_number(a) && V_f64(a) >= 2 && V_f64(a) <= 36 && value == V_f64(self));
  return P_V(num_digits(value, V_f64(a)));
}
SHORTCUT(to_fixed) { NEED(V_is_number(self) && V_is_number(a) && V_f64(a) >= 0 && V_f64(a) <= 100); return P_V(num_fixed(V_f64(self), V_f64(a))); }
// Of a wide string, written where it stays. Null if it does not fit.
RARE P huge_case(P s, B upper) {
  for (u64 length = LEN(s); str_fits(length, WIDE);) {
    if (P plain = length == LEN(s) ? str_case_any(s, upper) : 0) return plain;
    P out = str_new(length, WIDE);
    UErrorCode error = U_ZERO_ERROR;
    u64 needed = (upper ? u_strToUpper : u_strToLower)((char16_t*)DATA(out), length, (char16_t*)DATA(s), LEN(s), "", &error);
    if (U_SUCCESS(error) && needed == length) return keep(P_V(s)), out;
    if (dealloc(out), length = needed; U_FAILURE(error) && error != U_BUFFER_OVERFLOW_ERROR) break;
  }
  return 0;
}
template<B upper> OUTLINE V change_letters(SIX) {
  if (IS_WIDE(self) && LEN(self) > HUGE_TEXT) {
    if (P changed = huge_case(V_P(self), upper)) return P_V(changed);
  } else if (IS_WIDE(self)) {
    String whole = text_of(V_P(self));
    whole = upper ? whole.convertToUppercaseWithoutLocale() : whole.convertToLowercaseWithoutLocale();
    if (str_fits(whole.length(), WIDE)) {
      P changed = take_text(whole);
      return keep(self), P_V(changed);
    }
  }
  if (IS_WIDE(self) || !has_room(LEN(self))) TAIL counted<too_long<V, V, V, V, V, V>>(0ul, 0ul, 0ul, 0ul, 0ul, 0ul);
  P changed = upper ? str_case(V_P(self), true) : str_new(LEN(self), 0);
  NEED(changed);
  const u8* units = (u8*)DATA(self);
  for (u64 n = 0, length = LEN(self); !upper && n < length; n++) changed[16 + n] = units[n] | 32 * ((u8)(units[n] - 'A') < 26 || ((u8)(units[n] - 0xc0) < 31 && units[n] != 0xd7));
  return P_V(changed);
}
template<B upper, Home home, Home> static V change_case(SIX) {
  NEED(is_text(self));
  flatten_first(self);
  Chunk odd {};
#pragma nounroll
  for (u64 n = 0; n < LEN(self) && !hits_of(odd > 127); n += 16) odd |= ((Chunk)(CHUNK(DATA(self) + n) - (u8)(upper ? 'a' : 'A') < 26) | (CHUNK(DATA(self) + n) & 128)) & first_bytes(i64_min(LEN(self) - n, 16));
  if (!IS_WIDE(self) && !hits_of(odd > 127)) return self;
  if (home == IN_REGION && !IS_WIDE(self) && fits_text(LEN(self)) && is_ascii(DATA(self), LEN(self))) {
    P out = take_text(LEN(self), 0);
    for (u64 n = 0; n < LEN(self); n += 16) CHUNK(out + 16 + n) = CHUNK(DATA(self) + n) ^ ((Chunk)(CHUNK(DATA(self) + n) - (u8)(upper ? 'a' : 'A') < 26) & 32);
    return P_V(out);
  }
  TAIL change_letters<upper>(f, self, a, b, c, d);
}
WITH_HOMES(lower_case, change_case, false) WITH_HOMES(upper_case, change_case, true)
SHORTCUT(is_well_formed) { NEED(is_text(self)); return boolean(!IS_WIDE(self) || stays_rope(self) || simdutf::validate_utf16((const char16_t*)DATA(self), LEN(self))); }
SHORTCUT(to_well_formed) { NEED(is_text(self) && (!IS_WIDE(self) || stays_rope(self) || simdutf::validate_utf16((const char16_t*)DATA(self), LEN(self)))); return self; }
SHORTCUT(normalize) {
  NEED(is_text(self) && !IS_WIDE(self) && (!a || (is_text(a) && !IS_WIDE(a))));
  auto form = a ? std::string_view(CHARS(a), LEN(a)) : "NFC";
  NEED(form == "NFC" || ((form == "NFD" || form == "NFKC" || form == "NFKD") && is_ascii(CHARS(self), LEN(self))));
  return self;
}
// Whether its pieces might not fit. With "is_tight", the list of them is 0 if they do not.
INLINE B is_tight_split(V s) { return UNLIKELY(LEN(s) > 1 << 20) && (LEN(s) >= MAX_LENGTH / 4 || lacks_pages_for(64ul * LEN(s)) || STRESSING); }
RARE B has_room_for_piece(V list) { return LEN(list) < 1 << 16 || (LEN(list) < MAX_LENGTH && !is_nearly_full() && (LEN(list) < EXTRA(list) >> 2 || has_room(16ul * LEN(list)))); }
template<B is_tight> INLINE V with_piece(V list, V piece) {
  if (is_tight && UNLIKELY(!(u16)LEN(list) || LEN(list) == EXTRA(list) >> 2) && !has_room_for_piece(list)) return 0;
  return part_push(list, piece), list;
}
#define ADD_PIECE(piece) if (!with_piece<is_tight>(out, piece) && is_tight) return 0
// The separator is one character of Latin-1.
template<Home inner, B wide, B is_tight> INLINE V split_at_unit(V out, V s, V separator) {
  constexpr u64 STEP = 16 >> wide, BITS = HIT_BITS << wide;
  i64 from = 0, length = LEN(s);
  u8 unit = *DATA(separator);
  for (i64 at = 0; at < length; at += STEP) {
    if (UNLIKELY(at - from > 128) && (at = str_find_any(V_P(s), V_P(separator), at)) < 0) break;
    Chunk same = wide ? (Chunk)(*(WideChunk*)(DATA(s) + 2 * at) == (u16)unit) : (Chunk)(CHUNK(DATA(s) + at) == unit);
    for (u64 hits = hits_of(same & first_bytes(i64_min(length - at, STEP) << wide)) & ~0ul / ((1 << BITS) - 1); hits; hits &= hits - 1) {
      i64 to = at + __builtin_ctzl(hits) / BITS;
      ADD_PIECE((inner == IN_HEAP ? P_V(ready_slice<wide>(V_P(s), from, to - from)) : 0) ?: slice_of<inner>(s, from, to));
      from = to + 1;
    }
  }
  return with_piece<is_tight>(out, slice_of<inner>(s, from, length));
}
// Adds each unit of a text to a list, or with "keeps_pairs" each code point. Returns 0 if it finds no room.
OUTLINE V add_characters(V list, V s, B keeps_pairs) {
  u64 length = LEN(s);
  if (!list_takes(V_P(list), length)) return 0;
  if (IS_WIDE(s)) {
    for (u32 n = 0; n < length; n++) part_push(list, keeps_pairs && UNLIKELY(is_pair(V_P(s), n)) ? (n++, slice_of(s, n - 1, n + 1)) : P_V(str_unit(str_code(V_P(s), n))));
    return list;
  }
  const u8* units = (u8*)CHARS(s);
  P to = DATA(list) + 8ul * LEN(list);
#pragma clang loop vectorize(assume_safety)
  for (u64 n = 0; n < length; n++) UNTYPED(V, to + 8 * n) = (u32)IMAGE + 20u * units[n];
  return LEN(list) += length, list;
}
template<Home home, Home inner, B is_tight> INLINE V pieces_by_text(V self, V a, V b) {
  flatten_first(self);
  V out = new_list<home>(home == IN_HEAP ? 6 : OWNED_ROOM);
  if (LEN(a) == 1 && !b && !IS_WIDE(a)) return IS_WIDE(self) ? split_at_unit<inner, true, is_tight>(out, self, a) : split_at_unit<inner, false, is_tight>(out, self, a);
  i64 from = 0;
  for (i64 to = 0, limit = b ? (u32)to_int32(V_f64(b)) : UINT32_MAX; to >= 0 && LEN(out) < limit; from = to + LEN(a)) {
    to = str_find_any(V_P(self), V_P(a), from);
    ADD_PIECE(slice_of<inner>(self, from, to < 0 ? LEN(self) : to));
  }
  return out;
}
OUTLINE V split_tightly(SIX);
template<Home, Home> OUTLINE V split_by_pattern(SIX);
MAKER(split) {
  if (!is_text(a)) TAIL split_by_pattern<home, inner>(f, self, a, b, c, d);
  NEED(is_text(self) && (LEN(a) ? is_position(b) : !b && LEN(self) < HUGE_TEXT && plainly_fits(LEN(self))));
  NEED_ROOM(LEN(a) || list_fits(LEN(self)));
  if (!LEN(a)) return add_characters(new_list<home>(LEN(self)), self, false);
  if (is_tight_split(self)) TAIL split_tightly(f, self, a, b, c, d);
  return pieces_by_text<home, inner, false>(self, a, b);
}

// Of a string with the default encoding or "utf8", which has no lone surrogate. Otherwise -1.
static i64 size_in_utf8(V s, V encoding) {
  if (!is_text(s) || (encoding && encoding != parts.utf8_text)) return -1;
  if (stays_rope(s)) return size_of_rope(V_P(s));
  if (!IS_WIDE(s)) return simdutf::utf8_length_from_latin1(DATA(s), LEN(s));
  return simdutf::validate_utf16((const char16_t*)DATA(s), LEN(s)) ? simdutf::utf8_length_from_utf16((const char16_t*)DATA(s), LEN(s)) : -1;
}
SHORTCUT(byte_length) { i64 size = size_in_utf8(a, b); NEED(size >= 0); return i64_V(size); }
static V buffer_with(P data, u64 size) {
  P bytes = part_alloc(32);
  if (UNLIKELY(size >= IMAGE)) note_long_view(size, data);
  *(Typed*)bytes = Typed { { BUFFER_TAG | OWNS_BYTES }, size, data };
  return set_body(bytes + 16, REALM->empty_shape, parts.buffer_prototype, 0, 0), P_V(bytes);
}
// A long text does not fit in the cache, so this reads it once and hopes that it is nearly all ASCII. Otherwise 0.
static V encode_hopefully(P s) {
  constexpr u64 STEP = 2048;
  u64 room = usable_size(LEN(s) + LEN(s) / 32 + 3 * STEP), size = 0;
  if (!has_room_for_bytes(room)) return 0;
  P data = try_outside(room, false) ?: alloc_text(room, false);
  for (u64 from = 0, to; from < LEN(s); from = to) {
    to = LEN(s) - from <= STEP ? LEN(s) : from + STEP - is_pair(s, from + STEP - 1);
    u64 written = size > from + LEN(s) / 32 ? 0 : simdutf::convert_utf16_to_utf8((const char16_t*)CHARS(s) + from, to - from, data + size);
    if (!written) return dealloc_bytes(data), 0;
    size += written;
  }
  return buffer_with(data, size);
}
static i64 bytes_encode(P bytes, u64 at, u64 most, P s, u64 encoding);
// The prelude goes through a string of the bytes. 0 for any other encoding, or if much of the text is not digits.
OUTLINE V buffer_of_digits(P s, P name) {
  StringView known = view_of(name);
  u64 encoding = known == "base64"_s ? 5 : known == "base64url"_s ? 6 : known == "hex"_s ? 7 : 0, room = encoding == 7 ? LEN(s) / 2 : (LEN(s) + 3ul) / 4 * 3;
  if (keep(P_V(name)); !encoding || room >= MAX_BYTES || (flatten(s), !has_room_for_bytes(room))) return 0;
  P data = try_outside(room, false) ?: alloc_text(room, false);
  Typed all { {}, (u32)room, data };
  u64 size = bytes_encode((P)&all, 0, room, s, encoding);
  return size < room - room / 8 ? dealloc_bytes(data), 0 : buffer_with(data, size);
}
SHORTCUT(buffer_from) {
  if (is_text(b) && is_text(a) && UNLIKELY(LEN(a) > 4 * MAX_SMALL))
    if (V bytes = buffer_of_digits(V_P(a), V_P(b))) return bytes;
  if (is_text(a) && IS_WIDE(a) && !is_rope(a) && LEN(a) >= 128 << 10 && LEN(a) < MAX_LENGTH / 2 && (!b || b == parts.utf8_text))
    if (V bytes = encode_hopefully(V_P(a))) return bytes;
  i64 size = size_in_utf8(a, b);
  NEED(size > 0 && size < MAX_BYTES);
  if (!has_room_for_bytes(size)) TAIL counted<too_long<V, V, V, V, V, V>>(0ul, 0ul, 0ul, 0ul, 0ul, 0ul);
  // Only strings are among the views. See owners.h.
  P data = try_outside(size, false) ?: alloc_packed_text(size + 4 * (VIEW_SIZE - size < 4), false);
  if (is_rope(a)) encode_rope(data, size, V_P(a));
  else std::ignore = IS_WIDE(a) ? simdutf::convert_valid_utf16_to_utf8((const char16_t*)DATA(a), LEN(a), data) : simdutf::convert_latin1_to_utf8(DATA(a), LEN(a), data);
  return buffer_with(data, size);
}

// Patterns. See "preparePattern" in runtime/open/parts.js.

enum { PATTERN, LAST_INDEX, PATTERN_CODE, PATTERN_FLAGS };
enum { IS_GLOBAL = 1, IS_STICKY = 2, IS_UNICODE = 4, HAS_INDICES = 8, IS_FOREIGN = 16, IS_UNPREPARED = 32, HAS_NAMES = 64, IS_QUIET = 128 };
// The number is 2^52 more than this, so its bits need no conversion.
INLINE u64 traits_of(V re) { return (V)FIELD(re, PATTERN_FLAGS) - f64_V(0x1p52); }
// An owned string may be gone when RegExp.$1 is read. So "piece" says where the characters are: in "text", or else on the desk.
static struct { V text; Sequence piece; u32 groups; i32 registers[RE_REGISTERS]; } latest_match;
static_assert(sizeof DESK.matched >= MAX_COPIED + 32);
INLINE void keep_registers(u64 groups) {
  // A wider load would have to wait for the stores of the matcher.
  auto keep_group = [](u64 n) __attribute__((always_inline)) {
    for (u64 at : { 2 * n, 2 * n + 1 }) ((volatile i32*)latest_match.registers)[at] = ((volatile i32*)state.re_registers)[at];
  };
  keep_group(0);
#pragma nounroll
  for (u64 n = 1; n < groups; n++) keep_group(n);
}
INLINE void keep_subject(V s) {
  V whole = EXTRA(s) & VIEW ? +(flatten(s), OWNER(s)) : s;
  if (HEADER(whole) & IS_PILED) fits_text(LEN(s) << IS_WIDE(s)) ? whole = 0, copy_chunks(DESK.matched, DATA(s), LEN(s) << IS_WIDE(s)) : (void)unowned(V_P(whole));
  latest_match.piece = *(Sequence*)s;
  if (latest_match.text != whole) part_store((V)&latest_match.text, whole);
}
INLINE void dyn_matched(V s, u64 groups) { keep_registers(latest_match.groups = std::min(groups, RE_REGISTERS / 2)), keep_subject(s); }
// Bun's native code does not change RegExp.$1. So where the library has a pattern for the same work, that is quiet: its match stays in the registers.
static u32 quiet_groups;
template<B is_quiet> INLINE u32 matched_groups(void) { return is_quiet ? quiet_groups : latest_match.groups; }
template<B is_quiet> INLINE const i32* matched_ranges(void) { return is_quiet ? state.re_registers : latest_match.registers; }
template<Home inner, B is_quiet> OUTLINE V add_latest_captures(V out, V s) {
  for (const i32* at = matched_ranges<is_quiet>() + 2 * LEN(out); LEN(out) < matched_groups<is_quiet>(); at += 2) part_push(out, at[1] < 0 ? 0 : slice_of<inner>(s, at[0], at[1]));
  return out;
}
// The list has just been made, with room for them.
template<Home inner, B is_quiet = false> INLINE V with_latest_captures(V out, V s) {
  u64 n = 0, groups = matched_groups<is_quiet>();
  if (inner != IN_HEAP || DATA(out) != V_P(out) + 32 || is_rope(s)) return add_latest_captures<inner, is_quiet>(out, s);
#pragma nounroll
  for (; n < groups; n++) {
    u32 from = matched_ranges<is_quiet>()[2 * n], to = matched_ranges<is_quiet>()[2 * n + 1];
    V text = from <= to && to <= LEN(s) ? P_V(ready_slice(V_P(s), from, to - from)) : 0;
    if (UNLIKELY(!text && (i32)to >= 0)) return LEN(out) = n, add_latest_captures<inner, is_quiet>(out, s);
    UNTYPED(V, out + 32 + 8 * n) = text;
  }
  return LEN(out) = n, out;
}
static V latest_subject(void) {
  P piece = (P)&latest_match.piece;
  V s = P_V(!LEN(piece) ? EMPTY : latest_match.text ? str_view(V_P(latest_match.text), DATA(piece), LEN(piece)) : str_new(LEN(piece), IS_WIDE(piece)));
  if (!latest_match.text) memcpy(DATA(s), DESK.matched, LEN(piece) << IS_WIDE(piece));
  return s;
}
// The captures, the position and the text, as a replacer takes them.
static V dyn_latest_match(void) {
  V s = latest_subject(), out = with_latest_captures<IN_HEAP>(new_list(latest_match.groups + 2), s);
  return part_push(out, f64_V(latest_match.registers[0])), part_push(out, latest_match.groups ? s : 0), out;
}
// The text, and then the registers.
static V dyn_save_match(void) {
  V s = latest_subject(), out = new_list(1 + 2 * latest_match.groups);
  part_push(out, s);
  for (i32 at : std::span(latest_match.registers, 2 * latest_match.groups)) part_push(out, f64_V(at));
  return out;
}
static void dyn_restore_match(V saved) {
  for (u32 n = 1; n < LEN(saved); n++) latest_match.registers[n - 1] = V_i64(ELEMENT(saved, n));
  latest_match.groups = LEN(saved) / 2, keep_subject(ELEMENT(saved, 0));
}
// Each literal is a copy of an object that the program never sees.
INLINE V copy_of_pattern(V first) { return new_object(shapes.regexp, 4, with((V)FIELD(first, 0), f64_V(0), (V)FIELD(first, 2), (V)FIELD(first, 3)), parts.regexp_prototype); }
COUNTED(pattern, V at, V index) {
  part_store(at, helper(PATTERN_AT, index));
  return *throwing ? 0 : has_shape(UNTYPED(V, at), shapes.regexp) ? copy_of_pattern(UNTYPED(V, at)) : helper(PATTERN_AT, index);
}
COUNTED(refreshed_pattern, V first, V) { return helper(REFRESH_PATTERN, first), *throwing ? 0 : copy_of_pattern(first); }
static V part_pattern(V at, V index) {
  if (UNLIKELY(!has_shape(UNTYPED(V, at), shapes.regexp))) TAIL counted<pattern_counted>(at, index);
  if (UNLIKELY(traits_of(UNTYPED(V, at)) & IS_UNPREPARED) && !is_prebuilding) TAIL counted<refreshed_pattern_counted>(UNTYPED(V, at), index);
  return copy_of_pattern(UNTYPED(V, at));
}
// Undefined unless it is as it was made.
static V dyn_copy_pattern(V model) { return HAS_PARTS && has_shape(model, shapes.regexp) ? copy_of_pattern(model) : 0; }
// A member of RegExp.prototype has changed, so no pattern takes a shortcut any more.
static void dyn_distrust_patterns(void) { shapes.regexp = ~0u; }
// For a literal without a state, of which only "test" or "exec" is called.
static V part_shared_pattern(V at, V index) {
  if (LIKELY(has_shape(UNTYPED(V, at), shapes.regexp))) return UNTYPED(V, at);
  TAIL counted<pattern_counted>(at, index);
}
static V part_last_index(V v, V key, SPARE) {
  if (LIKELY(has_shape(v, shapes.regexp))) return FIELD(v, LAST_INDEX);
  TAIL part_get(v, key, 0, 0, 0, 0);
}
template<auto store> static V store_last_index(V v, V key, V value) {
  if (LIKELY(has_shape(v, shapes.regexp))) return set_field(v, LAST_INDEX, value);
  TAIL store(v, key, value);
}
constexpr auto part_set_last_index = store_last_index<part_set>, part_offer_last_index = store_last_index<part_offer>;
INLINE u32 flags_of_pattern(V re) { return has_shape(re, shapes.regexp) && BODY(re)->proto == parts.regexp_prototype && V_is_number(FIELD(re, LAST_INDEX)) ? traits_of(re) : IS_FOREIGN; }
OUTLINE V prepare_pattern(SIX) {
  auto [call, args] = std::pair { state.call, state.arguments };
  helper(PREPARE_PATTERN, is_text(self) ? a : self);
  PROPAGATE;
  state.call = call, state.arguments = args;
  SLOWLY;
}
// A quiet pattern also counts as foreign, so it only gets to a shortcut that is made for it. That is the last argument.
#define NEED_PATTERN_OR(re, refused, ...) \
  u32 flags = flags_of_pattern(re); \
  if (UNLIKELY(flags & IS_UNPREPARED)) TAIL prepare_pattern(f, self, a, b, c, d); \
  if (UNLIKELY(flags & (IS_FOREIGN | (refused)))) { \
    NEED((flags & (IS_QUIET | HAS_NAMES | (refused))) == IS_QUIET); \
    TAIL __VA_ARGS__(f, self, a, b, c, d); \
  }
#define NEED_PATTERN(re, refused) NEED_PATTERN_OR(re, refused, call_slowly)
OUTLINE i64 re_search_by_code(V re, P s, i64 from, i64 sticky) {
  P code = V_P(FIELD(re, PATTERN_CODE));
  if (auto* p = (YarrProgram*)BYTES_OF(code); p->mark == YARR_MARK && LIKELY(!marks && !is_rope(s))) return yarr_run(p, s, from, sticky, code);
  u32 compiled = UNTYPED(u32, BYTES_OF(code) + 4ul * (LEN(code) - 1));
  if (compiled && !is_prebuilding) FIELD(re, PATTERN_FLAGS) = (V)FIELD(re, PATTERN_FLAGS) + 256ul * compiled;
  return compiled ? generated<i64>(compiled, s, from, sticky) : re_search(code, s, from, sticky);
}
// The address of the matcher and the number of groups are above the flags, so the code is not touched.
INLINE B re_has_match(V re, V s, i64 from, i64 sticky) {
  u32 compiled = traits_of(re) >> 8;
  return (compiled ? generated<i64>(compiled, s, from, sticky) : re_search_by_code(re, V_P(s), from, sticky)) >= 0;
}
template<B is_quiet = false> INLINE B search(V re, V s, i64 from, u32 flags) {
  if (is_quiet) quiet_groups = traits_of(re) >> 40;
  return re_has_match(re, s, from, !!(flags & IS_STICKY)) && (is_quiet || (dyn_matched(s, traits_of(re) >> 40), true));
}
// The latest match is of the same pattern in the same text.
template<B is_quiet> INLINE B search_on(V re, V s, i64 from) { return re_has_match(re, s, from, 0) && (is_quiet || (keep_registers(latest_match.groups), true)); }
template<B is_quiet = false> INLINE B advance(V re, V s, u32 flags) {
  B moves = flags & (IS_GLOBAL | IS_STICKY);
  i64 from = moves ? V_i64(FIELD(re, LAST_INDEX)) : 0;
  if (UNLIKELY((u64)from > MAX_LENGTH)) from = clamped(FIELD(re, LAST_INDEX), MAX_TEXT, 0);
  if (UNLIKELY(flags & IS_UNICODE && from && is_pair(V_P(s), from - 1))) from--;
  B found = search<is_quiet>(re, s, from, flags);
  if (moves) FIELD(re, LAST_INDEX) = f64_V(found ? state.re_registers[1] : 0);
  return found;
}
template<Home home, Home inner, B is_quiet = false> INLINE V latest_match_list(V s) {
  B is_near = home == IN_REGION && matched_groups<is_quiet>() < 24;
  V out = with_latest_captures<inner, is_quiet>(new_list<home>(matched_groups<is_quiet>() + 3 * is_near), s);
  // Its slots may take the end of its room.
  P slots = is_near ? DATA(out) + 2 * (EXTRA(out) -= 3 << 2) : alloc(24, OF_VALUES);
  with(f64_V(matched_ranges<is_quiet>()[0]), s, 0ul)(slots);
  return note_store(V_P(out) + 24), set_body(V_P(out) + 16, shapes.match, REALM->array, P_R(slots), 3 << 1 | !is_near), out;
}
template<Home home, Home inner, B is_quiet = false> OUTLINE V execute(V re, V s, u32 flags) { return advance<is_quiet>(re, s, flags) ? latest_match_list<home, inner, is_quiet>(s) : 1; }
#include "kept_patterns.h"
#include "group_names.h"
// See matches.h.
OUTLINE V execute_named(SIX);
template<B is_all, B is_quiet = false> OUTLINE V replace_by_calls(SIX);
constexpr u32 MAX_REPLACED_GROUPS = 16;
OUTLINE V test_and_advance(V re, V s, u32 flags) { return boolean(advance(re, s, flags)); }
template<auto shortcut> OUTLINE V with_converted_subject(SIX) {
  NEED(is_simple(a) && !(flags_of_pattern(self) & IS_FOREIGN));
  TAIL shortcut(f, self, P_V(to_string(a)), b, c, d);
}
OUTLINE V test_quietly(SIX) { return boolean(advance<true>(self, a, traits_of(self))); }
SHORTCUT(test) {
  if (UNLIKELY(!is_text(a))) TAIL with_converted_subject<part_test>(f, self, a, b, c, d);
  NEED_PATTERN_OR(self, 0, test_quietly);
  return UNLIKELY(flags & (IS_GLOBAL | IS_STICKY)) ? test_and_advance(self, a, flags) : boolean(search(self, a, 0, 0));
}
template<Home home, Home inner> OUTLINE V execute_quietly(SIX) { return execute<home, inner, true>(self, a, traits_of(self)); }
MAKER(exec) {
  if (UNLIKELY(!is_text(a))) TAIL with_converted_subject<make_exec<home, inner>>(f, self, a, b, c, d);
  NEED_PATTERN_OR(self, HAS_INDICES, execute_quietly<home, inner>);
  if (UNLIKELY(flags & HAS_NAMES)) TAIL execute_named(f, self, a, b, c, d);
  return execute<home, inner>(self, a, flags);
}
INLINE i64 behind_match(void) { return i64_max(state.re_registers[1], state.re_registers[0] + 1l); }
template<Home home, Home inner, B is_tight, B is_quiet = false> INLINE V pieces_by_pattern(V self, V a) {
  V out = new_list<home>(home == IN_HEAP ? 6 : OWNED_ROOM);
  if (!LEN(self) && search<is_quiet>(a, self, 0, 0)) return out;
  i64 from = 0;
  for (i64 at = 0; (at ? search_on<is_quiet>(a, self, at) : search<is_quiet>(a, self, 0, 0)) && (at = state.re_registers[0]) < LEN(self);) {
    if (state.re_registers[1] == from && ++at) continue;
    ADD_PIECE(slice_of<inner>(self, from, at));
    at = from = state.re_registers[1];
    for (const i32* range = matched_ranges<is_quiet>(); (range += 2) < matched_ranges<is_quiet>() + 2 * matched_groups<is_quiet>();) ADD_PIECE(range[1] < 0 ? 0 : slice_of<inner>(self, range[0], range[1]));
  }
  return with_piece<is_tight>(out, slice_of<inner>(self, from, LEN(self)));
}
template<Home home, Home inner> OUTLINE V split_quietly(SIX) {
  NEED(look(a, parts.split_symbol) == parts.regexp_split);
  if (is_tight_split(self)) TAIL split_tightly(f, self, a, b, c, d);
  return pieces_by_pattern<home, inner, false, true>(self, a);
}
template<Home home, Home inner> OUTLINE V split_by_pattern(SIX) {
  NEED(is_text(self) && !b);
  NEED_PATTERN_OR(a, 0, split_quietly<home, inner>);
  NEED(look(a, parts.split_symbol) == parts.regexp_split);
  if (is_tight_split(self)) TAIL split_tightly(f, self, a, b, c, d);
  return pieces_by_pattern<home, inner, false>(self, a);
}
OUTLINE V split_tightly(SIX) {
  V out = is_text(a) ? pieces_by_text<IN_HEAP, IN_HEAP, true>(self, a, b)
    : traits_of(a) & IS_QUIET ? pieces_by_pattern<IN_HEAP, IN_HEAP, true, true>(self, a) : pieces_by_pattern<IN_HEAP, IN_HEAP, true>(self, a);
  if (UNLIKELY(!out)) TAIL counted<too_long<V, V, V, V, V, V>>(f, self, a, b, c, d);
  return out;
}
template<B is_quiet = false> OUTLINE V all_matches(V re, V s) {
  if (FIELD(re, LAST_INDEX) = f64_V(0); !search<is_quiet>(re, s, 0, 0)) return 1;
  V out = new_list(6);
  do part_push(out, slice_of(s, state.re_registers[0], state.re_registers[1]));
  while (search_on<is_quiet>(re, s, behind_match()));
  return out;
}
template<Home home, Home inner> OUTLINE V match_quietly(SIX) {
  NEED(look(a, parts.match_symbol) == parts.regexp_match && look(a, parts.exec_key) == parts.regexp_exec);
  return traits_of(a) & IS_GLOBAL ? all_matches<true>(a, self) : execute<home, inner, true>(a, self, traits_of(a));
}
MAKER(match) {
  NEED(is_text(self) && LEN(self) < MAX_LENGTH);
  if (UNLIKELY(is_text(a))) TAIL with_kept_pattern<make_match<home, inner>>(f, self, a, b, c, d);
  NEED_PATTERN_OR(a, flags & IS_GLOBAL ? IS_STICKY : HAS_INDICES, match_quietly<home, inner>);
  NEED(look(a, parts.match_symbol) == parts.regexp_match && look(a, parts.exec_key) == parts.regexp_exec);
  if (UNLIKELY((flags & (HAS_NAMES | IS_GLOBAL)) == HAS_NAMES)) TAIL execute_named(f, self, a, b, c, d);
  return flags & IS_GLOBAL ? all_matches(a, self) : execute<home, inner>(a, self, flags);
}
SHORTCUT(search) {
  NEED(is_text(self));
  if (UNLIKELY(is_text(a))) TAIL with_kept_pattern<part_search>(f, self, a, b, c, d);
  NEED_PATTERN(a, 0);
  NEED(look(a, parts.search_symbol) == parts.regexp_search && look(a, parts.exec_key) == parts.regexp_exec);
  return i64_V(search(a, self, 0, flags) ? state.re_registers[0] : -1);
}
// Whether a loop seems to use up a long text from an end, and a slice of it would keep little else alive.
RARE B is_being_used_up(P s, u64 rest, B keeps_start) {
  static u32 last, rounds, witness;
  rounds = std::exchange(last, rest) - LEN(s) < LEN(s) / 16 ? rounds + 1 : 0;
  if ((rounds <= 16 && !STRESSING) || is_rope(s) || LEN(EXTRA(s) & VIEW ? R_P(OWNER(s)) : s) - rest >= rest / 32) return false;
  // A copy may be narrow. This counts from the end that stays.
  auto is_wide = [&] { return ((u16*)DATA(s))[keeps_start ? witness : LEN(s) - 1 - witness] > 255; };
  if (IS_WIDE(s) && (witness >= rest || !is_wide())) for (witness = 0; witness < rest && !is_wide();) witness++;
  return !IS_WIDE(s) || witness < rest;
}
// From the first match on, which is in the registers. Null if that is too long, or for a template with more than "$$", "$&", names and groups of one digit.
template<B is_quiet = false> OUTLINE P replace_matches(V s, V target, V given, B all, GroupNames names) {
  i32* range = state.re_registers;
  P how = V_P(given);
  if (UNLIKELY(LEN(s) > 4096 || STRESSING) && !all && !LEN(how) && (!range[0] || range[1] == LEN(s)) && is_being_used_up(V_P(s), LEN(s) - range[1] + range[0], range[0]))
    return V_P(slice_of(s, range[0] ? 0 : range[1], range[0] ?: LEN(s)));
  i64 start = text_begin(), at = start, from = 0, groups = is_text(target) ? 1 : matched_groups<is_quiet>(), first_sign = str_find(how, str_unit('$'), 0);
  auto copy = [&](P whole, i64 from, i64 to) __attribute__((always_inline)) { at = from == to ? at : text_copy_range(at, whole, from, to); };
  auto finds_next = [&] {
    if (!is_text(target)) return search_on<is_quiet>(target, s, behind_match());
    return range[0] = str_find(V_P(s), V_P(target), from), range[1] = range[0] + LEN(target), range[0] >= 0;
  };
  i64 first = range[0];
  do {
    i64 done = 0;
    copy(V_P(s), from, range[0]), from = range[1];
    for (i64 sign = first_sign; sign >= 0; sign = str_find(how, str_unit('$'), done = sign + 2)) {
      i64 c = sign + 1 < LEN(how) ? str_code(how, sign + 1) : 0, n = c == '&' ? 0 : c - '0';
      if (UNLIKELY(c == '<')) {
        i64 end = str_find_any(how, str_unit('>'), sign);
        if (!(n = names.find(how, sign + 2, end))) return text_reset(start), nullptr;
        copy(how, done, sign), copy(V_P(s), range[2 * n], range[2 * n + 1] < 0 ? range[2 * n] : range[2 * n + 1]), sign = end - 1;
        continue;
      }
      if (c != '$' && c != '&' && (n < 1 || n >= groups || groups > 10)) return text_reset(start), nullptr;
      copy(how, done, sign + (c == '$'));
      if (c != '$' && range[2 * n] >= 0) copy(V_P(s), range[2 * n], range[2 * n + 1]);
    }
    copy(how, done, LEN(how));
  } while (all && finds_next());
  if (is_shared_by_edits(V_P(s), first + LEN(s) - from, at - start - first)) {
    P edited = text_end(start + first, at);
    return text_reset(start), edited ? spliced_rope(V_P(s), first, from, edited) : nullptr;
  }
  return copy(V_P(s), from, LEN(s)), text_end(start, at);
}
template<B all> OUTLINE V replace_quietly(SIX) {
  B goes_on = traits_of(a) & IS_GLOBAL;
  NEED((!all || goes_on) && (is_text(f) || look(a, parts.replace_symbol) == parts.regexp_replace));
  if (goes_on) FIELD(a, LAST_INDEX) = f64_V(0);
  if (!search<true>(a, self, 0, 0)) return self;
  if (!is_text(b) && quiet_groups <= MAX_REPLACED_GROUPS) TAIL replace_by_calls<all, true>(f, self, a, b, c, d);
  P out = is_text(b) ? replace_matches<true>(self, a, b, goes_on, {}) : 0;
  NEED(out);
  return P_V(out);
}
template<B all> static V replace(SIX) {
  NEED(is_text(self) && (is_text(b) || can_call(b)));
  B goes_on = all;
  GroupNames names {};
  if (is_text(a)) {
    i64 at = str_find(V_P(self), V_P(a), 0);
    if (at < 0) return self;
    NEED(LEN(a));
    state.re_registers[0] = at, state.re_registers[1] = at + LEN(a);
  } else {
    NEED_PATTERN_OR(a, IS_STICKY, replace_quietly<all>);
    NEED((!all || flags & IS_GLOBAL) && (is_text(f) || look(a, parts.replace_symbol) == parts.regexp_replace));
    if (UNLIKELY(flags & HAS_NAMES)) {
      names = group_names(a);
      PROPAGATE;
    }
    if ((goes_on = flags & IS_GLOBAL)) FIELD(a, LAST_INDEX) = f64_V(0);
    if (!search(a, self, 0, 0)) return self;
    if (!is_text(b) && (!(flags & HAS_NAMES) || names.shape) && latest_match.groups <= MAX_REPLACED_GROUPS) TAIL replace_by_calls<all>(f, self, a, b, c, d);
  }
  P out = is_text(b) ? replace_matches(self, a, b, goes_on, names) : 0;
  NEED(out);
  return P_V(out);
}
constexpr auto part_replace = replace<false>, part_replace_all = replace<true>;

#include "matches.h"
#include "paths.h"
#include "tables.h"
#include "dates.h"
#include "json.h"
#include "formats.h"
#include "boxes.h"
#include "promises.h"
#include "steps.h"
#include "stages.h"
#include "sealed.h"
#include "callbacks.h"
#include "reflection.h"
#include "proxies.h"
#include "sorting.h"
#include "sets.h"
#include "idioms.h"
#include "evaluator.h"

// Its number among the runtime's functions, as link.ts counts them.
static u32 shortcut_of(V f) {
  u64 direct = INFO(f)->direct, count = std::size(state.functions), veneer = (direct - (parts.code - VENEER * count)) / VENEER;
  if (veneer < count) return veneer + 1;
  for (u64 n = 0; n < count; n++) if (direct == (u64)state.functions[n]) return n + 1;
  return ~0u;
}
#include "emitters.h"

static void start_builtins(void) {
  auto reached = [](R listed) {
    Shape *s = (Shape*)R_P(REALM->empty_shape), *keys = (Shape*)R_P(listed);
    for (Property p : std::span(PROPERTIES(keys), keys->count)) s = transition(s, p.key, 0);
    return P_R((P)s);
  };
  shapes = { { reached(parts.map_keys), reached(parts.set_keys), reached(parts.weak_map_keys), reached(parts.weak_set_keys) },
    reached(parts.cursor_keys), parts.generator_keys, parts.promise_keys, parts.async_generator_keys, reached(parts.regexp_keys), reached(parts.match_keys),
    reached(parts.index_keys), reached(parts.data_view_keys), reached(parts.view_keys), reached(parts.array_buffer_keys), reached(parts.text_steps_keys),
    reached(parts.protocol_keys), reached(parts.taker_keys), reached(parts.date_keys), reached(parts.matches_keys), reached(parts.lifted_keys), reached(parts.stage_keys) };
  state.data_view_shape = shapes.data_view;
  environment_handler = parts.environment_handler;
  keys_of_object_prototype = shape_of(R_P(object_prototype))->count;
}
