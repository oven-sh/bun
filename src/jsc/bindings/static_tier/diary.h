// clang-format off
// With BUN_STATIC_DIARY=<path>, each collection adds a line of numbers to <path>.<pid>. bench/diary.ts sums them up.
// With BUN_STATIC_LIVES=<KB> too, there is a full collection after each so many, which shows what is really alive, and for how long.

static void recall_ages(void);
static struct Diary {
  int fd;
  B has_looked, has_hidden_cards;
  i64 tick, allocated_before, lap_at, began_at;
  struct Item { const char* name; i64 value; } items[160];
  u32 count;
  i64 cards, written_pages, drained, expanded;
  u8* hidden_cards;
  u16* births;

  static i64 now(void) { return MonotonicTime::now().secondsSinceEpoch().nanoseconds(); }
  static i64 allocated(void) { return small_bytes + state.allocated; }
  // Both tables only cover the lower heap. The upper one may begin while cards are hidden.
  static u64 lower_top(void) { return std::min<u64>(page_top, LOWER_PAGES); }
  void start(void) {
    const char* path = is_prebuilding || has_finished || !HAS_PARTS || std::exchange(has_looked, true) ? nullptr : getenv("BUN_STATIC_DIARY");
    if (!path) return;
    char name[512];
    snprintf(name, sizeof name, "%s.%d", path, getpid()), fd = open(name, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0600), began_at = now();
    tick = atol(getenv("BUN_STATIC_LIVES") ?: "0") << 10;
    // These count toward a limit on data or addresses, so they are only mapped if they are needed.
    if (tick) births = (u16*)map_room(UPPER / 8);
    else if (!lean.is_on && !program.tours && !getenv("BUN_STATIC_NO_CARDS")) hidden_cards = (u8*)try_map_room(UPPER / CARD);
  }
  void note(const char* name, i64 value) { if (fd && count < std::size(items)) items[count++] = { name, value }; }
  void lap(const char* name) { if (fd) { i64 before = std::exchange(lap_at, now()); if (name) note(name, lap_at - before); } }
  void note_memory(const char* name) {
    if (!fd) return;
    char line[200] {}, *at = line;
    int file = open("/proc/self/statm", O_RDONLY);
    (void)!read(file, line, 199), close(file), strtol(at, &at, 10);
    i64 resident = strtol(at, &at, 10);
    note(name, (resident - strtol(at, &at, 10)) * getpagesize()), lap(nullptr);
  }
  static UNSANITIZED B holds_young(u64 at, u64 size) {
    for (u64 end = at + size; at < end; at += 4)
      if (u32 p = UNTYPED(u32, at); p >= first_own() && p < page_top * PAGE && page_state[p / PAGE] == USED && start_of_cell(p) == p && !is_old(p)) return true;
    return false;
  }
  // Every eighth collection counts the old cells with a card, those whose card is new, and those that need one.
  void count_cards(void) {
    if (!std::exchange(has_hidden_cards, false)) return;
    i64 own[3] {}, large[3] {}, fixed[3] {};
    auto add = [](i64* to, B is_written, B is_fresh, u64 at, u64 size) { to[0] += is_written, to[1] += is_fresh, to[2] += is_written && holds_young(at, size); };
    for (u64 n = first_own() / PAGE; n < lower_top(); n++) {
      Page& page = state.pages[n];
      u64 size = page.size ?: CARD;
      if (page_state[n] == USED && !is_span(page) && !has_no_references(page.size ? page : state.pages[page.head]))
        for (u64 cell = n * PAGE; cell + size <= (n + 1) * PAGE; cell += size) {
          B is_fresh = false, is_written = false;
          for (u64 at = cell & -16; at < cell + size; at += 16)
            is_fresh |= has_bit((u64*)CARDS, at), is_written |= has_bit((u64*)hidden_cards, at) || (card_ages[n] && has_bit((u64*)earlier_cards, at));
          if (is_old(page.size ? cell : page.head * PAGE)) add(page.size ? own : large, is_written || is_fresh, is_fresh, cell, size);
        }
      for (u64 at = n * PAGE; at < (n + 1) * PAGE; at += CARD) if (hidden_cards[at / CARD]) *card_of(at) |= hidden_cards[at / CARD];
    }
    madvise(hidden_cards, UPPER / CARD, MADV_DONTNEED);
    each_fixed_card([&](u64 at) { add(fixed, *card_of(at) || earlier_cards[at / CARD] & RECENT_CARD, *card_of(at) > 1, at, CARD); });
    note("c_written", own[0]), note("c_fresh", own[1]), note("c_needed", own[2]), note("c_largeWritten", large[0]), note("c_largeFresh", large[1]), note("c_largeNeeded", large[2]);
    note("c_fixedWritten", fixed[0]), note("c_fixedFresh", fixed[1]), note("c_fixedNeeded", fixed[2]);
  }
  static void each_fixed_card(auto visit) {
    for (u64 at = IMAGE; at < IMAGE + program.data_size; at += CARD) visit(at);
    for (u64 at = HEAP; at < HEAP + program.heap_size; at += CARD) visit(at);
  }
  void hide_cards(void) {
    for (u64 at = first_own(); at < page_top * PAGE; at += CARD) if (*card_of(at)) hidden_cards[at / CARD] = std::exchange(*card_of(at), 0);
    each_fixed_card([](u64 at) { if (*card_of(at)) *card_of(at) = 1; }), has_hidden_cards = true;
  }
  [[gnu::noinline]] void begin(u32 reason) {
    if (start(); !fd) return;
    i64 holes = 0, large = state.used_pages;
    for (u32 n : partial) for (; n; n = state.pages[n].next) holes += state.pages[n].carved - state.pages[n].used * state.pages[n].size;
    for (u64 n = first_own() / PAGE; n < page_top; n++) large -= page_state[n] == USED && state.pages[n].size;
    note("ms", (now() - began_at) / 1000000), note("cpu", thread_time()), note("reason", reason), note("turns", loop_turns);
    note("b_new", allocated() - allocated_before), note("b_pages", state.used_pages * PAGE), note("b_large", large * PAGE), note("b_free", dirty_pages * PAGE), note("b_holes", holes);
    note("b_expanded", std::exchange(expanded, 0));
    recall_ages(), count_cards(), note_memory("b_anon"), cards = written_pages = drained = 0;
  }
  // Before the sweep. The ages go by powers of four, from 1 MB.
  [[gnu::noinline]] void note_deaths(void) {
    static constexpr const char* names[] = { "d_1", "d_4", "d_16", "d_64", "d_256", "d_1024", "d_more" };
    i64 died[7] {}, born = 0, clock = (allocated() >> 18) + 1;
    auto visit = [&](u64 cell, u64 size) {
      u16& birth = births[cell / 16];
      if (has_bit(live_bits, cell)) born += !birth * size, birth = birth ?: clock;
      else if (birth) died[std::min<u64>((std::bit_width<u64>((clock - std::exchange(birth, 0)) / 4) + 1) / 2, 6)] += size;
    };
    for (u64 n = first_own() / PAGE; n < lower_top(); n++)
      if (Page& page = state.pages[n]; page_state[n] != USED || is_span(page)) continue;
      else if (page.size) for (u64 at = 0; at < page.carved; at += page.size) visit(n * PAGE + at, page.size);
      else if (page.head == n) visit(n * PAGE, page.count * PAGE);
    for (u32 k = 0; k < 7; k++) note(names[k], died[k]);
    note("d_born", born);
  }
  [[gnu::noinline]] void end(void) {
    if (!fd) return;
    static char line[8192];
    char* at = line;
    for (auto [name, value] : std::span(items, std::exchange(count, 0))) at += snprintf(at, 50, "%c\"%s\":%ld", at == line ? '{' : ',', name, value);
    *at++ = '}', *at++ = '\n', (void)!write(fd, line, at - line);
    allocated_before = allocated(), collection_at = tick ? allocated() + tick : INT64_MAX;
    if (hidden_cards && collections % 8 == 0 && !upper_size) hide_cards();
  }
} diary;
