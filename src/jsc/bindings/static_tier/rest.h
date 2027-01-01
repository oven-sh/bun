// clang-format off
// A program with the system library gives memory back once it mostly waits.

static u64 pages_at_rest;
// The last move has saved much until it ran out of credit, so another rest is worth its time. See cold.h.
static B has_more_to_compress;
// In milliseconds of the thread: when the last rest ended, and how long it took.
static f64 rested_at, rest_cost = 5;
// The allocator keeps what is freed in case it is needed again, but the heap cannot use that. Most of it has served to set something up.
// It is returned as the heap grows, and a few times a second if that takes no time to speak of.
// A program that only wakes for a timer has freed next to nothing, and would fault that in again each time.
static void trim_allocator(f64 now) {
  static u64 due_pages;
  NO_ROOT f64 due_time, due_work;
  if (state.used_pages < due_pages && now < due_time) return;
  f64 work = thread_time();
  if (state.used_pages < due_pages && work < due_work) return (void)(due_time = now + 200);
  due_work = work + 2;
  stow_patterns_if_paid();
  auto start = MonotonicTime::now();
  if (std::exchange(due_pages, state.used_pages + state.used_pages / 8 + (512 << 10) / PAGE) || collections) Bun__StaticCodec__freeSpare(), mi_on_thread_idle(), mi_collect(true);
  due_time = now + std::max(200.0, 500 * (MonotonicTime::now() - start).milliseconds());
}
// When the program has last asked a terminal for keys, which it does again after each.
static MonotonicTime typed_at;
static void sys_note_keys(void) { if (!is_prebuilding) typed_at = MonotonicTime::now(), note_key_for_patterns(); }
// Counts the keys that are neither control characters nor escape sequences.
NO_ROOT u64 typed_letters;
static void sys_note_letter(void) { typed_letters++; }
// The milliseconds of this period that have gone to lull.h, ebbs.h and hibernation.h. The program has waited meanwhile.
NO_ROOT f64 time_of_looks;
INLINE i64 growth_since_rest(void) { return pages_in_use() + dirty_pages + dirty_pages_outside() - pages_at_rest; }
INLINE B has_grown_since_rest(void) {
  // A trimmed heap may not grow at all while most of it dies, so all new pages count, and not only those that are left.
  i64 growth = i64_max(growth_since_rest(), program.trims ? pages_since_rest : 0);
  return growth >= (i64)(pages_at_rest / 16 + (2 << 20) / PAGE);
}
static f64 until_rest_is_due(f64 now) {
  constexpr f64 period = 1000;
  NO_ROOT f64 since, spent, waited;
  // The second is the size of a heap whose early rest has been put off by keys.
  static u64 largest, put_off;
  if (INSPECTOR_WANTS(TO_REST)) return 0;
  if (STRESSING && stress.seed && stress.credit > 0 && !stress.below(4)) return 0;
  if (!has_grown_since_rest()) return since = 0, 1 << 30;
  if (since && put_off) {
    // It begins when a key has just been answered, even from a timer, unless that has started some work.
    f64 quiet = (MonotonicTime::now() - typed_at).milliseconds(), work = thread_time();
    if (quiet < 20 && now < since + period) return 21 - quiet;
    if (quiet >= 20 && quiet < 40 && work - spent < (now - since) / 50 + 4) return largest = std::exchange(put_off, 0), rested_at = work, waited = since = 0;
  }
  if (since && now < since + period) return since + period - now;
  f64 before = std::exchange(spent, thread_time()), from = std::exchange(since, now), looked = std::exchange(time_of_looks, 0);
  waited = from && spent - before - looked < (now - from) / 50 ? waited + now - from : 0;
  // A program that takes keys is there to stay, and would get its rest anyway. So one whose heap has never been nearly as large need not save up for it.
  // All such rests together go through at most five times the limit.
  u64 size = page_top - i64_max(first_own_page, FIRST_PAGE);
  B has_outgrown = typed_at && size > largest + largest / 4 + (3 << 20) / PAGE && size < (96 << 20) / PAGE;
  // Getting the pages back takes about as long again. Together, that is 2% of the work since the last rest, or 0.1% of the wait.
  B is_paid = has_outgrown || (spent - rested_at) / 100 + waited / 2000 >= rest_cost;
  // Typing takes so little time that it passes for waiting, but the next key would be late.
  if (!waited || ((!is_paid || MonotonicTime::now() < typed_at + 1_s) && waited < 30e3)) return put_off = waited && has_outgrown ? size : 0, period;
  largest = size, put_off = 0;
  return rested_at = spent, waited = since = 0;
}
PROCESS_VARIABLES
// Since the last collection.
static u64 loop_turns;
// When the last slice of a tour has ended, or the tour has begun.
static MonotonicTime toured_at;
// A server with a large heap only naps while it has clients: it gives pages back after a tour, and moves nothing. The rest is made up for once they stay away.
static B is_napping;
static enum OwedRest { NO_REST, QUIET_REST, URGENT_REST } owed_rest;
// From then on, it is enough that the program mostly waits.
static MonotonicTime rest_deadline;
static Seconds quiet_for_rest(void);
static void begin_nap(void), end_nap(void);
static f64 until_rest(f64 now) {
  static f64 heard_at;
  trim_allocator(now);
  if (!program.tours) return until_rest_is_due(now);
  if (std::exchange(Natives::Loop::hasHadEvents, false)) heard_at = now;
  // Each turn of the loop has a slice.
  if (is_touring && MonotonicTime::now() < toured_at + 1_s) return 1;
  B is_overdue = owed_rest && MonotonicTime::now() > rest_deadline;
  if (is_overdue) pages_at_rest = 0;
  f64 delay = owed_rest == URGENT_REST ? 0 : until_rest_is_due(now);
  if (delay && !owed_rest) return delay;
  f64 until_quiet = owed_rest == URGENT_REST ? 0 : heard_at + quiet_for_rest().milliseconds() - now;
  if (until_quiet <= 0 || (is_overdue && !delay)) return owed_rest = NO_REST, rested_at = thread_time(), 0;
  return delay ? std::min(delay, until_quiet) : (begin_nap(), 1);
}
KEPT_VARIABLES
// The rest of the last huge page.
static void purge_behind_top(void) {
  u64 from = page_top * PAGE, to = std::min(roundUpToMultipleOf<HUGE_PAGE>(from), mapped_end());
  if (from >= to) return;
  SetForScope keeps(errno, +errno);
  advise(from & -HUGE_PAGE, to, MADV_NOHUGEPAGE), advise(from, to, MADV_DONTNEED), join_delays[page_top / PER_HUGE_PAGE] = 16;
}
#include "bale_codec.h"
#include "bales.h"
static f64 until_hibernation(void);
// The milliseconds until the loop should ask again, or 0 if it is time for a collection and sys_rest.
static f64 sys_until_rest(f64 now) {
  review_reads_if_due();
  f64 delay = until_rest(now);
  if (delay && program.hibernates) delay = std::min(until_hibernation(), delay);
  if (UNLIKELY(uses_of_pages)) delay = std::min(delay, update_survey());
  // The heap is at its largest, and that collection takes memory too.
  if (!delay && program.trims) purge(), purge_behind_top();
  if (program.has_bales && delay) delay = std::min(delay, until_baling(now));
  return program.unmaps ? std::min(until_unmapping(now), delay) : delay;
}
// Whether a WeakRef has shown its target in this turn. See targets.h.
NO_ROOT B has_shown_targets;
OUTLINE void end_showings_if_idle(void);
static void sys_pause(void) {
  // The engine may call in the middle of its own turn.
  if (UNLIKELY(has_shown_targets) && !is_connected()) end_showings_if_idle();
  loop_turns++, pause_between_jobs(allowance * 5 / 16), Natives::Loop::reviewTurn();
  if (STRESSING) provoke_bales();
}
static void sys_before_input(void) { Natives::Loop::beforeInput(); }
OUTLINE void clear_litter(void);
static void end_ebb(void);
RARE void weigh_leftovers(const char* occasion);
static void sys_rest(void) {
  // Or the kernel would fill the holes again.
  advise(HEAP, page_top << PAGE_BITS, MADV_NOHUGEPAGE);
  doubt_clean_pages();
  if (program.heap_size && getenv(names.leftovers)) weigh_leftovers("rest");
  // Moving takes memory of its own.
  purge(), collect_between_jobs(FULLY | TIGHTLY), purge(), purge_spans();
  if (outside) outside->purge();
  release_segments(page_top << PAGE_BITS, i64_min((page_top << PAGE_BITS) + (2 << 20), mapped_end()));
  // Of these, only a part is in use between two turns.
  advise((u64)(state.re_stack.items + state.re_stack.length), (u64)(state.re_stack.items + state.re_stack.capacity), MADV_DONTNEED);
  advise((u64)text + 2 * text_top, (u64)text + 2 * text_capacity, MADV_DONTNEED);
  rest_tracing();
  clear_litter();
  forget_source();
  rest_patterns();
  advise(STACK_BOTTOM, (u64)currentStackPointer() - SEGMENT, MADV_DONTNEED);
  Bun__StaticCodec__freeSpare(), mi_on_thread_idle(), mi_collect(true);
  pages_since_rest = 0, end_ebb();
  if (program.unmaps) unmap_executable();
  if (program.has_bales) baling.has_rested = true;
  pages_at_rest = std::exchange(has_more_to_compress, false) ? 0 : pages_in_use(), rest_cost = thread_time() - rested_at, rested_at += rest_cost;
  splits_for_rest = !!split_due;
}
// For an event loop that is about to wait for so many milliseconds. Returns how many it may. See splinters.h.
static f64 until_split(f64 wait) {
  if (LIKELY(!split_due) || has_finished) return wait;
  turns_since_split++;
  // The answer to a key may still be to come.
  auto now = MonotonicTime::now();
  if (now >= (split_due = std::max(split_due, typed_at + 100_ms))) split_huge_pages(Splinters::LEAST);
  return split_due ? std::min(wait, (split_due - now).milliseconds() + 1) : wait;
}
