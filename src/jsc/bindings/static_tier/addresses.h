// clang-format off
// Under a limit, this heap and malloc take from the same addresses. What one has free or dead is of no use to the other until it has been unmapped,
// and a dead string of the engine may be all that keeps a cell. So neither gives up before the other has made way. See lean.h and growth.h.
//
// - Before this heap refuses, it has the engine collected, and malloc unmaps what is free.
// - Before malloc fails, this heap is collected, and vacates what is free.
// - The engine cannot collect in malloc. So it does before its turn, once much of the room is gone, and as soon as it can once all is.
// - A long block that fails may throw, and the program may go on. So it must not take the last room, however much was made for it.

// That room is mapped, in pieces which any thread can give to what cannot fail.
NO_ROOT std::atomic<void*> spare_pieces[8];
NO_ROOT u64 spare_piece_size;
// The turn of the bridge in which a piece last went for what may have thrown, or 0 once all are back and a few turns have passed.
NO_ROOT u64 turn_of_error;
static u64 spare_count(void) { return std::ranges::count_if(spare_pieces, [](void* piece) { return piece; }); }
static i64 spare_room(void) { return spare_count() * spare_piece_size; }
static B is_spare_room_in_use(void) { return spare_piece_size && spare_count() < std::size(spare_pieces); }
RARE B gives_spare_piece(void) {
  for (auto& each : spare_pieces) if (void* piece = each.exchange(nullptr)) return munmap(piece, spare_piece_size), true;
  return false;
}
// For a cell or a copy. Those could use up all of it before anything throws, so the next long string from the engine may have to.
RARE B lends_spare_piece(void) { return gives_spare_piece() && (turn_of_error = BRIDGE.turns, BRIDGE.has_borrowed_room = true); }
RARE void map_spare_pieces(u64 count) {
  SetForScope keeps(errno, +errno);
  for (auto& each : spare_pieces)
    if (!each && spare_count() < count)
      if (void* piece = mmap(0, spare_piece_size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0); piece != MAP_FAILED) each = piece, growth.looked_at = {};
}
// The engine maps its cells, its code and the stacks of its threads without asking. So half goes back for whatever comes after an error.
static void give_half_of_spare_room(void) { for (u64 count = (spare_count() + 1) / 2; count--;) gives_spare_piece(); }
static void with_room_to_collect(auto collection) {
  u64 count = spare_count();
  while (!makes_room_beside_heap(0) && gives_spare_piece()) {}
  collection(), map_spare_pieces(count);
}

// What either could have without a collection.
RARE i64 room_under_limit(void) { return look_at_limits(), growth.left + vacate(UNLIMITED, true) + mi_unmap_free_groups(true); }
// Whether so many bytes would leave too little.
RARE B would_exhaust_limit(u64 bytes) {
  if (STRESSING && stress.seed) return !stress.below(4);
  return look_unless_recent(1_ms), growth.left < 4 * (bytes + LEAST_LEFT) && room_under_limit() < (i64)bytes + LEAST_LEFT;
}
// Takes how much of the spare room to count on.
RARE B lacks_room_for_mark_stack(i64 spare) {
  u64 size = needed_mark_stack();
  return size > mark_stack_size && room_under_limit() + spare + mark_stack_size < grown_mark_stack(size) + !mark_stack * SEGMENT;
}
// Of what a native has. The original may have taken the room that a collection needs.
RARE B has_room_for_copy(u64 size, B is_text) {
  B may_collect = !lean.is_on || !lacks_pages_for(size + ROOM_FOR_ERROR) || room_under_limit() + i64(spare_room()) > i64(needed_to_collect() + HUGE_PAGE);
  return (may_collect && (is_text ? has_room(size) : has_room_for_bytes(size))) || fits_if_needed(size);
}
// A collection ends the program if it finds no memory for itself, so none of these starts with less.
// The engine's stack takes all the elements of an array at once, and there are the lists of joint.h.
// It has an entry for each cell at most, however large that is. This takes them for 32 bytes, so a list of strings may need twice as much.
static i64 most_for_marking_engine(void) {
  auto& space = BRIDGE.held.heap->objectSpace();
  return space.blocks().set().size() * JSC::MarkedBlock::blockSize / 4 + 8 * space.preciseAllocations().size();
}
// It seldom needs much unless there are wide lists or maps. This samples the long cells for references, those of dead ones too.
RARE i64 likely_for_marking_engine(void) {
  auto& heap = *BRIDGE.held.heap;
  // Its lists may be changing. With that set, it calls malloc before it has noted where a cell has moved.
  if (is_in_malloc || has_finished || !heap.hasAccess() || heap.mutatorState() != JSC::MutatorState::Running || heap.objectSpace().preciseAllocationSet()) return most_for_marking_engine();
  using Cage = JSC::MarkedBlockCage;
  auto is_narrow_reference = [&](u32 index) { return index >= Cage::minIndex && heap.objectSpace().blocks().set().contains(JSC::MarkedBlock::blockFor(Cage::decode(heap.cage().base(), index))); };
  // Whole entries of a map or a set.
  constexpr i64 SAMPLE = 6;
  i64 count = 0;
  for (auto* each : heap.objectSpace().preciseAllocations()) {
    i64 samples = i64_min(each->cellSize() >> 15, 256);
    if (samples < 4) continue;
    i64 step = each->cellSize() / 8 / samples;
    for (auto* words = (JSC::EncodedJSValue*)each->cell() + step / 2; samples--; words += step)
      for (i64 n = 0; n < SAMPLE; n++) {
        if (!words[n] || words[n] == words[n - SAMPLE]) continue;
        if (JSValue::decode(words[n]).isCell()) count += step / SAMPLE;
        else if (each->attributes().cellKind == JSC::HeapCell::JSCell) count += (is_narrow_reference(words[n]) + is_narrow_reference(words[n] >> 32)) * step / SAMPLE;
      }
  }
  if (auto* maps = heap.weakMapSpace<JSC::SubspaceAccess::Concurrently>()) maps->forEachMarkedCell([&](JSC::HeapCell* map, auto) { count += static_cast<JSC::JSWeakMap*>(map)->size(); });
  return i64_min(9 * count, 2 * most_for_marking_engine());
}
static i64 least_to_collect_both(void) { return needed_to_collect() + 64 * BRIDGE.wrappers.size() + 32 * BRIDGE.hosts.size() + (1 << 20); }
RARE B is_likely_to_suffice(i64 room) {
  i64 left = room + spare_room() - least_to_collect_both();
  return left > 2 * most_for_marking_engine() || (left > 0 && left > likely_for_marking_engine());
}
// It may also have to start threads.
static i64 needed_to_collect_both(void) { return least_to_collect_both() + most_for_marking_engine() + (2 << 20); }
static B suffices_to_collect_both(i64 room) { return room + spare_room() > needed_to_collect_both() && is_likely_to_suffice(room); }
// Few collections need the most. So a program that has gone on after an error, and has used up most of the spare room, takes that chance.
// Otherwise nothing that it drops would ever be freed.
static B is_last_chance_to_collect(i64 room) {
  return turn_of_error && spare_count() < std::size(spare_pieces) / 2 && is_likely_to_suffice(room);
}
// See "is_room_behind_build". It may collect whatever the first one has.
NO_ROOT B is_second_attempt;
// Takes a collection that returns whether it has helped. A program may go on asking for too much, so those in vain only get a tenth of the time.
static B unless_in_vain(auto collection) {
  NO_ROOT MonotonicTime paid_at;
  NO_ROOT B has_collected;
  auto start = MonotonicTime::now();
  if (!(has_collected = start >= paid_at || (is_second_attempt && has_collected))) return false;
  return collection() || (paid_at = std::max(paid_at, start - 1_s) + (MonotonicTime::now() - start) * 10, false);
}

static B fits_beside_malloc(u64 bytes) { return unmap_free_groups(), look_at_limits(), !lacks_pages_for(bytes); }
static B fits_after_collecting_both(u64 bytes) { return with_room_to_collect([] { collect_both(); }), fits_beside_malloc(bytes); }
// As "is_last_chance_to_collect". That never comes if only this heap goes on after the engine's error, since it is refused before it uses any spare room.
RARE B gets_pages_after_error(u64 bytes) {
  if (!turn_of_error || is_in_malloc || !is_connected() || has_finished || (u64)__builtin_frame_address(0) >= HEAP) return false;
  if (bytes >= engine_size() || !is_likely_to_suffice(room_under_limit() + needed_to_collect())) return false;
  auto fits = [&] { return fits_after_collecting_both(bytes); };
  // The collections that led up to the error were all in vain, so the first one after it does not wait for those.
  // It has a share of its own, since a peer can cause one error after another.
  NO_ROOT u64 last_error;
  // A second attempt uses the same share as the first, or it would never have to wait.
  NO_ROOT B is_new_error;
  if (!is_second_attempt) is_new_error = std::exchange(last_error, turn_of_error) != turn_of_error;
  return is_new_error ? unless_in_vain([&] { return fits(); }) : unless_in_vain(fits);
}
// For this heap, once a collection of its own has not helped.
RARE B gets_pages_from_malloc(u64 bytes) {
  if (!lean.is_on || is_in_malloc) return false;
  if (fits_beside_malloc(bytes)) return true;
  if (!is_connected() || has_finished) return false;
  // As with "collect", not on the engine's stack. That is amid a message, whose cells may have no roots yet. See "program_has_room".
  // This heap has just had what its own part takes.
  B may_collect = (u64)__builtin_frame_address(0) < HEAP && suffices_to_collect_both(room_under_limit() + needed_to_collect()), has_collected = false;
  if (may_collect && unless_in_vain([&] { return has_collected = true, fits_after_collecting_both(bytes); })) return true;
  // It may go as far as small cells would, look by look. Otherwise it could not get back what it has vacated for malloc.
  // But it does not grow by both the spare room and the groups of malloc, or the engine could hardly go on after an error.
  u64 for_engine = vacant_bytes ? 0 : i64_min(spare_room(), taken_from_malloc);
  if (!is_beyond_limit(bytes + ROOM_FOR_ERROR, needed_to_collect() + LEAST_LEFT + bytes / 16 + for_engine) && fits_if_needed(bytes)) return true;
  return !has_collected && gets_pages_after_error(bytes);
}

// The engine paces itself by its own heap, so a single call may take all the room while most of that is garbage.
// A heap of many cells is left to itself. It may need more for marking than all the spare room, and the engine collects it once no cell fits.
static B has_few_cells(void) { return most_for_marking_engine() < LEAST_LEFT; }
// Hardly more than it starts with, which is a block for each kind of cell. Those are larger on ARM64.
static B has_hardly_any_cells(void) { return most_for_marking_engine() < i64((3 << 20) + 64 * JSC::MarkedBlock::blockSize) / 4; }
// Only the program's thread gets here, or the collector's while that one is stopped.
struct Urging final : JSC::HeapObserver {
  JSC::Heap& heap = *BRIDGE.held.heap;
  enum : u8 { IDLE, ASKED, BEGUN } step = IDLE;
  // Whether the engine is to wait for the collection that begins. Otherwise it goes on allocating, and leaves the rest to another thread.
  B halts = false;
  // The spare pieces that have made way for the collection that is under way.
  u8 lent = 0;
  // The scope has no members, but would still link if it got some. The engine has its own std::optional of it, so this must be another type.
  struct WithoutHelpers { JSC::AOT::RuntimeHooks::NoHelperThreadsScope scope; std::max_align_t room[4]; };
  std::optional<WithoutHelpers> without_helpers;

  // In malloc. A full collection comes with the next cell that could bring one on.
  void ask(void) {
    if (step || is_collecting || has_finished || !heap.hasAccess() || heap.mutatorState() == JSC::MutatorState::Collecting) return;
    step = ASKED, overdraw(heap, true);
  }
  void willGarbageCollect(void) final {
    if (step == ASKED && heap.collectionScope() == JSC::CollectionScope::Full) step = BEGUN, halts = true;
    if (!pthread_equal(pthread_self(), Natives::Memory::threadOfProgram)) return;
    i64 room = still_allowed().least();
    // Any other has malloc fail first, which makes more way.
    while (step && room < 2 << 20 && gives_spare_piece()) lent++;
    // The threads for a collection keep megabytes, for their stacks and their pages of malloc. A small heap is quickly marked without them.
    // But a single thread may pile all the values of a linked list on its stack.
    B is_alone = has_hardly_any_cells() ? room < 3 * LEAST_LEFT : has_few_cells() && room < LEAST_LEFT / 2 && (step || room + spare_room() > most_for_marking_engine());
    if (is_alone || (STRESSING && stress.seed && stress.below(2))) halts = true, without_helpers.emplace();
  }
  // By now it has set how much may be allocated meanwhile.
  void did_begin_marking(void) { if (std::exchange(halts, false)) overdraw(heap, false); }
  void didGarbageCollect(JSC::CollectionScope) final { halts = false; }
  // Where the engine itself sweeps if memory is short.
  void finish(void) {
    without_helpers.reset();
    // Each error takes half of the spare room, and a single call may have many.
    if (!step && !is_spare_room_in_use()) return;
    SetForScope keeps(errno, +errno);
    if (step && !BRIDGE.joint) heap.sweepSynchronously(), mi_unmap_free_groups(false);
    // The engine maps its cells without asking, so some room stays free. Those pieces that malloc has taken only come back beside megabytes, which bounds the collections.
    i64 room = still_allowed().least(), bytes = i64_max(i64_min(std::exchange(lent, 0) * spare_piece_size, room - (256 << 10)), room - LEAST_LEFT / 2);
    if (spare_piece_size && bytes > 0 && (step || room > 2 * LEAST_LEFT)) map_spare_pieces(spare_count() + bytes / spare_piece_size);
    step == ASKED ? overdraw(heap, true) : void(step = IDLE);
  }
};
NO_ROOT Urging* urging;
RARE void start_urging(void) {
  urging = new Urging, urging->heap.addObserver(urging);
  urging->heap.addGCCompletionCallback({ [](JSContextGroupRef, void*) { urging->finish(); } });
}
RARE void halt_urged_engine(void) { urging->did_begin_marking(); }
// Before the program's thread takes a spare piece for malloc. If the rest may not do for a collection, that waits for the last chance.
// Even that is not taken if the rest is unlikely to hold the mark stack. The program may well do with it.
static void urge_engine(void) {
  if (!urging || !spare_count() || !has_few_cells()) return;
  if (spare_room() > most_for_marking_engine() + (3 << 20) || (spare_count() <= std::size(spare_pieces) / 2 && spare_room() > likely_for_marking_engine())) urging->ask();
}

static void vacate_for_malloc(size_t bytes, B collects) {
  // The runtime itself may call malloc amid a change of the pages.
  if (bytes >> 40 || !waiting_frame || is_in_malloc || is_collecting || has_finished) return;
  SetForScope is_inside(is_in_malloc, true);
  // If it is going to fail anyway, the pages are better left to the program, which may catch that.
  static constexpr auto vacates = [](u64 bytes) {
    InHeap in_heap;
    return room_under_limit() > (i64)bytes && (makes_room_beside_heap(bytes), true);
  };
  auto frees = [](u64 bytes) -> B { return collect_for_foreign_code(), vacates(bytes); };
  if (!collects) return (void)vacates(bytes);
  i64 needed = needed_to_collect() + (1 << 20);
  // The first collection of a small heap would take more of the spare room for its stack than it could free.
  i64 spare = i64(pages_in_use() * PAGE) < needed && lacks_room_for_mark_stack(0) ? 0 : spare_room();
  if (!HAS_WASM && room_under_limit() + spare > needed && !lacks_room_for_mark_stack(spare)) unless_in_vain([&] { return frees(bytes) || is_room_behind_build(bytes, frees, true); });
}
// Called by malloc, on any thread, for as long as it fails and this returns true.
RARE bool make_way_for_malloc(size_t bytes, u32 attempt) {
  SetForScope error(errno, errno);
  B is_for_program = pthread_equal(pthread_self(), Natives::Memory::threadOfProgram);
  if (!attempt) return mi_unmap_free_groups(false), true;
  if (attempt <= 2 && is_for_program) return vacate_for_malloc(bytes, attempt == 2), true;
  // Not "mayBeGCThread", which allocates on a thread that the engine does not know.
  auto* thread = is_connected() ? Thread::currentMayBeNull() : nullptr;
  // Malloc is not told which blocks may fail.
  B is_for_collector = is_for_program ? is_collecting || (is_connected() && BRIDGE.realm->vm().heap.mutatorState() == JSC::MutatorState::Collecting) : thread && thread->gcThreadType() != GCThreadType::None;
  if (bytes <= MAX_SMALL && is_for_program) urge_engine();
  if (bytes <= MAX_SMALL || is_for_collector) return gives_spare_piece();
  if (is_for_program && the_bridge && BRIDGE.may_borrow_room) return lends_spare_piece();
  // Some callers try another way instead of throwing.
  if (is_for_program && is_spare_room_in_use()) BRIDGE.has_borrowed_room = true;
  if (is_for_program && spare_count()) turn_of_error = BRIDGE.turns;
  return give_half_of_spare_room(), false;
}
RARE void start_making_way(void) {
  static constexpr bool (*helper)(size_t, u32) = make_way_for_malloc;
  if (program.prebuilt != PREBUILDS) Natives::Memory::mi_set_on_failure(&helper);
}

// The most room since the engine was last collected for this, and since both heaps were in full.
NO_ROOT i64 most_room, most_room_since_full;
static i64 note_room_under_limit(void) {
  i64 room = room_under_limit();
  return most_room = i64_max(most_room, room), most_room_since_full = i64_max(most_room_since_full, room), room;
}
// After this heap has mapped pages. Small cells cannot be refused, and may take the rest before the engine's next turn.
RARE void review_room_of_heap(void) {
  if ((3 * (i64)growth.left >= most_room_since_full && (i64)growth.left >= LEAST_LEFT) || !is_connected() || has_finished || is_collecting) return;
  i64 room = note_room_under_limit();
  if (room >= LEAST_LEFT && (3 * room >= most_room_since_full || !suffices_to_collect_both(room))) return;
  // In the end it is this or running out, and mortal.h does without its bits.
  most_room = most_room_since_full = room, begin_pressure(0, true), is_engine_pressed = suffices_to_collect_both(room + needed_for_bits());
}
// The copy of a long string that is alive stays, or to make it again would lead to the next collection.
RARE void collect_for_room(u32 extent) {
  for (auto& entry : BRIDGE.long_strings) if (entry.string && entry.text.impl()->isExternal()) forget_long(entry);
  with_room_to_collect([&] { BRIDGE.keeps_long_strings = true, collect_jointly(extent | SWEEPING, AMID_OBJECT), BRIDGE.keeps_long_strings = false; });
  for (auto& entry : BRIDGE.long_strings) if (!entry.string && !entry.is_used_by_engine()) forget_long(entry);
}
// Where this heap lacks pages, and before a full collection. It may only have a few megabytes left to go round, since it cannot get back all that it has vacated.
RARE B gets_pages_from_young(u64 bytes) {
  if ((u64)__builtin_frame_address(0) >= HEAP || is_in_malloc || is_collecting || !is_connected() || has_finished) return false;
  if (marking_work() < i64_max(16 << 20, 16 * bytes) || !suffices_to_collect_both(room_under_limit() + needed_for_bits())) return false;
  // A collection of this heap alone keeps all that the engine has had, so the room that it leaves is no reason for a full one.
  NO_ROOT B is_full_next;
  if (full_at < 0 && !is_full_next) full_at = INT64_MAX;
  if (collect_for_room(0), is_full_next = full_at < 0; lacks_pages_for(bytes)) return false;
  if (NO_ROOT u32 tries; ++tries % 64) return true;
  // Old garbage may free much more.
  auto frees_more = [bytes, used = state.used_pages] { return collect(AMID_OBJECT | FULLY), state.used_pages + 4 * bytes / PAGE < used; };
  // With room for only a few cells, nearly each would take a collection.
  if (!unless_in_vain(frees_more) && idle_bytes() < HUGE_PAGE && lacks_pages_for(MB) && room_under_limit() > LEAST_LEFT + 2 * (i64)HUGE_PAGE) maps_pages_if_needed(MB / PAGE);
  return !lacks_pages_for(bytes);
}
// Before a long string crosses from the engine. It only says so once, since malloc may have room by now that it cannot unmap.
RARE B cannot_return_room(void) {
  auto can = [] { return room_under_limit() + spare_room() > i64(std::size(spare_pieces) * spare_piece_size + HUGE_PAGE); };
  B is_returned = can() || (suffices_to_collect_both(room_under_limit()) && (suspect_build(), collect_for_room(OLD_IN_PROGRAM | OLD_IN_ENGINE), can()));
  if (is_returned) map_spare_pieces(std::size(spare_pieces));
  return BRIDGE.has_borrowed_room = false, !is_returned;
}
// The next review comes once this heap uses more pages, the engine has allocated more bytes, or a message takes more.
NO_ROOT u64 pages_of_next_review, bytes_of_next_review, message_of_next_review;
// Takes the bytes that the message is about to take.
RARE void review_room_of_engine(u64 coming) {
  constexpr u32 FULL = OLD_IN_PROGRAM | OLD_IN_ENGINE;
  // The spare room can hold the bits. Otherwise a large heap would never leave enough.
  i64 room = note_room_under_limit(), gone = most_room - room, wanted = needed_to_collect_both() + coming - i64_min(spare_room(), needed_for_bits());
  auto gain_of = [&](u32 extent) {
    collect_for_room(extent);
    if (most_room = 0; extent == FULL) most_room_since_full = 0;
    i64 before = std::exchange(room, note_room_under_limit());
    return room - before;
  };
  // After an error, the program may drop something at any time, and mostly does at once.
  // But one that leaves much room has only refused too large a size, which a peer can ask for again and again.
  // The garbage of the call that threw may bring the spare room back before anything has been dropped.
  B has_just_thrown = turn_of_error && BRIDGE.turns - turn_of_error < 4;
  if ((has_just_thrown || is_spare_room_in_use()) && room < i64(pages_in_use() * PAGE + engine_size()) + 3 * LEAST_LEFT) {
    auto helps = [&] { return (suffices_to_collect_both(room + needed_for_bits()) || is_last_chance_to_collect(room + needed_for_bits())) && (suspect_build(), gain_of(FULL) > LEAST_LEFT); };
    has_just_thrown && room < 3 * LEAST_LEFT ? helps() : unless_in_vain(helps);
    gone = most_room - room;
  }
  if (2 * gone > room - wanted && gone > i64_max(room / 8, 1 << 20) && suffices_to_collect_both(room)) {
    // After a third, old cells are only marked where the growth has paid for it. If that leaves two thirds gone, all of them are.
    gain_of((4 * marking_work() < gone) * OLD_IN_PROGRAM | (4 * (work_of_both() - marking_work()) < gone) * OLD_IN_ENGINE);
    if (gone = most_room_since_full - room; gone > i64_max(2 * (room - wanted), room / 8)) unless_in_vain([&] {
      // A few pieces of this heap do not count. A single cell may keep one, and that can still be collected once malloc fails.
      auto free_pieces = [] { return i64(vacant_bytes + vacate(UNLIMITED, true)); };
      auto helps = [&] {
        i64 before = free_pieces(), gain = gain_of(FULL);
        return gain - std::clamp<i64>(free_pieces() - before, 0, 2 * LEAST_LEFT) > gone / 8;
      };
      return helps() || (suffices_to_collect_both(room) && suspect_build(true) && helps());
    });
  }
  if (!spare_piece_size && room > 4 * LEAST_LEFT) spare_piece_size = std::clamp<u64>(room / 64, MB, 8 * MB) / std::size(spare_pieces) & -PAGE;
  if (room > 2 * LEAST_LEFT) map_spare_pieces(std::size(spare_pieces)), BRIDGE.has_borrowed_room = false, turn_of_error = has_just_thrown ? turn_of_error : 0;
  u64 step = i64_max(room / 32, 128 << 10);
  pages_of_next_review = state.used_pages + step / PAGE, bytes_of_next_review = BRIDGE.realm->vm().heap.totalBytesAllocated() + step, message_of_next_review = coming + step;
}
static B is_room_to_be_reviewed(u64 coming_pages) { return state.used_pages + coming_pages > pages_of_next_review || BRIDGE.realm->vm().heap.totalBytesAllocated() > bytes_of_next_review; }
static void provoke_review(void) {
  if (STRESSING && stress.seed && urging && !stress.below(16 + BRIDGE.turns / 64)) urging->ask();
  if (STRESSING && stress.seed && !stress.below(16 + BRIDGE.turns / 64)) collect_for_room(stress.below(2) * OLD_IN_PROGRAM | stress.below(2) * OLD_IN_ENGINE), unmap_free_groups();
}
// The first large cell after a turn is likely to be for the next message. A review with that would make it old, and then only a full collection could free it.
OUTLINE void review_room_before_cell(i64 bytes) {
  NO_ROOT u64 turns;
  if (!is_connected() || std::exchange(turns, BRIDGE.turns) == BRIDGE.turns) return;
  if ((u64)__builtin_frame_address(0) >= HEAP || is_collecting || has_finished || !can_engine_collect()) return;
  provoke_review();
  if (u64 pages = bytes / PAGE + 2; bytes <= i64_min(marking_work(), LEAST_LEFT / 2) && is_room_to_be_reviewed(pages)) review_room_of_engine(2 * bytes), pages_of_next_review += pages;
}
OUTLINE void make_room_for_message(void) {
  if (!BRIDGE.realm) return make_room_for_engine();
  if (has_finished) return;
  u64 coming = 0;
  for (u64 n = BRIDGE.start; n < BRIDGE.outgoing.size(); n++) {
    P s = BRIDGE.outgoing[n].pointer;
    if ((u64)s < HEAP || TAG(s) != STRING_TAG || LIKELY(LEN(s) < 1 << 18)) continue;
    // Nothing collects for it once the message is being read.
    if (is_sum(s) && lacks_pages_for(size_when_flat(s)) && !flattens_in_place(s)) finds_room(size_when_flat(s));
    coming += size_when_flat(s) << is_sum(s);
  }
  provoke_review();
  // To drop something allocates nothing, and a single call may then take all of the spare room.
  u64 turns = BRIDGE.turns - turn_of_error;
  B follows_error = UNLIKELY(turn_of_error) && (turns < 16 || std::has_single_bit(turns));
  if (follows_error || is_room_to_be_reviewed(0) || coming > message_of_next_review) review_room_of_engine(coming);
}
