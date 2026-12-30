// clang-format off
// Once the heap is large, the bytes of new typed arrays get addresses outside of it. See "Bytes outside" in DESIGN.md.

// See "enclose_shapes".
static u32 enclosed_pages;
// What the process needs for its objects.
INLINE u64 pages_in_use(void) { return state.used_pages - enclosed_pages + state.outside_bytes / PAGE; }

// A cell of storage that stands for a block. Whatever points into the block marks it, and the block is freed when it dies.
struct __attribute__((packed, may_alias)) Keeper {
  static constexpr u64 UNIT = 64;
  u32 header;
  // None once the block is free.
  u32 units : 31, is_bulk : 1;
  u64 start;
  u64 size(void) const { return units * UNIT; }
};
#define KEEPER(cell) (*(Keeper*)R_P(cell))

// Free ranges. Those that touch are joined.
struct Holes {
  std::map<u64, u64> sizes;
  std::set<std::pair<u64, u64>> by_size;
  u64 bytes = 0;
  u64 remove(std::map<u64, u64>::iterator hole) {
    auto [start, size] = *hole;
    return sizes.erase(hole), by_size.erase({ size, start }), bytes -= size, size;
  }
  // Returns the bounds of the hole that it has become a part of.
  [[gnu::noinline]] std::pair<u64, u64> add(u64 from, u64 to) {
    auto next = sizes.lower_bound(from);
    if (next != sizes.begin()) if (auto before = std::prev(next); before->first + before->second == from) from -= remove(before);
    if (next != sizes.end() && next->first == to) to += remove(next++);
    return sizes.emplace_hint(next, from, to - from), by_size.emplace(to - from, from), bytes += to - from, std::pair(from, to);
  }
  // From the smallest that has "size", or else 0. That becomes what has been taken, which is "most" if there is so much.
  [[gnu::noinline]] u64 take(u64& size, u64 most) {
    auto found = by_size.lower_bound({ size, 0 });
    if (found == by_size.end()) return 0;
    auto [room, start] = *found;
    if (size = std::min(room, most), remove(sizes.find(start)); room > size) add(start + size, start + room);
    return start;
  }
};

OUTLINE void clear_sparingly(u64* from, u64* to);
// Positions count from "base". It is mapped as it grows, so that a limit on addresses only counts what is used.
struct Outside {
  static constexpr u64 MOST = 1ul << 40, STEP = 64 << 20, LEAST_BLOCK = 512, STRETCH = 8 << 10, RUN = 1 << 20;
  // So many get what makes the heap quick: huge pages, and free ones that are kept.
  static constexpr u64 QUICK_BYTES = 512 << 20;
  // Some loops read a little past either end of their bytes.
  static constexpr u64 MARGIN = SEGMENT;
  P base = 0;
  u64 extent = 0;
  // The second are all zero.
  Holes dirty, clean;
  // Two more, which spare most blocks the trees: what short ones are cut from, and the neighbors that have been freed last.
  struct Range { u64 from = 0, to = 0; } run, freed;
  B is_run_clean = false;
  u64 dirty_bytes(void) { return dirty.bytes + (freed.to - freed.from) + !is_run_clean * (run.to - run.from); }
  static void put_back(Range& range, Holes& holes) { if (auto [from, to] = std::exchange(range, {}); from < to) holes.add(from, to); }
  void put_all_back(void) { put_back(freed, dirty), put_back(run, is_run_clean ? clean : dirty); }
  // Only a full collection looks at the first so many.
  VectorOf<R> keepers {};
  u64 old_keepers = 0;
  // Those of them whose owners have freed the block since the last collection. Each has the next in "start".
  Address spare_keepers = 0;

  // For each LEAST_BLOCK, the short block that starts in it, and for each STRETCH, the block that has its first byte.
  // A long one always has such a byte, so it takes no memory in the first table.
  static constexpr u64 TABLE_SIZE = MOST / LEAST_BLOCK * sizeof(R);
  R* starts(void) { return (R*)(base - TABLE_SIZE); }
  R* covers(void) { return (R*)(base - 2 * TABLE_SIZE); }
  void enter(const Keeper& block, R cell) {
    if (block.size() < STRETCH) starts()[block.start / LEAST_BLOCK] = cell;
    for (u64 n = (block.start + STRETCH - 1) / STRETCH; n * STRETCH < block.start + block.size(); n++) covers()[n] = cell;
  }
  B has(const void* p) { return (u64)p - (u64)base < extent; }
  // Of the block that has this address, or else 0.
  [[gnu::noinline]] Address keeper_at(const void* p) {
    u64 at = (P)p - base, n = at / LEAST_BLOCK;
    for (u64 near : { at, std::min(at + STRETCH, extent - 1) })
      if (R cell = covers()[near / STRETCH]; cell && at - KEEPER(cell).start < KEEPER(cell).size()) return cell;
    R cell = starts()[n];
    if (cell && KEEPER(cell).start > at) cell = 0;
    while (!cell && n % (STRETCH / LEAST_BLOCK)) cell = starts()[--n];
    return cell && at - KEEPER(cell).start < KEEPER(cell).size() ? +cell : 0;
  }

  B map_up_to(u64 end) {
    std::span<char> made[3];
    for (u32 n = 0; auto [start, scale] : { std::pair(base, 1ul), { (P)starts(), LEAST_BLOCK / sizeof(R) }, { (P)covers(), STRETCH / sizeof(R) } }) {
      P from = start + ((extent / scale + SEGMENT - 1) & -SEGMENT), to = start + ((end / scale + SEGMENT - 1) & -SEGMENT);
      if (from == to) continue;
      P got = (P)mmap(from, to - from, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
      if (got != MAP_FAILED) made[n++] = { got, got + (to - from) }, madvise(got, to - from, MADV_NOHUGEPAGE);
      if (got == from) continue;
      while (n--) munmap(made[n].data(), made[n].size());
      return false;
    }
    return clean.add(extent ? extent - MARGIN : MARGIN, end - MARGIN), extent = end, true;
  }
  B grow(u64 size) {
    u64 end = (extent + size + 2 * MARGIN + STEP - 1) & -STEP;
    if (lean.is_on && !STRESSING && !program.acts_large && !suits_outside(size, end - extent)) return false;
    if (extent) return end <= MOST && map_up_to(end);
    // The high half of such an address is no usual number, and neither the system nor "malloc" goes there. Some kernels only have 39 bits.
    // In a test, nothing is mapped where the low half points, so code that has cut off the other faults at once.
    u64 dice = STRESSING || program.acts_large ? state.outside_dice << 32 | IMAGE / 2 : state.outside_dice;
    for (auto [first, span] : { std::pair(40ul << 40, 16ul << 40), { 1ul << 37, 1ul << 35 } })
      if (base = (P)first + (dice % span & -STEP); map_up_to(end)) return true;
    return false;
  }
  [[gnu::noinline]] void purge(void) {
    put_all_back();
    u64 page = getpagesize();
    // Or the system would fill the holes again.
    if (int error = errno; dirty.bytes && advised.to) madvise(base + advised.from, advised.to - advised.from, MADV_NOHUGEPAGE), advised = {}, errno = error;
    auto wipe = [&](u64 from, u64 to) { if (from < to) memset(base + from, 0, to - from); };
    for (int error = errno; auto [start, size] : std::exchange(dirty, {}).sizes) {
      u64 end = start + size;
      auto [first, last] = clean.add(start, end);
      u64 from = std::max((first + page - 1) & -page, start & -page), to = std::min(last & -page, (end + page - 1) & -page);
      // The system refuses if a library has locked a buffer that was there.
      from < to && !madvise(base + from, to - from, MADV_DONTNEED) ? (wipe(start, from), wipe(to, end)) : wipe(start, end);
      errno = error;
    }
  }
  void purge_surplus(void) { if ((i64)dirty_bytes() > most_dirty_bytes() + (i64)(refilled_pages * PAGE)) purge(); }
  // As "purge_unneeded" does for pages, before a collection frees more.
  u64 least_dirty = 0, rounds = 0;
  MonotonicTime since;
  void purge_unneeded(MonotonicTime now) {
    if (!rounds++) least_dirty = dirty_bytes(), since = now;
    least_dirty = std::min(least_dirty, dirty_bytes());
    if (rounds < 16 || now < since + 500_us * (dirty_bytes() / PAGE)) return;
    if (rounds = 0; least_dirty > (768 << 10) + state.outside_bytes / 32) purge();
  }
  // In bytes. See "pace_waves".
  u64 lately_taken = 0;
  // Or 0.
  u64 take(u64 size, B zeroed) {
    if (run.to - run.from < size && !start_run(size, zeroed)) return 0;
    lately_taken += size;
    // The last buffer and this one may only use their first pages.
    if (u64* at = (u64*)(base + run.from); zeroed && !is_run_clean)
      UNLIKELY(size >= 256 << 10) && !(at[size / 16] | at[size / 16 + 9] | at[size / 10]) ? clear_sparingly(at, at + size / 8) : (void)memset(at, 0, size);
    return (run.from += size) - size;
  }
  [[gnu::noinline]] B start_run(u64 size, B zeroed) {
    put_all_back();
    // Much of a long one may stay untouched.
    u64 most = size > RUN / 16 ? size : RUN, start = zeroed && size > 32 << 20 ? 0 : dirty.take(size, most);
    if ((is_run_clean = !start)) {
      u64 spare = has_little_memory ? 0 : std::min<u64>(state.outside_bytes, QUICK_BYTES) / 4;
      if (dirty.bytes > std::max(spare, state.outside_bytes / 32) + (2 << 20)) purge();
      if ((fresh_bytes += most) > FIRST_CHECK) check_memory(most);
      start = clean.take(size, most) ?: grow(size) ? clean.take(size, most) : 0;
      if (start) note_refill(size / PAGE);
      if (HAS_PARTS && start && start + size > reached && start < QUICK_BYTES) reach(start, start + size);
    }
    return start && (run = { start, start + size }, true);
  }
  // No block has been behind this huge page yet.
  u64 reached = HUGE_PAGE;
  Range advised;
  // If the blocks before have been filled, the next are likely to be.
  void reach(u64 start, u64 end) {
    u64 from = std::exchange(reached, (end + HUGE_PAGE - 1) & -HUGE_PAGE);
    if (has_little_memory || start < HUGE_PAGE || getpagesize() != 4096) return;
    // Some filters forbid "mincore". The step is no multiple of a usual size.
    u32 blank = 0;
    for (u64 n = 1; n <= 32 && blank < 2; n++) blank += !*(u64*)(base + start - n * 63496);
    if (blank < 2) madvise(base + from, reached - from, MADV_HUGEPAGE), advised = { advised.from ?: from, reached };
  }
  void advise(const Keeper& block, int advice) {
    // It splits the mapping, and a process may only have so many.
    if (block.size() < 8 * HUGE_PAGE || block.start >= 64ul << 30) return;
    u64 from = (block.start + HUGE_PAGE - 1) & -HUGE_PAGE, to = (block.start + block.size()) & -HUGE_PAGE;
    if (int error = errno; madvise(base + from, to - from, advice)) errno = error;
  }
  [[gnu::noinline]] void release(Keeper& block) {
    if (STRESSING || program.inspects) memset(base + block.start, 0xdb, std::min(block.size(), HUGE_PAGE));
    advise(block, MADV_NOHUGEPAGE), enter(block, 0);
    u64 from = block.start, to = from + block.size();
    if (to == run.from && run.to - from <= RUN) run.from = from, is_run_clean = false;
    else if (from == freed.to) freed.to = to;
    else put_back(freed, dirty), freed = { from, to };
    state.outside_bytes -= block.size(), block.units = 0;
  }
};
NO_ROOT Outside* outside;
INLINE B is_outside(const void* p) { return UNLIKELY(outside) && outside->has(p); }
INLINE u64 dirty_pages_outside(void) { return outside ? outside->dirty_bytes() / PAGE : 0; }
static void purge_all(void) { if (purge(); outside) outside->purge(); }

// A cell is quicker to get than a block, so short ones wait until the heap is larger still.
constexpr u64 OUTSIDE_FROM = (ASAN_ENABLED ? 64 : 512) << 20;
// Marks and rounding add up to a tenth to a cell of a few pages, and next to nothing to a block. So those go once that counts for the limit of memory.
// No sooner, since neither place can use the free memory of the other. That takes time, and can raise the peak.
NO_ROOT u64 few_pages_go_sooner_by;
INLINE void fit_outside_to(i64 memory) { few_pages_go_sooner_by = OUTSIDE_FROM - std::clamp<i64>(memory / 8, 32 << 20, OUTSIDE_FROM); }
// The variable is for tests, which fill the heap with bytes that they never touch.
OUTLINE B may_go_outside(void) {
  if (is_prebuilding || (census && program.acts_large) || (program.inspects && !INSPECTOR_WANTS(TO_GO_OUTSIDE))) return false;
  NO_ROOT u8 answer;
  return (answer = answer ?: getenv("BUN_STATIC_BYTES_INSIDE") ? 1 : 2) == 2;
}
INLINE B goes_outside(u64 size) {
  if (UNLIKELY(program.acts_large)) return may_go_outside();
  if (size < Outside::LEAST_BLOCK || LIKELY(state.used_pages * PAGE + size + few_pages_go_sooner_by < OUTSIDE_FROM)) return false;
  if (size > HUGE_PAGE && state.used_pages * PAGE + size < OUTSIDE_FROM) return false;
  return (size > MAX_SMALL || state.used_pages * PAGE > 3 * OUTSIDE_FROM) && may_go_outside();
}
// It does not collect, and gives null if the system has no room.
OUTLINE P alloc_outside(u64 bytes, B zeroed) {
  u64 size = std::max((bytes + Keeper::UNIT - 1) & -Keeper::UNIT, Outside::LEAST_BLOCK);
  int error = errno;
  u64 start = (outside = outside ?: new Outside)->take(size, zeroed);
  if (errno = error; !start) return 0;
  Address cell = outside->spare_keepers;
  if (cell) outside->spare_keepers = KEEPER(cell).start;
  else cell = P_R(take_storage(bin_of(sizeof(Keeper)))), vector_push(&outside->keepers, cell);
  outside->enter(KEEPER(cell) = { 0, size / Keeper::UNIT, count_large_cell(size), start }, cell);
  if (HAS_PARTS || !zeroed) outside->advise(KEEPER(cell), MADV_HUGEPAGE);
  state.outside_bytes += size, pages_since_rest += size / PAGE;
  if ((until_collection -= size) < 0) end_runs();
  if (HAS_PARTS) limit_peak(outside->is_run_clean ? size / PAGE : 0);
  if (INSPECTS(THE_REST)) Fast::inspect_block(outside->base + start, size, zeroed);
  return outside->base + start;
}
static B is_marked_cell(Address);
// The keeper is left to the collector, or to the next block.
OUTLINE void free_outside(P p) {
  R cell = outside->keeper_at(p);
  Keeper& block = KEEPER(cell);
  block.is_bulk ? (is_marked_cell(cell) ? marked_bulk : young_bulk) -= block.size() : until_collection += block.size();
  state.allocated -= block.size(), outside->release(block), outside->purge_surplus();
  if (!HAS_PARTS && !is_marked_cell(cell)) block.start = std::exchange(outside->spare_keepers, cell);
}
OUTLINE void pace_large_cell(i64 bytes);
// For a typed array. Null if the bytes belong in the heap. It may collect.
INLINE P try_outside(u64 size, B zeroed) {
  if (!goes_outside(size) && !(STRESSING && stress.seed && size && !FENCING && !census && may_go_outside() && stress.below(2))) return 0;
  return size > MAX_SMALL ? pace_large_cell(size) : (void)0, alloc_outside(size, zeroed);
}
static B has_clean_hole(u64 size) { return outside->clean.bytes && outside->clean.by_size.rbegin()->first >= size; }
RARE B makes_room_outside(u64 size) {
  // It may well prefer the heap, which is no reason to collect.
  if (lean.is_on && (look_at_limits(), !lacks_pages_for(size + ROOM_FOR_ERROR))) return true;
  int error = errno;
  outside = outside ?: new Outside;
  B has_it = has_clean_hole(size) || outside->grow(size) || (collect(AMID_OBJECT | FULLY), outside->purge(), has_clean_hole(size));
  return errno = error, has_it;
}
RARE B makes_room_anywhere(u64 size) {
  SetForScope keeps(errno, +errno);
  // The last resort of the heap may have freed buffers too.
  return makes_room_outside(size) || has_room(std::max(size, 1ul << 20)) || (outside->purge(), has_clean_hole(size));
}
// As "has_room", for the bytes of a typed array.
INLINE B has_room_for_bytes(u64 size) {
  // The end of a limit still leaves room for the error.
  if (LIKELY(size < 1 << 20) && !(size > 1 << 17 && lean.is_on && lacks_pages_for(1 << 20))) return true;
  return goes_outside(size) ? makes_room_anywhere(size) : has_room(std::max(size, 1ul << 20));
}
