// clang-format off
// A result that the engine has just made and does not keep crosses as a copy. What is not plain data in it stays a handle.
// So does what there may be no room for now, since a read of a handle can collect or throw.

// As in protocol.js.
enum class Gift { List, Record, Fulfilled, Promise, Buffer, Bytes, ArrayBuffer, More, Deep, Started };
constexpr u64 GIFT_TAG = 31, MAX_GIFT_BYTES = 64 << 20;
// The program reads so many items at a time, and so many levels by recursion.
constexpr u64 GIFT_PORTION = 1 << 16, GIFT_LEVELS = 16;
// Behind that many items, objects stay in the engine if the program's heap is larger than this, and could get full.
constexpr u64 USUAL_GIFT_ITEMS = 4 << 20, MAX_HEAP_FOR_GIFTS = 1 << 30;

// Generous, in bytes of the program's heap. That of an object is without its members, and also does for a handle.
INLINE u64 room_for_text(u64 length, B is_narrow) { return length >= TOO_LONG ? UPPER_END : 48 + (length << !is_narrow) + length / 2; }
INLINE u64 room_for_member(JSValue x) { return !x.isCell() ? 16 : x.isString() ? room_for_text(JSC::asString(x)->length(), JSC::asString(x)->is8Bit()) : 160; }
// What all parts of a gift need together.
struct GiftBudget {
  u64 bytes = 0, granted = 1 << 19;
  B was_refused = false;
  NEVER_INLINE B ask(u64 total, u64 doubled) {
    total += total / 8;
    was_refused = was_refused || total >= UPPER_END || !has_room(total) || (doubled > 2 << 20 && !has_memory_for(2 * doubled));
    return !was_refused && (granted = total);
  }
  // The heap has those members by now, and they have mostly taken far less.
  u64 spent = 0;
  void settle(void) { spent = std::min(spent, bytes), bytes -= spent, granted -= std::exchange(spent, 0); }
  // A list is not in both heaps for long, and neither is what it holds. See "clear_sent".
  ALWAYS_INLINE B take(u64 room, B is_list = false) { return (LIKELY(bytes + room <= granted) || ask(bytes + room, is_list ? 0 : room)) && (bytes += room, true); }
};
static u64 count_of_elements(JSObject* o) {
  auto* storage = JSC::hasAnyArrayStorage(o->indexingType()) ? o->butterfly()->arrayStorage() : nullptr;
  return storage ? storage->m_numValuesInVector + (storage->m_sparseMap ? storage->m_sparseMap->size() : 0) : o->getArrayLength();
}
// A long list that comes back would be there three times.
NO_ROOT B gifts_may_come_back;
static void host_expect_returns(void) { gifts_may_come_back = true; }
// A gift is the end of its message.
struct GiftWriter {
  struct Holder { JSObject* list; u32 length, left, cleared = 0, portions = 0; B has_keys = false; };
  // Without a key, it has an index. The root keeps all of these alive.
  struct Member { StringImpl* key; JSValue value; u32 index; };
  JSValue root;
  GiftBudget budget {};
  u64 sent = 0;
  // The engine walks its own objects much faster than the program's.
  B may_come_back = false;
  WTF::Vector<Holder, 16> holders {};
  // What is left of the records among the holders, backwards.
  WTF::Vector<Member, 32> members {};
  // The same for the keys of those that have been taken apart. Their values are a list.
  WTF::Vector<String> keys {};
  B has_collected = false, has_new_garbage = false;

  ALWAYS_INLINE static void start(Gift kind) { put(GIFT_TAG), put(kind); }
  ALWAYS_INLINE B start_holder(Gift kind, JSObject* list, u32 count) {
    Bridge::Item items[] = { { GIFT_TAG, 0 }, { (f64)kind, 0 }, { (f64)count, 0 } };
    if (UNLIKELY(holders.size() >= GIFT_LEVELS)) start(holders.size() == GIFT_LEVELS ? Gift::Deep : Gift::Started), put(kind), put(0), put(count);
    else BRIDGE.incoming.append(std::span<const Bridge::Item, 3>(items));
    return holders.constructAndAppend(list, count, count), true;
  }
  ALWAYS_INLINE B add_member(StringImpl* key, JSValue x, u32 index, u64& room) {
    if (UNLIKELY(members.size() % GIFT_PORTION == GIFT_PORTION - 1) && !has_memory_for(2 * room)) return false;
    return x && !(key && key->isSymbol()) && (room += 48 + room_for_text(key ? key->length() : 100, false) + room_for_member(x), members.tryConstructAndAppend(key, x, index));
  }
  NEVER_INLINE B add_members_slowly(JSObject* o, u64& room) {
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(o->vm());
    JSC::PropertyNameArrayBuilder names(o->vm(), JSC::PropertyNameMode::StringsAndSymbols, JSC::PrivateSymbolMode::Exclude);
    if (!scope.exception()) o->methodTable()->getOwnPropertyNames(o, BRIDGE.realm, names, JSC::DontEnumPropertiesMode::Include);
    B is_plain = !scope.exception() && std::ranges::all_of(names, [&](auto& name) {
      JSC::PropertySlot slot(o, JSC::PropertySlot::InternalMethodType::GetOwnProperty);
      B has_it = o->methodTable()->getOwnPropertySlot(o, BRIDGE.realm, name, slot);
      auto index = JSC::parseIndex(name);
      return !scope.exception() && has_it && slot.isValue() && !slot.attributes() && add_member(index ? nullptr : name.impl(), slot.getValue(BRIDGE.realm, name), index.value_or(0), room);
    });
    return scope.clearExceptionExceptTermination(), is_plain;
  }
  NEVER_INLINE B add_indexed_members(JSObject* o, u64& room) {
    if (count_of_elements(o) >= GIFT_PORTION && is_much(engine_size())) return false;
    // The engine would make an atom of each index.
    if (as_compiled(o) || (JSC::hasAnyArrayStorage(o->indexingType()) && o->butterfly()->arrayStorage()->m_sparseMap)) return add_members_slowly(o, room);
    // Most may be holes.
    auto* words = JSC::hasAnyArrayStorage(o->indexingType()) ? (const u64*)o->butterfly()->arrayStorage()->m_vector : (const u64*)o->butterfly();
    u64 hole = JSC::hasDouble(o->indexingType()) ? std::bit_cast<u64>(JSC::PNaN) : 0;
    for (u32 n = 0, end = std::min(o->getArrayLength(), o->getVectorLength()); (n = std::find_if(words + n, words + end, [=](u64 word) { return word != hole; }) - words) < end; n++)
      if (JSValue x = o->tryGetIndexQuickly(n); x && !add_member(nullptr, x, n, room)) return false;
    return add_named_members(o, room);
  }
  ALWAYS_INLINE B add_members(JSObject* o, u64& room) { return JSC::hasIndexedProperties(o->indexingType()) ? add_indexed_members(o, room) : add_named_members(o, room); }
  ALWAYS_INLINE B add_named_members(JSObject* o, u64& room) {
    B is_plain = true;
    if (auto* compiled = as_compiled(o)) {
      auto add_field = [&](UniquedStringImpl& key, JSValue x) -> bool { return is_plain = add_member(&key, x, 0, room); };
      return !compiled->hasFlagsInOrderWord() && compiled->forEachFieldAsProperty(add_field, JSC::AOT::Object::SymbolKeys::Include) ? is_plain : add_members_slowly(o, room);
    }
    o->structure()->forEachProperty(o->vm(), [&](auto& entry) { return is_plain = !entry.attributes() && add_member(entry.key(), o->getDirect(entry.offset()), 0, room); });
    return is_plain;
  }
  // If memory is short, a large record is emptied, so that the engine can free its table at once, and each key as the program gets it.
  NEVER_INLINE B take_apart(JSObject* o) {
    auto& vm = o->vm();
    u64 count = 0, room = 0, bytes = 16ul * o->structure()->outOfLineSize();
    if (gifts_may_come_back || as_compiled(o) || JSC::hasIndexedProperties(o->indexingType()) || !is_much_memory(4 * bytes)) return false;
    auto lacks_room = [&] { i64 left = Natives::Memory::measure(bytes).room(); return left > 0 && left < (i64)bytes * 5 / 4; };
    // The parser has just dropped its smaller tables.
    if ((STRESSING || lacks_room()) && !std::exchange(has_collected, true)) collect_engine();
    if (lacks_room()) return false;
    B is_plain = true;
    o->structure()->forEachProperty(vm, [&](auto& entry) {
      count++, room += room_for_text(entry.key()->length(), entry.key()->is8Bit()) + room_for_member(o->getDirect(entry.offset())) + 32;
      return is_plain = !entry.attributes() && !entry.key()->isSymbol();
    });
    if (!is_plain || !budget.take(room, true) || BRIDGE.realm->isHavingABadTime()) return false;
    auto* values = JSC::JSArray::tryCreate(vm, BRIDGE.realm->originalArrayStructureForIndexingType(JSC::ArrayWithContiguous), count);
    if (!values || !keys.tryGrow(keys.size() + count)) return false;
    u32 n = 0;
    o->structure()->forEachProperty(vm, [&](auto& entry) { return values->setIndexQuickly(vm, n++, o->getDirect(entry.offset())), keys[keys.size() - n] = entry.key(), true; });
    auto* empty = JSC::JSFinalObject::createStructure(vm, BRIDGE.realm, JSC::jsNull(), o->structure()->inlineCapacity());
    for (n = 0; n < empty->inlineCapacity(); n++) o->locationForOffset(n)->clear();
    o->nukeStructureAndSetButterfly(vm, o->structureID(), nullptr), o->setStructure(vm, empty), o->putDirect(vm, JSC::Identifiers::valueAtom(), values);
    return start_holder(Gift::Record, values, count), has_new_garbage = holders.last().has_keys = true;
  }
  NEVER_INLINE void add_next_key(void) { put_text(keys.takeLast(), false), budget.spent += 80; }
  ALWAYS_INLINE B start_record(JSObject* o) {
    if ((o->type() != JSC::FinalObjectType && !as_compiled(o)) || o->getPrototypeDirect() != BRIDGE.realm->objectPrototype()) return false;
    if (UNLIKELY(o->structure()->maxOffset() > (i32)(STRESSING ? 80 : GIFT_PORTION)) && take_apart(o)) return true;
    u64 first = members.size(), room = 0;
    if (!add_members(o, room) || !budget.take(room)) return members.shrink(first), false;
    return std::reverse(members.begin() + first, members.end()), start_holder(Gift::Record, nullptr, members.size() - first);
  }
  ALWAYS_INLINE B start_list(JSObject* o) {
    if (!JSC::isJSArray(o) || !BRIDGE.realm->isOriginalArrayStructure(o->structure())) return false;
    u64 count = uncheckedDowncast<JSC::JSArray>(o)->length(), room = 0;
    if (UNLIKELY(gifts_may_come_back) && count > 1024 && is_much(engine_size())) return false;
    for (u32 n = count; n--; room += room_for_member(o->getIndexQuickly(n))) if (!o->canGetIndexQuickly(n)) return false;
    return budget.take(room, true) && start_holder(Gift::List, o, count);
  }
  // Of memory, and whether the engine's collector has not made up for the copies. It gets nothing of one long chain.
  B is_short = false, is_stuck = false;
  // The system is asked once for every 64 MB.
  u32 asked_at = 0;
  B can_heap_grow = false;
  [[gnu::cold]] B may_fill_heap(void) {
    if (u32 step = state.used_pages >> 13; std::exchange(asked_at, step) != step) can_heap_grow = could_extend_heap(MAX_HEAP_FOR_GIFTS);
    return !can_heap_grow && !memory_ends_first;
  }
  ALWAYS_INLINE B is_enough(void) {
    if (UNLIKELY(is_short) && (may_come_back || is_stuck || holders.size() > 1 << 14)) return true;
    return may_come_back ? sent > USUAL_GIFT_ITEMS / 3 || holders.size() >= GIFT_LEVELS : sent > USUAL_GIFT_ITEMS && state.used_pages * PAGE > MAX_HEAP_FOR_GIFTS && may_fill_heap();
  }
  void add(JSValue x) {
    JSObject* o = x.getObject();
    if (!o || UNLIKELY(sent && is_enough()) || static_id(o).isNumber()) return put_value(x);
    if (start_record(o) || start_list(o)) return;
    if (x == root && o->structure() == BRIDGE.realm->promiseStructure()) {
      auto* promise = uncheckedDowncast<JSC::JSPromise>(o);
      promise->status() == JSC::JSPromise::Status::Fulfilled && budget.take(room_for_member(promise->result())) ? (start(Gift::Fulfilled), add(promise->result())) : (start(Gift::Promise), put_value(x));
    } else if (auto* buffer = dynamicDowncast<JSC::JSArrayBuffer>(o); (o->type() == JSC::Uint8ArrayType || (buffer && !buffer->isShared())) && bytes_behind(o) <= MAX_GIFT_BYTES && budget.take(bytes_behind(o) * 3 / 2)) {
      start(buffer ? Gift::ArrayBuffer : o->getPrototypeDirect() == BRIDGE.realm->typedArrayPrototype(JSC::TypeUint8) ? Gift::Bytes : Gift::Buffer);
      put(bytes_behind(o));
      // The engine does not run until the program has read the portion.
      BRIDGE.incoming.append(Bridge::Item { (f64)bytes_behind(o), (P)(buffer ? buffer->impl()->data() : uncheckedDowncast<JSC::JSArrayBufferView>(o)->vector()) });
    } else put_value(x);
  }
  ALWAYS_INLINE static void add_number(f64 number) {
    Bridge::Item items[] = { { (f64)Tag::Number, 0 }, { number, 0 } };
    BRIDGE.incoming.append(std::span<const Bridge::Item, 2>(items));
  }
  // The parsers do not make atoms of the short values that recur.
  static void add_shared(JSValue x) {
    auto* text = x.isString() ? JSC::asString(x)->tryGetValueImpl() : nullptr;
    if (!text || text->length() - 2 >= 15 || !text->is8Bit() || text->isAtom()) return put_value(x);
    put(Tag::String), BRIDGE.incoming.append(Bridge::Item { 0, shared_short_text((P)memcpy(std::array<char, 16>().data(), text->span8().data(), text->length()), text->length()) });
  }
  // If memory is short, long lists lose what the program has read, so that the engine's collector can take that.
  void clear_sent(void) {
    is_short = is_much(std::max(budget.bytes, engine_size()));
    if (budget.settle(); !is_short) return;
    check_memory(0), is_frugal |= !is_prebuilding;
    for (Holder& holder : holders.mutableSpan().first(std::min<u64>(holders.size(), GIFT_LEVELS))) {
      JSObject* o = holder.list;
      if (!o || !holder.portions++ || JSC::isCopyOnWrite(o->indexingMode()) || JSC::hasAnyArrayStorage(o->indexingType())) continue;
      auto* words = (volatile u64*)o->butterfly();
      u64 page = getpagesize(), from = std::max(((u64)words + page - 1) & -page, (u64)(words + holder.cleared) & -page);
      while (holder.cleared + 1 < holder.length - holder.left) words[holder.cleared++] = 0;
      if (u64 to = (u64)(words + holder.cleared) & -page; from < to) SetForScope(errno, errno), madvise((P)from, to - from, MADV_DONTNEED);
    }
  }
  // Returns the value that the next portion starts with, if there is one.
  JSValue add_portion(JSValue x) {
    // The root and the message keep these alive.
    struct { StringImpl* key; P text; } recent[16] {};
    do {
      if (x.isObject() ? add(x) : x.isNumber() ? add_number(x.asNumber()) : UNLIKELY(is_frugal) ? add_shared(x) : put_value(x); UNLIKELY(sent)) budget.spent += room_for_member(x);
      while (holders.size() && !holders.last().left) holders.removeLast();
      if (holders.isEmpty()) return JSC::ensureStillAliveHere(root), JSValue();
      Holder& holder = holders.last();
      if (u32 n = holder.length - holder.left--; holder.list) UNLIKELY(holder.has_keys) ? add_next_key() : void(), x = holder.list->getIndexQuickly(n);
      else {
        Member member = members.takeLast();
        if (auto& last = recent[(n + 5 * holders.size()) % std::size(recent)]; member.key && last.key == member.key) BRIDGE.incoming.append(Bridge::Item { 0, last.text });
        else put_text(member.key ? String(member.key) : String::number(member.index), true), last = { member.key, BRIDGE.incoming.last().pointer };
        budget.spent += 96, x = member.value;
      }
    } while (BRIDGE.incoming.size() < (STRESSING ? 64 : GIFT_PORTION));
    return sent += BRIDGE.incoming.size(), start(Gift::More), x;
  }
};
// Whether no object is in it twice. It takes a bit for each.
static B is_tree(JSValue root) {
  WTF::HashMap<u64, std::unique_ptr<std::bitset<1024>>> seen;
  std::pair<u64, std::bitset<1024>*> last {};
  GiftWriter walk { root };
  WTF::Vector<JSObject*, 32> waiting;
  auto add = [&](JSValue x) { return x && x.isObject() ? waiting.append(JSC::asObject(x)) : void(), true; };
  for (add(root); waiting.size() || walk.holders.size();) {
    if (waiting.isEmpty()) {
      auto& holder = walk.holders.last();
      holder.left ? (void)add(holder.list->tryGetIndexQuickly(--holder.left)) : walk.holders.removeLast();
      continue;
    }
    JSObject* o = waiting.takeLast();
    if (u64 block = (u64)o / 16 / 1024; block != last.first) last = { block, seen.ensure(block, [] { return std::make_unique<std::bitset<1024>>(); }).iterator->value.get() };
    if (!(*last.second)[(u64)o / 16 % 1024].flip()) return false;
    if (JSC::isJSArray(o)) {
      if (count_of_elements(o) > o->getVectorLength()) return false;
      walk.holders.append(GiftWriter::Holder { o, 0, o->getArrayLength() });
    } else if (!as_compiled(o) && !JSC::hasIndexedProperties(o->indexingType())) o->structure()->forEachProperty(o->vm(), [&](auto& entry) { return add(o->getDirect(entry.offset())); });
    else if (u64 room = 0; !walk.add_members(o, room)) return false;
    while (walk.members.size()) add(walk.members.takeLast().value);
  }
  return JSC::ensureStillAliveHere(root), true;
}
static struct RestOfGift { GiftWriter writer; JSValue next; }* rest_of_gift;
static void drop_rest_of_gift(void) {
  if (rest_of_gift) JSC::gcUnprotect(rest_of_gift->writer.root), delete std::exchange(rest_of_gift, nullptr);
}
static void put_gift(JSValue x) {
  GiftWriter writer { x };
  if (JSValue next = writer.add_portion(x)) drop_rest_of_gift(), JSC::gcProtect(x), rest_of_gift = new RestOfGift { WTF::move(writer), next };
}
static void host_take_more(u64 may_come_back) {
  rest_of_gift->writer.may_come_back = may_come_back;
  switchStack(&programStack, engineStack, [] {
    start_message(), rest_of_gift->writer.clear_sent();
    if (UNLIKELY(std::exchange(rest_of_gift->writer.has_new_garbage, false)) && 2048 * rest_of_gift->writer.keys.size() > engine_size()) is_engine_pressed = true;
    if (UNLIKELY(is_engine_pressed) || (STRESSING && stress.seed > 1 && !stress.below(4 + (BRIDGE.turns + rest_of_gift->writer.sent) / 256))) {
      auto level = (collect_engine(), Natives::Memory::measure(0));
      is_engine_pressed = false, rest_of_gift->writer.is_stuck = level.room() > 0 && level.room() < level.reserve / 2;
    }
    if (!(rest_of_gift->next = rest_of_gift->writer.add_portion(rest_of_gift->next))) drop_rest_of_gift();
    return programStack;
  });
}
// For "skipMessage". If there is no further handle, this ends the message.
static B host_skip_to_handle(void) {
  if (!state.is_in_message) return false;
  for (; BRIDGE.taken + 1 < BRIDGE.incoming.size(); BRIDGE.taken++) if (BRIDGE.incoming[BRIDGE.taken + 1].pointer == (P)Tag::Host) return true;
  // A symbol only brings its key the first time.
  BRIDGE.symbol_ids.removeIf([](auto& pair) {
    return !BRIDGE.own_symbols.contains(pair.value) && (BRIDGE.symbols.remove(table_key(pair.value)), JSC::gcUnprotect(pair.key), true);
  });
  return BRIDGE.taken = BRIDGE.incoming.size(), drop_rest_of_gift(), host_end_message(), false;
}
static void host_take_bytes(P to) {
  auto [size, from] = take_item();
  if (size) memcpy(BYTES_OF(to), from, std::min<u64>(size, LEN(to)));
}
// If the promise is fulfilled, this leaves its value as a message to the program.
static B host_read_result(u64 id) {
  auto* promise = host_is_promise(id) ? uncheckedDowncast<JSC::JSPromise>(BRIDGE.hosts[id].get()) : nullptr;
  return promise && promise->status() == JSC::JSPromise::Status::Fulfilled && put_quietly(promise->result());
}
