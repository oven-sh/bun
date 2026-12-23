// clang-format off
// How the heap of a lean process grows, and the collector's tables with it. See lean.h.

NO_ROOT struct {
  // Each has a byte for "share" bytes of addresses, and is mapped up to "end".
  struct { u64 start, share, end; } tables[5];
  // Where the heap could end, as far as the last look has shown.
  u64 last_end;
  MonotonicTime looked_at;
} growth;

INLINE u64 last_heap_end(void) { return UNLIKELY(lean.is_on) ? growth.last_end : HEAP_END; }
// Each look leaves a part to the rest of the process, so the heap only takes all if it has to.
RARE void look_at_limits(void) {
  i64 left = i64_max(still_allowed().least() - i64_max(needed_mark_stack() - mark_stack_size, 0), 0);
  left -= i64_min(left / 2, (24 << 20) + state.used_pages * PAGE / 64);
  growth.last_end = std::min(state.heap_end + ((left - left / 16) & -HUGE_PAGE), HEAP_END), growth.looked_at = MonotonicTime::now();
}
// Whether the heap could take so many more bytes, or something else in its place.
RARE B may_map(u64 bytes) {
  if (state.heap_end + 4 * bytes > growth.last_end || MonotonicTime::now() > growth.looked_at + 10_ms) look_at_limits();
  return state.heap_end + bytes <= growth.last_end;
}
INLINE B lacks_room_beside_heap(u64 bytes) { return UNLIKELY(lean.is_on) && state.heap_end + 4 * bytes > growth.last_end && still_allowed().least() < bytes; }

static B fit_tables(u64 end) {
  NO_ROOT u64 fitted;
  u64 from = fitted ?: HEAP;
  if (!extend_row((u64)card_of(from), (u64)card_of(end)) || !extend_row((u64)PAGE_OF(from), (u64)PAGE_OF(end))) return false;
  fitted = std::max(from, end);
  return std::ranges::all_of(growth.tables, [&](auto& table) { return !table.share || provide_up_to(table.end, table.start + std::min(end + 2 * SEGMENT, CARDED) / table.share); });
}
// It goes by huge pages. As with HEAP_END, the last segment is only there to be read.
RARE B grow_heap(u64 least) {
  if (!lean.is_on || least > HEAP_END) return false;
  SetForScope keeps(errno, +errno);
  u64 from = state.heap_end + SEGMENT, to;
  for (u64 step = std::min(state.heap_end - HEAP, growth.last_end - state.heap_end) / 16;; step = 0) {
    to = (std::max(least, state.heap_end + step) + SEGMENT + HUGE_PAGE - 1) & -HUGE_PAGE;
    if (fit_tables(to) && map_at(from, to - from)) break;
    if (!step) return false;
  }
  if (HAS_PARTS) advise(from, to, MADV_HUGEPAGE), advise(from, std::min(to, small_pages.to * PAGE), MADV_NOHUGEPAGE);
  state.heap_end = to - SEGMENT, look_at_limits();
  // The last collection may have counted on more.
  if (i64 excess = until_collection - ((i64)(growth.last_end - HEAP) - (i64)(state.used_pages * PAGE)) / 2; excess > 0) until_collection -= excess, allowance -= excess;
  return true;
}

// The addresses behind the heap are the last that the kernel hands out, so the tables need no reservation there.
INLINE P place_for_tables(void) { return (P)(BLANK ?: 1ul << 45) + SEGMENT + (WTF::intHash(state.secrets[0]) % (1 << 18)) * SEGMENT; }
RARE void start_growth(void) {
  auto* table = growth.tables;
  auto add = [&](void* start, u64 share) {
    *table = { (u64)start, share, 0 };
    // Those for constants, the image, the state and the stack are only read, but for the image's cards.
    for (auto [from, to] : { std::pair(0ul, PAGE), { IMAGE, CODE }, { STATE, HEAP } })
      if (table->end = (table->start + from / share) & -MAX_SYSTEM_PAGE; !provide_up_to(table->end, table->start + to / share)) die("out of memory");
    table++;
  };
  for (u64* bits : { live_bits, older_bits, lone_bits }) add(bits, 8 * GRANULE);
  if (add(earlier_cards, CARD); HAS_PARTS) add(ripe_bits, 8 * GRANULE);
  if (!fit_tables(state.heap_end)) die("out of memory");
  look_at_limits();
}
