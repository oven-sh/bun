// clang-format off
// A heap that outgrows the addresses below 4 GB goes on above them. See "The upper heap" in DESIGN.md.
// Nothing is reserved for that. It is mapped in steps, and a heap that the system refuses one is full like any other.

static B was_heap_refused;
// The tables of the collector are for the addresses below this.
static u64 end_of_marks;
INLINE B may_extend_heap(void) { return UPPER_END > UPPER && last_heap_end() == HEAP_END && !has_finished && !census && !zones && !program.finds_dangling && !program.inspects && may_go_outside(); }
INLINE u64 last_page_limit(void) { return may_extend_heap() && !was_heap_refused ? PAGE_LIMIT : page_limit(); }

INLINE u64 size_of_marks(u64 end) { return 3 * (end / 64) + end / CARD + SEGMENT; }
static void place_marks(P room, u64 end) {
  u64 size = (end_of_marks = end) / 64;
  live_bits = (u64*)room, older_bits = (u64*)(room + size), lone_bits = (u64*)(room + 2 * size), earlier_cards = (u8*)room + 3 * size;
  // In parts, each takes half as much.
  ripe_bits = older_bits + size / 16;
}
static B extend_marks(u64 end) {
  if (lean.is_on) return fit_tables(end);
  if (end <= end_of_marks) return true;
  P room = (P)mmap(0, size_of_marks(end), PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  if (room == MAP_FAILED) return false;
  madvise(room, size_of_marks(end), MADV_NOHUGEPAGE);
  auto tables = [] { return std::array { (u64*)earlier_cards, live_bits, older_bits, lone_bits, ripe_bits }; };
  auto before = tables();
  u64 size = size_of_marks(end_of_marks);
  place_marks(room, end);
  for (u32 k = 0; k < 4 + HAS_PARTS; k++)
    for (u64 n = IMAGE / PAGE, words = k ? WORDS_OF_PAGE : Marker::CARD_WORDS, *to = tables()[k]; (n = past_gap(n == CODE / PAGE ? FIRST_PAGE : n)) < page_top; n++)
      for (u64 at = n * words; at < (n + 1) * words; at++) if (before[k][at]) to[at] = before[k][at];
  return munmap(std::min(before[1], before[2]), size), true;
}

// Under a limit on addresses, a step must leave what its collections are going to map.
static B may_map_heap_to(u64 end) {
  if (lean.is_on) return (end - mapped_end()) / 2 * 3 + i64_max(0, needed_mark_stack() - mark_stack_size) + (64 << 20) < still_allowed().least();
  u64 size = end - heap_end() + size_of_marks(end) + i64_max(0, mark_stack_for(end) / 4 * 5 - mark_stack_size) + (64 << 20);
  void* room = mmap(0, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  return room != MAP_FAILED && !munmap(room, size);
}
// The shapes lie between the two heaps. To the collector they are a cell without references that never dies.
// It reaches 4 GB, so no other lies on both sides of that, nor where small negative numbers point. The empty entries of caches are among those.
// It goes on for a little, or any small integer in front of a 1 would keep the first large cell for good.
constexpr u64 FIRST_UPPER = UPPER + (32 << 20);
static void enclose_shapes(void) {
  if (UPPER_END <= UPPER || page_top > LOWER_PAGES) return;
  page_top = FIRST_UPPER / PAGE, state.used_pages += enclosed_pages = page_top - LOWER_PAGES;
  for (u64 n = LOWER_PAGES; n < page_top; n++) page_state[n] = USED, state.pages[n] = Page { .head = LOWER_PAGES };
  Page& head = state.pages[LOWER_PAGES];
  head.count = enclosed_pages, head.used = FOREVER, head.has_only_numbers = head.is_bytes = true;
}
INLINE u64 end_of_mapping(void) { return upper_size ? heap_end() : LOWER_END; }
// As below, a little more is readable than is used.
static B map_heap_to(u64 end) {
  if ((lean.is_on && !upper_size && !(map_pages(FIRST_PAGE, LOWER_PAGES) && provide_shapes(LOWER_END))) || !may_map_heap_to(end)) return false;
  P from = R_P(end_of_mapping() + (lean.is_on ? SEGMENT : MAX_SYSTEM_PAGE));
  u64 size = end - end_of_mapping();
  P room = (P)mmap(from, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  if (room == MAP_FAILED) return false;
  growth.looked_at = {};
  // A little more is mapped for symbols than they take.
  u64 behind_symbols = std::max(end_of_symbols(), IMAGE + program.data_size + symbol_bytes) + 2 * SEGMENT;
  if (room != from || !extend_marks(end) || (!upper_size && !Patcher().run(behind_symbols))) return munmap(room, size), false;
  // With the largest pages, a huge one has 512 MB.
  if (getpagesize() > 16 << 10) madvise(room, size, MADV_NOHUGEPAGE);
  else if (HAS_PARTS) madvise(room, size, MADV_HUGEPAGE);
  if (Marker none {}; is_touring) end_tour(none);
  if (!std::exchange(upper_size, state.upper_size = end - UPPER)) enclose_shapes();
  return true;
}
static B extend_heap_to(u64 least) {
  constexpr u64 step = 64 << 20;
  if (least <= heap_end()) return true;
  if (!may_extend_heap() || least > UPPER_END) return false;
  SetForScope keeps(errno, +errno);
  wake_all_pages();
  least = (std::max(least, UPPER + 1) + step - 1) & -step;
  for (u64 spare = state.used_pages * PAGE / 4 & -step; (was_heap_refused = !map_heap_to(std::min(least + spare, UPPER_END))); spare = spare / 2 & -step)
    if (!spare) return false;
  return true;
}
// Returns whether so many bytes fit behind all that is in use. It does not collect.
RARE B extend_heap(u64 bytes) {
  u64 end = (page_top + 2) * PAGE + bytes;
  return !is_collecting && bytes < UPPER_END && extend_heap_to(upper_size || end <= HEAP_END ? end : std::max(end, FIRST_UPPER + 2 * PAGE + bytes));
}
// Large cells that were asked for since a collection had to make room for one.
NO_ROOT i64 large_since_shortage;
// The free pages may be many, but in short runs. Then every few large cells would take a full collection.
RARE B extends_instead(u64 bytes) {
  static B was_short;
  B is_soon = std::exchange(large_since_shortage, 0) + (i64)bytes < marked_bytes / (upper_size ? 1 : 4);
  return std::exchange(was_short, true) && is_soon && extend_heap(bytes) && !lacks_pages_for(bytes);
}
// The question of "extend_heap", but it does not start an upper heap.
RARE B could_extend_heap(u64 bytes) {
  if (upper_size || was_heap_refused || !may_extend_heap()) return extend_heap(bytes);
  SetForScope keeps(errno, +errno);
  return may_map_heap_to(FIRST_UPPER + bytes);
}
// At the end of a collection: the bytes that are left. Garbage is no reason to start an upper heap, unless collections would take most of the time.
static i64 plan_room(Marker& m) {
  u64 used = state.used_pages * PAGE;
  if (upper_size || !m.is_young()) extend_heap_to(std::min(HEAP + used + used / (upper_size ? 4 : 16), UPPER_END));
  return heap_end() - HEAP - used - ((lean.is_on && !program.lower_room) || heap_end() == UPPER_END ? pages_in_gap * PAGE : 0);
}
