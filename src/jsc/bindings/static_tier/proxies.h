// clang-format off
// The usual traps of proxies, and the functions of Reflect that they call. runtime/open/objects.js has the rest, and all that a trap may not do.

struct ProxySlots { V target, handler; };
// It has no handler if it is no proxy, or a revoked one.
INLINE ProxySlots proxy_slots(P o) {
  Body* b = (Body*)(o + 4);
  u32 count = TAG(o) <= FUNCTION_TAG && SHAPE(b)->flags & EXOTIC ? SHAPE(b)->count : 0;
  if (count < 2 || PROPERTIES(SHAPE(b))[count - 1].key != parts.handler_key || !V_is_ref(SLOT(b, count - 1))) return {};
  return { SLOT(b, count - 2), SLOT(b, count - 1) };
}
// A function or undefined. A hole if it takes the prelude to tell.
INLINE V trap_in(V handler, Key name) {
  V trap = handler && !is_at_limit() ? look(handler, name) : HOLE;
  return !trap || is_callable(trap) ? trap : HOLE;
}
// Whether any answer of a trap about that key is allowed, since it does not have any of those attributes.
INLINE B is_unbound(V target, Key key, u32 attributes) {
  Shape* s = shape_of(V_P(target));
  if (UNLIKELY(s->flags & (EXOTIC | (attributes & CLOSED)) || key == parts.last_index_key)) return false;
  if (LIKELY(SHORT_TAG(target) == OBJECT_TAG && !s->flags && !(known_summary(s) & (PERMANENT | +WATCHED)))) return true;
  i64 flags = own_flags(V_P(target), key);
  return keep(target), flags < 0 || !(flags & PERMANENT) || !(flags & attributes);
}
RARE void check_trap(Key trap, V target, V name, V value, V result) {
  V values[] = { trap, target, name, value, result };
  enter(R_P(parts.check_trap), 0, std::size(values), values, 0);
}
INLINE V call_get_trap(V trap, ProxySlots proxy, Key key, V receiver) {
  release_region();
  V name = key_value(key), result = call<3>(trap, proxy.handler, proxy.target, name, receiver);
  if (!*throwing && !is_unbound(proxy.target, key, READ_ONLY | ACCESSOR)) check_trap(parts.get_key, proxy.target, name, 0, result);
  return *throwing ? 0 : result;
}
static V get_in_proxy(P o, Key key, V receiver) {
  ProxySlots proxy = proxy_slots(o);
  V trap = trap_in(proxy.handler, parts.get_key);
  if (trap == HOLE || key == parts.last_index_key) return HOLE;
  return trap ? call_get_trap(trap, proxy, key, receiver) : dyn_get_above(proxy.target, key & 1 ? i64_V((i32)key.word >> 1) : +key, receiver);
}
OUTLINE V get_exotic(V v, V key, V site, V, V, V) {
  ProxySlots proxy = proxy_slots(V_P(v));
  V trap = is_hidden(key) || proxy.handler == environment_handler ? 0 : trap_in(proxy.handler, parts.get_key);
  if (!V_is_ref(trap)) TAIL through<get_counted>(v, key, site, 0, 0, 0);
  V result = call_get_trap(trap, proxy, key, v);
  PROPAGATE;
  return result;
}
static V has_in_proxy(P o, Key key) {
  auto [target, handler] = proxy_slots(o);
  V trap = trap_in(handler, parts.has_key);
  if (trap == HOLE || may_be_unseen(key)) return HOLE;
  release_region();
  V name = key_value(key);
  if (!trap) {
    V found = is_ordinary(target) ? boolean(has_slowly(target, name, false)) : HOLE;
    // A circle of prototypes has to overflow the stack, so that must be no tail call.
    return keep(0), found;
  }
  V result = call<2>(trap, handler, target, name);
  if (*throwing || is_true(result)) return 3;
  if (!is_unbound(target, key, PERMANENT | CLOSED)) check_trap(parts.has_key, target, name, 0, 2);
  return 2;
}
// Whether defining a property of "receiver" defines it in "o", and does nothing else.
INLINE B stands_for(V receiver, V o) {
  if (receiver == o) return true;
  auto [target, handler] = is_object(receiver) ? proxy_slots(V_P(receiver)) : ProxySlots {};
  return target == o && !look(handler, parts.describe_key) && !look(handler, parts.define_key);
}
// False if that may take a call or be refused.
static B set_plainly(V o, Key key, V value) {
  if (is_plain_list(o)) {
    u64 n = key_index(key);
    if (n < LEN(o)) return ELEMENT(o, n) = value, true;
    return n == LEN(o) && n < MAX_LENGTH / 16 ? (part_push(o, value), true) : key == parts.length_key && value == i64_V(LEN(o));
  }
  if (SHORT_TAG(o) != OBJECT_TAG || !is_changeable(SHAPE(BODY(o))) || may_be_unseen(key) || is_protocol_key(key)) return false;
  i64 n = find_unless_next(SHAPE(BODY(o)), key);
  B is_done = n < 0 ? add_plainly(BODY(o), key, value, false) : replace_plainly(BODY(o), n, value);
  return keep(o), is_done;
}
static V set_in_proxy(P o, Key key, V value, V receiver, B may_refuse) {
  auto [target, handler] = proxy_slots(o);
  V trap = trap_in(handler, parts.set_key);
  release_region();
  if (!V_is_ref(trap)) return !trap && stands_for(receiver, target) && set_plainly(target, key, value) ? boolean(true) : HOLE;
  V name = key_value(key), result = call<4>(trap, handler, target, name, value, receiver);
  if (*throwing) return 0;
  B is_done = is_true(result);
  if (is_done ? !is_unbound(target, key, READ_ONLY | ACCESSOR) : !may_refuse) check_trap(parts.set_key, target, name, value, boolean(is_done));
  return boolean(is_done);
}
// Or null.
static Shape* proxy_shape(void) {
  static R known;
  if (LIKELY(known)) return (Shape*)R_P(known);
  Shape* s = transition((Shape*)R_P(REALM->empty_shape), 0, EXOTIC ^ DECOY);
  for (Key key : { parts.target_key, parts.handler_key }) if (s) s = transition(s, key, 0);
  return known = P_R((P)s), s;
}
SHORTCUT(proxy_new) {
  NEED(new_target() == f && is_object(a) && !is_callable(a) && is_object(b) && proxy_shape());
  return new_object(P_R((P)proxy_shape()), 2, with(a, b), 0);
}

// Reflect

// What a read finds without a call, or a hole.
INLINE V peek(V o, Key key) {
  if (SHORT_TAG(o) >= ARRAY_TAG && (key & 1 || key == parts.length_key)) return own_element(V_P(o), key);
  if (!is_atom(key)) return get_unremembered(V_P(o), key);
  if (key == parts.length_key) return HOLE;
  // "look_up" does not see what an array among the prototypes makes of those.
  V found = remembered(o, key);
  return LIKELY(found != HOLE) || spells_number(R_P(key)) ? found : look_up(o, key);
}
SHORTCUT(get_reflected) {
  NEED(is_tagged(a, OBJECT_TAG, ARRAY_TAG) && is_key(b));
  Key key = own_key(b);
  V found = may_be_unseen(key) ? HOLE : peek(a, key);
  NEED(found != HOLE);
  return found;
}
SHORTCUT(has_reflected) {
  NEED(is_ordinary(a) && is_key(b));
  Key key = own_key(b);
  NEED(!may_be_unseen(key));
  V found = peek(a, key);
  if (!found) found = search_chain(V_P(a), key, [](Body*, u32) { return 1ul; }, [] { return 0ul; }, [] { return (V)HOLE; });
  NEED(found != HOLE);
  return boolean(found != 0);
}
SHORTCUT(set_reflected) {
  NEED(is_object(a) && is_key(b) && (state.call < 4 || stands_for(d, a)) && set_plainly(a, own_key(b), c));
  return 3;
}
SHORTCUT(delete_reflected) {
  NEED(is_record(a) && !is_declared(V_P(a)) && is_key(b));
  Key key = own_key(b);
  NEED(!may_be_unseen(key));
  B is_gone = remove_own(V_P(a), key);
  PROPAGATE;
  return keep(a), boolean(is_gone);
}
constexpr auto part_delete_quietly = part_delete_reflected;
constexpr u32 MAX_REFLECTED = 12;
OUTLINE V construct_reflected(V f, V list, V target) {
  V given[MAX_REFLECTED];
  for (u32 n = 0; n < LEN(list); n++) given[n] = ELEMENT(list, n);
  return call_on(f, 0, LEN(list), given, target);
}
// A target without a prototype needs `afterConstruction`.
OUTLINE V construct_without_mold(V f, V self, V a, V b, V c, V d) {
  NEED(is_tagged(look(c, REALM->prototype_key), OBJECT_TAG, OBJECT_TAG));
  TAIL within_frame<CONSTRUCT_FRAME, construct_reflected>(f, self, a, b, c, d);
}
SHORTCUT(reflect_construct) {
  V target = state.call > 2 ? c : a;
  NEED(is_of_part(a) && dyn_is_constructor(a) && dyn_is_constructor(target) && !is_stack_low());
  NEED(is_tagged(b, ARRAY_TAG, ARGUMENTS_TAG) && !(list_flags(V_P(b)) & IRREGULAR));
  NEED(LEN(b) <= MAX_REFLECTED);
  for (u32 n = 0; n < LEN(b); n++) NEED(ELEMENT(b, n) != HOLE);
  if (UNLIKELY(target != a && !fits(mold_of(target), target))) TAIL construct_without_mold(f, self, a, b, c, d);
  TAIL within_frame<CONSTRUCT_FRAME, construct_reflected>(f, self, a, b, target, d);
}

static V new_bigint(i128);
INLINE P words_in(V bigint);
// A BigInt64Array or BigUint64Array of runtime/system/views.js. It has no words if it is none, or if its handler has to do everything.
struct BigView { V target; P words; B is_signed; };
INLINE BigView big_view(V v) {
  Body* b = (Body*)(v + 4);
  if (TAG(V_P(v)) != OBJECT_TAG || !(SHAPE(b)->flags & EXOTIC) || SHAPE(b)->count < 4 || PROPERTIES(SHAPE(b))[2].key != parts.words_key) return {};
  if (!SLOT(b, 3) || !has_tag(SLOT(b, 2), I32_TAG, I32_TAG)) return {};
  return { SLOT(b, 0), V_P(SLOT(b, 2)), SLOT(b, 3) == boolean(true) };
}
// Of a list of what its slots have.
static P dyn_big_view(P list) {
  static R shape;
  if (!shape) {
    Shape* s = proxy_shape();
    for (Key key : { parts.words_key, parts.is_signed_key, parts.make_real_key }) if (s) s = transition(s, key, 0);
    if (!(shape = P_R((P)s))) return list;
  }
  return V_P(new_object(shape, 5, [=](P at) { memcpy(at, DATA(list), 5 * sizeof(V)); }, 0));
}
static V big_view_length(V v) {
  BigView view = big_view(v);
  return view.words && !shape_of(V_P(view.target))->count ? i64_V(LEN(view.words) / 2) : HOLE;
}
OUTLINE V get_exotic_element(V v, V name, u64 n, V, V, V) {
  BigView view = big_view(v);
  if (!view.words) TAIL get_by_integer(v, name, n, 0, 0, 0);
  if (n >= LEN(view.words) / 2) return 0;
  u64 word = UNTYPED(u64, BYTES_OF(view.words) + 8 * n);
  return new_bigint(view.is_signed ? (i128)(i64)word : (i128)word);
}
static V big_view_member(P o, Key key) {
  BigView view = big_view(P_V(o));
  if (!view.words) return HOLE;
  if (key & 1) return get_exotic_element(P_V(o), 0, (i32)key >> 1, 0, 0, 0);
  if (key == parts.length_key) return big_view_length(P_V(o));
  // No number starts with a small letter.
  B is_name = is_atom(key) && key != parts.last_index_key && is_text(key) && LEN(V_P(key)) && str_code(V_P(key), 0) >= 'a';
  return is_name ? dyn_get_above(view.target, key, P_V(o)) : HOLE;
}
static B set_exotic_element(V v, u64 n, V value) {
  BigView view = big_view(v);
  if (!view.words || n >= LEN(view.words) / 2 || !is_bigint(value)) return false;
  return UNTYPED(u64, BYTES_OF(view.words) + 8 * n) = big_word(words_in(value), 0), true;
}
