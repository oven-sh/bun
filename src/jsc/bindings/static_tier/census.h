// clang-format off
// What a program that was built with BUN_STATIC_CENSUS counts. See src/parts/census.ts, and bench/census.ts, which reads a Census.

constexpr u32 CENSUS_ROWS = 1 << 20;
struct Census {
  // In bytes, at the time when most was live. A header is the tag and the Body.
  struct Totals { f64 live, prebuilt, objects, headers; } peak;
  struct Site { u32 id, runs; } sites[CENSUS_ROWS];
  // The allocations of one site by one function of the runtime or the prelude. Row 0 is for what is older than the census.
  struct Row { u32 site, maker, cells, live; f64 bytes, dropped, dropped_bytes; } rows[CENSUS_ROWS];
};
static struct {
  // The site that each frame has got to, and the row of each cell.
  u32 *sites, *rows;
  i64 until_survey, cells;
} taking;
#define SITE_IN(fp) taking.sites[((u64)(fp) - STACK_BOTTOM) / 16]
#define ROW_OF(p) taking.rows[(u64)(p) / 4]

RARE UNSANITIZED P count_allocation(P cell, u64 bytes) {
  u32 site = 0, maker = 0;
  // The outermost function says most, unless it only leads to the prelude.
  for (u64 *fp = (u64*)__builtin_frame_address(0), pc; !site && has_own_caller(fp); fp = (u64*)*fp)
    if (is_in_part(pc = return_address(fp))) site = SITE_IN(*fp);
    else if (maker < CODE) maker = pc;
  u32 n = key_hash(site + 67 * maker) % CENSUS_ROWS;
  while (!n || (census->rows[n].cells && (census->rows[n].site != site || census->rows[n].maker != maker))) n = (n + 1) % CENSUS_ROWS;
  auto& row = census->rows[ROW_OF(cell) = n];
  row.site = site, row.maker = maker, row.cells++, row.bytes += bytes;
  taking.until_survey--, taking.cells++;
  return cell;
}
// For a cell whose owner frees it, without the collector.
RARE void count_drop(P cell) {
  auto& row = census->rows[ROW_OF(cell)];
  row.dropped++, row.dropped_bytes += size_of_cell(P_R(cell));
}
RARE UNSANITIZED void survey(void) {
  Census::Totals now {};
  collect(FULLY | (program.heap_size ? COMPLETELY : 0));
  auto each_live = [](auto action) {
    for (u64 n = FIRST_PAGE; (n = past_gap(n)) < page_top; n++) {
      Page& page = state.pages[n];
      if (page_state[n] != USED) continue;
      if (page.size) each_cell(n, [&](P p, B is_live) { if (is_live) action(p, page.size, has_objects(page)); });
      else if (page.head == n) action(PAGE_START(n), page.count * PAGE, false);
    }
  };
  HashSet<u32> strings;
  each_live([&](P p, u64 size, B is_object) {
    ((u64)p >> PAGE_BITS < first_own_page ? now.prebuilt : now.live) += size;
    if (!is_object) return;
    now.objects++, now.headers += !is_dynamic(p) ? 4 : TAG(p) == CELL_TAG ? 8 : 4 + sizeof(Body);
    if (is_dynamic(p)) each_reference(p, [&](V v) { if (on_heap(v) && is_text(v) && strings.add(v).isNewEntry) now.objects++, now.headers += 4; });
  });
  taking.until_survey = 20000 + taking.cells / 4;
  if (now.live < census->peak.live) return;
  census->peak = now;
  for (auto& row : census->rows) if (row.live) row.live = 0;
  each_live([](P p, u64 size, B) { census->rows[ROW_OF(p)].live += size; });
}
RARE B start_census(void) {
  static B has_tried;
  if (is_prebuilding || std::exchange(has_tried, true) || !getenv("BUN_STATIC_CENSUS")) return false;
  int fd = open((getenv("BUN_STATIC_CENSUS") + std::to_string(getpid())).c_str(), O_RDWR | O_CREAT | O_TRUNC | O_CLOEXEC, 0600);
  auto map = [](u64 size, int fd) {
    void* p = mmap(0, size, PROT_READ | PROT_WRITE, fd < 0 ? MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE : MAP_SHARED, fd, 0);
    return p == MAP_FAILED ? (die("out of memory"), p) : p;
  };
  if (ftruncate(fd, sizeof(Census))) die("cannot write the census");
  census = (Census*)map(sizeof(Census), fd), taking.sites = (u32*)map((HEAP - STACK_BOTTOM) / 4, -1), taking.rows = (u32*)map(HEAP_END, -1);
  return close(fd), end_runs(), std::ranges::fill(state.free, 0), true;
}
// The site is about to run.
OUTLINE V part_census(V id) {
  if (!census && !start_census()) return 0;
  SITE_IN(*(u64*)__builtin_frame_address(0)) = id;
  // Neighbors stay together.
  u32 n = (8 * key_hash(id / 8) + id % 8) % CENSUS_ROWS;
  while (census->sites[n].id != id && census->sites[n].id) n = (n + 8) % CENSUS_ROWS;
  census->sites[n].id = id, census->sites[n].runs++;
  if (taking.until_survey < 0) survey();
  return 0;
}
