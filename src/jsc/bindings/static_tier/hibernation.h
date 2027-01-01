// clang-format off
// For --with hibernation. Any part of the attic that is needed after all takes time to fetch, and an interface that draws all of its history again needs most of it.
// So here, the attic is only filled while nobody is there, with all that it can take. At a terminal, it is emptied in short slices once a key comes or the work goes on.
// Elsewhere, that waits until so much has been fetched that it saves nothing.
//
// That key must not have to wait. So now and then, all objects sleep from one letter that is typed to the next, and neither those that this wakes nor their like are stowed.

struct Hibernation {
  // The answer to a key may come from a timer.
  static constexpr Seconds ABSENCE = 10_s, ANSWER = 20_ms, LONGEST_WATCH = 400_ms, NEVER = Seconds::fromMilliseconds(NO_LULL);
  // In milliseconds of the thread: what it may do in that time and still pass for absent, or for only having answered a letter.
  static constexpr f64 WORK_IN_ABSENCE = 200, WORK_IN_WATCH = 50;
  static constexpr i64 CELLS_OF_SLICE = 8192;
  enum { AWAKE, WATCHING, FILLING, SETTLING, ABSENT, EMPTYING } phase;
  // Of the last key or the last real work.
  MonotonicTime active_at;
  // When it has last tried to hibernate or begun to watch, and when the next step may come.
  MonotonicTime began_at, due_at;
  // When it means to hibernate, and the "active_at" after which it has last asked for a rest.
  MonotonicTime planned_at, rested_for;
  // How often in a row the program has fetched most cells soon, all by itself.
  u32 misses;
  // When the thread's time was last read, and when the stretch began over which it is added up.
  MonotonicTime read_at, stretch_at;
  // The thread's time then, without that which has gone into this.
  f64 work, work_before_stretch, own_time;
  // Hibernating gets 1% of the work, and 0.2% of the time in which it is of use. Watching gets 0.3% of the work.
  f64 debt, time_for_watching;
  u64 seen_letters;
  B has_next_letter;
  // The live bytes at the last watch that has gone well, and the least since the attic was filled.
  i64 watched_bytes, least_bytes;
  i64 saved_before;

  // Its clients would notice the pause.
  static B is_server(void) { return !typed_at && (Natives::Network::hasAccepted || Natives::Loop::hasServer()); }
  static B suits(void) { return is_fit_for_attic(4 << 20) && !is_server(); }
  static B saves_little(void) { return attic.savings() < (256 << 10) + marked_inside() / 64; }
  void read_work(MonotonicTime now) {
    f64 before = std::exchange(work, thread_time() - own_time);
    Seconds of_use = std::max(now - std::max(std::exchange(read_at, now), active_at + ABSENCE), 0_s);
    debt = std::max(debt - (work - before) / 100 - of_use.milliseconds() / 500, 0.0);
    B is_busy = work > work_before_stretch + WORK_IN_ABSENCE || !active_at;
    if (is_busy) active_at = now;
    if (is_busy || now > stretch_at + ABSENCE) stretch_at = now, work_before_stretch = work;
  }
  // That is no work of the program, so it must neither pay for a rest nor put it off.
  Seconds spend(f64& account, auto step) {
    SetForScope keeps(errno, +errno);
    SetForScope keeps_pages(pages_since_rest, +pages_since_rest);
    i64 growth = growth_since_rest();
    f64 start = thread_time(), took = (step(), thread_time() - start);
    pages_at_rest -= std::clamp<i64>(growth - growth_since_rest(), 0, pages_at_rest);
    account += took, own_time += took, time_of_looks += took, rested_at += took, attic.counts.milliseconds += took;
    return 1_ms;
  }
  // That calls "step_in_pause", if it can.
  static void ask_for_pause(void) { is_attic_due = true, collect_between_jobs(0), is_attic_due = false; }
  B wants_sleep, wants_stowing;
  // Returns whether there was one to take.
  B step_in_pause(void) {
    if (std::exchange(wants_sleep, false) && open_attic()) return attic.is_watched = phase == WATCHING, put_all_to_sleep(), true;
    if (!std::exchange(wants_stowing, false) || !attic.tables) return false;
    return collect_for_attic(), true;
  }
  void sleep(void) { wants_sleep = true, ask_for_pause(), wants_sleep = false; }

  // A heap that has grown much need not save up for it.
  B is_watch_due(void) { return time_for_watching < work / 300 + (marked_inside() > watched_bytes * 3 / 2) * marked_inside() * 1e-6; }
  void begin_watch(MonotonicTime now) { phase = WATCHING, began_at = now, due_at = now + LONGEST_WATCH, has_next_letter = false, sleep(); }
  void end_watch(B has_gone_well) {
    if (has_gone_well) watched_bytes = marked_inside();
    auto woken = woken_objects();
    // Any is better than none.
    if (auto* objects = has_gone_well || !watched_bytes ? (u32*)mi_zalloc(woken.size() * sizeof(u32)) : nullptr) {
      std::ranges::transform(woken, objects, &Attic::Tables::Woken::object);
      mi_free(std::exchange(objects_for_keys, { objects, woken.size() }).data());
      for (u32 sort = 0; sort < SORTS; sort++) sorts_for_keys.set(sort, attic.tables->votes[sort] > 0);
    }
    empty_attic();
  }
  // Only the part of one that is about the heap. The whole takes the event loop.
  static void rest(void) {
    SetForScope keeps_time(rested_at, +rested_at), keeps_cost(rest_cost, +rest_cost);
    sys_rest();
  }
  void begin(MonotonicTime now) {
    if (rested_for == active_at) debt += rest_cost;
    u64 before = attic.counts.sleeps;
    phase = ABSENT, began_at = now, least_bytes = marked_inside(), saved_before = saved_by_attic(), sleep();
    if (attic.counts.sleeps > before) phase = FILLING;
    else if (saves_little()) phase = EMPTYING;
  }
  void fill(void) {
    u64 before = attic.counts.stowed;
    wants_stowing = true, ask_for_pause(), wants_stowing = false;
    // It may never get to the rest.
    purge(), rest_tracing();
    if (USUAL_GAIN * (i64)std::min(attic.counts.stowed - before, attic.left_out) < marked_inside() / 8) phase = SETTLING;
  }
  void settle(void) {
    phase = saves_little() ? EMPTYING : ABSENT;
    // It has hardly been worth it, so the next time comes later.
    if (saved_by_attic() - saved_before < (256 << 10) + marked_inside() / 32) debt *= 8;
    else if (phase == ABSENT) rest();
  }
  void review_absence(MonotonicTime now) {
    if (marked_inside() > least_bytes + least_bytes / 4 + (4 << 20)) active_at = now, least_bytes = marked_inside();
    if (!saves_little()) return;
    // It may be a timer that needs them.
    misses = now < began_at + 6 * ABSENCE && typed_at < began_at ? std::min(misses + 1, 4u) : 0;
    if (misses) debt *= 1 << 2 * (misses - 1);
    phase = EMPTYING, active_at = now, due_at = now + ANSWER;
  }

  Seconds look_for_occasion(MonotonicTime now, B has_letter) {
    if (!suits()) return due_at = {}, NEVER;
    if (has_letter && !due_at && is_watch_due()) due_at = now + ANSWER;
    if (now < due_at) return due_at - now;
    if (now < std::exchange(due_at, {}) + ANSWER) return read_work(now), spend(time_for_watching, [&] { begin_watch(now); });
    if (began_at >= active_at + ABSENCE) return NEVER;
    MonotonicTime paid_at = std::max(active_at + ABSENCE, read_at) + Seconds::fromMilliseconds(500 * debt);
    if (now < paid_at) return (planned_at = paid_at) - now;
    // It has been stopped, or has waited for another program. So somebody has probably just come back.
    if (now > planned_at + 250_ms) return active_at = now, planned_at = now + ABSENCE, ABSENCE;
    // Or the attic would come on top of all the garbage.
    if (has_grown_since_rest() && std::exchange(rested_for, active_at) != active_at) return rested_at = thread_time(), planned_at = now + 1_s, 0_s;
    return has_memory_for_attic() ? spend(debt, [&] { begin(now); }) : (began_at = now, NEVER);
  }
  Seconds look_while_watching(MonotonicTime now, B has_letter) {
    if (has_next_letter |= has_letter; typed_at > began_at) due_at = std::min(due_at, now + 2 * ANSWER);
    if (now < due_at) return due_at - now;
    B is_light = thread_time() - own_time < work + WORK_IN_WATCH;
    return spend(time_for_watching, [&] { end_watch(has_next_letter && is_light); });
  }
  // Returns the time until the next look, or 0 for a rest.
  [[gnu::noinline]] Seconds look(void) {
    auto now = MonotonicTime::now();
    if (phase && !attic.tables) phase = AWAKE, due_at = {};
    if (now > read_at + 100_ms && phase != WATCHING) read_work(now);
    active_at = std::max(active_at, typed_at), least_bytes = std::min(least_bytes, marked_inside());
    if (phase == ABSENT) review_absence(now);
    if (phase >= FILLING && phase <= ABSENT && (typed_at ? active_at > began_at : is_server())) phase = EMPTYING, due_at = now + ANSWER;
    B has_letter = std::exchange(seen_letters, typed_letters) != typed_letters;
    switch (phase) {
    case AWAKE: return look_for_occasion(now, has_letter);
    case WATCHING: return look_while_watching(now, has_letter);
    case FILLING: return spend(debt, [&] { fill(); });
    case SETTLING: return spend(debt, [&] { settle(); });
    case ABSENT: return look_for_occasion(now, false);
    case EMPTYING: return now < due_at ? due_at - now : spend(debt, [] { if (empty_some_of_attic(CELLS_OF_SLICE); !attic.tables) rest_tracing(), purge_behind_top(); });
    }
  }
};
NO_ROOT Hibernation hibernation;

static B hibernate_in_pause(void) { return hibernation.step_in_pause(); }
// For an event loop that is about to wait. Returns for how many milliseconds it may.
static f64 until_hibernation(void) {
  return has_finished || is_prebuilding || STRESSING ? NO_LULL : std::ceil(hibernation.look().milliseconds());
}
