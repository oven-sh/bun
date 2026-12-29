// clang-format off
// A program may replace a long buffer or text again and again, with one that is a little longer: a frame, or a document that grows.
//
// The pages of the last one would do for the next. But small cells get there first, or they are one page short. So each takes fresh pages,
// while the holes stay resident or are given back and faulted in again. Once that has been seen, such a series gets berths: ranges with a
// little room to grow, which nothing else takes between two of its cells.
//
// What is free of a berth is held by a filler, which is a dead cell of bytes. None is there during a collection.

OUTLINE void free_pages(u64 start, u64 count);
INLINE void note_free_pages(u64 start);
struct Series {
  // Of its latest cell: the first page, how many it has, and how many were in use with it.
  u32 first, pages, used_pages;
  // How often it has taken fresh pages although others were free.
  u32 misfits;
  // The pages that it has grown by, less a multiple of those that it has shrunk by. If the sizes go up and down, the holes soon fit all of them.
  i32 growth;
  // Goes up with each cell, and down with its growth. A berth has to last for dozens of them to pay for moving to the next.
  i32 slowness;
  // How many it has had, and the collections before the latest.
  u64 cells, collections_then;
  // As "earlier_allocated".
  i64 ends_at;
  // Whether a berth was empty for its latest cell.
  B finds_empty;
  B takes(u64 count) { return !is_over() && count + pages / 16 >= pages && count <= pages + pages / 16 + 1; }
  B is_over() { return earlier_allocated >= ends_at || collections > collections_then + 1024; }
  // Each collection has to open and fill its berths, which soon takes longer than to find new ones.
  B pauses() { return collections > collections_then + 16; }
  // Of the latest cell, by samples. Buffers that stay blank are better off with fresh pages.
  UNSANITIZED B was_written() {
    u32 found = 0;
    for (u64 k = 1; k < 16 && first; k += 2)
      if (u64 n = first + pages * k / 16, at = n * PAGE; page_state[n] != CLEAN && state.pages[n].head == first && !state.pages[n].size) {
        while (at < (n + 1) * PAGE && !*(u64*)at) at += 8;
        found += at < (n + 1) * PAGE;
      }
    return found > 2;
  }
  B wants_berths() { return misfits >= 4 && (STRESSING || (growth >= 4 && slowness > 0 && cells >= 64)) && !is_over(); }
};
struct Berth {
  u32 first, count;
  // Where the filler starts, or 0.
  u32 filler, series;
  // How many collections in a row have found it empty, although its series had new cells.
  u32 passed_over;
  u64 end() { return first + count; }
  B is_empty() { return count && filler == first; }
  void fill(u64 from) {
    if (from == end()) return;
    for (u64 n = filler = from; n < end(); n++) {
      B is_clean = page_state[n] == CLEAN;
      if (CHECKING && page_state[n] == USED) die("a berth is filled over a cell");
      if (n < LOWER_PAGES) blank_pages[n] = is_clean;
      dirty_pages -= !is_clean && dirty_pages;
      state.pages[n] = Page { .head = filler }, WAS_CLEAN(state.pages[n]) = n != from && is_clean;
      page_state[n] = USED, page_contents[n] = UNSEARCHED;
    }
    state.used_pages += state.pages[from].count = end() - from;
    state.pages[from].is_bytes = state.pages[from].has_only_numbers = true;
    page_top = std::max(page_top, end()), note_room();
  }
  // Unlike "free_pages", it makes no call to the system and leads no search here.
  void open() {
    u64 from = std::exchange(filler, 0);
    if (!from) return;
    if (STRESSING) return free_pages(from, end() - from);
    state.used_pages -= end() - from;
    for (u64 n = from; n < end(); n++) page_state[n] = n != from && WAS_CLEAN(state.pages[n]) ? CLEAN : (dirty_pages++, DIRTY);
  }
  void give_up() {
    if (filler) note_free_pages(filler);
    open(), count = 0;
  }
};
NO_ROOT Series all_series[6];
NO_ROOT Berth berths[16];
NO_ROOT B has_berths;
static u64 filler_pages(void) {
  u64 pages = 0;
  for (Berth& berth : berths) pages += berth.filler ? berth.end() - berth.filler : 0;
  return pages;
}

// Where addresses or memory may run out, no page is held back. Nor could a filler be taken from a tour.
static B allows_berths(u64 more) { return !lean.is_on && !upper_size && !is_pressed && !has_little_memory && !has_finished && 2 * (page_top + more) < FIRST_PAGE + pages_in_gap + mapped_end() / PAGE; }
INLINE B suits_berth(u64 bytes) { return (is_bulky(bytes) || (STRESSING && stress.seed && HAS_PARTS && !is_prebuilding)) && program.has_berths && !program.tours && !census; }
// An empty one must not take the heap far above where it was with a cell in it.
static B is_worth_holding(Berth& berth, u64 used) { return used <= all_series[berth.series].used_pages + berth.count / 2; }

// Whether a cell of that size would need another berth, although collections have lately emptied those of its series.
RARE B lacks_berth(u64 bytes) {
  u32 count = (bytes + PAGE - 1) / PAGE, taken = 0;
  for (Berth& berth : berths)
    if (Series& series = all_series[berth.series]; berth.count && series.finds_empty && series.takes(count) && (taken++, berth.is_empty())) return false;
  return taken > 1;
}
RARE void open_berths(void) {
  for (Berth& berth : berths) berth.passed_over += berth.is_empty() && all_series[berth.series].collections_then == collections, berth.open();
}
// After the sweep.
RARE void fill_berths(u32 reason) {
  if (reason & (MOVING | TIGHTLY | ON_REQUEST) || !allows_berths(0)) std::ranges::fill(berths, Berth {});
  // The lowest are used first.
  std::ranges::sort(berths, {}, &Berth::first);
  has_berths = false;
  for (Berth& berth : berths) {
    if (!berth.count) continue;
    Page& head = state.pages[berth.first];
    B has_cell = page_state[berth.first] == USED && !head.size && head.head == berth.first && 2 * head.count > berth.count;
    u64 from = berth.first + has_cell * head.count;
    B stays = all_series[berth.series].wants_berths() && !all_series[berth.series].pauses() && from <= berth.end() && !memchr(page_state + from, USED, berth.end() - from);
    stays = stays && (has_cell || (berth.passed_over < 2 && is_worth_holding(berth, state.used_pages + berth.count)));
    stays ? (has_berths = true, berth.fill(from)) : berth.give_up();
  }
}
// For a cell that has no references and does not grow. Or null, and then it goes wherever it fits.
OUTLINE P take_berth(u64 bytes, B zeroed) {
  u32 count = (bytes + PAGE - 1) / PAGE;
  if (!allows_berths(2ul * count)) return nullptr;
  Series* series = std::ranges::find_if(all_series, [&](Series& series) { return series.takes(count); });
  B is_new = series == std::end(all_series);
  if (is_new) *(series = std::ranges::min_element(all_series, {}, [](Series& series) { return std::pair(series.wants_berths(), series.ends_at); })) = { .pages = count };
  i32 step = count - series->pages;
  series->growth = std::clamp<i32>(series->growth + (step < 0 ? 4 : 1) * step, -count, 16 + count / 4);
  series->slowness = std::clamp<i64>(series->slowness + 16 - 16 * 512 * i64_max(step, 0) / count, -1024, 4096);
  u32 number = series - all_series;
  auto fresh_pages = [&](u64 first) -> u64 { return std::count(page_state + first, page_state + first + count, CLEAN); };
  Berth *berth = nullptr, outgrown {};
  for (Berth& other : berths)
    if (other.series == number && is_new) other.give_up();
    else if (other.series == number && other.is_empty() && (!berth || berth->count < count)) berth = &other;
  series->finds_empty = berth;
  if (berth && (berth->count < count || berth->count > count + count / 4)) outgrown = *berth, std::exchange(berth, nullptr)->give_up();
  if (berth) {
    berth->open(), berth->passed_over = 0;
    // Such buffers are better off with fresh pages. Shorter ones stay in the cache, where clearing them takes less time than a few faults.
    if (zeroed && (bytes > 3 << 20 || STRESSING) && were_hardly_used(berth->first, berth->first + count)) purge_range(berth->first, berth->end());
  } else {
    for (Berth& other : berths) if (other.is_empty() && !is_worth_holding(other, state.used_pages + count)) other.give_up();
    u32 lowest = find_pages(count);
    if (Berth* unused = std::ranges::find(berths, 0, &Berth::count); series->wants_berths() && unused != std::end(berths)) {
      u32 room = count + count / 8, first = find_pages(room);
      // Pages that are resident are worth more than the room.
      if (first != lowest && fresh_pages(first) > fresh_pages(lowest) + count / 4) first = lowest, room = std::find(page_state + first, page_state + first + room, USED) - page_state - first;
      *(berth = unused) = { first, room, 0, number }, has_berths = true;
    } else series->misfits += STRESSING || (2 * std::min(fresh_pages(lowest), dirty_pages) > count && (!zeroed || series->was_written())), series->first = lowest;
  }
  series->cells++, series->collections_then = collections;
  series->pages = count, series->used_pages = state.used_pages + (berth ? berth->count : count), series->ends_at = earlier_allocated + (16 << 20) + 16 * bytes;
  if (!berth) return nullptr;
  u64 first = series->first = berth->first;
  B is_fresh = 2 * fresh_pages(first) > count;
  claim_pages(first, first, first + count, zeroed);
  // That may have found memory to be short.
  if (!allows_berths(0)) return berth->give_up(), PAGE_START(first);
  berth->fill(first + count);
  // Otherwise the series would have one more than it can use.
  if (u64 from = std::max<u64>(outgrown.first, first < outgrown.end() ? berth->end() : 0); is_fresh && from + 16 < outgrown.end() && !memchr(page_state + from, USED, outgrown.end() - from)) purge_range(from, outgrown.end());
  return PAGE_START(first);
}
