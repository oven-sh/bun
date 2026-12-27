// clang-format off
// Compresses the pages that a program in parts leaves alone after a rest. See "Dormant pages" in DESIGN.md.
//
// A rest makes pages drowsy: they can no longer be accessed, but keep their memory. Those that are still so a second later are compressed, and are then dormant.
// Any access to either kind is a fault that wakes the page. So nothing else has to know, but for the system and other threads, whose pages stay awake.
//
// The invariant: a page that is asleep has not changed since a rest, so it only has old cells, and those only hold old ones.
// A full collection takes the cells of dormant pages for alive, and what they hold for roots. It may read such a page, but never has to.
// A review is a full collection that is told nothing of this. It wakes what it reads and the neighbors, so most pages that it frees are never expanded.
//
// Someone at a terminal would wait for each page that the next key wakes. So there, the warmest stay awake: those that the latest work or earlier keys have used.
//
// All pages wake before an upper heap starts, and none sleeps after that. So each word here is an address.

class Dormancy {
  // Each may take two of the mappings that the system allows a process, and all may have to wake in one pause.
  static constexpr u64 MOST_PAGES = (128 << 20) / PAGE, LEAST_PAGES = (1 << 20) / PAGE;
  // In milliseconds: to wake a drowsy page, and to wake a dormant one and compress it again.
  static constexpr f64 FAULT_COST = 0.006, PAGE_COST = 0.025;

  // Out of 16 pages, how many may stay awake for their warmth.
  static constexpr u64 WARM_SHARE = 6;
  static constexpr u64 MOST_REVIEWED_FOR_KEYS = (24 << 20) / PAGE;
  // What a page gets for each recent cell, for each other cell that such a one holds, and at most for both. Such a guess halves at each rest.
  static constexpr u8 RECENT_WARMTH = 4, HELD_WARMTH = 1, MOST_GUESSED = 127;
  // Above that, it fades in small steps. What the first key after a wait has woken outranks all guesses for a while. Later keys may start any work.
  static constexpr u8 FADING = 4, FIRST_KEY_WARMTH = 255, KEY_WARMTH = MOST_GUESSED + 1;

  // The compressed pages lie in bunks. Each of those closes its own gaps, which never takes long.
  static constexpr u64 BUNK = 256 << 10, BUNKS = MOST_PAGES * PAGE / BUNK, MOST_BYTES = PAGE * 3 / 4;
  struct Sleeper {
    // 0 once it is awake.
    u32 page;
    u16 size;
    B is_zstd;
    char bytes[];
    u32 extent(void) { return sizeof(Sleeper) + ((size + 3) & -4); }
  };

  pthread_t thread = pthread_self();
  // Since Linux 6.13, a page can be made a guard. That splits no mapping, which is a third of the time that it takes to wake it. An emulator may only pretend to.
  static constexpr int GUARD_INSTALL = 102, GUARD_REMOVE = 103;
  B has_guards = !(STRESSING && stress.seed & 2) && guards_work();
  static B guards_work(void) {
    void* page = mmap(0, PAGE, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (page == MAP_FAILED) return false;
    B work = !madvise(page, PAGE, GUARD_INSTALL) && !can_read((u64)page) && !madvise(page, PAGE, GUARD_REMOVE) && can_read((u64)page);
    return munmap(page, PAGE), work;
  }
  u64 dormant = 0, stored = 0;
  // The dormant pages that have woken since "held" was exact, and the pages that the next rest would put to sleep again.
  u64 stale = 0, lost = 0;
  // Where compressing goes on.
  u64 next_page = 0, next_bunk = 0, last_split = 0;
  f64 next_slice = 0;
  // See "until_nap". The pages that the last rest has left asleep, or 0 if no nap is left, and those that it has left in use. Then the last look: its time, that of the thread, and the pages that slept.
  u64 sleepers_at_rest = 0, used_at_rest = 0;
  struct { f64 time, work; u64 sleepers; } last_look {};
  B is_napping = false;
  // In terms of "earned": when all waking is paid for, since when some page has been dormant, and when the last rest was.
  f64 paid_at = -INFINITY, dormant_since = 0, last_rest = 0;
  // The pages that fell asleep at the second of those, and the most that have been dormant since.
  u64 first_sleepers = 0, most_dormant = 0;
  // Bytes of cells that are awake: those that only dormant pages hold, and as many of them as have been doubted in vain.
  i64 only_held = 0, trusted = 0;
  // The pages in use before a review that a doubt has brought about.
  u64 doubted_pages = 0;
  // Whether a full collection has had to take dormant cells for alive, and whether the last one has kept too much for their sake.
  B may_have_garbage = false, is_doubtful = false;
  // Whether this rest has woken pages only to look at them. They have been drowsy for long enough before.
  B has_reviewed = false;
  B owes_review = false;
  // The last key before the last rest, at which warmth has faded.
  MonotonicTime faded_at;
  i64 stress_credit = 4000;

  // These are left as the zeros of a new mapping, and take no memory until they are used.
  struct { u32 end, gaps; } bunks[BUNKS];
  Sleep stages[PAGE_LIMIT + 1], all_awake[PAGE_LIMIT + 1];
  // It has bytes that are reached without a look at the page, and may be handed to the system or to another thread.
  B is_exposed[LOWER_PAGES];
  u8 warmth[LOWER_PAGES];
  B is_warm[LOWER_PAGES];
  // Of each dormant page: where its Sleeper is in "room", plus 1. One that has only zeros has none.
  u32 places[LOWER_PAGES];
  // As "live_bits": the cells that dormant pages may hold.
  alignas(MAX_SYSTEM_PAGE) u64 held[LOWER_PAGES * PAGE / 16 / 64];
  // Likewise, during a rest: the cells that have lately been made or written to, and those that these hold.
  alignas(MAX_SYSTEM_PAGE) u64 recent[sizeof held / 8];
  alignas(MAX_SYSTEM_PAGE) u64 held_by_recent[sizeof held / 8];
  alignas(MAX_SYSTEM_PAGE) char room[BUNKS * BUNK + Echoes::PADDING];

  // Waking gets 1% of the program's work and 0.1% of the time that passes, as a rest does.
  static f64 earned(void) { return thread_time() / 100 + MonotonicTime::now().secondsSinceEpoch().milliseconds() / 1000; }
  i64 saved_bytes(void) { return dormant * PAGE - stored; }
  static B protect(u64 from, u64 to, int access) { return !mprotect(PAGE_START(from), (to - from) * PAGE, access); }
  // Of dormant pages. The first gives their memory back.
  B hide(u64 from, u64 to) { return !madvise(PAGE_START(from), (to - from) * PAGE, has_guards ? GUARD_INSTALL : MADV_DONTNEED) || !has_guards; }
  void show(u64 from, u64 to) { if (has_guards && madvise(PAGE_START(from), (to - from) * PAGE, GUARD_REMOVE)) die("out of memory"); }
  void each_run(Sleep stage, auto visit) {
    for (u64 n = first_own() / PAGE, from; (from = n) < page_top; n++) {
      while (stages[n] == stage) n++;
      if (n > from) visit(from, n);
    }
  }
  void each_page(Sleep stage, auto visit) { each_run(stage, [&](u64 n, u64 to) { while (n < to) visit(n++); }); }

  // Bunks

  B store(u64 n, P contents) {
    if (!contents[0] && !memcmp(contents, contents + 1, PAGE - 1)) return places[n] = 0, true;
    char bytes[Echoes::ROOM], frame[PAGE + 512];
    u64 size = Echoes(state.pages[n].size).compress(contents, bytes);
    // Text repeats itself at any distance, which only zstd finds. That takes far longer to expand.
    B is_text = state.pages[n].size && state.pages[n].bin < BINS;
    u64 other = size > (is_text ? PAGE / 8 : PAGE * 3 / 8) ? Bun__StaticCodec__compress({ contents, PAGE }, { frame, sizeof frame }) : 0;
    B is_zstd = other && other + PAGE / 16 < size;
    if (is_zstd) memcpy(bytes, frame, size = other);
    while (next_bunk < BUNKS && bunks[next_bunk].end + sizeof(Sleeper) + size > BUNK) next_bunk++;
    if (size > MOST_BYTES || next_bunk == BUNKS) return false;
    u32 place = next_bunk * BUNK + bunks[next_bunk].end;
    auto* sleeper = new (room + place) Sleeper { (u32)n, (u16)size, is_zstd };
    memcpy(sleeper->bytes, bytes, size), bunks[next_bunk].end += sleeper->extent(), stored += sleeper->extent();
    return places[n] = place + 1, true;
  }
  B expand(u64 n, P contents) {
    if (!places[n]) return false;
    auto* sleeper = (Sleeper*)(room + places[n] - 1);
    // The codec calls malloc, which must neither collect nor change the plans for that: this may come between any two instructions, and a page is half awake.
    SetForScope skips_budget(is_in_malloc, true);
    if (!sleeper->is_zstd) Echoes(state.pages[n].size).expand(sleeper->bytes, contents);
    else if (!Bun__StaticCodec__expand({ sleeper->bytes, sleeper->size }, { contents, PAGE })) die("out of memory");
    return true;
  }
  void discard(u64 n) {
    u32 bunk = (places[n] - 1) / BUNK;
    auto* gone = (Sleeper*)(room + places[n] - 1);
    // Smaller gaps can wait for the next rest.
    if (gone->page = 0, stored -= gone->extent(); (bunks[bunk].gaps += gone->extent()) >= bunks[bunk].end / 2) close_gaps(bunk);
  }
  void close_gaps(u32 bunk) {
    u32 first = bunk * BUNK, to = first;
    auto& [end, gaps] = bunks[bunk];
    for (u32 at = first, extent; at < first + end; at += extent) {
      auto* sleeper = (Sleeper*)(room + at);
      if (extent = sleeper->extent(); sleeper->page) places[sleeper->page] = to + 1, memmove(room + to, sleeper, extent), to += extent;
    }
    if (u32 spare = (to + getpagesize() - 1) & -getpagesize(); spare < first + end) madvise(room + spare, first + end - spare, MADV_DONTNEED);
    end = to - first, gaps = 0;
  }

  // What dormant pages hold. Any word that points into a marked cell counts, so this depends on no layout.

  void hold(u64 n, P contents) {
    Page& page = state.pages[n];
    if (page.size && has_no_references(page)) return;
    auto reach = [&, low = first_own(), size = page_top * PAGE - first_own()](Address word) {
      if (word - low >= size || (word / PAGE == n && page.size) || page_state[word / PAGE] != USED) return;
      Address cell = start_of_cell(word);
      if (has_bit(live_bits, cell)) put_bit(held, cell, true);
    };
    for (u32 cell = 0, size = page.size ?: PAGE; cell + size <= PAGE; cell += size) {
      if (page.size && !has_bit(live_bits, n * PAGE + cell)) continue;
      P p = contents + cell;
      for (u32 at = 0; at < size; at += 4) reach(UNTYPED(u32, p + at));
      for (u32 at = 0; UNLIKELY(state.outside_bytes) && at + 8 <= size; at += 4)
        if (P bytes = UNTYPED(P, p + at); outside->has(bytes)) reach(outside->keeper_at(bytes));
      // Its data starts where its storage ends.
      if (has_objects(page) && is_indexed(p) && EXTRA(p) == (OWNS_DATA | SHIFTED)) reach(((Sequence*)p)->data_word - 1);
    }
  }
  static void clear(u64* bits) { if (u64 size = std::min(page_top * WORDS_OF_PAGE * sizeof *bits, sizeof held); madvise(bits, size, MADV_DONTNEED)) memset(bits, 0, size); }
  void forget_held(void) { stale = 0, clear(held); }
  void renew_held(void) {
    alignas(16) char contents[PAGE];
    forget_held(), paid_at += dormant * PAGE_COST / 3, stress_credit -= dormant;
    each_page(DORMANT, [&](u64 n) { if (expand(n, contents)) hold(n, contents); });
  }

  // Waking

  // The contents of "freed" are not needed.
  void wake(u64 from, u64 to, u64 freed = 0) {
    auto has = [&](Sleep stage) { return std::find(stages + from, stages + to, stage) < stages + to; };
    // A process that has no mappings left can still change whole ones.
    if ((!has_guards || has(DROWSY)) && !protect(from, to, PROT_READ | PROT_WRITE)) {
      while (stages[from - 1]) from--;
      while (stages[to]) to++;
      if (!protect(from, to, PROT_READ | PROT_WRITE)) die("out of memory");
    }
    if (has(DORMANT)) show(from, to);
    for (u64 n = from; n < to; n++) {
      if (sleeping_pages--; std::exchange(stages[n], AWAKE) == DROWSY) continue;
      if (places[n] && n != freed) madvise(PAGE_START(n), PAGE, POPULATE_WRITE), expand(n, PAGE_START(n));
      if (places[n]) discard(n);
      if (dormant--, stale++; n != freed) lost++, woken++, paid_at += PAGE_COST;
    }
    Natives::Memory::dormantBytes = saved_bytes();
  }
  void wake_drowsy(void) { if (sleeping_pages > dormant) each_run(DROWSY, [&](u64 from, u64 to) { lost += to - from, wake(from, to); }); }

  // Warmth. It is only a guess, and nothing but time depends on it.

  static B is_answering(void) { return typed_at && MonotonicTime::now() < typed_at + 50_ms; }
  void warm_up(u64 n, u8 more) { warmth[n] = std::max<u32>(warmth[n], std::min<u32>(warmth[n] + more, MOST_GUESSED)); }
  void spread_warmth(void) {
    // It lasts through any wait.
    B fades = std::exchange(faded_at, typed_at) != typed_at;
    auto faded = [](u8 old) -> u8 { return old > MOST_GUESSED ? std::max<u8>(old - FADING, MOST_GUESSED) : old / 2; };
    for (u64 n = first_own() / PAGE; n < page_top; n++) warmth[n] = page_state[n] != USED ? 0 : fades ? faded(warmth[n]) : warmth[n];
    auto spread = [&, low = first_own(), end = page_top * PAGE](Address cell, Address at, u64 size) {
      if (!has_bit(recent, cell) || !has_bit(live_bits, cell)) return;
      if (warm_up(at / PAGE, RECENT_WARMTH); has_no_references(*PAGE_OF(cell)) || PAGE_OF(cell)->has_only_numbers) return;
      for (Address word : std::span((u32*)R_P(at), size / 4))
        if (word >= low && word < end && page_state[word / PAGE] == USED)
          if (Address other = start_of_cell(word); !has_bit(recent, other) && !has_bit(held_by_recent, other)) put_bit(held_by_recent, other, true), warm_up(word / PAGE, HELD_WARMTH);
    };
    Mover::each_page([&](u64 n, Page& page) {
      if (!stages[n] && !is_span(page)) page.size ? each_cell(n, [&](P p, B) { spread(P_R(p), P_R(p), page.size); }) : spread(page.head * PAGE, n * PAGE, PAGE);
    });
  }
  // Takes the number of pages that may sleep, and returns how many of them stay awake.
  u64 keep_warmest(u64 count) {
    u32 counts[256] {};
    for (u64 n = first_own() / PAGE; n < page_top; n++) counts[warmth[n]] += may_sleep(n);
    u64 left = (dormant + count) * WARM_SHARE / 16, least = 255, kept = 0;
    while (least > 1 && counts[least] < left) left -= counts[least--];
    for (u64 n = first_own() / PAGE; n < page_top; n++) kept += is_warm[n] = may_sleep(n) && (warmth[n] > least || (warmth[n] == least && left && left--));
    return kept;
  }

  // Falling asleep

  void expose(u64 address) {
    if (address < first_own() || address >= page_top * PAGE || page_state[address / PAGE] != USED) return;
    is_exposed[start_of_cell(address) / PAGE] = true;
  }
  // It may only look like the start of an object.
  void expose_bytes(P p) {
    if (is_typed(p)) expose((u64)BYTES_OF(p));
    else if (TAG(p) == STRING_TAG ? EXTRA(p) & VIEW && !is_rope(p) : has_only_numbers(p)) expose((u64)DATA(p));
  }
  void find_exposed(void) {
    // What a dormant page exposes cannot be found again.
    if (!dormant) std::fill(is_exposed + first_own() / PAGE, is_exposed + page_top, false);
    Mover::each_page([&](u64 n, Page& page) {
      if (!stages[n] && (has_objects(page) || page.bin == bin_of(VIEW_SIZE))) each_cell(n, [&](P p, B is_live) { if (is_live) expose_bytes(p); });
    });
    for (auto [from, to] : { std::pair<u64, u64>(IMAGE, IMAGE + program.data_size), { HEAP, HEAP + program.heap_size } })
      for (u64 card = from; card < to; card += CARD)
        if (was_written(card) && (card < HEAP || has_objects(*PAGE_OF(card)) || PAGE_OF(card)->size == VIEW_SIZE))
          for (u64 at = std::max(card - 32, from); at < std::min(card + CARD, to - 12); at += 4) expose_bytes((P)at);
    Natives::Loop::eachTextOfJobs([&](const void* text) { expose((u64)text); });
    // Each full collection reads these, and so does "hold", while no page may wake.
    if (outside) for (Address keeper : std::span(outside->keepers.items, outside->keepers.length)) expose(keeper);
  }
  B may_sleep(u64 n) {
    Page& page = state.pages[n];
    if (stages[n] || is_warm[n] || page_state[n] != USED) return false;
    if (!page.size) {
      Page& head = state.pages[page.head];
      if (is_exposed[page.head] || has_no_references(head) || head.has_only_numbers || !has_bit(live_bits, page.head * PAGE)) return false;
      // Longer texts are left to cold.h.
    } else if (is_exposed[n] || SWEPT(page) || (page.bin < BINS && page.size > MAX_COPIED)) return false;
    return std::ranges::none_of(std::span(card_of(n * PAGE), PAGE / CARD), std::identity());
  }
  void compress(u64 from, u64 to) {
    if (!protect(from, to, PROT_READ | has_guards * PROT_WRITE)) return wake(from, to);
    alignas(16) char contents[PAGE];
    if (!dormant) dormant_since = earned(), may_have_garbage = owes_review = false, first_sleepers = sleeping_pages, most_dormant = 0, forget_held();
    for (u64 n = from; n < to; n++) {
      memcpy(contents, PAGE_START(n), PAGE);
      if (Page& page = state.pages[n]; page.size) {
        each_cell(n, [&](P p, B is_live) { if (!is_live) memset(contents + (u64)p % PAGE, 0, page.size); });
        memset(contents + page.carved, 0, PAGE - page.carved);
      }
      if (store(n, contents)) hold(n, contents), stages[n] = DORMANT, most_dormant = std::max(most_dormant, ++dormant), compressed++;
    }
    Natives::Memory::dormantBytes = saved_bytes();
    if (!has_guards && !protect(from, to, PROT_NONE)) return wake(from, to);
    // This splits a huge page. Otherwise the system would only take its parts back once it is short of memory.
    if (std::exchange(last_split, from / PER_HUGE_PAGE) != from / PER_HUGE_PAGE) madvise(PAGE_START(from), PAGE, DEACTIVATE);
    for (u64 n = from, first; (first = n) < to; n++) {
      while (n < to && stages[n] == DORMANT) n++;
      if (n > first && !hide(first, n)) wake(first, n);
      if (n < to && stages[n]) wake(n, n + 1), paid_at += PAGE_COST, sleepers_at_rest -= !!sleepers_at_rest;
    }
  }
  void compress(u64 count) {
    for (u64 from; count && sleeping_pages > dormant; compress(from, next_page)) {
      while (stages[next_page] != DROWSY) next_page++;
      for (from = next_page; count && stages[next_page] == DROWSY; count--) next_page++;
    }
  }

  // Collections

  // How much more has to be earned for a look at the dormant cells themselves.
  f64 until_review(f64 patience) { return std::max(dormant_since + patience * dormant * PAGE_COST, paid_at) - earned(); }
  B is_held_stale(void) { return stale > dormant / 16; }
  static B is_crowded(void) { return upper_size || (!program.lower_room && (is_short_of((HEAP_END - HEAP) / 2) || lacks_pages_for(16 << 20))); }
  i64 marked_awake(void) {
    i64 bytes = 0;
    Mover::each_page([&](u64 n, Page& page) { if (!stages[n]) bytes += page.size ? count_bits(live_bits, n) * page.size : has_bit(live_bits, page.head * PAGE) * PAGE; });
    if (outside) for (Address keeper : std::span(outside->keepers.items, outside->keepers.length)) bytes += has_bit(live_bits, keeper) * KEEPER(keeper).size();
    return bytes;
  }
  B needs_review(u32 reason, B was_doubtful) {
    // The program or the runtime may look at what these have found. What a rest would release can wait.
    if (reason & (COMPLETELY | SHELVING) || (reason & (FOR_OWNERS | ON_REQUEST) && !is_resting) || question || symbol_search || is_pressed || is_crowded()) return true;
    if (STRESSING) return !stress.below(16);
    if (is_napping && !was_doubtful) return false;
    // The program has been at work among them, so the others may well have died. Taking those for alive would let the heap grow by as much again.
    if (most_dormant - dormant > most_dormant / (is_resting ? 2 : 4)) return true;
    // Work among warm pages wakes few others. Unless a review adds little to this pause, and no key waits for it, it is left to the next rest.
    if (!is_resting && has_had_keys()) {
      if (dormant < std::min<u64>(pages_in_use() / 2, MOST_REVIEWED_FOR_KEYS) && !is_answering()) return true;
      owes_review = true;
    }
    if (is_resting && owes_review && paid_at + dormant * (PAGE_COST + FAULT_COST) <= earned()) return true;
    if (was_doubtful && !is_held_stale()) return doubted_pages = pages_in_use(), true;
    // The new ones may have replaced the others.
    if (is_resting && dormant > first_sleepers * 3 / 2 + LEAST_PAGES) return true;
    // This has been paid for in advance. At work, it may also make a new peak.
    return until_review(is_resting ? 2 : 8) <= 0 && (paid_at -= dormant * PAGE_COST, true);
  }

public:
  // MADV_COLD
  static constexpr int DEACTIVATE = 20;
  u64 compressed = 0, woken = 0;

  Dormancy() { page_sleep = stages; }
  // The engine and native libraries have threads and handlers of their own. The others read all of the heap anyway, or keep something in free cells.
  static B is_possible(void) {
    if (!program.sleeps || program.tours || the_bridge || Foreign::posts || is_prebuilding || getpagesize() > PAGE || (state.used_pages < LEAST_PAGES && !STRESSING)) return false;
    // A limit would count all of the bunks, but not the pages that sleep, which it might then keep from waking.
    if (lean.is_on) return false;
    // The stack for signals and the buffers of the codec are left with copies of addresses, which would all be listed.
    if (STRESSING && getenv("BUN_STATIC_STALE")) return false;
    return !(ASAN_ENABLED || program.inspects || program.finds_dangling || FENCING || census || doubts || fact_rows || parts.observations || is_crowded());
  }

  // No other thread has an address in such a page. The fault cannot be in the allocator either, except at its gate, so that may be used.
  B take_fault(u64 address) {
    if (address >= page_top * PAGE || !stages[address / PAGE] || !pthread_equal(thread, pthread_self())) return false;
    int error = errno;
    u64 from = address / PAGE, to = from + 1;
    if (!is_collecting && !is_resting && is_answering()) warmth[from] = std::max(warmth[from], keys_since_rest == 1 && stages[from] == DORMANT ? FIRST_KEY_WARMTH : KEY_WARMTH);
    // A review is likely to read the neighbors too, and a fault takes longer than to expand a page.
    if (constexpr u64 GROUP = 16; page_sleep != stages) {
      while (from % GROUP && stages[from - 1]) from--;
      while (to % GROUP && stages[to]) to++;
    }
    return wake(from, to), paid_at += FAULT_COST, errno = error, true;
  }
  void wake_all(void) { wake_drowsy(), each_run(DORMANT, [&](u64 from, u64 to) { wake(from, to); }); }
  void free(u64 from, u64 to) {
    for (u64 n = from; n < to; n++) if (is_exposed[n] = false; stages[n]) wake(n, n + 1, n), sleepers_at_rest -= !!sleepers_at_rest;
  }

  B has_had_keys(void) { return typed_at != faded_at; }
  static B takes_keys(void) { return typed_at || (STRESSING && stress.seed % 2); }
  // Before the collections of a rest, which leave no ages or cards.
  void note_recent(void) {
    recent_bits = recent;
    Mover::each_page([&](u64 n, Page& page) {
      if (stages[n] || is_span(page)) return;
      for (u64 at = n * WORDS_OF_PAGE; at < (n + 1) * WORDS_OF_PAGE; at++) {
        recent[at] = ~(are_ages_forgotten ? live_bits[at] : live_bits[at] & older_bits[at] & ripe_bits[at]);
        for (u64 bits = UNTYPED(u64, CARDS + 8 * at) | UNTYPED(u64, earlier_cards + 8 * at); bits; bits &= bits - 1)
          put_bit(recent, start_of_cell((64 * at + __builtin_ctzl(bits)) * GRANULE + GRANULE / 2), true);
      }
    });
  }
  // Right after a collection that has made all cells old.
  void doze(void) {
    f64 delay = std::exchange(has_reviewed, false) ? 0 : 1100;
    sigset_t blocked;
    if (pthread_sigmask(SIG_BLOCK, nullptr, &blocked) || sigismember(&blocked, SIGSEGV)) return;
    find_exposed();
    u64 count = 0, first = first_own() / PAGE;
    if (takes_keys()) std::fill(is_warm + first, is_warm + page_top, false);
    for (u64 n = first; n < page_top; n++) count += may_sleep(n);
    if (takes_keys()) count -= keep_warmest(count);
    if (dormant + count < LEAST_PAGES && !STRESSING) return;
    // No more is saved up than it takes to wake all of them once, and a little.
    if (f64 now = earned(); (paid_at = std::max(paid_at, now - 100 - (dormant + count) * (PAGE_COST + FAULT_COST))) > now && !STRESSING) return (void)(lost = count);
    for (u64 n = first, from; (from = n) < page_top; n++) {
      while (may_sleep(n) && sleeping_pages + n - from < MOST_PAGES && !(STRESSING && !stress.below(8))) n++;
      if (n == from) continue;
      // It may have failed halfway.
      B is_protected = protect(from, n, PROT_NONE);
      if (!is_protected && protect(from, n, PROT_READ | PROT_WRITE)) break;
      std::fill(stages + from, stages + n, DROWSY), sleeping_pages += n - from;
      std::fill(join_delays + from / PER_HUGE_PAGE, join_delays + (n - 1) / PER_HUGE_PAGE + 1, 16);
      if (!is_protected) return wake_drowsy();
    }
    next_page = first, next_bunk = last_split = 0, next_slice = sys_clock(1) + delay;
    if (STRESSING) stress_credit -= 16 + 3 * count, compress(stress.below(4) ? count : stress.below(count + 1));
  }
  void allow_nap(B is_allowed) { sleepers_at_rest = is_allowed * sleeping_pages, used_at_rest = pages_in_use(), last_look = {}; }
  // A late timer may wake much of the heap, long before another rest is paid for. Once that has settled, a nap puts it back to sleep.
  // That is a single collection that moves nothing. The same may happen again and again, so there is only one after each rest that follows some work.
  f64 until_nap(f64 now) {
    constexpr f64 period = 2000;
    if (sleepers_at_rest * 7 / 8 < sleeping_pages + LEAST_PAGES || has_had_keys() || pages_in_use() > used_at_rest * 5 / 4 + 4 * LEAST_PAGES || !is_possible()) return 1 << 30;
    if (now < last_look.time + period) return last_look.time + period - now;
    if (f64 unpaid = paid_at - earned(); unpaid > 0) return 1000 * unpaid + 1000;
    auto [time, work, sleepers] = std::exchange(last_look, { now, thread_time(), sleeping_pages });
    if (!time || last_look.work - work > (now - time) / 50 || sleepers > sleeping_pages + sleepers_at_rest / 64) return period;
    is_napping = true, collect(FULLY | TIGHTLY), is_napping = is_rest_wanted = false;
    if (purge(), rest_tracing(), end_rest(), allow_nap(false); are_ages_forgotten && is_possible()) doze();
    return 1;
  }
  // While the loop has nothing else to do. Returns the milliseconds until it should ask again.
  f64 go_on(f64 now) {
    if (sleeping_pages > dormant) {
      if (std::exchange(Natives::Loop::hasHadEvents, false)) next_slice = std::max(next_slice, now + 20);
      if (now < next_slice) return next_slice - now;
      // About a millisecond.
      if (compress(24); sleeping_pages > dormant) return 1;
      Bun__StaticCodec__freeSpare(), mi_on_thread_idle(), mi_collect(true);
    }
    f64 delay = until_nap(now);
    return std::min(delay, until_rest_is_wanted());
  }
  f64 until_rest_is_wanted(void) {
    // These call for another rest, even if the heap does not grow.
    B has_lost = lost > LEAST_PAGES + dormant / 16, wants_review = dormant && may_have_garbage;
    if (is_rest_wanted || !(has_lost || wants_review) || !is_possible()) return 1 << 30;
    // The time that it takes goes with all of the heap, and has to be earned too.
    f64 now_earned = earned(), unpaid = std::max(has_lost ? paid_at - now_earned : until_review(2), last_rest + rest_cost - now_earned);
    return unpaid > 0 ? 1000 * unpaid + 1000 : (is_rest_wanted = true, 1);
  }
  void end_rest(void) {
    for (u32 n = 0; n < BUNKS; n++) if (bunks[n].gaps > bunks[n].end / 32) close_gaps(n);
    if (recent_bits && is_possible()) spread_warmth();
    if (std::exchange(recent_bits, nullptr)) clear(recent), clear(held_by_recent);
    lost = keys_since_rest = 0, last_rest = earned();
  }

  // Before a full collection. Returns whether that is to leave dormant pages alone.
  B prepare(u32 reason) {
    B was_doubtful = std::exchange(is_doubtful, false);
    if (wake_drowsy(); !dormant) return false;
    if (needs_review(reason, was_doubtful)) return page_sleep = all_awake, false;
    if (STRESSING ? !stress.below(4) : was_doubtful || stale > dormant / (is_resting ? 8 : 2)) renew_held();
    return true;
  }
  Usage sweep(Marker& m) {
    B is_review = std::exchange(page_sleep, stages) != stages;
    Usage usage = sweep_pages(m);
    if (is_review) wake_all(), has_reviewed = is_resting;
    // Pages that compressed strings have left were no garbage.
    if (i64 before = std::exchange(doubted_pages, 0)) trusted = has_more_to_compress || (before - (i64)pages_in_use()) * (i64)PAGE < only_held / 4 ? only_held + only_held / 2 : 0;
    return usage;
  }
  void clear_marks(void) {
    for (u64 n = first_own() / PAGE; n < page_top; n++) if (!stages[n] || !state.pages[n].size) std::fill_n(live_bits + n * WORDS_OF_PAGE, WORDS_OF_PAGE, 0);
  }
  // When all else is marked. What that leaves may be garbage, so it must not take much of what has been saved.
  void mark_held(Marker& m) {
    i64 before = marked_awake();
    Mover::each_page([&](u64 n, Page& page) {
      if (stages[n] && page.size) return;
      for (u64 at = n * WORDS_OF_PAGE; at < (n + 1) * WORDS_OF_PAGE; at++)
        for (u64 bits = held[at] & (page.is_loose ? ~0ul : ~live_bits[at]); bits; bits &= bits - 1) m.guess(start_of_cell((64 * at + __builtin_ctzl(bits) + 1) * GRANULE - 1));
    });
    m.finish(), may_have_garbage = true;
    // Owners that are dormant have not been counted.
    for (u64 at = 0; m.reason & FOR_OWNERS && at < page_top * WORDS_OF_PAGE; at++) if (held[at]) lone_bits[at] &= ~held[at];
    // Pages that have merely woken are no worse than they would be without any sleep.
    i64 saved = saved_bytes(), spare = is_held_stale() ? saved / 16 : saved / 2 + (most_dormant - dormant) * PAGE;
    only_held = marked_awake() - before, is_doubtful = only_held > spare + trusted + (512 << 10);
  }
  B should_collect_again(void) { return sleeping_pages ? is_doubtful : std::exchange(is_doubtful, false); }

  // For stress.

  B has_stress_credit(void) { return (stress_credit += stress.effort / 2000) > 500; }
  // All of the heap can be read meanwhile, and nothing wakes.
  void with_all_shown(auto read) {
    if ((stress_credit -= sleeping_pages) < 0) return wake_all(), read();
    auto set = [&](Sleep stage, int access) { each_run(stage, [&](u64 from, u64 to) { if (!protect(from, to, access)) die("out of memory"); }); };
    each_run(DORMANT, [&](u64 from, u64 to) { show(from, to); });
    set(DORMANT, PROT_READ | PROT_WRITE), each_page(DORMANT, [&](u64 n) { expand(n, PAGE_START(n)); });
    set(DORMANT, PROT_READ), set(DROWSY, PROT_READ);
    u64 count = std::exchange(sleeping_pages, 0);
    read(), sleeping_pages = count;
    set(DORMANT, has_guards ? PROT_READ | PROT_WRITE : PROT_NONE), set(DROWSY, PROT_NONE);
    each_run(DORMANT, [&](u64 from, u64 to) { if (!hide(from, to)) die("out of memory"); });
  }
};
NO_ROOT Dormancy* dormancy;

static bool wake_at_fault(void*& address, void*) { return dormancy && dormancy->take_fault((u64)address); }
RARE B start_dormancy(void) {
  if (!Dormancy::is_possible()) return false;
  if (dormancy) return true;
  u64 size = sizeof(Dormancy) + alignof(Dormancy);
  void* room = mmap(0, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  if (room == MAP_FAILED) return false;
  madvise(room, size, MADV_NOHUGEPAGE), dormancy = new (std::align(alignof(Dormancy), sizeof(Dormancy), room, size)) Dormancy;
  // That of webassembly.h takes its place, and calls it.
  if (!HAS_WASM) Bun::handleAccessFaultsFirstWith(wake_at_fault);
  return true;
}
RARE void note_recent_cells(void) { if (Dormancy::takes_keys() && start_dormancy()) dormancy->note_recent(); }
RARE void doze(void) {
  B follows_work = !std::exchange(is_rest_wanted, false) || dormancy->has_had_keys() || pages_in_use() > pages_at_rest + (2 << 20) / PAGE;
  if (dormancy) dormancy->end_rest(), dormancy->allow_nap(false);
  // Another rest follows.
  if (has_more_to_compress && has_more_to_merge) return;
  if (are_ages_forgotten && start_dormancy() && (!STRESSING || dormancy->has_stress_credit())) dormancy->doze(), dormancy->allow_nap(follows_work);
}
// It has its own credit, so that other stress gets no less.
RARE void provoke_sleep(void) {
  if (!Dormancy::is_possible() || (dormancy && !dormancy->has_stress_credit()) || collections % 4) return;
  i64 credit = stress.credit;
  note_recent_cells(), collect(FULLY | TIGHTLY), doze(), stress.credit = credit;
}
OUTLINE f64 go_on_dozing(f64 now) { return dormancy->go_on(now); }
RARE void wake_all_pages(void) { if (int error = errno; sleeping_pages) dormancy->wake_all(), errno = error; }
RARE void wake_freed_pages(u64 from, u64 to) { dormancy->free(from, to); }
OUTLINE Usage sweep_with_sleepers(Marker& m) { return dormancy->sweep(m); }
RARE B prepare_sleepers(u32 reason) { return dormancy->prepare(reason); }
OUTLINE void clear_awake_marks(void) { dormancy->clear_marks(); }
OUTLINE void mark_for_sleepers(Marker& m) { dormancy->mark_held(m); }
RARE B do_sleepers_hold_much(void) { return dormancy->should_collect_again(); }
RARE void verify_with_sleepers(Marker& m) { dormancy->with_all_shown([&] { verify_marks(m); }); }
RARE void print_dormancy(void) { fprintf(stderr, "pages compressed: %lu, woken: %lu\n", dormancy->compressed, dormancy->woken); }
