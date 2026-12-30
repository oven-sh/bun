// clang-format off
// Both tiers have their own version of a built-in. This finds what text or a module has changed in the engine's, before static code goes on.
//
// The engine reports no stores. Its watchpoints tell of most changes, and the few words that they do not cover are compared at each switch.

struct Changes {
  // It has no value until the engine has made that. Leftovers in the padding would pass for stale words.
  struct Member { JSC::Identifier key; JSC::Strong<JSC::Unknown> value; unsigned attributes { 0 }; B is_present { false }; u8 padding[3] {}; };
  // A dictionary gains and loses keys in place.
  struct Form {
    JSObject* object;
    JSC::Structure* structure;
    u32 hash;
    JSC::PropertyOffset last;
    B holds() const { return object->structure() == structure && structure->propertyHash() == hash && structure->maxOffset() == last; }
  };
  // One that points to storage comes before those in that storage.
  struct Word {
    const u64* at;
    u64 value;
    // The one that it is the value of, if any.
    i32 member { -1 };
    B holds() const { return *at == value; }
  };
  // Those of one of AOT's objects, which come before those of its extension.
  struct Fields {
    const u64* at;
    WTF::Vector<u64> values;
    B holds() const { return equalSpans(std::span(at, values.size()), values.span()); }
  };
  struct Checks {
    WTF::Vector<Form> forms;
    WTF::Vector<Fields> fields;
    WTF::Vector<Word> words;
    B hold() const { return std::ranges::all_of(forms, &Form::holds) && std::ranges::all_of(fields, &Fields::holds) && std::ranges::all_of(words, &Word::holds); }
    void add(const Checks& more) { forms.appendVector(more.forms), fields.appendVector(more.fields), words.appendVector(more.words); }
  };
  struct Followed {
    JSC::Strong<JSObject> object;
    // Of the global object, only those that static code may have. It asks for the others.
    WTF::Vector<Member> members;
    Checks checks;
    WTF::Vector<JSC::Strong<JSC::JSCell>> held;
    WTF::Bag<JSC::ChainedWatchpoint> watchpoints;
    JSC::Strong<JSC::Unknown> prototype {};
    B began_with_elements { false }, has_gained_elements { false }, is_extensible { true }, has_watchpoints { true };
  };
  struct Change { JSC::Strong<JSObject> object; Member was; B is_tried { false }; u32 failures { 0 }; };
  std::optional<JSC::InlineWatchpointSet> alarm { std::in_place, JSC::IsWatched };
  // Those of all the objects.
  Checks checks;
  WTF::Vector<Followed> followed;
  WTF::Deque<Change> untold;
  // That of a number whose setter cannot be replaced, and the last one that it has given.
  JSC::Strong<JSObject> getter;
  JSC::CallData call;
  double setting { 0 };
  // See count_switch.
  u64 switches { 0 }, patience { 1 << 12 };
  // See "missed" in engine.js. At which switch from now it is looked at, and whether it has ever had an entry.
  u32 switches_to_poll { 0 };
  B wants_texts { false };
  // See compare_elements.
  u8 switches_with_elements { 0 };
  B is_telling { false };
};
#define CHANGES (*BRIDGE.changes)

static JSC::WriteBarrierBase<JSC::Unknown>* declared_global(JSObject* o, const JSC::Identifier& key) {
  if (o != BRIDGE.realm) return nullptr;
  auto entry = BRIDGE.realm->symbolTable()->get(key.impl());
  return entry.isNull() ? nullptr : &BRIDGE.realm->variableAt(entry.scopeOffset());
}
// It runs no code, and leaves a lazy member as it is.
static Changes::Member present_member(JSObject* o, const JSC::Identifier& key) {
  auto& vm = o->vm();
  unsigned attributes = 0;
  auto* declared = declared_global(o, key);
  JSValue value = declared ? declared->get() : as_compiled(o) ? as_compiled(o)->getDirectFromNativeCode(vm, key, &attributes) : o->getDirect(vm, key, attributes);
  if (!value) return { key, {}, 0, o != BRIDGE.realm || (o->hasNonReifiedStaticProperties() && o->findPropertyHashEntry(key)) };
  return { key, { vm, value }, attributes, true };
}
static Changes::Member present_element(JSObject* o, const JSC::Identifier& key, u32 index) {
  JSC::PropertySlot slot(o, JSC::PropertySlot::InternalMethodType::GetOwnProperty);
  if (!JSObject::getOwnPropertySlotByIndex(o, BRIDGE.realm, index, slot)) return { key, {}, 0, true };
  return { key, { o->vm(), slot.isAccessor() ? slot.getterSetter() : slot.getValue(BRIDGE.realm, index) }, slot.attributes(), true };
}
static B has_index(const Changes::Member& member) { return !!JSC::parseIndex(member.key); }
// All that can happen to a member that AOT has locked is to gain these. It is only listed once it has one.
constexpr unsigned RESTRICTIONS = JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::DontDelete;
static B is_locked(JSObject* o, const JSC::Identifier& key) { return o->structure()->isImmutableProperty(key.impl()); }
static WTF::Vector<Changes::Member> present_members(JSObject* o) {
  JSC::PropertyNameArrayBuilder keys(o->vm(), JSC::PropertyNameMode::StringsAndSymbols, JSC::PrivateSymbolMode::Exclude);
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(o->vm());
  o->methodTable()->getOwnPropertyNames(o, BRIDGE.realm, keys, JSC::DontEnumPropertiesMode::Include);
  scope.clearExceptionExceptTermination();
  WTF::Vector<Changes::Member> members;
  for (auto& key : keys) {
    if (auto index = JSC::parseIndex(key)) members.append(present_element(o, key, *index)), scope.clearExceptionExceptTermination();
    else if (!is_locked(o, key)) members.append(present_member(o, key));
    else if (unsigned attributes = 0; o != BRIDGE.realm && !as_compiled(o) && o->getDirect(o->vm(), key, attributes) && attributes & RESTRICTIONS) members.append({ key, {}, attributes, true });
  }
  members.shrinkToFit();
  return members;
}
static void check_word(Changes::Followed& f, const void* at, i32 member = -1) { f.checks.words.append({ (const u64*)at, *(const u64*)at, member }); }
static void check_fields(Changes::Followed& f, const u64* at, u64 count) { f.checks.fields.append({ at, std::span(at, count) }); }
// The holder is the object, or has the properties that the layout of one of AOT's lacks. A store to those fires no watchpoint.
static void guard_properties(Changes::Followed& f, JSObject* holder) {
  auto& vm = holder->vm();
  auto* structure = holder->structure();
  B is_watchable = f.has_watchpoints && holder == f.object.get() && !structure->isUncacheableDictionary();
  // Most prototypes are dictionaries until the engine first caches an access to them.
  if (is_watchable && holder != BRIDGE.realm && structure->isDictionary() && !structure->hasBeenFlattenedBefore()) holder->flattenDictionaryObject(vm);
  // Listing the keys of an object may set off the alarm.
  auto watches = [&](auto* set) { return CHANGES.alarm->isStillValid() && set->isStillValid() && (set->add(f.watchpoints.add(BRIDGE.realm, *CHANGES.alarm)), true); };
  if (!is_watchable || structure->isDictionary() || !watches(&structure->transitionWatchpointSet())) {
    f.checks.forms.append({ holder, structure, structure->propertyHash(), structure->maxOffset() });
    f.held.constructAndAppend(vm, holder), f.held.constructAndAppend(vm, structure);
  }
  B checks_storage = false;
  for (auto& member : f.members) {
    if (auto* declared = declared_global(holder, member.key)) check_word(f, declared);
    auto offset = structure->get(vm, member.key);
    // Only a transition replaces an accessor.
    if (!JSC::isValidOffset(offset) || (!member.value && is_locked(holder, member.key)) || (is_watchable && member.attributes & JSC::PropertyAttribute::AccessorOrCustomAccessorOrValue)) continue;
    if (is_watchable && watches(structure->ensurePropertyReplacementWatchpointSet(vm, offset))) continue;
    if (JSC::isOutOfLineOffset(offset) && !std::exchange(checks_storage, true)) check_word(f, (P)holder + JSObject::butterflyOffset());
    check_word(f, holder->locationForOffset(offset), &member - f.members.begin());
  }
}
static void guard_followed(Changes::Followed& f) {
  f.checks = {}, f.held.clear(), f.watchpoints.clear();
  // Only the first element causes a transition. From then on, a form that never holds has all members compared.
  f.has_gained_elements |= !f.began_with_elements && JSC::hasIndexedProperties(f.object->indexingType()) && std::ranges::any_of(f.members, has_index);
  if (f.has_gained_elements) f.checks.forms.append({ f.object.get(), nullptr, 0, 0 });
  auto* compiled = as_compiled(f.object.get());
  if (!compiled) return guard_properties(f, f.object.get());
  // The collector changes the first. The one behind the layout may point to the other properties.
  check_fields(f, (u64*)compiled + 1, std::min<u64>(compiled->cellSize() / 8 - 1, (compiled->layout().size + 7) / 8));
  if (auto* extension = compiled->extension()) check_fields(f, (u64*)extension, extension->sizeInBytes() / 8);
  if (auto* others = compiled->extraProperties()) guard_properties(f, others);
}
static void join_checks(void) {
  CHANGES.checks.forms.shrink(0), CHANGES.checks.fields.shrink(0), CHANGES.checks.words.shrink(0);
  for (auto& f : CHANGES.followed) CHANGES.checks.add(f.checks);
}
static void note_change(JSObject* o, Changes::Member&& was) { CHANGES.untold.append({ { o->vm(), o == BRIDGE.realm ? BRIDGE.realm->globalThis() : o }, WTF::move(was) }); }
// Returns whether there have only been stores to members whose words are compared, so that the guards still hold.
static B compare_words(Changes::Followed& f) {
  if (!std::ranges::all_of(f.checks.forms, &Changes::Form::holds) || !std::ranges::all_of(f.checks.fields, &Changes::Fields::holds)) return false;
  for (auto& word : f.checks.words) {
    if (word.holds()) continue;
    if (word.member < 0) return false;
    auto& member = f.members[word.member];
    auto now = present_member(f.object.get(), member.key);
    if (!now.value || (u64)JSValue::encode(now.value.get()) != *word.at || now.attributes != member.attributes) return false;
    note_change(f.object.get(), std::exchange(member, WTF::move(now))), word.value = *word.at;
    for (auto& joined : CHANGES.checks.words) if (joined.at == word.at) joined.value = word.value;
  }
  return true;
}
static void note_store(JSObject*, const JSC::PropertyName&);
// No proxy is followed, so this runs no code.
static B is_still_extensible(JSObject* o) {
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(o->vm());
  B result = o->isExtensible(BRIDGE.realm);
  return scope.clearExceptionExceptTermination(), result;
}
static void compare_members(Changes::Followed& f) {
  JSObject* o = f.object.get();
  auto before = std::exchange(f.members, o == BRIDGE.realm ? f.members.map([&](auto& member) { return present_member(o, member.key); }) : present_members(o));
  B is_restricted = false;
  auto note = [&](Changes::Member&& was, Changes::Member* now) { is_restricted |= now && now->attributes & ~was.attributes & RESTRICTIONS, note_change(o, WTF::move(was)); };
  HashMap<UniquedStringImpl*, Changes::Member*> added;
  for (auto& member : f.members) added.add(member.key.impl(), &member);
  for (auto& was : before)
    if (auto* now = added.take(was.key.impl()); !now || now->value.get() != was.value.get() || now->attributes != was.attributes || now->is_present != was.is_present) note(WTF::move(was), now);
  for (auto& member : f.members) if (added.contains(member.key.impl())) note({ member.key, {} }, &member);
  // See "passState" in engine.js.
  JSObject* shown = o == BRIDGE.realm ? BRIDGE.realm->globalThis() : o;
  if (f.prototype.get() != o->getPrototypeDirect()) f.prototype.set(o->vm(), o->getPrototypeDirect()), note_store(shown, JSC::Identifiers::underscoreProtoAtom());
  // One that cannot be extended can still be sealed or frozen. Object.prototype starts like that.
  if ((f.is_extensible || is_restricted) && !(f.is_extensible = is_still_extensible(o))) note_store(shown, JSC::Identifiers::emptyIdentifier());
}
OUTLINE void find_changes(void) {
  B has_fired = CHANGES.alarm->hasBeenInvalidated();
  if (LIKELY(!has_fired && CHANGES.checks.hold())) return;
  JSC::DeferTerminationForAWhile whole(BRIDGE.realm->vm());
  SetForScope borrows(BRIDGE.may_borrow_room, true);
  CHANGES.alarm.emplace(JSC::IsWatched);
  B has_new_guards = false;
  for (auto& f : CHANGES.followed) {
    B is_same = f.checks.hold();
    if (has_fired) for (auto* watchpoint : f.watchpoints) is_same &= watchpoint->isOnList();
    if (!is_same && (has_fired || !compare_words(f))) compare_members(f), guard_followed(f), has_new_guards = true;
  }
  if (has_new_guards) join_checks();
}
// Nothing tells of a store to an element of an object that has always had some, such as http.STATUS_CODES. It is found if new code makes it.
OUTLINE void compare_elements(void) {
  JSC::DeferTerminationForAWhile whole(BRIDGE.realm->vm());
  CHANGES.switches_with_elements--;
  u64 known = CHANGES.untold.size();
  for (auto& f : CHANGES.followed) {
    if (!f.began_with_elements) continue;
    u64 before = CHANGES.untold.size();
    if (compare_members(f); CHANGES.untold.size() > before) guard_followed(f);
  }
  if (CHANGES.untold.size() > known) join_checks();
}
// A watchpoint is used up by the first store, but a new structure has new ones. That discards optimized code, so it gets rarer each time.
static void count_switch(void) {
  if (LIKELY(++CHANGES.switches < CHANGES.patience) || CHANGES.followed.isEmpty()) return;
  CHANGES.switches = 0;
  if (BRIDGE.realm->structure()->isUncacheableDictionary() || std::ranges::count_if(CHANGES.followed[0].checks.words, [](auto& word) { return word.member >= 0; }) < 16) return;
  CHANGES.patience *= 2;
  BRIDGE.realm->convertToDictionary(BRIDGE.realm->vm());
}
// engine.js only lets a full stack and a timeout through. With this much room, the former is an endless recursion.
static B is_worth_retrying(Changes::Change& change) {
  auto& vm = change.object->vm();
  B has_room = (P)__builtin_frame_address(0) - (P)vm.softStackLimit() > 512 << 10;
  if (!has_room || ++change.failures < 4) return true;
  fprintf(stderr, "warn: statically compiled code does not see a change that other code has made to a built-in\n");
  return false;
}
// What a full stack or a timeout keeps from being told waits for the next switch, and holds up no other change.
static void tell_changes(void) {
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  if (scope.exception() || (count_switch(), find_changes(), CHANGES.is_telling)) return;
  if (UNLIKELY(CHANGES.switches_with_elements)) compare_elements();
  JSValue setting = CHANGES.getter ? JSC::call(BRIDGE.realm, CHANGES.getter.get(), CHANGES.call, JSC::jsUndefined(), JSC::ArgList()) : JSValue();
  if (scope.exception()) return (void)scope.clearExceptionExceptTermination();
  B is_new = setting && setting.isNumber() && setting.asNumber() != CHANGES.setting;
  B polls = (UNLIKELY(CHANGES.switches_to_poll) && !--CHANGES.switches_to_poll) || is_new;
  if (LIKELY(CHANGES.untold.isEmpty() && !polls)) return;
  KeepLastMatch kept { BRIDGE.realm };
  CHANGES.is_telling = true, BRIDGE.depth++;
  JSObject* gift = std::exchange(BRIDGE.gift, nullptr);
  WTF::Vector<Changes::Change> postponed;
  for (; !CHANGES.untold.isEmpty(); CHANGES.untold.removeFirst()) {
    auto& [o, was, is_tried, failures] = CHANGES.untold.first();
    JSValue old = was.value.get();
    // As Former and Change in protocol.js.
    int former = !was.is_present ? 0 : !old || old.isCustomGetterSetter() ? 1 : old.isGetterSetter() ? 2 : 3;
    JSValue shown = former == 3 ? old : former == 2 && !uncheckedDowncast<JSC::GetterSetter>(old.asCell())->isGetterNull() ? uncheckedDowncast<JSC::GetterSetter>(old.asCell())->getter() : JSC::jsUndefined();
    call_part(PART(TellChange), { o.get(), JSC::identifierToJSValue(o->vm(), was.key), JSC::jsNumber(former + 8 * std::exchange(is_tried, true) + 128 * (!old && is_locked(o.get(), was.key))), shown });
    if (!scope.exception()) continue;
    if (!scope.clearExceptionExceptTermination()) break;
    if (is_worth_retrying(CHANGES.untold.first())) postponed.append(WTF::move(CHANGES.untold.first()));
  }
  while (!postponed.isEmpty()) CHANGES.untold.prepend(postponed.takeLast());
  if (polls && !scope.exception()) call_part(PART(PollSettings), {});
  if (is_new && !scope.exception()) CHANGES.setting = setting.asNumber();
  scope.clearExceptionExceptTermination();
  CHANGES.is_telling = false, BRIDGE.depth--, BRIDGE.gift = gift;
}
// For a member whose value native code keeps.
static void note_store(JSObject* o, const JSC::PropertyName& key) {
  if (!BRIDGE.changes) BRIDGE.changes = new Changes;
  u64 n = 0;
  for (auto& change : CHANGES.untold) if (n++ >= CHANGES.is_telling && change.object.get() == o && key == change.was.key) return;
  CHANGES.untold.append({ { o->vm(), o }, { JSC::Identifier::fromUid(o->vm(), key.uid()), { o->vm(), PART(Inherited) }, 0, true } });
}
static JSValue note_module(JSValue module, const String& name) {
  if (BRIDGE.realm->vm().hasExceptionsAfterHandlingTraps()) return JSC::jsUndefined();
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  KeepLastMatch kept { BRIDGE.realm };
  SetForScope own(CHANGES.switches_with_elements, 0);
  JSValue result = call_part(PART(FollowModule), { module, JSC::jsString(BRIDGE.realm->vm(), name.impl()) });
  if (scope.exception()) return scope.clearExceptionExceptTermination(), JSC::jsUndefined();
  return result;
}
static B has_word(StringView text, StringView word) {
  auto is_letter = [&](u64 at) { return at < text.length() && (isASCIIAlphanumeric(text[at]) || text[at] == '_' || text[at] == '$'); };
  auto is_inside = [&](u64 at) { return is_letter(at - 1) && is_letter(at); };
  for (u64 at = 0; (at = text.find(word, at)) != notFound; at++) if (!is_inside(at) && !is_inside(at + word.length())) return true;
  return false;
}
// Whether it is in a text that may still run, other than Bun's own.
static B is_word_of_code(StringView word, B skips_files) {
  auto& heap = BRIDGE.realm->vm().heap;
  HashSet<RefPtr<JSC::SourceProvider>> providers;
  {
    JSC::PreventCollectionScope whole(heap);
    JSC::HeapIterationScope iteration(heap);
    heap.forEachScriptExecutableSpace([&](auto& found) {
      found.space.forEachLiveCell([&](JSC::HeapCell* cell, JSC::HeapCell::Kind) {
        auto* code = static_cast<JSC::ScriptExecutable*>(cell);
        auto* function = dynamicDowncast<JSC::FunctionExecutable>(code);
        if (code->source().provider() && !(function && function->isBuiltinFunction())) providers.add(code->source().provider());
      });
    });
  }
  return std::ranges::any_of(providers, [&](auto& provider) { return (!skips_files || provider->sourceURL().isEmpty() || provider->sourceURL().startsWith("evalmachine"_s)) && has_word(provider->source(), word); });
}
// The caller may well ignore this refusal, since nothing can be added to the engine's Object.prototype anyway.
static void note_refusal(JSC::JSGlobalObject* realm, const String& refusal) {
  if (&realm->vm() == &BRIDGE.realm->vm() && (refusal == "Cannot delete Object.prototype.__proto__"_s || refusal == "Cannot define Object.prototype.__proto__"_s))
    note_store(BRIDGE.realm->objectPrototype(), JSC::Identifiers::underscoreProtoAtom());
}
// With "is_closed", other code has already prevented its extension.
static void follow_object(JSObject* o, B is_closed) {
  if (!BRIDGE.changes) BRIDGE.changes = new Changes;
  if (!std::exchange(noteModule, note_module)) JSC::AOT::setRejectedChangeListener(note_refusal);
  if (o == BRIDGE.realm->globalThis()) o = BRIDGE.realm;
  if (CHANGES.followed.containsIf([&](auto& f) { return f.object.get() == o; })) return;
  JSC::DeferTerminationForAWhile whole(o->vm());
  find_changes();
  CHANGES.followed.append({ { o->vm(), o }, present_members(o), {}, {}, {} });
  auto& f = CHANGES.followed.last();
  f.began_with_elements = std::ranges::any_of(f.members, has_index);
  f.prototype.set(o->vm(), o->getPrototypeDirect()), f.is_extensible = is_still_extensible(o);
  guard_followed(f), CHANGES.checks.add(f.checks);
  if (is_closed) note_store(o, JSC::Identifiers::emptyIdentifier());
}
// The global object is the first to be followed. Returns how many of its members are.
static u64 follow_global(const JSC::Identifier& key, B is_followed) {
  find_changes();
  auto& f = CHANGES.followed[0];
  u64 at = f.members.findIf([&](auto& member) { return member.key == key; });
  if ((at != notFound) == is_followed) return f.members.size();
  is_followed ? f.members.append(present_member(BRIDGE.realm, key)) : f.members.removeAt(at);
  return guard_followed(f), join_checks(), f.members.size();
}
// Static code has made this one.
static void forget_change(JSObject* o, const JSC::Identifier& key) {
  if (!BRIDGE.changes) return;
  find_changes();
  u64 n = 0;
  CHANGES.untold.removeAllMatching([&](auto& change) { return n++ >= CHANGES.is_telling && change.object.get() == o && change.was.key == key; });
}

// These cost nothing at a switch, since they are only compared when a connection is made. See unsharedHooks in engine.js.
struct Remembered : WTF::Vector<Changes::Followed> {
  // What engine.js has concluded from them, for as long as they stay the same. Otherwise 0.
  u32 finding { 0 };
};
static Remembered& remembered(void) { return *(BRIDGE.remembered ? BRIDGE.remembered : BRIDGE.remembered = new Remembered); }
static void remember_object(JSObject* o) {
  JSC::DeferTerminationForAWhile whole(o->vm());
  remembered().append({ { o->vm(), o }, present_members(o), {}, {}, {} });
  auto& f = remembered().last();
  f.has_watchpoints = false, f.prototype.set(o->vm(), o->getPrototypeDirect());
  guard_followed(f);
}
// Other than from one integer to another, since an agent counts its sockets.
static B has_remembered_changed(const Changes::Followed& f) {
  auto is_alike = [](u64 a, u64 b) { return a == b || (JSValue::decode(a).isInt32() && JSValue::decode(b).isInt32()); };
  return f.prototype.get() != f.object->getPrototypeDirect() || !std::ranges::all_of(f.checks.forms, &Changes::Form::holds)
    || !std::ranges::all_of(f.checks.fields, [&](auto& fields) { return fields.holds() || std::ranges::equal(std::span(fields.at, fields.values.size()), fields.values, is_alike); })
    || !std::ranges::all_of(f.checks.words, [&](auto& word) { return is_alike(*word.at, word.value); });
}
// Returns one of those that has changed, and forgets it.
static JSValue take_changed_object(void) {
  u64 at = remembered().findIf(has_remembered_changed);
  if (at == notFound) return JSC::jsUndefined();
  JSObject* o = remembered()[at].object.get();
  return remembered().finding = 0, remembered().removeAt(at), o;
}
