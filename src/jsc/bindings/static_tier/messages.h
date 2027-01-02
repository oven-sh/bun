// clang-format off
// What is posted to another thread, or serialized, crosses in one piece. runtime/open/messages.js is the other side. Only for parts.
// Static code lists the values, and the engine builds plain objects from that plan. It is given up at whatever might run code or fail.

namespace Messages {

// As in messages.js.
enum Step : u32 { Leaf, Again, Shaped, Record, List, Numbers, Map, Set, Date };
constexpr u32 STEP_BITS = 5, MAX_DEPTH = 48, MAX_KNOWN_NAMES = 1024, MIN_SHARED_TEXT = 64;

// Of cells of either heap, which tend to be next to each other.
struct Addresses {
  HashMap<u64, u64> others;
  u64 place { 0 }, bits { 0 };
  B add(u64 address) {
    if (u64 next = address / 512 + 1; next != place) {
      if (place) others.set(place, bits);
      bits = others.get(place = next);
    }
    u64 bit = 1ul << address / 8 % 64;
    return !(std::exchange(bits, bits | bit) & bit);
  }
};

struct Known {
  // By shape. All their members are inline, in order.
  HashMap<u32, JSC::Strong<JSC::Structure>> structures;
  // Whether anything repeats, then the values, depth first. An object is followed by its Step and a count.
  P plan { nullptr };
};
INLINE Known& known(void) {
  static NeverDestroyed<Known> all;
  return all;
}


// On the program's stack. Nothing here runs the program's code.
struct Planner {
  P plan;
  V parts_of;
  Addresses seen {};

  void add(V x) {
    if (UNLIKELY(LEN(plan) == EXTRA(plan) >> 2)) array_reserve(plan, 2 * LEN(plan), 8);
    ELEMENT(plan, LEN(plan)++) = x;
  }
  void step(Step kind, u64 count = 0) { add(i64_V(kind | count << STEP_BITS)); }
  B items(Step kind, V list, u32 from, u32 depth) {
    step(kind, LEN(list) - from);
    for (u32 n = from; n < LEN(list); n++) if (!value(ELEMENT(list, n), depth)) return false;
    return true;
  }
  B object(V o, u32 depth) {
    if (!seen.add(o)) return ELEMENT(plan, 0) = boolean(true), step(Again), true;
    if (depth++ > MAX_DEPTH || is_stack_low()) return false;
    if (is_plain_list(o)) return LEN(o) > 8 && std::all_of((Stored*)DATA(o), (Stored*)DATA(o) + LEN(o), [](V x) { return V_is_number(x); }) ? (step(Numbers), true) : items(List, o, 0, depth);
    Shape* s = is_record(o) && !is_packed(V_P(o)) ? record_shape(o) : nullptr;
    if (s && !is_declared(V_P(o)) && s->count <= JSC::JSFinalObject::maxInlineCapacity) {
      step(Shaped, P_R((P)s));
      for (u32 n = 0; n < s->count; n++) if (PROPERTIES(s)[n].flags & LAZY || !value(SLOT(BODY(o), n), depth)) return false;
      return true;
    }
    V parts = call<1>(parts_of, 0, o);
    return !*throwing && parts && items((Step)V_i64(ELEMENT(parts, 0)), parts, 1, depth);
  }
  ALWAYS_INLINE B value(V x, u32 depth) { return x != HOLE && LEN(plan) < MAX_LENGTH / 16 && (add(x), !V_is_ref(x) || (is_string(x) ? flatten_in_turn(V_P(x)), true : object(x, depth))); }
};

// Then on the engine's.
struct Departure {
  JSObject* leaves;
  P plan { known().plan };
  JSC::JSGlobalObject* realm { BRIDGE.realm };
  JSC::VM& vm { realm->vm() };
  u32 at { 1 }, used_leaves { 0 };
  B repeats { ELEMENT(plan, 0) == boolean(true) };
  // Each is on the stack, or in something that is.
  HashMap<V, JSValue> copies {};
  HashMap<V, String> texts {};

  template<typename T> T note(V x, T copy) {
    if (!copy) die("out of memory: a message");
    return UNLIKELY(repeats) && copies.add(x, copy), copy;
  }
  JSValue shaped(V x, Shape* s) {
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto& structures = known().structures;
    auto found = structures.find(word_for(P_R((P)s)));
    B is_known = found != structures.end(), is_in_order = true;
    JSObject* o = note(x, is_known ? JSC::constructEmptyObject(vm, found->value.get()) : JSC::constructEmptyObject(realm, realm->objectPrototype(), s->count ?: 1));
    for (u32 n = 0; n < s->count; n++) {
      JSValue member = value();
      RETURN_IF_EXCEPTION(scope, {});
      if (is_known) {
        o->putDirectOffset(vm, n, member);
        continue;
      }
      auto name = JSC::Identifier::fromString(vm, text_of(R_P(PROPERTIES(s)[n].key)));
      o->putDirect(vm, name, member), is_in_order &= o->getDirectOffset(vm, name) == (i32)n;
    }
    if (is_known || !is_in_order || o->structure()->isDictionary() || o->structure()->outOfLineCapacity()) return o;
    if (structures.size() > MAX_KNOWN_NAMES / 4) structures.clear();
    return structures.set(word_for(P_R((P)s)), JSC::Strong<JSC::Structure>(vm, o->structure())), o;
  }
  JSValue list(V x, u32 count, B are_numbers) {
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto number = [&](u32 n) { return V_is_number(ELEMENT(x, n)) ? JSC::jsNumber(JSC::purifyNaN(V_f64(ELEMENT(x, n)))) : JSC::jsUndefined(); };
    auto* o = note(x, JSC::JSArray::tryCreate(vm, realm->arrayStructureForIndexingTypeDuringAllocation(are_numbers ? JSC::ArrayWithInt32 : JSC::ArrayWithContiguous), count));
    for (u32 n = 0; n < count; n++) {
      JSValue item = are_numbers ? number(n) : value();
      RETURN_IF_EXCEPTION(scope, {});
      o->putDirectIndex(realm, n, item);
      RETURN_IF_EXCEPTION(scope, {});
    }
    return o;
  }
  NEVER_INLINE JSValue other(V x, u32 kind, u64 count) {
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (kind == Again) return copies.get(x);
    if (kind == Leaf) return note(x, leaves->getIndexQuickly(used_leaves++));
    if (kind == Date) return note(x, JSC::DateInstance::create(vm, realm->dateStructure(), V_f64(ELEMENT(plan, at++))));
    JSObject* o = note(x, kind == Map ? (JSObject*)JSC::JSMap::create(vm, realm->mapStructure()) : kind == Set ? (JSObject*)JSC::JSSet::create(vm, realm->setStructure()) : JSC::constructEmptyObject(realm));
    for (u64 n = 0; n < count; n += kind == Set ? 1 : 2) {
      JSValue key = value();
      RETURN_IF_EXCEPTION(scope, {});
      JSValue member = kind == Set ? key : value();
      RETURN_IF_EXCEPTION(scope, {});
      if (kind == Map) uncheckedDowncast<JSC::JSMap>(o)->set(realm, key, member);
      else if (kind == Set) uncheckedDowncast<JSC::JSSet>(o)->add(realm, key);
      else if (auto name = key.toPropertyKey(realm); !scope.exception()) o->putDirectMayBeIndex(realm, name, member);
      RETURN_IF_EXCEPTION(scope, {});
    }
    return o;
  }
  // However often it is mentioned, its characters are copied and serialized once. The engine is not told of those that it only shares: see `await_reply`.
  NEVER_INLINE JSValue long_text(V x) {
    return JSC::jsOwnedString(vm, texts.ensure(x, [&] { return flatten(x), String(Message::string(V_P(x))->tryGetValue().data.get()); }).iterator->value.impl());
  }
  ALWAYS_INLINE JSValue value(void) {
    V x = ELEMENT(plan, at++);
    if (is_string(x) && UNLIKELY(LEN(x) >= MIN_SHARED_TEXT)) return long_text(x);
    if (JSValue primitive = engine_primitive(x)) return primitive;
    u64 header = V_i64(ELEMENT(plan, at++)), kind = header % (1 << STEP_BITS), count = header >> STEP_BITS;
    return kind == Shaped ? shaped(x, (Shape*)R_P(count)) : kind == List ? list(x, count, false) : kind == Numbers ? list(x, LEN(x), true) : other(x, kind, count);
  }
};

}

// Whether that function of the engine does nothing with its first argument but to serialize it.
static B host_serializes(u64 id) { return !BRIDGE.runs_code && BRIDGE.hosts[id] && uncheckedDowncast<JSC::JSWeakSet>(PART(Serializers))->has(BRIDGE.hosts[id].get()); }
// Whether no other value is serialized with it.
static B host_is_leaf(u64 id) {
  JSObject* o = BRIDGE.hosts[id].get();
  return o && (o->inherits<JSC::JSArrayBufferView>() || o->inherits<JSC::JSArrayBuffer>() || o->type() > JSC::LastJSCObjectType);
}
// Undefined if to serialize it might run code, or fail.
static V dyn_plan_copy(V x, P parts_of) {
  if (!HAS_PARTS) return 0;
  Messages::Planner planner { empty_array(16), P_V(parts_of) };
  return planner.add(boolean(false)), planner.value(x, 0) ? P_V(planner.plan) : 0;
}
// Replaces the plan that `follow_plan` takes, and returns the former one. The caller keeps them alive, which the second argument is for.
static V dyn_offer_plan(V plan, V) { return P_V(std::exchange(Messages::known().plan, V_P(plan))); }
static JSValue follow_plan(JSObject* leaves) { return Messages::Departure { leaves }.value(); }
