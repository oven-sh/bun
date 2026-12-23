// clang-format off
// Waits for the engine's promises, and steps through its streams and forms. A peer decides how many steps there are, so each takes few requests and handles.

// Empty unless it is the usual result of an iterator that goes on.
INLINE JSValue item_of_step(JSValue step) {
  JSObject* o = step.getObject();
  B goes_on = o && o->structure() == BRIDGE.realm->iteratorResultObjectStructure() && o->getDirect(JSC::iteratorResultObjectDonePropertyOffset).isFalse();
  return goes_on ? o->getDirect(JSC::iteratorResultObjectValuePropertyOffset) : JSValue();
}

// A chunk that has crossed as a copy comes back as one, if nothing but the program can have got it.
constexpr u64 COPIES = 1021;
INLINE Bridge::Copy& place_of_copy(JSObject* o) { return BRIDGE.copies[(u64)o / 16 % COPIES]; }
INLINE u32 version_of_engine(void) { return BRIDGE.realm->vm().heap.objectSpace().newlyAllocatedVersion(); }
static void note_copy(JSObject* view, JSObject* entrance) {
  if (UNLIKELY(!BRIDGE.copies)) BRIDGE.copies = new Bridge::Copy[COPIES] {};
  place_of_copy(view) = { view, entrance, version_of_engine(), false };
}
INLINE Bridge::Copy* copy_of(JSObject* o) {
  auto* copy = o && o->type() == JSC::Uint8ArrayType ? &place_of_copy(o) : nullptr;
  return copy && copy->view == o && copy->version == version_of_engine() ? copy : nullptr;
}
// Past pipes, the one reader that gets the chunks of a controller or a writer, or the controller that a function of the program gets with them.
static JSObject* consumer_of(JSObject* entrance) {
  using namespace WebCore;
  using Bun::WebStreams::SinkKind, Bun::WebStreams::TransformerKind;
  auto if_static = [](JSObject* method, JSObject* controller) { return method && static_id(method).isNumber() ? controller : nullptr; };
  // Pipes may form a ring.
  for (int left = 16; entrance && left--;) {
    if (auto* writer = dynamicDowncast<JSWritableStreamDefaultWriter>(entrance)) {
      auto* sink = writer->m_stream ? writer->m_stream->m_controller.get() : nullptr;
      if (!sink) break;
      if (sink->m_algorithms.kind != SinkKind::Transform) return if_static(sink->m_algorithms.method1.get(), sink);
      auto* transform = static_cast<JSTransformStream*>(sink->m_algorithms.algorithmContext.get());
      auto* controller = transform ? transform->m_controller.get() : nullptr;
      if (controller && controller->m_transformerKind != TransformerKind::Identity) return if_static(controller->m_transformMethod.get(), controller);
      entrance = controller;
      continue;
    }
    auto* source = dynamicDowncast<JSReadableStreamDefaultController>(entrance);
    auto* middle = source ? nullptr : dynamicDowncast<JSTransformStreamDefaultController>(entrance);
    auto* stream = source ? source->m_stream.get() : middle && middle->m_stream ? middle->m_stream->m_readable.get() : nullptr;
    auto* reader = stream && stream->m_reader ? dynamicDowncast<JSReadableStreamDefaultReader>(stream->m_reader.get()) : nullptr;
    if (!reader || !reader->m_pipeOperation) return reader;
    auto* pipe = dynamicDowncast<JSStreamPipeToOperation>(reader->m_pipeOperation.get());
    entrance = pipe ? pipe->writer() : nullptr;
  }
  return nullptr;
}
// Comes before the message that has the chunk.
static void offer_copy(JSValue chunk, JSValue consumer) {
  auto* copy = copy_of(chunk.getObject());
  if (!copy || !consumer.isObject() || BRIDGE.runs_code) return;
  auto* iterator = dynamicDowncast<WebCore::JSReadableStreamAsyncIterator>(consumer);
  JSObject* only = consumer_of(copy->entrance);
  copy->goes_back = only && only == (iterator ? iterator->m_reader.get() : JSC::asObject(consumer));
}
static B put_copy(JSObject* o) {
  auto* copy = copy_of(o);
  auto* view = static_cast<JSC::JSUint8Array*>(o);
  if (!copy || !std::exchange(*copy, {}).goes_back || view->mode() != JSC::FastTypedArray) return false;
  put(Tag::Bytes), put(view->length()), put(o->structure() != BRIDGE.realm->typedArrayStructureConcurrently(JSC::TypeUint8, false));
  // The engine does not run until the program has read it.
  return BRIDGE.incoming.append(Bridge::Item { (f64)view->length(), (P)view->vector() }), true;
}
// Whether the program keeps very many handles of chunks.
static B host_has_crumbs(void) { return BRIDGE.crumbs > 4096; }

// In an open program, the source is its own follower. That of another follower is noted like a copy.
INLINE JSObject* source_of_step(JSObject* follower) {
  auto& noted = place_of_copy(follower);
  return noted.view == follower && noted.version == version_of_engine() ? noted.entrance : follower;
}

enum class Watched { Value, Gift, Step };
// Takes the value and the follower. For a step that goes on, the program gets 1 in place of true, and only the item.
template<Watched kind> static JSC::EncodedJSValue JSC_HOST_CALL_ATTRIBUTES tell_follower(JSC::JSGlobalObject* realm, JSC::CallFrame* frame) {
  JSValue values[] = { ARGUMENT(1), JSC::jsBoolean(true), ARGUMENT(0) };
  if (JSValue item = kind == Watched::Step ? item_of_step(values[2]) : JSValue(); item && !room_to_cross(item)) values[1] = JSC::jsNumber(1), values[2] = item;
  if (kind == Watched::Step && BRIDGE.copies) offer_copy(values[2], source_of_step(JSC::asObject(values[0])));
  if (is_too_long(values[2])) return JSValue::encode(call_part(PART(Refuse), { values[0] }));
  if (kind == Watched::Gift && values[2].isObject()) JSC::gcProtect(BRIDGE.gift = JSC::asObject(values[2]));
  return JSValue::encode(Binding::make_request(realm, SETTLED_OP, std::size(values), [&](u64 n) { return values[n]; }));
}
template<Watched kind> static JSValue watch_as(JSValue given, JSValue follower) {
  auto* realm = BRIDGE.realm;
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  auto* promise = dynamicDowncast<JSC::JSPromise>(given) ?: JSC::JSPromise::resolvedPromise(realm, given);
  RETURN_IF_EXCEPTION(scope, {});
  JSObject*& watcher = BRIDGE.watchers[(int)kind];
  if (UNLIKELY(!watcher)) JSC::gcProtect(watcher = JSC::JSFunction::create(realm->vm(), realm, 2, emptyString(), tell_follower<kind>, JSC::ImplementationVisibility::Private));
  scope.release();
  return promise->performPromiseThenWithContext(realm->vm(), realm, watcher, PART(Reject), JSC::jsUndefined(), follower), JSC::jsUndefined();
}
static JSValue watch_promise(JSValue promise, JSValue follower, B is_gift) {
  return is_gift ? watch_as<Watched::Gift>(promise, follower) : watch_as<Watched::Value>(promise, follower.isObject() ? follower : promise);
}
// To wait for a pending promise queues no job, so it needs no request. Returns whether it is one.
static B host_watch(u64 id) {
  NO_ROOT JSC::JSPromise* promise;
  promise = host_is_promise(id) ? uncheckedDowncast<JSC::JSPromise>(BRIDGE.hosts[id].object) : nullptr;
  if (!promise || promise->status() != JSC::JSPromise::Status::Pending || !BRIDGE.watchers[(int)Watched::Value] || BRIDGE.is_tracing) return false;
  switchStack(&programStack, engineStack, [] {
    return promise->performPromiseThenWithContext(promise->vm(), BRIDGE.realm, BRIDGE.watchers[(int)Watched::Value], PART(Reject), JSC::jsUndefined(), promise), programStack;
  });
  return true;
}
static JSValue advance_stream(JSValue follower, JSValue next, JSValue source) {
  auto scope = DECLARE_THROW_SCOPE(BRIDGE.realm->vm());
  JSValue promise = JSC::call(BRIDGE.realm, next, JSC::getCallData(next), source, JSC::ArgList());
  RETURN_IF_EXCEPTION(scope, {});
  if (BRIDGE.copies && follower != source) note_copy(JSC::asObject(follower), JSC::asObject(source));
  RELEASE_AND_RETURN(scope, watch_as<Watched::Step>(promise, follower));
}
// Whether it is the "next" of a stream's iterator or the "read" of its reader. Nothing else gets their promises and results.
static B host_is_stream_step(u64 method, u64 source) {
  NO_ROOT const void *latest, *latest_kind;
  JSObject *given = BRIDGE.hosts[method].get(), *o = BRIDGE.hosts[source].get();
  auto* f = o && given && given->type() == JSC::JSFunctionType ? uncheckedDowncast<JSC::JSFunction>(given) : nullptr;
  if (!f || !f->isNonBoundHostFunction() || f->structure()->realm() != BRIDGE.realm) return false;
  if (f->nativeFunction().taggedPtr() == latest && o->classInfo() == latest_kind) return true;
  auto& name = static_cast<JSC::NativeExecutable*>(f->executable())->name();
  StringView kind = o->classInfo()->className;
  B is_step = kind == "ReadableStreamAsyncIterator"_s ? name == "next"_s : kind == "ReadableStreamDefaultReader"_s && name == "read"_s;
  return is_step && (latest = f->nativeFunction().taggedPtr(), latest_kind = o->classInfo(), true);
}
// Whether it is the iterator of a stream, with the methods that it came with and no others.
static B host_is_usual_iterator(u64 id) {
  JSObject* o = BRIDGE.hosts[id].get();
  if (!o || !o->inherits<WebCore::JSReadableStreamAsyncIterator>() || o->structure()->didTransition()) return false;
  auto& names = *o->vm().propertyNames;
  JSObject* prototype = o->getPrototypeDirect().getObject();
  auto offset_of = [&](auto& name) { return prototype->structure()->getConcurrently(name.impl()); };
  auto is_native = [&](auto& name) {
    auto offset = offset_of(name);
    auto* f = JSC::isValidOffset(offset) ? dynamicDowncast<JSC::JSFunction>(prototype->getDirect(offset)) : nullptr;
    return f && f->isNonBoundHostFunction();
  };
  return prototype && is_native(names.next) && is_native(names.returnKeyword) && !JSC::isValidOffset(offset_of(names.throwKeyword));
}

static B host_is_form_step(u64 next) { return BRIDGE.step_in_form && BRIDGE.hosts[next].object == BRIDGE.step_in_form; }
// As in host.js. But for the first, a message to the program has that.
enum class Stepped { Not, Item, Result, Error };
INLINE B crosses_plainly(JSValue x) { return x.isObject() ? !may_be_unnamed(JSC::asObject(x)) : !room_to_cross(x); }
static Stepped step_in_form(JSObject* iterator) {
  JSC::DeferTerminationForAWhile whole(BRIDGE.realm->vm());
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  if (scope.exception()) return Stepped::Not;
  JSValue step = JSC::call(BRIDGE.realm, BRIDGE.step_in_form, JSC::getCallData(BRIDGE.step_in_form), iterator, JSC::ArgList());
  if (auto* exception = scope.exception()) return scope.clearExceptionExceptTermination(), start_message(), put_value(exception->value()), Stepped::Error;
  JSValue item = item_of_step(step);
  start_message(), BRIDGE.form_entries = item ? BRIDGE.form_entries + 1 : 0;
  if (!item || (!JSC::isJSArray(item) && !crosses_plainly(item))) return put_value(step), Stepped::Result;
  if (JSC::isJSArray(item) && BRIDGE.form_entries <= BRIDGE.most_form_entries)
    if (JSValue key = JSC::asObject(item)->getIndexQuickly(0), value = JSC::asObject(item)->getIndexQuickly(1); crosses_plainly(key) && crosses_plainly(value))
      return GiftWriter::start(Gift::List), put(2), put_value(key), put_value(value), Stepped::Item;
  return put_value(item), Stepped::Item;
}
// It runs no code of either side, so it needs no request. Some steps are left to one all the same, since that looks after both heaps.
static i64 host_step_in_form(u64 id) {
  NO_ROOT JSObject* iterator;
  NO_ROOT Stepped outcome;
  if (BRIDGE.form_entries % 64 == 0 || BRIDGE.start || is_engine_pressed || !BRIDGE.hosts[id].has_object()) return (i64)Stepped::Not;
  iterator = BRIDGE.hosts[id].object;
  switchStack(&programStack, engineStack, [] { return outcome = step_in_form(iterator), programStack; });
  return (i64)outcome;
}
