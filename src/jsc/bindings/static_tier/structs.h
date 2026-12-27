// clang-format off
// A class declares a struct: its instances start from a shape of their own. Any shape that grows from that one also says what the prototype
// is and how many slots are inside the object, so one comparison gives the offsets, the methods and the missing keys.
//
// What code expects of a shape is checked once, when the shape is made. Whatever would make it untrue gives the objects other shapes.
// src/parts/shapes.ts is the other side.

// As "declared" of a prototype that has no struct.
constexpr u32 MAX_STRUCTS = 2048, NO_STRUCT = MAX_STRUCTS;
static_assert(Shape { .declared = NO_STRUCT }.declared == NO_STRUCT);
// "filled" is the root with the keys of "fields". The root is 0 once the struct has been revoked. Only a class is noted as the constructor.
static struct Struct { R root, proto, constructor, fields, filled; u32 room, name; } structs[MAX_STRUCTS];
static u32 struct_count = FIRST_STRUCT;
// Pairs of a key and the struct whose prototypes must not change it, or the address of an entry that such a change empties. They are in order.
static Vector relied_keys;
static VectorOf<R> struct_shapes;
// By the address of a constructor, plus 1 if that can get another prototype. It only lasts for so many instances, as they may come to need more room,
// and until the next collection.
struct __attribute__((may_alias)) Mold { R target, root, proto; u16 room : 15, may_change : 1; u8 bin, left; };
// src/parts/cells.ts has their layout and their hash.
static_assert(sizeof(Mold) == sizeof *state.molds && offsetof(Mold, bin) == 14);
INLINE std::span<Mold, 512> all_molds(void) { return std::span<Mold, 512>((Mold*)state.molds, 512); }
constexpr u32 MOLD_USES = 32;
INLINE Mold& mold_of(V target) { return all_molds()[(u32)target * 0x9e3779b1 >> 23]; }
static void forget_molds(void) {
  for (Mold& mold : all_molds()) if (mold.target) mold = {};
  forget_descents();
}
// Only for a recording: a prototype has changed since the first instance.
static std::bitset<MAX_STRUCTS> late_structs;
// No store to an instance has ever run code, if the program is sealed.
static std::bitset<MAX_STRUCTS> structs_without_setters;

static B has_slots_inside(const Shape* s) { return s->flags & UNIQUE ? false : s->declared >= FIRST_STRUCT ? s->count <= structs[s->declared].room : s->declared; }
static B is_of_struct(const Shape* s) { return !(s->flags & UNIQUE) && s->declared >= FIRST_STRUCT; }
static B may_have_shape(const Body* b, const Shape* s) {
  if (!s->declared || s->flags & (UNIQUE | DECLARED)) return true;
  if (is_of_struct(s) ? b->proto != structs[s->declared].proto || !structs[s->declared].root : b->proto != REALM->object) return false;
  return !has_slots_inside(s) || (b->slots == P_R((P)(b + 1)) && b->room >> 1 >= structs[s->declared].room);
}
// An instance that outgrows its room still has it, besides slots that are half as large again. So that much room is the smaller waste, even for a
// large class. Beyond MAX_EXPECTED, each such instance adds one slot, and takes it back if it outgrows those slots too.
static u32 expected_after(const Shape* above, u32 outgrown) {
  // A shape could count two more, but those would take a cell that is a quarter larger.
  constexpr u32 MAX_LEARNED = (1024 - 20) / 8;
  static_assert(Shape { .expected = MAX_LEARNED }.expected == MAX_LEARNED);
  u32 room = above->declared >= FIRST_STRUCT && above->declared < NO_STRUCT ? structs[above->declared].room : 0, expected = above->expected;
  B is_first_time = outgrown <= std::max(room, expected);
  if (!is_first_time && room && expected > MAX_EXPECTED) return expected - 1;
  u32 most = is_first_time ? std::clamp(room * 3 / 2, MAX_EXPECTED, MAX_LEARNED) : MAX_EXPECTED;
  return std::max(expected, std::min(outgrown + 1, most));
}

// Without making an index, which would write to a page of the build.
static i64 find_atom(Shape* s, Key key) {
  if (s->index || s->count > 128) return shape_find(s, key);
  for (u32 n = 0; n < s->count; n++) if (PROPERTIES(s)[n].key == key) return n;
  return -1;
}
// "is_plain": it has no attributes, so a memo of stores to it has to be cleared, or they go unnoticed.
struct Inherited { u32 kind; B is_plain; V function; };
// It does not read the key or the function that is expected, whose pages a run may have no other use for.
static Inherited inherited_by(const Shape* s, Key key, R expected = 0) {
  if (!is_of_struct(s) || !is_atom(key) || is_replaced(R_P(structs[s->declared].proto), key)) return {};
  for (P o = R_P(structs[s->declared].proto); o; o = R_P(body_of(o)->proto))
    if (i64 n = find_atom(shape_of(o), key); n >= 0) {
      u32 flags = PROPERTIES(shape_of(o))[n].flags;
      V f = flags & ACCESSOR ? +ELEMENT(V_P(SLOT(body_of(o), n)), 0) : +SLOT(body_of(o), n);
      return !f || (f != expected && !has_tag(f, FUNCTION_TAG, FUNCTION_TAG)) ? Inherited {} : Inherited { flags & ACCESSOR ? CLAIMS_GETTER : CLAIMS_METHOD, !flags, f };
    }
  return { CLAIMS_NOTHING_ABOVE };
}
static Shape* with_first_keys(Shape* s, u32 count) {
  if (!is_of_struct(s)) return 0;
  while (count && s && s->count > count) s = (Shape*)R_P(s->parent);
  return count ? s : (Shape*)R_P(structs[s->declared].root);
}

// "where" is the function that is expected, or else a word that gets the answer.
struct Claim { Key key; u16 position, kind; R where; };
static B holds(const Claim& c, Shape* s, B may_be_plain = false) {
  if (c.kind & CLAIMS_ORIGIN) return c.position < s->count && PROPERTIES(s)[s->count - 1].key == c.key && with_first_keys(s, c.position);
  if (plain_position(s, c.key, c.kind & CLAIMS_WRITES, c.position) != c.position || (c.kind & CLAIMS_INSIDE && !has_slots_inside(s))) return false;
  if (!(c.kind & CLAIMS_ABOVE)) return true;
  auto [kind, is_plain, f] = inherited_by(s, c.key, c.kind & CLAIMS_ANSWER ? R(0) : c.where);
  return kind == (c.kind & CLAIMS_ABOVE) && (may_be_plain || !is_plain) && (!c.where || c.kind & CLAIMS_ANSWER || f == c.where);
}
static void rely_on(Key key, u32 declared) {
  auto pairs = [] { return std::span((std::array<u32, 2>*)relied_keys.items, relied_keys.length / 2); };
  std::array<u32, 2> pair { key.word, declared };
  u64 n = std::ranges::lower_bound(pairs(), pair) - pairs().begin();
  if (n < pairs().size() && pairs()[n] == pair) return;
  vector_push(&relied_keys, key.word), vector_push(&relied_keys, declared);
  std::shift_right(pairs().begin() + n, pairs().end(), 1), pairs()[n] = pair;
}
static B lives_up_to(Shape* s, R claims) {
  for (const Claim* c = (Claim*)R_P(claims); c->key; c++) if (!holds(*c, s)) return false;
  for (const Claim* c = (Claim*)R_P(claims); c->key && s->declared; c++) {
    if (c->kind & CLAIMS_ABOVE) rely_on(c->key, s->declared);
    // Generated code compares the word of a shape, and calls a function.
    if (c->kind & CLAIMS_ANSWER) STORED(R_P(c->where)) = c->kind & CLAIMS_ORIGIN ? word_for(P_R((P)with_first_keys(s, c->position))) : inherited_by(s, c->key).function;
  }
  return true;
}
// The flags of all properties, with WATCHED for a position and UNLISTED for what is no name. A shape that never changes keeps this in its `uses`.
// What a delete has left only counts as HAS_GAPS.
constexpr u32 HAS_GAPS = 1 << 16;
static u32 summary_of(const Shape* s) {
  u32 found = UNIQUE;
  for (Property p : std::span(PROPERTIES(s), s->count))
    if (!p.key || p.key == gap_key()) found |= HAS_GAPS;
    else if (p.key & 1 || key_position(p.key) < UINT32_MAX) found |= WATCHED;
    else found |= p.flags | (is_text(p.key) ? 0 : UNLISTED | (!is_hidden(p.key) ? WITH_SYMBOL : is_private(p.key) ? 0 : WITH_SLOT));
  return found;
}
OUTLINE u32 keep_summary(Shape* s) {
  u32 found = summary_of(s);
  if (!(s->flags & UNIQUE)) s->uses = found;
  else if (found == UNIQUE) s->has_plain_names = true;
  return found;
}
INLINE u32 known_summary(Shape* s) {
  u32 found = (s->flags & UNIQUE ? s->has_plain_names * UNIQUE : s->uses) ?: keep_summary(s);
  if (CHECKING && found != summary_of(s)) die("a shape has a wrong summary");
  return found;
}
static Shape* settle_shape(Shape made) {
  if (is_prebuilding) made.uses = summary_of(&made);
  else made.credit |= IS_PRIVATE;
  Shape* s = &(*place_for(&made) = made);
  if (s->declared) vector_push(&struct_shapes, P_R((P)s));
  return s;
}

// See "structOf" of shapes.ts.
static u32 declaration_of(V f) {
  return has_tag(f, FUNCTION_TAG, FUNCTION_TAG) && INFO(f)->kind()->constructs && is_in_part(INFO(f)->direct + 1) ? ((const PartInfo*)INFO(f))->declaration : 0;
}
static u16 structs_by_name[2 * MAX_STRUCTS];
// Only the first class of a name gets one, so there is a bound to what they keep alive.
OUTLINE u32 declare_struct(V target, P proto) {
  u32 name = declaration_of(target), room = name & 255, at = name >> 8, depth = 0;
  for (; structs_by_name[at %= std::size(structs_by_name)]; at++) if (structs[structs_by_name[at]].name == name) return NO_STRUCT;
  if (!name || struct_count == MAX_STRUCTS) return NO_STRUCT;
  // An interface of the library is an ordinary class whose changes are watched.
  if (shape_of(proto)->flags & BUILTIN && own_flags(proto, parts.interface_key) < 0) return NO_STRUCT;
  B inherits_room = name & INHERITS_ROOM;
  for (P o = proto; o; o = R_P(body_of(o)->proto)) {
    if (TAG(o) != OBJECT_TAG || shape_of(o)->flags & EXOTIC || is_packed(o) || is_framed(P_V(o)) || ++depth > 16) return NO_STRUCT;
    if (i64 n = find_atom(shape_of(o), REALM->constructor_key); inherits_room && n >= 0 && SLOT(body_of(o), n) != target)
      if (u32 base = declaration_of(SLOT(body_of(o), n))) room += base & 255, inherits_room = base & INHERITS_ROOM;
  }
  for (P o = proto; o; o = R_P(body_of(o)->proto)) make_unique(body_of(o))->flags |= ABOVE_STRUCT;
  release_region();
  u32 n = structs_by_name[at] = struct_count++;
  structs_without_setters[n] = name & HIDES_THIS && body_of(proto)->proto == object_prototype && std::ranges::none_of(std::span(PROPERTIES(shape_of(proto)), shape_of(proto)->count), [](Property p) { return p.flags & ACCESSOR; });
  structs[n] = { .proto = P_R(proto), .constructor = !is_framed(target) && own_flags(V_P(target), REALM->prototype_key) == (UNLISTED | READ_ONLY | PERMANENT) ? (R)target : R(0), .room = std::min(room ?: 2, MAX_SHARED_KEYS), .name = name };
  structs[n].root = P_R((P)settle_shape({ .properties = ((Shape*)R_P(REALM->empty_shape))->properties, .declared = n, .name = name }));
  return n;
}
// The shape of a new instance once it has these fields, or 0. No shapes are made for the steps between.
OUTLINE R fill_struct(u32 n, R fields) {
  Shape* keys = (Shape*)R_P(fields);
  if (structs[n].fields || keys->flags & ~DECLARED || !keys->count) return 0;
  Shape made { .flags = keys->flags, .count = keys->count, .capacity = keys->count, .properties = keys->properties, .declared = n, .name = structs[n].name };
  for (Property p : std::span(PROPERTIES(keys), keys->count)) made.name = name_after(made.name, p.key, p.flags);
  return structs[n].fields = fields, structs[n].filled = P_R((P)settle_shape(made));
}
INLINE R filled_shape(const Shape* s, R fields) {
  return s->count || !is_of_struct(s) ? R(0) : LIKELY(structs[s->declared].fields == fields) ? structs[s->declared].filled : fill_struct(s->declared, fields);
}

// Gives their instances plain shapes. That takes a walk of the heap, so once those add up it is done for all structs and for good.
constexpr u64 MIN_WALKS = 8, MAX_WALKED_BYTES = 128 << 20;
static UNSANITIZED void revoke(std::bitset<MAX_STRUCTS> revoked) {
  static u32 walks;
  if (++walks >= MIN_WALKS && (STRESSING || (u64)walks * state.used_pages * PAGE > MAX_WALKED_BYTES)) revoked.set(), struct_count = MAX_STRUCTS;
  forget_molds();
  HashMap<u64, R> plain;
  for (u64 n = 0; n < struct_shapes.length; n++)
    if (Shape* s = (Shape*)R_P(struct_shapes.items[n]); revoked[s->declared]) plain.add(layout_of(P_R((P)s), structs[s->declared].proto), undeclared(s));
  for (u32 n = FIRST_STRUCT; n < MAX_STRUCTS; n++)
    if (revoked[n] && std::exchange(structs[n].root, 0)) shape_of(R_P(structs[n].proto))->declared = NO_STRUCT;
  // Only where a cell starts: a program's numbers and characters may look like an instance. There are none on the stack.
  auto visit = [&](P at) UNSANITIZED {
    if ((HEADER(at) & ~IMMORTAL) == OBJECT_TAG && LAYOUT(at + 4) + 1 > 1)
      if (R shape = plain.get(LAYOUT(at + 4))) UNTYPED(R, at + 4) = shape;
  };
  for (u64 n = FIRST_PAGE; (n = past_gap(n)) < page_top; n++)
    if (u32 size = page_state[n] == USED && has_objects(state.pages[n]) ? state.pages[n].size : 0; size >= 20)
      for (u32 at = 0; at + size <= PAGE; at += size) visit(PAGE_START(n) + at);
}
// With a key of 0, what it inherits from.
OUTLINE void changes_above_struct(Body* b, Key key) {
  static u32 changes;
  structs_without_setters.reset(SHAPE(b)->declared % NO_STRUCT);
  if (key && !is_atom(key)) return;
  auto inherits = [b](u32 n) {
    for (P o = structs[n].root ? R_P(structs[n].proto) : 0; o; o = R_P(body_of(o)->proto)) if (body_of(o) == b) return true;
    return false;
  };
  if (++changes > 4096) key = 0;
  if (copied_methods) key ? forget_key(SHAPE(b), key) : forget_keys(SHAPE(b));
  std::bitset<MAX_STRUCTS> revoked;
  for (u32 n = FIRST_STRUCT; (!key || parts.lane) && n < struct_count; n++) if (inherits(n)) (key ? late_structs : revoked).set(n);
  for (u32 *pair = relied_keys.items, *end = pair + relied_keys.length; pair < end; pair += 2) {
    if (pair[0] != key) continue;
    if (pair[1] >= IMAGE) UNTYPED(R, R_P(pair[1])) = REFUSED_ENTRY;
    else if (inherits(pair[1])) revoked.set(pair[1]);
  }
  if (!key) SHAPE(b)->flags &= ~ABOVE_STRUCT;
  if (revoked.any()) revoke(revoked);
}
