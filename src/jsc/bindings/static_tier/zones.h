// clang-format off
// A run touches little of what the build has allocated, but that little is on every page. Cells cannot move, so the build finds out
// which of them the runs of the profile could reach, evaluates the declarations once more, and this time allocates those in front.
// A cell is known again by its step, its size and its number among those. If that goes wrong, it is only in a worse place.

static B was_written(u64 p), unmark(Address cell);
// As in src/parts/link.ts. The last has the garbage too.
constexpr u32 ZONES = 4, CELL_NAMES = 1 << 22, MIN_ZONED = 1 << 20;
class Zones {
  // "ranks" count from the last zone.
  struct Shared { u32 starts[ZONES]; u8 ranks[CELL_NAMES]; }& shared = *(Shared*)map(sizeof(Shared), MAP_SHARED);
  u32* names = (u32*)map(HEAP_END / GRANULE * 4, MAP_PRIVATE);
  u32 step = 0, name = 0, counts[ALL_BINS] {};
  // The allocator has the pages of one zone for each size, and the others wait here.
  struct Pages { Page* current = &no_page; u32 partial = 0; } pages[ALL_BINS][ZONES];
  u8 active[ALL_BINS] {};

  static void* map(u64 size, int kind) {
    void* p = mmap(0, size, PROT_READ | PROT_WRITE, kind | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    return p == MAP_FAILED ? (die("out of memory"), p) : (madvise(p, size, MADV_NOHUGEPAGE), p);
  }

public:
  // Addresses in the image, each with the zone for what the words from there on lead to.
  WTF::Vector<std::pair<u32, u32>> stretches;
  B are_planned(void) { return shared.starts[0]; }
  u64 end_of_first(void) { return shared.starts[1] * PAGE; }
  void begin_step(u32 next) { step = next, std::ranges::fill(counts, 0); }
  // A large cell has bin 0.
  [[gnu::noinline]] void before_cell(u32 bin) {
    name = WTF::intHash((uint64_t)step << 32 | bin << 24 | counts[bin]++) % CELL_NAMES;
    if (!are_planned()) return;
    u32 zone = ZONES - 1 - shared.ranks[name];
    pages[bin][std::exchange(active[bin], zone)] = { state.current[bin], partial[bin] };
    state.current[bin] = pages[bin][zone].current, partial[bin] = pages[bin][zone].partial;
    page_top = i64_max(page_top, shared.starts[ZONES - 1]), allocate_from(shared.starts[zone]);
  }
  void after_cell(u32 cell) { names[cell / GRANULE] = name; }
  void after_sweep(void) {
    for (u32 bin = 0; are_planned() && bin < ALL_BINS; bin++) {
      std::ranges::fill(pages[bin], Pages {});
      for (u32 n = partial[bin]; n;)
        n = std::exchange(state.pages[n].next, std::exchange(pages[bin][std::ranges::upper_bound(shared.starts, n) - shared.starts - 1].partial, n));
      partial[bin] = pages[bin][active[bin]].partial;
    }
  }
  // After the last collection. This uses up its marks.
  void plan(void) {
    WTF::Vector<std::pair<u32, u32>> work;
    HashSet<u32> seen;
    shared.starts[0] = FIRST_PAGE;
    for (u32 body : std::span(unique_bodies[0].items, unique_bodies[0].length)) note_store(R_P(body));
    for (u32 zone = 0; zone < ZONES - 1; zone++) {
      u32 cells[ALL_BINS] {}, end = shared.starts[zone];
      auto take = [&](u32 p) {
        u32 cell = p >= HEAP && p / PAGE < page_top && page_state[p / PAGE] == USED ? start_of_cell(p) : 0;
        if (!cell || !unmark(cell)) return 0u;
        u8& rank = shared.ranks[names[cell / GRANULE]];
        rank = std::max<u8>(rank, ZONES - 1 - zone);
        return PAGE_OF(cell)->size ? cells[PAGE_OF(cell)->bin]++ : end += PAGE_OF(cell)->count, cell;
      };
      for (u32 p : std::span(permanent_cells[0].items, permanent_cells[0].length)) take(p);
      for (u64 n = 0; n < stretches.size(); n++)
        if (auto [from, of] = stretches[n]; of == zone) work.append({ from & -4, (n + 1 < stretches.size() ? stretches[n + 1].first : IMAGE + program.data_size) - from });
      while (work.size())
        for (auto [from, size] = work.takeLast(); u32& word : std::span((u32*)R_P(from), size / 4)) {
          if (from < HEAP && !was_written((u64)&word)) continue;
          // Of a string, only the owner.
          if (u32 cell = take(word)) work.append({ cell, TAG(R_P(cell)) == STRING_TAG ? VIEW_SIZE : size_of_cell(cell) });
          else if (word - IMAGE < program.data_size && (was_written(word) || was_written(word + 16)) && is_object(word) && seen.add(word).isNewEntry) work.append({ word, 4 + sizeof(Body) });
        }
      for (u32 bin = 0; bin < ALL_BINS; bin++) if (cells[bin]) end += 1 + cells[bin] * 33 / 32 / (PAGE / cell_size(bin));
      shared.starts[zone + 1] = end;
    }
  }
};
static Zones* zones;
static P take_large_cell(u64 bytes, B zeroed) {
  if (!HAS_PARTS || !zones) return take_pages(bytes, zeroed);
  P cell = (zones->before_cell(0), take_pages(bytes, zeroed));
  return zones->after_cell(P_R(cell)), cell;
}
