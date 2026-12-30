// clang-format off
// Native code reads the records of a closed program in place, by the descriptions that its own reflection goes by.
// A record is a small object whose prototype is Object.prototype, and whose properties all are as an assignment to a name makes them.
// Nothing is remembered about its contents: each read looks at the object again, and leaves it to static code if it is no record any more.

// A key is searched for by its text.
constexpr u32 MAX_RECORD = 32;

// Visits the keys in their order, with their values. False if it is no record, which may only turn out late, or if a visit returns false.
INLINE B each_in_record(P o, auto visit) {
  if (program.realm || !program.descriptions || TAG(o) >= program.tags) return false;
  const Description& d = DESCRIPTIONS[TAG(o)];
  if (d.is_record != IS_LITERAL || has_attributes(o)) return false;
  Table* table = table_or_tray(o);
  if (UNTYPED(u32, R_P(d.listed)) + (table ? keys_of(table)->length : 0) > MAX_RECORD) return false;
  auto take = [&](Key key, V x) {
    P name = R_P(key);
    return !(key & 1) && key != GIVEN_PROTOTYPE && TAG(name) == STRING_TAG && LEN(name) && !is_rope(name) && !isASCIIDigit(str_code(name, 0)) && x != HOLE && visit(name, x);
  };
  EACH_MEMBER(m, o) if (!take(m->key, member_get(o, m))) return false;
  EACH_ENTRY(e, keys_of(table)) if (!take(e->key, entry_value(table, e))) return false;
  return true;
}

// Copies, for what only converts its argument. See `newFromCopies` in host.js.

// Whether its values are primitives. With options, "headers" may be such a record too. It stops at a rope.
static B is_flat_record(P o, B are_options, P& rope) {
  return each_in_record(o, [&](P key, V x) {
    if (is_string(x)) return !is_rope(x) || (rope = V_P(x), false);
    return !V_is_ref(x) || (are_options && view_of(key) == "headers"_s && is_flat_record(V_P(x), false, rope));
  });
}
static B host_can_copy(P o, u64 are_options) {
  // That would make a list of any headers. No option is taken from there.
  if (!is_connected() || BRIDGE.realm->objectPrototype()->structure()->getConcurrently(JSC::Identifiers::iteratorSymbol().impl()) != JSC::invalidOffset) return false;
  for (P rope = nullptr; !is_flat_record(o, are_options, rope); flatten_first(std::exchange(rope, nullptr))) if (!rope) return false;
  return true;
}
// No code may have run since "host_can_copy".
static void host_copy(P o) {
  host_number((f64)Tag::Bare);
  RELEASE_ASSERT(each_in_record(o, [](P key, V x) {
    host_bytes(key);
    if (V_is_number(x)) host_number((f64)Tag::Number), host_number(V_f64(x));
    else if (is_string(x)) host_number((f64)Tag::String), host_bytes(V_P(x));
    else V_is_ref(x) ? host_copy(V_P(x)) : host_number((i32)x);
    return true;
  }));
  host_number(0);
}

// Wrappers. These methods answer as the traps in engine.js would, and leave to those whatever is no primitive.

// Each such wrapper gets its entry when it is made, so that of an earlier one at the same address is gone by then.
INLINE auto& sent_record(JSObject* wrapper) { return BRIDGE.sent_records[(u64)wrapper / sizeof(JSC::ProxyObject) % std::size(BRIDGE.sent_records)]; }
static void note_record(JSObject* wrapper, P o) { sent_record(wrapper) = { wrapper, o, (u64)collections }; }
// Or null. A collection may move the object.
INLINE P record_behind(JSObject* wrapper) {
  auto& sent = sent_record(wrapper);
  B is_known = sent.wrapper == wrapper && sent.collections == (u64)collections && !is_collecting;
  return is_known && !BRIDGE.is_answering && !uncheckedDowncast<JSC::ProxyObject>(wrapper)->isRevoked() ? sent.object : nullptr;
}
INLINE const JSC::MethodTable& proxy_methods(void) { return JSC::ProxyObject::info()->methodTable; }
// Under stress, static code is asked all the same.
RARE void verify_read(JSObject* wrapper, JSC::PropertyName name, JSValue found) {
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(wrapper->vm());
  JSC::PropertySlot slot(wrapper, JSC::PropertySlot::InternalMethodType::GetOwnProperty);
  B has_it = proxy_methods().getOwnPropertySlot(wrapper, BRIDGE.realm, name, slot);
  if (scope.exception()) return (void)scope.clearExceptionExceptTermination();
  if (has_it != !!found || (has_it && (slot.attributes() || !JSC::sameValue(BRIDGE.realm, slot.getValue(BRIDGE.realm, name), found)))) die("a record has been misread");
}
RARE void verify_keys(JSObject* wrapper, std::span<const JSC::Identifier> found) {
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(wrapper->vm());
  JSC::PropertyNameArrayBuilder names(wrapper->vm(), JSC::PropertyNameMode::StringsAndSymbols, JSC::PrivateSymbolMode::Exclude);
  proxy_methods().getOwnPropertyNames(wrapper, BRIDGE.realm, names, JSC::DontEnumPropertiesMode::Include);
  if (scope.exception()) return (void)scope.clearExceptionExceptTermination();
  if (!std::equal(names.begin(), names.end(), found.begin(), found.end())) die("a record has been misread");
}
// False if it takes a request. The value is empty if the record lacks the key.
static B read_record(JSObject* wrapper, JSC::PropertyName name, JSValue& value) {
  {
    InHeap in_heap;
    P o = record_behind(wrapper);
    V found = HOLE;
    auto* text = name.uid();
    if (!o || name.isPrivateName() || !each_in_record(o, [&](P key, V x) {
      if (LEN(key) == text->length() && !text->isSymbol() && view_of(key) == StringView(*text)) found = x;
      return true;
    })) return false;
    if (found != HOLE && V_is_ref(found) && (!is_string(found) || is_rope(found) || LEN(V_P(found)) >= 1024)) return false;
    value = found == HOLE ? JSValue() : engine_primitive(found);
  }
  if (STRESSING) verify_read(wrapper, name, value);
  return true;
}
static bool find_in_record(JSObject* wrapper, JSC::JSGlobalObject* caller, JSC::PropertyName name, JSC::PropertySlot& slot) {
  using Type = JSC::PropertySlot::InternalMethodType;
  // Unless it is asked for a descriptor, a proxy also answers for its prototypes.
  auto may_inherit = [&] { return BRIDGE.realm->objectPrototype()->getDirect(wrapper->vm(), name) || JSC::parseIndex(name) || name == JSC::Identifiers::stackAtom(); };
  JSValue value;
  if (slot.isVMInquiry() || !read_record(wrapper, name, value) || (!value && slot.internalMethodType() != Type::GetOwnProperty && may_inherit()))
    return proxy_methods().getOwnPropertySlot(wrapper, caller, name, slot);
  slot.disableCaching(), slot.setIsTaintedByOpaqueObject();
  if (!value && slot.internalMethodType() != Type::Get) return false;
  return slot.setValue(wrapper, 0, value ?: JSC::jsUndefined()), true;
}
static void list_record(JSObject* wrapper, JSC::JSGlobalObject* caller, JSC::PropertyNameArrayBuilder& names, JSC::DontEnumPropertiesMode mode) {
  WTF::Vector<JSC::Identifier, 8> keys;
  B is_listed = [&] {
    InHeap in_heap;
    P o = record_behind(wrapper);
    return o && each_in_record(o, [&](P key, V) {
      return keys.append((u64)key < HEAP ? JSC::Identifier::fromUid(wrapper->vm(), atom_of(constant(key).string.get()).uid()) : JSC::Identifier::fromString(wrapper->vm(), text_of(key))), true;
    });
  }();
  if (!is_listed) return proxy_methods().getOwnPropertyNames(wrapper, caller, names, mode);
  if (STRESSING) verify_keys(wrapper, keys.span());
  for (auto& key : keys) names.add(key);
}
static JSValue prototype_of_record(JSObject* wrapper, JSC::JSGlobalObject* caller) {
  P o = record_behind(wrapper);
  return o && each_in_record(o, [](P, V) { return true; }) ? BRIDGE.realm->objectPrototype() : proxy_methods().getPrototype(wrapper, caller);
}
RARE JSC::Structure* new_record_structure(JSC::Structure* usual) {
  auto* info = new JSC::ClassInfo(*JSC::ProxyObject::info());
  info->parentClass = JSC::ProxyObject::info();
  info->methodTable.getOwnPropertySlot = find_in_record, info->methodTable.getOwnPropertyNames = list_record, info->methodTable.getPrototype = prototype_of_record;
  BRIDGE.record_structure = JSC::Structure::create(usual->vm(), BRIDGE.realm, usual->storedPrototype(), usual->typeInfo(), info, usual->indexingModeIncludingHistory());
  return JSC::gcProtect(BRIDGE.record_structure), BRIDGE.record_structure;
}
static B host_is_record(P o) { return each_in_record(o, [](P, V) { return true; }); }
static void host_record(P o) { send_item(0, o); }
