// clang-format off
// A string or a buffer of a few kilobytes can waste half of its pages. Once a heap has many, new ones lie across the pages of a span.
// See "Spans" in DESIGN.md.
//
// Those pages have the size of the cells, but nothing "carved" or "used", so whatever visits the cells of a page finds none. "next" is the offset in the span.
// "free" is at least PAGE, and the rest of it stands for "copied".

// A span has from 9 to 15 pages, and 32, 16, 8 or 4 cells.
INLINE u32 span_shift(u64 size) { return std::bit_width(size - 1) - 4; }
INLINE u32 span_pages(u64 size) { return ((size - 1) >> span_shift(size)) + 1; }
INLINE u32 all_cells_of_span(u64 size) { return (1ul << (PAGE >> span_shift(size))) - 1; }
static struct Spans {
  // The current one, and the last cell that was dropped.
  P start, dropped;
  // A bit for each cell that is left of it, and whether those are all zeros.
  u32 free;
  B is_blank;
  // Whether one has been needed since the last sweep.
  B are_wanted;
  // The first pages of those with free cells.
  Vector partial;
} spans_by_size[32];
// The pages of such cells that the last collection has left outside of spans.
static u64 medium_pages;
INLINE Spans& spans_for(u64 size) { return spans_by_size[8 * (span_shift(size) - span_shift(MIN_MEDIUM)) + span_pages(size) - 9]; }
// By the first page, a bit for each cell that the last sweep has found alive. It is 0 if a cell has been taken or freed since.
static Vector cells_of_spans;
INLINE u32& live_cells_of_span(u64 first) { return cells_of_spans.items[first / 8 * 2]; }
// Likewise, the free ones whose memory has been given back.
INLINE u32& purged_cells_of_span(u64 first) { return cells_of_spans.items[first / 8 * 2 + 1]; }
// Those that the last sweep has found at most half full.
static struct {
  // The ones with something to purge, from the top, and how many have had their turn.
  Vector firsts;
  u32 done;
  // Of all their free cells, and of those that have been purged ahead.
  i32 free_pages, credit;
  // The pages that the heap has grown by although some were left.
  i32 growth;
} sparse_spans;

// A span that is broken up only keeps the pages of its survivors. Those get no new cells, and their "next" is greater by this many cells.
constexpr u32 REMNANT_SHIFT = 64;
INLINE B is_remnant(const Page& page) { return page.next >= REMNANT_SHIFT * page.size; }
static u32 remnant_pages;
// For any address in a span. It is 0 if a page of that cell has been freed. No later span can look the same, since it would have had this page too.
OUTLINE Address cell_in_span(Address p) {
  Page& page = *PAGE_OF(p);
  Address cell = start_of_cell(p);
  for (u64 n = cell / PAGE; is_remnant(page) && n * PAGE < cell + page.size; n++)
    if (Page& other = state.pages[n]; page_state[n] != USED || !is_span(other) || other.size != page.size || n * PAGE - other.next != (p & -PAGE) - page.next) return 0;
  return cell;
}

// A few survivors would keep the memory from cells of any other size. So for each page that the heap grows by, one of theirs is given back.
RARE void purge_spans(u64 pages) {
  auto& s = sparse_spans;
  if (is_collecting || s.done == s.firsts.length) return;
  int error = errno;
  if (pages < PAGE_LIMIT) s.growth += pages;
  for (s.credit -= pages; s.credit < 0 && s.done < s.firsts.length;) {
    u64 first = s.firsts.items[s.done++];
    if (!live_cells_of_span(first)) continue;
    u64 size = state.pages[first].size, step = getpagesize(), end = (first + span_pages(size)) * PAGE;
    u32 free = all_cells_of_span(size) & ~live_cells_of_span(first);
    s.credit += std::popcount(free & ~std::exchange(purged_cells_of_span(first), free)) * size / PAGE;
    for (u64 at = first * PAGE, from; (from = (at + step - 1) & -step) < end; at += size) {
      while (at < end && !has_bit(live_bits, at)) at += size;
      if (from + step > at) continue;
      madvise((P)from, (at & -step) - from, MADV_DONTNEED);
      for (u64 n = from / PAGE; small_pages.to && n < std::min(at / PAGE, LOWER_PAGES); n++) blank_pages[n] = true;
    }
  }
  errno = error;
}

INLINE B has_many_free_pages(void) { return page_top > std::max(first_own_page, FIRST_PAGE) + state.used_pages + state.used_pages / 16; }
static P new_span(u32 size, B zeroed) {
  u32 count = span_pages(size);
  // Only a large cell can go to the shelf. That is not worth half of its pages if the heap can be extended.
  if (lacks_pages_for(count * PAGE) || (HAS_PARTS && size > MAX_SMALL && !memory_ends_first && !upper_size && is_short_of((last_heap_end() - HEAP) * 2 / 3) && sure_page_limit() == page_limit())) return 0;
  // Purging gives no addresses back.
  if (sparse_spans.free_pages > (i64)page_limit() / 8) return 0;
  // Ordinary cells fit between the remnants, and their survivors keep less.
  if (remnant_pages && !STRESSING && (remnant_pages > state.used_pages / 16 || (has_many_free_pages() && find_pages(count) + count > page_top))) return 0;
  // Its cells count instead, or each collection would wait for all holes to be filled and for more spans.
  until_collection += count * PAGE;
  P start = take_pages(count * PAGE, zeroed);
  new_cells += count * PAGE / size;
  while (cells_of_spans.length / 2 <= P_R(start) / PAGE / 8) vector_push(&cells_of_spans, 0);
  live_cells_of_span(P_R(start) / PAGE) = purged_cells_of_span(P_R(start) / PAGE) = 0;
  for (u32 n = 0; n < count; n++) PAGE_OF(start)[n] = Page { .bin = SPAN_BIN, .is_bytes = zeroed, .size = size, .free = PAGE, .next = n * PAGE };
  return start;
}
// Null if the usual cell is as good. This never collects.
OUTLINE P take_from_span(u64 bytes, B zeroed) {
  u64 size = span_pages(bytes) << span_shift(bytes), usual = usable_size(bytes);
  if (size >= (usual > PAGE ? usual : PAGE / (PAGE / usual))) return 0;
  Spans& s = spans_for(size);
  // The page where a long string starts has its counts.
  auto renewed = [&](P cell, B is_blank) __attribute__((always_inline)) {
    if (INSPECTS(THE_REST)) Fast::inspect_span_cell(cell, is_blank);
    return PAGE_OF(cell)->outgrown = 0, PAGE_OF(cell)->free = PAGE, zeroed && !is_blank ? (P)memset(cell, 0, bytes) : cell;
  };
  if (s.dropped) return renewed(std::exchange(s.dropped, UNTYPED(P, s.dropped + 8)), false);
  for (;;) {
    if (!s.free) {
      // Most of a long buffer may stay untouched.
      s.is_blank = zeroed && size > MAX_SMALL && !s.partial.length, s.are_wanted = true;
      if (!(s.start = s.partial.length ? PAGE_START(s.partial.items[--s.partial.length]) : new_span(size, s.is_blank))) return 0;
      s.free = all_cells_of_span(size) & ~std::exchange(live_cells_of_span(P_R(s.start) / PAGE), 0);
      if (u32 purged = std::exchange(purged_cells_of_span(P_R(s.start) / PAGE), 0); purged && (fresh_bytes += std::popcount(purged) * size) > FIRST_CHECK) check_memory(0);
    }
    P cell = s.start + std::countr_zero(s.free) * size;
    // Those bits only save time. The marks decide.
    if (s.free &= s.free - 1; has_bit(live_bits, P_R(cell))) continue;
    // As in "take_pages".
    if (count_bytes(size); until_collection < 0 && !is_flattening) end_runs();
    return renewed(cell, s.is_blank);
  }
}
// It may collect.
OUTLINE P alloc_in_span(u64 bytes) {
  if (STRESSING) provoke();
  if (until_collection < 0) collect(AMID_OBJECT);
  return take_from_span(bytes);
}
static void drop_in_span(P cell, B was_marked) {
  if (is_remnant(*PAGE_OF(cell))) return;
  if (was_marked) live_cells_of_span((P_R(cell) - PAGE_OF(cell)->next) / PAGE) = 0;
  else HEADER(cell) = 0, UNTYPED(P, cell + 8) = std::exchange(spans_for(PAGE_OF(cell)->size).dropped, cell);
}

// Before marking, since the marks tell which cells are free, and again before the sweep.
static void close_spans(void) {
  if (medium_pages = 0; !uses_spans) return;
  for (Spans& s : spans_by_size) s.start = s.dropped = 0, s.free = s.partial.length = 0;
  sparse_spans.firsts.length = sparse_spans.done = sparse_spans.free_pages = sparse_spans.credit = remnant_pages = 0;
}
// Each size keeps some room, so they have to be a good part of the heap. Fences and the census know no spans.
static void after_sweeping_spans(void) {
  B are_many = STRESSING ? stress.seed % 2 : medium_pages > (8 << 20) / PAGE + state.used_pages / 8 || INSPECTOR_WANTS(TO_USE_SPANS);
  if (UNLIKELY(are_many) && !is_prebuilding && !has_finished && !FENCING && !census) uses_spans = true;
}
