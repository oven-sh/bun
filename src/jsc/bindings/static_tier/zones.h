// clang-format off
// A run touches little of what the build has allocated, but that little is on every page. Cells cannot move, so the build finds out
// which of them the runs of the profile could reach, evaluates the declarations once more, and this time allocates those in front.
// A cell is known again by its step, its size and its number among those. If that goes wrong, it is only in a worse place.
//
// They touch much less than they could reach. If survey.h tells which cells those are, they come first among those of the same reach.
// That stays as it is, since a survey neither knows how many runs have touched a cell, nor what other input would.

static B was_written(u64 p), unmark(Address cell), is_marked_cell(Address cell);
constexpr u32 CELL_NAMES = 1 << 22, MIN_ZONED = 1 << 20;
class Zones {
  // A reach is a zone of src/parts/link.ts, and here has one for each use. The last has the garbage too.
  static constexpr u32 WRITTEN = 0, TOUCHED = 1, UNTOUCHED = 2, USES = 3, REACHES = 4, ZONES = REACHES * USES;
  static constexpr u32 MIN_FILLING = 128;
  // "ranks" count from the last zone. For a survey, a page only gets "filling" bytes of cells. A bin that "has_few" needs no zone for the written ones.
  struct Shared { u32 starts[ZONES], filling; B has_few[REACHES][ALL_BINS]; u8 ranks[CELL_NAMES], uses[CELL_NAMES]; }& shared = *(Shared*)map(sizeof(Shared), MAP_SHARED);
  u32* names = (u32*)map(HEAP_END / GRANULE * 4, MAP_PRIVATE);
  u32 step = 0, name = 0, counts[ALL_BINS] {};
  // For a survey: how many cells of each size there are, and the page of the last.
  struct Surveyed { u32 count, page; } surveyed[ALL_BINS] {};
  // The allocator has the pages of one zone for each size, and the others wait here.
  struct Pages { Page* current = &no_page; u32 partial = 0; } pages[ALL_BINS][ZONES];
  u8 active[ALL_BINS] {};
  B is_for_survey = false, is_surveyed = false;
  // The hash of its name by the address of each step, and how many of that name have begun.
  HashMap<u64, u32> hashes, namesakes;

  static void* map(u64 size, int kind) {
    void* p = mmap(0, size, PROT_READ | PROT_WRITE, kind | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    return p == MAP_FAILED ? (die("out of memory"), p) : (madvise(p, size, MADV_NOHUGEPAGE), p);
  }
  u32 zone_for(u32 name, u32 reach) {
    if (is_for_survey) return TOUCHED;
    u32 uses = shared.uses[name % CELL_NAMES];
    return USES * reach + (uses & PAGE_WRITTEN ? WRITTEN : uses ? TOUCHED : UNTOUCHED);
  }
  // A build for a survey has no uses yet, and keeps these there.
  static u32 bit_of(u32 name) { return 1 << name / CELL_NAMES % 8; }
  u32 cells_per_page(u32 bin) { return std::max(1u, shared.filling / cell_size(bin)); }
  // "cells" has how many each bin has, but for bin 0 the pages of the large ones.
  u32 pages_for(const u32* cells) {
    u32 sum = cells[0];
    for (u32 bin = 1; bin < ALL_BINS; bin++) if (cells[bin]) sum += 1 + cells[bin] * 33ul / 32 / cells_per_page(bin);
    return sum;
  }
  // Of those that are on a page, dead or alive.
  static void each_cell_on(u64 n, auto visit) {
    Page& page = state.pages[n];
    if (page_state[n] != USED) return;
    if (!page.size) visit(page.head * PAGE);
    else for (u32 at = 0; at < page.carved; at += page.size) visit(n * PAGE + at);
  }

public:
  // Addresses in the image, each with the zone for what the words from there on lead to.
  WTF::Vector<std::pair<u32, u32>> stretches;
  B are_planned(void) { return shared.starts[0]; }
  u64 end_of_first(void) { return shared.starts[USES] * PAGE; }
  // Both lists have pairs. See src/parts/prebuilt.ts.
  void take_survey(B is_to_come, std::span<const u32> uses, std::span<const u32> steps) {
    is_for_survey = is_to_come;
    for (u64 n = 0; n < uses.size(); n += 2) shared.uses[uses[n] % CELL_NAMES] |= uses[n + 1];
    for (u64 n = 0; n < steps.size(); n += 2) hashes.set(steps[n], steps[n + 1]), namesakes.set(steps[n + 1] + 1ul, 0);
  }
  void begin_step(u32 next) {
    auto hash = hashes.getOptional(next);
    step = hash ? *hash + namesakes.find(*hash + 1ul)->value++ : next, std::ranges::fill(counts, 0);
  }
  // A large cell has bin 0.
  [[gnu::noinline]] void before_cell(u32 bin) {
    name = WTF::intHash((uint64_t)step << 32 | bin << 24 | counts[bin]++);
    if (!are_planned()) return;
    u32 zone = ZONES - 1 - shared.ranks[name % CELL_NAMES];
    // Garbage that shares its rank with a cell would take as many pages.
    if (is_for_survey && !(shared.uses[name % CELL_NAMES] & bit_of(name))) zone = ZONES - 1;
    if (zone % USES == WRITTEN && shared.has_few[zone / USES][bin]) zone += TOUCHED;
    pages[bin][std::exchange(active[bin], zone)] = { state.current[bin], partial[bin] };
    state.current[bin] = pages[bin][zone].current, partial[bin] = pages[bin][zone].partial;
    is_surveyed = is_for_survey && zone == TOUCHED && bin;
    if (is_surveyed && surveyed[bin].count++ % cells_per_page(bin) == 0) state.current[bin] = &no_page, partial[bin] = 0;
    page_top = i64_max(page_top, shared.starts[ZONES - 1]), allocate_from(shared.starts[zone]);
  }
  void after_cell(u32 cell) { if (names[cell / GRANULE] = name; is_surveyed) surveyed[PAGE_OF(cell)->bin].page = cell / PAGE; }
  void after_sweep(void) {
    for (u32 bin = 0; are_planned() && bin < ALL_BINS; bin++) {
      std::ranges::fill(pages[bin], Pages {});
      for (u32 n = partial[bin]; n;)
        if (u32 zone = std::ranges::upper_bound(shared.starts, n) - shared.starts - 1; is_for_survey && zone == TOUCHED && n != surveyed[bin].page) n = state.pages[n].next;
        else n = std::exchange(state.pages[n].next, std::exchange(pages[bin][zone].partial, n));
      partial[bin] = pages[bin][active[bin]].partial;
    }
  }
  // After the last collection. This uses up its marks.
  void plan(void) {
    WTF::Vector<std::pair<u32, u32>> work;
    HashSet<u32> seen;
    shared.starts[0] = FIRST_PAGE;
    for (u32 body : std::span(unique_bodies[0].items, unique_bodies[0].length)) note_store(R_P(body));
    u32 cells[ZONES][ALL_BINS] {};
    for (u32 reach = 0; reach < REACHES; reach++) {
      auto take = [&](u32 p) {
        u32 cell = p >= HEAP && p / PAGE < page_top && page_state[p / PAGE] == USED ? start_of_cell(p) : 0;
        if (!cell || !unmark(cell)) return 0u;
        u32 name = names[cell / GRANULE], to = zone_for(name, reach);
        u8& rank = shared.ranks[name % CELL_NAMES];
        rank = std::max<u8>(rank, ZONES - 1 - to);
        if (is_for_survey) shared.uses[name % CELL_NAMES] |= bit_of(name);
        return PAGE_OF(cell)->size ? cells[to][PAGE_OF(cell)->bin]++ : cells[to][0] += PAGE_OF(cell)->count, cell;
      };
      if (reach == REACHES - 1) {
        for (u64 n = FIRST_PAGE; n < page_top; n++) each_cell_on(n, take);
        break;
      }
      for (u32 p : std::span(permanent_cells[0].items, permanent_cells[0].length)) take(p);
      for (u64 n = 0; n < stretches.size(); n++)
        if (auto [from, of] = stretches[n]; of == reach) work.append({ from & -4, (n + 1 < stretches.size() ? stretches[n + 1].first : IMAGE + program.data_size) - from });
      while (work.size())
        for (auto [from, size] = work.takeLast(); u32& word : std::span((u32*)R_P(from), size / 4)) {
          if (from < HEAP && !was_written((u64)&word)) continue;
          // Of a string, only the owner.
          if (u32 cell = take(word)) work.append({ cell, TAG(R_P(cell)) == STRING_TAG ? VIEW_SIZE : size_of_cell(cell) });
          else if (word - IMAGE < program.data_size && (was_written(word) || was_written(word + 16)) && is_object(word) && seen.add(word).isNewEntry) work.append({ word, 4 + sizeof(Body) });
        }
    }
    // Some pages are left for the garbage, and for those that a collection cuts short.
    for (shared.filling = is_for_survey ? MIN_FILLING : PAGE; shared.filling < PAGE; shared.filling += 16)
      if (pages_for(cells[TOUCHED]) + page_top - FIRST_PAGE < MAX_SURVEYED_PAGES * 3 / 4) break;
    // One page of the system has them all.
    for (u32 reach = 0; reach < REACHES; reach++)
      for (u32 bin = 1; bin < ALL_BINS; bin++) {
        u32 &written = cells[USES * reach + WRITTEN][bin], &touched = cells[USES * reach + TOUCHED][bin];
        if ((shared.has_few[reach][bin] = !written || (written + touched) * cell_size(bin) <= 4096)) touched += std::exchange(written, 0);
      }
    for (u32 zone = 0; zone < ZONES - 1; zone++) shared.starts[zone + 1] = shared.starts[zone] + pages_for(cells[zone]);
  }
  // After the last collection of a build for a survey. Returns whether that has too many pages, and has to start over with fuller ones.
  B fills_more(void) {
    if (!is_for_survey || !are_planned() || shared.filling == PAGE || page_top - FIRST_PAGE <= MAX_SURVEYED_PAGES) return false;
    return shared.filling = std::min<u32>(2 * shared.filling, PAGE), true;
  }
  void list_cells(void) {
    for (u64 n = FIRST_PAGE; is_for_survey && are_planned() && n < page_top; n++) {
      std::string line;
      each_cell_on(n, [&](u32 cell) { if (is_marked_cell(cell)) line += ' ' + std::to_string(names[cell / GRANULE]); });
      if (line.size()) dprintf(2, "page %lu%s\n", n - FIRST_PAGE, line.c_str());
    }
  }
};
static Zones* zones;
static P take_large_cell(u64 bytes, B zeroed) {
  if (!HAS_PARTS || !zones) return take_pages(bytes, zeroed);
  P cell = (zones->before_cell(0), take_pages(bytes, zeroed));
  return zones->after_cell(P_R(cell)), cell;
}
