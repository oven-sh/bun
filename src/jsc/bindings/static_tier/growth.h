// clang-format off
// How the heap of a lean process grows, and the collector's tables with it. See lean.h.

NO_ROOT struct {
  // Each has a byte for "share" bytes of addresses, and is mapped up to "end".
  struct { u64 start, share, end; } tables[5];
  // As far as the last look has shown: what the process could still map, the heap's part of that, and where a heap without vacant pieces could end.
  u64 left, share, last_end;
  MonotonicTime looked_at;
  // For each piece of the size of a huge page.
  std::bitset<UPPER / HUGE_PAGE> is_vacant;
} growth;

INLINE u64 last_heap_end(void) { return UNLIKELY(lean.is_on) ? growth.last_end : HEAP_END; }
// No collection can do without its stack and a table of bits.
static i64 needed_for_bits(void) { return (page_top - FIRST_PAGE - pages_in_gap) * PAGE / 64; }
static i64 needed_to_collect(void) { return i64_max(needed_mark_stack() / 16 * 17 - mark_stack_size, 0) + needed_for_bits(); }
// For the small allocations of the rest of the process, which cannot fail.
constexpr i64 LEAST_LEFT = 8 << 20;
// Each look leaves a part to the rest of the process, so the heap only takes all if it has to.
RARE void look_at_limits(void) {
  i64 needed = needed_to_collect() + LEAST_LEFT;
  i64 left = i64_max((growth.left = still_allowed().least()) - needed, 0);
  left -= i64_min(left / 2, 16 << 20);
  growth.share = (left - left / 16) & -HUGE_PAGE, growth.looked_at = MonotonicTime::now();
  growth.last_end = std::min(state.heap_end - vacant_bytes + growth.share, HEAP_END), note_room();
}
static void look_unless_recent(Seconds age) { if (MonotonicTime::now() > growth.looked_at + age) look_at_limits(); }
INLINE B lacks_room_beside_heap(u64 bytes) { return UNLIKELY(lean.is_on) && 4 * bytes > growth.share && still_allowed().least() < bytes; }
// What clients send takes from the same addresses as the heap, and one read may announce megabytes.
RARE MemoryLevel level_under_limit(void) {
  NO_ROOT i64 most;
  look_unless_recent(1_ms * (growth.left / 128e6));
  most = i64_max(most, growth.left);
  i64 reserve = i64_min(most / 4, WANTED_ROOM / 2);
  return { (i64)growth.left - reserve / 4, STRESSING ? 0 : reserve, true };
}

// Free pieces go back to the system. They become rows of stacks, so a stray load still works, and nothing else is mapped there.

// At most so much is mapped and free.
INLINE u64 idle_bytes(void) { return upper_size ? 0 : i64_max(state.heap_end - vacant_bytes - HEAP - (pages_in_gap + state.used_pages) * PAGE, 0); }
// Takes the highest until it has so many bytes, and returns what it has. It leaves the pages from "from" to "to" alone.
RARE u64 vacate(u64 wanted, B only_counts, B takes_dirty = true, u64 from = 0, u64 to = 0) {
  SetForScope keeps(errno, +errno);
  u64 page = getpagesize(), gained = 0;
  if (idle_bytes() < HUGE_PAGE || !extends_stacks()) return 0;
  for (u64 n = state.heap_end / HUGE_PAGE; gained < wanted && --n > first_own() / HUGE_PAGE;) {
    u64 first = n * PER_HUGE_PAGE, start = n * HUGE_PAGE;
    // A cell may be read a little past its ends.
    if (growth.is_vacant[n] || (first <= to && first + PER_HUGE_PAGE >= from) || memchr(page_state + first - 1, USED, PER_HUGE_PAGE + 2)) continue;
    if (!takes_dirty && memchr(page_state + first, DIRTY, PER_HUGE_PAGE)) continue;
    if (gained += HUGE_PAGE - 3 * page; only_counts) continue;
    auto stack = [&](u64 at) { return mmap((P)at, page, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE | MAP_FIXED | MAP_GROWSDOWN, -1, 0) == (P)at; };
    // A stack only grows up to another one.
    if (!stack(start) || !stack(start + MB - page) || !stack(start + 2 * MB - page)) break;
    munmap((P)start + page, MB - 2 * page), munmap((P)start + MB, MB - page);
    dirty_pages -= std::min<u64>(dirty_pages, std::count(page_state + first, page_state + first + PER_HUGE_PAGE, DIRTY));
    memset(page_state + first, CLEAN, PER_HUGE_PAGE);
    growth.is_vacant[n] = true, vacant_bytes += HUGE_PAGE, lean.bytes -= HUGE_PAGE;
  }
  if (gained && !only_counts) look_at_limits();
  return gained;
}
// What the heap will not need before the next collection, once that is much of what is left.
RARE void vacate_surplus(void) {
  if (STRESSING && stress.seed) return (void)vacate(UNLIMITED, false);
  i64 surplus = idle_bytes() - i64_max(allowance, 0) - (state.heap_end - vacant_bytes - HEAP) / 16;
  if (surplus > 4 << 20 && (look_unless_recent(10_ms), surplus > (i64)growth.left / 8)) vacate(surplus, false, surplus > (i64)growth.left);
}
using Natives::Memory::mi_unmap_free_groups;
NO_ROOT i64 taken_from_malloc;
// Those of malloc. It returns whether there were any.
RARE B unmap_free_groups(void) {
  u64 bytes = mi_unmap_free_groups(false);
  return bytes && (taken_from_malloc += bytes, look_at_limits(), true);
}
// See addresses.h.
RARE B gives_spare_piece(void);
// For any other mapping. It does not collect.
RARE B makes_room_beside_heap(u64 bytes) {
  if (bytes += 2 * HUGE_PAGE; 4 * bytes > growth.left ? look_at_limits() : look_unless_recent(10_ms), growth.left < bytes) vacate(bytes - growth.left, false);
  if (growth.left < bytes) unmap_free_groups();
  while (is_collecting && growth.left + 2 * HUGE_PAGE < bytes && gives_spare_piece()) look_at_limits();
  // The caller is about to take it, so the next one has to look again.
  if (bytes > 2 * HUGE_PAGE + growth.left / 16) growth.looked_at = {};
  return growth.left >= bytes;
}
// The space outside never gives its addresses back, so it only gets those that the lower heap has no use for.
RARE B suits_outside(u64 size, u64 step) {
  look_unless_recent(10_ms);
  B is_needed = find_pages(size / PAGE + 1) * PAGE + size + (256 << 20) > HEAP_END;
  // Without its bits, mortal.h could not free the buffers that a dead piece keeps.
  u64 margin = (16 << 20) + (program.piece_count ? needed_for_bits() : 0);
  return (is_needed || state.heap_end - vacant_bytes + growth.share > HEAP_END + step) && makes_room_beside_heap(step + step / 64 + margin);
}

#include "addresses.h"

static B fit_tables(u64 end) {
  NO_ROOT u64 fitted;
  u64 from = fitted ?: HEAP;
  if (!extend_row((u64)card_of(from), (u64)card_of(end)) || !extend_row((u64)PAGE_OF(from), (u64)PAGE_OF(end))) return false;
  fitted = std::max(from, end);
  return std::ranges::all_of(growth.tables, [&](auto& table) { return !table.share || provide_up_to(table.end, table.start + std::min(end + 2 * SEGMENT, CARDED) / table.share); });
}
static void advise_new_pages(u64 from, u64 to) {
  // With the largest pages, a huge one has 512 MB.
  if (getpagesize() > 16 << 10) advise(from, to, MADV_NOHUGEPAGE);
  else if (HAS_PARTS) advise(from, to, MADV_HUGEPAGE), advise(from, std::min(to, small_pages.to * PAGE), MADV_NOHUGEPAGE);
  if (u64 delay = delay_of_huge_pages()) advise(from, std::min(to, HEAP + program.heap_size + state.gap + delay), MADV_NOHUGEPAGE);
}
// It goes by huge pages. As with HEAP_END, the last segment is only there to be read.
static B grow_heap(u64 least) {
  if (least <= state.heap_end) return true;
  u64 from = state.heap_end + SEGMENT, to;
  for (u64 step = std::min(state.heap_end - HEAP, growth.share) / 16;; step = 0) {
    to = std::min((std::max(least, state.heap_end + step) + SEGMENT + HUGE_PAGE - 1) & -HUGE_PAGE, HEAP_END + SEGMENT);
    if (fit_tables(to) && map_at(from, to - from)) break;
    if (!step) return false;
  }
  return advise_new_pages(from, to), state.heap_end = to - SEGMENT, true;
}
// It fails if anyone has insisted on an address between the stacks.
static B occupy(u64 start) {
  u64 page = getpagesize(), gaps[][2] = { { start + page, MB - 2 * page }, { start + MB, MB - page } };
  auto take = [&](u64* gap) {
    if (map_at(gap[0], gap[1])) return lean.bytes -= gap[1], true;
    // A load may have extended the stack. Only a stack accepts that flag.
    return errno == EEXIST && can_read(gap[0]) && !mprotect((P)gap[0], page, PROT_READ | PROT_WRITE | PROT_GROWSDOWN);
  };
  u32 taken = take(gaps[0]) ? 1 + take(gaps[1]) : 0;
  if (taken == 2 && mmap((P)start, HUGE_PAGE, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE | MAP_FIXED, -1, 0) == (P)start) return true;
  while (taken--) munmap((P)gaps[taken][0], gaps[taken][1]);
  return false;
}
// The bytes that have to be mapped for those pages.
static u64 missing_for(u64 from, u64 to) {
  u64 bytes = roundUpToMultipleOf(HUGE_PAGE, (u64)i64_max(to * PAGE - state.heap_end, 0));
  for (u64 n = from / PER_HUGE_PAGE; vacant_bytes && n * PER_HUGE_PAGE < to; n++) bytes += growth.is_vacant[n] * HUGE_PAGE;
  return bytes;
}
INLINE B may_grow_to(u64 page) { return lean.is_on && !upper_size && page <= LOWER_PAGES; }
RARE B could_map_pages(u64 from, u64 to) {
  if (!may_grow_to(to)) return false;
  u64 missing = missing_for(from, to);
  if (!missing || (look_unless_recent(4 * missing > growth.share ? 1_ms : 10_ms), missing <= growth.share)) return true;
  // A look would not give the heap all that it gains.
  u64 wanted = (missing - growth.share) / 14 * 15;
  return wanted <= idle_bytes() && vacate(wanted, true, true, from, to) >= wanted;
}
RARE B is_beyond_limit(u64 bytes, u64 margin) {
  u64 count = (bytes + PAGE - 1) / PAGE, from = lean.is_on ? find_pages(count) : 0, to = from + count + 1;
  u64 missing = may_grow_to(to) ? missing_for(from, to) : 0;
  if (!missing) return false;
  // Free pieces can make way, but not those that the cell takes itself.
  u64 wanted = missing + margin, gained = vacate(wanted, true, true, from, to);
  return wanted > gained && wanted - gained > still_allowed().least() + mi_unmap_free_groups(true) + spare_room();
}
// It leaves about "margin" bytes under the limit.
RARE B map_pages(u64 from, u64 to, u64 margin) {
  if (!may_grow_to(to)) return false;
  u64 missing = missing_for(from, to);
  if (!missing) return true;
  SetForScope keeps(errno, +errno);
  auto map = [&] {
    if (margin && !(fit_tables(to * PAGE) && missing_for(from, to) + margin <= still_allowed().least() + spare_room())) return false;
    for (u64 n = from / PER_HUGE_PAGE; n * PER_HUGE_PAGE < to; n++) {
      if (!growth.is_vacant[n]) continue;
      if (!occupy(n * HUGE_PAGE)) return false;
      advise_new_pages(n * HUGE_PAGE, (n + 1) * HUGE_PAGE);
      growth.is_vacant[n] = false, vacant_bytes -= HUGE_PAGE, lean.bytes += HUGE_PAGE;
    }
    return grow_heap(to * PAGE);
  };
  if (missing + LEAST_LEFT > growth.share) unmap_free_groups();
  if (2 * missing > growth.share) vacate(2 * missing - growth.share, false, true, from, to);
  B is_mapped = map() || (vacate(UNLIMITED, false, true, from, to) && map()) || (unmap_free_groups() && map());
  while (!is_mapped && missing + margin < still_allowed().least() + spare_room() && lends_spare_piece()) is_mapped = map();
  look_at_limits(), review_room_of_heap();
  // The last collection may have counted on more.
  if (i64 excess = until_collection - ((i64)(growth.last_end - HEAP) - (i64)(state.used_pages * PAGE)) / 2; excess > 0) until_collection -= excess, allowance -= excess;
  return is_mapped;
}

// The addresses behind the heap are the last that the kernel hands out, so the tables need no reservation there. On ARM64, the shadow of ASan ends above 32 TB.
INLINE P place_for_tables(void) { return (P)(BLANK ?: 36ul << 40) + SEGMENT + (WTF::intHash(state.secrets[0]) % (1 << 18)) * SEGMENT; }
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
  look_at_limits(), start_making_way();
}
