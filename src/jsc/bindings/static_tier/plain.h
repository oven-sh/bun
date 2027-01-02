// clang-format off
// The engine writes the JSON of its own plain data, which static code would otherwise ask for member by member. See `writeJSON` in prelude.js.
// Data is plain if to write it runs no JavaScript and cannot fail, and if each object in it would cross as a handle.

namespace Plain {

// All of a longer text would be in both heaps. A value counts as so many characters, besides those of its key and its string.
constexpr i64 PORTION = 1 << 18, VALUE_TEXT = 8, DATE_TEXT = 24;
constexpr u32 MAX_DEPTH = 128;

// The way to where the last search has failed, backwards. Static code is about to go there, and would have all of it searched again at each step.
// These are only compared, and may have died since.
INLINE WTF::Vector<JSObject*>& failures(void) {
  static NeverDestroyed<WTF::Vector<JSObject*>> all;
  return all;
}

struct Search {
  JSC::VM& vm { BRIDGE.realm->vm() };
  // What a line is indented by at the start, and with each level.
  u64 indent, gap;
  // As in `writeJSON`. To meet it again is an error, even if a getter has broken the cycle since.
  JSValue ancestor;
  i64 room { STRESSING ? 256 : PORTION };
  JSObject* plain_prototypes[2] {};
  WTF::Vector<JSObject*> path {};

  // Their methods run no code.
  static B is_ordinary(JSObject* o) {
    if (o->type() == JSC::FinalObjectType || o->type() == JSC::ArrayType || as_compiled(o)) return true;
    return o->classInfo() == JSC::ObjectPrototype::info() || o->classInfo() == JSC::ArrayPrototype::info();
  }
  static B lacks_own_method(JSObject* o) {
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(o->vm());
    JSC::PropertySlot slot(o, JSC::PropertySlot::InternalMethodType::VMInquiry, &o->vm());
    B lacks_it = is_ordinary(o) && !o->methodTable()->getOwnPropertySlot(o, BRIDGE.realm, JSC::Identifiers::toJSONAtom(), slot) && !slot.isTaintedByOpaqueObject();
    return !scope.exception() && lacks_it;
  }
  B inherits_no_method(JSObject* prototype, B is_list) {
    if (prototype == plain_prototypes[is_list]) return true;
    for (JSObject* o = prototype; o; o = o->getPrototypeDirect().getObject()) if (!lacks_own_method(o)) return false;
    return plain_prototypes[is_list] = prototype, true;
  }
  NEVER_INLINE static JSValue rare_element(JSObject* list, u32 n) {
    JSC::PropertySlot slot(list, JSC::PropertySlot::InternalMethodType::VMInquiry, &list->vm());
    return JSObject::getOwnPropertySlotByIndex(list, BRIDGE.realm, n, slot) && slot.isValue() ? slot.getValue(BRIDGE.realm, n) : JSValue();
  }
  // Empty for a hole or an accessor.
  ALWAYS_INLINE static JSValue element(JSObject* list, u32 n) { return list->tryGetIndexQuickly(n) ?: rare_element(list, n); }
  B elements(JSObject* list, u32 depth) {
    for (u32 n = 0, end = list->getArrayLength(); n < end; n++) if (!value(element(list, n), depth)) return false;
    return true;
  }
  NEVER_INLINE B members_slowly(JSObject* o, u32 depth) {
    if (JSC::hasIndexedProperties(o->indexingType()) && (i64)count_of_elements(o) * VALUE_TEXT > room) return false;
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSC::PropertyNameArrayBuilder names(vm, JSC::PropertyNameMode::Strings, JSC::PrivateSymbolMode::Exclude);
    o->methodTable()->getOwnPropertyNames(o, BRIDGE.realm, names, JSC::DontEnumPropertiesMode::Exclude);
    B is_plain = !scope.exception() && std::ranges::all_of(names, [&](auto& name) {
      JSC::PropertySlot slot(o, JSC::PropertySlot::InternalMethodType::GetOwnProperty);
      B has_it = o->methodTable()->getOwnPropertySlot(o, BRIDGE.realm, name, slot);
      return !scope.exception() && has_it && slot.isValue() && member(*name.impl(), slot.getValue(BRIDGE.realm, name), depth);
    });
    return scope.clearExceptionExceptTermination(), is_plain;
  }
  ALWAYS_INLINE B member(const StringImpl& key, JSValue x, u32 depth) { return key.isSymbol() || (room -= key.length(), value(x, depth)); }
  // Their names are from the source of Bun's modules, and short.
  B fields(JSC::AOT::Object* o, u32 depth) {
    return std::ranges::all_of(o->layout().fields(), [&](auto& field) {
      JSValue x = field.isPrivate() || o->attributesOf(field) & JSC::PropertyAttribute::DontEnum ? JSValue() : o->readInline(field) ?: o->read(field);
      return !x || value(x, depth);
    });
  }
  B members(JSObject* o, u32 depth) {
    if (auto* compiled = as_compiled(o); compiled && !compiled->hasExtraProperties()) return fields(compiled, depth);
    if (o->type() != JSC::FinalObjectType || JSC::hasIndexedProperties(o->indexingType()) || o->structure()->typeInfo().overridesGetOwnPropertySlot()) return members_slowly(o, depth);
    B is_plain = true;
    o->structure()->forEachProperty(vm, [&](auto& entry) { return is_plain = entry.attributes() & JSC::PropertyAttribute::DontEnum || member(*entry.key(), o->getDirect(entry.offset()), depth); });
    return is_plain;
  }
  // Its toJSON calls the other three.
  B date(JSObject* o) {
    if (o->structure() != BRIDGE.realm->dateStructure() || !crosses_as_handle(o)) return false;
    u32 n = 0;
    for (auto* key : { &JSC::Identifiers::toJSONAtom(), &JSC::Identifiers::toISOStringAtom(), &JSC::Identifiers::valueOfAtom(), &JSC::Identifiers::toPrimitiveSymbol() })
      if (JSC::asObject(o->getPrototypeDirect())->getDirect(vm, *key) != PART(DateMethods)->getIndexQuickly(n++)) return false;
    return room -= DATE_TEXT, true;
  }
  B object(JSObject* o, u32 depth) {
    if (o->type() == JSC::JSDateType) return date(o);
    B is_list = JSC::isJSArray(o);
    B is_plain = depth < MAX_DEPTH && (!depth || ancestor != o) && vm.isSafeToRecurseSoft() && (is_list || o->type() == JSC::FinalObjectType || as_compiled(o))
      && lacks_own_method(o) && inherits_no_method(o->getPrototypeDirect().getObject(), is_list) && crosses_as_handle(o)
      && (is_list ? o->getArrayLength() * VALUE_TEXT <= room && elements(o, depth + 1) : members(o, depth + 1));
    return is_plain || (path.append(o), false);
  }
  // Only the program knows the toJSON of a BigInt. An accessor is a cell of yet another type.
  ALWAYS_INLINE B value(JSValue x, u32 depth) {
    if (!x || (room -= VALUE_TEXT + indent + depth * gap + (x.isString() ? JSC::asString(x)->length() : 0)) < 0) return false;
    return !x.isCell() ? !x.isBigInt() : x.isObject() ? object(JSC::asObject(x), depth) : x.isString() || x.isSymbol();
  }
  B start(JSValue x, u32 depth) {
    if (failures().size() && x == failures().last()) return false;
    return value(x, depth) || (failures() = std::exchange(path, {}), false);
  }
};

// The engine only has a fast path for the arrays of the realm that it is asked in.
static JSC::JSGlobalObject* realm_of(JSObject* o) { return o->structure()->realm() ?: BRIDGE.realm; }
static JSValue indented(const String& text, const String& indent) {
  return JSC::jsString(BRIDGE.realm->vm(), indent.length() > 1 ? makeStringByReplacingAll(text, '\n', indent).impl() : text.impl());
}

}

// Undefined unless it is plain. The indent is empty, or begins with the only line break of the two.
static JSValue text_of_data(JSObject* o, JSValue ancestor, JSValue gap, const String& indent) {
  using namespace Plain;
  // Only a toJSON can have returned it, and that of its result is not called.
  if (o->type() == JSC::JSDateType) return JSC::jsUndefined();
  auto scope = DECLARE_THROW_SCOPE(o->vm());
  if (!Search { .indent = indent.length(), .gap = JSC::asString(gap)->length(), .ancestor = ancestor }.start(o, 0)) return failures().size() ? failures().removeLast() : void(), JSC::jsUndefined();
  String text = JSC::JSONStringify(realm_of(o), o, indent.length() ? gap : JSC::jsUndefined());
  RETURN_IF_EXCEPTION(scope, {});
  return indented(text, indent);
}
// The same for as many elements of that range as are plain, with the commas between them. `host_end_of_elements` tells how far that is.
NO_ROOT u32 end_of_elements;
static i64 host_end_of_elements(void) { return end_of_elements; }
static JSValue text_of_elements(JSObject* list, JSValue ancestor, JSValue gap, const String& indent, u32 from, u32 to) {
  using namespace Plain;
  auto scope = DECLARE_THROW_SCOPE(list->vm());
  Search search { .indent = indent.length(), .gap = JSC::asString(gap)->length(), .ancestor = ancestor };
  if (!JSC::isJSArray(list) || !search.inherits_no_method(realm_of(list)->arrayPrototype(), true)) return JSC::jsUndefined();
  JSC::MarkedArgumentBuffer items;
  for (JSValue x; from + items.size() < to && search.start(x = Search::element(list, from + items.size()), 1);) items.appendWithCrashOnOverflow(x);
  if (items.isEmpty()) return JSC::jsUndefined();
  JSObject* portion = JSC::constructArray(realm_of(list), (JSC::ArrayAllocationProfile*)nullptr, items);
  RETURN_IF_EXCEPTION(scope, {});
  String text = JSC::JSONStringify(realm_of(list), portion, indent.length() ? gap : JSC::jsUndefined());
  RETURN_IF_EXCEPTION(scope, {});
  return end_of_elements = from + items.size(), indented(text.substringSharingImpl(1, text.length() - 2 - !!indent.length()), indent);
}
