// clang-format off
// An object that is asleep passes no test of its shape or its header. Each use of it then comes to "is_bodiless" or "is_packed", which wake it.
// That tells which objects the program has left alone, at no cost to any fast path, and lets stowing.h put away what only they lead to.
//
// Its header has IS_ASLEEP and IS_BODILESS, and a decoy takes the place of its shape. An ordinary object has its shape in place of its room,
// and that in place of the marks of a promise. A packed one gets its header and its shape back from its declaration. All else stays where it is.

// What src/parts/sleep.ts writes. The second decoy is for an object with tickets. The hashes are in order, and of the keys that "may_sleep" looks for.
struct SleepRules { Shape decoys[2]; u32 count, hashes[]; };
INLINE const SleepRules& sleep_rules(void) { return *(SleepRules*)R_P(program.sleep_rules); }
INLINE u32 decoy_for(B has_tickets) { return program.sleep_rules + has_tickets * sizeof(Shape); }

// A ticket stands for the cell at a position in the attic, in a whole value or in half of one. Only a sleeper has any, besides the attic itself.
constexpr u32 MAX_ATTIC = 1 << 24, FIRST_TICKET = 17;
static_assert(FIRST_TICKET + 4 * MAX_ATTIC < IMAGE);
INLINE B is_ticket(V v) { return std::rotr(v - FIRST_TICKET, 2) < MAX_ATTIC; }
INLINE V ticket_for(u32 position) { return FIRST_TICKET + 4 * position; }
INLINE u32 position_of_ticket(V ticket) { return (ticket - FIRST_TICKET) / 4; }

// These take a sleeper, and leave it asleep.
INLINE B has_tickets(P o) { return LEN(o) == decoy_for(true); }
INLINE B sleeps_packed(P o) { return HEADER(o) & (PACKED_BITS ^ IS_ASLEEP); }
INLINE const Declaration& declaration_of_sleeper(P o) {
  Header awake { HEADER(o) ^ IS_ASLEEP };
  return declaration_for((P)&awake);
}
INLINE FieldRange fields_of_sleeper(P o) { return { declaration_of_sleeper(o).start, declaration_of_sleeper(o).values, declaration_of_sleeper(o).halves }; }
INLINE R prototype_of_sleeper(P o) { return sleeps_packed(o) && declaration_of_sleeper(o).header & IS_BODILESS ? R(0) : BODY(o)->proto; }
// Unless it is packed.
struct WordsOfBody { u32 shape, proto, slots, room; };
INLINE WordsOfBody body_of_sleeper(P o) { return { BODY(o)->room, BODY(o)->proto.word, BODY(o)->slots.word, (struct_bits(o) ^ IS_ASLEEP) >> STRUCT_SHIFT }; }
// Visits the whole values of a sleeper, and then the halves.
INLINE void each_value_of_sleeper(P o, auto visit) {
  auto each_whole = [&](P at, u64 count) __attribute__((always_inline)) { for (; count--; at += 8) visit(UNTYPED(V, at), at); };
  if (!sleeps_packed(o)) return each_whole(R_P(body_of_sleeper(o).slots), ((Shape*)R_P(body_of_sleeper(o).shape))->count);
  FieldRange d = fields_of_sleeper(o);
  each_whole(o + d.start, d.values);
  for (R& half : std::span((R*)(o + d.start + 8 * d.values), d.halves)) visit(+half, (P)&half);
}

INLINE void put_to_sleep(P o, B has_tickets) {
  if (!(HEADER(o) & PACKED_BITS)) HEADER(o) |= std::exchange(BODY(o)->room, BODY(o)->shape.word) << STRUCT_SHIFT;
  HEADER(o) |= IS_ASLEEP | IS_BODILESS, BODY(o)->shape.word = decoy_for(has_tickets);
}
// It keeps its tickets.
INLINE void end_sleep(P o) {
  if (!sleeps_packed(o)) {
    WordsOfBody b = body_of_sleeper(o);
    HEADER(o) = OBJECT_TAG, BODY(o)->shape.word = b.shape, BODY(o)->room = b.room;
    return;
  }
  const Declaration& d = declaration_of_sleeper(o);
  HEADER(o) = d.header, BODY(o)->shape = d.shape;
}
// "revoke" sees neither sleepers nor the attic.
INLINE void catch_up_on_revocation(P o) {
  if (HEADER(o) != OBJECT_TAG) return;
  if (Shape* s = SHAPE(BODY(o)); is_of_struct(s) && UNLIKELY(!structs[s->declared].root)) BODY(o)->shape = undeclared(s);
}

#include "first_keys.h"
// Not if some code reads its slots without a test. The runtime does so once it has seen an internal slot, and generated code where the solver has proven the position.
static B may_sleep(const Shape* s) {
  std::span properties(PROPERTIES(s), s->count);
  if (s->flags || std::ranges::any_of(properties, [](Property p) { return is_hidden(p.key) && !is_private(p.key); })) return false;
  auto is_proven = [](FirstKeys keys) { return std::binary_search(sleep_rules().hashes, sleep_rules().hashes + sleep_rules().count, keys.hash); };
  FirstKeys keys;
  for (auto [key, flags] : properties | std::views::take(FirstKeys::MAX)) {
    B has_name = is_atom(key) && is_text(key) && !IS_WIDE(R_P(key));
    if (keys.add(has_name ? std::string_view(DATA(R_P(key)), LEN(R_P(key))) : ""); is_proven(keys)) return false;
  }
  return keys.end(), !is_proven(keys);
}
// Takes any cell that is awake.
struct SleepTest {
  // Shapes, plus 1 if their objects may sleep.
  u32* known = (u32*)Scratch::calloc(4096 * sizeof(u32));
  ALWAYS_INLINE B operator()(P o) {
    B is_packed = TAG(o) == OBJECT_TAG && HEADER(o) & PACKED_BITS;
    if (is_packed && (!declaration_for(o).is_guessed || HEADER(o) != declaration_for(o).header || BODY(o)->shape != declaration_for(o).shape || !declaration_for(o).plain)) return false;
    if (!is_packed && (HEADER(o) != OBJECT_TAG || BODY(o)->room - 1 >= STRUCT_BIAS - 1)) return false;
    u32 shape = is_packed ? declaration_for(o).plain.word : BODY(o)->shape.word, &entry = known[shape * 0x9e3779b1 >> 20];
    if ((entry & ~1) != shape) entry = shape | may_sleep((Shape*)R_P(shape));
    return entry & 1;
  }
};
