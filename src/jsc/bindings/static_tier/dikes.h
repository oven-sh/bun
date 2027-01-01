// clang-format off
// A huge text mostly passes through several operations, each of which leaves a copy behind: its pieces are joined, it is decoded, trimmed, replaced in, written.
// The usual pace lets those pile up, and a young collection often cannot free them, since what has had them has got old meanwhile.
//
// A dike is a full collection between two such operations. It gives back the free pages, up to a few times the size of the text, since the next copy may be made outside of the heap.
// Dikes get 0.2% of the time that passes, which includes the faults for those pages.

struct Dikes {
  // In milliseconds.
  static constexpr f64 MOST_DEBT = 100, LEAST_COST = 6, COST_OF_MEGABYTE = 0.4;
  f64 debt;
  MonotonicTime asked_at, ended_at;
  // The size of the last copy that has paid for a dike.
  u64 paid_bytes;
  // Whether the last full collection has been a dike, or has come right after one.
  B was_last;
  // One more than "full_collections" was when the last huge cell was made.
  u64 made_after;
  // The most pages that have been needed while the debt was too high, until all of that is paid. There is no point in staying below a peak that has been reached anyway.
  u64 flooded_pages;

  static B is_huge(u64 bytes) { return bytes > HUGE_TEXT + full_work / 8; }
  static B may_collect(void) { return !is_collecting && !is_prebuilding && !has_finished && !is_touring && !scout && !lean.is_on && !program.inspects && !FENCING; }
  static B is_provoked(void) { return STRESSING && stress.seed && stress.credit > 0 && may_collect() && stress.below(2); }
  f64 debt_at(MonotonicTime now) { return debt = std::max(debt - (now - std::exchange(asked_at, now)).milliseconds() / 500, 0.0); }
  // Takes the size of the copy, and how much of that has yet to be allocated.
  B pays_for(u64 bytes, u64 coming) {
    u64 pages = pages_in_use() + coming / PAGE;
    if (!is_huge(bytes) || !may_collect() || !Ebbs::may_pause()) return false;
    if (!debt_at(MonotonicTime::now())) flooded_pages = 0;
    if (pages <= flooded_pages) return false;
    // However small the heap is, more pages than those of the copy have to come back.
    f64 cost = std::max(Ebbs::cost_of_collection(), LEAST_COST) + bytes / 1e6 * COST_OF_MEGABYTE;
    if (debt + cost > MOST_DEBT) return flooded_pages = pages, false;
    return debt += cost, paid_bytes = bytes, true;
  }
};
NO_ROOT Dikes dikes;

RARE void note_huge_cell(u64 bytes) { if (Dikes::is_huge(bytes)) dikes.made_after = full_collections + 1; }
// Once a rope has been copied, its pieces are mostly dead.
RARE void owe_dike(u64 bytes) {
  if (Dikes::is_provoked() || dikes.pays_for(bytes, 0)) is_dike_due = has_dikes = true, collect_on_return(AMID_OBJECT | FULLY);
}
// Before a cell of so many bytes, if any. Whatever the last huge one was made from may be dead by now. Returns whether it has collected.
RARE B raises_dike(u64 bytes) {
  if (!Dikes::may_collect() || !(is_dike_due || Dikes::is_provoked() || (dikes.made_after > full_collections && dikes.pays_for(bytes, bytes)))) return false;
  return is_dike_due = has_dikes = true, collect(AMID_OBJECT | FULLY), true;
}
// After each collection. Takes the free pages that were resident after its sweep.
RARE void end_dike(u64 dirty_before) {
  auto now = MonotonicTime::now();
  if (was_full) dikes.was_last = is_dike_due || now < dikes.ended_at + 1_s;
  u64 most = (4 * dikes.paid_bytes + (8 << 20)) / PAGE;
  if (!was_full || !std::exchange(is_dike_due, false)) {
    // The last copies die a little later, and are too few for "purge_surplus" without the others.
    i64 count = std::min<i64>({ Ebbs::spare_pages(), (i64)most, (i64)dirty_pages });
    B is_over = now > dikes.ended_at + 0.5_s && now < dikes.ended_at + 15_s;
    if (is_over && count > (i64)((dikes.paid_bytes / 2 + HUGE_TEXT) / PAGE) && dikes.debt_at(now) < Dikes::MOST_DEBT) purge(count), dikes.debt += count * PAGE / 1e6 * Dikes::COST_OF_MEGABYTE;
    return;
  }
  all_dirty_pages() <= most ? purge_all() : purge(std::min<u64>(most, dirty_pages));
  // Much more than the copy may have died.
  i64 unpaid_bytes = i64_max(dirty_before - all_dirty_pages(), 0) * PAGE - dikes.paid_bytes;
  dikes.debt += i64_max(unpaid_bytes, 0) / 1e6 * Dikes::COST_OF_MEGABYTE, dikes.ended_at = now;
  diary.note("n_dike", 1);
}
RARE B follows_dike(void) { return dikes.was_last; }
