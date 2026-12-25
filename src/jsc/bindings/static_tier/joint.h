// clang-format off
// Once code may tie anything to a wrapper ("keeps_wrappers"), the engine's own collections take none. Only a joint collection does. See "The bridge" in DESIGN.md.
//
// First the static heap is marked without the bridge's tables. The paths among the entries that are left are copied into the engine's heap, and its collector decides.
// Either collection may be a young one, and takes what is old for alive. No code of the program runs between the two.

struct Joint {
  // An entry that only the tables lead to, and its node in a LooseGraph.
  struct Loose { u32 id, node; };
  WTF::Vector<Loose> exposed, handles;
  Vector edges {};
  u32 nodes = 0, named = 0;
  // What only the tables held at the last trace, if that was exact.
  i64 loose_bytes = 0;
  WTF::Vector<u32> dead_handles;
  // How many of "recently_sent" have survived a joint collection, and in which round.
  u64 old_count = 0, round = 0;
};
static Joint& joint(void) { return *(BRIDGE.joint = BRIDGE.joint ?: new Joint); }

// On the program's stack

BEGIN_UNSANITIZED
static i64 count_marked_bytes(void) {
  i64 bytes = 0;
  for (u64 n = first_own() / PAGE; n < page_top; n++)
    if (Page& page = state.pages[n]; page_state[n] == USED) bytes += page.size ? count_bits(live_bits, n) * page.size : has_bit(live_bits, page.head * PAGE) * PAGE;
  return bytes;
}
// Comes behind "weak_note_tables". Returns as "dyn_name_loose" does.
static i64 dyn_trace_tables(u64 extent) {
  // As in protocol.js.
  enum { YOUNG, FULL, EXACT };
  enum { EXPOSED, EXPOSED_IDS, HANDLES };
  // A young collection finds the elements of an old array by their cards, whatever its length is. So they are taken out.
  struct Taken { u64 bytes; R object; u32 at; };
  struct { R list; std::span<Taken> taken; } tables[3] {};
  for (u32 n = 0; n < 3; n++) tables[n].list = bridge_lists[n].list;
  Joint& j = joint();
  j.edges.length = j.named = 0, j.exposed.shrink(0), j.handles.shrink(0);
  B is_tested = STRESSING || program.inspects, was_full = false;
  i64 held_bytes = -1;
  auto take_out = [&](Marker& m) {
    for (auto& [list, taken] : tables) {
      if (!list) continue;
      Elements all(R_P(list));
      RELEASE_ASSERT(all.size <= sizeof(Taken::bytes));
      Taken *first = (Taken*)Scratch::malloc(LEN(R_P(list)) * sizeof(Taken)), *end = first;
      // An entry that is missed only gets old.
      B goes_by_cards = m.is_young() && LEN(R_P(list)) > (is_tested ? 1 << 11 : 1 << 15);
      for (u32 n = 0; n < LEN(R_P(list)); n++)
        if (u64 at = (u64)all.at(n); goes_by_cards && !*card_of(at) && !earlier_cards[at / CARD]) n += (CARD - 1 - at % CARD) / all.size;
        else if (V o = all.first(n); m.is_dead(o) && (list != tables[HANDLES].list || host_is_traced(n, LEN(R_P(list))))) *end = { 0, (R)o, n }, memcpy(&end++->bytes, all.at(n), all.size), memset(all.at(n), 0, all.size);
      taken = { first, end };
    }
  };
  // Returns an object that leads to too much, if any.
  auto find_paths = [&](Marker& m, std::span<Waiting> waiting, B is_exact) -> V {
    LooseGraph graph { m };
    List<V> listed;
    if (!is_exact) graph.most_references = is_tested ? 256 : 1 << 17;
    j.exposed.shrink(0), j.handles.shrink(0), j.nodes = ISOLATED + 1;
    for (u32 kind : { EXPOSED, HANDLES })
      for (Taken entry : tables[kind].taken)
        if (graph.is_loose(entry.object)) listed.append(entry.object), (kind == HANDLES ? j.handles : j.exposed).append({ entry.at, 0 });
    if (!listed.size()) return 0;
    // The engine may still have the key of such an entry, or the collection.
    for (Waiting w : waiting) w.each_value([&](V v) { if (graph.is_loose(v)) graph.entries.append({ w.key.word, word_for(v) }); });
    for (Hidden h : hidden_lists) LEN(R_P(h.list)) = h.length;
    if (graph.find_objects(listed.mutableSpan(), waiting); !graph.too_large) for (V v : listed) graph.find_groups(v);
    for (Hidden h : hidden_lists) LEN(R_P(h.list)) = 0;
    if (graph.too_large) return graph.too_large;
    graph.write_edges(j.edges);
    for (Waiting w : waiting) graph.note_target(w);
    for (u64 n = 0; auto* entries : { &j.exposed, &j.handles }) for (auto& entry : *entries) entry.node = graph.node_of(listed[n++]);
    return j.nodes = graph.nodes + 1, 0;
  };
  auto answer = [&](Marker& m, std::span<Waiting> waiting) {
    if (extent == EXACT) held_bytes = count_marked_bytes();
    loose_targets.length = loose_places.length = 0, was_full = !m.is_young();
    // A callback that the engine holds may lead to all the state of the program. To take that for alive is several times as fast.
    for (u32 tries = 0; V large = find_paths(m, waiting, extent == EXACT || !was_full || ++tries > 3);) m.mark(large), waiting = question->go_on();
    for (auto& [list, taken] : tables)
      for (Taken entry : taken) {
        Elements all(R_P(list));
        P at = all.at(entry.at);
        memcpy(at, &entry.bytes, all.size), note_store(at), page_contents[(u64)at / PAGE] = UNSEARCHED, m.mark(entry.object);
      }
    BRIDGE.traced_in = BRIDGE.turns + 1;
  };
  // In a small heap, most entries would be old before they are looked at.
  B is_full = extent >= FULL || (is_tested ? !(collections % 5) : full_work < 2 << 20 && state.used_pages < (8 << 20) / PAGE);
  i64 credit = settling_work;
  ask({ {}, WTF::move(answer), WTF::move(take_out) }, is_full ? FULLY : 0);
  // The next "settle" need not be full because of this one.
  settling_work = was_full ? i64_max(credit - full_work / 4, 1) : credit;
  j.loose_bytes = held_bytes < 0 ? 0 : count_marked_bytes() - held_bytes;
  if (!HAS_PARTS) return j.exposed.size() ? j.exposed[0].id : -1l;
  for (auto& entry : j.exposed) entry.id = V_i64(ELEMENT(R_P(tables[EXPOSED].list), entry.id - 1));
  return j.named = j.exposed.size(), -1;
}
END_UNSANITIZED
// Only the compiler knows how an inferred Map keeps numbers. So this takes the id at the last position among the exposed objects, and returns the next one, or -1.
static i64 dyn_name_loose(u64 id) {
  Joint& j = joint();
  j.exposed[j.named++].id = id;
  return j.named < j.exposed.size() ? j.exposed[j.named].id : -1l;
}
// Or 0.
static i64 dyn_dead_handle(void) { return joint().dead_handles.size() ? joint().dead_handles.takeLast() : 0; }

// On the engine's stack

// Whether a new one could not take its place, even if it is no weak key.
static B has_own_state(JSObject* o) {
  // Native code holds some callbacks weakly.
  if (has_changed(o->structure()) || o->structure() == BRIDGE.function_structure || o->structure() == BRIDGE.realm->callableProxyObjectStructure()) return true;
  if (handler_of(o) || JSC::isTypedArrayTypeIncludingDataView(o->type()) || o->type() == JSC::JSPromiseType) return false;
  if (auto* buffer = dynamicDowncast<JSC::JSArrayBuffer>(o)) return buffer->impl()->isDetached();
  return o->type() != JSC::JSDateType || may_be_ahead(o);
}
struct JointCollection {
  using Entry = decltype(Bridge::wrappers)::KeyValuePairType;
  // In place of the round of a wrapper that this may take.
  static constexpr u64 UNTIED = 0, TIED = INT64_MAX;
  // Of a handler. It has a number at any other time.
  static constexpr JSC::PropertyOffset EDGES = 3;
  Joint& j = joint();
  JSC::VM& vm = BRIDGE.realm->vm();
  // The table does not change meanwhile.
  WTF::Vector<Entry*> candidates {};
  struct LooseWrapper { Entry* entry; u32 node; B is_tied, was_anchored; JSValue number; };
  struct LooseHandle { u32 id, node; JSC::Weak<JSObject> object; };
  WTF::Vector<LooseWrapper> wrappers {};
  WTF::Vector<LooseHandle> handles {};
  // For what has no handler. A long chain of its entries takes the collector quadratic time.
  JSC::Strong<JSC::JSWeakMap> other_edges {};

  static Entry* entry_at(u64 key) {
    auto found = BRIDGE.wrappers.find(key);
    return found == BRIDGE.wrappers.end() ? nullptr : &*found;
  }
  void each_edge(auto visit) { for (u64 n = 0; n < j.edges.length; n += 2) if ((i32)j.edges.items[n + 1] > 0) visit(j.edges.items[n], j.edges.items[n + 1]); }
  // They are in no order, so each step from an entry to its handler would wait for memory.
  void each_candidate(auto visit, B reads_objects) {
    for (u64 n = 0; n < candidates.size(); visit(candidates[n++])) {
      if (n + 24 >= candidates.size()) continue;
      if (__builtin_prefetch(candidates[n + 24]->value.object.unsafeImpl()); !reads_objects) continue;
      __builtin_prefetch(candidates[n + 16]->value.object.get());
      if (JSObject* o = candidates[n + 8]->value.object.get(); o && o->type() == JSC::ProxyObjectType) __builtin_prefetch((void*)JSValue::encode(uncheckedDowncast<JSC::ProxyObject>(o)->handler()));
    }
  }
  void find_candidates(B takes_all) {
    auto young = std::exchange(BRIDGE.young_wrappers, {});
    candidates.reserveCapacity(takes_all ? BRIDGE.wrappers.size() : young.size());
    if (takes_all) for (j.old_count = 0, BRIDGE.collected.shrink(0); auto& entry : BRIDGE.wrappers) candidates.append(&entry);
    else for (i32 id : young) if (Entry* entry = entry_at(table_key(id))) candidates.append(entry);
    each_candidate([](Entry* entry) { entry->value.round = entry->value.object && has_own_state(entry->value.object.get()) ? TIED : UNTIED; }, true);
    i64 keys = each_weak_key([&](JSC::JSCell* key) {
      // It may be a likeness.
      if (JSValue id = key->isObject() ? static_id(JSC::asObject(key)) : JSC::jsUndefined(); id.isNumber())
        if (Entry* entry = entry_at(table_key(id.asNumber())); entry && entry->value.round == UNTIED) entry->value.round = TIED;
    });
    if (keys > MAX_WEAK_KEYS) for (Entry* entry : candidates) entry->value.round = TIED;
  }
  // A node holds the objects of its handles, its tied wrappers and the nodes that it leads to. One that would be empty is not made.
  void copy_edges(void) {
    struct Node { u32 size; B leads_on; JSC::JSCellButterfly* list; };
    WTF::Vector<Node> nodes(j.nodes, [](size_t) { return Node {}; });
    for (auto& w : wrappers) nodes[w.node].size += w.is_tied;
    for (auto& h : handles) nodes[h.node].size++;
    nodes[ISOLATED].size = 0;
    // The edges to a node are behind those from it, but for one to itself.
    each_edge([&](u32 from, u32 to) { if (from == to || nodes[to].size) nodes[from].size += from != to, nodes[from].leads_on = true; });
    for (Node& node : nodes)
      if (node.size && !(node.list = JSC::JSCellButterfly::tryCreateFilled(vm, JSC::CopyOnWriteArrayWithContiguous, node.size, JSC::jsUndefined()))) die("out of memory");
    auto add = [&](Node& node, JSC::JSCell* cell) { RELEASE_ASSERT(node.size); node.list->setIndex(vm, --node.size, cell); };
    auto link = [&](JSObject* o, Node& node) {
      if (!other_edges) other_edges.set(vm, JSC::JSWeakMap::create(vm, BRIDGE.realm->weakMapStructure()));
      JSValue list = node.list;
      // One object of the engine may stand for several.
      if (JSValue known = other_edges->get(o); known.isCell()) {
        auto* both = JSC::JSCellButterfly::tryCreateFilled(vm, JSC::CopyOnWriteArrayWithContiguous, 2, known);
        if (!both) die("out of memory");
        both->setIndex(vm, 0, std::exchange(list, both));
      }
      other_edges->set(vm, o, list);
    };
    each_edge([&](u32 from, u32 to) { if (from != to && nodes[to].list) add(nodes[from], nodes[to].list); });
    for (auto& h : handles) if (Node& node = nodes[h.node]; node.list && (add(node, h.object.get()), node.leads_on)) link(h.object.get(), node);
    for (auto& w : wrappers) {
      Node& node = nodes[w.node];
      if (!node.list) continue;
      JSObject* o = w.entry->value.object.get();
      if (w.is_tied) add(node, o);
      if (!node.leads_on) continue;
      if (JSObject* handler = handler_of(o); handler && handler->getDirect(EDGES).isNumber()) w.number = handler->getDirect(EDGES), handler->putDirectOffset(vm, EDGES, node.list);
      else link(o, node);
    }
  }
  // Its frame has addresses, so it ends before the collection.
  NEVER_INLINE void let_go(B takes_all) {
    JSC::DeferGCForAWhile deferred(vm);
    find_candidates(takes_all);
    wrappers.reserveCapacity(j.exposed.size()), handles.reserveCapacity(j.handles.size());
    for (auto [id, node] : std::exchange(j.exposed, {})) {
      Entry* entry = entry_at(table_key(id));
      if (!entry || !entry->value.object) continue;
      B is_tied = entry->value.round == TIED, was_anchored = BRIDGE.anchored.remove(entry->key);
      if (is_tied) entry->value.round = UNTIED;
      wrappers.append({ entry, node, is_tied || was_anchored, was_anchored, {} });
    }
    for (auto [id, node] : std::exchange(j.handles, {})) if (BRIDGE.hosts[id].has_object()) handles.append({ id, node, JSC::Weak(BRIDGE.hosts[id].get()) });
    copy_edges();
    for (auto& h : handles) BRIDGE.hosts.clear(h.id);
    BRIDGE.recently_sent.shrink(j.old_count);
    for (Entry* entry : candidates) if (entry->value.round == TIED) hold_wrapper(entry->value);
  }
  void take_back(void) {
    WTF::Vector<u8> is_alive(j.nodes, [](size_t) { return u8 {}; });
    for (auto& h : handles)
      if (h.object) is_alive[h.node] = true, BRIDGE.hosts.set(h.id, h.object.get());
      else j.dead_handles.append(h.id);
    for (auto& w : wrappers)
      if (JSObject* o = w.entry->value.object.get()) {
        if (is_alive[w.node] = true; w.number) handler_of(o)->putDirectOffset(vm, EDGES, w.number);
        if (w.was_anchored) BRIDGE.anchored.set(w.entry->key, JSC::Strong<JSObject>(vm, o));
      }
    each_candidate([](Entry* entry) { if (!hold_wrapper(entry->value)) BRIDGE.weight -= std::exchange(entry->value.weight, 0), BRIDGE.collected.append(entry->key); }, false);
    for (u64 n = j.edges.length; n && loose_targets.length + loose_places.length; n -= 2) if (i32 to = j.edges.items[n - 1]; to > 0) is_alive[to] |= is_alive[j.edges.items[n - 2]];
    drop_loose_targets(is_alive.span()), free(std::exchange(j.edges, {}).items);
    j.old_count = BRIDGE.recently_sent.size(), j.round = BRIDGE.round;
  }
};
static u64 collect_jointly(B is_full, B at_once) {
  JointCollection c;
  if (std::exchange(BRIDGE.traced_in, 0) != BRIDGE.turns || c.j.named != c.j.exposed.size()) return 0;
  u64 turns = BRIDGE.turns;
  c.let_go(is_full || c.j.round != BRIDGE.round), scrub_stack();
  c.vm.heap.collectSync(is_full ? JSC::CollectionScope::Full : JSC::CollectionScope::Eden);
  RELEASE_ASSERT(turns == BRIDGE.turns);
  c.take_back();
  if (BRIDGE.waitable.size()) release_waitable();
  // It is old now, and would be read by each young collection.
  if (c.other_edges) {
    JSC::MarkedArgumentBuffer entries;
    if (c.other_edges->takeSnapshot(entries); entries.hasOverflowed()) die("out of memory");
    for (u64 n = 0; n < entries.size(); n += 2) c.other_edges->remove(entries.at(n).asCell());
  }
  BRIDGE.releases_left = at_once ? INT64_MAX : 8192;
  return c.j.loose_bytes;
}
static i64 marking_work(void) { return full_work; }
OUTLINE B provokes_joint(void) {
  // At ever fewer messages.
  if ((STRESSING && stress.seed) || program.inspects) return !(WTF::intHash((uint64_t)(BRIDGE.turns + (collections << 32))) % (16 + BRIDGE.turns / 256));
  // The static collection that is nearly due would make their objects old.
  return BRIDGE.young_wrappers.size() > 2048 && 16 * until_collection < allowance;
}
