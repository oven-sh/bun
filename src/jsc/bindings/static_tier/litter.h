// clang-format off
// The runtime has many small buffers that only hold something for a moment. A rest gives back their pages too.

// Unlike "advise", it goes by the pages of this system.
static void discard(const void* from, const void* to) {
  u64 step = getpagesize(), first = ((u64)from + step - 1) & -step, end = (u64)to & -step;
  if (first < end) madvise((P)first, end - first, MADV_DONTNEED);
}
// Those with nothing but zeros. Reading one that is absent would take a fault.
static void discard_blank(const void* from, const void* to) {
  u8 present[256];
  for (u64 step = getpagesize(), at = ((u64)from + step - 1) & -step, end = (u64)to & -step; at < end;) {
    u64 count = std::min((end - at) / step, sizeof present), first = at;
    if (mincore((P)at, count * step, present)) return;
    for (u64 n = 0; n < count; n++, at += step)
      if (!(present[n] & 1) || *(P)at || memcmp((P)at, (P)at + 1, step - 1)) discard((P)std::exchange(first, at + step), (P)at);
    discard((P)first, (P)at);
  }
}
// Only for where any code of the program could run too. What makes room for an allocation must not call it, since these buffers may be in use.
OUTLINE void clear_litter(void) {
  if (!program.tidies || FENCING || is_prebuilding || is_touring || scout || !is_between_jobs()) return;
  // The allocator would keep up to a few megabytes for each pause, however long.
  mi_stop_keeping_buffers();
  if (last_url && last_url->length() > PAGE) forget_url();
  discard(DESK.portion, &DESK.cold + 1), state.cold_key = 0;
  discard((P)text + 2 * text_top, (P)text + 2 * text_capacity);
  if (is_text_mapped) discard(DESK.text, std::end(DESK.text));
  discard(state.re_stack.items + state.re_stack.length, state.re_stack.items + state.re_stack.capacity);
  discard(scratch + scratch_used, scratch + scratch_size);
  if (mark_stack) discard((P)mark_stack - SEGMENT, mark_stack);
  discard_blank(piles, std::end(piles));
  // A lean process lacks parts of these tables.
  if (u64 end = std::min(page_top, LOWER_PAGES) * PAGE; HAS_PARTS && !lean.is_on) {
    discard_blank(card_of(IMAGE), card_of(IMAGE + program.data_size));
    for (P table : { (P)CARDS, (P)live_bits }) discard_blank(table + HEAP / CARD, table + end / CARD);
  }
  // The call itself needs a little of the stack.
  P top = (P)currentStackPointer();
  if ((u64)top - STACK_BOTTOM - 2 * SEGMENT < HEAP - STACK_BOTTOM - 2 * SEGMENT) discard(top - 2 * SEGMENT, top - 4096);
}
