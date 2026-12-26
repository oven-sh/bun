// clang-format off
// What a program does that was built with BUN_STATIC_INSPECT. See "Inspection" in DEVELOPING.md.
//
// Unlike stress.h, it runs the machine code of a release, and only wraps the slow paths of the allocator and the collector. It keeps books
// of its own, and reads objects without the marker. So it reports a rule that is broken, whether or not any harm would have come of it.

class Inspector {
  // Chance

  u32 seed;
  u64 random = WTF::intHash(seed) * 0x9e3779b97f4a7c15;
public:
  u32 below(u64 limit) { return ((random = random * 6364136223846793005 + 1442695040888963407) >> 32) % limit; }
  u32 one_of(std::initializer_list<u32> choices) { return choices.begin()[below(choices.size())]; }
  // Once in so many times, or never with 0.
  B chance(u32 times) { return times && !below(times); }
  // What a seed chooses for the whole run, mostly for "chance". "gap" is about the bytes that stay free between two cells.
  u32 poisons = below(6), gap = poisons ? one_of({ 0, 64, 256, 256 }) : 0, whole_runs = one_of({ 0, 0, 16, 2 }), patience = one_of({ 16, 128, 1024, 8192 }),
    fulls = one_of({ 3, 10, 10, 100 }), trusts = one_of({ 0, 2, 8 }), epochs = one_of({ 1, 2, 2, 5 }), completes = one_of({ 0, 4, 32 }), moves = one_of({ 1, 2, 8 }),
    moves_all = below(3), stale_words = one_of({ 0, 0, 2, 16 }), recycles = poisons ? one_of({ 0, 1, 1, 2 }) : 1;
  // With fewer collections, no store goes unseen.
  B always_looks = !below(3);
  u32 clears = one_of({ 0, 1, 1, 2 }), locks = one_of({ 0, 0, 0, 16 });
  // For collections amid a job, for those between two, and for looking at all objects around either. An allocation earns "effort", in about nanoseconds.
  i64 effort, credit = 2000 * effort, moving_credit = 5000 * effort, looking_credit = 20000 * effort, looking_cost = 0;
  u16 visits[1 << 16];
  B is_provoked = false;
  // So many of the next allocations collect too, and an object gets old while it is filled.
  u32 streak = 0;

  // The books. A cell is "used" once it is handed out, and "kept" once it has survived. One that is "skipped" is free, though the collector cannot tell.

  static u64* new_bits(void) { return (u64*)map_room(UPPER / 64); }
  u64 *used = new_bits(), *kept = new_bits(), *skipped = new_bits(), *poisoned = new_bits();
  // What the stack points at, the storage whose object has been seen, and what a complete collection has found dead in the build.
  u64 *pinned = new_bits(), *claimed = new_bits(), *gone = new_bits();
  // All memory as the last collection has left it, if "has_shadow".
  P shadow = map_room(1ul << 32);
  B has_shadow = false;
  // Of each large cell, which may have grown in place since.
  u32 pages_then[LOWER_PAGES];
  // Out of reach of "list_stale_words".
  template<typename T> struct Stack {
    T *first = (T*)map_room(1ul << 32), *last = first;
    void add(T item) { *last++ = item; }
    T* begin() { return first; }
    T* end() { return last; }
    u64 size() { return last - first; }
    void clear() { last = first; }
  };
  struct Edge { u32 place, to; };
  Stack<u32> image_objects, written_cards, pins;
  // Of this collection: what has to survive it, and stay where it is.
  Stack<Edge> roots;
  Run latest_runs[ALL_BINS] {};
  // The log begins with these, for all processes. The reports follow.
  enum Count { COLLECTIONS, LOOKS, STORES_SEEN, YOUNG_EDGES, MOVES, CELLS_MOVED, TEXTS_COMPRESSED, TEXTS_EVICTED, COMPLETE_ONES, SIFTINGS, COUNTS };
  u64 own_counts[COUNTS] {}, *counts = own_counts;
  char log_path[PATH_MAX] {};
  void count(Count what, u64 n = 1) { __atomic_fetch_add(counts + what, n, __ATOMIC_RELAXED); }

  // Reports

  u32 reason = 0;
  enum { RUNNING, BEFORE, AFTER } phase = RUNNING;
  P holder = 0;
  static B is_in_image(u64 p) { return p - IMAGE < program.data_size + symbol_bytes; }
  static B is_among_shapes(u64 p) { return p >= SHAPES && p < end_of_mapped_shapes() + new_shape_bytes; }
  static B is_in_pages(u64 p) { return p - HEAP < page_top * PAGE - HEAP && page_state[p / PAGE] == USED; }
  void describe(int fd, const char* role, u32 p) {
    if (!p) return;
    u32 cell = is_in_pages(p) ? start_of_cell(p) : p;
    if (dprintf(fd, "  %s %#x", role, p); !is_in_pages(p) && !is_in_image(p)) return (void)dprintf(fd, "\n");
    if (p >= HEAP) dprintf(fd, " at %u of %lu bytes of %s, age %u", p - cell, size_of_cell(cell), has_objects(*PAGE_OF(p)) ? "an object" : "text or storage", age_of(cell));
    for (u32 at = 0; at < 40 && (p < HEAP || at < size_of_cell(cell)); at += 4) dprintf(fd, " %x", UNTYPED(u32, R_P(cell) + at));
    auto print = [&](u32 s) { if (is_in_image(s) && TAG(R_P(s)) == STRING_TAG && !IS_WIDE(R_P(s))) dprintf(fd, " %.*s", std::min(+LEN(R_P(s)), 30u), DATA(R_P(s))); };
    if (P o = R_P(cell); program.realm && has_bit(used, cell) && (p < HEAP || has_objects(*PAGE_OF(p))) && is_object(cell))
      if (Shape* s = shape_of(o); (is_in_image((u64)s) || is_in_pages((u64)s) || is_among_shapes((u64)s)) && (is_in_image(s->properties) || is_in_pages(s->properties)))
        for (Property property : std::span(PROPERTIES(s), std::min(s->count, 6u))) print(property.key);
    dprintf(fd, "\n");
  }
  [[noreturn, gnu::noinline]] void report(const char* what, u32 cell = 0, u32 place = 0) {
    for (int fd : { open(log_path, O_WRONLY | O_APPEND | O_CLOEXEC), 2 }) {
      dprintf(fd, "inspector: %s\n  %s collection %lu with flags %#x, seed %u\n", what, phase == BEFORE ? "before" : phase == AFTER ? "after" : "since", collections + (phase == BEFORE), reason, seed);
      describe(fd, "cell", cell), describe(fd, "place", place), describe(fd, "holder", P_R(holder)), dprintf(fd, "  in");
      u64* fp = (u64*)__builtin_frame_address(0);
      for (u32 n = 0; n < 20 && has_own_caller(fp); n++, fp = (u64*)*fp)
        if (u64 pc = return_address(fp); dprintf(fd, " %#lx", pc), HAS_PARTS && is_in_part(pc)) {
          const u8* note = notes + function_at(pc)[parts.functions];
          if (u32 name = next_number(note); !(name & 1)) dprintf(fd, "(%.*s)", name >> 1, note);
        }
      dprintf(fd, "\n");
    }
    die(what);
  }
  ALWAYS_INLINE void need(B holds, const char* what, u32 cell = 0, u32 place = 0) { if (UNLIKELY(!holds)) report(what, cell, place); }

  // Allocation

  // An address that nothing maps, and no tag. A free cell has no header, since a stale word may point at it.
  static u32 bad(void) { return STACK_BOTTOM - 0x102420; }
  static u32 poison_at(const Page& page, u32 offset) { return has_storage(page) || !page.size ? offset % 8 ? 0 : bad() : offset ? bad() : 0; }
  void fill(u32 cell, u32 size) { for (u32 at = 0; at < size; at += 4) UNTYPED(u32, R_P(cell) + at) = poison_at(*PAGE_OF(cell), at); }
  B is_untouched(u32 cell, u32 from = 0) {
    for (u32 at = from; at < PAGE_OF(cell)->size; at += 4) if (UNTYPED(u32, R_P(cell) + at) != poison_at(*PAGE_OF(cell), at)) return false;
    return true;
  }
  void spoil(u32 cell) {
    if (has_bit(poisoned, cell)) need(is_untouched(cell), "a free cell has been written to", cell);
    else if (poisons) fill(cell, PAGE_OF(cell)->size), put_bit(poisoned, cell, true);
  }
  static void each_of(Run run, auto visit) { for (; run.free; run.free &= run.free - 1) visit(run.first + __builtin_ctzl(run.free) * run.size); }
  // Takes back the cells that the program has not got to.
  void settle_run(u32 bin) {
    Run& now = state.runs[bin];
    each_of(std::exchange(latest_runs[bin], {}), [&](u32 cell) {
      if (cell % PAGE < SWEPT(*PAGE_OF(cell)) && !(now.free && cell >= now.first + __builtin_ctzl(now.free) * now.size)) return;
      need(!poisons || is_untouched(cell, 4), "a cell that is not handed out has been written to", cell);
      put_bit(used, cell, false), spoil(cell);
    });
  }
  // With few neighbors, no other store sets the card of a cell, a write past its end shows, and what has been freed mostly stays so.
  [[gnu::noinline]] void shorten_run(u32 bin) {
    Run& run = state.runs[bin];
    for (i64 left = gap && !(run.size > gap && below(2)) ? gap / 2 + below(gap) : 0;; search_run(bin)) {
      Page& page = *PAGE_OF(run.first);
      need(run.free && run.first >= first_own() && is_in_pages(run.first) && page.bin == bin && page.size == run.size && start_of_cell(run.first) == run.first, "a run is in the wrong place", run.first);
      each_of(run, [&](u32 cell) { need(!has_bit(used, cell) && cell + run.size <= (run.first & -PAGE) + SWEPT(page) && SWEPT(page) <= PAGE, "a cell in use is handed out", cell); });
      need(page_contents[run.first / PAGE] != NO_REFERENCES, "a new cell is in a page that the marker skips", run.first);
      for (; run.free && left > 0; run.free &= run.free - 1, left -= run.size)
        if (u32 cell = run.first + __builtin_ctzl(run.free) * run.size; true) spoil(cell), put_bit(skipped, cell, true);
      if (run.free) break;
    }
    u64 rest = chance(whole_runs) ? 0 : run.free;
    do rest &= rest - 1;
    while (chance(whole_runs ? 2 : 8));
    if (rest) SWEPT(*PAGE_OF(run.first)) = run.first % PAGE + __builtin_ctzl(rest) * run.size, clear_until[bin] = 0, run.free -= rest;
    if (!HAS_PARTS) count_bytes(-(i64)std::popcount(rest) * run.size);
    each_of(latest_runs[bin] = run, [&](u32 cell) {
      spoil(cell), put_bit(poisoned, cell, false), put_bit(used, cell, true);
      if (poisons) HEADER(R_P(cell)) = bad();
    });
  }
  // As "provoke".
  [[gnu::noinline]] B wants_collection(void) {
    u64 *fp = (u64*)__builtin_frame_address(0), place = 0;
    if (moving_credit += effort / 4, looking_credit += effort, credit += effort / 2; (u64)fp >= HEAP || is_collecting) return false;
    if (streak) return streak--, is_provoked = true;
    if (credit < 0 || (always_looks && looking_credit < 0)) return false;
    for (u32 n = 0; n < 7 && has_own_caller(fp); n++, fp = (u64*)*fp) place = (place ^ fp[1]) * 0x9e3779b97f4a7c15;
    u16& seen = visits[place >> 48];
    return !below(1 + (seen += seen < patience)) && (streak = chance(8) ? below(6) : 0, is_provoked = true);
  }
  // Whether "forget_storage" is to go on.
  B frees(u32 p) {
    need(is_in_pages(p) && !has_objects(*PAGE_OF(p)) && (!PAGE_OF(p)->size || (start_of_cell(p) == p && has_bit(used, p))), "what is freed is no storage in use", p);
    u32 cell = start_of_cell(p);
    need(state.free[PAGE_OF(p)->bin] != p, "storage is freed twice", p);
    B was_marked = has_bit(live_bits, cell), goes_on = was_marked || !PAGE_OF(p)->size || chance(recycles);
    if (put_bit(kept, cell, false); !PAGE_OF(p)->size) put_bit(used, cell, false);
    else if (was_marked || !goes_on) put_bit(used, cell, false), put_bit(skipped, cell, true), spoil(cell);
    return fill(cell, poisons ? std::min<u64>(size_of_cell(cell), 32 * PAGE) : 0), goes_on;
  }
  static void each_bit(u64 n, auto word_at, auto visit) {
    u32 size = state.pages[n].size ?: PAGE;
    for (u64 k = 0, words = WORDS_OF_PAGE; k < words; k++)
      for (u64 bits = word_at(n * words + k); bits; bits &= bits - 1) visit(n * PAGE + (u32)((64 * k + __builtin_ctzl(bits) + 1) * GRANULE - 1) / size * size);
  }
  static void each_page(auto visit) {
    for (u64 n = FIRST_PAGE; (n = past_gap(n)) < page_top; n++) if (page_state[n] == USED) visit(n, state.pages[n]);
  }
  void check_pages(void) {
    u64 pages = 0;
    each_page([&](u64 n, Page& page) {
      if (pages++; page.size) return need(page.size == cell_size(page.bin) && page.carved == PAGE / page.size * page.size && SWEPT(page) <= page.carved, "a page has the wrong size", n * PAGE);
      need(page.head <= n && page_state[page.head] == USED && !state.pages[page.head].size && n < page.head + state.pages[page.head].count, "a page is not part of its cell", n * PAGE);
      for (u64 k = n; page.head == n && k < n + page.count; k++) need(page_state[k] == USED && !state.pages[k].size && state.pages[k].head == n, "large cells overlap", k * PAGE);
    });
    need(pages == state.used_pages + (HAS_WASM ? pages_of_windows() : 0), "pages are miscounted");
    u64 n = first_own() / PAGE + below(page_top + 1 - first_own() / PAGE);
    if (page_state[n] == CLEAN) need(!UNTYPED(u64, PAGE_START(n) + 8 * below(PAGE / 8)), "a clean page is not zeroed", n * PAGE);
    // The system then refuses to take it back.
    else if (locks && chance(16)) locks--, mlock(PAGE_START(n), 1);
  }
  // Large cells and those of "string_apart" come from no run.
  void open_books(void) {
    for (u32 bin = 0; bin < ALL_BINS; bin++) settle_run(bin);
    each_page([&](u64 n, Page& page) {
      if (!page.size) return put_bit(used, page.head * PAGE, true);
      if (HAS_PARTS && page.bin < BINS && page.size > MAX_COPIED && SWEPT(page) && !count_bits(used, n) && !count_bits(skipped, n) && !count_bits(poisoned, n) && &page != state.current[page.bin])
        for (u32 at = 0; at < SWEPT(page); at += page.size) put_bit(used, n * PAGE + at, true);
    });
    for (u32 bin = 0; bin < ALL_BINS; bin++)
      for (u32 cell = state.free[bin]; cell && bin - BINS >= BINS; cell = ((FreeCell*)R_P(cell))->next) {
        need(is_in_pages(cell) && PAGE_OF(cell)->bin == bin && start_of_cell(cell) == cell && has_bit(used, cell) && (!poisons || is_untouched(cell, 8)), "freed storage is written to, or freed again", cell);
        put_bit(used, cell, false), put_bit(skipped, cell, true);
      }
    // The mover fills holes.
    each_page([&](u64 n, Page&) { each_bit(n, [&](u64 at) { return poisoned[at] & (reason & MOVING ? ~0ul : skipped[at]); }, [&](u32 cell) { spoil(cell); }); });
  }
  void close_books(void) {
    for (u64 n = first_own() / PAGE, words = WORDS_OF_PAGE; n < page_top; n++) {
      Page& page = state.pages[n];
      if (reason & MOVING)
        each_bit(n, [&](u64 at) { return live_bits[at] & ~used[at]; }, [&](u32 cell) {
          if (has_bit(skipped, cell) && has_bit(poisoned, cell) && is_untouched(cell)) return;
          put_bit(used, cell, true), put_bit(skipped, cell, false), put_bit(poisoned, cell, false), count(CELLS_MOVED);
          count(TEXTS_COMPRESSED, has_objects(page) && TAG(R_P(cell)) == STRING_TAG && is_rope(R_P(cell)) && ROPE(R_P(cell))->kind == COMPRESSED);
        });
      each_bit(n, [&](u64 at) { return live_bits[at] & ~(page_state[n] == USED ? used[at] | skipped[at] : 0); }, [&](u32 cell) { report("a free cell has been marked", cell); });
      each_bit(n, [&](u64 at) { return used[at] & ~live_bits[at]; }, [&](u32 cell) {
        if (page.size && page_state[n] != CLEAN) spoil(cell);
        for (u64 k = n; !page.size && poisons && k < n + std::min(page.count, 32u); k++) if (page_state[k] == DIRTY) fill(k * PAGE, PAGE);
      });
      for (u64 at = n * words; at < (n + 1) * words; at++) kept[at] = used[at] &= live_bits[at], skipped[at] &= live_bits[at], poisoned[at] &= -(u64)(page_state[n] == USED);
    }
    for (u64 at = HEAP / GRANULE / 64; reason & COMPLETELY && at < (HEAP + program.heap_size) / GRANULE / 64; at++) gone[at] |= used[at] & ~live_bits[at];
    // As "sweep_build" would after a store to a neighbor. Otherwise hardly any cell of the build needs its mark.
    for (u64 n = FIRST_PAGE; reason & COMPLETELY && n * PAGE < HEAP + program.heap_size; n++)
      if (page_state[n] == USED && state.pages[n].used != FOREVER)
        each_bit(n, [&](u64 at) { return used[at] & ~live_bits[at]; }, [&](u32 cell) { if (chance(clears)) memset(R_P(cell), 0, size_of_cell(cell)); });
    for (u32 bin = 0; gap && bin < ALL_BINS; bin++)
      for (u32* link = partial + bin; Page* page = *link ? state.pages + *link : 0;) page->used * (page->size + gap) > PAGE && page->size < gap ? (void)(*link = page->next) : (void)(link = &page->next);
  }

  // Objects

  enum Age : u32 { NEW, MARKED, RIPE, OLD };
  u32 age_of(u32 cell) { return cell < first_own() ? OLD : !has_bit(kept, cell) ? NEW : !HAS_PARTS || are_ages_forgotten ? OLD : has_bit(older_bits, cell) + 2 * has_bit(ripe_bits, cell); }
  // In use, with this address in it. Otherwise 0.
  u32 cell_with(u64 p) {
    u32 cell = is_in_pages(p) ? start_of_cell(p) : 0;
    return cell && has_bit(used, cell) && (!PAGE_OF(p)->size || cell % PAGE < PAGE_OF(p)->carved) ? cell : 0;
  }
  B is_value(u32 p) { return p >= HEAP && cell_with(p) == p && (has_objects(*PAGE_OF(p)) || (!has_storage(*PAGE_OF(p)) && (PAGE_OF(p)->size ? TAG(R_P(p)) == STRING_TAG : PAGE_OF(p)->is_string))); }
  B is_unfinished(u32 cell) { return reason & AMID_OBJECT && program.realm && has_bit(pinned, cell); }
  // Calls "value" with the place of each, "storage" for each pointer to slots, elements or the like, and "inside" for what has to be in the cell.
  static void walk(P o, auto& on) {
    auto values = [&](P at, u64 count) { for (u64 n = 0; n < count; n++, at += 8) on.value(at, UNTYPED(V, at)); };
    auto elements = [&](u64 size) {
      on.inside(o + 16);
      if (is_typed(o)) return on.storage(o + 8, size * LEN(o), size * LEN(o), owns_bytes(o), false);
      return on.storage(o + 8, size * LEN(o), size * std::max(+LEN(o), EXTRA(o) >> 2), EXTRA(o) & OWNS_DATA, EXTRA(o) & SHIFTED);
    };
    u32 tag = TAG(o);
    if (tag == STRING_TAG) return on.string(o);
    if (tag == CELL_TAG) return on.inside(o + 8 + 8ul * LEN(o)), values(o + 8, LEN(o));
    if (tag < OBJECT_TAG) return;
    if (!is_dynamic(o)) {
      const Outline& outline = OUTLINE_OF(o);
      auto steps = std::span((Outline::Step*)R_P(outline.steps), outline.fields + outline.element_steps);
      for (auto step : steps.first(outline.fields)) on.inside(o + step.offset + 4), on.value(o + step.offset, follow(o, step));
      if (outline.element_size && elements(outline.element_size))
        for (u64 n = 0; outline.element_steps && n < LEN(o); n++)
          for (P at = DATA(o) + n * outline.element_size; auto step : steps.last(outline.element_steps)) on.value(at + step.offset, follow(at, step));
      for (u32 offset : outline.tables)
        if (Table* t = offset ? TABLE((TableRef*)(o + offset)) : 0; t && on.storage(o + offset, 4, 4, false) && on.storage(o + offset, sizeof *t + t->length * sizeof(Entry), sizeof *t + t->capacity * sizeof(Entry), (u64)t >= HEAP)) {
          if (is_tray(t) && t->index) {
            if (!on.storage((P)&t->index, sizeof *t, sizeof *t, false) || !on.storage(o + offset, size_of_tray(keys_of(t)->length), size_of_tray(keys_of(t)->length), false)) continue;
            for (u32 n = 0; n < keys_of(t)->length; n++) on.value((P)t + size_of_tray(n), ((Tray*)t)->values[n]);
            continue;
          }
          if (t->index) on.storage((P)&t->index, 4, 4 * (index_mask(t) + 1ul), t->index >= HEAP);
          EACH_ENTRY(e, t) on.value((P)e, e->key & 1 ? Key(0) : e->key), on.value((P)e + 4, e->value);
        }
      return;
    }
    if (Body* b = (Body*)(o + (tag < ARRAY_TAG ? 4 : 16)); !is_bodiless(o) && (on.inside((P)(b + 1)), on.shape(b))) {
      on.value((P)&b->proto, b->proto);
      if (b->room && on.storage((P)&b->slots, 8ul * SHAPE(b)->count, 8ul * (b->room >> 1), b->room & 1)) values(R_P(b->slots), SHAPE(b)->count);
    }
    if (is_packed(o) && (on.inside(o + declaration_for(o).size), declaration_for(o).rare)) on.value(rare_cell_in(o), UNTYPED(u32, rare_cell_in(o)));
    for (const Field& f : fields_of(o)) if (f.size) on.value(o + f.offset, value_in(o, f));
    if (is_function(P_V(o))) on.inside(o + 24 + 8ul * INFO(o)->captures), values(o + 24, INFO(o)->captures);
    constexpr u8 SIZES[] = { 8, 8, 1, 1, 1, 2, 2, 4, 4, 4, 8, 1, 1 };
    if (tag >= ARRAY_TAG && elements(SIZES[tag - ARRAY_TAG]) && tag < I8_TAG && on.list(o)) values(DATA(o), LEN(o));
  }

  // The rules of the heap

  // Whether a bit for these bytes is set.
  static B has_card(const u8* cards, u64 from, u64 to) {
    for (u64 at = from & -16; at < to; at += 16) if (cards[at / CARD] >> (at / 16 % 8) & 1) return true;
    return false;
  }
  B is_noted(const u8* cards, u32 place) {
    if (cards == earlier_cards && place < first_own()) return cards[place / CARD] & RECENT_CARD && card_ages[place / PAGE] == RECENT_CARD;
    if (cards == earlier_cards && !card_ages[place / PAGE]) return false;
    if (place < HEAP) return cards[place / CARD];
    u64 cell = start_of_cell(place), end = cell + size_of_cell(cell);
    return has_objects(*PAGE_OF(cell)) || (HAS_PARTS && end - cell <= CARD && cell >= first_own()) ? has_card(cards, cell, end) : cards[place / CARD];
  }
  B is_noted_for(u32 place, u32 age) {
    auto test = [&](u32 at) { return is_noted((u8*)CARDS, at) || (age >= RIPE && HAS_PARTS && is_noted(earlier_cards, at)) || (age == OLD && was_written(at)); };
    // Any card of an object of the build will do. Without a realm, no object is ever unfinished, and its card stands for short storage too.
    if (place - HEAP < program.heap_size && has_objects(*PAGE_OF(place)))
      for (u32 at = start_of_cell(place), end = at + size_of_cell(at); at < end; at += 4) if (test(at)) return true;
    return test(place) || (!program.realm && (u64)holder >= HEAP && (!is_indexed(holder) || LEN(holder) <= Marker::MAX_RESCANNED) && test(P_R(holder)));
  }
  // What is wrong with the cards for a reference, or null.
  u64 stores_seen = 0, young_edges = 0;
  ALWAYS_INLINE const char* lack_of_card(u32 place, u32 to) {
    if (phase != BEFORE || to < first_own()) return 0;
    B is_stored = has_shadow && UNTYPED(u32, shadow + place) != UNTYPED(u32, R_P(place));
    u32 age = age_of(to);
    if (!is_stored && age == OLD && place >= first_own()) return 0;
    u32 own_age = std::min(age_of(P_R(holder)), age_of(place < HEAP ? place : start_of_cell(place)));
    if (is_stored && own_age != NEW && (stores_seen++, !is_noted_for(place, NEW))) return "a store has no barrier";
    if ((own_age > age || (place < first_own() && own_age == OLD)) && (young_edges += age != OLD, !is_noted_for(place, age))) return "no card leads to a cell that is younger than its holder";
    return 0;
  }
  void check_card(u32 place, u32 to) { if (const char* lack = lack_of_card(place, to)) report(lack, to, place); }
  // The garbage of the build may hold what "sweep_build" has cleared.
  B is_lost(u32 cell, u32 place) {
    if (cell >= first_own() || !has_bit(gone, cell) || PAGE_OF(cell)->used == FOREVER) return false;
    return need(has_bit(gone, P_R(holder)), "a cell of the build that is in use has been taken for garbage", cell, place), true;
  }
  u64 work = 0;
  void value(P at, V v) {
    if (work += 2; !V_is_ref(v)) return;
    if (v < HEAP) {
      need(is_in_image(v) || is_framed(v) || v - WIDE_UNITS < CODE - WIDE_UNITS || v - STATE < sizeof(State) || v < IMAGE, "a value has never been stored, or comes from a free cell", v, P_R(at));
      return need(v < (u64)NEW_SYMBOLS || !has_bit(skipped, v), "a symbol in use is free", v, P_R(at));
    }
    if (work += 8; is_in_pages(v) && is_lost(v, P_R(at))) return;
    need(is_value(v), "a reference leads to no cell in use", v, P_R(at)), check_card(P_R(at), v);
    need(PAGE_OF(v)->size || PAGE_OF(v)->used != EVICTABLE || (TAG(holder) == STRING_TAG && is_shelved(holder)), "a string in use may be evicted", v, P_R(at));
    if (!has_objects(*PAGE_OF(v))) if (SetForScope outer(holder, V_P(v)); true) string(V_P(v));
    if (phase == AFTER && reason & FOR_OWNERS && has_one_owner(V_P(v)) && TAG(v) != STRING_TAG && !has_bit(gone, P_R(holder)))
      need(!has_bit(claimed, v) && !has_bit(pinned, v), "an object has more owners than were counted", v, P_R(at)), put_bit(claimed, v, true);
  }
  void inside(P end) { need((u64)holder < HEAP || end - holder <= PAGE_OF(holder)->size, "an object is larger than its cell"); }
  B storage(P at, u64 bytes, u64 room, B is_owned, B is_shifted = false) {
    u32 p = UNTYPED(u32, at), cell = cell_with(p - (is_owned && is_shifted));
    need(bytes <= room, "there are more values than room", p, P_R(at));
    if (!room && !is_owned) return true;
    if (p < HEAP) return need(is_in_image(p) || is_framed(p), "storage is nowhere", p, P_R(at)), !is_framed(p);
    need(cell, "storage in use is free", p, P_R(at));
    if (R_P(cell) != holder && is_lost(cell, P_R(at))) return false;
    need(p + room <= cell + size_of_cell(cell), "storage is larger than its cell", p, P_R(at));
    if (!is_owned) return true;
    need(!has_objects(*PAGE_OF(cell)) && (p == cell || is_shifted), "storage is not a cell of its own", p, P_R(at));
    need(!has_bit(claimed, cell), "storage has two owners", p, P_R(at));
    // "shift" only moves the pointer.
    if (has_shadow && UNTYPED(u32, shadow + P_R(at)) - cell <= size_of_cell(cell)) UNTYPED(u32, shadow + P_R(at)) = p;
    return put_bit(claimed, cell, true), check_card(P_R(at), cell), true;
  }
  void keys(const Shape* s) {
    for (Property p : std::span(PROPERTIES(s), s->count)) {
      if (!key_on_heap(p.key)) continue;
      need(s->has_heap_keys, "a shape does not know of its key on the heap", p.key);
      need(s->flags & UNIQUE || (lasting_keys.count && place_of_lasting(p.key) == p.key), "a shared shape has a key that does not last", p.key);
    }
  }
  // A list of bodies stands in for the barrier.
  B shape(Body* b) {
    if (!is_among_shapes(b->shape) && !storage((P)&b->shape, sizeof(Shape), sizeof(Shape), false)) return false;
    Shape* s = SHAPE(b);
    need(may_have_shape(b, s) || has_bit(gone, P_R(holder)), "an object does not fit its struct");
    // Of garbage, the marker only reads the count.
    if (has_bit(gone, P_R(holder)) && b->shape < first_own()) return true;
    if (!(s->flags & UNIQUE)) return storage((P)&s->properties, 8ul * s->count, 8ul * s->count, false) && (keys(s), true);
    need(!has_bit(claimed, b->shape) || b->shape < HEAP, "a unique shape has two objects", b->shape), put_bit(claimed, b->shape, true);
    need(!s->shares_list || (s->index && s->count == s->capacity), "a shared list has spare room or no index", b->shape);
    if (s->index) storage((P)&s->index, 4, 4 * (shape_mask(s) + 1ul), s->index >= HEAP && !s->shares_list);
    if (!storage((P)&s->properties, 8ul * s->count, 8ul * s->capacity, s->properties >= HEAP && !s->shares_list)) return false;
    for (u32 n = 0; s->ascends && n < s->count; n++) need(goes_on_ascending(s, n, PROPERTIES(s)[n].key), "keys do not ascend");
    for (Property& p : std::span(PROPERTIES(s), s->count)) value((P)&p, p.key & 1 ? Key(0) : p.key);
    return keys(s), true;
  }
  // A dead table may have a key that has gone back to its pile, so a collection only must not lose any more.
  i64 lost_keys = 0;
  B list(P t) {
    if (!HAS_PARTS || TAG(t) != ARRAY_TAG || body_of(t)->room || !is_hashed_table(t)) return true;
    u32 width = TABLE_WIDTH(t), mask = 2 * room_in(P_V(t), width) - 1, *index = index_in(P_V(t));
    for (u32 n = 0; n < LEN(t) >> width; n++)
      if (V key = ELEMENT(t, n << width); V_is_ref(key) && is_value(key) && (!has_content(key) || TAG(key) == STRING_TAG))
        for (u32 hash = has_content(key) ? EXTRA(key) >> 3 : hash_bits(key), at = hash; at - hash < 32 && index[at & mask] != ((hash & ~mask) | (n + 1)); at++)
          if (!index[at & mask]) { need(phase == BEFORE ? ++lost_keys : lost_keys-- && (stale_words || !(reason & MOVING) || has_bit(pinned, P_R(t))), "a table cannot find its key", key); break; }
    return true;
  }
  void string(P s) {
    if (is_rope(s)) {
      need(has_objects(*PAGE_OF(s)) && EXTRA(s) & VIEW && LEN(s) > MAX_COPIED, "a string has no characters");
      need(ROPE(s)->kind != COMPRESSED || EXTRA(s) >> 3, "a compressed string has no hash");
      return value((P)&ROPE(s)->left, ROPE(s)->left), value((P)&ROPE(s)->right, ROPE(s)->right);
    }
    u32 owner = EXTRA(s) & VIEW ? +OWNER(s) : P_R(s);
    if (owner < HEAP || is_lost(owner, 0)) return;
    need(is_value(owner) && !has_objects(*PAGE_OF(owner)) && !(EXTRA(R_P(owner)) & VIEW), "a view has lost its owner", owner);
    need(P_R(DATA(s)) >= owner + 16 && P_R(DATA(s)) + bytes_of_text(s) <= owner + size_of_cell(owner), "characters are outside of their cell", owner);
    if (EXTRA(s) & VIEW) need(!has_no_references(*PAGE_OF(s)), "a view is among flat strings"), check_card(P_R(s) + 16, owner);
  }
  // Garbage is held to the same rules, since a stale word may point at it.
  void check_objects(void) {
    each_page([&](u64 n, Page&) { std::fill_n(claimed + n * WORDS_OF_PAGE, WORDS_OF_PAGE, 0); });
    memset((P)skipped + (u64)NEW_SYMBOLS / GRANULE / 8, 0, symbol_bytes / GRANULE / 8 + 1);
    for (u32 n : std::span(unused_symbols.items, unused_symbols.length)) put_bit(skipped, P_R(NEW_SYMBOLS) + 16 * n, true);
    for (u32 o : image_objects) walk(holder = R_P(o), *this);
    each_page([&](u64 n, Page& page) {
      if (has_objects(page)) each_bit(n, [&](u64 at) { return used[at]; }, [&](u32 o) {
        if (work += 20, holder = R_P(o); is_unfinished(o)) return;
        need(TAG(holder) < std::max<u32>(program.tags, program.realm ? ZERO_TAG + 1 : 0), "a cell has never been filled"), walk(holder, *this);
      });
    });
    holder = 0;
  }
  // That of objects on the stack, and of those that it points at. A hash may pass for a reference, but hardly three times in a run.
  u32 suspicions = 0;
  void check_other_storage(void) {
    for (auto& cells : permanent_cells) for (u32 p : std::span(cells.items, cells.length)) put_bit(claimed, p, true);
    for (u32 o : pins) if (P p = R_P(o); has_objects(*PAGE_OF(o)) && has_only_numbers(p)) put_bit(claimed, cell_with(P_R(is_typed(p) ? BYTES_OF(p) : DATA(p))), true);
    each_page([&](u64 n, Page& page) {
      // What the build has made is never freed, so it may have been left behind.
      if (n * PAGE < first_own()) return;
      if (page.size ? has_storage(page) : !page.has_only_numbers && !has_no_references(page) && page.used != FOREVER) each_bit(n, [&](u64 at) { return kept[at] & ~claimed[at] & ~gone[at]; }, [&](u32 cell) {
        for (u32 at = cell, end = cell + (page.size ?: std::min(page.count, pages_then[n]) * PAGE); at + 8 <= end; at += 8, work++)
          if (V v = UNTYPED(V, R_P(at)); v != UNTYPED(V, shadow + at) && V_is_ref(v) && is_value(v) && (holder = R_P(cell), lack_of_card(at, v)) && ++suspicions > 2) check_card(at, v);
      });
    });
    holder = 0;
  }
  // Nothing says which words of the image are references. A number may pass for one, but hardly twice in a row.
  void check_image(void) {
    for (u32 from = IMAGE; is_in_image(from); from += PAGE, work += PAGE / 16)
      for (u32 at = from, end = memcmp(R_P(from), shadow + from, PAGE) ? from + PAGE : 0; at < end; at += CARD)
        if (!has_bit(kept, at) && memcmp(R_P(at), shadow + at, CARD)) put_bit(kept, at, true), written_cards.add(at);
    for (u32 from : written_cards)
      for (u32 at = from; at < from + CARD; at += 4, work++) {
        u32 word = UNTYPED(u32, R_P(at)), next = is_in_image(at + 4) ? UNTYPED(u32, R_P(at) + 4) : 0, &suspect = UNTYPED(u32, shadow + at - IMAGE);
        if (word < first_own() || word == UNTYPED(u32, shadow + at - IMAGE / 2) || next == (OWNS_DATA | SHIFTED)) continue;
        // The low half of a number of ordinary size.
        if ((next >> 20 & 0x7ff) - 0x380 < 0x100) continue;
        // Only inferred code keeps integers of any size without a tag.
        if ((HAS_PARTS ? at == parts.thrown : kind_of_word(R_P(at)) == UNINSPECTED) || at - program.results < program.results_size) continue;
        B is_sure = HAS_PARTS && (next < 1 << 16 || is_in_image(next) || is_in_pages(next));
        const char* lack = is_value(word) ? lack_of_card(at, word) : 0;
        if (lack && (is_sure || (suspect && suspect != word))) report(lack, word, at);
        if (suspect = lack ? word : 0; !lack && is_value(word)) roots.add({ at, word });
      }
  }
  void check_caches(void) {
    auto check = [&](u64 p, const char* what) { need(p < first_own() || p >> 32 || is_among_shapes(p) || cell_with(p), what, p); };
    for (Access access : { READS, STORES })
      for (Memo& memo : std::span(memos + access * MEMOS, program.realm ? memo_masks[access] / 16 + 1 : 0))
        if (work++; memo.shape) check(memo.proto, "a memo has a free prototype"), check(memo.shape, "a memo has a free shape");
    for (auto recent : std::span(recent_texts, has_recent_texts * std::size(recent_texts))) check(recent.string, "a recent text is free");
    for (u32 s : small_integers) check(s, "the text of an integer is free");
    for (Mold mold : molds) for (u32 p : { mold.target, mold.root, mold.proto }) check(p, "a mold has a free cell");
    for (Struct s : std::span(structs, struct_count)) for (u32 p : { s.root, s.proto, s.constructor, s.filled }) check(p, "a struct has a free cell");
    auto check_list = [&](auto* v) { for (u32 p : std::span(v->items, v->length)) check(p, "a list of the collector has a free cell"); };
    for (auto* v : { permanent_cells, weak_tables_made, weak_tables_made + 1, &weak_lists, &shapes_of_owned, &retired_shapes }) check_list(v);
    check_list(unique_bodies), check_list(&arena_chunks);
    for (u32 p : dropped_boxes) need(!p, "a dropped box outlasts a collection", p);
    for (u32 p : state.free) need(!p, "a freed cell outlasts a collection", p);
    for (u32 pile = 0; pile < PILES * HAS_PARTS; pile++) for (u32 p : std::span(piles[pile], limit_of(pile) + 1)) need(!p, "a pile outlasts a collection", p);
  }

  // Roots

  // A collection may give such a slot another value.
  static B is_idle(P o, P at) { u64 n = (u64)(at - o - 24) / 8; return at && n < 32 && idle_slots(o) >> n & 1; }
  void find_roots(P frame) {
    for (u32 cell : pins) put_bit(pinned, cell, false);
    pins.clear(), roots.clear();
    for (P at = frame; at < first_frame; at += 4, credit--)
      if (u32 cell = cell_with(UNTYPED(u32, at)); cell && !has_bit(pinned, cell) && (size_of_cell(cell) < 8 * HUGE_TEXT || !UNTYPED(u32, at + 4))) put_bit(pinned, cell, true), pins.add(cell), roots.add({ P_R(at), cell });
    for (u32 o : pins) {
      if (P s = R_P(o); PAGE_OF(o)->bin == bin_of(VIEW_SIZE) && HAS_PARTS && TAG(s) == STRING_TAG && EXTRA(s) & VIEW && is_value(OWNER(s))) roots.add({ o + 16, OWNER(s) });
      if (o >= first_own() && is_unfinished(o) && has_objects(*PAGE_OF(o)) && !is_weak_table(R_P(o)))
        for (u32 at = o + 4; at < o + PAGE_OF(o)->size; at += 4) if (u32 word = UNTYPED(u32, R_P(at)); word && cell_with(word) == word && !is_idle(R_P(o), R_P(at))) roots.add({ at, word });
    }
    auto add = [&](auto p) { if ((V)p >= HEAP && V_is_ref((V)p)) need(cell_with((V)p), "the runtime has a free cell", (V)p), roots.add({ 0, start_of_cell((V)p) }); };
    for (V v : { context_handle, module_errors, withheld_values, job_loop.job, (V)environment, HAS_PARTS ? UNTYPED(V, R_P(parts.thrown)) : 0 }) add(v);
    if (!the_bridge) return;
    for (auto& entry : BRIDGE.long_strings) add(entry.string);
    for (auto& member : BRIDGE.members) add(member.handle);
    for (P p : BRIDGE.shared.values()) add(p);
    for (auto& item : BRIDGE.outgoing) if (V_is_ref((V)item.pointer) && is_value((V)item.pointer)) add(item.pointer);
    for (auto& item : BRIDGE.incoming.span().subspan(std::min<u64>(BRIDGE.taken, BRIDGE.incoming.size()))) if (V_is_ref((V)item.pointer) && is_value((V)item.pointer)) add(item.pointer);
  }
  // Of cells in any state, and of any part of them.
  [[gnu::noinline]] void invent_stale_words(std::span<volatile u32> words) {
    u64 own = page_top - first_own() / PAGE, built = reason & COMPLETELY ? program.heap_size / PAGE : 0, at = 0;
    for (u64 wanted = own && chance(stale_words) ? words.size() >> below(8) : 0; at < wanted;) {
      u64 n = built && below(2) ? FIRST_PAGE + below(built) : first_own() / PAGE + below(own);
      if (Page* page = state.current[below(ALL_BINS)]; page != &no_page && below(2)) n = page - state.pages;
      words[at++] = n * PAGE + below(PAGE);
      each_bit(n, [&](u64 k) { return page_state[n] == USED ? used[k] : 0; }, [&](u32 cell) { if (at < wanted && chance(has_bit(kept, cell) ? 8 : 2)) words[at++] = cell + below(2) * below(size_of_cell(cell)); });
    }
  }

  // Any value that has been made since the last collection, or 0.
  u32 any_new_value(void) {
    u64 n = state.current[below(2 * BINS)] - state.pages, seen = 0, chosen = 0;
    if (n < page_top && page_state[n] == USED) each_bit(n, [&](u64 at) { return used[at] & ~kept[at]; }, [&](u32 cell) { if (chance(++seen)) chosen = cell; });
    return is_value(chosen) ? chosen : 0;
  }
  // Numbers can spell any header. So this is storage without an owner that begins like some value, and then has others, which have to survive.
  u32 forge_storage(void) {
    u32 cell = 0, model = 0;
    end_runs();
    if (u64 n = state.current[2 * BINS + bin_of(64 << below(4))] - state.pages; n < page_top && below(4))
      each_bit(n, [&](u64 at) { return skipped[at] & ~used[at] & ~live_bits[at]; }, [&](u32 p) { if (p % PAGE < SWEPT(state.pages[n])) cell = p; });
    if (!cell) cell = P_R(take_pages(PAGE, true));
    put_bit(used, cell, true), put_bit(skipped, cell, false), put_bit(poisoned, cell, false);
    for (u32 tries = 0, at = 32; tries < 64 && at < 64; tries++)
      if (u32 value = any_new_value()) model ? (UNTYPED(V, R_P(cell) + at) = value, roots.add({ cell + at, value }), at += 8) : model = value;
    for (u32 at = 0; model && at < std::min(32ul, size_of_cell(model)); at += 4)
      if (u32& word = UNTYPED(u32, R_P(cell) + at) = UNTYPED(u32, R_P(model) + at); word - model <= size_of_cell(model)) word += cell - model;
    return cell;
  }

  // What the program can see, as a number for each object in the order of a search. A collection must not change any.

  struct Picture {
    Inspector& in;
    u32* numbers = (u32*)map_room(1ul << 31);
    Stack<u32> order, weak;
    Stack<u64> before;
    u64 hash;
    void add(u64 word) { hash = (std::rotl(hash, 23) ^ word) * 0x9e3779b97f4a7c15, in.work += 2; }
    u32 number_of(u32 o) { return numbers[o / 8] ?: (order.add(o), numbers[o / 8] = order.size()); }
    // Equal strings may become one, in any form. Of a huge one, this takes the start.
    u32* digests = (u32*)map_room(1ul << 31);
    Stack<u32> texts;
    u32 digest_of(P s) {
      NO_ROOT char block[BLOCK_ROOM];
      u32 digest = LEN(s);
      for (u64 n = 0; n * cold_block() < std::min<u64>(LEN(s), HUGE_TEXT); n++) {
        P at = is_rope(s) ? (in.work += unpack_block(block, s, n), block) : DATA(s) + (n * cold_block() << IS_WIDE(s));
        u32 sum = 0, count = length_of_block(s, n);
        auto add_all = [&](auto* units) { for (u32 k = 0; k < count; k++) sum += units[k] * (k * k * 0x9e3779b1 | 1); };
        IS_WIDE(s) ? add_all((u16*)at) : add_all((u8*)at), digest = digest * 0x85ebca6b + sum, in.work += 20 + count / 2;
      }
      if (Sequence copy { {}, LEN(s), ((Sequence*)s)->data_word, IS_WIDE(s) }; copy.data_word && EXTRA(s) >> 3 && !(EXTRA(s) & BUFFER) && LEN(s) < HUGE_TEXT)
        in.need(str_rehash((P)&copy) == EXTRA(s) >> 3, "a string has the wrong hash", P_R(s));
      return digest;
    }
    void characters(P s) { add(digests[P_R(s) / 8] ?: (texts.add(P_R(s)), digests[P_R(s) / 8] = digest_of(s))); }
    P holder;
    void value(P at, V v) { is_idle(holder, at) ? (void)0 : !V_is_ref(v) || v < HEAP ? add(v) : TAG(v) == STRING_TAG && (!is_rope(v) || is_compressed(V_P(v))) ? characters(V_P(v)) : add(number_of(v)); }
    void inside(P) {}
    B storage(P at, u64 bytes, u64 room, B, B = false) { return add(bytes), add(room), !is_framed(UNTYPED(u32, at)); }
    B shape(Body* b) { return add(b->shape), true; }
    B list(P t) { return !is_weak_table(t) || (weak.add(P_R(t)), false); }
    void string(P s) { is_rope(s) && !is_compressed(s) ? (add(LEN(s)), add(ROPE(s)->split), value(0, ROPE(s)->left), value(0, ROPE(s)->right)) : characters(s); }
    void take(void) {
      u64 next = 0, taken = 0;
      auto end_with = [&](u32 o) { in.phase == BEFORE ? before.add(hash) : in.need(taken < before.size() && before.first[taken++] == hash, "a collection has changed an object", o); };
      for (u32 o : in.image_objects) number_of(o);
      for (Edge root : in.roots) if (in.is_value(root.to) && has_objects(*PAGE_OF(root.to)) && !has_bit(in.gone, root.to) && (root.to >= first_own() || !(in.reason & COMPLETELY))) number_of(root.to);
      for (u64 n = FIRST_PAGE; n * PAGE < HEAP + program.heap_size && !(in.reason & COMPLETELY); n++)
        if (page_state[n] == USED && has_objects(state.pages[n])) each_bit(n, [&](u64 at) { return in.used[at] & ~in.gone[at]; }, [&](u32 o) { number_of(o); });
      for (u32 round = 0; round < 24 && next < order.size(); round++) {
        for (; next < order.size(); next++)
          if (P o = R_P(order.first[next]); !in.is_unfinished(P_R(o))) {
            hash = HEADER(o), in.work += 30, walk(holder = o, *this);
            if (is_dynamic(o) && TAG(o) >= I8_TAG) add(P_R(BYTES_OF(o)));
            end_with(P_R(o));
          }
        for (u32 t : weak) {
          for (u32 n = hash = 0; n < LEN(R_P(t)); n += 2)
            if (V key = ELEMENT(R_P(t), n); V_is_ref(key) && (key < HEAP || numbers[key / 8])) value(0, key), value(0, ELEMENT(R_P(t), n + 1));
          end_with(t);
        }
      }
      for (u32 o : order) numbers[o / 8] = 0;
      for (u32 s : texts) digests[s / 8] = 0;
      if (order.clear(), weak.clear(), texts.clear(); in.phase == AFTER) before.clear();
    }
  } picture { *this };

  // Collections

  B looks_before, looks_after, compares;
  // Through the variables that the collector goes by.
  u32 choose(u32 asked) {
    if (std::exchange(is_provoked, false)) {
      B is_full = chance(fulls * (1 + full_work / (1 << 20)));
      trust = HAS_PARTS && chance(trusts), rest_of_epoch = !chance(epochs), full_at = is_full ? -1 : INT64_MAX, asked |= is_full * FULLY;
      if (!(asked & (MOVING | TIGHTLY | AMID_OBJECT)) && chance(16)) asked |= FOR_OWNERS, settling_work = 1;
      if (!HAS_PARTS) full_work = i64_max(full_work, allowance / 6);
    }
    complete_at = INT64_MAX;
    return reason = asked | (asked & FULLY && program.heap_size && first_own() <= 1u << 31 && chance(completes) ? COMPLETELY : 0);
  }
  [[gnu::noinline]] void before(P frame) {
    phase = BEFORE, work = lost_keys = 0;
    // Looks come in streaks, since the shadow is only of use to the next collection.
    looks_after = looking_credit > (always_looks ? -16 * looking_cost : has_shadow || reason & (MOVING | COMPLETELY) ? 0 : 4 * looking_cost), looks_before = has_shadow || looks_after;
    compares = looks_after && HAS_PARTS && !question && chance(reason & MOVING ? 2 : 16);
    check_pages(), open_books(), find_roots(frame);
    if (looks_before) check_objects(), check_image();
    if (has_shadow && HAS_PARTS) check_other_storage();
    if (HAS_PARTS && stale_words && chance(8) && !UNTYPED(u32, frame)) UNTYPED(u32, frame) = forge_storage();
    if (compares) picture.take();
  }
  [[gnu::noinline]] void after(void) {
    phase = AFTER;
    check_pages(), close_books();
    for (auto [place, cell] : roots) need(has_bit(used, cell), "what a root points at has been freed or moved", cell, place);
    if (HAS_PARTS) Natives::Loop::eachTextOfJobs([&](const void* text) { need((u64)text < first_own() || (u64)text >> 32 || cell_with((u64)text), "another thread has a free text", (u64)text); });
    if (looks_after) check_objects(), check_caches();
    if (compares) picture.take();
    if ((has_shadow = looks_after)) {
      for (u32 at : written_cards) memcpy(shadow + at, R_P(at), CARD);
      each_page([&](u64 n, Page& page) { if (!has_no_references(page.size ? page : state.pages[page.head])) memcpy(shadow + n * PAGE, PAGE_START(n), PAGE), pages_then[n] = page.count, work += PAGE / 16; });
      looking_cost = work;
    }
    (reason & MOVING ? moving_credit : credit) -= 20000 + 200 * (page_top - first_own() / PAGE) + program.data_size / 1024 + (reason & FULLY ? full_work / 2 : 0) + (reason & MOVING ? 4 * marked_bytes : 0);
    count(COLLECTIONS), count(LOOKS, looks_after), count(MOVES, !!(reason & MOVING)), count(COMPLETE_ONES, !!(reason & COMPLETELY)), count(SIFTINGS, !!remains.length);
    count(STORES_SEEN, std::exchange(stores_seen, 0)), count(YOUNG_EDGES, std::exchange(young_edges, 0));
    // The next new symbol starts a search for unused ones.
    if (symbol_bytes && chance(32)) symbol_bytes = (symbol_bytes + SEGMENT - 1) & -SEGMENT, unused_symbols.length = 0;
    if (always_looks) until_collection = allowance = i64_max(allowance, i64_min(looking_cost, 64 << 20));
    // The first makes each pause between jobs come here.
    is_move_overdue = HAS_PARTS, reading_credit = below(4) ? 1 << below(24) : INT32_MIN, looking_credit -= work, phase = RUNNING;
  }

  Inspector(u32 seed, i64 effort) : seed(seed), effort(effort) {
    const char* path = getenv("BUN_STATIC_INSPECTED");
    if (path) strncpy(log_path, path, sizeof log_path - 1);
    else if (readlink(names.self, log_path, sizeof log_path - 16) > 0) strcat(log_path, ".inspected");
    if (int fd = open(log_path, O_RDWR | O_CLOEXEC | (path ? O_CREAT : 0), 0600); fd >= 0) {
      if (!posix_fallocate(fd, 0, sizeof own_counts)) if (void* p = mmap(0, sizeof own_counts, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0); p != MAP_FAILED) counts = (u64*)p;
      close(fd);
    }
    each_page([&](u64 n, Page& page) {
      for (u32 cell = n * PAGE; page.size ? cell < n * PAGE + page.carved : cell == page.head * PAGE; cell += page.size ?: PAGE)
        if (!has_objects(page) || HEADER(R_P(cell))) put_bit(used, cell, true), put_bit(kept, cell, true);
    });
    // In the image, "kept" is for the cards that have changed.
    // Below its shadow is the image as it was at first, and below that are the suspects of "check_image".
    memcpy(shadow + IMAGE, (P)IMAGE, program.data_size + symbol_bytes), memcpy(shadow + IMAGE / 2, (P)IMAGE, program.data_size + symbol_bytes);
    for (u32* o = (u32*)R_P(program.objects); *o; o++) image_objects.add(*o), put_bit(used, *o, true);
    for (P f = (P)IMAGE; HAS_PARTS && f + 24 <= NEW_SYMBOLS; f += 4)
      if (HEADER(f) == (IMMORTAL | FUNCTION_TAG) && is_in_image((u64)INFO(f)) && !has_bit(used, P_R(f))) image_objects.add(P_R(f)), put_bit(used, P_R(f), true);
    // Few programs get to the addresses that have a sign, or that text spells.
    if (u32 base = ASAN_ENABLED || lean.is_on ? 0 : one_of({ 0, 0, 0, 0x7ffe0000, 0x7ffe0000, 0x74610000, 0xa0000000 }); base > page_top * PAGE) allocate_from(page_top = first_own_page = base / PAGE), pages_in_gap = 0;
    is_move_overdue = HAS_PARTS;
  }
};
static Inspector* inspector;

// Before the first allocation of a run. The seed is the one of the build, unless the environment has another. 0 turns it off, and -1 takes any.
static void start_inspector(u32 seed) {
  const char* given = getenv("BUN_STATIC_INSPECT");
  if (given && *given) seed = atol(given);
  if (!seed || STRESSING) return;
  if (seed == ~0u) seed = 1 + sys_random() * 1e9;
  inspector = new (map_room(sizeof(Inspector))) Inspector(seed, 1000 * (given && strchr(given, 'x') ? atof(strchr(given, 'x') + 1) : 1));
  program.inspects = INSPECTS_RUNS | INSPECTS_PAUSES | INSPECTS_THE_REST;
  // Whoever has started this process may not tell that it has crashed.
  static struct sigaction outer, own;
  own.sa_flags = SA_SIGINFO | SA_ONSTACK, own.sa_sigaction = [](int, siginfo_t* info, void*) {
    if (sigaction(SIGSEGV, &outer, nullptr); info->si_code <= 0) return (void)raise(SIGSEGV);
    dprintf(open(inspector->log_path, O_WRONLY | O_APPEND | O_CLOEXEC), "inspector: a fault at %p\n", info->si_addr);
  };
  if (inspector->counts != inspector->own_counts) sigaction(SIGSEGV, &own, &outer);
}
template<u32 words> OUTLINE void wipe_stack(void) {
  u64 room[words];
  memset(room, 0, sizeof room);
  asm volatile("" : : "r"(room) : "memory");
}
OUTLINE void inspect_run(u32 bin, u32 reason) {
  inspector->settle_run(bin);
  if (inspector->chance(reason == NEVER ? 8 : 1) && inspector->wants_collection()) until_collection = -1;
  if (until_collection < 0) wipe_stack<512>();
  program.inspects ^= INSPECTS_RUNS, next_run(bin, reason), program.inspects ^= INSPECTS_RUNS;
  inspector->shorten_run(bin), wipe_stack<64>();
}
OUTLINE void inspect_large_cell(B may_collect) {
  if (inspector->wants_collection()) may_collect ? (wipe_stack<512>(), collect(AMID_OBJECT)) : (void)(until_collection = -1);
}
OUTLINE B inspect_freeing(P p) { return inspector->frees(P_R(p)); }
OUTLINE void inspect_eviction(P cell) { inspector->frees(P_R(cell)), inspector->count(Inspector::TEXTS_EVICTED), shelf.has_been_full = inspector->below(2); }
OUTLINE void inspect_collection(u32 reason) {
  volatile u32 stale_words[512] {};
  poison_stale_words();
  reason = inspector->choose(reason), inspector->invent_stale_words(stale_words), inspector->before((P)stale_words), wipe_stack<1024>();
  mark_and_sweep(reason);
  // "inspect_run" may be further up.
  if (inspector->after(); remains.length) {
    auto inspected = std::exchange(program.inspects, program.inspects | INSPECTS_RUNS);
    leave_remains(), program.inspects = inspected;
    for (u32 bin = 0; bin < ALL_BINS; bin++) inspector->settle_run(bin);
  }
  wipe_stack<1024>();
  for (auto& word : stale_words) word = 0;
}
// A short program may have done all that matters since the last look.
OUTLINE void inspect_end(void) { inspector->looking_credit = INT64_MAX / 2, wipe_stack<512>(), collect(AMID_OBJECT); }
// As if any time had passed.
OUTLINE void inspect_pause(u32 reason) {
  Inspector& in = *inspector;
  if ((is_move_overdue = (in.moving_credit += in.effort) > 0 && in.chance(in.moves))) {
    move_paid_at = {}, text_moved_at = MonotonicTime::now() - Seconds(in.one_of({ 0, 1, 1000, 1000 }) / 1e3), has_leisure = in.below(2), in.is_provoked = true;
    if (in.chance(6)) reason |= FULLY | TIGHTLY;
    else if (shelf.text && in.chance(3)) is_shelving_due = true, is_move_overdue = in.chance(4);
  } else if (in.wants_collection()) until_collection = -1;
  if (reason || is_move_overdue || is_shelving_due || until_collection < allowance / 8)
    wipe_stack<512>(), program.inspects ^= INSPECTS_PAUSES, collect_between_jobs(reason), program.inspects ^= INSPECTS_PAUSES;
  is_move_overdue = HAS_PARTS;
}
static B inspector_wants(Whim whim) { return whim == TO_EVICT ? shelf.length && inspector->phase == Inspector::RUNNING && inspector->chance(4) : whim == TO_REST ? inspector->moving_credit > 0 && inspector->chance(4) : inspector->moves_all && inspector->below(8); }
