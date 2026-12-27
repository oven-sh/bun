// clang-format off
// What annotations declare. See "Annotations" in DESIGN.md. src/parts/declared.ts is the other side.
//
// An instance of a declared struct is packed: its header has the number of the struct, and its fields follow the Body, whatever becomes of that.
// Its shape lists them as accessors that throw, so code that does not know of packing can neither read nor write them.
// What a literal makes has only a DECOY in place of the Body.

// A type is these bits, as MAY of src/parts/facts.ts. With the number of a struct, as in a header but without the bias, no other object has it.
enum { TYPE_INT = 1 << 5, TYPE_FRACTION = 1 << 6, TYPE_STRING = 1 << 7, TYPE_SYMBOL = 1 << 8, TYPE_BIGINT = 1 << 9, TYPE_OBJECT = 1 << 10, TYPE_FUNCTION = 1 << 11 };
// "rule" is the text of its annotation. The key of a private one is not that in the shape. A rare one has no size, and its offset is in a cell.
struct Field { Key key; u32 header, type; R rule; u16 offset; u8 size, is_read_only; };
// From "start" on come so many whole values, then so many halves of values that are no numbers. With rare fields, the first half is their cell, or 0.
// "plain" is the shape of an ordinary object with the keys that it lists, unless one of those is private.
// One that is guessed refuses nothing, but is unpacked. See packing.h.
struct Declaration { R shape, plain, rule; u32 header, name; u16 size; u8 count, values, halves, start, rare, is_guessed; Field fields[]; };
INLINE const Declaration& declaration_for(P o) { return *(Declaration*)R_P(((R*)R_P(parts.declarations) - STRUCT_BIAS)[struct_bits(o) >> STRUCT_SHIFT]); }
INLINE B is_guessed(P o) { return is_packed(o) && declaration_for(o).is_guessed; }
INLINE std::span<const Field> fields_of(P o) { return is_packed(o) ? std::span(declaration_for(o).fields, declaration_for(o).count) : std::span<const Field>(); }

// With --observe nothing is enforced. Each type, and the name of each struct, is then the number of a row in a file.
struct Observation { u32 type, count, listings, marks; };
enum { WAS_BROKEN = 1, WAS_WRITTEN = 2, WAS_SHARED = 4, HAD_OTHER_OBJECT = 8 };
static B is_in_own_method;
PROCESS_VARIABLES
static Observation* observed_rows;
KEPT_VARIABLES
RARE Observation& observation(u32 row) {
  auto& rows = observed_rows;
  if (!rows) {
    int fd = open(R_P(parts.observations), O_RDWR | O_CLOEXEC);
    if ((rows = (Observation*)mmap(0, lseek(fd, 0, SEEK_END), PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0)) == MAP_FAILED) die("cannot map the observations");
    close(fd);
  }
  return rows[row];
}
INLINE void observe_bits(u32& word, u32 bits) { if (bits & ~word) __atomic_fetch_or(&word, bits, __ATOMIC_RELAXED); }
INLINE void observe_count(u32& word) { if (word < 1 << 20) word++; }
RARE void observe_type(u32 row, u32 type) {
  Observation& seen = observation(row);
  if (type & TYPE_OBJECT && seen.type & TYPE_OBJECT && (type ^ seen.type) >> STRUCT_SHIFT) observe_bits(seen.marks, HAD_OTHER_OBJECT);
  observe_bits(seen.type, type), observe_count(seen.count);
}
INLINE void observe_use(const Field& f, u32 marks) {
  if (UNLIKELY(parts.observations)) observe_bits(observation(f.type).marks, marks | (std::exchange(is_in_own_method, false) ? 0 : WAS_SHARED));
}
// The next access is to a field of "this".
static V part_in_own_method(V self) { return is_in_own_method = V_is_ref(self) && is_packed(V_P(self)), 0; }
static V part_observed_this(V self, V declaration) {
  if (!V_is_ref(self) || !is_packed(V_P(self)) || (V)&declaration_for(V_P(self)) != declaration) observe_bits(observation(((Declaration*)declaration)->name).marks, WAS_BROKEN);
  return 0;
}
// The row of a struct counts these in place of a type.
RARE void observe_survivor(const Declaration& d) { observe_count(observation(d.name).type); }
// Makes it an ordinary object. All of its fields are whole values, in their order.
RARE void dissolve(P o) {
  Body* b = body_of(o);
  observe_bits(observation(is_packed(o) ? declaration_for(o).name : SHAPE(b)->name).marks, WAS_BROKEN);
  own_slots(b), make_unique(b)->flags &= ~DECLARED;
  for (u32 n = 0; const Field& f : fields_of(o)) PROPERTIES(SHAPE(b))[n].flags &= ~ACCESSOR, SLOT(b, n++) = UNTYPED(V, o + f.offset);
  if (is_packed(o)) HEADER(o) ^= struct_bits(o);
}

INLINE u32 type_of_value(V v) {
  if (v < 16) return 1 << v;
  if (V_is_number(v)) return i64_V((i32)V_i64(v)) == v ? TYPE_INT : TYPE_FRACTION;
  if (is_packed(V_P(v))) return TYPE_OBJECT | (struct_bits(V_P(v)) - (STRUCT_BIAS << STRUCT_SHIFT));
  return is_text(v) ? TYPE_STRING : is_function(v) ? TYPE_FUNCTION : is_object(v) ? TYPE_OBJECT : SHORT_TAG(v) == SYMBOL_TAG ? TYPE_SYMBOL : TYPE_BIGINT;
}
INLINE B is_of_type(V v, u32 type) {
  u32 found = type_of_value(v);
  return (u16)(found & type) && (!(found & TYPE_OBJECT) || !(type >> STRUCT_SHIFT) || !((found ^ type) >> STRUCT_SHIFT));
}
INLINE B has_type(V v, u32 type) { return UNLIKELY(parts.observations) ? (observe_type(type, type_of_value(v)), true) : is_of_type(v, type); }
enum { WRONG_TYPE = NOT_BRANDED + 1, WRONG_CHANGE, WRONG_TARGET };
// The value may be borrowed, so only its type goes on.
ONLY_COUNTED(wrong_type, V v, V rule, V) {
  u32 type = type_of_value(v);
  return helper(COMPLAIN, i64_V(WRONG_TYPE), type >> STRUCT_SHIFT && !is_guessed(V_P(v)) ? +declaration_for(V_P(v)).rule : i64_V(std::countr_zero(type)), rule);
}
static V part_cast(V v, V rule, V type) {
  if (LIKELY(has_type(v, type))) return v;
  TAIL part_wrong_type(v, rule, 0);
}
// Of an object whose shape is DECLARED. Unless this throws, that is no longer so.
RARE B is_unchangeable(P o, Key key) {
  if (is_guessed(o)) return unpack(o), false;
  if (parts.observations) return dissolve(o), false;
  return helper(COMPLAIN, i64_V(WRONG_CHANGE), P_V(o), key && !is_hidden(key) ? key_value(key) : 0), true;
}

static R recent_fields[1024];
INLINE R& recent_entry(P o, Key key) { return recent_fields[(struct_bits(o) + key.word) * 0x9e3779b1 >> 22]; }
OUTLINE const Field* search_fields(P o, Key key) {
  for (const Field& f : fields_of(o)) if (f.key == key) return recent_entry(o, key) = P_R((P)&f), &f;
  return 0;
}
// Of any cell.
INLINE const Field* recent_field(P o, Key key) {
  const Field* f = struct_bits(o) ? (Field*)R_P(recent_entry(o, key)) : 0;
  return LIKELY(f && f->key == key && f->header == (HEADER(o) & ~IMMORTAL)) ? f : 0;
}
INLINE const Field* field_of(P o, Key key) { return LIKELY(!is_packed(o)) ? 0 : recent_field(o, key) ?: search_fields(o, key); }
INLINE P rare_cell_in(P o) { return o + declaration_for(o).start + 8 * declaration_for(o).values; }
INLINE V part_get_rare(V o, V offset) {
  R cell = UNTYPED(R, rare_cell_in(V_P(o)));
  return cell ? UNTYPED(V, R_P(cell) + offset) : 0;
}
OUTLINE V part_put_rare(V o, V offset, V value) {
  P at = rare_cell_in(V_P(o));
  if (!UNTYPED(R, at) && value) UNTYPED(R, at) = part_record(declaration_for(V_P(o)).rare), note_store(at), keep(o);
  return UNTYPED(R, at) ? part_store(UNTYPED(R, at) + offset, value) : 0;
}
INLINE V value_in(P o, const Field& f) {
  P at = o + f.offset;
  return f.size == 8 ? UNTYPED(V, at) : f.size == 1 ? *(u8*)at : UNLIKELY(!f.size) ? part_get_rare(P_V(o), f.offset) : f.type == TYPE_INT ? i64_V(UNTYPED(i32, at)) : +UNTYPED(R, at);
}
INLINE V read_field(P o, const Field& f) { return observe_use(f, 0), value_in(o, f); }
// Not by a name in the source.
static V list_field(P o, const Field* f) {
  if (UNLIKELY(parts.observations)) observe_count(observation(declaration_for(o).name).listings);
  return read_field(o, *f);
}
INLINE B has_plain_copy(P o) { return is_packed(o) && !parts.observations && declaration_for(o).plain; }
template<Home home> OUTLINE V copy_of_packed(V v, V spare) {
  const Declaration& d = declaration_for(V_P(v));
  u32 count = ((Shape*)R_P(d.plain))->count;
  return new_object<home>(d.plain, count + spare, [=, &d](P at) {
    for (const Field& f : std::span(d.fields, d.count)) if (count == d.count || !is_hidden(f.key)) UNTYPED(V, at) = value_in(V_P(v), f), at += 8;
  });
}
// For what only reads all own values of a reference, and runs no code meanwhile.
INLINE V unpacked(V v) { return has_plain_copy(V_P(v)) ? copy_of_packed<IN_HEAP>(v, 0) : v; }
// For what only looks at keys. A shared Body is that of an ordinary object, whose accessors throw.
static_assert(sizeof(Shape) == 36);
INLINE V with_same_keys(V v) { return is_tagged(v, OBJECT_TAG, OBJECT_TAG) && is_bodiless(V_P(v)) ? (V)body_of(V_P(v)) - 4 : v; }
INLINE void put_in(P o, const Field& f, V value) {
  P at = o + f.offset;
  if (f.size == 8) STORED(at) = value;
  else if (f.size == 1) *at = value;
  else if (UNLIKELY(!f.size)) part_put_rare(P_V(o), f.offset, value);
  else if (f.type == TYPE_INT) UNTYPED(i32, at) = V_i64(value);
  else UNTYPED(R, at) = value, note_store(at);
}
INLINE B write_field(P o, const Field& f, V value) { return !f.is_read_only && has_type(value, f.type) && (observe_use(f, WAS_WRITTEN), put_in(o, f, value), true); }
// For "put_own". False if that is to go on as usual.
OUTLINE B put_declared(P o, Key key, V value, u32 flags) {
  const Field* f = field_of(o, key);
  if (is_guessed(o) && !(f && is_of_type(value, f->type))) return unpack(o), false;
  if (!f && is_hidden(key) && !is_packed_literal(o)) return false;
  if (!f || f->is_read_only || flags != own_flags(o, key)) return is_unchangeable(o, key);
  return write_field(o, *f, value) || (wrong_type_counted(value, f->rule, 0), true);
}
// A store of the constructor, in a program that observes.
ONLY_COUNTED(observed_init, V o, V key, V value) {
  const Field* f = V_is_ref(o) ? field_of(V_P(o), key) : 0;
  return f ? put_in(V_P(o), *f, value) : set_key(o, key, value, false, 0), 0;
}

// The prototype of a class, which no code of the program has seen yet.
static V part_final(V prototype, V declaration) {
  Shape* s = make_unique((Body*)(prototype + 4));
  return s->flags |= DECLARED, s->name = ((Declaration*)declaration)->name, 0;
}
RARE V observe_birth(P o) { return observe_count(observation(declaration_for(o).name).count), P_V(o); }
template<Home home> INLINE V new_packed(const Declaration& d, R shape, R proto) {
  P o = alloc_in<home>(d.size);
  UNTYPED(V, o + d.size - 8) = 0;
  if ((HEADER(o) = d.header) & IS_BODILESS) return UNTYPED(R, o + 4) = shape, P_V(o);
  set_body(o + 4, shape, proto, P_R(DATA(R_P(parts.refusals))), 0);
  return UNLIKELY(parts.observations) ? observe_birth(o) : P_V(o);
}
// The caller fills all fields before it allocates again.
template<Home home> static V packed_in(V declaration) { return new_packed<home>(*(Declaration*)declaration, ((Declaration*)declaration)->shape, object_prototype); }
constexpr auto part_packed = packed_in<IN_HEAP>, part_owned_packed = packed_in<IN_REGION>;
template<Home home = IN_HEAP> INLINE V new_zeroed(const Declaration& d, R shape, R proto) {
  V o = new_packed<home>(d, shape, proto);
  return memset(V_P(o) + 20, 0, d.size - 20), o;
}
// The prototype of a function becomes final when it gets its first instance. It cannot have had a say in the stores of the constructor.
static B is_final_for(V proto, V declaration) {
  const Declaration& d = *(Declaration*)declaration;
  if (V_is_ref(proto) && is_guessed(V_P(proto))) unpack(V_P(proto));
  if (!is_tagged(proto, OBJECT_TAG, OBJECT_TAG) || is_packed(V_P(proto))) return false;
  if (is_declared(V_P(proto))) return shape_of(V_P(proto))->name == d.name;
  if (body_of(V_P(proto))->proto != object_prototype || dyn_state(proto) & (EXOTIC | BUILTIN)) return false;
  for (Shape* s = (Shape*)R_P(d.shape); Property p : std::span(PROPERTIES(s), s->count)) if (i64 flags = own_flags(V_P(proto), p.key); flags >= 0 && flags & (ACCESSOR | READ_ONLY)) return false;
  return part_final(proto, declaration), true;
}
// Of each declared class, its place in "structs", which gives the methods to code that only has a guess.
static u16 structs_of_declared[STRUCT_BIAS + MAX_DECLARED];
COUNTED(packed_instance, V declaration, V f, V target, V self) {
  const Declaration& d = *(Declaration*)declaration;
  if (target != f && !parts.observations) return helper(COMPLAIN, i64_V(WRONG_TARGET), 0, d.rule);
  if (!target) return observe_bits(observation(d.name).marks, WAS_BROKEN), self;
  V proto = get_key(V_P(target), REALM->prototype_key, target, 0);
  if (target == f && !is_final_for(proto, declaration)) target = 0;
  if (!target && !parts.observations) return helper(COMPLAIN, i64_V(WRONG_TARGET), 0, d.rule);
  u16& n = structs_of_declared[d.header >> STRUCT_SHIFT];
  if (!n && INFO(V_P(f))->kind()->constructs == 1 && !parts.observations && (n = declare_struct(f, V_P(proto))) != NO_STRUCT) structs[n].room = 0, fill_struct(n, d.shape);
  V o = new_zeroed(d, structs[n % NO_STRUCT].constructor == f ? structs[n].filled : d.shape, is_object(proto) ? proto : +object_prototype);
  return target != f ? dissolve(V_P(o)) : void(), o;
}
INLINE V look(V, Key);
// A function may get another prototype, and a class may be evaluated again.
template<Home home> OUTLINE V packed_instance_without_struct(V declaration, V f, V target, V self) {
  const Declaration& d = *(Declaration*)declaration;
  V proto = target == f && (INFO(V_P(f))->kind()->constructs != 1 || structs_of_declared[d.header >> STRUCT_SHIFT]) ? look(f, REALM->prototype_key) : 0;
  if (LIKELY(is_tagged(proto, OBJECT_TAG, OBJECT_TAG) && is_declared(V_P(proto)) && is_final_for(proto, declaration))) return new_zeroed<home>(d, d.shape, proto);
  TAIL counted<packed_instance_counted>(declaration, f, target, self);
}
template<Home home> static V packed_instance_in(V declaration, V f, V target, V self) {
  const Declaration& d = *(Declaration*)declaration;
  if (const Struct& s = structs[structs_of_declared[d.header >> STRUCT_SHIFT] % NO_STRUCT]; LIKELY(s.constructor == f && target == f)) return new_zeroed<home>(d, s.filled, s.proto);
  TAIL packed_instance_without_struct<home>(declaration, f, target, self);
}
constexpr auto part_packed_instance = packed_instance_in<IN_HEAP>, part_owned_packed_instance = packed_instance_in<IN_REGION>;
