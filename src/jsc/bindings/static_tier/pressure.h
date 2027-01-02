// clang-format off
// Near the limit of its container or machine, a process frees all that it can. See "Little memory" in DESIGN.md.

using MemoryLevel = Natives::Memory::Level;
// It does so when less than this is left.
NO_ROOT i64 pressure_bar;
// Garbage among live cells gives no memory back. So once that has got short, later collections come before its holes are used up. Otherwise 0.
NO_ROOT i64 ceiling_bytes;
// Whether the pressure leaves no time to wait for anything.
NO_ROOT B is_pressed_hard;
// The bytes that were about to be touched when it began.
NO_ROOT i64 pressing_bytes;
// Half of what is left may be used until the next time. The steps grow again beyond a limit that turns out to be none.
INLINE i64 bar_below(MemoryLevel level) { return level.left - i64_max(level.distance() / 2, level.reserve / 16); }
static void plan_credit(MemoryLevel level, i64 coming) {
  i64 room = level.left - pressure_bar, credit = i64_max((room - coming) / 4, 256 << 10);
  fresh_bytes = FIRST_CHECK - !feigns_pressure * credit, Natives::Memory::granted = level.own + room, Natives::Memory::mi_grant_credit(STRESSING || program.inspects ? 0 : credit);
}
// Neither this heap nor malloc can use what the other has freed. The runtime itself may call malloc amid a change of the pages.
static MemoryLevel give_back(i64 coming, B has_collected = false) {
  int error = errno;
  if (!is_in_malloc || waiting_frame || has_collected) {
    InHeap in_heap;
    if (outside) outside->purge();
    returned_pages = refilled_pages = 0, purge(), purge_spans();
  }
  mi_collect(true), errno = error;
  return Natives::Memory::measure(coming);
}
// The latest one, and how many bytes have been asked about since.
NO_ROOT MemoryLevel known_level;
NO_ROOT i64 asked_bytes;
// The least that the process has had since it has last collected for being idle.
NO_ROOT i64 least_own;
// See mortal.h. An idle program allocates nothing that could pay for it.
NO_ROOT B is_image_search_due;
constexpr i64 PLENTY = 8l << 30, LITTLE_MEMORY = 256 << 20;
static B is_near_limit(void) { return STRESSING && stress.seed ? stress.seed & 1 : Natives::Memory::isNearLimit(known_level); }
// A limit that the process is well beyond has turned out to be none.
static B is_known_not_to_fit(i64 bytes) { return known_level.reserve && known_level.left > -known_level.reserve && known_level.left < bytes; }
// About the bytes that collecting both heaps has to read.
static int64_t work_of_both(void) { return marking_work() + (is_connected() ? BRIDGE.realm->vm().heap.objectSpace().capacity() : 0); }
// The most that this process has had left since both heaps were last collected together.
NO_ROOT i64 most_left;
// If malloc has kept what that freed, only the engine's own count shows its growth. This is the least since then, or else 0.
NO_ROOT i64 least_engine_size;
// Whether nothing but the growth asks for the next time.
NO_ROOT B is_precaution;
// That cannot be done amid an allocation, and what has been gathered may be joined into a copy at once. So the garbage that they hold for each other
// has to go while twice the growth still fits. For text and bytes, that takes less time than the growth has.
static void review_growth(MemoryLevel level) {
  i64 left = level.left + level.others, growth = (most_left = i64_max(most_left, left)) - left;
  if (least_engine_size && is_connected()) least_engine_size = i64_min(least_engine_size, engine_size()), growth = i64_max(growth, engine_size() - least_engine_size);
  if (level.left > level.reserve && 2 * growth > level.left && is_connected() && growth > 4 * work_of_both())
    is_precaution |= !is_engine_pressed, is_engine_pressed = true, most_left = left, least_engine_size = 0;
}
static void begin_pressure(i64 coming, B is_hard) {
  is_pressed = true, is_precaution = false, is_engine_pressed = is_connected(), is_pressed_hard |= is_hard, pressing_bytes = coming;
  if (until_collection >= 0) allowance -= until_collection + 1, until_collection = -1;
}
static void start_feigning(void) { if ((feigns_pressure = getenv("BUN_STATIC_PRESSURE"))) fresh_bytes = FIRST_CHECK; }
// Wherever "check_memory" may just have been called.
RARE void provoke_pressure(void) {
  if (is_prebuilding || has_finished || is_collecting) return;
  if (STRESSING) stress.credit -= 50000;
  give_back(0), begin_pressure(0, collections % 2);
}
// See suspicion.h.
RARE B suspects_build_while_it_fits(MemoryLevel, i64 coming);
// Takes the bytes that are about to be touched. It only asks for collections, so it can be called anywhere.
RARE void check_memory(i64 coming) {
  if (is_feigned(8, true)) return provoke_pressure();
  // Under stress, a run has to be the same on any machine.
  if (is_prebuilding || has_finished || is_collecting || (STRESSING && !getenv("BUN_STATIC_MEMORY_MB"))) return;
  auto level = known_level = Natives::Memory::measure(coming);
  if (bale_count && level.reserve && level.left - coming < LITTLE_MEMORY && open_bales_in(0, UPPER)) level = known_level = Natives::Memory::measure(coming);
  least_own = i64_min(least_own, level.own), Natives::Memory::noteComing(coming);
  if (level.left > 2 * level.reserve || level.left < -level.reserve) ceiling_bytes = 0;
  memory_ends_first = level.reserve && level.room() > 0 && !is_short_of(level.room());
  Natives::Memory::isLittleLeft = has_little_memory = level.reserve && level.left < LITTLE_MEMORY;
  if (level.reserve) fit_outside_to(level.own + level.left);
  if (level.reserve && !level.hasMoreThan(PLENTY) && is_connected()) consider_scavenger();
  if (level.reserve) review_growth(level);
  pressure_bar = i64_min(level.reserve, i64_max(pressure_bar, bar_below(level)));
  if (level.reserve && level.left - coming < pressure_bar && (level = give_back(coming)).left - coming < pressure_bar + std::abs(pressure_bar) / 2) {
    begin_pressure(coming, level.left - coming < level.reserve / 4 || coming > level.left / 4);
    // The collection may have to wait.
    pressure_bar = i64_min(pressure_bar, bar_below(level));
  }
  if (level.reserve && suspects_build_while_it_fits(level, coming)) begin_pressure(coming, true);
  plan_credit(level, coming);
}
// For code that takes memory elsewhere, and cannot collect meanwhile.
RARE void expect_memory(i64 coming) { if (check_memory(coming); is_pressed) collect(AMID_OBJECT); }
// For what has a slower way that takes less.
RARE B has_memory_for(i64 bytes) {
  if (is_prebuilding || has_finished) return true;
  auto level = Natives::Memory::measure(bytes);
  return !level.reserve || level.room() - bytes > level.reserve || level.room() < 0;
}
// To measure here would make a server collect sooner.
RARE B lacks_memory_for_copy(i64 size) {
  if (STRESSING || !known_level.reserve) return STRESSING;
  i64 left = known_level.left + known_level.own - Natives::Memory::ownBytes();
  return left > -known_level.reserve && left - size < known_level.reserve;
}
// Before its cell is allocated, which may find the limit or collect.
RARE B may_lack_memory_for_copy(i64 size) { return !known_level.reserve || lacks_memory_for_copy(size); }
// At a limit, the kernel splits huge pages with holes by itself. That frees more than splinters.h does, since their pages of zeros go too.
static B leaves_splits_to_kernel(void) {
  if (!known_level.reserve || known_level.left > 4l << 30) return false;
  i64 own = Natives::Memory::ownBytes();
  return known_level.left + known_level.own - own < std::clamp<i64>(own, 64 << 20, 1 << 30);
}
// For what can stop halfway. Other threads and the kernel get the other half.
RARE i64 memory_to_spare(void) {
  if (STRESSING && stress.seed) return stress.below(4) ? PLENTY : stress.below(8 * PAGE);
  auto level = Natives::Memory::measure(state.used_pages * PAGE);
  return level.reserve && level.room() > -level.reserve ? i64_max(level.room() / 2, 0) : PLENTY;
}
// Bun's event loop would have started the thread that gives back what malloc has freed. One call of the engine can free gigabytes, however small its input.
RARE void consider_scavenger(B takes_much) {
  NO_ROOT B has_it;
  if (has_it || !program.has_system || is_launching) return;
  if (auto level = Natives::Memory::measure(16 << 20); (has_it = level.reserve && (takes_much ? level.left < PLENTY : !level.hasMoreThan(PLENTY))) && mi_on_thread_idle_start()) mi_on_thread_idle_end();
}
template<B may_measure> INLINE B is_much_of_memory(i64 bytes) {
  if (is_prebuilding || has_finished) return false;
  if (STRESSING && stress.seed) return stress.below(2);
  if (INSPECTOR_WANTS(TO_SHARE)) return true;
  if (may_measure && (asked_bytes += bytes) > i64_max(known_level.left / 16, 2 << 20)) known_level = Natives::Memory::measure(bytes), asked_bytes = 0;
  auto is_near = [&](i64 left) { return left > -known_level.reserve && left < i64_max(16 * bytes, 2 * known_level.reserve); };
  return known_level.reserve && (is_near(known_level.left) || is_near(known_level.room()));
}
RARE B is_much_memory(i64 bytes) { return is_much_of_memory<true>(bytes); }
// For a long text that grows. Room takes no memory until it is used, so it gets enough not to move again.
RARE u64 lasting_room(u64 length, u64 wide, u64 room) {
  if (!is_much_memory(length << wide) || known_level.left > (i64)(16 * length << wide)) return room;
  u64 most = std::min<u64>(i64_max(known_level.left + i64_min(known_level.beyond, 16 * length << wide) + known_level.reserve, 0) >> wide, TOO_LONG - 1 - length);
  if (length < MAX_LENGTH && lacks_pages_for(3 * (length + most) << wide)) most = std::min(most, MAX_LENGTH - 1 - length);
  // The more memory is left, the likelier the addresses run out first.
  while (most > room && lacks_pages_for(3 * (length + most) << wide)) most = most / 4 * 3;
  return most > room ? (has_lasting_room = true, most) : room;
}
RARE void review_engine_pressure(void) {
  mi_on_thread_idle();
  auto level = give_back(0);
  is_engine_pressed = level.left < level.reserve || is_feigned(2), pressure_bar = i64_min(level.reserve, bar_below(level));
}
// On the engine's stack, in the middle of a gift. It runs no code of either side.
RARE void collect_engine(void) {
  auto& vm = BRIDGE.realm->vm();
  if (!vm.currentThreadIsHoldingAPILock() || !vm.heap.hasAccess() || vm.heap.isDeferred() || vm.heap.currentThreadIsDoingGCWork()) return;
  for (auto& entry : BRIDGE.long_strings) forget_long(entry);
  vm.heap.collectNow(JSC::Sync, JSC::CollectionScope::Full);
  if (twins) free_spent_texts();
  review_engine_pressure();
}
// The number of collections after the last "collect_engine_too".
NO_ROOT u64 collected_too_at;
// After a collection of the program's heap, for static code that takes long to send its next message.
RARE void collect_engine_too(void) {
  if (is_relieving_both || is_in_malloc || (u64)__builtin_frame_address(0) >= HEAP) return;
  B was_pressed = std::exchange(is_pressed, false), has_collected = collect_both();
  if (is_pressed = was_pressed; has_collected) collected_too_at = collections, review_engine_pressure();
}
#include "ration.h"
RARE B may_relieve_later(void);
static B awaits_marks(void);
// What frees more than a collection does, but takes too long for each one. However seldom it comes otherwise, it has to be tried before memory runs out.
// That is once the reserve is in use, and again whenever half of what was left has gone.
struct LastResort {
  i64 bar;
  B is_due(MemoryLevel level, i64 left) {
    bar = i64_min(level.reserve, i64_max(bar ?: level.reserve, left / 2));
    B is_short = (level.reserve && level.left >= 0 && left < bar) || is_feigned(2);
    return is_short && !awaits_marks() && !may_relieve_later();
  }
  void put_off(i64 left) { bar = i64_max(left / 2, 1); }
  B comes(MemoryLevel level) { return is_due(level, level.left) && (put_off(level.left), true); }
};
// After the collection.
RARE void end_pressure(void) {
  if (is_engine_pressed) collect_engine_too();
  if (!is_in_malloc) purge_common_room(), Bun__StaticCodec__freeSpare();
  rest_tracing(), mi_on_thread_idle();
  auto level = give_back(0, true);
  if (is_in_malloc) known_level = level;
  else own_after_relief = level.own, is_over_ration = false;
  least_own = i64_min(least_own, level.own);
  // A hole only takes a cell of its own size, and only a move gives it back.
  NO_ROOT LastResort move;
  if (HAS_PARTS && move.comes(level)) is_move_needed = is_move_overdue = true;
  is_pressed = is_pressed_hard = false, pressure_bar = i64_min(level.reserve, bar_below(level)), plan_credit(level, 0);
}
OUTLINE B doubt_build(void);
// If that has not helped, what was dropped may hang on a dead object of the build. Returns whether to collect again for those.
RARE B suspects_build(B has_looked) {
  NO_ROOT LastResort look;
  auto level = Natives::Memory::measure(0);
  i64 left = level.left - pressing_bytes;
  // What would not fit whatever is freed may well stay untouched, and come again and again.
  if (!look.is_due(level, left) || has_looked || !((left + level.own >= 0 && suspect_build()) || doubt_build())) return pressing_bytes = 0, false;
  return look.put_off(left), true;
}
// See hosts.h. Calls the function with how many of these ids can be parked, if those are enough.
static void consider_parking(auto&& ids, u64 least, auto park) {
  Hosts& hosts = BRIDGE.hosts;
  auto* global = defaultGlobalObject(BRIDGE.realm);
  u64 count = 0;
  if (hosts.indexed < least || BRIDGE.has_addresses || global->m_napiEnvs.size()) return;
  if (global->internalModuleRegistry()->internalField(InternalModuleRegistry::Field::BunFFI).get().isObject()) return;
  hosts.structures[0] = BRIDGE.realm->typedArrayStructure(JSC::TypeUint8, false), hosts.structures[1] = global->JSBufferSubclassStructure();
  if (!Hosts::look_alikes) Hosts::look_alikes = new JSC::JSUint8Array*[2 * Hosts::MAX_PARKED + 2] {};
  for (u32 id : ids)
    if (u64 form = hosts.slots[id].has_object() ? hosts.form_of(hosts.slots[id].object) : 0; form && (count++, !Hosts::look_alikes[form])) JSC::gcProtect(Hosts::look_alikes[form] = hosts.make(form));
  // The identity of a weak key matters.
  JSC::MarkedArgumentBuffer keys;
  if (count < least || each_weak_key([&](JSC::JSCell* key) { if (key->type() == JSC::Uint8ArrayType) keys.append(key); }) > MAX_WEAK_KEYS || keys.hasOverflowed()) return;
  park(count);
}
RARE void park_hosts(void) {
  u64 least = STRESSING || program.inspects ? 1 : std::max<u64>(1 << 14, engine_size() >> 11);
  consider_parking(std::views::iota(0ul, BRIDGE.hosts.size()), least, [](u64 count) { BRIDGE.hosts.park(count, i64_max(known_level.left / 2, 4 << 20)); });
}
// Otherwise the engine would mark them again and again, and their index would outgrow the caches.
RARE void park_newcomers(void) {
  Hosts& hosts = BRIDGE.hosts;
  auto start = MonotonicTime::now();
  f64 work = processor_time(CLOCK_PROCESS_CPUTIME_ID);
  u64 count = hosts.newcomers.size(), parked = 0;
  consider_parking(hosts.newcomers, count / 4, [&](u64) { parked = hosts.park_newcomers(); });
  // Waiting for the collector's threads is a cost of parking, but waiting for a processor is not.
  Seconds took = std::min(MonotonicTime::now() - start, Seconds::fromMilliseconds(processor_time(CLOCK_PROCESS_CPUTIME_ID) - work));
  // A single collection may have been a full one, or have come too late.
  hosts.failures = STRESSING || took.microseconds() < parked ? 0 : i64_min(hosts.failures + 1, 10);
  hosts.skipped = count * ((1 << hosts.failures) / 8), hosts.newcomers.shrink(0);
  // Those that came first or were missed take a full collection.
  if ((hosts.parked_young += parked) > hosts.size() / 2 + engine_size() / 64 && hosts.indexed > 1 << 15) hosts.parked_young = 0, park_hosts();
}
INLINE B is_marking_long(void);
// On the engine's stack, between two messages. Each heap may be holding the garbage of the other.
RARE void relieve_both(void) {
  if (BRIDGE.page_limit == UINT64_MAX || BRIDGE.start) return;
  u64 limit = std::exchange(BRIDGE.limit, UINT64_MAX);
  B was_precaution = std::exchange(is_precaution, false) && is_engine_pressed;
  i64 engine_before = engine_size(), pages_before = pages_in_use();
  BRIDGE.page_limit = UINT64_MAX, is_relieving_both = true;
  // The pressure outlasts "collect_engine_too" if the data is alive. But all of a large heap is not marked twice in a row.
  B is_repeated = is_marking_long() && collected_too_at == collections;
  park_hosts(), collect_jointly(!is_repeated * OLD_IN_PROGRAM | OLD_IN_ENGINE | SWEEPING, ON_REQUEST), BRIDGE.releases_left = INT64_MAX;
  BRIDGE.limit = limit, BRIDGE.page_limit = next_page_limit(), is_relieving_both = is_engine_pressed = false, most_left = least_engine_size = 0;
  if (twins) free_spent_texts();
  // The garbage was the engine's, which has gathered too little to need more than is left. It would only fault the same memory in again.
  // But the holes may not suit another kind of load. So this has to repeat itself, and a server takes no such risk.
  NO_ROOT u64 repeats;
  i64 size = engine_size();
  repeats = was_precaution && !is_pressed && engine_before - size > 8 * (i64)PAGE * std::abs(pages_before - (i64)pages_in_use()) ? repeats + 1 : 0;
  if (repeats > 1 && !Natives::Loop::isServing() && has_memory_for(2 * size)) return (void)(least_engine_size = size);
  end_pressure();
  // As in "collect_from". A server may never get there while memory is short.
  if (suspects_build(false)) begin_pressure(0, false);
}

RARE void run_parser(size_t length, const std::function<void()>&);
RARE MemoryLevel level_under_limit(void);
static MemoryLevel level_of_heap(void) {
  if (UNLIKELY(lean.is_on)) if (auto level = level_under_limit(); last_heap_end() < HEAP_END || level.left < level.reserve) return level;
  return { room_in_heap() - (i64)WANTED_ROOM / 8, STRESSING ? 0 : (i64)WANTED_ROOM / 2, true };
}
// Between two events. See StaticRelief.h.
RARE void relieve_for_clients(void) {
  InHeap in_heap;
  if ((u64)__builtin_frame_address(0) < HEAP) is_pressed = true, is_engine_pressed = is_connected(), collect(AMID_OBJECT);
  else {
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
    if (!scope.exception()) relieve_both(), scope.clearExceptionExceptTermination();
  }
  if (lean.is_on) makes_room_beside_heap(2 * level_under_limit().reserve);
  if (auto heap = level_of_heap(); heap.left < heap.reserve) evict_strings();
}
// Without rest.h, garbage stays for as long as a program waits. Another process could take the memory, or the limit be lowered, faster than it would notice.
// So where memory is scarce, it collects once if it has taken a quarter of what was left, and then mostly waits.
static B is_idle_after_growth(void) {
  NO_ROOT f64 spent;
  NO_ROOT MonotonicTime since;
  if (program.has_system || !known_level.reserve || !known_level.isScarce() || known_level.left < 0 || known_level.own - least_own < i64_max(known_level.left / 3, known_level.reserve)) return since = {}, false;
  auto now = MonotonicTime::now();
  if (since && now < since + 1.5_s) return false;
  auto from = std::exchange(since, now);
  f64 before = std::exchange(spent, thread_time());
  return from && spent - before < (now - from).milliseconds() / 50 && (least_own = known_level.own, is_image_search_due = true);
}
// Between two turns of the engine. The next allocation may be far off.
RARE void check_and_collect(void) { if (check_memory(0); !has_finished && (is_pressed || is_engine_pressed || (is_pressed = is_idle_after_growth()))) relieve_for_clients(); }
// Amid a turn, where the engine could have called the program.
RARE void collect_if_pressed(void) { if (is_pressed && !has_finished) relieve_for_clients(); }
// A handle keeps its chunk until the next sweep. So those of a fast peer would get old in the engine, and wait for a full collection.
NO_ROOT struct { i64 least, credit, delay, last_time; } read_chunks;
constexpr i64 LEAST_CHUNKS = 1 << 20;
static bool have_chunks_piled_up(void) {
  if (!is_connected()) return false;
  read_chunks.least = i64_min(read_chunks.least, BRIDGE.held_bytes);
  return (i64)BRIDGE.held_bytes - read_chunks.least > LEAST_CHUNKS;
}
// Between two reads, where none is in use unless the program keeps it. Takes how many bytes the next read will find.
RARE void release_chunks(int waiting) {
  auto& [least, credit, delay, last_time] = read_chunks;
  i64 before = BRIDGE.held_bytes, piled = before - std::exchange(least, before);
  // Only input pays for a sweep. If there is little, the bytes have come from elsewhere. The first few sweeps are slow.
  credit = i64_min(credit + i64_min(piled, 16l * waiting), 32 << 20);
  if (waiting < 8 << 10 || credit < -8 * LEAST_CHUNKS) return;
  f64 start = thread_time();
  if ((u64)__builtin_frame_address(0) >= HEAP && !has_finished && BRIDGE.is_program_waiting && !BRIDGE.start) {
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
    if (!scope.exception()) call_part(PART(Request), { JSC::jsNumber((i32)SWEEP_OP) }), scope.clearExceptionExceptTermination();
  }
  // Decrypting 8 bytes takes a few nanoseconds. A single slow sweep has brought on a full collection, which has its own pace.
  i64 took = 1e6 * (thread_time() - start);
  least = BRIDGE.held_bytes, credit -= 8 * i64_min(took, std::exchange(last_time, took));
  // Ever more seldom while it is in vain.
  delay = 2 * (before - least) < piled ? i64_min(2 * delay + LEAST_CHUNKS, 64 << 20) : 0, credit -= delay;
}
// See lull.h.
constexpr i64 NO_LULL = 1 << 30;
OUTLINE f64 collect_in_lull(void);
NO_ROOT struct Scout* scout;
// Then each turn has a tiny slice, and nothing comes of them.
static B tests_scouts(void) { return STRESSING && stress.seed % 4 == 3; }
using Natives::Memory::mi_grant_credit, Natives::Memory::mi_set_gate;
static void sys_wipe(void);
static f64 until_ebb(f64 wait);
#include "budget.h"
static f64 sys_lull(void) {
  InHeap in_heap;
  NO_ROOT f64 wait;
  if (watch_paging(); (UNLIKELY(is_over_ration) || is_feigned(8, true)) && !has_finished) relieve_for_clients(), is_over_ration = false;
  wait = collect_by_clock();
  wait = std::min<f64>((known_level.reserve && known_level.left < 4l << 30) || scout || tests_scouts() ? collect_in_lull() : NO_LULL, wait);
  return until_split(until_end_of_refills(until_end_of_spell(until_ebb(wait))));
}
RARE void tell_of_descriptors(void);
static constexpr Natives::Memory::Runtime MEMORY_RUNTIME { level_of_heap, [] { return (size_t)i64_min(MAX_BYTES, TOO_LONG) - 1; }, [](size_t size) -> bool { InHeap in_heap; return has_room_for_copy(size, false); }, [] { check_memory(0); }, relieve_for_clients, lend_room, hand_over_long, check_and_collect, collect_if_pressed, run_parser, sys_lull, tell_of_descriptors, []() -> size_t { return is_connected() ? BRIDGE.realm->vm().heap.objectSpace().capacity() : 0; }, make_room_for_threads, have_chunks_piled_up, release_chunks, []() -> size_t { return still_allowed().least(); } };
