// clang-format off
// One piece of work may take much more memory than all the others. The pace of collections goes by what is allocated, so light work after it
// takes minutes to give that back. And no rest comes while a timer so much as animates something. An ebb goes by the clock instead.
//
// While the thread is calm, it gives back the pages that have been free for a second, and collects if the heap is much larger than usual.
// That gets 1% of the thread's time, which includes the faults for pages that turn out to be needed.

struct Ebbs {
  // Times are in milliseconds. The loop mostly wakes each second to see whether a rest is due. With some slack, that ends a period too.
  static constexpr i64 PERIOD = 950, SLACK = 150, FIRST_RETRY = 3000, RETRIES = 3, LONGEST_CYCLE = 15000, LONG_CALM = 50000;
  static constexpr f64 COST_OF_PAGE = 0.008, MOST_CREDIT = 100;
  // When this period began, or 0 while there is nothing to gain. For how long the thread has been calm, and for how many whole periods in a row.
  i64 since, calm_time, calm_periods;
  // The end of the last period in which the heap grew fast, and how long to wait after it.
  i64 surged_at, patience;
  // As they were when this period began.
  f64 work;
  u64 used_pages, resident_pages, collections_before, large_bytes;
  f64 credit;
  // The live bytes, without those of any surge.
  i64 usual_live;
  // The last full collection that it has seen, and when.
  u64 seen_collections, seen_at;
  // A timer or a connection may hold buffers or a huge cell for a little longer. So it tries again, until that passes for usual.
  i64 usual_huge, new_huge, retries, retry_at;

  static i64 live_bytes(void) { return marked_bytes + marked_bulk; }
  static i64 new_bytes(void) { return i64_max(allowance - until_collection + young_bulk, 0); }
  static i64 all_pages(void) { return pages_in_use() + all_dirty_pages(); }
  static i64 huge_bytes(void) {
    i64 bytes = state.outside_bytes;
    for (u64 n = first_own() / PAGE; n < page_top; n++)
      if (Page& page = state.pages[n]; page_state[n] == USED && !page.size && page.count) bytes += page.is_bytes || page.count * PAGE >= 1 << 20 ? page.count * PAGE : 0, n += page.count - 1;
    return bytes;
  }
  // Without those that it takes to get to the next collection.
  static i64 spare_pages(void) { return all_dirty_pages() - i64_max(until_collection, 0) / PAGE; }
  // A word far up in the stack of text, if a long text has got there. Each period sets all of its bits, to see whether another does.
  static u64* word_of_text(void) { return UNLIKELY(text_capacity > HUGE_TEXT / 2) && is_text_mapped && !text_top && UNTYPED(u64, text + HUGE_TEXT) ? (u64*)(text + HUGE_TEXT) : nullptr; }
  static f64 cost_of_collection(void) { return full_work / 2e6; }
  // Nobody has asked for it, so it must not be a long one.
  static B may_pause(void) { return full_work < LONG_PAUSE * (program.tours || (Natives::Network::hasAccepted && !typed_at) ? 1 : 8); }

  i64 least_surge(void) { return (4 << 20) + usual_live / 8; }
  B has_surged(void) { return live_bytes() > usual_live + least_surge() && may_pause(); }
  B has_much_new(void) { return new_bytes() > 2 * least_surge() && may_pause(); }
  // The allowance still goes by what the last full collection has found, so garbage would take the place of that surge.
  B has_died_young(void) { return last_live > marked_bytes + least_surge() && may_pause(); }
  B may_gain(void) { return has_surged() || has_much_new() || has_died_young() || spare_pages() > (i64)tolerated_pages() || word_of_text(); }
  // A program that takes keys is there to stay, and so is one that has been calm for long. They may borrow.
  f64 funds(void) { return credit + !!typed_at * 25 + std::min(calm_time, LONG_CALM) / 1e3; }
  // And the more is at stake, the more may be borrowed for a collection.
  f64 funds_for_collection(void) { return funds() + (live_bytes() - usual_live + new_huge) / (typed_at ? 2e6 : 32e6); }

  // After a rest, or a full collection of its own.
  void settle(i64 now) {
    if (has_surged()) retries = 0;
    usual_live = live_bytes(), seen_collections = full_collections, seen_at = now, new_huge = huge_bytes() - usual_huge;
    if (new_huge > (2 << 20) + least_surge() && retries < RETRIES) retry_at = now + (FIRST_RETRY << 2 * retries);
    else usual_huge += std::exchange(new_huge, 0), retries = retry_at = 0;
  }
  // A heap that grows slowly is no surge.
  [[gnu::noinline]] void note_full_collection(void) {
    u64 now = Natives::Loop::coarseTime();
    if (now > std::exchange(seen_at, now) + 4 * PERIOD && last_live < usual_live + least_surge()) usual_live = last_live;
    seen_collections = full_collections;
  }
  // What has come again after a pause will probably do so after the next. So that has to get longer first.
  void note_surge(i64 now) {
    if (i64 pause = now - std::exchange(surged_at, now); pause > 2 * PERIOD) patience = pause < LONGEST_CYCLE ? pause + pause / 4 + PERIOD : 0;
  }
  void collect_fully(i64 now, B is_idle) {
    B follows_rest = is_idle && retry_at;
    retries += !!retry_at, sys_wipe(), collect(FULLY), settle(now), rest_tracing();
    if (follows_rest) clear_litter();
  }
  // Returns the pages that it has put at risk.
  i64 collect_if_due(i64 now, B is_idle) {
    // If the work comes again and again, what is alive in between gets old. It then dies together with the next, and "purge_surplus" takes the pages of both.
    i64 risk = i64_min(live_bytes() - usual_live + new_bytes(), most_dirty_bytes()) / PAGE;
    if (4 * funds_for_collection() < risk * COST_OF_PAGE) return 0;
    // A rest would do all of this too, so it gets its chance first.
    B is_time = calm_periods > 1 + is_idle && (has_surged() || (retry_at && now >= retry_at));
    if (is_time && funds_for_collection() > cost_of_collection()) collect_fully(now, is_idle);
    else if (calm_periods > 1 && has_died_young()) last_live = marked_bytes, sys_wipe(), collect(0);
    else if (has_much_new() && collections == collections_before) sys_wipe(), collect(0);
    else return 0;
    return least_free_pages = all_dirty_pages(), risk;
  }
  static void purge_some(i64 count) {
    if (outside && (i64)dirty_pages_outside() <= 2 * count) count = i64_max(count - dirty_pages_outside(), 0), outside->purge();
    purge(count), rest_tracing(), mi_stop_keeping_buffers(), mi_on_thread_idle(), mi_collect(true);
  }
  void purge_if_due(void) {
    // Half of them may never be needed again.
    auto affordable = [&] { return (i64)(2 * funds() / COST_OF_PAGE); };
    if (i64 count = std::min<i64>({ spare_pages(), (i64)least_free_pages, affordable() }); count > (i64)tolerated_pages()) purge_some(count);
    if (u64* word = word_of_text(); word && !~UNTYPED(u64, word) && (i64)(text_capacity / PAGE) < affordable())
      discard(text, text + 2 * text_capacity + SEGMENT), credit -= text_capacity / PAGE * COST_OF_PAGE;
  }
  // Returns the milliseconds until the next look.
  [[gnu::noinline]] i64 look(void) {
    i64 now = Natives::Loop::coarseTime();
    if (!may_pause()) retry_at = new_huge = 0;
    if (!may_gain() && (!retry_at || now < retry_at)) return since = 0, retry_at ? retry_at + SLACK - now : NO_LULL;
    if (!since || now >= since + PERIOD) end_period(now);
    // Waiting for longer would change nothing, so it is not worth waking for.
    return calm_time > LONG_CALM + 2 * PERIOD ? NO_LULL : since + PERIOD + SLACK - now;
  }
  void end_period(i64 now) {
    SetForScope keeps(errno, +errno);
    f64 start = thread_time(), spent = start - work;
    credit = std::min(credit + spent / 100, MOST_CREDIT) - std::exchange(missed_pages, 0) * COST_OF_PAGE;
    u64 most_growth = least_surge() / PAGE, pages = all_pages();
    i64 large = large_since_shortage - std::exchange(large_bytes, large_since_shortage);
    B is_surge = pages_in_use() >= used_pages + most_growth || pages >= resident_pages + most_growth || large >= 2 * least_surge();
    if (is_surge) note_surge(now);
    B is_calm = since && spent < PERIOD / 4 && !is_surge;
    // A period is longer if a job has blocked, or if the loop has not woken for its end. The next work may then have just begun.
    calm_time = is_calm ? calm_time + now - since : 0, calm_periods = is_calm && now < since + 2 * PERIOD ? calm_periods + 1 : 0;
    B acts = calm_periods && now > surged_at + patience && MonotonicTime::now() > typed_at + 1_s;
    if (acts) {
      i64 risk = collect_if_due(now, spent < PERIOD / 40);
      purge_if_due(), ebbed_pages = i64_max(ebbed_pages + i64_max(pages - all_pages(), 0), risk);
    }
    if (u64* word = word_of_text()) UNTYPED(u64, word) = -1;
    // That is no work of the program, so it must not put off a rest.
    work = acts ? thread_time() : start, credit -= work - start, time_of_looks += work - start;
    since = now, used_pages = pages_in_use(), least_free_pages = all_dirty_pages(), resident_pages = all_pages(), collections_before = collections;
  }
};
NO_ROOT Ebbs ebbs;

static void end_ebb(void) { if (program.ebbs) ebbed_pages = 0, ebbs.settle(Natives::Loop::coarseTime()); }
static void raise_usual_live(i64 bytes) { if (program.ebbs) ebbs.usual_live += bytes; }
RARE void provoke_ebb(void) {
  SetForScope keeps(errno, +errno);
  if (stress.below(2)) sys_wipe(), collect(FULLY * stress.below(2));
  Ebbs::purge_some(stress.below(all_dirty_pages() + 1));
}
// For an event loop that is about to wait for so many milliseconds. Returns how many it may.
static f64 until_ebb(f64 wait) {
  if (!program.ebbs || has_finished || is_prebuilding || is_touring || scout || program.inspects || FENCING) return wait;
  if (STRESSING && stress.seed && stress.credit > 0 && !stress.below(32)) provoke_ebb();
  if (UNLIKELY(ebbs.seen_collections != full_collections)) ebbs.note_full_collection();
  ebbs.usual_live = std::min(ebbs.usual_live, ebbs.live_bytes());
  return UNLIKELY(ebbs.may_gain() || ebbs.retry_at) ? std::min<f64>(wait, ebbs.look()) : (ebbs.since = 0, wait);
}
