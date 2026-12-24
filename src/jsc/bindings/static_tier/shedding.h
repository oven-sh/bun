// clang-format off
// A server whose heap is nearly full gives up clients, since most of that is usually there for them. See "A full heap" in DESIGN.md.

constexpr u64 WANTED_ROOM = (HEAP_END - HEAP) / 6;
// By so much, the room has stayed below that. The program may need the memory for itself, so only further growth costs more clients.
NO_ROOT u64 conceded_room;
// The next review comes once the pages in use differ from the first by the second.
NO_ROOT i64 reviewed_pages, review_step;
// Those in use when the room was last as usual.
NO_ROOT i64 usual_pages;
NO_ROOT u32 sheddings;

// A gap that would not take a large body counts half. Not less, since a heap that is mostly empty may have nothing else.
RARE u64 useful_room(void) {
  u64 room = 0, run = 0;
  for (u64 n = std::max(first_own_page, FIRST_PAGE); n <= page_limit(); n++)
    if (n < page_limit() && page_state[n] != USED) run += PAGE;
    else room += run < WANTED_ROOM / 16 ? run / 2 : run, run = 0;
  return room;
}
RARE void review_room(void) {
  using namespace Natives::Network;
  u64 room = could_extend_heap(WANTED_ROOM) ? WANTED_ROOM : useful_room(), usual = std::clamp(room, WANTED_ROOM - conceded_room, WANTED_ROOM);
  auto has_grown = [&] { return (room = useful_room()) < usual * 7 / 8; };
  if (room >= usual || !mayResetClients()) usual = std::min(room, usual), usual_pages = state.used_pages;
  else if (room < usual * 3 / 4 && (collect(AMID_OBJECT), has_grown()) && (collect(AMID_OBJECT | FULLY), has_grown()) && (evict_strings(), has_grown())) {
    // Mere garbage leaves gaps too, which is no client's fault.
    if (i64 growth = state.used_pages - usual_pages; growth > (i64)(std::exchange(usual, room) / 8 / PAGE) || lacks_pages_for(WANTED_ROOM / 16)) {
      usual_pages = state.used_pages, sheddings++;
      resetClients(is_short_of(WANTED_ROOM / 4) ? Clients::All : room < WANTED_ROOM / 2 ? Clients::Busy : Clients::Heaviest);
    }
  }
  conceded_room = WANTED_ROOM - usual, reviewed_pages = state.used_pages, review_step = 128 + room / 16 / PAGE;
}
static B has_free_kilobytes(u64 count) { return !is_short_of(count << 10) || could_extend_heap(count << 10); }
INLINE B lacks_room_beside_heap(u64 bytes);
// Whether output that waits had better be copied out. Others may share the original, and it stays until a collection. So the heap must be what would end first.
static B should_leave_heap(u64 bytes) {
  constexpr u64 room = HEAP_END - HEAP - (1 << 30);
  return state.used_pages * PAGE > 1 << 30 && !has_free_kilobytes(room >> 10) && !lacks_room_beside_heap(room + bytes) && has_memory_for(room + bytes);
}
// After such a copy. Many in a row allocate nothing here, so nothing else would free their originals. It may collect.
static void count_copy(u64 bytes) { if ((fresh_bytes += bytes) > FIRST_CHECK) expect_memory(0); }
// Before the program takes on more work. It may collect. Returns how often it has found the heap too full.
static i64 shed_load(void) {
  if (UNLIKELY(page_top * PAGE + WANTED_ROOM > std::max(heap_end(), HEAP_END)) && std::abs((i64)state.used_pages - reviewed_pages) >= review_step && !STRESSING) review_room();
  return sheddings;
}
