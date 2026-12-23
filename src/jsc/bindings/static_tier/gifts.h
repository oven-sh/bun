// clang-format off
// A result that the engine has just made and does not keep crosses as a copy. What is not plain data in it stays a handle.
// So does what there may be no room for now, since a read of a handle can collect or throw.

// As in protocol.js.
enum class Gift { List, Record, Fulfilled, Promise, Buffer, Bytes, ArrayBuffer };
constexpr u64 GIFT_TAG = 31, MAX_GIFT_DEPTH = 16, MAX_GIFT_BYTES = 64 << 20, MAX_GIFT_ITEMS = 4 << 20;
// A list or a record that has been started goes on past MAX_GIFT_ITEMS. Each of these is at most three items, and a vector holds 2 GB and grows by half.
constexpr u64 MAX_GIFT_MEMBERS = (1280 << 20) / sizeof(Bridge::Item) / 3;

// Generous, in bytes of the program's heap. That of an object is without its members, and also does for a handle.
INLINE u64 room_for_text(u64 length, B is_narrow) { return length >= MAX_LENGTH ? HEAP_END : 48 + (length << !is_narrow) + length / 2; }
INLINE u64 room_for_member(JSValue x) { return !x.isCell() ? 16 : x.isString() ? room_for_text(JSC::asString(x)->length(), JSC::asString(x)->is8Bit()) : 160; }
// What all parts of a gift need together.
struct GiftBudget {
  u64 members = 0, bytes = 0, granted = 1 << 19;
  B was_refused = false;
  NEVER_INLINE B ask(u64 total) {
    total += total / 8;
    was_refused = was_refused || total >= HEAP_END || !has_room(total) || (total > 2 << 20 && !has_memory_for(2 * total));
    return !was_refused && (granted = total);
  }
  ALWAYS_INLINE B take(u64 count, u64 room) {
    if (UNLIKELY(members + count > MAX_GIFT_MEMBERS) || (UNLIKELY(bytes + room > granted) && !ask(bytes + room))) return false;
    return members += count, bytes += room, true;
  }
};
static B is_plain_record(JSObject* o, GiftBudget& budget) {
  auto* structure = o->structure();
  B is_plain = o->type() == JSC::FinalObjectType && o->getPrototypeDirect() == BRIDGE.realm->objectPrototype() && structure->canPerformFastPropertyEnumeration();
  u64 count = 0, room = 0;
  if (is_plain) structure->forEachProperty(BRIDGE.realm->vm(), [&](auto& entry) {
    JSValue x = entry.attributes() || entry.key()->isSymbol() ? JSValue() : o->getDirect(entry.offset());
    return is_plain = x && (count++, room += 48 + room_for_text(entry.key()->length(), false) + room_for_member(x), true);
  });
  return is_plain && budget.take(count, room);
}
static B is_plain_list(JSObject* o, GiftBudget& budget) {
  if (!JSC::isJSArray(o) || !BRIDGE.realm->isOriginalArrayStructure(o->structure())) return false;
  u64 count = uncheckedDowncast<JSC::JSArray>(o)->length(), room = 0;
  for (u32 n = count; n--; room += room_for_member(o->getIndexQuickly(n))) if (!o->canGetIndexQuickly(n)) return false;
  return budget.take(count, room);
}
static void put_gift(JSValue x, u64 depth, GiftBudget& budget) {
  JSObject* o = x.getObject();
  if (!o || depth++ > MAX_GIFT_DEPTH || BRIDGE.incoming.size() > MAX_GIFT_ITEMS || static_id(o).isNumber()) return put_value(x);
  auto start = [](Gift kind) { put(GIFT_TAG), put(kind); };
  if (is_plain_record(o, budget)) {
    WTF::Vector<std::pair<StringImpl*, JSC::PropertyOffset>, 16> members;
    o->structure()->forEachProperty(BRIDGE.realm->vm(), [&](auto& entry) { return members.append({ entry.key(), entry.offset() }), true; });
    start(Gift::Record), put(members.size());
    for (auto [key, offset] : members) put_text(key), put_gift(o->getDirect(offset), depth, budget);
  } else if (is_plain_list(o, budget)) {
    u32 length = uncheckedDowncast<JSC::JSArray>(o)->length();
    start(Gift::List), put(length);
    for (u32 n = 0; n < length; n++) put_gift(o->getIndexQuickly(n), depth, budget);
  } else if (depth == 1 && o->structure() == BRIDGE.realm->promiseStructure()) {
    auto* promise = uncheckedDowncast<JSC::JSPromise>(o);
    promise->status() == JSC::JSPromise::Status::Fulfilled && budget.take(1, room_for_member(promise->result())) ? (start(Gift::Fulfilled), put_gift(promise->result(), depth, budget)) : (start(Gift::Promise), put_value(x));
  } else if (auto* buffer = dynamicDowncast<JSC::JSArrayBuffer>(o); (o->type() == JSC::Uint8ArrayType || (buffer && !buffer->isShared())) && bytes_behind(o) <= MAX_GIFT_BYTES && budget.take(1, bytes_behind(o) * 3 / 2)) {
    start(buffer ? Gift::ArrayBuffer : o->getPrototypeDirect() == BRIDGE.realm->typedArrayPrototype(JSC::TypeUint8) ? Gift::Bytes : Gift::Buffer);
    put(bytes_behind(o));
    // The engine does not run until the program has read the message.
    BRIDGE.incoming.append(Bridge::Item { (f64)bytes_behind(o), (P)(buffer ? buffer->impl()->data() : uncheckedDowncast<JSC::JSArrayBufferView>(o)->vector()) });
  } else put_value(x);
  JSC::ensureStillAliveHere(x);
}
static void put_gift(JSValue x) {
  GiftBudget budget;
  put_gift(x, 0, budget);
}
static void host_take_bytes(P to) {
  auto [size, from] = take_item();
  if (size) memcpy(DATA(to), from, std::min<u64>(size, LEN(to)));
}
// If the promise is fulfilled, this leaves its value as a message to the program.
static B host_read_result(u64 id) {
  auto* promise = host_is_promise(id) ? uncheckedDowncast<JSC::JSPromise>(BRIDGE.hosts[id].get()) : nullptr;
  return promise && promise->status() == JSC::JSPromise::Status::Fulfilled && put_quietly(promise->result());
}
