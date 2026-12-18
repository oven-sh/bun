// clang-format off
// A result that the engine has just made and does not keep crosses as a copy. What is not plain data in it stays a handle.

// As in protocol.js.
enum class Gift { List, Record, Fulfilled, Promise, Buffer, Bytes, ArrayBuffer };
constexpr u64 GIFT_TAG = 31, MAX_GIFT_DEPTH = 16, MAX_GIFT_BYTES = 64 << 20, MAX_GIFT_ITEMS = 4 << 20;

static B is_plain_record(JSObject* o) {
  auto* structure = o->structure();
  B is_plain = o->type() == JSC::FinalObjectType && o->getPrototypeDirect() == BRIDGE.realm->objectPrototype() && structure->canPerformFastPropertyEnumeration();
  if (is_plain) structure->forEachProperty(BRIDGE.realm->vm(), [&](auto& entry) { return is_plain = !entry.attributes() && !entry.key()->isSymbol() && o->getDirect(entry.offset()); });
  return is_plain;
}
static B is_plain_list(JSObject* o) {
  if (!JSC::isJSArray(o) || !BRIDGE.realm->isOriginalArrayStructure(o->structure())) return false;
  for (u32 n = uncheckedDowncast<JSC::JSArray>(o)->length(); n--;) if (!o->canGetIndexQuickly(n)) return false;
  return true;
}
static void put_gift(JSValue x, u64 depth) {
  JSObject* o = x.getObject();
  if (!o || depth++ > MAX_GIFT_DEPTH || BRIDGE.incoming.size() > MAX_GIFT_ITEMS || static_id(o).isNumber()) return put_value(x);
  auto start = [](Gift kind) { put(GIFT_TAG), put(kind); };
  if (is_plain_record(o)) {
    WTF::Vector<std::pair<StringImpl*, JSC::PropertyOffset>, 16> members;
    o->structure()->forEachProperty(BRIDGE.realm->vm(), [&](auto& entry) { return members.append({ entry.key(), entry.offset() }), true; });
    start(Gift::Record), put(members.size());
    for (auto [key, offset] : members) put_text(key), put_gift(o->getDirect(offset), depth);
  } else if (is_plain_list(o)) {
    u32 length = uncheckedDowncast<JSC::JSArray>(o)->length();
    start(Gift::List), put(length);
    for (u32 n = 0; n < length; n++) put_gift(o->getIndexQuickly(n), depth);
  } else if (depth == 1 && o->structure() == BRIDGE.realm->promiseStructure()) {
    auto* promise = uncheckedDowncast<JSC::JSPromise>(o);
    promise->status() == JSC::JSPromise::Status::Fulfilled ? (start(Gift::Fulfilled), put_gift(promise->result(), depth)) : (start(Gift::Promise), put_value(x));
  } else if (auto* buffer = dynamicDowncast<JSC::JSArrayBuffer>(o); (o->type() == JSC::Uint8ArrayType || (buffer && !buffer->isShared())) && bytes_behind(o) <= MAX_GIFT_BYTES) {
    start(buffer ? Gift::ArrayBuffer : o->getPrototypeDirect() == BRIDGE.realm->typedArrayPrototype(JSC::TypeUint8) ? Gift::Bytes : Gift::Buffer);
    put(bytes_behind(o));
    // The engine does not run until the program has read the message.
    BRIDGE.incoming.append(Bridge::Item { (f64)bytes_behind(o), (P)(buffer ? buffer->impl()->data() : uncheckedDowncast<JSC::JSArrayBufferView>(o)->vector()) });
  } else put_value(x);
  JSC::ensureStillAliveHere(x);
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
