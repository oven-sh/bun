// clang-format off
// Cells of the heap that have one owner, which drops them: the frames of coroutines, and the reactions of promises. See "Futures" in DESIGN.md.
// The collector frees those whose owner never gets that far, such as a frame that waits for a promise which nothing can settle.

// Each collection empties these lists.
static R dropped_boxes[BINS];
INLINE P new_box(u64 size) {
  R& first = dropped_boxes[bin_of(size)];
  P cell = R_P(first);
  if (UNLIKELY(!cell)) return cell = part_alloc(size), awaited_cell = 0, cell;
  // It may be old.
  return first = UNTYPED(R, cell + 8), note_store(cell), cell;
}
// It becomes an empty record, since a dead register may still point at it.
INLINE void drop_box(V cell, u64 size) {
  if (UNLIKELY(is_prebuilding || cell >> PAGE_BITS < first_own_page)) return;
  if (FINDS_DANGLING) return mark_dropped(V_P(cell), size);
  if (STRESSING && SHORT_TAG(cell) == CELL_TAG && !LEN(cell)) die("a cell was dropped twice");
  if (STRESSING) memset(V_P(cell), 0xdb, size);
  HEADER(cell) = CELL_TAG, LEN(cell) = 0;
  if (UNLIKELY(census)) return count_drop(V_P(cell));
  // Half of them keep their poison.
  if (static u32 drops; !STRESSING || key_hash(drops++) & 64) UNTYPED(R, cell + 8) = std::exchange(dropped_boxes[bin_of(size)], cell);
}
template<typename Fill> INLINE V boxed_closure(V address, u32 captures, Fill fill) {
  P f = new_box(24 + 8 * captures);
  HEADER(f) = FUNCTION_TAG, UNTYPED(R, f + 20) = address;
  const FunctionKind* kind = ((PartInfo*)address)->kind();
  LAYOUT(f + 4) = LAYOUT(kind), UNTYPED(u64, f + 12) = kind->slots;
  return fill(f + 24), P_V(f);
}
template<typename... Values> INLINE V box_of(V info, Values... values) { return boxed_closure(info, sizeof...(values), with(values...)); }
template<typename... Values> INLINE V boxed_object(V shape, R proto, Values... values) {
  P o = new_box(20 + 8 * sizeof...(values));
  HEADER(o) = OBJECT_TAG, set_body(o + 4, shape, proto, P_R(o + 20), sizeof...(values) << 1);
  return with(values...)(o + 20), P_V(o);
}
static V part_drop_frame(V f, V size) { return drop_box(f, size), 0; }
INLINE V drop_closure(V f) { return part_drop_frame(f, 24 + 8 * INFO(f)->captures); }

// A frame sets its card when it resumes, and its stores have no barrier. A collection sets that of each cell that the stack points at, but for these.
static Vector frames_of_build;
// The caller stores any further values. See "FRAME_KEYS" for the first three slots.
static V part_frame(V info, V size, V a, V b, V c) {
  P f = new_box(size);
  // The smallest has no slot for "c".
  if (size > 64) {
    // These may reach back into what is stored below.
    for (P at = f + size; at > f + 72; at -= 64) { memset(at - 64, 0, 64); asm("" : "+r"(at)); }
    with(c)(f + 64);
  }
  HEADER(f) = FUNCTION_TAG, set_body(f + 4, REALM->empty_shape, 0, 0, 0), UNTYPED(R, f + 20) = info;
  with(0ul, 0ul, 0ul, a, b)(f + 24);
  if (UNLIKELY(is_prebuilding)) vector_push(&frames_of_build, P_R(f));
  return P_V(f);
}

// The objects that a coroutine owns each have a slot of its frame.
INLINE void drop_boxed(V slot) {
  // The collector has a list of those with a shape of their own.
  if (V o = std::exchange(UNTYPED(V, slot), 0); o && (SHORT_TAG(o) == CELL_TAG || !(SHAPE(body_of(V_P(o)))->flags & UNIQUE))) drop_box(o, PAGE_OF(o)->size);
}
static V part_box(V slot, V size) { return drop_boxed(slot), UNTYPED(V, slot) = P_V(new_box(size)); }
static V part_drop_boxes(V first, V bits) {
  for (; bits; bits &= bits - 1) drop_boxed(first + 8 * __builtin_ctzl(bits));
  return 0;
}
