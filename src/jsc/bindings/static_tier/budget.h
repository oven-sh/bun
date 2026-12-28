// clang-format off
// Memory is taken on credit, by this heap and by malloc alike. Whoever uses that up calls "check_memory" first, and then collects if it may.
// So the process does not get nearer to its limit, or much larger than it has ever had to be, because of garbage in this heap.

// Goes on with the frames of the program, whatever those in between do with the frame pointer.
RARE void collect_below(u64 frame) {
  auto* link = (volatile u64*)__builtin_frame_address(0);
  u64 caller = *link;
  SetForScope skips(end_of_native, (P)(frame >> 32));
  *link = (u32)frame;
  collect(AMID_OBJECT | FULLY);
  *link = caller;
}
// Foreign code may be amid any change of its own data. So this must neither run the engine's collector nor let go of what is the engine's.
RARE void collect_for_foreign_code(void) {
  if ((u64)__builtin_frame_address(0) < HEAP) return collect_below(waiting_frame);
  NO_ROOT void* foreign_stack;
  switchStack(&foreign_stack, waiting_frame == AWAITS_ENGINE ? programStack : stackOfNative, [] {
    return collect_below(waiting_frame == AWAITS_ENGINE ? (u64)programStack + 8 * SAVED_FRAME : waiting_frame), foreign_stack;
  });
}
// Called by malloc, on any thread.
RARE void renew_credit(size_t coming) {
  SetForScope error(errno, errno);
  if (coming >> 40) return;
  if (!pthread_equal(pthread_self(), Natives::Memory::threadOfProgram)) return Natives::Memory::renewCreditOfThread(coming);
  if (is_in_malloc || is_collecting || has_finished) return;
  SetForScope is_inside(is_in_malloc, true);
  // The collection may have to wait, as with "may_relieve_later".
  if (is_feigned(64 + collections / 8, true)) return provoke_pressure(), waiting_frame && !HAS_WASM && collections % 4 ? collect_for_foreign_code() : (void)0;
  if (STRESSING && !getenv("BUN_STATIC_MEMORY_MB")) {
    if (stress.seed && waiting_frame && !HAS_WASM && (stress.credit += 100 * stress.effort) > 0 && !stress.below(8 + collections / 64)) collect_for_foreign_code();
    return;
  }
  if (NO_ROOT u64 calls; program.inspects && waiting_frame && !HAS_WASM && !(calls++, WTF::intHash((uint64_t)calls) % (4 + calls / 256))) return collect_for_foreign_code();
  check_memory(coming);
  if (!is_pressed || !waiting_frame || HAS_WASM || may_relieve_later()) return;
  collect_for_foreign_code();
  plan_credit(known_level, coming);
}
static void start_budget(void) {
  static constexpr void (*keeper)(size_t) = renew_credit;
  if (program.prebuilt == PREBUILDS) return;
  Natives::Memory::threadOfProgram = pthread_self(), mi_grant_credit(program.checking || program.inspects ? 0 : FIRST_CHECK), mi_set_gate(&keeper);
  if (Natives::Memory::workerCount) shorten_first_credit();
}
// The first look takes long for a short script. But a server, a worker, or a program with the engine, may have a limit below the first credit.
OUTLINE void shorten_first_credit(void) {
  constexpr i64 CREDIT = 1 << 20;
  if (!known_level.own && !program.checking && !program.inspects) fresh_bytes = i64_max(fresh_bytes, FIRST_CHECK - CREDIT), mi_grant_credit(CREDIT);
}
// Other threads wait for this.
RARE void make_room_for_threads(int64_t coming) { if (check_memory(coming); !has_finished && (is_pressed || is_engine_pressed)) relieve_for_clients(); }

// The engine cannot collect in malloc. So what it has, or keeps alive in this heap, has to be gone before, as soon as it would be in Bun.
// That is left to lull.h if the pause would be long. Returns the milliseconds until it has to be called again.
OUTLINE i64 until_joint_look(B has_ended) {
  NO_ROOT i64 due, began, cost, turns, activity;
  i64 now = Natives::Loop::coarseTime(), latest = BRIDGE.turns + until_collection, work = work_of_both();
  if (has_ended) cost = now - began, due = turns = 0, activity = latest;
  if (work > 16 << 20 || (i64)(pages_in_use() * PAGE + std::max<u64>(engine_size(), BRIDGE.held_bytes)) < (32 << 20) + 8 * work) return due = 0, NO_LULL;
  if (!due && (latest != activity || ++turns > 4)) due = now + i64_max(1000, 200 * cost);
  return began = now, due ? i64_max(due - now, 0) : NO_LULL;
}
static f64 collect_by_clock(void) {
  if (!Natives::Memory::hasServed && Natives::Loop::isServing()) Natives::Memory::hasServed = true, shorten_first_credit();
  if (!Natives::Memory::hasServed || !is_connected() || has_finished || STRESSING) return NO_LULL;
  if (i64 wait = until_joint_look(false)) return wait;
  return sys_wipe(), relieve_for_clients(), until_joint_look(true);
}
