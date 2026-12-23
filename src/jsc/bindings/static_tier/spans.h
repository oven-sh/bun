// clang-format off
// A string or a buffer of a few kilobytes can waste half of its pages. Once a heap has many, new ones lie across the pages of a span.
// See "Spans" in DESIGN.md.
//
// Those pages have the size of the cells, but nothing "carved" or "used", so whatever visits the cells of a page finds none. "next" is the offset in the span.

// A span has from 9 to 15 pages, and 32, 16, 8 or 4 cells.
INLINE u32 span_shift(u64 size) { return std::bit_width(size - 1) - 4; }
INLINE u32 span_pages(u64 size) { return ((size - 1) >> span_shift(size)) + 1; }
static struct Spans {
  // What is left of the current one, and the last cell that was dropped.
  P at, end, dropped;
  // The first pages of those with free cells.
  Vector partial;
} spans_by_size[32];
// The pages of such cells that the last collection has left outside of spans.
static u64 medium_pages;
INLINE Spans& spans_for(u64 size) { return spans_by_size[8 * (span_shift(size) - span_shift(MIN_MEDIUM)) + span_pages(size) - 9]; }

static P new_span(u32 size) {
  u32 count = span_pages(size);
  // Only a large cell can go to the shelf.
  if (lacks_pages_for(count * PAGE) || (HAS_PARTS && size > MAX_SMALL && !memory_ends_first && is_short_of((HEAP_END - HEAP) * 2 / 3))) return 0;
  // Its cells count instead, or each collection would wait for all holes to be filled and for more spans.
  until_collection += count * PAGE;
  P start = take_pages(count * PAGE, false);
  for (u32 n = 0; n < count; n++) PAGE_OF(start)[n] = Page { .bin = SPAN_BIN, .size = size, .free = PAGE, .next = n * PAGE };
  return start;
}
// Null if the usual cell is as good. This never collects.
OUTLINE P take_from_span(u64 bytes) {
  u64 size = span_pages(bytes) << span_shift(bytes), usual = usable_size(bytes);
  if (size >= (usual > PAGE ? usual : PAGE / (PAGE / usual))) return 0;
  Spans& s = spans_for(size);
  if (s.dropped) return std::exchange(s.dropped, UNTYPED(P, s.dropped + 8));
  for (;; s.at += size) {
    if (s.at == s.end) {
      P start = s.partial.length ? PAGE_START(s.partial.items[--s.partial.length]) : new_span(size);
      if (!start) return 0;
      s.at = start, s.end = start + span_pages(size) * PAGE;
    }
    if (has_bit(live_bits, P_R(s.at))) continue;
    // As in "take_pages".
    if (count_bytes(size); until_collection < 0 && !is_flattening) end_runs();
    return std::exchange(s.at, s.at + size);
  }
}
// It may collect.
OUTLINE P alloc_in_span(u64 bytes) {
  if (STRESSING) provoke();
  if (until_collection < 0) collect(AMID_OBJECT);
  return take_from_span(bytes);
}
static void drop_in_span(P cell) { HEADER(cell) = 0, UNTYPED(P, cell + 8) = std::exchange(spans_for(PAGE_OF(cell)->size).dropped, cell); }

// Before marking, since the marks tell which cells are free, and again before the sweep.
static void close_spans(void) {
  if (medium_pages = 0; uses_spans) for (Spans& s : spans_by_size) s.at = s.end = s.dropped = 0, s.partial.length = 0;
}
// Each size keeps some room, so they have to be a good part of the heap. The tools know no spans.
static void after_sweeping_spans(void) {
  B are_many = STRESSING ? stress.seed % 2 : medium_pages > (8 << 20) / PAGE + state.used_pages / 8;
  if (UNLIKELY(are_many) && !is_prebuilding && !has_finished && !FENCING && !program.inspects && !census) uses_spans = true;
}
