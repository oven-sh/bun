// clang-format off
// In parts, a typed array that only the engine keeps takes about as much as one of its own. Its bytes never move.
//
// A short one that has no buffer yet crosses without one. The engine's view is then a "borrower", which points at the bytes of the static view.
// Once either side needs the buffer, both get it before the engine runs any more code. All is then as if it had crossed with the view.
//
// If a joint collection finds that only the engine's view leads to the static one, and that a new one would be no different, the pair ends.
// The engine's view is then an "heir", which only keeps the bytes or their buffer. It gets a new static view as soon as anything asks for its id.
//
// Only the compiler knows how an inferred program lays out a view and a buffer. So there both cross, only the wrapper of the buffer is put off, and there are no heirs.

// In parts, a borrower has an even id from this range, and its buffer the next. "newId" of host.js stays below.
constexpr i32 FIRST_VIEW_ID = 1 << 30;
// About what an heir takes beside its bytes.
constexpr u64 HEIR_BYTES = 128;
// In the order of the tags.
#define VIEW_TYPES(X) X(Int8) X(Uint8) X(Uint8Clamped) X(Int16) X(Uint16) X(Int32) X(Uint32) X(Float32) X(Float64)
#define X(name) JSC::name##ArrayType,
constexpr JSC::JSType TYPES_OF_VIEWS[] = { VIEW_TYPES(X) JSC::Uint8ArrayType };
#undef X
#define X(name) #name "Array"_s,
constexpr ASCIILiteral NAMES_OF_VIEWS[] = { VIEW_TYPES(X) "Buffer"_s };
#undef X
static_assert(std::size(TYPES_OF_VIEWS) == BUFFER_TAG - I8_TAG + 1);

// These two give 0 for what is not there.
static V exposed_at(i32 id) { return on_table(TABLE_GET, MAP_TABLE, bridge_tables[EXPOSED], f64_V(id), 0); }
static i32 exposed_id(V o) {
  V id = on_table(TABLE_GET, MAP_TABLE, bridge_tables[EXPOSED_IDS], o, 0);
  return id ? V_i64(id) : 0;
}
static i32 expose(V o, i32 id) { return put_entry_of(bridge_tables[EXPOSED_IDS], MAP_TABLE, o, f64_V(id)), put_entry_of(bridge_tables[EXPOSED], MAP_TABLE, f64_V(id), o), id; }
INLINE B is_free_for_view(i32 id) {
  return LIKELY(!BRIDGE.reuses_view_ids) || std::ranges::none_of(std::array { id, id + 1 }, [](i32 id) { return exposed_at(id) || BRIDGE.wrappers.find(id); });
}
static i32 new_view_id(void) {
  u32& last = BRIDGE.last_view_id;
  // A check starts over early.
  if (UNLIKELY(STRESSING || program.inspects) && last > 256 + 16 * BRIDGE.wrappers.size()) last = FIRST_VIEW_ID;
  do if (last += 2; last >= FIRST_VIEW_ID) last = 2, BRIDGE.reuses_view_ids = true;
  while (!is_free_for_view(FIRST_VIEW_ID + last));
  return FIRST_VIEW_ID + last;
}
OUTLINE B may_have_borrower(V view) { return the_bridge && BRIDGE.last_view_id && exposed_id(view); }

INLINE R usual_prototype(u32 tag) { return tag == BUFFER_TAG ? R(parts.buffer_prototype) : prototype_of_views(tag); }
INLINE B has_usual_prototype(V view) { return ((Body*)(view + 16))->proto == usual_prototype(SHORT_TAG(view)); }
// Whether its tag and its bytes are all that there is to it. One that has a buffer does not own them.
INLINE B is_mere_view(V v) {
  return is_tagged(v, I8_TAG, BUFFER_TAG) && owns_bytes(V_P(v)) && ((Body*)(v + 16))->shape == REALM->empty_shape && has_usual_prototype(v);
}

// Buffers

static V known_buffer(V view) {
  i64 n = shape_find(shape_of(V_P(view)), PROPERTIES((Shape*)R_P(shapes.view))->key);
  return n < 0 ? 0 : +SLOT(body_of(V_P(view)), n);
}
// As "bufferOf" of library.js, which cannot run wherever the engine's native code may want a buffer.
static V new_buffer(V view) {
  V bytes = new_bytes(BYTES_TAG, parts.storage_prototype, 0), buffer = new_object(shapes.array_buffer, 2, with(bytes), parts.array_buffer_prototype);
  if (view_epoch) add_property(BODY(buffer), parts.epoch_key, f64_V(view_epoch), 0);
  add_property(body_of(V_P(view)), PROPERTIES((Shape*)R_P(shapes.view))->key, buffer, 0);
  return bytes_adopt(V_P(bytes), V_P(view), element_size(view)), buffer;
}
static JSC::ArrayBuffer& add_buffer(i32 id, P bytes) { return *downcast<JSC::JSArrayBuffer>(add_wrapper(id, watched_buffer(share_bytes(bytes, false), id), WRAPPER_BYTES + LEN(bytes)))->impl(); }
static JSC::ArrayBuffer& shared_buffer(i32 id) {
  if (JSObject* known = wrapper_at(id)) return *downcast<JSC::JSArrayBuffer>(known)->impl();
  P bytes = V_P(FIELD(exposed_at(id), 0));
  auto& buffer = add_buffer(id, bytes);
  // Its view was not empty.
  if (!LEN(bytes)) buffer.detach(BRIDGE.realm->vm());
  return buffer;
}
static Ref<JSC::ArrayBuffer> buffer_for_borrower(JSC::JSArrayBufferView* borrower) {
  RELEASE_ASSERT(!is_collecting);
  InHeap in_heap;
  i32 id = static_id(borrower).asInt32();
  if (!HAS_PARTS) return add_buffer(id + 1, R_P(address_for(BRIDGE.wrappers.find(id + 1)->word_of_bytes)));
  V view = exposed_at(id), buffer = known_buffer(view) ?: new_buffer(view);
  return shared_buffer(exposed_id(buffer) ?: expose(buffer, id + 1));
}
// Returns the wrapper of its buffer.
OUTLINE JSObject* end_borrowing(JSObject* borrower) { return downcast<JSC::JSArrayBufferView>(borrower)->possiblySharedBuffer()->m_wrapper.get(); }
// Static code has given a buffer to the view. It may not detach that without the engine.
static void dyn_note_buffer(V view) {
  if (i32 id = the_bridge && BRIDGE.last_view_id ? exposed_id(view) : 0; id >= FIRST_VIEW_ID) expose(known_buffer(view), id + 1), BRIDGE.views_with_buffers.append(id);
}
OUTLINE void share_new_buffers(void) {
  JSC::DeferGCForAWhile deferred(BRIDGE.realm->vm());
  InHeap in_heap;
  for (i32 id : std::exchange(BRIDGE.views_with_buffers, {}))
    if (shared_buffer(id + 1); JSObject* view = peek_at_wrapper(id)) downcast<JSC::JSArrayBufferView>(view)->possiblySharedBuffer();
}

// Borrowers

// Adds a view to the message, unless it needs its buffer for that. Next to the bytes of a long one, a buffer costs little.
static B dyn_send_view(V view) {
  if (!HAS_PARTS || !bridge_tables[EXPOSED] || is_prebuilding || view < first_own() || !is_mere_view(view) || LEN(view) * element_size(view) - 1 >= MAX_SMALL) return false;
  release_region();
  i32 id = exposed_id(view) ?: expose(view, new_view_id());
  return BRIDGE.outgoing.appendList({ Bridge::Item { (f64)Tag::Borrower, nullptr }, Bridge::Item { (f64)id, (P)Tag::Static }, Bridge::Item { 0, V_P(view) } }), true;
}
static JSC::JSArrayBufferView* blank_view(u32 tag) {
  JSC::JSArrayBufferView::setVectorLender(buffer_for_borrower);
  auto* realm = BRIDGE.realm;
  auto type = TYPES_OF_VIEWS[tag - I8_TAG];
  auto* structure = tag == BUFFER_TAG ? defaultGlobalObject(realm)->JSBufferSubclassStructure() : realm->typedArrayStructure(JSC::typedArrayType(type), false);
  switch (type) {
#define X(name) case JSC::name##ArrayType: return JSC::JS##name##Array::createWithFastVector(realm, structure, 0, nullptr);
    VIEW_TYPES(X)
#undef X
    default: RELEASE_ASSERT_NOT_REACHED();
  }
}
OUTLINE JSObject* borrower_of(P view, i32 id) {
  note_buffer_loan(id + 1), note_loan(id);
  if (JSObject* known = wrapper_at(id)) return known;
  auto* borrower = blank_view(TAG(view));
  // The message may have led to another, for which static code has made the buffer.
  B has_buffer = !owns_bytes(view);
  borrower->borrowVector(BYTES_OF(view), has_buffer && host_has_detached(id + 1) ? 0 : +LEN(view), id);
  add_wrapper(id, borrower, WRAPPER_BYTES + borrower->byteLengthRaw());
  if (UNLIKELY(has_buffer)) borrower->possiblySharedBuffer();
  return borrower;
}
// Of an inferred program. Takes what "sendView" has written from there on, unless the view needs its buffer.
OUTLINE JSObject* take_borrower(u64& at, i32 id, JSObject* known) {
  enum { NAME = 1, BUFFER, BUFFER_ID, KIND, BYTES, OFFSET = BYTES + 2, LENGTH = OFFSET + 2, END };
  auto items = BRIDGE.outgoing.subspan(at);
  if (id < 0 || (Tag)items[0].number != Tag::String || (Tag)items[BUFFER].number != Tag::Static || items[BUFFER_ID].number != id + 1) return nullptr;
  if (constant(items[KIND].pointer).word != Word::Buffer || (u64)items[NAME].pointer >= HEAP) return nullptr;
  P bytes = items[BYTES].pointer;
  auto* borrower = known ? dynamicDowncast<JSC::JSArrayBufferView>(known) : nullptr;
  if (known ? !borrower || !borrower->borrowsVector() : !owns_bytes(bytes) || LEN(bytes) - 1ul >= MAX_SMALL || peek_at_wrapper(id + 1)) return nullptr;
  if (!known) {
    StringView name = *constant(items[NAME].pointer).string->tryGetValueImpl();
    u64 kind = std::size(NAMES_OF_VIEWS), length = items[LENGTH].number;
    do if (!kind--) return nullptr;
    while (name != NAMES_OF_VIEWS[kind]);
    if (length * JSC::elementSize(TYPES_OF_VIEWS[kind]) != LEN(bytes)) return nullptr;
    (borrower = blank_view(I8_TAG + kind))->borrowVector(BYTES_OF(bytes), length, id);
    add_wrapper(id, borrower, WRAPPER_BYTES + LEN(bytes));
    Wrapper& entry = BRIDGE.wrappers.ensure(id + 1);
    set_weight(entry, 0), entry.object = borrower, entry.word_of_bytes = R(P_R(bytes)).word, entry.is_put_off = true, BRIDGE.wrappers.young.append(id + 1);
  }
  return at += END + 1, note_buffer_loan(id + 1), note_loan(id), borrower;
}

// Heirs

// Of a pair. Whether "pair_heir" could make the static half again.
static B can_inherit(JSObject* theirs, V ours) {
  if (id_in_view(theirs) <= 0 || !is_tagged(ours, I8_TAG, BUFFER_TAG)) return false;
  auto* view = uncheckedDowncast<JSC::JSArrayBufferView>(theirs);
  if (view->borrowsVector()) return is_mere_view(ours);
  P bytes = contents_of(buffer_of(ours));
  if (!bytes || !owns_bytes(bytes) || !has_usual_prototype(ours) || view->length() != LEN(ours)) return false;
  // The view keeps this, and so the static buffer.
  JSObject* buffer = view->possiblySharedBuffer()->m_wrapper.get();
  JSValue id = buffer ? static_id(buffer) : JSC::jsUndefined();
  return id.isNumber() && peek_at_wrapper(id.asNumber()) == buffer;
}
INLINE void weigh_heir(JSC::JSArrayBufferView* heir, i64 sign) {
  BRIDGE.heirs.count += sign, BRIDGE.heirs.bytes += sign * heir->byteLengthRaw(), BRIDGE.weight += sign * (HEIR_BYTES + heir->byteLengthRaw());
}
// In place of its id, it then has a negative number, which is odd for a Buffer.
static void make_heir(Wrapper& entry, V ours) {
  auto* view = uncheckedDowncast<JSC::JSArrayBufferView>(entry.object);
  B is_buffer = TAG(ours) == BUFFER_TAG;
  if (!view->borrowsVector()) return view->setEmbedderID(-2 - is_buffer);
  if (view->setEmbedderID(-entry.id - is_buffer); !entry.was_heir) BRIDGE.heirs.all.append(view);
  weigh_heir(view, 1);
}
// Returns its id.
OUTLINE i32 pair_heir(JSC::JSArrayBufferView* heir) {
  JSC::DeferGCForAWhile deferred(heir->vm());
  InHeap in_heap;
  i32 id = -heir->embedderID() & ~1;
  u32 tag = heir->embedderID() & 1 ? BUFFER_TAG : I8_TAG + (std::ranges::find(TYPES_OF_VIEWS, heir->type()) - TYPES_OF_VIEWS);
  V buffer = heir->borrowsVector() ? 0 : exposed_at(static_id(heir->possiblySharedBuffer()->m_wrapper.get()).asNumber());
  P view = empty_view(tag, usual_prototype(tag), buffer);
  // The loans of a request may still have the id of a borrower's buffer.
  if (buffer || !is_free_for_view(id)) note_loan(id = new_view_id());
  if (!buffer) set_bytes(view, heir->length(), (P)heir->vector(), OWNS_BYTES), weigh_heir(heir, -1);
  else if (P bytes = V_P(FIELD(buffer, 0)); !bytes_view(view, bytes, heir->byteOffset(), heir->length(), element_size(P_V(view)))) bytes_view(view, bytes, 0, 0, 1);
  add_wrapper(expose(P_V(view), id), heir, WRAPPER_BYTES + (buffer ? 0 : heir->byteLengthRaw()));
  Wrapper* entry = BRIDGE.wrappers.find(id);
  return entry->is_new = false, entry->was_heir = true, id;
}
// As a full collection of the engine ends. No other takes any, since they have all survived one.
void Heirs::forget_unmarked(JSC::Heap& heap) {
  // The dead ones may not be read any more.
  BRIDGE.weight -= HEIR_BYTES * std::exchange(count, 0) + std::exchange(bytes, 0);
  for (auto*& view : all) {
    if (!view) continue;
    if (!heap.isMarked(view)) view = nullptr, has_gaps = true;
    else if (is_heir(view) && view->borrowsVector()) weigh_heir(view, 1);
  }
}
void Heirs::close_gaps(void) {
  old -= std::ranges::count(all.subspan(0, old), nullptr);
  all.removeAll(nullptr), has_gaps = false;
  if (all.capacity() > 4 * all.size()) all.shrinkToFit();
}
INLINE Address borrowed_cell(JSC::JSArrayBufferView* view) {
  P bytes = view && view->borrowsVector() ? (P)view->vector() : nullptr;
  return is_outside(bytes) ? outside->keeper_at(bytes) : P_R(bytes);
}
OUTLINE void mark_heirs(Marker& m) {
  Heirs& heirs = BRIDGE.heirs;
  auto is_settled = [](Address cell) { return !cell || is_old(cell); };
  if (m.is_young()) while (heirs.old < heirs.all.size() && is_settled(borrowed_cell(heirs.all[heirs.old]))) heirs.old++;
  for (auto* view : heirs.all.subspan(m.is_young() ? heirs.old : 0)) m.work += 16, m.set(borrowed_cell(view));
}
