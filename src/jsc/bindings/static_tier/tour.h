// clang-format off
// Marks a large heap a slice at a time, between the jobs of a program in parts that is built "--with tours".
//
// A tour has marks of its own, which take the place of "live_bits" during a slice. It frees nothing: the full collection at its end starts out with them.
// What a marked cell leads to is marked too, unless that cell is "waiting", is among "revisited" or "frames", is a weak table, or has a card, here or in CARDS.

static struct Tour {
  struct Tables {
    u64 marks[LOWER_PAGES * Marker::CARD_WORDS];
    // Of each page, a bit for each card that is yet to be read.
    u64 cards[LOWER_PAGES];
    // Of the first page of marked storage with slots or elements, their object.
    u32 owners[LOWER_PAGES];
  }* tables;
  // None in front of this page has cards.
  u64 first_carded;
  // Marked objects that have not been read yet.
  Vector waiting;
  // Inferred objects with storage. Only they know what is in it, so each round reads them again.
  Vector revisited;
  // Those with idle slots, which are left for the collection to sift. See idle.h.
  Vector frames;
  // Storage without a known owner, which only the collection marks. The first is from the roots, and the second from the heap.
  Vector hints, guesses;
  // A round begins with the roots and the cards, and ends when all that those lead to is marked.
  u32 rounds;
  // As in the marker: all so far, how much of that a single collection would not have had, and how much there will be.
  i64 work, repeated, expected;
  // When this round began, and how much the one before took.
  i64 round_start, last_round;
  // The heap had so many pages at the start, and should get no more than "slack" beyond that.
  i64 pages, slack;
  // How many more it had at the last slice, and how many have not counted.
  i64 growth, forgiven;
  // Since the last slice.
  u32 collections;
  // Of all slices so far.
  Seconds time;
} tour;
// How many in a row have been given up, and how many full collections do without one for that.
static u32 lost_tours, tour_delay;

// The allocator would keep these lists, and hand their addresses on in the spare room of others.
static void release_list(Vector& list) { if (list.items) munmap(list.items, 4 * list.capacity); }
OUTLINE void append_to(Vector& list, u32 item) {
  if (list.length == list.capacity) {
    u64 capacity = std::max<u64>(2 * list.capacity, 1 << 16);
    auto items = (u32*)map_room(4 * capacity);
    std::copy_n(list.items, list.length, items), release_list(list), list.items = items, list.capacity = capacity;
  }
  list.items[list.length++] = item;
}
INLINE u64 page_bits(u64 from, u64 to) { return ~0ul << from % PAGE / CARD & ~0ul >> (63 - (to - 1) % PAGE / CARD); }
// Before the cards are cleared. They stay as they are, since the next collection needs them too.
OUTLINE void copy_cards(void) {
  static_assert(PAGE / CARD == 64);
  for (u64 n = tour.first_carded = first_own() / PAGE; n < page_top; n++) {
    u64 *cards = (u64*)card_of(n * PAGE), any = 0, low = ~0ul / 255 * 127;
    for (u32 k = 0; k < Marker::CARD_WORDS; k++) any |= UNTYPED(u64, cards + k);
    if (!any) continue;
    page_contents[n] = UNSEARCHED;
    // A bit for each byte that is not 0.
    for (u32 k = 0; k < Marker::CARD_WORDS; k++)
      if (u64 word = UNTYPED(u64, cards + k)) tour.tables->cards[n] |= ((((word & low) + low) | word) & ~low) * 0x0002040810204081 >> 56 << 8 * k;
  }
}
OUTLINE void forget_in_tour(Address cell) {
  if (has_bit(tour.tables->marks, cell)) put_bit(tour.tables->marks, cell, false), tour.tables->owners[cell / PAGE] = 0;
}
// After a young collection. What that has freed may soon be something else.
OUTLINE void prune_tour(void) {
  auto& [marks, cards, owners] = *tour.tables;
  for (u64 n = first_own() / PAGE; n < page_top; n++) {
    for (u64 at = n * Marker::CARD_WORDS; at < (n + 1) * Marker::CARD_WORDS; at++) marks[at] &= live_bits[at];
    if (owners[n] && !(is_marked_cell(owners[n]) && is_marked_cell(n * PAGE))) put_bit(marks, n * PAGE, false), owners[n] = 0;
  }
  for (Vector* v : { &tour.waiting, &tour.revisited, &tour.frames }) v->length = std::remove_if(v->items, v->items + v->length, [](u32 p) { return !is_marked_cell(p); }) - v->items;
  tour.collections++;
}

struct Slice : Marker {
  // It ends once it is past both.
  MonotonicTime deadline;
  u64 least_work;
  // From here on, the stack is the program's.
  P frame;
  u64 next_look = 0;
  B has_ended = false;
  Tour::Tables& tables = *tour.tables;

  B is_over(void) {
    if (has_ended || work < std::max(next_look, least_work)) return has_ended;
    return next_look = work + (8 << 10), has_ended = MonotonicTime::now() > deadline;
  }

  // Storage of the heap: its cell, the values that are in use, and the end of the room for more.
  struct Storage { u32 cell, from, to, end; };
  static B has_body(P o) { return is_object(P_V(o)) && !is_bodiless(o); }
  Storage slots_of(P o) {
    Body* b = has_body(o) ? body_of(o) : nullptr;
    return b && b->room & 1 && is_inside(b->slots) ? Storage { b->slots, b->slots, b->slots + 8 * SHAPE(b)->count, b->slots + 8 * (b->room >> 1) } : Storage {};
  }
  Storage elements_of(P o) {
    u32 cell = TAG(o) >= ARRAY_TAG && TAG(o) < I8_TAG ? storage_of(o) : 0;
    return is_inside(cell) ? Storage { cell, P_R(DATA(o)), P_R(DATA(o)) + 8 * LEN(o), P_R(DATA(o)) + 8 * (EXTRA(o) >> 2) } : Storage {};
  }
  // A card of small storage does not lead to its length. Whatever is left in its spare room would pass for a value then, and keep old garbage for good.
  // So those of a round are cleared after it, when they are in the cache.
  List<Range> spare_room;
  void clear_spare_room(void) {
    for (u32 low = this->low, size = this->size; auto [from, to] : spare_room)
      for (; from < to; from += 32) {
        auto found = are_inside(from, low, size) & first_words((to - from) / 8);
        // Not even the same value may be stored behind the end, where a thread may be at work.
        for (u64 hits = hits_of(found) & ~0ul / ((1ul << 4 * HIT_BITS) - 1); hits; hits &= hits - 1) UNTYPED(u32, R_P(from) + 2 * first_of(hits)) = 0;
      }
    spare_room.shrink(0);
  }
  // Returns whether it is large. It is then read a page at a time, as if all of it had cards.
  ALWAYS_INLINE B adopt(u32 owner, Storage s) {
    if (!s.cell) return false;
    u32 size = PAGE_OF(s.cell)->size;
    if (UNLIKELY(!size)) return adopt_large(owner, s), true;
    if (UNLIKELY(s.cell < s.from)) spare_room.append({ s.cell, s.from });
    // Behind that room is what its size has been rounded up by, or the index of a table, which takes a third of the cell at least.
    if (std::max(s.to, s.end) > s.cell + size - size / 4) s.end = s.cell + size;
    return __builtin_prefetch(R_P(s.to)), __builtin_prefetch(R_P(s.end - 8)), spare_room.append({ s.to, s.end }), false;
  }
  [[gnu::noinline]] void adopt_large(u32 owner, Storage s) {
    if (std::exchange(tables.owners[s.cell / PAGE], owner) == owner && s.to - s.from > 8 * MAX_RESCANNED) return;
    set(s.cell), tour.first_carded = std::min<u64>(tour.first_carded, s.cell / PAGE);
    for (u64 at = s.from, next; at < s.to; at = next) next = std::min<u64>((at & -PAGE) + PAGE, s.to), tables.cards[at / PAGE] |= page_bits(at, next);
  }
  // Takes an object that may have storage, and returns whether the marker is to read it.
  ALWAYS_INLINE B admit(u32 p) {
    P o = R_P(p);
    if (TAG(o) >= SYMBOL_TAG) {
      if (const Outline& outline = OUTLINE_OF(o); outline.element_steps | outline.tables[0] | outline.tables[1]) append_to(tour.revisited, p);
      return true;
    }
    if (!has_body(o)) return true;
    if (UNLIKELY(is_weak_table(o))) return false;
    // They must not pile up.
    if (UNLIKELY(long_lists.size() > 32)) return append_to(tour.waiting, p), work -= 32, false;
    B has_many_slots = adopt(p, slots_of(o)), has_many_elements = adopt(p, elements_of(o));
    if (LIKELY(!has_many_elements && !(has_many_slots && TAG(o) == OBJECT_TAG && !has_fields(o)))) return true;
    Body* b = body_of(o);
    if (mark(b->proto); b->room & 1) set(b->slots);
    if (b->room && !has_many_slots && SHAPE(b)->count) long_lists.append({ b->slots, (i32)SHAPE(b)->count });
    return false;
  }
  [[gnu::noinline]] void read_frame(P f) {
    u32 count = INFO(f)->captures;
    for (u32 n = 0, bits = idle_slots(f); n < count; n++, bits >>= 1) if (!(bits & 1)) mark_at(f + 24 + 8 * n);
    // One of the build is a root.
    if (work += 4 * count; is_inside(P_V(f))) append_to(tour.frames, P_R(f));
  }
  // Before each round of the marker. Returns whether that is to stop.
  B catch_breath(void) {
    clear_spare_room();
    // These may have changed by the next slice, so they cannot wait.
    while (long_lists.size()) add_long_lists<false>();
    if (!is_over()) return false;
    // A long string may be evicted before then, and any bytes may take its place.
    for (u32 p : std::span(mark_stack, std::exchange(top, mark_stack))) if (!is_inside(p) || PAGE_OF(p)->size) append_to(tour.waiting, p);
    return true;
  }

  // Cards

  void read_again(u32 p) { *top++ = p, tour.repeated += 48; }
  void read_large(u64 n, u64 cards) {
    u32 cell = state.pages[n].head * PAGE, &owner = tables.owners[cell / PAGE];
    if (!owner) return;
    Storage s = elements_of(R_P(owner));
    // If another object has it now, that one is yet to be read.
    if (s.cell != cell && (s = slots_of(R_P(owner))).cell != cell) return owner = 0, put_bit(live_bits, cell, false);
    for (u64 rest; cards; cards = rest) {
      rest = cards & (cards + (cards & -cards));
      u64 from = std::max<u64>(n * PAGE + std::countr_zero(cards) * CARD, s.from), to = std::min<u64>(n * PAGE + std::bit_width(cards ^ rest) * CARD, s.to);
      if (from < to) long_lists.append({ (u32)from, (i32)((to - from) / 8) });
    }
  }
  void read_small(u64 n, u64 cards) {
    Page& page = state.pages[n];
    for (u32 last = 0; cards; cards &= cards - 1) {
      u32 from = n * PAGE + std::countr_zero(cards) * CARD, to = std::min<u32>(from + CARD, n * PAGE + page.carved);
      for (u32 cell = start_of_cell(from), end; cell < to; cell = end) {
        if (end = cell + page.size; is_dead(cell)) continue;
        B is_in_pieces = has_storage(page) && page.size > CARD;
        if (std::exchange(last, cell) == cell && !is_in_pieces) continue;
        if (has_objects(page)) read_again(cell);
        else if (!has_storage(page)) read_view(cell);
        else for (u32 at = is_in_pieces ? std::max(cell, from) : cell, stop = is_in_pieces ? std::min(end, to) : end; at + 8 <= stop; at += 8)
          if (V v = UNTYPED(V, R_P(at)); is_inside(v)) guess(v);
      }
    }
  }
  void read_view(u32 cell) { if (EXTRA(R_P(cell)) & VIEW) guess(OWNER(R_P(cell))); }
  // Of a few pages. Returns whether there were any.
  B read_cards(void) {
    u64 start = work;
    for (u64& n = tour.first_carded; n < page_top && work < start + 16 * 128; n++) {
      if (!tables.cards[n]) continue;
      u64 cards = std::exchange(tables.cards[n], 0);
      work += 16 * std::popcount(cards), tour.repeated += 16 * std::popcount(cards);
      if (page_state[n] == USED && !has_no_references(state.pages[n])) state.pages[n].size ? read_small(n, cards) : read_large(n, cards);
    }
    while (unowned.size())
      if (u32 cell = unowned.takeLast(); PAGE_OF(cell)->bin == bin_of(VIEW_SIZE)) set(cell), read_view(cell);
      else append_to(tour.guesses, cell);
    return work > start;
  }

  // Rounds

  // The collection reads the roots and the weak tables by itself. Here, they only keep it from finding much.
  void begin_round(void) {
    copy_cards(), tour.rounds++;
    Vector& list = tour.revisited;
    std::sort(list.items, list.items + list.length);
    for (u32* end = std::unique(list.items, list.items + std::exchange(list.length, 0)); u32 p : std::span(list.items, end)) append_to(tour.waiting, p);
  }
  void read_roots(void) {
    u64 start = work;
    pinned.shrink(0), found.shrink(0), found_in_large.shrink(0), latest = 0, mark_roots(*this, frame);
    // As in the collection. Guessing would take the hashes in their shapes for references.
    for (u32 cell : std::span(permanent_cells[0].items, permanent_cells[0].length)) set(cell);
    std::ranges::sort(unowned), removeRepeatedElements(unowned);
    for (auto& made : weak_tables_made)
      for (u32 t : std::span(made.items, made.length)) {
        // Guessing would take all of its entries for strong.
        if (Address storage = storage_of(R_P(t)), *at = std::ranges::lower_bound(unowned, storage); at != unowned.end() && *at == storage) *at |= 1;
        for (u32 n = 0, length = is_dead(t) ? 0 : LEN(R_P(t)); n < length; n += 2)
          if (work += 8; !is_dead(ELEMENT(R_P(t), n))) mark(ELEMENT(R_P(t), n + 1));
      }
    while (unowned.size()) if (u32 cell = unowned.takeLast(); !(cell & 1)) append_to(tour.hints, cell);
    tour.repeated += work - start;
  }
  // Returns whether the round is complete.
  B go_on(void) {
    for (; drain(), clear_spare_room(), !is_over();)
      if (Vector& list = tour.waiting; list.length) for (u64 n = 0; n < ROUND && list.length; n++) *top++ = list.items[--list.length];
      else if (read_cards()) continue;
      else if (!tour.hints.length) return true;
      else if (u32 cell = tour.hints.items[--tour.hints.length]; is_dead(cell) && cell_at(cell) == cell && !has_objects(*PAGE_OF(cell)) && !has_no_references(*PAGE_OF(cell)))
        guess_all(R_P(cell), R_P(cell) + size_of_cell(cell)), unowned.shrink(0);
    return false;
  }
  // Returns whether only weak tables, "frames" and "guesses" lead from the marked cells to others. That holds until the program goes on.
  B run(void) {
    for (; go_on(); begin_round(), read_roots()) {
      i64 total = tour.work + work, round = total - std::exchange(tour.round_start, total), before = std::exchange(tour.last_round, round);
      // Each has what the program has changed during the one before.
      if (tour.rounds < 2 || (STRESSING ? stress.below(2) : round > 1 << 20 && 2 * round < before)) continue;
      return least_work = UINT64_MAX, begin_round(), go_on();
    }
    return false;
  }
};
INLINE B ends_slice(Marker& m) { return static_cast<Slice&>(m).catch_breath(); }
INLINE B admit_to_slice(Marker& m, Address p) { return static_cast<Slice&>(m).admit(p); }
INLINE void read_frame_in_slice(Marker& m, P f) { static_cast<Slice&>(m).read_frame(f); }

static B can_tour(void) { return HAS_PARTS && program.tours && !upper_size && !is_prebuilding && !has_finished && !program.inspects && !doubts && !census && !zones && !FINDS_DANGLING && !weak_lists.length; }
static B suits_tour(void) {
  if (STRESSING || !can_tour()) return false;
  if (!minds_pauses() || tour_delay || is_launching || (program.heap_size && marked_bytes > complete_at) || lacks_pages_for(marked_inside() / 4)) return false;
  if (lacks_room_beside_heap(4 * sizeof(Tour::Tables))) return false;
  // A move takes one long pause, so a larger heap has fewer. Only a part of it would take part anyway.
  return full_work > (last_live > 2 * live_after_move ? 64 : 16) << 20 || !program.moves || !is_move_due();
}
OUTLINE void begin_tour(void) {
  tour = { .tables = (Tour::Tables*)map_room(sizeof(Tour::Tables)), .first_carded = LOWER_PAGES };
  tour.expected = full_work * std::clamp(1.25 * marked_bytes / (last_live + 1), 1.25, 3.0);
  tour.pages = pages_in_use(), tour.slack = pages_in_use() / 32 + (512 << 10) / PAGE;
  toured_at = MonotonicTime::now(), is_touring = true;
}
// Whether a full collection that is due is left to a tour. That is in vain if the program stays in one job.
static B leaves_to_tour(u32 reason) {
  // A nap also begins in a nearly full heap, which has no room for the slack.
  if (reason & (FULLY | FOR_OWNERS) || (is_touring && lacks_pages_for(marked_inside() / 4))) return false;
  if (is_touring) return STRESSING ? !!stress.below(32) : !is_surging() && (tour.collections < 2 || (tour.collections < 8 && pages_in_use() < tour.pages + tour.slack));
  return suits_tour() && (begin_tour(), true);
}
// At the start of any full collection, whose marks are clear.
OUTLINE void end_tour(Marker& m) {
  B is_complete = m.reason & TOURED;
  if (u64 first = first_own() / PAGE * Marker::CARD_WORDS; is_complete) {
    std::copy(tour.tables->marks + first, tour.tables->marks + page_top * Marker::CARD_WORDS, live_bits + first);
    m.found.append(std::span(tour.guesses.items, tour.guesses.length));
    // Their entries and idle slots have not been read.
    for (Vector* list : { (Vector*)&weak_tables_made[0], (Vector*)&weak_tables_made[1], &tour.frames })
      for (u32 p : std::span(list->items, list->length)) if (m.is_inside(p) && !m.is_dead(p)) put_bit(live_bits, p, false), m.found.append(p);
    m.work += i64_max(tour.work - tour.repeated, 0), finished_tours++;
  }
  lost_tours = is_complete ? 0 : std::min(lost_tours + 1, 6u), tour_delay = (1 << lost_tours) / 2;
  munmap(tour.tables, sizeof(Tour::Tables));
  for (Vector* v : { &tour.waiting, &tour.revisited, &tour.frames, &tour.hints, &tour.guesses }) release_list(*v);
  tour = { .time = is_complete ? tour.time : 0_s }, is_touring = is_napping = false;
}
OUTLINE B mark_slice(MonotonicTime deadline, u64 least_work, P frame) {
  if (CHECKING || STRESSING) check_nothing_pending(IN_SLICE);
  fit_mark_stack(), recall_ages(), end_runs(), forget_piles();
  u64* own_bits = std::exchange(live_bits, tour.tables->marks);
  Slice s { { first_own(), (u32)(page_top * PAGE - first_own() + 1), FULLY | AMID_EPOCH | IN_SLICE }, deadline, least_work, frame };
  // As in "keep_pinned".
  s.each_pointee(s.frame, first_frame, [](u32 cell) { note_stores(R_P(cell), PAGE_OF(cell)->size); });
  B is_complete = s.run();
  return live_bits = own_bits, tour.work += s.work, is_complete;
}
// Under stress, between two jobs. Returns whether the next job comes at once. Tours have their own credit, so that as many cells move as without them.
static B provoke_tour(void) {
  static i64 credit = 2e7, usual_credit;
  static B was_touring;
  if (std::exchange(was_touring, false)) credit += std::exchange(stress.credit, usual_credit), credit -= usual_credit;
  if ((credit += stress.effort) > 0 && !is_touring && can_tour() && !stress.below(16)) begin_tour();
  if (!(was_touring = is_touring)) return false;
  usual_credit = stress.credit;
  if (!stress.below(16)) until_collection = -1, end_runs();
  return stress.below(2);
}
// The tour gets about as much time as the program, and more if that would otherwise outgrow its slack. Returns whether it is complete.
OUTLINE B take_slice(void) {
  // Its own variables are not searched, since half of a time or of the address of "errno" may pass for a reference.
  P frame = (P)__builtin_frame_address(0);
  auto start = MonotonicTime::now();
  Seconds gap = start - toured_at;
  if ((STRESSING ? stress.below(2) : gap < 250_us || grace) || !is_between_jobs()) return false;
  int error = errno;
  // One large cell, as when a table grows, must not bring on all that is left at once.
  i64 growth = (i64)pages_in_use() - tour.pages, leap = growth - i64_max(std::exchange(tour.growth, growth), 0) - tour.slack / 8;
  tour.forgiven = i64_min(tour.forgiven + i64_max(leap, 0), 3 * tour.slack);
  i64 owed = std::max(tour.expected, tour.work) * (growth - tour.forgiven) / tour.slack - tour.work;
  B is_complete = STRESSING ? mark_slice({}, 1 + stress.below(64 << stress.below(14)), frame) : mark_slice(start + std::min(gap, 500_us + gap / 8), i64_max(owed, 1), frame);
  Scratch::release();
  toured_at = MonotonicTime::now(), tour.time += toured_at - start, tour.collections = 0, errno = error;
  return is_complete;
}
// Between two jobs.
OUTLINE void continue_tour(void) {
  __builtin_unwind_init();
  if (!take_slice()) return;
  B naps = is_napping;
  scrub_stack(), collect(FULLY | TOURED);
  if (naps) end_nap();
}
// For how long a server must have had no events before it rests: twenty times as long as that would keep a client waiting.
static Seconds quiet_for_rest(void) {
  return Natives::Network::hasAccepted && full_work >= LONG_PAUSE && !STRESSING && can_tour() ? 20_ns * full_work : 0_s;
}
static void begin_nap(void) { if (!is_touring) begin_tour(); is_napping = true; }
static void end_nap(void) {
  int error = errno;
  advise(HEAP, page_top << PAGE_BITS, MADV_NOHUGEPAGE), purge(), purge_spans(), rest_tracing();
  pages_since_rest = 0, pages_at_rest = pages_in_use(), rest_cost = tour.time.milliseconds(), rested_at = thread_time();
  // Clients may never stay away, and only a rest merges and compresses strings. Such pauses get well under 1% of the time.
  if (!owed_rest) rest_deadline = MonotonicTime::now() + quiet_for_rest() * 25;
  // So many holes are worth a long pause.
  owed_rest = (i64)((pages_in_use() + dirty_pages_outside()) * PAGE) > marked_bytes + marked_bytes / 4 + marked_bulk ? URGENT_REST : QUIET_REST, errno = error;
}
