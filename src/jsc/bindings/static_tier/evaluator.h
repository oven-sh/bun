// clang-format off
// Runs code from a string. runtime/evaluator of packages/bun-static makes the instructions, and they are trusted.

namespace Evaluator {
#define EACH_OPERATION(X) X(Move) X(Load) X(Store) X(Cell) X(Share) X(List) X(Object) X(Get) X(Set) X(SetLoosely) X(Define) X(Call) X(New) \
  X(Jump) X(If) X(Unless) X(IfNullish) X(Return) X(Throw) X(Catch) X(Not) X(Typeof) X(ToKey) X(Text) X(Numeric) X(Increase) X(Decrease) \
  X(Same) X(Equal) X(Less) X(AtMost) X(More) X(AtLeast) X(Add) X(Subtract) X(Multiply) X(Divide) X(Remainder) \
  X(And) X(Or) X(Xor) X(Left) X(Right) X(Unsigned) X(Power) X(In) X(Instanceof)
// An operand is a register, or the complement of the position of a constant or a captured cell. `a` is mostly the result.
struct Instruction { i32 op, a, b, c, handler, from, middle, to; };
// The first constants. The code starts with the numbers of registers and of parameters.
enum { INSTRUCTIONS, SOURCE, COMPLAIN, OPERATE, TYPES };

INLINE B is_truthy(V v) { return v < 16 ? v == 3 : V_is_number(v) ? fabs(V_f64(v)) > 0 : TAG(v) == STRING_TAG ? LEN(v) : TAG(v) != ZERO_TAG; }
INLINE B are_same(V a, V b) { return V_is_number(a) ? V_f64(a) == V_f64(b) : a == b || (V_is_ref(a) && V_is_ref(b) && dyn_same_text(V_P(a), V_P(b))); }
INLINE i32 int32_of(V v) { return LIKELY(V_i64(v) != INT64_MIN) ? V_i64(v) : wrap_int32(V_f64(v)); }
INLINE u32 type_of(V v) { return v < 16 ? i64_min(v, 2) : V_is_number(v) ? 3 : TAG(v) == STRING_TAG ? 4 : is_function(v) ? 7 : is_object(v) ? 1 : TAG(v) == SYMBOL_TAG ? 5 : 6; }
RARE void complain(P unit, const Instruction* i, V subject) {
  P source = V_P(ELEMENT(unit, SOURCE));
  V whole = P_V(str_slice(source, i->from, i->to)), head = P_V(str_slice(source, i->from, i->middle));
  V args[] = { i64_V(i->op), subject, whole, head };
  enter(V_P(ELEMENT(unit, COMPLAIN)), 0, 4, args, 0);
}
OUTLINE V operate(P unit, i32 op, V a, V b) {
  V args[] = { i64_V(op), a, b };
  return enter(V_P(ELEMENT(unit, OPERATE)), 0, 3, args, 0);
}
}

extern "C" const char* Bun__StaticTier__option(size_t);
// Otherwise every text goes to the engine, which refuses it. Only a program with the system library can have options built in.
static B dyn_may_evaluate(void) {
  auto forbids = [](const char* words) { return words && strstr(words, "disallow-code-generation"); };
  for (u64 n = 0; program.has_system && Bun__StaticTier__option(n); n++) if (forbids(Bun__StaticTier__option(n))) return false;
  return !forbids(getenv("BUN_OPTIONS"));
}
static V dyn_evaluate(P unit, P cells, V self, V callee, P given) {
  using namespace Evaluator;
  const i32* code = (i32*)DATA(V_P(ELEMENT(unit, INSTRUCTIONS)));
  const Instruction* i = (Instruction*)(code + 2);
  V *r = (V*)memset(__builtin_alloca(8ul * code[0]), 0, 8ul * code[0]), x, y;
  P constants = DATA(unit);
  r[0] = self, r[1] = callee, r[2] = P_V(given);
  for (u32 n = 0; n < LEN(given) && n < code[1]; n++) r[3 + n] = ELEMENT(given, n);
#define X(name) &&name,
  static const void* const operations[] = { EACH_OPERATION(X) };
#undef X
#define AT(n) UNTYPED(V, i->n < 0 ? constants + 8l * ~i->n : (P)(r + i->n))
#define CELL_AT(n) V_P(i->n < 0 ? ELEMENT(cells, ~i->n) : r[i->n])
#define GO(next) goto* operations[(i = (next))->op]
#define JUMP_IF(condition) if (condition) { if (UNLIKELY(is_stopping())) goto stopped; GO((Instruction*)(code + i->a)); } GO(i + 1)
#define GIVE(value) do { x = (value), r[i->a] = x; GO(i + 1); } while (0)
#define GIVE_OR_THROW(value) do { x = (value); if (UNLIKELY(THROWING)) goto failed; GIVE(x); } while (0)
#define IF_NUMBERS(value) if (x = AT(b), y = AT(c); LIKELY(V_is_number(x) && V_is_number(y))) GIVE(value)
#define ARITHMETIC(value) IF_NUMBERS(value); goto slowly
  GO(i);
Move: GIVE(AT(b));
Load:
  if (x = ELEMENT(CELL_AT(b), 0); LIKELY(x != HOLE)) GIVE(x);
early:
  x = 0;
refused:
  complain(unit, i, x);
failed:
  if (i->handler) GO((Instruction*)(code + i->handler));
  x = 0;
  goto leave;
Store:
  if (UNLIKELY(i->c && ELEMENT(CELL_AT(b), 0) == HOLE)) goto early;
  replace_at(DATA(CELL_AT(b)), AT(a));
  GO(i + 1);
Cell: y = P_V(dyn_array(1)), ELEMENT(y, LEN(y)++) = i->c ? HOLE : AT(b); GIVE(y);
Share: GIVE(P_V(CELL_AT(b)));
List: GIVE(P_V(dyn_list(i->c, r + i->b)));
Object: GIVE(P_V(dyn_object(REALM->empty_shape, REALM->object, i->c)));
Get:
  if (x = AT(b), y = AT(c); UNLIKELY(x < 2)) goto refused;
  if (y == REALM->length_key && (is_string(x) || has_tag(x, ARRAY_TAG, ARRAY_TAG)) && !dyn_state(x)) GIVE(i64_V(LEN(x)));
  if (V found = y - IMAGE < CODE - IMAGE && y != REALM->length_key ? recall(body_of(start_of(x)), y) : HOLE; found != HOLE) GIVE(found);
  GIVE_OR_THROW(dyn_get(x, y));
SetLoosely:
  if (x = AT(a); UNLIKELY(x < 2)) goto refused;
  dyn_offer(x, AT(b), AT(c));
  goto stored;
Set:
  if (x = AT(a); UNLIKELY(x < 2)) goto refused;
  dyn_set(x, AT(b), AT(c), false);
  goto stored;
Define:
  dyn_set(AT(a), AT(b), AT(c), true);
stored:
  if (UNLIKELY(THROWING)) goto failed;
  GO(i + 1);
Call:
  if (x = r[i->b]; UNLIKELY(!is_function(x))) goto refused;
  GIVE_OR_THROW(enter(V_P(x), r[i->b + 1], i->c, r + i->b + 2, 0));
New:
  if (x = r[i->b]; UNLIKELY(!dyn_is_constructor(x))) goto refused;
  GIVE_OR_THROW(dyn_construct(x, i->c, r + i->b + 2, x));
Jump: JUMP_IF(true);
If: JUMP_IF(is_truthy(AT(b)));
Unless: JUMP_IF(!is_truthy(AT(b)));
IfNullish: JUMP_IF(AT(b) < 2);
Throw:
  UNTYPED(V, R_P(REALM->thrown)) = AT(b), THROWING = true;
  goto failed;
stopped:
  UNTYPED(V, R_P(REALM->thrown)) = P_V(str_ascii("Script execution was terminated")), THROWING = true, x = 0;
  goto leave;
Catch:
  if (UNLIKELY(is_stopping())) { x = 0; goto leave; }
  THROWING = false; GIVE(UNTYPED(V, R_P(REALM->thrown)));
Not: GIVE(3 - is_truthy(AT(b)));
Typeof: GIVE(UNTYPED(V, constants + 8 * (TYPES + type_of(AT(b)))));
// `c` is the object, whose being nullish is found out first.
ToKey: if (x = AT(b), y = AT(c); !is_object(x) || y < 2) GIVE(x); goto slowly;
Text: if (x = y = AT(b); is_string(x)) GIVE(x); goto slowly;
Numeric: if (x = y = AT(b); V_is_number(x)) GIVE(x); goto slowly;
Increase: if (x = y = AT(b); LIKELY(V_is_number(x))) GIVE(f64_V(V_f64(x) + 1)); goto slowly;
Decrease: if (x = y = AT(b); LIKELY(V_is_number(x))) GIVE(f64_V(V_f64(x) - 1)); goto slowly;
Same: GIVE(2 + are_same(AT(b), AT(c)));
Equal:
  if (x = AT(b), y = AT(c); x < 2 || y < 2) GIVE(2 + (x < 2 && y < 2));
  if (type_of(x) == type_of(y)) goto Same;
  goto slowly;
Less: ARITHMETIC(2 + (V_f64(x) < V_f64(y)));
AtMost: ARITHMETIC(2 + (V_f64(x) <= V_f64(y)));
More: ARITHMETIC(2 + (V_f64(x) > V_f64(y)));
AtLeast: ARITHMETIC(2 + (V_f64(x) >= V_f64(y)));
Add:
  IF_NUMBERS(f64_V(V_f64(x) + V_f64(y)));
  if (!is_string(x) || !is_string(y) || LEN(x) + LEN(y) >= MAX_LENGTH) goto slowly;
  GIVE(P_V((i->a == i->b ? str_append : str_add)(V_P(x), V_P(y))));
Subtract: ARITHMETIC(f64_V(V_f64(x) - V_f64(y)));
Multiply: ARITHMETIC(f64_V(V_f64(x) * V_f64(y)));
Divide: ARITHMETIC(f64_V(V_f64(x) / V_f64(y)));
Remainder: ARITHMETIC(f64_V(f64_mod(V_f64(x), V_f64(y))));
And: ARITHMETIC(f64_V(int32_of(x) & int32_of(y)));
Or: ARITHMETIC(f64_V(int32_of(x) | int32_of(y)));
Xor: ARITHMETIC(f64_V(int32_of(x) ^ int32_of(y)));
Left: ARITHMETIC(f64_V((i32)((u32)int32_of(x) << (int32_of(y) & 31))));
Right: ARITHMETIC(f64_V(int32_of(x) >> (int32_of(y) & 31)));
Unsigned: ARITHMETIC(f64_V((u32)int32_of(x) >> (int32_of(y) & 31)));
Power: In: Instanceof:
  x = AT(b), y = AT(c);
slowly:
  GIVE_OR_THROW(operate(unit, i->op, x, y));
Return:
  x = AT(b);
leave:
  return x;
#undef AT
#undef CELL_AT
#undef GO
#undef JUMP_IF
#undef GIVE
#undef GIVE_OR_THROW
#undef IF_NUMBERS
#undef ARITHMETIC
#undef EACH_OPERATION
}
