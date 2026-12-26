// clang-format off
// The engine reads the plain data behind a wrapper in place, where that gives what `serveKey` of open/host.js would answer. Only for parts.

// As in protocol.js.
enum { FLAGS_OP = 15, GET_OP = 16, LOOKUP_OP = 27, OWN_OP = 58 };
// For these, `catchUpFor` of open/host.js asks for the changed URLs if it needs them.
static B is_about_key(i32 op) { return op == FLAGS_OP || op == GET_OP || op == LOOKUP_OP || op == OWN_OP; }

// Takes `exposed` and `exposedIds` of host.js.
static void dyn_show_tables(P objects, P ids) {
  if (HAS_PARTS && P_V(objects) < HEAP && P_V(ids) < HEAP && begins_like(P_V(objects), shapes.tables[MAP_TABLE]) && begins_like(P_V(ids), shapes.tables[MAP_TABLE])) BRIDGE.exposed = P_V(objects), BRIDGE.exposed_ids = P_V(ids);
}

// Empty unless it is a primitive, or has a wrapper that `sendObject` would only look up.
static JSValue known_value(V x) {
  if (!V_is_ref(x) || is_string(x)) return engine_primitive(x);
  B is_array = is_plain_list(x);
  if (!is_array && !(is_record(x) && (dyn_prototype(x) == R_P(REALM->object) || (shape_of(V_P(x))->count < 32 && !dyn_has_slots(V_P(x)))))) return {};
  V id = dyn_table(TABLE_GET, 0, BRIDGE.exposed_ids, x, 0);
  JSObject* wrapper = id ? wrapper_at(V_i64(id)) : nullptr;
  if (!wrapper || !handler_of(wrapper)) return {};
  if (is_array) downcast<StaticTierArray>(wrapper)->setKnownLength(LEN(x));
  return wrapper;
}
// Empty if it takes a request.
static JSValue peek(i32 op, u64 count, JSValue wrapper, JSValue name) {
  InHeap in_heap;
  if (op == LOOKUP_OP ? count != 3 : count != 2 || (op != FLAGS_OP && op != GET_OP && op != OWN_OP)) return {};
  JSObject* handler = wrapper.isObject() ? handler_of(JSC::asObject(wrapper)) : nullptr;
  auto* text = name.isString() ? JSC::asString(name)->tryGetValueImpl() : nullptr;
  if (!handler || (text ? !text->length() : !name.isUInt32())) return {};
  V o = dyn_table(TABLE_GET, 0, BRIDGE.exposed, f64_V(handler->getDirect(0).asNumber()), 0);
  B is_array = is_plain_list(o);
  if (!text || isASCIIDigit(text->at(0))) {
    auto n = text ? JSC::parseIndex(const_cast<StringImpl&>(*text)) : name.asUInt32();
    if (!is_array || !n || *n >= LEN(o) || ELEMENT(o, *n) == HOLE) return {};
    return op == FLAGS_OP ? JSC::jsNumber(0) : known_value(ELEMENT(o, *n));
  }
  if (!is_array && (!is_record(o) || is_packed(V_P(o)) || is_declared(V_P(o)))) return {};
  Key key = BRIDGE.atoms.get(text);
  if (!key || own_key(key) != key || equal(text, "stack"_s) || equal(text, "lastIndex"_s)) return {};
  if (is_array && key == REALM->length_key) return op == FLAGS_OP ? JSValue() : JSC::jsNumber(LEN(o));
  Body* b = body_of(V_P(o));
  i64 n = shape_find(SHAPE(b), key);
  if (n < 0 && (op == GET_OP || op == LOOKUP_OP || own_flags(V_P(o), key) >= 0)) return {};
  if (n < 0) return op == FLAGS_OP ? JSC::jsNumber(-1) : (PART(Inherited)->putDirectIndex(BRIDGE.realm, 0, JSC::jsNull()), PART(Inherited));
  u32 flags = PROPERTIES(SHAPE(b))[n].flags;
  if (flags >= ACCESSOR || SLOT(b, n) == HOLE) return {};
  // It may be an export of a namespace, which does not inherit from Object.prototype.
  if (op == FLAGS_OP && flags == (READ_ONLY | PERMANENT) && b->proto != REALM->object && (!b->proto || !body_of(R_P(b->proto))->proto)) return {};
  return op == FLAGS_OP ? JSC::jsNumber(flags) : known_value(SLOT(b, n));
}
// In place of the trap "get", or of a request for the flags. Undefined stands for the "length" of an array.
static JSValue peek_member(JSObject* wrapper, JSValue name, B wants_flags) {
  InHeap in_heap;
  if (!BRIDGE.exposed || BRIDGE.is_answering) return {};
  if (!name.isUndefined()) return peek(wants_flags ? FLAGS_OP : GET_OP, 2, wrapper, name);
  JSObject* handler = handler_of(wrapper);
  V o = handler ? dyn_table(TABLE_GET, 0, BRIDGE.exposed, f64_V(handler->getDirect(0).asNumber()), 0) : 0;
  if (!is_plain_list(o)) return {};
  return downcast<StaticTierArray>(wrapper)->setKnownLength(LEN(o)), JSC::jsNumber(LEN(o));
}
