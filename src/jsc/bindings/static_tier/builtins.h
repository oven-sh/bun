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
#define PROPAGATE if (UNLIKELY(*throwing)) TAIL counted<has_thrown>(0ul, 0ul, 0ul, 0ul, 0ul, 0ul)
#define BODY(v) ((Body*)((v) + 4))
#define FIELD(v, n) SLOT(BODY(v), n)

// The shapes of the prelude's MODELS, or that its own stores lead to. The first four are by TableKind.
static struct { R tables[4], cursor, generator, promise, async_generator, regexp, match, index, data_view, view, array_buffer, text_steps, protocol, taker, date, matches; } shapes;
INLINE B has_shape(V v, R shape) { return check_alive(v), V_is_ref(v) && BODY(v)->shape == shape; }
INLINE V set_field(V o, u64 n, V value) { return part_store(BODY(o)->slots + 8 * n, value); }
INLINE V boolean(B x) { return 2 + x; }
INLINE B is_true(V v) { return v < 16 ? v == 3 : part_truthy(v); }
INLINE B is_record(V v) { return is_tagged(v, OBJECT_TAG, OBJECT_TAG) && !(SHAPE(BODY(v))->flags & (EXOTIC | BUILTIN)); }
INLINE B is_regular(V v) { return is_tagged(v, ARRAY_TAG, ARRAY_TAG) && (LAYOUT(v + 16) == state.plain_layout || !(list_flags(V_P(v)) & IRREGULAR)); }
// It may be frozen, or the result of a match.
INLINE B is_usual(V v) {
  Body* b = (Body*)(v + 16);
  return LIKELY(is_plain_list(v)) || (is_regular(v) && b->proto == REALM->array && (!SHAPE(b)->count || b->shape == shapes.match));
}
INLINE B is_changeable(V v) { return is_tagged(v, ARRAY_TAG, ARRAY_TAG) && !list_flags(V_P(v)); }
INLINE B can_call(V f) { return is_callable(f) && !is_stack_low(); }
// In place of a count that is already in the state.
constexpr u32 AS_ANNOUNCED = ~0u;
template<u32 count> INLINE V call(V f, V self, V a = 0, V b = 0, V c = 0, V d = 0) {
  if (count != AS_ANNOUNCED) state.call = count;
  return DIRECT(f)(f, self, a, b, c, d);
}
// The same for a shortcut that has a frame in stack traces. An instruction that does nothing has its place in SHORTCUT_FRAMES of src/frames.ts.
enum { REDUCE_FRAME = 10, PROMISE_FRAME, FROM_FRAME, GROUP_FRAME, REPLACE_FRAME, REPLACE_ALL_FRAME, EMIT_FRAME };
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
  if (is_rare && is_stack_deep() && (is_list ? LEN(list) < 1024 : is_method && list < 2) && may_loop(OWN_FRAME, callee, is_method ? a : b))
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
INLINE const V* all_arguments(const V* first) { return (u32)state.call > 4 ? state.arguments : first; }
COUNTED(bound, SIX) {
  const V first[] = { a, b, c, d }, *args = all_arguments(first);
  V callee = CAPTURE(f, 0), target = state.call >> 32, list = new_list((u32)state.call + 4);
  for (u32 n = 2; n < INFO(f)->captures; n++) part_push(list, CAPTURE(f, n));
  for (u32 n = 0, count = state.call; n < count; n++) part_push(list, UNTYPED(V, args + n));
  V result = call_on_list(callee, target ? 0 : +CAPTURE(f, 1), list, target == f ? callee : target);
  return keep(list), result;
}
static V part_bound(SIX) {
  u64 count = INFO(f)->captures - 2;
  if (UNLIKELY(state.call + count > 4)) TAIL counted<bound_counted>(f, self, a, b, c, d);
  for (state.call += count; count; count--) d = c, c = b, b = a, a = CAPTURE(f, 1 + count);
  TAIL DIRECT(CAPTURE(f, 0))(CAPTURE(f, 0), CAPTURE(f, 1), a, b, c, d);
}
MAKER(to_object) { NEED(state.call == 1 && (a < 2 || is_tagged(a, OBJECT_TAG, BYTES_TAG))); return a < 2 ? new_object<home>(REALM->empty_shape, 2, with()) : a; }
SHORTCUT(to_text) { NEED(state.call - 1 < 4 && is_simple(a)); return P_V(to_string(a)); }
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
SHORTCUT(hypot) { NEED(state.call == 2 && V_is_number(a) && V_is_number(b)); return f64_V(hypot(V_f64(a), V_f64(b))); }
SHORTCUT(sign) { NEED(V_is_number(a)); return V_f64(a) < 0 ? f64_V(-1) : V_f64(a) > 0 ? f64_V(1) : a; }
SHORTCUT(random) { NEED(!is_prebuilding); return f64_V(sys_random()); }
SHORTCUT(to_number) {
  NEED(state.call - 1 < 4 && is_simple(a));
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
SHORTCUT(array_push) {
  NEED(is_changeable(self));
  if (LIKELY(state.call == 1)) return part_push(self, a), f64_V(LEN(self));
  const V first[] = { a, b, c, d }, *args = all_arguments(first);
  array_reserve(V_P(self), (u64)LEN(self) + (u32)state.call, 8);
  for (u32 n = 0, count = state.call; n < count; n++) ELEMENT(self, LEN(self)++) = UNTYPED(V, args + n);
  return f64_V(LEN(self));
}
SHORTCUT(array_pop) { NEED(is_changeable(self)); return LEN(self) ? element_or_undefined(self, --LEN(self)) : 0; }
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
  NEED(is_usual(self) && state.call <= 2);
  u64 count = state.call + 1, length = 0;
  V all[] = { self, a, b };
  for (V v : std::span(all, count)) {
    NEED(is_simple(v) || ((is_usual(v) || is_tagged(v, OBJECT_TAG, OBJECT_TAG)) && !look(v, parts.spreadable_symbol)));
    length += is_usual(v) ? LEN(v) : 1;
  }
  NEED(length < 1 << 20);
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
OUTLINE V sort_numbers(SIX) {
  u64 count = LEN(self), flipped = INFO(a)->kind()->direction < 0 ? ~0ul : 0, sign = 1ul << 63;
  for (u64 n = 0; n < count; n++) NEED(V_f64(ELEMENT(self, n)) == V_f64(ELEMENT(self, n)) && ELEMENT(self, n) != f64_V(-0.0));
  u64 few[256], *keys = count < std::size(few) ? few : (u64*)alloc(8 * count);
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
  if (is_changeable(self) && is_tagged(a, FUNCTION_TAG, FUNCTION_TAG) && is_in_part(INFO(a)->direct + 1) && INFO(a)->kind()->direction && LEN(self) - 2 < 1u << 24) TAIL sort_numbers(f, self, a, b, c, d);
  NEED(is_changeable(self) && (a ? is_callable(a) && LEN(self) < 2 : LEN(self) < 256));
  for (u32 n = 0; LEN(self) > 1 && n < LEN(self); n++) NEED(is_text(ELEMENT(self, n)));
  if (LEN(self) < 2) return self;
  // The first characters, above the reference, mostly decide.
  u64 keys[256], count = LEN(self), wide = 0;
  for (u64 n = 0; n < count; n++) {
    V s = ELEMENT(self, n);
    keys[n] = (__builtin_bswap64(UNTYPED(u32, CHARS(s))) & ~(~0ul >> 8 * i64_min(LEN(s), 4))) | s, wide |= IS_WIDE(s);
  }
  std::sort(keys, keys + count, [wide](u64 x, u64 y) { return !wide && (x ^ y) >> 32 ? x < y : str_compare(R_P((R)x), R_P((R)y)) < 0; });
  note_stores(DATA(self), 8 * count);
  for (u64 n = 0; n < count; n++) ELEMENT(self, n) = (R)keys[n];
  return self;
}
SHORTCUT(array_at) {
  NEED(is_usual(self) && V_is_number(a));
  i64 n = num_clamp(V_f64(a));
  return (u64)(n += n < 0 ? LEN(self) : 0) < LEN(self) ? element_or_undefined(self, n) : 0;
}
MAKER(array_new) {
  u64 length = V_i64(a);
  NEED((state.call == 1 || state.call == (f << 32 | 1)) && length <= 1024 && i64_V(length) == a && !state.list_flags);
  V list = length <= 4 ? new_list<home>(4) : new_list<home>(length);
#pragma clang loop unroll(disable) vectorize(disable)
  for (u64 n = 0; n < length; n++) ELEMENT(list, n) = HOLE;
  return LEN(list) = length, list;
}
MAKER(filled) {
  u64 length = V_i64(a);
  NEED(length <= 1024 && i64_V(length) == a && !state.list_flags);
  V list = new_list<home>(i64_max(length, 4));
  for (u64 n = 0; n < length; n++) ELEMENT(list, n) = b;
  return LEN(list) = length, list;
}
MAKER(take_rest) {
  NEED(is_usual(a));
  u64 from = i64_min(V_i64(b), LEN(a)), length = LEN(a) - from;
  V list = new_list<home>(i64_max(length, 4));
  for (u64 n = 0; n < length; n++) ELEMENT(list, n) = element_or_undefined(a, from + n);
  return keep(a), LEN(list) = length, list;
}
MAKER(array_slice) {
  NEED(is_usual(self) && is_position(a) && is_position(b));
  i64 from = relative(a, LEN(self), 0), count = i64_max(relative(b, LEN(self), LEN(self)) - from, 0);
  V out = list_of<home>(count, DATA(self) + 8 * from);
  return keep(self), out;
}
// Only adds two, and moves few.
MAKER(array_splice) {
  NEED(state.call - 1 < 4 && is_plain_list(self) && V_is_number(a) && is_position(b));
  u64 from = relative(a, LEN(self), 0), count = state.call == 1 ? LEN(self) - from : clamped(b, LEN(self) - from, 0), rest = LEN(self) - from - count;
  NEED(rest <= 64 && count <= 1024);
  u64 added = i64_max(state.call - 2, 0);
  if (added) release_region(), array_reserve(V_P(self), from + added + rest, 8);
  V out = added ? new_list(count) : new_list<home>(count);
  P at = DATA(self) + 8 * from;
  copy_bytes(DATA(out), at, 8 * (LEN(out) = count));
  memmove(at + 8 * added, at + 8 * count, 8 * rest);
  if (added) UNTYPED(V, at + 8 * (added - 1)) = d, UNTYPED(V, at) = c;
  return note_stores(at, 8 * (added + rest)), LEN(self) = from + added + rest, out;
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
  V out = new_list<home>(count);
  for (u32 n = 0; n < LEN(self); n++)
    for (V item = ELEMENT(self, n), nests = is_regular(item), at = 0; at < (nests ? LEN(item) : 1); at++)
      if (V value = nests ? ELEMENT(item, at) : item; value != HOLE) ELEMENT(out, LEN(out)++) = value;
  return out;
}
template<B wants_index> OUTLINE V array_search_any(SIX) {
  NEED(is_regular(self) && a && !b);
  B is_unique = a < 16 || is_tagged(a, OBJECT_TAG, SYMBOL_TAG) || f64_truthy(V_f64(a));
  if (UNLIKELY(is_unique && LEN(self) > 64)) {
    i64 at = dyn_find(V_P(self), a, 0, 1);
    return wants_index ? f64_V(at) : boolean(at >= 0);
  }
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
MAKER(array_join) {
  NEED(is_regular(self) && is_text(a));
  if (!LEN(self)) return P_V(EMPTY);
  u64 length = (u64)LEN(a) * (LEN(self) - 1), at = 0;
  u32 wide = IS_WIDE(a);
  for (u32 n = 0; n < LEN(self); length += LEN(ELEMENT(self, n)), wide |= IS_WIDE(ELEMENT(self, n)), n++) NEED(is_text(ELEMENT(self, n)));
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
  P target = DATA(to) + a * size, source = DATA(from) + b * size;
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
  for (i64 done = size; done < total; done *= 2) copy_bytes(DATA(self) + from * size + done, DATA(self) + from * size, i64_min(done, total - done));
  return self;
}
// One that is detached is empty.
INLINE B has_bytes(V v) { return is_tagged(v, BUFFER_TAG, BUFFER_TAG) && LEN(v); }
template<B is_backward, B wants_index> static V search_buffer(SIX) {
  NEED(has_bytes(self) && (!b || (V_is_number(b) && V_f64(b) >= 0)) && !c && !d);
  NEED(V_is_number(a) || has_bytes(a) || (is_text(a) && LEN(a) - 1 < MAX_COPIED && !IS_WIDE(a) && is_ascii(DATA(a), LEN(a))));
  P part = V_is_number(a) ? str_unit((u8)to_int32(V_f64(a))) : V_P(a);
  Sequence wanted { { STRING_TAG }, LEN(part), P_R(DATA(part)), 0 };
  i64 at = bytes_find(V_P(self), (P)&wanted, clamped(b, LEN(self), is_backward * LEN(self)), is_backward);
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
SHORTCUT(buffer_view) {
  NEED(has_bytes(self) && LAYOUT(self + 16) == layout_of(shapes.view, parts.buffer_prototype) && is_position(a) && is_position(b));
  V buffer = SLOT((Body*)(self + 16), 0);
  NEED(is_tagged(buffer, OBJECT_TAG, OBJECT_TAG) && has_shape(buffer, shapes.array_buffer) && is_tagged(FIELD(buffer, 0), BYTES_TAG, BYTES_TAG));
  i64 from = relative(a, LEN(self), 0), count = i64_max(relative(b, LEN(self), LEN(self)) - from, 0);
  P view = part_alloc(32), slots = alloc(16), bytes = V_P(FIELD(buffer, 0));
  *(Sequence*)view = Sequence { { BUFFER_TAG }, 0, P_R(view + 32), 0 };
  UNTYPED(V, slots) = buffer, UNTYPED(V, slots + 8) = 0, set_body(view + 16, shapes.view, parts.buffer_prototype, P_R(slots), 2 << 1 | 1);
  NEED(bytes_view(view, bytes, DATA(self) - DATA(bytes) + from, count, 1));
  return P_V(view);
}
template<typename T, B stores> static V access_data(SIX) {
  NEED(has_shape(self, shapes.data_view) && is_tagged(FIELD(self, 0), U8_TAG, U8_TAG) && (!stores || V_is_number(b)));
  P view = V_P(FIELD(self, 0));
  NEED(V_f64(a) >= 0 && V_f64(a) + sizeof(T) <= LEN(view) && (stores ? c : b) < 16);
  B big = (stores ? c : b) != 3, is_float = std::is_floating_point_v<T>;
  if (!stores) return f64_V(is_float ? bytes_get_float(view, V_i64(a), sizeof(T), big) : (T)bytes_get(view, V_i64(a), sizeof(T), big));
  return is_float ? bytes_set_float(view, V_i64(a), sizeof(T), big, V_f64(b)) : bytes_set(view, V_i64(a), sizeof(T), big, to_int32(V_f64(b))), 0;
}
#define X(T) constexpr auto part_get_##T = access_data<T, false>, part_set_##T = access_data<T, true>;
X(i8) X(u8) X(i16) X(u16) X(i32) X(u32) X(f32) X(f64)
#undef X
INLINE B is_up_to(V v, i64 most) { return V_i64(v) >= 0 && V_i64(v) <= most && V_i64(v) == V_f64(v); }
template<typename T> INLINE B has_number_at(V bytes, V at) { return has_bytes(bytes) && is_up_to(at, (i64)LEN(bytes) - (i64)sizeof(T)); }
static V new_bigint(__int128);
template<typename T, B big> static V read_number(SIX) {
  NEED(has_number_at<T>(self, a));
  if (std::is_floating_point_v<T>) return f64_V(bytes_get_float(V_P(self), V_i64(a), sizeof(T), big));
  T x = bytes_get(V_P(self), V_i64(a), sizeof(T), big);
  return sizeof(T) == 8 ? new_bigint(x) : f64_V(x);
}
template<typename T, B big> static V write_number(SIX) {
  NEED(has_number_at<T>(self, b));
  if constexpr (std::is_floating_point_v<T>) {
    NEED(V_is_number(a));
    bytes_set_float(V_P(self), V_i64(b), sizeof(T), big, V_f64(a));
  } else if constexpr (sizeof(T) == 8) {
    NEED(is_tagged(a, BIGINT_TAG, BIGINT_TAG));
    P words = R_P(UNTYPED(R, a + 4));
    NEED(LEN(words) == 8 && (std::is_signed_v<T> || UNTYPED(i64, CHARS(words)) >= 0));
    bytes_set(V_P(self), V_i64(b), 8, big, UNTYPED(u64, CHARS(words)));
  } else {
    NEED(V_f64(a) >= std::numeric_limits<T>::min() && V_f64(a) <= std::numeric_limits<T>::max());
    bytes_set(V_P(self), V_i64(b), sizeof(T), big, V_i64(a));
  }
  return f64_V(V_f64(b) + sizeof(T));
}
#define X(T) [[maybe_unused]] constexpr auto part_read_##T##le = read_number<T, false>, part_read_##T##be = read_number<T, true>, \
  part_write_##T##le = write_number<T, false>, part_write_##T##be = write_number<T, true>;
X(i8) X(u8) X(i16) X(u16) X(i32) X(u32) X(i64) X(u64) X(f32) X(f64)
#undef X
SHORTCUT(buffer_copy) {
  NEED(has_bytes(self) && has_bytes(a) && (!b || is_up_to(b, LEN(a))) && (!c || is_up_to(c, LEN(self))) && (!d || is_up_to(d, LEN(self))));
  return i64_V(bytes_move(V_P(a), b ? V_i64(b) : 0, V_P(self), c ? V_i64(c) : 0, d ? V_i64(d) : LEN(self)));
}
SHORTCUT(buffer_equals) {
  NEED(has_bytes(self) && has_bytes(a));
  return boolean(LEN(self) == LEN(a) && !memcmp(DATA(self), DATA(a), LEN(a)));
}
enum Walk { EACH, SOME, EVERY, FIND, FIND_INDEX, FIND_LAST, FIND_LAST_INDEX, MAP, FILTER, FLAT_MAP };
// Appends what a callback of flatMap has returned.
ONLY_COUNTED(flatten, V out, V result) {
  if ((dyn_state(result) | state.list_flags) & (EXOTIC | IRREGULAR)) result = call<1>(parts.flattened, 0, result);
  if (*throwing) return 0;
  if (!is_tagged(result, ARRAY_TAG, ARRAY_TAG)) return part_push(out, result);
  for (u32 n = 0; n < LEN(result); n++) if (ELEMENT(result, n) != HOLE) part_push(out, ELEMENT(result, n));
  return keep(result), 0;
}
template<Walk walk, Home home = IN_HEAP> static V array_walk(SIX) {
  NEED((walk >= MAP ? is_usual(self) : is_regular(self)) && can_call(a));
  u32 length = LEN(self);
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
    else if (walk == FILTER) part_push(out, item);
    else return walk <= EVERY ? boolean(walk == SOME) : walk == FIND || walk == FIND_LAST ? item : f64_V(n);
  }
  return walk == SOME || walk == EVERY ? boolean(walk == EVERY) : walk == FIND_INDEX || walk == FIND_LAST_INDEX ? f64_V(-1) : out;
}
constexpr auto part_for_each = array_walk<EACH>, part_some = array_walk<SOME>, part_every = array_walk<EVERY>, part_find = array_walk<FIND>, part_find_index = array_walk<FIND_INDEX>,
  part_find_last = array_walk<FIND_LAST>, part_find_last_index = array_walk<FIND_LAST_INDEX>, part_map = array_walk<MAP>, part_filter = array_walk<FILTER>, part_flat_map = array_walk<FLAT_MAP>;
constexpr auto part_owned_map = array_walk<MAP, IN_REGION>, part_owned_filter = array_walk<FILTER, IN_REGION>, part_owned_flat_map = array_walk<FLAT_MAP, IN_REGION>;
SHORTCUT(reduce) {
  NEED(is_regular(self) && can_call(a) && (state.call == 2 || (state.call == 1 && LEN(self) && ELEMENT(self, 0) != HOLE)));
  if (state.call == 1) b = ELEMENT(self, 0);
  for (u32 n = state.call == 1, length = LEN(self); n < length; n++) {
    V item = n < LEN(self) ? +ELEMENT(self, n) : HOLE;
    if (UNLIKELY(item == HOLE && !is_regular(self))) {
      if (dyn_has(self, f64_V(n), false)) item = dyn_get(self, f64_V(n));
      PROPAGATE;
    }
    if (item != HOLE) b = call_in_frame<REDUCE_FRAME, 4>(a, 0, b, item, f64_V(n), self);
    PROPAGATE;
  }
  return b;
}

// Objects

// Whether the order of its properties is that of their listing, and none has any attribute in "refused".
INLINE B is_in_order(V o, u32 refused) {
  if (!is_record(o)) return false;
  Shape* s = SHAPE(BODY(o));
  u32 found = s->flags & UNIQUE ? summary_of(s) : kept_summary(s);
  if (CHECKING && found != summary_of(s)) die("a shape has a wrong summary");
  if (refused && UNLIKELY(fact_rows)) note_detours(s, s->count);
  return !(found & (refused | WATCHED));
}
INLINE B is_listed(Property p) { return !(p.flags & UNLISTED) && is_text(p.key); }
template<B keys, B values, Home home, Home inner> static V list_properties(SIX) {
  if (V_is_ref(a)) a = values ? unpacked(a) : with_same_keys(a);
  NEED(is_in_order(a, values ? ACCESSOR : 0));
  Shape* s = SHAPE(BODY(a));
  V out = new_list<home>(s->count);
  if (!values && !(s->flags & UNIQUE) && !(s->uses & (UNLISTED | HAS_GAPS))) {
    V* to = (V*)DATA(out);
#pragma clang loop vectorize(disable) unroll(disable)
    for (Property p : std::span(PROPERTIES(s), LEN(out) = s->count)) UNTYPED(V, to++) = p.key;
    return out;
  }
  for (u32 n = 0; n < s->count; n++)
    if (Property p = PROPERTIES(s)[n]; is_listed(p)) {
      V item = !values ? p.key : !keys ? FIELD(a, n) : (inner == IN_HEAP ? array_of<V, V> : owned_array_of<V, V>)((V)p.key, (V)FIELD(a, n));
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
  auto& known = lent_keys[BODY(a)->shape * 0x9e3779b1 >> 24];
  if (LIKELY(known.shape == BODY(a)->shape)) return known.list;
  if (is_prebuilding || SHAPE(BODY(a))->flags & UNIQUE || !is_in_order(a, 0)) [[clang::noinline]] TAIL part_keys(f, self, a, b, c, d);
  V list = part_keys(f, self, a, b, c, d);
  return known = { BODY(a)->shape, list }, list;
}
#include "for_in.h"
SHORTCUT(names_of) {
  NEED(b == 3 && is_record(with_same_keys(a)));
  if (UNLIKELY(dyn_inherits_keys(V_P(a)))) TAIL names_with_inherited(f, self, a, b, c, d);
  TAIL part_lend_keys(f, self, a, b, c, d);
}
// The search may make an index, and a pointer to the shape does not keep its object.
INLINE B has_key(V o, Key key) {
  i64 n = shape_find(SHAPE(BODY(o)), key);
  return keep(o), n >= 0;
}
INLINE B has_only_listed_names(V o) { return is_in_order(o, UNLISTED); }
SHORTCUT(own_symbols) { NEED(has_only_listed_names(a)); return new_list(0); }
SHORTCUT(own_keys) { NEED(has_only_listed_names(a)); TAIL part_keys(f, self, a, b, c, d); }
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
template<B is_method> OUTLINE V search_own(SIX) {
  V o = with_same_keys(is_method ? self : a), name = is_method ? a : b;
  if (UNLIKELY(o == object_prototype)) TAIL search_object_prototype<is_method>(f, self, a, b, c, d);
  NEED((is_record(o) || (is_tagged(o, FUNCTION_TAG, ARGUMENTS_TAG) && !(dyn_state(o) & (EXOTIC | BUILTIN)))) && (is_text(name) || V_is_number(name) || is_tagged(name, SYMBOL_TAG, SYMBOL_TAG)));
  Key key = own_key(name);
  B is_found = LIKELY(SHORT_TAG(o) < ARRAY_TAG) ? has_key(o, key) : own_flags(V_P(o), key) >= 0;
  NEED(is_found || !may_be_unseen(key));
  // A long search that comes again and again is worth a memo.
  if (static u8 turn; SHORT_TAG(o) == OBJECT_TAG && is_atom(key) && !SHAPE(BODY(o))->flags && SHAPE(BODY(o))->count > MAX_UNINDEXED_KEYS && !++turn) remember_if_suited(is_method ? self : a, key);
  return keep(o), boolean(is_found);
}
template<B is_method> static V has_own(SIX) {
  V o = is_method ? self : a, name = is_method ? a : b;
  if (is_next_key(o, name)) return 3;
  // Mostly the program reads it too.
  if (name - IMAGE < CODE - IMAGE && is_tagged(o, OBJECT_TAG, FUNCTION_TAG) && !(SHAPE(BODY(o))->flags & (EXOTIC | BUILTIN)) && !may_be_unseen(name))
    if (Memo* m = first_memo(READS, LAYOUT(BODY(o)), name); is_for(m, LAYOUT(BODY(o)), name)) return boolean(is_own(m));
  TAIL search_own<is_method>(f, self, a, b, c, d);
}
constexpr auto part_has_own = has_own<false>, part_has_own_property = has_own<true>;
SHORTCUT(lookup_getter) {
  NEED(is_plain_name(a) && !may_be_unseen(a));
  for (V o = self; is_record(o) && !is_packed(V_P(o)); o = BODY(o)->proto)
    if (i64 n = shape_find(SHAPE(BODY(o)), a); n >= 0) return PROPERTIES(SHAPE(BODY(o)))[n].flags & ACCESSOR ? +ELEMENT(FIELD(o, n), 0) : 0;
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
SHORTCUT(has_private) { NEED(is_record(a) && b < HEAP); return boolean(has_key(a, b)); }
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
// An object that has only listed names has no internal slots.
SHORTCUT(tagged_text) {
  B is_plain = is_record(self) && !is_packed(V_P(self)) && !(SHAPE(BODY(self))->flags & UNIQUE) && is_in_order(self, 0) && !(SHAPE(BODY(self))->uses & UNLISTED);
  V text = is_plain ? parts.object_text : is_plain_list(self) ? parts.array_text : is_text(self) ? parts.string_text : V_is_number(self) ? parts.number_text : 0;
  NEED(text && !recall(body_of(start_of(self)), parts.tag_symbol));
  return text;
}
SHORTCUT(get_prototype) {
  if (a == object_prototype) return 1;
  NEED(is_object(a) && !(dyn_state(a) & (EXOTIC | BUILTIN)) && body_of(V_P(a))->proto != parts.steps_prototype);
  return body_of(V_P(a))->proto ?: 1;
}
SHORTCUT(object_create) { NEED(!b && (a == 1 || is_tagged(a, OBJECT_TAG, OBJECT_TAG))); return P_V(dyn_create(a)); }
SHORTCUT(freeze) { NEED(is_record(a) ? !is_packed(V_P(a)) : is_plain_list(a)); return dyn_close(V_P(a), READ_ONLY | PERMANENT), a; }
// It takes one source at a time, and may leave the others to the prelude.
SHORTCUT(assign) {
  V keys = with_same_keys(b), count = state.call;
  NEED(count - 1 < 4 && is_record(with_same_keys(a)));
  if (count == 1) return a;
  if (!V_is_ref(b)) {
    state.call = count - 1;
    TAIL part_assign(f, self, a, c, d, 0);
  }
  NEED(is_record(keys) && is_in_order(keys, is_packed(V_P(b)) ? +UNLISTED : ACCESSOR | UNLISTED) && !(SHAPE(BODY(keys))->flags & UNIQUE));
  Shape* s = SHAPE(BODY(keys));
  for (u32 n = 0; n < s->count && !*throwing; n++) {
    Key key = PROPERTIES(s)[n].key;
    if (key == gap_key()) continue;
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
// Of a key that is new.
SHORTCUT(define_property) {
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
  u32 at = (to + 7 * from + except) * 0x9e3779b1 >> 22;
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
INLINE void store_all(P to, P from, u64 count) { copy_bytes(to, from, 8 * count), note_stores(to, 8 * count); }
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
  if (R filled = b->shape == REALM->empty_shape ? shape : SHORT_TAG(to) == OBJECT_TAG ? filled_shape(SHAPE(b), shape) : 0) begin_copy(b, filled, 0, count, spare), store_all(R_P(b->slots), V_P(values), count);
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
// From an object with a shape of its own or with keys on the heap, or process.env, to an empty one. False if that could run code.
OUTLINE B spread_dictionary(V to, V from, Shape* except, u32 spare) {
  Body* b = BODY(to);
  B needs_own_shape = false;
  if (from == environment) from = FIELD(from, 0);
  if (b->shape != REALM->empty_shape || !is_record(from) || is_packed(V_P(from))) return false;
  std::span all(PROPERTIES(SHAPE(BODY(from))), SHAPE(BODY(from))->count);
  u32 flags = 0, count = spare;
  for (Property p : all) if (flags |= p.flags; p.key && !(p.flags & UNLISTED)) count++, needs_own_shape |= key_on_heap(p.key);
  if (flags & ACCESSOR) return false;
  begin_copy(b, b->shape, 0, count, 0);
  if (needs_own_shape && SHAPE(BODY(from))->flags & UNIQUE) {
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
  // A getter may replace the plan, or change the source.
  u8 positions[MAX_SHARED_KEYS];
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

SHORTCUT(code_at) {
  u64 n = V_i64(a);
  NEED(is_text(self) && n < LEN(self));
  i64 code = str_lone_code(V_P(self), n);
  NEED(code >> 10 != 0x36);
  return f64_V(code);
}
SHORTCUT(char_at) { NEED(is_text(self) && (u64)V_i64(a) < LEN(self)); return P_V(str_unit(str_lone_code(V_P(self), V_i64(a)))); }
#define NEED_TEXTS NEED(is_text(self) && is_text(a) && is_position(b))
SHORTCUT(from_code) { NEED(state.call == 1 && V_is_number(a)); return P_V(str_unit(to_int32(V_f64(a)))); }
SHORTCUT(from_point) { NEED(state.call == 1 && i64_V((u16)V_i64(a)) == a); return P_V(str_unit(V_i64(a))); }
SHORTCUT(collate) {
  i64 order = is_text(self) && is_text(a) && !b && !c && !is_prebuilding ? str_collate(V_P(self), V_P(a), 0) : 2;
  NEED(order < 2);
  return i64_V(order);
}
template<B wants_index> OUTLINE V find_far(V s, V part, i64 from) {
  i64 at = str_find_any(V_P(s), V_P(part), from);
  return wants_index ? i64_V(at) : boolean(at >= 0);
}
// Most searches end within 32 characters, and then need no frame and no loop.
template<B wants_index> static V find_text(SIX) {
  NEED_TEXTS;
  i64 from = clamped(b, LEN(self), 0), last = LEN(a) - 1l, places = LEN(self) - from - last;
  if (places <= 0) return wants_index ? f64_V(-1) : 2;
  if (UNLIKELY(last < 0 || IS_WIDE(self) | IS_WIDE(a) || is_rope(self) || is_rope(a))) return find_far<wants_index>(self, a, from);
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
  return i64_V(str_find_last(V_P(self), V_P(a), b ? num_clamp(V_f64(b)) : MAX_LENGTH));
}
MAKER(slice) { NEED(is_text(self) && is_position(a) && is_position(b)); return slice_of<home>(self, relative(a, LEN(self), 0), relative(b, LEN(self), LEN(self))); }
MAKER(substring) {
  NEED(is_text(self) && is_position(a) && is_position(b));
  i64 from = clamped(a, LEN(self), 0), to = clamped(b, LEN(self), LEN(self));
  return slice_of<home>(self, i64_min(from, to), i64_max(from, to));
}
MAKER(trim) {
  NEED(is_text(self));
  i64 from = 0, to = LEN(self);
  while (from < to && is_space(str_code(V_P(self), from))) from++;
  while (from < to && is_space(str_code(V_P(self), to - 1))) to--;
  return to - from == LEN(self) ? self : slice_of<home>(self, from, to);
}
// These get no owned operand.
SHORTCUT(substr) {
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
  if (!a || a == f64_V(10)) return P_V(str_number(V_f64(self)));
  u32 value = to_int32(V_f64(self));
  NEED(V_is_number(a) && V_f64(a) >= 2 && V_f64(a) <= 36 && value == V_f64(self));
  return P_V(num_digits(value, V_f64(a)));
}
SHORTCUT(to_fixed) { NEED(V_is_number(self) && V_is_number(a) && V_f64(a) >= 0 && V_f64(a) <= 100); return P_V(num_fixed(V_f64(self), V_f64(a))); }
template<B upper> OUTLINE V change_letters(SIX) {
  if (IS_WIDE(self)) {
    String whole = text_of(V_P(self));
    whole = upper ? whole.convertToUppercaseWithoutLocale() : whole.convertToLowercaseWithoutLocale();
    if (str_fits(whole.length(), WIDE)) return P_V(str_of(whole));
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
  flatten(self);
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
template<Home, Home> OUTLINE V split_by_pattern(SIX);
MAKER(split) {
  if (!is_text(a)) TAIL split_by_pattern<home, inner>(f, self, a, b, c, d);
  NEED(is_text(self) && LEN(a) && is_position(b));
  flatten(self);
  V out = new_list<home>(home == IN_HEAP ? 6 : OWNED_ROOM);
  i64 from = 0;
  if (LEN(a) == 1 && !b && !(IS_WIDE(self) | IS_WIDE(a)))
    for (i64 at = 0; at < LEN(self); at += 16) {
      if (UNLIKELY(at - from > 128) && (at = str_find_any(V_P(self), V_P(a), at)) < 0) return part_push(out, slice_of<inner>(self, from, LEN(self))), out;
      for (u32 bits = bits_of((Chunk)(CHUNK(DATA(self) + at) == (u8)*DATA(a)) & first_bytes(i64_min(LEN(self) - at, 16))); bits; bits &= bits - 1)
        part_push(out, slice_of<inner>(self, from, at + __builtin_ctz(bits))), from = at + __builtin_ctz(bits) + 1;
      if (at + 16 >= LEN(self)) return part_push(out, slice_of<inner>(self, from, LEN(self))), out;
    }
  for (i64 to = 0, limit = b ? (u32)to_int32(V_f64(b)) : MAX_LENGTH; to >= 0 && LEN(out) < limit; from = to + LEN(a))
    to = str_find_any(V_P(self), V_P(a), from), part_push(out, slice_of<inner>(self, from, to < 0 ? LEN(self) : to));
  return out;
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
  *(Sequence*)bytes = Sequence { { BUFFER_TAG }, size, P_R(data), OWNS_DATA };
  return set_body(bytes + 16, REALM->empty_shape, parts.buffer_prototype, 0, 0), P_V(bytes);
}
// A long text does not fit in the cache, so this reads it once and hopes that it is nearly all ASCII. Otherwise 0.
static V encode_hopefully(P s) {
  constexpr u64 STEP = 2048;
  u64 room = usable_size(LEN(s) + LEN(s) / 32 + 3 * STEP), size = 0;
  if (!has_room(room)) return 0;
  P data = alloc_text(room, false);
  for (u64 from = 0, to; from < LEN(s); from = to) {
    to = LEN(s) - from <= STEP ? LEN(s) : from + STEP - is_pair(s, from + STEP - 1);
    u64 written = size > from + LEN(s) / 32 ? 0 : simdutf::convert_utf16_to_utf8((const char16_t*)CHARS(s) + from, to - from, data + size);
    if (!written) return dealloc(data), 0;
    size += written;
  }
  return buffer_with(data, size);
}
SHORTCUT(buffer_from) {
  if (is_text(a) && IS_WIDE(a) && !is_rope(a) && LEN(a) >= 128 << 10 && LEN(a) < MAX_LENGTH / 2 && (!b || b == parts.utf8_text))
    if (V bytes = encode_hopefully(V_P(a))) return bytes;
  i64 size = size_in_utf8(a, b);
  NEED(size > 0 && size < MAX_LENGTH);
  if (!has_room(size)) TAIL counted<too_long<V, V, V, V, V, V>>(0ul, 0ul, 0ul, 0ul, 0ul, 0ul);
  P data = alloc_text(size, false);
  if (is_rope(a)) encode_rope(data, size, V_P(a));
  else std::ignore = IS_WIDE(a) ? simdutf::convert_valid_utf16_to_utf8((const char16_t*)DATA(a), LEN(a), data) : simdutf::convert_latin1_to_utf8(DATA(a), LEN(a), data);
  return buffer_with(data, size);
}

// Patterns. See "preparePattern" in runtime/open/parts.js.

enum { PATTERN, LAST_INDEX, PATTERN_CODE, PATTERN_FLAGS };
enum { IS_GLOBAL = 1, IS_STICKY = 2, IS_UNICODE = 4, HAS_INDICES = 8, IS_FOREIGN = 16, IS_UNPREPARED = 32, HAS_NAMES = 64 };
// An owned string may be gone when RegExp.$1 is read. So "piece" says where the characters are: in "text", or else on the desk.
static struct { V text; Sequence piece; u32 groups; i32 registers[RE_REGISTERS]; } latest_match;
static_assert(sizeof DESK.matched >= MAX_COPIED + 32);
INLINE void dyn_matched(V s, u64 groups) {
  latest_match.groups = groups = std::min(groups, RE_REGISTERS / 2);
  // A wider load would have to wait for the stores of the matcher.
#pragma nounroll
  for (u64 n = 0; n < 2 * groups; n++) latest_match.registers[n] = ((volatile i32*)state.re_registers)[n];
  V whole = EXTRA(s) & VIEW ? (flatten(s), OWNER(s)) : s;
  if (HEADER(whole) & IS_PILED) fits_text(LEN(s) << IS_WIDE(s)) ? whole = 0, copy_chunks(DESK.matched, DATA(s), LEN(s) << IS_WIDE(s)) : (void)unowned(V_P(whole));
  latest_match.piece = *(Sequence*)s;
  if (latest_match.text != whole) part_store((V)&latest_match.text, whole);
}
template<Home home, Home inner> static V latest_captures(V s, u32 room) {
  V out = new_list<home>(latest_match.groups + room);
  for (const i32* at = latest_match.registers; LEN(out) < latest_match.groups; at += 2) part_push(out, at[1] < 0 ? 0 : slice_of<inner>(s, at[0], at[1]));
  return out;
}
static V latest_subject(void) {
  P piece = (P)&latest_match.piece;
  V s = P_V(!LEN(piece) ? EMPTY : latest_match.text ? str_view(V_P(latest_match.text), DATA(piece), LEN(piece)) : str_new(LEN(piece), IS_WIDE(piece)));
  if (!latest_match.text) memcpy(DATA(s), DESK.matched, LEN(piece) << IS_WIDE(piece));
  return s;
}
// The captures, the position and the text, as a replacer takes them.
static V dyn_latest_match(void) {
  V s = latest_subject(), out = latest_captures<IN_HEAP, IN_HEAP>(s, 2);
  return part_push(out, f64_V(latest_match.registers[0])), part_push(out, latest_match.groups ? s : 0), out;
}
// Each literal is a copy of an object that the program never sees.
INLINE V copy_of_pattern(V first) { return new_object(shapes.regexp, 4, with((V)FIELD(first, 0), f64_V(0), (V)FIELD(first, 2), (V)FIELD(first, 3)), parts.regexp_prototype); }
COUNTED(pattern, V at, V index) {
  part_store(at, helper(PATTERN_AT, index));
  return *throwing ? 0 : has_shape(UNTYPED(V, at), shapes.regexp) ? copy_of_pattern(UNTYPED(V, at)) : helper(PATTERN_AT, index);
}
static V part_pattern(V at, V index) {
  if (UNLIKELY(!has_shape(UNTYPED(V, at), shapes.regexp))) TAIL counted<pattern_counted>(at, index);
  return copy_of_pattern(UNTYPED(V, at));
}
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
INLINE u32 flags_of_pattern(V re) { return has_shape(re, shapes.regexp) && BODY(re)->proto == parts.regexp_prototype && V_is_number(FIELD(re, LAST_INDEX)) ? V_i64(FIELD(re, PATTERN_FLAGS)) : IS_FOREIGN; }
OUTLINE V prepare_pattern(SIX) {
  auto [call, args] = std::pair { state.call, state.arguments };
  helper(PREPARE_PATTERN, is_text(self) ? a : self);
  PROPAGATE;
  state.call = call, state.arguments = args;
  SLOWLY;
}
#define NEED_PATTERN(re, refused) \
  u32 flags = flags_of_pattern(re); \
  if (UNLIKELY(flags & IS_UNPREPARED)) TAIL prepare_pattern(f, self, a, b, c, d); \
  NEED(!(flags & (IS_FOREIGN | (refused))))
// The address of the matcher and the number of groups are above the flags, so the code is not touched.
INLINE B search(V re, V s, i64 from, u32 flags) {
  P code = V_P(FIELD(re, PATTERN_CODE));
  u32 compiled = V_i64(FIELD(re, PATTERN_FLAGS)) >> 8;
  if (UNLIKELY(!compiled) && (compiled = UNTYPED(u32, DATA(code) + 4ul * (LEN(code) - 1))) && !is_prebuilding)
    FIELD(re, PATTERN_FLAGS) = i64_V(V_i64(FIELD(re, PATTERN_FLAGS)) + 256l * compiled);
  i64 sticky = !!(flags & IS_STICKY), at = compiled ? generated<i64>(compiled, s, from, sticky) : re_search(code, V_P(s), from, sticky);
  return at >= 0 && (dyn_matched(s, V_i64(FIELD(re, PATTERN_FLAGS)) >> 40), true);
}
OUTLINE B advance(V re, V s, u32 flags) {
  if (!(flags & (IS_GLOBAL | IS_STICKY))) return search(re, s, 0, 0);
  i64 from = clamped(FIELD(re, LAST_INDEX), MAX_LENGTH, 0);
  B found = search(re, s, from - (flags & IS_UNICODE && from && is_pair(V_P(s), from - 1)), flags);
  return FIELD(re, LAST_INDEX) = f64_V(found ? state.re_registers[1] : 0), found;
}
template<Home home, Home inner> INLINE V latest_match_list(V s) {
  B is_near = home == IN_REGION && latest_match.groups < 24;
  V out = latest_captures<home, inner>(s, 3 * is_near);
  // Its slots may take the end of its room.
  P slots = is_near ? DATA(out) + 2 * (EXTRA(out) -= 3 << 2) : alloc(24);
  with(f64_V(latest_match.registers[0]), s, 0ul)(slots);
  return note_store(V_P(out) + 24), set_body(V_P(out) + 16, shapes.match, REALM->array, P_R(slots), 3 << 1 | !is_near), out;
}
template<Home home, Home inner> static V execute(V re, V s, u32 flags) { return advance(re, s, flags) ? latest_match_list<home, inner>(s) : 1; }
// See matches.h.
OUTLINE V execute_named(SIX);
template<B is_all> OUTLINE V replace_by_calls(SIX);
constexpr u32 MAX_REPLACED_GROUPS = 16;
SHORTCUT(test) { NEED(is_text(a)); NEED_PATTERN(self, 0); return boolean(UNLIKELY(flags & (IS_GLOBAL | IS_STICKY)) ? advance(self, a, flags) : search(self, a, 0, 0)); }
MAKER(exec) {
  NEED(is_text(a));
  NEED_PATTERN(self, HAS_INDICES);
  if (UNLIKELY(flags & HAS_NAMES)) TAIL execute_named(f, self, a, b, c, d);
  return execute<home, inner>(self, a, flags);
}
INLINE i64 behind_match(void) { return i64_max(state.re_registers[1], state.re_registers[0] + 1); }
template<Home home, Home inner> OUTLINE V split_by_pattern(SIX) {
  NEED(is_text(self) && !b);
  NEED_PATTERN(a, 0);
  NEED(look(a, parts.split_symbol) == parts.regexp_split);
  V out = new_list<home>(home == IN_HEAP ? 6 : OWNED_ROOM);
  if (!LEN(self) && search(a, self, 0, 0)) return out;
  i64 from = 0;
  for (i64 at = 0; search(a, self, at, 0) && (at = state.re_registers[0]) < LEN(self);) {
    if (state.re_registers[1] == from && ++at) continue;
    part_push(out, slice_of<inner>(self, from, at)), at = from = state.re_registers[1];
    for (const i32* range = latest_match.registers; (range += 2) < latest_match.registers + 2 * latest_match.groups;) part_push(out, range[1] < 0 ? 0 : slice_of<inner>(self, range[0], range[1]));
  }
  return part_push(out, slice_of<inner>(self, from, LEN(self))), out;
}
OUTLINE V all_matches(V re, V s) {
  if (FIELD(re, LAST_INDEX) = f64_V(0); !search(re, s, 0, 0)) return 1;
  V out = new_list(6);
  do part_push(out, slice_of(s, state.re_registers[0], state.re_registers[1]));
  while (search(re, s, behind_match(), 0));
  return out;
}
MAKER(match) {
  NEED(is_text(self));
  NEED_PATTERN(a, flags & IS_GLOBAL ? IS_STICKY : HAS_INDICES);
  NEED(look(a, parts.match_symbol) == parts.regexp_match && look(a, parts.exec_key) == parts.regexp_exec);
  if (UNLIKELY((flags & (HAS_NAMES | IS_GLOBAL)) == HAS_NAMES)) TAIL execute_named(f, self, a, b, c, d);
  return flags & IS_GLOBAL ? all_matches(a, self) : execute<home, inner>(a, self, flags);
}
SHORTCUT(search) {
  NEED(is_text(self));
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
// From the first match on, which is in the registers. Null if that is too long, or for a template with more than "$$", "$&" and groups of one digit.
OUTLINE P replace_matches(V s, V target, V given, B all) {
  i32* range = state.re_registers;
  P how = V_P(given);
  if (UNLIKELY(LEN(s) > 4096 || STRESSING) && !all && !LEN(how) && (!range[0] || range[1] == LEN(s)) && is_being_used_up(V_P(s), LEN(s) - range[1] + range[0], range[0]))
    return V_P(slice_of(s, range[0] ? 0 : range[1], range[0] ?: LEN(s)));
  i64 start = text_begin(), at = start, from = 0, groups = is_text(target) ? 1 : latest_match.groups, first_sign = str_find(how, str_unit('$'), 0);
  auto copy = [&](P whole, i64 from, i64 to) __attribute__((always_inline)) { at = text_copy_range(at, whole, from, to); };
  auto finds_next = [&] {
    if (!is_text(target)) return search(target, s, behind_match(), 0);
    return range[0] = str_find(V_P(s), V_P(target), from), range[1] = range[0] + LEN(target), range[0] >= 0;
  };
  do {
    i64 done = 0;
    copy(V_P(s), from, range[0]), from = range[1];
    for (i64 sign = first_sign; sign >= 0; sign = str_find(how, str_unit('$'), done = sign + 2)) {
      i64 c = sign + 1 < LEN(how) ? str_code(how, sign + 1) : 0, n = c == '&' ? 0 : c - '0';
      if (c != '$' && c != '&' && (n < 1 || n >= groups || groups > 10)) return text_reset(start), nullptr;
      copy(how, done, sign + (c == '$'));
      if (c != '$' && range[2 * n] >= 0) copy(V_P(s), range[2 * n], range[2 * n + 1]);
    }
    copy(how, done, LEN(how));
  } while (all && finds_next());
  return copy(V_P(s), from, LEN(s)), text_end(start, at);
}
template<B all> static V replace(SIX) {
  NEED(is_text(self) && (is_text(b) || can_call(b)));
  B goes_on = all;
  if (is_text(a)) {
    i64 at = str_find(V_P(self), V_P(a), 0);
    if (at < 0) return self;
    NEED(LEN(a));
    state.re_registers[0] = at, state.re_registers[1] = at + LEN(a);
  } else {
    NEED_PATTERN(a, IS_STICKY);
    NEED((!all || flags & IS_GLOBAL) && (is_text(f) || look(a, parts.replace_symbol) == parts.regexp_replace));
    if ((goes_on = flags & IS_GLOBAL)) FIELD(a, LAST_INDEX) = f64_V(0);
    if (!search(a, self, 0, 0)) return self;
    if (!is_text(b) && !(flags & HAS_NAMES) && latest_match.groups <= MAX_REPLACED_GROUPS) TAIL replace_by_calls<all>(f, self, a, b, c, d);
  }
  P out = is_text(b) ? replace_matches(self, a, b, goes_on) : 0;
  NEED(out);
  return P_V(out);
}
constexpr auto part_replace = replace<false>, part_replace_all = replace<true>;

#include "matches.h"
#include "json.h"
#include "paths.h"
#include "tables.h"
#include "dates.h"
#include "boxes.h"
#include "steps.h"
#include "sealed.h"
#include "callbacks.h"
#include "idioms.h"
#include "evaluator.h"

// Its number among the runtime's functions, as link.ts counts them.
static u32 shortcut_of(V f) {
  u64 direct = INFO(f)->direct, count = std::size(state.functions);
  for (u64 n = 0; n < count; n++) if (direct == (u64)state.functions[n] || direct == parts.code - VENEER * (count - n)) return n + 1;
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
    reached(parts.cursor_keys), parts.generator_keys, parts.promise_keys, reached(parts.async_generator_keys), reached(parts.regexp_keys), reached(parts.match_keys),
    reached(parts.index_keys), reached(parts.data_view_keys), reached(parts.view_keys), reached(parts.array_buffer_keys), reached(parts.text_steps_keys),
    reached(parts.protocol_keys), reached(parts.taker_keys), reached(parts.date_keys), reached(parts.matches_keys) };
  environment_handler = parts.environment_handler;
  keys_of_object_prototype = shape_of(R_P(object_prototype))->count;
}
