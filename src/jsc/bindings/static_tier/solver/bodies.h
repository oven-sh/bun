// clang-format off
// Reduces a function to what it does with values, in no order. Its registers become single assignments, which the tests in front of a use narrow.

// A TEXT is a key, or 0 if it is long. A VARIABLE is twice a name, plus 1 if that is read as it is stored.
enum Place : u32 { BITS, LOCAL, CAPTURE, TEXT, INDEX, STATIC, BUILTIN, VARIABLE };
struct Operand {
  u32 place : 3, n : 29;
  u32 mask = EVERYTHING;
  B is(Operand other) const { return place == other.place && n == other.n; }
};
// The operations from a gate to its "x" wait for its operand to have a value.
enum class Do : u8 { gate, flow, escape, convert, add, negate, compute, cast, object, packed, instance, create, array, cell, closure, load, store, get, set, define, member, spread,
  remove, call, invoke, construct, instance_of, await, await_step, yield, push, next };
// Flags of a literal, by the time that anything sees it.
enum { HAS_PROTOTYPE = 1, IS_FROZEN = 2 };
struct Op {
  Do what;
  u8 flags;
  // The bits of the count of its block.
  u8 heat;
  u32 x, to, first, count;
  // Of its instruction.
  u32 index;
};
// The keys that an object has before anything sees it.
struct Layout {
  // No spread follows one that is final.
  struct Entry { Key key; u32 block; B is_final, is_method, is_assigned; };
  List<Entry> entries;
  // This many are in their slots.
  u32 ordered = 0, room = 0;
  B is_seen = false, is_mixed = false;
  // An assignment may run a setter early, even if its key has no entry.
  B has_assignments = false;
  // Whether code may use a slot of its objects without a test, and of those that may get more keys than the ordered ones.
  mutable B is_proven[2] {};
  static constexpr u32 MAX_KEYS = 256;
  const Entry* find(Key key) const { for (auto& e : entries) if (e.key == key) return &e; return nullptr; }
};
// The first locals.
enum : u32 { SELF, THIS, TARGET, RESULT, REST, RECEIVED, FIRST_PARAM };
// For the facts about an instruction. One that is inert never runs code.
struct Trace { Operand result, subject; u32 op : 30, is_inert : 1, is_idle : 1, heat, gate; };
struct alignas(64) Body {
  u32 id, parent, flags, params = 0, locals = 0, rest_from = -1, heat = 0;
  // Of the locals in front of FIRST_PARAM and the first parameters.
  u32 used = 0;
  B has_arguments = false, has_odd_callers = false;
  // See "contexts.h".
  u8 generality = 0, role = 0;
  u32 weight = 0, spent[2] {};
  u32 instances = 0, node = 0;
  span<Op> ops;
  span<Operand> operands;
  List<Layout> layouts;
  List<Trace> traces;
  // For each block, the position plus 1 of the innermost gate that it waits for. Empty if none does.
  List<u32> gates;
  const Head* head;
  const Part* part;
  span<const Operand> operands_of(const Op& op) const { return { operands.data() + op.first, op.count }; }
  B uses(u32 local) const { return local > 31 || used >> local & 1; }
};
struct Program {
  Names names;
  List<Part> parts;
  span<Body> bodies;
  Pool<Op> ops;
  Pool<Operand> operands { room_for(1 << 28) };
  Pairs numbers;
  // As an id. In front of it, nothing can have changed a module.
  u32 end_of_imports = 0;
  B wants_all = false, has_profile = false;
  // For a build with guards. It does without the rules that such a build gains nothing from, since a wrong one would end the program.
  B is_wary = false;
  // Plus 1.
  u32 number_of(u32 id) const { return numbers.find(id, 0).value; }
  void link(Part& part) {
    for (u32& id : part.mentioned) id = number_of(id);
    auto resolve = [&](Operand& a) { if (a.place == STATIC) a = part.mentioned[a.n] ? Operand { STATIC, part.mentioned[a.n] - 1, a.mask } : Operand { BITS, FOREIGN_FUNCTION, a.mask }; };
    for (u32 n = part.first; Body& body : part.bodies) {
      for (Operand& a : body.operands) resolve(a);
      for (Trace& trace : body.traces) resolve(trace.result), resolve(trace.subject);
      for (Op& op : body.ops) if (op.what == Do::closure) op.x = number_of(op.x) - 1;
      body.part = &part, body.parent = body.parent ? number_of(body.parent) : 0, new (&bodies[n++]) Body(std::move(body));
    }
  }
  // Numbers the functions in the order of the source. From here on, "parent" is such a number plus 1.
  void link(void) {
    std::ranges::sort(parts, {}, [](Part& part) { return part.ids()[0]; });
    u32 count = 0;
    for (Part& part : parts) for (part.first = count; u32 id : part.ids()) numbers.at(id, 0) = ++count;
    bodies = { Pool<Body>(count + 1).items, count };
    in_parallel(parts.size(), [&](u32 n) { link(parts[n]); });
  }
};

constexpr u64 word_of(string_view text) {
  u64 hash = 0xcbf29ce484222325;
  for (char c : text) hash = (hash ^ (u8)c) * 0x100000001b3;
  return hash;
}
constexpr u64 operator""_w(const char* text, size_t length) { return word_of({ text, length }); }

class Reducer {
  Program& program;
  Part& part;
  struct Text { u64 word; u32 key, link, runtime; };
  List<Text> texts;
  u64 word(u32 n) { return texts[n].word ?: texts[n].word = word_of(part.text(n)); }
  Key key(u32 n) { return texts[n].key ?: texts[n].key = program.names.key(part.text(n)); }
  u32 link(u32 n) { return texts[n].link ?: texts[n].link = program.names.of(part.text(n)); }
  Operand runtime(u32 n) { return { BUILTIN, texts[n].runtime ?: texts[n].runtime = program.names.of("pruntime:" + part.text(n)) }; }

  static constexpr u32 NONE = -1, FALSY = NULLISH | NO | NUMBER | STRING | BIGINT | HOLE | WORD, TRUTHY = EVERYTHING & ~(NULLISH | NO);
  struct Test { u32 value, yes, no; };
  // The mask of its operand is that of the block at hand. A phi has no local until it is used.
  struct Value { Operand operand; Test test {}; u32 op = NONE, object = 0, layout = NONE, inputs = 0; B is_phi = false; u64 helper = 0; };
  struct Block { u32 heat, handler, first, count, dominator, mark, gate; List<u32> succs, preds, frontier, children; List<std::pair<u32, u32>> phis; Test test; };
  struct Register { u32 value, sets, set_in; B crosses; u32 scope = NONE; };
  // Its flow has no target until the phi is used.
  struct Input { u32 value, op, next; };
  Body* body;
  List<Op> ops;
  List<Operand> listed;
  span<const Operand> operands_of(const Op& op) const { return { listed.data() + op.first, op.count }; }
  List<const Instr*> instrs;
  List<Block> blocks;
  List<Value> values;
  List<Register> registers;
  List<Input> inputs;
  List<u32> captures, used_phis;
  // By block, in the tree of dominators.
  List<u32> order, sizes;
  struct Undo { u32 n, was; B is_mask; };
  List<Undo> undo;
  // The last register has what is being awaited.
  u32 block, index, awaiting;
  B is_coroutine, is_start, is_importing;

  u32 value_of(Operand operand) { return values.push_back({ operand }), values.size() - 1; }
  u32 bits(u32 all) { return value_of({ BITS, all }); }
  u32 local(u32 n) { return value_of({ LOCAL, n }); }
  u32 tested(u32 value, u32 yes, u32 no) { return bits(BOOLEAN), values.back().test = { value, yes, no }, values.size() - 1; }
  B dominates(u32 a, u32 b) { return order[b] - order[a] < sizes[a]; }
  Operand peek(u32 n) {
    Value& v = values[n];
    if (std::exchange(v.is_phi, false)) v.operand.n = body->locals++, used_phis.push_back(n);
    if (v.operand.place == LOCAL && v.operand.n < 32) body->used |= 1u << v.operand.n;
    return v.operand;
  }
  void expose(u32 n) {
    if (values[n].layout == NONE) return;
    Layout& layout = body->layouts[values[n].layout];
    auto is_unsure = [&](auto& e) { return !dominates(e.block, block); };
    if (std::exchange(layout.is_seen, true) && (layout.entries.empty() || !is_unsure(layout.entries.back()))) return;
    layout.ordered = std::min<u32>(layout.ordered, std::ranges::find_if(layout.entries, is_unsure) - layout.entries.begin());
    std::erase_if(layout.entries, is_unsure);
  }
  Operand use(u32 n) { return expose(n), peek(n); }
  Layout* unseen(u32 n) { return values[n].layout == NONE || body->layouts[values[n].layout].is_seen ? nullptr : &body->layouts[values[n].layout]; }
  void note_key(u32 object, Operand name, B is_method = false, B is_assigned = false) {
    Layout* layout = unseen(object);
    if (!layout || (name.place == TEXT && layout->find(name.n))) return;
    if (name.place != TEXT || name.n < FIRST_NAME || layout->entries.size() == Layout::MAX_KEYS) return (void)(layout->is_mixed = true);
    layout->entries.push_back({ name.n, block, true, is_method, is_assigned }), layout->ordered += !layout->is_mixed;
  }
  Op& emit(Do what, std::initializer_list<Operand> operands, u32 x = 0, u32 to = 0) {
    is_importing &= what == Do::store || what == Do::gate || what == Do::get;
    ops.push_back({ what, 0, (u8)std::bit_width(blocks[block].heat | !program.has_profile), x, to, (u32)listed.size(), (u32)operands.size(), index });
    return listed.insert(listed.end(), operands), ops.back();
  }
  u32 make(Do what, std::initializer_list<Operand> operands, u32 x = 0, span<const i32> more = {}) {
    u32 to = body->locals++;
    for (emit(what, operands, x, to).count += more.size(); i32 r : more) listed.push_back(use(registers[r].value));
    return local(to), values.back().op = ops.size() - 1, values.size() - 1;
  }
  u32 allocate(Do what, std::initializer_list<Operand> operands) {
    u32 made = make(what, operands, body->layouts.size());
    return values[made].layout = body->layouts.size(), body->layouts.emplace_back(), made;
  }
  void flow(Operand from, u32 to) { emit(Do::flow, { from }, 0, to); }
  u32 either(Operand a, Operand b) { return flow(a, body->locals), flow(b, body->locals), local(body->locals++); }
  void convert(u32 n) { if (Operand v = use(n); v.mask & (OBJECTS | BIGINT) && v.place != TEXT && v.place != INDEX && (v.place != BITS || v.n & (FOREIGN | BIGINT))) emit(Do::convert, { v }); }
  void spread(u32 to, u32 from) {
    Layout* layout = unseen(to);
    if (layout) for (layout->is_mixed = true; auto& e : layout->entries) e.is_final = false;
    emit(Do::spread, { peek(to), use(from) }, !!layout);
  }
  void define_all(u32 object, const Instr& i, span<const i32> given) {
    for (const i32* name = i.args().data() + i.count; i32 r : given) {
      Operand value = use(registers[r].value), at { TEXT, key(*name < 0 ? ~*name : *name) };
      note_key(object, at);
      if (*name++ >= 0) emit(Do::define, { peek(object), at, value });
      else emit(Do::member, { peek(object), at, peek(make(Do::get, { value, { INDEX, 0 } })) }, 1);
    }
  }
  u32 constant(const Instr& i) {
    static constexpr u32 SPECIALS[] = { UNDEFINED, NUL, NO, YES, HOLE };
    if (word(i.op) == "word"_w) return bits(WORD);
    switch (i.kind) {
    case X_SPECIAL: return bits(SPECIALS[i.x]);
    case X_INTEGER: return (u32)i.x < INDEXES ? value_of({ INDEX, (u32)i.x }) : bits(INT);
    case X_NUMBER: return bits(NUMBER);
    case X_TEXT: return value_of({ TEXT, part.letters(i.x).size() <= 64 || part.letters(i.x)[0] == '_' ? key(i.x) : 0 });
    case X_FUNCTION: return part.mentioned.push_back(i.x), value_of({ STATIC, (u32)part.mentioned.size() - 1 });
    case X_LINK:
      auto name = part.letters(i.x);
      if (name[0] == 'g' || name[0] == 'G' || name[0] == 'F') return value_of({ VARIABLE, 2 * link(i.x) + 1 }), values.back().helper = "address"_w, values.size() - 1;
      if (name[0] == 'p' && (name[1] == '-' || name[1] - (u32)'0' < 10)) return bits(BIGINT);
      if (name[0] == 'p') return value_of({ BUILTIN, link(i.x) }), values.back().helper = word(i.x), values.size() - 1;
    }
    return bits(ANY | WORD);
  }
  B is_member(u32 v, u64 holder, const char* name) {
    return values[values[v].object].helper == holder && operands_of(ops[values[v].op])[1].is({ TEXT, program.names.key(name) });
  }
  u32 imported(u32 module, u32 name) {
    if (values[module].op < FIRST_NAME || peek(name).n < FIRST_NAME) return bits(ANY);
    string from = *program.names[values[module].op].text;
    return value_of({ BUILTIN, program.names.of("p" + from.substr(from.starts_with(".node:") ? 6 : 1) + *program.names[peek(name).n].text) });
  }
  u32 kind_test(u32 v, u64 kind) {
    auto exactly = [&](u32 mask, u32 either = 0) { return tested(v, mask | either | HOLE | WORD, EVERYTHING & ~mask); };
    switch (kind) {
    case "undefined"_w: return exactly(UNDEFINED);
    case "%nullish"_w: return exactly(NULLISH);
    case "boolean"_w: return exactly(BOOLEAN);
    case "number"_w: return exactly(NUMBER);
    case "string"_w: return exactly(STRING);
    case "symbol"_w: return exactly(SYMBOLS);
    case "bigint"_w: return exactly(BIGINT);
    case "function"_w: return exactly(FUNCTIONS, bit_of(OPAQUE));
    case "object"_w: return exactly(NUL | (OBJECTS & ~FUNCTIONS & ~bit_of(OPAQUE)), bit_of(OPAQUE));
    case "%object"_w: return exactly(OBJECTS);
    case "%array"_w: return exactly(bit_of(ARRAY), FOREIGN_OBJECT | bit_of(OPAQUE));
    }
    return bits(BOOLEAN);
  }

  // Returns the value of the instruction, or 0 if that is nothing to rely on.
  u32 reduce(const Instr& i, B& is_inert) {
    auto args = i.args();
    auto at = [&](u32 n) { return n < args.size() ? registers[args[n]].value : 0; };
    u32 a = at(0), b = at(1), c = at(2);
    u64 op = word(i.op), x = i.kind == X_TEXT && op != "const"_w ? word(i.x) : 0;
    B is_address = values[a].helper == "address"_w;
    switch (is_inert = true; op) {
    // Each resumption brings another value.
    case "mov"_w: return args[0] == 2 && a ? local(RECEIVED) : a;
    case "const"_w: case "word"_w: return constant(i);
    case "jmp"_w: case "nonnull"_w: case "forget"_w: case "suspend"_w: case "resume"_w: case "unreachable"_w: case "reach"_w: return 0;
    case "br"_w: return blocks[block].test = { a, TRUTHY, FALSY }, 0;
    case "param"_w: return i.x < 2 ? local(i.x) : 0;
    case "argument"_w: return local(FIRST_PARAM + i.x);
    case "target"_w: return local(TARGET);
    case "count"_w: case "extent"_w: case "row"_w: case "rows"_w: case "next_row"_w: return bits(INT);
    case "advance"_w: return bits(WORD);
    case "typeof"_w: return bits(STRING);
    case "catch"_w: return bits(ANY);
    case "frame"_w: return is_start = true, bits(FOREIGN_FUNCTION);
    case "reached"_w: case "undisturbed"_w: case "listed"_w: case "inside"_w: return bits(BOOLEAN);
    case "rest"_w: case "many"_w: return body->rest_from = i.x, op == "rest"_w ? local(REST) : either({ LOCAL, REST }, { BITS, INT });
    case "is"_w: return x == "%array"_w && ~body->rest_from ? bits(BOOLEAN) : kind_test(a, x);
    case "not"_w: return values[a].test.value ? tested(values[a].test.value, values[a].test.no, values[a].test.yes) : tested(a, FALSY, TRUTHY);
    case "seq"_w:
      for (u32 n = 0; n < 2; n++, std::swap(a, b)) {
        Operand other = values[b].operand;
        if (other.place == TEXT || other.place == INDEX) return tested(a, other.place == TEXT ? STRING : NUMBER, EVERYTHING);
        if (other.place == BITS && other.n <= HOLE && std::has_single_bit<u32>(other.n)) return tested(a, other.n, EVERYTHING & ~other.n);
      }
      return bits(BOOLEAN);
    case "ret"_w:
      if (!is_coroutine || is_start) flow(use(a), RESULT);
      return 0;
    case "throw"_w: return emit(Do::escape, { use(a) }), 0;
    case "load"_w:
      if (is_address) return value_of(values[a].operand);
      if (u32 n = (i.x - 24) / 8; args[0] == body->head->self) return captures[n] ?: captures[n] = value_of({ CAPTURE, n });
      return args[0] ? make(Do::load, { use(a) }, i.x / 8 - 1) : 0;
    case "store"_w: case "poke"_w:
      if (is_address) return emit(Do::store, { values[a].operand, use(b) }, NONE), 0;
      if (args[0]) return emit(Do::store, { use(a), use(b) }, i.x / 8 - 1), 0;
      return emit(i.x == 32 || i.x == 40 ? Do::yield : Do::escape, { use(b) }, i.x == 32 ? RETURNED : CONTENTS), 0;
    // Nothing else gets at a field of a record, so that is a variable, and the record itself may be anything.
    case "make"_w:
      for (const i32* name = args.data() + i.count; i32 r : args) emit(Do::store, { { VARIABLE, 2 * link(*name++) + 1 }, use(registers[r].value) }, NONE);
      [[fallthrough]];
    case "inner"_w: case "elements"_w: return bits(ANY);
    case "add_row"_w: return emit(Do::push, { use(a), use(bits(UNDEFINED)) }), bits(INT);
    case "field"_w: return value_of({ VARIABLE, 2 * link(i.x) + 1 });
    case "put"_w: return emit(Do::store, { { VARIABLE, 2 * link(i.x) + 1 }, use(b) }, NONE), 0;
    case "has_row"_w: return bits(BOOLEAN | UNDEFINED);
    case "closure"_w: return make(Do::closure, {}, i.x, args);
    case "array"_w: return make(Do::array, {}, i.kind == X_LINK, args);
    case "cast"_w: return make(Do::cast, { use(a) }, i.x);
    case "packed"_w: return a = make(Do::packed, {}, i.x), define_all(a, i, args), a;
    case "construct"_w: return make(Do::packed, { use(a) }, i.x);
    case "init"_w: return emit(Do::define, { use(a), use(b), use(c) }), 0;
    case "push"_w: return emit(Do::push, { use(a), use(b) }), 0;
    case "object"_w: return a = allocate(Do::object, {}), body->layouts.back().room = args.size(), define_all(a, i, args), a;
    }
    switch (is_inert = false; op) {
    case "lazy"_w:
      // Its initializer runs even if nothing uses the value.
      if (!x) emit(Do::convert, { { VARIABLE, values[a].operand.n, 0 } });
      return value_of({ VARIABLE, values[a].operand.n - (x == "variable"_w || !x ? 1u : 0) });
    case "fields"_w: return define_all(a, i, args.subspan(1)), 0;
    case "member"_w: return expose(c), note_key(a, peek(b), true), emit(Do::member, { peek(a), use(b), use(c) }, peek(at(3)).n), 0;
    case "get"_w:
      if (values[a].helper == "module"_w && is_importing && peek(b).place == TEXT) return imported(a, b);
      return c = make(Do::get, { use(a), use(b) }), ops.back().flags = i.flags, values[c].object = a, c;
    case "set"_w:
      if (expose(c); x == "define"_w || x == "declare"_w) return note_key(a, use(b)), emit(Do::define, { peek(a), use(b), use(c) }), 0;
      if (!program.is_wary && unseen(a) && ops[values[a].op].what == Do::instance && peek(b).place == TEXT && blocks[block].handler == NONE)
        unseen(a)->has_assignments = true, note_key(a, peek(b), false, true);
      else expose(a);
      return emit(Do::set, { peek(a), use(b), use(c) }), 0;
    case "delete"_w: return emit(Do::remove, { use(a), use(b) }), 0;
    case "has"_w: return expose(a), convert(b), bits(BOOLEAN);
    case "instanceof"_w: return emit(Do::instance_of, { use(a), use(b) }), bits(BOOLEAN);
    case "element"_w: return make(Do::next, { use(a) }, (u32)i.x < INDEXES ? FIRST_INDEX + i.x : ALL_ELEMENTS);
    case "next"_w: return make(Do::next, { use(a) });
    case "lt"_w: case "le"_w: case "gt"_w: case "ge"_w: case "leq"_w: case "tostring"_w: case "concat"_w:
      for (u32 n = 0; n < args.size(); n++) convert(at(n));
      return is_inert = true, bits(op == "tostring"_w || op == "concat"_w ? STRING : BOOLEAN);
    case "tonumber"_w: return is_inert = true, convert(a), i.flags & IS_UPDATE ? make(Do::negate, { peek(a) }, NUMBER) : bits(NUMBER);
    case "binary"_w: {
      u32 result = x == "|"_w || x == "&"_w || x == "^"_w || x == "<<"_w || x == ">>"_w || x == ">>>"_w ? INT : NUMBER;
      is_inert = true, convert(a), convert(b);
      if (i.flags & IS_UNARY) return make(Do::negate, { peek(a), peek(b) }, result);
      if (x == "+"_w) return peek(a).place == TEXT || peek(b).place == TEXT ? bits(STRING) : make(Do::add, { peek(a), peek(b) });
      auto is_small = [](Operand v) { return v.place == INDEX || (v.place == BITS && !(v.n & (BIGINT | FOREIGN))); };
      return is_small(peek(a)) || is_small(peek(b)) ? bits(result) : make(Do::compute, { peek(a), peek(b) }, result);
    }
    case "call"_w: case "new"_w: {
      if (values[a].helper == "pString"_w && op == "call"_w && !i.flags && body->traces.empty()) return convert(c), bits(STRING);
      if (values[a].helper == "psealBuiltins"_w) return 0;
      if (values[a].helper == "p__later"_w && is_importing) return make(Do::call, {}, 0, args), is_importing = true, 0;
      if (values[a].helper == "ptoKey"_w && peek(c).place == TEXT) return c;
      if (values[a].helper == "p__module"_w && peek(c).place == TEXT) return bits(ANY), values.back().helper = "module"_w, values.back().op = peek(c).n, values.size() - 1;
      if (values[a].helper == "pimported"_w && values[c].helper == "module"_w) return imported(c, at(3));
      if (values[a].helper == "psetLiteralPrototype"_w && unseen(c)) return ops[values[c].op].flags = HAS_PROTOTYPE, make(Do::call, { peek(a), peek(b), peek(c), use(at(3)) }), 0;
      // It only hands the prototype to a class that nothing has seen yet.
      if (values[a].helper == "plinkClass"_w) return note_key(at(3), { TEXT, program.names.key("constructor") }, true), make(Do::call, { peek(a), peek(b), use(c), peek(at(3)), use(at(4)) }), 0;
      if (u32 at = values[c].op; op == "call"_w && !i.flags && at != NONE && (values[a].helper == "pObject.freeze"_w || is_member(a, "pObject"_w, "freeze")))
        if (Op& made = ops[at]; made.what == Do::object ? unseen(c) && made.index >= blocks[block].first && made.index < index : made.what == Do::array && made.index + 1 == index) made.flags |= IS_FROZEN;
      Operand name = values[a].object == b && b && op == "call"_w ? operands_of(ops[values[a].op])[1] : Operand {};
      B is_method = name.place == TEXT && name.n >= FIRST_NAME;
      u32 made = make(op == "new"_w ? Do::construct : is_method ? Do::invoke : Do::call, {}, name.n, args);
      if (values[a].helper == "pArray.isArray"_w && !i.flags && c) return kind_test(c, "%array"_w);
      return ops.back().flags = i.flags, made;
    }
    case "native"_w: return make(Do::call, { { BUILTIN, program.names.of("pnative:" + std::to_string(i.x)) }, { BITS, UNDEFINED } }, 0, args);
    case "runtime"_w:
      switch (x) {
      case "declare"_w: return emit(Do::store, { values[a].operand, use(b) }, NONE), 0;
      case "at_run_time"_w: return bits(UNDEFINED);
      case "module"_w: return is_importing = false, 0;
      case "step"_w: case "end_step"_w: case "use_function"_w: case "note_store"_w: case "uninitialized"_w: case "close"_w: case "hold"_w: return 0;
      case "abandon"_w: return emit(Do::escape, { use(b) }), 0;
      case "cell"_w: return is_inert = true, make(Do::cell, { use(a) }, 1);
      case "record"_w: return is_inert = true, make(Do::cell, { { BITS, UNDEFINED } }, word_in(args[0]));
      case "instance"_w: return allocate(Do::instance, { use(a) });
      case "create"_w: return is_inert = true, allocate(Do::create, { use(a) });
      case "final"_w: return values[a].op == NONE ? 0 : ops[values[a].op].flags |= IS_FROZEN, 0;
      case "clone"_w: return c = allocate(Do::object, {}), spread(c, a), c;
      case "spread"_w: return spread(a, b), 0;
      case "taken"_w: return make(Do::next, { use(a) }, word_in(args[1]) < INDEXES ? FIRST_INDEX + word_in(args[1]) : ALL_ELEMENTS);
      // Their first operand may be a count that stands for the list.
      case "listed"_w: if (!word_in(args[1])) return local(REST); [[fallthrough]];
      case "argument_at"_w: return make(Do::call, { runtime(i.x), { BITS, UNDEFINED }, peek(local(REST)) });
      case "arguments"_w: return body->has_arguments = true, 0;
      case "go_on"_w: return c = make(Do::await, { use(b) }), flow({ BITS, HOLE }, values[c].operand.n), c;
      case "await"_w: case "await_step"_w:
        if (body->traces.size() && values[b].op != NONE && ops[values[b].op].what >= Do::call) body->traces[ops[values[b].op].index].result = peek(0);
        return assign(awaiting, make(Do::await, { use(b) })), 0;
      case "awaited"_w: return registers[awaiting].value;
      case "stepped"_w: return make(Do::await_step, { use(registers[awaiting].value) });
      }
      c = make(Do::call, { runtime(i.x), { BITS, UNDEFINED } }, 0, args);
      return values[c].helper = x == "iterate"_w || x == "take"_w ? "steps"_w : 0, c;
    }
    for (u32 n = 0; n < args.size(); n++) emit(Do::escape, { use(at(n)) });
    return 0;
  }
  u32 word_in(i32 r) { return registers[r].set_in; }

  void assign(u32 r, u32 value) { undo.push_back({ r, std::exchange(registers[r].value, value), false }); }
  void narrow(Test test, B holds) {
    for (; test.value; test = values[test.value].test) {
      u32& mask = values[test.value].operand.mask;
      undo.push_back({ test.value, mask, true }), mask &= holds ? test.yes : test.no;
      if ((mask & BOOLEAN) == BOOLEAN) break;
      holds = mask & YES;
    }
  }
  void rewind(u32 size) { for (; undo.size() > size; undo.pop_back()) (undo.back().is_mask ? values[undo.back().n].operand.mask : registers[undo.back().n].value) = undo.back().was; }
  void feed(u32 phi, u32 value) {
    if (value != phi) expose(value), inputs.push_back({ value, (u32)ops.size(), std::exchange(values[phi].inputs, inputs.size()) }), flow({ BITS, 0, values[value].operand.mask }, 0);
  }
  // For the latest test. Returns its position plus 1.
  u32 gate(u32 size) {
    u32 tested = undo.size() > size ? undo.back().n : 0;
    Operand v = values[tested].operand;
    if (!tested || (v.place == BITS && v.n & v.mask)) return 0;
    return emit(Do::gate, { peek(tested) }), ops.size();
  }
  void feed_all(u32 to) { for (auto [r, phi] : blocks[to].phis) feed(phi, registers[r].value); }
  // Unless only the runtime knows what it is.
  Operand shown(u32 n) { return peek(values[n].helper == "address"_w || values[n].helper == "steps"_w ? 0 : n); }
  void visit(void) {
    Block& b = blocks[block];
    u32 size = undo.size();
    if (Block& p = blocks[b.dominator]; b.preds.size() == 1 && p.handler != block) narrow(p.test, p.succs[0] == block);
    index = NONE, b.gate = gate(size) ?: block ? blocks[b.dominator].gate : 0;
    if (b.gate) body->gates.resize(body->head->blocks), body->gates[block] = b.gate;
    for (auto [r, phi] : b.phis) assign(r, phi);
    if (b.handler != NONE && (b.preds.size() != 1 || blocks[b.dominator].handler != b.handler)) feed_all(b.handler);
    for (is_start = false, index = b.first; index < b.first + b.count; index++) {
      const Instr& i = *instrs[index];
      B is_inert;
      u32 op = ops.size(), subject = i.count ? registers[i.args()[word(i.op) == "call"_w]].value : 0, value = reduce(i, is_inert);
      if (body->traces.size()) body->traces[index] = { shown(value), shown(subject), op + 1, is_inert, word(i.op) == "not"_w && i.kind == X_TEXT && word(i.x) == "idle"_w, b.heat, b.gate };
      // A promise that is awaited at once may never exist.
      if (body->traces.size() && i.dst == body->head->promise && i.dst >= 0) body->traces[index].result = peek(0);
      if (body->traces.size() && i.count && i.args()[0] == body->head->promise) body->traces[index].subject = peek(0);
      if (i.dst < 0) continue;
      assign(i.dst, value);
      if (b.handler == NONE || registers[i.dst].sets < 2) continue;
      auto& phis = blocks[b.handler].phis;
      if (auto found = std::ranges::lower_bound(phis, std::pair<u32, u32>(i.dst, 0)); found != phis.end() && found->first == (u32)i.dst) feed(found->second, value);
    }
    index = NONE, size = undo.size();
    for (u32 n = 0; n < b.succs.size(); n++) if (blocks[b.succs[n]].phis.size()) narrow(b.test, !n), feed_all(b.succs[n]), rewind(size);
  }

  const Instr* behind(const Instr* i) { return (const Instr*)(i->args().data() + i->count + (i->kind == X_KEYS ? i->count - (word(i->op) == "fields"_w) : 0)); }
  void read(void) {
    const Head& head = *body->head;
    const Instr* i = (const Instr*)(&head + 1);
    bits(ANY | HOLE | WORD);
    registers.assign((awaiting = head.registers) + 1, { 0, 0, NONE, false }), captures.assign(head.captures, 0);
    for (u32 n = 0; n < head.constants; n++, i = behind(i)) registers[i->dst] = { constant(*i), 0, (u32)i->x, false };
    if (head.flags & IS_GENERATOR && !(head.flags & IS_ASYNC)) registers[2].value = local(RECEIVED);
    if (blocks.size() < head.blocks) blocks.resize(head.blocks);
    for (u32 n = 0; n < head.blocks; n++) {
      auto [heat, handler, count, succs] = *(const BlockHead*)i;
      Block& b = blocks[n];
      const u32* first = (const u32*)((const BlockHead*)i + 1);
      b.heat = heat, b.handler = handler, b.first = instrs.size(), b.count = count, b.dominator = n ? NONE : 0, b.mark = NONE, b.test = {};
      b.succs.assign(first, first + succs), b.preds.clear(), b.frontier.clear(), b.children.clear(), b.phis.clear();
      for (body->heat = std::max(body->heat, heat), i = (const Instr*)(first + succs); count--; instrs.push_back(i), i = behind(i)) {
        for (i32 r : i->args()) registers[r].crosses |= registers[r].set_in != n;
        if (i->dst >= 0) registers[i->dst].sets += i->dst < head.self ? 2 : 1, registers[i->dst].set_in = n;
        if (word(i->op) == "argument"_w) body->params = std::max<u32>(body->params, i->x + 1);
      }
    }
    // Each suspension leads to its resumption.
    if (List<u32> ways; (is_coroutine = word(instrs.back()->op) == "resume"_w)) {
      ways.swap(blocks[head.blocks - 1].succs);
      for (Block& b : span(blocks.data(), head.blocks))
        if (const Instr& last = *instrs[b.first + b.count - 1]; word(last.op) == "suspend"_w) b.succs.push_back(ways[last.x + 1]);
        else if (b.succs.size() == 1 && word(instrs[blocks[b.succs[0]].first]->op) == "frame"_w) b.succs.insert(b.succs.end(), { ways[1], ways[0] });
      if (!std::ranges::any_of(span(blocks.data(), head.blocks), [&](Block& b) { return std::ranges::contains(b.succs, ways[0]); })) fail("finds no start in " + part.text(head.name));
    }
  }
  // The blocks are in reverse postorder.
  void place_phis(void) {
    u32 count = body->head->blocks;
    for (u32 n = 0; n < count; n++) {
      for (u32 to : blocks[n].succs) blocks[to].preds.push_back(n);
      if (blocks[n].handler != NONE) blocks[blocks[n].handler].preds.push_back(n);
    }
    for (B changed = true; std::exchange(changed, false);)
      for (u32 n = 1; n < count; n++) {
        u32 common = NONE;
        for (u32 p : blocks[n].preds | std::views::reverse)
          if (blocks[p].dominator != NONE) for (common = common == NONE ? p : common; p != common;) p > common ? p = blocks[p].dominator : common = blocks[common].dominator;
        if (common != NONE && common >= n) fail("has blocks out of order");
        changed |= std::exchange(blocks[n].dominator, common) != common;
      }
    List<std::pair<u32, u32>> sets;
    sizes.assign(count, 1), order.assign(count, 0);
    for (u32 n = count; --n;) if (u32 above = blocks[n].dominator; above != NONE) order[n] = sizes[above], sizes[above] += sizes[n];
    for (u32 n = 1; n < count; n++) if (blocks[n].dominator != NONE) order[n] += order[blocks[n].dominator];
    // A register that is set once needs a phi too if some way leads around that, as one behind a call that always throws may.
    for (u32 n = 0; n < count; n++)
      for (const Instr* i : span(instrs.data() + blocks[n].first, blocks[n].dominator == NONE ? 0 : blocks[n].count))
        for (i32 r : i->args()) if (Register& it = registers[r]; it.sets == 1 && !dominates(it.set_in, n)) it.sets++, it.scope = 0;
    for (u32 n = 0; n < count; n++) {
      Block& b = blocks[n];
      if (b.dominator == NONE) continue;
      if (n) blocks[b.dominator].children.push_back(n);
      for (u32 p : b.preds)
        for (; p != b.dominator && blocks[p].dominator != NONE && (blocks[p].frontier.empty() || blocks[p].frontier.back() != n); p = blocks[p].dominator) blocks[p].frontier.push_back(n);
      // A register is set anew after the block that dominates all its mentions, unless it is what "super()" gave in an earlier round of a loop.
      auto mention = [&](i32 r) {
        if (r < 0 || registers[r].sets < 2 || !registers[r].crosses) return false;
        u32& scope = registers[r].scope;
        for (scope = r <= body->head->self || body->flags & IS_DERIVED ? 0 : std::min(scope, n); order[n] - order[scope] >= sizes[scope];) scope = blocks[scope].dominator;
        return true;
      };
      for (const Instr* i : span(instrs.data() + b.first, b.count)) if (std::ranges::for_each(i->args(), mention); mention(i->dst)) sets.push_back({ i->dst, n });
    }
    std::ranges::sort(sets);
    List<u32> pending;
    for (u32 nothing = bits(0); auto [r, n] : sets) {
      auto place = [&](u32 at) { if (blocks[at].dominator >= registers[r].scope && std::exchange(blocks[at].mark, r) != r) blocks[at].phis.push_back({ r, local(0) }), values.back().is_phi = true, pending.push_back(at); };
      if ((i32)r > body->head->self) registers[r].value = nothing;
      if (pending.push_back(n); blocks[n].handler != NONE) place(blocks[n].handler);
      while (pending.size()) { u32 from = pending.back(); for (pending.pop_back(); u32 to : blocks[from].frontier) place(to); }
    }
  }

  // Where nobody asks, a result that nothing uses needs no node.
  List<u32> renumbered, positions;
  void prune(void) {
    u32 first = FIRST_PARAM + body->params;
    renumbered.assign(body->locals, 0), body->used = 0;
    // An invocation finds its method by itself. The read stays, since an argument may throw in between.
    for (const Op& op : ops) if (op.what == Do::invoke && !program.names[op.x].is_hidden) listed[op.first] = {};
    for (Operand& a : listed) if (a.place == LOCAL) renumbered[a.n] = 1, body->used |= a.n < 32 ? 1u << a.n : 0;
    u32 kept = 0;
    for (positions.clear(); Op op : ops) {
      B is_pure = op.what == Do::flow || op.what == Do::add || op.what == Do::negate || op.what == Do::compute || op.what == Do::load;
      positions.push_back(kept);
      if (op.what == Do::gate ? op.x > positions.size() : !is_pure || (op.to < first ? op.to : renumbered[op.to])) ops[kept++] = op;
    }
    positions.push_back(kept), ops.resize(kept);
    for (Op& op : ops) if (op.what == Do::gate) op.x = positions[op.x];
    for (u32& gate : body->gates) gate = gate && positions[gate] > positions[gate - 1] ? positions[gate] : 0;
    for (const Op& op : ops) if (op.what >= Do::object && op.what <= Do::closure) renumbered[op.to] = 1;
    for (u32 n = 0, count = std::exchange(body->locals, first); n < count; n++) renumbered[n] = n < first ? n : renumbered[n] == 1 ? body->locals++ : 0;
    for (Operand& a : listed) if (a.place == LOCAL) a.n = renumbered[a.n];
    for (Op& op : ops) op.to = renumbered[op.to];
  }

public:
  Reducer(Program& program, Part& part) : program(program), part(part), texts(part.words[1]) {}
  void run(const Head* head) {
    is_importing = !head->parent && head->id < program.end_of_imports;
    part.bodies.push_back({ .id = head->id, .parent = head->parent, .flags = head->flags, .head = head });
    body = &part.bodies.back(), ops.clear(), listed.clear(), instrs.clear(), values.clear(), used_phis.clear(), inputs.resize(1);
    read(), place_phis();
    body->locals = FIRST_PARAM + body->params;
    if (program.wants_all || body->heat) body->traces.resize(instrs.size());
    struct Visit { u32 block, child, undone; };
    for (List<Visit> path { {} }; path.size();) {
      Visit& top = path.back();
      Block& b = blocks[block = top.block];
      if (!top.child) visit();
      if (top.child < b.children.size()) path.push_back({ b.children[top.child++], 0, (u32)undo.size() });
      else {
        if (b.gate) ops[b.gate - 1].x = ops.size();
        rewind(top.undone), path.pop_back();
      }
    }
    for (u32 n = 0; n < used_phis.size(); n++)
      for (u32 phi = used_phis[n], at = values[phi].inputs; at; at = inputs[at].next) {
        Op& op = ops[inputs[at].op];
        Operand from = peek(inputs[at].value);
        from.mask = listed[op.first].mask, listed[op.first] = from, op.to = values[phi].operand.n;
      }
    if (body->traces.empty()) prune();
    body->ops = program.ops.keep(ops), body->operands = program.operands.keep(listed);
  }
};
