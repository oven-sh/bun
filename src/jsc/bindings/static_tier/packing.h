// clang-format off
// Structs that nobody has declared: the build guesses them from a profile. See "Packing" in DESIGN.md. src/parts/packing.ts is the other side.

// What a recording notes about the objects that have had one shape from the start. It takes a row of the facts, and the types of the fields take more.
// "detours" counts the fields that packing would make slower to get at. "peak" is the most that were alive at once.
struct Sightings { u32 name, from, made, changed, uses, detours, peak; };
constexpr u32 TYPES_IN_ROW = 16;
static Sightings* sightings_of(const Shape* s, B adds = false) {
  return s->flags || !s->declared || !s->name || state.counting.cause ? 0 : (Sightings*)row_at(s->name, ~0u, adds);
}
INLINE void add_up(u32& count, u32 more) { count += count >> 31 ? 0 : more; }
static void note_type(const Shape* s, u32 n, V value) {
  if (Facts* row = row_at(s->name, ~1u - n / TYPES_IN_ROW, true)) observe_bits(UNTYPED(u32, (P)row + 8 + n % TYPES_IN_ROW / 2 * 4), (u32)(u16)type_of_value(value) << n % 2 * 16);
}
RARE void note_detours(const Shape* s, u32 count) { if (Sightings* seen = sightings_of(s)) add_up(seen->detours, count); }
RARE void note_change(const Shape* s) { if (Sightings* seen = sightings_of(s)) add_up(seen->changed, 1); }
// An object that gets another key is unpacked. Its shape is then not the one that the recording has seen, so each use of it misses.
static void note_grown(const Shape* s) {
  constexpr u32 MAX_ADDED = 4;
  for (u32 n = 0; n < MAX_ADDED && s && !s->flags && s->count; n++)
    if (Sightings* seen = (s = (Shape*)R_P(s->parent)) ? sightings_of(s) : 0) return add_up(seen->detours, 1);
}
// Without facts, the key is computed. The value of a read is a hole.
static void note_field(Facts* facts, V v, Key key, V value) {
  Shape* s = is_tagged(v, OBJECT_TAG, OBJECT_TAG) ? shape_of(V_P(v)) : 0;
  Sightings* seen = s ? sightings_of(s) : 0;
  if (!seen) return note_grown(s);
  i64 n = key ? shape_find(s, key) : -1;
  if (value != HOLE) n < 0 ? note_change(s) : note_type(s, n, value);
  if (n < 0 || !facts) return add_up(seen->detours, 1);
  add_up(seen->uses, 1), facts->kinds |= 1u << (31 - s->name % SHAPE_BITS);
}
INLINE StringView view_of(P);
RARE void add_to_profile(const char* suffix, StringBuilder& line);
// Of a finished literal or instance.
static V part_noting_made(V o) {
  Shape* s = shape_of(V_P(o));
  Sightings* seen = fact_rows ? sightings_of(s, true) : 0;
  if (!seen) return 0;
  for (u32 n = 0; n < s->count; n++) note_type(s, n, SLOT(body_of(V_P(o)), n));
  if (!seen->made) {
    StringBuilder line;
    line.append('[', s->name, ',', (u32)is_of_struct(s));
    for (Property p : std::span(PROPERTIES(s), s->count)) line.append(','), line.appendQuotedJSONString(is_atom(p.key) && is_text(p.key) ? view_of(R_P(p.key)).toString() : emptyString());
    line.append("]\n"_s), add_to_profile(".shapes", line);
  }
  return add_up(seen->made, 1), 0;
}
// After the marking. Large heaps are counted less often.
template<typename Each> RARE void note_survivors(Each each_survivor) {
  static i64 credit;
  if ((credit = std::min(credit + (1 << 17), 1l << 18)) < 0) return;
  HashMap<const Shape*, u32> counts;
  each_survivor([&](P p) { if (credit--, TAG(p) == OBJECT_TAG) counts.add(shape_of(p), 0).iterator->value++; });
  for (auto [s, count] : counts) if (Sightings* seen = sightings_of(s)) seen->peak = std::max(seen->peak, count);
}

// Makes it an ordinary object at the same address. An earlier result of "body_of" is then no longer its own.
OUTLINE void unpack(P o) {
  const Declaration& d = declaration_for(o);
  if (shape_of(o)->flags != DECLARED || shape_of(o)->count != d.count || body_of(o)->room) die("the body of a packed object has changed");
  R shape = undeclared((Shape*)R_P(d.plain)), proto = body_of(o)->proto;
  P slots = alloc(8 * d.count + 8);
  for (u32 n = 0; n < d.count; n++) UNTYPED(V, slots + 8 * n) = value_in(o, d.fields[n]);
  HEADER(o) &= ~(struct_bits(o) | IS_BODILESS), memset(o + 4, 0, d.size - 4);
  *body_of(o) = { shape, proto }, set_slots(body_of(o), slots, d.count + 1);
}

// Whether nothing else has what "new f" has just returned. Then a copy can take its place.
INLINE B is_unseen(V o, V f) { return declaration_of(f) & HIDES_THIS && is_of_struct(shape_of(V_P(o))) && structs_without_setters[shape_of(V_P(o))->declared]; }
static V part_noting_instance_made(V o, V f, V key) {
  if (Facts* facts = facts_at((u64)__builtin_return_address(0), key)) vote(facts, is_unseen(o, f) ? (part_noting_made(o), shape_of(V_P(o))->name) : 0);
  return 0;
}
// For code that makes the copy itself, and has checked the keys. Gives its room, or 0.
static V part_packed_like(V o, V f, V declaration) {
  const Declaration& d = *(Declaration*)declaration;
  Body* b = (Body*)(o + 4);
  return is_unseen(o, f) && !SHAPE(b)->flags && SHAPE(b)->count == d.count ? new_packed<IN_HEAP>(d, d.shape, b->proto) : 0;
}
// Returns whether the value fits. A new object needs no cards.
INLINE B put_in_new(P at, const Field& field, V value) {
  if (field.size == 8) return UNTYPED(V, at) = value, true;
  if (field.size == 1) return *at = value, value < 4;
  if (field.type == TYPE_INT) return i64_V(UNTYPED(i32, at) = V_i64(value)) == value;
  return !V_is_number(value) && (UNTYPED(R, at) = value, true);
}
// The search of the stack may still find the copy.
RARE V stay_unpacked(V o, V copy, V size) { return memset(V_P(copy) + 20, 0, size - 20), o; }
static V part_pack(V o, V f, V declaration) {
  const Declaration& d = *(Declaration*)declaration;
  Body* b = (Body*)(o + 4);
  if (!is_unseen(o, f) || SHAPE(b)->flags || SHAPE(b)->count != d.count || !same_bytes(R_P(SHAPE(b)->properties), R_P(((Shape*)R_P(d.plain))->properties), 8 * d.count)) return o;
  V to = new_packed<IN_HEAP>(d, d.shape, b->proto);
  for (const V* value = (V*)R_P(b->slots); const Field& field : std::span(d.fields, d.count))
    if (UNLIKELY(!put_in_new(V_P(to) + field.offset, field, *value++))) TAIL stay_unpacked(o, to, d.size);
  return keep(o), to;
}
