// clang-format off
// What BUN_STATIC_STRESS changes in a build that has CAN_STRESS. See "Stress" in DEVELOPING.md.
//
// Cells are handed out one at a time, so that any allocation may start a collection. That overwrites what is free, and verifies the marks.

static void start_stress(void) {
  const char* seed = getenv("BUN_STATIC_STRESS");
  B is_given = seed && *seed;
  if (!(is_given || CHECKING) || program.prebuilt == PREBUILDS) return;
  stress.seed = is_given ? atol(seed) : !program.finds_dangling, stress.random = stress.seed * 0x9e3779b97f4a7c15 | 1;
  stress.is_on = Natives::Memory::isGrantFirm = true, stress.credit = stress.moving_credit = is_given ? 1e8 : 2e7;
  stress.effort = 2000 * (is_given && strchr(seed, 'x') ? atol(strchr(seed, 'x') + 1) : 1);
  if (getenv("BUN_STATIC_FENCES")) start_fences();
  stress.counts_reads = getenv("BUN_STATIC_READS");
  if (const char* drops = getenv("BUN_STATIC_DROP")) stress.drops = atol(drops);
  start_feigning();
  // Few programs get to the addresses that have a sign.
  if (!ASAN_ENABLED && !lean.is_on && !program.lower_room && stress.seed && !(stress.seed % 3)) {
    if (program.prebuilt != RESTORES) first_own_page = FIRST_PAGE + (pages_in_gap = HEAP_SLIDE / PAGE);
    allocate_from(page_top = (1ul << 31 >> PAGE_BITS) - stress.below(160));
  }
}
[[noreturn]] RARE UNSANITIZED void report_misuse(const char* what, P p, P holder = 0) {
  fprintf(stderr, "cell %p of %u bytes, tag %d, holder's tag %d\n", p, PAGE_OF(p)->size, (u64)p >= HEAP ? TAG(p) : -1, holder ? TAG(holder) : -1);
  die(what);
}
static void close_pages(u64 start, u64 count) {
  if (page_state[start] != USED) report_misuse("pages are freed twice", PAGE_START(start));
  memset(page_state + start, CLEAN, count);
  if (getpagesize() > PAGE) memset(PAGE_START(start), 0, count * PAGE);
  else madvise(PAGE_START(start), count * PAGE, MADV_DONTNEED);
  state.pages[start].size = 0;
  allocate_from(i64_max(FIRST_PAGE, first_own_page));
}

// What dead frames have left on the stack would pin objects, and hide that a live one does not.
OUTLINE UNSANITIZED void scrub_stack(void) {
  volatile u64 words[256];
  for (auto& word : words) word = 0;
}
// A place in the program is the likelier to collect the less often it has allocated.
OUTLINE B is_place_provoked(void) {
  if (!stress.seed || is_collecting || stress.credit <= 0) return false;
  u64 *fp = (u64*)__builtin_frame_address(0), place = 0;
  for (u32 n = 0; n < 8 && (u64)fp < HEAP && has_own_caller(fp); n++, fp = (u64*)*fp) place = (place ^ fp[1]) * 0x9e3779b97f4a7c15;
  u16& visits = stress.visits[place >> 48];
  return visits < 4096 && !stress.below(1 + ++visits);
}
OUTLINE void provoke_detour(void) {
  if (is_place_provoked()) collect_on_return(AMID_OBJECT);
}
// With BUN_STATIC_READS, it is as if the heap were full of garbage: each rope makes memory short, and a few more find none.
RARE void count_read(void) {
  if (++stress.reads > 16) die("many ropes are read with no chance to collect");
  owe_collection();
}
OUTLINE UNSANITIZED void provoke(void) {
  u64* fp = (u64*)__builtin_frame_address(0);
  check_in_heap();
  if (!stress.seed || (u64)fp >= HEAP) return;
  // Reading new.target from there after this would mostly work by luck.
  if (new_target() >= HEAP) state.call = argument_count();
  u64 place = 0;
  for (u32 n = 0; n < 7 && has_own_caller(fp); n++, fp = (u64*)*fp) place = (place ^ fp[1]) * 0x9e3779b97f4a7c15;
  u16& visits = stress.visits[place >> 48];
  if (stress.moving_credit += 50; (stress.credit += 100) > 0 && !stress.below(1 + (visits += visits < 4096))) until_collection = -1;
  scrub_stack();
}
