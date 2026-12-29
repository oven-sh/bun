// clang-format off
// Joins what the instances of a function know, for src/parts/facts.ts. This only reads the solution, on all threads.

static constexpr u32 MAX_TARGETS = 16, MIXED = -1;
struct Targets {
  List<i32> all;
  B is_known = true;
  void add(i32 target) { if (is_known && !std::ranges::contains(all, target)) all.push_back(target), is_known = all.size() <= MAX_TARGETS; }
};
struct Known { u32 may = 0, kind = 0, packed = 0, why = 0, origins = 0; B is_plain = true, is_tracked = true; Targets functions; };
struct Fact { Known result, subject; Targets callees; u32 slot = 0; B is_inline = true, is_absent = true, is_reached = false, is_barren = false; List<B*> proofs; };
static void agree(u32& known, u32 value) { known = !known || known == value ? value : MIXED; }

List<u8> plain;
// That of a generator function stands in between.
B is_usual_prototype(Value p, Kind kind) {
  if (p == prototypes[kind] || kind != GENERATOR) return p == prototypes[kind];
  B is_empty = !has_escaped(p) && object(p).prototype.node == object(prototypes[kind]).self;
  each_field(p, [&](Field& f) { is_empty &= !f.is_written; });
  return is_empty;
}
B is_plain(Value v) {
  const Object& o = object(v);
  Kind kind = kind_of(v);
  if (kind >= KNOWN_SYMBOL || o.is_packed || o.has_accessors || o.is_builtin || (has_escaped(v) && !o.is_frozen)) return false;
  if (Node& above = nodes[o.prototype.node]; above.bits || !above.count) return false;
  for (Value p : items_of(o.prototype.node)) if (!is_usual_prototype(p, kind)) return false;
  B hides = kind != OBJECT && o.is_restricted;
  if (kind != OBJECT && o.has_names) each_field(v, [&](Field& f) { hides |= f.is_written && (f.key == SOME_KEY || (f.key >= FIRST_NAME && f.key != LENGTH && member_of(prototypes[kind], f.key))); });
  return !hides;
}
// Where the solution has it, without making it.
Source solved(const Instance& in, Operand a) {
  if (a.place == STATIC && !bodies[a.n].node) return { FOREIGN_FUNCTION, a.mask };
  return a.place == VARIABLE && !names[a.n / 2].node ? Source(ANY | HOLE, a.mask) : source(in, a);
}
void each_item(Source s, auto act) const { for (Value v : items_of(s.node)) if (s.mask & bit_of(kind_of(v))) act(v); }
u32 bits_in(Source s) const { return nodes[s.node].bits & s.mask; }
void note_targets(Targets& targets, Source s) {
  targets.is_known &= !(bits_in(s) & FOREIGN_FUNCTION);
  if (targets.is_known) each_item(s.only(bit_of(FUNCTION)), [&](Value v) {
    const Object& o = object(v);
    o.body ? targets.add(bodies[o.body - 1].id) : o.is_builtin ? targets.add(-o.name) : (void)(targets.is_known = false);
  });
}
// For "origins" of facts.ts. The runtime may use one object where the solver has several, if it is a view, a shared one or no value of the program.
B wants_origins = false;
u32 origins_of(Source s) const {
  u32 all = !!(bits_in(s) & FOREIGN);
  each_item(s.only(TRACKED), [&](Value v) {
    const Object& o = object(v);
    all |= has_escaped(v) ? 1 : o.is_view || (kind_of(v) == OPAQUE && o.prototype.node == NUL) ? ~0u : 2u << (v >> 4) % 31;
  });
  return bits_in(s) & WORD ? ~0u : all;
}
void note(Known& known, Source s) {
  if (wants_origins) known.origins |= origins_of(s);
  known.may |= bits_in(s), note_targets(known.functions, s);
  if (bits_in(s) & FOREIGN) known.kind = MIXED, known.is_tracked = false, known.why = known.why ?: nodes[s.node].why;
  each_item(s, [&](Value v) {
    Kind kind = kind_of(v);
    if (kind == KNOWN_SYMBOL) return (void)(known.may |= SYMBOL);
    // It may be the engine's.
    if (kind == FUNCTION && object(v).is_builtin)
      if (auto& it = builtins[object(v).name]; it.called.empty() && it.constructed.empty() && (!it.is_called || it.is_unknown)) known.kind = MIXED, known.functions.is_known = false;
    // Only the runtime knows what it uses for a cell or for the steps of a loop.
    if (kind == OPAQUE && object(v).prototype.node == NUL && !object(v).is_builtin) known.may |= ANY | HOLE | WORD, known.functions.is_known = false;
    known.may |= kind == FUNCTION ? FOREIGN_FUNCTION : FOREIGN_OBJECT, agree(known.kind, kind == OPAQUE || (kind == ARRAY && object(v).is_arguments) ? MIXED : kind);
    agree(known.packed, object(v).is_packed ? object(v).name : MIXED);
    known.is_tracked &= !has_escaped(v), known.is_plain &= plain[v >> 4], known.why = known.why ?: explains ? object(v).why : 0;
  });
}
B has_objects(Source s) const { B has = bits_in(s) & (FOREIGN | BIGINT); return each_item(s.only(TRACKED), [&](Value) { has = true; }), has; }
void note_property(Fact& fact, Value v, Key key, B stores) {
  const Object& o = object(v);
  if ((o.is_typed && is_element(key)) || (key == LENGTH && kind_of(v) == ARRAY)) return fact.slot = MIXED, fact.is_absent = false, (void)(fact.callees.is_known &= !stores);
  if (declared(v, key)) return fact.slot = MIXED, (void)(fact.is_absent = false);
  const Field* f = find_field(v, key);
  const Layout::Entry* born = o.layout ? o.layout->find(key) : nullptr;
  u32 slot = born ? born - o.layout->entries.data() : 0;
  // The runtime has to see a store to what an heir finds, which may be the method of a struct.
  B is_fixed = born && slot < o.layout->ordered && (!has_escaped(v) || o.is_frozen) && !o.is_disordered && !o.has_accessors && !o.is_home && !(stores && (o.is_restricted || born->is_assigned || (f && f->inherited)));
  agree(fact.slot, is_fixed ? slot + 1 : MIXED), fact.is_inline &= is_fixed && !has_escaped(v) && !o.has_grown && o.layout->entries.size() <= o.layout->room;
  if (fact.slot != MIXED) fact.proofs.push_back(o.layout->is_proven + (has_escaped(v) || o.has_grown || o.layout->is_mixed || o.layout->entries.size() > o.layout->ordered));
  if (!f || o.is_view || (stores && o.has_accessors) || f->may_trap || is_wholly_lost(v, key)) return (void)(fact.callees.is_known = fact.is_absent = false);
  auto look = [&](u32 node) {
    fact.is_absent &= !(nodes[node].bits & ~ABSENT) && !nodes[node].count && !is_private(key);
    each_item({ node, bit_of(ACCESSOR) }, [&](Value a) { if (object(a).is_setter == stores) note_targets(fact.callees, object(a).first); });
  };
  look(f->own);
  if (nodes[f->own].bits & ABSENT) each_item(o.prototype, [&](Value p) { if (Field* above = find_field(p, key)) look(above->inherited); });
}
void note_access(Fact& fact, Source subject, Key key, B stores) {
  if (names[key].is_hidden && !is_private(key)) subject = ANY;
  u32 bits = bits_in(subject) & ~NULLISH;
  each_item(subject, [&](Value v) { kind_of(v) == KNOWN_SYMBOL ? (void)(bits |= SYMBOL) : note_property(fact, v, key, stores); });
  if (!bits) return;
  fact.slot = MIXED, fact.is_absent = false;
  if (is_private(key)) return;
  if (bits & FOREIGN || stores) fact.callees.is_known = false;
  else for (auto [some, prototype] : wrappers) if (bits & some) note_property(fact, prototype, key, stores);
}
// Whether it leads to no key of a weak table. Any object that has escaped may be one. A wrong answer can only clear a WeakRef early.
B is_barren(Source s, List<Value>& seen) const {
  B is = !(bits_in(s) & (FOREIGN | LOST | WORD));
  auto need = [&](Source next) { is = is && is_barren(next, seen); };
  each_item(s, [&](Value v) {
    const Object& o = object(v);
    Kind kind = kind_of(v);
    if (!is || o.is_builtin || kind == KNOWN_SYMBOL || std::ranges::contains(seen, v)) return;
    B is_cell = kind == OPAQUE && o.prototype.node == NUL && o.name;
    is = seen.size() < 64 && !has_records && !has_escaped(v) && !o.may_be_weak && !o.is_view && (kind == FUNCTION ? o.body && !o.is_bound : is_cell || (kind >= OBJECT && kind <= SET));
    if (!is) return;
    seen.push_back(v), need(o.prototype), each_field(v, [&](Field& f) { need(f.own); });
    for (u32 n = 0; n < o.name && (is_cell || kind == FUNCTION); n++) need(is_cell ? o.first + n : sources[o.first + n]);
  });
  return is;
}
// Its "slot" is that plus 1.
Fact fact_at(const Body& body, u32 index) {
  const Trace& trace = body.traces[index];
  Fact fact;
  u32 end = trace.op - 1;
  while (end < body.ops.size() && body.ops[end].index == index) end++;
  B is_access = false, is_covered = trace.is_inert;
  List<Value> seen;
  for (u32 n = body.instances; n; n = instances[n].next) {
    const Instance& in = instances[n];
    if (trace.gate && !is_passed[in.first_site + trace.gate - 1]) continue;
    fact.is_barren = (fact.is_reached ? fact.is_barren : trace.is_idle && !program.is_wary) && is_barren(solved(in, trace.subject), seen);
    fact.is_reached = true, note(fact.result, solved(in, trace.result)), note(fact.subject, solved(in, trace.subject));
    for (const Op& op : span(body.ops.data() + trace.op - 1, body.ops.data() + end)) {
      auto given = body.operands_of(op);
      Source a = op.count ? solved(in, given[0]) : Source();
      if (op.what == Do::convert) fact.callees.is_known &= !has_objects(a);
      else if (op.what == Do::next && end == trace.op) {
        is_covered = true, fact.callees.is_known &= !(bits_in(a) & FOREIGN);
        each_item(a, [&](Value v) { fact.callees.is_known &= kind_of(v) == ARRAY && plain[v >> 4]; });
      } else if (op.what == Do::call || op.what == Do::invoke || op.what == Do::construct) is_covered = true, note_targets(fact.callees, a);
      else if ((op.what == Do::get || op.what == Do::set) && end == trace.op) {
        Source key = solved(in, given[1]);
        B stores = op.what == Do::set;
        is_covered = is_access = true;
        if (constant_key(given[1])) { note_access(fact, a, for_reading(constant_key(given[1])), stores); continue; }
        fact.callees.is_known &= !has_objects(key), fact.slot = MIXED, fact.is_absent = false;
        if (bits_in(key) & BIGINT) each_item(a.only(bit_of(OPAQUE)), [&](Value v) { fact.callees.is_known &= !has_escaped(v); });
        if (bits_in(key) & (NUMBER | BIGINT)) note_access(fact, a, ALL_ELEMENTS, stores);
        if (bits_in(key) & (STRING | SYMBOL)) note_access(fact, a, ALL_KEYS, stores);
        else for (u32 k = 0; k < 4; k++) if (bits_in(key) >> k & 1) note_access(fact, a, ODD_KEYS[k], stores);
        each_item(key.only(SYMBOLS), [&](Value s) { note_access(fact, a, object(s).name, stores); });
      }
    }
  }
  if (fact.slot == MIXED || !is_access) fact.slot = 0;
  if (fact.slot) for (B* is_proven : fact.proofs) std::atomic_ref(*is_proven).store(true, std::memory_order_relaxed);
  fact.callees.is_known &= is_covered, fact.is_inline &= !!fact.slot, fact.is_absent &= is_access && fact.callees.is_known && fact.subject.may & FOREIGN;
  return fact;
}

// The facts of one part. What points at other words is moved when the parts are joined.
struct Sheet {
  List<i32> words { 0 }, pointers, functions;
  std::unordered_map<string, i32> known;
  i32 once(span<const i32> record, std::initializer_list<u32> pointing) {
    auto [entry, is_new] = known.try_emplace(string((const char*)record.data(), record.size_bytes()), words.size());
    if (is_new) for (words.insert(words.end(), record.begin(), record.end()); u32 n : pointing) if (record[n]) pointers.push_back(entry->second + n);
    return entry->second;
  }
  i32 none = 0;
  i32 put(Targets& t) {
    if (!t.is_known || (t.all.empty() && none)) return t.is_known ? none : 0;
    std::ranges::sort(t.all), t.all.insert(t.all.begin(), t.all.size());
    return t.all[0] ? once(t.all, {}) : none = once(t.all, {});
  }
  static i32 bits_of(const Known& k) { return k.may | (k.may & DOUBLE ? INT : 0) | (k.kind == MIXED || !k.kind ? 0 : k.packed != MIXED ? 1 << 15 | k.packed << 16 : k.kind << 16 | k.is_plain << 21); }
  i32 put(Fact f) {
    return once(std::array<i32, 7> { i32(128 | f.is_reached | f.is_inline << 1 | f.is_absent << 2 | f.is_barren << 3 | f.slot << 8), bits_of(f.result), put(f.result.functions), bits_of(f.subject), put(f.subject.functions), put(f.callees), (i32)f.result.origins }, { 2, 4, 5 });
  }
};
// One that is closed runs no code but that of its callees.
struct Effects { B is_closed; u8 height; List<u32> callees; };
List<Effects> effects;
static constexpr u32 MAX_HEIGHT = 3;
void note_effects(const Body& body, u32 index, const Fact& fact) {
  Effects& known = effects[&body - bodies.data()];
  if (!fact.is_reached || !(known.is_closed &= fact.callees.is_known)) return;
  for (i32 callee : fact.callees.all) if (callee > 0) known.callees.push_back(program.number_of(callee) - 1);
  B has_builtin = std::ranges::any_of(fact.callees.all, [](i32 callee) { return callee < 0; });
  for (i32 callee : fact.callees.all) if (callee < 0) known.is_closed &= std::ranges::any_of(builtins[-callee].called, [](auto& m) { return m.call.empty(); });
  for (u32 at = body.traces[index].op - 1; at < body.ops.size() && body.ops[at].index == index; at++) {
    const Op& op = body.ops[at];
    for (u32 n = has_builtin ? body.instances : 0; n; n = instances[n].next)
      for (Operand a : body.operands_of(op).subspan(op.count > 0)) known.is_closed &= a.place == BUILTIN || !has_objects(solved(instances[n], a));
  }
}
void settle_effects(void) {
  for (u32 height = 1; height <= MAX_HEIGHT; height++)
    for (Effects& known : effects)
      if (known.is_closed && !known.height && std::ranges::all_of(known.callees, [&](u32 n) { return effects[n].height && effects[n].height < height; }))
        known.height = height;
}
B is_ever_passed(const Body& body, u32 gate) {
  for (u32 n = body.instances; n; n = instances[n].next) if (is_passed[instances[n].first_site + gate - 1]) return true;
  return false;
}
void describe(const Body& body, Sheet& sheet) {
  List<i32> facts;
  if (body.instances && body.traces.size()) {
    Fact whole { .is_inline = false, .is_absent = false, .is_reached = true }, nothing = whole;
    note(nothing.result, ANY | HOLE | WORD), nothing.subject = nothing.result, nothing.callees.is_known = false;
    for (u32 n = body.instances; n; n = instances[n].next) note(whole.result, body.flags & IS_ASYNC ? ANY | HOLE : instances[n].base + RESULT);
    facts.push_back(sheet.put(whole));
    effects[&body - bodies.data()].is_closed = !(body.flags & (IS_ASYNC | IS_GENERATOR));
    for (u32 index = 0; index < body.traces.size(); index++) {
      Fact fact = body.traces[index].op ? fact_at(body, index) : nothing;
      note_effects(body, index, fact), facts.push_back(sheet.put(std::move(fact)));
    }
  }
  // In front of the function's word: the blocks that are never reached, and how many those are.
  u32 start = sheet.words.size();
  for (u32 block = 0; u32 gate : body.gates) if (block++; gate && body.instances && !is_ever_passed(body, gate)) sheet.words.push_back(block - 1);
  sheet.words.push_back(sheet.words.size() - start);
  sheet.functions.push_back(sheet.words.size());
  sheet.words.push_back(!!body.instances | (body.instances && !body.has_odd_callers) << 1 | !facts.empty() << 5);
  for (i32 at : facts) sheet.pointers.push_back(sheet.words.size()), sheet.words.push_back(at);
}
void find_odd_callers(const Body& body) {
  for (const Op& op : body.ops) {
    if ((op.what != Do::call && op.what != Do::invoke && op.what != Do::construct)) continue;
    Operand callee = body.operands_of(op)[0];
    if (callee.place == STATIC || callee.place == BUILTIN) continue;
    Targets targets;
    for (u32 n = body.instances; n; n = instances[n].next) note_targets(targets, solved(instances[n], callee));
    if (targets.is_known && targets.all.size() == 1 && body.traces.size()) continue;
    for (u32 n = body.instances; n; n = instances[n].next)
      each_item(solved(instances[n], callee).only(FUNCTIONS), [&](Value f) { if (object(f).body) std::atomic_ref(bodies[object(f).body - 1].has_odd_callers).store(true, std::memory_order_relaxed); });
  }
}
span<Body> bodies_of(u32 part) { return { &bodies[program.parts[part].first], program.parts[part].ids().size() }; }
void write_facts(FILE* out) {
  List<Sheet> sheets(program.parts.size());
  plain.resize(objects.size), effects.resize(bodies.size());
  in_parallel(sheets.size(), [&](u32 n) {
    for (u32 k = std::max<u64>((u64)objects.size * n / sheets.size(), 1); k < (u64)objects.size * (n + 1) / sheets.size(); k++) plain[k] = is_plain(k << 4 | objects[k].kind);
    for (Body& body : bodies_of(n)) find_odd_callers(body);
  });
  in_parallel(sheets.size(), [&](u32 n) { for (Body& body : bodies_of(n)) describe(body, sheets[n]); sheets[n].known = {}; });
  settle_effects();
  for (u32 base = bodies.size(), n = 0; Sheet& sheet : sheets) {
    for (i32 at : sheet.functions) if (effects[n++].height) sheet.words[at] |= 4;
    for (i32& at : sheet.functions) at += base;
    for (i32 at : sheet.pointers) sheet.words[at] += base;
    fwrite(sheet.functions.data(), 4, sheet.functions.size(), out), base += sheet.words.size();
  }
  for (Sheet& sheet : sheets) fwrite(sheet.words.data(), 4, sheet.words.size(), out);
  // For sleep.h, and then how many those are.
  List<u32> hashes;
  for (const Body& body : bodies)
    for (const Layout& layout : body.layouts) {
      if (!layout.is_proven[0] && !layout.is_proven[1]) continue;
      FirstKeys keys;
      for (auto& entry : layout.entries | std::views::take(std::min(layout.ordered, FirstKeys::MAX)))
        keys.add(entry.key >= FIRST_NAME && names[entry.key].text && names[entry.key].text->starts_with('.') ? std::string_view(*names[entry.key].text).substr(1) : "");
      if (!layout.is_proven[1]) keys.end();
      hashes.push_back(keys.hash);
    }
  hashes.push_back(hashes.size()), fwrite(hashes.data(), 4, hashes.size(), out);
}
