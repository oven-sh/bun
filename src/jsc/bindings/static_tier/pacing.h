// clang-format off
// When a program collects.

// Closed and open programs. The heap grows in small steps, but memory that it has touched anyway is used freely.

// The most bytes that have lately been in use, and the most that a full collection has found alive.
static i64 peak_bytes, peak_live;
// For a collection whose pages go back to the system, while the program goes on allocating.
static B forgets_peak;
// Out of 256 young bytes, amid a turn and between two.
static i64 survivors[2];
// The heap is nearly full, and has lost half of its room since the last full collection. It may not get to its next peak.
static B is_room_short;
// The steps below count on collections that are nearly free while the heap is small. That does not hold for a server whose I/O the engine does:
// each goes through the tables of the bridge. So it measures them.
INLINE B is_closed_server(void) { return !program.realm && is_connected() && Natives::Memory::hasServed && !STRESSING; }
void Meter::note(Seconds took, i64 used_up) {
  auto now = MonotonicTime::now();
  spent += took - spent / 16, bytes += (used_up - bytes) / 16;
  // A long wait says nothing about the work after it.
  passed = std::min(passed + (now - std::exchange(end, now)) - passed / 16, spent * 200);
  paying = passed > 0_s ? bytes * 20 * std::min(spent / passed, 1.0) : 0;
}
// A small heap gets no more than Bun would leave in its own. See "largeHeapSize" in ZigGlobalObject.cpp.
i64 Meter::least_garbage(void) const { return std::min({ paying, (i64)rationed(i64_max(8 << 20, marked_bytes / 8)), 2 * room_for_pairs() }); }
NO_ROOT i64 young_since_full;
static B is_full_due(u32 reason) {
  if (is_room_short) return true;
  // One for the handles may come when next to nothing of a large allowance has been spent.
  i64 paid = reason & FOR_OWNERS ? allowance - i64_max(until_collection - (12 << 20), 0) : allowance;
  // In a server, that is every few dozen requests. So several have to pay for a full one together.
  if (reason & FOR_OWNERS && is_closed_server()) paid = i64_min(paid, young_since_full + allowance - until_collection + (1 << 20));
  // A tiny heap is marked faster than its cards are read, and then has no old garbage.
  if (full_work + (program.realm ? (memo_masks[READS] + memo_masks[STORES]) / 8 : 0) < paid / 6) return true;
  // If most of what is young survives, marking only that gains nothing.
  i64 expected = marked_bytes + (allowance - until_collection) * survivors[!!(reason & BETWEEN_TURNS)] / 256;
  return expected > full_at && expected > peak_live + peak_live / 8;
}
// Returns the bytes to allocate until the next collection. Before this one, so many were marked, and so many were young.
static i64 pace(Marker& m, Usage usage, i64 before, i64 young, i64 room) {
  static i64 base, limit, given, least_room;
  // The most that has been alive since half of the heap last died, and the limit then. How often it has died, and for how many bytes "peak_bytes" stays.
  static i64 top_live, top_limit, waves, held;
  i64 live = marked_bytes, step = least_heap() + i64_min(live / 8, 16 * full_work), &rate = survivors[!!(m.reason & BETWEEN_TURNS)];
  i64 least_garbage = server_meter.paying && !forgets_peak ? i64_min(server_meter.least_garbage(), room / 16) : 0;
  // Pages that are about to be given back are not worth filling again.
  if (has_many_dirty_pages()) held = 0;
  peak_bytes = i64_max(peak_bytes, before + i64_min(young, given)) - ((held -= young) < 0) * young / 64;
  peak_live -= young / 256;
  young_since_full = m.is_young() ? young_since_full + young : 0;
  if (forgets_peak) peak_bytes = peak_live = top_live = held = 0;
  if (m.is_young()) rate = 256 * (live - before) / i64_max(young, step);
  else {
    // The upper heap is only mapped a little ahead.
    B is_only_growing = upper_size && is_marking_long() && patience.vain_until && !lean.is_on;
    // A mark takes longer once the heap is larger than the caches.
    headroom = i64_min(least_heap() + m.work / 4 + i64_max(m.work - (4 << 20), 0) / 2 + live / 8, (is_only_growing ? i64_max(room_in_heap(), room) : room) / 2);
    headroom = i64_max(headroom, least_garbage);
    base = live, limit = live + headroom, peak_live = i64_max(peak_live, live), rate -= rate / 16;
    // If the heap swells and dies again and again, a limit just below its crest would have all of it marked each time, right before it dies.
    if (2 * live < top_live && (top_live = 0, waves++) && top_limit > peak_bytes && top_limit < live + most_dirty_bytes()) peak_bytes = top_limit, held = 64 * top_limit;
    if (live > top_live) top_live = live, top_limit = i64_min(limit, live + live / 4 + least_heap());
    // If the new survive and take the place of the old, as in a cache, only full collections free anything.
    if (2 * usage.newcomers > young && 4 * std::abs(live - before) < usage.newcomers) std::ranges::fill(survivors, 256), step = headroom, peak_bytes -= largest_allocation;
  }
  // A structure may be growing, so the steps stay small, unless the roots and cards take long to read. Less is marked than before if arrays have given up room.
  if (m.is_young()) step = std::clamp<i64>((m.work - 4 * i64_max(live - before, 0)) * 4, step, 4 * step);
  if (!m.is_young()) least_room = room / 2;
  is_room_short = room < i64_min(least_room, live / 8);
  full_at = base + (i64_max(limit, peak_bytes) - base) * 11 / 16;
  if (least_garbage > 0) step = i64_max(step, base + least_garbage - live);
  return given = i64_min(i64_max(peak_bytes - live, step), room / 2);
}

// Programs in parts

// Most of what survives a collection was only in use just then. If not, so many collections take the survivors of the last for old.
static i64 trust;
// Whether most of the new pages have survived the last one.
static B is_growing;
// Of "marked_bytes", those that are not old. And the collections that are left in this epoch, without the last.
static i64 young_bytes, rest_of_epoch;
INLINE i64 old_bytes(void) { return marked_bytes - young_bytes * !trust; }
// What the last full collection has left, and the least of that since cells have moved.
static i64 last_live, live_after_move;
// The old part of the first.
static i64 last_old;
// While full collections take under 3% of the time, they do not wait for as much old garbage.
static B is_full_paid;
// In the marker's work. It takes a few milliseconds.
constexpr i64 LONG_PAUSE = 12 << 20;
#include "reaping.h"
// The holes are where new cells go, so it only pays to close them as much more stays alive. Such collections get 2% of the time.
static MonotonicTime move_paid_at;
INLINE B is_move_due(void) { return (last_live > live_after_move + live_after_move / 4 + (8 << 20) || reaper.wants_move) && MonotonicTime::now() > move_paid_at; }
// Goes up as the heap outgrows its peak, and down with the garbage.
static i64 spurt;
// Whether the last few have taken over 2% of the time.
static B is_collecting_much;
// The time that the last 64 or so have taken, and all the time that has passed meanwhile.
static struct { Seconds spent, passed; } lately;
static Seconds last_pause;
// Full while collections take under a tenth of the time, and none from a quarter on. None either while somebody may be waiting for them.
static void choose_thrift(Seconds took, Seconds gap) {
  auto& [spent, passed] = lately;
  spent += took - spent / 64;
  // A long wait says nothing about the work after it.
  passed = std::min(passed + took + gap - passed / 64, spent * 50);
  // Nor do the first milliseconds.
  f64 share = spent / (passed + 10_ms);
  thrift = typed_at || is_launching ? 0 : 256 * std::clamp((0.25 - share) / 0.15, 0.0, 1.0);
}
// Takes when this collection began, and the time of its tour. While they take under 0.5% of the time, as in a program that mostly waits, they come twice as often.
// While they take over a sixth, a small heap gets a few more megabytes.
static void note_time(MonotonicTime start, u32 reason, Seconds toured) {
  static MonotonicTime end, full_paid_at;
  static Seconds credit, excess;
  Seconds gap = end ? std::max(start - end - toured, 0_s) : 0_s, took = (end = MonotonicTime::now()) - start + toured;
  if (reason & MOVING) move_paid_at = end + took * 50;
  if (gap > 250_ms) spurt = 0;
  if (reason & FULLY) full_paid_at = end + took * 32;
  excess += took - gap / 50 - excess / 16, is_collecting_much = excess > 0_s;
  timed_collections++, is_full_paid = program.trims && !is_starting_up() && end > full_paid_at;
  choose_thrift(last_pause = took, gap);
  credit = std::clamp(credit + gap / 200 - took, 0_s, 100_ms), has_leisure = !!credit;
  haste = took * 5 > gap ? i64_min(haste + haste / 4 + (128 << 10), std::clamp<i64>((16 << 20) - headroom, 0, rationed(8 << 20))) : took * 12 > gap ? haste - haste / 16 : haste / 2;
}
// Before each collection, when the fewest pages are free. Those that stay free for many, up to a full one, are given back.
static void purge_unneeded(MonotonicTime now, u32 reason) {
  static u64 least, rounds;
  static MonotonicTime since;
  if (outside) outside->purge_unneeded(now);
  least_free_pages = std::min(least_free_pages, all_dirty_pages());
  if (!rounds++) least = UINT64_MAX, since = STRESSING ? MonotonicTime() : now;
  least = std::min(least, dirty_pages + ebbed_pages);
  // If they are needed after all, the faults take under 1% of that time.
  if (rounds < 16 || !(reason & FULLY) || now < since + 500_us * least) return;
  // These would be gone by now anyway.
  u64 absent = std::min(least, ebbed_pages);
  ebbed_pages -= absent, least -= absent;
  if (rounds = 0; least > (768 << 10) / PAGE + state.used_pages / 32) purge(least);
}
// See "grace".
static void sys_hurry(B is_awaited) {
  if (is_awaited && typed_at) sys_note_keys();
  // Past the first megabyte, only as far as there are free pages that are resident anyway.
  i64 spare = (i64)(dirty_pages * PAGE) - (until_collection - grace);
  i64 more = (is_awaited ? i64_max(grace, std::clamp<i64>(spare, 1 << 20, 3 << 20)) : 0) - grace;
  grace += more, allowance += more, until_collection += more;
}
// Before a purge. A huge page may have brought them back.
static void doubt_clean_pages(void) {
  for (u64 n = first_own() / PAGE; n < page_top; n++) if (page_state[n] == CLEAN) page_state[n] = DIRTY;
}
// A move would be the peak, since its lists and its new pages come on top of all the garbage.
static void make_room_for_move(void) {
  u64 needed = (512 << 10) / PAGE + state.used_pages / 24;
  if (dirty_pages < needed + needed / 2) full_at = INT64_MAX, collect(0);
  if (needed += needed / 2; dirty_pages < needed) purge_behind_top();
  purge(needed);
}
// A program may begin by loading a document, while somebody waits at its terminal. Much of what it makes then stays,
// and what one collection frees is filled before the next. Returns the least allowance.
static i64 pace_spurt(u32 reason, i64 live, i64 garbage) {
  constexpr i64 least = 2 << 20, most = 6 << 20;
  static i64 peak = 5 << 20;
  i64 growth = i64_max(live - peak, 0);
  B may_be_loading = (timed_collections < 32 || spurt >= least) && full_at >= 0 && !(reason & TIGHTLY);
  peak += growth, spurt = may_be_loading ? std::clamp<i64>(spurt + 2 * growth - i64_max(garbage, 0) / 2, 0, 2 * most) : 0;
  if (spurt < least) return 0;
  full_at += i64_min(spurt, full_work);
  // A rest may come first, which moves the cells anyway.
  move_paid_at = std::max(move_paid_at, MonotonicTime::now() + 2_s);
  return i64_min(spurt, most);
}
// The heap of a busy program swells and dies with each piece of work. The pages of the last crest are still resident, so it need not climb there in small steps again.
// Returns the least allowance.
static i64 pace_waves(Marker& m, Usage usage, i64 young, i64 spare) {
  static i64 crest, work;
  work = m.is_young() ? work + m.work : 0;
  // The free memory outside only counts while buffers take it. Objects cannot, and would spread over ever more pages.
  i64 for_buffers = outside ? std::min(outside->dirty_bytes(), std::exchange(outside->lately_taken, outside->lately_taken / 2)) : 0;
  // Many free pages are given back right after this.
  if (has_leisure || m.reason & TIGHTLY || is_purge_due()) return crest = 0;
  // So many only stay while the heap comes back for them, and garbage alone must not do that for long.
  crest = i64_max(crest - young / (is_collecting_much && !has_many_dirty_pages() ? 256 : 8), 0);
  // One of strings and buffers takes no time to climb, unless the clock says otherwise.
  if (!m.is_young()) crest = i64_max(crest, i64_min((last_live + 3 * usage.used) / 4, thrift < 256 && !is_launching ? INT64_MAX : 4 * m.work) + spare / 2);
  i64 free = i64_min(crest - usage.used, dirty_pages * PAGE + for_buffers);
  // With little that is old, a full collection costs hardly more, and leaves no old garbage on top of the next crest.
  // Bulky cells do not wait for the allowance, so what has really been allocated must pay for it.
  if (free > spare && free > 2 * last_live && young > last_live) full_at = -1;
  // Old garbage may wait longer, but not for good, since young collections read it along with its neighbors.
  else if (full_at >= 0 && work < 4 * crest) full_at = i64_max(full_at, last_live + (crest - last_live) * 3 / 8 - (marked_bytes - old_bytes()));
  return free;
}
// A full collection waits for more cells to get old. If a large heap dies and the work after it leaves nothing behind, none ever does.
// So one also comes once that heap has been allocated many times over, and more rarely while those find it as it was.
static B is_full_overdue(Marker& m, i64 young) {
  static i64 allocated, live, fruitless;
  // If it has died young, no marks are left of it. But the allowance still goes by what the last full collection has found.
  i64 size = marked_bytes > 16 << 20 ? marked_bytes : live;
  B is_due = (allocated += young) > size << (4 + 2 * fruitless) && size > 16 << 20;
  if (m.is_young()) return is_due;
  fruitless = 8 * std::abs(marked_bytes - live) > live ? 0 : i64_min(fruitless + is_due, 3);
  return allocated = 0, live = marked_bytes, false;
}
// The garbage that so many live bytes allow for, whatever it takes to mark them. A server of the engine has its output outside of this heap, and needs most of the last memory for that.
static i64 slack_for(i64 live) {
  return (UNLIKELY(Natives::Memory::isNearLimit(known_level)) && Natives::Network::servingInEngine && Natives::Loop::isServing() ? std::clamp<i64>(known_level.left, live / 8, live) : live) / 8;
}
#include "squeezing.h"
// As "pace". New pages count, and the holes among the survivors only by "count_holes".
static i64 pace_parts(Marker& m, Usage usage, i64 before, i64 young, i64 room) {
  static i64 newcomers, streak, patience, least_room;
  // Whether an eighth of what got old between the last two full collections has died.
  static B old_cells_die;
  i64 died = before + usage.newcomers - usage.live, were_young = std::exchange(young_bytes, usage.young), many = 4 << 20;
  if (m.is_young()) young_work += ((i64)m.work - young_work) / 4;
  // What gets old and then dies takes a full collection. The more that costs, the more often the survivors are marked instead.
  // Long strings and buffers take no time to mark again, however many survive, and in a cache they still die before long.
  B is_dear = 32 * young_work > full_work;
  // Not so those of berths.h. A bulky one only counts once it survives again, and then hides the death of the one that it replaces.
  NO_ROOT i64 plain_bytes;
  i64 were_plain = std::exchange(plain_bytes, young_plain_bytes);
  B mostly_survive = were_young > 8 * died + many && (!has_berths || were_young - were_plain > many);
  rest_of_epoch = is_dear && mostly_survive ? 0 : m.reason & AMID_EPOCH ? rest_of_epoch - 1 : i64_min(full_work / (4 * young_work + 1), 7);
  if (m.reason & AGAIN) trust = streak = is_dear && 8 * died < newcomers && newcomers > 1 << 20 && were_young > many ? i64_min(2 * streak + 1, 15) : 0;
  else trust -= !!trust;
  newcomers = usage.newcomers, is_growing = trust && 4 * newcomers > 3 * young && 2 * (usage.live - before) > young && 4 * usage.live > 3 * usage.used;
  if (!m.is_young()) {
    // Strings and buffers take no time to mark, so they need less room to grow.
    headroom = i64_min(3 * m.work / 2, (4 << 20) + m.work / 3) + slack_for(usage.live) + i64_min(std::exchange(largest_allocation, 0), 16 << 20);
    headroom -= i64_min(headroom, 8 << 20) * 7 / 16 * thrift / 256;
    headroom = i64_min(i64_max(headroom, least_heap() - usage.live), room / 2);
    // While a large heap only grows, each full collection that finds next to nothing puts off the next one further.
    patience = 16 * died < usage.live - last_live && m.work > 96 << 20 ? i64_min(2 * patience + headroom / 2, i64_min(usage.live, room) / 3) : 0;
    old_cells_die = 8 * (before - were_young - old_bytes()) > before - were_young - last_old;
    last_live = usage.live, last_old = old_bytes(), least_room = room / 2;
    if (m.reason & MOVING || last_live < live_after_move) live_after_move = last_live;
    // Slices may be keeping long texts alive.
    is_move_overdue = is_move_needed || last_live > 2 * live_after_move + (16 << 20) + 4 * full_work;
  } else if (UNLIKELY(has_dikes) && last_live > usage.live + (i64)HUGE_TEXT && follows_dike()) {
    // A dike comes while a huge text is alive. That has died young, and garbage must not take its place.
    last_live = usage.live;
  }
  i64 spare = (headroom + haste) >> has_leisure, holes = i64_max(filled_holes + (1 << 20), 0);
  filled_holes = -(1 << 20) - haste;
  // Survivors that are still young may have replaced old cells too, and few bytes may take many pages.
  i64 most = last_live + i64_max((headroom + haste) * 3 / 4, patience) - (marked_bytes - old_bytes());
  full_at = room < least_room ? -1 : i64_min(last_old + spare * (old_cells_die && is_full_paid ? 1 : 3) / 8 + patience, most);
  if (is_prebuilding) return INSPECTS(THE_BUILD) ? 0 : 256 << 10;
  if (is_full_overdue(m, young) && !typed_at) full_at = -1;
  if (typed_at && program.reaps && !is_launching && reaper.review(m, usage, young_plain_bytes - were_plain, died)) full_at = -1;
  i64 least = i64_min(typed_at ? pace_spurt(m.reason, usage.live, young - (usage.live - before)) : pace_waves(m, usage, young, spare), room / 2);
  i64 steady = ((least_heap() >> has_leisure) + spare) / 6 + i64_min(young_work / 4, spare / 6), usual = std::max({ last_live + spare / 2 - usage.used, least, steady });
  B squeezes = typed_at && program.squeezes && !is_launching && usual < room / 4;
  return squeezes ? squeeze.fit(usual, steady, usage.live - before, i64_max(young, 0), holes, m.is_young() ? last_pause : 0_s) : usual;
}
// Somebody is waiting while a large program launches, and most of what survives then is there to stay. So a survivor is marked once at first, and then twice.
// That ends with the second full collection. Until then, garbage passes for old, up to that limit, and must not count as text to put away.
static void pace_launch(Marker& m) {
  is_launching = m.is_young() || (timed_collections == 1 && !(m.reason & TIGHTLY));
  if (is_launching) trust = timed_collections < 8, rest_of_epoch = 0, settling_work = 1, full_at = timed_collections < 24 ? i64_max(full_at, 10 << 20) : -1;
}

// Pauses. See tour.h.

static MonotonicTime collected_at;
// Whether the thread has lately been idle for much of the time.
static B often_waits(MonotonicTime now) {
  static MonotonicTime since;
  static f64 spent;
  static B waits;
  if (now > since + 1_s) {
    f64 before = std::exchange(spent, thread_time());
    waits = since && spent - before < (now - since).milliseconds() * (waits ? 0.9 : 0.6), since = now;
  }
  return waits;
}
// The bytes that have lately survived beyond what a tour keeps up with, which is about 3% of the heap in its time, and in no fewer than eight turns.
static i64 surge;
static i64 surge_at(MonotonicTime now) {
  f64 tours = std::min((now - collected_at).nanoseconds() / (full_work + 1), loop_turns / 8.0);
  return surge - std::min(tours, 32.0) * marked_bytes / 32;
}
// After a young collection.
static void note_surge(i64 growth, MonotonicTime start) { surge = std::clamp<i64>(surge_at(start) + growth, 0, 3 * marked_bytes / 16); }
// The heap would outgrow the tour, and much of what that marks would be dead by its end.
static B is_surging(void) { return surge_at(MonotonicTime::now()) > marked_bytes / 16; }
// Short pauses take more time in all. They are for a program that answers to others, if a full collection would take milliseconds, and much longer than a turn of its loop.
static B minds_pauses(void) {
  if (!program.tours || full_work < LONG_PAUSE || !loop_turns || is_surging()) return false;
  auto now = MonotonicTime::now();
  return often_waits(now) || ((Natives::Network::hasAccepted || typed_at) && (now - collected_at).nanoseconds() < (f64)loop_turns * full_work / 8);
}
// So many times, the allowance has been halved for shorter pauses.
static u32 brevity;
// If a young collection is long because its survivors go on living, several short ones cost no more. That is tried a step at a time. Returns the allowance.
static i64 pace_pauses(Marker& m, Usage usage, i64 before, i64 allocated, MonotonicTime start) {
  static struct { i64 count, allocated, newcomers, growth; Seconds paused, elapsed; } sums;
  // In nanoseconds for each byte, without any brevity.
  static f64 usual_cost;
  // How often a step has been taken back, for how many periods there is no other, and how many have passed since that cost was measured.
  static u32 regrets, delay, periods;
  // One such period may be by chance, as when a table has grown.
  static B was_dear;
  if (STRESSING || !minds_pauses()) return allowance;
  if (auto now = MonotonicTime::now(); m.is_young()) {
    sums.count++, sums.allocated += allocated, sums.newcomers += usage.newcomers, sums.growth += usage.live - before;
    sums.paused += now - start, sums.elapsed += start - collected_at;
  }
  if (sums.count >= (sums.elapsed > 5_s ? 6 : 20)) {
    auto s = std::exchange(sums, {});
    // A cell that gets old, only because it had less time to die, brings the next full collection nearer.
    f64 bytes = i64_max(s.allocated, 1), cost = (s.paused.nanoseconds() + 0.5 * full_work * i64_max(s.growth, 0) / (headroom + 1)) / bytes;
    if (!brevity) usual_cost = cost, periods = 0;
    f64 percent = s.elapsed.nanoseconds() / 100 / bytes, margin = std::clamp(usual_cost / 3, percent / 4, 2 * percent);
    B is_dear = cost > usual_cost + margin;
    if (std::exchange(was_dear, is_dear) && is_dear) brevity = cost > usual_cost + 4 * margin ? 0 : brevity - 1, delay = (1 << regrets) - 1, regrets = std::min(regrets + 2, 8u);
    else if (++periods > 512) brevity = 0;
    else if (delay || is_dear) delay -= !!delay;
    else if (s.paused > s.count * 1_ms && 4 * s.growth > 3 * s.newcomers) brevity += brevity < 3;
    else if (s.paused < s.count * 200_us) brevity -= !!brevity;
  }
  if (brevity) rest_of_epoch = 0;
  return i64_max(allowance >> brevity, i64_min(allowance, 1 << 20));
}

// Turns

// Of a loop. See turns.ts.
struct __attribute__((packed)) Turn {
  // As "state.allocated": when this turn began, and when a full collection will have been paid for.
  i64 start, paid_at;
  // What the last full collection here has left, and by how much that has to grow for another.
  i64 live, bar;
};
// When a loop first starts. The frames around it may still point at the cells that were dropped last, and would keep whatever got those.
OUTLINE void begin_turns(void) {
  for (R& list : state.free) for (u32 n = 0; list && n < 8; n++) list = ((FreeCell*)R_P(list))->next;
}
OUTLINE void end_turn(P site) {
  Turn& t = *(Turn*)site;
  i64 bytes = state.allocated - t.start, old = marked_bytes, grown = old - t.live;
  t.start = state.allocated;
  if (bytes + bytes / 16 < until_collection) return;
  B is_worth = grown > t.bar + (32 << 10) && (t.paid_at ? t.start >= t.paid_at : bytes > full_work / 8);
  if (!is_worth && 4 * until_collection > 3 * allowance) return;
  // There is no point in being early if a turn leaves all that it makes.
  if (!is_worth && survivors[true] > 192 && 8 * until_collection > allowance) return (void)(survivors[true] -= 2);
  // The turns of several loops may end at once.
  static i64 collected_at;
  if (collected_at != t.start) scrub_stack(), collect(BETWEEN_TURNS | is_worth * FULLY), scrub_stack();
  if (!is_worth) return;
  t.bar = 2 * (old - marked_bytes) > grown || !t.paid_at ? marked_bytes / 8 : 2 * grown;
  collected_at = t.start, t.live = marked_bytes, t.paid_at = t.start + full_work * 3 / 16;
}
