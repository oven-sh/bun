// clang-format off
// For --with squeezing, which trades a little time for a lower peak.
//
// Of all rounds of allocation, only the few that end above the peak add to it. So a program at a terminal ends those sooner, where the heap has been before.
// Once that comes in huge pages, this includes the rest of the last one, which is resident anyway.
// This can also raise the peak: what lives for about a round may get old, and short rounds may add to the haste.

NO_ROOT struct Squeeze {
  // In pages.
  i64 peak;
  // The bytes by which this round is shorter than usual.
  i64 cut;
  // In milliseconds of the thread. The aim is 4% of its time for the additional collections, and a heap that needs more just has a higher peak.
  // That is no bound, since only their pauses count, and not what they cost later.
  f64 paid_at;

  // Takes the usual allowance, and what that is in a heap that does not grow. Then, of the last round: by how many bytes the marks have grown,
  // how many went to new pages and to holes, and the time of its collection if that was young.
  [[gnu::noinline]] i64 fit(i64 usual, i64 steady, i64 growth, i64 fresh, i64 holes, Seconds time) {
    B is_huge = page_top > small_pages.to;
    peak = i64_max(peak, state.used_pages + dirty_pages + is_huge * (-page_top % PER_HUGE_PAGE));
    if (i64 last = std::exchange(cut, 0)) paid_at = std::max(paid_at, thread_time() - 2000) + 25 * time.milliseconds() * last / (last + fresh + holes);
    // If survivors are strewn over many pages, fewer new ones make those denser, and then everything takes much longer.
    if (holes > 2 * steady << has_leisure) return usual;
    i64 room = (peak - state.used_pages) * PAGE - (128 << 10);
    // A heap that grows fast gets there in any case.
    i64 least = std::max({ steady * (is_huge ? 3 : 10) / 16, steady - (3 << 20), growth });
    if (room < least) room = is_huge ? room + roundUpToMultipleOf<HUGE_PAGE>(least - room) : least;
    if (room >= usual || thread_time() < paid_at) return usual;
    return cut = usual - room, room;
  }
} squeeze;
