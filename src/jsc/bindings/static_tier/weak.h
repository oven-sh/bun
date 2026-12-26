// clang-format off
// What a collection does not take for a reference: the keys of weak collections, the targets of weak references, and the tables of the bridge.
//
// A weak collection in parts is a table that the marker knows by its shape. In other programs it is a Map whose two arrays are listed here.
// A full collection overwrites their dead entries, and "sweep" in runtime/library.js takes those out later.

// It equals no value. A comparison may read its tag, which is that of no class.
constexpr V DEAD_KEY = STATE + offsetof(State, mask);
static void weak_watch(P keys, P values) { vector_push(&weak_lists, P_R(keys)), vector_push(&weak_lists, P_R(values)); }
struct Elements {
  static constexpr Outline::Step ANY_VALUE {};
  P data;
  u64 size = 8;
  std::span<const Outline::Step> steps { &ANY_VALUE, 1 };
  Elements(P list) : data(DATA(list)) {
    if (auto& o = OUTLINE_OF(list); !is_dynamic(list)) size = o.element_size, steps = { (Outline::Step*)R_P(o.steps) + o.fields, o.element_steps };
  }
  P at(u64 n) { return data + n * size; }
  V first(u64 n) { return steps.empty() ? 0 : follow(at(n), steps[0]); }
  // A list of symbols has no steps.
  V key(u64 n) { return steps.empty() && size >= 4 ? +UNTYPED(R, at(n)) : first(n); }
  void each(u64 n, auto visit) { for (auto step : steps) visit(follow(at(n), step)); }
};
static B weak_is_dead(P key) { return (V)key == DEAD_KEY; }
// Or -1.
static i64 weak_next_dead(P list, u64 from) {
  // Or the room that dead entries take would put off the collection that finds them.
  if (!from && LEN(list) >= 4096 && 256l * LEN(list) > full_work) collect(FULLY);
  for (Elements keys(list); from < LEN(list); from++) if (keys.key(from) == DEAD_KEY) return from;
  return -1;
}
// Fills a table of a Map with those of the first entries of another that are not deleted. They may be the same.
static void weak_link(P table, P old, u64 length) {
  u32 buckets = LEN(table) / 3, count = 0;
  i32 *heads = (i32*)BYTES_OF(table), *to = heads + buckets, *from = (i32*)BYTES_OF(old) + LEN(old) / 3;
  if (table == old) memset(heads, 0, 4ul * buckets);
  for (i32* end = from + 2 * std::min<u64>(length, LEN(old) / 3); from < end && count < buckets; from += 2)
    if (i32 hash = *from; hash >= 0) to[0] = hash, to[1] = std::exchange(heads[hash & (buckets - 1)], ++count), to += 2;
}

// Arrays that look empty while a collection marks.
struct Hidden { R list; u32 length; };
static Hidden hide(Marker& m, R list) { return m.set(m.storage_of(R_P(list))), Hidden { list, std::exchange(LEN(R_P(list)), 0) }; }
static std::span<Hidden> hidden_lists;
// An entry holds its value once its key is marked. "values" is 0 in a table. For a place in the lists of targets.h, so is "keys", and "at" is its code.
struct Waiting {
  R key, keys, values;
  u32 at;
  P place(void) { return DATA(R_P(keys)) + 8ul * at; }
  void each_value(auto visit) { LIKELY(keys.word) ? Elements(R_P(values ?: keys)).each(at + !values, visit) : at & 1 ? visit(+target_of_code(at).object) : (void)0; }
  // Or 0, unless it is the table of a WeakRef.
  u32 stamp(void) { return keys.word && !values.word ? STAMP_OF(R_P(keys)) : 0; }
};
// Which objects would be dead but for these arrays. "answer" is called when all else is marked.
static struct Question {
  Hidden lists[4];
  WTF::Function<void(Marker&, std::span<Waiting>)> answer;
  // Called before anything is marked. Only a full collection hides the arrays.
  WTF::Function<void(Marker&)> prepare {};
  // For "answer", once it has marked something. Returns the entries that wait then.
  WTF::Function<std::span<Waiting>()> go_on {};
}* question;
// The arrays of the two maps of objects that the bridge has exposed, and that of its handles. Only for the next question.
static Hidden bridge_lists[3];
static void ask(Question asked, u32 reason = FULLY) { std::ranges::fill(bridge_lists, Hidden {}), question = &asked, collect(reason), question = nullptr; }

// A WeakRef in parts is a table with one key. These are pairs of such a table, if the last trace has found its key loose, and the node that decides on that.
static VectorOf<R> loose_targets;
// The engine has freed what their handles stood for, so they must not come back while they wait for the next collection here.
static void drop_loose_targets(std::span<const u8> is_alive) {
  for (u64 n = 0, end = std::exchange(loose_targets.length, 0); n < end; n += 2)
    if (V t = loose_targets.items[n]; t && !is_alive[loose_targets.items[n + 1]] && ELEMENT(t, 0) != HOLE) remove_entry(t, DATA(t), 1);
  for (u64 n = 0, end = std::exchange(loose_places.length, 0); n < end; n += 2)
    if (u32 code = loose_places.items[n]; has_place(code) && !is_alive[loose_places.items[n + 1]]) clear_target(code);
}

// The marker does not see symbols. So it sets aside the entries of those that are not known to be in use, and notes what only their values lead to.
static struct SymbolSearch {
  SymbolSet is_used;
  WTF::Vector<Waiting> entries {};
  // As "live_bits", from "first_own" on.
  WTF::Vector<u64> aside {};
  B is_aside(Address cell) {
    u64 n = (cell - first_own()) / GRANULE;
    return n / 64 < aside.size() && aside[n / 64] >> n % 64 & 1;
  }
  UNSANITIZED void scan(P at, u64 size) {
    for (P end = at + size; at + 4 <= end; at += 4) each_symbol_at(at, end, [&](Address symbol) { is_used[symbol_number(symbol)] = true; });
  }
  // The values of these entries, and the small cells that have been marked since "aside" was copied. What this misses takes another round.
  void follow(std::span<const Waiting> ready, std::span<const u64> bits) {
    for (Waiting w : ready) if (Elements values(R_P(w.values ?: w.keys)); values.size) scan(values.at(w.at + !w.values), values.size);
    for (u64 n = 0; n < bits.size(); n++)
      for (u64 added = bits[n] & ~aside[n]; added; added &= added - 1)
        // A cell may start in the middle of a granule.
        if (Address last = first_own() + (64 * n + std::countr_zero(added) + 1) * GRANULE - 1; PAGE_OF(last)->size && !has_no_references(*PAGE_OF(last))) scan(R_P(start_of_cell(last)), PAGE_OF(last)->size);
  }
}* symbol_search;
static void clear_entry(Waiting w) {
  Elements keys(R_P(w.keys)), values(R_P(w.values ?: w.keys));
  if (w.values) UNTYPED(R, keys.at(w.at)) = DEAD_KEY, memset(values.at(w.at), 0, values.size);
  // An array of the image may have been visited twice.
  else if (keys.first(w.at) != HOLE) remove_entry(w.keys, keys.at(w.at), 1);
}
// A full collection has to follow before any symbol is used again, since a weak reference may still lead to one of the values.
RARE void drop_symbol_entries(void) {
  SymbolSearch search { no_symbols() };
  // The engine may still have these.
  if (the_bridge) for (Address own : BRIDGE.own_symbols.values()) if (is_new_symbol(own)) search.is_used[symbol_number(own)] = true;
  auto is_used = [&](Waiting w) -> B { return search.is_used[symbol_number(w.key)]; };
  auto is_searched = [](Address cell) { return is_marked_cell(cell) && !symbol_search->is_aside(cell); };
  symbol_search = &search;
  // Each round follows some more steps from a value to a key. The last takes all values for alive.
  for (u32 rounds = 6; rounds--;) {
    search.entries.shrink(0), collect(AMID_OBJECT | FULLY);
    if (search.entries.isEmpty()) break;
    if (!rounds) search.aside.clear();
    WTF::Vector<std::pair<P, u32>> blanked;
    blanked.reserveInitialCapacity(search.entries.size());
    auto blank = [&](R list, u32 at) {
      Elements all(R_P(list));
      for (P word = all.at(at); word + 4 <= all.at(at + 1); word += 4)
        each_symbol_at(word, all.at(at + 1), [&](Address) { if (u32 was = UNTYPED(u32, word)) blanked.append({ word, was }), UNTYPED(u32, word) = 0; });
    };
    for (Waiting w : search.entries) if (blank(w.keys, w.at); rounds) blank(w.values ?: w.keys, w.at + !w.values);
    note_used_symbols(search.is_used, (P)__builtin_frame_address(0), is_searched);
    for (auto [word, was] : blanked) UNTYPED(u32, word) = was;
    if (std::ranges::all_of(search.entries, is_used)) break;
    if (rounds && std::ranges::any_of(search.entries, is_used)) continue;
    for (rounds = 0; Waiting w : search.entries) if (!is_used(w)) clear_entry(w);
    // Such a target could bring back a symbol without its entries.
    auto& targets = target_lists[OF_REFERENCES].all;
    for (u32 at = 0; at < targets.length; at++) if (search.is_aside(targets.items[at].object)) clear_target(code_of_place(OF_REFERENCES, at, false));
  }
  symbol_search = nullptr;
}

static void hide_weak_lists(Marker& m) {
  if (question || symbol_search) m.idle_limit = 0;
  if (question && question->prepare) question->prepare(m);
  if (m.is_young()) return;
  hidden_lists = { (Hidden*)Scratch::malloc(weak_lists.length * sizeof(Hidden)), weak_lists.length };
  for (u64 n = 0; n < weak_lists.length; n++) hidden_lists[n] = hide(m, weak_lists.items[n]);
  if (question) for (Hidden& h : question->lists) if (h.list) h = hide(m, h.list);
}
static void show_weak_lists(Marker& m) {
  static u64 old;
  for (Hidden h : std::exchange(hidden_lists, {})) LEN(R_P(h.list)) = m.is_dead(h.list) ? 0 : h.length;
  for (u64 n = old *= m.keeps_marks(); n < weak_lists.length; n += 2)
    if (R keys = weak_lists.items[n], values = weak_lists.items[n + 1]; !m.is_dead(keys) && !m.is_dead(values)) weak_lists.items[old++] = keys, weak_lists.items[old++] = values;
  weak_lists.length = old;
  for (u64 n = 0; n < loose_targets.length; n += 2) if (m.is_dead(loose_targets.items[n])) loose_targets.items[n] = 0;
}
OUTLINE void sift(Marker&, List<Waiting>&, List<Hidden*>&, const WTF::ScopedLambda<void()>&);
// A target waits for its WeakRef if that keeps it, and otherwise for itself.
OUTLINE void list_targets(Marker& m, ShownTargets& shown, List<Waiting>& waiting) {
  for (u32 n : { OF_REFERENCES, OF_REGISTRIES })
    target_lists[n].each(m, [&](u32 at, Target t) {
      if (!m.is_dead(t.object)) return;
      B is_kept = !clears_targets || shown.keeps(t.stamp, t.object);
      waiting.append({ is_kept ? t.holder : t.object, 0, 0, code_of_place(n, at, is_kept) });
    });
}
OUTLINE void mark_target(Marker& m, Waiting w) { m.mark(w.key), w.each_value([&](V v) { m.mark(v); }); }
static void settle_weakly(Marker& m) {
  ShownTargets shown { m };
  B keeps_shown = false;
  List<Waiting> waiting;
  List<Hidden*> unreached;
  for (u64 n = 0; n < hidden_lists.size(); n += 2) unreached.append(&hidden_lists[n]);
  auto mark = [&](V v) { m.mark(v); };
  SymbolSearch* search = m.verifies ? nullptr : symbol_search;
  auto mark_entry = [&](Waiting w) __attribute__((always_inline)) {
    if (w.values) m.mark(w.key), Elements(R_P(w.values)).each(w.at, mark);
    else if (LIKELY(w.keys.word)) m.mark_at(w.place()), m.mark_at(w.place() + 8);
    else mark_target(m, w);
  };
  auto take_entry = [&](Waiting w) __attribute__((noinline)) {
    if (UNLIKELY(search) && is_new_symbol(w.key) && !shown.keeps(w.stamp(), w.key)) search->entries.append(w);
    else mark_entry(w);
  };
  auto try_entry = [&](Waiting w) __attribute__((always_inline)) {
    if (m.work += 8; m.is_dead(w.key) && !(UNLIKELY(keeps_shown) && shown.keeps(w.stamp(), w.key))) return false;
    return take_entry(w), true;
  };
  auto try_lists = [&](Hidden* h) {
    if (m.is_dead(h[0].list) && m.is_dead(h[1].list)) return false;
    m.mark(h[0].list), m.mark(h[1].list);
    Elements keys(R_P(h[0].list)), values(R_P(h[1].list));
    // An entry may be half made.
    u32 whole = std::min(h[0].length, h[1].length);
    for (u32 n = 0; n < whole; n++) if (Waiting w { (R)keys.key(n), h[0].list, h[1].list, n }; !try_entry(w)) waiting.append(w);
    for (u32 n = whole; n < h[0].length; n++) keys.each(n, mark);
    for (u32 n = whole; n < h[1].length; n++) values.each(n, mark);
    return true;
  };
  auto settle_entries = [&] {
    for (u64 round = 0, changes = 1; changes || m.weak_tables.size(); round++, m.finish()) {
      // A long chain of entries, or of collections, would take a round for each.
      if (round == 16) for (Hidden* h : unreached) m.mark(h->list);
      if (round >= 4 && std::has_single_bit(round)) {
        m.weak_edges.shrink(0), m.weak_heads.resize(std::bit_ceil(waiting.size() + 1)), std::ranges::fill(m.weak_heads, 0);
        for (Waiting w : waiting)
          w.each_value([&](V v) { if (m.is_dead(v)) m.weak_edges.append({ w.key, (R)v, std::exchange(m.weak_head(w.key), m.weak_edges.size() + 1) }); });
      }
      changes = m.weak_tables.size() ?: waiting.removeAllMatching(try_entry);
      changes += unreached.removeAllMatching(try_lists);
      for (R t : m.weak_tables)
        for (u32 n = 0; n < LEN(R_P(t)); n += 2) if (Waiting w { (R)ELEMENT(R_P(t), n), t, 0, n }; !try_entry(w)) waiting.append(w);
      m.weak_tables.shrink(0);
    }
  };
  if (!m.verifies && (note_firm_bytes(), has_shown_targets)) follow_turns_of_engine();
  settle_entries();
  B has_targets = UNLIKELY(has_shown_targets || listed_targets()) && !m.verifies;
  if (has_targets) {
    u64 others = waiting.size();
    // There may be no room to wait for a review.
    clears_targets |= is_pressed || is_relieving_both || marked_bytes + marked_bulk > 1 << 30;
    list_targets(m, shown, waiting), keeps_shown = has_shown_targets && HAS_PARTS;
    if (waiting.size() > (keeps_shown ? 0 : others)) {
      B keeps_all = !clears_targets && !HAS_PARTS, weighs = !m.is_young() && (keeps_all || (has_shown_targets && !showings.is_promising));
      i64 before = weighs ? most_marked_bytes() : 0;
      settle_entries();
      i64 kept = weighs && (keeps_all || shown.is_suspect) ? most_marked_bytes() - before : 0;
      if (keeps_all && kept > 1 << 20) clears_targets = is_review_overdue = true;
      showings.is_promising |= kept > before / 8 + (256 << 10);
    }
  }
  if (m.idle_limit = 0; m.idle.size()) sift(m, waiting, unreached, [&] { m.finish(), settle_entries(); });
  if (search) {
    std::span bits(live_bits + first_own() / GRANULE / 64, live_bits + page_top * PAGE / GRANULE / 64);
    // A stale word in a value makes a chain too.
    for (u32 steps = 0; search; steps++) {
      WTF::Vector<Waiting> ready;
      search->aside = std::span<const u64>(bits);
      search->entries.removeAllMatching([&](Waiting w) { return search->is_used[symbol_number(w.key)] && (ready.append(w), true); });
      for (Waiting w : ready) mark_entry(w);
      if (ready.isEmpty()) search = nullptr;
      else if (m.finish(), settle_entries(); steps < 128) search->follow(ready.span(), bits);
    }
    for (Waiting w : symbol_search->entries) mark_entry(w);
    m.finish(), settle_entries();
    for (u64 n = 0; n < bits.size(); n++) symbol_search->aside[n] ^= bits[n];
  }
  if (question && !m.verifies) {
    for (Hidden h : question->lists) if (h.list) m.mark(h.list);
    m.finish();
    for (Hidden h : question->lists) if (h.list) LEN(R_P(h.list)) = h.length;
    question->go_on = [&] { return m.finish(), settle_entries(), waiting.mutableSpan(); };
    question->answer(m, waiting.mutableSpan());
    for (Hidden h : question->lists) if (h.list) *m.top++ = h.list.word;
    m.finish(), settle_entries();
  }
  m.weak_edges.shrink(0);
  // Only a review asks for that.
  if (HAS_PARTS && !m.is_young()) for (Waiting w : waiting) showings.cleared += !!w.stamp();
  for (Waiting w : waiting) if (w.keys) clear_entry(w);
  if (shown.is_suspect) showings.is_suspect = true, showings.suspects_engine |= !!question;
  if (has_targets && has_shown_targets) shown.note_orphans();
  if (has_targets) sweep_targets(m);
}

// Empties the elements that nothing else leads to.
static void dyn_drop_unheld(P list) {
  forget_everything();
  ask({ { { P_R(list) } }, [&](Marker& m, auto) { for (u32 n = 0; n < LEN(list); n++) if (m.is_dead(ELEMENT(list, n))) ELEMENT(list, n) = 0; } });
}

// The bridge

static void weak_note_tables(P objects, P ids, P handles) {
  for (u32 n = 0; P map : { objects, ids }) bridge_lists[n++].list = HAS_PARTS ? +(R)FIELD(P_V(map), 0) : P_R(map);
  bridge_lists[2].list = P_R(handles);
}
static void each_reference(P o, auto visit) {
  auto each = [&](P at, u64 count) { for (u64 n = 0; n < count; n++) visit(UNTYPED(V, at + 8 * n)); };
  if (TAG(o) == STRING_TAG) return;
  if (TAG(o) == CELL_TAG) return each(o + 8, LEN(o));
  if (is_indexed(o) && is_dynamic(o) && is_list(o)) each(DATA(o), LEN(o));
  if (is_indexed(o) && !is_dynamic(o) && !has_only_numbers(o)) for (u32 n = 0; n < LEN(o); n++) Elements(o).each(n, visit);
  if (const Outline& outline = OUTLINE_OF(o); !is_dynamic(o)) {
    for (auto step : std::span((Outline::Step*)R_P(outline.steps), outline.fields)) visit(follow(o, step));
    if (outline.tables[0]) each_in_table(TABLE((TableRef*)(o + outline.tables[0])), [&](Key, V value) { visit(value); });
    return;
  }
  if (Body* b = body_of(o); visit(b->proto), b->room) each(R_P(b->slots), SHAPE(b)->count);
  for (const Field& f : fields_of(o)) visit(value_in(o, f));
  for (R half : halves_of_promise(o)) visit(half);
  if (is_function(P_V(o))) each(o + 24, INFO(o)->captures);
}
// The objects that only the tables keep alive. They may be most of the program's state, but the engine only has to know which of those in the tables
// lead to which. So it gets a graph with the same paths among these, and hardly any other nodes.
struct LooseGraph {
  struct Edge { u32 from, to; };
  // Objects that all lead to each other. It is only made if one is in the tables, if it is large, or if it leads to several groups, which have lower numbers.
  // "size" includes what the search has first found from there and has no group. "owner" is the group that all paths to it come through, or itself.
  struct Group { u32 size, owner, seen_from, node; };
  static constexpr u32 LARGE_GROUP = 64;
  // The first object of what may become a group, by the sizes that the stacks had when it was entered.
  struct Start { u32 open, found, pending, listed, size; };
  // The state of an object is one of these, its group, or OPEN with its position in "open".
  enum : u32 { UNVISITED, LISTED, DEAD_END, FIRST_GROUP, OPEN = 1u << 31 };

  Marker& m;
  u64* seen = m.new_bits();
  // Those that have a state. In a large heap, one that is only reached once and is not asked about has none, since that memory may be lacking.
  u64* ranked = seen;
  // For each word of "ranked" that is not 0, how many bits the earlier ones have, plus 1. That gives each object its place in "states".
  u32 *ranks = nullptr, *states = nullptr;
  // The first are from the keys of weak entries to their values, by address. The others are among groups.
  List<Edge> entries {}, edges {};
  List<Group> groups {};
  List<Start> starts {};
  List<R> pending {};
  List<u32> open {}, found {};
  u32 closings = 0, nodes = ISOLATED;

  B is_loose(V v) { return m.is_dead(v) && TAG(v) != STRING_TAG; }
  B is_loose_target(Waiting w) { return !w.values && m.is_dead(w.key) && has_bit(seen, w.key); }
  u32 rank(Address p) { return ranks[p / GRANULE / 64] + std::popcount(ranked[p / GRANULE / 64] & ((1ul << p / GRANULE % 64) - 1)); }
  void each_successor(R p, auto visit) {
    each_reference(R_P(p), [&](V v) __attribute__((always_inline)) { if (v - HEAP < UPPER_END - HEAP) visit(v); });
    if (UNLIKELY(entries.size())) for (Edge entry : std::ranges::equal_range(entries, p.word, {}, &Edge::from)) visit(address_for(entry.to));
  }
  // The search gives up at a listed object that adds more references than this.
  u64 most_references = INT64_MAX;
  V too_large = 0;
  void find_objects(std::span<V> listed, std::span<Waiting> waiting) {
    u64 references = 0, count = 0;
    // A limit on the process counts these even if they are never touched.
    if (most_references == INT64_MAX && (STRESSING || state.used_pages > (64 << 20) / PAGE) && !lacks_room_beside_heap((page_top * PAGE - m.low) / 8))
      ranked = (u64*)Scratch::blank((page_top * PAGE - m.low) / GRANULE / 8) - m.low / GRANULE / 64;
    auto reach = [&](V v) {
      if (!is_loose(v)) return;
      if (references++; has_bit(seen, v)) put_bit(ranked, v, true);
      else put_bit(seen, v, true), pending.append(v), count++;
    };
    std::ranges::sort(entries, {}, &Edge::from);
    for (V v : listed)
      for (u64 limit = (reach(v), references + most_references); pending.size();)
        if (each_successor(pending.takeLast(), reach); references > limit) return void(too_large = v);
    for (V v : listed) if (is_loose(v)) put_bit(ranked, v, true);
    for (Waiting w : waiting) if (is_loose_target(w)) put_bit(ranked, w.key, true);
    u64 first = m.low / GRANULE / 64, end = page_top * PAGE / GRANULE / 64, places = 1;
    ranks = (u32*)Scratch::malloc(4 * (end - first)) - first;
    auto count_bits = [&](u64 from, u64 to) { for (u64 n = from; n < to; n++) if (ranked[n]) ranks[n] = places, places += std::popcount(ranked[n]); };
    // Those of the gap have not been cleared.
    if (m.low < first_own()) count_bits(first, (HEAP + program.heap_size) / GRANULE / 64);
    count_bits(first_own() / GRANULE / 64, end);
    states = (u32*)Scratch::calloc(4 * places);
    for (V v : listed) if (is_loose(v)) states[rank(v)] = LISTED;
    // What a list outgrows is not reused, and what it does not fill is not touched.
    open.reserveCapacity(count), starts.reserveCapacity(count), groups.reserveCapacity(FIRST_GROUP + count);
    edges.reserveCapacity(references), found.reserveCapacity(references);
    while (groups.size() < FIRST_GROUP) groups.append(Group {});
  }
  void close_group(void) {
    Start start = starts.takeLast();
    u32 end = start.found;
    closings++;
    for (u32 to : found.subspan(start.found)) if (std::exchange(groups[to].seen_from, closings) != closings) found[end++] = to;
    u32 group = end > start.found ? found[start.found] : DEAD_END;
    if (start.listed || start.size >= LARGE_GROUP || end > start.found + 1) {
      group = groups.size();
      groups.append(Group { start.size, start.listed ? group : 0, 0, 0 });
      for (u32 n = start.found; n < end; n++) edges.append(Edge { group, found[n] });
      // Those in the tables lead to each other.
      if (start.listed > 1) edges.append(Edge { group, group });
    } else starts.last().size += start.size;
    while (open.size() > start.open) states[open.takeLast()] = group;
    found.shrink(start.found);
    if (group != DEAD_END) found.append(group);
  }
  // The path-based search for strongly connected components.
  void find_groups(R from) {
    for (pending.append(from); pending.size();) {
      R p = pending.takeLast();
      u32 at = has_bit(ranked, p) ? rank(p) : 0, was = at ? states[at] : UNVISITED;
      if (was <= LISTED) {
        starts.append(Start { (u32)open.size(), (u32)found.size(), (u32)pending.size(), was == LISTED, 1 });
        states[at] = OPEN | open.size(), open.append(at);
        each_successor(p, [&](V v) { if (m.is_dead(v) && has_bit(seen, v)) pending.append(v); });
        // A long list takes as much time as many objects.
        starts.last().size += (pending.size() - starts.last().pending) / 8;
      } else if (was & OPEN) {
        while (starts.last().open > was - OPEN) {
          Start inner = starts.takeLast();
          starts.last().listed += inner.listed, starts.last().size += inner.size;
        }
      } else if (was != DEAD_END) found.append(was);
      while (starts.size() && starts.last().pending == pending.size()) close_group();
    }
    found.shrink(0);
  }
  u32 node_for(Group& group) { return group.node = group.node ?: ++nodes; }
  // A group that has an owner leaves its edges and its size to that.
  void write_edges(Vector& words) {
    for (u64 n = edges.size(); n--;) {
      u32 from = groups[edges[n].from].owner, &owner = groups[edges[n].to].owner;
      owner = !owner || owner == from ? from : edges[n].to;
    }
    for (Group& group : groups) group.seen_from = 0, groups[group.owner].size += std::exchange(group.size, 0);
    auto write_node = [&](Group& group) { vector_push(&words, node_for(group)); };
    for (Group& group : groups) if (group.size >= LARGE_GROUP) write_node(group), vector_push(&words, -group.size);
    for (Edge edge : edges)
      if (u32 from = groups[edge.from].owner; groups[edge.to].owner == edge.to && std::exchange(groups[edge.to].seen_from, from) != from)
        write_node(groups[from]), write_node(groups[edge.to]);
  }
  // If that node stays, so does all that the key leads to. If not, nothing leads to the key.
  void note_target(Waiting w) {
    if (!is_loose_target(w) || (w.keys ? LEN(R_P(w.keys)) != 2 : w.at & 1)) return;
    if (u32 group = states[rank(w.key)]; group == DEAD_END) return;
    else if (u32 node = node_for(groups[groups[group].owner]); w.keys) vector_push(&loose_targets, w.keys), vector_push(&loose_targets, node);
    else vector_push(&loose_places, w.at), vector_push(&loose_places, node);
  }
  u32 node_of(V v) { return !is_loose(v) ? 0 : groups[states[rank(v)]].node ?: ISOLATED; }
};
// For cycles through both heaps. It adds about the number of objects that stay alive, then for each of "listed" its node
// if only the tables keep it alive or else 0, then the edges among the nodes, which are numbered without gaps.
// An edge to a negative number tells about how many objects its node stands for. "held" is the array that has the list, if any.
static void trace_listed(std::span<V> listed, P held, Vector& words) {
  NO_ROOT i64 firm_bytes;
  ask({ { { P_R(held) }, bridge_lists[0], bridge_lists[1], bridge_lists[2] }, [&](Marker& m, std::span<Waiting> waiting) {
    firm_bytes = is_marking_long() ? most_marked_bytes() : 0;
    LooseGraph graph { m };
    // The engine may still have the key of such an entry, or the collection.
    for (Waiting w : waiting) w.each_value([&](V v) { if (graph.is_loose(v)) graph.entries.append({ w.key.word, word_for(v) }); });
    for (Hidden h : hidden_lists) LEN(R_P(h.list)) = h.length;
    graph.find_objects(listed, waiting);
    for (V v : listed) if (graph.is_loose(v)) graph.find_groups(v);
    for (Hidden h : hidden_lists) LEN(R_P(h.list)) = 0;
    vector_push(&words, m.work / 48);
    u64 first = words.length;
    for (u64 n = 0; n < listed.size(); n++) vector_push(&words, 0);
    graph.write_edges(words);
    loose_targets.length = loose_places.length = 0;
    for (Waiting w : waiting) graph.note_target(w);
    for (u64 n = 0; n < listed.size(); n++) words.items[first + n] = graph.node_of(listed[n]);
  } });
  patience.firm_at = firm_bytes && most_marked_bytes() + (i64)state.outside_bytes < firm_bytes + firm_bytes / 64 ? collections : 0;
}
static P dyn_trace(P held) {
  Vector words {};
  trace_listed({ (V*)DATA(held), LEN(held) }, held, words);
  P out = dyn_array(words.length);
  for (u64 n = 0; n < words.length; n++) ELEMENT(out, LEN(out)++) = f64_V(words.items[n]);
  return free(words.items), out;
}
// The same in a closed program, where a list of all those objects, or a result that is sent, would widen the program's types.
// Takes the id of each position among the exposed objects, or 0. It leaves for the engine what "traceTables" of an open program returns.
static void weak_trace(P ids) {
  P objects = R_P(bridge_lists[0].list), handles = R_P(bridge_lists[2].list);
  WTF::Vector<V> listed;
  Vector& words = BRIDGE.trace;
  words.length = 0, vector_push(&words, 0), vector_push(&words, 0);
  auto add = [&](u32 kind, u32 id, V o) { if (id && o) words.items[kind]++, vector_push(&words, id), listed.append(o); };
  for (u32 n = 0; n < LEN(ids) && n < LEN(objects); n++) add(0, UNTYPED(u32, BYTES_OF(ids) + 4ul * n), Elements(objects).first(n));
  for (u32 n = 0; n < LEN(handles); n++) if (V handle = Elements(handles).first(n); handle && host_is_traced(n, LEN(handles))) add(1, n, handle);
  for (u32 n = 0; n < words.items[0]; n++) listed.append(V { listed[n] });
  trace_listed(listed.mutableSpan(), nullptr, words);
}
