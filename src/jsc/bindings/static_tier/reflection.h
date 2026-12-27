// clang-format off
// Shortcuts of Object, Reflect and Symbol that look at an object as a whole, or at the attributes of its properties.

INLINE B is_key(V name) { return is_text(name) || V_is_number(name) || is_tagged(name, SYMBOL_TAG, SYMBOL_TAG); }
// Its members are all here. Another built-in has more in the engine, and an exotic prototype that leads to them.
INLINE B is_local(V o) {
  if (!is_object(o)) return false;
  Body* b = body_of(V_P(o));
  return LIKELY(!(SHAPE(b)->flags & (EXOTIC | BUILTIN))) || !(SHAPE(b)->flags & EXOTIC || (b->proto && shape_of(R_P(b->proto))->flags & EXOTIC));
}

static Shape* proxy_shape(void);

// Symbols

SHORTCUT(symbol_for) {
  NEED(is_text(a));
  Body* known = BODY((V)parts.registered_symbols);
  V symbol = a < HEAP ? recall(known, a) : get_by_text(R_P(parts.registered_symbols), V_P(a));
  NEED(V_is_ref(symbol));
  return symbol;
}
SHORTCUT(to_key) { NEED(is_key(a)); return a; }

// Wrappers

// As "wrap" of the prelude. "a" is a number, a boolean or a string.
OUTLINE V new_wrapper(SIX) {
  Shape* s = transition((Shape*)R_P(REALM->empty_shape), parts.primitive_key, 0);
  if (s && is_text(a)) s = transition(s, parts.length_key, UNLISTED | READ_ONLY | PERMANENT);
  NEED(s);
  release_region();
  if (!is_text(a)) return new_object(P_R((P)s), 2, with(a), P_R(start_of(a)));
  V wrapper = new_object(P_R((P)s), LEN(a) > 16 ? 2 : 2 + LEN(a), with(a, i64_V(LEN(a))), REALM->string);
  if (LEN(a) > 16) {
    NEED((s = proxy_shape()) && (s = transition(s, parts.primitive_key, 0)));
    return new_object(P_R((P)s), 3, with(wrapper, (V)parts.long_wrapper, a), 0);
  }
  for (u32 n = 0; n < LEN(a); n++) add_property(BODY(wrapper), 2 * n + 1, P_V(str_unit(str_code(V_P(a), n))), READ_ONLY | PERMANENT);
  return wrapper;
}

// Object.prototype.toString

static struct { R tag, text; } tagged_texts[16];
INLINE auto& known_tag(V tag) { return tagged_texts[(u32)tag * 0x9e3779b1 >> 28]; }
OUTLINE V text_for_tag(V tag) {
  P pieces[] = { R_P(parts.tag_prefix), V_P(tag), str_unit(']') };
  V text = P_V(interned(str_concat(3, pieces)));
  if (tag < HEAP && !is_prebuilding) known_tag(tag) = { tag, text };
  return text;
}
// An object gets these slots when it is made, or never.
OUTLINE V text_for_slots(SIX) {
  V o = with_same_keys(self);
  if (has_atom(o, parts.time_key)) return parts.date_tag;
  if (has_atom(o, parts.error_key)) return parts.error_tag;
  if (has_atom(o, parts.pattern_key)) return parts.pattern_tag;
  NEED(!has_atom(o, parts.primitive_key));
  if (SHAPE(BODY(o))->flags & UNIQUE) SHAPE(BODY(o))->has_plain_tag = true;
  return parts.object_text;
}
INLINE B has_plain_tag(Shape* s) { return s->flags & UNIQUE ? s->has_plain_tag : (s->uses & (UNIQUE | +WITH_SLOT)) == UNIQUE; }
// A dictionary is not watched for this. A hole if it takes a call.
INLINE V tag_of(P o) {
  Body* b = body_of(o);
  if (V tag = recall(b, parts.tag_symbol); LIKELY(tag != HOLE)) return tag;
  if (SHAPE(b)->flags != UNIQUE || shape_search(SHAPE(b), parts.tag_symbol) >= 0) return look_up(P_V(o), parts.tag_symbol);
  return b->proto ? look(b->proto, parts.tag_symbol) : 0;
}
OUTLINE V text_for_any(SIX) {
  if (self < 2) return self ? parts.null_tag : parts.undefined_tag;
  V tag = tag_of(start_of(self));
  if (UNLIKELY(tag)) {
    if (known_tag(tag).tag == tag) return known_tag(tag).text;
    NEED(is_text(tag) && LEN(tag) <= MAX_SHORT_TEXT);
    return text_for_tag(tag);
  }
  if (!V_is_ref(self)) return V_is_number(self) ? parts.number_text : parts.boolean_tag;
  if (SHORT_TAG(self) == STRING_TAG) return parts.string_text;
  NEED(is_tagged(self, OBJECT_TAG, ARGUMENTS_TAG));
  Shape* s = shape_of(V_P(self));
  NEED(!(s->flags & EXOTIC));
  if (SHORT_TAG(self) != OBJECT_TAG) return SHORT_TAG(self) == ARRAY_TAG ? parts.array_text : SHORT_TAG(self) == FUNCTION_TAG ? parts.function_tag : parts.arguments_tag;
  if (s->flags & UNIQUE ? s->has_plain_tag : !(known_summary(s) & WITH_SLOT)) return parts.object_text;
  TAIL text_for_slots(f, self, a, b, c, d);
}
SHORTCUT(tagged_text) {
  if (LIKELY(is_record(self) && has_plain_tag(SHAPE(BODY(self)))))
    if (Memo* m = first_memo(READS, LAYOUT(self + 4), parts.tag_symbol); LIKELY(is_for(m, LAYOUT(self + 4), parts.tag_symbol) && m->where == REALM->undefined)) return parts.object_text;
  TAIL text_for_any(f, self, a, b, c, d);
}

// Prototypes

// Or a hole.
INLINE V plain_prototype(V o) {
  R proto = is_local(o) ? body_of(V_P(o))->proto : R(parts.steps_prototype);
  return proto == parts.steps_prototype ? HOLE : +proto ?: 1;
}
template<B is_method, B converts> static V get_prototype(SIX) {
  V o = is_method ? self : a, proto = plain_prototype(o);
  if (LIKELY(proto != HOLE)) return proto;
  NEED(converts && o >= 2 && !is_object(o));
  return P_V(start_of(o));
}
constexpr auto part_get_prototype = get_prototype<false, true>, part_reflect_prototype = get_prototype<false, false>, part_own_prototype = get_prototype<true, true>;
SHORTCUT(is_prototype_of) {
  if (!is_object(a)) return 2;
  NEED(is_local(self));
  V above = a;
  while ((above = plain_prototype(above)) != self && V_is_ref(above)) {}
  NEED(above != HOLE);
  return boolean(above == self);
}
// The engine may have to hear of it, and what has internal slots may rely on inherited ones.
SHORTCUT(set_prototype) {
  NEED(!the_bridge && is_ordinary(a) && (b == 1 || is_object(b)));
  Body* body = body_of(V_P(a));
  if ((body->proto ?: R(1)) == b) return a;
  NEED(!SHAPE(body)->flags && !(known_summary(SHAPE(body)) & WITH_SLOT));
  for (V above = b; V_is_ref(above); above = body_of(V_P(above))->proto) NEED(above != a);
  dyn_set_prototype(V_P(a), b);
  PROPAGATE;
  return a;
}

// Keys

template<u32 mode> static V own_keys(SIX) {
  NEED(is_ordinary(a));
  squeeze_properties(body_of(V_P(a)));
  u32 summary = known_summary(shape_of(V_P(a)));
  if (mode == WITH_SYMBOLS && !(summary & WITH_SYMBOL)) return new_list(0);
  NEED(mode == WITH_SYMBOLS || !(summary & WITH_SLOT));
  if (mode & WITH_NAMES && SHORT_TAG(a) == OBJECT_TAG && !(summary & (UNLISTED | +WATCHED))) TAIL part_keys(f, self, a, b, c, d);
  // The prelude asks for room first.
  NEED(mode == WITH_SYMBOLS || SHORT_TAG(a) < ARRAY_TAG || LEN(a) <= 1 << 17);
  V list = P_V(list_keys(V_P(a), mode | WITH_UNLISTED));
  return keep(a), list;
}
constexpr auto part_own_names = own_keys<WITH_NAMES>, part_own_symbols = own_keys<WITH_SYMBOLS>, part_own_keys = own_keys<WITH_NAMES | WITH_SYMBOLS>;
SHORTCUT(count_keys) {
  NEED(a == parts.object_keys && is_record(b));
  Shape* s = SHAPE(BODY(b));
  B are_all_listed = s->flags & UNIQUE ? s->has_plain_names : !(known_summary(s) & (UNLISTED | +WATCHED | HAS_GAPS));
  return i64_V(are_all_listed ? s->count : dyn_count_keys(V_P(b)));
}
SHORTCUT(first_names) {
  NEED(is_record(a) && !(SHAPE(BODY(a))->flags & UNIQUE) && is_in_order(a, 0) && !dyn_inherits_keys(V_P(a)));
  TAIL part_lend_keys(f, self, a, b, c, d);
}

// Attributes

SHORTCUT(is_enumerable) {
  NEED(is_ordinary(self) && is_key(a));
  i64 flags = own_flags(V_P(self), own_key(a));
  return keep(self), boolean(!(flags & UNLISTED));
}
static V descriptor_of(V value, u32 flags) {
  V listed = boolean(!(flags & UNLISTED)), removable = boolean(!(flags & PERMANENT));
  if (flags & ACCESSOR) return new_object(parts.accessor_descriptor, 4, with((V)ELEMENT(value, 0), (V)ELEMENT(value, 1), listed, removable));
  return new_object(parts.data_descriptor, 4, with(value, boolean(!(flags & READ_ONLY)), listed, removable));
}
SHORTCUT(describe) {
  NEED(is_ordinary(a) && is_key(b));
  Key key = own_key(b);
  NEED(!may_be_unseen(key));
  P o = V_P(a);
  // A helper that copies a module asks for each of hundreds of keys, so one search has to do.
  B has_only_slots = TAG(o) < ARRAY_TAG && !is_packed(o);
  i64 n = has_only_slots ? shape_find(shape_of(o), key) : -1;
  i64 flags = !has_only_slots ? own_flags(o, key) : n < 0 ? n : PROPERTIES(shape_of(o))[n].flags;
  if (flags < 0) return keep(a), 0;
  // The callers of $describeExport would put one more getter in front of an export that seems writable.
  NEED(c == parts.as_held_text || !may_be_export(a, flags));
  V found = descriptor_of(n < 0 || flags & LAZY ? dyn_own(o, key & 1 ? b : +key) : +SLOT(body_of(o), n), flags);
  return keep(a), found;
}
constexpr auto part_reflect_describe = part_describe;
SHORTCUT(describe_all) {
  NEED(is_in_order(a, WITH_SLOT));
  P keys = dyn_keys(V_P(a), WITH_UNLISTED | WITH_NAMES | WITH_SYMBOLS);
  V all = new_object(REALM->empty_shape, std::clamp<u32>(LEN(keys), 4, MAX_SHARED_KEYS), with());
  for (u32 n = 0; n < LEN(keys); n++) {
    V key = ELEMENT(keys, n);
    u32 flags = own_flags(V_P(a), key);
    V found = descriptor_of(dyn_own(V_P(a), key), flags);
    add_property(BODY(all), key, found, 0);
  }
  return keep(a), all;
}
template<B is_reflected> static V define_property(SIX) {
  NEED(is_tagged(a, OBJECT_TAG, FUNCTION_TAG) && is_key(b) && (b < HEAP ? b != parts.last_index_key : !part_seq(b, parts.last_index_key)));
  // No plan is kept for a descriptor without a prototype.
  if (!is_reflected && is_tagged(c, OBJECT_TAG, OBJECT_TAG) && UNLIKELY(!BODY(c)->proto)) TAIL define_loosely(f, self, a, b, c, d);
  if (UNLIKELY(!dyn_define_plainly(V_P(a), b, c, R_P(parts.descriptor_fields)))) TAIL (is_reflected ? call_slowly : define_loosely)(f, self, a, b, c, d);
  PROPAGATE;
  return keep(a), is_reflected ? 3 : a;
}
constexpr auto part_define_property = define_property<false>, part_reflect_define = define_property<true>;

// Where "dyn_close" has led from a shared shape.
static struct { R from, to; } closed_shapes[32];
INLINE auto& closed_shape(R from) { return closed_shapes[from * SHAPE_FACTOR >> 27]; }
OUTLINE V close_first(V o, u32 flags, R from) {
  B is_shared = !(shape_of(V_P(o))->flags & UNIQUE) && body_of(V_P(o))->shape < UPPER;
  dyn_close(V_P(o), flags);
  if (Body* b = body_of(V_P(o)); is_shared && !(SHAPE(b)->flags & UNIQUE) && !fact_rows && !is_prebuilding) closed_shape(from) = { from, b->shape };
  return o;
}
template<u32 flags> static V restrict_object(SIX) {
  if (!is_object(a)) return a;
  NEED(is_record(a) ? !is_packed(V_P(a)) : is_regular(a) && is_ordinary(a));
  Body* body = (Body*)(a + (SHORT_TAG(a) == ARRAY_TAG ? 16 : 4));
  if (!(~SHAPE(body)->flags & (flags | CLOSED))) return a;
  R from = body->shape.word + flags / READ_ONLY;
  return LIKELY(closed_shape(from).from == from && !(body->shape.word & 2)) ? (set_shape(body, closed_shape(from).to), a) : close_first(a, flags, from);
}
constexpr auto part_freeze = restrict_object<READ_ONLY | PERMANENT>, part_seal = restrict_object<PERMANENT>, part_prevent_extensions = restrict_object<0>;
SHORTCUT(is_frozen) {
  u32 flags = is_object(a) ? shape_of(V_P(a))->flags : READ_ONLY | PERMANENT;
  if (!(~flags & (READ_ONLY | PERMANENT))) return 3;
  NEED(!(flags & (CLOSED | +EXOTIC)));
  return 2;
}
SHORTCUT(is_extensible) { NEED(is_ordinary(a)); return boolean(!(shape_of(V_P(a))->flags & CLOSED)); }

// Copying

// Whether Object.prototype has no say in a store, other than to "__proto__". It is the prototype of "heir".
INLINE B lets_heirs_store(V heir) {
  static u64 checked;
  if (LIKELY(checked == listing_changes + 1)) return true;
  // From here on, a change to it counts.
  Shape* s = shape_of(R_P(object_prototype));
  if (dyn_inherits_keys(V_P(heir)) || s->uses != NONE_LISTED) return false;
  for (Property p : std::span(PROPERTIES(s), s->count)) if (p.flags & (ACCESSOR | READ_ONLY) && p.key != parts.proto_key) return false;
  return checked = listing_changes + 1;
}
// As a spread, where that does the same.
static B assign_at_once(V to, V from) {
  Body* b = BODY(to);
  if (SHAPE(b)->flags || !is_record(from) || is_packed(V_P(from)) || fact_rows) return false;
  // A small patch of a large object is not worth a plan for each pair of shapes.
  if (SHAPE(b)->count > 4 * SHAPE(BODY(from))->count) return false;
  if ((b->proto && (b->proto != object_prototype || !lets_heirs_store(to))) || has_atom(from, parts.proto_key)) return false;
  if (SHAPE(BODY(from))->flags & UNIQUE) return spread_dictionary(to, from, 0, 0, MAX_LATE_KEYS);
  CopyPlan* plan = plan_of(b->shape, BODY(from)->shape, 0);
  if (!plan->result || plan->has_getters) return false;
  begin_copy(b, plan->result, plan->before, plan->after, 0), copy_values(to, plan, R_P(BODY(from)->slots));
  return keep(from), true;
}
// The rest of a pattern with computed keys.
SHORTCUT(copy_except) {
  NEED(BODY(a)->shape == REALM->empty_shape && is_in_order(b, ACCESSOR) && !is_packed(V_P(b)) && is_plain_list(c) && LEN(c) <= 4);
  for (u32 n = 0; n < LEN(c); n++) NEED(is_key(ELEMENT(c, n)));
  Shape* s = SHAPE(BODY(b));
  squeeze_properties(BODY(b));
  i32 left_out[] = { -1, -1, -1, -1 };
  for (u32 n = 0; n < LEN(c); n++) left_out[n] = shape_search(s, own_key(ELEMENT(c, n)));
  if (!(known_summary(s) & (UNLISTED | HAS_GAPS))) begin_copy(BODY(a), REALM->empty_shape, 0, s->count - (left_out[0] >= 0), 0);
  for (u32 n = 0; n < s->count; n++)
    if (auto [key, flags] = PROPERTIES(s)[n]; key && !(flags & UNLISTED) && !is_hidden(key) && !std::ranges::count(left_out, (i32)n)) add_property(BODY(a), key, FIELD(b, n), 0);
  return keep(b), 0;
}
