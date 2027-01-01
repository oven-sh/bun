// clang-format off
// A complete collection makes all of the build's heap resident, and seldom frees anything. This estimates how much it could.
//
// Only an object that has been stored in can keep anything. The program has come to that one by some way, which has left the pages on it mapped.
// So a scout that keeps to those usually finds it again, and it is alive. Then it weighs what the others lead to. Only that decision depends on it.

class Appraisal {
  Scout& scout;
  const i64 limit;

  // Of the build, the scout sees what is alive. Of the rest, it sees what the others lead to.
  B is_doubted(V p) { return scout.is_in_use(p) && has_bit(scout.seen, p) == (p >= first_own()); }
  void find_alive(void) {
    scout.low = HEAP, scout.high = first_own();
    for (auto& cells : permanent_cells) for (Address p : std::span(cells.items, cells.length)) scout.count(p);
    // The attic may only have a link because of what a dead object keeps.
    for (scout.add_roots(false); scout.object_count || scout.list_count;)
      if (!scout.object_count) scout.read(scout.lists[--scout.list_count]);
      else if (Address p = scout.objects[--scout.object_count]; scout.is_cell(p)) scout.visit(R_P(p));
  }
  // These return false if it is too much, or cannot be told.
  B weigh_added(void) {
    while (scout.object_count || scout.list_count) {
      if (scout.live > limit) return false;
      if (!scout.object_count) scout.read_some();
      else if (Address p = scout.objects[--scout.object_count]; scout.is_cell(p)) {
        if (has_objects(*PAGE_OF(p)) && is_asleep(R_P(p)) && has_tickets(R_P(p))) return false;
        scout.visit(R_P(p));
      }
    }
    return scout.live <= limit;
  }
  B weigh_doubted(void) {
    scout.live = 0, scout.low = first_own(), scout.high = scout.end;
    scout.add_cards_of_build([&](Address cell) { return !has_bit(scout.seen, cell); });
    // A value may lead to another key.
    for (i64 passes = 0, before = -1; before != scout.live; passes++) {
      if (passes == 8 || !weigh_added()) return false;
      before = scout.live;
      for (auto& tables : weak_tables_made)
        for (Address table : std::span(tables.items, tables.length)) {
          if (scout.is_absent(table)) continue;
          B is_all = is_doubted(table);
          for (u64 n = 0, length = LEN(R_P(table)); n < length; n += 2)
            if (Elements entries(R_P(table)); is_all || is_doubted(entries.key(n))) entries.each(n + 1, [&](V value) { scout.add(value); });
        }
    }
    if (HAS_WASM && (scout.live += weigh_wasm_records(scout.seen)) > limit) return false;
    // Its callback may let go of any amount.
    auto& registered = target_lists[OF_REGISTRIES].all;
    return std::ranges::none_of(std::span(registered.items, registered.length), [&](auto& target) { return is_doubted(target.object); });
  }
  // Returns how many bytes are not mapped, or 0 if that cannot be told.
  i64 note_absent_pages(u64 from, u64 to) {
    i64 bytes = 0;
    each_mapping_of_page(from, to, [&](u64 page, u64 bits) {
      if (bits & (PAGE_IS_PRESENT | PAGE_IS_SWAPPED)) return;
      // What has been stored must be weighed, even where a sandbox shows zeros. Any other page that is absent only adds doubts.
      for (u64 card = page; card < page + SMALLEST_PAGE; card += CARD) if (was_written(card)) return;
      scout.absent[page / SMALLEST_PAGE] = true, bytes += SMALLEST_PAGE;
    });
    return bytes;
  }
  // The pages of the file are shared, and can be taken back. If nearly all are mapped, as under stress, the rest is not worth the time.
  static i64 limit_for(i64 absent) { return tests_scouts() ? 1 << 30 : absent < program.heap_size / 8 ? 0 : i64_min(absent / 4, MAX_LEFTOVERS); }
  Appraisal(Scout& fresh) : scout(fresh), limit(limit_for(note_absent_pages(HEAP, HEAP + program.heap_size))) {}

public:
  // In bytes, or -1 if a complete collection may be worth its pages.
  static i64 of_leftovers(void) {
    // A handle may keep any amount in the engine.
    Scout* scout = is_connected() || is_touring ? nullptr : Scout::make();
    if (!scout) return -1;
    Appraisal it(*scout);
    B is_little = it.limit && (it.note_absent_pages(IMAGE, IMAGE + program.data_size), it.find_alive(), it.weigh_doubted());
    i64 bytes = is_little ? scout->live : -1;
    return scout->stop(), bytes;
  }
};
RARE i64 appraise_leftovers(void) {
  SetForScope keeps(errno, +errno);
  return Appraisal::of_leftovers();
}
