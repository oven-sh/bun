// clang-format off
// Bytes that move into a new cell, from a place that nothing will read again: the result of a native, a body, the text stack, storage that has been outgrown.
//
// Such a move does not make the process grow. For each page that it has to bring in, the system gets back one that it has read.
// Where the cell's pages are there already, nothing goes back. That would not lower the peak, and whatever fills the old place next would pay a fault for every page.

// Of a large cell that is new, or the latest block outside.
INLINE B was_absent(P at) { return is_outside(at) ? outside->is_run_clean : (u64)at - HEAP < heap_end() - HEAP && !PAGE_OF(at)->size && PAGE_OF(at)->head != (u64)at / PAGE && WAS_CLEAN(*PAGE_OF(at)); }
// "copy" takes a range of the bytes, and returns the last one that it has written. "all" also counts those that are about to move in other calls.
// Each step ends with a huge page of the old place. If that has none, "to" lets it end with one of the cell, so that only one is ever ahead.
static void hand_over_by(P from, u64 bytes, u64 all, auto copy, P to = 0) {
  B is_own = (u64)from >= first_own_page * PAGE && !is_prebuilding;
  if (!is_own || (all <= tolerated_pages() * PAGE && !STRESSING)) return (void)copy(0, bytes);
  SetForScope keeps(errno, +errno);
  for (u64 at = 0, end, page = getpagesize(); at < bytes; at = end) {
    end = std::min(bytes, at + HUGE_PAGE - (u64)((to ?: from) + at) % HUGE_PAGE);
    u64 first = std::max((u64)from + page - 1, (u64)from + at) & -page, last = ((u64)from + end) & -page;
    if (was_absent(copy(at, end)) && first < last) release_pages((P)first, last - first);
    // It shows whatever does read them again.
    else if (STRESSING) memset(from + at, 0, end - at);
  }
}
OUTLINE void hand_over_long(P to, P from, u64 bytes, u64 all) {
  hand_over_by(from, bytes, all, [&](u64 at, u64 end) { return memcpy(to + at, from + at, end - at), to + end - 1; });
}
INLINE void hand_over(P to, P from, u64 bytes, u64 all = 0) { LIKELY(bytes <= MAX_SMALL) ? copy_bytes(to, from, bytes) : hand_over_long(to, from, bytes, all ?: bytes); }
// A zeroed cell mostly has small pages. With a fault for each, the loop would fall far behind the threads that are reading other files.
// So after a step with many faults, one call brings in the pages that the next is about to write, and no others.
RARE void hand_over_file(P to, P from, u64 bytes, u64 all) {
  i64 faults_before = INT64_MAX;
  hand_over_by(from, bytes, all ?: bytes, [&](u64 at, u64 end) {
    if (rusage usage; end - at == HUGE_PAGE && !getrusage(RUSAGE_THREAD, &usage) && usage.ru_minflt - std::exchange(faults_before, usage.ru_minflt) > 16)
      advise_pages((u64)to + at, (u64)to + end, POPULATE_WRITE);
    return memcpy(to + at, from + at, end - at), to + end - 1;
  });
}
