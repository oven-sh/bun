// clang-format off
// Carries messages between the static program and the engine. runtime/host.js of packages/bun-static has their format.
//
// The functions named host_ run on the program's stack, where nothing may allocate in the engine's heap. The rest run on the engine's.

using JSC::JSObject, JSC::JSValue;

// As in protocol.js.
enum class Tag { Undefined, Null, False, True, Number, String, BigInt, Symbol, Host, HostFunction, Static, Shared, HostLarge, SomeObject, Builtin, End, Record = 40, List, Bytes };
enum { RETURN_OP, THROW_OP, CALL_OP = 8, NEW_OP, INSPECT_OP = 20, TRACE_OP = 29, SWEEP_OP, TICK_OP, SETTLED_OP = 33, RENEW_OP = 54, JOINT_OP = 71, PASS_TIMER_OP = 86 };
enum { HAS_REJECTIONS = 1, IS_QUESTION = 2 };
// The operations and the kinds of object that are handled here. engine.js has the others.
enum class Word { Return, Throw, Inherit, List, Get, Set, Call, Watch, Advance, UsualObject, Object, Error, UsualArray, Array, Function, Method, Shared, Buffer, View, Promise, Proxy, Other };
static constexpr ASCIILiteral WORDS[] = { "return"_s, "throw"_s, "inherit"_s, "list"_s, "get"_s, "set"_s, "call"_s, "watch"_s, "advance"_s, "usual object"_s, "object"_s, "error"_s, "usual array"_s, "array"_s, "function"_s, "method"_s, "shared"_s, "buffer"_s, "view"_s, "promise"_s, "proxy"_s };
// The arguments of `connect`.
enum class Part { Serve, Answer, Copy, Builtin, Symbol, SymbolKey, BigInt, Target, Owe, Follow, Relieve, Likeness, Reader, Option, IsOrdinary, IsNamespace, Reclaim, GiveBack, Update, ExpectRealms, Identify, ExpectChanges, FollowModule, PollSettings, Request, TellChange, TellDisposal, Traps, Copies, Times, Adapted, Special, Inherited, Walkers, Serializers, Replacements, Adopt, NativeHooks, Refuse, Reject, Count };
// What a wrapper is taken to keep alive.
constexpr u64 WRAPPER_BYTES = 1024;
// In case it is far more, the engine also collects when the static heap has doubled and grown by this.
constexpr u64 SPARE_PAGES = (64 << 20) / PAGE;
// Or has taken half the room that was left. Nothing else may collect while only the engine's strings arrive.
INLINE u64 next_page_limit(void) {
  i64 left = last_page_limit() - std::max(first_own_page, FIRST_PAGE) - state.used_pages;
  return pages_in_use() + std::clamp<i64>(left / 2, SPARE_PAGES / 4, pages_in_use() + SPARE_PAGES);
}
constexpr i64 ANCHOR_CREDIT = 1 << 15, MAX_WEAK_KEYS = 1 << 15;
// In place of the node of an object that only the tables hold, and that no edge starts or ends at.
constexpr i32 ISOLATED = 1;
constexpr u32 UNMARKED = 256;
constexpr u32 WATCHES_IN_GROUP = 256;

extern "C" bool mi_on_thread_idle_start() noexcept;
extern "C" void mi_on_thread_idle_end() noexcept;

#include "hosts.h"

struct Bridge {
  // A number, or a string or buffer.
  struct Item { f64 number; P pointer; };
  struct Constant { JSC::Strong<JSC::JSString> string; Word word; JSC::Strong<JSC::Unknown> builtin; };
  // It is new until it has been looked up.
  struct Wrapper { JSC::Weak<JSObject> object; u64 weight, round : 63, is_new : 1; };
  struct Weakened { u32 id; B is_isolated; JSC::Weak<JSObject> object; };

  // Where objects of one structure have a key, in themselves or in their prototype. For a method, also what the program has in its place.
  struct Member { JSC::Strong<JSC::Structure> structure, above; Key key; JSC::PropertyOffset offset; JSC::Strong<JSObject> method; V handle; u32 id; };
  WTF::Vector<Member> members;

  JSC::JSGlobalObject* realm { nullptr };
  JSObject* parts[(int)Part::Count];
  JSC::Structure *handler_structure, *array_structure, *error_structure, *function_structure = nullptr;
  const JSC::ClassInfo* function_info;
  // The second is how many copies may have been changed by the requests that are running.
  u64 turns { 0 }, lent { 0 };
  WTF::Vector<char16_t, 32> first_zone;
  // The ids of the buffers that those have sent. Once the engine runs the program's own code, that may detach one.
  WTF::Vector<i32> loans;
  // The keys of those that jobs have got in this pause. See "keptByJobs" in engine.js.
  WTF::HashSet<u64> kept_by_jobs;
  // The kinds are TextChange of protocol.js.
  struct TextChange { u32 id, kind; String name, text; };
  // What static code has done to URLs and queries since the engine last ran, and about how many bytes that takes.
  WTF::Vector<TextChange> text_changes;
  u64 text_changes_size;
  // Their copies that have changed since static code last ran.
  struct ChangedText { JSC::Strong<JSObject> object; WTF::Vector<TextChange> steps; u64 added; B is_whole; };
  WTF::HashMap<u64, ChangedText> changed_texts;
  // Ids of URLs whose changes have been told since they last crossed.
  u32 told_urls[32];
  // That holds for all of a program's copies or for none. See `followed` in engine.js.
  B follows_texts;
  // By the key of a pending promise, the reactions that static code has added since the engine has had a copy. Each run came behind one of the copy's.
  struct Run { u64 behind, length; };
  HashMap<u64, WTF::Vector<Run, 1>> static_reactions;
  B runs_code { false }, keeps_wrappers { false };
  // Whether native code may know where the bytes of a view are.
  B has_addresses { false };
  // See watch_real. A change fires the set of all, and that of the object's group of ids.
  struct Watch { JSC::Weak<JSObject> object; B is_pristine; JSC::ChainedWatchpoint of_all, of_group; };
  struct Watches { JSC::InlineWatchpointSet set { JSC::IsWatched }; std::unique_ptr<Watch> by_id[WATCHES_IN_GROUP]; };
  JSC::InlineWatchpointSet all_watches { JSC::IsWatched };
  WTF::Vector<std::unique_ptr<Watches>> watches;
  WTF::BitVector watched_ids;
  // See changes.h.
  struct Changes* changes { nullptr };
  // See callForTimer.
  u64 timer_depth { ~0ul };
  // Of the handles that are weak keys in the program. Only a search for cycles frees those.
  WTF::BitVector key_ids;
  u64 keys { 0 };
  // See anchor_tied. Each new wrapper adds to the credit.
  B may_tie { false };
  i64 anchor_credit { ANCHOR_CREDIT };
  // The weak maps of engine.js whose entries a new copy gets again.
  JSC::JSCell* own_tables[4] {};
  // Decoding a message can lead to another, which starts behind it.
  WTF::Vector<Item> outgoing, incoming;
  u64 start { 0 }, taken { 0 }, jobs { 0 }, ticks { 0 }, flags { 0 };
  B has_promises { false }, is_tracing { false }, is_answering { false }, has_realms { false };

  HashMap<u32, Constant*> constants;
  struct { P text; Constant* constant; } recent[512] {};
  // By address, since the text may be long.
  HashMap<const void*, u32> atoms;
  // See gifts.h. It is protected until it is sent.
  JSObject* gift { nullptr };
  // The latest result of a deserializer, which is only compared, and the size of what it was made from.
  struct { const void* object; u64 bytes; } deserialized {};
  // The program's process.env, which is no proxy in Bun.
  JSObject* environment { nullptr };
  // See peeking.h.
  V exposed { 0 }, exposed_ids { 0 };
  // Parsers pass the same few long strings over and over. The latest is first.
  struct { P string { nullptr }; String text; } long_strings[4];
  // The second is about what the latest literal takes.
  u64 shared_text_bytes { 0 }, copied_bytes { 0 }, common_pages { 0 }, spared_bytes { 0 };
  HashMap<u64, JSC::Symbol*> symbols;
  HashMap<JSC::Symbol*, i32> symbol_ids;
  HashMap<JSC::Symbol*, String> unsent_symbols;
  // Those of the program. These do not keep them: see unpair_symbols.
  HashMap<u32, Address> own_symbols;
  HashMap<Address, u32> own_symbol_ids;
  u32 last_symbol_id { 0 };
  // See unpair_lost_symbols.
  u32 lasting_symbols { 0 };
  B may_have_lost_symbols { false };

  Hosts hosts;
  WTF::Vector<u32> free_ids;
  // A built-in that has no position yet is a constructor, or has one of these keys.
  WTF::Vector<JSC::Identifier> marks;
  // Some forms of objects that have none. After a collection, another structure may have the id.
  struct Form {
    u32 structure, shape, collection;
    bool operator==(const Form&) const = default;
  };
  WTF::Vector<Form> unmarked;
  WTF::Vector<Weakened> weakened;
  // See weak_trace.
  Vector trace {};
  // The memory behind each of those, its sum, and the least that the sum has been since the last collection for it.
  WTF::Vector<u32> sizes { 0 };
  // See host_access. 0 until it is known.
  WTF::Vector<u8> accesses { 0 };
  u64 held_bytes { 0 }, lasting_bytes { 0 }, sent_bytes { 0 }, engine_bytes { 0 }, sent_objects { 0 }, swept_at { 0 }, dropped_bytes { 0 };
  MonotonicTime next_full_collection;
  // The least that the heap of the engine has been since growth last led to a collection of both.
  u64 relieved_bytes { 0 };
  // Likewise for what its full collections have left.
  u64 surviving_bytes { 0 };

  HashMap<u64, Wrapper> wrappers;
  WTF::Vector<u64> collected;
  // Nothing holds it, so it tells that the collector has run.
  JSC::Weak<JSObject> sentinel;
  // The engine may have a wrapper as a weak key, so one that was sent stays until the turn ends or `collect` runs.
  WTF::Vector<JSC::Strong<JSObject>> recently_sent;
  // See joint.h. The ids of the wrappers that have been made since its last collection.
  struct Joint* joint { nullptr };
  WTF::Vector<i32> young_wrappers;
  // How many of "collected" the program may release at this message.
  i64 releases_left { INT64_MAX };
  // The turn that has replied with its last trace. That says nothing about a later one.
  u64 traced_in { 0 };
  // See expect_realms.
  u64 scripts { 0 }, script_limit { 0 };
  // See `host_stops_loop`.
  u64 late_turns { 0 };
  // See `program_has_room`.
  u64 wanted_room { 0 }, asked_room { 0 };
  // See `guarded_reaction`.
  JSC::NativeExecutable* reactor { nullptr };
  // See stepping.h.
  JSObject *watchers[3] {}, *step_in_form { nullptr };
  u64 form_entries { 0 }, most_form_entries { 0 }, crumbs { 0 }, chunks_to_share { 0 };
  // A chunk that has crossed as a copy and has had no handle since, and what it was given to. The engine's next collection ends it.
  struct Copy { JSObject *view, *entrance; u32 version; B goes_back; } *copies { nullptr }, latest_copy {};
  u64 round { 1 }, depth { 0 }, weight { 0 }, limit { 0 }, page_limit { next_page_limit() };
  Lock lock;
  // The strings and buffers whose bytes the engine uses.
  HashCountedSet<P> shared;
  WTF::Vector<P> released_bytes;
  std::atomic<B> has_released_bytes { false };
  // See share_among_threads.
  HashMap<P, RefPtr<JSC::ArrayBuffer>> waitable;
  // See anchor_wrapper.
  HashMap<u64, JSC::Strong<JSObject>> anchored;
  WTF::Vector<u64> loosened;
  // See keep_addressed. The innermost frame is last.
  struct Addressed { u64 frame, returns_to, site; JSC::Strong<JSObject> buffer; };
  WTF::Vector<Addressed> addressed, addressed_by_modules;
  // See keep_recent_bytes. The keys are the addresses of the bytes.
  struct Storage { RefPtr<JSC::ArrayBuffer> buffer; JSC::Strong<JSObject> view; };
  HashMap<void*, Storage> recent_bytes, earlier_bytes;
  u64 recent_size { 0 };
};
static Bridge* the_bridge;
RARE void make_bridge(void) { the_bridge = new Bridge; }
#define BRIDGE (*the_bridge)
#define PART(name) BRIDGE.parts[(int)Part::name]
static JSC::JSObject* native_hooks(void) { return PART(NativeHooks); }
INLINE u64 table_key(i32 id) { return (u32)id + 1ul; }

template<typename Unit, B may_fail = false> static String copy_for_engine(P s) {
  constexpr u64 PIECE = 1024;
  if (LEN(s) <= PIECE) return String(std::span((const Unit*)DATA(s), LEN(s)));
  std::span<Unit> units;
  String copy = may_fail ? String::tryCreateUninitialized(LEN(s), units) : String::createUninitialized(LEN(s), units);
  if (may_fail && copy.isNull()) return copy;
  P to = (P)units.data(), from = DATA(s);
  // On AMD, the instruction that libc uses for long copies takes 16 times as long if the target is a few bytes further into its page.
  // That is so whenever both strings have pages of their own, since the engine's header is longer.
  u64 size = units.size_bytes(), step = ((u64)to - (u64)from) % 4096 < 64 ? PIECE : size;
  for (u64 at = 0; at < size; at += step) memcpy(to + at, from + at, std::min(step, size - at));
  return copy;
}
static String text_of(P s) { return flatten(s), IS_WIDE(s) ? copy_for_engine<char16_t>(s) : copy_for_engine<Latin1Character>(s); }
// Null if there is no memory for a long one.
RARE String try_text_of(P s) { return flatten(s), IS_WIDE(s) ? copy_for_engine<char16_t, true>(s) : copy_for_engine<Latin1Character, true>(s); }
static P str_of(StringView text) {
  if (text.isEmpty()) return EMPTY;
  P s = str_new(text.length(), !text.is8Bit());
  copy_bytes(DATA(s), (P)text.rawCharacters(), text.sizeInBytes());
  return s;
}
INLINE P characters_of(const String& text) { return text.is8Bit() ? (P)text.span8().data() : (P)text.span16().data(); }
// Some only point at memory that is not theirs.
static B keeps_characters(const String& text) {
  auto* impl = text.impl();
  if (impl->isSubString()) return keeps_characters(*(StringImpl**)((P)impl + StringImpl::headerSize<StringImpl*>()));
  return impl->bufferOwnership() != StringImpl::BufferInternal || (u64)(characters_of(text) - (P)impl) <= sizeof *impl;
}
INLINE B is_last_owner(const String& text) {
  auto& impl = *text.impl();
  return impl.hasOneRef() && !impl.isExternal() && !impl.isSubString() && !impl.isAtom() && keeps_characters(text);
}
// Of what a native has made. Nothing may read that afterwards.
RARE P str_of_spent(String&& given) {
  String text = WTF::move(given);
  P from = characters_of(text);
  if (!is_much(text.sizeInBytes()) || !is_last_owner(text) || !mi_is_in_heap_region(from)) return str_of(text);
  P s = str_new(text.length(), !text.is8Bit());
  return copy_for_good(DATA(s), from, text.sizeInBytes()), s;
}
INLINE P take_text(String& text) { return UNLIKELY(text.length() > HUGE_TEXT) ? str_of_spent(WTF::move(text)) : str_of(text); }
INLINE B copies_form_entry(void) { return LIKELY(BRIDGE.form_entries <= BRIDGE.most_form_entries) || sure_page_limit() > state.used_pages + 2 * LOWER_PAGES; }
RARE P twin_of(const String&);
// See common_text.h.
static B crosses_in_common(P, B is_shared_anyway);
static String common_text(P);
static P string_in_common(StringView);
static void release_common(P owner);
RARE void purge_common_room(void);
static u64 pages_of_program(void);
RARE void flatten_in_common(JSC::JSRopeString*);
// A string with the same memory, or null.
INLINE P str_without_copy(StringImpl& text) {
  return (may_be_common(text.length(), !text.is8Bit()) ? string_in_common(text) : nullptr) ?: is_much(text.length() << !text.is8Bit()) ? twin_of(&text) : nullptr;
}
// Of a string that something else keeps.
INLINE P str_of_kept(StringImpl& text) { return str_without_copy(text) ?: str_of(text); }
static JSValue call_part(JSObject* f, const JSC::ArgList& args) { return JSC::call(BRIDGE.realm, f, JSC::getCallData(f), JSC::jsUndefined(), args); }
static JSValue call_part(JSObject* f, std::initializer_list<JSValue> values) {
  JSC::MarkedArgumentBuffer args;
  for (JSValue value : values) args.append(value);
  return call_part(f, args);
}
// The thread's CPU time when a built-in first saw the current timeout of node:vm, or 0.
static i64 late_since;
// Few turns of a loop may take long. What the system library has left to do does not.
RARE B is_overdue(void) {
  timespec time;
  clock_gettime(CLOCK_THREAD_CPUTIME_ID, &time);
  i64 now = time.tv_sec * 1000 + time.tv_nsec / 1000000 + 1;
  late_since = late_since ?: now;
  return now - late_since > 200 && (late_since = 0, true);
}
// Whether the program's code has the checks at which a timeout of node:vm stops it.
static B allows_timeouts;
// Whether a script of node:vm may have the copy of a date.
static B shares_dates;
static void host_allow_timeouts(void) { allows_timeouts = true; }
static void expect_realms(B has_timeout) {
  if (B refuses = has_timeout && !allows_timeouts; refuses || !BRIDGE.has_realms) call_part(PART(ExpectRealms), { JSC::jsBoolean(refuses) });
  // A wrapper may hold a whole context, which would get old in the engine's next collection. So a joint one comes first.
  if (BRIDGE.keeps_wrappers && ++BRIDGE.scripts > 3 && BRIDGE.limit != UINT64_MAX && BRIDGE.realm->vm().heap.totalBytesAllocated() > BRIDGE.script_limit) BRIDGE.limit = 0;
}

// Tables

OUTLINE Bridge::Constant* find_constant(P s) {
  if (auto* known = BRIDGE.constants.get(P_R(s))) return known;
  auto& vm = BRIDGE.realm->vm();
  AtomString text(text_of(s));
  JSC::Strong<JSC::JSString> string(vm, JSC::jsString(vm, text.string()));
  BRIDGE.atoms.add(string->tryGetValueImpl(), P_R(s));
  return BRIDGE.constants.add(P_R(s), new Bridge::Constant { string, (Word)(std::ranges::find_if(WORDS, [&](auto word) { return text == word; }) - WORDS), {} }).iterator->value;
}
INLINE Bridge::Constant& constant(P s) {
  auto& entry = BRIDGE.recent[P_R(s) / 4 % std::size(BRIDGE.recent)];
  if (UNLIKELY(entry.text != s)) entry = { s, find_constant(s) };
  return *entry.constant;
}
// A handler has the id and the wrapper in its first two slots. The guard reads the other two.
static JSObject* handler_of(JSObject* o) {
  if (o->type() == JSC::ProxyObjectType) {
  } else if (o->classInfo() == StaticTierArray::info()) o = StaticTierArray::proxyOf(o);
  else if (o->classInfo() == StaticTierError::info()) o = StaticTierError::proxyOf(o);
  else return nullptr;
  JSValue handler = uncheckedDowncast<JSC::ProxyObject>(o)->handler();
  return handler.isObject() && JSC::asObject(handler)->getPrototypeDirect() == PART(Traps) ? JSC::asObject(handler) : nullptr;
}
static B has_likeness(JSObject* o) { return handler_of(o) || o == BRIDGE.environment; }
// Undefined for an object of the engine.
static JSValue static_id(JSObject* o) {
  JSObject* handler = handler_of(o);
  return handler ? handler->getDirect(0) : uncheckedDowncast<JSC::JSWeakMap>(PART(Copies))->get(o);
}
static JSObject* hold_wrapper(Bridge::Wrapper& entry) {
  JSObject* o = entry.object.get();
  if (o && entry.round != BRIDGE.round) entry.round = BRIDGE.round, BRIDGE.recently_sent.constructAndAppend(BRIDGE.realm->vm(), o);
  return entry.is_new = false, o;
}
// An addon has tied something to it, and would free that with it. So it stays until `mirror` finds that its object has no other owner.
static void anchor_wrapper(JSObject* o) {
  JSValue id = static_id(o);
  if (!id.isNumber()) return;
  if (auto found = BRIDGE.wrappers.find(table_key(id.asNumber())); found != BRIDGE.wrappers.end() && found->value.object.get() == o) BRIDGE.anchored.set(found->key, JSC::Strong<JSObject>(o->vm(), o));
}
static u64 engine_size(void) {
  auto& heap = BRIDGE.realm->vm().heap;
  return heap.objectSpace().capacity() + heap.extraMemorySize();
}
// A wrapper that stays as long as its object can hold a whole context, and its weight does not show that.
static B has_engine_grown(void) {
  u64 bytes = engine_size();
  BRIDGE.relieved_bytes = std::min(BRIDGE.relieved_bytes, bytes);
  return bytes > 2 * BRIDGE.relieved_bytes + (pages_of_program() + SPARE_PAGES) * PAGE;
}
// Nor does the weight of a cycle show how much of the engine's heap it holds. That survives the engine's own collections.
static B have_survivors_grown(void) {
  u64 bytes = BRIDGE.realm->vm().heap.sizeAfterLastFullCollection();
  BRIDGE.surviving_bytes = std::min(BRIDGE.surviving_bytes, bytes);
  return bytes > 2 * BRIDGE.surviving_bytes + (pages_of_program() + SPARE_PAGES / 4) * PAGE;
}
// The size of an object does not tell what it leads to, so the growth of the engine's heap counts too.
static B is_sweep_due(void) {
  u64 bytes = engine_size();
  BRIDGE.engine_bytes = std::min(BRIDGE.engine_bytes, bytes);
  // Next to several collections, one more costs little. The objects may have descriptors.
  B is_cheap = ++BRIDGE.sent_objects > 32 + (BRIDGE.hosts.size() < 1 << 18 ? BRIDGE.hosts.size() / 4 : 2 * BRIDGE.hosts.size()) && collections > BRIDGE.swept_at + 4;
  if (!is_cheap && BRIDGE.sent_bytes <= 16 << 20 && bytes <= BRIDGE.engine_bytes + BRIDGE.engine_bytes / 8 + (16 << 20) + 16 * BRIDGE.hosts.size()) return false;
  return BRIDGE.sent_bytes = BRIDGE.sent_objects = 0, BRIDGE.swept_at = collections, BRIDGE.engine_bytes = bytes, true;
}
static void end_round(void) { BRIDGE.round++, BRIDGE.recently_sent.shrink(0); }
static void hold_all(void) { for (auto& entry : BRIDGE.wrappers.values()) hold_wrapper(entry); }
// `deref` would keep the target for the rest of the turn. Only an explicit instantiation may name the private member.
JSC::JSCell* target_of(JSC::JSWeakObjectRef*);
template<auto member> struct WeakTarget { friend JSC::JSCell* target_of(JSC::JSWeakObjectRef* ref) { return (ref->*member).get(); } };
template struct WeakTarget<&JSC::JSWeakObjectRef::m_value>;
// Visits what the engine's objects hold weakly. Returns about how many there are. If that is over "most", it has left some out.
static i64 each_weak_key(auto visit, i64 most = MAX_WEAK_KEYS) {
  auto& heap = BRIDGE.realm->vm().heap;
  JSC::DeferGCForAWhile deferred(BRIDGE.realm->vm());
  JSC::HeapIterationScope scope(heap);
  i64 left = most;
  auto each = [&](JSC::IsoSubspace* space, auto read) {
    if (space) space->forEachLiveCell([&](JSC::HeapCell* cell, JSC::HeapCell::Kind) { if ((left -= 4) >= 0) read(static_cast<JSC::JSCell*>(cell)); });
  };
  auto read_table = [&](auto* table, u32 stride) {
    if (!table->size() || (left -= table->size()) < 0) return;
    JSC::MarkedArgumentBuffer entries;
    if (table->takeSnapshot(entries); entries.hasOverflowed()) die("out of memory");
    for (u32 n = 0; n < entries.size(); n += stride) visit(entries.at(n).asCell());
  };
  constexpr auto IF_MADE = JSC::SubspaceAccess::Concurrently;
  each(heap.weakObjectRefSpace<IF_MADE>(), [&](JSC::JSCell* cell) { if (auto* target = target_of(static_cast<JSC::JSWeakObjectRef*>(cell))) visit(target); });
  each(heap.weakMapSpace<IF_MADE>(), [&](JSC::JSCell* cell) { if (!std::ranges::count(BRIDGE.own_tables, cell)) read_table(static_cast<JSC::JSWeakMap*>(cell), 2); });
  each(heap.weakSetSpace<IF_MADE>(), [&](JSC::JSCell* cell) { read_table(static_cast<JSC::JSWeakSet*>(cell), 1); });
  each(heap.finalizationRegistrySpace<IF_MADE>(), [&](JSC::JSCell* cell) {
    auto* registry = static_cast<JSC::JSFinalizationRegistry*>(cell);
    for (auto& entry : registry->liveRegistrations(Locker { cell->cellLock() }))
      if (left--, visit(entry.target); entry.unregisterToken) visit(entry.unregisterToken);
    // Until the callback runs, a token can still cancel it.
    for (auto& entry : registry->deadRegistrations(Locker { cell->cellLock() }))
      if (left--; entry.unregisterToken) visit(entry.unregisterToken);
  });
  return most - left;
}
// If a URL and its query both have a copy, one is the `searchParams` of the other, and "times" leads back. Their changes are all told as the URL's.
static JSObject* url_of_query(JSObject* query) { return uncheckedDowncast<JSC::JSWeakMap>(PART(Times))->get(query).getObject(); }
// A private field changes the structure. That of an error has changed once from the start.
INLINE B has_changed(JSC::Structure* s) { return s->didTransition() && s->previousID() != BRIDGE.error_structure; }
// Code may tie something to a wrapper, as a weak key or as the private field of a subclass. Once there is any but Bun's own, all wrappers are held between the bridge's own collections.
// This comes before each of those, so that it only takes the others. If they cannot be told apart cheaply, joint.h takes over.
RARE void anchor_tied(void) {
  if (!BRIDGE.may_tie || BRIDGE.keeps_wrappers) return;
  i64 before = BRIDGE.anchored.size();
  using Bun::Bindgen::Generated::JSURL, Bun::Bindgen::Generated::JSURLSearchParams;
  B has_queries = false;
  i64 keys = each_weak_key([&](JSC::JSCell* key) {
    has_queries |= key->inherits<JSURLSearchParams>();
    // It may be a likeness.
    if (JSValue id = key->isObject() ? static_id(JSC::asObject(key)) : JSC::jsUndefined(); id.isNumber())
      if (auto found = BRIDGE.wrappers.find(table_key(id.asNumber())); found != BRIDGE.wrappers.end() && found->value.object) anchor_wrapper(found->value.object.get());
  });
  auto& vm = BRIDGE.realm->vm();
  JSC::DeferGCForAWhile deferred(vm);
  // Code may keep only the query of a URL. So that gets a link back, which is its only expected change.
  auto& link = WebCore::builtinNames(vm).urlPrivateName();
  auto link_query = [&](JSObject* query, JSURL* url) {
    auto* s = query->structure();
    if (!s->didTransition()) return query->putDirect(vm, link, url), true;
    return s->transitionPropertyName() == link.impl();
  };
  // A copy may own a key, such as the `searchParams` of a URL. The buffer of a view has its own entry.
  auto may_own_key = [&](JSObject* o, JSC::JSType type) {
    if (handler_of(o) || JSC::isTypedArrayTypeIncludingDataView(type) || type == JSC::ArrayBufferType || type == JSC::JSDateType || type == JSC::JSPromiseType || type == JSC::RegExpObjectType) return false;
    auto* url = dynamicDowncast<JSURL>(o);
    return url ? url->m_searchParams && !url_of_query(url->m_searchParams.get()) && (has_queries || !link_query(url->m_searchParams.get(), url)) : !o->inherits<JSURLSearchParams>();
  };
  for (auto& entry : BRIDGE.wrappers.values()) if (JSObject* o = entry.object.get(); o && (may_own_key(o, o->type()) || has_changed(o->structure()))) anchor_wrapper(o);
  // Only a full collection takes an anchored one. If that is over a quarter of them, joint collections cost less.
  // It also does if many keys are read for each few new wrappers, as when those are heavy.
  BRIDGE.anchor_credit = std::min(BRIDGE.anchor_credit - 4 * (BRIDGE.anchored.size() - before) - keys / 32, ANCHOR_CREDIT);
  BRIDGE.keeps_wrappers = keys > MAX_WEAK_KEYS || BRIDGE.anchor_credit < 0;
}
static JSObject* wrapper_at(i32 id) {
  auto found = BRIDGE.wrappers.find(table_key(id));
  return found == BRIDGE.wrappers.end() ? nullptr : hold_wrapper(found->value);
}
// For a look at it, which does not keep it.
static JSObject* peek_at_wrapper(i32 id) {
  auto found = BRIDGE.wrappers.find(table_key(id));
  return found == BRIDGE.wrappers.end() ? nullptr : found->value.object.get();
}
static JSC::JSPromise* pending_promise(JSObject* o) {
  auto* promise = o ? dynamicDowncast<JSC::JSPromise>(o) : nullptr;
  return promise && promise->status() == JSC::JSPromise::Status::Pending ? promise : nullptr;
}
// That of a callable proxy, but a call needs no trap, no list of arguments and no second entry into the engine.
namespace Binding { static JSC::EncodedJSValue JSC_HOST_CALL_ATTRIBUTES call_wrapper(JSC::JSGlobalObject*, JSC::CallFrame*); }
RARE JSC::Structure* new_function_structure(JSC::Structure* usual) {
  auto* info = new JSC::ClassInfo(*JSC::ProxyObject::info());
  info->parentClass = JSC::ProxyObject::info();
  info->methodTable.getCallData = [](JSC::JSCell* cell) {
    auto data = JSC::ProxyObject::info()->methodTable.getCallData(cell);
    if (LIKELY(!uncheckedDowncast<JSC::ProxyObject>(cell)->isRevoked())) data.native.function = Binding::call_wrapper;
    return data;
  };
  BRIDGE.function_structure = JSC::Structure::create(usual->vm(), BRIDGE.realm, usual->storedPrototype(), usual->typeInfo(), BRIDGE.function_info = info, usual->indexingModeIncludingHistory());
  return JSC::gcProtect(BRIDGE.function_structure), BRIDGE.function_structure;
}
static JSObject* new_wrapper(JSObject* target, i32 id, B is_error = false) {
  auto& vm = BRIDGE.realm->vm();
  auto scope = DECLARE_THROW_SCOPE(vm);
  JSObject* handler = JSC::constructEmptyObject(vm, BRIDGE.handler_structure);
  handler->putDirectOffset(vm, 0, JSC::jsNumber(id));
  handler->putDirectOffset(vm, 1, JSC::jsUndefined());
  handler->putDirectOffset(vm, 2, JSC::jsUndefined());
  handler->putDirectOffset(vm, 3, JSC::jsNumber(0));
  auto* proxy = JSC::ProxyObject::create(BRIDGE.realm, target, handler);
  RETURN_IF_EXCEPTION(scope, nullptr);
  if (id >= 0 && !BRIDGE.is_tracing && proxy->isCallable()) proxy->setStructureIDDirectly((BRIDGE.function_structure ?: new_function_structure(proxy->structure()))->id());
  JSObject* wrapper = JSC::isJSArray(target) ? (JSObject*)StaticTierArray::create(vm, BRIDGE.array_structure, proxy) : proxy;
  if (is_error) wrapper = StaticTierError::create(vm, BRIDGE.error_structure, proxy);
  handler->putDirectOffset(vm, 1, wrapper);
  return wrapper;
}
// A wrapper keeps its likeness, and as much in the static heap.
OUTLINE void weigh_copy(i32 id) {
  u64 weight = WRAPPER_BYTES + std::exchange(BRIDGE.copied_bytes, 0);
  if (auto found = BRIDGE.wrappers.find(table_key(id)); found != BRIDGE.wrappers.end()) BRIDGE.weight += weight - std::exchange(found->value.weight, weight);
}
RARE void release_waitable(void);
RARE void find_collected(void) {
  if (BRIDGE.waitable.size()) release_waitable();
  BRIDGE.sentinel = JSC::Weak<JSObject>(JSC::constructEmptyObject(BRIDGE.realm));
  BRIDGE.collected.shrink(0);
  for (auto& [key, wrapper] : BRIDGE.wrappers) if (!wrapper.object) BRIDGE.collected.append(key);
}
// See weak.h.
static void drop_loose_targets(std::span<const u8> is_alive);
// See joint.h.
static u64 collect_jointly(B is_full, B at_once);
static i64 marking_work(void);
OUTLINE B provokes_joint(void);
// See webassembly.h.
struct Marker;
namespace WebAssembly {
static struct World* world;
inline namespace Exported {
RARE UNSANITIZED void mark_running_wasm(Marker&);
RARE i64 review_wasm(Marker&);
static u64 pages_of_windows(void);
RARE void follow_wasm_tables(void);
RARE Ref<JSC::ArrayBuffer> share_wasm_bytes(P bytes, Ref<JSC::ArrayBuffer>&&);
static JSValue real_wasm_memory(JSC::JSGlobalObject*, u64 address);
}
}
using namespace WebAssembly::Exported;
#define HAS_WASM UNLIKELY(WebAssembly::world)
extern "C" size_t Bun__StaticWeb__contentSize(JSC::EncodedJSValue, size_t last = SIZE_MAX);
static u64 bytes_behind(JSObject* o) {
  // A memory of WebAssembly has a new buffer each time that it grows, and a collection would free none of it.
  auto is_large_memory = [](JSC::ArrayBuffer* buffer) { return buffer->isWasmMemory() && buffer->byteLength() > MAX_LENGTH; };
  if (auto* view = dynamicDowncast<JSC::JSArrayBufferView>(o)) return HAS_WASM && view->hasArrayBuffer() && is_large_memory(view->possiblySharedBuffer()) ? 0 : view->byteLength();
  if (auto* buffer = dynamicDowncast<JSC::JSArrayBuffer>(o)) return HAS_WASM && is_large_memory(buffer->impl()) ? 0 : buffer->impl()->byteLength();
  // Such as a Blob.
  if (o->type() <= JSC::LastJSCObjectType) return 0;
  return std::max(o->estimatedSizeInBytes(BRIDGE.realm->vm()), Bun__StaticWeb__contentSize(JSValue::encode(o)));
}
// In place of an access, for a small view among very many handles. It is hardly ever part of a cycle, so it is no reason to look for those.
constexpr u8 CRUMB = 255;
INLINE B is_crumb(u64 id) { return BRIDGE.accesses[id] == CRUMB; }
INLINE u64 host_weight(u64 id) { return (is_crumb(id) ? 0 : WRAPPER_BYTES / 4) + BRIDGE.sizes[id] / 16 + BRIDGE.watched_ids.get(id) * WRAPPER_BYTES / 2; }
INLINE void note_crumb(u32 id) {
  BRIDGE.accesses[id] = CRUMB;
  if (++BRIDGE.crumbs > (STRESSING ? 16 : 1 << 17) && --BRIDGE.hosts.skipped < 0) BRIDGE.hosts.newcomers.append(id);
}
RARE void park_newcomers(void);
static i32 host_id(JSObject* o) {
  if (i32 known = BRIDGE.hosts.id_of(o)) return known;
  if (BRIDGE.free_ids.isEmpty()) BRIDGE.free_ids.append(BRIDGE.hosts.size()), BRIDGE.hosts.add_slot(), BRIDGE.sizes.append(0), BRIDGE.accesses.append(0);
  i32 id = BRIDGE.free_ids.takeLast();
  BRIDGE.hosts.set(id, o), BRIDGE.accesses[id] = 0;
  u32 size = BRIDGE.sizes[id] = std::min<u64>(o == BRIDGE.deserialized.object ? std::exchange(BRIDGE.deserialized, {}).bytes : bytes_behind(o), UINT32_MAX);
  if (UNLIKELY(BRIDGE.hosts.size() - BRIDGE.free_ids.size() > (STRESSING ? 64 : 1 << 16)) && o->type() == JSC::Uint8ArrayType && size <= Hosts::MAX_PARKED) note_crumb(id);
  BRIDGE.sent_bytes += size, BRIDGE.held_bytes += size, BRIDGE.weight += host_weight(id);
  return id;
}
// See stepping.h.
static void note_copy(JSObject* view, JSObject* entrance), offer_copy(JSValue chunk, JSValue consumer);
static B put_copy(JSObject*);
static void unpair_lost_symbols(void);
static i32 new_symbol_id(void) {
  u32& id = BRIDGE.last_symbol_id;
  do id = id % INT32_MAX + 1;
  while (BRIDGE.symbols.contains(table_key(id)) || BRIDGE.own_symbols.contains(id));
  return id;
}
static void add_symbol(JSC::Symbol* symbol, i32 id) {
  JSC::gcProtect(symbol);
  BRIDGE.symbols.set(table_key(id), symbol);
  BRIDGE.symbol_ids.set(symbol, id);
}
// The engine may destroy a buffer or a string on any thread.
static void release_later(P owner) {
  Locker locker(BRIDGE.lock);
  BRIDGE.released_bytes.append(owner);
  BRIDGE.has_released_bytes = true;
}
INLINE void note_shared(P owner) { BRIDGE.shared.add(owner); }
static String share_text(P s, B counts = true) {
  P owner = EXTRA(unowned(s)) & VIEW ? R_P(OWNER(s)) : s;
  auto share = [&](auto* units) -> String { return WTF::ExternalStringImpl::create(std::span(units, LEN(s)), owner, [](void* owner, void*, unsigned) { release_later((P)owner); }); };
  if (counts) BRIDGE.shared_text_bytes += LEN(s) << IS_WIDE(s);
  return note_shared(owner), IS_WIDE(s) ? share((const char16_t*)DATA(s)) : share((const Latin1Character*)DATA(s));
}
static void forget_long(auto& entry) { entry.text = {}, entry.string = nullptr; }
static Ref<JSC::ArrayBuffer> buffer_around(P bytes) {
  note_shared(bytes);
  return JSC::ArrayBuffer::createFromBytes({ (const u8*)BYTES_OF(bytes), LEN(bytes) }, createSharedTask<void(void*)>([bytes](void*) { release_later(bytes); }));
}
// As the contents of a SharedArrayBuffer end, the engine forgets all that waits at their addresses. So there are never two for the same bytes,
// and they outlast their wrappers while another thread has them or anything waits there.
RARE Ref<JSC::ArrayBuffer> share_among_threads(P bytes) {
  auto& kept = BRIDGE.waitable.add(bytes, nullptr).iterator->value;
  if (!kept) (kept = buffer_around(bytes))->makeShared();
  JSC::ArrayBufferContents contents;
  return kept->shareWith(contents), JSC::ArrayBuffer::create(WTF::move(contents));
}
// The public methods only tell of one address at a time.
WTF::Vector<P> awaited_addresses(void);
template<auto lock, auto lists> struct Waiters {
  friend WTF::Vector<P> awaited_addresses(void) {
    auto& manager = JSC::WaiterListManager::singleton();
    WTF::Vector<P> addresses;
    for (Locker all(manager.*lock); auto& entry : manager.*lists)
      if (Locker one(entry.value->lock); entry.value->size()) addresses.append((P)entry.key);
    return std::ranges::sort(addresses), addresses;
  }
};
template struct Waiters<&JSC::WaiterListManager::m_waiterListsLock, &JSC::WaiterListManager::m_waiterLists>;
RARE void release_waitable(void) {
  auto awaited = awaited_addresses();
  BRIDGE.waitable.removeIf([&](auto& entry) {
    auto* contents = UNTYPED(JSC::SharedArrayBufferContents*, (P)entry.value.get() + JSC::ArrayBuffer::offsetOfShared());
    auto next = std::ranges::lower_bound(awaited, (P)entry.value->data());
    return contents->hasOneRef() && (next == awaited.end() || *next >= (P)entry.value->data() + entry.value->byteLength());
  });
}
// See pressure.h.
static B is_near_limit(void);
static JSObject* share_bytes(P bytes, B is_shared) {
  auto buffer = is_shared ? share_among_threads(bytes) : buffer_around(bytes);
  if (HAS_WASM && !owns_bytes(bytes)) buffer = share_wasm_bytes(bytes, WTF::move(buffer));
  auto* structure = BRIDGE.realm->arrayBufferStructure(buffer->sharingMode());
  // Near the limit, each collection that the engine starts is a full one, and its heap is so small that a few buffers start one. Their weight counts anyway.
  u64 uncounted = is_near_limit() ? buffer->byteLength() : 0;
  return JSC::JSArrayBuffer::create(BRIDGE.realm->vm(), structure, WTF::move(buffer), uncounted);
}

// Detaches a buffer and gives its storage to an empty one, unless the engine may still be using that.
static B dyn_transfer(P to, P bytes, u64 epoch) {
  if (TAG(to) != BYTES_TAG || TAG(bytes) != BYTES_TAG || !owns_bytes(bytes) || is_prebuilding) return false;
  if (the_bridge && BRIDGE.shared.contains(bytes)) return false;
  u32 size = LEN(bytes);
  dyn_detach(bytes, epoch);
  LEN(bytes) = size, bytes_adopt(to, bytes, 1), LEN(bytes) = 0, keep_data(bytes);
  return true;
}

INLINE B is_job_of_pause(void) { return !BRIDGE.depth && Natives::Guest::isPaused(); }
OUTLINE void note_kept_buffer(i32 id) {
  if (BRIDGE.kept_by_jobs.size() > 2 * BRIDGE.wrappers.size()) BRIDGE.kept_by_jobs.removeIf([](u64 key) { return !BRIDGE.wrappers.contains(key); });
  BRIDGE.kept_by_jobs.add(table_key(id));
}
// JSWrapperObject has no ClassInfo of its own, so `inherits` would take any object for one.
extern "C" bool JSC__JSWrapperObject__isInstance(JSC::EncodedJSValue);
// Whether it is a copy whose properties a script may have changed. A twin and a likeness have an id too, but the engine has made their members.
static B may_have_properties(JSObject* o) {
  if (!o->structure()->didTransition()) return false;
  auto type = o->type();
  B is_copied = JSC::isTypedArrayTypeIncludingDataView(type) || type == JSC::ArrayBufferType || type == JSC::JSPromiseType || type == JSC::JSDateType || type == JSC::RegExpObjectType
    || type > JSC::LastJSCObjectType || o->inherits<Bun::Bindgen::Generated::JSTextEncoder>() || JSC__JSWrapperObject__isInstance(JSValue::encode(o));
  JSValue id = is_copied ? uncheckedDowncast<JSC::JSWeakMap>(PART(Copies))->get(o) : JSC::jsUndefined();
  return id.isNumber() && id.asNumber() > 0;
}
// Static code gets what has changed in the copies since those marks.
OUTLINE void reclaim(u64 lent, u64 loans) {
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  BRIDGE.depth++;
  if (BRIDGE.lent > lent) call_part(PART(Reclaim), { JSC::jsNumber(lent), JSC::jsNumber(BRIDGE.lent) });
  for (u64 n = loans, end = BRIDGE.loans.size(); scope.clearExceptionExceptTermination() && n < end; n++)
    if (JSObject* o = wrapper_at(BRIDGE.loans[n]); o && o->type() == JSC::ArrayBufferType && uncheckedDowncast<JSC::JSArrayBuffer>(o)->impl()->isDetached()) call_part(PART(GiveBack), { o });
    else if (o && may_have_properties(o)) call_part(PART(Update), { o, JSC::jsNumber(0), JSC::jsBoolean(true) });
  BRIDGE.depth--, BRIDGE.lent = lent, BRIDGE.loans.shrink(loans);
}
// Returns whether it has been fired, and makes it valid again.
static B take_firing(JSC::InlineWatchpointSet& set) { return set.hasBeenInvalidated() && (std::destroy_at(&set), std::construct_at(&set, JSC::IsWatched)); }
extern "C" std::atomic<bool> Bun__StaticTier__changesStructures;
// A script may change the properties of the engine's object for a static one. It then leaves its structure.
// That is the one of its class for as long as no object has left that, and after that one of its own.
static void watch_real(JSObject* o, u32 id) {
  auto& vm = BRIDGE.realm->vm();
  B is_first = !o->structure()->didTransition();
  if (o->structure()->isDictionary()) o->flattenDictionaryObject(vm);
  if (!is_first || !o->structure()->transitionWatchpointSetIsStillValid()) {
    Bun__StaticTier__changesStructures.store(true, std::memory_order_relaxed);
    o->convertToDictionary(vm), o->flattenDictionaryObject(vm);
    // That takes far more than the object does.
    BRIDGE.weight -= host_weight(id), BRIDGE.watched_ids.set(id), BRIDGE.weight += host_weight(id);
  }
  if (BRIDGE.watches.size() <= id / WATCHES_IN_GROUP) BRIDGE.watches.grow(id / WATCHES_IN_GROUP + 1);
  auto& group = BRIDGE.watches[id / WATCHES_IN_GROUP];
  if (!group) group.reset(new Bridge::Watches);
  // A watchpoint cannot be made for a set that has been fired.
  B was_any = take_firing(BRIDGE.all_watches), was_in_group = take_firing(group->set);
  auto* watch = new Bridge::Watch { JSC::Weak(o), is_first, { BRIDGE.realm, BRIDGE.all_watches }, { BRIDGE.realm, group->set } };
  group->by_id[id % WATCHES_IN_GROUP].reset(watch);
  o->structure()->addTransitionWatchpoint(&watch->of_all), o->structure()->addTransitionWatchpoint(&watch->of_group);
  if (was_any) BRIDGE.all_watches.fireAll(vm, "changed");
  if (was_in_group) group->set.fireAll(vm, "changed");
}
// Static code takes over what has changed in those.
OUTLINE void adopt_changes(void) {
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  if (scope.exception()) return;
  JSC::MarkedArgumentBuffer changed;
  take_firing(BRIDGE.all_watches);
  for (auto& group : BRIDGE.watches) {
    if (!group || !take_firing(group->set)) continue;
    for (auto& watch : group->by_id) {
      if (!watch || watch->of_all.isOnList()) continue;
      if (watch->object) changed.append(watch->object.get());
      watch = nullptr;
    }
  }
  BRIDGE.depth++;
  for (u64 n = 0; n < changed.size(); n++) {
    if (!scope.exception() && changed.at(n).asCell()->structure()->didTransition()) call_part(PART(Adopt), { changed.at(n) }), scope.clearExceptionExceptTermination();
    if (i32 id = BRIDGE.hosts.id_of(JSC::asObject(changed.at(n))); id > 0) watch_real(JSC::asObject(changed.at(n)), id);
  }
  BRIDGE.depth--;
}
// Whether it would still have the structure of its class, but for watch_real.
static B is_pristine(JSObject* o) {
  u32 id = BRIDGE.hosts.id_of(o), group = id / WATCHES_IN_GROUP;
  auto* watch = group < BRIDGE.watches.size() && BRIDGE.watches[group] ? BRIDGE.watches[group]->by_id[id % WATCHES_IN_GROUP].get() : nullptr;
  return watch && watch->object.get() == o && watch->is_pristine && watch->of_all.isOnList();
}
// Whether it is a copy with something that its object lacks. For a URL or a query, only engine.js can tell.
static B may_be_ahead(JSObject* o) {
  JSValue sent = uncheckedDowncast<JSC::JSWeakMap>(PART(Times))->get(o);
  if (sent.isUndefined()) return false;
  if (o->type() != JSC::JSDateType) return o->type() != JSC::RegExpObjectType || uncheckedDowncast<JSC::RegExpObject>(o)->getLastIndex() != sent;
  f64 now = uncheckedDowncast<JSC::DateInstance>(o)->internalNumber();
  return now != sent.asNumber() && !(std::isnan(now) && std::isnan(sent.asNumber()));
}
// A script may have changed a copy that it hands back.
OUTLINE void update_original(JSObject* o) {
  using Bun::Bindgen::Generated::JSURL, Bun::Bindgen::Generated::JSURLSearchParams;
  // As in STATEFUL of engine.js.
  i32 kind = o->type() == JSC::JSDateType ? 1 : o->type() == JSC::RegExpObjectType ? 2 : o->type() <= JSC::LastJSCObjectType ? 0 : o->inherits<JSURL>() ? 3 : o->inherits<JSURLSearchParams>() ? 4 : 0;
  B is_ahead = kind && (kind == 1 || BRIDGE.has_realms) && (kind < 3 || !BRIDGE.follows_texts) && may_be_ahead(o), has_properties = may_have_properties(o);
  if (!is_ahead && !has_properties) return;
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  if (scope.exception()) return;
  BRIDGE.depth++, call_part(PART(Update), { o, JSC::jsNumber(is_ahead * kind), JSC::jsBoolean(has_properties) }), BRIDGE.depth--;
  scope.clearExceptionExceptTermination();
}
// See StaticId in DOMURL.rs. No script can run here, and nothing may be allocated in the engine's heap.
static Bridge::ChangedText* changed_text(u32 id) {
  JSObject* o = peek_at_wrapper(id);
  if (!o) return nullptr;
  auto& change = BRIDGE.changed_texts.add(table_key(id), Bridge::ChangedText {}).iterator->value;
  if (!change.object) change.object.set(o->vm(), o);
  return &change;
}
// Those of a URL and of its query, or of a query.
static std::pair<void*, void*> payloads_of_text(JSValue copy) {
  using Bun::Bindgen::Generated::JSURL, Bun::Bindgen::Generated::JSURLSearchParams;
  auto* url = dynamicDowncast<JSURL>(copy);
  auto* query = !url ? dynamicDowncast<JSURLSearchParams>(copy) : url->m_searchParams ? dynamicDowncast<JSURLSearchParams>(url->m_searchParams.get()) : nullptr;
  return { url ? url->payload() : nullptr, query ? query->payload() : nullptr };
}
static void note_changed_text(const void* payload, u32 id, u32 kind, StringImpl* name, StringImpl* text, u32 pairs) {
  JSObject* o = peek_at_wrapper(id);
  if (!o) return;
  // A query may outlive its URL, whose id is then used again.
  auto [url, query] = payloads_of_text(o);
  if (payload != url && payload != query) return;
  auto* change = changed_text(id);
  change->added += !kind ? UINT32_MAX : text ? 64ul + name->length() + text->length() : 0;
  // The whole text is quicker than many steps.
  change->is_whole |= !kind || change->steps.size() > std::min(2 + pairs / 2, 256u);
  if (!change->is_whole) change->steps.append(Bridge::TextChange { id, kind, String(name), String(text) });
}
// A change may replace as much as it adds, so the copy is measured each time that its weight seems to have doubled.
static void weigh_text(JSObject* copy, u32 id, u64 added) {
  auto found = BRIDGE.wrappers.find(table_key(id));
  if (found == BRIDGE.wrappers.end() || found->value.object.get() != copy) return;
  u64 weight = found->value.weight + added;
  if (std::bit_width(weight) > std::bit_width(found->value.weight)) weight = WRAPPER_BYTES + std::apply(Bun__StaticTier__sizeOfURL, payloads_of_text(copy));
  BRIDGE.weight += weight - std::exchange(found->value.weight, weight);
}
INLINE u32& told_url(u32 id) { return BRIDGE.told_urls[id % std::size(BRIDGE.told_urls)]; }
static B tells_steps(const Bridge::ChangedText& change, u32 id, B is_url) {
  if (change.is_whole) return false;
  // For steps, static code parses the query of a URL. That only pays if it changes again and again.
  return !is_url || std::exchange(told_url(id), id) == id;
}
static void tell_steps(const Bridge::ChangedText& change);
// What a full stack or a timeout keeps from being told waits for the next switch.
OUTLINE void tell_changed_texts(void) {
  using Bun::Bindgen::Generated::JSURL, Bun::Bindgen::Generated::JSURLSearchParams;
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  if (scope.exception()) return;
  auto all = std::exchange(BRIDGE.changed_texts, {});
  JSObject* gift = std::exchange(BRIDGE.gift, nullptr);
  BRIDGE.depth++;
  // As in STATEFUL of engine.js.
  for (i32 kind : { 3, 4 })
    for (auto& [key, change] : all) {
      JSObject* o = change.object.get();
      if (!o || scope.exception() || !(kind == 3 ? o->inherits<JSURL>() : o->inherits<JSURLSearchParams>())) continue;
      weigh_text(o, key - 1, change.added);
      // Its URL may have crossed since it has changed.
      if (JSObject* url = kind == 4 ? url_of_query(o) : nullptr) call_part(PART(Update), { url, JSC::jsNumber(3), JSC::jsBoolean(false) });
      else if (tells_steps(change, key - 1, kind == 3)) tell_steps(change);
      else call_part(PART(Update), { o, JSC::jsNumber(kind), JSC::jsBoolean(false) });
      if (!scope.exception()) change.object.clear();
      scope.clearExceptionExceptTermination();
    }
  // Its text or some of its steps may have arrived.
  for (auto& [key, change] : all)
    if (change.object && (change.object->inherits<JSURL>() || change.object->inherits<JSURLSearchParams>()))
      if (auto* again = changed_text(key - 1))
        again->is_whole = true, uncheckedDowncast<JSC::JSWeakMap>(PART(Times))->set(BRIDGE.realm->vm(), url_of_query(change.object.get()) ?: change.object.get(), JSC::jsBoolean(true));
  // The finalizer of a string may throw.
  all.clear(), scope.clearExceptionExceptTermination();
  BRIDGE.depth--, BRIDGE.gift = gift;
}
// With an id of 0, the changes to the copy are not told.
static JSValue follow_text(JSValue copy, u32 id) {
  auto [url, query] = payloads_of_text(copy);
  if (id) noteChangedText = note_changed_text, BRIDGE.follows_texts = true;
  return Bun__StaticTier__markURL(url, query, id), copy;
}
// It calls no script, so a full stack cannot stop it. After a step of a query, "times" has true in place of the text, which nobody has made.
OUTLINE void repeat_changes(void) {
  using Bun::Bindgen::Generated::JSURL, Bun::Bindgen::Generated::JSURLSearchParams;
  auto& vm = BRIDGE.realm->vm();
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
  if (scope.exception()) return;
  auto all = std::exchange(BRIDGE.text_changes, {});
  BRIDGE.text_changes_size = 0;
  for (auto& change : all) {
    JSObject* o = peek_at_wrapper(change.id);
    auto* url = o ? dynamicDowncast<JSURL>(o) : nullptr;
    auto* query = o && !url ? dynamicDowncast<JSURLSearchParams>(o) : nullptr;
    if (!url && !query) continue;
    u64 added = 64ul + change.name.length() + change.text.length();
    JSValue kind = JSC::jsNumber(change.kind), name = JSC::jsString(vm, WTF::move(change.name)), text = JSC::jsString(vm, WTF::move(change.text));
    follow_text(o, 0);
    url ? url->repeatChange(BRIDGE.realm, kind, name, text) : query->repeatChange(BRIDGE.realm, kind, name, text);
    follow_text(o, change.id), weigh_text(o, change.id, added);
    if (auto* exception = scope.exception()) {
      // Any other is from the finalizer of a string, after the change.
      if (auto* error = dynamicDowncast<JSC::ErrorInstance>(exception->value()); error && error->isOutOfMemoryError()) die("out of memory");
      scope.clearExceptionExceptTermination();
    }
    uncheckedDowncast<JSC::JSWeakMap>(PART(Times))->set(vm, o, change.kind ? JSC::jsBoolean(true) : name);
  }
  // Keeps the memory of a short list.
  if (all.capacity() <= 16 && BRIDGE.text_changes.isEmpty()) all.shrink(0), BRIDGE.text_changes = WTF::move(all);
}
static B is_about_key(i32 op);
INLINE void hand_back(JSObject* o) {
  auto type = o->type();
  if (LIKELY(!BRIDGE.may_tie) || type == JSC::FinalObjectType || type == JSC::ProxyObjectType) return;
  if (type == JSC::JSDateType || BRIDGE.has_realms || o->structure()->didTransition()) update_original(o);
}

// `ptr` of bun:ffi keeps a buffer until its caller returns, or calls it from the same place again. To FFIPointerRoots, all static code is one such place.

// The frames below that address have returned.
OUTLINE UNSANITIZED void drop_addressed(u64 innermost) {
  auto& all = BRIDGE.addressed;
  while (all.size() && (all.last().frame < innermost || return_address((u64*)all.last().frame) != all.last().returns_to)) all.removeLast();
}
// Programs also collect addresses in a loop or a callback, and count on Bun being slow to reuse small buffers. Here that is quick.
// So the latest megabyte of those stays until the turn ends. Their wrappers can still die young.
static void keep_recent_bytes(JSObject* o) {
  auto* view = dynamicDowncast<JSC::JSArrayBufferView>(o);
  auto* whole = dynamicDowncast<JSC::JSArrayBuffer>(o);
  if (!view && !whole) return;
  JSC::ArrayBuffer* buffer = whole ? whole->impl() : view->hasArrayBuffer() ? view->possiblySharedBuffer() : nullptr;
  auto bytes = buffer ? buffer->span() : view->span();
  if (bytes.empty() || bytes.size() > 64 << 10) return;
  if (BRIDGE.recent_size > 1 << 20) BRIDGE.earlier_bytes = std::exchange(BRIDGE.recent_bytes, {}), BRIDGE.recent_size = 0;
  auto storage = buffer ? Bridge::Storage { buffer, {} } : Bridge::Storage { nullptr, { o->vm(), o } };
  if (BRIDGE.recent_bytes.set((void*)bytes.data(), WTF::move(storage)).isNewEntry) BRIDGE.recent_size += 128 + bytes.size();
}
OUTLINE void drop_recent_bytes(void) { BRIDGE.recent_bytes.clear(), BRIDGE.earlier_bytes.clear(), BRIDGE.recent_size = 0; }
OUTLINE void keep_addressed(JSObject* buffer) {
  BRIDGE.has_addresses = true;
  keep_recent_bytes(buffer);
  u64 frame = 0, site = 0;
  B is_module = false;
  each_return(32, [&](u32 pc, u64 fp) {
    if (!frame) each_frame(pc, [&](const Frame& f) { if (!frame && !(f.flags & (UNSEEN | OF_BUILTIN)) && f.action != DOES_TAIL_CALL) frame = fp, site = pc, is_module = !f.end; });
  }, (u64*)programStack + SAVED_FRAME);
  if (auto* text = innermost_evaluation; text && (!frame || text->frame < frame)) frame = text->frame, site = (u64)text->instruction, is_module = false;
  if (!frame) return;
  drop_addressed(frame);
  // The statements of a module may be in several procedures, so its buffers stay until the turn ends.
  auto& all = is_module ? BRIDGE.addressed_by_modules : BRIDGE.addressed;
  for (u64 n = all.size(); n-- && (is_module || all[n].frame == frame);) if (all[n].site == site) return all[n].buffer.set(buffer->vm(), buffer);
  all.append({ frame, return_address((u64*)frame), site, { buffer->vm(), buffer } });
}
INLINE B takes_address(JSValue x) {
  auto* f = x.isCell() && x.asCell()->type() == JSC::JSFunctionType ? uncheckedDowncast<JSC::JSFunction>(x) : nullptr;
  if (!f || !f->isHostFunction()) return false;
  auto& name = static_cast<JSC::NativeExecutable*>(f->executable())->name();
  return name.length() == 3 && name == "ptr"_s;
}

// From the program

struct Message {
  u64 from { BRIDGE.start }, at { from }, end { BRIDGE.start = BRIDGE.outgoing.size() };
  ~Message() {
    BRIDGE.outgoing.shrink(BRIDGE.start = from);
  }
  f64 number() { return BRIDGE.outgoing[at++].number; }
  P pointer() { return BRIDGE.outgoing[at++].pointer; }
  JSC::JSString* string() { return string(pointer()); }
  static JSC::JSString* string(P s) {
    if ((u64)s < HEAP) return constant(s).string.get();
    if (CHARS(s); LEN(s) < 1024) return JSC::jsString(BRIDGE.realm->vm(), text_of(s));
    // The engine has the last few lengths only as ropes.
    if (std::span units((const char16_t*)DATA(s), LEN(s)); IS_WIDE(s) && !StringImpl::isValidLength<char16_t>(units.size()))
      return JSC::jsString(BRIDGE.realm, String(units.first(1024)), String(units.subspan(1024)));
    auto& all = BRIDGE.long_strings;
    auto* found = std::ranges::find_if(all, [&](auto& entry) { return entry.string == s; });
    if (found == std::end(all)) {
      found--;
      for (auto& entry : all) if (!entry.string) forget_long(*(found = &entry));
      B is_shared = (HAS_PARTS && LEN(s) > 32 << 10 && !(EXTRA(s) & VIEW)) || ((u64)DATA(s) >= HEAP && is_much(LEN(s) << IS_WIDE(s)));
      forget_long(*found), *found = { s, may_be_common(LEN(s), IS_WIDE(s)) && crosses_in_common(s, is_shared) ? common_text(s) : is_shared ? share_text(s) : text_of(s) };
    }
    std::rotate(all, found, found + 1);
    return all->text.impl()->isExternal() ? JSC::jsOwnedString(BRIDGE.realm->vm(), all->text) : JSC::jsString(BRIDGE.realm->vm(), all->text);
  }
  JSValue value() {
    Tag tag = (Tag)number();
    if (tag == Tag::Number) return JSC::jsNumber(JSC::purifyNaN(number()));
    if (tag == Tag::String) return string();
    if (tag == Tag::Host) return BRIDGE.hosts.real(number()) ?: JSC::jsUndefined();
    if (tag == Tag::Static) return object();
    return tag == Tag::Undefined ? JSC::jsUndefined() : tag == Tag::Null ? JSC::jsNull() : tag <= Tag::True ? JSC::jsBoolean(tag == Tag::True) : other(tag);
  }
  // What `literalSender` of host.js has written.
  JSValue literal() {
    auto* realm = BRIDGE.realm;
    auto scope = DECLARE_THROW_SCOPE(realm->vm());
    JSC::MarkedArgumentBuffer made;
    WTF::Vector<u32, 16> sizes;
    auto next = [&]() -> JSValue {
      if ((Tag)BRIDGE.outgoing[at].number != Tag::Record && (Tag)BRIDGE.outgoing[at].number != Tag::List) return value();
      JSObject* o = (Tag)number() == Tag::List ? (JSObject*)JSC::constructEmptyArray(realm, nullptr) : JSC::constructEmptyObject(realm);
      if (!o || (made.append(o), made.hasOverflowed())) die("out of memory");
      RETURN_IF_EXCEPTION(scope, {});
      // See PRINTED_ELEMENTS. The wrapper also keeps those that are left out.
      f64 size = number();
      if (size < 0) uncheckedDowncast<JSC::JSArray>(o)->setLength(realm, -size), BRIDGE.copied_bytes += 128 * (u64)-size, size = 102;
      return sizes.append(size), o;
    };
    next();
    RETURN_IF_EXCEPTION(scope, {});
    for (u64 n = 0; n < sizes.size(); n++) {
      JSObject* o = JSC::asObject(made.at(n));
      BRIDGE.copied_bytes += 64 + 16 * sizes[n];
      JSC::Identifier key;
      for (u32 i = 0, attributes = 0; i < sizes[n]; i++) {
        JSValue x = next();
        RETURN_IF_EXCEPTION(scope, {});
        if (JSC::isJSArray(o)) o->putDirectIndex(realm, i, x);
        else if (key.isNull()) x.isFalse() ? void(attributes = (u32)JSC::PropertyAttribute::DontEnum) : void(key = x.toPropertyKey(realm));
        else if (auto index = JSC::parseIndex(key)) key = {}, o->putDirectIndex(realm, *index, x, std::exchange(attributes, 0), JSC::PutDirectIndexLikePutDirect);
        else o->putDirect(realm->vm(), std::exchange(key, {}), x, std::exchange(attributes, 0));
        RETURN_IF_EXCEPTION(scope, {});
      }
    }
    return made.at(0);
  }
  JSValue other(Tag tag) {
    if (tag == Tag::Record || tag == Tag::List) return at--, literal();
    auto* realm = BRIDGE.realm;
    auto scope = DECLARE_THROW_SCOPE(realm->vm());
    if (tag == Tag::Bytes) {
      auto* structure = number() ? defaultGlobalObject(realm)->JSBufferSubclassStructure() : realm->typedArrayStructure(JSC::TypeUint8, false);
      u32 entrance = number();
      P bytes = pointer();
      auto* view = JSC::JSUint8Array::createUninitialized(realm, structure, LEN(bytes));
      RETURN_IF_EXCEPTION(scope, {});
      note_copy(view, BRIDGE.hosts[entrance].get());
      return std::copy_n((u8*)BYTES_OF(bytes), LEN(bytes), view->typedVector()), view;
    }
    if (tag == Tag::BigInt) RELEASE_AND_RETURN(scope, call_part(PART(BigInt), { string() }));
    if (tag == Tag::SomeObject) {
      f64 kind = number();
      if (kind != 2) RELEASE_AND_RETURN(scope, kind ? JSC::constructEmptyArray(realm, nullptr) : (JSObject*)JSC::constructEmptyObject(realm));
      String name = JSValue(string()).toWTFString(realm);
      RETURN_IF_EXCEPTION(scope, {});
      return JSC::JSFunction::create(realm->vm(), realm, 0, name, JSC::callHostFunctionAsConstructor, JSC::ImplementationVisibility::Public);
    }
    i32 id = tag == Tag::Shared ? -1 : number();
    if (tag == Tag::Symbol) {
      JSValue key = string(), description = value();
      if (auto* known = BRIDGE.symbols.get(table_key(id))) return known;
      JSValue symbol = call_part(PART(Symbol), { key, description });
      RETURN_IF_EXCEPTION(scope, {});
      return add_symbol(JSC::asSymbol(symbol), id), symbol;
    }
    P path = pointer();
    if (JSValue known = constant(path).builtin.get()) return known;
    JSValue builtin = call_part(PART(Builtin), { constant(path).string.get(), JSC::jsNumber(id) });
    RETURN_IF_EXCEPTION(scope, {});
    return constant(path).builtin.set(realm->vm(), builtin), builtin;
  }
  JSValue object() {
    auto* realm = BRIDGE.realm;
    auto scope = DECLARE_THROW_SCOPE(realm->vm());
    i32 id = number();
    P kind = pointer();
    Word word = constant(kind).word;
    JSObject *known = wrapper_at(id), *o = known;
    u64 weight = WRAPPER_BYTES;
    if (word == Word::Buffer || word == Word::Shared) {
      P bytes = pointer();
      if (!o) o = share_bytes(bytes, word == Word::Shared), weight += LEN(bytes);
      if (UNLIKELY(BRIDGE.may_tie) && BRIDGE.loans.size() < 1 << 16) BRIDGE.loans.append(id);
      if (UNLIKELY(BRIDGE.runs_code) && is_job_of_pause()) note_kept_buffer(id);
    } else if (word > Word::Buffer) {
      if (!realm->vm().isSafeToRecurseSoft()) return JSC::throwStackOverflowError(realm, scope), JSValue();
      JSC::MarkedArgumentBuffer args;
      for (JSValue arg : { (JSValue)constant(kind).string.get(), known ?: JSC::jsUndefined(), JSC::jsNumber(id) }) args.append(arg);
      while ((Tag)BRIDGE.outgoing[at].number != Tag::End) {
        JSValue operand = value();
        RETURN_IF_EXCEPTION(scope, {});
        args.append(operand);
      }
      at++;
      if (UNLIKELY(BRIDGE.may_tie) && BRIDGE.loans.size() < 1 << 16) BRIDGE.loans.append(id);
      if (known && word != Word::Other && !(word == Word::Promise && args.at(3).isTrue() && pending_promise(known))) return known;
      JSValue copy = call_part(PART(Copy), args);
      RETURN_IF_EXCEPTION(scope, {});
      if (!(o = copy.getObject())) return copy;
      BRIDGE.has_promises |= word == Word::Promise;
      if (UNLIKELY(BRIDGE.has_realms) && word == Word::Other) shares_dates |= o->type() == JSC::JSDateType;
    } else if (!o) {
      JSValue target = word <= Word::Error ? JSC::constructEmptyObject(realm) : word <= Word::Array ? JSC::constructEmptyArray(realm, nullptr) : call_part(PART(Target), { JSC::jsBoolean(word == Word::Function) });
      RETURN_IF_EXCEPTION(scope, {});
      o = new_wrapper(JSC::asObject(target), id, word == Word::Error);
      RETURN_IF_EXCEPTION(scope, {});
      // The guard would ask. Its count is 0, so this only holds until any exposed object has changed its prototype.
      if (BRIDGE.has_realms && (word == Word::UsualObject || word == Word::UsualArray)) handler_of(o)->putDirectOffset(realm->vm(), 2, JSC::asObject(target)->getPrototypeDirect());
    }
    if (word == Word::UsualArray || word == Word::Array) downcast<StaticTierArray>(o)->setKnownLength(number());
    if (o == known) return o;
    if (!handler_of(o)) uncheckedDowncast<JSC::JSWeakMap>(PART(Copies))->set(realm->vm(), o, JSC::jsNumber(id));
    JSC::Weak<JSObject> weak(o);
    auto& entry = BRIDGE.wrappers.add(table_key(id), Bridge::Wrapper {}).iterator->value;
    BRIDGE.weight += weight - entry.weight, BRIDGE.anchor_credit++;
    if (UNLIKELY(BRIDGE.joint)) BRIDGE.young_wrappers.append(id);
    return hold_wrapper(entry = { WTF::move(weak), weight, 0, false }), entry.is_new = true, o;
  }
};
// The first value is the name of the operation.
// An object is often old by the time its handle goes, and static code allocates too little in the engine to bring on a full collection.
RARE void free_released(void) {
  auto began = MonotonicTime::now();
  if (began < BRIDGE.next_full_collection) return;
  BRIDGE.dropped_bytes = 0;
  BRIDGE.realm->vm().heap.collectNow(JSC::Sync, JSC::CollectionScope::Full);
  // These take at most a twentieth of the time, since the heap may be large, or the bytes still in use.
  BRIDGE.next_full_collection = began + (MonotonicTime::now() - began) * 20;
}
static void take_message(JSC::MarkedArgumentBuffer& values) {
  JSC::DeferTerminationForAWhile whole(BRIDGE.realm->vm());
  auto scope = DECLARE_THROW_SCOPE(BRIDGE.realm->vm());
  u64 flags = BRIDGE.flags, jobs = BRIDGE.jobs, ticks = BRIDGE.ticks;
  {
    Message message;
    if (UNLIKELY(BRIDGE.text_changes.size())) repeat_changes();
    if (jobs | ticks | (flags & HAS_REJECTIONS)) {
      call_part(PART(Owe), { JSC::jsNumber(jobs), JSC::jsNumber(ticks), JSC::jsBoolean(flags & HAS_REJECTIONS) });
      RETURN_IF_EXCEPTION(scope, );
    }
    for (values.append(message.string()); message.at < message.end;) {
      JSValue value = message.value();
      RETURN_IF_EXCEPTION(scope, );
      values.append(value);
    }
    if (values.hasOverflowed()) die("out of memory");
  }
  if (UNLIKELY(BRIDGE.addressed.size())) drop_addressed((u64)programStack);
  if (UNLIKELY(BRIDGE.dropped_bytes > 16 << 20) && !(flags & IS_QUESTION) && !BRIDGE.start) free_released();
  if (UNLIKELY(BRIDGE.may_have_lost_symbols) && !(flags & IS_QUESTION) && !BRIDGE.start) unpair_lost_symbols();
  if (UNLIKELY(!BRIDGE.sentinel) && !BRIDGE.joint) find_collected();
  if (std::exchange(BRIDGE.has_promises, false)) {
    call_part(PART(Follow), {});
    RETURN_IF_EXCEPTION(scope, );
  }
  if (BRIDGE.turns % 16 == 0) watch_memory();
  if (STRESSING && stress.seed > 1 && !(flags & IS_QUESTION) && !BRIDGE.start && !stress.below(64 + BRIDGE.turns / 8)) park_hosts();
  if (UNLIKELY(BRIDGE.hosts.newcomers.size() > (STRESSING ? 8 + BRIDGE.turns / 16 : 1 << 14)) && !(flags & IS_QUESTION) && !BRIDGE.start) park_newcomers();
  if (UNLIKELY(is_engine_pressed) && !(flags & IS_QUESTION)) RELEASE_AND_RETURN(scope, relieve_both());
  B has_grown = pages_in_use() > BRIDGE.page_limit || ((BRIDGE.keeps_wrappers || BRIDGE.may_tie) && BRIDGE.page_limit != UINT64_MAX && has_engine_grown());
  B has_survivors = have_survivors_grown() && BRIDGE.page_limit != UINT64_MAX;
  if (UNLIKELY(BRIDGE.keeps_wrappers) && BRIDGE.limit != UINT64_MAX && provokes_joint()) BRIDGE.limit = 0;
  if (LIKELY(BRIDGE.weight <= BRIDGE.limit && !has_grown && !has_survivors) || flags & IS_QUESTION || BRIDGE.start || BRIDGE.traced_in == BRIDGE.turns) return;
  u64 next = 2 * std::exchange(BRIDGE.limit, UINT64_MAX);
  u64 page_limit = std::exchange(BRIDGE.page_limit, UINT64_MAX);
  JSValue limit = call_part(PART(Relieve), { JSC::jsBoolean(has_grown), JSC::jsNumber(engine_size() + pages_in_use() * PAGE), JSC::jsBoolean(has_survivors) });
  if (has_survivors) BRIDGE.surviving_bytes = BRIDGE.realm->vm().heap.sizeAfterLastFullCollection();
  if (has_grown) BRIDGE.relieved_bytes = engine_size();
  BRIDGE.page_limit = has_grown ? next_page_limit() : page_limit;
  BRIDGE.limit = scope.exception() ? next : limit.asNumber();
}
INLINE Word next_word(void) { return constant(BRIDGE.outgoing[BRIDGE.start].pointer).word; }

// To the program

// An item on the stack would be read as a whole right after its halves are written, which stalls.
template<typename Number> INLINE void put(Number number) { BRIDGE.incoming.constructAndAppend((f64)number, nullptr); }
// Empty for an object, a symbol or a BigInt.
INLINE JSValue engine_primitive(V x) {
  if (V_is_number(x)) return JSC::jsNumber(JSC::purifyNaN(V_f64(x)));
  if (V_is_ref(x)) return TAG(x) == STRING_TAG ? Message::string(V_P(x)) : JSValue();
  return x > 1 ? JSC::jsBoolean(x & 1) : x ? JSC::jsNull() : JSC::jsUndefined();
}
static JSValue follow_plan(JSObject* leaves);
static JSValue peek(i32 op, u64 count, JSValue wrapper, JSValue name);
// The program's own string, if that is where a long one has come from.
INLINE P original_of_long(StringImpl* text) {
  if (P s = R_P(BRIDGE.atoms.get(text))) return s;
  for (auto& entry : BRIDGE.long_strings) if (text == entry.text.impl() && entry.string) return entry.string;
  return nullptr;
}
// The same text may cross any number of times, and be kept each time. See "shared_text" in json.h.
static P shared_long_text(const String& text) {
  // While it finds none, it only looks now and then.
  NO_ROOT u64 misses;
  if (++misses > 256 && misses % 31) return nullptr;
  u32 hash = hash_of_samples(characters_of(text), text.sizeInBytes());
  // Two that take turns must not evict each other.
  auto pair = [&] { return std::span(recent_texts + (hash % std::size(recent_texts) & -2), 2); };
  auto find = [&]() -> P {
    for (auto& recent : pair())
      if (P s = R_P(recent.string); recent.hash == hash && s && LEN(s) == text.length() && IS_WIDE(s) != text.is8Bit() && !is_rope(s) && !memcmp(DATA(s), characters_of(text), text.sizeInBytes())) return s;
    return nullptr;
  };
  P s = find();
  // Many have the same samples.
  if (!s && pair()[0].hash == hash && pair()[1].hash == hash && text.length() <= HUGE_TEXT) hash = text.impl()->hash(), s = find();
  if (s) return misses = 0, s;
  s = str_of(text);
  return pair()[1] = pair()[0], pair()[0] = { P_R(s), hash }, has_recent_texts = true, s;
}
// Or null. The collections of a small heap are too short to look at the recent texts.
OUTLINE P long_without_copy(const String& text) {
  P s = text.length() < 1024 ? nullptr : original_of_long(text.impl()) ?: str_without_copy(*text.impl());
  return s ?: STRESSING || program.inspects || state.used_pages * PAGE > 8 << 20 ? shared_long_text(text) : nullptr;
}
static void put_text(const String& text, B may_recur = is_frugal) {
  // Keys are atoms on both sides.
  B is_key = text.length() - 1 < 64 && text.impl()->isAtom();
  P s = is_key ? R_P(BRIDGE.atoms.get(text.impl())) : text.length() > MAX_COPIED ? long_without_copy(text) : nullptr;
  if (!s && (s = may_recur && text.length() - 2 < 15 && text.is8Bit() && text.impl()->isAtom() ? shared_short_text((P)memcpy(std::array<char, 16>().data(), text.span8().data(), text.length()), text.length()) : str_of(text), is_key))
    if (P atom = interned(s); atom != s) constant(s = atom);
  BRIDGE.incoming.append(Bridge::Item { 0, s });
}
// This runs code, so it comes before the message is started.
static void prepare_symbol(JSC::Symbol* symbol) {
  if (BRIDGE.symbol_ids.contains(symbol)) return;
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  JSValue key = call_part(PART(SymbolKey), { symbol });
  String text = scope.exception() ? String() : key.toWTFString(BRIDGE.realm);
  scope.clearExceptionExceptTermination();
  if (!BRIDGE.symbol_ids.contains(symbol)) BRIDGE.unsent_symbols.set(symbol, text);
}
// AOT's objects have their keys in a layout and a shape, and not in their structure.
INLINE JSC::AOT::Object* as_compiled(JSObject* o) { return o->type() == JSC::CompiledObjectType ? static_cast<JSC::AOT::Object*>(o) : nullptr; }
INLINE Bridge::Form form_of_host(JSObject* o) { return { o->structureID().bits(), as_compiled(o) ? as_compiled(o)->shapeWord() : 0, o->vm().heap.objectSpace().newlyAllocatedVersion() }; }
INLINE Bridge::Form& unmarked_for(Bridge::Form form) { return BRIDGE.unmarked[WTF::intHash(form.structure + form.shape) % UNMARKED]; }
static B may_have_mark(JSObject* o) {
  auto form = form_of_host(o);
  if (auto* compiled = as_compiled(o)) return compiled->hasExtraProperties() || unmarked_for(form) != form;
  if (LIKELY(unmarked_for(form) == form)) return false;
  // The prototype of a class of AOT's, until its members are read.
  if (o->structure()->typeInfo().getOwnPropertySlotIsImpure() && o->classInfo()->className == "Object"_s) return true;
  for (auto& mark : BRIDGE.marks)
    if (o->structure()->getConcurrently(mark.impl()) != JSC::invalidOffset || o->structure()->hasNonReifiedStaticProperty(mark)) return true;
  return unmarked_for(form) = form, false;
}
// See `identify` in engine.js. This allocates nothing.
static B may_be_unnamed(JSObject* o) {
  if (BRIDGE.marks.isEmpty() || o->type() == JSC::ProxyObjectType) return false;
  B is_function = JSC::isFunctionType(o->type()) || o->structure()->typeInfo().overridesGetCallData();
  return (is_function || may_have_mark(o)) && !BRIDGE.hosts.id_of(o) && !static_id(o).isNumber();
}
// As prepare_symbol.
static void prepare_object(JSObject* o) {
  if (LIKELY(!may_be_unnamed(o)) || (o->isCallable() && !o->isConstructor())) return;
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(o->vm());
  if (scope.exception()) return;
  BRIDGE.depth++;
  JSValue has_mark = call_part(PART(Identify), { o });
  BRIDGE.depth--;
  scope.clearExceptionExceptTermination();
  if (has_mark && has_mark.isFalse() && as_compiled(o)) unmarked_for(form_of_host(o)) = form_of_host(o);
}
RARE u64 room_for_long(JSValue x, u64 length) {
  if (length >= TOO_LONG) return UPPER_END;
  if (x.isSymbol()) return 0;
  // The engine could not flatten such a rope.
  if (!JSC::asString(x)->is8Bit() && !StringImpl::isValidLength<char16_t>(length)) return UPPER_END;
  auto* text = JSC::asString(x)->tryGetValueImpl();
  return text && original_of_long(text) ? 0 : (with_fence(16 + (length << !JSC::asString(x)->is8Bit())) + PAGE - 1) & -PAGE;
}
// In bytes of the program's heap, or 0 if that is too little to ask for.
INLINE u64 room_to_cross(JSValue x) {
  u64 length = !x.isCell() ? 0 : x.isString() ? JSC::asString(x)->length() : x.isSymbol() ? JSC::asSymbol(x)->uid().length() + 1 : 0;
  return LIKELY(length < (STRESSING ? 16 : 1 << 19)) ? 0 : room_for_long(x, length);
}
// Nothing collects on the engine's stack, so `host_switch` does it. This comes before the message is started.
RARE B program_has_room(u64 bytes) {
  if (bytes >= UPPER_END) return false;
  BRIDGE.asked_room = bytes;
  if (!STRESSING && !lacks_pages_for(bytes + ROOM_FOR_ERROR)) return true;
  void* waiting = engineStack;
  BRIDGE.wanted_room = bytes, switchStack(&engineStack, nullptr, [] { return programStack; });
  return engineStack = waiting, has_room(bytes);
}
INLINE B is_too_long(JSValue x) {
  u64 bytes = room_to_cross(x);
  return UNLIKELY(bytes) && !program_has_room(bytes);
}
static void put_gift(JSValue);
static B is_tree(JSValue);
static void put_value(JSValue x) {
  if (x.isNumber()) return put(Tag::Number), put(x.asNumber());
  if (x.isUndefinedOrNull() || x.isBoolean()) return put(x.isUndefined() ? Tag::Undefined : x.isNull() ? Tag::Null : x.isTrue() ? Tag::True : Tag::False);
  if (auto* s = x.isString() ? JSC::asString(x) : nullptr; s && s->isRope() && may_be_common(s->length(), !s->is8Bit())) flatten_in_common(s->asRope());
  if (JSObject* o = x.getObject()) {
    if (UNLIKELY(o == BRIDGE.gift)) return JSC::gcUnprotect(std::exchange(BRIDGE.gift, nullptr)), put_gift(x);
    if (UNLIKELY(BRIDGE.copies) && put_copy(o)) return;
    if (JSValue id = static_id(o); id.isNumber()) return put(Tag::Static), put(id.asNumber());
    if (UNLIKELY(o->isErrorInstance())) note_crossing(o, false);
    if (o->type() == JSC::ProxyObjectType) o = uncheckedDowncast<JSC::JSWeakMap>(PART(Adapted))->get(o).getObject() ?: o;
    i32 id = host_id(o);
    if (id < 0) return put(Tag::Builtin), put(~id);
    return put(o->isCallable() ? Tag::HostFunction : is_sweep_due() ? Tag::HostLarge : Tag::Host), put(id);
  }
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  if (!x.isSymbol()) {
    String text = x.isString() ? x.toWTFString(BRIDGE.realm) : downcast<JSC::JSBigInt>(x)->toString(BRIDGE.realm, 16);
    if (UNLIKELY(scope.exception())) {
      // Nothing gets to see it after a timeout.
      if (!BRIDGE.realm->vm().hasPendingTerminationException()) die("out of memory: a string from the engine");
      if (text.isEmpty()) text = "0"_s;
    }
    return put(x.isString() ? Tag::String : Tag::BigInt), put_text(text);
  }
  auto* symbol = JSC::asSymbol(x);
  B is_new = !BRIDGE.symbol_ids.contains(symbol);
  if (is_new) add_symbol(symbol, new_symbol_id());
  put(Tag::Symbol), put(BRIDGE.symbol_ids.get(symbol));
  if (!is_new) return;
  // The program may have lost it since "prepare_symbol".
  String key = BRIDGE.unsent_symbols.take(symbol);
  put_text(key.isNull() && symbol->uid().symbolRegistry() ? makeString('@', StringView(&symbol->uid())) : key);
  symbol->uid().isNullSymbol() ? put(Tag::Undefined) : (put(Tag::String), put_text(&symbol->uid()));
}
INLINE void start_message(void) {
  BRIDGE.incoming.shrink(BRIDGE.taken = 0);
  if (UNLIKELY(BRIDGE.incoming.capacity() > 1 << 18)) BRIDGE.incoming.clear();
}

// Taking turns

INLINE Bridge::Member& member_for(JSObject* o, Key key) { return BRIDGE.members[key_hash(key + o->structureID().bits()) >> 16]; }
// See "replacements" in engine.js.
INLINE JSObject* replacements_of(JSValue method) {
  auto* all = uncheckedDowncast<JSC::JSWeakMap>(PART(Replacements));
  return UNLIKELY(all->size()) && method.isObject() ? all->get(method.getObject()).getObject() : nullptr;
}
// In line, its slot would take room on the stack during each request.
OUTLINE JSValue replaced_member(JSObject* o, JSObject* replacements, const JSC::Identifier& name, JSValue original) {
  auto scope = DECLARE_THROW_SCOPE(BRIDGE.realm->vm());
  JSC::PropertySlot slot(o, JSC::PropertySlot::InternalMethodType::Get);
  B is_found = replacements->getPropertySlot(BRIDGE.realm, name, slot);
  RETURN_IF_EXCEPTION(scope, {});
  RELEASE_AND_RETURN(scope, is_found ? slot.getValue(BRIDGE.realm, name) : original);
}
static JSValue get_member(JSObject* o, const JSC::Identifier& name, Key key) {
  auto& vm = BRIDGE.realm->vm();
  auto scope = DECLARE_THROW_SCOPE(vm);
  JSC::PropertySlot slot(o, JSC::PropertySlot::InternalMethodType::Get);
  B is_found = o->getPropertySlot(BRIDGE.realm, name, slot);
  RETURN_IF_EXCEPTION(scope, {});
  if (!is_found) return JSC::jsUndefined();
  // As the engine's own caches do, for a prototype with as many members as that of a Buffer.
  if (JSObject* above = slot.isCacheableValue() ? slot.slotBase() : o; above != o && above->structure()->isDictionary() && !above->structure()->hasBeenFlattenedBefore())
    above->flattenDictionaryObject(vm), key = 0;
  auto is_fixed = [](JSObject* o) {
    // An entry would keep another realm alive.
    return o->structure()->realm() == BRIDGE.realm && !o->structure()->isDictionary() && o->structure()->propertyAccessesAreCacheableForAbsence() && o->structure()->propertyAccessesAreCacheable() && o->structure()->hasMonoProto() && !o->isProxy();
  };
  if (JSObject* holder = key && slot.isCacheableValue() ? slot.slotBase() : nullptr; holder && is_fixed(o) && (holder == o || (o->getPrototypeDirect() == holder && is_fixed(holder)))) {
    auto& member = member_for(o, key);
    member.structure.set(vm, o->structure()), member.key = key, member.offset = slot.cachedOffset();
    holder == o ? member.above.clear() : member.above.set(vm, holder->structure());
  }
  JSValue found = slot.getValue(BRIDGE.realm, name);
  RETURN_IF_EXCEPTION(scope, {});
  JSObject* replacements = replacements_of(found);
  if (LIKELY(!replacements) || slot.slotBase() == o) return found;
  RELEASE_AND_RETURN(scope, replaced_member(o, replacements, name, found));
}
// One of the two functions given to "then" has to run. So if the value cannot cross, the second gets the error.
constexpr auto REACTION = JSC::JSFunctionWithFields::Field::ExecutorResolve, FALLBACK = JSC::JSFunctionWithFields::Field::ExecutorReject;
static JSC::EncodedJSValue JSC_HOST_CALL_ATTRIBUTES react_or_refuse(JSC::JSGlobalObject* realm, JSC::CallFrame* frame) {
  B refuses = is_too_long(frame->argument(0));
  JSValue f = uncheckedDowncast<JSC::JSFunctionWithFields>(frame->jsCallee())->getField(refuses ? FALLBACK : REACTION);
  return JSValue::encode(call_part(JSC::asObject(f), { refuses ? JSC::createOutOfMemoryError(realm) : frame->argument(0) }));
}
OUTLINE JSValue guarded_reaction(JSValue receiver, JSValue on_value, JSValue on_error) {
  auto& vm = BRIDGE.realm->vm();
  auto* promise = dynamicDowncast<JSC::JSPromise>(receiver);
  if (!promise || promise->structure()->realm() != BRIDGE.realm || (promise->status() != JSC::JSPromise::Status::Pending && !promise->result().isString())) return on_value;
  if (!on_value.isCallable() || !handler_of(JSC::asObject(on_value)) || !on_error.isCallable() || !handler_of(JSC::asObject(on_error))) return on_value;
  if (!BRIDGE.reactor) JSC::gcProtect(BRIDGE.reactor = vm.getHostFunction(react_or_refuse, JSC::ImplementationVisibility::Private, JSC::callHostFunctionAsConstructor, 1, emptyString()));
  auto* guard = JSC::JSFunctionWithFields::create(vm, BRIDGE.realm, BRIDGE.reactor);
  return guard->setField(vm, REACTION, on_value), guard->setField(vm, FALLBACK, on_error), guard;
}
static JSValue watch_promise(JSValue promise, JSValue follower, B is_gift), advance_stream(JSValue follower, JSValue next, JSValue source);
static JSValue perform(Word word, B is_question) {
  P last = BRIDGE.outgoing.last().pointer;
  auto* realm = BRIDGE.realm;
  // Static code counts on these for its event loop, and they run nothing else.
  std::optional<JSC::DeferTerminationForAWhile> whole;
  if (P name = BRIDGE.outgoing[BRIDGE.start].pointer; BRIDGE.has_realms && std::string_view((char*)DATA(name), LEN(name)).ends_with("Timer")) whole.emplace(realm->vm());
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  JSC::MarkedArgumentBuffer values;
  take_message(values);
  RETURN_IF_EXCEPTION(scope, {});
  JSObject* o = BRIDGE.is_tracing ? nullptr : values.at(1).getObject();
  if (o && (word == Word::Get || word == Word::Set)) {
    if (values.at(2).isUInt32() && word == Word::Get) RELEASE_AND_RETURN(scope, o->get(realm, values.at(2).asUInt32()));
    auto key = values.at(2).toPropertyKey(realm);
    RETURN_IF_EXCEPTION(scope, {});
    scope.release();
    if (word == Word::Get) return get_member(o, key, values.at(2).isString() && (u64)last < HEAP ? P_R(last) : 0);
    JSC::PutPropertySlot slot(o, true);
    return JSValue(o).putInline(realm, key, values.at(3), slot), JSC::jsUndefined();
  }
  scope.release();
  if (o && word == Word::Watch) return watch_promise(o, values.at(2), values.at(3).isTrue());
  if (o && word == Word::Advance) return advance_stream(o, values.at(2), values.at(3));
  // It may be too long for the arguments of a call.
  if (JSC::ArgList items; word == Word::List) return JSC::ArgList(values).getSlice(1, items), JSC::constructArray(realm, (JSC::ArrayAllocationProfile*)nullptr, items);
  // It is the callee, the receiver of `call` or `apply`, or the first argument of Reflect.apply.
  for (u32 n = 1; word == Word::Call && n <= 3; n++) if (JSValue x = values.at(n + 2); x.isObject() && UNLIKELY(takes_address(values.at(n)))) keep_addressed(JSC::asObject(x));
  if (word == Word::Call && values.size() == 5 && UNLIKELY(values.at(1) == realm->promiseProtoThenFunction())) values.at(3) = guarded_reaction(values.at(2), values.at(3), values.at(4));
  if (o && word == Word::Call && o->type() == JSC::JSFunctionType && !uncheckedDowncast<JSC::JSWeakSet>(PART(Special))->has(o)) {
    JSC::ArgList args;
    JSC::ArgList(values).getSlice(3, args);
    return JSC::call(realm, o, JSC::getCallData(o), values.at(2), args);
  }
  return call_part(is_question ? PART(Answer) : PART(Serve), values);
}
#include "changes.h"
// A request runs below the call of `request` that the engine waits in, and a reply ends that call. Returns the stack to go on with.
static void* serve(void) {
  void* waiting = engineStack;
  Word word = BRIDGE.realm ? next_word() : Word::Return;
  if (word <= Word::Inherit) return waiting;
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  B is_question = BRIDGE.is_answering = BRIDGE.flags & IS_QUESTION;
  u64 lent = BRIDGE.lent, loans = BRIDGE.loans.size();
  JSValue result = perform(word, is_question);
  BRIDGE.is_answering = false;
  auto* exception = scope.exception();
  // A script of node:vm has timed out. The static frames above it cannot be skipped, so each request throws until they have returned.
  if (exception && !scope.clearExceptionExceptTermination()) {
    // Static code only looks at its stack limit, which the engine does not raise if it has ended a wait.
    if (BRIDGE.has_realms && !is_stopping()) BRIDGE.realm->vm().notifyNeedTermination();
    engineStack = waiting, start_message(), put(THROW_OP), put(Tag::String);
    return put_text(is_question ? "Error  Script execution was terminated"_s : "Script execution was terminated"_s), programStack;
  }
  if (exception && is_question && !exception->value().isString()) die("unsupported: a question that the engine could not take");
  if (exception) result = exception->value();
  B throws = exception;
  if (UNLIKELY(!BRIDGE.changed_texts.isEmpty()) && !is_question) tell_changed_texts();
  if (UNLIKELY(BRIDGE.lent > lent || BRIDGE.loans.size() > loans)) reclaim(lent, loans);
  if (UNLIKELY(BRIDGE.all_watches.hasBeenInvalidated()) && !is_question) adopt_changes();
  if (UNLIKELY(BRIDGE.changes) && !is_question) tell_changes();
  if (UNLIKELY(is_too_long(result)))
    throws = true, result = is_question ? JSValue(JSC::jsString(BRIDGE.realm->vm(), String("RangeError  Out of memory"_s))) : JSC::createOutOfMemoryError(BRIDGE.realm);
  if (JSObject* o = result.getObject(); o && (hand_back(o), UNLIKELY(o->isErrorInstance())) && (exception || word != Word::Get) && !static_id(o).isNumber()) note_crossing(o, true);
  if (UNLIKELY(result.isSymbol())) prepare_symbol(JSC::asSymbol(result));
  if (JSObject* o = result.getObject(); o && o != BRIDGE.gift) prepare_object(o);
  engineStack = waiting;
  start_message();
  put(throws ? THROW_OP : RETURN_OP), put_value(result);
  return programStack;
}
static JSValue await_reply(void* (*start)()) {
  auto* realm = BRIDGE.realm;
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  BRIDGE.depth++, BRIDGE.late_turns = 0;
  switchStack(&engineStack, start == serve ? nullptr : programStack, start);
  if (!--BRIDGE.depth && realm->microtaskQueue().isEmpty()) {
    if (!BRIDGE.keeps_wrappers && !BRIDGE.may_tie) end_round();
    BRIDGE.addressed_by_modules.shrink(0);
    if (UNLIKELY(twins)) free_spent_texts();
    if (UNLIKELY(BRIDGE.recent_size)) drop_recent_bytes();
    // If the engine knew of those bytes, it would collect during the call that takes them, and keep all of its arguments for long.
    if (UNLIKELY(BRIDGE.shared_text_bytes > 4 << 20)) {
      BRIDGE.shared_text_bytes = 0;
      for (auto& entry : BRIDGE.long_strings) forget_long(entry);
      realm->vm().heap.collectNow(JSC::Sync);
    }
  }
  Word word = next_word();
  JSC::MarkedArgumentBuffer values;
  take_message(values);
  RETURN_IF_EXCEPTION(scope, {});
  if (word == Word::Throw) return JSC::throwException(realm, scope, values.at(1)), JSValue();
  if (word == Word::Return) return values.at(1);
  scope.release();
  return PART(Inherited)->putDirectIndex(realm, 0, values.at(1)), PART(Inherited);
}

// What engine.js calls

#define BINDING(name) static JSValue name([[maybe_unused]] JSC::JSGlobalObject* realm, [[maybe_unused]] JSC::CallFrame* frame)
#define ARGUMENT(n) frame->argument(n)
#include "reactions.h"
namespace Binding {
// Takes the parts, the first limit of the weight, and whether engine.js has to see every request.
BINDING(connect) {
  auto& vm = realm->vm();
  for (int n = 0; n < (int)Part::Count; n++) JSC::gcProtect(BRIDGE.parts[n] = JSC::asObject(ARGUMENT(n)));
  // In a debug build, making a Strong any earlier would initialize the engine.
  BRIDGE.hosts.connect(realm), BRIDGE.members.grow(512);
  Bun__StaticTier__joinTinyChunks();
  new EarlyFrames(vm);
  WTF::getTimeZoneOverride(BRIDGE.first_zone);
  Bun::resumeFirstFaultHandler();
  Natives::Loop::followEngine();
  BRIDGE.limit = ARGUMENT((int)Part::Count).asNumber();
  BRIDGE.is_tracing = ARGUMENT((int)Part::Count + 1).isTrue();
  auto* structure = JSC::JSFinalObject::createStructure(vm, realm, PART(Traps), 4);
  JSC::PropertyOffset offset;
  for (auto name : { "id"_s, "proxy"_s, "prototype"_s, "reparentings"_s }) structure = JSC::Structure::addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, name), 0, offset);
  RELEASE_ASSERT(!structure->isDictionary());
  JSC::gcProtect(BRIDGE.handler_structure = structure);
  JSC::gcProtect(BRIDGE.array_structure = StaticTierArray::createStructure(vm, realm));
  JSC::gcProtect(BRIDGE.error_structure = StaticTierError::createStructure(vm, realm));
  likenessOf = [](JSObject* o) -> JSValue {
    if (!has_likeness(o)) return o;
    auto scope = DECLARE_THROW_SCOPE(o->vm());
    JSValue likeness = call_part(PART(Likeness), { o });
    // Rust only looks at the result.
    RETURN_IF_EXCEPTION(scope, {});
    return likeness;
  };
  readerOf = [](JSObject* o, u32 epoch) -> JSValue {
    auto scope = DECLARE_THROW_SCOPE(o->vm());
    JSValue reader = call_part(PART(Reader), { o, JSC::jsNumber(epoch) });
    RETURN_IF_EXCEPTION(scope, {});
    return reader;
  };
  optionOf = [](JSObject* o, JSValue key, JSValue receiver) {
    JSValue found = call_part(PART(Option), { o, key, receiver });
    return found == PART(Inherited) ? JSValue() : found;
  };
  isOrdinary = [](JSObject* o) { return call_part(PART(IsOrdinary), { o }).isTrue(); };
  isNamespace = [](JSObject* o) { return call_part(PART(IsNamespace), { o }).isTrue(); };
  noteStore = note_store, noteDisposal = [] { call_part(PART(TellDisposal), {}); };
  if (program.has_system && !is_launching) consider_scavenger();
  return BRIDGE.realm = realm, JSC::jsUndefined();
}
// Serves the request that the engine was started for, and returns when the program's top level has ended.
BINDING(run) {
  JSValue reply = await_reply(serve);
  // What the top level has left on the stack would show through the frames that serve each turn.
  careful_switches |= 1;
  return Natives::Guest::isCalledByLoop = false, reply;
}
// Goes on with a turn that has paused, and tells it whether the engine is idle.
BINDING(resume) {
  if (UNLIKELY(!BRIDGE.kept_by_jobs.isEmpty())) for (u64 key : std::exchange(BRIDGE.kept_by_jobs, {})) BRIDGE.loans.append(key - 1);
  if (UNLIKELY(!BRIDGE.changed_texts.isEmpty())) tell_changed_texts();
  if (UNLIKELY(BRIDGE.lent | BRIDGE.loans.size())) reclaim(0, 0);
  if (UNLIKELY(BRIDGE.all_watches.hasBeenInvalidated())) adopt_changes();
  if (UNLIKELY(BRIDGE.changes)) tell_changes();
  return start_message(), put(RETURN_OP), put_value(JSC::jsBoolean(Natives::Guest::isIdle())), await_reply([] { return programStack; });
}
BINDING(trackContexts) { return beginTrackingAsyncContexts(realm), JSC::jsUndefined(); }
BINDING(isTooLong) { return JSC::jsBoolean(is_too_long(ARGUMENT(0))); }
BINDING(isJobOfPause) { return JSC::jsBoolean(is_job_of_pause()); }
INLINE JSValue make_request(JSC::JSGlobalObject* realm, i32 op, u64 count, auto value_at) {
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  // An overflow between a request and its reply would leave the program waiting in the wrong call.
  if ((P)currentStackPointer() < (P)realm->vm().softStackLimit() + StaticTierGuard::roomForRequest) return JSC::throwStackOverflowError(realm, scope), JSValue();
  if (BRIDGE.is_answering) return JSC::throwTypeError(realm, scope, "Statically compiled code cannot be called here"_s), JSValue();
  if (UNLIKELY(!BRIDGE.changed_texts.isEmpty()) && !BRIDGE.start && op != TRACE_OP && op != SWEEP_OP && op != JOINT_OP && !is_about_key(op)) tell_changed_texts();
  // No request of the program ends behind what a job of the engine does to a copy. That may still be reading its operands.
  if (UNLIKELY(BRIDGE.lent | BRIDGE.loans.size()) && !BRIDGE.depth && !BRIDGE.start && (op < NEW_OP || (op >= TICK_OP && op <= SETTLED_OP))) reclaim(0, 0);
  if (UNLIKELY(BRIDGE.all_watches.hasBeenInvalidated()) && !BRIDGE.start && (op <= NEW_OP || (op >= TICK_OP && op <= SETTLED_OP))) adopt_changes();
  if (UNLIKELY(BRIDGE.changes) && !BRIDGE.start && op != TRACE_OP && op != SWEEP_OP && op != JOINT_OP) tell_changes();
  u64 room = 0;
  for (u64 n = 0; n < count; n++) {
    JSValue x = value_at(n);
    if (n && x.isObject()) hand_back(JSC::asObject(x));
    if (JSObject* o = x.getObject(); o && o != BRIDGE.gift && o->type() != JSC::ProxyObjectType && (o->type() != JSC::Uint8ArrayType || o->butterfly())) prepare_object(o);
    if (!x.isCell() || x.isObject()) continue;
    room += room_to_cross(x);
    if (UNLIKELY(x.isSymbol()) && room < UPPER_END) prepare_symbol(JSC::asSymbol(x));
  }
  RETURN_IF_EXCEPTION(scope, {});
  // An error would give a script the main realm.
  if (UNLIKELY(late_since) && !is_stopping()) late_since = 0;
  if (UNLIKELY(room) && !program_has_room(room)) return BRIDGE.has_realms ? JSC::throwException(realm, scope, JSC::jsString(realm->vm(), String("Out of memory"_s))) : JSC::throwOutOfMemoryError(realm, scope), JSValue();
  start_message();
  JSValue id = count && value_at(0).isObject() ? static_id(JSC::asObject(value_at(0))) : JSC::jsUndefined();
  B is_shown = id.isNumber() && id.asNumber() < 0;
  is_shown ? (put(INSPECT_OP), put(count + 1), put_value(id), put_value(JSC::jsNumber(op))) : (put(op), put(count));
  for (u64 n = is_shown; n < count; n++) {
    JSValue x = value_at(n);
    // It is usually the receiver too.
    if (id.isInt32() && x == value_at(0) && !BRIDGE.gift) put(Tag::Static), put(id.asInt32());
    else if (x.isString() && !JSC::asString(x)->isRope()) put(Tag::String), put_text(JSC::asString(x)->tryGetValue(false));
    else put_value(x);
  }
  scope.release();
  JSValue reply = await_reply([] { return programStack; });
  if (UNLIKELY(BRIDGE.copied_bytes) && id.isNumber()) weigh_copy(id.asNumber());
  return reply;
}
BINDING(request) {
  i32 op = ARGUMENT(0).asNumber();
  u64 count = frame->argumentCount() - 1;
  if (JSValue found = BRIDGE.exposed && !BRIDGE.is_answering ? peek(op, count, ARGUMENT(1), ARGUMENT(2)) : JSValue()) return found;
  return make_request(realm, op, count, [&](u64 n) { return ARGUMENT(n + 1); });
}
// Takes the result and the bytes. A handle of it holds about as much, which no look at the object itself would tell.
BINDING(noteDeserialized) { return BRIDGE.deserialized = { ARGUMENT(0).getObject(), ARGUMENT(1).isObject() ? bytes_behind(JSC::asObject(ARGUMENT(1))) : 0 }, ARGUMENT(0); }
// See messages.h.
BINDING(followPlan) { return BRIDGE.runs_code ? JSC::jsUndefined() : follow_plan(JSC::asObject(ARGUMENT(0))); }
// Whoever queues a tick sets this field to 1.
constexpr i32 MARKED_TICK = 2;
BINDING(markTick) {
  if (auto* queue = defaultGlobalObject(realm)->m_nextTickQueue.get(); queue && !queue->isEmpty()) queue->internalField(0).setWithoutWriteBarrier(JSC::jsNumber(MARKED_TICK));
  return JSC::jsUndefined();
}
// Whether none has been queued since, and no other code is below the loop that runs them.
BINDING(isLastTick) {
  auto* queue = defaultGlobalObject(realm)->m_nextTickQueue.get();
  return JSC::jsBoolean(queue && queue->internalField(0).get() == JSC::jsNumber(MARKED_TICK) && !JSC::vmEntryRecord(realm->vm().topEntryFrame)->prevTopEntryFrame());
}
// The trap of that name. Its list of arguments is a new array.
BINDING(apply) {
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  JSObject* handler = JSC::asObject(frame->thisValue());
  if (handler->getDirect(0).asNumber() < 0) {
    JSValue f = handler->get(realm, JSC::Identifier::fromString(realm->vm(), "applySlowly"_s));
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSC::call(realm, f, JSC::getCallData(f), handler, JSC::ArgList(frame)));
  }
  auto* args = downcast<JSC::JSArray>(ARGUMENT(2));
  if (UNLIKELY(BRIDGE.copies) && args->length() == 2) offer_copy(args->getIndexQuickly(0), args->getIndexQuickly(1));
  RELEASE_AND_RETURN(scope, make_request(realm, CALL_OP, 2 + args->length(), [&](u64 n) { return n > 1 ? args->getIndexQuickly(n - 2) : n ? ARGUMENT(1) : handler->getDirect(1); }));
}
// The same without the trap.
static JSC::EncodedJSValue JSC_HOST_CALL_ATTRIBUTES call_wrapper(JSC::JSGlobalObject* realm, JSC::CallFrame* frame) {
  if (UNLIKELY(BRIDGE.crumbs) && ARGUMENT(0).isObject()) BRIDGE.hosts.prefetch(JSC::asObject(ARGUMENT(0)));
  JSValue self = frame->thisValue().toThis(realm, JSC::ECMAMode::strict());
  if (UNLIKELY(BRIDGE.copies) && frame->argumentCount() == 2) offer_copy(ARGUMENT(0), ARGUMENT(1));
  return JSValue::encode(make_request(realm, CALL_OP, 2 + frame->argumentCount(), [&](u64 n) { return n > 1 ? frame->uncheckedArgument(n - 2) : n ? self : frame->jsCallee(); }));
}
// The part of a "then" whose realm its resolving functions have, as in the engine's realmForThenableJob. Null stands for the main one.
static JSObject* origin_of(JSObject* f) {
  for (JSObject* outer = nullptr;;) {
    while (auto* bound = dynamicDowncast<JSC::JSBoundFunction>(f)) f = bound->targetFunction();
    auto* proxy = dynamicDowncast<JSC::ProxyObject>(f);
    if (proxy && proxy->isRevoked()) return outer;
    if (!proxy || proxy->realm() == BRIDGE.realm) return f;
    outer = proxy, f = proxy->target();
  }
}
BINDING(originOf) { return origin_of(JSC::asObject(ARGUMENT(0))) ?: JSC::jsUndefined(); }
static JSC::EncodedJSValue JSC_HOST_CALL_ATTRIBUTES do_nothing(JSC::JSGlobalObject*, JSC::CallFrame* frame) { return JSValue::encode(frame->jsCallee()); }
// A new object of the realm that another one leads to. It is a function if the second argument says whether that constructs.
BINDING(blankBeside) {
  JSObject* given = JSC::asObject(ARGUMENT(0));
  auto* other = (origin_of(given) ?: given)->structure()->realm() ?: realm;
  if (!ARGUMENT(1).isBoolean()) return JSC::constructEmptyObject(other);
  return JSC::JSFunction::create(realm->vm(), other, 0, emptyString(), do_nothing, JSC::ImplementationVisibility::Private, JSC::NoIntrinsic, ARGUMENT(1).isTrue() ? do_nothing : JSC::callHostFunctionAsConstructor);
}
// As in host.js.
enum class Outcome { Rejected, Resolved, Inspected };
// A resolving function of another realm. Until one of the two is called, the first has the static function that takes the outcome.
constexpr auto TAKER = JSC::JSFunctionWithFields::Field::ResolvingPromise, FIRST_RESOLVER = JSC::JSFunctionWithFields::Field::ResolvingOther;
static JSValue give_outcome(JSC::JSGlobalObject* realm, JSC::JSFunctionWithFields* first, Outcome outcome, JSValue value) {
  auto& vm = realm->vm();
  auto scope = DECLARE_THROW_SCOPE(vm);
  JSValue taker = first->getField(TAKER), then = JSC::jsUndefined();
  if (taker.isNull()) return JSC::jsUndefined();
  if ((P)currentStackPointer() < (P)vm.softStackLimit() + StaticTierGuard::roomForCall) return JSC::throwStackOverflowError(realm, scope), JSValue();
  first->setField(vm, TAKER, JSC::jsNull());
  // An error of this read is of the function's realm too.
  auto is_read_here = [](JSObject* o) { return o->type() == JSC::ProxyObjectType ? !handler_of(o) : o->structure()->realm() != BRIDGE.realm && !static_id(o).isNumber(); };
  if (JSObject* o = value.getObject(); o && outcome == Outcome::Resolved && is_read_here(o)) {
    outcome = Outcome::Inspected, then = o->get(realm, vm.propertyNames->then);
    if (auto* exception = scope.exception()) {
      if (!scope.tryClearException()) return {};
      outcome = Outcome::Rejected, value = exception->value(), then = JSC::jsUndefined();
    }
    if (!then.isCallable()) then = JSC::jsUndefined();
  }
  if (is_too_long(value)) outcome = Outcome::Rejected, value = JSC::createOutOfMemoryError(realm);
  for (;;) {
    JSValue values[] = { taker, JSC::jsUndefined(), JSC::jsNumber((i32)outcome), value, then };
    JSValue is_circular = make_request(BRIDGE.realm, CALL_OP, std::size(values), [&](u64 n) { return values[n]; });
    if (scope.exception()) break;
    if (!is_circular.isTrue()) return JSC::jsUndefined();
    outcome = Outcome::Rejected, value = JSC::createTypeError(realm, "Cannot resolve a promise with itself"_s);
  }
  // The script has timed out, or the static stack is full. Only the taker knows whether the outcome has arrived.
  first->setField(vm, TAKER, taker);
  if (scope.tryClearException()) JSC::throwStackOverflowError(realm, scope);
  return {};
}
template<Outcome outcome> static JSC::EncodedJSValue JSC_HOST_CALL_ATTRIBUTES resolver(JSC::JSGlobalObject* realm, JSC::CallFrame* frame) {
  JSValue first = uncheckedDowncast<JSC::JSFunctionWithFields>(frame->jsCallee())->getField(FIRST_RESOLVER);
  return JSValue::encode(give_outcome(realm, uncheckedDowncast<JSC::JSFunctionWithFields>(first), outcome, ARGUMENT(0)));
}
// Takes a function of another realm, the "then" that leads to it, the thenable and the taker.
BINDING(callThen) {
  auto& vm = realm->vm();
  auto scope = DECLARE_THROW_SCOPE(vm);
  auto* other = (origin_of(JSC::asObject(ARGUMENT(0))) ?: realm)->realm();
  auto make = [&](JSC::NativeFunction f) {
    return JSC::JSFunctionWithFields::create(vm, other, vm.getHostFunction(f, JSC::ImplementationVisibility::Public, JSC::callHostFunctionAsConstructor, 1, emptyString()));
  };
  auto *resolve = make(resolver<Outcome::Resolved>), *reject = make(resolver<Outcome::Rejected>);
  resolve->setField(vm, TAKER, ARGUMENT(3));
  JSC::MarkedArgumentBuffer both;
  for (auto* f : { resolve, reject }) f->setField(vm, FIRST_RESOLVER, resolve), both.append(f);
  JSC::call(other, ARGUMENT(1), ARGUMENT(2), both, "|then| is not a function"_s);
  auto* exception = scope.exception();
  if (!exception) return JSC::jsUndefined();
  if (!scope.tryClearException()) return {};
  RELEASE_AND_RETURN(scope, give_outcome(other, resolve, Outcome::Rejected, exception->value()));
}
BINDING(give) {
  if (ARGUMENT(0).isObject()) JSC::gcProtect(BRIDGE.gift = JSC::asObject(ARGUMENT(0)));
  return ARGUMENT(0);
}
BINDING(isTree) { return JSC::jsBoolean(is_tree(ARGUMENT(0))); }
BINDING(watch) { return watch_promise(ARGUMENT(0), ARGUMENT(1), ARGUMENT(2).isTrue()); }
BINDING(advance) { return advance_stream(ARGUMENT(0), ARGUMENT(1), ARGUMENT(2)); }
// Takes the "next" of a form's iterators, and how many entries may cross as copies if the heap cannot grow by much.
BINDING(expectForms) { return JSC::gcProtect(BRIDGE.step_in_form = JSC::asObject(ARGUMENT(0))), BRIDGE.most_form_entries = ARGUMENT(1).asNumber(), JSC::jsUndefined(); }
// Takes whether the form has ended.
BINDING(copiesEntry) { return BRIDGE.form_entries = ARGUMENT(0).isTrue() ? 0 : BRIDGE.form_entries + 1, JSC::jsBoolean(copies_form_entry()); }
// Whether reading an element runs no code.
// The listed names of a plain object with many elements, or else undefined. To name an element takes ten times its size.
// So an index is a number, and a negative one stands for that many more in a row.
BINDING(packKeys) {
  auto& vm = realm->vm();
  JSObject* o = ARGUMENT(0).getObject();
  if (!o || o->type() != JSC::FinalObjectType || !JSC::hasIndexedProperties(o->indexingType()) || o->getPrototypeDirect() != realm->objectPrototype()) return JSC::jsUndefined();
  auto* sparse = JSC::hasAnyArrayStorage(o->indexingType()) ? o->butterfly()->arrayStorage()->m_sparseMap.get() : nullptr;
  u32 dense = std::min(o->getArrayLength(), o->getVectorLength());
  if (dense + (sparse ? sparse->size() : 0) < 4096) return JSC::jsUndefined();
  auto scope = DECLARE_THROW_SCOPE(vm);
  WTF::Vector<u32> others;
  if (sparse) for (auto& entry : *sparse) if (!(entry.attributes() & JSC::PropertyAttribute::DontEnum)) others.append(entry.index());
  std::ranges::sort(others);
  JSC::PropertyNameArrayBuilder names(vm, JSC::PropertyNameMode::Strings, JSC::PrivateSymbolMode::Exclude);
  o->getOwnNonIndexPropertyNames(realm, names, JSC::DontEnumPropertiesMode::Exclude);
  RETURN_IF_EXCEPTION(scope, {});
  auto* keys = JSC::constructEmptyArray(realm, nullptr);
  auto add = [&](JSValue key) { if (!scope.exception()) keys->putDirectIndex(realm, keys->length(), key); };
  i64 next = -1, more = 0;
  auto end_row = [&] { if (more) add(JSC::jsNumber(-std::exchange(more, 0))); };
  auto add_index = [&](u32 n) { std::exchange(next, n + 1l) == n ? (void)more++ : (end_row(), add(JSC::jsNumber(n))); };
  for (u32 n = 0; n < dense; n++) if (o->canGetIndexQuickly(n)) add_index(n);
  std::ranges::for_each(others, add_index), end_row();
  for (auto& name : names) add(JSC::identifierToJSValue(vm, name));
  RETURN_IF_EXCEPTION(scope, {});
  return keys;
}
BINDING(hasPlainElements) { return JSC::jsBoolean(JSC::isJSArray(ARGUMENT(0)) && !JSC::asObject(ARGUMENT(0))->anyObjectInChainMayInterceptIndexedAccesses()); }
BINDING(idOf) { return ARGUMENT(0).isObject() ? static_id(JSC::asObject(ARGUMENT(0))) : JSC::jsUndefined(); }
BINDING(handlerOf) { return (ARGUMENT(0).isObject() ? handler_of(JSC::asObject(ARGUMENT(0))) : nullptr) ?: JSC::jsUndefined(); }
BINDING(newWrapper) { return new_wrapper(JSC::asObject(ARGUMENT(0)), ARGUMENT(1).asNumber()); }
BINDING(wrapperAt) { return wrapper_at(ARGUMENT(0).asNumber()) ?: JSC::jsUndefined(); }
BINDING(hostAt) { return BRIDGE.hosts.real(ARGUMENT(0).asNumber()) ?: JSC::jsUndefined(); }
BINDING(setKnownLength) { return downcast<StaticTierArray>(ARGUMENT(0))->setKnownLength(ARGUMENT(1).asNumber()), ARGUMENT(1); }
BINDING(setPosition) {
  if (JSObject* o = ARGUMENT(0).getObject(); o && BRIDGE.hosts.id_of(o) >= 0) JSC::gcProtect(o), BRIDGE.hosts.add_builtin(o, ARGUMENT(1).asNumber());
  return JSC::jsUndefined();
}
BINDING(setMarks) {
  BRIDGE.marks.clear(), BRIDGE.unmarked.fill({}, UNMARKED);
  for (u64 n = 0; n < frame->argumentCount(); n++) BRIDGE.marks.append(JSC::Identifier::fromString(realm->vm(), ARGUMENT(n).getString(realm)));
  return JSC::jsUndefined();
}
BINDING(makeError) { return JSValue::decode(jsFunctionMakeErrorWithCode(realm, frame)); }
// What src/js gets from $cpp, $newCppFunction or $bindgen, by "file:name".
BINDING(native) { return JS2Native::nativeBindingNamed(realm, ARGUMENT(0).getString(realm)); }
extern "C" JSC::EncodedJSValue Bun__StaticWeb__describeResponse(JSC::JSGlobalObject*, JSC::EncodedJSValue);
BINDING(describeResponse) { return JSValue::decode(Bun__StaticWeb__describeResponse(realm, JSValue::encode(ARGUMENT(0)))); }
extern "C" JSC::EncodedJSValue Bun__StaticWeb__amend(JSC::JSGlobalObject*, JSC::EncodedJSValue, JSC::EncodedJSValue list);
extern "C" void ReadableStream__markAsStaticBody(JSC::EncodedJSValue possibleReadableStream);
BINDING(amend) {
  ReadableStream__markAsStaticBody(JSValue::encode(ARGUMENT(0)));
  return JSValue::decode(Bun__StaticWeb__amend(realm, JSValue::encode(ARGUMENT(0)), JSValue::encode(ARGUMENT(1))));
}
extern "C" double Bun__StaticWeb__seenOfFile(JSC::EncodedJSValue blob, uint8_t step, JSC::EncodedJSValue argument);
BINDING(seenOfFile) { return JSC::jsNumber(Bun__StaticWeb__seenOfFile(JSValue::encode(ARGUMENT(0)), ARGUMENT(1).asNumber(), JSValue::encode(ARGUMENT(2)))); }
extern "C" JSC::EncodedJSValue Bun__StaticWeb__lendStream(JSC::JSGlobalObject*, JSC::EncodedJSValue blob, JSC::EncodedJSValue getStream);
BINDING(lendStream) { return JSValue::decode(Bun__StaticWeb__lendStream(realm, JSValue::encode(ARGUMENT(0)), JSValue::encode(ARGUMENT(1)))); }
extern "C" JSC::EncodedJSValue ReadableStream__takeQueueForStaticSource(JSC::JSGlobalObject*, JSC::EncodedJSValue possibleReadableStream);
BINDING(takeQueueOfStream) { return JSValue::decode(ReadableStream__takeQueueForStaticSource(realm, JSValue::encode(ARGUMENT(0)))); }
extern "C" void ReadableStream__showStaticUse(JSC::EncodedJSValue possibleReadableStream, uint8_t flags);
BINDING(showUseOfStream) { return ReadableStream__showStaticUse(JSValue::encode(ARGUMENT(0)), ARGUMENT(1).asNumber()), JSC::jsUndefined(); }
extern "C" JSC::EncodedJSValue WebStream__closedPromise(JSC::JSGlobalObject*, JSC::EncodedJSValue possibleStream);
BINDING(endingOfStream) { return JSValue::decode(WebStream__closedPromise(realm, JSValue::encode(ARGUMENT(0)))); }
extern "C" void WritableStream__markAsStarted(JSC::EncodedJSValue possibleWritableStream);
BINDING(startWritable) { return WritableStream__markAsStarted(JSValue::encode(ARGUMENT(0))), JSC::jsUndefined(); }
extern "C" JSC::EncodedJSValue WritableStream__storedError(JSC::EncodedJSValue possibleWritableStream);
BINDING(errorOfWritable) { return JSValue::decode(WritableStream__storedError(JSValue::encode(ARGUMENT(0)))) ?: JSC::jsUndefined(); }
BINDING(claimInput) { return Natives::Input::claim(realm); }
BINDING(lendInput) { return Natives::Input::lend(realm, ARGUMENT(0)); }
BINDING(handleOfStream) { return Natives::Input::handleOf(ARGUMENT(0)); }
BINDING(continueStream) { return Natives::Input::continueStream(realm, frame); }
BINDING(adoptEvent) {
  Bun::Bindgen::Generated::JSEventTarget::adoptEvent(realm, ARGUMENT(0), ARGUMENT(1), ARGUMENT(2).isTrue(), ARGUMENT(3).isTrue(), ARGUMENT(4).isTrue());
  return JSC::jsUndefined();
}
BINDING(followDispatch) { return Bun::Bindgen::Generated::JSEventTarget::followDispatch(realm, ARGUMENT(0), ARGUMENT(1).isTrue(), ARGUMENT(2).isTrue()); }
BINDING(adoptPort) { return Bun::Bindgen::Generated::JSEventTarget::adoptPort(realm, ARGUMENT(0), ARGUMENT(1).isTrue(), ARGUMENT(2).isTrue()), JSC::jsUndefined(); }
BINDING(followPort) { return Bun::Bindgen::Generated::JSEventTarget::followPort(realm, ARGUMENT(0), ARGUMENT(1).isTrue(), ARGUMENT(2).isTrue()), JSC::jsUndefined(); }
BINDING(finishDispatch) { return Bun::Bindgen::Generated::JSEventTarget::finishDispatch(realm, ARGUMENT(0), ARGUMENT(1), ARGUMENT(2).asNumber(), ARGUMENT(3).asNumber(), ARGUMENT(4).asNumber()); }
// Returns its id, unless that is no signal or an aborted one.
BINDING(addAbortAlgorithm) {
  auto* signal = dynamicDowncast<Bun::Bindgen::Generated::JSAbortSignal>(ARGUMENT(0));
  return signal && !signal->isAborted() && ARGUMENT(1).isCallable() ? signal->addAbortAlgorithm(realm, ARGUMENT(1)) : JSC::jsUndefined();
}
// Takes whether the listener is for one event. See resistStopPropagation in Bun's internal/shared.
BINDING(resistingOptions) {
  auto& vm = realm->vm();
  JSObject* options = JSC::constructEmptyObject(vm, realm->nullPrototypeObjectStructure());
  options->putDirect(vm, JSC::Identifier::fromString(vm, "once"_s), ARGUMENT(0));
  return options->putDirect(vm, WebCore::builtinNames(vm).kResistStopPropagationPrivateName(), JSC::jsBoolean(true)), options;
}
BINDING(removeAbortAlgorithm) { return downcast<Bun::Bindgen::Generated::JSAbortSignal>(ARGUMENT(0))->removeAbortAlgorithm(realm, ARGUMENT(1).asNumber()), JSC::jsUndefined(); }
BINDING(offered) { return (*Natives::Handles<Natives::Offer>::all().extract(ARGUMENT(0).asNumber()).mapped())(realm); }
BINDING(joinLoop) { return Natives::Guest::join(realm, ARGUMENT(0), ARGUMENT(1), ARGUMENT(2).isTrue()), JSC::jsUndefined(); }
BINDING(addTask) { return Natives::Guest::addTask(realm, ARGUMENT(0), ARGUMENT(1).isTrue()), JSC::jsUndefined(); }
BINDING(finishJobs) { return Natives::Guest::finishJobs(), JSC::jsUndefined(); }
extern "C" void Bun__handleHandledPromise(Zig::GlobalObject*, JSC::JSPromise*);
BINDING(reportHandler) { return Bun__handleHandledPromise(uncheckedDowncast<Zig::GlobalObject>(BRIDGE.realm), downcast<JSC::JSPromise>(ARGUMENT(0))), JSC::jsUndefined(); }
BINDING(reportRejections) { return uncheckedDowncast<Zig::GlobalObject>(BRIDGE.realm)->handleRejectedPromises(), JSC::jsUndefined(); }
BINDING(isIdle) { return JSC::jsBoolean(Natives::Guest::isIdle()); }
// Of a wrapper that has crossed only once. Otherwise 0.
static u64 key_if_new(JSObject* o) {
  JSValue id = static_id(o);
  auto found = id.isNumber() && id.asNumber() > 0 ? BRIDGE.wrappers.find(table_key(id.asNumber())) : BRIDGE.wrappers.end();
  return found == BRIDGE.wrappers.end() || !found->value.is_new || found->value.object.get() != o || BRIDGE.anchored.contains(found->key) ? 0 : found->key;
}
// Unless a collection or many others have come since it has arrived. Returns whether it did.
static B take_for_collected(u64 key) {
  auto& entry = BRIDGE.wrappers.find(key)->value;
  auto& held = BRIDGE.recently_sent;
  for (u64 n = held.size(), left = 256; n-- && left--;) {
    if (held[n].get() != entry.object.get()) continue;
    held[n].swap(held.last()), held.removeLast();
    return entry.object.clear(), BRIDGE.weight -= std::exchange(entry.weight, 0), BRIDGE.collected.append(key), true;
  }
  return false;
}
// Takes a value that has just arrived, and that no code has seen. If its wrapper was made for that, it counts as collected.
BINDING(release) {
  JSObject* o = ARGUMENT(0).getObject();
  if (u64 key = o && handler_of(o) ? key_if_new(o) : 0) take_for_collected(key);
  return JSC::jsUndefined();
}
// Changes whenever static code has run.
BINDING(turns) { return JSC::jsNumber(BRIDGE.turns); }
// Asks for a call of `follow` behind the message that is being read.
BINDING(followLater) { return BRIDGE.has_promises = true, JSC::jsUndefined(); }
// As "release", for a buffer or a view whose bytes the engine has copied. Otherwise it takes a collection of each heap to free those.
BINDING(releaseBytes) {
  JSObject* o = ARGUMENT(0).getObject();
  if (!o || !is_near_limit()) return JSC::jsUndefined();
  auto* view = dynamicDowncast<JSC::JSArrayBufferView>(o);
  auto* wrapper = view && view->hasArrayBuffer() ? view->possiblySharedBuffer()->m_wrapper.get() : dynamicDowncast<JSC::JSArrayBuffer>(o);
  auto* buffer = wrapper ? wrapper->impl() : nullptr;
  if (!buffer || !buffer->isDetachable() || buffer->isWasmMemory() || buffer->byteLength() < (STRESSING ? 1 : 16 << 10)) return JSC::jsUndefined();
  // The program is likely to keep bytes that it sends in small parts, or for the second time. A new wrapper for each would only cost time.
  NO_ROOT u16 recent[64];
  u32 hash = WTF::intHash((u64)buffer->data() ^ (u64)collections << 48);
  if ((view && view->byteLength() < buffer->byteLength() / 2) || std::exchange(recent[hash % 64], hash >> 16) == hash >> 16) return JSC::jsUndefined();
  u64 outer = key_if_new(o), inner = key_if_new(wrapper);
  if (outer && inner && take_for_collected(outer) && (!view || take_for_collected(inner))) buffer->detach(realm->vm());
  return JSC::jsUndefined();
}
BINDING(ageTickQueue) { return Bun__ageNextTickQueue(), JSC::jsUndefined(); }
BINDING(followText) {
  u32 id = ARGUMENT(1).asNumber();
  if (told_url(id) == id) told_url(id) = 0;
  // The copy of its query is lent with it, while that leaves room for other loans.
  if (auto* url = dynamicDowncast<Bun::Bindgen::Generated::JSURL>(ARGUMENT(0)); id && url && url->m_searchParams && BRIDGE.may_tie && BRIDGE.loans.size() < 1 << 10)
    if (JSValue query = static_id(url->m_searchParams.get()); query.isNumber()) BRIDGE.loans.append(query.asNumber());
  return follow_text(ARGUMENT(0), id);
}
// Takes the new copy of a URL, and the copy of its query. See url_of_query.
BINDING(joinQuery) {
  auto* url = dynamicDowncast<Bun::Bindgen::Generated::JSURL>(ARGUMENT(0));
  auto* query = dynamicDowncast<Bun::Bindgen::Generated::JSURLSearchParams>(ARGUMENT(1));
  if (!url || !query) return JSC::jsUndefined();
  u32 id = Bun__StaticTier__idOfQuery(query->payload());
  if (!BRIDGE.changed_texts.contains(table_key(id))) Bun__StaticTier__forgetChangeOfQuery(query->payload());
  url->m_searchParams.set(realm->vm(), url, query), weigh_text(query, id, UINT32_MAX);
  return uncheckedDowncast<JSC::JSWeakMap>(PART(Times))->set(realm->vm(), query, url), JSC::jsUndefined();
}
// The other way round. Takes the id of a URL. If that has a copy, this returns its `searchParams`, whatever code has done to the getter.
BINDING(queryOfCopy) {
  auto& vm = realm->vm();
  auto scope = DECLARE_THROW_SCOPE(vm);
  u32 id = ARGUMENT(0).asNumber();
  JSObject* url = wrapper_at(id);
  if (!url || !url->inherits<Bun::Bindgen::Generated::JSURL>()) return JSC::jsUndefined();
  JSValue query = JSValue::decode(jsURLPrototypeGetter_searchParams(realm, JSValue::encode(url), vm.propertyNames->emptyIdentifier));
  RETURN_IF_EXCEPTION(scope, {});
  weigh_text(url, id, UINT32_MAX);
  return uncheckedDowncast<JSC::JSWeakMap>(PART(Times))->set(vm, JSC::asObject(query), url), query;
}
// Whether the copy of a URL or a query has a change that a full stack has kept from being told.
BINDING(isUntold) {
  auto waits = [](JSObject* o) {
    JSValue id = static_id(o);
    return id.isNumber() && id.asNumber() > 0 && BRIDGE.changed_texts.contains(table_key(id.asNumber()));
  };
  if (BRIDGE.changed_texts.isEmpty()) return JSC::jsBoolean(false);
  auto* url = dynamicDowncast<Bun::Bindgen::Generated::JSURL>(ARGUMENT(0));
  return JSC::jsBoolean(waits(JSC::asObject(ARGUMENT(0))) || (url && url->m_searchParams && waits(url->m_searchParams.get())));
}
BINDING(lend) { return JSC::jsNumber(BRIDGE.lent <= 1024 ? BRIDGE.lent++ : 1024); }
// One with no frames of its own. Takes its ErrorType.
BINDING(blankError) { return JSC::ErrorInstance::create(realm, String(), static_cast<JSC::ErrorType>(ARGUMENT(0).asNumber()), {}, String(), String()); }
BINDING(wasmMemory) { return real_wasm_memory(realm, ARGUMENT(0).asNumber()); }
BINDING(expectRealms) { return allow_whole_stack(), JSC::AOT::setStaticStackLimit(realm->vm(), state.stack_limit), BRIDGE.has_realms = true, StaticTierGuard::install(realm->vm(), realm, PART(Traps), PART(Inherited)), JSC::jsUndefined(); }
// The keys of a copy, but for those that its class makes.
BINDING(addedKeys) {
  auto& vm = realm->vm();
  JSC::PropertyNameArrayBuilder names(vm, JSC::PropertyNameMode::StringsAndSymbols, JSC::PrivateSymbolMode::Exclude);
  JSC::asObject(ARGUMENT(0))->structure()->getPropertyNamesFromStructure(vm, names, JSC::DontEnumPropertiesMode::Include);
  JSC::MarkedArgumentBuffer keys;
  for (auto& name : names) keys.append(JSC::identifierToSafePublicJSValue(vm, name));
  if (keys.hasOverflowed()) die("out of memory");
  return JSC::constructArray(realm, (JSC::ArrayAllocationProfile*)nullptr, keys);
}
BINDING(countReparenting) { return JSC::jsNumber(++StaticTierGuard::reparentings); }
// See anchor_tied.
OUTLINE void expect_ties(void) { if (!std::exchange(BRIDGE.may_tie, true) && !BRIDGE.keeps_wrappers) hold_all(); }
static void expect_elements(void) { if (BRIDGE.changes) CHANGES.switches_with_elements = 8; }
static void note_source(const String& text) {
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  KeepLastMatch kept { BRIDGE.realm };
  if (expect_ties(); (!BRIDGE.changes || CHANGES.followed.isEmpty() || CHANGES.wants_texts || text.contains("ze(Object.prototype)"_s) || has_part(text, "LSSocket"_s)) && !scope.exception())
    call_part(PART(ExpectChanges), { JSC::jsString(BRIDGE.realm->vm(), text) }), scope.clearExceptionExceptTermination();
  expect_elements();
}
BINDING(expectElements) { return expect_elements(), JSC::jsUndefined(); }
// See changes.h. A key is a string or a symbol.
BINDING(followObject) { return follow_object(JSC::asObject(ARGUMENT(0))), JSC::jsUndefined(); }
BINDING(followGetter) { return CHANGES.getter.set(realm->vm(), JSC::asObject(ARGUMENT(0))), CHANGES.call = JSC::getCallData(ARGUMENT(0)), JSC::jsUndefined(); }
BINDING(pollAfter) { return CHANGES.wants_texts = true, CHANGES.switches_to_poll = ARGUMENT(0).asNumber(), JSC::jsUndefined(); }
// Takes a word that is not empty, and a text. Or undefined for all code, or null for what has been evaluated.
BINDING(hasWord) {
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  String word = ARGUMENT(0).toWTFString(realm);
  RETURN_IF_EXCEPTION(scope, {});
  if (ARGUMENT(1).isUndefinedOrNull()) return JSC::jsBoolean(is_word_of_code(word, ARGUMENT(1).isNull()));
  String text = ARGUMENT(1).toWTFString(realm);
  RETURN_IF_EXCEPTION(scope, {});
  return JSC::jsBoolean(has_word(text, word));
}
// As in loop.js.
constexpr int FIRST_ENGINE_TIMER = 1 << 30;
// Each tier has its own timers. From now on their numbers differ, and each tier can clear the other's.
BINDING(shareTimers) {
  Bun__Timer__reserveId(FIRST_ENGINE_TIMER), Bun::staticTierPassesTimers = true;
  passTimer = [](JSC::CallFrame* frame, ASCIILiteral name, JSC::EncodedJSValue* result) {
    JSValue id = frame->argument(0);
    B is_for_static = BRIDGE.timer_depth == BRIDGE.depth, clears_number = name[0] == 'c' && (id.isNumber() || id.isString());
    if (!is_for_static && (!clears_number || (id.isNumber() && (id.asNumber() < 1 || id.asNumber() >= FIRST_ENGINE_TIMER)))) return false;
    // The reply may make a timer for a static one.
    SetForScope passes(BRIDGE.timer_depth, ~0ul);
    if (clears_number) {
      auto scope = DECLARE_THROW_SCOPE(BRIDGE.realm->vm());
      double number = id.toNumber(BRIDGE.realm);
      RETURN_IF_EXCEPTION(scope, (*result = {}, true));
      JSValue is_static = call_part(PART(Request), { JSC::jsNumber(PASS_TIMER_OP), BRIDGE.realm->globalThis(), JSC::jsNumber(JSC::purifyNaN(number)) });
      RETURN_IF_EXCEPTION(scope, (*result = {}, true));
      if (!is_static.isTrue()) return false;
    }
    JSC::MarkedArgumentBuffer values;
    values.append(JSC::jsNumber(PASS_TIMER_OP)), values.append(BRIDGE.realm->globalThis()), values.append(JSC::jsString(BRIDGE.realm->vm(), String(name)));
    for (u32 n = 0; n < frame->argumentCount(); n++) values.append(frame->uncheckedArgument(n));
    return *result = JSValue::encode(call_part(PART(Request), values)), true;
  };
  return JSC::jsUndefined();
}
// Calls a function for static code. What that does with timers is passed on to static code.
BINDING(callForTimer) {
  SetForScope passes(BRIDGE.timer_depth, BRIDGE.depth);
  return call_part(JSC::asObject(ARGUMENT(0)), {});
}
// Whether an object holds a value for the key, which a lazy member does once it has been read. Without one, whether a script has declared it with let, const or class.
BINDING(holds) {
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  auto key = ARGUMENT(0).toPropertyKey(realm);
  RETURN_IF_EXCEPTION(scope, {});
  JSObject* o = ARGUMENT(1).getObject();
  return JSC::jsBoolean(o ? !!o->getDirect(realm->vm(), key) : realm->globalLexicalEnvironment()->symbolTable()->contains(key.impl()));
}
BINDING(followGlobal) {
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  auto key = ARGUMENT(0).toPropertyKey(realm);
  RETURN_IF_EXCEPTION(scope, {});
  return JSC::jsNumber(follow_global(key, ARGUMENT(1).isTrue()));
}
BINDING(forgetChange) {
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  auto key = ARGUMENT(1).toPropertyKey(realm);
  RETURN_IF_EXCEPTION(scope, {});
  return forget_change(JSC::asObject(ARGUMENT(0)), key), JSC::jsUndefined();
}
// Takes an object with a static id. False if that is no wrapper.
BINDING(anchorWrapper) {
  JSObject* o = JSC::asObject(ARGUMENT(0));
  anchor_wrapper(o);
  JSValue id = static_id(o);
  auto found = id.isNumber() ? BRIDGE.anchored.find(table_key(id.asNumber())) : BRIDGE.anchored.end();
  return JSC::jsBoolean(found != BRIDGE.anchored.end() && found->value.get() == o);
}
// Returns whether wrappers outlast the engine's own collections.
BINDING(anchorTied) { return anchor_tied(), JSC::jsBoolean(BRIDGE.keeps_wrappers || BRIDGE.may_tie); }
BINDING(hasOtherCode) { return JSC::jsBoolean(BRIDGE.may_tie); }
// Takes `own_tables`, which have to stay alive.
BINDING(watchSources) {
  for (u32 n = 0; n < std::size(BRIDGE.own_tables); n++) BRIDGE.own_tables[n] = ARGUMENT(n).asCell();
  return noteSource = note_source, JSC::jsUndefined();
}
BINDING(observe) { return JSC::gcProtect(observer = JSC::asObject(ARGUMENT(0))), Bun__showLoadedModulesToStaticTier(realm), JSC::jsUndefined(); }
extern "C" JSC::EncodedJSValue Bun__networkSymbolForStaticTier(JSC::JSGlobalObject*, const String& name);
BINDING(networkSymbol) { return JSValue::decode(Bun__networkSymbolForStaticTier(realm, ARGUMENT(0).getString(realm))); }
// Whether one of Bun's modules has called the function that asks.
BINDING(isCalledByModule) {
  u32 count = 0;
  return JSC::jsBoolean(has_engine_frame(4, [&](auto& caller) {
    String file = Zig::hasSourcePosition(caller) ? Zig::displayPath(realm->vm(), caller) : emptyString();
    return !file.isEmpty() && ++count == 2 && (file.startsWith("node:"_s) || file.startsWith("internal:"_s));
  }));
}
// See HeldEntry.
BINDING(isInPreload) { return JSC::jsBoolean(heldEntry.stage == HeldEntry::Connected); }
BINDING(holdEntry) { return heldEntry.hold(ARGUMENT(0)), JSC::jsUndefined(); }
extern "C" bool Bun__StaticTier__hasResolver();
BINDING(hasResolver) { return JSC::jsBoolean(Bun__StaticTier__hasResolver()); }
BINDING(keepsWrappers) { return JSC::jsBoolean(BRIDGE.keeps_wrappers); }
BINDING(watchReal) { return watch_real(JSC::asObject(ARGUMENT(0)), BRIDGE.hosts.id_of(JSC::asObject(ARGUMENT(0)))), JSC::jsUndefined(); }
// Takes whether the engine has to look at old objects too, and whether the program has to release all at once. Returns how many static bytes only the tables had.
BINDING(collectJointly) { return JSC::jsNumber(collect_jointly(ARGUMENT(0).isTrue(), ARGUMENT(1).isTrue())); }
BINDING(keepWrappers) { return BRIDGE.keeps_wrappers = true, hold_all(), JSC::jsUndefined(); }
BINDING(markingWork) { return JSC::jsNumber(marking_work()); }
// In nanoseconds.
BINDING(threadTime) { return JSC::jsNumber(1e6 * thread_time()); }
BINDING(survivingSize) { return JSC::jsNumber(realm->vm().heap.sizeAfterLastCollection()); }
// Takes the bytes that the engine may allocate until a new context leads to a joint collection.
BINDING(allowScripts) { return BRIDGE.scripts = 0, BRIDGE.script_limit = realm->vm().heap.totalBytesAllocated() + ARGUMENT(0).asNumber(), JSC::jsUndefined(); }
// Takes whether only joint collections may take wrappers.
BINDING(expectCode) {
  expect_ties();
  if (BRIDGE.runs_code = true; ARGUMENT(0).isTrue() && !std::exchange(BRIDGE.keeps_wrappers, true)) hold_all();
  return JSC::jsUndefined();
}
// As Reflect.set.
BINDING(store) {
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  auto key = ARGUMENT(1).toPropertyKey(realm);
  RETURN_IF_EXCEPTION(scope, {});
  RELEASE_AND_RETURN(scope, JSC::jsBoolean(StaticTierGuard::store(realm, JSC::asObject(ARGUMENT(0)), key, ARGUMENT(2), ARGUMENT(3))));
}
BINDING(noteEnvironment) { return JSC::gcProtect(BRIDGE.environment = JSC::asObject(ARGUMENT(0))), ARGUMENT(0); }
BINDING(revoke) {
  if (auto* proxy = dynamicDowncast<JSC::ProxyObject>(ARGUMENT(0)); proxy && !proxy->isRevoked()) proxy->revoke(realm->vm());
  return ARGUMENT(0);
}
// ArrayBuffer.prototype of the realm of an object, if that is another one.
BINDING(foreignBuffers) {
  auto* other = ARGUMENT(0).isObject() ? JSC::asObject(ARGUMENT(0))->structure()->realm() : nullptr;
  return other && other != realm ? other->arrayBufferStructure(JSC::ArrayBufferSharingMode::Default)->storedPrototype() : JSC::jsNull();
}
// Their paths are followed again.
BINDING(forgetBuiltins) {
  for (auto* constant : BRIDGE.constants.values()) constant->builtin.clear();
  return JSC::jsUndefined();
}
BINDING(isDeep) { return JSC::jsBoolean((P)currentStackPointer() < (P)realm->vm().softStackLimit() + 512 * KB); }
// What onResolve makes of a name, its importer and the kind of request. For a key alone, whether a plugin or a mock has that module.
BINDING(askPlugins) {
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  String name = ARGUMENT(0).toWTFString(realm);
  RETURN_IF_EXCEPTION(scope, {});
  String from = ARGUMENT(1).toWTFString(realm);
  RETURN_IF_EXCEPTION(scope, {});
  i32 kind = ARGUMENT(2).isNumber() ? JSC::toInt32(ARGUMENT(2).asNumber()) : -1;
  auto& plugins = defaultGlobalObject(realm)->onLoadPlugins;
  if (plugins.hasVirtualModules() && plugins.virtualModules->contains(name)) return kind < 0 ? JSC::jsBoolean(true) : ARGUMENT(0);
  BunString asked = Bun::toString(name), importer = Bun::toString(from);
  RELEASE_AND_RETURN(scope, JSValue::decode(Bun__StaticTier__askPlugins(realm, &asked, &importer, kind)));
}
BINDING(microtasks) { return JSC::jsNumber(realm->microtaskQueue().size()); }
BINDING(settle) { return settle_copy(downcast<JSC::JSPromise>(ARGUMENT(0)), ARGUMENT(1).isTrue(), ARGUMENT(2)), JSC::jsUndefined(); }
// The same from the job of the static promise. It also takes the id of that, and the last two operands of `overtake`.
BINDING(settleInTurn) {
  auto* copy = pending_promise(ARGUMENT(0).getObject());
  if (!copy) return JSC::jsUndefined();
  auto places = places_of_reactions(copy, ARGUMENT(3).asNumber());
  size_t others = realm->microtaskQueue().size();
  settle_copy(copy, ARGUMENT(1).isTrue(), ARGUMENT(2));
  return overtake(realm->microtaskQueue(), others, places.span(), ARGUMENT(4).asNumber(), ARGUMENT(5)), JSC::jsUndefined();
}
BINDING(takeReactions) {
  auto* copy = pending_promise(ARGUMENT(0).getObject());
  return copy ? take_reactions(copy) : JSC::jsUndefined();
}
// `then` would read the promise's `constructor`.
BINDING(handle) { return downcast<JSC::JSPromise>(ARGUMENT(0))->performPromiseThen(realm->vm(), realm, ARGUMENT(1), ARGUMENT(1), JSC::jsUndefined()), JSC::jsUndefined(); }
// A transfer only copies a pinned buffer.
BINDING(pinBuffer) {
  auto* buffer = downcast<JSC::JSArrayBuffer>(ARGUMENT(0))->impl();
  return ARGUMENT(1).isTrue() ? buffer->pin() : buffer->unpin(), JSC::jsUndefined();
}
BINDING(weight) { return JSC::jsNumber(BRIDGE.weight); }
// With the weak keys.
BINDING(wrapperCount) { return JSC::jsNumber(BRIDGE.wrappers.size() + BRIDGE.keys); }
// Of both heaps.
BINDING(sizeOfBoth) { return JSC::jsNumber(realm->vm().heap.sizeAfterLastFullCollection() + pages_in_use() * PAGE); }
// The next collection may take the wrapper of this id although it is anchored. Returns whether it is.
BINDING(loosen) {
  u64 key = table_key(ARGUMENT(0).asNumber());
  B is_anchored = BRIDGE.anchored.contains(key);
  if (is_anchored) BRIDGE.loosened.append(key);
  return JSC::jsBoolean(is_anchored);
}
// The next collection may take this object although it has a handle. Also takes whether that is isolated.
BINDING(weaken) {
  if (u32 id = ARGUMENT(0).asNumber(); BRIDGE.hosts[id].has_object()) BRIDGE.weakened.append({ id, ARGUMENT(1).isTrue(), {} });
  return JSC::jsUndefined();
}
BINDING(takeTrace) {
  Vector words = std::exchange(BRIDGE.trace, {});
  auto buffer = JSC::ArrayBuffer::create(asByteSpan(std::span(words.items, words.length)));
  return free(words.items), JSC::JSArrayBuffer::create(realm->vm(), realm->arrayBufferStructure(JSC::ArrayBufferSharingMode::Default), WTF::move(buffer));
}
// Takes for each node of the last trace whether it has survived.
BINDING(dropTargets) { return drop_loose_targets(downcast<JSC::JSArrayBufferView>(ARGUMENT(0))->span()), JSC::jsUndefined(); }
// Takes whether it has to look at old objects too, the edges of `mirror` if any, and whether sweeping can wait. In the first case, it returns the size of the heap.
BINDING(collect) {
  auto& vm = realm->vm();
  auto weakened = std::exchange(BRIDGE.weakened, {});
  auto loosened = std::exchange(BRIDGE.loosened, {});
  auto let_go = [&] __attribute__((noinline)) {
    if (!ARGUMENT(1).isObject()) anchor_tied();
    if (!BRIDGE.keeps_wrappers || ARGUMENT(1).isObject()) end_round();
    for (auto& [id, is_isolated, object] : weakened) object = JSC::Weak(BRIDGE.hosts[id].get()), BRIDGE.hosts.clear(id);
    for (u64 key : loosened) BRIDGE.anchored.remove(key);
  };
  // Or the last of those would show through the collector's frames, every time.
  let_go(), scrub_stack();
  if (!ARGUMENT(0).isTrue()) vm.heap.collectSync();
  else if (ARGUMENT(2).isTrue()) vm.heap.collectSync(JSC::CollectionScope::Full);
  // A native object lets go of what it holds when it is swept.
  else vm.heap.collectNow(JSC::Sync, JSC::CollectionScope::Full);
  u64 left_out = 0;
  for (auto& [id, is_isolated, object] : weakened) if (object) left_out += is_isolated, BRIDGE.hosts.set(id, object.get());
  for (u64 key : loosened) if (auto found = BRIDGE.wrappers.find(key); found != BRIDGE.wrappers.end() && found->value.object) anchor_wrapper(found->value.object.get());
  if (BRIDGE.keeps_wrappers || BRIDGE.may_tie) hold_all();
  find_collected();
  // Those take time to trace too, though they have no nodes.
  return JSC::jsNumber(ARGUMENT(0).isTrue() ? vm.heap.size() + 256 * left_out : 0);
}
// Otherwise dead objects keep what they own until others of their kind are made, which may be never.
BINDING(sweep) {
  auto& heap = realm->vm().heap;
  JSC::DeferGCForAWhile deferred(realm->vm());
  if (!heap.objectSpace().isMarking()) heap.sweepSynchronously();
  return JSC::jsUndefined();
}
}
template<auto f> static JSC::EncodedJSValue JSC_HOST_CALL_ATTRIBUTES bound(JSC::JSGlobalObject* realm, JSC::CallFrame* frame) { return JSValue::encode(f(realm, frame)); }
static JSObject* new_binding(JSC::JSGlobalObject* realm) {
  auto& vm = realm->vm();
  JSObject* binding = JSC::constructEmptyObject(realm);
#define X(name) binding->putDirect(vm, JSC::Identifier::fromString(vm, #name ""_s), JSC::JSFunction::create(vm, realm, 0, #name ""_s, bound<Binding::name>, JSC::ImplementationVisibility::Private));
  X(connect) X(run) X(resume) X(request) X(idOf) X(handlerOf) X(newWrapper) X(wrapperAt) X(hostAt) X(setKnownLength) X(setPosition) X(setMarks) X(makeError) X(native) X(joinLoop) X(expectRealms) X(askPlugins) X(settle) X(weight) X(weaken) X(collect) X(sweep)
  X(turns) X(finishJobs) X(reportRejections) X(reportHandler) X(isIdle) X(microtasks) X(settleInTurn) X(takeReactions) X(followLater) X(blankError) X(lend) X(isTooLong) X(isJobOfPause) X(trackContexts) X(ageTickQueue) X(loosen) X(dropTargets) X(pinBuffer) X(watchReal) X(wasmMemory) X(watchSources) X(keepsWrappers) X(anchorWrapper) X(anchorTied)
  X(apply) X(noteDeserialized) X(followPlan) X(markTick) X(isLastTick) X(give) X(handle) X(expectCode) X(store) X(isDeep) X(noteEnvironment) X(revoke) X(foreignBuffers) X(forgetBuiltins) X(countReparenting) X(describeResponse) X(amend) X(seenOfFile) X(lendStream) X(takeQueueOfStream) X(showUseOfStream) X(endingOfStream) X(startWritable) X(errorOfWritable) X(offered)
  X(observe) X(followText) X(joinQuery) X(queryOfCopy) X(isUntold) X(networkSymbol) X(isCalledByModule) X(hasResolver) X(hasOtherCode) X(originOf) X(callThen) X(blankBeside) X(followObject) X(holds) X(followGlobal) X(followGetter) X(pollAfter) X(expectElements) X(hasWord) X(shareTimers) X(callForTimer) X(forgetChange) X(takeTrace) X(wrapperCount) X(sizeOfBoth)
  X(claimInput) X(lendInput) X(handleOfStream) X(continueStream) X(watch) X(advance) X(expectForms) X(copiesEntry) X(isTree) X(hasPlainElements) X(packKeys)
  X(isInPreload) X(holdEntry)
  X(adoptEvent) X(followDispatch) X(adoptPort) X(followPort) X(finishDispatch) X(addAbortAlgorithm) X(resistingOptions) X(removeAbortAlgorithm) X(addTask)
  X(collectJointly) X(keepWrappers) X(markingWork) X(threadTime) X(survivingSize) X(allowScripts) X(addedKeys) X(release) X(releaseBytes)
#undef X
  return binding;
}

// What the program calls

static void host_number(f64 number) { BRIDGE.outgoing.append(Bridge::Item { number, nullptr }); }
// A message starts with text.
static void host_text(P s) {
  if (UNLIKELY(!the_bridge)) make_bridge();
  state.is_in_message = true;
  BRIDGE.outgoing.append(Bridge::Item { 0, unowned(s) });
}
static void host_bytes(P bytes) { host_text(bytes); }
// About what the engine maps as it starts.
RARE void make_room_for_engine(u64 bytes = 192 << 20) {
  if (!makes_room_beside_heap(bytes) && state.used_pages * PAGE > 8 << 20) collect(AMID_OBJECT | FULLY), makes_room_beside_heap(bytes);
}
// The frames that serve a request have words that they never write. This runs on the other stack, so it also reaches that of "serve".
static UNSANITIZED void scrub_engine_stack(void) {
  for (auto& word : std::span((volatile u64*)engineStack - 512, 512)) word = 0;
}
RARE void make_wanted_room(void) {
  while (BRIDGE.wanted_room) {
    if (STRESSING && (provoke(), until_collection < 0)) collect(AMID_OBJECT);
    has_room(std::exchange(BRIDGE.wanted_room, 0)), switchStack(&programStack, nullptr, [] { return engineStack; });
  }
}
OUTLINE void forget_released_bytes(void) {
  Locker locker(BRIDGE.lock);
  BRIDGE.has_released_bytes = false;
  for (P bytes : std::exchange(BRIDGE.released_bytes, {})) if (BRIDGE.shared.remove(bytes)) release_common(bytes);
}
// Its frame must have no variables. The previous string of the engine would show through them while room is made for the next.
static void host_switch(u64 jobs, u64 ticks, u64 flags) {
  if (UNLIKELY(!BRIDGE.realm) && lean.is_on) make_room_for_engine();
  BRIDGE.jobs = jobs, BRIDGE.ticks = ticks, BRIDGE.flags = flags, BRIDGE.turns++;
  if (UNLIKELY(careful_switches)) scrub_engine_stack();
  switchStack(&programStack, engineStack, serve);
  if (UNLIKELY(BRIDGE.wanted_room)) scrub_stack(), make_wanted_room();
  if (UNLIKELY(careful_switches)) careful_switches--, scrub_stack();
  if (UNLIKELY(Natives::Loop::isNewTurn)) Natives::Loop::isNewTurn = false, sys_wipe();
  if (UNLIKELY(BRIDGE.has_released_bytes.load(std::memory_order_relaxed))) forget_released_bytes();
}
INLINE Bridge::Item take_item(void) { return state.is_in_message = true, BRIDGE.incoming[BRIDGE.taken++]; }
// Not at the last item, since that has yet to be looked up. An overflow there would leave a request without its reply.
static void host_end_message(void) { state.is_in_message = false; }
static f64 host_take_number(void) { return purify(take_item().number); }
static P host_take_text(void) { return take_item().pointer; }
// The id of an object that has no wrapper any more, or 0. A message that is still being read may be about to make a new one.
static i64 host_collected(void) {
  while (UNLIKELY(BRIDGE.collected.size()) && !BRIDGE.start) {
    if (BRIDGE.releases_left-- <= 0) return BRIDGE.releases_left = 16, 0;
    u64 key = BRIDGE.collected.takeLast();
    if (auto found = BRIDGE.wrappers.find(key); found != BRIDGE.wrappers.end() && !found->value.object)
      return BRIDGE.weight -= found->value.weight, BRIDGE.wrappers.remove(found), BRIDGE.static_reactions.remove(key), (i32)(key - 1);
  }
  return 0;
}
// A form may have got files since it arrived. A loop over a long one causes many sweeps, so only its end counts, and only now and then.
static void measure_again(JSObject* o, u64 id) {
  if (is_crumb(id) || o->type() <= JSC::LastJSCObjectType || (BRIDGE.form_entries > 4096 && BRIDGE.sizes[id] > 4 << 20 && collections % 17)) return;
  u32 size = std::clamp<u64>(Bun__StaticWeb__contentSize(JSValue::encode(o), 4096), BRIDGE.sizes[id], UINT32_MAX);
  BRIDGE.weight -= host_weight(id);
  BRIDGE.held_bytes += size - std::exchange(BRIDGE.sizes[id], size);
  BRIDGE.weight += host_weight(id);
}
// Frees an id that is not used any more, or whose object is gone. Returns whether it did.
static B host_release(u64 id, B is_unused) {
  JSObject* o = BRIDGE.hosts[id].object;
  if (BRIDGE.hosts[id].has_object()) measure_again(o, id);
  if (o && (!is_unused || BRIDGE.start)) return false;
  if (o) BRIDGE.hosts.clear(id), BRIDGE.dropped_bytes += BRIDGE.sizes[id];
  BRIDGE.lasting_bytes = std::min(BRIDGE.lasting_bytes, BRIDGE.held_bytes -= BRIDGE.sizes[id]);
  BRIDGE.crumbs -= is_crumb(id), BRIDGE.keys -= BRIDGE.key_ids.clear(id);
  return BRIDGE.weight -= host_weight(id), BRIDGE.watched_ids.clear(id), BRIDGE.free_ids.append(id), true;
}
static void host_note_key(u64 id) {
  if (BRIDGE.key_ids.size() <= id) BRIDGE.key_ids.ensureSize(2 * id);
  BRIDGE.keys += !BRIDGE.key_ids.quickSet(id);
  if (is_crumb(id)) BRIDGE.weight -= host_weight(id), BRIDGE.accesses[id] = 0, BRIDGE.crumbs--, BRIDGE.weight += host_weight(id);
}
// To look for cycles takes far more memory than the handles do. If that is short, it leaves out those whose objects lead to no others.
static B host_is_traced(u64 id, u64 count) {
  NO_ROOT u64 asked_in;
  NO_ROOT B is_short;
  if (std::exchange(asked_in, BRIDGE.turns) != BRIDGE.turns) is_short = count > 1 << 16 && is_much(64 * count);
  if (BRIDGE.hosts[id].is_parked()) return false;
  JSObject* o = is_short || (is_crumb(id) && !BRIDGE.runs_code) ? BRIDGE.hosts[id].get() : nullptr;
  if (!o || BRIDGE.key_ids.get(id) || o->structure()->outOfLineSize()) return true;
  if (JSC::isTypedArrayType(o->type())) return false;
  if (!JSC::isJSArray(o) || !BRIDGE.realm->isOriginalArrayStructure(o->structure()) || o->getArrayLength() > 16) return true;
  for (u32 n = 0; n < o->getArrayLength(); n++) if (!o->canGetIndexQuickly(n) || o->getIndexQuickly(n).isObject()) return true;
  return false;
}
// A small cycle can hold much of the engine's memory.
static void host_tidy(void) {
  if (BRIDGE.held_bytes < 2 * BRIDGE.lasting_bytes + (pages_in_use() + SPARE_PAGES / 2) * PAGE) return;
  BRIDGE.lasting_bytes = BRIDGE.held_bytes;
  collect_all();
}
INLINE B is_connected(void) { return the_bridge && BRIDGE.realm; }
INLINE u64 requests_in_progress(void) { return is_connected() ? BRIDGE.depth : 0; }
INLINE JSC::JSGlobalObject* engine_realm(void) { return BRIDGE.realm; }
static B host_has_other_zone(void) {
  WTF::Vector<char16_t, 32> zone;
  return WTF::getTimeZoneOverride(zone), zone != BRIDGE.first_zone;
}
static i64 host_microtasks(void) { return !is_connected() ? -1 : BRIDGE.realm->microtaskQueue().size(); }
static B host_has_server(void) { return Natives::Loop::hasServer(); }
static B host_is_serving(void) { return Natives::Loop::isServing(); }
static B host_may_pause(void) { return Natives::Guest::isCalledByLoop && BRIDGE.depth == 1; }
INLINE Bun::JSNextTickQueue* tick_queue(void) { return is_connected() ? uncheckedDowncast<Zig::GlobalObject>(BRIDGE.realm)->m_nextTickQueue.get() : nullptr; }
static B host_has_ticks(void) { return tick_queue() && !tick_queue()->isEmpty(); }
static B host_runs_ticks(void) { return tick_queue() && tick_queue()->isRunning(); }
// Whether a script of node:vm below the caller has run out of time.
static B host_has_graphs(void) { return hasGraphs; }
static B host_is_stopping(void) { return is_connected() && (BRIDGE.realm->vm().traps().needHandling(JSC::VMTraps::NeedTermination) || BRIDGE.realm->vm().hasTerminationRequest()); }
// Lets such a script go on, if there is one. It throws when it has ended.
static B host_cancel_stop(void) {
  if (!host_is_stopping()) return false;
  auto& vm = BRIDGE.realm->vm();
  return WebCore::clientData(vm)->scriptAllowed() && !vm.traps().isDeferringTermination() && vm.cancelTermination();
}
// Arguments take no stack here, but as in the engine, a call whose arguments would not fit throws. Both stacks count.
static B lacks_room_for(u64 count) {
  // The limit falls with the depth, so a recursion that passes a long list ends soon. It stays above the engine's. As in src/emit.ts.
  u64 used = state.stack_top - std::min<u64>(state.stack_top, (u64)currentStackPointer());
  if (count + std::min(used / 4, MAX_ARGUMENTS / 8 * 3) + used / 128 > MAX_ARGUMENTS) return true;
  u64 bytes = std::min<u64>(8 * count, 256 * KB);
  return (u64)currentStackPointer() < STACK_BOTTOM + 8 * MB + bytes || (is_connected() && (P)engineStack < (P)BRIDGE.realm->vm().softStackLimit() + StaticTierGuard::roomForCall + bytes);
}
// Loading a file of the library or starting the engine cannot be tried again, so the stack must not run out on the way.
static u32 setups;
// Nor must a timeout of node:vm fail its requests.
static B defers_termination;
static B begin_setup(void) {
  if (is_prebuilding) return true;
  if (!setups && (u64)currentStackPointer() < STACK_BOTTOM + STACK_GUARD + 512 * KB) return false;
  if (!setups++ && (defers_termination = is_connected())) BRIDGE.realm->vm().traps().deferTermination(JSC::VMTraps::DeferAction::DeferForAWhile);
  return true;
}
static void end_setup(void) {
  if (!is_prebuilding && !--setups && defers_termination) BRIDGE.realm->vm().traps().undoDeferTermination(JSC::VMTraps::DeferAction::DeferForAWhile);
}
static B host_has_realms(void) { return BRIDGE.has_realms; }
static B host_has_changed_texts(void) { return !BRIDGE.changed_texts.isEmpty(); }
// See `takeSteps` in open/host.js.
static void tell_steps(const Bridge::ChangedText& change) {
  auto& vm = BRIDGE.realm->vm();
  JSC::MarkedArgumentBuffer values;
  values.append(change.object.get()), values.append(JSC::jsNull());
  for (auto& step : change.steps) values.append(JSC::jsNumber(step.kind)), values.append(JSC::jsString(vm, step.name)), values.append(JSC::jsString(vm, step.text));
  if (values.hasOverflowed()) die("out of memory");
  uncheckedDowncast<JSC::JSWeakMap>(PART(Times))->set(vm, change.object.get(), JSC::jsBoolean(true));
  Binding::make_request(BRIDGE.realm, RENEW_OP, values.size(), [&](u64 n) -> JSValue { return values.at(n); });
}
// Leaves a change for repeat_changes. Returns false if it has no room for a step of a query.
static B host_change_text(u64 id, u64 kind, P name, P text) {
  if (JSObject* o = peek_at_wrapper(id); !o || (o->inherits<Bun::Bindgen::Generated::JSURLSearchParams>() && url_of_query(o))) return true;
  // From APPEND to SET.
  if (kind >= 1 && kind <= 4) {
    if (BRIDGE.text_changes_size > 16 << 10) return false;
    BRIDGE.text_changes_size += 64 + (u64)LEN(name) + LEN(text);
  }
  // The whole text replaces what is before it.
  while (!kind && BRIDGE.text_changes.size() && BRIDGE.text_changes.last().id == id) BRIDGE.text_changes.removeLast();
  Bridge::TextChange change { (u32)id, (u32)kind, text_of(name), text_of(text) };
  return BRIDGE.text_changes.append(WTF::move(change)), true;
}
// Takes the time of an exposed date. Returns the one that it and its copy have from now on. Nothing is allocated, since the entry is there.
static f64 host_sync_time(u64 id, f64 time, B has_changed) {
  auto found = BRIDGE.wrappers.find(table_key(id));
  JSObject* o = found == BRIDGE.wrappers.end() ? nullptr : found->value.object.get();
  if (!o || o->type() != JSC::JSDateType) return time;
  auto* copy = uncheckedDowncast<JSC::DateInstance>(o);
  if (!has_changed && copy->internalNumber() == time) return time;
  auto* times = uncheckedDowncast<JSC::JSWeakMap>(PART(Times));
  JSValue sent = times->get(o);
  if (!sent.isNumber()) return time;
  if (!has_changed && (time == sent.asNumber() || (time != time && std::isnan(sent.asNumber())))) time = copy->internalNumber();
  return copy->setInternalNumber(purifyNaN(time)), times->set(BRIDGE.realm->vm(), o, JSC::jsNumber(purifyNaN(time))), purify(time);
}
// For each turn of a built-in's loop that may never end. The system library has to go on after a timeout, so this lets very many pass.
static B host_stops_loop(void) { return UNLIKELY(is_stopping()) && !setups && !state.is_in_message && (++BRIDGE.late_turns % 100000 == 0 || (BRIDGE.late_turns % 16 == 0 && is_overdue())); }
static B refuses_arguments(u64 count) { return program.parts && lacks_room_for(count) && (overflow_counted(0), true); }
// The id of the asynchronous context, or 0.
static i64 host_context(void) {
  JSObject* context = !is_connected() ? nullptr : BRIDGE.realm->m_asyncContextData->getInternalField(0).getObject();
  return context ? host_id(context) : 0;
}
// How many storages are disabled in that frame, or -1 if another one is in place.
static i64 host_masks(u64 id) {
  auto& vm = BRIDGE.realm->vm();
  JSObject* context = BRIDGE.realm->m_asyncContextData->getInternalField(0).getObject();
  if (!context || context != BRIDGE.hosts[id].get()) return -1;
  // This must not allocate. A frame is an object of AOT's, or has enough keys for its structure to keep its table (canDropTransitionChain).
  JSValue masked = context->getDirect(vm, WebCore::builtinNames(vm).maskedPublicName());
  return masked && JSC::isJSArray(masked) ? JSC::asArray(masked)->length() : 0;
}
static void host_enter(u64 id) { if (is_connected()) BRIDGE.realm->m_asyncContextData->putInternalField(BRIDGE.realm->vm(), 0, BRIDGE.hosts[id].get() ?: JSC::jsUndefined()); }

// Whether code in the engine has detached the static buffer of this id.
static B host_has_detached(u64 id) {
  JSObject* o = peek_at_wrapper(id);
  auto* buffer = o ? dynamicDowncast<JSC::JSArrayBuffer>(o) : nullptr;
  return buffer && buffer->impl()->isDetached();
}
static B host_is_promise(u64 id) { return BRIDGE.hosts[id] && BRIDGE.hosts[id]->structure() == BRIDGE.realm->promiseStructure(); }

// Or a hole.
static V host_primitive(JSValue x) {
  if (auto* text = x.isString() ? JSC::asString(x)->tryGetValueImpl() : nullptr) return str_fits(text->length(), !text->is8Bit()) ? P_V(str_of_kept(*const_cast<StringImpl*>(text))) : HOLE;
  return x.isNumber() ? f64_V(purify(x.asNumber())) : x.isBoolean() ? 2 + x.isTrue() : x.isUndefinedOrNull() ? x.isNull() : HOLE;
}
// A primitive or a method that has been read before needs no request. Or a hole.
static V host_get_member(P handle, Key key) {
  JSObject* o = BRIDGE.hosts[V_i64(SLOT(body_of(handle), 0))].get();
  auto* member = o ? &member_for(o, key) : nullptr;
  if (!o || member->key != key || member->structure.get() != o->structure()) return HOLE;
  if (member->above && (o = JSC::asObject(o->getPrototypeDirect()))->structure() != member->above.get()) return HOLE;
  JSValue x = o->getDirect(member->offset);
  if (!x || !x.isObject()) return x ? host_primitive(x) : HOLE;
  if (replacements_of(x)) return HOLE;
  if (member->method.get() == x.getObject()) return member->handle;
  if (!member->above || !x.isCallable()) return HOLE;
  JSC::Strong<JSObject> method(BRIDGE.realm->vm(), x.getObject());
  V found = hook(ON_GET, P_V(handle), key, handle);
  if (!THROWING) member->method = method, replace_at((P)&member->handle, found);
  return found;
}

// The bytes of the engine's views need no request.

INLINE JSC::JSArrayBufferView* view_at(u64 id) { return dynamicDowncast<JSC::JSArrayBufferView>(BRIDGE.hosts[id].get()); }
INLINE JSC::JSArrayBufferView* real_view_at(u64 id) { return BRIDGE.hosts[id].is_parked() ? nullptr : view_at(id); }
// In bytes. Negative if it is no view, or with `only_bytes` no Uint8Array.
// Mode 1 only takes a Uint8Array. Mode 2 only asks whether it is a view, however large. Mode 3 also takes one that is better left to the engine.
static i64 host_view_size(u64 id, u64 mode) {
  auto* view = view_at(id);
  if (mode == 2) return view ? 0 : -1;
  if (mode == 3) return view && view->byteLength() <= (u64)MAX_BYTES ? view->byteLength() : -1l;
  return view && (!mode || view->type() == JSC::Uint8ArrayType) && view->byteLength() <= (u64)(program.realm ? MAX_LENGTH : MAX_BYTES) ? view->byteLength() : -1l;
}
// Gives its bytes to an empty Buffer, for as long as the engine does not run. Returns whether it did.
static B host_view_lend(u64 id, P to) {
  auto* view = real_view_at(id);
  if (!view || view->isShared() || view->byteLength() >= (u64)MAX_BYTES) return false;
  // Some loops read a little past the end.
  P from = (P)view->vector();
  if (ASAN_ENABLED || program.inspects || !mi_is_in_heap_region(from)) return false;
  u64 page = getpagesize(), end = (u64)from + view->byteLength();
  return (-end % page >= 64 || mi_is_in_heap_region((P)end + 64)) && (bytes_free(to), note_view(to), set_bytes(to, view->byteLength(), from, 0), true);
}
static void host_view_copy(u64 id, P to) {
  if (auto* view = view_at(id); view && view->byteLength()) memmove(BYTES_OF(to), view->vector(), std::min<u64>(view->byteLength(), LEN(to)));
}
// False unless it is an element of a typed array of numbers.
static B host_set_byte(P handle, u64 n, f64 x) {
  auto slot = BRIDGE.hosts[V_i64(SLOT(body_of(handle), 0))];
  auto* view = slot.has_object() && JSC::isTypedArrayType(slot.object->type()) ? uncheckedDowncast<JSC::JSArrayBufferView>(slot.object) : nullptr;
  if (!view || n >= view->length()) return false;
  switch (view->type()) {
#define X(name) case JSC::name##ArrayType: return ((JSC::name##Adaptor::Type*)view->vector())[n] = JSC::name##Adaptor::toNativeFromDouble(x), true;
  X(Int8) X(Uint8) X(Uint8Clamped) X(Int16) X(Uint16) X(Int32) X(Uint32) X(Float32) X(Float64)
#undef X
  default: return false;
  }
}
// The length or a primitive element of an array of any kind, or else a hole. A handle has its id in its first slot.
static V host_get_byte(P handle, Key key) {
  JSObject* o = key & 1 || key == REALM->length_key ? BRIDGE.hosts[V_i64(SLOT(body_of(handle), 0))].get() : nullptr;
  u64 n = key_index(key);
  if (o && JSC::isJSArray(o)) {
    if (!(key & 1)) return f64_V(uncheckedDowncast<JSC::JSArray>(o)->length());
    return n < MAX_LENGTH && o->canGetIndexQuickly(n) ? host_primitive(o->getIndexQuickly(n)) : HOLE;
  }
  if (!o || !JSC::isTypedArrayType(o->type())) return HOLE;
  return key & 1 ? host_element(handle, n) : f64_V(uncheckedDowncast<JSC::JSArrayBufferView>(o)->length());
}
// A typed array that is not parked and whose length only changes when it is detached, or else null.
INLINE JSC::JSArrayBufferView* plain_host_view(V handle) {
  auto slot = BRIDGE.hosts[V_i64(SLOT((Body*)(handle + 4), 0))];
  auto* view = slot.has_object() && JSC::isTypedArrayType(slot.object->type()) ? uncheckedDowncast<JSC::JSArrayBufferView>(slot.object) : nullptr;
  return view && !view->isResizableOrGrowableShared() ? view : nullptr;
}
// Of a typed array of numbers, or else a hole.
static V host_element(P handle, u64 n) {
  JSObject* o = BRIDGE.hosts[V_i64(SLOT(body_of(handle), 0))].get();
  if (!o || !JSC::isTypedArrayType(o->type())) return HOLE;
  auto* view = uncheckedDowncast<JSC::JSArrayBufferView>(o);
  if (n >= view->length()) return 0;
  switch (view->type()) {
#define X(name, type) case JSC::name##ArrayType: return f64_V(purify(((type*)view->vector())[n]));
  X(Int8, i8) X(Uint8, u8) X(Uint8Clamped, u8) X(Int16, i16) X(Uint16, u16) X(Int32, i32) X(Uint32, u32) X(Float32, f32) X(Float64, f64)
#undef X
  default: return HOLE;
  }
}
