// clang-format off
// The objects of the engine that the program has handles of. There may be millions, so each only takes a pointer and a few ids.

// The engine's collector reads it while this thread is stopped.
struct Hosts final : JSC::HeapObserver {
  // If memory is short or they pile up, a small Buffer or Uint8Array that only its handle leads to is parked: the object goes, and its bytes stay here.
  static constexpr u64 MAX_PARKED = 511, MAX_IN_SLOT = 6;
  // A parked one has a set bit, whether it is a Buffer, its length, and from the third byte on its bytes or their address.
  struct Slot {
    JSObject* object = nullptr;
    B is_parked(void) const { return UNLIKELY((u64)object & 1); }
    B has_object(void) const { return object && !is_parked(); }
    u64 form(void) const { return (u16)(u64)object >> 1; }
    u64 length(void) const { return form() >> 1; }
    P bytes(void) const { return length() > MAX_IN_SLOT ? (P)((u64)object >> 16) : (P)&object + 2; }
    // For a parked one, a look-alike that may only be read, until the next call.
    ALWAYS_INLINE JSObject* get(void) const { return is_parked() ? look_alike() : object; }
    [[gnu::noinline, gnu::cold, clang::preserve_most]] JSObject* look_alike(void) const { return memcpy(look_alikes[form()]->vector(), bytes(), length()), look_alikes[form()]; }
    JSObject* operator->(void) const { return get(); }
    explicit operator bool(void) const { return object; }
  };
  // By form.
  static inline JSC::JSUint8Array** look_alikes;
  JSC::JSGlobalObject* realm = nullptr;
  JSC::Structure* structures[2] {};
  // These are parked for a trial, and no collection has taken their objects yet.
  struct [[gnu::packed]] Trial { JSObject* object; u32 id; };
  WTF::Vector<Trial> trials;
  // The ids of those that may be parked while they are young. If that has not paid, so many are left alone first.
  WTF::Vector<u32> newcomers;
  i64 skipped = 0, failures = 0;
  // How many have been parked that way since the older ones were tried.
  u64 parked_young = 0;
  // Which runs of slots have been set since the latest collection. The objects of the others are old.
  static constexpr u64 RUN = 256;
  WTF::Vector<u8> young;
  // Which of them may have an object.
  WTF::Vector<u8> occupied;
  // By id. There is no object 0.
  WTF::Vector<Slot> slots;
  // These stay for good.
  struct Builtin { JSObject* object; i32 position; };
  WTF::Vector<Builtin> builtins;
  // By address, with linear probing: an id, the complement of a place among the built-ins, or 0.
  WTF::Vector<i32> index;
  u64 indexed = 0, most_indexed = 0;

  // A native may go on using these objects, although the program is done with their handles.
  mutable u32 latest[2] {};

  Hosts() { grow_index(); }
  i32 use(u32 id) const {
    if (latest[0] != id) latest[1] = std::exchange(latest[0], id);
    return id;
  }
  // For an id from the program.
  u32 checked(u32 id) const {
    if (STRESSING && id && !slots[id]) die("an id of the engine has outlived its handle");
    return id;
  }
  const Slot& operator[](u64 id) const { return slots[use(checked(id))]; }
  u64 size(void) const { return slots.size(); }
  JSObject* object_of(i32 entry) const { return entry > 0 ? slots[entry].object : builtins[~entry].object; }
  // In a large index, neighbors follow each other. Otherwise each new one would miss the caches twice.
  // Even the smallest objects only fill a sixteenth of their span. Where denser or longer spans overlap, a search takes hundreds of steps.
  u64 home_of(JSObject* o) const {
    u64 span = index.size() > 1 << 18 ? 2047 : 0;
    return ((u64)WTF::intHash((uint64_t)o & ~span) * (index.size() - span) >> 32) + ((u64)o & span);
  }
  void prefetch(JSObject* o) const { __builtin_prefetch(index.begin() + home_of(o)); }
  u64 after(u64 at) const { return ++at == index.size() ? 0 : at; }
  // Where it is, or would go.
  u64 place_of(JSObject* o) const {
    u64 at = home_of(o);
    while (index[at] && object_of(index[at]) != o) at = after(at);
    return at;
  }
  // An id, the complement of a built-in's position, or 0.
  i32 id_of(JSObject* o) const {
    i32 entry = index[place_of(o)];
    return entry < 0 ? ~builtins[~entry].position : entry;
  }
  // Calls the function with the id of each object in these runs.
  void each_object(const WTF::Vector<u8>& runs, auto use) {
    for (u64 run = 0; const u8* found = run < runs.size() ? (const u8*)memchr(&runs[run], true, runs.size() - run) : nullptr; run++) {
      B has_any = false;
      for (u64 id = (run = found - runs.begin()) * RUN, end = std::min(id + RUN, size()); id < end; id++)
        if (slots[id].has_object()) has_any = true, use(id);
      occupied[run] = has_any;
    }
  }
  // The old one goes first.
  NEVER_INLINE void grow_index(u64 coming = 0) {
    index.clear(), index.fill(0, std::max<u64>(256, (indexed + coming) * (indexed < 1 << 16 ? 8 : 3)));
    most_indexed = 5 * index.size() / (indexed < 1 << 15 ? 16 : 8);
    auto enter = [&](i32 entry) {
      u64 at = home_of(object_of(entry));
      while (index[at] > 0 || (index[at] && object_of(index[at]) != object_of(entry))) at = after(at);
      if (!index[at]) index[at] = entry;
    };
    for (u32 n = 0; n < builtins.size(); n++) enter(~n);
    each_object(occupied, enter);
  }
  void note_entry(void) { if (UNLIKELY(++indexed > most_indexed)) grow_index(); }
  void add_slot(void) { if (slots.append(Slot()); size() % RUN == 1) young.append(false), occupied.append(false); }
  void set(u32 id, JSObject* o) {
    slots[id].object = o, young[id / RUN] = occupied[id / RUN] = true;
    if (i32& entry = index[place_of(o)]; !entry) entry = id, note_entry();
  }
  // An id that it has stays valid.
  void add_builtin(JSObject* o, i32 position) {
    builtins.append(Builtin { o, position });
    if (!std::exchange(index[place_of(o)], -(i32)builtins.size())) note_entry();
  }
  void clear(u32 id) {
    if (Slot slot = slots[id]; slot.is_parked()) return slots[id] = {}, fastFree(slot.length() > MAX_IN_SLOT ? slot.bytes() : nullptr);
    u64 hole = place_of(slots[id].object);
    if (slots[id] = {}; index[hole] != (i32)id) return;
    for (u64 at = hole; index[at = after(at)];)
      if (u64 home = home_of(object_of(index[at])); hole < at ? home <= hole || home > at : home <= hole && home > at) index[hole] = index[at], hole = at;
    index[hole] = 0, indexed--;
  }
  JSC::JSUint8Array* make(u64 form) {
    JSC::DeferTerminationForAWhile whole(realm->vm());
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(realm->vm());
    auto* view = JSC::JSUint8Array::createUninitialized(realm, structures[form & 1], form >> 1);
    if (scope.exception(); !view) die("out of memory");
    return view;
  }
  NEVER_INLINE JSObject* unpark(u32 id) {
    auto* view = make(slots[id].form());
    return memcpy(view->vector(), slots[id].bytes(), slots[id].length()), clear(id), set(id, view), view;
  }
  // On the engine's stack.
  JSObject* real(u32 id) { return slots[id].is_parked() ? unpark(id) : slots[id].object; }
  // 0 unless it can be parked: it has no ArrayBuffer yet, and nothing but its bytes.
  u64 form_of(JSObject* o) const {
    if (o->structure() != structures[0] && o->structure() != structures[1]) return 0;
    auto* view = static_cast<JSC::JSUint8Array*>(o);
    return view->mode() == JSC::FastTypedArray && view->lengthRaw() - 1 < MAX_PARKED && !o->isPreciseAllocation() ? 2 * view->lengthRaw() + (o->structure() == structures[1]) : 0;
  }
  void willGarbageCollect(void) final {}
  void didGarbageCollect(JSC::CollectionScope) final {
    // The next check was planned for a smaller engine.
    if (realm->vm().heap.blockBytesAllocated() > 32 << 20) fresh_bytes = i64_max(fresh_bytes, FIRST_CHECK);
    young.fill(false), trials.removeAllMatching([&](Trial trial) { return !realm->vm().heap.isMarked(trial.object); });
  }
  void start_trial(u32 id, JSObject* o, u64 form) {
    u64 length = form >> 1;
    // The engine allocates whole words.
    void* bytes = static_cast<JSC::JSUint8Array*>(o)->vector();
    slots[id].object = (JSObject*)(1 | form << 1 | (length > MAX_IN_SLOT ? (u64)memcpy(fastMalloc(length), bytes, length) : WTF::unalignedLoad<u64>(bytes)) << 16);
    trials.constructAndAppend(o, id);
  }
  // Returns how many of them have been parked. It takes no time for the others.
  u64 park_newcomers(void) {
    B are_most = 2 * newcomers.size() > indexed;
    for (u32 id : newcomers | std::views::reverse)
      if (JSObject* o = slots[id].object; u64 form = slots[id].has_object() ? form_of(o) : 0) are_most ? (void)indexed-- : clear(id), start_trial(id, o, form);
    u64 count = trials.size();
    if (are_most) grow_index(count);
    realm->vm().heap.collectSync();
    for (Trial trial : std::exchange(trials, {})) clear(trial.id), set(trial.id, trial.object), count--;
    return count;
  }
  // Takes how many there are, and how many bytes may be there twice. No code runs meanwhile.
  void park(u64 count, i64 room) {
    index.clear(), trials.reserveCapacity(count);
    for (u32 id = 0; id < size(); id++) {
      Slot& slot = slots[id];
      u64 form = slot.has_object() ? form_of(slot.object) : 0, length = form >> 1;
      if (!form || (length > MAX_IN_SLOT && (room -= length) < 0)) continue;
      start_trial(id, slot.object, form), indexed--;
    }
    realm->vm().heap.collectNow(JSC::Sync, JSC::CollectionScope::Full);
    for (Trial trial : trials) clear(trial.id), slots[trial.id].object = trial.object, young[trial.id / RUN] = occupied[trial.id / RUN] = true, indexed++;
    trials.clear(), grow_index();
  }
  void connect(JSC::JSGlobalObject* global) {
    auto& vm = (realm = global)->vm();
    add_slot(), vm.heap.addObserver(this);
    vm.heap.addMarkingConstraint(makeUnique<JSC::SimpleMarkingConstraint>("Sth"_s, "Static tier's handles"_s, MAKE_MARKING_CONSTRAINT_EXECUTOR_PAIR(([this](auto& visitor) {
      JSC::SetRootMarkReasonScope reason(visitor, JSC::RootMarkReason::StrongHandles);
      B skips_old = std::same_as<decltype(visitor), JSC::SlotVisitor&> && realm->vm().heap.collectionScope() == JSC::CollectionScope::Eden;
      each_object(skips_old ? young : occupied, [&](u64 id) { visitor.appendUnbarriered(slots[id].object); });
    })), JSC::ConstraintVolatility::GreyedByExecution));
  }
};
