// clang-format off
// Carries messages between the static program and the engine. runtime/host.js of packages/bun-static has their format.
//
// The functions named host_ run on the program's stack, where nothing may allocate in the engine's heap. The rest run on the engine's.

using JSC::JSObject, JSC::JSValue;

// As in protocol.js.
enum class Tag { Undefined, Null, False, True, Number, String, BigInt, Symbol, Host, HostFunction, Static, Shared, HostLarge, SomeObject, Builtin, End, Record = 40, List, Bytes, Borrower, Bare };
enum { RETURN_OP, THROW_OP, JOB_OP, CALL_OP = 8, NEW_OP, INSPECT_OP = 20, DETACH_OP = 26, SWEEP_OP = 30, TICK_OP, TIMER_OP, SETTLED_OP, RENEW_OP = 54, JSON_OP = 56, PASS_TIMER_OP = 86, HANDLE_OP = 92, RESULT_OP };
enum { HAS_REJECTIONS = 1, IS_QUESTION = 2 };
// The operations and the kinds of object that are handled here. engine.js has the others.
enum class Word { Return, Throw, Refuse, Inherit, List, Get, Set, Call, New, Watch, Advance, UsualObject, Object, Record, Error, UsualArray, Array, Function, Method, Shared, Buffer, View, Promise, Proxy, Other };
static constexpr ASCIILiteral WORDS[] = { "return"_s, "throw"_s, "refuse"_s, "inherit"_s, "list"_s, "get"_s, "set"_s, "call"_s, "new"_s, "watch"_s, "advance"_s, "usual object"_s, "object"_s, "record"_s, "error"_s, "usual array"_s, "array"_s, "function"_s, "method"_s, "shared"_s, "buffer"_s, "view"_s, "promise"_s, "proxy"_s };
// The arguments of `connect`.
enum class Part { Serve, Answer, Copy, Builtin, Symbol, SymbolKey, BigInt, Target, Owe, Follow, Likeness, Whole, Reader, Option, IsOrdinary, IsNamespace, Reclaim, GiveBack, Update, ExpectRealms, Identify, ExpectChanges, FollowModule, PollSettings, Request, TellChange, TellDisposal, Traps, Copies, Times, Adapted, Special, Inherited, Walkers, DateMethods, Serializers, Replacements, Adopt, NativeHooks, Refuse, Reject, MoveTimer, NoteInstance, GiveProperty, CloseOriginal, Operations, UsualClasses, RunJob, Count };
// What a wrapper is taken to keep alive.
constexpr u64 WRAPPER_BYTES = 1024;
// In case it is far more, the engine also collects when the static heap has doubled and grown by this.
constexpr u64 SPARE_PAGES = (64 << 20) / PAGE;
// Or has taken half the room that was left. Nothing else may collect while only the engine's strings arrive.
INLINE u64 next_page_limit(void) {
  i64 left = last_page_limit() - std::max(first_own_page, FIRST_PAGE) - state.used_pages;
  return pages_in_use() + std::clamp<i64>(left / 2, SPARE_PAGES / 4, pages_in_use() + SPARE_PAGES);
}
constexpr i64 MAX_WEAK_KEYS = 1 << 15;
// In place of "wanted_room".
constexpr u64 FOR_JOINT = UINT64_MAX;
constexpr u32 UNMARKED = 256;
constexpr u32 WATCHES_IN_GROUP = 256;

extern "C" bool mi_on_thread_idle_start() noexcept;
extern "C" void mi_on_thread_idle_end() noexcept;

#include "hosts.h"
#include "wrappers.h"

// The borrowers that are heirs, or have been. See borrowers.h.
struct Heirs {
  WTF::Vector<JSC::JSArrayBufferView*> all;
  // The bytes of the first so many are old in the static heap.
  u64 old = 0;
  // Of those that are heirs now.
  u64 count = 0, bytes = 0;
  B has_gaps = false;
  void forget_unmarked(JSC::Heap&), close_gaps(void);
};
OUTLINE JSObject *borrower_of(P view, i32 id), *take_borrower(u64& at, i32 id, JSObject* known), *end_borrowing(JSObject* borrower);
OUTLINE i32 pair_heir(JSC::JSArrayBufferView*);
OUTLINE void share_new_buffers(void);
OUTLINE B may_have_borrower(V view);

// A wrapper that was sent stays until the turn ends, or until a joint collection. Once there is other code than Bun's own, only the latter takes any.
// No collection takes one that is tied while its object is alive, whether or not it is held. See joint.h.
struct Held final : JSC::HeapObserver {
  JSC::Heap* heap = nullptr;
  WTF::Vector<JSObject*> all;
  // So many have survived a collection.
  u64 old = 0;
  // Since "find_collected".
  B has_collected = false, has_collected_fully = false;
  // Whether one that was not joint has made some old, since "end_joint".
  B has_aged = false;
  // The engine's bytes up to its last collection, and so many more are most of what it takes for the next. That is 0 unless "forestall_engine" is wanted.
  u64 allocated = 0, soon = 0;
  B is_collection_near(void) const { return UNLIKELY(soon) && heap->totalBytesAllocated() > allocated + soon; }
  void connect(JSC::VM&);
  template<typename Visitor> void mark(Visitor&);
  template<typename Visitor> void mark_tied(Visitor&);
  void willGarbageCollect(void) final {}
  void didGarbageCollect(JSC::CollectionScope) final;
};
// See addresses.h.
RARE void start_urging(void), halt_urged_engine(void);
// Counts so many of its bytes towards this cycle that the engine begins a collection, or waits for the one that is under way. The total stays.
void overdraw(JSC::Heap&, B makes_full);
template<auto recent, auto oversized, auto most, auto past, auto is_full> struct Overdraft {
  friend void overdraw(JSC::Heap& heap, B makes_full) {
    u64 bytes = 3 * (heap.*recent + heap.*oversized + heap.*most);
    heap.*recent += bytes, heap.*past -= bytes, heap.*is_full |= makes_full;
  }
};
template struct Overdraft<&JSC::Heap::m_nonOversizedBytesAllocatedThisCycle, &JSC::Heap::m_oversizedBytesAllocatedThisCycle, &JSC::Heap::m_maxHeapSize, &JSC::Heap::m_bytesAllocatedInPastCycles, &JSC::Heap::m_shouldDoFullCollection>;

struct Bridge {
  // A number, or a string or buffer.
  struct Item { f64 number; P pointer; };
  struct Constant { JSC::Strong<JSC::JSString> string; Word word; JSC::Strong<JSC::Unknown> builtin; JSC::Strong<JSObject> operation; };

  // Where objects of one structure have a key, in themselves or in a prototype. For a method, also what the program has in its place.
  struct Member {
    JSC::Strong<JSC::Structure> structure;
    // Those of the prototypes that have been searched.
    WTF::Vector<JSC::Strong<JSC::Structure>, 0, WTF::CrashOnOverflow, 2> above;
    Key key;
    JSC::PropertyOffset offset;
    JSC::Strong<JSObject> method;
    V handle;
    u32 id;
    enum Kind : u8 { VALUE, MISSING, GETTER, NATIVE_GETTER } kind;
    // The object at which the search for the key ends, or null unless this tells.
    ALWAYS_INLINE JSObject* holder_for(JSObject* o, Key wanted) const {
      if (key != wanted || structure.get() != o->structure()) return nullptr;
      for (auto& expected : above) if ((o = o->structure()->storedPrototypeObject())->structure() != expected.get()) return nullptr;
      return o;
    }
  };
  WTF::Vector<Member> members;

  JSC::JSGlobalObject* realm { nullptr };
  JSObject* parts[(int)Part::Count];
  JSC::Structure *handler_structure, *target_structure, *array_structure, *error_structure, *function_structure = nullptr, *record_structure = nullptr;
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
  // Whether the next call of a wrapper is that of a handler by Bun's server, and the length of "results" in host.js.
  B expects_handler { false };
  u32 results { 0 };
  // Whether native code may know where the bytes of a view are.
  B has_addresses { false };
  // See watch_real. A change fires the set of all, and that of the object's group of ids.
  struct Watch { JSC::Weak<JSObject> object; B is_pristine; JSC::ChainedWatchpoint of_all, of_group; };
  struct Watches { JSC::InlineWatchpointSet set { JSC::IsWatched }; std::unique_ptr<Watch> by_id[WATCHES_IN_GROUP]; };
  JSC::InlineWatchpointSet all_watches { JSC::IsWatched };
  WTF::Vector<std::unique_ptr<Watches>> watches;
  WTF::BitVector watched_ids;
  // See detaching.h.
  struct BufferWatches* buffer_watches { nullptr };
  // See changes.h.
  struct Changes* changes { nullptr };
  struct Remembered* remembered { nullptr };
  // See callForTimer.
  u64 timer_depth { ~0ul };
  // Whether code may tie something to a wrapper, as a weak key or as the private field of a subclass.
  B may_tie { false };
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
  // See records.h. The wrapper is only compared.
  struct { JSObject* wrapper; P object; u64 collections; } sent_records[16] {};
  // Parsers pass the same few long strings over and over. The latest is first. See "sweep_long_strings".
  struct LongString {
    P string { nullptr };
    String text;
    // See "take_back_long".
    B has_returned { false };
    // See "shared_string". The first counts from the last use as a key.
    u32 crossings { 0 }, uses_as_key { 0 };
    // If the text is a copy, this is its cell from "copy_by_content", if any.
    JSC::Weak<JSC::JSString> latest {};
    inline B is_used_by_engine(void) const;
  } long_strings[4];
  // The texts that have lately crossed with pages of their own, by a hash of their samples. An entry keeps nothing alive, and is only a hint.
  template<typename Text> struct LongTexts {
    struct Entry {
      Text text {};
      u32 hash { 0 };
      // Many may have the same samples. After a look in vain, so many go without one.
      u32 pause { 0 };
      u64 last_use { 0 };
      B has_paused(void) { return pause && pause--; }
      B check(B is_same) { return pause = is_same ? 0 : STRESSING ? 1 : 250, is_same; }
    } sets[64][4];
    u64 uses { 0 };
    // And whether it is new. Then it takes the place of the least recent in its set.
    std::pair<Entry&, B> find_or_add(u32 hash) {
      auto& set = sets[hash % std::size(sets)];
      for (auto& entry : set) if (entry.hash == hash) return entry.last_use = ++uses, std::pair<Entry&, B>(entry, false);
      return { *std::ranges::min_element(set, {}, &Entry::last_use) = { .hash = hash, .last_use = ++uses }, true };
    }
  };
  // See "received_text" and "earlier_text".
  LongTexts<R>* received_texts { nullptr };
  LongTexts<JSC::Weak<JSC::JSString>>* sent_texts { nullptr };
  // A bit for each set of the first that may have a string.
  u64 received_sets { 0 };
  // The last few long atoms that have crossed. An entry keeps neither side's string. See "known_key".
  struct LongKey {
    P string { nullptr };
    // Those of the atom. Once the cell has died, anything may be there.
    P characters { nullptr };
    JSC::Weak<JSC::JSString> cell {};
    u32 hash { 0 }, copies { 0 };
    B is_wide { false };
    // Whether the engine has got the atom in place of the string. See "shared_string".
    B was_sent { false };
    B is_copied_often(void) const { return string && copies > (STRESSING ? 2u : 16u); }
  } long_keys[4];
  // Likewise for other long strings in the engine's own memory. See "text_of_cell".
  struct CrossedText {
    JSC::Weak<JSC::JSString> cell {};
    P string { nullptr };
    // The first is what "text_crossings" was when it last crossed.
    u32 crossing { 0 }, copies { 0 };
    B is_copied_often(void) const { return string && copies > (STRESSING ? 2u : 16u); }
  };
  HashMap<JSC::JSString*, CrossedText> crossed_texts;
  u32 text_crossings { 0 }, most_crossed_texts { 256 };
  // No more of them stay through a collection than there are keys.
  B is_recent(const CrossedText& text) const { return text_crossings - text.crossing < std::size(long_keys); }
  // The second is about what the latest literal takes.
  u64 shared_text_bytes { 0 }, copied_bytes { 0 }, common_pages { 0 }, spared_bytes { 0 };
  // See common_ropes.h.
  struct CrossedSums* crossed_sums { nullptr };
  B must_share { false }, has_waiting_sums { false };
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
  // See addresses.h.
  B keeps_long_strings { false }, may_borrow_room { false }, has_borrowed_room { false };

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
  // The memory behind each object, its sum, and the least that the sum has been since the last collection for it.
  WTF::Vector<u32> sizes { 0 };
  // See host_access. 0 until it is known.
  WTF::Vector<u8> accesses { 0 };
  u64 held_bytes { 0 }, lasting_bytes { 0 }, sent_bytes { 0 }, engine_bytes { 0 }, sent_objects { 0 }, swept_at { 0 }, dropped_bytes { 0 };
  // See "bytes_since_collection".
  struct { u64 allocated, held_bytes; } at_collection {};
  // See new_bytes_behind.
  i64 claimed_bytes { 0 };
  // The new bytes that "share_bytes" has kept out of the engine's count since its last collection.
  u64 uncounted_bytes { 0 };
  MonotonicTime next_full_collection;
  // The least that the heap of the engine has been since growth last led to a collection of both.
  u64 relieved_bytes { 0 };
  // Likewise for what its full collections have left.
  u64 surviving_bytes { 0 };

  Wrappers wrappers;
  WTF::Vector<i32> collected;
  // See "host_note_instance". The engine has taken the first so many.
  struct Note { String path; std::array<f64, 5> timer; };
  WTF::Vector<Note> notes;
  u64 taken_notes = 0;
  Held held;
  Heirs heirs;
  // See dyn_note_buffer.
  WTF::Vector<i32> views_with_buffers;
  u32 last_view_id { 0 };
  B reuses_view_ids { false };
  // See joint.h. The one that is under way, and the one that the engine's stack has asked for.
  struct Joint* joint { nullptr };
  struct { u32 extent, reason; } wanted_joint {};
  // What those have left for "tidyTables" of host.js.
  u64 dead_keys { 0 }, dead_handles { 0 };
  B is_untidy { true };
  // For the inspector, while it compares the heap before and after a collection.
  B keeps_tables { false };
  // See weak_note_tables.
  u64 bits_of_one { 0 };
  // In "host_switch".
  B is_program_waiting { false };
  // How many of "collected" the program may release at this message.
  i64 releases_left { INT64_MAX };
  // See expect_realms.
  u64 scripts { 0 }, script_limit { 0 };
  // See `host_stops_loop`.
  u64 late_turns { 0 };
  // See `program_has_room`.
  u64 wanted_room { 0 }, asked_room { 0 };
  // See `guarded_reaction`.
  JSC::NativeExecutable* reactor { nullptr };
  // See stepping.h.
  JSObject *watchers[4] {}, *step_in_form { nullptr };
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
  // See keep_addressed. The innermost frame is last.
  struct Addressed { u64 frame, returns_to, site; JSC::Strong<JSObject> buffer; };
  WTF::Vector<Addressed> addressed, addressed_by_modules;
  // See keep_recent_bytes. The keys are the addresses of the bytes.
  struct Storage { RefPtr<JSC::ArrayBuffer> buffer; JSC::Strong<JSObject> view; };
  HashMap<void*, Storage> recent_bytes, earlier_bytes;
  u64 recent_size { 0 };
  // See "copy_by_content".
  struct SentCopies {
    // By a hash of all of their characters.
    HashMap<u64, JSC::Weak<JSC::JSString>> cells;
    // By one of their samples.
    std::bitset<4096> are_kept;
    // One that has been sent again before any collection.
    JSC::Weak<JSC::JSString> on_trial;
    u64 most_cells { 0 }, misses_left { 0 };
    // Anyone may have chosen the texts. Which of them have the same hash tells much about the seed, but nothing about the salt.
    static u64 secret(void) { return STRESSING ? 0 : WTF::cryptographicallyRandomNumber<u64>(); }
    u64 seed { secret() }, salt { secret() };
  }* sent_copies { nullptr };
  i32 until_pick { 1 << 16 };
  B has_kept_copies { false };
};
static Bridge* the_bridge;
RARE void make_bridge(void) { open_bales(0, UPPER), the_bridge = new Bridge; }
#define BRIDGE (*the_bridge)
#define PART(name) BRIDGE.parts[(int)Part::name]
static JSC::JSObject* native_hooks(void) { return PART(NativeHooks); }
INLINE u64 table_key(i32 id) { return (u32)id + 1ul; }

template<typename Unit> static String copy_for_engine(P s) {
  constexpr u64 PIECE = 1024;
  if (LEN(s) <= PIECE) return String(std::span((const Unit*)DATA(s), LEN(s)));
  std::span<Unit> units;
  String copy = String::createUninitialized(LEN(s), units);
  P to = (P)units.data(), from = DATA(s);
  // On AMD, the instruction that libc uses for long copies takes 16 times as long if the target is a few bytes further into its page.
  // That is so whenever both strings have pages of their own, since the engine's header is longer.
  u64 size = units.size_bytes(), step = ((u64)to - (u64)from) % 4096 < 64 ? PIECE : size;
  for (u64 at = 0; at < size; at += step) memcpy(to + at, from + at, std::min(step, size - at));
  return copy;
}
static String text_of(P s) { return flatten(s), IS_WIDE(s) ? copy_for_engine<char16_t>(s) : copy_for_engine<Latin1Character>(s); }
static P str_of(StringView text) {
  if (text.isEmpty()) return EMPTY;
  waiting_frame = 0;
  P s = str_new(text.length(), !text.is8Bit());
  copy_bytes(DATA(s), (P)text.rawCharacters(), text.sizeInBytes());
  return s;
}
INLINE P characters_of(const String& text) { return text.is8Bit() ? (P)text.span8().data() : (P)text.span16().data(); }
INLINE const String& whole_of(StringImpl& part) { return *(String*)((P)&part + StringImpl::headerSize<StringImpl*>()); }
// Some only point at memory that is not theirs.
static B keeps_characters(const String& text) {
  auto* impl = text.impl();
  if (impl->isSubString()) return keeps_characters(whole_of(*impl));
  return impl->bufferOwnership() != StringImpl::BufferInternal || (u64)(characters_of(text) - (P)impl) <= sizeof *impl;
}
INLINE B is_last_owner(const String& text) {
  auto& impl = *text.impl();
  return impl.hasOneRef() && !impl.isExternal() && !impl.isSubString() && !impl.isAtom() && keeps_characters(text);
}
// As the ASCII of a file, which is read into a longer string.
INLINE B is_last_part(const String& text) { return text.impl()->hasOneRef() && text.impl()->isSubString() && !text.impl()->isAtom() && is_last_owner(whole_of(*text.impl())); }
// As the text that Rust has decoded. The last word of an external string is its context.
INLINE B is_last_adopter(const String& text) {
  static_assert(sizeof(WTF::ExternalStringImpl) == sizeof(StringImpl) + sizeof(WTF::ExternalStringImplFreeFunction) + sizeof(void*));
  auto& impl = *text.impl();
  return impl.hasOneRef() && impl.isExternal() && !impl.isAtom() && ((void**)((P)&impl + sizeof(WTF::ExternalStringImpl)))[-1] == &::Bun::adoptedCharacters;
}
RARE B lacks_memory_for_copy(i64 size), may_lack_memory_for_copy(i64 size);
// It uses up the characters only if they would not fit twice. A copy is faster, since the next file takes the same pages.
RARE P str_of_huge(const String& text) {
  waiting_frame = 0;
  P s = str_new(text.length(), !text.is8Bit()), from = characters_of(text);
  u64 size = text.sizeInBytes();
  B is_spent = (is_last_owner(text) || is_last_part(text) || is_last_adopter(text)) && mi_is_in_heap_region(from);
  return is_spent && lacks_memory_for_copy(size) ? hand_over(DATA(s), from, size) : copy_bytes(DATA(s), from, size), s;
}
INLINE P str_of_result(const String& text) { return UNLIKELY(text.length() > HUGE_TEXT) && may_lack_memory_for_copy(text.sizeInBytes()) ? str_of_huge(text) : str_of(text); }
// Of what a native has made. Nothing may read that afterwards.
RARE P str_of_spent(String&& given, u64 all = 0) {
  String text = WTF::move(given);
  P from = characters_of(text);
  if (!(is_last_owner(text) || (all && is_last_part(text))) || !mi_is_in_heap_region(from)) return str_of_result(text);
  P s = str_new(text.length(), !text.is8Bit());
  return hand_over(DATA(s), from, text.sizeInBytes(), all), s;
}
INLINE P take_text(String& text) { return UNLIKELY(text.length() > HUGE_TEXT) ? str_of_spent(WTF::move(text)) : str_of(text); }
INLINE B copies_form_entry(void) { return LIKELY(BRIDGE.form_entries <= BRIDGE.most_form_entries) || sure_page_limit() > state.used_pages + 2 * LOWER_PAGES; }
RARE P twin_of(const String&);
// See common_text.h.
static B crosses_in_common(P, B is_shared_anyway);
static String common_text(P, u64 length);
INLINE void count_common_text(P, u64 length);
static P string_in_common(StringView);
static void release_common(P owner);
RARE void purge_common_room(void);
static u64 pages_of_program(void);
// See common_ropes.h. These are null if it has to cross as a flat string.
RARE JSC::JSString* sum_for_engine(P);
OUTLINE P sum_from_engine(JSC::JSString*);
RARE void prepare_for_engine(P rope);
OUTLINE JSValue crossed_sum_of(P rope);
INLINE B has_crossed_sums(void) { return the_bridge && UNLIKELY(BRIDGE.crossed_sums); }
RARE void sweep_crossed_sums(struct Marker&);
RARE void release_crossed_sums(void), make_room_for_sums(void), make_room_for_flat(i64 coming);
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
  if (!BRIDGE.has_realms) BRIDGE.script_limit = BRIDGE.realm->vm().heap.totalBytesAllocated() + (4 << 20);
  if (B refuses = has_timeout && !allows_timeouts; refuses || !BRIDGE.has_realms) call_part(PART(ExpectRealms), { JSC::jsBoolean(refuses) });
  // A wrapper may hold a whole context, which would get old in the engine's next collection. So a joint one comes first.
  if (BRIDGE.keeps_wrappers && ++BRIDGE.scripts > 3 && BRIDGE.limit != UINT64_MAX && BRIDGE.realm->vm().heap.totalBytesAllocated() > BRIDGE.script_limit) BRIDGE.limit = 0;
}

// Tables

OUTLINE Bridge::Constant* find_constant(P s) {
  if (auto* known = BRIDGE.constants.get(P_R(s))) return known;
  auto& vm = BRIDGE.realm->vm();
  AtomString text(text_of(s));
  JSC::Strong<JSC::JSString> string(vm, JSC::jsString(vm, text.impl()));
  BRIDGE.atoms.add(string->tryGetValueImpl(), P_R(s));
  return BRIDGE.constants.add(P_R(s), new Bridge::Constant { string, (Word)(std::ranges::find_if(WORDS, [&](auto word) { return text == word; }) - WORDS), {} }).iterator->value;
}
INLINE Bridge::Constant& constant(P s) {
  auto& entry = BRIDGE.recent[P_R(s) / 4 % std::size(BRIDGE.recent)];
  if (UNLIKELY(entry.text != s)) entry = { s, find_constant(s) };
  return *entry.constant;
}
// For the string of a constant.
INLINE JSC::PropertyName atom_of(JSC::JSString* s) {
  auto* text = const_cast<StringImpl*>(s->tryGetValueImpl());
  RELEASE_ASSERT(text->isAtom());
  return static_cast<AtomStringImpl*>(text);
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
// The view for an exposed object has the id in itself.
INLINE i32 id_in_view(JSC::JSCell* o) { return JSC::isTypedArrayTypeIncludingDataView(o->type()) ? uncheckedDowncast<JSC::JSArrayBufferView>(o)->embedderID() : 0; }
INLINE B is_heir(JSC::JSCell* o) { return id_in_view(o) < 0; }
// Undefined for an object of the engine. For an heir, this allocates in the static heap.
static JSValue static_id(JSObject* o) {
  if (i32 id = id_in_view(o)) return JSC::jsNumber(id > 0 ? id : pair_heir(uncheckedDowncast<JSC::JSArrayBufferView>(o)));
  JSObject* handler = handler_of(o);
  return handler ? handler->getDirect(0) : uncheckedDowncast<JSC::JSWeakMap>(PART(Copies))->get(o);
}
static JSObject* hold_wrapper(Wrapper& entry) {
  JSObject* o = entry.object;
  if (o && entry.round != BRIDGE.round) entry.round = BRIDGE.round, BRIDGE.held.all.append(o);
  return entry.is_new = false, o;
}
static JSObject* wrapper_at(i32 id) {
  Wrapper* entry = BRIDGE.wrappers.find(id);
  return !entry ? nullptr : UNLIKELY(entry->is_put_off) && entry->object ? end_borrowing(entry->object) : hold_wrapper(*entry);
}
// For a look at it, which does not keep it.
static JSObject* peek_at_wrapper(i32 id) {
  Wrapper* entry = BRIDGE.wrappers.find(id);
  return entry && !entry->is_put_off ? entry->object : nullptr;
}
INLINE void set_weight(Wrapper& entry, u64 weight) {
  BRIDGE.weight -= entry.is_put_off ? 0 : entry.weight, entry.is_put_off = false;
  BRIDGE.weight += entry.weight = std::min<u64>(weight, UINT32_MAX);
}
static JSObject* add_wrapper(i32 id, JSObject* o, u64 weight) {
  if (auto* view = dynamicDowncast<JSC::JSArrayBufferView>(o); view && id > 0 && (view->hasArrayBuffer() || view->borrowsVector())) view->setEmbedderID(id);
  else if (!handler_of(o)) uncheckedDowncast<JSC::JSWeakMap>(PART(Copies))->set(o->vm(), o, JSC::jsNumber(id));
  Wrapper& entry = BRIDGE.wrappers.ensure(id);
  entry.was_heir &= entry.object == o, entry.object = o, entry.round = 0, set_weight(entry, weight), BRIDGE.wrappers.young.append(id);
  return hold_wrapper(entry), entry.is_new = true, o;
}
static void remove_wrapper(Wrapper& entry) { set_weight(entry, 0), BRIDGE.static_reactions.remove(table_key(entry.id)), BRIDGE.wrappers.remove(entry); }
// An addon has tied something to it, and would free that with it. So it stays until a joint collection finds that its object has no other owner.
static void anchor_wrapper(JSObject* o) {
  JSValue id = static_id(o);
  if (id.isNumber() && peek_at_wrapper(id.asNumber()) == o) BRIDGE.anchored.set(table_key(id.asNumber()), JSC::Strong<JSObject>(o->vm(), o));
}
u64 allocated_earlier(JSC::Heap&);
template<auto member> struct AllocatedEarlier { friend u64 allocated_earlier(JSC::Heap& heap) { return heap.*member; } };
template struct AllocatedEarlier<&JSC::Heap::m_bytesAllocatedInPastCycles>;
// What its last collection has left, and what it has allocated since.
INLINE u64 most_in_engine(JSC::Heap& heap) { return heap.sizeAfterLastCollection() + heap.totalBytesAllocated() - allocated_earlier(heap); }
static u64 engine_size(void) {
  auto& heap = BRIDGE.realm->vm().heap;
  // Until it collects, its extra memory has all of a memory of WebAssembly for each buffer that this has had.
  return heap.objectSpace().capacity() + std::min<u64>(heap.extraMemorySize(), most_in_engine(heap) + BRIDGE.uncounted_bytes);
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
// See joint.h.
OUTLINE B lacks_room_for_pairs(void);
// The size of an object does not tell what it leads to, so the growth of the engine's heap counts too.
static B is_sweep_due(void) {
  u64 bytes = engine_size();
  BRIDGE.engine_bytes = std::min(BRIDGE.engine_bytes, bytes);
  // Next to several collections, one more costs little. The objects may have descriptors.
  B is_cheap = ++BRIDGE.sent_objects > 32 + (BRIDGE.hosts.size() < 1 << 18 ? BRIDGE.hosts.size() / 4 : 2 * BRIDGE.hosts.size()) && collections > BRIDGE.swept_at + 4;
  if (!is_cheap && BRIDGE.sent_bytes <= 16 << 20 && bytes <= BRIDGE.engine_bytes + BRIDGE.engine_bytes / 8 + (16 << 20) + 16 * BRIDGE.hosts.size()) return false;
  return BRIDGE.sent_bytes = BRIDGE.sent_objects = 0, BRIDGE.swept_at = collections, BRIDGE.engine_bytes = bytes, true;
}
// See detaching.h.
OUTLINE void hold_detached(void);
static void end_round(void) {
  if (UNLIKELY(BRIDGE.buffer_watches)) hold_detached();
  BRIDGE.held.all.shrink(BRIDGE.held.old = 0);
  if (UNLIKELY(++BRIDGE.round == Wrapper::ROUNDS)) for (BRIDGE.round = 1; Wrapper& entry : BRIDGE.wrappers.all) entry.round = 0;
}
static void hold_all(void) { for (Wrapper& entry : BRIDGE.wrappers.all) hold_wrapper(entry); }
// `deref` would keep the target for the rest of the turn. Only an explicit instantiation may name the private member.
JSC::JSCell* target_of(JSC::JSWeakObjectRef*);
template<auto member> struct WeakTarget { friend JSC::JSCell* target_of(JSC::JSWeakObjectRef* ref) { return (ref->*member).get(); } };
template struct WeakTarget<&JSC::JSWeakObjectRef::m_value>;
B& is_analyzing(JSC::AbstractSlotVisitor&);
template<auto member> struct Analyzing { friend B& is_analyzing(JSC::AbstractSlotVisitor& visitor) { return visitor.*member; } };
template struct Analyzing<&JSC::AbstractSlotVisitor::m_isAnalyzingHeap>;
// Visits what the engine's objects hold weakly. Returns about how many there are. If that is over "most", it has left some out.
// In the engine's collector, only the objects count that it has marked.
template<B is_in_collector = false> static i64 each_weak_key(auto visit, i64 most = MAX_WEAK_KEYS) {
  auto& heap = BRIDGE.realm->vm().heap;
  std::optional<JSC::DeferGCForAWhile> deferred;
  std::optional<JSC::HeapIterationScope> scope;
  if (!is_in_collector) deferred.emplace(BRIDGE.realm->vm()), scope.emplace(heap);
  i64 left = most;
  auto each = [&](JSC::IsoSubspace* space, auto read) {
    auto take = [&](JSC::HeapCell* cell, JSC::HeapCell::Kind) { if ((left -= 4) >= 0) read(static_cast<JSC::JSCell*>(cell)); };
    if (space) is_in_collector ? space->forEachMarkedCell(take) : space->forEachLiveCell(take);
  };
  auto read_table = [&]<typename Bucket>(JSC::WeakMapImpl<Bucket>* table) {
    if (!table->size() || (left -= table->size()) < 0) return;
    for (Bucket& bucket : std::span(*(Bucket**)((u8*)table + table->offsetOfBuffer()), *(u32*)((u8*)table + table->offsetOfCapacity())))
      if (!bucket.isEmpty() && !bucket.isDeleted()) visit(bucket.key());
  };
  constexpr auto IF_MADE = JSC::SubspaceAccess::Concurrently;
  each(heap.weakObjectRefSpace<IF_MADE>(), [&](JSC::JSCell* cell) { if (auto* target = target_of(static_cast<JSC::JSWeakObjectRef*>(cell))) visit(target); });
  each(heap.weakMapSpace<IF_MADE>(), [&](JSC::JSCell* cell) { if (!std::ranges::count(BRIDGE.own_tables, cell)) read_table(static_cast<JSC::JSWeakMap*>(cell)); });
  each(heap.weakSetSpace<IF_MADE>(), [&](JSC::JSCell* cell) { read_table(static_cast<JSC::JSWeakSet*>(cell)); });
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
u64 live_atoms(JSC::WeakBlock*);
template<auto member> struct LiveAtoms { friend u64 live_atoms(JSC::WeakBlock* block) { return (block->*member)(); } };
template struct LiveAtoms<&JSC::WeakBlock::liveAtoms>;
// Whether native code may have a JSC::Weak of it. Its neighbors' are in the same list, and one listener may have too many to read for each of them.
static B may_have_weak_handle(JSObject* o) WTF_IGNORES_THREAD_SAFETY_ANALYSIS {
  auto& set = o->cellContainer().weakSet();
  // Another thread only takes empty blocks away.
  if (LIKELY(!set.head())) return false;
  Locker locker { set.weakBlockLock() };
  u32 count = 0;
  for (auto* block = set.head(); block; block = block->next())
    for (u64 left = live_atoms(block); left; left &= left - 1) if (++count > 512 || ((JSC::WeakImpl*)block)[std::countr_zero(left)].jsValue() == o) return true;
  return false;
}
// If a URL and its query both have a copy, one is the `searchParams` of the other, and "times" leads back. Their changes are all told as the URL's.
static JSObject* url_of_query(JSObject* query) { return uncheckedDowncast<JSC::JSWeakMap>(PART(Times))->get(query).getObject(); }
// A private field changes the structure. That of an error has changed once from the start.
INLINE B has_changed(JSC::Structure* s) { return s->didTransition() && s->previousID() != BRIDGE.error_structure; }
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
    // The trap traces a call.
    if (LIKELY(!uncheckedDowncast<JSC::ProxyObject>(cell)->isRevoked() && (!BRIDGE.is_tracing || BRIDGE.expects_handler))) data.native.function = Binding::call_wrapper;
    return data;
  };
  info->methodTable.put = [](JSC::JSCell* cell, JSC::JSGlobalObject* realm, JSC::PropertyName key, JSC::JSValue value, JSC::PutPropertySlot& slot) {
    // What "super" needs is assigned to a constructor that already inherits from this one.
    auto* heir = key == JSC::Identifiers::homeObjectPrivateName() ? dynamicDowncast<JSC::JSFunction>(slot.thisValue()) : nullptr;
    if (LIKELY(!heir)) return JSC::ProxyObject::info()->methodTable.put(cell, realm, key, value, slot);
    slot.disableCaching();
    return heir->putDirect(realm->vm(), key, value);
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
  if (id >= 0 && proxy->isCallable()) proxy->setStructureIDDirectly((BRIDGE.function_structure ?: new_function_structure(proxy->structure()))->id());
  JSObject* wrapper = JSC::isJSArray(target) ? (JSObject*)StaticTierArray::create(vm, BRIDGE.array_structure, proxy) : proxy;
  if (is_error) wrapper = StaticTierError::create(vm, BRIDGE.error_structure, proxy);
  handler->putDirectOffset(vm, 1, wrapper);
  return wrapper;
}
// A wrapper keeps its likeness, and as much in the static heap.
OUTLINE void weigh_copy(i32 id) {
  u64 weight = WRAPPER_BYTES + std::exchange(BRIDGE.copied_bytes, 0);
  if (Wrapper* entry = BRIDGE.wrappers.find(id)) set_weight(*entry, weight);
}
RARE void release_waitable(void);
RARE void find_collected(void) {
  if (BRIDGE.waitable.size()) release_waitable();
  auto note = [](Wrapper& entry) { if (!entry.object) set_weight(entry, 0), BRIDGE.collected.append(entry.id); };
  Wrappers& wrappers = BRIDGE.wrappers;
  u64 tried = std::exchange(wrappers.tried, 0);
  if (BRIDGE.held.has_collected = false; std::exchange(BRIDGE.held.has_collected_fully, false)) for (BRIDGE.collected.shrink(0); Wrapper& entry : wrappers.all) note(entry);
  else for (i32 id : wrappers.young.subspan(0, tried)) if (Wrapper* entry = wrappers.find(id)) note(*entry);
  wrappers.young.removeAt(0, tried);
  if (BRIDGE.heirs.has_gaps) BRIDGE.heirs.close_gaps();
}
// Otherwise dead objects keep what they own until others of their kind are made, which may be never.
static void sweep_engine(void) {
  auto& vm = BRIDGE.realm->vm();
  if (JSC::DeferGCForAWhile deferred(vm); !vm.heap.objectSpace().isMarking()) vm.heap.sweepSynchronously();
}
// See joint.h.
static i64 marking_work(void);
RARE u64 pace_joint(B has_grown);
RARE void take_census(B is_on_engine), drop_wrappers(void);
OUTLINE void forestall_engine(void);
OUTLINE B provokes_joint(void), is_list_of_pairs(P);
// See webassembly.h.
struct Marker;
namespace WebAssembly {
static struct World* world;
inline namespace Exported {
RARE UNSANITIZED void mark_running_wasm(Marker&);
RARE i64 review_wasm(Marker&);
static u64 pages_of_windows(void);
RARE void follow_wasm_tables(void);
// A collection reads these objects, and the code of a module has the addresses of what they hold. So none of them may sleep. See sleep.h.
RARE void put_bits_of_wasm_records(u64* bits);
// The memory outside the heap that belongs to those with a bit.
RARE i64 weigh_wasm_records(const u64* bits);
RARE Ref<JSC::ArrayBuffer> share_wasm_bytes(P bytes, Ref<JSC::ArrayBuffer>&&);
RARE u64 count_wasm_bytes(P bytes);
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
// Any number of views and buffers may have the same bytes, and each may cross again and again. That must not pass for new memory each time.
// So all that they claim is at most a few times what the engine has allocated. Most programs stay below that, and their handles count in full.
static u64 new_bytes_behind(JSObject* o) {
  constexpr i64 TIMES = 4;
  u64 bytes = bytes_behind(o);
  if (LIKELY(bytes <= PAGE) || o->type() > JSC::LastJSCObjectType) return bytes;
  auto& heap = BRIDGE.realm->vm().heap;
  i64 all = TIMES * heap.totalBytesAllocated(), left = std::clamp<i64>(all - BRIDGE.claimed_bytes, 0, TIMES * most_in_engine(heap)), claim = i64_min(bytes - PAGE, left);
  return BRIDGE.claimed_bytes = all - left + claim, PAGE + claim;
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
  u32 size = BRIDGE.sizes[id] = std::min<u64>(o == BRIDGE.deserialized.object ? std::exchange(BRIDGE.deserialized, {}).bytes : new_bytes_behind(o), UINT32_MAX);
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
// Of its first characters.
static String share_text(P s, u64 length) {
  P owner = EXTRA(unowned(s)) & VIEW ? R_P(OWNER(s)) : s;
  auto share = [&](auto* units) -> String { return WTF::ExternalStringImpl::create(std::span(units, length), owner, [](void* owner, void*, unsigned) { release_later((P)owner); }); };
  return note_shared(owner), IS_WIDE(s) ? share((const char16_t*)DATA(s)) : share((const Latin1Character*)DATA(s));
}
static String share_text(P s) { return BRIDGE.shared_text_bytes += LEN(s) << IS_WIDE(s), share_text(s, LEN(s)); }
static void forget_long(auto& entry) { entry.text = {}, entry.string = nullptr; }
// Entries of equal strings may have the same text.
inline B Bridge::LongString::is_used_by_engine(void) const {
  return !text.isNull() && !text.impl()->hasOneRef() && text.impl()->refCount() > (u64)std::ranges::count_if(BRIDGE.long_strings, [&](auto& entry) { return entry.text.impl() == text.impl(); });
}
// The engine may keep what it gets each time that a string crosses. That would be a copy, or else its collector would take it for one, and hardly run anymore.
// So this returns the text that it still has for this flat string, or null. Then "place" may be set, for the cell that gets a new one.
static String earlier_text(P s, B is_shared, JSC::Weak<JSC::JSString>*& place) {
  if (!may_be_common(LEN(s), IS_WIDE(s))) return {};
  if (!BRIDGE.sent_texts) BRIDGE.sent_texts = new Bridge::LongTexts<JSC::Weak<JSC::JSString>>;
  u64 bytes = (u64)LEN(s) << IS_WIDE(s);
  auto [entry, is_new] = BRIDGE.sent_texts->find_or_add(is_shared ? mix((u64)DATA(s) * 0x85ebca6b + bytes) : hash_of_samples(DATA(s), bytes));
  // Most cross once, and a weak handle takes time.
  if (is_new || entry.has_paused()) return {};
  String text = entry.text ? const_cast<StringImpl*>(entry.text->tryGetValueImpl()) : nullptr;
  if (!text.isNull()) {
    B is_alike = !text.impl()->isAtom() && text.impl()->isExternal() == is_shared && text.length() == LEN(s) && IS_WIDE(s) != text.is8Bit();
    if (entry.check(is_alike && (is_shared ? characters_of(text) == DATA(s) : !memcmp(characters_of(text), DATA(s), bytes)))) return text;
  }
  return place = &entry.text, String();
}
// Takes a flat string.
static B has_same_characters(JSC::JSString* cell, P s) {
  StringView text(*cell->getValueImpl());
  return text.length() == LEN(s) && IS_WIDE(s) != text.is8Bit() && !memcmp(text.rawCharacters(), DATA(s), text.sizeInBytes());
}
// On average, one in 64 copies of this size or more is picked. The chance of a smaller one goes by its size.
constexpr i32 PICKED_BYTES = 8 << 10;
OUTLINE JSC::JSString* find_or_copy(P s) {
  constexpr u64 MISSES = 256;
  auto& vm = BRIDGE.realm->vm();
  auto& all = *(BRIDGE.sent_copies = BRIDGE.sent_copies ?: new Bridge::SentCopies);
  u64 bytes = (u64)LEN(s) << IS_WIDE(s);
  auto is_kept = all.are_kept[hash_of_samples(DATA(s), bytes) % all.are_kept.size()];
  // Some order of texts would defeat any count. With little memory, there is no time to wait for chance.
  if (BRIDGE.until_pick < 0) BRIDGE.until_pick = STRESSING || program.inspects || is_known_not_to_fit(2 * engine_size()) ? 0 : vm.random().getUint32() % (128 * PICKED_BYTES);
  else if (!is_kept && !all.misses_left) return nullptr;
  // Under stress, different texts often have the same.
  u64 hash = highway_xxhash3_64((u8*)DATA(s), bytes, all.seed) ^ all.salt, key = 1 + (STRESSING ? hash % 64 : hash / 2 + IS_WIDE(s));
  if (all.on_trial && vm.heap.isMarked(all.on_trial.get())) all.on_trial.clear(), all.misses_left = MISSES, BRIDGE.has_kept_copies = true;
  if (auto* cell = all.cells.get(key); cell && has_same_characters(cell, s)) {
    if (is_kept) return cell;
    if (vm.heap.isMarked(cell)) is_kept = BRIDGE.has_kept_copies = true;
    else if (!all.on_trial) all.on_trial = JSC::Weak(cell);
    // Others may take turns with it or follow it, and would each have to wait for their chance.
    return all.misses_left = MISSES * BRIDGE.has_kept_copies, cell;
  }
  all.misses_left -= !!all.misses_left;
  if (all.cells.size() >= all.most_cells) {
    // An entry adds up to a quarter to a short copy, which may never be sent again. So only some thousands of those have one.
    u32 most = STRESSING ? 32 : 8192;
    auto is_old = [&](auto& cell) { return cell && vm.heap.isMarked(cell.get()); };
    // Most of the young ones are garbage already, and must not push out those that the engine keeps.
    B is_full = all.cells.size() > most, spares_old = is_full && 2 * std::count_if(all.cells.begin(), all.cells.end(), [&](auto& entry) { return is_old(entry.value); }) <= most;
    all.cells.removeIf([&](auto& entry) {
      return !entry.value || (is_full && entry.value->length() < PICKED_BYTES && !(spares_old && is_old(entry.value)) && vm.random().getUint32() % 4);
    });
    all.most_cells = 2 * all.cells.size() + 64;
  }
  auto* cell = JSC::jsString(vm, text_of(s).releaseImpl());
  return all.cells.set(key, JSC::Weak(cell)), cell;
}
// The engine may keep a copy each time that a text crosses, and enough other texts push it out of any table of the recent ones.
// So a few copies, picked by chance, can be found for as long as the engine has them. If one outlasts a collection and is sent again,
// so can the next few, and all later ones with the same samples. This takes a flat string, and returns a cell with its characters, or null if it is left out.
INLINE JSC::JSString* copy_by_content(P s) {
  return UNLIKELY((BRIDGE.until_pick -= i64_min((u64)LEN(s) << IS_WIDE(s), PICKED_BYTES)) < 0 || BRIDGE.has_kept_copies) ? find_or_copy(s) : nullptr;
}
// The cell may be null.
static Bridge::LongKey& remember_key(P s, const String& atom, JSC::JSString* cell) {
  auto& all = BRIDGE.long_keys;
  auto* found = std::find_if(all, std::end(all) - 1, [&](auto& key) { return key.characters == characters_of(atom); });
  std::rotate(all, found, found + 1);
  if (all->characters != characters_of(atom) || all->hash != atom.impl()->hash()) *all = { .characters = characters_of(atom), .hash = atom.impl()->hash() };
  all->string = s, all->is_wide = !atom.is8Bit();
  if (!all->cell && cell && cell->tryGetValueImpl() == atom.impl()) all->cell = JSC::Weak(cell);
  return *all;
}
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
// So many of them have been counted with an earlier buffer.
static JSObject* share_bytes(P bytes, B is_shared, u64 counted = 0) {
  auto buffer = is_shared ? share_among_threads(bytes) : buffer_around(bytes);
  if (HAS_WASM && !owns_bytes(bytes)) buffer = share_wasm_bytes(bytes, WTF::move(buffer));
  auto* structure = BRIDGE.realm->arrayBufferStructure(buffer->sharingMode());
  // Near the limit, each collection that the engine starts is a full one, and its heap is so small that a few buffers start one. Their weight counts anyway.
  // A few large ones also do elsewhere. That one would come before the joint one, and only make their wrappers old.
  B is_large = LEN(bytes) > PAGE && LEN(bytes) > BRIDGE.realm->vm().heap.allocationBudgetThisCycle() / 8;
  u64 uncounted = is_large || is_near_limit() ? buffer->byteLength() : counted;
  BRIDGE.uncounted_bytes += uncounted - counted;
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
  if (auto& kept = BRIDGE.kept_by_jobs; kept.size() > 4 * (BRIDGE.wrappers.size() + BRIDGE.heirs.all.size())) {
    auto all = std::exchange(kept, {});
    // A borrower or an heir may yet get its buffer, which then has the next id.
    for (u64 key : all) if (BRIDGE.wrappers.find(key - 1) || BRIDGE.wrappers.find(key - 2)) kept.add(key);
    for (auto* view : BRIDGE.heirs.all) if (u64 key = view && is_heir(view) ? table_key(-view->embedderID() | 1) : 0; key && all.contains(key)) kept.add(key);
  }
  BRIDGE.kept_by_jobs.add(table_key(id));
}
INLINE void note_loan(i32 id) { if (UNLIKELY(BRIDGE.may_tie) && BRIDGE.loans.size() < 1 << 16) BRIDGE.loans.append(id); }
INLINE void note_buffer_loan(i32 id) { if (note_loan(id); UNLIKELY(BRIDGE.runs_code) && is_job_of_pause()) note_kept_buffer(id); }
// JSWrapperObject has no ClassInfo of its own, so `inherits` would take any object for one.
extern "C" bool JSC__JSWrapperObject__isInstance(JSC::EncodedJSValue);
// A twin and a likeness have an id too, but the engine has made their members.
INLINE B is_copy(JSObject* o) {
  auto type = o->type();
  B is_copied = JSC::isTypedArrayTypeIncludingDataView(type) || type == JSC::ArrayBufferType || type == JSC::JSPromiseType || type == JSC::JSDateType || type == JSC::RegExpObjectType
    || type > JSC::LastJSCObjectType || o->inherits<Bun::Bindgen::Generated::JSTextEncoder>() || JSC__JSWrapperObject__isInstance(JSValue::encode(o));
  JSValue id = is_copied ? static_id(o) : JSC::jsUndefined();
  return id.isNumber() && id.asNumber() > 0;
}
// Whether it is a copy whose properties a script may have changed.
static B may_have_properties(JSObject* o) { return o->structure()->didTransition() && is_copy(o); }
// Static code gets what has changed in the copies since those marks.
OUTLINE void reclaim(u64 lent, u64 loans) {
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  BRIDGE.depth++;
  if (BRIDGE.lent > lent) call_part(PART(Reclaim), { JSC::jsNumber(lent), JSC::jsNumber(BRIDGE.lent) });
  for (u64 n = loans, end = BRIDGE.loans.size(); scope.clearExceptionExceptTermination() && n < end; n++)
    if (JSObject* o = peek_at_wrapper(BRIDGE.loans[n]) ? wrapper_at(BRIDGE.loans[n]) : nullptr; o && o->type() == JSC::ArrayBufferType && uncheckedDowncast<JSC::JSArrayBuffer>(o)->impl()->isDetached()) call_part(PART(GiveBack), { o });
    else if (o && may_have_properties(o)) call_part(PART(Update), { o, JSC::jsNumber(0), JSC::jsBoolean(true) });
  BRIDGE.depth--, BRIDGE.lent = lent, BRIDGE.loans.shrink(loans);
}
// Returns whether it has been fired, and makes it valid again.
static B take_firing(JSC::InlineWatchpointSet& set) { return set.hasBeenInvalidated() && (std::destroy_at(&set), std::construct_at(&set, JSC::IsWatched)); }
#include "detaching.h"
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
      if (watch->object) changed.appendWithCrashOnOverflow(watch->object.get());
      watch = nullptr;
    }
  }
  if (BRIDGE.buffer_watches) tell_detached();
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
OUTLINE void share_closing(JSObject* o, Bun::PropertyChange change) {
  if (!is_copy(o)) return;
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(o->vm());
  BRIDGE.depth++, call_part(PART(CloseOriginal), { o, JSC::jsNumber((u8)change) }), BRIDGE.depth--;
  scope.clearExceptionExceptTermination();
}
OUTLINE void share_property(JSObject* o, UniquedStringImpl* key, Bun::PropertyChange change) {
  if (!key) return share_closing(o, change);
  auto& vm = o->vm();
  unsigned attributes = 0;
  // The structure has neither the elements nor the "lastIndex" of a pattern.
  if (change == Bun::PropertyChange::Deletion ? JSC::parseIndex(JSC::PropertyName(key)).has_value() : !JSC::isValidOffset(o->structure()->get(vm, key, attributes))) return;
  if ((change == Bun::PropertyChange::Store && attributes & JSC::PropertyAttribute::ReadOnlyOrAccessorOrCustomAccessor) || !is_copy(o)) return;
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
  BRIDGE.depth++, call_part(PART(GiveProperty), { o, JSC::identifierToSafePublicJSValue(vm, JSC::Identifier::fromUid(vm, key)) }), BRIDGE.depth--;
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
static JSValue follow_text(JSValue copy, u32 id);
static void note_changed_text(const void* payload, u32 id, u32 kind, StringImpl* name, StringImpl* text, u32 pairs) {
  JSObject* o = peek_at_wrapper(id);
  if (!o) return;
  // A query may outlive its URL, whose id is then used again.
  auto [url, query] = payloads_of_text(o);
  if (payload != url && payload != query) return;
  // NEW_QUERY of DOMURL.rs, which is no change and may allocate.
  if (kind == 8) return (void)follow_text(o, id);
  auto* change = changed_text(id);
  change->added += !kind ? UINT32_MAX : text ? 64ul + name->length() + text->length() : 0;
  // The whole text is quicker than many steps.
  change->is_whole |= !kind || change->steps.size() > std::min(2 + pairs / 2, 256u);
  if (!change->is_whole) change->steps.append(Bridge::TextChange { id, kind, String(name), String(text) });
}
// A change may replace as much as it adds, so the copy is measured each time that its weight seems to have doubled.
static void weigh_text(JSObject* copy, u32 id, u64 added) {
  Wrapper* entry = BRIDGE.wrappers.find(id);
  if (!entry || entry->object != copy) return;
  u64 weight = entry->weight + added;
  if (std::bit_width(weight) > std::bit_width(entry->weight)) weight = WRAPPER_BYTES + std::apply(Bun__StaticTier__sizeOfURL, payloads_of_text(copy));
  set_weight(*entry, weight);
}
INLINE u32& told_url(u32 id) { return BRIDGE.told_urls[id % std::size(BRIDGE.told_urls)]; }
static B tells_steps(const Bridge::ChangedText& change, u32 id, B is_url) {
  // A closed program has no observer, and only takes the whole text.
  if (change.is_whole || !observer) return false;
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
  // The changes of a query are told as those of its URL. A closed program has no ties that would keep the copy of that, so the query does.
  if (id && url && query && !observer)
    uncheckedDowncast<JSC::JSWeakMap>(PART(Times))->set(BRIDGE.realm->vm(), JSC::asObject(uncheckedDowncast<Bun::Bindgen::Generated::JSURL>(copy)->m_searchParams.get()), copy);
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
    JSValue kind = JSC::jsNumber(change.kind), name = JSC::jsString(vm, change.name.releaseImpl()), text = JSC::jsString(vm, change.text.releaseImpl());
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
// A borrower also keeps the program's view, which would show if that demands a collection. Only then is it worth a buffer.
OUTLINE void drop_recent_views(void) {
  JSC::DeferGCForAWhile deferred(BRIDGE.realm->vm());
  for (auto* all : { &BRIDGE.recent_bytes, &BRIDGE.earlier_bytes })
    for (auto& storage : all->values()) {
      auto* view = static_cast<JSC::JSArrayBufferView*>(storage.view.get());
      if (view && (view->borrowsVector() || view->hasArrayBuffer()) && (storage.buffer = view->possiblySharedBuffer())) storage.view.clear();
    }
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

// Whether a limit leaves no room for so many more copies of a long string.
INLINE B fits_only_once(u64 bytes, u64 copies = 1) { return UNLIKELY(lean.is_on) && bytes >= (STRESSING ? 2 : 256) << 10 && would_exhaust_limit(copies * bytes); }
RARE JSC::Structure* new_record_structure(JSC::Structure* usual);
static void note_record(JSObject* wrapper, P o);
static B read_record(JSObject* wrapper, JSC::PropertyName, JSValue& value);
struct Message {
  u64 from { BRIDGE.start }, at { from }, end { BRIDGE.start = BRIDGE.outgoing.size() };
  ~Message() {
    BRIDGE.outgoing.shrink(BRIDGE.start = from);
  }
  ALWAYS_INLINE f64 number() { return BRIDGE.outgoing[at++].number; }
  ALWAYS_INLINE P pointer() { return BRIDGE.outgoing[at++].pointer; }
  ALWAYS_INLINE JSC::JSString* string() { return string(pointer()); }
  INLINE JSC::JSString* string(P s) { return (u64)s < HEAP ? constant(s).string.get() : string_of_heap(s); }
  OUTLINE JSC::JSString* string_of_heap(P s) {
    if (auto* sum = UNLIKELY(is_rope(s)) && may_be_common(LEN(s), IS_WIDE(s)) ? sum_for_engine(s) : nullptr) return sum;
    if (CHARS(s); LEN(s) < 1024) return (LEN(s) > MAX_COPIED ? copy_by_content(s) : nullptr) ?: JSC::jsString(BRIDGE.realm->vm(), text_of(s).releaseImpl());
    // The engine has the last few lengths only as ropes.
    if (std::span units((const char16_t*)DATA(s), LEN(s)); IS_WIDE(s) && !StringImpl::isValidLength<char16_t>(units.size()))
      return JSC::jsString(BRIDGE.realm, String(units.first(1024)).impl(), String(units.subspan(1024)).impl());
    auto& all = BRIDGE.long_strings;
    auto* found = std::ranges::find_if(all, [&](auto& entry) { return entry.string == s; });
    JSC::Weak<JSC::JSString>* place = nullptr;
    if (found == std::end(all)) {
      found--;
      for (auto& entry : all) if (!entry.string && !entry.is_used_by_engine()) forget_long(*(found = &entry));
      // A rope that has just been flattened is a view of all of its owner.
      B is_whole = !(EXTRA(s) & VIEW) || ((u64)DATA(s) >= HEAP && LEN(s) == LEN(R_P(OWNER(s))) && !(EXTRA(R_P(OWNER(s))) & BUFFER));
      B is_shared = (HAS_PARTS && LEN(s) > 32 << 10 && is_whole) || ((u64)DATA(s) >= HEAP && (is_much(LEN(s) << IS_WIDE(s)) || fits_only_once((u64)LEN(s) << IS_WIDE(s))));
      SetForScope borrows(BRIDGE.may_borrow_room, true);
      B is_in_common = may_be_common(LEN(s), IS_WIDE(s)) && crosses_in_common(s, is_shared);
      String text;
      JSC::JSString* copy = nullptr;
      if (!is_in_common && !is_shared)
        for (auto& entry : all) if (text.isNull() && has_equal_copy(entry, s)) text = WTF::move(entry.text), copy = entry.latest.get(), *(found = &entry) = {};
      if (text.isNull()) forget_long(*found), text = earlier_text(s, is_in_common || is_shared, place);
      if (text.isNull() && !is_in_common && !is_shared && (copy = copy_by_content(s))) text = copy->getValueImpl();
      if (text.isNull()) text = is_in_common ? common_text(s, LEN(s)) : is_shared ? share_text(s) : text_of(s);
      // The crossing counts all the same.
      else if (is_in_common) count_common_text(s, LEN(s));
      else if (is_shared) BRIDGE.shared_text_bytes += text.sizeInBytes();
      *found = { s, WTF::move(text) };
      if (UNLIKELY(copy)) found->latest = JSC::Weak(copy);
    }
    std::rotate(all, found, found + 1);
    // A copy is only found by its cell, so that has to be the one that the engine keeps.
    auto* cell = all->text.impl()->isExternal() ? shared_string(*all) : all->latest.get() ?: JSC::jsString(BRIDGE.realm->vm(), all->text.impl());
    if (STRESSING && all->latest && !all->text.impl()->isExternal() && !WTF::equal(cell->getValueImpl(), all->text.impl())) die("the engine's copy of a string has other characters");
    if (place) *place = JSC::Weak(cell);
    return cell;
  }
  // An equal string may come from a new address each time, like the copies of one of the engine's. Then it takes over the entry.
  INLINE B has_equal_copy(auto& entry, P s) {
    // Where strings of the same length have lately differed.
    NO_ROOT u64 differences[4];
    auto* text = entry.text.impl();
    if (!text || text->length() != LEN(s) || IS_WIDE(s) == text->is8Bit() || text->isExternal()) return false;
    P own = (P)DATA(s), other = text->is8Bit() ? (P)text->span8().data() : (P)text->span16().data();
    u64 bytes = (u64)LEN(s) << IS_WIDE(s);
    typedef u64 __attribute__((aligned(1), may_alias)) Eight;
    auto differs_at = [&](u64 at) ALWAYS_INLINE_LAMBDA { return at = std::min(at, bytes - 8), *(Eight*)(own + at) != *(Eight*)(other + at); };
    if (differs_at(0)) return false;
    for (u64 at : differences) if (differs_at(at)) return false;
    NO_ROOT u16 debts[61];
    NO_ROOT u64 displaced[4];
    // After a collection, another string may have the same address.
    auto identity = [](P s) { return ~((u64)s + ((u64)collections << 40)); };
    auto remember = [](auto& latest, u64 x) { std::shift_right(latest, std::end(latest), 1), latest[0] = x; };
    // In the long run, at most one comparison in 64 is in vain. A string that comes again itself needs an entry of its own.
    if (u16& debt = debts[LEN(s) % std::size(debts)]; (debt -= !!debt) > 512 || std::ranges::count(displaced, identity(s))) return false;
    else if (memcmp(own, other, bytes)) {
      u64 at = 0;
      while (at < bytes && !differs_at(at)) at += 8;
      return debt += 64, remember(differences, at), false;
    }
    return remember(displaced, identity(entry.string)), true;
  }
  // To use it as a key, the engine compares it with a copy, which then takes its place in that cell.
  // After many such uses it gets the same cell again. That shares nothing, so each time that the count has doubled, it has to use a new one as a key.
  static JSC::JSString* shared_string(auto& entry) {
    if (auto* cell = entry.latest.get(); cell && cell->tryGetValueImpl()->isAtom()) {
      entry.crossings = 0;
      if (++entry.uses_as_key > (STRESSING ? 2u : 64u) && !std::has_single_bit(entry.uses_as_key)) return remember_key(entry.string, &*cell->tryGetValue(false).data, cell).was_sent = true, cell;
    }
    auto* cell = JSC::jsOwnedString(BRIDGE.realm->vm(), entry.text.impl());
    // A weak handle takes time, so only a few cells get one unless one has just been a key.
    if (++entry.crossings % 31 == 0 || (entry.uses_as_key && entry.crossings < 31) || STRESSING) entry.latest = JSC::Weak(cell);
    return cell;
  }
  JSValue value() { return value_in_line(); }
  ALWAYS_INLINE JSValue value_in_line() {
    Tag tag = (Tag)number();
    if (tag == Tag::Number) return JSC::jsNumber(JSC::purifyNaN(number()));
    if (tag == Tag::String) return string();
    if (tag == Tag::Host) return BRIDGE.hosts.real(BRIDGE.hosts.checked(number())) ?: JSC::jsUndefined();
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
  // What "host_copy" has written. It has no prototype, so no code can come by it.
  JSValue bare() {
    auto& vm = BRIDGE.realm->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* o = JSC::constructEmptyObject(vm, BRIDGE.realm->nullPrototypeObjectStructure());
    while (P key = pointer()) {
      JSValue x = value();
      RETURN_IF_EXCEPTION(scope, {});
      if ((u64)key < HEAP) o->putDirect(vm, atom_of(constant(key).string.get()), x);
      else o->putDirect(vm, JSC::Identifier::fromString(vm, text_of(key)), x);
    }
    return o;
  }
  NEVER_INLINE JSValue other(Tag tag) {
    if (tag == Tag::Bare) return bare();
    if (tag == Tag::Record || tag == Tag::List) return at--, literal();
    if (tag == Tag::Borrower) {
      i32 id = number();
      return borrower_of(pointer(), id);
    }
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
  NEVER_INLINE JSValue object() {
    auto* realm = BRIDGE.realm;
    auto scope = DECLARE_THROW_SCOPE(realm->vm());
    i32 id = number();
    P kind = pointer();
    Word word = constant(kind).word;
    JSObject *known = wrapper_at(id), *o = known;
    if (JSObject* borrower = word == Word::View && !HAS_PARTS ? take_borrower(at, id, known) : nullptr) return borrower;
    u64 weight = WRAPPER_BYTES;
    if (word == Word::Buffer || word == Word::Shared) {
      P bytes = pointer();
      u64 counted = HAS_WASM && !o && !owns_bytes(bytes) ? count_wasm_bytes(bytes) : 0;
      if (!o) o = watched_buffer(share_bytes(bytes, word == Word::Shared, counted), id), weight += LEN(bytes) - counted;
      note_buffer_loan(id);
    } else if (word > Word::Buffer) {
      if (!realm->vm().isSafeToRecurseSoft()) return JSC::throwStackOverflowError(realm, scope), JSValue();
      JSC::MarkedArgumentBuffer args;
      for (JSValue arg : { (JSValue)constant(kind).string.get(), known ?: JSC::jsUndefined(), JSC::jsNumber(id) }) args.append(arg);
      while ((Tag)BRIDGE.outgoing[at].number != Tag::End) {
        JSValue operand = value();
        RETURN_IF_EXCEPTION(scope, {});
        args.append(operand);
      }
      at++, note_loan(id);
      if (known && word != Word::Other && !(word == Word::Promise && args.at(3).isTrue() && pending_promise(known))) return known;
      JSValue copy = call_part(PART(Copy), args);
      RETURN_IF_EXCEPTION(scope, {});
      if (!(o = copy.getObject())) return copy;
      BRIDGE.has_promises |= word == Word::Promise;
      if (UNLIKELY(BRIDGE.has_realms) && word == Word::Other) shares_dates |= o->type() == JSC::JSDateType;
    } else if (!o) {
      JSValue target = word <= Word::Error ? JSC::constructEmptyObject(realm->vm(), BRIDGE.target_structure) : word <= Word::Array ? JSC::constructEmptyArray(realm, nullptr) : call_part(PART(Target), { JSC::jsBoolean(word == Word::Function) });
      RETURN_IF_EXCEPTION(scope, {});
      o = new_wrapper(JSC::asObject(target), id, word == Word::Error);
      RETURN_IF_EXCEPTION(scope, {});
      if (word == Word::Record) o->setStructureIDDirectly((BRIDGE.record_structure ?: new_record_structure(o->structure()))->id());
      // The guard would ask. Its count is 0, so this only holds until any exposed object has changed its prototype.
      if (BRIDGE.has_realms && (word == Word::UsualObject || word == Word::UsualArray)) handler_of(o)->putDirectOffset(realm->vm(), 2, JSC::asObject(target)->getPrototypeDirect());
    }
    if (word == Word::Record) note_record(o, pointer());
    if (word == Word::UsualArray || word == Word::Array) downcast<StaticTierArray>(o)->setKnownLength(number());
    return o == known ? o : add_wrapper(id, o, weight);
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
// The last message is not going to be read any further. Its objects that have no wrapper count as collected, or they would wait for one forever.
RARE void forget_unsent(u64 from) {
  for (auto item : BRIDGE.outgoing.subspan(from)) {
    i32 id = item.pointer == (P)Tag::Static ? item.number : 0;
    // The buffer of a borrower gets its wrapper in any case.
    if (id > 0 && !BRIDGE.wrappers.find(id) && !BRIDGE.views_with_buffers.contains(id - 1)) BRIDGE.wrappers.ensure(id), BRIDGE.collected.append(id);
  }
}
// One may lead to another message, which takes the rest. So does the next message if one throws.
OUTLINE void take_notes(void) {
  auto& vm = BRIDGE.realm->vm();
  auto scope = DECLARE_THROW_SCOPE(vm);
  while (BRIDGE.notes.size()) {
    auto note = WTF::move(BRIDGE.notes[BRIDGE.taken_notes++]);
    if (BRIDGE.taken_notes == BRIDGE.notes.size()) BRIDGE.notes.shrink(0), BRIDGE.notes.shrinkCapacity(16), BRIDGE.taken_notes = 0;
    auto timer = [&](u32 n) { return JSC::jsNumber(note.timer[n]); };
    if (note.path.isNull()) call_part(PART(MoveTimer), { timer(0), timer(1), timer(2), timer(3), timer(4) });
    else call_part(PART(NoteInstance), { JSC::jsString(vm, note.path.releaseImpl()) });
    RETURN_IF_EXCEPTION(scope, );
  }
}
// As queueMicrotask does.
OUTLINE void owe_jobs(u64 count) {
  JSValue context = BRIDGE.realm->m_asyncContextData.get()->getInternalField(0) ?: JSC::jsUndefined();
  while (count--) BRIDGE.realm->vm().queueMicrotask({ nullptr, JSC::InternalMicrotask::BunPerformMicrotaskJob, 0, BRIDGE.realm, JSValue(PART(RunJob)), context });
}
static void take_message(JSC::MarkedArgumentBuffer& values) {
  JSC::DeferTerminationForAWhile whole(BRIDGE.realm->vm());
  auto scope = DECLARE_THROW_SCOPE(BRIDGE.realm->vm());
  u64 flags = BRIDGE.flags, jobs = BRIDGE.jobs, ticks = BRIDGE.ticks;
  {
    Message message;
    if (UNLIKELY(BRIDGE.views_with_buffers.size() | BRIDGE.text_changes.size() | BRIDGE.notes.size())) {
      if (BRIDGE.views_with_buffers.size()) share_new_buffers();
      if (BRIDGE.text_changes.size()) repeat_changes();
      if (BRIDGE.notes.size() && !(flags & IS_QUESTION)) take_notes();
      RETURN_IF_EXCEPTION(scope, forget_unsent(message.from));
    }
    if (jobs) owe_jobs(jobs);
    if (UNLIKELY(ticks | (flags & HAS_REJECTIONS))) {
      call_part(PART(Owe), { JSC::jsNumber(ticks), JSC::jsBoolean(flags & HAS_REJECTIONS) });
      RETURN_IF_EXCEPTION(scope, forget_unsent(message.from));
    }
    for (values.append(message.string()); message.at < message.end;) {
      JSValue value = message.value_in_line();
      RETURN_IF_EXCEPTION(scope, forget_unsent(message.from));
      values.append(value);
    }
    if (values.hasOverflowed()) die("out of memory");
  }
  if (UNLIKELY(BRIDGE.addressed.size())) drop_addressed((u64)programStack);
  if (UNLIKELY(BRIDGE.dropped_bytes > 16 << 20) && !(flags & IS_QUESTION) && !BRIDGE.start) free_released();
  if (UNLIKELY(BRIDGE.may_have_lost_symbols) && !(flags & IS_QUESTION) && !BRIDGE.start) unpair_lost_symbols();
  if (UNLIKELY(BRIDGE.held.has_collected)) find_collected();
  if (BRIDGE.has_promises && !(flags & IS_QUESTION)) {
    BRIDGE.has_promises = false, call_part(PART(Follow), {});
    RETURN_IF_EXCEPTION(scope, );
  }
  if (UNLIKELY(STRESSING || program.inspects)) take_census(true);
  if (STRESSING && stress.drops && !(flags & IS_QUESTION) && !BRIDGE.start) drop_wrappers();
  if (BRIDGE.turns % 16 == 0) {
    watch_memory(), watch_paging();
    if (UNLIKELY(has_little_memory)) Natives::Loop::noteNewJobs();
  }
  if (BRIDGE.held.is_collection_near()) forestall_engine();
  if (STRESSING && stress.seed > 1 && !(flags & IS_QUESTION) && !BRIDGE.start && !stress.below(64 + BRIDGE.turns / 8)) park_hosts();
  if (UNLIKELY(BRIDGE.hosts.newcomers.size() > (STRESSING ? 8 + BRIDGE.turns / 16 : 1 << 14)) && !(flags & IS_QUESTION) && !BRIDGE.start) park_newcomers();
  if (UNLIKELY(is_engine_pressed) && !(flags & IS_QUESTION)) RELEASE_AND_RETURN(scope, relieve_both());
  B has_grown = pages_in_use() > BRIDGE.page_limit || ((BRIDGE.keeps_wrappers || BRIDGE.may_tie) && BRIDGE.page_limit != UINT64_MAX && has_engine_grown());
  B has_survivors = (have_survivors_grown() || (UNLIKELY(has_little_memory) && lacks_room_for_pairs())) && BRIDGE.page_limit != UINT64_MAX;
  // A collection that the engine began by itself would take the new pairs for roots, and make all that is behind them old.
  if (UNLIKELY(BRIDGE.keeps_wrappers) && BRIDGE.turns % 16 == 0 && BRIDGE.wrappers.young.size() > 16 && BRIDGE.limit != UINT64_MAX)
    if (auto& heap = BRIDGE.realm->vm().heap; heap.totalBytesAllocated() > BRIDGE.script_limit + heap.sizeAfterLastCollection() / 4) BRIDGE.limit = 0;
  if (UNLIKELY(STRESSING || program.inspects) && BRIDGE.limit != UINT64_MAX && provokes_joint()) BRIDGE.limit = 0;
  if (LIKELY(BRIDGE.weight <= BRIDGE.limit && !has_grown && !has_survivors) || flags & IS_QUESTION || BRIDGE.start) return;
  BRIDGE.limit = pace_joint(has_grown || has_survivors);
  if (has_grown || has_survivors)
    BRIDGE.surviving_bytes = BRIDGE.realm->vm().heap.sizeAfterLastFullCollection(), BRIDGE.relieved_bytes = engine_size(), BRIDGE.page_limit = next_page_limit();
}
INLINE Bridge::Constant& next_operation(void) { return constant(BRIDGE.outgoing[BRIDGE.start].pointer); }

// To the program

// An item on the stack would be read as a whole right after its halves are written, which stalls.
// The item of an id has its tag for a pointer, by which a joint collection finds it.
INLINE void put_id(Tag tag, f64 id) { BRIDGE.incoming.constructAndAppend(id, (P)tag); }
template<typename Number> INLINE void put(Number number) { BRIDGE.incoming.constructAndAppend((f64)number, nullptr); }
// Empty for an object, a symbol or a BigInt.
INLINE JSValue engine_primitive(V x) {
  if (V_is_number(x)) return JSC::jsNumber(JSC::purifyNaN(V_f64(x)));
  if (V_is_ref(x)) return TAG(x) == STRING_TAG ? Message::string(V_P(x)) : JSValue();
  return x > 1 ? JSC::jsBoolean(x & 1) : x ? JSC::jsNull() : JSC::jsUndefined();
}
static JSValue follow_plan(JSObject* leaves);
static JSValue peek(i32 op, u64 count, JSValue wrapper, JSValue name);
// A program may drop its own string and then read the engine's over and over. So this copy stays for as long as the engine has the text.
static P take_back_long(const String& text) {
  auto has_it = [&](auto& entry) { return entry.text.impl() == text.impl(); };
  if (std::ranges::none_of(BRIDGE.long_strings, has_it)) return nullptr;
  // A shortage of memory may clear the entry meanwhile.
  P s = str_of(text);
  for (auto& entry : BRIDGE.long_strings) if (has_it(entry)) entry.string = s, entry.has_returned = true;
  return s;
}
// The program's own string, if that is where a long one has come from.
INLINE P original_of_long(StringImpl* text) {
  if (P s = R_P(BRIDGE.atoms.get(text))) return s;
  for (auto& entry : BRIDGE.long_strings) if (text == entry.text.impl() && entry.string) return entry.string;
  return nullptr;
}
// Whether a slice of that length would have come back without a copy, had the engine got the string. See "string_in_common".
static B shares_slice(Bridge::LongKey& key, u64 length) {
  if (!key.was_sent || !may_be_common(length, key.is_wide) || is_rope(key.string)) return false;
  P owner = EXTRA(key.string) & VIEW ? R_P(OWNER(key.string)) : key.string;
  return 2 * length >= LEN(owner);
}
// An atom may come once for each object of the program's in which the engine looks it up.
static P known_key(const String& text) {
  for (auto& key : BRIDGE.long_keys) {
    P s = key.string;
    if (!s || key.is_wide == text.is8Bit()) continue;
    u64 from = ((u64)characters_of(text) - (u64)key.characters) >> key.is_wide, length = text.length();
    if (from > LEN(s) || from + length > LEN(s) || (length < LEN(s) && !shares_slice(key, length))) continue;
    auto units = [&] { return IS_WIDE(s) ? StringView(std::span((const char16_t*)DATA(s), LEN(s))) : std::span((const Latin1Character*)DATA(s), LEN(s)); };
    if (key.cell || (!is_rope(s) && units().substring(from, length) == text)) return length == LEN(s) ? s : str_slice(s, from, from + length);
    key = {};
  }
  return nullptr;
}
// Shorter texts take the places of the recent ones, and end the looks for them. Each copy of one with pages of its own costs too much for that.
static P received_text(StringView text, P copy) {
  if (!may_be_common(text.length(), !text.is8Bit())) return copy;
  if (!BRIDGE.received_texts) SetForScope(waiting_frame, 0), BRIDGE.received_texts = new Bridge::LongTexts<R>;
  auto& all = *BRIDGE.received_texts;
  u32 hash = hash_of_samples((P)text.rawCharacters(), text.sizeInBytes());
  auto& entry = all.find_or_add(hash).first;
  P s = R_P(entry.text);
  if (!entry.has_paused() && s && LEN(s) == text.length() && IS_WIDE(s) != text.is8Bit() && !is_rope(s) && entry.check(!memcmp(DATA(s), text.rawCharacters(), text.sizeInBytes()))) return s;
  s = copy ?: str_of(text);
  return entry.text = P_R(s), BRIDGE.received_sets |= 1ull << hash % std::size(all.sets), s;
}
// The same text may cross any number of times, and be kept each time. See "shared_text" in json_tokens.h.
// It is either a whole string of the engine, or a copy that has just been made of some pieces.
static P shared_long_text(StringView text, StringImpl* whole, P copy) {
  NO_ROOT u64 misses;
  if (!is_worth_a_look(misses)) return received_text(text, copy);
  u32 hash = hash_of_samples((P)text.rawCharacters(), text.sizeInBytes());
  // Two that take turns must not evict each other.
  auto pair = [&] { return std::span(recent_texts + (hash % std::size(recent_texts) & -2), 2); };
  auto find = [&]() -> P {
    for (auto& recent : pair())
      if (P s = R_P(recent.string); recent.hash == hash && s && LEN(s) == text.length() && IS_WIDE(s) != text.is8Bit() && !is_rope(s) && !memcmp(DATA(s), text.rawCharacters(), text.sizeInBytes())) return s;
    return nullptr;
  };
  P s = find();
  // Many have the same samples.
  if (!s && pair()[0].hash == hash && pair()[1].hash == hash && text.length() <= HUGE_TEXT) hash = whole ? whole->hash() : text.hash(), s = find();
  if (s) return misses = 0, s;
  s = received_text(text, copy) ?: str_of(text);
  return pair()[1] = pair()[0], pair()[0] = { P_R(s), hash }, has_recent_texts = true, s;
}
// The collections of a small heap are too short to look at the recent texts.
INLINE B shares_long_texts(u64 coming) { return STRESSING || program.inspects || state.used_pages * PAGE + coming > 8 << 20; }
static P shared_copy(P s) {
  if (LEN(s) <= MAX_COPIED || !shares_long_texts(0)) return s;
  return shared_long_text(IS_WIDE(s) ? StringView(std::span((const char16_t*)DATA(s), LEN(s))) : std::span((const Latin1Character*)DATA(s), LEN(s)), nullptr, s);
}
// The other tables do not see the crossings that this one answers. So a copy that the program keeps must not be forgotten while it can cross again.
RARE void forget_dead_texts(void) {
  auto& all = BRIDGE.crossed_texts;
  all.removeIf([](auto& entry) { return !entry.value.cell || !entry.value.string; });
  // Each collection reads all entries. A copy has pages of its own, but any number of equal cells may share it.
  if (all.size() > 256 + i64_min(state.used_pages, 4096)) all.clear();
  BRIDGE.most_crossed_texts = 2 * all.size() + 256;
}
// To compare or copy the characters again would make each crossing take as long as the first.
static P text_of_cell(const String& text, JSC::JSString* cell, auto find_equal) {
  auto& all = BRIDGE.crossed_texts;
  if (all.size() >= BRIDGE.most_crossed_texts) forget_dead_texts();
  auto& known = all.add(cell, Bridge::CrossedText {}).iterator->value;
  // A dead one may have had the same address.
  B is_new = !known.cell;
  if (is_new) known = { .cell = JSC::Weak(cell) };
  B was_recent = BRIDGE.is_recent(known);
  known.crossing = ++BRIDGE.text_crossings;
  if (P s = known.string; s && !is_rope(s) && LEN(s) == text.length() && IS_WIDE(s) != text.is8Bit()) {
    if (STRESSING && memcmp(DATA(s), characters_of(text), text.sizeInBytes())) die("the copy of a string of the engine has other characters");
    return s;
  }
  // As for a key, below. A collection neither adds nor removes an entry.
  B counts = !is_new && 2 * pages_since_key * PAGE < text.sizeInBytes();
  known.string = find_equal() ?: str_of(text);
  // Where too many take turns, each would stay in vain.
  if (counts && was_recent) known.copies++, do_keys_stay |= known.is_copied_often();
  if (!is_new) pages_since_key = 0;
  return known.string;
}
// Or null.
OUTLINE P long_without_copy(const String& text, JSC::JSString* cell) {
  auto shared = [&] { return shares_long_texts(text.sizeInBytes()) ? shared_long_text(text, text.impl(), nullptr) : nullptr; };
  if (text.length() < 1024) return shared();
  if (P s = original_of_long(text.impl())) return s;
  // Nothing keeps the result yet, so malloc must not collect.
  waiting_frame = 0;
  if (P s = known_key(text)) return text.impl()->isAtom() ? remember_key(s, text, cell).string : s;
  if (P s = str_without_copy(*text.impl()) ?: take_back_long(text)) return s;
  if (!text.impl()->isAtom()) return cell && may_be_common(text.length(), !text.is8Bit()) ? text_of_cell(text, cell, shared) : shared();
  // Each copy may lead to a collection that frees it. That only matters if the program allocates far less than that itself.
  B counts = 2 * pages_since_key * PAGE < text.sizeInBytes();
  auto& key = remember_key(shared() ?: str_of(text), text, cell);
  if (counts) key.copies++, do_keys_stay |= key.is_copied_often();
  return pages_since_key = 0, key.string;
}
OUTLINE P big_of_magnitude(std::span<const uintptr_t>, B is_negative);
static void put_text(StringImpl& text, B may_recur = is_frugal, JSC::JSString* cell = nullptr) {
  // Keys are atoms on both sides.
  B is_key = text.length() - 1 < 64 && text.isAtom();
  P s = is_key ? R_P(BRIDGE.atoms.get(&text)) : text.length() > MAX_COPIED ? long_without_copy(text, cell) : nullptr;
  if (!s && (s = may_recur && text.length() - 2 < 15 && text.is8Bit() && text.isAtom() ? shared_short_text((P)memcpy(std::array<char, 16>().data(), text.span8().data(), text.length()), text.length()) : str_of(text), is_key))
    if (P atom = interned(s); atom != s) constant(s = atom);
  BRIDGE.incoming.constructAndAppend(0., s);
}
INLINE void put_text(const String& text, B may_recur = is_frugal, JSC::JSString* cell = nullptr) { put_text(*(text.impl() ?: StringImpl::empty()), may_recur, cell); }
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
  return LIKELY(length < (STRESSING ? 16 : MAX_SMALL / 2)) || (!STRESSING && length < 1 << 19 && !BRIDGE.has_borrowed_room) ? 0 : room_for_long(x, length);
}
RARE B cannot_return_room(void);
// Nothing collects on the engine's stack, so `host_switch` does it. This comes before the message is started.
RARE B program_has_room(u64 bytes) {
  if (bytes >= UPPER_END || (BRIDGE.has_borrowed_room && !has_finished && cannot_return_room())) return false;
  BRIDGE.asked_room = bytes;
  if (UNLIKELY(has_little_memory) && has_crossed_sums()) make_room_for_flat(bytes);
  if (!STRESSING && !lacks_pages_for(bytes + ROOM_FOR_ERROR)) return true;
  void* waiting = engineStack;
  InHeap in_heap;
  BRIDGE.wanted_room = bytes, switchStack(&engineStack, nullptr, [] { return programStack; });
  return engineStack = waiting, has_room(bytes);
}
INLINE B is_too_long(JSValue x) {
  u64 bytes = room_to_cross(x);
  return UNLIKELY(bytes) && !program_has_room(bytes);
}
static void put_gift(JSValue);
static B is_tree(JSValue);
static JSValue text_of_data(JSObject*, JSValue ancestor, JSValue gap, const String& indent), text_of_elements(JSObject*, JSValue ancestor, JSValue gap, const String& indent, u32 from, u32 to);
// Otherwise the program may have an object of its own for it.
INLINE B crosses_as_handle(JSObject* o) { return !static_id(o).isNumber() && BRIDGE.hosts.id_of(o) >= 0 && !may_be_unnamed(o); }
// Where a limit leaves no room for a flat copy in the engine too. Otherwise it makes that room, and returns false.
RARE B puts_pieces(JSC::JSRopeString* rope) {
  u64 wide = !rope->is8Bit(), bytes = (u64)rope->length() << wide, at = 0, count = 0;
  if (!fits_only_once(bytes, 2)) {
    if (rope->length() >= 1 << 18) makes_room_beside_heap(bytes);
    return false;
  }
  P s = str_new(rope->length(), wide);
  for (JSC::JSRopeString::LeafIterator leaves(rope); !leaves.isAtEnd(); count++) {
    StringView leaf = leaves.next();
    wide ? leaf.getCharacters(std::span((char16_t*)DATA(s) + at, leaf.length())) : leaf.getCharacters(std::span((Latin1Character*)DATA(s) + at, leaf.length()));
    at += leaf.length();
  }
  put(Tag::String), BRIDGE.incoming.append(Bridge::Item { 0, shared_copy(s) });
  // With so many pieces it would pay the next time, if it fits after all.
  if (count > at / 256 && makes_room_beside_heap(bytes)) (void)rope->tryGetValue();
  return true;
}
OUTLINE void put_cell(JSValue x) {
  if (auto* s = x.isString() ? JSC::asString(x) : nullptr; s && s->isRope() && s->length() > MAX_COPIED) {
    if (P sum = sum_from_engine(s)) return put(Tag::String), BRIDGE.incoming.append(Bridge::Item { 0, sum });
    if (UNLIKELY(lean.is_on) && s->isNonSubstringRope() && puts_pieces(s->asRope())) return;
  }
  if (JSObject* o = x.getObject()) {
    if (UNLIKELY(o == BRIDGE.gift)) return JSC::gcUnprotect(std::exchange(BRIDGE.gift, nullptr)), put_gift(x);
    if (UNLIKELY(BRIDGE.copies) && put_copy(o)) return;
    if (JSValue id = static_id(o); id.isNumber()) return put(Tag::Static), put_id(Tag::Static, id.asNumber());
    if (UNLIKELY(o->isErrorInstance())) note_crossing(o, false);
    if (o->type() == JSC::ProxyObjectType) o = uncheckedDowncast<JSC::JSWeakMap>(PART(Adapted))->get(o).getObject() ?: o;
    i32 id = host_id(o);
    if (id < 0) return put(Tag::Builtin), put(~id);
    return put(o->isCallable() ? Tag::HostFunction : is_sweep_due() ? Tag::HostLarge : Tag::Host), put_id(Tag::Host, id);
  }
  if (const auto* big = dynamicDowncast<JSC::JSBigInt>(x)) {
    P words = big_of_magnitude(big->digits(), big->sign());
    return put(Tag::BigInt), BRIDGE.incoming.append(Bridge::Item { 0, words });
  }
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  if (x.isString()) {
    if (UNLIKELY(lean.is_on) && JSC::asString(x)->isRope()) SetForScope(BRIDGE.may_borrow_room, true), (void)JSC::asString(x)->tryGetValue();
    String text = x.toWTFString(BRIDGE.realm);
    if (UNLIKELY(scope.exception())) {
      // Nothing gets to see it after a timeout.
      if (!BRIDGE.realm->vm().hasPendingTerminationException()) die("out of memory: a string from the engine");
      if (text.isEmpty()) text = "0"_s;
    }
    return put(Tag::String), put_text(text, is_frugal, JSC::asString(x));
  }
  auto* symbol = JSC::asSymbol(x);
  B is_new = !BRIDGE.symbol_ids.contains(symbol);
  if (is_new) add_symbol(symbol, new_symbol_id());
  put(Tag::Symbol), put(BRIDGE.symbol_ids.get(symbol));
  if (!is_new) return;
  // The program may have lost it since "prepare_symbol".
  String key = BRIDGE.unsent_symbols.take(symbol);
  put_text(key.isNull() && symbol->uid().isRegistered() ? makeString('@', StringView(&symbol->uid())) : key);
  symbol->uid().isNullSymbol() ? put(Tag::Undefined) : (put(Tag::String), put_text(&symbol->uid()));
}
static void put_value(JSValue x) {
  if (x.isNumber()) return put(Tag::Number), put(x.asNumber());
  if (x.isUndefinedOrNull() || x.isBoolean()) return put(x.isUndefined() ? Tag::Undefined : x.isNull() ? Tag::Null : x.isTrue() ? Tag::True : Tag::False);
  if (x.isString() && !JSC::asString(x)->isRope()) return put(Tag::String), put_text(*JSC::asString(x)->tryGetValue(false).data, is_frugal, JSC::asString(x)), JSC::ensureStillAliveHere(x);
  put_cell(x);
}
INLINE void start_message(void) {
  waiting_frame = 0, BRIDGE.incoming.shrink(BRIDGE.taken = 0);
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
OUTLINE JSValue replaced_member(JSObject* o, JSObject* replacements, JSC::PropertyName name, JSValue original) {
  auto scope = DECLARE_THROW_SCOPE(BRIDGE.realm->vm());
  JSC::PropertySlot slot(o, JSC::PropertySlot::InternalMethodType::Get);
  B is_found = replacements->getPropertySlot(BRIDGE.realm, name, slot);
  RETURN_IF_EXCEPTION(scope, {});
  RELEASE_AND_RETURN(scope, is_found ? slot.getValue(BRIDGE.realm, name) : original);
}
// Whether its structure tells which keys it has. An entry would keep another realm alive.
INLINE B has_fixed_keys(JSObject* o) {
  auto* s = o->structure();
  return s->realm() == BRIDGE.realm && !s->isDictionary() && s->propertyAccessesAreCacheableForAbsence() && s->propertyAccessesAreCacheable() && !s->needImpurePropertyWatchpoint() && s->hasMonoProto() && !o->isProxy();
}
// Takes what a search has found, or null.
OUTLINE void remember_member(JSObject* o, JSC::PropertyName name, Key key, JSC::PropertySlot* slot) {
  auto& vm = BRIDGE.realm->vm();
  JSObject* last = o;
  for (;;) {
    // Some classes only make a member when it is first looked for.
    if (!slot && last->structure()->typeInfo().overridesGetOwnPropertySlot()) return;
    JSObject* above = last->structure()->storedPrototypeObject();
    if (slot ? last == slot->slotBase() : !above) break;
    if (!(last = above)) return;
    // As the engine's own caches do, for a prototype with as many members as that of a Buffer.
    if (last->structure()->isDictionary() && !last->structure()->hasBeenFlattenedBefore()) return last->flattenDictionaryObject(vm);
    if (!has_fixed_keys(last)) return;
  }
  u32 attributes = 0;
  auto kind = !slot ? Bridge::Member::MISSING : slot->isCacheableValue() ? Bridge::Member::VALUE : slot->isCacheableGetter() ? Bridge::Member::GETTER : Bridge::Member::NATIVE_GETTER;
  auto offset = kind == Bridge::Member::VALUE || kind == Bridge::Member::GETTER ? slot->cachedOffset() : last->getDirectOffset(vm, name, attributes);
  if (JSC::parseIndex(name) || (kind == Bridge::Member::NATIVE_GETTER && !(attributes & JSC::PropertyAttribute::CustomAccessor))) return;
  auto& member = member_for(o, key);
  member.structure.set(vm, o->structure()), member.key = key, member.offset = offset, member.kind = kind;
  for (member.above.shrink(0); o != last;) o = o->structure()->storedPrototypeObject(), member.above.constructAndAppend(vm, o->structure());
}
// The key is 0 unless it is a constant.
OUTLINE JSValue search_member(JSObject* o, JSC::PropertyName name, Key key, JSObject*& holder) {
  auto scope = DECLARE_THROW_SCOPE(BRIDGE.realm->vm());
  JSC::PropertySlot slot(o, JSC::PropertySlot::InternalMethodType::Get);
  B is_found = o->getPropertySlot(BRIDGE.realm, name, slot);
  RETURN_IF_EXCEPTION(scope, {});
  if (key && (is_found ? slot.isCacheableValue() || slot.isCacheableGetter() || slot.isCacheableCustom() : !slot.isTaintedByOpaqueObject()) && has_fixed_keys(o)) remember_member(o, name, key, is_found ? &slot : nullptr);
  if (!is_found) return JSC::jsUndefined();
  holder = slot.slotBase();
  RELEASE_AND_RETURN(scope, slot.getValue(BRIDGE.realm, name));
}
// Or null if the engine would refuse the receiver.
INLINE auto native_getter(JSValue accessor, JSObject* receiver) {
  auto* typed = dynamicDowncast<JSC::DOMAttributeGetterSetter>(accessor);
  return !typed || receiver->inherits(typed->domAttribute().classInfo) ? downcast<JSC::CustomGetterSetter>(accessor)->getter() : nullptr;
}
static JSValue get_member(JSObject* o, JSC::PropertyName name, Key key) {
  auto scope = DECLARE_THROW_SCOPE(BRIDGE.realm->vm());
  auto& member = member_for(o, key);
  JSObject* holder = member.holder_for(o, key);
  auto getter = holder && member.kind == Bridge::Member::NATIVE_GETTER ? native_getter(holder->getDirect(member.offset), o) : nullptr;
  auto* accessor = holder && member.kind == Bridge::Member::GETTER ? downcast<JSC::GetterSetter>(holder->getDirect(member.offset)) : nullptr;
  JSValue found = getter ? JSValue::decode(getter(BRIDGE.realm, JSValue::encode(o), name)) : accessor ? accessor->callGetter(BRIDGE.realm, o) : search_member(o, name, holder ? Key(0) : key, holder);
  RETURN_IF_EXCEPTION(scope, {});
  JSObject* replacements = replacements_of(found);
  if (LIKELY(!replacements) || holder == o) return found;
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
static JSValue watch_promise(JSValue promise, JSValue follower, JSValue is_gift), advance_stream(JSValue follower, JSValue next, JSValue source);
// As "serve" of engine.js. No operation is replaced once the program runs.
static JSValue call_operation(Bridge::Constant& name, const JSC::ArgList& values) {
  auto scope = DECLARE_THROW_SCOPE(BRIDGE.realm->vm());
  if (UNLIKELY(!name.operation)) {
    JSValue f = PART(Operations)->get(BRIDGE.realm, atom_of(name.string.get()));
    RETURN_IF_EXCEPTION(scope, {});
    if (!f.isCallable()) RELEASE_AND_RETURN(scope, call_part(PART(Serve), values));
    name.operation.set(BRIDGE.realm->vm(), JSC::asObject(f));
  }
  JSC::ArgList args;
  values.getSlice(1, args);
  RELEASE_AND_RETURN(scope, JSC::call(BRIDGE.realm, name.operation.get(), JSC::getCallData(name.operation.get()), PART(Operations), args));
}
// Whether "new" of engine.js would do nothing but call the class. That is the second value.
INLINE B only_constructs(const JSC::ArgList& values) {
  JSObject* F = JSC::asObject(values.at(1));
  if (F->type() != JSC::InternalFunctionType || !uncheckedDowncast<JSC::JSWeakSet>(PART(UsualClasses))->has(F)) return false;
  for (u64 n = 2; n < values.size(); n++) if (JSObject* o = values.at(n).getObject(); o && (handler_of(o) || is_near_limit())) return false;
  return true;
}
#include "owed_error.h"
static JSValue perform(Bridge::Constant& operation, B is_question, JSC::MarkedArgumentBuffer& values) {
  Word word = operation.word;
  P last = BRIDGE.outgoing.last().pointer;
  auto* realm = BRIDGE.realm;
  // Static code counts on these for its event loop, and they run nothing else.
  std::optional<JSC::DeferTerminationForAWhile> whole;
  if (P name = BRIDGE.outgoing[BRIDGE.start].pointer; BRIDGE.has_realms && std::string_view((char*)DATA(name), LEN(name)).ends_with("Timer")) whole.emplace(realm->vm());
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  take_message(values);
  RETURN_IF_EXCEPTION(scope, {});
  if (UNLIKELY(lean.is_on) && is_error_held && !is_question) {
    throw_held_error(word, values);
    RETURN_IF_EXCEPTION(scope, {});
  }
  JSObject* o = BRIDGE.is_tracing ? nullptr : values.at(1).getObject();
  if (o && (word == Word::Get || word == Word::Set)) {
    if (values.at(2).isUInt32() && word == Word::Get) RELEASE_AND_RETURN(scope, o->get(realm, values.at(2).asUInt32()));
    if (word == Word::Get && values.at(2).isString() && (u64)last < HEAP) RELEASE_AND_RETURN(scope, get_member(o, atom_of(JSC::asString(values.at(2))), P_R(last)));
    auto key = values.at(2).toPropertyKey(realm);
    RETURN_IF_EXCEPTION(scope, {});
    scope.release();
    if (word == Word::Get) return get_member(o, key, 0);
    JSC::PutPropertySlot slot(o, true);
    return JSValue(o).putInline(realm, key, values.at(3), slot), JSC::jsUndefined();
  }
  scope.release();
  if (o && word == Word::Watch) return watch_promise(o, values.at(2), values.at(3));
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
  if (JSC::ArgList args; o && word == Word::New && only_constructs(values)) return JSC::ArgList(values).getSlice(2, args), JSC::constructAllowingPrimitiveResult(realm, o, JSC::getConstructData(o), args, o);
  return is_question || BRIDGE.is_tracing ? call_part(is_question ? PART(Answer) : PART(Serve), values) : call_operation(operation, values);
}
#include "changes.h"
// A request runs below the call of `request` that the engine waits in, and a reply ends that call. Returns the stack to go on with.
static void* serve(void) {
  void* waiting = engineStack;
  if (!BRIDGE.realm) return waiting;
  auto& operation = next_operation();
  Word word = operation.word;
  if (word <= Word::Inherit) return waiting;
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  B is_question = BRIDGE.is_answering = BRIDGE.flags & IS_QUESTION;
  u64 lent = BRIDGE.lent, loans = BRIDGE.loans.size();
  JSValue result;
  {
    JSC::MarkedArgumentBuffer values;
    result = perform(operation, is_question, values);
    if (UNLIKELY(lean.is_on) && is_error_owed()) settle_owed_error(word, values, !is_question && !scope.exception());
  }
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
    throws = true, result = is_question ? JSValue(JSC::jsString(BRIDGE.realm->vm(), String("RangeError  Out of memory"_s).releaseImpl())) : JSC::createOutOfMemoryError(BRIDGE.realm);
  if (JSObject* o = result.getObject(); o && (hand_back(o), UNLIKELY(o->isErrorInstance())) && (exception || word != Word::Get) && !static_id(o).isNumber()) note_crossing(o, true);
  if (UNLIKELY(result.isSymbol())) prepare_symbol(JSC::asSymbol(result));
  if (JSObject* o = result.getObject(); o && o != BRIDGE.gift) prepare_object(o);
  engineStack = waiting;
  start_message();
  put(throws ? THROW_OP : RETURN_OP), put_value(result);
  return programStack;
}
INLINE void let_go_of_wrappers(void) { if (!BRIDGE.keeps_wrappers && !BRIDGE.may_tie) end_round(); }
INLINE B has_shared_much_text(void) { return BRIDGE.shared_text_bytes > 4 << 20; }
// The program had no room to read a request, or to write its reply.
RARE JSValue throw_refusal(void) {
  auto* realm = BRIDGE.realm;
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  B is_deep = (u64)programStack < STACK_BOTTOM + STACK_GUARD + LIBRARY_STACK;
  // As in "make_request".
  if (BRIDGE.has_realms) return JSC::throwException(realm, scope, JSC::jsString(realm->vm(), String(is_deep ? "Maximum call stack size exceeded."_s : "Out of memory"_s).releaseImpl())), JSValue();
  return is_deep ? JSC::throwStackOverflowError(realm, scope) : JSC::throwOutOfMemoryError(realm, scope), JSValue();
}
static JSValue await_reply(void* (*start)()) {
  auto* realm = BRIDGE.realm;
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  BRIDGE.depth++, BRIDGE.late_turns = 0;
  switchStack(&engineStack, start == serve ? nullptr : programStack, start);
  if (!--BRIDGE.depth && realm->microtaskQueue().isEmpty()) {
    let_go_of_wrappers();
    BRIDGE.addressed_by_modules.shrink(0);
    if (UNLIKELY(twins)) free_spent_texts();
    if (UNLIKELY(BRIDGE.recent_size)) drop_recent_bytes();
    // If the engine knew of those bytes, it would collect during the call that takes them, and keep all of its arguments for long.
    if (UNLIKELY(has_shared_much_text())) {
      BRIDGE.shared_text_bytes = 0;
      for (auto& entry : BRIDGE.long_strings) forget_long(entry);
      realm->vm().heap.collectNow(JSC::Sync);
    }
  }
  Word word = next_operation().word;
  JSC::MarkedArgumentBuffer values;
  take_message(values);
  RETURN_IF_EXCEPTION(scope, {});
  if (word == Word::Throw) return JSC::throwException(realm, scope, values.at(1)), JSValue();
  if (word == Word::Return) return values.at(1);
  scope.release();
  if (UNLIKELY(word == Word::Refuse)) return throw_refusal();
  return PART(Inherited)->putDirectIndex(realm, 0, values.at(1)), PART(Inherited);
}
OUTLINE void note_result(JSValue x) {
  auto* view = dynamicDowncast<JSC::JSArrayBufferView>(x);
  auto* buffer = dynamicDowncast<JSC::JSArrayBuffer>(x);
  Natives::Loop::noteResultOfEngine(x.isString() ? (u64)JSC::asString(x)->length() << !JSC::asString(x)->is8Bit() : view ? view->byteLength() : buffer ? buffer->impl()->byteLength() : 0);
}

// What engine.js calls

#define BINDING(name) static JSValue name([[maybe_unused]] JSC::JSGlobalObject* realm, [[maybe_unused]] JSC::CallFrame* frame)
#define ARGUMENT(n) frame->argument(n)
#include "reactions.h"
namespace Binding {
static void expect_handler(JSValue);
static JSValue take_result(JSValue, B subscribes);
// Takes the parts, the first limit of the weight, and whether engine.js has to see every request.
BINDING(connect) {
  auto& vm = realm->vm();
  for (int n = 0; n < (int)Part::Count; n++) JSC::gcProtect(BRIDGE.parts[n] = JSC::asObject(ARGUMENT(n)));
  // In a debug build, making a Strong any earlier would initialize the engine.
  BRIDGE.hosts.connect(realm), BRIDGE.held.connect(vm), BRIDGE.members.grow(512);
  Bun__StaticTier__joinTinyChunks();
  new EarlyFrames(vm);
  if (UNLIKELY(lean.is_on)) watch_last_reserve();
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
  // It hardly ever gets a property.
  JSC::gcProtect(BRIDGE.target_structure = realm->structureCache().emptyObjectStructureForPrototype(realm, realm->objectPrototype(), 0));
  JSC::gcProtect(BRIDGE.array_structure = StaticTierArray::createStructure(vm, realm));
  JSC::gcProtect(BRIDGE.error_structure = StaticTierError::createStructure(vm, realm));
  Bun::staticTierMakesCopies.store(true, std::memory_order_relaxed);
  likenessOf = [](JSObject* o) -> JSValue {
    if (!has_likeness(o)) return o;
    auto scope = DECLARE_THROW_SCOPE(o->vm());
    JSValue likeness = call_part(PART(Likeness), { o });
    // Rust only looks at the result.
    RETURN_IF_EXCEPTION(scope, {});
    return likeness;
  };
  wholeOf = [](JSObject* o, bool is_for_search) -> JSValue {
    auto scope = DECLARE_THROW_SCOPE(o->vm());
    JSValue whole = call_part(PART(Whole), { o, JSC::jsBoolean(is_for_search) });
    RETURN_IF_EXCEPTION(scope, {});
    return whole;
  };
  expectHandler = expect_handler, takeResult = [](JSValue given, bool subscribes) { return take_result(given, subscribes); };
  readerOf = [](JSObject* o, u32 epoch) -> JSValue {
    auto scope = DECLARE_THROW_SCOPE(o->vm());
    JSValue reader = call_part(PART(Reader), { o, JSC::jsNumber(epoch) });
    RETURN_IF_EXCEPTION(scope, {});
    return reader;
  };
  optionOf = [](JSObject* o, JSValue key, JSValue receiver) {
    auto* text = o->structure() == BRIDGE.record_structure && key.isString() ? JSC::asString(key)->tryGetValueImpl() : nullptr;
    if (JSValue own; text && text->isAtom() && read_record(o, atom_of(JSC::asString(key)), own)) return own;
    JSValue found = call_part(PART(Option), { o, key, receiver });
    return found == PART(Inherited) ? JSValue() : found;
  };
  isOrdinary = [](JSObject* o) { return call_part(PART(IsOrdinary), { o }).isTrue(); };
  isNamespace = [](JSObject* o) { return call_part(PART(IsNamespace), { o }).isTrue(); };
  noteStore = note_store, noteDisposal = [] { call_part(PART(TellDisposal), {}); };
  if (shorten_first_credit(); program.has_system && !is_launching) consider_scavenger();
  return BRIDGE.realm = realm, JSC::jsUndefined();
}
// Serves the request that the engine was started for, and returns when the program's top level has ended.
BINDING(run) {
  JSValue reply = await_reply(serve);
  // What the top level has left on the stack would show through the frames that serve each turn.
  careful_switches |= 1;
  return Natives::Guest::isCalledByLoop = false, end_of_task(reply);
}
// Goes on with a turn that has paused, and tells it whether the engine is idle.
BINDING(resume) {
  if (UNLIKELY(!BRIDGE.kept_by_jobs.isEmpty())) for (u64 key : std::exchange(BRIDGE.kept_by_jobs, {})) BRIDGE.loans.append(key - 1);
  if (UNLIKELY(!BRIDGE.changed_texts.isEmpty())) tell_changed_texts();
  if (UNLIKELY(BRIDGE.lent | BRIDGE.loans.size())) reclaim(0, 0);
  if (UNLIKELY(BRIDGE.all_watches.hasBeenInvalidated())) adopt_changes();
  if (UNLIKELY(BRIDGE.changes)) tell_changes();
  return start_message(), put(RETURN_OP), put_value(JSC::jsBoolean(program.has_system && Natives::Guest::isIdle())), end_of_task(await_reply([] { return programStack; }));
}
BINDING(trackContexts) { return beginTrackingAsyncContexts(realm), JSC::jsUndefined(); }
BINDING(isTooLong) { return JSC::jsBoolean(is_too_long(ARGUMENT(0))); }
BINDING(isJobOfPause) { return JSC::jsBoolean(is_job_of_pause()); }
INLINE JSValue make_request(JSC::JSGlobalObject* realm, i32 op, u64 count, auto value_at, B is_handler = false) {
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  // An overflow between a request and its reply would leave the program waiting in the wrong call.
  if ((P)currentStackPointer() < (P)realm->vm().softStackLimit() + StaticTierGuard::roomForRequest) return JSC::throwStackOverflowError(realm, scope), JSValue();
  if (BRIDGE.is_answering) return JSC::throwTypeError(realm, scope, "Statically compiled code cannot be called here"_s), JSValue();
  if (UNLIKELY(!BRIDGE.changed_texts.isEmpty()) && !BRIDGE.start && op != SWEEP_OP && !is_about_key(op)) tell_changed_texts();
  // No request of the program ends behind what a job of the engine does to a copy. That may still be reading its operands.
  if (UNLIKELY(BRIDGE.lent | BRIDGE.loans.size()) && !BRIDGE.depth && !BRIDGE.start && (op < NEW_OP || (op >= TICK_OP && op <= SETTLED_OP))) reclaim(0, 0);
  if (UNLIKELY(BRIDGE.all_watches.hasBeenInvalidated()) && !BRIDGE.start) {
    if (op <= NEW_OP || (op >= TICK_OP && op <= SETTLED_OP)) adopt_changes();
    // These may run an accessor.
    else if (BRIDGE.buffer_watches && (op < SWEEP_OP || op == JSON_OP)) op == DETACH_OP ? note_told(value_at(0)) : tell_detached();
  }
  if (UNLIKELY(BRIDGE.changes) && !BRIDGE.start && op != SWEEP_OP) tell_changes();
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
  if (UNLIKELY(room) && !program_has_room(room)) return BRIDGE.has_realms ? JSC::throwException(realm, scope, JSC::jsString(realm->vm(), String("Out of memory"_s).releaseImpl())) : JSC::throwOutOfMemoryError(realm, scope), JSValue();
  if (UNLIKELY(has_little_memory) && !BRIDGE.depth && count && (op == CALL_OP || op == SETTLED_OP)) note_result(value_at(count - 1));
  start_message();
  JSValue id = count && value_at(0).isObject() ? static_id(JSC::asObject(value_at(0))) : JSC::jsUndefined();
  B is_shown = id.isNumber() && id.asNumber() < 0;
  is_shown ? (put(INSPECT_OP), put(count + 1), put_value(id), put_value(JSC::jsNumber(op))) : (put(is_handler ? HANDLE_OP : op), put(count));
  for (u64 n = is_shown; n < count; n++) {
    JSValue x = value_at(n);
    // It is usually the receiver too.
    if (id.isInt32() && x == value_at(0) && !BRIDGE.gift) put(Tag::Static), put_id(Tag::Static, id.asInt32());
    else if (x.isString() && !JSC::asString(x)->isRope()) put(Tag::String), put_text(*JSC::asString(x)->tryGetValue(false).data, is_frugal, JSC::asString(x));
    else put_value(x);
  }
  scope.release();
  JSValue reply = await_reply([] { return programStack; });
  if (UNLIKELY(BRIDGE.copied_bytes) && id.isNumber()) weigh_copy(id.asNumber());
  if (UNLIKELY(has_little_memory)) Natives::Loop::noteNewJobs();
  return reply;
}
BINDING(request) {
  i32 op = ARGUMENT(0).asNumber();
  u64 count = frame->argumentCount() - 1;
  if (JSValue found = BRIDGE.exposed && !BRIDGE.is_answering ? peek(op, count, ARGUMENT(1), ARGUMENT(2)) : JSValue()) return found;
  JSValue reply = make_request(realm, op, count, [&](u64 n) { return ARGUMENT(n + 1); });
  return UNLIKELY(lean.is_on) && (op == JOB_OP || op == TICK_OP || op == TIMER_OP || Natives::Guest::isCalledByLoop) ? end_of_task(reply) : reply;
}
// Takes the result and the bytes. A handle of it holds about as much, which no look at the object itself would tell.
BINDING(noteDeserialized) { return BRIDGE.deserialized = { ARGUMENT(0).getObject(), ARGUMENT(1).isObject() ? bytes_behind(JSC::asObject(ARGUMENT(1))) : 0 }, ARGUMENT(0); }
// See messages.h. Takes the leaves, and whether the copy goes straight to the serializer. Otherwise code may have come between the two.
BINDING(followPlan) { return BRIDGE.runs_code && !ARGUMENT(1).isTrue() ? JSC::jsUndefined() : follow_plan(JSC::asObject(ARGUMENT(0))); }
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
  B is_handler = std::exchange(BRIDGE.expects_handler, false);
  u32 results = BRIDGE.results;
  if (UNLIKELY(is_handler && BRIDGE.is_tracing)) fputs("request: HANDLE\n", stderr);
  JSValue result = make_request(realm, CALL_OP, 2 + frame->argumentCount(), [&](u64 n) { return n > 1 ? frame->uncheckedArgument(n - 2) : n ? self : frame->jsCallee(); }, is_handler);
  if (is_handler && result && BRIDGE.results > results) return JSValue::encode(PART(Inherited));
  return BRIDGE.results = results, JSValue::encode(result);
}
// See "results" in host.js. An object that no code has stands for the last of them.
static void expect_handler(JSValue f) {
  if (auto* in_context = dynamicDowncast<AsyncContextFrame>(f)) f = in_context->callback.get();
  BRIDGE.expects_handler = f.isCell() && f.asCell()->classInfo() == BRIDGE.function_info && !uncheckedDowncast<JSC::ProxyObject>(f)->isRevoked();
}
static JSValue take_result(JSValue given, B subscribes) {
  if (given != PART(Inherited)) return given;
  auto scope = DECLARE_THROW_SCOPE(BRIDGE.realm->vm());
  u32 place = --BRIDGE.results;
  if (UNLIKELY(BRIDGE.is_tracing)) fputs("request: RESULT\n", stderr);
  auto* promise = JSC::JSPromise::create(BRIDGE.realm->vm(), BRIDGE.realm->promiseStructure());
  JSValue operands[] = { JSC::jsNumber(place), subscribes ? promise : JSC::jsNull() };
  JSValue value = make_request(BRIDGE.realm, RESULT_OP, 1, [&](u64 n) { return operands[n]; });
  B is_fulfilled = std::exchange(BRIDGE.results, place) == place;
  RETURN_IF_EXCEPTION(scope, {});
  scope.release();
  if (is_fulfilled) return settle_copy(promise, true, value), promise;
  return make_request(BRIDGE.realm, RESULT_OP, 2, [&](u64 n) { return operands[n]; });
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
    outcome = Outcome::Inspected, then = o->get(realm, JSC::Identifiers::thenAtom());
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
BINDING(watch) { return watch_promise(ARGUMENT(0), ARGUMENT(1), ARGUMENT(2)); }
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
BINDING(idOf) { return ARGUMENT(0).isObject() ? static_id(JSC::asObject(ARGUMENT(0))) : JSC::jsUndefined(); }
BINDING(handlerOf) { return (ARGUMENT(0).isObject() ? handler_of(JSC::asObject(ARGUMENT(0))) : nullptr) ?: JSC::jsUndefined(); }
BINDING(newWrapper) { return new_wrapper(JSC::asObject(ARGUMENT(0)), ARGUMENT(1).asNumber()); }
BINDING(wrapperAt) { return wrapper_at(ARGUMENT(0).asNumber()) ?: JSC::jsUndefined(); }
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
extern "C" bool Bun__StaticWeb__hasPlainBody(JSC::EncodedJSValue);
BINDING(hasPlainBody) { return JSC::jsBoolean(Bun__StaticWeb__hasPlainBody(JSValue::encode(ARGUMENT(0)))); }
extern "C" JSC::EncodedJSValue Bun__StaticWeb__amend(JSC::JSGlobalObject*, JSC::EncodedJSValue, JSC::EncodedJSValue list);
extern "C" void ReadableStream__markAsStaticBody(JSC::EncodedJSValue possibleReadableStream);
BINDING(markAsBody) { return ReadableStream__markAsStaticBody(JSValue::encode(ARGUMENT(0))), JSC::jsUndefined(); }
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
extern "C" bool ReadableStream__mayHaveNativeSource(JSC::EncodedJSValue possibleReadableStream);
BINDING(mayHaveNativeSource) { return JSC::jsBoolean(ReadableStream__mayHaveNativeSource(JSValue::encode(ARGUMENT(0)))); }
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
extern "C" bool Bun__StaticTier__isLoopAlive();
BINDING(isLoopAlive) { return JSC::jsBoolean(Bun__StaticTier__isLoopAlive()); }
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
BINDING(reportRejections) { return uncheckedDowncast<Zig::GlobalObject>(BRIDGE.realm)->handleRejectedPromises(), JSC::jsUndefined(); }
BINDING(isIdle) { return JSC::jsBoolean(Natives::Guest::isIdle()); }
// Of a wrapper that has crossed only once. Otherwise null.
static Wrapper* entry_if_new(JSObject* o) {
  JSValue id = static_id(o);
  Wrapper* entry = id.isNumber() && id.asNumber() > 0 ? BRIDGE.wrappers.find(id.asNumber()) : nullptr;
  return !entry || !entry->is_new || entry->object != o || BRIDGE.anchored.contains(table_key(entry->id)) ? nullptr : entry;
}
// Unless a collection or many others have come since it has arrived. Returns whether it did.
static B take_for_collected(Wrapper& entry) {
  auto& held = BRIDGE.held.all;
  for (u64 n = held.size(), left = 256; n-- && left--;) {
    if (held[n] != entry.object) continue;
    held[n] = held.last(), held.removeLast(), BRIDGE.held.old = std::min(BRIDGE.held.old, n);
    return entry.object = nullptr, set_weight(entry, 0), BRIDGE.collected.append(entry.id), true;
  }
  return false;
}
// Takes a value that has just arrived, and that no code has seen. If its wrapper was made for that, it counts as collected.
BINDING(release) {
  JSObject* o = ARGUMENT(0).getObject();
  if (Wrapper* entry = o && handler_of(o) ? entry_if_new(o) : nullptr) take_for_collected(*entry);
  return JSC::jsUndefined();
}
// Takes an object, an ancestor, the gap, the indent and maybe a range of its elements. See plain.h.
BINDING(textOfData) {
  auto scope = DECLARE_THROW_SCOPE(realm->vm());
  String indent = ARGUMENT(3).toWTFString(realm);
  RETURN_IF_EXCEPTION(scope, {});
  JSObject* o = JSC::asObject(ARGUMENT(0));
  RELEASE_AND_RETURN(scope, ARGUMENT(4).isNumber() ? text_of_elements(o, ARGUMENT(1), ARGUMENT(2), indent, ARGUMENT(4).asNumber(), ARGUMENT(5).asNumber()) : text_of_data(o, ARGUMENT(1), ARGUMENT(2), indent));
}
// As JSON.rawJSON, for any text that a serializer has written.
BINDING(rawJSON) {
  JSObject* raw = JSC::JSRawJSONObject::tryCreate(realm->vm(), realm->rawJSONObjectStructure(), downcast<JSC::JSString>(ARGUMENT(0)));
  if (!raw) die("out of memory");
  return raw;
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
  Wrapper *outer = entry_if_new(o), *inner = entry_if_new(wrapper);
  if (outer && inner && take_for_collected(*outer) && (!view || take_for_collected(*inner))) buffer->detach(realm->vm());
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
  JSValue query = JSValue::decode(jsURLPrototypeGetter_searchParams(realm, JSValue::encode(url), JSC::Identifiers::emptyIdentifier()));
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
BINDING(blankError) { return JSC::ErrorInstance::create(realm, nullptr, static_cast<JSC::ErrorType>(ARGUMENT(0).asNumber()), {}, nullptr, nullptr); }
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
// See Held.
OUTLINE void expect_ties(void) {
  if (std::exchange(BRIDGE.may_tie, true)) return;
  if (!BRIDGE.keeps_wrappers) hold_all();
  if (detaching == Detaching::ByOtherCode) watch_all_buffers();
}
static void expect_elements(void) { if (BRIDGE.changes) CHANGES.switches_with_elements = 8; }
static void note_source(const String& text) {
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  KeepLastMatch kept { BRIDGE.realm };
  if (expect_ties(); (!BRIDGE.changes || CHANGES.followed.isEmpty() || CHANGES.wants_texts || text.contains("ze(Object.prototype)"_s) || has_part(text, "LSSocket"_s)) && !scope.exception())
    call_part(PART(ExpectChanges), { JSC::jsString(BRIDGE.realm->vm(), text.impl()) }), scope.clearExceptionExceptTermination();
  expect_elements();
}
BINDING(expectElements) { return expect_elements(), JSC::jsUndefined(); }
// See changes.h. A key is a string or a symbol.
BINDING(followObject) { return follow_object(JSC::asObject(ARGUMENT(0)), ARGUMENT(1).isTrue()), JSC::jsUndefined(); }
BINDING(rememberObject) { return remember_object(JSC::asObject(ARGUMENT(0))), JSC::jsUndefined(); }
BINDING(takeChangedObject) { return take_changed_object(); }
BINDING(rememberFinding) { return remembered().finding = ARGUMENT(0).asNumber(), JSC::jsUndefined(); }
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
    values.append(JSC::jsNumber(PASS_TIMER_OP)), values.append(BRIDGE.realm->globalThis()), values.append(JSC::jsString(BRIDGE.realm->vm(), String(name).releaseImpl()));
    for (u32 n = 0; n < frame->argumentCount(); n++) values.appendWithCrashOnOverflow(frame->uncheckedArgument(n));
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
BINDING(anchorWrapper) { return anchor_wrapper(JSC::asObject(ARGUMENT(0))), JSC::jsUndefined(); }
BINDING(hasOtherCode) { return JSC::jsBoolean(BRIDGE.may_tie); }
// Takes `own_tables`, which have to stay alive.
BINDING(watchSources) {
  for (u32 n = 0; n < std::size(BRIDGE.own_tables); n++) BRIDGE.own_tables[n] = ARGUMENT(n).asCell();
  return noteSource = note_source, JSC::jsUndefined();
}
BINDING(observe) { return JSC::gcProtect(observer = JSC::asObject(ARGUMENT(0))), Bun__showLoadedModulesToStaticTier(realm), JSC::jsUndefined(); }
extern "C" JSC::EncodedJSValue Bun__networkSymbolForStaticTier(JSC::JSGlobalObject*, const String& name);
BINDING(networkSymbol) { return JSValue::decode(Bun__networkSymbolForStaticTier(realm, ARGUMENT(0).getString(realm))); }
extern "C" JSC::EncodedJSValue Bun__StaticTier__copySecureContext(JSC::JSGlobalObject*, JSC::EncodedJSValue options, bool isPrivate, bool hasDefaultCA);
BINDING(copySecureContext) { return JSValue::decode(Bun__StaticTier__copySecureContext(realm, JSValue::encode(ARGUMENT(0)), ARGUMENT(1).isTrue(), ARGUMENT(2).isTrue())); }
// Takes the name of a class of UNEXPORTED in open/system.js, and for FileHandle, node:fs/promises.
BINDING(unexportedPrototype) {
  auto& vm = realm->vm();
  auto* global = defaultGlobalObject(realm);
  String name = ARGUMENT(0).getString(realm);
#define X(C) if (name == #C ""_s) return global->m_bindgenAdditions.m_classes[Bun::Bindgen::Generated::JS##C::classIndex].prototype(global);
  X(HTTPServer) X(HTTPSServer) X(Listener) X(ServerWebSocket) X(Subprocess) X(TCPSocket) X(UDPSocket)
#undef X
#define X(C) if (name == #C ""_s) return global->m_JS##C##ClassStructure.prototype(global);
  X(PrivateKeyObject) X(PublicKeyObject) X(SecretKeyObject)
#undef X
  auto scope = DECLARE_THROW_SCOPE(vm);
  JSValue found = ARGUMENT(1);
  JSC::Identifier keys[] = { WebCore::builtinNames(vm).dataPrivateName(), JSC::Identifier::fromString(vm, "FileHandle"_s), JSC::Identifier::fromString(vm, "prototype"_s) };
  for (auto& key : keys) {
    if (!found.isObject()) return JSC::jsUndefined();
    found = JSC::asObject(found)->get(realm, key);
    RETURN_IF_EXCEPTION(scope, {});
  }
  return found;
}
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
BINDING(watchReal) { return watch_real(JSC::asObject(ARGUMENT(0)), BRIDGE.hosts.id_of(JSC::asObject(ARGUMENT(0)))), JSC::jsUndefined(); }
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
BINDING(resultOf) { return downcast<JSC::JSPromise>(ARGUMENT(0))->result(); }
BINDING(handle) { return downcast<JSC::JSPromise>(ARGUMENT(0))->performPromiseThen(realm->vm(), realm, ARGUMENT(1), ARGUMENT(1), JSC::jsUndefined()), JSC::jsUndefined(); }
// A transfer only copies a pinned buffer.
BINDING(pinBuffer) {
  auto* buffer = downcast<JSC::JSArrayBuffer>(ARGUMENT(0))->impl();
  return ARGUMENT(1).isTrue() ? buffer->pin() : buffer->unpin(), JSC::jsUndefined();
}
BINDING(collect) { return drop_recent_views(), collect_both(ON_REQUEST), BRIDGE.releases_left = INT64_MAX, JSC::jsUndefined(); }
}
template<auto f> static JSC::EncodedJSValue JSC_HOST_CALL_ATTRIBUTES bound(JSC::JSGlobalObject* realm, JSC::CallFrame* frame) { return JSValue::encode(f(realm, frame)); }
static JSObject* new_binding(JSC::JSGlobalObject* realm) {
  auto& vm = realm->vm();
  JSObject* binding = JSC::constructEmptyObject(realm);
#define X(name) binding->putDirect(vm, JSC::Identifier::fromString(vm, #name ""_s), JSC::JSFunction::create(vm, realm, 0, #name ""_s, bound<Binding::name>, JSC::ImplementationVisibility::Private));
  X(connect) X(run) X(resume) X(request) X(idOf) X(handlerOf) X(newWrapper) X(wrapperAt) X(setKnownLength) X(setPosition) X(setMarks) X(makeError) X(native) X(joinLoop) X(expectRealms) X(askPlugins) X(settle) X(collect)
  X(turns) X(finishJobs) X(reportRejections) X(isIdle) X(microtasks) X(settleInTurn) X(takeReactions) X(followLater) X(blankError) X(lend) X(isTooLong) X(isJobOfPause) X(trackContexts) X(ageTickQueue) X(pinBuffer) X(watchReal) X(wasmMemory) X(watchSources) X(anchorWrapper)
  X(apply) X(noteDeserialized) X(followPlan) X(markTick) X(isLastTick) X(give) X(handle) X(expectCode) X(store) X(isDeep) X(noteEnvironment) X(revoke) X(foreignBuffers) X(forgetBuiltins) X(countReparenting) X(describeResponse) X(amend) X(markAsBody) X(seenOfFile) X(lendStream) X(takeQueueOfStream) X(showUseOfStream) X(endingOfStream) X(startWritable) X(errorOfWritable) X(offered)
  X(observe) X(followText) X(joinQuery) X(queryOfCopy) X(isUntold) X(networkSymbol) X(isCalledByModule) X(hasResolver) X(hasOtherCode) X(originOf) X(callThen) X(blankBeside) X(followObject) X(rememberObject) X(takeChangedObject) X(rememberFinding) X(holds) X(followGlobal) X(followGetter) X(pollAfter) X(expectElements) X(hasWord) X(shareTimers) X(callForTimer) X(forgetChange)
  X(claimInput) X(lendInput) X(handleOfStream) X(mayHaveNativeSource) X(continueStream) X(watch) X(advance) X(expectForms) X(copiesEntry) X(isTree) X(textOfData) X(packKeys)
  X(isInPreload) X(holdEntry) X(isLoopAlive) X(unexportedPrototype)
  X(adoptEvent) X(followDispatch) X(adoptPort) X(followPort) X(finishDispatch) X(addAbortAlgorithm) X(resistingOptions) X(removeAbortAlgorithm) X(addTask)
  X(addedKeys) X(release) X(releaseBytes) X(copySecureContext) X(rawJSON) X(hasPlainBody) X(resultOf)
#undef X
  return binding;
}

// What the program calls

// Each of these only calls at its end, so the usual cases save no registers.
RARE void send_item_slowly(f64 number, P pointer) {
  if (!the_bridge) make_bridge();
  BRIDGE.outgoing.constructAndAppend(number, pointer);
}
INLINE void send_item(f64 number, P pointer) {
  UNLIKELY(!the_bridge || BRIDGE.outgoing.size() == BRIDGE.outgoing.capacity()) ? send_item_slowly(number, pointer) : BRIDGE.outgoing.constructAndAppend(number, pointer);
}
static void host_reference(u64 tag, f64 id) { send_item((i32)tag, nullptr), send_item(id, (P)tag); }
static void host_number(f64 number) { send_item(number, nullptr); }
// A message starts with text.
static void host_bytes(P bytes) { state.is_in_message = true, send_item(0, unowned(bytes)); }
// On the engine's stack, nothing could make room for a rope, or collect on the way back.
static void host_text(P s) {
  if (STRESSING && (u64)s >= HEAP) provoke_detour();
  if (UNLIKELY(is_rope(s))) prepare_for_engine(s);
  host_bytes(s);
}
// A note comes ahead of the next message to be read. It is for news that only goes once, and must not be lost with a message.
static void host_note_instance(P path) {
  Bridge::Note note { text_of(path), {} };
  BRIDGE.notes.append(WTF::move(note));
}
static void host_note_timer(f64 id, f64 delay, u64 repeats, u64 is_held, f64 age) { BRIDGE.notes.append(Bridge::Note { {}, { id, delay, (f64)repeats, (f64)is_held, age } }); }
// Takes back the message that is being written, if any. What is in front of it is being read by the engine.
static void host_drop_message(void) {
  if (UNLIKELY(BRIDGE.outgoing.size() > BRIDGE.start)) forget_unsent(BRIDGE.start), BRIDGE.outgoing.shrink(BRIDGE.start);
  state.is_in_message = false;
}
// About what the engine maps as it starts.
RARE void make_room_for_engine(u64 bytes = 192 << 20) {
  if (!makes_room_beside_heap(bytes) && state.used_pages * PAGE > 8 << 20) suspect_build(), collect(AMID_OBJECT | FULLY), makes_room_beside_heap(bytes);
}
// The frames that serve a request have words that they never write. This runs on the other stack, so it also reaches that of "serve".
static UNSANITIZED void scrub_engine_stack(void) {
  for (auto& word : std::span((volatile u64*)engineStack - 512, 512)) word = 0;
}
RARE void make_wanted_room(void) {
  if (BRIDGE.wanted_room == FOR_JOINT) return BRIDGE.wanted_room = 0, (void)collect_jointly(BRIDGE.wanted_joint.extent, BRIDGE.wanted_joint.reason);
  if (STRESSING && (provoke(), until_collection < 0)) collect(AMID_OBJECT);
  has_room(std::exchange(BRIDGE.wanted_room, 0));
}
OUTLINE void forget_released_bytes(void) {
  Locker locker(BRIDGE.lock);
  BRIDGE.has_released_bytes = false;
  for (P bytes : std::exchange(BRIDGE.released_bytes, {})) if (BRIDGE.shared.remove(bytes)) release_common(bytes);
}
// Its frame must have no variables. The previous string of the engine would show through them while room is made for the next.
static void host_switch(u64 jobs, u64 ticks, u64 flags) {
  if (UNLIKELY(lean.is_on)) make_room_for_message();
  if (UNLIKELY(BRIDGE.has_waiting_sums)) make_room_for_sums();
  if (UNLIKELY(STRESSING || program.inspects)) take_census(false);
  if (STRESSING && stress.drops) drop_wrappers();
  BRIDGE.jobs = jobs, BRIDGE.ticks = ticks, BRIDGE.flags = flags, BRIDGE.turns++, BRIDGE.is_program_waiting = true;
  if (UNLIKELY(careful_switches)) scrub_engine_stack();
  waiting_frame = AWAITS_ENGINE, switchStack(&programStack, engineStack, serve);
  while (UNLIKELY(BRIDGE.wanted_room)) scrub_stack(), make_wanted_room(), switchStack(&programStack, nullptr, [] { return engineStack; });
  waiting_frame = 0, BRIDGE.is_program_waiting = false, std::ranges::fill(BRIDGE.hosts.latest, 0);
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
// -1 asks for "tidyTables" first.
static i64 host_collected(void) {
  if (UNLIKELY(BRIDGE.is_untidy)) return BRIDGE.is_untidy = false, -1;
  while (UNLIKELY(BRIDGE.collected.size()) && !BRIDGE.start) {
    if (BRIDGE.releases_left-- <= 0) return BRIDGE.releases_left = 16, 0;
    i32 id = BRIDGE.collected.takeLast();
    if (BRIDGE.collected.isEmpty()) BRIDGE.releases_left = INT64_MAX;
    if (Wrapper* entry = BRIDGE.wrappers.find(id); entry && !entry->object) return remove_wrapper(*entry), id;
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
static void release_host(u64 id) {
  if (BRIDGE.hosts.slots[id]) BRIDGE.hosts.clear(id), BRIDGE.dropped_bytes += BRIDGE.sizes[id];
  BRIDGE.lasting_bytes = std::min(BRIDGE.lasting_bytes, BRIDGE.held_bytes -= BRIDGE.sizes[id]);
  BRIDGE.crumbs -= is_crumb(id), BRIDGE.weight -= host_weight(id), BRIDGE.watched_ids.clear(id), BRIDGE.free_ids.append(id);
}
// Frees an id that is not used any more. Returns whether it did.
static B host_release(u64 id, B is_unused) {
  if (auto slot = BRIDGE.hosts.slots[id]; slot.has_object()) measure_again(slot.object, id);
  return is_unused && !BRIDGE.start && (release_host(id), true);
}
// A small cycle can hold much of the engine's memory.
static void host_tidy(void) {
  if (BRIDGE.held_bytes < 2 * BRIDGE.lasting_bytes + (pages_in_use() + SPARE_PAGES / 2) * PAGE) return;
  collect_both(ON_REQUEST), BRIDGE.lasting_bytes = BRIDGE.held_bytes;
}
// What dead handles hold is garbage like any other. So this has all that the new ones may be holding.
static i64 bytes_since_collection(void) {
  i64 made = BRIDGE.realm->vm().heap.totalBytesAllocated() - BRIDGE.at_collection.allocated, sent = BRIDGE.held_bytes - BRIDGE.at_collection.held_bytes;
  return allowance - until_collection + i64_max(made, sent);
}
static i64 room_for_pairs(void);
INLINE B is_connected(void) { return the_bridge && BRIDGE.realm; }
INLINE u64 requests_in_progress(void) { return is_connected() ? BRIDGE.depth : 0; }
INLINE JSC::JSGlobalObject* engine_realm(void) { return BRIDGE.realm; }
static B host_has_other_zone(void) {
  WTF::Vector<char16_t, 32> zone;
  return WTF::getTimeZoneOverride(zone), zone != BRIDGE.first_zone;
}
static i64 host_microtasks(void) { return !is_connected() ? -1 : BRIDGE.realm->microtaskQueue().size(); }
// For a program without the system library, which has no options of its own.
static B has_preloads(void) {
  for (const char* at = getenv("BUN_OPTIONS"); at && *(at += strspn(at, " \t\r\n'\"")); at += strcspn(at, " \t\r\n")) {
    std::string_view name(at, strcspn(at, " \t\r\n'\"="));
    if (name == "--preload" || name == "--require" || name == "--import" || name.starts_with("-r") || getenv("BUN_INSPECT_PRELOAD")) return true;
  }
  return false;
}
static B host_expect_preloads(void) { return has_preloads() && (heldEntry.stage = HeldEntry::Expected, true); }
// Inference takes built-ins for constants, and has run some of the program during the build. So even a preload that comes first may be missed.
static void host_warn_of_preloads(i64 reads_disk) {
  if (!has_preloads()) return;
  const char* what = heldEntry.stage == HeldEntry::Expected ? "this program may miss what a preload does to globals and built-ins" : "a preload may run late or not at all, and this program may miss its changes";
  fprintf(stderr, "warn: %s. Build with \"%s--without system,inference\" to make it apply\n", what, reads_disk ? "" : "--allow-code-from-disk ");
}
// Whether the engine's console would print plain data as "Printer" of process.js does, and at once.
static B host_prints_plainly(u64 fd) {
  if (!is_connected() || has_preloads() || BRIDGE.realm->inspectable() || !Bun__ConsoleObject__isPlain(BRIDGE.realm, fd == 2)) return false;
  auto* realm = uncheckedDowncast<Zig::GlobalObject>(BRIDGE.realm);
  auto& vm = realm->vm();
  using enum Bun::DiagnosticsHook;
  for (auto hook : { ConsoleLog, ConsoleInfo, ConsoleDebug, ConsoleWarn, ConsoleError })
    if (realm->diagnosticsHook(hook)) return false;
  // Any other search may allocate in the engine's heap, which takes its stack.
  auto has = [](JSObject* o, const JSC::Identifier& key) { return o && JSC::isValidOffset(o->structure()->getConcurrently(key.impl())); };
  // These are made when they are first needed.
  auto prototype_of = [](JSC::Structure* structure) { return structure ? structure->storedPrototypeObject() : nullptr; };
  for (JSObject* prototype : { (JSObject*)realm->objectPrototype(), (JSObject*)realm->arrayPrototype(), prototype_of(realm->mapStructureConcurrently()), prototype_of(realm->setStructureConcurrently()), prototype_of(realm->dateStructureConcurrently()) })
    if (has(prototype, WebCore::builtinNames(vm).inspectCustomPublicName())) return false;
  return !has(realm->objectPrototype(), JSC::Identifiers::toStringTagSymbol()) && realm->mapIteratorProtocolWatchpointSet().isStillValid() && realm->setIteratorProtocolWatchpointSet().isStillValid();
}
static B host_has_server(void) { return Natives::Loop::hasServer(); }
static B host_is_serving(void) { return Natives::Loop::isServing(); }
static B host_may_pause(void) { return Natives::Guest::isCalledByLoop && BRIDGE.depth == 1; }
// These two take the place of a pause, in which "await_reply" also lets go of what the event has sent.
static B host_is_quiet(void) { return host_may_pause() && !hasGraphs && !has_shared_much_text() && Natives::Guest::isQuiet(); }
static void host_pass_checkpoint(void) { let_go_of_wrappers(), Natives::Guest::passCheckpoint(); }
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
// Whether it is at least that one. This saves a trip for each connection.
static B host_has_finding(u64 least) { return BRIDGE.remembered && BRIDGE.remembered->finding >= least && !BRIDGE.remembered->containsIf(has_remembered_changed); }
static B host_has_changed_texts(void) { return !BRIDGE.changed_texts.isEmpty(); }
// As "giveBack" of engine.js. A stream of bytes needs it for each chunk.
static void request_detach(JSObject* buffer) { Binding::make_request(BRIDGE.realm, DETACH_OP, 1, [&](u64) -> JSValue { return buffer; }); }
// See `takeSteps` in open/host.js.
static void tell_steps(const Bridge::ChangedText& change) {
  auto& vm = BRIDGE.realm->vm();
  JSC::MarkedArgumentBuffer values;
  values.append(change.object.get()), values.append(JSC::jsNull());
  for (auto& step : change.steps) values.append(JSC::jsNumber(step.kind)), values.append(JSC::jsString(vm, step.name.impl())), values.append(JSC::jsString(vm, step.text.impl()));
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
  JSObject* o = peek_at_wrapper(id);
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
  return context ? BRIDGE.hosts.use(host_id(context)) : 0;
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
  if (!o || member->kind != Bridge::Member::VALUE || !(o = member->holder_for(o, key))) return HOLE;
  JSValue x = o->getDirect(member->offset);
  if (!x || !x.isObject()) return x ? host_primitive(x) : HOLE;
  if (replacements_of(x)) return HOLE;
  if (member->method.get() == x.getObject()) return member->handle;
  if (member->above.isEmpty() || !x.isCallable()) return HOLE;
  JSC::Strong<JSObject> method(BRIDGE.realm->vm(), x.getObject());
  V found = hook(ON_GET, P_V(handle), key, handle);
  if (!THROWING) member->method = method, replace_at((P)&member->handle, found);
  return found;
}

// The bytes of the engine's views need no request.

INLINE JSC::JSArrayBufferView* view_at(u64 id) { return dynamicDowncast<JSC::JSArrayBufferView>(BRIDGE.hosts[id].get()); }
INLINE JSC::JSArrayBufferView* real_view_at(u64 id) { return BRIDGE.hosts[id].is_parked() ? nullptr : view_at(id); }
// In bytes. Negative if it is no view, or with `only_bytes` no Uint8Array.
// Mode 1 only takes a Uint8Array that is not detached. Mode 2 only asks whether it is a view, however large. Mode 3 also takes one that is better left to the engine.
// Mode 4 is as mode 2, but refuses a detached view.
static i64 host_view_size(u64 id, u64 mode) {
  auto* view = view_at(id);
  if (mode == 2) return view ? 0 : -1;
  if (mode == 3) return view && view->byteLength() <= (u64)MAX_BYTES ? view->byteLength() : -1l;
  if (mode == 4) return view && !view->isDetached() ? 0 : -1;
  if (!view || (mode && view->type() != JSC::Uint8ArrayType)) return -1;
  u64 size = view->byteLength();
  if (!size) return mode && view->isDetached() ? -1 : 0;
  return size <= (u64)(program.realm ? MAX_LENGTH : MAX_BYTES) ? size : -1l;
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
// For bytes that nothing will read in the engine again. Their pages go back to the system as they are copied.
static void host_view_move(u64 id, P to) {
  constexpr u64 PIECE = 1 << 20;
  auto* view = view_at(id);
  u64 size = view ? std::min<u64>(view->byteLength(), LEN(to)) : 0, from = size ? (u64)view->vector() : 0;
  for (u64 at = from, end; at < from + size; at = end) {
    end = std::min(from + size, (at + PIECE) & -PIECE), memcpy(BYTES_OF(to) + (at - from), (P)at, end - at);
    if (end - at == PIECE) SetForScope(errno, errno), madvise((P)at, PIECE, MADV_DONTNEED);
  }
}
static void host_view_copy(u64 id, P to) {
  if (auto* view = view_at(id); view && view->byteLength()) memmove(BYTES_OF(to), view->vector(), std::min<u64>(view->byteLength(), LEN(to)));
}
// As "bytes_move", from all of a view.
static i64 host_view_write(P target, u64 at, u64 id) {
  auto* view = view_at(id);
  u64 count = view && at < LEN(target) ? std::min<u64>(view->byteLength(), LEN(target) - at) : 0;
  if (count) memmove(BYTES_OF(target) + at, view->vector(), count);
  return count;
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
