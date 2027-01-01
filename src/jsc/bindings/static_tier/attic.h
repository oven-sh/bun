// clang-format off
// The attic has the cells that only sleepers lead to, in about a quarter of their size. stowing.h puts them there, and waking a sleeper fetches its own.
//
// Each is a "crate": the number of its mold, the bytes that are no values, half a byte with the form of each value, and what those forms need.
// A value that is neither a number nor in the attic is in the list of "links", so nothing else has to read a crate to find or change an address.
// Fetching a crate leaves a stub with the number of a link to the new cell, and zeros. After the next collection that reads the crates, nothing refers to that.

// What many cells have in common: all in front of their values.
struct CrateMold {
  // The address of storage is left out, and so is a prototype on the heap, which is the first value. One into the cell itself is an offset.
  u32 head[8];
  u16 values, bytes;
  // Those of storage are 0 if there is none. Large storage has the number of its pages instead.
  u8 bin, bin_of_slots, bin_of_elements;
  u8 head_words : 4, has_slots_inside : 1, has_prototype : 1, may_sleep : 1, has_large_storage : 1;

  // In the heap, with its storage.
  u64 size(void) const {
    u64 elements = has_large_storage ? bin_of_elements * PAGE : bin_of_elements ? cell_size(bin_of_elements) : 0;
    return cell_size(bin) + (bin_of_slots ? cell_size(bin_of_slots) : 0) + elements;
  }
};
static_assert(std::has_unique_object_representations_v<CrateMold>);
// The values up to HOLE are their own forms.
enum ValueForm { ZERO_FORM = HOLE + 1, ONE_BYTE_FORM, FOUR_BYTES_FORM = ONE_BYTE_FORM + 3, NEGATIVE_FORM, DOUBLE_FORM, SHORT_LINK_FORM, LINK_FORM = SHORT_LINK_FORM + 2, CRATE_FORM };
static_assert(CRATE_FORM == 15);
INLINE u32 size_of_form(u64 form) { return 0x3321814321000000ul >> 4 * form & 15; }
// The low bits of the first byte.
enum { IS_CRATE = 1, IS_STUB = 2 };
constexpr u32 STUB_SIZE = 3, MAX_LINKS = 1 << (8 * STUB_SIZE - 2), MAX_CRATE_MOLDS = 1 << 14, MAX_WOKEN = 1 << 15, MAX_WATCHED = 1 << 18, SORTS = 1 << 13, MAX_SAMPLES = 1 << 12, SAMPLED_BYTES = 1 << 16;
INLINE u32 three_bytes(const u8* at) { return UNTYPED(u32, at) & 0xffffff; }
INLINE void put_three_bytes(u8* at, u32 n) { memcpy(at, &n, 3); }

NO_ROOT struct Attic {
  struct Tables {
    // A value is read and written as eight bytes.
    u8 crates[MAX_ATTIC + SEGMENT];
    // A free one is 0. One whose cell has been stowed since has a ticket.
    R links[MAX_LINKS];
    // A bit for each of them that has the prototype of a crate. That is never moved or stowed, like any other prototype.
    u64 prototype_links[MAX_LINKS / 64];
    CrateMold molds[MAX_CRATE_MOLDS];
    // Objects that have been woken, and are not put to sleep again for a while. Any may have died since.
    struct Woken { u32 object, rounds_left; } woken[MAX_WATCHED];
    // A sleeper for each SAMPLED_BYTES of the crates and their links, by which a collection that does not read those can tell how much has died.
    u32 samples[MAX_SAMPLES];
    // For each word of the marks, a hash of those that "put_all_to_sleep" has last looked at.
    u8 tried[1 << 18];
    // Of the molds, the numbers plus 1, by their hashes.
    u16 known_molds[2 * MAX_CRATE_MOLDS];
    // A bit for each page in which "empty_some_of_attic" has left no sleeper.
    u64 searched[LOWER_PAGES / 64];
    // During a watch, for each sort of object: how many more have been woken than not.
    i32 votes[SORTS];
  }* tables;
  // Of the bytes of crates, of the links and of the molds. And no link in front of the fourth is free.
  u32 size, link_count, mold_count, first_free_link;
  // As the last collection that has read them has left them: the crates, and their bytes.
  u32 live_crates, live_size;
  // What it would take of the heap to fetch them all.
  i64 cell_bytes;
  // Since they were read: the bytes that other full collections have gone through, and those of the samples that have died or woken.
  u64 credit, lost;
  // The least that a full collection has left since then, and how many of the next ones have to read them.
  i64 least_live, readings_owed;
  // The number of the last collection that has stowed, and the cells that it has had no room for.
  u64 stowed_at, left_out;
  u32 woken_count, sample_count;
  i64 unsampled;
  B has_young_links, lacks_samples;
  // Whether hibernation.h wants to know what is woken.
  B is_watched;
  // During a collection that reads them: a bit for every STUB_SIZE bytes of the crates, and one for each link.
  u64 *crate_marks, *link_marks;
  struct { u64 rounds, sleeps, wakes, stowed, stowed_bytes, crate_bytes, fetched, readings; f64 milliseconds; } counts;

  std::span<R> links(void) { return { tables ? tables->links : nullptr, link_count }; }
  std::span<u32> samples(void) { return { tables ? tables->samples : nullptr, sample_count }; }
  // It shrinks as cells are fetched, since their crates leave gaps and links.
  i64 savings(void) { return cell_bytes - size - link_count * sizeof(R) - mold_count * sizeof(CrateMold); }
  u32 add_link(V v) {
    while (first_free_link < link_count && tables->links[first_free_link].word) first_free_link++;
    link_count += first_free_link == link_count;
    return tables->links[first_free_link] = v, first_free_link++;
  }
  // What a value stands for by now.
  ALWAYS_INLINE V follow_stub(V v) {
    for (u8* at; is_ticket(v) && !(*(at = tables->crates + position_of_ticket(v)) & IS_CRATE);) v = tables->links[three_bytes(at) >> 2];
    return v;
  }
} attic;

// Goes through the values of a crate.
struct CrateReader {
  u8* start;
  const CrateMold& mold = attic.tables->molds[UNTYPED(u16, start) >> 1];
  u8 *bytes = start + 2, *forms = bytes + mold.bytes, *at = forms + (mold.values + 1) / 2;
  u32 n = 0, count = mold.values;
  CrateReader(u32 position) : start(attic.tables->crates + position) {}
  B has_more(void) { return n < count; }
  u32 form(void) { return forms[n / 2] >> 4 * (n % 2) & 15; }
  u32 number(void) { return UNTYPED(u32, at) & ((1ul << 8 * size_of_form(form())) - 1); }
  void skip(void) { at += size_of_form(form()), n++; }
  u32 word(void) { return form() == NEGATIVE_FORM ? -number() : number(); }
  ALWAYS_INLINE V value(void) {
    u32 f = form();
    if (f <= HOLE) return f;
    // Whether that is a stub is found out later, when it no longer has to be waited for.
    if (f == CRATE_FORM) return __builtin_prefetch(attic.tables->crates + number(), 1), ticket_for(number());
    if (f >= SHORT_LINK_FORM) return attic.tables->links[number()];
    return f == DOUBLE_FORM ? UNTYPED(V, at) : i64_V(f == NEGATIVE_FORM ? -(i64)number() : number());
  }
};

// Takes a cell that is awake, and has its head and its storage. Each of the four gets an address and a count.
INLINE void each_part_of_cell(P p, const CrateMold& mold, auto wholes, auto halves, auto words, auto bytes) {
  u32 tag = TAG(p);
  auto rest = [&](u32 offset) __attribute__((always_inline)) { bytes(p + offset, cell_size(mold.bin) - offset); };
  if (tag == STRING_TAG) return bytes(DATA(p), LEN(p) << IS_WIDE(p));
  if (tag == CELL_TAG) return wholes(p + 8, LEN(p)), rest(8 + 8 * LEN(p));
  Body* b = (Body*)(p + (tag == ARRAY_TAG ? 16 : 4));
  if (mold.has_prototype) halves((P)&b->proto, 1);
  if (!lacks_body(p) && b->room) wholes(R_P(b->slots), SHAPE(b)->count);
  if (tag == ARRAY_TAG) {
    wholes(DATA(p), LEN(p));
    if (b->proto != REALM->array) bytes((P)&PRINTS(p), sizeof PRINTS(p));
  } else if (tag == FUNCTION_TAG) {
    wholes(p + 24, INFO(p)->captures);
    if (!mold.has_slots_inside) rest(24 + 8 * INFO(p)->captures);
  } else if (HEADER(p) & PACKED_BITS) {
    const Declaration& d = declaration_for(p);
    u32 head = 4 * mold.head_words, end = d.start + 8 * d.values + 4 * d.halves;
    // Most numbers are small.
    words(p + head, (d.start - head + 3) / 4), wholes(p + d.start, d.values), halves(p + d.start + 8 * d.values, d.halves), words(p + end, (d.size - end + 3) / 4);
  }
}

INLINE P cell_of_mark(u64 n) { return R_P(start_of_cell((n + 1) * GRANULE - 1)); }
// Visits the small cells of some pages that have a bit in what "bits" returns for a word of the marks. It asks for those some cells ahead.
INLINE void each_cell_with_bit(auto takes_page, auto bits, auto visit) {
  constexpr u64 AHEAD = 8;
  u32 *cells = (u32*)Scratch::calloc((PAGE / GRANULE + 4 * AHEAD) * sizeof(u32)), count = 0, low = first_own(), size = page_top * PAGE - low;
  for (u64 n = past_gap(low / PAGE), end = page_top; n < end || count; n = past_gap(n + 1)) {
    if (n < end && page_state[n] == USED && takes_page(state.pages[n]))
      for (u64 at = 0, step = state.pages[n].size, inverse = UINT32_MAX / (u32)step + 1; at < WORDS_OF_PAGE; at++)
        for (u64 left = bits(n * WORDS_OF_PAGE + at); left; left &= left - 1)
          cells[count++] = n * PAGE + (((64 * at + __builtin_ctzl(left) + 1) * GRANULE - 1) * inverse >> 32) * step;
    u32* next = cells;
    for (; count > (n < end ? 2 * AHEAD : 0); count--, next++) {
      __builtin_prefetch(R_P(next[2 * AHEAD]), 1), __builtin_prefetch(R_P(next[2 * AHEAD]) + 56, 1);
      P soon = R_P(next[count > AHEAD ? AHEAD : 0]);
      u32 storage = TAG(soon) == OBJECT_TAG ? BODY(soon)->slots.word : ((Sequence*)soon)->data_word;
      __builtin_prefetch(R_P(storage - low < size ? storage : *next)), visit(R_P(*next));
    }
    if (next != cells) memmove(cells, next, 2 * AHEAD * sizeof(u32));
  }
}

// Fetching

static void note_fetched_pages(u64 count), note_fetched_bytes(i64 bytes);
// Any code may wake an object, even what has just looked at a run. So this leaves the runs alone, and never collects. The cell is old from the start.
static P take_old_cell(u32 bin) {
  NO_ROOT struct { u32 page, offset; } cursors[ALL_BINS];
  NO_ROOT u64 valid_at;
  if (std::exchange(valid_at, collections) != collections) memset(cursors, 0, sizeof cursors);
  for (auto& [n, offset] = cursors[bin];; partial[bin] = state.pages[n].next) {
    if (!partial[bin]) note_fetched_pages(1), partial[bin] = new_page(bin) - state.pages;
    if (n != partial[bin]) n = partial[bin], offset = 0;
    for (Page& page = state.pages[n]; offset < page.carved;) {
      Address cell = n * PAGE + std::exchange(offset, offset + page.size);
      if (has_bit(live_bits, cell)) continue;
      for (u64* bits : { live_bits, older_bits, ripe_bits }) put_bit(bits, cell, true);
      // The second makes the next sweep count its cells.
      page.used = std::min<u32>(page.used + 1, page.carved / page.size), page.has_young = true, page_contents[n] = UNSEARCHED;
      if (attic.has_young_links) note_stores(R_P(cell), page.size);
      return marked_bytes += page.size, R_P(cell);
    }
  }
}
static P take_old_pages(u64 count) {
  note_fetched_pages(count);
  P p = take_pages(count * PAGE, true);
  for (u64* bits : { live_bits, older_bits, ripe_bits }) put_bit(bits, P_R(p), true);
  return PAGE_OF(p)->bin = OF_VALUES, marked_bytes += count * PAGE, note_stores(p, count * PAGE), p;
}
class Fetcher {
  // The mark stack has the cells that cannot sleep and still have tickets, and the tables that lack their index, each with its mold.
  struct Unfinished { R cell; u32 mold; }* top = (Unfinished*)mark_stack;
  // Once so many cells have been fetched in all, it leaves asleep what it can.
  u64 lazy_from;
  i64 marked_before = marked_bytes;
  InHeap in_heap;
  SetForScope<B> keeps_runs { is_flattening, true };

  static P cell_for(const CrateMold& mold) {
    P p = take_old_cell(mold.bin);
    memcpy(p, mold.head, 4 * mold.head_words);
    Body* b = (Body*)(p + (TAG(p) == ARRAY_TAG ? 16 : 4));
    if (mold.bin_of_slots) b->slots = P_R(take_old_cell(mold.bin_of_slots));
    else if (mold.has_slots_inside) b->slots = P_R(p + b->slots.word);
    if (mold.bin_of_elements) point_data(p, mold.has_large_storage ? take_old_pages(mold.bin_of_elements) : take_old_cell(mold.bin_of_elements));
    else if (TAG(p) == ARRAY_TAG || TAG(p) == STRING_TAG) point_data(p, p + ((Sequence*)p)->data_word);
    return p;
  }
  static void forget_search(u64 page) { if (program.hibernates && page < LOWER_PAGES) attic.tables->searched[page / 64] &= ~(1ul << page % 64); }
  [[gnu::noinline]] V fetch(V ticket) {
    CrateReader crate(position_of_ticket(ticket));
    P p = cell_for(crate.mold);
    B has_tickets = false;
    auto next = [&] __attribute__((always_inline)) {
      V v = crate.value();
      return has_tickets |= is_ticket(v), crate.skip(), v;
    };
    each_part_of_cell(p, crate.mold,
      [&](P at, u64 count) { for (; count--; at += 8) UNTYPED(V, at) = next(); },
      [&](P at, u64 count) { for (; count--; at += 4) UNTYPED(u32, at) = next(); },
      [&](P at, u64 count) { for (; count--; at += 4) UNTYPED(u32, at) = crate.word(), crate.skip(); },
      [&](P at, u64 count) { if (count) memcpy(at, std::exchange(crate.bytes, crate.bytes + count), count); });
    memset(crate.start, 0, crate.at - crate.start), put_three_bytes(crate.start, attic.add_link(P_V(p)) << 2 | IS_STUB);
    catch_up_on_revocation(p), attic.counts.fetched++, attic.cell_bytes -= crate.mold.size();
    if (has_tickets && crate.mold.may_sleep && attic.counts.fetched > lazy_from) put_to_sleep(p, true), forget_search(P_R(p) / PAGE);
    else if (has_tickets || (TAG(p) == ARRAY_TAG && is_hashed_table(p))) *top++ = { P_R(p), u32(&crate.mold - attic.tables->molds) };
    return P_V(p);
  }

public:
  Fetcher(u64 lazy_from) : lazy_from(lazy_from) {}
  // Of its mold, this only needs what is true of any object.
  void redeem_tickets(P p, const CrateMold& mold = {}) {
    auto redeemed = [&](P at) {
      if (attic.has_young_links) note_store(at);
      V v = attic.follow_stub(UNTYPED(u32, at));
      return is_ticket(v) ? fetch(v) : v;
    };
    each_part_of_cell(p, mold,
      [&](P at, u64 count) { for (; count--; at += 8) if (is_ticket(UNTYPED(V, at))) UNTYPED(V, at) = redeemed(at); },
      [&](P at, u64 count) { for (; count--; at += 4) if (is_ticket(UNTYPED(u32, at))) UNTYPED(u32, at) = redeemed(at); },
      [](P, u64) {}, [](P, u64) {});
  }
  ~Fetcher() {
    while (top != (Unfinished*)mark_stack) {
      auto [cell, mold] = *--top;
      redeem_tickets(R_P(cell), attic.tables->molds[mold]);
      if (TAG(R_P(cell)) == ARRAY_TAG && is_hashed_table(R_P(cell))) index_again(cell);
    }
    note_fetched_bytes(marked_bytes - marked_before);
  }
};
static void wake_and_fetch(P o, u64 lazy_from) {
  if (is_collecting || (STRESSING && !has_bit(live_bits, P_R(o)))) die("an object is woken that has to stay asleep");
  B needs_more = has_tickets(o);
  end_sleep(o), catch_up_on_revocation(o), attic.counts.wakes++;
  if (!needs_more) return;
  int error = errno;
  Fetcher(lazy_from).redeem_tickets(o), errno = error;
}
// Takes an object that is awake.
INLINE u32 sort_of(P o) { return (u64)((HEADER(o) * 0x85ebca6b + BODY(o)->shape.word) * 0x9e3779b1) * SORTS >> 32; }
OUTLINE void wake_sleeper(P o) {
  if (!is_asleep(o)) return;
  // What the answer to a key needs stays awake for good.
  if (attic.woken_count < (program.hibernates ? MAX_WATCHED * attic.is_watched : MAX_WOKEN) && !STRESSING) attic.tables->woken[attic.woken_count++] = { P_R(o), grace ? UINT32_MAX : 3 };
  wake_and_fetch(o, 0);
  if (attic.is_watched) attic.tables->votes[sort_of(o)] += 2;
}
static std::span<Attic::Tables::Woken> woken_objects(void) { return { attic.tables ? attic.tables->woken : nullptr, attic.woken_count }; }
// Those that the answer to a key has woken, which never sleep. Any may have died since. See hibernation.h.
NO_ROOT std::span<u32> objects_for_keys;
// Where it has woken most objects, it will need the new ones too.
NO_ROOT WTF::BitSet<SORTS> sorts_for_keys;
// A link may be any other word.
static void each_address_in_attic(auto visit) {
  for (R& link : attic.links()) visit(link.word);
  for (auto& woken : woken_objects()) visit(woken.object);
  std::ranges::for_each(attic.samples(), visit), std::ranges::for_each(objects_for_keys, visit);
}
// Takes any address.
static P marked_object_at(u32 p) {
  P o = p - first_own() < page_top * PAGE - first_own() ? object_around(p) : nullptr;
  return o && P_R(o) % PAGE < PAGE_OF(o)->carved && has_bit(live_bits, P_R(o)) ? o : nullptr;
}
// At the end of a collection that stows.
static void age_woken_objects(void) {
  auto all = woken_objects();
  attic.woken_count -= std::ranges::remove_if(all, [](auto& woken) { return marked_object_at(woken.object) != R_P(woken.object) || !--woken.rounds_left; }).size();
}
// Between two jobs: the old ones that can, and lead to a cell.
OUTLINE void put_all_to_sleep(void) {
  Marker m { first_own(), page_top * PAGE - first_own(), 0 };
  u64* restless = m.new_bits();
  for (auto woken : woken_objects()) if (m.is_inside(woken.object)) put_bit(restless, woken.object, true);
  for (u32 o : objects_for_keys) if (m.is_inside(o) && !attic.is_watched) put_bit(restless, o, true);
  // The runtime may count on the shape of one that it keeps.
  m.warm_bits = restless, each_stretch_of_roots(m, [](Marker& m, P from, P to) {
    m.each_word(from, to, [&](Address word, P) { if (P o = marked_object_at(word)) put_bit(m.warm_bits, P_R(o), true); });
  });
  if (HAS_WASM) put_bits_of_wasm_records(restless);
  SleepTest can_sleep;
  auto untried = [&](u64 at) {
    u64 bits = live_bits[at] & ~restless[at] & (are_ages_forgotten || STRESSING ? ~0ul : older_bits[at] & ripe_bits[at]);
    if (program.hibernates) return bits;
    u8 hash = (bits ^ bits >> 32) * 0x9e3779b97f4a7c15 >> 56;
    return std::exchange(attic.tables->tried[at % std::size(attic.tables->tried)], hash) == hash && !STRESSING ? 0 : bits;
  };
  each_cell_with_bit(has_objects, untried, [&](P o) {
    if (is_asleep(o) || !can_sleep(o)) return;
    u32 sort = sort_of(o);
    if (sorts_for_keys.get(sort) && !attic.is_watched) return;
    B leads_on = STRESSING;
    put_to_sleep(o, false), each_value_of_sleeper(o, [&](V v, P) { leads_on |= m.is_inside(v); });
    leads_on ? (void)attic.counts.sleeps++ : end_sleep(o);
    if (attic.is_watched) attic.tables->votes[sort] -= leads_on;
  });
  Scratch::release(true);
}

// Of the others that go through the heap, these know nothing of sleepers.
static B can_have_attic(void) {
  return program.sleep_rules && !upper_size && !is_connected() && !program.tours && !program.inspects && !fact_rows && !parts.observations && !lean.is_on && !FENCING && !FINDS_DANGLING;
}
static B open_attic(void) {
  if (attic.tables) return true;
  void* room = mmap(0, sizeof *attic.tables, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  if (room == MAP_FAILED) return false;
  return madvise(room, sizeof *attic.tables, MADV_NOHUGEPAGE), attic.tables = (Attic::Tables*)room;
}
static std::span<R> links_of_attic(void) { return attic.links(); }
RARE void print_attic(void) {
  auto [rounds, sleeps, wakes, stowed, bytes, crate_bytes, fetched, readings, milliseconds] = attic.counts;
  fprintf(stderr, "attic: %lu rounds, %lu sleeps, %lu wakes, %lu stowed from %lu bytes in %lu, %lu fetched, %lu readings, %u bytes, %u links, %u molds, %.0f ms\n",
    rounds, sleeps, wakes, stowed, bytes, crate_bytes, fetched, readings, attic.size, attic.link_count, attic.mold_count, milliseconds);
  if (!program.sleep_rules) return;
  // What the last collection has left, with its storage.
  std::map<std::string_view, u64> sizes;
  SleepTest can_sleep;
  each_object(first_own(), [&](P o, B is_marked) {
    if (!is_marked || !(are_ages_forgotten || is_old(P_R(o)))) return;
    u64 tag = TAG(o), size = PAGE_OF(o)->size;
    Body* b = (Body*)(o + (tag < ARRAY_TAG ? 4 : 16));
    if (is_asleep(o) ? !sleeps_packed(o) && body_of_sleeper(o).room & 1 : is_object(P_V(o)) && !lacks_body(o) && b->room & 1) size += b->slots >= HEAP ? size_of_cell(b->slots) : 0;
    if (is_list(o) && Marker::storage_of(o) >= HEAP) size += size_of_cell(Marker::storage_of(o));
    if (tag == OBJECT_TAG) sizes[is_asleep(o) ? "asleep" : can_sleep(o) ? "awake" : is_packed(o) ? "sleepless structs" : SHAPE(b)->flags & UNIQUE ? "dictionaries" : "sleepless"] += size;
    else sizes[is_list(o) ? SERIALS(o).word <= 1 ? "tables" : "arrays" : tag == FUNCTION_TAG || tag == CELL_TAG ? "closures" : tag == STRING_TAG ? "ropes" : "others"] += size;
  });
  for (auto [kind, size] : sizes) fprintf(stderr, "beside the attic, %s: %lu bytes\n", kind.data(), size);
}
RARE void empty_attic(void) {
  each_object(first_own(), [](P o, B is_marked) { if (is_marked && is_asleep(o)) wake_and_fetch(o, UINT64_MAX); });
  munmap(attic.tables, sizeof *attic.tables), attic = { .counts = attic.counts };
}
// Returns whether it was set before.
INLINE B test_and_set(u64* bits, u64 n) { return std::exchange(bits[n / 64], bits[n / 64] | 1ul << n % 64) >> n % 64 & 1; }
// Takes as long as fetching so many cells. The last call takes care of any sleeper that has moved meanwhile.
OUTLINE void empty_some_of_attic(i64 cells) {
  i64 end = attic.counts.fetched + cells;
  B has_searched = false;
  for (u64 n = first_own() / PAGE; (n = past_gap(n)) < std::min<u64>(page_top, LOWER_PAGES); n++) {
    if (page_state[n] != USED || !has_objects(state.pages[n]) || test_and_set(attic.tables->searched, n)) continue;
    each_cell(n, [&](P o, B is_marked) { if (is_marked && is_asleep(o)) wake_and_fetch(o, end); });
    if (has_searched = true; (i64)attic.counts.fetched >= (end -= 16)) return;
  }
  if (!has_searched) empty_attic();
}

// Collections

INLINE B has_attic_lost_much(void) { return UNLIKELY(attic.lost > 4 * SAMPLED_BYTES + state.used_pages * PAGE / 32); }
// Before any sleeper is read. A crate takes longer to read than a cell, and seldom dies. So unless it matters, that only gets a small share of the work.
static void choose_reading_of_crates(Marker& m) {
  B matters = m.reason & (ON_REQUEST | COMPLETELY | ON_SUSPICION) || is_pressed || ceiling_bytes || awaits_marks() || lacks_pages_for(64 << 20);
  B is_paid = STRESSING ? stress.below(2) : m.reason & TIGHTLY ? collections != attic.stowed_at + 1
    : attic.lacks_samples || attic.readings_owed || has_attic_lost_much() || attic.credit > 4096ul * attic.live_crates;
  if (!(m.reads_crates = matters || is_paid)) return (void)(attic.credit += state.used_pages * PAGE + state.outside_bytes);
  auto new_marks = [](u64 count) { return (u64*)Scratch::calloc(count / 8 + 8); };
  attic.crate_marks = new_marks(attic.size / STUB_SIZE), attic.link_marks = new_marks(attic.link_count);
  attic.credit = attic.lost = attic.live_crates = attic.live_size = attic.cell_bytes = attic.sample_count = attic.unsampled = attic.lacks_samples = 0, attic.counts.readings++;
}
// Once a full collection that does not read the crates has marked all.
OUTLINE void review_samples(Marker& m) {
  u64 lost = std::ranges::remove_if(attic.samples(), [&](u32 o) { return m.is_dead(o) || !is_asleep(R_P(o)) || !has_tickets(R_P(o)); }).size();
  attic.sample_count -= lost, attic.lost += lost * SAMPLED_BYTES;
}
// After the sweep of a full collection. No sample notices a single link that is no longer needed, and its cell may come to hold any number of others.
// So the heap only grows a little before the crates are read, and if it has grown much, they are at once.
static void review_growth_beside_attic(Marker& m, i64 live) {
  i64 growth = attic.link_count ? live - attic.least_live : 0;
  // Any of the next ones may have to, so they come no more often than they would with the cells.
  m.work += (program.hibernates ? 32ul : 64ul) * attic.live_crates;
  attic.least_live = m.reads_crates ? live : i64_min(attic.least_live, live);
  attic.readings_owed = i64_max(attic.readings_owed - m.reads_crates, growth > (256 << 10) + live / 32);
  if (!m.reads_crates && growth > (1 << 20) + live / 16) attic.lost += growth, attic.readings_owed = 8;
}
// Of a cell, and roughly of what it holds.
INLINE u64 weight_of(P p) { return size_of_cell(P_R(p)) + (TAG(p) == STRING_TAG ? EXTRA(p) & VIEW || is_rope(p) : is_indexed(p)) * (u64)LEN(p); }
// The owner of a cell may have dropped it since, so each is only a guess.
OUTLINE void mark_links(Marker& m) {
  if (m.is_young() && !attic.has_young_links) return;
  attic.has_young_links = false, m.work += 4 * attic.link_count;
  for (R link : attic.links()) {
    if (!m.is_inside(link.word) || (attic.has_young_links |= !is_old(link.word), m.cell_at(link.word) != link.word) || has_storage(*PAGE_OF(link.word))) continue;
    if (!Marker::leads_on[PAGE_OF(link.word)->bin]) m.set_loosely(link.word);
    if (m.mark_loosely(link.word); m.reason & FOR_OWNERS) m.mark_loosely(link.word);
    if (m.top >= mark_stack + Marker::ROUND) m.drain();
  }
}
static void pin_prototypes_of_crates(Marker& m) {
  for (u32 n = 0; n < attic.link_count; n += 64)
    for (u64 bits = attic.tables->prototype_links[n / 64]; bits; bits &= bits - 1) m.pin(attic.tables->links[n + __builtin_ctzl(bits)].word);
}
// Marks the crates that a sleeper leads to, and what their links have. Whatever refers to a stub gets its link, or its cell.
OUTLINE void mark_crates(Marker& m, P sleeper) {
  u8* crates = attic.tables->crates;
  auto reach = [&](u32 position) __attribute__((always_inline)) {
    if (!test_and_set(attic.crate_marks, position / STUB_SIZE)) m.crates.append(position);
  };
  each_value_of_sleeper(sleeper, [&](V v, P at) __attribute__((always_inline)) {
    if (!is_ticket(v)) return;
    UNTYPED(u32, at) = v = attic.follow_stub(v);
    is_ticket(v) ? reach(position_of_ticket(v)) : m.mark_loosely(v);
  });
  while (m.crates.size()) {
    CrateReader crate(m.crates.takeLast());
    for (; crate.has_more(); crate.skip()) {
      if (crate.form() < SHORT_LINK_FORM) continue;
      u32 n = crate.number();
      if (crate.form() == CRATE_FORM) {
        if (LIKELY(crates[n] & IS_CRATE)) { reach(n); continue; }
        put_three_bytes(crate.at, n = three_bytes(crates + n) >> 2), crate.forms[crate.n / 2] ^= (CRATE_FORM ^ LINK_FORM) << 4 * (crate.n % 2);
      }
      if (test_and_set(attic.link_marks, n)) continue;
      u32 v = attic.tables->links[n].word = attic.follow_stub(attic.tables->links[n].word);
      if (m.is_dead(v)) attic.unsampled += weight_of(R_P(v));
      is_ticket(v) ? reach(position_of_ticket(v)) : m.mark_loosely(v);
      // It may have many owners.
      if (m.reason & FOR_OWNERS) m.mark_loosely(v);
    }
    attic.live_crates++, attic.live_size += crate.at - crate.start, attic.cell_bytes += crate.mold.size(), attic.unsampled += crate.at - crate.start + sizeof(R);
  }
  for (; attic.unsampled >= SAMPLED_BYTES && attic.sample_count < MAX_SAMPLES; attic.unsampled -= SAMPLED_BYTES) attic.tables->samples[attic.sample_count++] = P_R(sleeper);
}
// Takes a function from the position of a crate to another.
static void redirect_crates(u32 from, auto moved) {
  u8* places[64];
  u64 count = 0;
  auto flush = [&] { for (u8* at : std::span(places, std::exchange(count, 0))) put_three_bytes(at, moved(three_bytes(at))); };
  while (from < attic.size) {
    CrateReader crate(from);
    for (; crate.has_more(); crate.skip()) if (places[count] = crate.at, count += crate.form() == CRATE_FORM; count == std::size(places)) flush();
    from += crate.at - crate.start;
  }
  flush();
}
// Visits the marked ones.
static void each_sleeper(auto visit) {
  each_object(first_own(), [&](P o, B is_marked) { if (is_marked && is_asleep(o)) visit(o); });
}
// Closes the gaps between the marked crates.
OUTLINE void tidy_attic(void) {
  u8* crates = attic.tables->crates;
  u32 end = std::exchange(attic.size, 0), words = end / STUB_SIZE / 64 + 1, count = 0;
  // For each word of the marks, how many the words before it have. And for each mark, the new position.
  u32 *earlier_marks = (u32*)Scratch::malloc(words * sizeof(u32)), *positions = (u32*)Scratch::malloc((attic.live_crates + 1) * sizeof(u32));
  for (u32 n = 0, sum = 0; n < words; sum += std::popcount(attic.crate_marks[n++])) earlier_marks[n] = sum;
  for (u32 at = 0, size; at < end; at += size) {
    if (!(crates[at] & IS_CRATE)) {
      size = crates[at] ? STUB_SIZE : 0, size += std::countr_zero(UNTYPED(u64, crates + at + size)) / 8;
      continue;
    }
    CrateReader crate(at);
    while (crate.has_more()) crate.skip();
    if (size = crate.at - crate.start; !(attic.crate_marks[at / STUB_SIZE / 64] >> at / STUB_SIZE % 64 & 1)) continue;
    memmove(crates + attic.size, crates + at, size), positions[count++] = attic.size, attic.size += size;
  }
  auto moved = [&](u32 position) {
    u32 mark = position / STUB_SIZE;
    return positions[earlier_marks[mark / 64] + std::popcount(attic.crate_marks[mark / 64] & ((1ul << mark % 64) - 1))];
  };
  auto redirect = [&](V v, P at) { if (is_ticket(v)) UNTYPED(u32, at) = ticket_for(moved(position_of_ticket(v))); };
  redirect_crates(0, moved);
  for (R& link : attic.links()) redirect(link.word, (P)&link);
  each_sleeper([&](P o) { if (has_tickets(o)) each_value_of_sleeper(o, redirect); });
  advise((u64)crates + attic.size, (u64)crates + end + SEGMENT, MADV_DONTNEED);
}
// Once a collection that reads the crates has marked all.
OUTLINE void sweep_attic(Marker& m) {
  std::span links = attic.links();
  attic.link_count = attic.first_free_link = 0;
  for (u32 n = 0; n < links.size(); n += 64) attic.tables->prototype_links[n / 64] &= attic.link_marks[n / 64];
  for (u32 n = 0; n < links.size(); n++) test_and_set(attic.link_marks, n) ? attic.link_count = n + 1 : links[n].word = 0;
  advise((u64)(links.data() + attic.link_count), (u64)(links.data() + links.size()), MADV_DONTNEED);
  if (attic.size - attic.live_size > (STRESSING ? stress.below(256) : (32 << 10) + attic.size / (m.reason & TIGHTLY ? 32 : 6))) tidy_attic();
}
// Under stress.
static void verify_attic(Marker& m) {
  for (R link : attic.links()) if (m.reads_crates && m.is_dead(link)) report_misuse("the attic holds a free cell", R_P(link));
}
