// clang-format off
// Objects that src/parts/owned.ts has proven to be dead at some point. They look like any other, but dropping one does nothing.
// "framed" ones are at an address in the frame of their function, and "owned" ones in the region, whose top that function puts back.
//
// The collector reads a frame as a root, and follows no pointer into it. What they grow into is on the heap.

template<typename... Values> static V framed_object_of(V at, V shape, Values... values) { return object_at(V_P(at), shape, sizeof...(values) ?: 4, with(values...)); }
template<typename... Values> static V framed_closure_of(V at, V info, Values... values) { return closure_at(V_P(at), info, with(values...)); }
template<typename... Values> static V framed_array_of(V at, Values... values) {
  return with(values...)(V_P(at) + 32), list_at(V_P(at), sizeof...(values) ?: OWNED_ROOM, sizeof...(values));
}
UP_TO_FOUR(framed_object) UP_TO_FOUR(framed_closure) UP_TO_FOUR(framed_array)
// The values are already there.
static V part_framed_object(V at, V shape, V room) { return object_at(V_P(at), shape, room, with()); }
static V part_framed_closure(V at, V info) { return closure_at(V_P(at), info, with()); }
static V part_framed_array(V at, V room, V count) { return list_at(V_P(at), room, count); }

template<typename... Values> static V owned_object_of(V shape, Values... values) { return new_object<IN_REGION>(shape, sizeof...(values) ?: 8, with(values...)); }
template<typename... Values> static V owned_closure_of(V info, Values... values) { return new_closure<IN_REGION>(info, sizeof...(values), with(values...)); }
template<typename... Values> static V owned_array_of(Values... values) { return framed_array_of(P_V(alloc_in<IN_REGION>(32 + 8 * (sizeof...(values) ?: OWNED_ROOM))), values...); }
UP_TO_FOUR(owned_object) UP_TO_FOUR(owned_closure) UP_TO_FOUR(owned_array)
static V part_owned_object(V shape, V count, V values, V room) { return new_object<IN_REGION>(shape, room, with_all(count, values, count)); }
static V part_owned_closure(V info, V count, V values) { return new_closure<IN_REGION>(info, count, with_all(count, values, count)); }
static V part_owned_array(V count, V values) {
  V list = new_list<IN_REGION>(count);
  return with_all(count, values, count)(DATA(list)), LEN(list) = count, list;
}
static V part_owned_list(V room) { return new_list<IN_REGION>(room); }
static V part_owned_cell(V value) { return new_record<IN_REGION>(1, with(value)); }
MAKES_RECORDS(part_owned_make, IN_REGION)
static V part_owned_record(V count) { return new_record<IN_REGION>(count, with_all(0, 0, count)); }
static V part_owned_rest(V from, V, V a, V b, V c, V d) {
  u32 count = argument_count();
  if (count > 4 || count < from) return part_rest(from, 0, a, b, c, d);
  for (count -= from; from--;) a = b, b = c, c = d;
  V list = owned_array_of(a, b, c, d);
  return LEN(list) = count, list;
}
static V part_owned_rest0(V, V, V a, V b, V c, V d) { return part_owned_rest(0, 0, a, b, c, d); }
constexpr auto part_owned_instance = new_instance<IN_REGION>;

// With --check, a drop leaves nothing that could pass for an object. The first takes an address, plus its size << 32.
static V part_drop_framed(V place) { return FINDS_DANGLING ? end_loan_of(place) : place && memset(R_P((u32)place), 0xdb, place >> 32); }
static V part_drop_region(V tops) {
  if (FINDS_DANGLING) return drop_piles_for_good(tops);
  for (u32 pile = 0; pile < PILES; pile++)
    for (u64 n = top_of(pile, tops); n < top_of(pile); n++)
      if (P cell = R_P(piles[pile][n]); cell && (pile < VIEWS || HEADER(cell) & IS_PILED)) {
        // A dead register may still point at it. Half of them keep their poison.
        unfence(cell), memset(cell, 0xdb, size_of_cell(P_R(cell))), HEADER(cell) = CELL_TAG | IS_PILED, LEN(cell) = 0;
        if (static u32 drops; key_hash(drops++) & 64) piles[pile][n] = 0;
      }
  return state.region = tops, 0;
}
