// clang-format off
// Some roots outlive what has made them. From a node that has left a linked queue, one would keep all that has been added since.
// Finding that out is too slow for each collection. So they are reviewed between two turns, once the heap has grown.

// See appraisal.h. For a small build, its own code would take more pages than it saves.
constexpr i64 MIN_APPRAISED = 2 << 20, MAX_LEFTOVERS = 2 << 20;
RARE i64 appraise_leftovers(void);

// The least that a full collection has left since the last review, and how many of those there have been.
NO_ROOT struct { i64 least_bytes, full_collections; } since_review;
// While appraisals put off a complete collection: the most that was alive at one, and the time of this thread at which the last is paid for.
// A dead object may come to keep more, so they are repeated. That needs no review of the sites.
NO_ROOT struct { i64 most_bytes; f64 paid_at; B is_only_due; } appraisals;
// A review makes the image resident.
INLINE i64 least_for_review(void) { return (4 << 20) + i64_min(4l * program.data_size, 32 << 20); }
// After a full collection. What is kept wrongly cannot outgrow half of what was alive for long, and does not stay for good even if it has stopped growing.
OUTLINE void plan_review(void) {
  constexpr i64 MOST_COLLECTIONS = 32;
  i64 live = marked_bytes + marked_bulk, least = since_review.least_bytes = i64_min(since_review.least_bytes, live);
  i64 usual = ++since_review.full_collections >= MOST_COLLECTIONS ? 0 : least + (is_pressed || ceiling_bytes ? least / 8 : least / 2);
  is_review_due = !is_prebuilding && (live > least_for_review() + usual || STRESSING || program.inspects);
  // If each job makes a class, the sites that run rarely would each keep that of another job. So they are also reviewed before the next new memo.
  are_sites_doubted = is_review_due || (!is_prebuilding && live > least_for_review());
  is_review_due |= appraisals.is_only_due = !is_review_due && is_complete_owed && (live > appraisals.most_bytes + MAX_LEFTOVERS || thread_time() > appraisals.paid_at);
}
static void end_review(void) { since_review = { marked_bytes + marked_bulk, 0 }, is_review_due = false; }

// A site keeps its prototype, and may never run again. Those whose prototype can die learn their answers anew.
OUTLINE void review_sites(void) {
  are_sites_doubted = false;
  Address first = program.piece_count ? IMAGE : marked_bytes > complete_at ? HEAP : first_own();
  for (auto& bucket : buckets)
    for (u32* link = &bucket.sites; *link > 1;) {
      Site* site = (Site*)R_P(*link);
      if (site->answer.proto.word < word_for(first)) link = &site->next;
      else set_answer(&site->answer, Answer { NO_SHAPE, 0, 0, 0, site->answer.key }), *link = std::exchange(site->next, 0);
    }
}
RARE B can_put_off_complete(void) {
  f64 start = thread_time();
  if (appraise_leftovers() < 0) return false;
  appraisals.most_bytes = i64_max(is_complete_owed ? appraisals.most_bytes : 0, marked_bytes + marked_bulk);
  appraisals.paid_at = start + 512 * (thread_time() - start);
  return true;
}
OUTLINE void review_roots(void) {
  i64 usual = complete_at;
  // The heap of the build is only traced once that is little beside the rest.
  if (is_complete_owed || (program.realm && program.heap_size && since_review.least_bytes + 2l * program.heap_size < marked_bytes && !appraisals.is_only_due)) complete_at = -1;
  if (program.realm && !appraisals.is_only_due) review_sites();
  // Nor if that would free too little. The sites must have forgotten their prototypes first.
  is_complete_owed = program.appraises && program.heap_size > MIN_APPRAISED && marked_bytes > complete_at && marked_bytes <= usual && can_put_off_complete();
  if (is_complete_owed) complete_at = usual;
  if (tests_scouts() && program.appraises && program.heap_size) appraise_leftovers();
  appraisals.is_only_due ? void(is_review_due = false) : end_review();
}
