// clang-format off
// for...in over an object whose prototypes have listed keys, as those of most classes from before ES6 do.

// The names that a loop gets for objects of a shape, whose prototype has the watched shape "above". It holds until "listing_changes" does.
// That also happens before the address of such a shape is used again, so no entry has to keep a prototype.
// "last" is where "is_next_inherited" has last found one.
static struct Listing { R shape; u32 above; R names; u32 last; u64 changes; } listings[64];
constexpr u32 MAX_INHERITED_KEYS = 512;
// An entry outlives that shape, so it must not look like its address.
INLINE u32 number_of_shape(P proto) { return std::rotr(BODY(proto)->shape.word, 2); }
static_assert(1ul << 30 <= HEAP && alignof(Shape) >= 4);
INLINE Listing& listing_for(R shape, u32 above) { return listings[(shape * 0x85ebca6b + above) * 0x9e3779b1 >> 26]; }
INLINE Listing* find_listing(R shape, P proto) {
  Listing& known = listing_for(shape, number_of_shape(proto));
  return known.shape == shape && known.above == number_of_shape(proto) && known.changes == listing_changes ? &known : 0;
}
static V remember_listing(R shape, P proto, V names) {
  if (!is_prebuilding) listing_for(shape, number_of_shape(proto)) = { shape, number_of_shape(proto), names, 0, listing_changes };
  return names;
}
// A listing only pays for a prototype that is asked for again and again. "asked" has a few bits of its address.
constexpr u32 LOOPS_UNTIL_LISTED = 8;
static B is_listed_often(P proto) {
  static struct { u8 asked, loops; } rows[64];
  u32 hash = (u32)P_R(proto) * 0x9e3779b1 >> 20;
  auto& row = rows[hash / 64];
  if (row.asked != hash % 64) row = { (u8)(hash % 64), 0 };
  return !(row.loops = (row.loops + 1) % LOOPS_UNTIL_LISTED);
}
// What an empty object with this prototype would list. Undefined if that is left to the prelude.
static V inherited_names(P proto, B is_worth_it = false) {
  if (Listing* known = find_listing(REALM->empty_shape, proto)) return known->names;
  if (!is_worth_it && !is_listed_often(proto)) return 0;
  limit_retired_shapes();
  u64 count = 0, depth = 0;
  for (P o = proto; o; o = R_P(BODY(o)->proto)) {
    Shape* s = SHAPE(BODY(o));
    if (TAG(o) != OBJECT_TAG || s->flags & EXOTIC || is_packed(o) || is_framed(P_V(o)) || ++depth > 16 || (count += s->count) > MAX_INHERITED_KEYS) return 0;
    // Indices would come first.
    if (summary_of(s) & WATCHED) return 0;
  }
  V names = new_list(count);
  for (P o = proto; o; o = R_P(BODY(o)->proto)) {
    watch(BODY(o));
    Shape* s = SHAPE(BODY(o));
    s->uses = std::max(s->uses, SOME_LISTED);
    for (Property p : std::span(PROPERTIES(s), s->count)) {
      if (!is_listed(p)) continue;
      P holder = proto;
      while (holder != o && shape_find(SHAPE(BODY(holder)), p.key) < 0) holder = R_P(BODY(holder)->proto);
      if (holder == o) ELEMENT(names, LEN(names)++) = p.key;
    }
  }
  return remember_listing(REALM->empty_shape, proto, names);
}
OUTLINE V list_with_inherited(SIX) {
  NEED(!is_packed(V_P(a)) && is_in_order(a, 0));
  P proto = R_P(BODY(a)->proto);
  V inherited = inherited_names(proto);
  NEED(inherited);
  Shape* s = SHAPE(BODY(a));
  if (!s->count) return inherited;
  V names = new_list(s->count + LEN(inherited));
  for (Property p : std::span(PROPERTIES(s), s->count)) if (is_listed(p)) ELEMENT(names, LEN(names)++) = p.key;
  for (u32 n = 0; n < LEN(inherited); n++) if (V name = ELEMENT(inherited, n); shape_find(s, name) < 0) ELEMENT(names, LEN(names)++) = name;
  return keep(a), keep(inherited), s->flags & UNIQUE ? names : remember_listing(BODY(a)->shape, proto, names);
}
// Of a record.
OUTLINE V names_with_inherited(SIX) {
  if (Listing* known = is_packed(V_P(a)) ? 0 : find_listing(BODY(a)->shape, R_P(BODY(a)->proto))) return known->names;
  TAIL list_with_inherited(f, self, a, b, c, d);
}
// As in the engine, indices from 0 on only become strings when the loop gets to them. Undefined if there are few, or a gap, or many other keys.
#define MAX_LISTED_POSITIONS (STRESSING ? 64u : 1024u)
OUTLINE V positions_and_names(P o) {
  Shape* s = shape_of(o);
  u64 count = TAG(o) >= ARRAY_TAG ? LEN(o) : 0, others = 0;
  if (s->flags & (EXOTIC | BUILTIN) || count >= 1 << 29 || (is_list(o) && std::ranges::count((V*)DATA(o), (V*)DATA(o) + count, HOLE))) return 0;
  for (Property p : std::span(PROPERTIES(s), s->count))
    if (p.key == 2 * count + 1 && is_listed_name(p)) count++;
    else if (++others > MAX_LISTED_POSITIONS || (is_listed_name(p) && key_position(p.key) < UINT32_MAX)) return 0;
  if (count <= MAX_LISTED_POSITIONS) return 0;
  release_region();
  V inherited = dyn_inherits_keys(o) ? inherited_names(R_P(body_of(o)->proto), true) : new_list(0), names = new_list(others);
  if (!inherited) return 0;
  for (Property p : std::span(PROPERTIES(s), others ? s->count : 0))
    if (is_listed_name(p) && key_position(p.key) == UINT32_MAX) part_push(names, key_value(p.key));
  for (u32 n = 0; n < LEN(inherited); n++) {
    V name = ELEMENT(inherited, n);
    // A typed array hides the names of all numbers.
    if (is_typed(o) && LEN(name) && strchr("-0123456789IN", str_code(V_P(name), 0))) return 0;
    if (own_flags(o, name) < 0) part_push(names, name);
  }
  return keep(P_V(o)), keep(inherited), positions_before(count, names);
}
// Whether a record is sure to inherit a listed key that is this very string. A loop asks for them in order, but passes those that are shadowed.
constexpr u32 MAX_PASSED_NAMES = 16;
INLINE B is_next_inherited(V o, V name) {
  Listing* known = is_packed(V_P(o)) || !BODY(o)->proto ? 0 : find_listing(REALM->empty_shape, R_P(BODY(o)->proto));
  if (!known) return false;
  P names = R_P(known->names);
  for (u32 n = known->last, left = std::min<u32>(LEN(names), MAX_PASSED_NAMES); left; left--)
    if (n = n + 1 < LEN(names) ? n + 1 : 0; ELEMENT(names, n) == name) return known->last = n, true;
  return false;
}
// False if it takes the prelude to tell.
INLINE B inherits_listed(V o, Key key) {
  auto is_enumerable = [](Body* b, u32 n) -> B { return !(PROPERTIES(SHAPE(b))[n].flags & UNLISTED); };
  auto no = []() -> B { return false; };
  B is_found = search_chain(R_P(body_of(V_P(o))->proto), key, is_enumerable, no, no);
  return keep(o), is_found;
}
