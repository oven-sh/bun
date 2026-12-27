// clang-format off
// Runs code from a string. runtime/evaluator of packages/bun-static makes the instructions, and they are trusted.

namespace Evaluator {
// instructions.js has the same list, with the operands of each.
#define EACH_OPERATION(X) \
  X(Move) X(FarConstant) X(NewRecord) X(CopyRecord) X(Load) X(Store) X(Initialize) X(BindThis) X(Global) \
  X(List) X(Push) X(Given) X(Object) X(ObjectOf) X(Closure) X(Get) X(GetNamed) X(GetLength) X(Set) X(SetLoosely) X(SetNamed) X(SetNamedLoosely) X(Define) X(Nonnull) \
  X(Call0) X(Call1) X(Call2) X(Call3) X(Call4) X(Call) X(Apply) X(New) X(NewWithList) \
  X(Jump) X(If) X(Unless) X(IfNullish) X(IfPresent) X(IfOwn) X(IfInScope) X(IfType) X(IfIdentical) \
  X(IfSame) X(IfEqual) X(IfLess) X(IfAtMost) X(IfMore) X(IfAtLeast) \
  X(Visit) X(GoBack) X(Return) X(Throw) X(Catch) X(Iterate) X(Step) X(Close) X(NewFrame) X(Hand) X(Suspend) X(Await) X(Awaited) \
  X(Not) X(Typeof) X(LooseThis) X(ToKey) X(Text) X(Numeric) X(Increase) X(Decrease) X(Negate) X(Plus) X(Invert) \
  X(Same) X(Equal) X(Less) X(AtMost) X(More) X(AtLeast) X(Add) X(Subtract) X(Multiply) X(Divide) X(Remainder) \
  X(And) X(Or) X(Xor) X(Left) X(Right) X(Unsigned) X(Power) X(In) X(Instanceof)
#define X(name) Op##name,
enum { EACH_OPERATION(X) };
#undef X

// An instruction is its operation and then its operands. One that is negative is a constant, counted from the end of the unit. Any other is a register.
typedef int16_t Word;
enum { RECEIVER, CALLEE, TARGET, OUTER_RECORD, FIRST_PARAMETER };
enum Form { METHOD, ASYNC, GENERATOR, ASYNC_GENERATOR, FUNCTION, STRICT_FUNCTION, BASE_CLASS, DERIVED_CLASS, FRAME, FORMS };

// A unit is an array for each function of the text. Its constants come after these.
enum { UNIT_ROUTINE, UNIT_SOURCE, UNIT_NAME };
// The units of a text share an array. It gets the offsets of the lines once a stack trace needs them.
enum { SOURCE_TEXT, SOURCE_LINES, SOURCE_FILE };
struct Routine {
  // Where its text is in the source, and the offsets of the tables behind the code.
  u32 from, to, handlers, bookmarks, quotes;
  // So many registers from the first parameter on start with an argument or with undefined.
  u16 form, length, parameters, cleared, registers;
  Word code[];
};
INLINE const Routine* routine_of(V unit) { return (Routine*)BYTES_OF(V_P(ELEMENT(unit, UNIT_ROUTINE))); }
INLINE P source_of(V unit) { return V_P(ELEMENT(ELEMENT(unit, UNIT_SOURCE), SOURCE_TEXT)); }
// The captures of a function. A record is an array with the record around it, and then variables. A hole is one that is not initialized.
enum { ITS_UNIT, ITS_RECORD, CAPTURES };
// A frame has the captures that steps.h knows, and then an array. While it is suspended, that has the registers and the position.
enum { FRAME_SAVED = FRAME_PROMISE + 1, FRAME_CAPTURES };

// FOR_RUNTIME of support.js.
enum { COMPLAINER, OPERATOR, STEPPER, UNSCOPABLES, GLOBAL_OBJECT, MODEL_FUNCTION, FILE_NAME, TYPE_NAMES, FUNCTION_PROTOTYPES = TYPE_NAMES + KINDS };
enum { TOO_DEEP = 0, SECOND_SUPER = UNINITIALIZED + 1 };
static V support;
template<typename... Values> OUTLINE V ask(u32 which, Values... values) {
  V args[] = { (V)values... };
  return enter(V_P(ELEMENT(support, which)), 0, sizeof...(values), args, 0);
}

// Tables. A row holds from its position in the code up to that of the next row.

struct [[gnu::packed, gnu::may_alias]] Handler { u32 position, target; };
// The rows of the quotes vary in length, and count from the row before. They are read from such a place on, with these sums.
struct [[gnu::packed, gnu::may_alias]] Bookmark { u32 position, from, offset; };
// In front of the first row, all is 0.
template<typename Row> INLINE Row row_at(const Routine* routine, u32 from, u32 to, u32 position) {
  const Row *first = (Row*)((P)routine + from), *next = std::partition_point(first, (const Row*)((P)routine + to), [&](const Row& row) { return row.position <= position; });
  return next == first ? Row {} : next[-1];
}
static const Word* handler_at(const Routine* routine, const Word* wanted) {
  u32 found = row_at<Handler>(routine, routine->handlers, routine->bookmarks, wanted - routine->code).target;
  return found ? routine->code + found : nullptr;
}

// Functions

static V run(V f, V self, u64 count, const V* args, V target, P saved);
OUTLINE V construct(V f, u64 count, const V* args, V target) {
  if (routine_of(CAPTURE(f, ITS_UNIT))->form == DERIVED_CLASS) return run(f, 0, count, args, target, nullptr);
  // Another target may have a getter for its prototype.
  P volatile copy = target != f && count ? dyn_list(count, args) : nullptr;
  V self = P_V(dyn_instance(V_P(target)));
  V result = THROWING ? 0 : run(f, self, count, copy ? (V*)DATA(+copy) : args, target, nullptr);
  return THROWING || is_object(result) ? result : self;
}
static V entry(V f, V self, u64 count, const V* args, V target) {
  return UNLIKELY(target) ? construct(f, count, args, target) : run(f, self, count, args, 0, nullptr);
}
INLINE V direct_entry(SIX) {
  V held[] = { a, b, c, d };
  u32 count = argument_count();
  return entry(f, self, count, count > 4 ? state.arguments : held, new_target());
}
INLINE V throw_value(V error) { return STORED(R_P(REALM->thrown)) = error, THROWING = true, 0; }
// A generator passes whether to go on, to return or to throw, and a value. It does so even after the end.
static V frame_entry(V frame, V, u64 count, const V* args, V) {
  P saved = V_P(CAPTURE(frame, FRAME_SAVED));
  V sent[] = { count > 0 ? UNTYPED(V, args) : 0, count > 1 ? UNTYPED(V, args + 1) : 0 };
  if (LEN(saved)) return run(ELEMENT(saved, CALLEE), 0, 0, sent, 0, saved);
  if (sent[0] == i64_V(2)) return throw_value(sent[1]);
  if (sent[0] == i64_V(1)) CAPTURE(frame, FRAME_RESULT) = sent[1];
  return boolean(false);
}

static struct Description { u32 from; FunctionInfo info; FunctionKind kind; R above_prototype; } descriptions[FORMS];
INLINE B is_evaluated(P f) { return (u64)INFO(f) - (u64)descriptions < sizeof descriptions; }
RARE void describe_forms(void) {
  for (u32 form = 0; form < FRAME; form++) {
    Description& d = descriptions[form];
    B is_generator = form == GENERATOR || form == ASYNC_GENERATOR;
    V proto = ELEMENT(support, FUNCTION_PROTOTYPES + (form < FUNCTION ? form : 0));
    d.above_prototype = is_generator ? dyn_get(proto, REALM->prototype_key) : form == FUNCTION || form == STRICT_FUNCTION ? REALM->object : 0;
    V model = ELEMENT(support, d.above_prototype ? MODEL_FUNCTION : STEPPER);
    d.kind = { .shape = INFO(model)->kind()->shape, .proto = proto, .entry = (u64)entry, .constructs = form >= FUNCTION };
    d.info = { .direct = (u64)+counted<direct_entry, V, V, V, V, V>, .captures = CAPTURES, .of_kind = P_R((P)&d.kind) };
  }
  Description& d = descriptions[FRAME];
  d.kind = { .shape = REALM->empty_shape, .entry = (u64)frame_entry };
  // steps.h tells a frame from a function of the prelude by its having an end.
  d.info = { .direct = (u64)part_call_counted, .captures = FRAME_CAPTURES, .to = 1, .of_kind = P_R((P)&d.kind) };
}
// Its slots are behind its captures.
OUTLINE V new_function(V unit, V record) {
  const Routine* routine = routine_of(unit);
  const Description& d = descriptions[routine->form];
  u32 slots = d.above_prototype ? 3 : 2;
  P f = new_cell(24 + 8 * (CAPTURES + slots), true);
  HEADER(f) = FUNCTION_TAG, UNTYPED(R, f + 20) = P_R((P)&d.info);
  set_body(f + 4, d.kind.shape, d.kind.proto, P_R(f + 24 + 8 * CAPTURES), slots << 1);
  with(unit, record, i64_V(routine->length), +ELEMENT(unit, UNIT_NAME))(f + 24);
  if (d.above_prototype) SLOT((Body*)(f + 4), 2) = d.above_prototype;
  return P_V(f);
}
OUTLINE V new_frame(u32 registers, V promise) {
  P saved = dyn_array(registers + 1), frame = dyn_function(&descriptions[FRAME].info);
  with(0ul, 0ul, 0ul, promise, P_V(saved))(frame + 24);
  return P_V(frame);
}
OUTLINE void suspend(V frame, const V* registers, u32 count, u32 position) {
  P saved = V_P(CAPTURE(frame, FRAME_SAVED));
  memcpy(DATA(saved), registers, 8 * count), note_stores(DATA(saved), 8 * count);
  ELEMENT(saved, count) = i64_V(position), LEN(saved) = count + 1;
}
// Returns the position.
OUTLINE u32 resume(P saved, V* registers, u32 all, const V* sent) {
  u32 count = std::exchange(LEN(saved), 0) - 1;
  memcpy(registers, DATA(saved), 8 * count), memset(registers + count, 0, 8 * (all - count));
  registers[count] = sent[0], registers[count + 1] = sent[1];
  return V_i64(ELEMENT(saved, count));
}

// Variables

OUTLINE V new_variables(V outer, u32 count, u32 uninitialized) {
  P record = dyn_array(1 + count);
  for (u32 n = 0; n < count; n++) UNTYPED(V, DATA(record) + 8 + 8 * n) = n < uninitialized ? HOLE : 0;
  return ELEMENT(record, 0) = outer, LEN(record) = 1 + count, P_V(record);
}
INLINE P variable_in(V record, u32 depth, u32 position) {
#pragma nounroll
  while (depth--) record = ELEMENT(record, 0);
  return DATA(record) + 8ul * position;
}
// Whether the object of a "with" has a name for its body.
OUTLINE B is_in_scope(V o, V name) {
  if (!dyn_has(o, name, false) || THROWING) return false;
  V hidden = dyn_get(o, ELEMENT(support, UNSCOPABLES));
  return !THROWING && (!is_object(hidden) || (hidden = dyn_get(hidden, name), !THROWING && !part_truthy(hidden)));
}

// Values

INLINE B is_truthy(V v) { return v < 16 ? v == 3 : V_is_number(v) ? fabs(V_f64(v)) > 0 : TAG(v) == STRING_TAG ? LEN(v) : TAG(v) != ZERO_TAG; }
INLINE B are_same(V a, V b) { return V_is_number(a) ? V_f64(a) == V_f64(b) : a == b || (V_is_ref(a) && V_is_ref(b) && (LEN(a) == LEN(b) || TAG(a) != STRING_TAG) && dyn_same_text(V_P(a), V_P(b))); }
INLINE i32 int32_of(V v) { return LIKELY(V_i64(v) != INT64_MIN) ? V_i64(v) : wrap_int32(V_f64(v)); }
OUTLINE V are_equal(V a, V b) {
  if (a < 2 || b < 2) return boolean(a < 2 && b < 2);
  return part_kind(a) == part_kind(b) ? boolean(are_same(a, b)) : ask(OPERATOR, i64_V(OpEqual), a, b);
}
// Of what are not both numbers. "grows": the sum takes the place of "a".
OUTLINE V sum_of(V a, V b, B grows) {
  if (is_string(a) && !V_is_ref(b)) b = P_V(to_string(b));
  else if (is_string(b) && !V_is_ref(a)) a = P_V(to_string(a));
  if (!is_string(a) || !is_string(b) || LEN(a) + LEN(b) >= TOO_LONG) return ask(OPERATOR, i64_V(OpAdd), a, b);
  return P_V(grows ? str_append(V_P(a), V_P(b)) : str_add(V_P(a), V_P(b)));
}
template<typename... Values> OUTLINE V enter_with(V f, V self, Values... values) {
  V args[] = { values..., 0 };
  return enter(V_P(f), self, sizeof...(values), args, 0);
}
template<typename... Values> INLINE V call_any(V f, V self, Values... values) {
  return HAS_PARTS ? (release_region(), call<sizeof...(values)>(f, self, values...)) : enter_with(f, self, values...);
}

// Members. A name here is a key, and no index. It is on the heap unless the program spells it, and then no memo has it.

// Part of an instruction. It only has shared shapes, which never change or die, so nothing makes it untrue.
struct [[gnu::packed, gnu::may_alias]] Cache {
  // Objects of this shape have a value for the name at the position. With OTHERWISE, a read does not find it there, and a store leads there.
  R shape;
  // With OTHERWISE, it is a guess for dictionaries and prototypes.
  u16 position;
};
enum : u32 { OTHERWISE = 1, NO_SHAPE = ~0u };
INLINE B has_shape(V v, R shape) { return V_is_ref(v) && ((Body*)(v + 4))->shape == shape; }
INLINE B is_ordinary(V v) { return has_tag(v, OBJECT_TAG, OBJECT_TAG) && !is_packed(V_P(v)) && !is_bodiless(V_P(v)); }
// Where many shapes pass, to fill the cache at each miss costs more than it saves.
static u32 misses_left;
// The period is a prime, so that each instruction of a loop gets its turn.
INLINE B is_sampled(void) { return UNLIKELY(!misses_left--) && (misses_left = 30); }
INLINE B is_due(const Cache& cache) { return cache.shape == NO_SHAPE || is_sampled(); }
INLINE void fill_cache(Cache& cache, R shape, u32 position) {
  if (!is_prebuilding && !fact_rows) cache = { shape, (u16)position };
}
// A name of the heap that keeps being used gives way to its lasting key, which takes no comparison of texts.
OUTLINE void settle_name(P constant) {
  Key name = UNTYPED(V, constant);
  if (!HAS_PARTS || is_prebuilding || LEN(R_P(name)) > MAX_LASTING_LENGTH) return;
  if (str_hash(R_P(name)); Key lasting = lasting_key(name)) replace_at(constant, lasting);
  else if (earns_shape((Shape*)R_P(REALM->empty_shape), name, 0)) add_lasting_key(R_P(name));
}
OUTLINE i64 search_name(Shape* s, P constant, Cache& cache) {
  if (is_sampled()) settle_name(constant);
  Key name = UNTYPED(V, constant);
  i64 n = (str_hash(R_P(name)), shape_search(s, name));
  if (n < 0) return n;
  if (s->flags & UNIQUE && lasting_key(name) == name) note_store(&(PROPERTIES(s)[n].key = name));
  return cache = { cache.shape.word & OTHERWISE ? cache.shape.word : NO_SHAPE, (u16)n }, n;
}
INLINE i64 find_name(Shape* s, P constant, Cache& cache) {
  if (!s->has_heap_keys) return -1;
  return cache.position < s->count && PROPERTIES(s)[cache.position].key == UNTYPED(V, constant) ? cache.position : search_name(s, constant, cache);
}
// The name is not "length".
OUTLINE V member_of(V v, P constant, Cache& cache) {
  P o = start_of(v);
  if (V name = UNTYPED(V, constant); name < HEAP) return get_key(o, name, v, nullptr);
  if (cache.shape.word & OTHERWISE && has_shape(v, address_for(cache.shape.word - OTHERWISE))) o = R_P(((Body*)(v + 4))->proto);
  for (Body* b; o; o = R_P(b->proto)) {
    Shape* s = SHAPE((b = body_of(o)));
    i64 n = find_name(s, constant, cache);
    if (s->flags & EXOTIC || (n >= 0 && PROPERTIES(s)[n].flags & (+ACCESSOR | LAZY))) return str_hash(V_P(UNTYPED(V, constant))), get_slowly(o, UNTYPED(V, constant), v);
    if (is_due(cache) && is_ordinary(v) && !(s->flags & UNIQUE)) n < 0 ? fill_cache(cache, b->shape.word + OTHERWISE, cache.position) : fill_cache(cache, b->shape, n);
    if (n >= 0) return SLOT(b, n);
  }
  return 0;
}
INLINE B lets_add(Body* b, Key name) {
  auto is_writable = [](Body* above, u32 n) -> B { return !(PROPERTIES(SHAPE(above))[n].flags & (ACCESSOR | READ_ONLY)); };
  return search_chain(R_P(b->proto), name, is_writable, []() -> B { return true; }, []() -> B { return false; });
}
template<B is_strict> OUTLINE void set_member(V v, P constant, V value, Cache& cache) {
  Body* b = (Body*)(v + 4);
  Key name = UNTYPED(V, constant);
  if (name < HEAP) {
    if (Memo* m = is_ordinary(v) ? first_memo(STORES, LAYOUT(b), name) : nullptr; m && is_for(m, LAYOUT(b), name)) {
      if (is_own(m) && !SHAPE(b)->flags) fill_cache(cache, b->shape, m->where / 8);
      if (Answer answer = store_answer(m); LIKELY(store_by(&answer, b, value))) return;
    }
    return is_strict ? set_key(v, name, value, false, nullptr) : (Quietly {}, set_key(v, name, value, false, nullptr));
  }
  if (str_hash(R_P(name)); is_ordinary(v) && is_changeable(SHAPE(b))) {
    Shape* next = cache.shape.word & OTHERWISE && cache.shape != NO_SHAPE ? (Shape*)R_P(address_for(cache.shape.word - OTHERWISE)) : nullptr;
    if (next && next->parent == b->shape) {
      if (Answer answer { .mask = word_for(P_R((P)next)), .offset = 8 * next->count - 8 }; lets_add(b, name)) return store_as(&answer, b, value);
    } else if (i64 n = find_name(SHAPE(b), constant, cache); n >= 0) {
      if (!PROPERTIES(SHAPE(b))[n].flags) {
        if (!SHAPE(b)->flags) fill_cache(cache, b->shape, n);
        return own_slots(b), replace_at(R_P(b->slots) + 8 * n, value);
      }
    } else if (R before = b->shape; settle_name(constant), add_plainly(b, UNTYPED(V, constant), value, false)) {
      if (!SHAPE(b)->flags && SHAPE(b)->parent == before) fill_cache(cache, b->shape.word + OTHERWISE, 0);
      return;
    }
  }
  is_strict ? dyn_set(v, UNTYPED(V, constant), value, false) : dyn_offer(v, UNTYPED(V, constant), value);
}
// Of an object literal that has no shape yet.
OUTLINE V new_literal(V names, const V* values, Cache& cache) {
  P o = dyn_object(REALM->empty_shape, REALM->object, LEN(names));
  B is_plain = true;
  for (u32 n = 0; n < LEN(names) && !THROWING; n++) {
    V name = ELEMENT(names, n);
    dyn_set(P_V(o), name, values[n], true), is_plain &= name >= HEAP || !is_protocol_key(name);
  }
  if (Shape* s = shape_of(o); is_plain && !s->flags && s->count == LEN(names)) fill_cache(cache, P_R((P)s), s->count);
  return P_V(o);
}
// Of what are not both numbers.
OUTLINE V compared(u32 op, V a, V b) {
  if (!is_string(a) || !is_string(b)) return ask(OPERATOR, i64_V(op), a, b);
  i64 order = str_compare(V_P(a), V_P(b));
  return boolean(op == OpLess ? order < 0 : op == OpAtMost ? order <= 0 : op == OpMore ? order > 0 : order >= 0);
}

// The arguments are only valid until other code runs, so Given comes before any other instruction.
// With "saved", it goes on where it was suspended, and "args" are the two values for that place.
OUTLINE V run(V f, V self, u64 count, const V* args, V target, P saved) {
  if (is_own_stack_low()) return note_overflow(), ask(COMPLAINER, i64_V(TOO_DEEP));
  release_region();
  V unit = CAPTURE(f, ITS_UNIT);
  const Routine* routine = routine_of(unit);
  const Word* i = routine->code;
  Evaluation evaluation { innermost_evaluation, f, i, (u64)__builtin_frame_address(0) };
  innermost_evaluation = &evaluation;
  V *r = (V*)__builtin_alloca(8ul * routine->registers), *constants = (V*)DATA(unit) + LEN(unit), x, y;
  P has_thrown = &THROWING;
  if (UNLIKELY(saved)) i += resume(saved, r, routine->registers, args);
  else {
    r[RECEIVER] = self, r[CALLEE] = f, r[TARGET] = target, r[OUTER_RECORD] = CAPTURE(f, ITS_RECORD);
#pragma clang loop vectorize(disable) unroll(disable)
    for (u32 n = 0, given = i64_min(count, routine->parameters); n < routine->cleared; n++) r[FIRST_PARAMETER + n] = n < given ? UNTYPED(V, args + n) : 0;
  }

#define X(name) &&name,
  static const void* const operations[] = { EACH_OPERATION(X) };
#undef X
#define AT(n) UNTYPED(V, (i[n] < 0 ? constants : r) + i[n])
#define CONSTANT(n) (P)(constants + i[n])
#define CACHE(n) (*(Cache*)(i + (n)))
#define VARIABLE variable_in(r[i[2]], i[3], i[4])
// These take the number of operands. The first one is the register for the result. A jump has its distance behind the last one.
// The asm keeps the compiler from merging these jumps, which are predicted better apart.
#define NEXT(operands) do { const void* next = operations[*(i += 1 + (operands))]; asm volatile("" : "+r"(next) : "i"(__COUNTER__)); goto* next; } while (0)
#define GIVE(operands, value) do { x = (value), r[i[1]] = x; NEXT(operands); } while (0)
#define TRY(...) do { evaluation.instruction = i, __VA_ARGS__; if (UNLIKELY(*has_thrown)) goto failed; } while (0)
#define GIVE_OR_THROW(operands, ...) do { TRY(x = (__VA_ARGS__)); GIVE(operands, x); } while (0)
#define JUMP_IF(operands, condition) do { \
    if (!(condition)) NEXT((operands) + 2); \
    if (UNLIKELY(is_stopping())) goto stopped; \
    NEXT((operands) + UNTYPED(i32, i + 1 + (operands))); \
  } while (0)
#define REFUSE_IF(condition, why) do { if (UNLIKELY(condition)) { y = (why); goto refused; } } while (0)
#define ARE_NUMBERS (x = AT(2), y = AT(3), LIKELY(V_is_number(x) && V_is_number(y)))
#define UNARY(value) if (x = y = AT(2); LIKELY(V_is_number(x))) GIVE(2, value); goto unary
#define BINARY(value) if (ARE_NUMBERS) GIVE(3, value); goto binary
#define RELATION(sign) if (ARE_NUMBERS) GIVE(3, boolean(V_f64(x) sign V_f64(y))); goto relation
#define COMPARISON(sign) if (ARE_NUMBERS) JUMP_IF(3, (V_f64(x) sign V_f64(y)) == i[1]); goto comparison
#define CALL(operands, ...) x = AT(2); REFUSE_IF(!is_function(x), NOT_A_FUNCTION); GIVE_OR_THROW(operands, __VA_ARGS__)
#define CONSTRUCT(operands, ...) x = AT(2); REFUSE_IF(!dyn_is_constructor(x), NOT_A_CONSTRUCTOR); GIVE_OR_THROW(operands, __VA_ARGS__)
#define TAKE_OBJECT(n) x = AT(n); REFUSE_IF(x < 2, NOT_AN_OBJECT)
  if (UNLIKELY(is_stopping())) goto stopped;
  goto* operations[*i];

Move: GIVE(2, AT(2));
FarConstant: GIVE(3, UNTYPED(V, constants + UNTYPED(i32, i + 2)));
NewRecord: GIVE(4, new_variables(AT(2), i[3], i[4]));
CopyRecord: GIVE(1, P_V(dyn_list(LEN(r[i[1]]), (V*)DATA(r[i[1]]))));
Load:
  if (x = UNTYPED(V, VARIABLE); LIKELY(x != HOLE)) GIVE(4, x);
uninitialized:
  x = 0, y = UNINITIALIZED;
  goto refused;
Store:
  if (P at = VARIABLE; LIKELY(UNTYPED(V, at) != HOLE)) replace_at(at, AT(1));
  else goto uninitialized;
  NEXT(4);
BindThis:
  x = 0;
  REFUSE_IF(UNTYPED(V, VARIABLE) != HOLE, SECOND_SUPER);
Initialize:
  replace_at(VARIABLE, AT(1));
  NEXT(4);
Global:
  y = AT(2);
  if (Body* b = (Body*)(ELEMENT(support, GLOBAL_OBJECT) + 4); y < HEAP)
    if (Memo* m = first_memo(READS, LAYOUT(b), y); LIKELY((x = is_for(m, LAYOUT(b), y) ? value_by(m, b) : 0))) GIVE(2, x);
  TRY(x = dyn_get(ELEMENT(support, GLOBAL_OBJECT), AT(2)));
  if (LIKELY(x)) GIVE(2, x);
  x = y = AT(2);
  goto unary;

List: GIVE(3, P_V(dyn_list(i[3], r + i[2])));
Push: part_push(r[i[1]], AT(2)); NEXT(2);
Given: GIVE(2, P_V(dyn_list(i64_max(count - i[2], 0), args + i[2])));
Object: GIVE(2, P_V(dyn_object(REALM->empty_shape, REALM->object, i[2])));
ObjectOf:
  if (UNLIKELY(CACHE(4).shape == NO_SHAPE)) GIVE_OR_THROW(6, new_literal(AT(3), r + i[2], CACHE(4)));
  x = P_V(dyn_object(CACHE(4).shape, REALM->object, CACHE(4).position));
#pragma clang loop vectorize(disable) unroll(disable)
  for (u64 n = 0, first = i[2], all = CACHE(4).position; n < all; n++) keep(UNTYPED(V, x + 20 + 8 * n) = r[first + n]);
  GIVE(6, x);
Closure: GIVE(3, new_function(AT(2), AT(3)));
Get:
  TAKE_OBJECT(2);
  y = AT(3);
  if (u64 n = V_i64(y); has_tag(x, ARRAY_TAG, ARRAY_TAG) && n < LEN(x) && i64_V(n) == y && ELEMENT(x, n) != HOLE) GIVE(3, ELEMENT(x, n));
  GIVE_OR_THROW(3, HAS_PARTS ? part_get_computed(x, y, 0, 0, 0, 0) : dyn_get(x, y));
GetNamed:
  if (x = AT(2); LIKELY(has_shape(x, CACHE(4).shape))) GIVE(6, SLOT((Body*)(x + 4), CACHE(4).position));
  REFUSE_IF(x < 2, NOT_AN_OBJECT);
  if (y = UNTYPED(V, CONSTANT(3)); y < HEAP) {
    Body* b = body_of(start_of(x));
    if (Memo* m = first_memo(READS, LAYOUT(b), y); LIKELY(is_for(m, LAYOUT(b), y))) {
      if (!is_own(m)) GIVE(6, UNTYPED(V, R_P(m->where)));
      if (UNLIKELY(is_due(CACHE(4))) && !(SHAPE(b)->flags & UNIQUE) && is_ordinary(x)) fill_cache(CACHE(4), b->shape, m->where / 8);
      GIVE(6, UNTYPED(V, R_P(b->slots + m->where)));
    }
  } else if (is_ordinary(x)) {
    Shape* s = SHAPE((Body*)(x + 4));
    if (u32 n = CACHE(4).position; (s->flags & ~WATCHED) == UNIQUE && n < s->count && UNTYPED(u64, PROPERTIES(s) + n) == y) GIVE(6, SLOT((Body*)(x + 4), n));
  }
  GIVE_OR_THROW(6, member_of(x, CONSTANT(3), CACHE(4)));
GetLength:
  TAKE_OBJECT(2);
  if (is_string(x) || (has_tag(x, ARRAY_TAG, ARRAY_TAG) && !dyn_state(x))) GIVE(2, i64_V(LEN(x)));
  GIVE_OR_THROW(2, dyn_get(x, REALM->length_key));
Set: TAKE_OBJECT(1); TRY(HAS_PARTS ? (void)part_set_computed(x, AT(2), AT(3)) : dyn_set(x, AT(2), AT(3), false)); NEXT(3);
SetLoosely: TAKE_OBJECT(1); TRY(HAS_PARTS ? (void)part_offer_computed(x, AT(2), AT(3)) : dyn_offer(x, AT(2), AT(3))); NEXT(3);
SetNamed:
SetNamedLoosely:
  if (x = AT(1); has_shape(x, CACHE(4).shape) && LIKELY(CACHE(4).position < ((Body*)(x + 4))->room >> 1)) {
    replace_at(R_P(((Body*)(x + 4))->slots) + 8 * CACHE(4).position, AT(3));
    NEXT(6);
  }
  REFUSE_IF(x < 2, NOT_AN_OBJECT);
  TRY(*i == OpSetNamed ? set_member<true>(x, CONSTANT(2), AT(3), CACHE(4)) : set_member<false>(x, CONSTANT(2), AT(3), CACHE(4)));
  NEXT(6);
Define: TRY(dyn_set(AT(1), AT(2), AT(3), true)); NEXT(3);
Nonnull: TAKE_OBJECT(1); NEXT(1);

Call0: CALL(3, call_any(x, AT(3)));
Call1: CALL(4, call_any(x, AT(3), AT(4)));
Call2: CALL(5, call_any(x, AT(3), AT(4), AT(5)));
Call3: CALL(6, call_any(x, AT(3), AT(4), AT(5), AT(6)));
Call4: CALL(7, call_any(x, AT(3), AT(4), AT(5), AT(6), AT(7)));
Call: CALL(5, enter(V_P(x), AT(3), i[5], r + i[4], 0));
Apply: CALL(4, dyn_apply(x, AT(3), V_P(r[i[4]]), 0));
New: CONSTRUCT(5, enter(V_P(x), 0, i[5], r + i[4], AT(3)));
NewWithList: CONSTRUCT(4, dyn_apply(x, 0, V_P(r[i[4]]), AT(3)));

Visit: r[i[1]] = i64_V(i + 4 - routine->code); JUMP_IF(1, true);
GoBack: goto* operations[*(i = routine->code + V_i64(r[i[1]]))];
Jump: JUMP_IF(0, true);
If: JUMP_IF(1, is_truthy(AT(1)));
Unless: JUMP_IF(1, !is_truthy(AT(1)));
IfNullish: JUMP_IF(1, AT(1) < 2);
IfPresent: JUMP_IF(1, AT(1) >= 2);
IfOwn:
  x = AT(1), y = AT(2);
  JUMP_IF(2, is_object(x) && (is_hidden(y) || !dyn_state(x)) && dyn_has(x, y, true));
IfInScope: TRY(x = is_in_scope(AT(1), AT(2))); JUMP_IF(2, x);
IfType: JUMP_IF(3, (part_kind(AT(2)) == (V)i[3]) == i[1]);
IfIdentical: JUMP_IF(3, (AT(2) == AT(3)) == i[1]);
IfSame: JUMP_IF(3, are_same(AT(2), AT(3)) == i[1]);
IfEqual:
  if (ARE_NUMBERS) JUMP_IF(3, (V_f64(x) == V_f64(y)) == i[1]);
  TRY(x = are_equal(x, y));
  JUMP_IF(3, x == boolean(i[1]));
IfLess: COMPARISON(<);
IfAtMost: COMPARISON(<=);
IfMore: COMPARISON(>);
IfAtLeast: COMPARISON(>=);
comparison: TRY(x = compared(*i - OpIfSame + OpSame, x, y)); JUMP_IF(3, x == boolean(i[1]));

Iterate:
  TAKE_OBJECT(2);
  r[i[1] + 1] = i64_V(0);
  GIVE_OR_THROW(2, HAS_PARTS ? counted<iterate_counted>(x) : ask(OPERATOR, i64_V(OpIterate), x));
Step:
  // What has ended or thrown is not to be closed.
  if (!(y = std::exchange(r[i[2]], 0))) JUMP_IF(3, true);
  // The count is in the low bits of a number.
  if (u64 n = r[i[2] + 1]++ - i64_V(0); TAG(y) != ARRAY_TAG) {
    if (HAS_PARTS && !i[3]) TRY(x = part_next(y, n));
    else TRY(x = ask(STEPPER, y, i64_V(i[3])), x = x == ELEMENT(support, STEPPER) ? HOLE : x);
  } else if (n >= LEN(y) || (x = ELEMENT(y, n)) == HOLE) TRY(x = (i64)n < dyn_length(V_P(y)) ? dyn_get(y, i64_V(n)) : HOLE);
  if (x != HOLE) r[i[1]] = x, r[i[2]] = y;
  JUMP_IF(3, x == HOLE);
Close:
  if (y = r[i[1]]; y && TAG(y) != ARRAY_TAG) TRY(ask(STEPPER, y, i64_V(i[2])));
  NEXT(2);

NewFrame: GIVE(2, new_frame(routine->registers, AT(2)));
Hand: CAPTURE(r[i[1]], i[2]) = AT(3); NEXT(3);
Suspend:
  suspend(r[i[2]], r, i[3], i + 4 - routine->code);
Return:
  x = AT(1);
leave:
  return innermost_evaluation = evaluation.outer, x;
Await: TRY(await_step_counted(r[i[1]], AT(2), AT(3))); NEXT(3);
Awaited: GIVE_OR_THROW(2, part_awaited(r[i[2]]));

Throw:
  throw_value(AT(1));
  goto failed;
refused:
  evaluation.instruction = i, ask(COMPLAINER, i64_V(y), x);
failed:
  if (x = 0; is_stopping() || !(i = handler_at(routine, i))) goto leave;
  goto* operations[*i];
Catch:
  THROWING = false;
  r[i[1]] = UNTYPED(V, R_P(REALM->thrown)), UNTYPED(V, R_P(REALM->thrown)) = 0;
  NEXT(1);
stopped:
  x = throw_value(P_V(str_ascii("Script execution was terminated")));
  goto leave;

Not: GIVE(2, boolean(!is_truthy(AT(2))));
Typeof: GIVE(2, ELEMENT(support, TYPE_NAMES + part_kind(AT(2))));
LooseThis: if (x = y = AT(2); is_object(x)) GIVE(2, x); goto unary;
ToKey: if (x = y = AT(2); !is_object(x)) GIVE(2, x); goto unary;
Text:
  if (x = y = AT(2); is_string(x) || !V_is_ref(x)) GIVE(2, P_V(to_string(x)));
unary: GIVE_OR_THROW(2, ask(OPERATOR, i64_V(*i), x, y));
Numeric: Plus: UNARY(x);
Increase: UNARY(f64_V(V_f64(x) + 1));
Decrease: UNARY(f64_V(V_f64(x) - 1));
Negate: UNARY(V_f64(x) == V_f64(x) ? f64_V(-V_f64(x)) : x);
Invert: UNARY(f64_V(~int32_of(x)));

Same: GIVE(3, boolean(are_same(AT(2), AT(3))));
Equal: GIVE_OR_THROW(3, are_equal(AT(2), AT(3)));
Less: RELATION(<);
AtMost: RELATION(<=);
More: RELATION(>);
AtLeast: RELATION(>=);
relation: GIVE_OR_THROW(3, compared(*i, x, y));
Add:
  if (ARE_NUMBERS) GIVE(3, f64_V(V_f64(x) + V_f64(y)));
  GIVE_OR_THROW(3, sum_of(x, y, i[1] == i[2]));
Subtract: BINARY(f64_V(V_f64(x) - V_f64(y)));
Multiply: BINARY(f64_V(V_f64(x) * V_f64(y)));
Divide: BINARY(f64_V(V_f64(x) / V_f64(y)));
Remainder: BINARY(f64_V(f64_mod(V_f64(x), V_f64(y))));
And: BINARY(f64_V(int32_of(x) & int32_of(y)));
Or: BINARY(f64_V(int32_of(x) | int32_of(y)));
Xor: BINARY(f64_V(int32_of(x) ^ int32_of(y)));
Left: BINARY(f64_V((i32)((u32)int32_of(x) << (int32_of(y) & 31))));
Right: BINARY(f64_V(int32_of(x) >> (int32_of(y) & 31)));
Unsigned: BINARY(f64_V((u32)int32_of(x) >> (int32_of(y) & 31)));
In: if (x = AT(2), y = AT(3); is_object(y)) GIVE_OR_THROW(3, boolean(HAS_PARTS ? !!part_has(y, x, 0, 0, 0, 0) : dyn_has(y, x, false))); goto binary;
Instanceof: if (x = AT(2), y = AT(3); is_function(y)) GIVE_OR_THROW(3, boolean(HAS_PARTS ? !!part_instanceof(x, y) : dyn_instanceof(x, y))); goto binary;
Power: BINARY(f64_V(f64_pow(V_f64(x), V_f64(y))));
binary: GIVE_OR_THROW(3, ask(OPERATOR, i64_V(*i), x, y));
#undef AT
#undef CONSTANT
#undef CACHE
#undef RELATION
#undef VARIABLE
#undef NEXT
#undef GIVE
#undef TRY
#undef GIVE_OR_THROW
#undef JUMP_IF
#undef REFUSE_IF
#undef ARE_NUMBERS
#undef UNARY
#undef BINARY
#undef COMPARISON
#undef CALL
#undef CONSTRUCT
#undef TAKE_OBJECT
#undef EACH_OPERATION
}
}

#include "foreseen.h"

static B dyn_is_atom(V key) { return is_atom(key); }
static B dyn_is_sloppy_text(V f) {
  return has_tag(f, FUNCTION_TAG, FUNCTION_TAG) && (INFO(f) == &Evaluator::descriptions[Evaluator::FUNCTION].info || is_foreseen_sloppy(f));
}
extern "C" const char* Bun__StaticTier__option(size_t);
// Otherwise every text goes to the engine, which refuses it. Only a program with the system library can have options built in.
static B dyn_may_evaluate(void) {
  auto forbids = [](const char* words) { return words && strstr(words, "disallow-code-generation"); };
  for (u64 n = 0; program.has_system && Bun__StaticTier__option(n); n++) if (forbids(Bun__StaticTier__option(n))) return false;
  return !forbids(getenv("BUN_OPTIONS"));
}
// Runs the unit of a whole text. Its one parameter has the variables around that.
static V dyn_evaluate(P support, P unit, V self, V around) {
  if (marks) record_text(Evaluator::source_of(P_V(unit)));
  if (!Evaluator::support) Evaluator::support = P_V(support), Evaluator::describe_forms();
  return Evaluator::run(Evaluator::new_function(P_V(unit), 0), self, 1, &around, 0, nullptr);
}
#include "evaluator_source.h"
