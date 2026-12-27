// clang-format off
// The built-ins of a sealed program, as src/parts/solver.ts describes them. Most follow their models, and the rest is here.

enum : u32 { REST_ROOT = 5, RESULT_ROOT, CALLED_ROOT, ROOTS };
// As "Use" of models.ts.
enum { CONVERTS = 2, SERIALIZES = 4, CHANGES = 8, RESHAPES = 32, COUNTS = 128, KEEPS = 256 };
struct Step { u64 word; Key key; };
// A place, some bits, or a kind of which one is made.
struct Term { u32 root = ROOTS, bits = 0; u64 kind = 0; List<Step> path; string text; };
struct Need { u32 mask = 0; B is_itself = false, is_absent = false, is_present = false; List<Value> prototypes; };
struct Model {
  u32 params;
  B repeats = false;
  List<std::pair<u32, Need>> needs;
  List<std::pair<Term, Term>> flows;
  List<std::pair<Term, u32>> uses;
  // The callee, its receiver and its arguments.
  List<List<Term>> call;
};
struct Builtin { u64 word; u32 name; Value holder; List<Model> called, constructed; B is_called = false, is_unknown = false; };
std::deque<Builtin> builtins { {} };
struct Wrapper { u32 bits; Value prototype; };
List<Wrapper> wrappers;
Value promise_then, odd_function, date_prototype;
List<Value> typed_prototypes;

u32 builtin(u32 name) const { return names[name].node ?: ANY; }
Value named(const string& code) { return nodes[names[names.of("p" + code)].node].items; }
Value member_of(Value o, Key key) const {
  for (; o; o = nodes[object(o).prototype.node].items) if (Field* f = find_field(o, key); f && f->is_written) return nodes[f->own].items;
  return 0;
}
Value symbol(const string& text) {
  Key key = names.of("@" + text);
  if (!names[key].node) object(nodes[names[key].node = just(make(KNOWN_SYMBOL, 0))].items).name = key, escaped[objects.size - 1] = 1;
  return nodes[names[key].node].items;
}
static Kind kind_named(u64 word) {
  static constexpr u64 WORDS[] = { 0, "object"_w, "array"_w, "function"_w, "map"_w, "set"_w, "weakMap"_w, "weakSet"_w, "regexp"_w, "promise"_w, "generator"_w, "asyncGenerator"_w, "iterator"_w, 0 };
  return Kind(std::ranges::find(WORDS, word) - WORDS);
}
static u32 bits_named(u64 word) {
  for (auto [name, bits] : { std::pair("undefined"_w, UNDEFINED), { "null"_w, NUL }, { "boolean"_w, BOOLEAN }, { "number"_w, NUMBER }, { "string"_w, STRING }, { "symbol"_w, SYMBOL },
    { "bigint"_w, BIGINT }, { "hole"_w, HOLE }, { "unknown"_w, ANY } }) if (name == word) return bits;
  return 0;
}
static List<string> split(string_view text, char separator) {
  List<string> all;
  for (auto part : std::views::split(text, separator)) all.emplace_back(part.begin(), part.end());
  return all;
}
Term term_of(const string& text) {
  if (!isdigit(text[0])) return { .bits = bits_named(word_of(text)), .kind = word_of(text) };
  Term term { .root = (u32)text[0] - '0', .text = text };
  for (auto& step : split(text, '/') | std::views::drop(1)) term.path.push_back({ word_of(step), names.key(step) });
  return term;
}
void read_world(string_view text) {
  Model* model = nullptr;
  List<Value>& typed = typed_prototypes;
  for (auto& line : split(text, '\n')) {
    List<string> w = split(line, '\t');
    switch (word_of(w[0])) {
    case "all"_w: case "unprofiled"_w: case "wary"_w: case "imports"_w: break;
    case "structs"_w: struct_shift = stoul(w[1]); break;
    case "struct"_w: structs.push_back({ .escaped = nodes.take() }); break;
    case "field"_w:
      structs.back().fields.push_back({ names.key(w[1]), names.key(w[2]), (u16)stoul(w[3]), u32(stoul(w[3]) >> struct_shift), w[4] == "true" });
      structs.back().layout.entries.push_back({ .key = names.key(w[1]), .is_final = true });
      break;
    case "records"_w: has_records = true; break;
    case "origins"_w: wants_origins = true; break;
    case "blind"_w: blind_key = names.key(w[1]); break;
    case "matches"_w: matches_privately = true; break;
    case "helper"_w: if (u32 number = program.number_of(stoul(w[1]))) bodies[number - 1].role = stoul(w[2]); break;
    case "symbol"_w: names[names.of("pSymbol." + w[1])].node = just(symbol(w[1])); break;
    case "builtin"_w: {
      Value v = make(w[2] == "function" ? FUNCTION : OPAQUE, NUL);
      escaped[v >> 4] = 1, object(v).is_builtin = true, object(v).is_open = w[3] == "open", object(v).is_home = w[3] == "prototype", object(v).name = builtins.size();
      builtins.push_back({ word_of(w[1]), names.of("p" + w[1]) }), names[builtins.back().name].node = just(v);
      break;
    }
    case "alias"_w: names[names.of("p" + w[1])].node = just(named(w[2])); break;
    case "inherits"_w: object(named(w[1])).prototype = w[2] == "unknown" ? FOREIGN | NUL : just(named(w[2])); break;
    case "prototype"_w:
      if (u64 kind = word_of(w[1]); bits_named(kind)) wrappers.push_back({ bits_named(kind), named(w[2]) });
      else (kind == "date"_w ? date_prototype : kind == "typed"_w ? typed.emplace_back() : kind == "odd"_w ? odd_function : prototypes[kind_named(kind)]) = named(w[2]);
      break;
    case "value"_w: case "get"_w: case "set"_w: {
      Value holder = named(w[1]), member = named(w[3]);
      Field& f = field(holder, names.of(w[2]));
      f.is_written = true, nodes[f.own].bits = nodes[f.own].sent_bits = 0;
      if (member && kind_of(member) == FUNCTION) builtins[object(member).name].holder = holder;
      flow(!member ? bits_named(word_of(w[3])) : w[0] == "value" ? just(member) : accessor(just(member), w[0] == "set"), f.own);
      break;
    }
    case "call"_w: case "new"_w: {
      Builtin& b = builtins[object(named(w[1])).name];
      (model = &(w[0] == "new" ? b.constructed : b.called).emplace_back())->params = stoul(w[2]);
      break;
    }
    case "need"_w:
      for (Need& need = model->needs.emplace_back(stoul(w[1]), Need()).second; auto& name : w | std::views::drop(2)) switch (u64 word = word_of(name)) {
        case "itself"_w: need.is_itself = true; break;
        case "absent"_w: need.is_absent = true; break;
        case "present"_w: need.is_present = true; break;
        case "reference"_w: need.mask |= OBJECTS; break;
        case "function"_w: need.mask |= FUNCTIONS; break;
        case "symbol"_w: need.mask |= SYMBOLS | WORD; break;
        case "date"_w: need.prototypes.push_back(date_prototype); break;
        case "typed"_w: need.prototypes.insert(need.prototypes.end(), typed.begin(), typed.end()); break;
        default: need.mask |= bits_named(word) ?: bit_of(kind_named(word)) & ~bit_of(OPAQUE);
      }
      break;
    case "flow"_w: model->flows.push_back({ term_of(w[1]), term_of(w[2]) }); break;
    case "use"_w: if (stoul(w[2]) & (CONVERTS | SERIALIZES | CHANGES | RESHAPES | COUNTS | KEEPS)) model->uses.push_back({ term_of(w[1]), stoul(w[2]) }); break;
    case "operand"_w: for (model->call.emplace_back(); auto& one : w | std::views::drop(1)) model->call.back().push_back(term_of(one)); break;
    case "repeats"_w: model->repeats = true; break;
    default: fail("does not know " + line);
    }
  }
  promise_then = member_of(prototypes[PROMISE], THEN);
  // The seal lets a constructor gain only what no function has.
  for (Builtin& it : builtins | std::views::drop(1))
    if (Object& o = object(nodes[names[it.name].node].items); o.is_open && o.kind == FUNCTION)
      o.hides_nothing = names[it.name].text->ends_with("Error") || (o.prototype.node == just(prototypes[FUNCTION]) && (it.called.size() || it.constructed.size() || it.word == "Promise"_w));
  // One that has no model may be the engine's, and then so is what it inherits.
  for (Builtin& it : builtins | std::views::drop(1)) if (Object& o = object(nodes[names[it.name].node].items); it.called.empty() && !o.is_home) o.is_open = true;
}

// It has a value once the built-ins may treat the object differently, because of a member of its own or of a subclass.
u32 irregularity(Value o) {
  return derived(o, IRREGULAR, [&](u32 flag) {
    if (kind_of(o) == SET) each(object(o).prototype, [=, this](Value p) { if (p != prototypes[SET]) add_bits(flag, ANY); });
    each(keys_of(o, false), [=, this](Key key) {
      auto cause = key ? because("has odd members", o) : because(object(o).why);
      if (kind_of(o) == ARRAY && key) return key == SOME_KEY || key == CONSTRUCTOR ? flow({ get(inside(o, key), SPECIES), FUNCTIONS }, flag), flow({ inside(o, key), bit_of(ACCESSOR) }, flag) : (void)0;
      if (!key || key == SOME_KEY || member_of(prototypes[kind_of(o)], key)) add_bits(flag, ANY);
    });
  });
}
void prototype_of(Source from, u32 to) {
  each(from.only(VALUES & ~NULLISH), [=, this](Value v) {
    if (is_bits(v) || kind_of(v) >= ITERATOR || object(v).prototype.node == just(odd_function)) return add_bits(to, FOREIGN | NUL);
    flow(object(v).prototype, to);
    each(keys_of(v), [=, this](Key key) { auto cause = because(object(v).why); if (!key && !keeps_prototype(v)) add_bits(to, FOREIGN | NUL); });
  });
}
static B has_contents(Value v) { return !is_bits(v) && kind_of(v) >= MAP && kind_of(v) <= ITERATOR; }
Source take_step(Source from, Step step) {
  u32 to = nodes.take();
  switch (step.word) {
  case "[]"_w: each(from.only(VALUES), [=, this](Value v) { has_contents(v) ? flow(inside(v), to) : !is_bits(v) && kind_of(v) == ARRAY ? flow(elements(v), to) : get_of(v, ALL_ELEMENTS, to); }); break;
  case "$key"_w: each(from.only(bit_of(MAP)), [=, this](Value v) { flow(inside(v, MAP_KEYS), to); }); break;
  case "$prototype"_w: prototype_of(from, to); break;
  case "$listed"_w: from.mask &= VALUES, convert(get(from.only(~bit_of(ARRAY)), LENGTH)), get(from.only(~(STRING | bit_of(SET) | bit_of(MAP) | bit_of(ITERATOR))), ALL_ELEMENTS, to); [[fallthrough]];
  case "$each"_w: iterate(from, to); break;
  case "$flat"_w:
    once({ get(from.only(TRACKED), IS_SPREADABLE), EVERYTHING & ~UNDEFINED }, [=, this] { add_bits(to, ANY); });
    flow(from.only(~bit_of(ARRAY)), to), flow(take_step(from.only(bit_of(ARRAY) | FOREIGN), { "[]"_w }), to);
    break;
  case "*"_w:
    each(from.only(OBJECTS | STRING), [=, this](Value v) {
      if (is_bits(v)) return add_bits(to, v & FOREIGN ? ANY : STRING);
      each(keys_of(v), [=, this](Key key) { auto cause = because(object(v).why); key ? read_own(v, key, to) : add_bits(to, ANY); });
    });
    break;
  default: get(from, step.key, to);
  }
  return to;
}
// Without the holes.
u32 elements(Value v) {
  return derived(v, ELEMENTS, [&](u32 to) { read_own(v, ALL_ELEMENTS, to); });
}
Value make_named(u64 kind, const Call& c, B has_prototype) {
  if (kind == "typed"_w && program.is_wary) return IS_BITS | FOREIGN_OBJECT;
  Value v = kind == "typed"_w ? make(OPAQUE, c.target.node ? get(c.target, PROTOTYPE) : FOREIGN_OBJECT) : kind == "date"_w ? make(OPAQUE, just(date_prototype))
    : kind_named(kind) == OPAQUE || kind == "function"_w ? IS_BITS | ANY : has_prototype ? make(kind_named(kind), nodes.take()) : make(kind_named(kind));
  if (kind != "typed"_w) return v;
  // Its methods may call the constructor of a subclass.
  object(v).is_typed = true, each(object(v).prototype, [=, this](Value above) { if (!std::ranges::contains(typed_prototypes, above)) escape(v); });
  return v;
}
u32 json(void) {
  u32 all = node_with(IS_BITS | NUL | BOOLEAN | NUMBER | STRING);
  Value record = make(OBJECT), list = make(ARRAY);
  return add(all, record), add(all, list), flow(all, defined(record, SOME_KEY)), flow(all, defined(list, SOME_ELEMENT)), all;
}
Source operand(const Call& c, const Model& m, u32 root) {
  if (root != REST_ROOT) return root ? arg(c, root - 1) : c.self;
  if (c.count == m.params + 1 && !c.rest.node) return args_of(c).back();
  u32 all = either(c.rest, 0);
  for (u32 n = m.params; n < c.count; n++) flow(args_of(c)[n], all);
  return all;
}
void apply(const Model& m, const Call& c) {
  u32 called = m.call.empty() ? 0 : nodes.take();
  List<std::pair<string_view, Value>> fresh;
  List<std::pair<string_view, Source>> known;
  auto place = [&](const Term& t, u32 steps) {
    if (steps && steps == t.path.size()) for (auto [text, s] : known) if (text == t.text) return s;
    Source s = t.root == CALLED_ROOT ? called : operand(c, m, t.root);
    for (auto& [root, need] : m.needs) if (root == t.root && need.mask && need.prototypes.empty()) s.mask &= need.mask;
    B is_any = std::ranges::none_of(m.needs, [&](auto& need) { return need.first == t.root; });
    for (u32 n = 0; n < steps; n++) {
      Source from = std::exchange(s, take_step(s, t.path[n]));
      // A collection may also be taken for a list.
      if (is_any && t.path[n].word == "[]"_w) get(from.only(TRACKED & ~bit_of(ARRAY)), ALL_ELEMENTS, s.node);
    }
    if (steps && steps == t.path.size()) known.push_back({ t.text, s });
    return s;
  };
  auto value = [&](const Term& t) { return t.root < ROOTS ? place(t, t.path.size()) : t.bits ?: ANY; };
  for (auto& [to, from] : m.flows) {
    Step last = to.path.empty() ? Step {} : to.path.back();
    if (last.word == "$source"_w) continue;
    Source s = last.word == "&"_w ? place(from, from.path.size() - 1) : from.kind == "json"_w ? json() : value(from);
    if (from.root == ROOTS && !from.bits && from.kind != "json"_w) {
      B has_prototype = std::ranges::any_of(m.flows, [&](auto& f) { return f.first.text == to.text + "/$prototype"; });
      s = just(fresh.emplace_back(to.text, make_named(from.kind, c, has_prototype)).second);
    }
    if (to.path.empty()) { flow(s, c.result); continue; }
    auto put = [=, this, defines = to.root == RESULT_ROOT](Value o) {
      if (last.word == "&"_w) copy(just(o), s, SOME_KEY, defines);
      else if (last.word == "$prototype"_w && !is_bits(o)) set_prototype(o, s);
      else if (has_contents(o) && (last.word == "[]"_w || last.word == "$key"_w)) flow(s, inside(o, last.word == "[]"_w ? CONTENTS : MAP_KEYS));
      else store_in(o, last.word == "[]"_w ? SOME_ELEMENT : last.word == "*"_w ? SOME_KEY : last.key, s, defines);
    };
    if (to.root != RESULT_ROOT) each(place(to, to.path.size() - 1).only(OBJECTS), put);
    else for (auto [text, o] : fresh) if (text == string_view(to.text).substr(0, to.text.rfind('/'))) {
      if (!is_bits(o) && last.key == FIRST_INDEX + object(o).length) object(o).length++;
      put(o);
    }
  }
  for (auto& [term, use] : m.uses) {
    if (term.root == RESULT_ROOT) continue;
    Source s = value(term);
    if (use & CONVERTS) convert(s);
    if (use & SERIALIZES) serialize(s);
    if (use & KEEPS) { auto cause = because("is kept by a built-in"); escape_all(s); }
    if (use & CHANGES) each(s.only(bit_of(ARRAY)), [this](Value o) { shuffle(o); });
    if (use & COUNTS) each(s.only(TRACKED), [this](Value o) { object(o).may_be_weak = true; });
    if (use & RESHAPES) each(s.only(TRACKED), [this](Value o) { object(o).is_restricted = true; });
  }
  if (!called) return;
  List<Source> all;
  for (auto& terms : m.call) for (all.push_back(value(terms[0])); auto& more : terms | std::views::drop(1)) all.back() = either(all.back(), value(more));
  Call& inner = nested(c, all[1], {}, called);
  if (m.repeats) inner.rest = all.back(), all.pop_back();
  for (inner.count = all.size() - 2; Source s : all | std::views::drop(2)) sources.add(s);
  call_each(all[0], inner);
}
// The part of the value that meets it.
u32 meets(const Need& need, Value v, Value f) const {
  if (need.is_absent || need.is_present) return v & ~IS_BITS;
  if (is_bits(v)) return v & need.mask;
  B does = need.mask & bit_of(kind_of(v)) || (need.is_itself && v == builtins[object(f).name].holder);
  return does || (kind_of(v) == OPAQUE && need.prototypes.size() && (object(v).is_typed ? need.prototypes.size() > 1 : object(v).prototype.node == object(need.prototypes[0]).self)) ? v : 0;
}
void apply_if_met(Value f, const Model& m, const Call& c, u32 n) {
  if (n == m.needs.size()) return apply(m, c);
  auto& [root, need] = m.needs[n];
  if (need.is_absent ? root <= c.count && !c.may_be_shorter : need.is_present && root > c.count && !c.rest.node) return;
  if (root == REST_ROOT) return apply_if_met(f, m, c, n + 1);
  u32 met = nodes.take();
  each(operand(c, m, root), [=, this, &need](Value v) { if (meets(need, v, f)) add_bits(met, YES); });
  once(met, [=, this, &m, &c] { apply_if_met(f, m, c, n + 1); });
}
// A node that makes the call an unknown one once it has a value.
u32 fallback(Value f, const Call& c) {
  u32 flag = nodes.take();
  return once(flag, [=, this, &c] { call_unknown(c, "does not fit the model of", f); }), flag;
}
void follow(Value f, const List<Model>& models, const Call& c) {
  if (models.empty()) { auto cause = because(0u); return builtins[object(f).name].is_unknown = true, call_unknown(c, "has no model:", f); }
  u32 roots = 0, flag = 0;
  for (const Model& m : models) for (models.size() == 1 ? apply(m, c) : apply_if_met(f, m, c, 0); auto& need : m.needs) roots |= 1 << need.first;
  if (roots & 1 && c.self.node == STRING && models[0].needs[0].second.mask & STRING) roots--;
  for (; roots; roots &= roots - 1)
    each(operand(c, models[0], std::countr_zero(roots)), [=, this, &models, root = (u32)std::countr_zero(roots), flag = flag ?: flag = fallback(f, c)](Value v) {
      u32 met = 0;
      for (const Model& m : models) for (auto& need : m.needs) if (need.first == root) met |= meets(need.second, v, f);
      if (met != (v & ~IS_BITS)) add_bits(flag, ANY);
      else if (!is_bits(v) && (kind_of(v) == ARRAY || kind_of(v) == REGEXP || kind_of(v) == ITERATOR || (kind_of(v) == SET && root) || (kind_of(v) == OPAQUE && !object(v).is_builtin))) flow(irregularity(v), flag);
    });
}

// A function that a built-in makes.
Value made_function(const char* code, u32 data) {
  Value f = make(FUNCTION);
  return object(f).name = object(named(code)).name, object(f).first = data, f;
}
u32 record(std::initializer_list<std::pair<const char*, Source>> members) {
  Value made = make(OBJECT);
  for (auto [name, value] : members) flow(value, defined(made, names.key(name)));
  return just(made);
}
// Takes its value.
u32 promise_in(u32 node) { Value made = make(PROMISE); return add(node, made), inside(made); }
Source contents_of(Value f, const Call& c, Kind kind) {
  u32 flag = fallback(f, c);
  each(c.self, [=, this](Value v) { is_bits(v) || kind_of(v) != kind ? add_bits(flag, ANY) : kind == PROMISE ? flow(irregularity(v), flag) : (void)0; });
  return take_step(c.self.only(bit_of(kind)), { "[]"_w });
}
void with_key_of(const Call& c, u32 n, auto act) { c.operands && n < c.count && constant_key(c.operands[n]) ? act(constant_key(c.operands[n])) : each_key(arg(c, n), act); }
// To describe or to define an export of a marked namespace calls its getter.
void read_export(Value o, Key key, u32 to) {
  if (kind_of(o) == OBJECT) once(inside(o, IS_NAMESPACE), [=, this] { read_own(o, key, to); });
}
void define_by(Source holder, Key key, Source given) {
  for (auto name : { "enumerable", "configurable", "writable" }) get(given, names.key(name), NOWHERE);
  each(holder.only(TRACKED), [this](Value o) { object(o).is_restricted = true; });
  store(holder, key, either(get(given, VALUE), UNDEFINED), true);
  each(holder.only(TRACKED), [=, this](Value o) { read_export(o, for_reading(key), NOWHERE); });
  // What it was born with may become enumerable.
  if (key == SOME_KEY || key == LENGTH || key == names.key("name")) store(holder.only(bit_of(FUNCTION)), key, STRING | NUMBER, true);
  escape_all(holder.only(bit_of(OPAQUE)));
  for (B is_setter : { false, true }) {
    Source half { get(given, names.key(is_setter ? "set" : "get")), FUNCTIONS };
    u32 present = either(half, 0);
    each(given.only(TRACKED), [=, this](Value o) { flow({ inherited(o, names.key(is_setter ? "set" : "get")), UNDEFINED | bit_of(ACCESSOR) }, present); });
    once(present, [=, this] { define_accessor(holder, key, half, is_setter); });
  }
}
// Takes what an object has under a key.
u32 descriptor_in(u32 to) {
  u32 found = nodes.take(4), value = found + 1, halves = found + 2;
  flow(record({ { "value", value }, { "get", halves }, { "set", halves + 1 }, { "writable", BOOLEAN }, { "enumerable", BOOLEAN }, { "configurable", BOOLEAN } }), to);
  for (flow({ found, VALUES }, value); u32 half : { halves, halves + 1 }) add_bits(half, UNDEFINED);
  each({ found, LOST | bit_of(ACCESSOR) }, [=, this](Value v) {
    if (is_bits(v)) add_bits(value, ANY), add_bits(halves, FOREIGN_FUNCTION), add_bits(halves + 1, FOREIGN_FUNCTION);
    else flow(object(v).first, halves + object(v).is_setter);
  });
  return found;
}
static Key as_stored(Key key) { return !key || key == COPIED ? SOME_KEY : key; }
// Without a key, it may have anything.
void each_own(Source from, auto act) {
  each(from.only(OBJECTS | STRING), [=, this](Value o) { is_bits(o) ? act(o, 0) : each(keys_of(o), [=, this](Key key) { auto cause = because(object(o).why); act(o, key); }); });
}
// It has a value once this may be an object of the engine, as a long typed array and its methods are.
u32 remoteness(Source s) {
  u32 flag = nodes.take();
  each(s.only(OBJECTS), [=, this](Value v) { if (is_bits(v) || object(v).is_typed || (kind_of(v) == FUNCTION && !object(v).body && !object(v).is_home)) add_bits(flag, YES); });
  return flag;
}
// It never reads a member of an argument.
static B only_passes_on(u64 word) {
  static constexpr u64 WORDS[] = { "Function.prototype.call"_w, "Array.prototype.push"_w, "Array.isArray"_w, "Object.freeze"_w, "Object.keys"_w,
    "Map.prototype.set"_w, "Map.prototype.get"_w, "Map.prototype.has"_w, "Set.prototype.add"_w, "Set.prototype.has"_w,
    "Map.prototype.delete"_w, "Set.prototype.delete"_w, "WeakMap.prototype.set"_w, "WeakMap.prototype.get"_w, "WeakMap.prototype.has"_w, "WeakSet.prototype.add"_w, "WeakSet.prototype.has"_w, "Object.is"_w };
  return std::ranges::contains(WORDS, word);
}
static B is_intricate(u64 word) {
  static constexpr u64 WORDS[] = { "Function.prototype.apply"_w, "Function.prototype.bind"_w, "Object.defineProperties"_w, "Object.setPrototypeOf"_w,
    "Object.getOwnPropertyDescriptor"_w, "Object.getOwnPropertyDescriptors"_w };
  return std::ranges::contains(WORDS, word);
}
void call_builtin(Value f, const Call& c) {
  Builtin& it = builtins[object(f).name];
  it.is_called = true;
  if (program.is_wary && is_intricate(it.word)) return follow(f, {}, c);
  Source a = arg(c, 0), b = arg(c, 1);
  u32 to = c.result;
  auto in_each = [this](Source holders, Key key, Source value) { each(holders.only(OBJECTS), [=, this](Value o) { flow(value, is_bits(o) ? OUTSIDE : inside(o, key)); }); };
  auto of_each = [this](Source holders, Key key, u32 to) { each(holders.only(OBJECTS), [=, this](Value o) { flow(is_bits(o) ? ANY : inside(o, key), to); }); };
  auto awaited = [this](Source s) { u32 node = nodes.take(); return await(s, node), node; };
  auto result_of = [&](Source callees, std::initializer_list<Source> args) { u32 node = nodes.take(); return call_each(callees, nested(c, UNDEFINED, args, node)), node; };
  auto promised = [&] { return each(c.self, [this, holder = it.holder, flag = fallback(f, c)](Value v) { if (v != holder) add_bits(flag, ANY); }), promise_in(to); };
  auto behind_first = [&](Source self) -> Call& {
    Call& inner = nested(c, self, {}, to);
    return inner.first = c.first + 1, inner.count = c.count - !!c.count, inner.rest = c.rest, inner.may_be_shorter = c.may_be_shorter, inner;
  };
  // A definition runs no accessor of its target, and a search only compares.
  B spares_first = it.word == "Object.defineProperty"_w || it.word == "Array.prototype.indexOf"_w || it.word == "Array.prototype.includes"_w;
  if (it.holder && !only_passes_on(it.word)) for (consult(c.self), consult(c.rest); Source s : args_of(c).subspan(c.count && spares_first)) consult(s);
  if (c.target.node) {
    if (c.target.node != just(f) && !program.is_wary && (it.word == "Map"_w || it.word == "Set"_w))
      return add(to, plain_heir(make(it.word == "Map"_w ? MAP : SET, either(prototype_for(c.target), 0)))), once(a.only(~NULLISH), [=, this, &c] { call_unknown(c, "extends", f); });
    if (c.target.node != just(f) || !object(f).is_builtin) return escape(f), call_unknown(c, "extends", f);
    if (it.word != "Promise"_w) return follow(f, it.constructed, c);
    return (void)result_of(a, { just(made_function("%resolve", promise_in(to))), just(made_function("%reject", 0)) });
  }
  switch (it.word) {
  case "Function.prototype.call"_w: return call_each(c.self, behind_first(a));
  case "Function.prototype.apply"_w: { Call& inner = nested(c, a, {}, to); return spread_into(inner, b), convert(get(b, LENGTH)), call_each(c.self, inner); }
  case "Function.prototype.bind"_w: {
    if (c.rest.node || c.may_be_shorter) break;
    Call& kept = behind_first(a);
    Value bound = made_function("%bound", &kept - calls.items);
    kept.target = c.self, get(c.self, LENGTH, NOWHERE), get(c.self, NAME, NOWHERE);
    prototype_of(c.self.only(FUNCTIONS), object(bound).prototype.node = nodes.take());
    // Whoever has it can make "instanceof" ask the target.
    invoke(HAS_INSTANCE, implied(c.self.only(bit_of(FUNCTION)), { ANY }, NOWHERE));
    return object(bound).is_bound = true, add(to, bound);
  }
  case "%bound"_w: {
    const Call& kept = calls[object(f).first];
    Call& inner = nested(c, kept.self, {}, to);
    for (const Call* part : { &kept, &c }) for (inner.count += part->count; Source s : args_of(*part)) sources.add(s);
    if (to == OUTSIDE) each(kept.target.only(bit_of(FUNCTION)), [this](Value g) { if (!object(g).body || bodies[object(g).body - 1].flags & CONSTRUCTS) escape(g); });
    return inner.rest = c.rest, inner.may_be_shorter = c.may_be_shorter, call_each(kept.target, inner);
  }
  case "Function.prototype.@hasInstance"_w:
    return add_bits(to, BOOLEAN), each(c.self.only(FUNCTIONS), [=, this](Value g) { is_bits(g) || object(g).is_bound ? (escape_all(just(g)), escape_all(a)) : get_of(g, PROTOTYPE, NOWHERE); });
  case "Symbol"_w: return convert(a), add(to, program.is_wary ? IS_BITS | SYMBOL : symbol(" " + std::to_string(site)));
  case "Symbol.for"_w:
    if (!program.is_wary && c.operands && c.count && constant_key(c.operands[0]) >= FIRST_NAME) return add(to, symbol(*names[c.operands[0].n].text));
    break;
  case "Object.defineProperty"_w: return flow(a.only(OBJECTS), to), with_key_of(c, 1, [=, this, given = arg(c, 2)](Key key) { define_by(a, key, given); });
  // The engine answers for its own objects.
  case "Object.getOwnPropertySymbols"_w: case "Reflect.ownKeys"_w: once(remoteness(a), [=, this] { add_bits(to, FOREIGN_OBJECT); }); break;
  case "Object.create"_w: once(remoteness(a), [=, this, &c] { call_unknown(c); }), a = just(make(OBJECT, either(a.only(OBJECTS | NUL), 0))); [[fallthrough]];
  case "Object.defineProperties"_w:
    return flow(a.only(OBJECTS), to), each_own(b, [=, this](Value o, Key key) { u32 given = nodes.take(); key ? read_own(o, key, given) : add_bits(given, ANY), define_by(a, as_stored(key), given); });
  case "Object.getOwnPropertyDescriptor"_w:
    return add_bits(to, UNDEFINED), with_key_of(c, 1, [=, this, found = descriptor_in(to)](Key key) {
      each(a.only(OBJECTS | STRING), [=, this](Value o) { is_bits(o) || kind_of(o) != OBJECT || object(o).is_view ? (escape_all(just(o)), add_bits(to, FOREIGN_OBJECT)) : (flow(inside(o, for_reading(key)), found), read_export(o, for_reading(key), found)); });
    });
  case "Object.getOwnPropertyDescriptors"_w: {
    Value all = make(OBJECT);
    each(a, [=, this](Value o) { if (is_bits(o) || kind_of(o) != OBJECT || object(o).is_frozen) add_bits(to, FOREIGN_OBJECT); });
    return add(to, all), escape_all(a.only(~bit_of(OBJECT))), each_own(a, [=, this](Value o, Key key) {
      u32 found = descriptor_in(defined(all, as_stored(key)));
      key ? (flow(inside(o, key), found), read_export(o, key, found)) : add_bits(found, LOST);
    });
  }
  case "Object.setPrototypeOf"_w:
    return flow(a, to), each(a.only(OBJECTS), [=, this](Value o) { is_bits(o) ? escape_all(b) : set_prototype(o, b); });
  case "runtime:get_for"_w:
    return with_key_of(c, 1, [=, this, self = c.count > 2 ? arg(c, 2) : a](Key key) {
      each(a.only(OBJECTS), [=, this](Value o) { is_bits(o) ? fetch(IS_BITS | LOST, self, to) : each(inherited(o, for_reading(key)), [=, this](Value v) { fetch(v, self, to); }); });
    });
  case "Object.prototype.get:__proto__"_w: return prototype_of(c.self, to);
  case "Object.prototype.set:__proto__"_w:
    return add_bits(to, UNDEFINED), once(a.only(OBJECTS | NUL), [=, this, self = c.self] { auto cause = because("may be given a __proto__"); escape_all(self), escape_all(a); });
  case "Array.prototype.push"_w:
    for (u32 n = 0; n <= c.count; n++) if (n < c.count || c.rest.node) store(c.self, SOME_ELEMENT, n < c.count ? args_of(c)[n] : c.rest);
    return add_bits(to, INT), once(c.self.only(~bit_of(ARRAY)), [=, this, &c] { call_unknown(c, "does not fit the model of", f); });
  case "Array.prototype.concat"_w: flow({ get(c.self, IS_SPREADABLE), EVERYTHING & ~UNDEFINED }, fallback(f, c)); break;
  case "Array.prototype.toString"_w: return add_bits(to, STRING), invoke(names.key("join"), nested(c, c.self, {}, to));

  case "Promise.prototype.then"_w: case "Promise.prototype.catch"_w: case "Promise.prototype.finally"_w: {
    Source value = contents_of(f, c, PROMISE);
    u32 next = promise_in(to);
    if (it.word == "Promise.prototype.finally"_w) return flow(value, next), await(result_of(a, {}), NOWHERE);
    if (it.word == "Promise.prototype.catch"_w) b = std::exchange(a, UNDEFINED);
    return await(result_of(a, { value }), next), await(result_of(b, { ANY }), next), once(a.only(~FUNCTIONS), [=, this] { flow(value, next); });
  }
  case "Promise.resolve"_w: return flow(a.only(bit_of(PROMISE) | FOREIGN_OBJECT), to), await(a, promised());
  case "Promise.race"_w: return await(take_step(a, { "$each"_w }), promised());
  case "Promise.all"_w: case "Promise.allSettled"_w: {
    Value list = make(ARRAY);
    await(just(list), promised());
    if (it.word != "Promise.all"_w) return flow(record({ { "status", STRING }, { "value", awaited(take_step(a, { "$each"_w })) }, { "reason", ANY } }), defined(list, SOME_ELEMENT));
    await(take_step(a.only(~bit_of(ARRAY)), { "$each"_w }), defined(list, SOME_ELEMENT)), add_bits(defined(list, SOME_ELEMENT), UNDEFINED);
    return each(a.only(bit_of(ARRAY)), [=, this](Value v) {
      each(keys_of(v), [=, this](Key key) { is_element(key) ? await(read(v, for_reading(key)), defined(list, key)) : await(take_step(just(v), { "$each"_w }), defined(list, SOME_ELEMENT)); });
    });
  }
  case "Promise.withResolvers"_w:
    to = nodes.take();
    return flow(record({ { "resolve", just(made_function("%resolve", promised())) }, { "reject", just(made_function("%reject", 0)) }, { "promise", to } }), c.result);
  case "%resolve"_w: return add_bits(to, UNDEFINED), await(a, object(f).first);
  case "%generator.next"_w: case "%generator.return"_w: case "%generator.throw"_w: case "%asyncGenerator.next"_w: case "%asyncGenerator.return"_w: case "%asyncGenerator.throw"_w: {
    Kind kind = it.holder == prototypes[GENERATOR] ? GENERATOR : ASYNC_GENERATOR;
    u32 value = contents_of(f, c, kind).node, sent = kind == GENERATOR ? either(a, UNDEFINED) : either(either(a, UNDEFINED), awaited(a));
    flow(sent, value), escape_all(sent), in_each(c.self.only(bit_of(kind)), SENT, sent), of_each(c.self.only(bit_of(kind)), RETURNED, value);
    u32 step = record({ { "value", value }, { "done", BOOLEAN } });
    return kind == GENERATOR ? flow(step, to) : await(step, promise_in(to));
  }

  // What the lowering calls.
  case "newPromise"_w: return (void)promise_in(to);
  case "resolvePromise"_w: return add_bits(to, ANY), in_each(a, CONTENTS, awaited(b));
  case "newGenerator"_w: case "newAsyncGenerator"_w: {
    Value made = generator_of(instance_at(site));
    Source above = it.word == "newGenerator"_w ? b : a;
    if (program.is_wary) escape(made);
    return add(to, plain_heir(made)), set_prototype(made, above.only(OBJECTS)), set_prototype(made, just(prototypes[kind_of(made)]));
  }
  case "METHODS.yield"_w: case "METHODS.finish"_w: return add_bits(to, ANY), in_each(a, it.word == "METHODS.yield"_w ? CONTENTS : RETURNED, either(b, awaited(b)));
  case "METHODS.sent"_w: case "METHODS.given"_w: return of_each(a, SENT, to);
  case "iterateAsync"_w:
    return invoke(ASYNC_ITERATOR, nested(c, a, {}, to)), each(a.only(OBJECTS | STRING), [=, this](Value v) {
      once({ get(just(v), ASYNC_ITERATOR), NULLISH }, [=, this] { auto cause = because("may only be iterated at once", 0, why); add_bits(to, FOREIGN_OBJECT), add(OUTSIDE, v); });
    });
  case "delegateStep"_w:
    call_each(b, nested(c, a, { arg(c, 3) }, to)), flow(record({ { "value", arg(c, 3) }, { "done", YES } }), to);
    for (Key key : { RETURN, names.key("throw") }) invoke(key, nested(c, a, { either(arg(c, 3), UNDEFINED) }, to));
    return;
  case "runtime:iterate"_w: case "runtime:take"_w: {
    u32 others = either(a.only(VALUES & ~NULLISH & ~bit_of(ARRAY)), 0);
    each(a.only(bit_of(ARRAY)), [=, this](Value v) { add(to, v), each(read(v, ITERATOR_KEY), [=, this](Value m) { if (m != member_of(prototypes[ARRAY], ITERATOR_KEY)) add(others, v); }); });
    return once(others, [=, this] { Value steps = make(OPAQUE, NUL); add(to, steps), iterate(others, inside(steps)); });
  }
  case "runtime:append"_w: return flow(a, to), store(a, SOME_ELEMENT, take_step(b, { "$each"_w }), true);
  case "runtime:spread_alone"_w: case "takeRest"_w: {
    Value list = make(ARRAY);
    if (add(to, list); it.word == "takeRest"_w) return of_each(a.only(bit_of(OPAQUE)), CONTENTS, defined(list, SOME_ELEMENT)), iterate(a, defined(list, SOME_ELEMENT));
    flow(a.only(bit_of(ARRAY) | FOREIGN_OBJECT), to), iterate(a.only(~bit_of(ARRAY)), defined(list, SOME_ELEMENT));
    return each(a.only(bit_of(ARRAY)), [=, this](Value v) { each(keys_of(v), [=, this](Key key) { if (!is_element(key)) iterate(just(v), defined(list, SOME_ELEMENT)); }); });
  }
  // The list that "many" may give stands for this one too, and has all that the operands have.
  case "runtime:listed"_w: return flow(a.only(OBJECTS), to), each(a.only(bit_of(ARRAY)), [this](Value o) { shuffle(o); });
  case "runtime:argument_at"_w: return add_bits(to, HOLE), get(a.only(OBJECTS), ALL_ELEMENTS, to);
  case "runtime:prototype"_w: return prototype_of(a, to);
  case "prototypeToExtend"_w: return flow(a.only(NUL), to), get(a.only(FUNCTIONS), PROTOTYPE, to);
  case "linkClass"_w:
    add_bits(to, UNDEFINED), store(a, PROTOTYPE, b, true), store(b, CONSTRUCTOR, a, true);
    return each(a.only(bit_of(FUNCTION)), [this, parent = arg(c, 2)](Value made) {
      if (bodies[object(made).body - 1].flags & IS_DERIVED) set_prototype(made, parent.only(FUNCTIONS)), once(parent.only(NUL), [=, this] { set_prototype(made, just(prototypes[FUNCTION])); });
    });
  case "markNamespace"_w:
    return add_bits(to, UNDEFINED), each(a.only(TRACKED), [this](Value o) { object(o).is_restricted = object(o).has_grown = true, add_bits(inside(o, IS_NAMESPACE), YES); });
  case "setLiteralPrototype"_w:
    return add_bits(to, UNDEFINED), each(a.only(TRACKED), [=, this](Value o) { set_prototype(o, b), once(b.only(~(OBJECTS | NUL)), [=, this] { set_prototype(o, just(prototypes[OBJECT])); }); });
  case "toKey"_w: case "staticKey"_w: return convert(a), flow(a.only(~OBJECTS), to), once(a.only(~SYMBOLS), [=, this] { add_bits(to, STRING | NUMBER); }), once(a.only(OBJECTS), [=, this] { add_bits(to, PRIMITIVE); });
  case "disposerOf"_w: return once(a.only(NULLISH), [=, this] { add(to, prototypes[FUNCTION]); }), get(a, names.of("@dispose"), to), get(a, names.of("@asyncDispose"), to);
  case "sloppyThis"_w: return once(a, [=, this] { add_bits(to, FOREIGN_OBJECT); });
  }
  follow(f, it.called, c);
}

// The helpers of the bundler, as HELPERS of solver.ts. They copy by name in a loop.
enum { EXPORT = 1, TO_COMMON_JS, TO_ESM, WRAPS, EXPORT_VARIABLES, IMPORT };
void escape_with(Source others, Value v) {
  each(others.only(OBJECTS), [=, this](Value o) {
    if (is_bits(o) || object(o).is_frozen) return escape(v);
    each(keys_of(o), [=, this](Key key) { auto cause = because(object(o).why); if (!key) escape(v); });
  });
}
B call_helper(Value f, Body& body, const Call& c) {
  if (body.role == WRAPS || c.target.node) return false;
  Source a = arg(c, 0);
  escape(f);
  if (body.role == EXPORT || body.role == EXPORT_VARIABLES) {
    u32 setter = body.role == EXPORT ? accessor(FOREIGN_FUNCTION, true) : 0;
    Source setters = arg(c, 2);
    each(arg(c, 1).only(OBJECTS), [=, this](Value all) {
      if (is_bits(all)) return escape_all(a), escape_all(setters);
      each(object(all).prototype.only(OBJECTS), [=, this](Value above) { if (above != prototypes[OBJECT]) escape_all(a); });
      each(keys_of(all), [=, this](Key key) {
        if (!key) return escape_all(a), escape_all(setters);
        define_accessor(a, as_stored(key), { read(all, for_reading(key)), FUNCTIONS }, false), store(a, as_stored(key), setter ?: accessor({ get(setters, for_reading(key)), FUNCTIONS }, true), true);
      });
      // Its setters store there.
      escape_with(a, all);
    });
    return add_bits(c.result, UNDEFINED), true;
  }
  Value view = make(OBJECT, node_with(body.role == IMPORT ? IS_BITS | NUL : prototypes[OBJECT]));
  if (body.role == IMPORT) get(a, names.key("__esModule"), NOWHERE);
  if (body.role == TO_ESM) get(a, names.key("__esModule"), NOWHERE), prototype_of(a, object(view).prototype.node);
  object(view).first = either(a, 0), object(view).is_view = object(view).has_accessors = true;
  // All views of a module are one object, and whatever changes one lets the module escape.
  escape_with(a, view);
  if (body.role == IMPORT) add_bits(inside(view, TO_STRING_TAG), STRING);
  return flow(body.role == TO_COMMON_JS ? YES : a, inside(view, names.key(body.role == TO_COMMON_JS ? "__esModule" : "default"))), add(c.result, view), true;
}
