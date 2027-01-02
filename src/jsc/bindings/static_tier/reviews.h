// clang-format off
// Some roots outlive what has made them. From a node that has left a linked queue, one would keep all that has been added since.
// Finding that out is too slow for each collection. So they are reviewed between two turns, once the heap has grown.

// The least that a full collection has left since the last review, and how many of those there have been.
NO_ROOT struct { i64 least_bytes, full_collections; } since_review;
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
OUTLINE void review_roots(void) {
  // The heap of the build is only traced once that is little beside the rest.
  if (program.realm && program.heap_size && since_review.least_bytes + 2l * program.heap_size < marked_bytes) complete_at = -1;
  if (program.realm) review_sites();
  end_review();
}
