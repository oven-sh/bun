// clang-format off
// A collection between two jobs that moves the cells which only sleepers lead to into the attic. See sleep.h and attic.h.
//
// To all else it is a move, in which every page of small cells is loose: a cell that is pinned stays, along with what it leads to.

class Stower {
  Marker& m;
  // Until all are stowed, a crate refers to one of this collection by the number of its mark, from the first of theirs on, behind all positions.
  const u32 most_marks = std::min<u64>(m.size / GRANULE + 1, MAX_ATTIC / 2), end_of_positions = MAX_ATTIC - most_marks;
  u64 first_mark = 0;
  // This keeps the pause short.
  const u32 most_cells = program.hibernates ? 1 << 19 : 1 << 18;
  // Of storage. All of its values are fetched at once.
  static constexpr u32 MAX_PAGES = 16;
  // Each of these takes a single look, so some duplicates are missed. They have numbers or positions, plus 1.
  std::span<u32> known_links, known_strings;
  SleepTest can_sleep;
  // Of the cells that it means to stow: how many, how many of them are strings, and the most links and bytes that they may take.
  u64 cells = 0, strings = 0, most_links = attic.link_count + attic.live_crates, most_bytes = attic.size;
  // The numbers of their molds, in order, and their marks. Those take the place of the pins.
  u16* molds = (u16*)Scratch::malloc(most_cells * sizeof(u16));
  u64* reserved_bits = m.pin_bits;

  static std::span<u32> new_table(u64 least) { return { (u32*)Scratch::calloc(std::bit_ceil(least) * sizeof(u32)), std::bit_ceil(least) }; }
  static u32& entry_of(std::span<u32> table, u32 hash) { return table[hash * 0x9e3779b1 * table.size() >> 32]; }
  static B has_cells_to_stow(const Page& page) { return page.is_loose && page.size && page.bin < OF_WORDS; }
  B is_cold(V v) { return m.is_inside(v) && PAGE_OF(v)->is_loose && !has_bit(m.warm_bits, v); }
  B is_pinned(Address p) { return !m.is_inside(p) || !PAGE_OF(p)->is_loose || has_bit(m.pin_bits, p); }

  // These return false if the cell has to stay.
  B take_storage(u32& word, u8& bin) {
    if (is_pinned(word) || has_bit(m.warm_bits, word) || !has_storage(*PAGE_OF(word))) return false;
    return bin = PAGE_OF(word)->size ? PAGE_OF(word)->bin : PAGE_OF(word)->count, word = 0, true;
  }
  B take_body(CrateMold& mold, Body* b, P p) {
    if (SHAPE(b)->flags & (UNIQUE | EXOTIC)) return false;
    if ((mold.has_prototype = b->proto.word >= HEAP)) b->proto.word = 0;
    if (b->room & 1) return PAGE_OF(b->slots.word)->size && take_storage(b->slots.word, mold.bin_of_slots);
    if ((mold.has_slots_inside = b->slots.word - P_R(p) <= cell_size(mold.bin))) return b->slots.word -= P_R(p), true;
    return !b->room && b->slots.word < HEAP;
  }
  B take_elements(CrateMold& mold, P a) {
    u32& data = ((Sequence*)mold.head)->data_word;
    B is_table = SERIALS(a).word <= 1 && !is_weak_table(a) && (is_hashed_table(a) || DATA(a) == (P)(&PRINTS(a) + 1));
    if (!is_table && SERIALS(a) != REALM->array) return false;
    if (!(EXTRA(a) & OWNS_DATA)) return (data -= P_R(a)) <= cell_size(mold.bin);
    if (EXTRA(a) & SHIFTED || !take_storage(data, mold.bin_of_elements)) return false;
    return mold.has_large_storage = !PAGE_OF(DATA(a))->size, true;
  }
  // Takes a cell that is awake. The numbers of values and bytes are left to the caller.
  ALWAYS_INLINE B take_head(CrateMold& mold, P p, const Page& page) {
    P head = (P)mold.head;
    auto take = [&](u32 bytes) __attribute__((always_inline)) { memcpy(head, p, bytes), mold.head_words = bytes / 4; };
    switch (mold.bin = page.bin; TAG(p)) {
    case STRING_TAG: {
      // cold.h does better with a long one. The owner of a view probably stays.
      if (is_rope(p) || bytes_of_text(p) > (EXTRA(p) & VIEW ? VIEW_SIZE : MAX_COPIED) || EXTRA(p) & BUFFER) return false;
      *(Sequence*)head = Sequence { { STRING_TAG }, LEN(p), sizeof(Sequence), IS_WIDE(p) };
      return mold.head_words = sizeof(Sequence) / 4, mold.bin = bin_of(sizeof(Sequence) + bytes_of_text(p)), true;
    }
    case CELL_TAG: return take(8), true;
    case OBJECT_TAG:
      if (lacks_body(p)) return take(8), true;
      return (HEADER(p) == OBJECT_TAG || HEADER(p) & PACKED_BITS) && (take(20), take_body(mold, BODY(head), p));
    // A collection has to see a frame. See idle.h.
    case FUNCTION_TAG: return BODY(p)->slots.word > ALL_IDLE && (take(24), take_body(mold, BODY(head), p));
    case ARRAY_TAG: return take(32), take_elements(mold, p) && take_body(mold, (Body*)(head + 16), p);
    default: return false;
    }
  }
  // Or null, if it has to stay.
  [[gnu::noinline]] const CrateMold* mold_for(P p, const Page& page) {
    CrateMold mold {};
    if (!take_head(mold, p, page)) return nullptr;
    auto count_values = [&](P, u64 count) { mold.values += count; };
    each_part_of_cell(p, mold, count_values, count_values, count_values, [&](P, u64 count) { mold.bytes += count; });
    // A stub has to fit.
    mold.bytes += !mold.bytes && !mold.values, mold.may_sleep = can_sleep(p);
    u64 hash = 0;
    for (u32 at = 0; at < sizeof mold; at += 8) hash = (std::rotl(hash, 23) ^ UNTYPED(u64, (P)&mold + at)) * 0x9e3779b97f4a7c15;
    for (u32 n = hash >> 40, end = n + 64; n < end; n++) {
      u16& known = attic.tables->known_molds[n % (2 * MAX_CRATE_MOLDS)];
      if (!known) {
        if (attic.mold_count == MAX_CRATE_MOLDS) break;
        attic.tables->molds[attic.mold_count] = mold, known = ++attic.mold_count;
      }
      if (CrateMold* found = attic.tables->molds + known - 1; !memcmp(found, &mold, sizeof mold)) return found;
    }
    return nullptr;
  }
  // Returns whether it can be stowed, and sets aside the room.
  B reserve_crate(P p, const Page& page) {
    first_mark = first_mark ?: P_R(p) / GRANULE;
    if (is_pinned(P_R(p))) return false;
    if (P_R(p) / GRANULE - first_mark >= most_marks || cells == most_cells || most_bytes > end_of_positions - SEGMENT || most_links > MAX_LINKS - SEGMENT) return attic.left_out++, false;
    B sleeps = is_asleep(p), had_tickets = sleeps && has_tickets(p);
    if (sleeps) end_sleep(p);
    const CrateMold* mold = mold_for(p, page);
    B fits = mold;
    // A frame may have other words than values.
    auto reserve = [&](V v) __attribute__((always_inline)) {
      if (V_is_number(v)) most_bytes += 8;
      else if (v > HOLE) fits &= (v >= IMAGE && v < UPPER && v % 4 == 0) || (had_tickets && is_ticket(v)), most_bytes += 3, most_links++;
    };
    if (mold) {
      each_part_of_cell(p, *mold,
        [&](P at, u64 count) { for (; count--; at += 8) reserve(UNTYPED(V, at)); },
        [&](P at, u64 count) { for (; count--; at += 4) reserve(UNTYPED(u32, at)); },
        [&](P, u64 count) { most_bytes += 4 * count; },
        [](P, u64) {});
      molds[cells] = mold - attic.tables->molds, cells += fits, strings += TAG(p) == STRING_TAG, most_links++, most_bytes += 2 + mold->bytes + (mold->values + 1) / 2;
    }
    if (sleeps) put_to_sleep(p, had_tickets);
    return fits;
  }
  // Whatever stays needs the cells that it leads to, unless it sleeps.
  void warm_what_stays(void) {
    Marker warming { m.low, m.size, FULLY };
    warming.stops_at_sleepers = true;
    auto cold_bits = [&](u64 at) { return live_bits[at] & ~m.warm_bits[at]; };
    each_cell_with_bit(has_cells_to_stow, cold_bits, [&](P p) {
      if (reserve_crate(p, *PAGE_OF(p))) return;
      put_bit(m.warm_bits, P_R(p), true);
      // The owner of a view is pinned.
      if (has_objects(*PAGE_OF(p))) *warming.top++ = P_R(p);
    });
    for (u64 at = past_gap(m.low / PAGE) * WORDS_OF_PAGE; at < page_top * WORDS_OF_PAGE; at++) reserved_bits[at] = cold_bits(at);
    SetForScope marks(live_bits, m.warm_bits);
    warming.drain();
  }

  u32 link_for(V v) {
    u32& known = entry_of(known_links, v);
    if (!known || attic.tables->links[known - 1].word != v) known = attic.add_link(v) + 1;
    return known - 1;
  }
  static u32 size_of(u32 n) { return (std::bit_width(n) + 7) / 8; }
  // These return its form, and may write eight bytes.
  static u32 write_word(u8* at, u32 word) { return word >= -(u32)UINT8_MAX ? *at = -word, +NEGATIVE_FORM : ZERO_FORM + size_of(UNTYPED(u32, at) = word); }
  ALWAYS_INLINE u32 write_value(u8* at, V v) {
    if (v <= HOLE) return v;
    if (V_is_number(v)) {
      i64 n = V_i64(v);
      if (i64_V(n) != v || n < -UINT8_MAX || n > UINT32_MAX) return UNTYPED(V, at) = v, DOUBLE_FORM;
      return UNTYPED(u32, at) = std::abs(n), n < 0 ? +NEGATIVE_FORM : ZERO_FORM + size_of(n);
    }
    if (is_cold(v)) return UNTYPED(u32, at) = end_of_positions + v / GRANULE - first_mark, CRATE_FORM;
    if (is_ticket(v)) return UNTYPED(u32, at) = position_of_ticket(v), CRATE_FORM;
    return SHORT_LINK_FORM + size_of((UNTYPED(u32, at) = link_for(v)) >> 8);
  }
  // The cell is left with its ticket.
  void stow(P p, const CrateMold& mold) {
    if (is_asleep(p)) end_sleep(p);
    u32 position = attic.size;
    UNTYPED(u16, attic.tables->crates + position) = (&mold - attic.tables->molds) << 1 | IS_CRATE;
    CrateReader crate(position);
    u32 last_form = *crate.bytes = 0;
    auto note_form = [&](u32 form) __attribute__((always_inline)) {
      crate.forms[crate.n / 2] = (form << 4 | std::exchange(last_form, form)) >> 4 * (~crate.n % 2), crate.at += size_of_form(form), crate.n++;
    };
    auto write = [&](V v) __attribute__((always_inline)) { note_form(write_value(crate.at, v)); };
    each_part_of_cell(p, mold,
      [&](P at, u64 count) { for (; count--; at += 8) write(UNTYPED(V, at)); },
      [&](P at, u64 count) { for (; count--; at += 4) write(UNTYPED(u32, at)); },
      [&](P at, u64 count) { for (; count--; at += 4) note_form(write_word(crate.at, UNTYPED(u32, at))); },
      [&](P at, u64 count) { if (count) memcpy(std::exchange(crate.bytes, crate.bytes + count), at, count); });
    if (mold.has_prototype) test_and_set(attic.tables->prototype_links, CrateReader(position).number());
    u32 size = crate.at - crate.start;
    if (TAG(p) == STRING_TAG) {
      u32& known = entry_of(known_strings, str_hash(p));
      if (known && !memcmp(attic.tables->crates + known - 1, crate.start, size)) position = known - 1, size = 0;
      known = position + 1;
    }
    auto drop = [](Address cell) { put_bit(live_bits, cell, false), attic.counts.stowed_bytes += size_of_cell(cell); };
    if (mold.bin_of_slots) drop(body_of(p)->slots);
    if (mold.bin_of_elements) drop(P_R(DATA(p)));
    drop(P_R(p)), attic.size += size, attic.cell_bytes += size ? mold.size() : 0, attic.live_crates++, attic.counts.stowed++, attic.counts.crate_bytes += size;
    *(FreeCell*)p = { 0, ticket_for(position) };
  }
  static u32 ticket_in(V stowed) { return ((FreeCell*)stowed)->next.word; }
  void hand_out_tickets(P o) {
    each_value_of_sleeper(o, [&](V v, P at) { if (is_cold(v)) UNTYPED(u32, at) = ticket_in(v), LEN(o) = decoy_for(true); });
  }

public:
  Stower(Marker& m) : m(m) {}
  static void loosen_pages(void) {
    Mover::each_page([](u64, Page& page) {
      page.is_loose = page.size ? !is_span(page) : state.pages[page.head].bin == OF_VALUES && state.pages[page.head].count <= MAX_PAGES;
    });
  }
  // Once the roots are marked.
  static void mark_beyond_sleepers(Marker& m) {
    u64 first = past_gap(m.low / PAGE) * WORDS_OF_PAGE;
    m.finish(), m.warm_bits = m.new_bits(), memcpy(m.warm_bits + first, live_bits + first, 8 * (page_top * WORDS_OF_PAGE - first));
    m.stops_at_sleepers = false;
    for (u32 o : std::exchange(m.sleepers, {})) if (*m.top++ = o; m.top == mark_stack + Marker::ROUND) m.drain();
  }
  void run(void) {
    Mover::prepare(m), forward_targets(m, [&](Address p) { return m.pin(p), p; });
    attic.left_out = 0, warm_what_stays();
    known_links = new_table(1024 + (cells ? attic.link_count + cells / 4 : 0)), known_strings = new_table(1 + strings);
    for (u32 n = attic.link_count; cells && n; n--) entry_of(known_links, attic.tables->links[n - 1].word) = n;
    u32 first = attic.size;
    each_cell_with_bit(has_cells_to_stow, [&](u64 at) { return reserved_bits[at]; }, [&](P p) {
      if (u32 mold = *molds++; !has_bit(m.warm_bits, P_R(p))) stow(p, attic.tables->molds[mold]);
    });
    redirect_crates(first, [&](u32 n) { return n < end_of_positions ? n : position_of_ticket(ticket_in(P_V(cell_of_mark(n - end_of_positions + first_mark)))); });
    for (R& link : attic.links()) if (is_cold(link.word)) link.word = ticket_in(link.word);
    m.sleepers.removeAllMatching([](u32 o) { return !has_bit(live_bits, o); });
    for (u32& o : m.sleepers) __builtin_prefetch(R_P(*std::min(&o + 12, &m.sleepers.last())), 1), hand_out_tickets(R_P(o));
    attic.has_young_links = attic.lacks_samples = true, attic.stowed_at = collections, attic.counts.rounds++, age_woken_objects();
    Mover::each_page([](u64, Page& page) { page.is_loose = false; });
    m.reason &= ~(MOVING | STOWING);
  }
};

// A cell that comes back has been there before, so it brings no collection any nearer. Nor a rest, if hibernation.h takes care of its gap.
static void note_fetched_pages(u64 count) {
  if (until_collection += count * PAGE; program.hibernates) pages_at_rest += count, pages_since_rest -= count;
}
static void raise_usual_live(i64 bytes);
static void note_fetched_bytes(i64 bytes) {
  for (i64* size : { &last_live, &last_old, &live_after_move, &attic.least_live }) *size += bytes;
  if (raise_usual_live(bytes); full_at >= 0 && full_at < INT64_MAX / 2) full_at += bytes;
}

// When

NO_ROOT struct {
  // The milliseconds that putting to sleep and stowing have taken, beyond the collections that would have come anyway.
  f64 time_for_sleep, time_for_stowing;
  // The least that has been old since objects were put to sleep.
  i64 least_old;
  // The sleeps that were not followed by a wake up to the last round, and by how many bytes each of its own fell short of USUAL_GAIN.
  i64 sleepers, shortfall;
  // When it has first seen that the program takes keys, and when objects were first put to sleep.
  MonotonicTime first_keys, first_sleep;
} stowing;
constexpr i64 USUAL_GAIN = 64;
INLINE i64 saved_by_attic(void) { return attic.counts.stowed_bytes - attic.counts.crate_bytes; }
static B is_fit_for_attic(i64 least_bytes) {
  if (marked_inside() < least_bytes && !attic.tables) return false;
  return can_have_attic() && state.used_pages < (256 << 20) / PAGE;
}
// Both stowing and fetching have the cells and their crates at once, and fetching cannot be refused. So the attic is only for a process that is far from its limit.
static B has_memory_for_attic(void) {
  i64 bytes = 3 * (marked_inside() + attic.cell_bytes);
  auto level = Natives::Memory::measure(bytes);
  return !level.reserve || level.room() > bytes + level.reserve;
}
// As the limit comes nearer, the attic is emptied while that still fits.
static B is_last_chance_for_attic(void) {
  i64 room = known_level.room(), bytes = attic.cell_bytes;
  return bytes && known_level.reserve && !STRESSING && room > bytes + bytes / 4 && room < 2 * bytes + known_level.reserve;
}
// A program that takes keys is there to stay.
static B suits_attic(void) { return typed_at && is_fit_for_attic(8 << 20); }
// A program that has answered keys for a while need not save up either. It may have loaded much and do little, and its first rest can only stow what sleeps by then.
static B has_begun_session(void) {
  if (!stowing.first_keys) stowing.first_keys = typed_at;
  return typed_at > stowing.first_keys + 100_ms;
}
// Each of the two gets a small share of the thread's time, along with what it takes to undo it. A rest has been paid for in its own way.
static B is_sleep_worthwhile(B is_at_rest) {
  i64 old = marked_inside() - young_bytes, growth = old - (stowing.least_old = i64_min(stowing.least_old, old));
  if (growth < (256 << 10) + old / (is_at_rest ? 16 : 8) || attic.size > MAX_ATTIC * 7 / 16) return false;
  f64 cost = stowing.time_for_sleep + attic.counts.wakes * 40e-6;
  return 250 * (cost + !(is_at_rest || has_begun_session()) * growth * 0.15e-6) < thread_time();
}
static B is_stowing_worthwhile(B is_at_rest) {
  // What a key needs has to be awake.
  if (typed_at && typed_at < stowing.first_sleep) return false;
  // Many of the sleepers may have died.
  i64 gain = i64_min((USUAL_GAIN - stowing.shortfall) * i64(attic.counts.sleeps - attic.counts.wakes - stowing.sleepers), marked_inside() / 3);
  if (gain < (is_at_rest ? (256 << 10) + marked_inside() / 64 : (1 << 20) + marked_inside() / 32)) return false;
  // It takes the place of the next full collection.
  if (!is_at_rest && old_bytes() < full_at - (full_at - last_live) / 4) return false;
  return 150 * (stowing.time_for_stowing + attic.counts.fetched * 80e-6 + !is_at_rest * gain * 2e-6) < thread_time() && has_memory_for_attic();
}
// These three are for a pause between jobs.
static void collect_for_attic(void) {
  B was_overdue = is_move_overdue;
  collect(FULLY | MOVING | STOWING), is_move_overdue = was_overdue, is_attic_due = false;
}
static void sleep_in_pause(void) {
  stowing.least_old = marked_inside() - young_bytes;
  if (!open_attic()) return;
  f64 start = thread_time(), took = (put_all_to_sleep(), thread_time() - start);
  attic.counts.milliseconds += took, stowing.time_for_sleep += took;
  if (!stowing.first_sleep) stowing.first_sleep = MonotonicTime::now();
}
static void stow_in_pause(void) {
  f64 start = thread_time();
  i64 saved_before = saved_by_attic(), sleepers = attic.counts.sleeps - attic.counts.wakes - stowing.sleepers;
  collect_for_attic();
  stowing.sleepers += sleepers, stowing.shortfall = USUAL_GAIN - std::clamp<i64>((saved_by_attic() - saved_before) / i64_max(sleepers, 1), USUAL_GAIN / 4, USUAL_GAIN);
  f64 took = thread_time() - start;
  attic.counts.milliseconds += took, stowing.time_for_stowing += took * 2 / 3 + attic.live_crates * 25e-6;
}
static B hibernate_in_pause(void);
// Returns whether it has done enough for one pause.
OUTLINE B tend_attic(B is_at_rest, B is_provoked) {
  if (is_provoked || program.hibernates ? !can_have_attic() : !suits_attic()) return false;
  if (program.hibernates && !is_provoked) return hibernate_in_pause();
  while (program.hibernates && attic.tables && stress.below(2)) empty_some_of_attic(stress.below(256));
  if (is_provoked && stress.below(2)) sleep_in_pause(), stress.moving_credit -= 512 * state.used_pages;
  B stows = attic.tables && (is_provoked ? stress.below(2) : is_stowing_worthwhile(is_at_rest));
  if (STRESSING) std::swap(stress.credit, stress.moving_credit);
  if (stows) stow_in_pause();
  if (STRESSING) std::swap(stress.credit, stress.moving_credit);
  if (!is_provoked && can_have_attic() && is_sleep_worthwhile(is_at_rest)) sleep_in_pause();
  return stows;
}
