// clang-format off
// A joint collection marks both heaps to one fixed point, so they have one notion of what is alive. It runs no code of either side.
//
// The entries of the bridge's tables are taken out, and the static heap is marked from its other roots. What is left are pairs:
// an exposed object and its wrapper, or a handle and its object. The engine then collects, with the static marker as one of its constraints:
// - A marked object of the engine marks the static half of its pair.
// - A marked static object marks the other half if that is "tied". A wrapper is not if a new one could take its place.
// A pair of which neither half is marked is gone when the collection returns. The first rule has one exception: see borrowers.h.
// Either collector may only look at young objects. The old ones have their marks then, and the rules are the same.
//
// An ordinary collection begins the same way. It asks the engine if the pairs lead to enough memory to pay for that, and otherwise takes them for alive.
// So the garbage that a collection leaves because of the bridge is bounded by what a collection of the engine costs.

// The weight that the last joint collection has left which was full in the engine, and whether the next has to be.
NO_ROOT u64 weight_after_full;
NO_ROOT B owes_full;
// About the bytes that the pairs may be keeping in the engine.
static i64 size_of_pairs(void) { return BRIDGE.realm->vm().heap.sizeAfterLastCollection() + BRIDGE.weight; }
// Since the last joint collection that was full in both heaps: the least of that, and of what has been marked in the static heap.
NO_ROOT i64 least_of_pairs, least_marked;
// Usually a few megabytes of dead pairs wait. That may be all the memory that a server has left, and the kernel needs it at once if many clients connect.
// With more left, collecting sooner does not pay, since the engine goes on counting bytes that it has let go of, as those of a response.
static i64 room_for_pairs(void) {
  B is_tight = has_little_memory && known_level.left < 32 << 20 && known_level.left > -known_level.reserve;
  return is_tight && Natives::Memory::hasServed ? known_level.left / 16 : PLENTY;
}

// Which wrappers are tied. Each collection of the engine goes by this, joint or not. What is not listed here as replaceable stays, and "drop_wrappers" tests the rest.

// Whether it has a field that a new handler would not get again. See Wrapper in engine.js.
static B has_own_field(JSObject* handler) {
  static constexpr ASCIILiteral CACHES[] = { "shell"_s, "isClosure"_s, "remade"_s, "closed"_s, "trace"_s, "inspector"_s };
  for (auto* s = handler->structure(); s != BRIDGE.handler_structure; s = s->previousID()) {
    if (!s || s->transitionKind() != JSC::TransitionKind::PropertyAddition) return true;
    if (std::ranges::none_of(CACHES, [&](auto name) { return WTF::equal(s->transitionPropertyName(), name); })) return true;
  }
  return false;
}
extern "C" bool Blob__isFreshFile(void* blob);
// Whether it is just as Bun.file makes it from a path.
static B is_fresh_file(JSObject* o) {
  auto* file = dynamicDowncast<Bun::Bindgen::Generated::JSBlob>(o);
  static_assert(sizeof *file == sizeof(JSC::JSDestructibleObject) + 3 * sizeof(void*), "each field has to be tested");
  return file && !file->m_stream && !file->m_name && Blob__isFreshFile(file->wrapped());
}
// Whether a new one could not take its place, even if it is no weak key.
static B has_own_state(Wrapper& entry) {
  JSObject* o = entry.object;
  if (has_changed(o->structure())) return true;
  // Each of these has a weak handle.
  if (auto* buffer = dynamicDowncast<JSC::JSArrayBuffer>(o)) return buffer->impl()->isDetached();
  if (may_have_weak_handle(o)) return true;
  // Native code holds some callbacks weakly.
  if (BRIDGE.keeps_wrappers && (o->structure() == BRIDGE.function_structure || o->structure() == BRIDGE.realm->callableProxyObjectStructure())) return true;
  if (JSObject* handler = handler_of(o)) return has_own_field(handler);
  // The buffer of a detached one may not be the wrapper of the program's buffer.
  if (auto* view = dynamicDowncast<JSC::JSArrayBufferView>(o)) return view->isDetached();
  if (o->type() == JSC::JSPromiseType) return false;
  if (o->type() == JSC::JSDateType) return may_be_ahead(o);
  if (entry.round == BRIDGE.round) return true;
  // It is not held, so only Bun's own code has seen it. That has handed back its changes to a pattern, a URL or a query.
  return o->type() != JSC::ProxyObjectType && !is_fresh_file(o) && !uncheckedDowncast<JSC::JSWeakMap>(PART(Times))->has(o);
}
// Visits the entries of at least those that the collection could take, some of them twice.
template<B is_in_collector> static void each_tied(B is_full, auto visit) {
  auto& heap = BRIDGE.realm->vm().heap;
  auto tie = [&](JSC::JSCell* o) {
    // Most keys are old, and finding their entries takes several misses of the cache.
    if ((is_in_collector || !is_full) && heap.isMarked(o)) return;
    // It may be a likeness or a borrower.
    JSValue id = o->isObject() && !is_heir(o) ? static_id(JSC::asObject(o)) : JSC::jsUndefined();
    Wrapper* entry = id.isNumber() ? BRIDGE.wrappers.find(id.asNumber()) : nullptr;
    // By the end of the turn, the program has forgotten what it has only shown.
    if (entry && entry->object && (entry->id > 0 || entry->round == BRIDGE.round)) visit(*entry);
  };
  i64 others = 0;
  BRIDGE.wrappers.each_at_stake(is_full, [&](Wrapper& entry) {
    if (is_in_collector && heap.isMarked(entry.object)) return;
    if (has_own_state(entry)) tie(entry.object);
    else others++;
  });
  // If there are too many keys to read for so few wrappers, those all count as keys.
  i64 most = MAX_WEAK_KEYS + 8 * others;
  if (others && each_weak_key<is_in_collector>(tie, most) > most) BRIDGE.wrappers.each_at_stake(is_full, [&](Wrapper& entry) { tie(entry.object); });
}

struct Joint final : JSC::HeapAnalyzer {
  // An element of a table.
  struct Taken { R object; u32 at; };
  struct Pair { JSObject* theirs; R ours; u32 id : 31, is_tied : 1; };
  u32 extent;
  B is_asked_for;
  const WTF::ScopedLambda<void(B)>* go_on = nullptr;
  Marker* marker = nullptr;
  const List<Waiting>* waiting = nullptr;
  JSC::VM& vm = BRIDGE.realm->vm();
  struct { P list; std::span<Taken> taken; } tables[3] {};
  // In each, the first so many are undecided.
  struct Pairs { List<Pair> all; u64 open; } *pairs = nullptr;
  enum { WRAPPERS, HOSTS };
  // The pairs that need no marking in either direction, unless the static view is a weak key or a target.
  List<Pair>* views = nullptr;
  B has_weak_views = false;
  // The tied wrappers of the objects that static code holds itself.
  WTF::Vector<JSObject*> firm;
  WTF::Vector<u64> unanchored;
  u32 rounds = 0;
  B is_marking = false;

  Joint(u32 extent, B is_asked_for) : extent(extent), is_asked_for(is_asked_for) {}
  ~Joint() { for (auto& table : tables) *(P volatile*)&table.list = nullptr; }
  static P list_of(u32 table) {
    P given = R_P(bridge_tables[table]);
    return HAS_PARTS && given && table != HANDLES ? R_P((R)FIELD(P_V(given), 0)) : given;
  }
  // Of the exposed object at this position.
  static i32 id_at(u32 at) {
    if (HAS_PARTS) return V_i64(ELEMENT(list_of(EXPOSED), at - 1));
    if (at >= LEN(list_of(IDS))) return 0;
    Elements ids(list_of(IDS));
    return BRIDGE.bits_of_one == 1 ? UNTYPED(i32, ids.at(at)) : std::bit_cast<f64>(UNTYPED(u64, ids.at(at)) - BRIDGE.bits_of_one + std::bit_cast<u64>(1.0));
  }
  static Wrapper* entry_of(i32 id) { return BRIDGE.wrappers.find(id); }

  // On the program's stack

  // A young collection finds the elements of an old array by their cards, whatever its length is. So they are taken out.
  void take_out(Marker& m) {
    marker = &m, is_joint = true;
    for (u32 kind : { EXPOSED, EXPOSED_IDS, HANDLES }) {
      P list = tables[kind].list = list_of(kind);
      if (!list || (kind == HANDLES && extent & WITHOUT_ENGINE)) continue;
      Elements all(list);
      RELEASE_ASSERT(all.steps.empty() || (all.steps.size() == 1 && all.size == (all.steps[0].shift ? 4 : 8)));
      Taken *first = (Taken*)Scratch::malloc(LEN(list) * sizeof(Taken)), *end = first;
      // An entry that is missed only gets old.
      B goes_by_cards = m.is_young() && LEN(list) > (STRESSING || program.inspects ? 1 << 11 : 1 << 15);
      for (u32 n = 0; n < LEN(list); n++)
        if (u64 at = (u64)all.at(n); goes_by_cards && !*card_of(at) && !earlier_cards[at / CARD]) n += (CARD - 1 - at % CARD) / all.size;
        else if (V o = all.first(n); m.is_dead(o)) *end++ = { (R)o, n }, all.set(n, 0);
      tables[kind].taken = { first, end };
    }
  }
  // What a search has found if it came to the end.
  i64 most_behind = INT64_MAX;
  // Whether what only the pairs lead to has about so many bytes. The marks are only borrowed.
  B leads_to(Marker& m, i64 bytes) {
    if (bytes > most_behind) return false;
    i64 wanted = bytes;
    List<R> found, storage;
    // A detached view has lost its length, but not its storage. Other views may keep that too, or a live buffer may own it by now.
    auto weigh_detached = [&](P view) {
      if (Address cell = Marker::bytes_kept_by(view); m.is_dead(cell))
        put_bit(live_bits, cell, true), storage.append((R)cell), bytes -= is_outside(BYTES_OF(view)) ? KEEPER(cell).size() : size_of_cell(cell);
    };
    auto reach = [&](V v) {
      if (bytes <= 0 || !m.is_dead(v)) return;
      put_bit(live_bits, v, true), found.append((R)v), bytes -= size_of_cell(v);
      if (P p = V_P(v); TAG(p) == STRING_TAG) bytes -= EXTRA(p) & VIEW ? LEN(p) : 0;
      else if (view_epoch && is_typed(p) && !LEN(p)) weigh_detached(p);
      else if (is_indexed(p)) bytes -= LEN(p) * (is_typed(p) ? owns_bytes(p) : 8l);
    };
    u64 next = 0;
    for (u32 kind : { EXPOSED, HANDLES })
      for (Taken entry : tables[kind].taken) {
        if (!m.is_dead(entry.object)) continue;
        // Its wrapper has gone, so the next message lets go of it.
        if (auto* wrapper = kind == EXPOSED ? entry_of(id_at(entry.at)) : nullptr; wrapper && !wrapper->object) continue;
        for (reach(entry.object); next < found.size() && bytes > 0; next++) each_reference(R_P(found[next]), reach);
        if (bytes <= 0) break;
      }
    for (R p : found) put_bit(live_bits, p, false);
    for (R p : storage) put_bit(live_bits, p, false);
    if (bytes > 0) most_behind = wanted - bytes;
    return bytes <= 0;
  }
  void put_back(Marker& m, B keeps_all, std::initializer_list<u32> kinds = { EXPOSED, EXPOSED_IDS, HANDLES }) {
    for (u32 kind : kinds) {
      auto [list, taken] = tables[kind];
      if (taken.empty()) continue;
      for (Elements all(list); auto [o, at] : taken)
        if (keeps_all || !m.is_dead(o)) {
          all.set(at, o), page_contents[(u64)all.at(at) / PAGE] = UNSEARCHED;
          // With a card for each entry, the next young collections would cost as much as this one, and so make the next full one due.
          if (m.is_young() || (u64)all.at(at) < first_own() || !(HAS_PARTS ? is_old(o) : m.has_survived(o))) note_store(all.at(at));
          HAS_PARTS && kind != HANDLES ? m.mark_at(all.at(at)) : m.mark(o);
        } else if (kind == HANDLES) release_host(at), BRIDGE.dead_handles++;
        else if (HAS_PARTS) remove_entry(P_V(list), all.at(at & -2), 1);
        // Only "tidyTables" can take it out of an inferred Map.
        else if (kind == EXPOSED_IDS) all.set(at, DEAD_KEY), BRIDGE.dead_keys++;
    }
    BRIDGE.is_untidy |= !keeps_all;
  }
  // Of the objects in messages, each with its tag.
  static u64 tagged(Tag tag, u32 id) { return (u64)tag << 32 | id; }
  static List<u64> ids_under_way(void) {
    List<u64> ids;
    auto add = [&](auto items) {
      for (Bridge::Item item : items) for (Tag tag : { Tag::Host, Tag::Static }) if (item.pointer == (P)tag && item.number > 0) ids.append(tagged(tag, item.number));
    };
    add(BRIDGE.outgoing.span());
    // The engine may have only the query of such a URL.
    for (auto& change : BRIDGE.text_changes) ids.append(tagged(Tag::Static, change.id));
    // The last item that was taken may not have been looked up yet.
    if (!BRIDGE.is_program_waiting) {
      add(BRIDGE.incoming.subspan(BRIDGE.taken - (BRIDGE.taken && state.is_in_message)));
      for (u32 id : BRIDGE.hosts.latest) ids.append(tagged(Tag::Host, id));
    } else add(BRIDGE.incoming.subspan(BRIDGE.taken));
    return std::ranges::sort(ids), ids;
  }
  // The engine only needs the bytes of these, and not what they lead to.
  static B is_only_storage(P owner) { return TAG(owner) == STRING_TAG || owns_bytes(owner); }
  void mark_under_way(Marker& m) {
    List<u64> ids = ids_under_way();
    auto is_under_way = [&](Tag tag, u32 id) { return std::ranges::binary_search(ids, tagged(tag, id)); };
    for (auto [o, at] : tables[HANDLES].taken) if (ids.size() && m.is_dead(o) && is_under_way(Tag::Host, at)) m.mark(o);
    for (auto [o, at] : tables[EXPOSED].taken) {
      if (!m.is_dead(o)) continue;
      // Without an entry, its wrapper is yet to be made.
      auto* entry = entry_of(id_at(at));
      if (!entry || is_under_way(Tag::Static, id_at(at)) || (extent & WITHOUT_ENGINE && entry->object)) m.mark(o);
      else if (!(extent & WITHOUT_ENGINE)) pairs[WRAPPERS].all.append({ (JSObject*)entry, o, (u32)id_at(at), false });
    }
    for (P owner : BRIDGE.shared.values()) if (m.is_dead(P_V(owner)) && !is_only_storage(owner)) m.mark(P_V(owner));
    if (m.top != mark_stack) (*go_on)(false);
  }
  // Nothing can see an owner that has not been marked by now. What it leads to may have lost its other half.
  static void mark_storage(Marker& m) {
    if (!BRIDGE.lock.isHeld()) forget_released_bytes();
    for (P owner : BRIDGE.shared.values()) {
      if (m.is_dead(P_V(owner)) && TAG(owner) != STRING_TAG) clear_references(owner);
      // This also pins one that is marked already.
      m.mark(P_V(owner));
    }
    mark_heirs(m), is_joint = false;
  }
  void answer(Marker& m) {
    Pairs both[2] {};
    List<Pair> more;
    pairs = both, views = &more;
    if (!(extent & WITHOUT_ENGINE)) both[WRAPPERS].all.reserveCapacity(tables[EXPOSED].taken.size()), both[HOSTS].all.reserveCapacity(tables[HANDLES].taken.size());
    mark_under_way(m);
    // The frames that collect lie where those of the last request were.
    if (!(extent & WITHOUT_ENGINE)) joint_collections++, scrub_engine_stack(), switchStack(&programStack, engineStack, [] { return BRIDGE.joint->collect_engine(), programStack; });
    put_back(m, false), mark_storage(m);
    if ((extent & (OLD_IN_ENGINE | WITHOUT_ENGINE)) != OLD_IN_ENGINE) return;
    weight_after_full = BRIDGE.weight, owes_full = false;
    if (m.is_young()) return;
    least_of_pairs = size_of_pairs(), least_marked = INT64_MAX;
    if (tables[HANDLES].list) patience.whole_at = collections;
  }
  // An entry of a weak table, or a WeakRef, would notice that its handle has been replaced. Returns whether it has marked any.
  B mark_weak_handles(Marker& m) {
    if (waiting->isEmpty()) return false;
    WTF::Vector<u32, 4> tags;
    for (auto [o, at] : tables[HANDLES].taken) tags.appendIfNotContains((u32)TAG(R_P(o)));
    B has_marked = false;
    for (Waiting w : *waiting) if (m.is_dead(w.key) && tags.contains((u32)TAG(R_P(w.key)))) has_marked = true, m.mark(w.key);
    return has_marked;
  }
  // A handle of a closed program has nothing but its id, so a new one can take its place. It goes once static code has dropped it, whatever becomes of its object.
  void release_handles(Marker& m) {
    List<u64> ids = ids_under_way();
    for (auto [o, at] : tables[HANDLES].taken) if (ids.size() && m.is_dead(o) && std::ranges::binary_search(ids, tagged(Tag::Host, at))) m.mark(o);
    (*go_on)(false);
    // A long chain of entries would take a round for each.
    for (u32 round = 0; mark_weak_handles(m); (*go_on)(false)) if (++round == 4) return put_back(m, true, { HANDLES });
    for (auto [o, at] : tables[HANDLES].taken) if (auto slot = BRIDGE.hosts.slots[at]; m.is_dead(o) && slot.has_object()) measure_again(slot.object, at);
    put_back(m, false, { HANDLES });
    BRIDGE.swept_at = collections;
  }
  void keep_all(Marker& m) {
    put_back(m, true, { EXPOSED, EXPOSED_IDS }), mark_heirs(m), is_joint = false;
    for (P owner : BRIDGE.shared.values()) m.mark(P_V(owner));
    program.realm || !tables[HANDLES].list ? put_back(m, true, { HANDLES }) : release_handles(m);
  }

  // On the engine's stack

  // Its frame has addresses, so it ends before the collection.
  NEVER_INLINE void let_go(void) {
    JSC::DeferGCForAWhile deferred(vm);
    WTF::Vector<Wrapper*> tied;
    each_tied<false>(extent & OLD_IN_ENGINE, [&](Wrapper& entry) { if (!entry.is_tied) entry.is_tied = true, tied.append(&entry); });
    if (HAS_PARTS) views->reserveCapacity(pairs[WRAPPERS].all.size());
    pairs[WRAPPERS].all.removeAllMatching([&](Pair& pair) {
      // Until here, a collection that was under way could have taken the wrapper.
      auto* entry = (Wrapper*)pair.theirs;
      pair.theirs = entry->object, pair.is_tied = entry->is_tied, entry->is_tied = false;
      if (BRIDGE.anchored.size() && BRIDGE.anchored.remove(table_key(pair.id))) pair.is_tied = true, unanchored.append(table_key(pair.id));
      B may_inherit = HAS_PARTS && pair.theirs && !pair.is_tied && can_inherit(pair.theirs, pair.ours);
      if (may_inherit) views->append(pair);
      return !pair.theirs || may_inherit;
    });
    for (auto* entry : tied) if (entry->is_tied) entry->is_tied = false, firm.append(entry->object);
    // The index is not used until they are back.
    for (auto [o, id] : tables[HANDLES].taken)
      if (auto& slot = BRIDGE.hosts.slots[id]; marker->is_dead(o) && slot.has_object()) pairs[HOSTS].all.append({ std::exchange(slot.object, nullptr), o, id, true });
    for (Pairs& some : std::span(pairs, 2)) some.open = some.all.size();
    is_marking = true;
  }
  NEVER_INLINE void end_pairs(void) {
    for (Pair pair : pairs[WRAPPERS].all.subspan(0, pairs[WRAPPERS].open)) remove_wrapper(*entry_of(pair.id));
    auto& held = BRIDGE.held.all;
    u64 held_heirs = 0, from = held.size();
    for (Pair pair : *views)
      if (Wrapper* entry = marker->is_dead(pair.ours) ? entry_of(pair.id) : nullptr) {
        if (entry->object) held_heirs += entry->round == BRIDGE.round, make_heir(*entry, pair.ours);
        remove_wrapper(*entry);
      }
    // From now on, any collection of the engine may take them. Young ones are near the end.
    while (held_heirs) held_heirs -= is_heir(held[--from]);
    u64 to = from;
    for (u64 old = BRIDGE.held.old; from < held.size(); from++) is_heir(held[from]) ? void(BRIDGE.held.old -= from < old) : void(held[to++] = held[from]);
    held.shrink(to);
  }
  void collect_engine(void) {
    // One that is under way has taken the tables for roots.
    (void)JSC::PreventCollectionScope(vm.heap);
    let_go(), scrub_stack();
    vm.heap.collectSync(extent & OLD_IN_ENGINE ? JSC::CollectionScope::Full : JSC::CollectionScope::Eden);
    RELEASE_ASSERT(!is_marking);
    end_pairs();
    // A native object or a string lets go of what it holds when it is swept.
    if (extent & SWEEPING) sweep_engine();
    for (u64 key : unanchored) if (JSObject* o = peek_at_wrapper(key - 1)) BRIDGE.anchored.set(key, JSC::Strong<JSObject>(vm, o));
    find_collected();
    if (twins && extent & SWEEPING) free_spent_texts();
  }

  // In the engine's collector, which may be on its own thread while this one waits

  // Returns whether it has marked anything.
  B poll(JSC::SlotVisitor* visitor) {
    B has_marked = false;
    for (auto& [all, open] : std::span(pairs, 2))
      for (u64 n = open; n--;) {
        Pair& pair = all[n];
        B is_ours_marked = !marker->is_dead(pair.ours), is_theirs_marked = vm.heap.isMarked(pair.theirs);
        if (!is_ours_marked && !is_theirs_marked) continue;
        if (!is_ours_marked) has_marked = true, marker->mark(pair.ours);
        else if (!is_theirs_marked && pair.is_tied) {
          RELEASE_ASSERT(visitor);
          has_marked = true, visitor->appendUnbarriered(pair.theirs);
        }
        std::swap(pair, all[--open]);
      }
    return has_marked || mark_weak_views();
  }
  // An entry of a weak table, or a WeakRef, would notice that its view has been replaced.
  B mark_weak_views(void) {
    if (views->isEmpty()) return false;
    WTF::Vector<u32> keys;
    for (Waiting w : *waiting) if (marker->is_dead(w.key) && is_tagged(w.key, I8_TAG, BUFFER_TAG)) keys.append(w.key.word);
    if (keys.isEmpty()) return false;
    std::ranges::sort(keys);
    B has_marked = false;
    for (Pair pair : *views)
      if (std::ranges::binary_search(keys, pair.ours.word) && vm.heap.isMarked(pair.theirs)) has_marked = true, marker->mark(pair.ours);
    // Then a chain may go through views, so they need links too.
    if (has_marked && !std::exchange(has_weak_views, true)) heads.clear(), links.clear();
    return has_marked;
  }
  // The engine goes on calling this until it adds nothing.
  void converge(JSC::SlotVisitor* visitor) {
    if (visitor) for (JSObject* o : std::exchange(firm, {})) visitor->appendUnbarriered(o);
    while (poll(visitor))
      if (visitor && ++rounds > (STRESSING ? collections % 8 : 8)) follow_chains(*visitor);
      else if (marker->top != mark_stack) (*go_on)(false);
  }
  // Once its marks are final.
  void take_back(void) {
    // With nothing young, it has run no constraints.
    converge(nullptr), is_marking = false;
    Hosts& hosts = BRIDGE.hosts;
    for (Pair pair : pairs[HOSTS].all) hosts.slots[pair.id].object = pair.theirs, hosts.occupied[pair.id / Hosts::RUN] = true;
    for (Pair pair : pairs[HOSTS].all.subspan(0, pairs[HOSTS].open)) hosts.clear(pair.id);
    auto& held = BRIDGE.held.all;
    held.shrink(held.size() - std::ranges::remove_if(held.mutableSubspan(extent & OLD_IN_ENGINE ? 0 : BRIDGE.held.old), [&](JSObject* o) { return !vm.heap.isMarked(o); }).size());
    for (u64 key : unanchored) if (auto* entry = entry_of(key - 1)) hold_wrapper(*entry);
  }

  // A chain that goes back and forth would take a poll for each step. So each marker then tells the other of what it visits.
  // That only saves time: the polls find whatever it misses.

  struct Link { u64 from, to; u32 next; };
  WTF::Vector<Link> links;
  WTF::Vector<u32> heads;
  JSC::SlotVisitor* linked_visitor = nullptr;
  u32& head_of(u64 from) { return heads[WTF::intHash((uint64_t)from) & (heads.size() - 1)]; }
  void each_link(u64 from, auto visit) { for (u32 at = head_of(from); at--; at = links[at].next) if (links[at].from == from) visit(links[at].to); }
  [[gnu::noinline, gnu::cold]] void follow_chains(JSC::SlotVisitor& visitor) {
    if (heads.isEmpty()) {
      u64 count = 2 * (pairs[WRAPPERS].open + pairs[HOSTS].open) + has_weak_views * views->size();
      heads.fill(0, std::bit_ceil(count + 1)), links.reserveCapacity(count);
      auto link = [&](u64 from, u64 to) { links.append({ from, to, std::exchange(head_of(from), links.size() + 1) }); };
      for (auto& [all, open] : std::span(pairs, 2))
        for (Pair pair : all.subspan(0, open)) if (link((u64)pair.theirs, +pair.ours); pair.is_tied) link(+pair.ours, (u64)pair.theirs);
      if (has_weak_views) for (Pair pair : *views) link((u64)pair.theirs, +pair.ours);
    }
    JSC::ParallelModeEnabler drains(visitor);
    SetForScope tells(is_analyzing(visitor), true);
    auto* other = vm.activeHeapAnalyzer();
    linked_visitor = &visitor, vm.setActiveHeapAnalyzer(this);
    marker->on_visit = [](Address o) { BRIDGE.joint->each_link(o, [](u64 to) { BRIDGE.joint->linked_visitor->appendUnbarriered((JSObject*)to); }); };
    (*go_on)(std::has_single_bit(rounds));
    while (visitor.drain(), marker->top != mark_stack) marker->finish();
    (*go_on)(false);
    marker->on_visit = nullptr, vm.setActiveHeapAnalyzer(other);
  }
  void analyzeNode(JSC::JSCell* cell) final { if (cell->isObject()) each_link((u64)cell, [&](u64 to) { marker->mark(to); }); }
  void analyzeEdge(JSC::JSCell*, JSC::JSCell*, JSC::RootMarkReason) final {}
  void analyzePropertyNameEdge(JSC::JSCell*, JSC::JSCell*, UniquedStringImpl*) final {}
  void analyzeVariableNameEdge(JSC::JSCell*, JSC::JSCell*, UniquedStringImpl*) final {}
  void analyzeIndexEdge(JSC::JSCell*, JSC::JSCell*, uint32_t) final {}
  void setOpaqueRootReachabilityReasonForCell(JSC::JSCell*, ASCIILiteral) final {}
  void setWrappedObjectForCell(JSC::JSCell*, void*) final {}
  void setLabelForCell(JSC::JSCell*, const String&) final {}

  // Neither side has kept half of a pair whose other half is gone. It only reads the tables, and none of the above.
  static void verify(void) {
    if (P list = list_of(HANDLES))
      for (u32 id = 1; id < LEN(list); id++) if (Elements(list).first(id) && !BRIDGE.hosts.slots[id]) die("a handle has lost its object");
    HashSet<u64> exposed;
    if (P list = list_of(EXPOSED))
      for (u32 at = HAS_PARTS; at < LEN(list); at += 1 + HAS_PARTS) if (Elements(list).key(at)) exposed.add(table_key(id_at(at)));
    for (Wrapper entry : BRIDGE.wrappers.all)
      if (entry.object && entry.id > 0 && bridge_tables[EXPOSED] && !exposed.contains(table_key(entry.id))) die("a wrapper has lost its object");
    stress.credit -= 100000 + 16 * (BRIDGE.wrappers.size() + BRIDGE.hosts.size());
  }
};

template<typename Visitor> void Held::mark(Visitor& visitor) {
  constexpr B is_real = std::same_as<Visitor, JSC::SlotVisitor>;
  u64 from = is_real && heap->collectionScope() == JSC::CollectionScope::Eden ? old : 0, to = all.size();
  if (is_real && UNLIKELY(lean.is_on)) halt_urged_engine();
  if (BRIDGE.joint && BRIDGE.joint->is_marking) {
    if constexpr (is_real) BRIDGE.joint->converge(&visitor);
    // With some options, the engine makes it full unasked. The old wrappers have not been looked at for that.
    to = BRIDGE.joint->extent & OLD_IN_ENGINE ? from : old;
  }
  JSC::SetRootMarkReasonScope reason(visitor, JSC::RootMarkReason::StrongHandles);
  for (JSObject* o : all.subspan(from, to - from)) visitor.appendUnbarriered(o);
}
// Only a joint collection can tell whether their objects are alive. To any other they are roots, unless all are held anyway.
// So they are to one that is full unasked, which has not looked at the old ones.
template<typename Visitor> void Held::mark_tied(Visitor& visitor) {
  B is_full = heap->collectionScope() == JSC::CollectionScope::Full;
  if (!std::same_as<Visitor, JSC::SlotVisitor> || !BRIDGE.wrappers.size()) return;
  if (BRIDGE.joint && BRIDGE.joint->is_marking ? !is_full || BRIDGE.joint->extent & OLD_IN_ENGINE : BRIDGE.may_tie || BRIDGE.keeps_wrappers) return;
  JSC::SetRootMarkReasonScope reason(visitor, JSC::RootMarkReason::StrongHandles);
  each_tied<true>(is_full, [&](Wrapper& entry) { visitor.appendUnbarriered(entry.object); });
}
void Held::connect(JSC::VM& vm) {
  (heap = &vm.heap)->addObserver(this);
  // Under a tight limit, addresses.h has all blocks swept often enough.
  if (!lacks_room_beside_heap(GB)) new Sweeping(*heap);
  if (UNLIKELY(lean.is_on)) start_urging();
  heap->addMarkingConstraint(makeUnique<JSC::SimpleMarkingConstraint>("Stw"_s, "Static tier's wrappers"_s, MAKE_MARKING_CONSTRAINT_EXECUTOR_PAIR(([this](auto& visitor) { mark(visitor); })),
    JSC::ConstraintVolatility::GreyedByExecution, JSC::ConstraintConcurrency::Sequential));
  // This one comes last, when few wrappers are left unmarked.
  heap->addMarkingConstraint(makeUnique<JSC::SimpleMarkingConstraint>("Stt"_s, "Static tier's tied wrappers"_s, MAKE_MARKING_CONSTRAINT_EXECUTOR_PAIR(([this](auto& visitor) { mark_tied(visitor); })),
    JSC::ConstraintVolatility::SeldomGreyed, JSC::ConstraintConcurrency::Sequential));
}
void Held::didGarbageCollect(JSC::CollectionScope scope) {
  B is_full = scope == JSC::CollectionScope::Full;
  BRIDGE.wrappers.forget_unmarked(*heap, is_full);
  if (is_full) BRIDGE.heirs.forget_unmarked(*heap);
  has_aged |= !BRIDGE.joint && all.size() > old, allocated = heap->totalBytesAllocated();
  if (BRIDGE.joint && BRIDGE.joint->is_marking) BRIDGE.joint->take_back();
  // In Bun, this one would have taken the wrappers.
  else if (is_full && (BRIDGE.may_tie || BRIDGE.keeps_wrappers) && BRIDGE.limit != UINT64_MAX)
    if (BRIDGE.weight > 2 * weight_after_full + (256 << 10) + heap->sizeAfterLastFullCollection() / 16) owes_full = true, BRIDGE.limit = 0;
  old = all.size(), has_collected = true, has_collected_fully |= is_full, BRIDGE.uncounted_bytes = 0;
}

// Whether the next collection that the engine begins would be full. It never begins one while joint ones keep coming first.
B is_full_due(JSC::Heap&);
template<auto member> struct FullDue { friend B is_full_due(JSC::Heap& heap) { return heap.*member; } };
template struct FullDue<&JSC::Heap::m_shouldDoFullCollection>;
static B can_engine_collect(void) {
  auto& vm = BRIDGE.realm->vm();
  // A message that is being read may point at the engine's bytes.
  if (is_in_malloc || BRIDGE.taken != BRIDGE.incoming.size()) return false;
  return JSC::Options::useGC() && vm.currentThreadIsHoldingAPILock() && vm.heap.hasAccess() && !vm.heap.isDeferred() && !vm.heap.currentThreadIsDoingGCWork();
}
// A collection that the engine begins by itself takes the held wrappers for roots, so all that is behind them waits for a full joint one.
// Then a little more allowance, as on a slower machine, takes several times the memory. So while the pairs lead to enough for a joint collection,
// and most of the new ones die in it, the allowance ends before the engine's does. What has been allocated must pay for the roots and the pages.
NO_ROOT i64 static_cost;
OUTLINE void forestall_engine(void) {
  B are_most_held = 2 * (BRIDGE.held.all.size() - BRIDGE.held.old) > BRIDGE.wrappers.young.size();
  if (!are_most_held || until_collection < 0 || grace || allowance - until_collection < static_cost) return;
  // Only once, since the collection may come where the engine cannot take part.
  allowance -= until_collection + 1, until_collection = -1, static_cost = INT64_MAX;
}
OUTLINE void begin_joint(Marker& m) {
  if (!BRIDGE.joint) {
    // Without a message, no pair is young.
    NO_ROOT u64 turns;
    if (std::exchange(turns, BRIDGE.turns) == BRIDGE.turns && m.is_young()) return;
    if (m.reason & (TOURED | SHELVING | TIGHTLY) || question || symbol_search || doubts || has_finished || BRIDGE.keeps_tables || !can_engine_collect()) return;
    BRIDGE.joint = new Joint(0, false);
  }
  BRIDGE.joint->take_out(m);
}
OUTLINE void end_joint(Marker& m, const List<Waiting>& waiting, const WTF::ScopedLambda<void()>& sift, const WTF::ScopedLambda<void(B)>& go_on) {
  // The nanoseconds of the last two young ones. A single slow one must not raise the peak.
  NO_ROOT i64 times[2];
  Joint& joint = *BRIDGE.joint;
  B is_tested = STRESSING || program.inspects;
  Held& held = BRIDGE.held;
  static_cost = (64 << 10) + m.work + 128 * state.used_pages;
  B is_late = std::exchange(held.has_aged, false);
  // One that is asked for only looks at what the pairs lead to if the engine has come first.
  B are_heavy = held.soon || !joint.is_asked_for || (is_late && !joint.extent && joint.leads_to(m, std::clamp<i64>((allowance - until_collection) / 4, 64 << 10, 1 << 20)));
  u64 halfway = (held.old + held.all.size() + 1) / 2;
  // The engine's time does not count if it is about to take that anyway. Only then does it show whether the pairs still lead to enough.
  i64 engine_cost = i64_min(times[0], times[1]);
  if (held.is_collection_near()) engine_cost = held.soon = 0;
  i64 young_cost = is_tested ? collections % 3 * 1000 : i64_max((64 << 10) + engine_cost, i64_min(allowance / 4, 1 << 20)), full_cost = is_tested ? collections % 5 * 1000 : joint.vm.heap.objectSpace().capacity();
  // Only what has survived before can be old in the engine because of an earlier joint collection.
  // So a few new buffers, which a young one frees too, do not pay for a full one.
  // Those that are asked for come often, so there only what has been added since the last full one pays. So it is for a busy server, whose handlers lead to all of its data.
  i64 survived = marked_bytes + marked_bulk;
  least_marked = i64_min(least_marked, survived), survived -= (joint.is_asked_for || server_meter.paying > allowance) * least_marked;
  if (!joint.extent && !m.is_young() && survived > full_cost && joint.leads_to(m, full_cost + i64_min(large_since_joint, 8 << 20) - BRIDGE.heirs.bytes)) joint.extent = OLD_IN_ENGINE;
  // Or "release_handles" would hardly ever be tested.
  B is_left_out = is_tested && !program.realm && collections % 2;
  if (joint.go_on = &go_on, joint.waiting = &waiting; joint.is_asked_for || joint.extent || (!is_left_out && joint.leads_to(m, young_cost))) {
    if (!joint.is_asked_for && is_full_due(joint.vm.heap)) joint.extent = OLD_IN_ENGINE;
    f64 start = thread_time();
    i64 large = large_since_joint;
    // Later, it could mark a handle whose object has gone.
    sift(), joint.answer(m);
    if (!joint.extent) times[1] = std::exchange(times[0], 1e6 * (thread_time() - start));
    BRIDGE.script_limit = std::max<u64>(BRIDGE.script_limit, joint.vm.heap.totalBytesAllocated() + (4 << 20));
    held.soon = are_heavy && held.all.size() <= halfway ? joint.vm.heap.allocationBudgetThisCycle() * 3 / 4 : 0;
    // Only the time for what lasts is saved by collecting less often. That for the garbage grows with the allowance, except that large cells take none.
    i64 most = (full_work + joint.vm.heap.sizeAfterLastFullCollection()) / 2 + std::exchange(large_since_joint, 0);
    joint_allowance = i64_min((1 << 20) + i64_min(8 * i64_min(times[0], times[1]), most), 2 * room_for_pairs());
    if (STRESSING) Joint::verify();
    // If a large cell survives each, many are full, and the time of the young ones says little. This has a bit for each of the last eight.
    NO_ROOT u8 fulls;
    fulls = 2 * fulls + (joint.extent && !joint.is_asked_for);
    if (!has_little_memory) joint_allowance += std::clamp<i64>((std::popcount(fulls) - 1) * (1 << 20), 0, 2 * large);
  } else joint.keep_all(m);
  go_on(false), delete std::exchange(BRIDGE.joint, nullptr);
}
// Before a collection under a limit. If the engine's garbage has taken the room for the stack, that has to go first.
RARE B makes_room_for_mark_stack(void) {
  if (!lacks_room_for_mark_stack(0) && !(STRESSING && stress.seed && !stress.below(8 + collections / 16))) return true;
  if (is_connected() && !(BRIDGE.joint || question || symbol_search || doubts || has_finished || BRIDGE.keeps_tables) && can_engine_collect()) {
    // Or malloc could collect this heap meanwhile.
    SetForScope is_inside(is_in_malloc, true);
    with_room_to_collect([] {
      switchStack(&programStack, engineStack, [] { return BRIDGE.held.heap->collectSync(JSC::CollectionScope::Full), sweep_engine(), programStack; });
    });
  }
  return !lacks_room_for_mark_stack(spare_room());
}
OUTLINE B collect_jointly(u32 extent, u32 reason) {
  B is_on_engine = (u64)__builtin_frame_address(0) >= HEAP;
  // A search for symbols marks the values of their entries last, when the engine has already freed its objects.
  if (is_collecting || is_in_malloc || question || symbol_search) return false;
  InHeap in_heap;
  if (!is_connected()) return !is_on_engine && (collect(reason | (extent & OLD_IN_PROGRAM ? FULLY : 0)), true);
  B is_complete = extent & WITHOUT_ENGINE || can_engine_collect();
  if (is_on_engine) {
    if (!BRIDGE.is_program_waiting) return false;
    void* waiting = engineStack;
    BRIDGE.wanted_joint = { extent, reason }, BRIDGE.wanted_room = FOR_JOINT, switchStack(&engineStack, nullptr, [] { return programStack; });
    return engineStack = waiting, is_complete;
  }
  if (UNLIKELY(lean.is_on) && !makes_room_for_mark_stack()) return false;
  if (!is_complete) extent |= WITHOUT_ENGINE;
  // No cache keeps anything through a full one.
  if ((extent & (OLD_IN_ENGINE | WITHOUT_ENGINE)) == OLD_IN_ENGINE) {
    for (auto& member : BRIDGE.members) member = {};
    if (extent & SWEEPING && !BRIDGE.keeps_long_strings) for (auto& entry : BRIDGE.long_strings) forget_long(entry);
  }
  // In a small heap, most entries would be old before they are looked at.
  B is_full = extent & OLD_IN_PROGRAM || (STRESSING || program.inspects ? !(collections % 5) : full_work < 2 << 20 && state.used_pages < (8 << 20) / PAGE);
  NO_ROOT i64 credit;
  credit = settling_work, BRIDGE.joint = new Joint(extent, true), collect(reason | (is_full ? FULLY : 0));
  if (has_cleared_pieces && extent & SWEEPING) BRIDGE.joint = new Joint(extent, true), collect(reason | FULLY);
  // The next "settle" need not be full because of this one.
  settling_work = was_full ? i64_max(credit - full_work / 4, 1) : credit;
  return wipe_ended_frames(), is_complete;
}

// For test/joint/graphs.mjs, which sends one of two numbers. Collects once, and lists the names that are still marked.
RARE void take_census(B is_on_engine) {
  static B is_wanted = getenv("BUN_STATIC_LIST_MARKED");
  NO_ROOT B is_due_on_engine;
  auto has = [](f64 signal) { return is_wanted && std::ranges::any_of(BRIDGE.outgoing, [&](auto item) { return item.number == signal; }); };
  if (is_on_engine ? !std::exchange(is_due_on_engine, false) : (is_due_on_engine = has(-424243.5), !has(-424242.5))) return;
  RELEASE_ASSERT(collect_both(ON_REQUEST));
  careful_switches = 255;
  dprintf(1, "census");
  Mover::each_page([](u64 n, Page& page) {
    for (P cell = PAGE_START(n); !is_span(page) && page.size && cell < PAGE_START(n) + page.carved; cell += page.size)
      if (has_bit(live_bits, P_V(cell)) && TAG(cell) == STRING_TAG && LEN(cell) == 12)
        if (auto* name = (char*)memmem(cell, page.size, "\xce\xcf\xc4\xc5" "1", 5)) dprintf(1, " %d", atoi(std::string(name + 5, 7).c_str()));
  });
  dprintf(1, "\n");
}

// For BUN_STATIC_DROP. Takes each wrapper that any collection could take here. No program may notice that.
RARE void drop_wrappers(void) {
  NO_ROOT u32 visits[1 << 14];
  if (!is_connected() || has_finished || is_collecting || !BRIDGE.wrappers.size() || !can_engine_collect()) return;
  auto& vm = BRIDGE.realm->vm();
  B is_on_engine = (u64)__builtin_frame_address(0) >= HEAP;
  // The depth of the engine's stack tells its native callers apart. A recursion must not make ever new places.
  u64 place = (u64)(is_on_engine ? __builtin_frame_address(0) : engineStack) % 61 + (vm.topCallFrame ? (u64)vm.topCallFrame->rawReturnPC() << 6 : 0);
  each_return(6, [&](u32 pc, u64) { place = (place ^ pc) * 0x9e3779b97f4a7c15; }, is_on_engine ? (u64*)programStack + SAVED_FRAME : nullptr);
  if (stress.below(++visits[place * 0x9e3779b97f4a7c15 >> 50]) >= stress.drops) return;
  // First one such as the engine begins by itself.
  if (is_on_engine && !BRIDGE.may_tie) scrub_stack(), vm.heap.collectNow(JSC::Sync, JSC::CollectionScope::Full);
  collect_jointly(OLD_IN_ENGINE | SWEEPING, ON_REQUEST), BRIDGE.releases_left = INT64_MAX;
}

// For "tidyTables" in host.js. The last of the ids is 1, since only the compiler knows how an inferred Map keeps numbers.
static void weak_note_tables(P objects, P ids_by_object, P handles, P ids) {
  for (u32 n = 0; P table : { objects, ids_by_object, handles, ids }) bridge_tables[n++] = P_R(table);
  if (HAS_PARTS) return;
  Elements all(ids);
  RELEASE_ASSERT(all.size == 4 || all.size == 8);
  memcpy(&BRIDGE.bits_of_one, all.at(LEN(ids) - 1), all.size);
}
static B weak_knows_tables(void) { return bridge_tables[HANDLES].word; }
static i64 weak_take_dead_handles(void) { return std::exchange(BRIDGE.dead_handles, 0); }
// The last one before this position, or -1.
static i64 weak_take_dead_key(u64 end) {
  while (BRIDGE.dead_keys && end--) if (Elements(Joint::list_of(EXPOSED_IDS)).key(end) == DEAD_KEY) return BRIDGE.dead_keys--, end;
  return -1;
}

// When to collect. The engine's collector does not know what wrappers and handles keep alive, so this goes by their weight.

static i64 marking_work(void) { return full_work; }
OUTLINE B is_list_of_pairs(P o) { return the_bridge && (o == Joint::list_of(EXPOSED) || o == Joint::list_of(EXPOSED_IDS) || o == Joint::list_of(HANDLES)); }
OUTLINE B provokes_joint(void) {
  // At ever fewer messages.
  return ((STRESSING && stress.seed) || program.inspects) && !(WTF::intHash((uint64_t)(BRIDGE.turns + (collections << 32))) % (16 + BRIDGE.turns / 256));
}
// If the pairs outgrow "room_for_pairs", both heaps are collected fully, unless that would be a long pause. It gets a sixth of the time at most.
NO_ROOT MonotonicTime whole_paid_at;
OUTLINE B lacks_room_for_pairs(void) {
  i64 size = size_of_pairs(), growth = size - (least_of_pairs = i64_min(least_of_pairs, size)), work = least_of_pairs + full_work;
  return growth > i64_max(room_for_pairs(), (512 << 10) + work / 4) && work < 16 << 20 && MonotonicTime::now() > whole_paid_at;
}
// Takes whether a heap has grown by more than the weight explains. Returns the weight at which to do this again.
RARE u64 pace_joint(B has_grown) {
  constexpr i64 ALLOWANCE = 4 << 20;
  // The first two are about the bytes of the engine and the tables, after the last collection that was full there, and the last that was full in both heaps.
  // The third is how many are full in both, since a full collection of the engine alone has freed little.
  NO_ROOT i64 after_full, after_whole, wholes_left, lasting_weight, young_time, limit;
  NO_ROOT B is_sweep_next;
  // The program goes on a little between the steps, so that nobody waits for both.
  if (std::exchange(is_sweep_next, false) && !has_grown) return sweep_engine(), limit;
  auto& heap = BRIDGE.realm->vm().heap;
  auto size = [&] { return (i64)heap.sizeAfterLastCollection() + lasting_weight / 4; };
  f64 start = thread_time();
  lasting_weight = i64_min(lasting_weight, BRIDGE.weight);
  i64 before = size();
  if (!limit) after_full = after_whole = before;
  B takes_whole = wholes_left > 0 || after_full + 8 * (after_full - after_whole) > full_work;
  // The engine's own collections make wrappers old.
  B has_old_wrappers = lasting_weight > 6 * after_full + full_work / 4;
  // Without parts, each request leaves old garbage in the engine. That would be most of what a small server has, which is marked in no time.
  i64 growth = after_full / 2 + (HAS_PARTS ? ALLOWANCE : std::clamp<i64>(full_work, ALLOWANCE / 4, ALLOWANCE)) + (takes_whole ? full_work / 16 : 0);
  B is_full = has_grown || has_old_wrappers || owes_full || before > after_full + growth;
  B is_whole = has_grown || (is_full && takes_whole);
  collect_jointly(is_full * OLD_IN_ENGINE | is_whole * OLD_IN_PROGRAM | has_grown * SWEEPING, has_grown * (ON_REQUEST | AMID_WORK));
  lasting_weight = BRIDGE.weight, is_sweep_next = is_full && !has_grown, BRIDGE.releases_left = has_grown ? INT64_MAX : 8192;
  if (has_grown) whole_paid_at = MonotonicTime::now() + 5_ms * (thread_time() - start);
  i64 after = size();
  if (is_whole) after_whole = after, wholes_left--;
  else if (is_full && 4 * (before - after) < before - after_full) wholes_left = 8;
  if (is_full) after_full = after;
  // Even a young collection reads each weak table, and all of a dictionary that has changed. A single slow one must not raise the peak.
  i64 took = is_full ? young_time : 1e6 * (thread_time() - start), room = ALLOWANCE / 2 + lasting_weight / 8 + std::min(took, young_time) / 3;
  young_time = took, limit = lasting_weight + room;
  BRIDGE.scripts = 0, BRIDGE.script_limit = heap.totalBytesAllocated() + 2 * room;
  return is_sweep_next ? lasting_weight + ALLOWANCE / 32 : limit;
}
