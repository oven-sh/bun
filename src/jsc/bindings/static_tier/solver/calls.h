// clang-format off
// An instance is a body with nodes of its own, for one closure and perhaps for one caller.

struct Instance { u32 body, base, first_site, next; Value closure, rest, generator; u8 depth; };
// Behind its arguments, it may have any number of "rest". One that is implied has no instruction of its own.
struct Call { Source self, target, rest; u32 first, count, result; u8 depth, nesting, heat; B is_implied, may_be_shorter; mutable B is_lost; const Operand* operands; mutable u32 method, receivers; };
Pool<Instance> instances;
Pool<Call> calls;
Pool<Source> sources;
Pairs receivers, methods;
u32 sites = 1, started = 1, struct_shift = 0;
const u32 MAX_NESTING = limit_of(4), MAX_NESTED = limit_of(255), MAX_IMPLIED = limit_of(4095);
// By site. Functions that are bound to each other would multiply with each level.
Pool<u8> nested_calls { room_for(1 << 30) };
// By site. The nesting starts over in a getter or a protocol, which may lead back to the built-in that asks it.
Pool<u16> implied_calls { room_for(1 << 30) };
B is_too_nested(const Call& c) {
  if (c.is_implied && (implied_calls[site] == MAX_IMPLIED || (implied_calls[site]++, false))) return true;
  if (c.nesting < 2) return false;
  return c.nesting > MAX_NESTING || nested_calls[site] == MAX_NESTED || (nested_calls[site]++, false);
}

span<Source> args_of(const Call& c) const { return { &sources[c.first], c.count }; }
Source arg(const Call& c, u32 n) { return n < c.count ? sources[c.first + n] : c.rest.node ? either(c.rest, UNDEFINED) : UNDEFINED; }
Call& implied(Source self, std::initializer_list<Source> args, u32 result) {
  Call& c = calls[calls.add({ .self = self, .first = sources.size, .count = (u32)args.size(), .result = result, .is_implied = true })];
  for (Source a : args) sources.add(a);
  return c;
}
// One that a built-in makes.
Call& nested(const Call& outer, Source self, std::initializer_list<Source> args, u32 result) {
  Call& c = implied(self, args, result);
  return c.nesting = outer.nesting + 1, c.depth = outer.depth, c.heat = outer.heat, c;
}
Call& with_self(const Call& c, Source self) { Call& copy = calls[calls.add(c)]; return copy.self = self, copy; }
void spread_into(Call& c, Source list) {
  c.first = sources.take(c.count = 4), c.rest = get(list, ALL_ELEMENTS), c.may_be_shorter = true;
  for (u32 n = 0; n < c.count; n++) add_bits((sources[c.first + n] = get(list, FIRST_INDEX + n)).node, UNDEFINED);
}

Value closure(u32 number, u32 depth) {
  u32 flags = bodies[number].flags;
  Value made = make(FUNCTION, flags & IS_DERIVED ? nodes.take() : just(flags & (IS_ASYNC | IS_GENERATOR) ? odd_function : prototypes[FUNCTION]), depth);
  return object(made).body = number + 1, made;
}
u32 static_function(u32 number) { return bodies[number].node ?: bodies[number].node = just(closure(number, 0)); }
u32 instantiate(Value f, u32 depth) {
  Body& body = bodies[object(f).body - 1];
  Instance& in = instances[body.instances = instances.add({ object(f).body - 1, nodes.take(body.locals), sites, body.instances, f, 0, 0, (u8)depth })];
  if ((sites += body.ops.size() + 1) >= is_passed.limit) fail("has no room");
  add(in.base + SELF, f);
  if (~body.rest_from) add(in.base + REST, in.rest = make(ARRAY)), object(in.rest).is_arguments = body.has_arguments;
  return body.instances;
}
u32 shared_instance(Value f) { return object(f).instance ?: object(f).instance = instantiate(f, object(f).depth); }
void enter(const Instance& in, const Call& c) {
  Body& body = bodies[in.body];
  Source self = c.self;
  body.has_odd_callers |= c.is_implied || c.may_be_shorter || c.operands[-2].place == BITS;
  if (c.target.node && !(body.flags & (IS_CLASS | IS_PACKED))) {
    if (c.result == OUTSIDE) self = ANY;
    else flow(self = just(make(OBJECT, prototype_for(c.target), c.depth)), c.result);
  }
  if (body.uses(THIS)) flow(self, in.base + THIS);
  if (body.uses(TARGET)) flow(c.target.node ? c.target : UNDEFINED, in.base + TARGET);
  for (u32 n = 0; n < body.params; n++) {
    if (!body.uses(FIRST_PARAM + n)) continue;
    if (u32 to = in.base + FIRST_PARAM + n; n < c.count) flow(args_of(c)[n], to);
    else flow(c.rest, to), add_bits(to, UNDEFINED);
  }
  if (in.rest) {
    for (u32 n = body.rest_from; n < c.count; n++) flow(args_of(c)[n], defined(in.rest, n - body.rest_from < INDEXES ? FIRST_INDEX + n - body.rest_from : SOME_ELEMENT));
    if (c.rest.node) flow(c.rest, defined(in.rest, SOME_ELEMENT));
  }
  flow({ in.base + RESULT, c.target.node ? OBJECTS : EVERYTHING }, c.result);
  // Only an unknown base gives a string.
  if (c.target.node && body.flags & IS_DERIVED) once({ in.base + RESULT, STRING }, [this, to = c.result] { add_bits(to, ANY); });
}
u32 prototype_for(Source target) {
  u32 found = get(target, PROTOTYPE), node = either({ found, OBJECTS }, 0);
  return once({ found, VALUES & ~OBJECTS }, [=, this] { add(node, prototypes[OBJECT]); }), node;
}
void call_unknown(const Call& c, const char* what = "is passed to something unknown", Value callee = 0) {
  auto cause = because(what, callee, why);
  for (escape_all(c.self), escape_all(c.target), escape_all(c.rest); Source a : args_of(c)) escape_all(a);
  // A function of the host may answer "new" with a primitive.
  add_bits(c.result, c.target.node && callee && object(callee).hides_nothing ? FOREIGN : ANY);
}
void call_from_outside(Value f) {
  Call c { .self = ANY, .rest = ANY, .result = OUTSIDE, .is_implied = true };
  // No limit may drop this call, since it stands for those that are dropped.
  if (!object(f).body) return call_builtin(f, calls[calls.add(c)]);
  Instance& in = instances[shared_instance(f)];
  if (enter(in, c); bodies[in.body].flags & CONSTRUCTS) add_bits(in.base + TARGET, FOREIGN_FUNCTION);
}
void call(Value f, const Call& c) {
  if (is_bits(f)) return f & FOREIGN_FUNCTION ? call_unknown(c) : (void)0;
  if (kind_of(f) != FUNCTION) return;
  if (!object(f).body) return is_too_nested(c) ? (escape(f), call_unknown(c, "is nested too deeply")) : call_builtin(f, c);
  Body& body = bodies[object(f).body - 1];
  if (c.target.node && !(body.flags & CONSTRUCTS)) return;
  if (!body.role || !call_helper(f, body, c)) enter(instances[instance_for(f, c)], c);
}
void call_each(Source callees, const Call& c) { each(callees.only(FUNCTIONS), [this, &c](Value f) { call(f, c); }); }
// Each method only gets the receivers that have it.
void dispatch(Value f, Value receiver, const Call& c) {
  if (is_bits(f)) {
    Call copy = c;
    if (copy.self = 0; !std::exchange(c.is_lost, true)) call_unknown(copy);
    return add(OUTSIDE, receiver);
  }
  if (u32 own = is_bits(f) || is_bits(receiver) ? 0 : instance_for_receiver(f, receiver)) {
    Call copy = c;
    return copy.self = just(receiver), enter(instances[own], copy);
  }
  u32 &known = (c.method = c.method ?: f) == f ? c.receivers : receivers.at(&c - calls.items, f), node = known;
  // Nothing else finds that method here.
  if (!node && (is_bits(receiver) ? receiver == (IS_BITS | STRING) : nodes[c.self.node].is_fixed)) return call(f, with_self(c, just(receiver)));
  if (node) return add(node, receiver);
  add(node = known = nodes.take(), receiver), call(f, with_self(c, node));
}
void invoke(Key key, const Call& c) {
  each(c.self.only(VALUES & ~NULLISH), [=, this, &c](Value v) {
    auto find = [&](u32 node, Value receiver) { each({ node, FUNCTIONS }, [=, this, &c](Value f) { dispatch(f, receiver, c); }); };
    if (!is_bits(v) && kind_of(v) != KNOWN_SYMBOL) {
      auto cause = because(object(v).why);
      return find(is_wholly_lost(v, key) ? FOREIGN_FUNCTION : read(v, key), v);
    }
    if (is_bits(v) && v & FOREIGN) return find(is_private(key) ? strays(key) + 1 : FOREIGN_FUNCTION, v);
    for (auto [bits, prototype] : wrappers) if (u32 some = bits & (is_bits(v) ? v : SYMBOL)) find(read(prototype, key), IS_BITS | (some & STRING ? STRING : some));
  });
}

// The first node has what a checked read gives, and the second what is stored.
u32 variable(u32 name) {
  u32& first = names[name].node;
  if (first) return first;
  const string& text = *names[name].text;
  u32 number = isdigit(text[1]) ? program.number_of(atol(&text[1])) : 0;
  first = nodes.take(2), flow({ first + 1, EVERYTHING & ~HOLE }, first), add_bits(first + 1, text[0] == 'G' ? HOLE : text[0] == 'g' ? UNDEFINED : 0);
  if (text[0] == 'F') flow(number ? static_function(number - 1) : ANY, first + 1);
  else if (number) call_each(static_function(number - 1), implied(ANY, {}, first));
  else if (text[0] != 'Y') add_bits(first + 1, UNDEFINED);
  return first;
}
Source source(const Instance& in, Operand a) {
  switch (a.place) {
  case BITS: return { a.n, a.mask };
  case LOCAL: return { in.base + a.n, a.mask };
  case CAPTURE: return sources[object(in.closure).first + a.n].only(a.mask);
  case TEXT: return { STRING, a.mask };
  case INDEX: return { INT, a.mask };
  case STATIC: return { static_function(a.n), a.mask };
  case BUILTIN: return { builtin(a.n), a.mask };
  default: return { variable(a.n / 2) + a.n % 2, a.mask };
  }
}
static Key constant_key(Operand a) { return a.place == TEXT ? a.n : a.place == INDEX ? FIRST_INDEX + a.n : 0; }
Value generator_of(Instance& in) {
  if (in.generator) return in.generator;
  in.generator = make(bodies[in.body].flags & IS_ASYNC ? ASYNC_GENERATOR : GENERATOR, nodes.take());
  return add_bits(inside(in.generator, SENT), UNDEFINED), flow(inside(in.generator, SENT), in.base + RECEIVED), in.generator;
}
Instance& instance_at(u32 site) const { return std::ranges::upper_bound(&instances[1], &instances[instances.size], site, {}, &Instance::first_site)[-1]; }

void run(Instance& in, const Body& body, const Op& op) {
  auto given = body.operands_of(op);
  auto at = [&](u32 n) { return n < given.size() ? source(in, given[n]) : Source(); };
  Source a = at(0), b = at(1), c = at(2);
  u32 to = op.to ? in.base + op.to : NOWHERE, x = op.x;
  auto made = [&](Value v) -> Object& { return add(to, v), nodes[to].is_fixed = !nodes[to].uses, object(v); };
  auto with_key = [&](auto act) {
    Key key = constant_key(given[1]);
    if (names[key].is_hidden && !is_private(key)) escape_all(a), escape_all(c), add_bits(to, ANY);
    else key ? act(key) : each_key(b, act);
  };
  switch (op.what) {
  case Do::gate: return;
  case Do::flow: return flow(a, to);
  case Do::escape: { auto cause = because("is thrown"); return escape_all(a); }
  case Do::convert: return convert(a);
  case Do::add:
    for (Source s : { a, b }) once(s.only(STRING | OBJECTS), [=, this] { add_bits(to, STRING); });
    once(a.only(VALUES & ~STRING), [=, this] { once(b.only(VALUES & ~STRING), [=, this] { add_bits(to, NUMBER); }); });
    [[fallthrough]];
  case Do::compute: return add_bits(to, x), once(a.only(BIGINT | OBJECTS), [=, this] { once(b.only(BIGINT | OBJECTS), [=, this] { add_bits(to, BIGINT); }); });
  case Do::negate: for (add_bits(to, x); Source s : { a, b }) once(s.only(BIGINT | OBJECTS), [=, this] { add_bits(to, BIGINT); }); return;
  case Do::object: {
    Object& o = made(make(OBJECT, op.flags & HAS_PROTOTYPE ? nodes.take() : just(prototypes[OBJECT]), in.depth));
    return o.layout = &body.layouts[x], (void)(o.is_frozen = op.flags & IS_FROZEN && !program.is_wary && !o.layout->find(STACK));
  }
  case Do::create: {
    Object& o = made(make(OBJECT, a.only(OBJECTS | NUL), in.depth));
    return o.layout = &body.layouts[x], o.is_frozen = op.flags & IS_FROZEN, (void)(o.is_home = true);
  }
  case Do::cast: return cast(a, (u16)x, x >> struct_shift, to);
  case Do::packed: {
    Object& o = made(make(OBJECT, op.count ? prototype_for(a) : just(prototypes[OBJECT]), in.depth));
    return o.layout = &structs[x].layout, o.name = x, (void)(o.is_packed = o.is_frozen = true);
  }
  case Do::instance:
    return each(a.only(FUNCTIONS), [=, this, &in, layout = &body.layouts[x]](Value target) {
      if (is_bits(target)) return add_bits(to, FOREIGN_OBJECT);
      Value v = make(OBJECT, prototype_for(just(target)), in.depth);
      object(v).layout = layout, add(to, v);
    });
  case Do::array: {
    Value v = x ? make(OPAQUE, just(prototypes[OBJECT])) : make(ARRAY);
    if ((object(v).is_arguments = x)) add_bits(defined(v, LENGTH), INT), add(defined(v, ITERATOR_KEY), member_of(prototypes[ARRAY], ITERATOR_KEY)), flow(accessor(FOREIGN_FUNCTION, false), inside(v, names.key("callee")));
    if (x && program.is_wary) escape(v);
    made(v).length = std::min(op.count, INDEXES), object(v).is_frozen = op.flags & IS_FROZEN && !program.is_wary;
    for (u32 n = 0; n < op.count; n++) flow(at(n), defined(v, n < INDEXES ? FIRST_INDEX + n : SOME_ELEMENT));
    return;
  }
  case Do::cell: for (u32 n = 0, first = made(make(OPAQUE, NUL)).first = nodes.take(x); n < x; n++) flow(a, first + n); return (void)(object(nodes[to].items).name = x);
  case Do::closure: {
    Object& f = made(closure(x, in.depth));
    for (f.first = sources.take(op.count); f.name < op.count; f.name++) sources[f.first + f.name] = at(f.name);
    return;
  }
  case Do::load: return each(a.only(bit_of(OPAQUE) | FOREIGN), [=, this](Value cell) { is_bits(cell) ? fail("has lost a cell") : flow(object(cell).first + x, to); });
  case Do::store: return ~x ? each(a.only(bit_of(OPAQUE) | FOREIGN), [=, this](Value cell) { is_bits(cell) ? fail("has lost a cell") : flow(b, object(cell).first + x); }) : flow(b, a.node);
  case Do::get:
    // A large BigInt is a name, even to a typed array.
    if (!constant_key(given[1])) once(b.only(BIGINT), [=, this] { each(a.only(bit_of(OPAQUE)), [=, this](Value o) { if (object(o).is_typed) read_own(o, ALL_ELEMENTS, to); }); });
    return with_key([=, this](Key key) { get(a, for_reading(key), to); });
  case Do::set: case Do::define: return with_key([=, this, defines = op.what == Do::define](Key key) { store(a, key, c, defines); });
  case Do::member: return with_key([=, this](Key key) { x ? define_accessor(a, key, c, x == 2) : store(a, key, c, true); });
  case Do::remove: return with_key([=, this](Key key) { each(a.only(TRACKED), [=, this](Value o) { remove(o, key); }); });
  case Do::spread: return copy(a, b, x ? COPIED : SOME_KEY, true);
  case Do::push: return store(a, SOME_ELEMENT, b, true);
  case Do::instance_of: return invoke(HAS_INSTANCE, implied(b, { a }, NOWHERE));
  case Do::await: return await(a, to);
  case Do::await_step: return add_bits(to, HOLE), get(a, VALUE, to);
  case Do::yield: return flow(a, inside(generator_of(in), x));
  case Do::next:
    add_bits(to, x ? 0 : HOLE);
    return each(a.only(OBJECTS), [=, this](Value v) {
      if (!is_bits(v) && kind_of(v) == OPAQUE && object(v).prototype.node == NUL) flow(inside(v), to), add_bits(to, x ? UNDEFINED : 0);
      else get_of(v, x ?: ALL_ELEMENTS, to);
    });
  case Do::call: case Do::invoke: case Do::construct: {
    Call& made = calls[calls.add({ .self = b, .count = op.count - 2 - !!(op.flags & IS_COUNTED), .result = to, .depth = in.depth, .heat = op.heat, .may_be_shorter = !!(op.flags & IS_COUNTED) })];
    if (op.flags & SPREADS) spread_into(made, c);
    else for (u32 n = (made.first = sources.take(made.count), made.operands = given.data() + 2, 0); n < made.count; n++) args_of(made)[n] = at(n + 2);
    if (op.what != Do::construct) return op.what == Do::invoke && (!names[x].is_hidden || is_private(x)) ? invoke(x, made) : call_each(a, made);
    made.self = UNDEFINED, made.target = b;
    if (op.flags & HAS_TARGET) return call_each(a, made);
    return each(a.only(FUNCTIONS), [this, &made](Value f) { Call& own = with_self(made, UNDEFINED); own.target = just(f), call(f, own); });
  }
  }
}
// By site.
Pool<B> is_passed { room_for(1 << 30) };
void run_all(Instance& in, u32 from, u32 to) {
  const Body& body = bodies[in.body];
  for (u32 n = from; n < to; n++) {
    const Op& op = body.ops[n];
    if (site = in.first_site + n, why = 0; op.what != Do::gate) run(in, body, op);
    else if (Source tested = source(in, body.operands_of(op)[0]); !(is_passed[site] = has_any(tested)))
      once(tested, [=, this, &in, end = op.x] { is_passed[in.first_site + n] = true, opened.push_back({ &in, n + 1, end }); }), n = op.x - 1;
  }
}
struct Stretch { Instance* in; u32 from, to; };
List<Stretch> opened;
// Each step reads what the one before has fetched.
void prefetch(Stretch next, u32 step) {
  const Body& body = bodies[next.in->body];
  auto fetch = [](const void* from, u32 size) { for (u32 n = 0; n < size; n += 64) __builtin_prefetch((const char*)from + n); };
  if (!step) return fetch(&body, 128), fetch(&object(next.in->closure), 1);
  auto ops = body.ops.subspan(next.from, std::min<u32>({ next.to, (u32)body.ops.size(), next.from + 24 }) - next.from);
  if (step == 1 || ops.empty()) return fetch(ops.data(), ops.size_bytes() + 63);
  auto all = body.operands.subspan(ops[0].first, std::min(ops.back().first + ops.back().count - ops[0].first, 64u));
  if (step == 2) return fetch(all.data(), all.size_bytes() + 63), fetch(&sources[object(next.in->closure).first], 1);
  const char* bases[8] = { 0, (char*)&nodes[next.in->base], 0, (char*)names.items, 0, (char*)bodies.data(), (char*)names.items, (char*)names.items };
  static constexpr u32 SIZES[8] = { 0, sizeof(Node), 0, sizeof(Name), 0, sizeof(Body), sizeof(Name), sizeof(Name) / 2 };
  for (Operand a : all) fetch((bases[a.place] ?: (char*)bases) + a.n * SIZES[a.place], 1);
  for (const Op& op : ops) fetch(&nodes[next.in->base + op.to], 1), fetch(&bodies[op.what == Do::closure ? op.x : 0], 1);
}
void solve(void) {
  for (u32 n = 0; n < bodies.size(); n++) if (bodies[n].flags & IS_ROOT) call_each(static_function(n), implied(ANY, {}, OUTSIDE));
  std::atomic<B> is_done = false;
  std::thread preparer([&] { for (u64 ready[7] {}; !is_done; usleep(1000)) [n = 0, &ready](auto&... all) mutable { (all.prepare(ready[n++]), ...); }(nodes, items, uses, objects, fields, calls, sources); });
  for (List<u32> batch; started < instances.size || changed.size() || escaping.size() || opened.size(); batch.clear()) {
    for (List<Stretch> all = std::exchange(opened, {}); Stretch& next : all) {
      for (u32 step = 0; step < 4; step++) prefetch(*std::min(&next + (8 >> step), &all.back()), step);
      run_all(*next.in, next.from, next.to);
    }
    // A few at a time, so that their nodes are still in the cache when their values come.
    for (u32 end = changed.size() > 100 ? 0 : started + 256; started < std::min(end, instances.size); started++) {
      for (u32 step = 0; step < 4; step++) prefetch({ &instances[std::min(started + (8 >> step), instances.size - 1)], 0, ~0u }, step);
      run_all(instances[started], 0, bodies[instances[started].body].ops.size());
    }
    for (u32 n = 0; n < escaping.size(); n++) {
      auto ahead = [&](u32 distance) -> Object& { return object(escaping[std::min<u32>(n + distance, escaping.size() - 1)]); };
      for (void* at : std::initializer_list<void*> { &ahead(8), &ahead(8).first_fields[7], &instances[ahead(4).instance], bodies.data() + ahead(4).body - 1, &nodes[instances[ahead(2).instance].base] }) __builtin_prefetch(at);
      for (auto [key, f] : ahead(4).first_fields) __builtin_prefetch(&fields[f]);
      for (auto [key, f] : ahead(2).first_fields) __builtin_prefetch(&nodes[fields[f].own]);
      finish_escape(escaping[n]);
    }
    escaping.clear(), batch.swap(changed);
    for (u32 n = 0, last = batch.size() - 1; n < batch.size(); n++) {
      auto ahead = [&](u32 distance) -> Node& { return nodes[batch[std::min(n + distance, last)]]; };
      Use &first = (Use&)uses[ahead(4).uses], &second = (Use&)uses[((Use&)uses[ahead(2).uses]).next];
      for (void* at : std::initializer_list<void*> { &ahead(16), &uses[ahead(8).uses], &nodes[first.to], &uses[first.next], &nodes[second.to], &uses[second.next] }) __builtin_prefetch(at);
      tell_uses(batch[n]);
    }
  }
  is_done = true, preparer.join();
}
