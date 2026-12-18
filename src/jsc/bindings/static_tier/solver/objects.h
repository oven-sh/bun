// clang-format off
// An object stands for all that one site of one instance makes. Once it has escaped, unknown code may do anything with it.

struct alignas(64) Object {
  u32 site, why, fields, self, keys;
  Source prototype;
  const Layout* layout;
  // Of a closure: the number of its body plus 1, its captures and its instance. Of a cell: its first variable. Of an accessor: its functions.
  u32 body, first, instance;
  // The number of a built-in or of a struct, the key of a symbol, or the size of a cell or a closure.
  u32 name;
  u8 depth, kind, length;
  // It counts as frozen too, but for the values of its fields.
  B is_packed;
  // Which of the keys in front of FIRST_INDEX it has.
  u8 wildcards;
  B is_builtin : 1, is_open : 1, is_setter : 1, is_bound : 1, is_typed : 1, is_home : 1, is_view : 1, hides_nothing : 1;
  B has_accessors : 1, is_disordered : 1, is_restricted : 1, has_grown : 1, has_names : 1, is_shuffled : 1, is_frozen : 1, is_arguments : 1;
  B may_be_weak : 1;
  std::pair<Key, u32> first_fields[8];
};
// "own" is what the object itself has there. The others are made on demand: what a read gives, what a store takes, and what an heir finds.
struct Field { Key key; u32 next, own, read, stored, inherited; B is_written, is_final, is_method, may_trap; u8 depth; };
const u32 MAX_PROTOTYPES = limit_of(12), MAX_LISTED = limit_of(400);
Pool<Object> objects;
Pool<u8> escaped;
Pool<Field> fields;
Pairs field_numbers;
List<Value> escaping;
// "Bun.deepMatch" looks into private fields.
B matches_privately = false;
// An object may then hold more than its fields here.
B has_records = false;
Value prototypes[OPAQUE + 1] {};

Object& object(Value v) const { return objects[v >> 4]; }
B has_escaped(Value v) const { return escaped[v >> 4]; }
// As src/parts/annotations.ts has it. A "name" that is not the key is refused. The node has the instances that have escaped.
struct Declared { Key key, name; u32 type, number; B is_read_only; };
struct Struct { Layout layout; List<Declared> fields; u32 escaped; };
List<Struct> structs = List<Struct>(1);
const Declared* declared(Value v, Key key, Key Declared::*by = &Declared::key) const {
  if (object(v).is_packed) for (auto& f : structs[object(v).name].fields) if (f.*by == key) return &f;
  return nullptr;
}
// Lets through what passes the check at run time.
void cast(Source from, u32 type, u32 number, u32 to) {
  u32 objects = type & FOREIGN_OBJECT && !number ? OBJECTS & ~FUNCTIONS : 0, functions = type & FOREIGN_FUNCTION ? FUNCTIONS | bit_of(OPAQUE) : 0;
  flow(from.only((type & PRIMITIVE) | (type & SYMBOL ? SYMBOLS : 0) | objects | functions), to);
  if ((type & NUMBER) == INT) once(from.only(DOUBLE), [=, this] { add_bits(to, INT); });
  if (number) each(from.only(FOREIGN_OBJECT | bit_of(OBJECT)), [=, this](Value v) {
    if (is_bits(v)) flow(structs[number].escaped, to);
    else if (object(v).is_packed && object(v).name == number) add(to, v);
  });
}
Value make(Kind kind, Source prototype, u32 depth = 0) { return objects.add({ .site = site, .prototype = prototype, .depth = (u8)depth, .kind = (u8)kind }) << 4 | kind; }
Value make(Kind kind) { return make(kind, just(prototypes[kind])); }
u32 just(Value v) {
  if (is_bits(v)) return v & ~IS_BITS;
  u32& node = object(v).self;
  if (!node) append(node = nodes.take(), v), nodes[node].is_fixed = true;
  return node;
}
static B is_element(Key key) { return key == SOME_ELEMENT || key == ALL_ELEMENTS || key - FIRST_INDEX < INDEXES; }
B is_private(Key key) const { return names[key].is_private; }
B is_property(Key key) const { return key < CONTENTS || (key >= FIRST_NAME && !is_private(key)); }
B feeds(const Field& from, const Field& to) const {
  if (to.key <= COPIED || from.key == ALL_ELEMENTS || from.key == ALL_KEYS || !is_property(from.key) || !is_property(to.key)) return false;
  if (to.key == ALL_KEYS || from.key == SOME_KEY) return true;
  return from.key == COPIED ? !to.is_final : (from.key == SOME_ELEMENT || to.key == ALL_ELEMENTS) && is_element(from.key) && is_element(to.key);
}
void each_field(Value o, auto act) const { for (u32 n = object(o).fields; n; n = fields[n].next) act(fields[n]); }
Field* find_field(Value v, Key key) const {
  const Object& o = object(v);
  for (auto [known, n] : o.first_fields) if (known == key || !n) return n ? &fields[n] : nullptr;
  u32 n = field_numbers.find(v, key).value;
  return n ? &fields[n] : nullptr;
}
Field& field(Value v, Key key) {
  Object& o = object(v);
  auto near = std::ranges::find_if(o.first_fields, [&](auto& f) { return f.first == key || !f.second; });
  u32& number = near == std::end(o.first_fields) ? field_numbers.at(v, key) : (near->first = key, near->second);
  if (number) return fields[number];
  const Layout::Entry* born = o.layout ? o.layout->find(key) : nullptr;
  Field& f = fields[o.fields = number = fields.add({ .key = key, .next = o.fields, .own = nodes.take(), .is_final = born && born->is_final, .is_method = born && born->is_method })];
  u32 flags = o.body ? bodies[o.body - 1].flags : 0;
  if (key == LENGTH && kind_of(v) == ARRAY) return add_bits(f.own, INT), f;
  if (!born && declared(v, key, &Declared::name)) add_bits(f.own, LOST);
  if (is_private(key) || is_property(key)) suspect_promise(v, key);
  if (o.is_open && is_property(key) && !(o.hides_nothing && key >= FIRST_NAME && member_of(prototypes[FUNCTION], key))) { auto cause = because("is not sealed", v); add_bits(f.own, LOST); }
  if (o.is_builtin && key == ALL_KEYS) {
    auto cause = because("may be read by a computed key", v);
    if (v == prototypes[OBJECT]) flow(inside(v, names.key("__proto__")), f.own);
    // The seal lets that become a getter.
    if (v == prototypes[FUNCTION]) flow({ inside(v, CONSTRUCTOR), bit_of(ACCESSOR) }, f.own);
    return add_bits(f.own, ABSENT | (v == prototypes[OBJECT] ? FOREIGN : ANY)), f;
  }
  if (key == PROTOTYPE && flags & (CONSTRUCTS | IS_GENERATOR)) {
    if (!(flags & IS_CLASS)) add(f.own, default_prototype(v, flags));
    if (flags & IS_SYSTEM && !(flags & IS_CLASS)) add_bits(f.own, ABSENT);
  } else if (key > COPIED && is_property(key) && !born && key - FIRST_INDEX >= o.length) add_bits(f.own, ABSENT);
  if (key == ALL_KEYS && kind_of(v) != OBJECT) add_bits(f.own, kind_of(v) == FUNCTION ? STRING | NUMBER : INT), flags ? (void)field(v, PROTOTYPE) : (void)0;
  if (key == LAST_INDEX && kind_of(v) == REGEXP) add_bits(f.own, INT);
  if (o.is_typed && (is_element(key) || key == ALL_KEYS)) add_bits(f.own, NUMBER);
  auto link = [&](Field& other) {
    if (feeds(other, f)) flow(other.own, f.own);
    if (feeds(f, other)) flow(f.own, other.own);
  };
  if (key < FIRST_INDEX) o.wildcards |= 1 << key, each_field(v, link);
  else for (u32 all = o.wildcards; all; all &= all - 1) link(*find_field(v, std::countr_zero(all)));
  // The seal does not keep a class from giving a built-in private fields.
  if (escaped[v >> 4] > 1 || (o.is_builtin && is_private(key))) lose(v, f);
  if (o.is_view && key > COPIED && is_property(key)) get(o.first, key, f.own);
  return f;
}
// Listeners of "unhandledRejection" may get any promise. The seal only keeps them from hiding what it inherits.
void suspect_promise(Value v, Key key = 0) {
  if (kind_of(v) != PROMISE || (key >= FIRST_NAME && member_of(prototypes[PROMISE], key))) return;
  auto cause = because("may be rejected unhandled", v);
  escape(v);
}
Value default_prototype(Value f, u32 flags) {
  Value made = make(OBJECT, just(prototypes[flags & IS_GENERATOR ? flags & IS_ASYNC ? ASYNC_GENERATOR : GENERATOR : OBJECT]));
  if (!(object(made).is_home = flags & IS_GENERATOR)) add(defined(made, CONSTRUCTOR), f);
  return made;
}
u32 inside(Value o, Key key = CONTENTS) { return field(o, key).own; }

void escape(Value v) {
  if (has_escaped(v)) return;
  auto cause = because("escapes", v, why);
  escaped[v >> 4] = 1, object(v).why = why, escaping.push_back(v);
}
void escape_all(Source from) { flow(from, OUTSIDE); }
// What is stored under this private name in foreign objects, and then what those have there.
u32 strays(Key key) {
  u32& first = names[key].strays;
  if (!first) first = nodes.take(2), flow(first, first + 1), escape_all(matches_privately || program.is_wary ? first + 1 : 0), add_bits(first, program.is_wary ? ANY : 0);
  return first;
}
B is_class(Value v) const { return object(v).body && bodies[object(v).body - 1].flags & IS_CLASS; }
B keeps_prototype(Value v) const { return object(v).is_builtin || object(v).is_frozen; }
void lose(Value v, Field& f) {
  auto cause = because(object(v).why);
  if (is_private(f.key)) return flow(strays(f.key), f.own), flow(f.own, strays(f.key) + 1);
  if (f.key == HOOKED && !object(v).is_frozen) add_bits(f.own, YES);
  if ((f.key >= AWAITED && f.key < FIRST_NAME) || (f.key == LENGTH && kind_of(v) == ARRAY)) return;
  escape_all(f.own);
  if (!is_property(f.key)) return add_bits(f.own, f.key == SENT || kind_of(v) < PROMISE ? ANY : 0);
  if (auto* it = declared(v, f.key)) return add_bits(f.own, it->is_read_only ? 0 : ANY);
  // "captureStackTrace" takes no notice of freezing.
  if (f.key <= COPIED || (object(v).is_frozen && f.key != STACK && f.key != ALL_KEYS) || (f.key == PROTOTYPE && is_class(v))) return;
  add_bits(f.own, LOST | ABSENT);
}
void finish_escape(Value v) {
  Object& o = object(v);
  site = o.site, why = o.why, escaped[v >> 4] = 2;
  if (kind_of(v) == ACCESSOR || o.is_view) escape_all(o.first);
  each_field(v, [&](Field& f) { lose(v, f); }), escape_all(o.prototype);
  if (o.keys && !o.is_frozen) append(o.keys, 0);
  if (o.is_packed) add(structs[o.name].escaped, v);
  if (kind_of(v) == OPAQUE) for (u32 n = 0; n < o.name; n++) escape_all(o.first + n), add_bits(o.first + n, ANY);
  if (kind_of(v) == FUNCTION) call_from_outside(v);
}

// Whether a built-in may look there, though its model does not say so. "irregularity" has an unknown key of an array, which is mostly an index.
B is_odd_member(Value v, Key key) const {
  Kind kind = kind_of(v);
  if (kind == OBJECT || kind == FUNCTION || !is_property(key) || (kind == OPAQUE && object(v).is_arguments)) return false;
  if (key < FIRST_NAME || key == LENGTH) return kind != ARRAY && !(object(v).is_typed && is_element(key));
  return kind == OPAQUE || kind == ITERATOR || names[key].text->starts_with('@') || member_of(prototypes[kind], key);
}
// Where a built-in may look without being told to: an index or a well-known symbol.
B is_protocol(Key key) const { return key < FIRST_NAME || (names[key].text->starts_with('@') && isalpha((*names[key].text)[1])); }
// Takes what is defined there.
u32 defined(Value v, Key key) {
  Object& o = object(v);
  if (o.is_builtin && !is_private(key)) return OUTSIDE;
  if (o.is_view) escape(v);
  Field& f = field(v, key);
  if (!std::exchange(f.is_written, true)) {
    o.has_grown |= !o.layout || !o.layout->find(key), o.has_names |= !is_element(key) && key != LENGTH && key != LAST_INDEX;
    if (o.keys && is_property(key)) list_key(v, f);
    if (is_odd_member(v, key)) { auto cause = because("has odd members", v, why); escape(v); }
    if (o.is_typed || ((key == LENGTH || key == SOME_KEY) && kind_of(v) == ARRAY) || kind_of(v) == REGEXP) convert(f.own);
    if (kind_of(v) == ARRAY && !is_element(key)) add_bits(inside(v, SOME_ELEMENT), ABSENT);
  }
  return f.own;
}
void list_key(Value v, Field& f) { nodes[object(v).keys].count < MAX_LISTED || f.key <= COPIED ? append(object(v).keys, f.key) : flow(f.own, defined(v, SOME_KEY)); }
// The keys that it is given, and 0 if it may have any.
u32 keys_of(Value v, B needs_all = true) {
  u32& keys = object(v).keys;
  if (needs_all) suspect_promise(v);
  if (keys) return keys;
  nodes[keys = nodes.take()].has_keys = true;
  each_field(v, [&](Field& f) { if (f.is_written && is_property(f.key)) list_key(v, f); });
  if (object(v).is_view) escape(v);
  if (object(v).is_typed) add_bits(defined(v, SOME_ELEMENT), NUMBER);
  if (has_escaped(v) && !object(v).is_frozen) append(keys, 0);
  return keys;
}
void set_prototype(Value v, Source prototype) {
  u32 node = object(v).prototype.node;
  if (object(v).is_view) escape(v);
  if (nodes[node].is_fixed || object(v).prototype.mask != EVERYTHING)
    return once(prototype.only(OBJECTS | NUL), [=, this] { auto cause = because("gets a prototype", v); escape(v), escape_all(prototype); });
  flow(prototype.only(OBJECTS | NUL), node);
}
void above(Value o, Key key, auto act) {
  each(object(o).prototype, [=, this](Value p) { is_bits(p) ? act(IS_BITS | ABSENT | (p & FOREIGN ? LOST : 0)) : each(inherited(p, key, field(o, key).depth + 1), act); });
}
// Gives all that a search from "o" may find.
void search(Value o, Field& f, auto act) {
  each(f.own, [=, this, &f](Value v) {
    if (!is_bits(v)) return act(v);
    if (v & ~(ABSENT | IS_BITS)) act(v & ~ABSENT);
    if (v & ABSENT && !(v & LOST)) above(o, f.key, act);
  });
}
u32 inherited(Value o, Key key, u32 depth = 0) {
  if (depth > MAX_PROTOTYPES) { auto cause = because("has too many heirs", o); return escape(o), node_with(IS_BITS | LOST | ABSENT); }
  // Its fields have what its accessors give, so an heir would not find those.
  if (object(o).is_view) escape(o);
  Field& f = field(o, key);
  f.depth = std::max<u32>(f.depth, depth);
  if (!f.inherited) search(o, f, [this, to = f.inherited = nodes.take()](Value v) { add(to, v); });
  return f.inherited;
}
// What a read gives that has found this.
void fetch(Value found, Source receiver, u32 to) {
  if (!is_bits(found)) return kind_of(found) != ACCESSOR ? add(to, found) : object(found).is_setter ? add_bits(to, UNDEFINED) : call_each(object(found).first, implied(receiver, {}, to));
  if (found & LOST) escape_all(receiver);
  add_bits(to, (found & ANY) | (found & LOST ? ANY : 0) | (found & ABSENT ? UNDEFINED : 0));
}
u32 read(Value o, Key key) {
  if (key == LENGTH && kind_of(o) == ARRAY) return INT;
  if (object(o).is_typed && is_element(key)) return NUMBER | UNDEFINED;
  Field& f = field(o, key);
  if (f.read) return f.read;
  if (auto* it = declared(o, key)) {
    // Whatever has been defined there, it is no accessor.
    once({ f.own, LOST }, [this, &f] { add_bits(f.own, ANY); });
    return cast(f.own, it->type, it->number, f.read = nodes.take()), f.read;
  }
  if (is_private(key)) return f.own;
  search(o, f, [=, this, &f, to = f.read = nodes.take()](Value v) { f.may_trap |= is_bits(v) && v & LOST, fetch(v, just(o), to); });
  return f.read;
}
// Without what is missing or inherited.
void read_own(Value o, Key key, u32 to) {
  each({ inside(o, key), EVERYTHING & ~ABSENT }, [=, this](Value v) { fetch(v, just(o), to); });
}
B is_wholly_lost(Value o, Key key) const { return has_escaped(o) && kind_of(o) == OBJECT && !is_private(key) && !keeps_prototype(o); }
void get_of(Value v, Key key, u32 to) {
  if (!is_bits(v) && kind_of(v) != KNOWN_SYMBOL) {
    auto cause = because(object(v).why);
    return is_wholly_lost(v, key) ? add_bits(to, ANY) : flow(read(v, key), to);
  }
  if (!is_bits(v)) v = SYMBOL;
  if (v & FOREIGN) return is_private(key) ? flow(strays(key) + 1, to) : add_bits(to, ANY);
  if (v & STRING && (is_element(key) || key == ALL_KEYS)) add_bits(to, key == ALL_KEYS ? STRING | INT : STRING);
  for (auto [bits, prototype] : wrappers) if (v & bits && !is_private(key)) flow(read(prototype, key), to);
}
void get(Source from, Key key, u32 to) { each(from.only(VALUES & ~NULLISH), [=, this](Value v) { get_of(v, key, to); }); }
u32 get(Source from, Key key) { u32 to = nodes.take(); return get(from, key, to), to; }
static Key for_reading(Key key) { return key == SOME_ELEMENT ? ALL_ELEMENTS : key == SOME_KEY ? ALL_KEYS : key; }

// For tests of guards: it misses each assignment to this key.
Key blind_key = ~0u;
// Takes what an assignment stores.
u32 stored(Value o, Key key) {
  if (key == blind_key) return NOWHERE;
  if (is_private(key) || declared(o, key)) return defined(o, key);
  if (object(o).is_builtin) return OUTSIDE;
  Field& f = field(o, key);
  if (f.stored) return f.stored;
  flow(f.stored = nodes.take(), defined(o, key));
  const Layout::Entry* born = object(o).layout ? object(o).layout->find(key) : nullptr;
  auto meet = [=, this, value = f.stored](Value v) {
    if (is_bits(v) ? !(v & LOST) : kind_of(v) != ACCESSOR) return;
    if (is_bits(v)) field(o, for_reading(key)).may_trap = true, escape(o);
    else if (object(v).is_setter) call_each(object(v).first, implied(just(o), { value }, NOWHERE));
    if (object(o).layout && object(o).layout->has_assignments) remove(o, SOME_KEY);
  };
  if (search(o, field(o, for_reading(key)), meet); born && born->is_assigned) above(o, key, meet);
  return f.stored;
}
void store_in(Value o, Key key, Source value, B defines) {
  if (!is_bits(o)) {
    auto cause = because(object(o).why);
    return kind_of(o) == KNOWN_SYMBOL ? (void)0 : flow(value, is_wholly_lost(o, key) ? OUTSIDE : defines ? defined(o, key) : stored(o, key));
  }
  if (!(o & FOREIGN)) return;
  if (is_private(key)) return flow(value, strays(key));
  auto cause = because("is stored in something unknown", 0, why);
  escape_all(value);
}
void store(Source to, Key key, Source value, B defines = false) { each(to.only(OBJECTS), [=, this](Value o) { store_in(o, key, value.only(VALUES | bit_of(ACCESSOR)), defines); }); }
void remove(Value o, Key key) { if (!object(o).is_builtin) object(o).is_disordered = true, add_bits(inside(o, key), ABSENT); }
u32 accessor(Source functions, B is_setter) {
  Value made = make(ACCESSOR, 0);
  return object(made).first = either(functions, 0), object(made).is_setter = is_setter, just(made);
}
void define_accessor(Source holder, Key key, Source functions, B is_setter) {
  u32 made = accessor(functions, is_setter);
  store(holder, key, made, true), each(holder.only(TRACKED), [this](Value o) { object(o).has_accessors = true; });
  if (is_protocol(key) || key == CONSTRUCTOR) each(holder.only(TRACKED), [=, this](Value o) { flow(key < FIRST_NAME ? made : key == TO_STRING_TAG ? STRING : YES, inside(o, HOOKED)); });
  auto cause = because("gets an accessor");
  escape_all(holder.only(~(bit_of(OBJECT) | bit_of(FUNCTION))));
}
// Of the values of a computed key.
void each_key(Source key, auto act) {
  convert(key);
  each(key.only(VALUES), [=, this](Value v) {
    if (!is_bits(v)) return kind_of(v) == KNOWN_SYMBOL ? act(object(v).name) : (void)0;
    for (u32 n = 0; n < 4 && !(v & STRING); n++) if (v >> n & 1) act(ODD_KEYS[n]);
  });
  once(key.only(NUMBER | BIGINT), [=] { act(SOME_ELEMENT); }), once(key.only(STRING | SYMBOL | OBJECTS), [=] { act(SOME_KEY); });
}
// Keys for each 4096 operations, after as many as a middling program has. A long chain of spreads would take cubic time.
const u32 MAX_COPIED = limit_of(2048);
u64 copied_keys = 0;
// "unknown" is the key for whatever has no name.
void copy(Source to, Source from, Key unknown, B defines) {
  each(from.only(OBJECTS | STRING), [=, this](Value v) {
    if (is_bits(v)) return store(to, v & FOREIGN ? unknown : SOME_ELEMENT, node_with(IS_BITS | (v & FOREIGN ? ANY : STRING)), defines);
    if (has_escaped(v) && !object(v).is_frozen) { auto cause = because(object(v).why); return store(to, unknown, node_with(IS_BITS | ANY), defines); }
    each(keys_of(v), [=, this](Key key) {
      auto cause = because(object(v).why);
      if (++copied_keys > MAX_COPIED * (1 + MAX_COPIED / 16 + sites / 4096ull)) escape(v), key = 0;
      Key there = !key || key == SOME_KEY || key == COPIED ? unknown : key;
      u32 value;
      if (unknown != COPIED) store(to, there, value = nodes.take(), defines);
      else value = field(nodes[to.node].items, there).is_final ? NOWHERE : defined(nodes[to.node].items, there);
      key ? read_own(v, key, value) : add_bits(value, ANY);
    });
  });
}
void shuffle(Value v) {
  if (Object& o = object(v); !o.is_shuffled && (o.is_shuffled = true)) read_own(v, ALL_ELEMENTS, stored(v, SOME_ELEMENT)), add_bits(inside(v, SOME_ELEMENT), ABSENT);
}

// Protocols. Each is followed once for an object.

u32 derived(Value o, Key key, auto derive) {
  Field& f = field(o, key);
  if (!std::exchange(f.is_written, true)) derive(f.own);
  return f.own;
}
// YES once the object may have or inherit an accessor of the program under a key of some protocol, but STRING for its tag, which is common and only ever read.
// For an index or a computed key, it has the accessor itself.
u32 hooks_of(Value o) {
  return derived(o, HOOKED, [&](u32 flag) {
    each(object(o).prototype.only(OBJECTS), [=, this](Value p) { is_bits(p) ? add_bits(flag, YES) : object(p).is_builtin ? (void)0 : flow(hooks_of(p), flag); });
  });
}
// No model is trusted to list the hooks that its built-in reads. The other kinds escape with any accessor.
void consult(Source operand) {
  each(operand.only(bit_of(OBJECT) | bit_of(FUNCTION)), [this](Value o) {
    if (!has_escaped(o)) derived(o, CONSULTED, [&](u32 results) {
      auto give_up = [=, this] { auto cause = because("may have a hook", o); escape(o); };
      once({ hooks_of(o), STRING }, [=, this] { read(o, TO_STRING_TAG); });
      once({ hooks_of(o), YES }, give_up);
      // Each is taken to run. The built-in might do anything with an object that it gets.
      each({ hooks_of(o), bit_of(ACCESSOR) }, [=, this](Value hook) { call_each(object(hook).first, object(hook).is_setter ? implied(just(o), { ANY }, NOWHERE) : implied(just(o), {}, results)); });
      once({ results, OBJECTS }, give_up);
    });
  });
}
// The models know it by its kind. So in front of the built-in prototype, it may only inherit ordinary names and what is listed here.
Value plain_heir(Value v) {
  auto give_up = [=, this] { auto cause = because("inherits odd members", v); escape(v); };
  u32 chain = either(object(v).prototype, 0);
  each(chain, [=, this](Value p) {
    if (p == prototypes[kind_of(v)]) return;
    if (is_bits(p) || object(p).is_builtin) return give_up();
    flow(object(p).prototype, chain);
    each(keys_of(p), [=, this](Key key) {
      if (key == TO_STRING_TAG || key == LENGTH) convert(read(v, key));
      else if (key == TO_PRIMITIVE) convert(just(v));
      else if (key == ITERATOR_KEY) once({ read(v, key), VALUES & ~FUNCTIONS }, give_up);
      else if (is_protocol(key) && key != ASYNC_ITERATOR && key != names.of("@dispose") && key != names.of("@asyncDispose")) give_up();
    });
  });
  return v;
}
void call_method(Value o, Key key, std::initializer_list<Source> args, u32 to) { call_each(read(o, key), implied(just(o), args, to)); }
void convert(Source from) {
  each(from.only(TRACKED), [this](Value o) {
    if (program.is_wary) escape(o);
    if (!has_escaped(o)) derived(o, CONVERTED, [&](u32) {
      call_method(o, TO_PRIMITIVE, { STRING }, NOWHERE), call_method(o, TO_STRING, {}, NOWHERE), call_method(o, VALUE_OF, {}, NOWHERE), read(o, TO_STRING_TAG), read(o, MATCH);
      once({ read(o, IS_SPREADABLE), EVERYTHING & ~UNDEFINED }, [=, this] { escape(o); });
    });
  });
}
void serialize(Source from) {
  each(from.only(TRACKED), [this](Value o) {
    if (program.is_wary) escape(o);
    if (!has_escaped(o)) derived(o, SERIALIZED, [&](u32 parts) {
      serialize(parts), call_method(o, TO_JSON, { STRING }, parts);
      each(keys_of(o), [=, this](Key key) { if (key) read_own(o, key, parts); });
    });
  });
}
void await(Source from, u32 to) {
  each(from.only(VALUES), [=, this](Value v) {
    if (is_bits(v) || kind_of(v) == KNOWN_SYMBOL) return add(to, is_bits(v) && v & FOREIGN ? IS_BITS | ANY : v);
    flow(derived(v, AWAITED, [&](u32 result) {
      each(read(v, THEN), [=, this](Value then) {
        if (then == promise_then && kind_of(v) == PROMISE) return flow(inside(v), result);
        if (add(result, v); is_bits(then) ? !(then & FOREIGN_FUNCTION) : kind_of(then) != FUNCTION) return;
        auto cause = because("may have a then", v, why);
        add_bits(result, ANY), call(then, implied(just(v), { FOREIGN_FUNCTION, FOREIGN_FUNCTION }, NOWHERE));
      });
    }), to);
  });
}
Value tuple(std::initializer_list<Source> parts) {
  Value made = make(ARRAY);
  object(made).length = parts.size();
  for (Key key = FIRST_INDEX; Source part : parts) flow(part, defined(made, key++));
  return made;
}
void step_through(Source iterators, u32 to) {
  u32 steps = nodes.take();
  each(iterators.only(OBJECTS), [=, this](Value o) {
    if (is_bits(o)) return add_bits(to, ANY);
    call_method(o, RETURN, {}, NOWHERE);
    each(read(o, NEXT), [=, this](Value next) {
      B is_plain = (kind_of(o) == ITERATOR || kind_of(o) == GENERATOR) && next == member_of(prototypes[kind_of(o)], NEXT);
      is_plain ? flow(inside(o), to) : call(next, implied(just(o), {}, steps));
    });
  });
  get(steps, VALUE, to), get(steps, DONE, NOWHERE);
}
// What "for of" gets.
void iterate(Source from, u32 to) {
  each(from.only(OBJECTS | STRING), [=, this](Value v) {
    if (is_bits(v)) return add_bits(to, v & FOREIGN ? ANY : STRING);
    flow(derived(v, ITERATED, [&](u32 result) {
      each(read(v, ITERATOR_KEY), [=, this](Value method) {
        B is_listed = object(v).is_typed ? method == named("%typed.values") : object(v).is_arguments && method == member_of(prototypes[ARRAY], ITERATOR_KEY);
        Kind kind = is_listed ? ARRAY : kind_of(v) != OPAQUE && method == member_of(prototypes[kind_of(v)], ITERATOR_KEY) ? kind_of(v) : OPAQUE;
        if (is_listed && object(v).is_arguments) convert(read(v, LENGTH));
        if (kind == ARRAY || kind == SET) return flow(kind == SET ? inside(v) : read(v, ALL_ELEMENTS), result);
        if (kind == MAP) return add(result, tuple({ inside(v, MAP_KEYS), inside(v) }));
        u32 iterators = nodes.take();
        step_through(iterators, result), call(method, implied(just(v), {}, iterators));
      });
    }), to);
  });
}
