// clang-format off
// Dynamic objects, whose keys and prototype are only known at run time. src/dynamic.ts of packages/bun-static has the same layouts.
//
// What may throw sets the flag and returns undefined.

enum { HIDDEN_TAG = 10, CELL_TAG, OBJECT_TAG = 16, HOST_TAG, FUNCTION_TAG, HOST_FUNCTION_TAG, ARRAY_TAG, ARGUMENTS_TAG,
  I8_TAG, U8_TAG, CLAMPED_TAG, I16_TAG, U16_TAG, I32_TAG, U32_TAG, F32_TAG, F64_TAG, BUFFER_TAG, BYTES_TAG, SYMBOL_TAG, BIGINT_TAG, ZERO_TAG };
// A flag of a property: the `prototype` of a function, or the `name` of one of parts.h, which is made when it is first needed.
enum { LAZY = 32 };
// Flags of a shape. READ_ONLY and PERMANENT there are the attributes of all elements, and CLOSED forbids new keys.
enum {
  FIXED_LENGTH = 1,
  // Of an array whose storage does not say everything about it. Either ODD or SPILLED is the reason.
  IRREGULAR = 8,
  // It has no keys, and is followed by the Body that the objects of a struct share. What does not ask "body_of" takes them for exotic.
  DECOY = 1024,
  // A proxy or a handle. Only its internal slots are here.
  EXOTIC = 32 | DECOY,
  // The prelude has to see each change.
  BUILTIN = 64,
  // It belongs to one object and changes in place. The others never change and are never freed.
  UNIQUE = 128,
  // Unique, and caches may depend on it.
  WATCHED = 256,
  // Of a packed object, or of the prototype of a final class. See declared.h.
  DECLARED = 512,
  // It has elements with attributes, which are properties, or may inherit some, or has a protocol of its own.
  ODD = 1 << 12,
  // Its length is a property, which is hidden unless it is an `arguments` object. So are the elements past its storage.
  SPILLED = 1 << 13,
  // Unique. Regular arrays count on its having no elements, and on those of its members that the realm's `guards` name.
  GUARDED = 1 << 14,
  // Unique. The instances of a struct inherit from it.
  ABOVE_STRUCT = 1 << 15,
};
// In the summary of a shape. A slot is an internal one, and no private name.
enum { WITH_SYMBOL = 16, WITH_SLOT = 64 };
typedef struct Property { Key key; u32 flags; } Property;
// `expected` is the room that objects with this one as their prototype start with.
// A shape that is not unique has no index, and keeps its latest successor there. Its `credit` has IS_IN_TABLE, IS_PRIVATE and IS_AFTER_GAP.
// Its `name` is the same in every run and every build. See src/parts/shapes.ts.
// A unique shape has none, unless it is or was DECLARED. It keeps ASCENDING or NOT_ASCENDING there once that is known.
// `declared` is its struct, or for a prototype that of the instances. Not every object may have a shape with one. See structs.h.
// Without `has_heap_keys`, no key is a string of the heap. That bit is low enough for its word not to look like an address.
// A unique shape keeps two answers once they are known: that all of its properties are listed names without attributes, and that it is of no error, date, pattern or wrapper.
// If it `ascends`, it is unique, and its keys are integers in ascending order. If those are very many, a few others may follow.
// If it `shares_list`, it is unique, and others have the same `properties` and `index`. See "share_list". It fills its word, so that no padding makes that look like an address.
static_assert(1 << 30 <= HEAP);
typedef struct Shape { u32 flags, count, capacity : 29, has_heap_keys : 1, ascends : 1, has_plain_names : 1; R properties, index, parent; u32 uses; u8 expected : 7, has_plain_tag : 1, credit; u16 declared : 12, shares_list : 4; u32 name; } Shape;
enum { OF_LITERAL = 1, FIRST_STRUCT };
// Whether all that follows an index among the keys is greater indices.
enum { ASCENDING = 1, NOT_ASCENDING };
// Behind the header, or behind the four words of an array. Hardly any length is as large as a shape, so a cache can test any reference. But see "may_be_length" and "note_long_view".
// `room` is capacity << 1, plus 1 if the slots are an allocation. A new function has no room, and the slots of its FunctionKind.
typedef struct Body { R shape, proto; Slots slots; u32 room; } Body;
// What the functions of parts have in common with many others.
// Only theirs has a "direction", which src/direction.ts explains.
struct FunctionKind { R shape, proto; u32 slots, entry, constructs; i32 direction; };
// INFO of src/open/image.ts has the offsets. One of a part only has "from" if the build keeps the source or has doubts.
struct FunctionInfo {
  u32 direct, captures, to;
  u32 of_kind;
  ALWAYS_INLINE const FunctionKind* kind(void) const { return (FunctionKind*)R_P(of_kind); }
  ALWAYS_INLINE u32 from(void) const { return UNTYPED(u32, (u64)this - 4); }
};
enum { ON_GET, ON_SET, ON_HAS, ON_DELETE, ON_KEY, ON_REFUSE, ON_INSTANCEOF, ON_DEFAULT_PROTOTYPE, HOOKS };
typedef struct Realm {
  u32 throwing, thrown, private_names, empty_shape, undefined, object, array, string, number, boolean, symbol, bigint, has_instance;
  Key length_key, prototype_key, constructor_key, has_instance_key, get_trap_key;
  Key iterator_key, far_key, bound_key, stack_key;
  // For chained_tables.h.
  Key keys_key, oldest_key, values_key;
  u32 entry_steps_shape;
  u32 guards;
  u32 hooks[HOOKS];
} Realm;
#define REALM ((const Realm*)R_P(program.realm))
#define THROWING (*R_P(REALM->throwing))
#define SHAPE(b) ((Shape*)R_P(loaded((b)->shape)))
#define PROPERTIES(s) ((Property*)R_P(loaded<offsetof(Shape, properties)>((s)->properties)))
#define SLOT(b, n) STORED(R_P((b)->slots) + 8ul * (n))
#define ELEMENT(a, n) STORED(DATA(a) + 8ul * (n))
#define INFO(f) ((const FunctionInfo*)R_P(UNTYPED(u32, (f) + 20)))
#define CAPTURE(f, n) STORED((f) + 24 + 8ul * (n))
constexpr u32 MAX_SHARED_KEYS = 240, MAX_SHAPES = 1 << 16, MAX_EXPECTED = 48;
// A shared shape has no index, so an object with more keys of the heap is better off with a shape of its own.
constexpr u32 MAX_LATE_KEYS = 128;

INLINE B has_tag(V v, u32 first, u32 last) { return V_is_ref(v) && TAG(V_P(v)) - first <= last - first; }
INLINE B is_object(V v) { return has_tag(v, OBJECT_TAG, BYTES_TAG); }
INLINE B is_function(V v) { return has_tag(v, FUNCTION_TAG, HOST_FUNCTION_TAG); }
INLINE B is_list(P o) { return TAG(o) - ARRAY_TAG < 2u; }
// Of an object. A string has another use for that bit.
INLINE B is_bodiless(P o) { return UNLIKELY(HEADER(o) & IS_BODILESS); }
INLINE Body* body_of(P o) { return (Body*)(is_bodiless(o) ? R_P(loaded<4>(*(R*)(o + 4))) + sizeof(Shape) : o + (TAG(o) < ARRAY_TAG ? 4 : 16)); }
INLINE Shape* shape_of(P o) { return SHAPE(body_of(o)); }
INLINE u32 struct_bits(P o) { return HEADER(o) & (STRUCT_BIAS + MAX_DECLARED - 1) << STRUCT_SHIFT; }
INLINE B is_packed(P o) { return UNLIKELY(HEADER(o) & PACKED_BITS) && TAG(o) == OBJECT_TAG; }
// These refuse any change to the Body, also in a build where they have their own.
INLINE B is_packed_literal(P o) { return is_packed(o) && body_of(o)->proto == REALM->object; }
INLINE B is_declared(P o) { return UNLIKELY(shape_of(o)->flags & DECLARED); }
// The Body of a guessed struct never changes. See packing.h.
INLINE B is_guessed(P);
OUTLINE void unpack(P);
INLINE Body* own_body(P o) { return is_guessed(o) ? unpack(o) : void(), body_of(o); }
// Of a program that records.
static struct Facts* fact_rows;
RARE void note_change(const Shape*), note_written(const Body*);
struct Field;
INLINE const Field* field_of(P, Key);
static V list_field(P, const Field*);
static B put_declared(P, Key, V value, u32 flags), is_unchangeable(P, Key);
INLINE u32 list_flags(P a) { return SHAPE((Body*)(a + 16))->flags | state.list_flags; }
INLINE B is_hidden(Key key) { return !(key & 1) && TAG(R_P(key)) == HIDDEN_TAG; }
// Unlike an internal slot, it is not inherited.
enum { PRIVATE_FIELD = 1, PRIVATE_BRAND };
INLINE B is_private(Key key) { return is_hidden(key) && LEN(R_P(key)); }
INLINE B is_last_index(Key key) { return !(key & 1) && TAG(R_P(key)) == STRING_TAG && LEN(R_P(key)) == 9 && !memcmp(DATA(R_P(key)), "lastIndex", 9); }
// A pattern has a `lastIndex` although its shape does not. That begins with the slot `$$pattern`, whose `name_of_key` this is.
constexpr u32 NAME_OF_PATTERN_SLOT = 0x5f9961a;
INLINE B may_have_unseen(const Shape* s, Key key) {
  Key first = UNLIKELY(key && is_last_index(key)) && s->count ? PROPERTIES(s)->key : Key(0);
  return first && is_hidden(first) && EXTRA(R_P(first)) >> 3 == NAME_OF_PATTERN_SLOT;
}
// The slot that makes an object a date or the like is not inherited either. See BRAND_SLOTS of open/image.ts.
INLINE B is_brand(Key key) { return is_hidden(key) && ((Sequence*)R_P(key))->data_word; }
INLINE P next_holder(P o, Key key) { return is_private(key) || is_brand(key) ? 0 : R_P(body_of(o)->proto); }
INLINE P as_private_name(P symbol) { return HEADER(symbol) = IMMORTAL | HIDDEN_TAG, LEN(symbol) = PRIVATE_FIELD, symbol; }
// A private name that no code has. See "shape_with_gap".
INLINE Key gap_key(void) { return REALM->private_names; }
// Only a key of the image can be cached, so that has room for the first ones.
static P symbol_hide(P symbol) {
  static u32 count;
  return as_private_name(count < 255 ? R_P(REALM->private_names) + 8 * ++count : symbol);
}
INLINE B is_atom(Key key) { return !(key & 1) && key.word < HEAP; }
INLINE void replace_at(P at, V value) { STORED(at) = value; }
INLINE V key_value(Key key) { return key & 1 ? P_V(str_integer((i32)key.word >> 1)) : +key; }

// Calls

// Each slow path leads here, so none of them has to be known to keep nothing.
INLINE V enter(P f, V self, u64 count, const V* args, V target) { return release_region(), generated<V>(INFO(f)->kind()->entry, f, self, count, args, target); }
template<typename... Values> INLINE V hook(u32 which, Values... values) {
  V args[] = { (V)values... };
  return enter(R_P(REALM->hooks[which]), 0, sizeof...(values), args, 0);
}
enum { REFUSED_STORE, REFUSED_NEW, REFUSED_ROOM };
RARE V refuse(u32 what, V subject, V key) { return hook(ON_REFUSE, i64_V(what), subject, key); }
static B dyn_is_constructor(V f) { return is_function(f) && INFO(V_P(f))->kind()->constructs; }
static V dyn_construct(V f, u64 count, const V* args, V target) {
  return dyn_is_constructor(f) ? enter(V_P(f), 0, count, args, target) : refuse(REFUSED_NEW, f, 0);
}
static B refuses_arguments(u64 count);
// Long lists take no room on the stack, so a recursion that passes them on would fill the heap first. One of tail calls may end before that.
// "in_use" counts the arguments of the running calls.
static B do_lists_fill_heap(u64 in_use) {
  static u32 earlier_pages;
  // The next overflow must not get more room for the garbage of this one.
  static B has_filled;
  u64 pages = state.used_pages - enclosed_pages;
  if (in_use <= 8 * MAX_ARGUMENTS) return earlier_pages = pages, false;
  if (has_filled || pages > std::max(earlier_pages + (1ul << 30) / PAGE, (2ul << 30) / PAGE)) return has_filled = true;
  // The top never falls, so it only says when to look.
  u64 spare = std::min((last_page_limit() - FIRST_PAGE) / 4, (1ul << 30) / PAGE);
  return has_filled = page_top + spare > last_page_limit() && (room_in_heap() < (i64)(spare * PAGE) || cannot_get_pages_for(spare * PAGE / 16));
}
// Closed code does not say when a call ends, so this counts those that are ever deeper.
static B lists_fill_heap(i64 count) {
  static u64 first_depth, last_depth, in_use;
  u64 depth = state.stack_top - (u64)currentStackPointer();
  if (!first_depth || depth <= first_depth) first_depth = depth, last_depth = in_use = 0;
  if (depth <= last_depth) return false;
  B fills = (last_depth = depth, do_lists_fill_heap(in_use += count));
  return first_depth *= !fills, fills;
}
struct ManyArguments {
  static inline u64 in_use;
  u64 count;
  ManyArguments(u64 count) : count(count) { in_use += count; }
  ~ManyArguments() { in_use -= count; }
  B are_too_many() { return count > MAX_ARGUMENTS || do_lists_fill_heap(in_use); }
};
// This has to be a tail call. The engine's turns come this way, and cells do not move below a native frame: see is_between_jobs. part_enter keeps the list.
INLINE V apply_list(V f, V self, P list, V target) {
  return target ? dyn_construct(f, LEN(list), (V*)DATA(list), target) : enter(V_P(f), self, LEN(list), (V*)DATA(list), 0);
}
OUTLINE V apply_many(V f, V self, P list, V target) {
  ManyArguments many(LEN(list));
  return refuses_arguments(many.are_too_many() ? MAX_ARGUMENTS + 1 : LEN(list)) ? 0 : apply_list(f, self, list, target);
}
// Nothing else may see `list`, and it has no holes.
static V dyn_apply(V f, V self, P list, V target) { return UNLIKELY(LEN(list) >= 1024) ? apply_many(f, self, list, target) : apply_list(f, self, list, target); }
static P str_of(StringView);
static P lazy_name(P f, V slot), lazy_prototype(P f, V slot);
// Takes a piece of the source, and leaves out UNWRITTEN of src/origins.ts.
OUTLINE P as_written(P text) {
  if (!memchr(CHARS(text), 0x1a, LEN(text) << IS_WIDE(text))) return text;
  P out = EMPTY;
  u32 from = 0;
  auto add = [&](u32 to) { P part = str_slice(text, from, to); out = str_append(out, part), from = to + 1; };
  for (u32 at = 0; at < LEN(text); at++) if (UNLIKELY(str_code(text, at) == 0x1a)) add(at);
  return from ? (add(LEN(text)), out) : text;
}
static P evaluated_source(P f);
// Of a coroutine of evaluator.h, while that is suspended.
static B is_evaluated_frame(V f);
static P dyn_source(P f) { return evaluated_source(f) ?: as_written(program.source_length ? str_of(source_view(INFO(f)->from(), INFO(f)->to)) : EMPTY); }
// 0 for a function that is not in the source.
static i64 dyn_source_end(P f) { return INFO(f)->to; }

// Caches. One holds for a shape and a prototype, which it keeps alive so that the address is not reused.

// A read finds its value at (slots & mask) + offset. For a store, `mask` is the next shape, or 0 if the key exists.
typedef struct Answer { R shape, proto; u32 mask, offset; Key key; } Answer;
// Of one place in the code. `next` is 0 while it is on no list, and 1 at the end of one.
typedef struct Site { Answer answer; u32 next; } Site;
// Behind the sites are two tables, in rows of four. "where" is an offset in the slots, or else the address of the value, or for a store the next shape.
// The key of an accessor or a definition has UNUSUAL added.
typedef struct Memo { R shape, proto; Key key; u32 where; } Memo;
constexpr u32 NO_SHAPE = ~0u, BUCKETS = 2048, UNUSUAL = 2;
// src/open/caches.ts and emit.ts have these offsets, the hash of "first_memo" and MEMOS.
static_assert(offsetof(Answer, mask) == 8 && offsetof(Answer, offset) == 12 && offsetof(Answer, key) == 16 && offsetof(Site, next) == 20 && sizeof(Site) == 24);
static_assert(offsetof(Memo, key) == 8 && offsetof(Memo, where) == 12 && sizeof(Memo) == 16 && UNUSUAL == 2 && offsetof(FunctionKind, constructs) == 16);
static_assert(offsetof(Shape, count) == 4 && offsetof(Shape, uses) == 24 && offsetof(Shape, credit) == 29 && offsetof(Body, slots) == 8 && offsetof(Body, room) == 12);
enum Access { READS, STORES };
alignas(64) static Memo memos[MEMOS + MEMOS / 4];
// In bytes. A small program uses a part of the memos.
static u32 memo_masks[] = { READS_MASK, STORES_MASK };
// For the keys of one hash, the sites and a list of the rows that depend on a watched shape.
static struct { u32 sites, rows; } buckets[BUCKETS];
struct Dependent { u16 row, next; };
LARGE_TABLE(Dependent, dependents, 1 << 16);
static u32 dependent_count, free_dependent;
static VectorOf<R> retired_shapes;

#define BUCKET(key) buckets[key_hash(key) % BUCKETS]

template<typename Cache> INLINE void set_answer(Cache* to, Cache from) {
  if (UNLIKELY(to->proto != from.proto) && from.proto.word >= HEAP) std::is_same_v<Cache, Memo> ? note_prototype(from.proto) : note_store(&to->proto);
  *to = from;
}
// The entries of rosters that have a watched shape, and the buckets of their keys. See rosters.h.
constexpr u32 NO_ENTRY = -1, REFUSED_ENTRY = -2;
static Vector watched_entries;
static std::bitset<BUCKETS> buckets_of_entries;
RARE void forget_entries(void) {
  while (watched_entries.length) UNTYPED(R, R_P(watched_entries.items[--watched_entries.length])) = REFUSED_ENTRY;
  buckets_of_entries.reset();
}
// Those that may let code replace a property of a unique shape by itself.
static std::bitset<BUCKETS> buckets_of_stores;
// Whether an object with that prototype is an instance of a function: the lowest bit of the first is set, and that of the second is the answer.
struct Descent { R proto; u32 function; };
static std::array<Descent, 2> descents[128];
static B has_descents;
OUTLINE void forget_descents(void) {
  if (std::exchange(has_descents, false)) std::ranges::fill(descents, std::array<Descent, 2> {});
}
static void clear_bucket(u32 n) {
  if (UNLIKELY(buckets_of_entries[n])) forget_entries();
  for (u32 at = std::exchange(buckets[n].rows, 0); at; at = std::exchange(dependents[at].next, std::exchange(free_dependent, at)))
    for (Memo& m : std::span(memos + 4 * dependents[at].row, 4))
      if (key_hash(m.key & ~UNUSUAL) % BUCKETS == n) set_answer(&m, {});
  for (u32 at = std::exchange(buckets[n].sites, 0); at > 1;) {
    Site* site = (Site*)R_P(at);
    set_answer(&site->answer, Answer { NO_SHAPE, 0, 0, 0, site->answer.key });
    at = std::exchange(site->next, 0);
  }
}
// The `uses` of a watched shape that is known to have no listed key, or whose listed keys for_in.h may have.
constexpr u32 NONE_LISTED = ~0u, SOME_LISTED = ~1u;
// How often such a shape has changed.
static u64 listing_changes;
INLINE void forget_listing(Shape* s) { listing_changes += std::exchange(s->uses, 0) >= SOME_LISTED; }
// Names that process.env lacks. Programs ask for hundreds, each of which would take a line of the cache among the memos.
static R environment;
alignas(64) static Key unset_variables[1024];
INLINE Key& unset_variable(Key key) { return unset_variables[key * 0x9e3779b1 >> 22]; }
INLINE void forget_key(Shape* s, Key key) {
  if (s->flags & WATCHED) forget_listing(s);
  if (s->flags & WATCHED && is_atom(key)) unset_variable(key) = 0, clear_bucket(key_hash(key) % BUCKETS);
  if (s->flags & WATCHED && key == REALM->has_instance_key) forget_descents();
}
static void forget_keys(Shape* s) {
  for (u32 n = 0; s->flags & WATCHED && n < s->count; n++) forget_key(s, PROPERTIES(s)[n].key);
}
// A memo that adds a lasting key holds until Object.prototype gets any key of the heap. From then on there are none.
static B has_ended_additions;
RARE void end_additions(void) {
  if (std::exchange(has_ended_additions, true)) return;
  for (Memo& m : std::span(memos + MEMOS, memo_masks[STORES] / 16 + 1)) if (m.key.word >= HEAP) m = {};
}
RARE void forget_everything(void) {
  listing_changes++;
  if (environment) std::ranges::fill(unset_variables, 0);
  if (watched_entries.length) forget_entries();
  forget_descents();
  for (u32 n = 0; n < BUCKETS; n++) if (buckets[n].sites | buckets[n].rows) clear_bucket(n);
  while (retired_shapes.length) dealloc(R_P(retired_shapes.items[--retired_shapes.length]));
}
// Whatever watches an object has to call this, or the shapes of those that have died would add up.
INLINE void limit_retired_shapes(void) {
  if (UNLIKELY(retired_shapes.length > 4096)) forget_everything();
}
// A member of a built-in, or a hole. "holder" is the cell of that built-in. A change to any built-in empties them all.
typedef struct BuiltinCell { u32 value[2]; R holder; Key key; R next; u32 reader; } BuiltinCell;
static R builtin_cells, environment_handler;
// See replaced.h. The original is the member of that name of another object.
struct Replaced { P holder, original; u32 use; };
static R replaced_members;
static Replaced find_replaced(P start, Key);
static V get_replaced(P start, Key, V receiver, Site*);
static void fill_replaced_cell(BuiltinCell*, P holder);
static B dyn_is_for_library(void);
// Whether the library has come upon an element that the program has given to Array.prototype or Object.prototype.
INLINE B is_unseen_element(P start, Key key, P holder) {
  return UNLIKELY(key & 1) && holder && holder != start && is_list(start) && shape_of(holder)->flags & BUILTIN && dyn_is_for_library();
}
INLINE B is_replaced(P start, Key key) { return UNLIKELY(replaced_members) && find_replaced(start, key).holder; }
// The layout of a new promise, while that is known to inherit the original "then" and "constructor". See "are_promises_plain".
constexpr u64 NO_LAYOUT = ~0ul;
static u64 plain_promises = NO_LAYOUT;
INLINE void forget_builtins(Body* b) {
  if (UNLIKELY(SHAPE(b)->flags & BUILTIN)) plain_promises = NO_LAYOUT;
  for (; UNLIKELY(SHAPE(b)->flags & BUILTIN) && builtin_cells; builtin_cells = ((BuiltinCell*)R_P(builtin_cells))->next) UNTYPED(V, R_P(builtin_cells)) = HOLE;
}
// The shape and the prototype. They are stored together too, or this load would wait for the store to reach the cache.
#define LAYOUT(b) UNTYPED(u64, b)
INLINE u64 layout_of(R shape, R proto) { return shape.word | (u64)proto.word << 32; }
INLINE void set_shape(Body* b, R shape) { *(volatile u64*)b = layout_of(shape, b->proto); }
INLINE B applies(const Answer* a, const Body* b) { return LAYOUT(a) == LAYOUT(b); }
// Shared shapes lie side by side. The golden ratio would send them to few places, since its product with their size is close to a simple fraction.
// These two were searched for, to spread runs of shapes with any small step. The second is also in caches.ts.
constexpr u32 SHAPE_FACTOR = 0x846518b7;
constexpr u64 LAYOUT_FACTOR = 0xc3f7c84b7f4a7c15;
consteval B spreads_shapes(u64 factor, u32 shift, u32 places) {
  B is_taken[MEMOS] {};
  for (u64 n = 0; n < places / 3; n++) if (std::exchange(is_taken[(n * sizeof(Shape) * factor >> shift) % places], true)) return false;
  return true;
}
static_assert(spreads_shapes(SHAPE_FACTOR, 28, 16) && spreads_shapes(SHAPE_FACTOR, 27, 32) && spreads_shapes(SHAPE_FACTOR, 24, 256) && spreads_shapes(SHAPE_FACTOR, 22, 1024));
static_assert(spreads_shapes(LAYOUT_FACTOR, 49, STORES_MASK / 16 + 1) && spreads_shapes(LAYOUT_FACTOR, 49, READS_MASK / 16 + 1) && spreads_shapes(LAYOUT_FACTOR, 49, MEMOS));
// Keys that are used together are mostly close in the image, and so are their memos.
INLINE Memo* first_memo(Access access, u64 layout, Key key) { return (Memo*)((P)(memos + access * MEMOS) + (((layout * LAYOUT_FACTOR >> 45) + key.word) & memo_masks[access])); }
INLINE B is_for(const Memo* m, u64 layout, Key key) { return LAYOUT(m) == layout && m->key == key; }
INLINE Memo* beside(Memo* m, u64 n) { return (Memo*)((u64)m ^ 16 * n); }
// Of either kind, or null.
INLINE Memo* find_memo(Access access, const Body* b, Key key) {
  Memo* first = first_memo(access, LAYOUT(b), key);
  if (LIKELY(LAYOUT(first) == LAYOUT(b) && (first->key & ~UNUSUAL) == key)) return first;
#pragma nounroll
  for (u64 n = 1; n < 4; n++)
    if (Memo* m = beside(first, n); LAYOUT(m) == LAYOUT(b) && (m->key & ~UNUSUAL) == key) return std::swap(*m, *first), first;
  return 0;
}
INLINE B is_own(const Memo* m) { return m->where < IMAGE; }
INLINE V value_by(const Memo* m, const Body* b) {
  Address own = b->slots + m->where;
  // Or it would become a branch, which all reads share.
  asm("" : "+r"(own));
  return UNTYPED(V, R_P(__builtin_unpredictable(is_own(m)) ? own : m->where));
}
// Or a hole.
INLINE V recall(const Body* b, Key key) {
  Memo* m = find_memo(READS, b, key);
  return LIKELY(m && m->key == key) ? value_by(m, b) : HOLE;
}
// The memos that are then in the wrong row stay true, and are cleared like any other.
INLINE void use_all_memos(void) { memo_masks[READS] = 16 * (MEMOS - 1), memo_masks[STORES] = 16 * (MEMOS / 4 - 1); }
// A program that is large enough for the memory not to matter uses them all once so many have been pushed out.
constexpr u32 EVICTIONS_UNTIL_ALL_MEMOS = 1 << 15, MIN_CODE_FOR_ALL_MEMOS = 4 << 20;
// What the first memo of a row holds moves aside.
INLINE void make_way(Memo* m) {
  static u32 turn;
  Memo* spare = m;
  for (u64 n = 1; n < 4 && spare->shape; n++) spare = beside(m, n);
  if (UNLIKELY(turn / EVICTIONS_UNTIL_ALL_MEMOS % 2) && HAS_PARTS && (program.code_size >= MIN_CODE_FOR_ALL_MEMOS || STRESSING) && !is_prebuilding) use_all_memos();
  std::swap(*m, *(spare->shape ? beside(m, 1 + turn++ % 3) : spare));
}
// What no change can make untrue, and no memo has.
INLINE void remember_for_good(Access access, const Body* b, Key key, u32 where, B is_unusual) {
  Memo* m = first_memo(access, LAYOUT(b), key);
  make_way(m), set_answer(m, Memo { b->shape, b->proto, key.word + UNUSUAL * is_unusual, where });
}
// The length of a long view and the low half of its pointer may spell a layout. No site answers for such a one, so code need not test the tag.
// This filter goes by the sum of the two, which is the same for all that is left of a buffer.
constexpr u32 SPELLED_LAYOUTS = 65521;
NO_ROOT std::bitset<SPELLED_LAYOUTS>* spelled_layouts;
INLINE auto is_spelled_layout(u32 shape, u32 proto) { return (*spelled_layouts)[(shape + proto) % SPELLED_LAYOUTS]; }
// A unique shape is below SHAPES, so a long string or view may have its word for a length. No cache takes such a one once that can happen.
INLINE B may_be_length(R shape) { return UNLIKELY(shape.word < reached_length); }
// Most caches compare the prototype too. The data of a rope is null, and that of another string can only look like a cell of the upper heap.
INLINE B may_be_spelled(const Body* b) {
  return may_be_length(b->shape) && (!b->proto || b->proto.word & 2 || (spelled_layouts && is_spelled_layout(b->shape.word, b->proto.word)));
}
static void remember(Access access, const Body* b, Key key, u32 where, B is_unusual) {
  if (may_be_spelled(b)) return;
  B depends = SHAPE(b)->flags & UNIQUE || (where >= IMAGE && !(access == STORES && is_unusual));
  if (UNLIKELY(depends && !free_dependent && dependent_count + 1 == std::size(dependents))) forget_everything();
  Memo* m = first_memo(access, LAYOUT(b), key);
  if (!find_memo(access, b, key)) make_way(m);
  set_answer(m, Memo { b->shape, b->proto, key.word + UNUSUAL * is_unusual, where });
  if (!depends) return;
  if (access == STORES && where < IMAGE) buckets_of_stores[key_hash(key) % BUCKETS] = true;
  u32 at = free_dependent ? std::exchange(free_dependent, dependents[free_dependent].next) : ++dependent_count;
  dependents[at] = { (m - memos) / 4, std::exchange(BUCKET(key).rows, at) };
}
INLINE Answer store_answer(const Memo* m) {
  return { m->shape, m->proto, is_own(m) ? 0 : m->where, is_own(m) ? m->where : 8 * ((Shape*)R_P(address_for(m->where)))->count - 8, m->key & ~UNUSUAL };
}
RARE void note_long_view(u32 length, P bytes) {
  if (!program.realm) return;
  spelled_layouts = spelled_layouts ?: new std::bitset<SPELLED_LAYOUTS>;
  auto is_known = is_spelled_layout(length, (u32)(u64)bytes);
  // Parts search the memos without a look at the tag. Their views are shorter than SHAPES.
  if (HAS_PARTS && (reach_length(i64_min(length, MAX_BYTES)), !is_known)) forget_everything();
  for (u32 n = 0; !is_known && n < BUCKETS; n++) if (buckets[n].sites) clear_bucket(n);
  is_known = true;
}
INLINE void answer_site_with(Site* site, Answer answer) {
  set_answer(&site->answer, answer);
  if (UNLIKELY(!site->next)) site->next = std::exchange(BUCKET(site->answer.key).sites, P_R((P)site)) ?: 1;
}
OUTLINE void refill_site(Site* site, const Memo* m) {
  if (UNLIKELY(spelled_layouts) && !HAS_PARTS && is_spelled_layout(m->shape.word, m->proto.word)) return;
  answer_site_with(site, m >= memos + MEMOS ? store_answer(m) : Answer { m->shape, m->proto, -is_own(m), m->where, m->key & ~UNUSUAL });
}
// A site that sees many shapes changes its mind only now and then.
static u8& site_misses = state.site_misses;
#define wants_answer(site) UNLIKELY(!(site)->next || !(site_misses += 1))
INLINE void fill(Site* site, const Memo* m) {
  if (wants_answer(site)) refill_site(site, m);
}

// Shapes

INLINE B is_listed_name(Property p) { return !(p.flags & UNLISTED) && is_text_key(p.key); }
INLINE u32 shape_mask(const Shape* s) { return ~0u >> (__builtin_clz(s->capacity) - 1); }
// A word of the index has a position plus one, and the rest of the key's hash above that.
INLINE void shape_index(Shape* s, u32 n) {
  Probe at { (u32*)R_P(s->index), shape_mask(s), entry_hash(PROPERTIES(s)[n].key) };
  while (*at && (!at.is_far() || PROPERTIES(s)[(*at & at.mask) - 1].key)) at.next_for(PROPERTIES(s)[n].key);
  *at = (at.hash & ~at.mask) | (n + 1);
}
// Such an object needs no index while it has no gaps or is used in order. Otherwise the result is NEEDS_INDEX.
PROCESS_VARIABLES
static u32 latest_ascending;
KEPT_VARIABLES
INLINE i64 search_ascending(const Shape* s, Key key) {
  const Property* p = PROPERTIES(s);
  u32 count = s->count;
  while (UNLIKELY(!(p[count - 1].key & 1))) if (same_key(key, p[--count].key)) return count;
  if (!(key & 1) || key < p->key || key > p[count - 1].key) return -1;
  for (u32 n : { (key.word - p->key.word) / 2, latest_ascending, latest_ascending + 1, count - 1 })
    if (n < count && p[n].key == key) return latest_ascending = n;
  return count > MOST_INDEXED_IN_ORDER ? search_in_order(p, count, key) : NEEDS_INDEX;
}
// Makes the index if there is none, and goes as far as it takes.
OUTLINE i64 search_shape_fully(Shape* s, Key key) {
  const Property* p = PROPERTIES(s);
  if (!s->index) {
    if (i64 n = s->ascends ? search_ascending(s, key) : NEEDS_INDEX; n != NEEDS_INDEX) return n;
    u64 bytes = 4 * (shape_mask(s) + 1ul);
    s->index = P_R((P)memset(alloc(bytes), 0, bytes)), note_store(&s->index);
    for (u32 n = 0; n < s->count; n++) if (p[n].key) shape_index(s, n);
  }
  for (Probe at { (u32*)R_P(s->index), shape_mask(s), entry_hash(key) }; *at; at.next_for(key))
    if (u32 n = (*at & at.mask) - 1; (*at ^ at.hash) <= at.mask && same_key(key, p[n].key)) return n;
  return -1;
}
// This only calls at its end. So "is_it" may say no when it is not sure.
INLINE i64 search_indexed(Shape* s, Key key, u32 hash, auto is_it) {
  if (LIKELY(s->index))
#pragma nounroll
    for (Probe at { (u32*)R_P(s->index), shape_mask(s), hash };;) {
      if (!*at) return -1;
      if (u32 n = (*at & at.mask) - 1; (*at ^ hash) <= at.mask) {
        if (LIKELY(is_it(PROPERTIES(s)[n].key))) return n;
        break;
      }
      if (at.step()) break;
    }
  return search_shape_fully(s, key);
}
constexpr u32 MAX_UNINDEXED_KEYS = 8;
INLINE i64 search_by_address(const Shape* s, Key key, u32 n = 0) {
  for (; n < s->count; n++) if (PROPERTIES(s)[n].key == key) return n;
  return -1;
}
// The same in more code. It passes eight properties at a time, up to those in which any word is the key.
INLINE i64 search_in_strides(const Shape* s, Key key) {
  typedef u32 Words __attribute__((vector_size(sizeof(Chunk))));
  auto hits = [=](u32 n) __attribute__((always_inline)) { return (Chunk)((Words)CHUNK((P)(PROPERTIES(s) + n)) == key.word); };
  u32 n = 0;
  while (n + 8 <= s->count && !hits_of(hits(n) | hits(n + 2) | hits(n + 4) | hits(n + 6))) n += 8;
  return search_by_address(s, key, n);
}
INLINE i64 search_by_text(Shape*, Key), note_position(Key, u32);
INLINE void note_atom(V name, Key);
OUTLINE i64 shape_search(Shape* s, Key key) {
  if (key_on_heap(key)) return s->has_heap_keys ? search_by_text(s, key) : -1;
  if (s->count <= MAX_UNINDEXED_KEYS) return search_by_address(s, key);
  if (!(s->flags & UNIQUE)) return search_in_strides(s, key);
  return search_indexed(s, key, long_key_hash(key), [=](Key other) { return other == key; });
}
INLINE i64 shape_find(Shape* s, Key key) { return s->flags & UNIQUE || s->has_heap_keys ? shape_search(s, key) : search_by_address(s, key); }
// For a key that is about to be added. One that leads to a successor is new.
INLINE i64 find_unless_next(Shape* s, Key key) { return !(s->flags & UNIQUE) && s->index && PROPERTIES((Shape*)R_P(s->index))[s->count].key == key ? -1 : shape_find(s, key); }
INLINE void dealloc_unless_image(Address p) {
  if (p >= HEAP) dealloc(R_P(p));
}
// For storage that the image or a cache may point at. The collector does not know how much of it is in use.
OUTLINE P alloc_blank(u64 size, StorageKind kind = OF_WORDS) {
  if (LIKELY(size < 16 << 20) || FENCING) return (P)memset(alloc(size, kind), 0, FENCING ? size : usable_size(size));
  // Fresh pages take no memory until they are written to.
  P pages = alloc_long_storage(size, kind, true);
  return advise_size((u64)pages, size, MADV_HUGEPAGE), pages;
}
static R copy_properties(const Shape* s, u64 capacity) {
  return P_R((P)memcpy(alloc_blank(8 * capacity), PROPERTIES(s), 8ul * s->count));
}
// As in src/open/image.ts.
INLINE u32 name_of_key(Key key) { return key & 1 || !key ? key.word : key.word < HEAP && TAG(R_P(key)) != SYMBOL_TAG ? EXTRA(R_P(key)) >> 3 : 0; }
INLINE u32 name_after(u32 name, Key key, u32 flags) { return name = (name + name_of_key(key) + (flags << 16)) * 0x9e3779b1 + 1, name ^ name >> 15; }
// Where any object of a shared shape has the key, or ABSENT. It is -1 if it takes more than a load or a store.
static i64 plain_position(Shape* s, Key key, B writes, u32 guess = 0) {
  if (s->flags & (writes ? ~0u : EXOTIC | UNIQUE)) return -1;
  i64 n = guess < s->count && PROPERTIES(s)[guess].key == key ? guess : shape_find(s, key);
  if (n < 0 && writes && may_have_unseen(s, key)) return -1;
  return n < 0 ? ABSENT : PROPERTIES(s)[n].flags & (writes ? ~0u : +ACCESSOR | LAZY) ? -1 : n;
}
static B lives_up_to(Shape*, R claims), may_have_shape(const Body*, const Shape*);
static u32 expected_after(const Shape* above, u32 outgrown);
static Shape* settle_shape(Shape);
static void changes_above_struct(Body*, Key);
// A mask, then a hash table of the places where generated code expects shapes. An empty one has claims in place of properties.
static const u32* shape_places;
static u32 new_shape_bytes;
static Shape* place_for(Shape* s) {
  // Most shapes have none. A Bloom filter in front of the mask is small enough to stay in the cache.
  u32 word = shape_places ? *(shape_places - 1 - (s->name & *shape_places >> 4)) : 0;
  B may_have = word >> (s->name >> 27) & word >> (s->name >> 22 & 31) & 1;
  for (u32 at = s->name; Shape* place = may_have ? (Shape*)R_P(shape_places[1 + (at & *shape_places)]) : 0; at++) {
    if (place->name == s->name && place->parent == NO_SHAPE && lives_up_to(s, place->properties)) return place;
  }
  // Neighbors do not collide in a column. The collector does not look at them, since all that they lead to is permanent.
  u64 at = end_of_mapped_shapes() + std::exchange(new_shape_bytes, new_shape_bytes + sizeof(Shape)), end = at + sizeof(Shape);
  if (end > LOWER_END) die("out of memory: too many shapes");
  if (UNLIKELY(end + SEGMENT > state.shapes_end) && !provide_shapes(end)) die("out of memory");
  if (int error = errno; UNLIKELY(end % HUGE_PAGE <= sizeof(Shape)) && madvise((P)(end & -HUGE_PAGE), LOWER_END - (end & -HUGE_PAGE), MADV_NOHUGEPAGE)) errno = error;
  return (Shape*)at;
}
static u32 shapes_made;
// A write to a shape of the image or of the build costs a page. Such a one keeps no successor, until it has been asked for many.
enum { IS_IN_TABLE = 1, IS_PRIVATE = 2, IS_AFTER_GAP = 4 };
constexpr u32 SEARCHES_PER_PAGE = 509;
// The list of a shape with room for more keys. The first successor goes on in the same list, and the latest list can grow where it is.
static void extend_properties(Shape* s, B may_go_on, u32 more = 1) {
  static Property *next, *end;
  if (may_go_on && s->count < s->capacity && !PROPERTIES(s)[s->count].key) return;
  if (s->count && PROPERTIES(s) + s->count == next && end - next >= more) return next += more, (void)(s->capacity = s->count + more);
  s->capacity = s->count + more + (may_go_on ? s->count / 2 : 0);
  // See references.h.
  if (is_upper(P_R((P)next))) next = std::min(end, (Property*)roundUpToMultipleOf<16>(P_R((P)next)));
  // These are roots, so the very end would keep the next cell for good.
  if (end - next < s->capacity) next = (Property*)memset(alloc(4096), 0, 4096), end = next + 4096 / sizeof(Property) - 1, make_permanent((P)next);
  s->properties = P_R((P)memcpy(std::exchange(next, next + s->capacity), PROPERTIES(s), 8ul * s->count));
}
static class {
  struct Transition { R from; Key key; u32 flags; R to; };
  // Those of the build stay in a table of their own, whose pages no run writes to.
  struct Table {
    Transition* items;
    u32 size, count;
    Transition* find(R from, Key key, u32 flags) {
      for (u32 at = key_hash(from.word + key * 67 + flags);; at++)
        if (Transition* t = &items[at & (size - 1)]; !t->to || (t->from == from && t->key == key && t->flags == flags)) return t;
    }
  } table, built;
public:
  Shape* find(Shape* from, Key key, u32 flags) {
    for (Table* in : { &table, &built }) if (R to = in->size ? in->find(P_R((P)from), key, flags)->to : R(0)) return (Shape*)R_P(to);
    return 0;
  }
  void add(Shape* from, Key key, u32 flags, Shape* to) {
    if (!is_prebuilding && table.items && is_from_build(table.items)) built = std::exchange(table, {});
    if (3 * table.count >= 2 * table.size) {
      u32 size = i64_max(2 * table.size ?: built.size / 2, 256);
      void* items = is_prebuilding ? calloc(size, sizeof(Transition)) : mmap(0, size * sizeof(Transition), PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_POPULATE, -1, 0);
      if (items == MAP_FAILED) die("out of memory");
      Table old = std::exchange(table, { (Transition*)items, size, table.count });
      for (Transition t : std::span(old.items, old.size)) if (t.to) *table.find(t.from, t.key, t.flags) = t;
      if (old.items && !is_prebuilding) munmap(old.items, old.size * sizeof(Transition));
    }
    *table.find(P_R((P)from), key, flags) = Transition { P_R((P)from), key, flags, P_R((P)to) }, to->credit |= IS_IN_TABLE, table.count++;
  }
} transitions;
static B is_passing_symbol(Key);
INLINE B earns_shape(Shape* from, Key, u32 flags);
OUTLINE Shape* transition_by_text(Shape* from, Key, u32 flags);
static void charge_for_shape(u64 bytes);
// Steps with such a key, and all that follow them, do not count toward MAX_SHAPES.
INLINE B is_late_key(Key key) { return key_on_heap(key) || (key && key == gap_key()); }
INLINE B is_late(const Shape* shared) { return shared->has_heap_keys || shared->credit & IS_AFTER_GAP; }
// They have to be earned and are charged for. Only those with no key on the heap are free at first.
constexpr u64 FREE_BYTES_AFTER_GAPS = 2 << 20;
static u64 bytes_after_gaps;
INLINE B has_price(const Shape* from, Key key) { return from->has_heap_keys || key_on_heap(key) || (bytes_after_gaps >= FREE_BYTES_AFTER_GAPS && (is_late(from) || is_late_key(key))); }
static Shape* new_successor(Shape* from, Key key, u32 flags, B may_go_on) {
  u32 name = name_after(from->name + (key_on_heap(key) ? entry_hash(key) : 0), key, flags);
  Shape made { key ? from->flags : flags, from->count, from->capacity, from->has_heap_keys || key_on_heap(key), false, false, from->properties, 0, key ? P_R((P)from) : 0, 0, 0, false, 0, key && from->declared >= FIRST_STRUCT ? from->declared : 0, false, name };
  if (key) extend_properties(&made, may_go_on), PROPERTIES(&made)[made.count++] = Property { key, flags };
  made.credit = key && key == gap_key() ? IS_AFTER_GAP : from->credit & IS_AFTER_GAP;
  u64 bytes = 2 * sizeof(Shape) + (made.properties == from->properties ? 0 : made.capacity * sizeof(Property));
  if (has_price(from, key)) charge_for_shape(bytes);
  else if (is_late(&made)) bytes_after_gaps += bytes;
  else shapes_made++;
  return settle_shape(made);
}
// With a key of 0, the same properties and other flags of the shape. Null once there are too many shapes.
OUTLINE Shape* find_transition(Shape* from, Key key, u32 flags) {
  // Most shapes only ever have one successor, which then needs no entry.
  static u32 searches;
  B is_private = is_prebuilding || from->credit & IS_PRIVATE;
  Shape *latest = key ? (Shape*)R_P(from->index) : 0, *s = latest || !key || !is_private ? transitions.find(from, key, flags) : 0;
  B keeps = key && (is_private || (s && ++searches % SEARCHES_PER_PAGE == 0));
  if (!s) {
    if ((shapes_made >= MAX_SHAPES && (key || !from->declared)) || is_passing_symbol(key)) return 0;
    if (key && has_price(from, key) && !earns_shape(from, key, flags)) return 0;
    s = new_successor(from, key, flags, is_private && !latest && from->parent);
    if (!keeps) transitions.add(from, key, flags, s);
  }
  if (!keeps) return s;
  if (latest && !(latest->credit & IS_IN_TABLE)) transitions.add(from, PROPERTIES(latest)[from->count].key, PROPERTIES(latest)[from->count].flags, latest);
  return from->index = P_R((P)s), from->credit |= is_private ? 0 : IS_PRIVATE, s;
}
INLINE Shape* latest_successor(const Shape* from, Key key, u32 flags) {
  Shape* next = (Shape*)R_P(from->index);
  return LIKELY(next && PROPERTIES(next)[from->count].key == key && PROPERTIES(next)[from->count].flags == flags) ? next : 0;
}
INLINE Shape* transition(Shape* from, Key key, u32 flags) {
  return latest_successor(from, key, flags) ?: key_on_heap(key) ? transition_by_text(from, key, flags) : find_transition(from, key, flags);
}
// Adds several keys, with no shapes for the steps between. The table knows that step by a hash, and by flags that no other has.
// The same keys may then have several shapes, which is not worth it for a small object.
constexpr u32 MIN_LEAP = 4, MIN_KEYS_AFTER_LEAP = 16, LEAP = 1u << 31;
static Shape* transition(Shape* from, std::span<const Property> added) {
  u32 count = from->count + added.size(), hash = 0;
  // The claims about a struct go by its parents.
  if (added.size() >= MIN_LEAP && count >= MIN_KEYS_AFTER_LEAP && count <= MAX_SHARED_KEYS && from->declared < FIRST_STRUCT && !is_late(from)) {
    for (Property p : added) hash = std::rotl(hash, 9) ^ (p.key.word + (p.flags << 26)) * 0x9e3779b1;
    Shape* s = transitions.find(from, hash, LEAP | count);
    if (s && !memcmp(PROPERTIES(s) + from->count, added.data(), added.size_bytes())) return s;
    if (!s && shapes_made < MAX_SHAPES && std::ranges::none_of(added, is_late_key, &Property::key)) {
      Shape made { .flags = from->flags, .count = from->count, .properties = from->properties, .name = ~from->name };
      extend_properties(&made, false, added.size());
      for (Property p : added) PROPERTIES(&made)[made.count++] = p, made.name = name_after(made.name, p.key, p.flags);
      return shapes_made += added.size() / MIN_LEAP, transitions.add(from, hash, LEAP | count, s = settle_shape(made)), s;
    }
  }
  for (Property p : added) from = from ? transition(from, p.key, p.flags) : 0;
  return from;
}
// The same properties, for any object.
INLINE R undeclared(Shape* s) { return P_R((P)(s->declared && !(s->flags & UNIQUE) ? find_transition(s, 0, 0) : s)); }
INLINE B goes_on_ascending(const Shape* s, u32 n, Key key) {
  const Property* p = PROPERTIES(s) + n;
  return key & 1 ? !n || (p[-1].key & 1 && key > p[-1].key) : n >= MIN_BEFORE_NAMES && key && (p - MAX_LAST_NAMES)->key & 1;
}
OUTLINE Shape* make_unique(Body* b) {
  Shape* from = SHAPE(b);
  if (from->flags & UNIQUE) return from;
  if (UNLIKELY(fact_rows)) note_change(from), note_written(b);
  b->shape = P_R(alloc(sizeof(Shape)));
  is_framed((V)b) ? vector_push(&shapes_of_owned, b->shape) : (release_region(), vector_push(unique_bodies, P_R((P)b)));
  B ascends = HAS_PARTS;
  for (u32 n = 0; ascends && n < from->count; n++) ascends = goes_on_ascending(from, n, PROPERTIES(from)[n].key);
  return &(*SHAPE(b) = Shape { from->flags | UNIQUE, from->count, from->count + 4, from->has_heap_keys, ascends, false, copy_properties(from, from->count + 4) });
}
// Whether it is likely to be of many wide objects that all get the same changes. See "Shared lists".
INLINE B is_of_rows(const Shape* s) { return UNLIKELY(s->flags & UNIQUE ? s->shares_list : s->count >= MAX_LATE_KEYS && s->has_heap_keys); }
// Before a change to a list that is shared.
RARE void own_list(Body* b) {
  R copy = copy_properties(SHAPE(b), SHAPE(b)->count + 4);
  Shape* s = SHAPE(b);
  s->properties = copy, s->capacity = s->count + 4, s->index = 0, s->shares_list = false, note_store(&s->properties);
}
OUTLINE P share_list(Body*);
OUTLINE B change_row(Body*, u32 n, Property), add_to_row(Body*, Property, V value);
INLINE void watch(Body* b) {
  if (!(SHAPE(b)->flags & WATCHED)) make_unique(b)->flags |= WATCHED;
}
static void add_shape_flags(Body* b, u32 flags) {
  Shape* next = SHAPE(b)->flags & UNIQUE ? 0 : !(flags & ~SHAPE(b)->flags) ? SHAPE(b) : transition(SHAPE(b), 0, SHAPE(b)->flags | flags);
  if (next) b->shape = P_R((P)next);
  else make_unique(b)->flags |= flags;
}
// Where new flags for one key have led. Code mostly goes on to the other keys, and each change would take a step for every key.
static struct Reconfigured { R from; u16 position, flags; R to; } reconfigured[128];
// A key may go back and forth between two sets of flags, so those get different entries.
INLINE Reconfigured* reconfigured_at(const Shape* s, u32 n) { return &reconfigured[(n + key_hash(PROPERTIES(s)[s->count - 1].key) + 37 * PROPERTIES(s)[n].flags) % std::size(reconfigured)]; }
// Gives each property the flags that `change` returns for its position and flags.
template<typename Change> static void reconfigure(Body* b, u32 from, u32 to, Change change) {
  Shape *s = SHAPE(b), *next = s->flags & UNIQUE || s->count > MAX_SHARED_KEYS ? 0 : (Shape*)R_P(REALM->empty_shape);
  Reconfigured* known = next && to == from + 1 && s->count > MAX_UNINDEXED_KEYS && !is_prebuilding ? reconfigured_at(s, from) : 0;
  if (known && known->from == b->shape && known->position == from && known->flags == change(PROPERTIES(s)[from])) return (void)(b->shape = known->to);
  // A large object that has lost a key, and goes on to change one after another, is better off with an index.
  auto has_attributes = [](Property p) { return p.flags && !is_hidden(p.key); };
  if (known && s->credit & IS_AFTER_GAP && s->count > 24 && std::ranges::any_of(std::span(PROPERTIES(s), s->count), has_attributes)) next = 0;
  if (next && s->flags) next = transition(next, 0, s->flags);
  Property changed[MAX_SHARED_KEYS];
  for (u32 n = 0; next && n < s->count; n++) changed[n] = { PROPERTIES(s)[n].key, n >= from && n < to ? change(PROPERTIES(s)[n]) : PROPERTIES(s)[n].flags };
  if (next && (next = transition(next, { changed, s->count }))) {
    if (known) *known = { b->shape, (u16)from, (u16)changed[from].flags, P_R((P)next) };
    return (void)(b->shape = P_R((P)next));
  }
  B is_row = is_of_rows(s);
  if (is_row && to == from + 1 && PROPERTIES(s)[from].key && change_row(b, from, { PROPERTIES(s)[from].key, change(PROPERTIES(s)[from]) })) return;
  forget_tally(s = make_unique(b)), s->has_plain_names = false;
  if (UNLIKELY(s->shares_list)) own_list(b);
  for (Property* p = PROPERTIES(s) + from; p < PROPERTIES(s) + to; p++)
    if (p->key) forget_key(s, p->key), p->flags = change(*p);
  if (is_row && to - from == s->count) share_list(b);
}
INLINE void set_slots(Body* b, P slots, u64 capacity) { b->slots = P_R(slots), b->room = capacity << 1 | 1, note_store(&b->slots); }
INLINE P alloc_slots(Body* b, u64 capacity) { return UNLIKELY((u64)b < STACK_BOTTOM) ? alloc_blank(8 * capacity, OF_VALUES) : alloc(8 * capacity, OF_VALUES); }
// While a heap fills much of the memory, a place that makes empty objects gives them more room if nearly all have outgrown theirs. Each collection starts that anew.
constexpr u32 MAX_FITTED_ROOM = 16;
NO_ROOT B fits_objects;
NO_ROOT struct Fitting { u16 place; u8 extra, made, outgrown; B is_on_trial; } fittings[32], *last_fitting;
// Only to be compared.
NO_ROOT Body* last_fitted;
// Whether the latest objects with that shape have got one to three more keys.
static B is_nearly_complete(const Shape* s) {
  if (s->flags & UNIQUE || !s->index) return false;
  for (u32 n = 0; s && n < 4; n++) s = (Shape*)R_P(s->index);
  return !s;
}
OUTLINE void grow_slots(Body* b) {
  if (UNLIKELY(fact_rows)) note_written(b);
  if (UNLIKELY(b == last_fitted)) last_fitting->outgrown++, last_fitting->is_on_trial = false, last_fitted = nullptr;
  Shape* s = SHAPE(b);
  u64 capacity = s->count + (s->has_heap_keys && is_nearly_complete(s) ? 3 : i64_max(s->count / 2, 3));
  P slots = alloc_slots(b, capacity);
  UNLIKELY(s->count > MAX_SMALL / 8) && b->room & 1 ? hand_over(slots, R_P(b->slots), 8ul * s->count) : copy_bytes(slots, R_P(b->slots), 8ul * s->count);
  if (b->room & 1) dealloc(R_P(b->slots));
  set_slots(b, slots, capacity);
  forget_keys(s);
  // Nothing is learned from a dictionary, whose size is up to the input.
  if (Shape* above = b->proto && b->proto != REALM->object && !(s->flags & UNIQUE) && !s->has_heap_keys ? shape_of(R_P(b->proto)) : 0; above && above->flags & UNIQUE) {
    // A few large objects are no reason to make all of them large.
    if (above->credit >= 4) above->credit -= 4;
    else above->expected = expected_after(above, s->count);
  }
}
INLINE void own_slots(Body* b) {
  if (UNLIKELY(b->room >> 1 < SHAPE(b)->count)) grow_slots(b);
}
// Also squeezes out deleted properties.
// With what a copy adds, it fits in the capacity of a shape.
constexpr u32 MAX_PROPERTIES = 480 << 20;
OUTLINE void grow_properties(Body* b) {
  Shape* s = SHAPE(b);
  if (UNLIKELY(s->shares_list)) own_list(b);
  u32 live = 0;
  for (u32 n = 0; n < s->count; n++) {
    Property p = PROPERTIES(s)[n];
    if (p.key && live < n) forget_key(s, p.key), PROPERTIES(s)[live] = p, SLOT(b, live) = SLOT(b, n);
    live += !!p.key;
  }
  if (live >= MAX_PROPERTIES) die("out of memory: too many properties");
  // Wherever a dictionary has left the shared shapes, it stays just below a power of two. Just above, its index would be twice as large.
  u32 capacity = HAS_PARTS && s->has_heap_keys && live == s->count ? std::bit_ceil(live + 5) - 4 : 2 * live + 4;
  if (live >= MANY_KEYS && !s->ascends) {
    u32 n = 0;
    while (n < live && goes_on_ascending(s, n, PROPERTIES(s)[n].key)) n++;
    s->ascends = n == live;
  }
  s->count = live, forget_tally(s), note_store(&s->properties);
  P moved = alloc_blank(8ul * (s->capacity = std::min(capacity, MAX_PROPERTIES)));
  hand_over(moved, R_P(s->properties), 8ul * live);
  dealloc_unless_image(std::exchange(s->properties, P_R(moved)));
  dealloc_unless_image(std::exchange(s->index, 0));
}
// For whatever goes through all properties, or else it would pass the deleted ones each time.
static void squeeze_properties(Body* b) {
  Shape* s = SHAPE(b);
  if (s->count <= 64 || !(s->flags & UNIQUE) || s->has_plain_names) return;
  u32 live = 0;
  for (u32 n = 0; n < s->count && live < s->count / 4; n++) live += !!PROPERTIES(s)[n].key;
  if (live < s->count / 4) grow_properties(b);
}
// The layout of an array that nothing has been done to, while there can be such an array.
INLINE void disturb_arrays(void) { state.list_flags = IRREGULAR, state.plain_layout = 0; }
// Where a descriptor of a shared shape has its fields, while Object.prototype has none of the others. Each has a bit of `present`.
static struct DescriptorPlan { R shape; u8 present, at[6]; } descriptor_plans[16];
INLINE void check_guard(Body* b, Key key) {
  if (UNLIKELY(SHAPE(b)->flags & ABOVE_STRUCT)) changes_above_struct(b, key);
  if (UNLIKELY(SHAPE(b)->flags & WATCHED) && key == REALM->prototype_key) forget_descents();
  if (LIKELY(!(SHAPE(b)->flags & GUARDED))) return;
  std::ranges::fill(descriptor_plans, DescriptorPlan {});
  if (key_position(key) < UINT32_MAX) disturb_arrays();
  for (R* pair = (R*)R_P(REALM->guards); *pair; pair += 2)
    if (pair[1] == key && body_of(R_P(*pair)) == b) disturb_arrays();
}
INLINE B ascends(Key before, Key key) { return before && (!(before & 1) || (key & 1 && key > before)); }
static void add_property(Body* b, Key key, V value, u32 flags) {
  Shape* s = SHAPE(b);
  Shape* next = !(s->flags & UNIQUE) && (is_atom(key) || key < 2 * 16 || ((HAS_PARTS || is_frugal) && !(key & 1))) && s->count < MAX_SHARED_KEYS ? transition(s, key, flags) : 0;
  if (!next && is_of_rows(s) && is_atom(key) && add_to_row(b, { key, flags }, value)) return;
  if (!next && (s = make_unique(b), s->count == s->capacity)) grow_properties(b);
  if (b->room >> 1 <= s->count) grow_slots(b);
  SLOT(b, s->count) = value;
  if (next) return set_shape(b, P_R((P)next));
  if (s->ascends && !goes_on_ascending(s, s->count, key)) s->ascends = false;
  note_store(&(PROPERTIES(s)[s->count++] = Property { key, flags }));
  s->has_heap_keys |= key_on_heap(key);
  if (UNLIKELY(s->name == ASCENDING) && s->count > 1 && !ascends(PROPERTIES(s)[s->count - 2].key, key)) s->name = NOT_ASCENDING;
  if (UNLIKELY(s->has_plain_names)) s->has_plain_names = !flags && is_text_key(key) && !may_be_index(key);
  if (s->index) shape_index(s, s->count - 1);
  check_guard(b, key);
  if (UNLIKELY(s->flags & WATCHED) && key_on_heap(key) && P_R((P)b) == REALM->object + 4) end_additions();
  // A lookup that has gone on to a proxy is in no cache. For a built-in, see dyn_note_absent_global.
  if ((s->flags & (WATCHED | BUILTIN)) == WATCHED && b->proto && shape_of(R_P(b->proto))->flags & (EXOTIC ^ DECOY) && !is_hidden(key)) forget_listing(s);
  else forget_key(s, key);
}
// Deleting from a dictionary could lead to every order of its keys, so only so many shapes are made for this. The shortcuts of parts expect slots to stay put.
static Shape* shape_without(Shape* s, u32 n) {
  static u64 made;
  if (s->flags || made > 2048 || (n + 1 < s->count ? HAS_PARTS || s->count > 24 : n > MAX_SHARED_KEYS)) return 0;
  u64 before = shapes_made;
  Shape* next = (Shape*)R_P(REALM->empty_shape);
  for (u32 at = 0; next && at < s->count; at++)
    if (Property p = PROPERTIES(s)[at]; at != n) next = at > n && is_hidden(p.key) ? 0 : transition(next, p.key, p.flags);
  return made += shapes_made - before, next;
}
// So there the slot stays empty. That step has to be earned like one to a key on the heap. The table knows it by flags that no other has.
constexpr u32 MAX_GAPS = 8, GAP = 1 << 30;
static Shape* shape_with_gap(Shape* from, u32 n) {
  if (!HAS_PARTS || from->flags || from->count > MAX_SHARED_KEYS || is_hidden(PROPERTIES(from)[n].key)) return 0;
  Key position = 2 * n + 1;
  if (Shape* known = transitions.find(from, position, GAP)) return known;
  std::span all(PROPERTIES(from), from->count);
  if (!earns_shape(from, position, GAP) || std::ranges::count(all, gap_key(), &Property::key) == MAX_GAPS) return 0;
  Shape made { .has_heap_keys = from->has_heap_keys, .properties = from->properties, .credit = IS_AFTER_GAP, .name = name_after(~from->name, position, 0) };
  extend_properties(&made, false, all.size());
  std::ranges::copy(all, PROPERTIES(&made)), made.count = all.size();
  PROPERTIES(&made)[n] = { P_R(as_private_name(R_P(gap_key()))), UNLISTED };
  charge_for_shape(2 * sizeof(Shape) + all.size_bytes());
  Shape* s = settle_shape(made);
  return transitions.add(from, position, GAP, s), s;
}
// What a delete does to any ordinary object of a shared shape.
static struct Removal { R from; Key key; R to; u32 position; } removals[64];
INLINE Removal& removal_for(R from, Key key) { return removals[(from * 0x85ebca6b + key.word) * 0x9e3779b1 >> 26]; }
INLINE void finish_removal(Body* b, u32 n, Shape* next) {
  Key key = PROPERTIES(SHAPE(b))[n].key;
  B is_plain = !SHAPE(b)->flags && !next->declared && !(key & 1) && !is_hidden(key) && !(PROPERTIES(SHAPE(b))[n].flags & PERMANENT);
  if (HAS_PARTS && is_plain && !fact_rows && !is_prebuilding) removal_for(b->shape, key) = { b->shape, key, P_R((P)next), n };
  set_shape(b, P_R((P)next));
}
static void remove_property(Body* b, u32 n) {
  if (UNLIKELY(fact_rows)) note_change(SHAPE(b));
  check_guard(b, PROPERTIES(SHAPE(b))[n].key);
  forget_builtins(b);
  own_slots(b);
  SLOT(b, n) = 0;
  if (SHAPE(b)->parent && n + 1 == SHAPE(b)->count) {
    Shape* parent = (Shape*)R_P(SHAPE(b)->parent);
    return may_have_shape(b, parent) ? finish_removal(b, n, parent) : set_shape(b, undeclared(parent));
  }
  if (Shape* next = shape_without(SHAPE(b), n)) {
    for (u32 at = n; at < next->count; at++) SLOT(b, at) = SLOT(b, at + 1);
    return finish_removal(b, n, next);
  }
  if (Shape* next = shape_with_gap(SHAPE(b), n)) return finish_removal(b, n, next);
  if (is_of_rows(SHAPE(b)) && change_row(b, n, {})) return;
  Shape* s = make_unique(b);
  if (UNLIKELY(s->shares_list)) own_list(b);
  forget_key(s, PROPERTIES(s)[n].key);
  if (tally.of == s && n < tally.walked) tally.listed -= is_listed_name(PROPERTIES(s)[n]);
  PROPERTIES(s)[n] = {}, s->ascends = s->has_plain_names = false;
}

// Objects

INLINE void set_body(P b, R shape, R proto, Address slots, u32 room) { *(volatile u64*)b = layout_of(shape, proto), ((Body*)b)->slots = slots, ((Body*)b)->room = room; }
// The caller fills the slots of `shape`.
INLINE P object_in(P o, R shape, R proto, u32 capacity) {
  HEADER(o) = OBJECT_TAG;
  set_body(o + 4, shape, proto, P_R(o + 20), capacity << 1);
  return o;
}
// The next cell for an object of that size, if taking it needs no call.
INLINE P ready_cell(u64 size) {
  u32 bin = BINS + state.bins[std::min<u64>(size, MAX_TABULATED) / 4];
  return LIKELY(has_cell(bin) && size <= MAX_TABULATED) ? take_from_run(bin) : 0;
}
OUTLINE P object_slowly(R shape, R proto, u32 capacity) { return object_in(new_cell(20 + 8 * capacity, true), shape, proto, capacity); }
INLINE P dyn_object(R shape, R proto, u32 capacity) {
  P o = ready_cell(20 + 8 * capacity);
  return LIKELY(o) ? object_in(o, shape, proto, capacity) : object_slowly(shape, proto, capacity);
}
OUTLINE P fitted_object(R shape, R proto, u64 caller) {
  u32 hash = mix(caller);
  Fitting& f = fittings[hash % std::size(fittings)];
  if (f.place != hash >> 16) f = { (u16)(hash >> 16) };
  if (f.made++ == (STRESSING ? 2 : 32)) f.extra += 4 + f.extra <= MAX_FITTED_ROOM && 4 * f.outgrown >= 3 * (f.made - 1), f.made = 1, f.outgrown = 0;
  // Now and then one gets less, to see whether that would do.
  if (f.is_on_trial) f.extra /= 2;
  NO_ROOT u64 dice;
  u32 room = 4 + f.extra > MAX_FITTED_ROOM ? 4 : 4 + f.extra;
  f.is_on_trial = room > 4 && !((dice = dice * 0x5851f42d4c957f2d + (u64)last_fitted + 1) >> 59);
  P o = dyn_object(shape, proto, room - f.is_on_trial);
  return last_fitting = &f, last_fitted = (Body*)(o + 4), o;
}
static P dyn_empty_object(R shape, R proto) { return UNLIKELY(fits_objects) ? fitted_object(shape, proto, OWN_RETURN_ADDRESS) : dyn_object(shape, proto, 4); }
static P dyn_create(V proto) {
  if (!is_object(proto)) return dyn_object(REALM->empty_shape, 0, 4);
  Shape* above = shape_of(V_P(proto));
  if (above->flags & UNIQUE && above->credit < 255) above->credit++;
  return dyn_object(REALM->empty_shape, proto, i64_max(above->expected, 2));
}
static P dyn_function(const FunctionInfo* info) {
  P f = new_cell(24 + 8 * info->captures, true);
  HEADER(f) = FUNCTION_TAG;
  set_body(f + 4, info->kind()->shape, info->kind()->proto, info->kind()->slots, 0);
  UNTYPED(R, f + 20) = P_R((P)info);
  return f;
}
OUTLINE P array_slowly(u64 capacity) {
  u64 inside = capacity <= 16 ? capacity : 0;
  P a = new_cell(32 + 8 * inside, true);
  set_sequence(a, ARRAY_TAG, 0, P_R(a + 32), inside << 2);
  set_body(a + 16, REALM->empty_shape, REALM->array, 0, 0);
  array_reserve(a, capacity, 8);
  return a;
}
INLINE P empty_array(u64 capacity) {
  P a = LIKELY(capacity <= 16) ? ready_cell(32 + 8 * capacity) : 0;
  if (UNLIKELY(!a)) return array_slowly(capacity);
  set_sequence(a, ARRAY_TAG, 0, P_R(a + 32), capacity << 2);
  return set_body(a + 16, REALM->empty_shape, REALM->array, 0, 0), a;
}
static P dyn_array(u64 capacity) { return empty_array(capacity); }
// `item` allocates nothing, so the array is still young and needs no barrier.
INLINE P list_from(u64 count, auto item) {
  P a = empty_array(count), data = DATA(a);
#pragma clang loop unroll(disable) vectorize(disable)
  for (u64 n = 0; n < count; n++) UNTYPED(V, data + 8 * n) = item(n);
  if (UNLIKELY(count > 16)) note_stores(data, 8 * count);
  return LEN(a) = count, a;
}
static P dyn_list(u64 count, const V* values) { return list_from(count, [=](u64 n) { return UNTYPED(V, values + n); }); }
INLINE B is_dynamic(P p) { return program.realm && TAG(p) <= BYTES_TAG; }
INLINE StorageKind kind_of_elements(P list) { return is_dynamic(list) ? OF_VALUES : OUTLINE_OF(list).are_numbers ? OF_NUMBERS : OUTLINE_OF(list).are_values ? OF_VALUES : OF_WORDS; }
INLINE B is_typed(P p) { return is_dynamic(p) ? TAG(p) >= I8_TAG : TAG(p) < program.tags && OUTLINE_OF(p).is_typed; }
OUTLINE void destroy_shape(Shape* s) {
  forget_tally(s);
  if (LIKELY(!s->shares_list)) dealloc_unless_image(s->properties), dealloc_unless_image(s->index);
  if (!(s->flags & WATCHED) || (u64)s < HEAP) return dealloc_unless_image(P_R((P)s));
  // A cache may point at it for good, and these would keep whatever gets their addresses.
  if ((u64)s >= HEAP + program.heap_size) s->properties = s->index = 0;
  vector_push(&retired_shapes, P_R((P)s));
}

// Shared lists
//
// The rows of a database are many, and may not get a shared shape: they are too wide for one, or have not earned it.
// Their unique shapes then have the same list of properties and the same index, which only the collector frees.
// Such a list has no spare room, so "grow_properties" comes before any new key. A key may be replaced in place by one with the same text.

// Of a unique shape.
static void take_list(Shape* s, const Shape* from) {
  if (!s->shares_list) dealloc_unless_image(s->properties), dealloc_unless_image(s->index);
  s->properties = from->properties, s->index = from->index, note_store(&s->properties), note_store(&s->index);
  s->capacity = s->count = from->count, s->has_heap_keys = from->has_heap_keys, s->ascends = false, s->shares_list = true;
}
// It has a unique shape with no keys yet, and so many slots that are undefined.
static P blank_dictionary(R proto, u32 count) {
  P o = dyn_object(REALM->empty_shape, proto, 0);
  u64 room = usable_size(8ul * count) / 8;
  return make_unique(body_of(o)), set_slots(body_of(o), alloc_blank(8 * room, OF_VALUES), room), o;
}

// The holder is an object that the program never sees. It keeps a list and its keys for the next rows.
// That is the one of `from`, a shared shape or list, with another property at the position. With no `from`, it is found by its contents.
// The table keeps `from` too, so that the address is not reused. The hash is too small to look like one.
struct HeldList { R holder, from; u32 position, hash; };
constexpr u32 MAX_HELD_LISTS = 256, MAX_HELD_BYTES = 2 << 20;
// When it is full, it starts anew. `latest` is for rows.h.
static struct { R table, latest; u32 count, bytes; } held_lists;
// Where it is, or would go.
INLINE HeldList& place_of_list(u32 hash, auto is_it) {
  if (UNLIKELY(!held_lists.table)) held_lists.table = P_R(alloc_blank(2 * MAX_HELD_LISTS * sizeof(HeldList)));
  for (u32 at = hash >> 16;; at++)
    if (HeldList& held = ((HeldList*)R_P(held_lists.table))[at % (2 * MAX_HELD_LISTS)]; !held.holder || (held.hash == hash && is_it(held))) return held;
}
// As "earns_shape". An object that does not get the list has its own from then on, so it only votes once.
NO_ROOT struct { u32 hash, count; } votes_for_lists[256];
static B earns_list(u32 hash, u32 price) {
  auto &first = votes_for_lists[hash >> 20], &second = votes_for_lists[hash >> 12 & 255], &votes = first.hash == hash || (second.hash != hash && !first.count) ? first : second;
  if (votes.hash != hash && votes.count) return votes.count--, false;
  if (votes.hash = hash; ++votes.count < (STRESSING ? 1 + !(hash % 4) : price)) return false;
  return votes.count = 0, true;
}
// A holder for a copy of the list, with that property at a position that may be the next. Null if it is too large.
// This does not collect, as no change to a key does.
RARE P hold_list(const Body* b, HeldList held, Property changed) {
  u32 count = std::max(SHAPE(b)->count, held.position + 1);
  // Only a list of its own is ever rid of its gaps.
  if (count > SHAPE(b)->count && std::ranges::count_if(std::span(PROPERTIES(SHAPE(b)), count - 1), [](Property p) { return !p.key; }) > 4 + count / 8) return 0;
  u64 bytes = 48ul * count;
  for (auto [key, _] : std::span(PROPERTIES(SHAPE(b)), SHAPE(b)->count))
    if (P text = R_P(key); key_on_heap(key) && TAG(text) == STRING_TAG)
      bytes += (u64)LEN(EXTRA(text) & VIEW && !is_rope(text) && OWNER(text) >= HEAP ? R_P(OWNER(text)) : text) << IS_WIDE(text);
  if (bytes > MAX_HELD_BYTES) return 0;
  if (u32 bin = BINS + bin_of(20); !has_cell(bin)) next_run(bin, NEVER);
  P o = blank_dictionary(0, count);
  R list = copy_properties(SHAPE(b), count);
  Shape* s = shape_of(o);
  dealloc(R_P(std::exchange(s->properties, list))), PROPERTIES(s)[held.position] = changed, note_store(&s->properties), note_stores(PROPERTIES(s), 8ul * count);
  s->capacity = s->count = count, s->has_heap_keys = SHAPE(b)->has_heap_keys, s->ascends = false;
  search_shape_fully(s, REALM->length_key), s->shares_list = true;
  if (held_lists.count == MAX_HELD_LISTS || held_lists.bytes + bytes > MAX_HELD_BYTES) held_lists = {};
  held_lists.count++, held_lists.bytes += bytes, held.holder = P_R(o);
  return note_stores(&(place_of_list(held.hash, [](HeldList&) { return false; }) = held), sizeof held), o;
}
INLINE B may_share_list(const Shape* s) { return s->count > MAX_UNINDEXED_KEYS && !(s->flags & (+IRREGULAR | EXOTIC | BUILTIN | DECLARED)) && !is_prebuilding; }
INLINE B same_property(Property p, Property q) { return p.flags == q.flags && same_key(p.key, q.key); }
// Of a unique shape. Returns the holder, or null if the list stays as it is.
OUTLINE P share_list(Body* b) {
  if (!may_share_list(SHAPE(b))) return 0;
  std::span all(PROPERTIES(SHAPE(b)), SHAPE(b)->count);
  u32 hash = 0;
  for (auto [key, flags] : all) hash = std::rotl(hash, 9) + (key ? entry_hash(key) : 0) + flags;
  hash = hash * 0x9e3779b1 >> 4;
  auto is_it = [&](HeldList& held) {
    Shape* s = shape_of(R_P(held.holder));
    return !held.from && std::ranges::equal(all, std::span(PROPERTIES(s), s->count), same_property);
  };
  P holder = R_P(place_of_list(hash, is_it).holder) ?: earns_list(hash, 3) ? hold_list(b, { .hash = hash }, all[0]) : 0;
  if (holder) take_list(SHAPE(b), shape_of(holder));
  return holder;
}
// The holder of the same list with that property at the position, or null. Its key is the one that is there, none, or an atom at the end.
static P next_list(const Body* b, u32 n, Property p) {
  Shape* s = SHAPE(b);
  if (!may_share_list(s)) return 0;
  R from = s->flags & UNIQUE ? s->properties : b->shape;
  u32 hash = (((from.word + p.flags) * 0x85ebca6b + n) * 0x85ebca6b + p.key.word) * 0x9e3779b1 >> 4;
  auto is_it = [&](HeldList& held) { return held.from == from && held.position == n && same_property(p, PROPERTIES(shape_of(R_P(held.holder)))[n]); };
  return R_P(place_of_list(hash, is_it).holder) ?: earns_list(hash, 8) ? hold_list(b, { 0, from, n, hash }, p) : 0;
}
// Gives a property other flags, or removes it. After false, the caller has to do that.
OUTLINE B change_row(Body* b, u32 n, Property p) {
  P holder = next_list(b, n, p);
  if (!holder) return false;
  Shape* s = make_unique(b);
  forget_key(s, PROPERTIES(s)[n].key), forget_tally(s), s->has_plain_names = false;
  return take_list(s, shape_of(holder)), true;
}
// The same for a new atom.
OUTLINE B add_to_row(Body* b, Property p, V value) {
  u32 count = SHAPE(b)->count;
  P holder = next_list(b, count, p);
  if (!holder) return false;
  Shape* s = make_unique(b);
  if (b->room >> 1 <= count) {
    u64 room = usable_size(8ul * count + 8) / 8;
    P slots = alloc_slots(b, room);
    copy_bytes(slots, R_P(b->slots), 8ul * count);
    if (b->room & 1) dealloc(R_P(b->slots));
    set_slots(b, slots, room), forget_keys(s);
  }
  SLOT(b, count) = value, take_list(s, shape_of(holder)), s->has_plain_names = false;
  if (s->name == ASCENDING) s->name = 0;
  return check_guard(b, p.key), forget_key(s, p.key), true;
}

OUTLINE void make_lazy(P f, u32 n) {
  Body* b = body_of(f);
  B is_name = PROPERTIES(SHAPE(b))[n].key != REALM->prototype_key;
  // The hidden one is the target of a bound function.
  P made = is_hidden(PROPERTIES(SHAPE(b))[n].key) ? V_P(CAPTURE(f, 0)) : (is_name ? lazy_name : lazy_prototype)(f, SLOT(b, n));
  if (!is_name && INFO(f)->kind()->constructs) add_property(body_of(made), REALM->constructor_key, P_V(f), UNLISTED);
  own_slots(b);
  replace_at(R_P(b->slots) + 8 * n, P_V(made));
  reconfigure(b, n, n + 1, [](Property p) { return p.flags & ~LAZY; });
}
INLINE i64 find_own(P o, Key key) {
  i64 n = shape_find(shape_of(o), key);
  if (UNLIKELY(n >= 0 && PROPERTIES(shape_of(o))[n].flags & LAZY)) make_lazy(o, n);
  return n;
}

// Elements

INLINE V typed_get(P a, u64 n) {
  P data = BYTES_OF(a);
  switch (TAG(a)) {
  case I8_TAG: return f64_V(UNTYPED(i8, data + n));
  case I16_TAG: return f64_V(UNTYPED(i16, data + 2 * n));
  case U16_TAG: return f64_V(UNTYPED(u16, data + 2 * n));
  case I32_TAG: return f64_V(UNTYPED(i32, data + 4 * n));
  case U32_TAG: return f64_V(UNTYPED(u32, data + 4 * n));
  case F32_TAG: return f64_V(purify(UNTYPED(f32, data + 4 * n)));
  case F64_TAG: return f64_V(purify(UNTYPED(f64, data + 8 * n)));
  }
  return f64_V(UNTYPED(u8, data + n));
}
INLINE void typed_set(P a, u64 n, f64 x) {
  P data = BYTES_OF(a);
  if (TAG(a) == F32_TAG) return (void)(UNTYPED(f32, data + 4 * n) = x);
  if (TAG(a) == F64_TAG) return (void)(UNTYPED(f64, data + 8 * n) = x);
  u32 bits = TAG(a) == CLAMPED_TAG ? clamp_byte(x) : LIKELY(fabs(x) < 0x1p62) ? f64_i64(x) : wrap_int32(x);
  if (TAG(a) - I32_TAG < 2u) UNTYPED(u32, data + 4 * n) = bits;
  else if (TAG(a) - I16_TAG < 2u) UNTYPED(u16, data + 2 * n) = bits;
  else data[n] = bits;
}
INLINE u64 key_index(Key key) { return key & 1 ? (i32)key.word >> 1 : NO_INDEX; }
INLINE B is_sparse(P a) { return TAG(a) == ARRAY_TAG && shape_of(a)->flags & SPILLED; }
INLINE i64 place_of_length(Shape* s) { return LIKELY(PROPERTIES(s)[0].key == REALM->far_key) ? 0 : shape_search(s, REALM->far_key); }
#define FAR_LENGTH(a) SLOT(body_of(a), place_of_length(shape_of(a)))
// It inherits no elements, and can get more.
INLINE B is_plainly_sparse(V v) { return has_tag(v, ARRAY_TAG, ARRAY_TAG) && (SHAPE((Body*)(v + 16))->flags & ~WATCHED) == (+UNIQUE | IRREGULAR | SPILLED) && !state.list_flags; }
// For an index that fits a key. Elements that were appended are in order, so most such arrays need no table.
INLINE i64 find_far(P a, u64 index) {
  Body* b = (Body*)(a + 16);
  Shape* s = SHAPE(b);
  u64 length = V_i64(SLOT(b, place_of_length(s))), n = s->count + index - length;
  return index >= length ? -1 : n < s->count && PROPERTIES(s)[n].key == 2 * index + 1 ? (i64)n : shape_search(s, 2 * index + 1);
}
// Of a plainly sparse array. A hole if that takes more.
INLINE V get_far(P a, u64 index) {
  if (index < LEN(a) || index >= 1 << 30) return HOLE;
  Body* b = (Body*)(a + 16);
  i64 n = find_far(a, index);
  return n < 0 ? 0 : PROPERTIES(SHAPE(b))[n].flags ? HOLE : +SLOT(b, n);
}
static i64 dyn_length(P a) { return UNLIKELY(is_sparse(a)) ? V_i64(FAR_LENGTH(a)) : TAG(a) < ARRAY_TAG ? 0 : LEN(a); }
// In a typed array, which may be too long for keys that are integers.
INLINE u64 typed_index(P o, Key key) { return UNLIKELY(!fits_key(LEN(o))) && !(key & 1) && TAG(R_P(key)) == STRING_TAG ? spelled_integer(R_P(key)) : key_index(key); }
// Or a hole. This includes the length of an array.
INLINE V own_element(P o, Key key) {
  if (TAG(o) < ARRAY_TAG) return HOLE;
  if (u64 n = typed_index(o, key); n < LEN(o)) return is_list(o) ? ELEMENT(o, n) : typed_get(o, n);
  return key == REALM->length_key && (TAG(o) == ARRAY_TAG || (is_list(o) && !(shape_of(o)->flags & SPILLED))) ? f64_V(dyn_length(o)) : HOLE;
}
// Such a key never names a property of a typed array.
INLINE B is_typed_index(P o, Key key) { return TAG(o) >= I8_TAG && (key & 1 || spells_number(R_P(key))); }
static void resize(P a, u64 length) {
  array_reserve(a, length, 8);
  while (LEN(a) < length) ELEMENT(a, LEN(a)++) = HOLE;
  // While the stack has the array, all of its storage is searched for references.
  if (u64 lost = LEN(a) - length) {
    memset(DATA(a) + 8 * length, 0, 8 * lost), LEN(a) = length;
    if (UNLIKELY(lost >= MIN_TRIMMED)) array_trim(a, 8);
  }
}
INLINE u32 length_flags(P a) { return UNLISTED | (TAG(a) == ARRAY_TAG ? PERMANENT : shape_of(a)->flags & PERMANENT) | (shape_of(a)->flags & FIXED_LENGTH ? READ_ONLY : 0); }
RARE void spill(P a) {
  Body* b = body_of(a);
  if (SHAPE(b)->flags & SPILLED) return;
  if (TAG(a) == ARRAY_TAG) make_unique(b), add_property(b, REALM->far_key, f64_V(LEN(a)), 0);
  else add_property(b, REALM->length_key, f64_V(LEN(a)), length_flags(a));
  add_shape_flags(b, IRREGULAR | SPILLED);
}
// For a loop over the keys "0", "1" and so on, and then some names. It is a sparse array, which no program gets hold of.
static V positions_before(u64 count, V names) {
  P a = dyn_array(0);
  return spill(a), SLOT(body_of(a), 0) = i64_V(count), add_property(body_of(a), REALM->bound_key, names, 0), P_V(a);
}
// Undefined for any other array.
INLINE V names_behind_positions(P a) { return is_sparse(a) && shape_of(a)->count == 2 && PROPERTIES(shape_of(a))[1].key == REALM->bound_key ? +SLOT(body_of(a), 1) : 0; }
// For one that has no property left. The shortest ways of parts are only for an array with that shape. The collector frees the other.
RARE void restore_empty_shape(Body* b) {
  auto& all = unique_bodies[0];
  for (u64 n = all.length; n-- && n + 4096 > all.length;) {
    if (all.items[n] != P_R((P)b)) continue;
    memmove(all.items + n, all.items + n + 1, sizeof *all.items * (--all.length - n));
    for (u64* count : { &survived_once.bodies, &survived_twice.bodies }) *count -= n < *count;
    forget_tally(SHAPE(b)), b->shape = REALM->empty_shape;
    return;
  }
}
// Makes a sparse array dense again if it has enough elements for that.
static void gather_elements(P a) {
  Body* b = body_of(a);
  Shape* s = SHAPE(b);
  u64 length = dyn_length(a);
  if (stays_far(length, LEN(a), s->count)) return;
  resize(a, length);
  for (u32 n = 0; n < s->count; n++)
    if (Property p = PROPERTIES(s)[n]; p.key == REALM->far_key) remove_property(b, n);
    else if (key_index(p.key) < length && p.flags == (s->flags & (READ_ONLY | PERMANENT))) replace_at(DATA(a) + 8 * key_index(p.key), SLOT(b, n)), remove_property(b, n);
  grow_properties(b), grow_slots(b);
  s->flags &= s->flags & ODD ? ~SPILLED : ~(SPILLED | IRREGULAR);
  if (HAS_PARTS && length > FREELY_PADDED && s->flags == UNIQUE && !s->count) restore_empty_shape(b);
}
// The opposite.
INLINE B may_spread(P a) { return TAG(a) == ARRAY_TAG && !(shape_of(a)->flags & ~(+UNIQUE | WATCHED | IRREGULAR | SPILLED)); }
static void spread_elements(P a) {
  spill(a);
  for (u64 n = MIN_FAR + 1; n < LEN(a); n++) if (ELEMENT(a, n) != HOLE) add_property(body_of(a), 2 * n + 1, ELEMENT(a, n), 0), ELEMENT(a, n) = HOLE;
  cut_thin(a, 8);
}
OUTLINE void thin_out(P a) { if (may_spread(a) && is_thin<V>(a, HOLE)) spread_elements(a); }
// Before a store behind a gap. Narrow gaps add up, so an array that has to grow for one is counted. It needs some more elements to be dense again.
INLINE B outgrows_by_gap(P a, u64 index) { return index >= EXTRA(a) >> 2 && index > LEN(a) && LEN(a) > 2 * MIN_FAR && HAS_PARTS; }
// Whether the long arrays of the heap have so few holes, even with so many more, that speed matters more than their memory. It goes by samples.
RARE UNSANITIZED B affords_holes(u64 more) {
  // In bytes, since the last samples.
  NO_ROOT i64 left;
  if ((left -= 8 * more) >= 0) return true;
  constexpr u64 samples = 128;
  u64 step = i64_max(page_top - first_own_page, 1) * PAGE / samples;
  left = tolerated_pages() * PAGE + (2 << 20) - 8 * more;
  for (u64 n = 0; n < samples; n++)
    if (u64 at = first_own_page * PAGE + n * step + (n * 0x9e3779b1 % step & -8); page_state[at / PAGE] == USED && !PAGE_OF(at)->size && state.pages[PAGE_OF(at)->head].bin == OF_VALUES)
      left -= *(V*)at == HOLE ? step : 0;
  return left >= 0;
}
RARE void spread_if_thin(P a) {
  if (!may_spread(a) || is_sparse(a) || is_prebuilding || (!CHECKING && !STRESSING && affords_holes(LEN(a)))) return;
  u64 count = 0, most = LEN(a) / SPARSE_COST;
  for (u64 n = 0; n < LEN(a) && count < most; n++) count += ELEMENT(a, n) != HOLE;
  if (count < most && (skipped_elements += LEN(a) / 2, is_far(LEN(a), MIN_FAR + 1, count + count / 4))) spread_elements(a);
}
// It stops at an element that cannot be deleted.
static void set_length(P a, u64 length) {
  Body* b = body_of(a);
  if (u64 end = dyn_length(a); UNLIKELY(SHAPE(b)->flags & (+IRREGULAR | PERMANENT)) && length < end) {
    Shape* s = make_unique(b);
    auto each_lost = [&](auto action) {
      if (end - length < s->count && fits_key(end)) {
        for (u64 at = end; at > length; at--) if (i64 n = shape_search(s, 2 * at - 1); n >= 0) action(n, at - 1);
      } else
        for (u32 n = 0; n < s->count; n++) if (u64 at = PROPERTIES(s)[n].key ? key_position(PROPERTIES(s)[n].key) : end; at >= length && at < end) action(n, at);
    };
    for (u64 n = LEN(a); s->flags & PERMANENT && n > length; n--) if (ELEMENT(a, n - 1) != HOLE) length = n;
    each_lost([&](u32 n, u64 at) { if (PROPERTIES(s)[n].flags & PERMANENT) length = at + 1; });
    each_lost([&](u32 n, u64) { remove_property(b, n); });
  }
  auto would_fill_heap = [&] { return UNLIKELY(length > 1 << 17) && HAS_PARTS && length > EXTRA(a) >> 2 && is_far(length, LEN(a), 0) && !has_room(8 * length); };
  if (LIKELY(!is_sparse(a) && !is_far_length(a, length) && !would_fill_heap())) return resize(a, length), note_padding(a, length);
  spill(a);
  FAR_LENGTH(a) = f64_V(length);
  gather_elements(a);
}
INLINE B is_protocol_key(Key key) { return key == REALM->constructor_key || key == REALM->iterator_key || key == REALM->length_key; }
// False if it has to be a property.
static B put_element(P a, Key key, V value, u32 flags) {
  Body* b = body_of(a);
  if (is_typed_index(a, key)) return (typed_index(a, key) < LEN(a) && V_is_number(value) ? typed_set(a, typed_index(a, key), V_f64(value)) : void()), true;
  if (key == REALM->length_key && TAG(a) == ARRAY_TAG) return set_length(a, V_i64(value)), add_shape_flags(b, flags & READ_ONLY ? FIXED_LENGTH : 0), true;
  if (key == REALM->length_key && is_list(a)) return spill(a), false;
  u64 index = is_list(a) ? key_position(key) : UINT32_MAX;
  B is_regular = index < UINT32_MAX ? flags == (SHAPE(b)->flags & (READ_ONLY | PERMANENT)) : !is_protocol_key(key);
  if (!is_regular) add_shape_flags(b, IRREGULAR | ODD);
  if (index == UINT32_MAX || shape_find(SHAPE(b), key) >= 0) return false;
  if (index >= LEN(a)) {
    if (TAG(a) != ARRAY_TAG || is_far_index(index, LEN(a))) spill(a);
    else if (outgrows_by_gap(a, index)) spread_if_thin(a);
    if (is_sparse(a)) FAR_LENGTH(a) = f64_V(i64_max(dyn_length(a), index + 1)), gather_elements(a);
    if (SHAPE(b)->flags & SPILLED && index > LEN(a)) return false;
    if (index >= LEN(a)) resize(a, index + 1);
  }
  return replace_at(DATA(a) + 8 * index, is_regular ? value : HOLE), is_regular;
}
INLINE B has_elements(P o) {
  Shape* s = shape_of(o);
  return s->flags & EXOTIC || TAG(o) >= ARRAY_TAG || std::any_of(PROPERTIES(s), PROPERTIES(s) + s->count, [](Property p) { return p.key && key_position(p.key) < UINT32_MAX; });
}
// False if `start` may inherit elements.
static B guard_above(P start) {
  for (B marks : { false, true })
    for (P o = start; (o = R_P(body_of(o)->proto)) && !(shape_of(o)->flags & GUARDED);)
      if (marks) make_unique(own_body(o))->flags |= GUARDED;
      else if (has_elements(o)) return false;
  return true;
}
// The first position from `from` on, in steps of 1 or -1, at which there may be an element.
static i64 dyn_skip_holes(P a, i64 from, i64 step) {
  if (!is_sparse(a) || list_flags(a) & ODD || state.list_flags || from < LEN(a) || from >= UINT32_MAX) return from;
  Shape* s = shape_of(a);
  for (u32 n = 0; n < s->count && from >= LEN(a) && fits_key(from); n += 4, from += step) if (shape_search(s, 2 * from + 1) >= 0) return from;
  i64 best = step > 0 ? UINT32_MAX : LEN(a) - 1l;
  for (const Property& p : std::span(PROPERTIES(s), s->count))
    if (i64 at = p.key ? key_position(p.key) : best; (at - from) * step >= 0 && (best - at) * step > 0) best = at;
  return best;
}

// Whether an object could still be at this place, which had one.
INLINE B is_object_place(Address at) {
  const Page& page = state.pages[at >> PAGE_BITS];
  return page_state[at >> PAGE_BITS] == USED && has_objects(page) && at % PAGE < page.carved && !(at % PAGE % page.size);
}
INLINE IndexedView indexed_view(P view) { return { (u64)BYTES_OF(view), P_R(view) }; }
// Adds the views that have been made since the last call, if those are still known. Returns whether the index then has all.
static UNSANITIZED B complete_view_index(void) {
  auto* entries = view_index.entries;
  u32 missing = view_count - view_index.view_count;
  if (!entries || !view_epoch || missing > std::size(latest_views)) return false;
  if (entries->size() > view_index.limit) return drop_view_index(), false;
  while (missing--)
    if (Address view = latest_view(missing).view; is_object_place(view) && has_tag(P_V(R_P(view)), I8_TAG, BYTES_TAG) && !entries->tryAppend(indexed_view(R_P(view)))) return drop_view_index(), false;
  if (auto* rest = entries->begin() + view_index.sorted; entries->end() - rest > 512)
    std::sort(rest, entries->end()), std::inplace_merge(entries->begin(), rest, entries->end()), view_index.sorted = entries->size();
  return view_index.view_count = view_count, view_index.epoch = view_epoch, true;
}
// Empties the storage of a buffer and every view of it. Each of those keeps the bytes allocated, for threads, and for loops that have checked a length already.
// Returns false if they cannot, and the buffer has to.
static UNSANITIZED B dyn_detach(P bytes, u64 epoch) {
  if (TAG(bytes) != BYTES_TAG) return false;
  view_epoch += !is_prebuilding && view_epoch < MAX_LENGTH - 1;
  u64 from = (u64)BYTES_OF(bytes), size = LEN(bytes);
  B is_kept_by_views = owns_bytes(bytes) && !is_prebuilding;
  auto empty = [=](P o) __attribute__((always_inline)) {
    if (!has_tag(P_V(o), I8_TAG, BYTES_TAG) || !LEN(o) || (u64)BYTES_OF(o) - from >= size) return;
    if (is_kept_by_views && !owns_bytes(o)) keep_data(o);
    LEN(o) = 0;
  };
  empty(bytes);
  auto empty_if_live = [=](Address view) __attribute__((always_inline)) { if (is_object_place(view)) empty(R_P(view)); };
  for (R* o = (R*)R_P(program.objects); from < HEAP && *o; o++) empty(R_P(*o));
  if (latest_view(std::size(latest_views) - 1).epoch < epoch) {
    for (u32 k = 0; latest_view(k).epoch >= epoch; k++) empty_if_live(latest_view(k).view);
    return is_kept_by_views;
  }
  B is_complete = complete_view_index(), makes_index = !is_complete && view_index.searched_pages > 16 * (view_index.pages + 1ul);
  view_index.idle_collections = 0;
  if (makes_index) drop_view_index(), view_index.entries = new WTF::Vector<IndexedView>, view_index.epoch = view_epoch, view_index.view_count = view_count, epoch = 0;
  else if (epoch < view_index.epoch || is_complete) {
    auto* rest = view_index.entries->begin() + view_index.sorted;
    for (auto* at = std::lower_bound(view_index.entries->begin(), rest, IndexedView { from, 0 }); at < rest && at->bytes < from + size; at++) empty_if_live(at->view);
    for (auto* at = rest; at < view_index.entries->end(); at++) if (at->bytes - from < size) empty_if_live(at->view);
    if (is_complete) return is_kept_by_views;
    epoch = view_index.epoch;
  }
  auto next = [](B* at) {
    if (B *own = has_views + first_own_page, *gap = own - pages_in_gap; at <= gap) at = (B*)memchr(at, true, gap - at) ?: own;
    return (B*)memchr(at, true, has_views + page_top - at);
  };
  view_index.pages = 0;
  for (B* at = has_views + FIRST_PAGE; (at = next(at)); at++, view_index.pages++) {
    u64 n = at - has_views;
    if (view_epochs[n] < epoch || !std::exchange(*at, false) || page_state[n] != USED || !has_objects(state.pages[n])) continue;
    view_index.searched_pages++;
    for (P o = PAGE_START(n), end = o + state.pages[n].carved; o < end; o += state.pages[n].size) {
      if (!has_tag(P_V(o), I8_TAG, BYTES_TAG) || !(empty(o), LEN(o)) || owns_bytes(o)) continue;
      has_views[n] = true;
      if (makes_index && !view_index.entries->tryAppend(indexed_view(o))) drop_view_index(), makes_index = false;
    }
  }
  if (makes_index) std::sort(view_index.entries->begin(), view_index.entries->end()), view_index.sorted = view_index.entries->size(), view_index.limit = 2 * view_index.sorted + 1024;
  return is_kept_by_views;
}
static i64 dyn_view_epoch(void) { return view_epoch; }

// Own properties, with no checks. `name` is a primitive. An accessor is an array of its two functions.

// A name of the image that is no index.
INLINE B is_plain_name(V name) { return name - IMAGE < CODE - IMAGE && TAG(V_P(name)) == STRING_TAG && *DATA(V_P(name)) > '9'; }
OUTLINE Key other_own_key(V name) { return key_of(name); }
INLINE Key own_key(V name) { return LIKELY(is_plain_name(name)) ? name : +other_own_key(name); }
static i64 own_flags(P o, Key key) {
  if (own_element(o, key) != HOLE) {
    u32 flags = is_list(o) ? shape_of(o)->flags : 0;
    return key == REALM->length_key ? length_flags(o) : flags & (READ_ONLY | PERMANENT);
  }
  if (field_of(o, key)) return shape_of(o)->flags & PERMANENT;
  i64 n = shape_find(shape_of(o), key);
  return n < 0 ? n : PROPERTIES(shape_of(o))[n].flags & ~LAZY;
}
static i64 dyn_flags(P o, V name) { return own_flags(o, own_key(name)); }
static V dyn_own(P o, V name) {
  Key key = own_key(name);
  if (V element = own_element(o, key); element != HOLE) return element;
  if (const Field* f = field_of(o, key)) return list_field(o, f);
  i64 n = find_own(o, key);
  return n < 0 ? 0 : +SLOT(body_of(o), n);
}
OUTLINE void put_slowly(P o, Key key, V value, u32 flags) {
  if (is_declared(o) && put_declared(o, key, value, flags)) return;
  Body* b = body_of(o);
  if (UNLIKELY(fact_rows) && (flags || is_hidden(key))) note_change(SHAPE(b));
  check_guard(b, key);
  if (TAG(o) >= ARRAY_TAG && put_element(o, key, value, flags)) return;
  i64 n = find_unless_next(SHAPE(b), key);
  if (n < 0) return add_property(b, key, value, flags);
  forget_builtins(b);
  own_slots(b);
  if (PROPERTIES(SHAPE(b))[n].flags != flags) reconfigure(b, n, n + 1, [&](Property) { return flags; });
  replace_at(R_P(b->slots) + 8 * n, value);
}
static void put_own(P o, Key key, V value, u32 flags) {
  Body* b = (Body*)(o + 4);
  if (Shape* s = SHAPE(b); TAG(o) < ARRAY_TAG && !s->flags && s->index && b->room >> 1 > s->count && s->count < MAX_SHARED_KEYS && !fact_rows)
    if (Property next = PROPERTIES((Shape*)R_P(s->index))[s->count]; next.key == key && next.flags == flags) return SLOT(b, s->count) = value, set_shape(b, s->index);
  put_slowly(o, key, value, flags);
}
static void dyn_put(P o, V name, V value, u32 flags) { put_own(o, own_key(name), value, flags & (UNLISTED | READ_ONLY | PERMANENT)); }
static void put_accessor(P o, Key key, V get, V set, u32 flags) {
  V pair[] = { is_function(get) ? get : 0, is_function(set) ? set : 0 };
  put_own(o, key, P_V(list_from(2, [&](u64 n) { return pair[n]; })), (flags & (UNLISTED | PERMANENT)) | ACCESSOR);
}
static void dyn_put_accessor(P o, V name, V get, V set, u32 flags) { put_accessor(o, key_of(name), get, set, flags); }
// Only the prelude knows of a pattern's `lastIndex`.
INLINE B remove_own(P o, Key key, B may_be_pattern = false) {
  i64 flags = own_flags(o, key);
  if (flags < 0) return !may_be_pattern || !is_last_index(key);
  if (flags & PERMANENT || is_typed_index(o, key)) return false;
  if (is_declared(o) && !is_hidden(key) && is_unchangeable(o, key)) return true;
  if (TAG(o) == ARGUMENTS_TAG && is_protocol_key(key)) spill(o);
  if (own_element(o, key) == HOLE) remove_property(body_of(o), shape_find(shape_of(o), key));
  else if (replace_at(DATA(o) + 8ul * (key >> 1), HOLE); may_be_thin(o, key >> 1)) thin_out(o);
  return true;
}
static B dyn_remove(P o, V name) { return remove_own(o, key_of(name)); }
static i64 dyn_state(V o) { return is_object(o) ? shape_of(V_P(o))->flags & ~(UNIQUE | WATCHED | GUARDED | ABOVE_STRUCT) : 0; }
static void dyn_changes_builtin(void);
static void dyn_close(P o, u32 flags) {
  Body* b = own_body(o);
  if ((flags & READ_ONLY ? is_packed(o) : is_packed_literal(o)) && is_unchangeable(o, 0)) return;
  if (UNLIKELY(fact_rows)) note_change(SHAPE(b));
  if (SHAPE(b)->flags & BUILTIN) dyn_changes_builtin();
  flags &= READ_ONLY | PERMANENT;
  if (flags) reconfigure(b, 0, SHAPE(b)->count, [&](Property p) { return p.flags | (is_hidden(p.key) ? 0 : p.flags & ACCESSOR ? flags & PERMANENT : flags); });
  add_shape_flags(b, CLOSED | flags | (flags & READ_ONLY ? FIXED_LENGTH : 0));
}
static void dyn_watch(P o) {
  // A store that is remembered would pass the prelude by.
  if (Body* b = own_body(o); !(SHAPE(b)->flags & BUILTIN)) forget_keys(SHAPE(b)), add_shape_flags(b, BUILTIN);
}
// The object in which a lookup starts. `v` is not nullish.
INLINE P start_of(V v) {
  if (!V_is_ref(v)) return R_P(V_is_number(v) ? REALM->number : REALM->boolean);
  u32 tag = TAG(V_P(v));
  return LIKELY(tag - OBJECT_TAG <= BYTES_TAG - OBJECT_TAG) ? V_P(v) : R_P(tag == STRING_TAG ? REALM->string : tag == SYMBOL_TAG ? REALM->symbol : REALM->bigint);
}
static P dyn_prototype(V v) { return is_object(v) ? V_P(body_of(V_P(v))->proto ?: R(1)) : start_of(v); }
static void dyn_set_prototype(P o, V proto) {
  Body* b = own_body(o);
  if (b->proto != proto) {
    if (is_declared(o) && is_unchangeable(o, 0)) return;
    if (UNLIKELY(fact_rows)) note_change(SHAPE(b)), note_written(b);
    if (SHAPE(b)->flags & ABOVE_STRUCT) changes_above_struct(b, 0);
    b->shape = undeclared(SHAPE(b));
  }
  if (SHAPE(b)->flags & WATCHED) forget_everything();
  b->proto = is_object(proto) ? proto : 0, note_store(&b->proto);
  if (SHAPE(b)->flags & GUARDED && !guard_above(o)) disturb_arrays();
  if (TAG(o) > ARRAY_TAG || (TAG(o) == ARRAY_TAG && !guard_above(o))) add_shape_flags(b, IRREGULAR | ODD);
}
// `o` is a new object or closure. A handle has the next tag.
// Most only ever have their id.
static P dyn_blank_handle(void) { return dyn_object(REALM->empty_shape, 0, 1); }
static P dyn_exotic(P o, B is_host) {
  Body* b = body_of(o);
  LAYOUT(b) = REALM->empty_shape;
  // Most handles take the same step.
  static struct { R from, to; } latest;
  if (R from = b->shape; from == latest.from) b->shape = latest.to;
  else if (add_shape_flags(b, EXOTIC ^ DECOY); !(SHAPE(b)->flags & UNIQUE) && !HAS_PARTS && !is_prebuilding) latest = { from, b->shape };
  HEADER(o) += is_host;
  return o;
}
enum { WITH_UNLISTED = 1, WITH_NAMES = 2, WITH_SYMBOLS = 4, WITH_NUMBERS = 8 };
OUTLINE P list_keys(P o, u32 mode) {
  Shape* s = shape_of(o);
  u64 elements = mode & WITH_NAMES && TAG(o) >= ARRAY_TAG ? LEN(o) : 0, present = 0;
  for (u64 n = 0; n < elements; n++) present += !is_list(o) || ELEMENT(o, n) != HOLE;
  P out = dyn_array(present + s->count + is_list(o));
  if (TAG(o) < ARRAY_TAG && (mode & ~WITH_NUMBERS) == WITH_NAMES) {
    // One walk does for a dictionary that has only names.
    P to = DATA(out);
    const Property *p = PROPERTIES(s), *end = p + s->count;
    for (; p < end && !(p->key & 1); p++) {
      if (!is_listed_name(*p)) continue;
      if (may_be_index(p->key)) break;
      STORED(to) = p->key, to += 8;
    }
    if (LEN(out) = (to - DATA(out)) / 8; p == end && s->count <= 4 * LEN(out) + 64) return out;
    while (LEN(out)) ELEMENT(out, --LEN(out));
  }
  auto add = [&](auto wanted) {
    for (const Property* p = PROPERTIES(s); p < PROPERTIES(s) + s->count; p++)
      if (p->key && (mode & WITH_UNLISTED || !(p->flags & UNLISTED)) && wanted(p->key)) ELEMENT(out, LEN(out)++) = p->key;
  };
  if (mode & WITH_NAMES) {
    for (u64 n = 0; n < elements; n++) if (!is_list(o) || ELEMENT(o, n) != HOLE) ELEMENT(out, LEN(out)++) = 2 * n + 1;
    add([](Key key) { return key_position(key) < UINT32_MAX; });
    B has_indices = LEN(out) > present;
    u64 sorted = has_indices ? 1 : LEN(out);
    while (sorted < LEN(out) && key_position(ELEMENT(out, sorted - 1)) < key_position(ELEMENT(out, sorted))) sorted++;
    if (sorted < LEN(out)) qsort(DATA(out), LEN(out), 8, by_position<V>);
    Key length = is_list(o) ? REALM->length_key : Key(0);
    if (i64 flags = length ? own_flags(o, length) : -1; flags >= 0 && (mode & WITH_UNLISTED || !(flags & UNLISTED))) ELEMENT(out, LEN(out)++) = length;
    add([&](Key key) { return key != length && (key & 1 || TAG(R_P(key)) == STRING_TAG) && (!has_indices || key_position(key) == UINT32_MAX); });
  }
  if (mode & WITH_SYMBOLS) add([](Key key) { return !(key & 1) && TAG(R_P(key)) == SYMBOL_TAG; });
  u64 n = 0;
  if (mode & WITH_NUMBERS) for (; n < LEN(out) && (V)ELEMENT(out, n) & 1 && key_position(ELEMENT(out, n)) < UINT32_MAX; n++) ELEMENT(out, n) = f64_V(key_position(ELEMENT(out, n)));
  for (; n < LEN(out); n++) ELEMENT(out, n) = key_value(ELEMENT(out, n));
  if (UNLIKELY(s->count > 4 * LEN(out) + 64)) squeeze_properties(body_of(o));
  return out;
}
// The `uses` of such a shape. No property of a plain one has flags.
enum { ANY_RECORD = 1, PLAIN_RECORD };
// Its shape, if that is shared and has only names with plain values.
INLINE Shape* record_shape(V o) {
  Shape* s = has_tag(o, OBJECT_TAG, OBJECT_TAG) ? shape_of(V_P(o)) : 0;
  if (!s || s->flags & (UNIQUE | EXOTIC | BUILTIN)) return 0;
  // It never changes, so `uses` can keep the answer. The shortcuts of parts have their own there.
  if (LIKELY(s->uses && !HAS_PARTS)) return s;
  for (Property p : std::span(PROPERTIES(s), s->count))
    if (p.key & 1 || p.flags & (UNLISTED | ACCESSOR) || TAG(R_P(p.key)) != STRING_TAG || isASCIIDigit(*DATA(R_P(p.key)))) return 0;
  if (!HAS_PARTS) s->uses = std::ranges::any_of(std::span(PROPERTIES(s), s->count), &Property::flags) ? ANY_RECORD : PLAIN_RECORD;
  return s;
}
static P dyn_keys(P o, u32 mode) {
  Shape* s = mode & WITH_NAMES ? record_shape(P_V(o)) : 0;
  // All the keys of a function or an error.
  if (Shape* any = shape_of(o); !s && mode & WITH_NAMES && mode & WITH_UNLISTED && TAG(o) < ARRAY_TAG && !(any->flags & UNIQUE))
    if (std::ranges::all_of(std::span(PROPERTIES(any), any->count), [](Property p) { return !(p.key & 1) && is_plain_name(p.key); })) s = any;
  if (!s) return list_keys(o, mode);
  return list_from(s->count, [p = PROPERTIES(s)](u64 n) { return p[n].key; });
}
static B dyn_has_slots(P o) {
  Shape* s = shape_of(o);
  return std::any_of(PROPERTIES(s), PROPERTIES(s) + s->count, [](const Property& p) { return p.key && is_hidden(p.key) && p.key != gap_key(); });
}
// In the order in which they were added, and without elements.
static P dyn_added_keys(P o) {
  P out = dyn_array(shape_of(o)->count);
  Shape* s = shape_of(o);
  for (const Property* p = PROPERTIES(s); p < PROPERTIES(s) + s->count; p++)
    if (p->key & 1 ? (i32)p->key.word < 0 : p->key && !is_hidden(p->key)) ELEMENT(out, LEN(out)++) = key_value(p->key);
  return out;
}
// Whether `for...in` has to look past the object itself.
// Whether it has only internal slots.
static B dyn_is_bare(P o) { return std::ranges::all_of(std::span(PROPERTIES(shape_of(o)), shape_of(o)->count), [](Property p) { return !p.key || is_hidden(p.key); }); }
// As `reflect_count`.
static i64 dyn_count_keys(P o) {
  Shape* s = shape_of(o);
  if (TAG(o) != OBJECT_TAG || s->flags & (EXOTIC | BUILTIN)) return -1;
  return count_listed(s, s->count, [s](u32 n) { return is_listed_name(PROPERTIES(s)[n]); });
}
static V dyn_first_key(P o) {
  Shape* s = shape_of(o);
  if (TAG(o) != OBJECT_TAG || s->flags & (EXOTIC | BUILTIN)) return 0;
  return first_listed(s, s->count, [s](u32 n) { return is_listed_name(PROPERTIES(s)[n]) ? PROPERTIES(s)[n].key : Key(0); });
}
// Then it has no internal slots.
static B dyn_is_record(V o) { return !HAS_PARTS && record_shape(o); }
static B dyn_inherits_keys(P o) {
  while ((o = R_P(body_of(o)->proto))) {
    Shape* s = shape_of(o);
    if (s->flags & EXOTIC || (TAG(o) >= ARRAY_TAG && LEN(o))) return true;
    if (s->uses == NONE_LISTED) continue;
    for (const Property* p = PROPERTIES(s); p < PROPERTIES(s) + s->count; p++)
      if (!(p->flags & UNLISTED) && p->key && !is_hidden(p->key)) return true;
    if (s->flags & UNIQUE) s->flags |= WATCHED, s->uses = NONE_LISTED;
  }
  return false;
}

// Reading

// 0 if the conversion threw.
INLINE Key to_key(V name) {
  if (LIKELY(name - IMAGE < CODE - IMAGE && TAG(V_P(name)) == STRING_TAG && *DATA(V_P(name)) > '9')) return name;
  if (LIKELY(!has_tag(name, OBJECT_TAG, ZERO_TAG) || TAG(V_P(name)) == SYMBOL_TAG)) return key_of(name);
  V converted = hook(ON_KEY, name);
  return THROWING ? Key(0) : key_of(converted);
}
OUTLINE V call_getter(V pair, V receiver) {
  V get = ELEMENT(V_P(pair), 0);
  return get ? enter(V_P(get), receiver, 0, 0, 0) : 0;
}
// A dictionary is not worth watching until it has been used for a while.
INLINE u32 uses_until_watched(const Shape* s) { return s->flags & BUILTIN ? 0 : 64; }
// For an access that has found no memo: whether to do without. It counts as a use of a dictionary.
// Even a watched one only gets a memo for an access that it has just had, or now and then. Otherwise many of them would do nothing but push each other's out.
INLINE B goes_without_memo(Access access, Shape* s, Key key) {
  if (s->flags & WATCHED) {
    static u32 latest[64];
    static u8 turn;
    u32 hash = (((u32)P_R((P)s) + access) * 0x85ebca6b + key.word / 8) * 0x9e3779b1 >> 4;
    return !(s->flags & BUILTIN) && std::exchange(latest[hash >> 22], hash) != hash && ++turn % 16;
  }
  return s->flags & UNIQUE && s->uses < uses_until_watched(s) && ++s->uses;
}
// See reviews.h.
NO_ROOT B are_sites_doubted;
OUTLINE void review_sites(void);
static B is_cacheable(P o, Key key) {
  Shape* s = shape_of(o);
  if (!is_atom(key) || (s->flags & UNIQUE && !(s->flags & WATCHED) && ++s->uses < uses_until_watched(s))) return false;
  // See "is_own".
  if (UNLIKELY(s->count >= IMAGE / 8)) return false;
  limit_retired_shapes();
  if (UNLIKELY(are_sites_doubted)) review_sites();
  if (s->flags & UNIQUE) s->flags |= WATCHED;
  return true;
}
static void watch_up_to(P o, P holder) {
  while (o != holder && (o = R_P(body_of(o)->proto))) watch(own_body(o));
}
// With a memo of Symbol.hasInstance, `instanceof` would go by the `prototype` that a bound function has been given, and not by its target.
RARE B may_mislead_instanceof(Shape* s) { return shape_find(s, REALM->bound_key) >= 0 && (s->flags & UNIQUE || shape_find(s, REALM->prototype_key) >= 0); }
// A memo has only 32 bits for the address of an inherited value. So it takes a method of the upper heap from a set of copies, which lies among the shapes.
// Those are no roots, and never change. Replacing the method is noticed as it is above a struct.
NO_ROOT u32 method_copies, copied_methods;
constexpr u32 METHOD_BITS = 14, SIZE_OF_METHODS = sizeof(V) << METHOD_BITS;
static void forget_method_copies(void) {
  if (std::exchange(copied_methods, 0)) forget_everything(), memset(R_P(method_copies), 0, SIZE_OF_METHODS);
}
// Or 0.
RARE Address copy_of_method(P holder, u32 n) {
  Shape* s = shape_of(holder);
  auto [key, flags] = PROPERTIES(s)[n];
  V method = SLOT(body_of(holder), n);
  if (!HAS_PARTS || is_prebuilding || TAG(holder) != OBJECT_TAG || s->flags & EXOTIC || is_packed(holder) || is_hidden(key)) return 0;
  if (!(flags & ACCESSOR) && !(has_tag(method, FUNCTION_TAG, FUNCTION_TAG) && (flags || shape_find(s, REALM->constructor_key) >= 0))) return 0;
  if (u64 at = end_of_mapped_shapes() + new_shape_bytes, end = at + SIZE_OF_METHODS; !method_copies) {
    if (end + (1 << 20) > LOWER_END) return 0;
    method_copies = at, new_shape_bytes += (SIZE_OF_METHODS / sizeof(Shape) + 1) * sizeof(Shape);
  }
  make_unique(body_of(holder))->flags |= ABOVE_STRUCT;
  if (u32 bucket = key_hash(key) % BUCKETS; !flags && buckets_of_stores[bucket]) buckets_of_stores[bucket] = false, clear_bucket(bucket);
  if (copied_methods == 1 << METHOD_BITS >> 1) forget_method_copies();
  for (u64 at = method * 0x9e3779b97f4a7c15 >> (64 - METHOD_BITS);; at++)
    if (Address place = method_copies + sizeof(V) * at % SIZE_OF_METHODS; UNTYPED(V, place) == method) return place;
    else if (!UNTYPED(V, place)) return copied_methods++, UNTYPED(V, place) = method, place;
}
static void remember_read(P start, Key key, P holder, u32 n, B is_accessor) {
  if (UNLIKELY(key == REALM->has_instance_key) && may_mislead_instanceof(shape_of(start))) return;
  if ((is_accessor && is_packed(holder)) || is_replaced(start, key) || !is_cacheable(start, key)) return;
  Address copy = 0;
  if (holder && holder != start && body_of(holder)->slots + 8 * n >= UPPER && !(copy = copy_of_method(holder, n))) return;
  watch_up_to(start, holder);
  remember(READS, body_of(start), key, !holder ? REALM->undefined : copy ?: 8 * n + (holder == start ? 0 : +body_of(holder)->slots), is_accessor);
}
static V host_get_byte(P handle, Key), host_element(P handle, u64 n), host_get_member(P handle, Key);
INLINE V get_key(P o, Key key, V receiver, Site* site);
// The target of a proxy such as process.env, whose handler cannot have a `get` trap. The first two slots of a proxy are those.
INLINE P plain_target(P o) {
  Body* b = body_of(o);
  if (LIKELY(!(SHAPE(b)->flags & EXOTIC)) || TAG(o) != OBJECT_TAG) return 0;
  // The wrapper of a long string has that in a third.
  if (SHAPE(b)->count != 2 && !(SHAPE(b)->count == 3 && is_hidden(PROPERTIES(SHAPE(b))[0].key) && is_string(SLOT(b, 2)))) return 0;
  for (V v : { SLOT(b, 0), SLOT(b, 1) }) if (!has_tag(v, OBJECT_TAG, OBJECT_TAG) || dyn_state(v) & EXOTIC) return 0;
  Body* handler = body_of(V_P(SLOT(b, 1)));
  return !handler->proto && shape_find(SHAPE(handler), REALM->get_trap_key) < 0 ? V_P(SLOT(b, 0)) : 0;
}
// See proxies.h. They give a hole for what is left to the prelude.
static V get_in_proxy(P, Key, V receiver), has_in_proxy(P, Key), set_in_proxy(P, Key, V value, V receiver, B may_refuse);
static V big_view_member(P, Key);
OUTLINE V get_slowly(P start, Key key, V receiver, Site* site = 0) {
  if (V found = UNLIKELY(replaced_members) ? get_replaced(start, key, receiver, site) : HOLE; found != HOLE) return found;
  if (P target = plain_target(start); target && is_atom(key) && !is_hidden(key)) {
    // That one never changes, so the target is as good as a prototype.
    if (SLOT(body_of(start), 1) == environment_handler) {
      watch(body_of(start)), watch(own_body(target));
      environment = +environment ?: P_R(start);
      if (Memo* m = find_memo(READS, body_of(target), key); m && m->key == key && body_of(target)->slots + is_own(m) * m->where < UPPER) remember(READS, body_of(start), key, m->where + is_own(m) * body_of(target)->slots, false);
    }
    return get_key(target, key, receiver, 0);
  }
  if (V byte = TAG(start) == HOST_TAG ? host_get_byte(start, key) : HOLE; byte != HOLE) return byte;
  if (V member = TAG(start) == HOST_TAG && is_atom(key) ? host_get_member(start, key) : HOLE; member != HOLE) return member;
  P o = start;
  i64 n = -1;
  for (; o; o = next_holder(o, key)) {
    if (UNLIKELY(shape_of(o)->flags & EXOTIC) && !is_hidden(key)) {
      if (V member = HAS_PARTS && P_V(o) == receiver ? big_view_member(o, key) : HOLE; member != HOLE) return member;
      V found = HAS_PARTS ? get_in_proxy(o, key, receiver) : HOLE;
      return found != HOLE ? found : hook(ON_GET, P_V(o), key_value(key), receiver);
    }
    if (V element = own_element(o, key); element != HOLE) return is_unseen_element(start, key, o) && key_index(key) >= LEN(start) ? 0 : element;
    if (is_typed_index(o, key)) return 0;
    if (const Field* f = field_of(o, key)) return list_field(o, f);
    if ((n = find_own(o, key)) >= 0) break;
  }
  if (is_unseen_element(start, key, o) && key_index(key) >= LEN(start)) return 0;
  B is_accessor = o && PROPERTIES(shape_of(o))[n].flags & ACCESSOR;
  remember_read(start, key, o, n, is_accessor);
  return !o ? 0 : is_accessor ? call_getter(SLOT(body_of(o), n), receiver) : SLOT(body_of(o), n);
}
INLINE V get_key(P o, Key key, V receiver, Site* site) {
  Body* b = body_of(o);
  Memo* m = find_memo(READS, b, key);
  if (UNLIKELY(!m)) return get_slowly(o, key, receiver, site);
  if (UNLIKELY(m->key != key)) return call_getter(value_by(m, b), receiver);
  if (site) refill_site(site, m);
  return value_by(m, b);
}
// The key of a site is no index. Generated code has dealt with the length of a string or an array.
static i64 host_byte_count(u64 id), host_byte(u64 id, u64 n);
INLINE u64 id_of_handle(V v) { return V_i64(SLOT(body_of(V_P(v)), 0)); }
OUTLINE V get_at_slowly(V v, Site* site) {
  if (site->answer.key == REALM->length_key && is_plainly_sparse(v)) return FAR_LENGTH(V_P(v));
  if (i64 n = has_tag(v, HOST_TAG, HOST_TAG) && site->answer.key == REALM->length_key ? host_byte_count(id_of_handle(v)) : -1; n >= 0) return f64_V(n);
  return get_key(start_of(v), site->answer.key, v, site);
}
static V dyn_get_at(V v, Site* site) {
  Body* b = LIKELY(has_tag(v, OBJECT_TAG, OBJECT_TAG)) ? (Body*)(v + 4) : body_of(start_of(v));
  Key key = site->answer.key;
  Memo* m = find_memo(READS, b, key);
  if (UNLIKELY(!m || (m->key == key && wants_answer(site)))) return get_at_slowly(v, site);
  V found = value_by(m, b);
  return m->key != key ? call_getter(found, v) : found;
}
// For a site that only ever finds the pair of an accessor.
static void dyn_note_accessor(const Body* b, Site* site) {
  if (Memo* m = find_memo(READS, b, site->answer.key); m && m->key != site->answer.key) fill(site, m);
}
// An internal slot is no accessor.
static V dyn_internal_at(V v, Site* site) {
  // A map and a set have most of theirs in the same places.
  if (wants_answer(site)) return get_at_slowly(v, site);
  if (Body* b = (Body*)(v + 4); has_tag(v, OBJECT_TAG, OBJECT_TAG))
    if (u32 n = site->answer.offset / 8; n < SHAPE(b)->count && PROPERTIES(SHAPE(b))[n].key == site->answer.key) return SLOT(b, n);
  V found = recall(body_of(start_of(v)), site->answer.key);
  return LIKELY(found != HOLE) ? found : get_at_slowly(v, site);
}
OUTLINE V dyn_get_for(V v, V name, V receiver) {
  Key key = to_key(name);
  if (UNLIKELY(!key)) return 0;
  if (u64 n; is_string(v) && (n = typed_index(V_P(v), key)) < LEN(V_P(v))) return P_V(str_slice(V_P(v), n, n + 1));
  if (key == REALM->length_key && (is_string(v) || (has_tag(v, ARRAY_TAG, BYTES_TAG) && v == receiver && !(dyn_state(v) & IRREGULAR)))) return f64_V(LEN(V_P(v)));
  return is_atom(key) ? get_key(start_of(v), key, receiver, 0) : get_slowly(start_of(v), key, receiver);
}
// The position of an index that is an ordinary property of an ordinary object. Such keys mostly come in order, and are asked for in order.
static u32 latest_indices[64];
INLINE u32& latest_index(P o) { return latest_indices[(u32)P_R(o) * 0x9e3779b1 >> 26]; }
INLINE i64 find_index(P o, u64 index) {
  Shape* s = shape_of(o);
  i64 n = index >= MAX_LENGTH ? -1 : index < s->count && PROPERTIES(s)[index].key == 2 * index + 1 ? index : shape_find(s, 2 * index + 1);
  return n < 0 || PROPERTIES(s)[n].flags ? -1 : (latest_index(o) = n, n);
}
OUTLINE u64 search_index(P o, Key key) {
  Body* b = (Body*)(o + 4);
  i64 n = shape_find(SHAPE(b), key);
  if (n < 0) return b->proto == REALM->object && !state.list_flags ? REALM->undefined : 0;
  return PROPERTIES(SHAPE(b))[n].flags ? 0 : b->slots + 8 * (latest_index(o) = n);
}
// The address of the value, or 0. A store leaves the search to the general path, which may have to add the key.
static u64 dyn_index_slot(P o, u64 index, B reads) {
  Body* b = (Body*)(o + 4);
  Shape* s = SHAPE(b);
  if (index >= MAX_LENGTH || s->flags & ~(UNIQUE | WATCHED)) return 0;
  // With no flags.
  auto is_at = [&](u32 n) { return n < s->count && UNTYPED(u64, PROPERTIES(s) + n) == 2 * index + 1; };
  if (is_at(index)) return b->slots + 8 * index;
  u32& latest = latest_index(o);
  for (u32 n : { latest, latest + 1, latest - 1 }) if (is_at(n)) return b->slots + 8 * (latest = n);
  return reads ? search_index(o, 2 * index + 1) : 0;
}
// A lookup that goes by shapes alone, for a key that is not hidden. It ends in one of the three. "found" takes a Body and a position.
INLINE auto search_chain(P o, Key key, auto found, auto missing, auto unsure) {
  for (Body* b; o; o = R_P(b->proto)) {
    if (LIKELY(TAG(o) < ARRAY_TAG)) b = (Body*)(o + 4);
    else if (b = (Body*)(o + 16); TAG(o) != ARRAY_TAG || key == REALM->length_key || key_index(key) < LEN(o)) return unsure();
    if (UNLIKELY(SHAPE(b)->flags & (EXOTIC | DECLARED))) return unsure();
    if (key_on_heap(key) && !SHAPE(b)->has_heap_keys) continue;
    if (i64 n = shape_find(SHAPE(b), key); n >= 0) return found(b, n);
  }
  return missing();
}
// Or a hole.
INLINE V plain_value(Body* b, u32 n) { return PROPERTIES(SHAPE(b))[n].flags & (+ACCESSOR | LAZY) ? HOLE : +SLOT(b, n); }
// For what no memo is going to have. A hole if it takes more than that.
INLINE V get_unremembered(P o, Key key) { return search_chain(o, key, plain_value, [] { return (V)0; }, [] { return (V)HOLE; }); }
// Where an object has a key that is on the heap, given any string of the heap. This needs no look at the names of the image.
INLINE i64 find_heap_key(Shape* s, P name) {
  if (!s->has_heap_keys) return -1;
  if (i64 n = s->flags & UNIQUE || s->count > MAX_UNINDEXED_KEYS ? next_listed(PROPERTIES(s), s->count, P_V(name)) : -1; n >= 0) return s->flags & UNIQUE ? n : note_position(P_R(name), n);
  return flatten(name), str_hash(name), search_by_text(s, P_R(name));
}
// Under a string of the heap, or a hole. "with_atom" takes over if the image has the same.
INLINE V get_by_text(P o, P name, auto with_atom) {
  Body* b = (Body*)(o + 4);
  if (i64 n = find_heap_key(SHAPE(b), name); n >= 0) return plain_value(b, n);
  Key key = key_of(P_V(name));
  if (is_atom(key)) return note_atom(P_V(name), key), with_atom(key);
  return get_unremembered(key & 1 || SHAPE(b)->flags & EXOTIC ? o : R_P(b->proto), key);
}
OUTLINE V get_by_text(P o, P name) { return get_by_text(o, name, [=](Key key) { return recall((Body*)(o + 4), key); }); }
// As in a for...in. Or a hole.
INLINE V element_named(V v, V name) {
  u64 n = V_is_ref(v) && is_list(V_P(v)) && is_string(name) ? short_index(V_P(name)) : -1;
  return n < MAX_LENGTH && n < LEN(V_P(v)) ? +ELEMENT(V_P(v), n) : HOLE;
}
INLINE V get_quickly(V v, V name) {
  P o = V_P(v);
  if (!V_is_ref(v)) return HOLE;
  if (!V_is_number(name)) {
    if (TAG(o) != OBJECT_TAG) return element_named(v, name);
    return name >= HEAP && TAG(V_P(name)) == STRING_TAG ? get_by_text(o, V_P(name)) : recall(body_of(o), name);
  }
  u64 n = V_i64(name);
  if ((i64)n != V_f64(name)) return HOLE;
  if (TAG(o) == STRING_TAG) return n < LEN(o) && !is_rope(o) && str_code(o, n) < 256 ? IMAGE + 20 * str_code(o, n) : HOLE;
  if (has_tag(v, I8_TAG, BYTES_TAG)) return n < LEN(o) ? typed_get(o, n) : 0;
  if (is_list(o)) return n < LEN(o) && ELEMENT(o, n) != HOLE ? +ELEMENT(o, n) : n < UINT32_MAX && !(list_flags(o) & IRREGULAR) ? 0 : HOLE;
  i64 at = TAG(o) == OBJECT_TAG ? find_index(o, n) : -1;
  if (LIKELY(at >= 0)) return SLOT(body_of(o), at);
  B inherits_none = TAG(o) == OBJECT_TAG && body_of(o)->proto == REALM->object && !state.list_flags && !(shape_of(o)->flags & EXOTIC);
  return inherits_none && n < MAX_LENGTH && shape_find(shape_of(o), 2 * n + 1) < 0 ? 0 : HOLE;
}
static V dyn_get_above(V v, V name, V receiver) {
  V found = get_quickly(v, name);
  return found != HOLE ? found : dyn_get_for(v, name, receiver);
}
OUTLINE V get_any_slowly(V v, V name) {
  if (is_plainly_sparse(v) && i64_V(V_i64(name)) == name) if (V found = get_far(V_P(v), V_i64(name)); found != HOLE) return found;
  f64 n = has_tag(v, HOST_TAG, HOST_TAG) && V_is_number(name) ? V_f64(name) : -1;
  i64 byte = n >= 0 && n < INT32_MAX && n == (u32)n ? host_byte(id_of_handle(v), n) : -1;
  return byte >= 0 ? f64_V(byte) : dyn_get_for(v, name, v);
}
static V dyn_get(V v, V name) {
  V found = get_quickly(v, name);
  return found != HOLE ? found : get_any_slowly(v, name);
}
OUTLINE B has_slowly(V v, V name, B own) {
  Key key = to_key(name);
  if (!key || !is_object(v)) return false;
  Body* b = body_of(V_P(v));
  if (Memo* m = find_memo(READS, b, key); m && key != REALM->length_key && !(own && SHAPE(b)->flags & EXOTIC)) return own ? is_own(m) : m->where != REALM->undefined;
  for (P o = V_P(v); o; o = own ? 0 : next_holder(o, key)) {
    if (UNLIKELY(shape_of(o)->flags & EXOTIC) && !is_hidden(key)) {
      V answer = HAS_PARTS && !own ? has_in_proxy(o, key) : HOLE;
      return (answer != HOLE ? answer : hook(ON_HAS, P_V(o), key_value(key), 2 + own, v)) == 3;
    }
    if (own_flags(o, key) >= 0) return true;
    if (is_typed_index(o, key)) break;
  }
  return false;
}
static B dyn_has(V v, V name, B own) {
  if (own && has_tag(v, OBJECT_TAG, OBJECT_TAG) && is_plain_name(name))
    if (Shape* s = SHAPE((Body*)(v + 4)); !(s->flags & (UNIQUE | EXOTIC)) && s->count <= 12) return shape_find(s, name) >= 0;
  if (has_tag(v, OBJECT_TAG, OBJECT_TAG) && V_is_ref(name))
    if (Shape* s = SHAPE((Body*)(v + 4)); !(s->flags & EXOTIC) && next_listed(PROPERTIES(s), s->count, name) >= 0) return true;
  return element_named(v, name) != HOLE || has_slowly(v, name, own);
}
OUTLINE B has_at_slowly(V v, Site* site, B own) {
  Key key = site->answer.key;
  P start = V_P(v), o = start;
  if (UNLIKELY(shape_of(o)->flags & EXOTIC) && !is_hidden(key)) return dyn_has(v, key, own);
  if (Memo* m = find_memo(READS, body_of(o), key)) return fill(site, m), own ? is_own(m) : m->where != REALM->undefined;
  i64 n = -1;
  for (; o && (n = find_own(o, key)) < 0; o = next_holder(o, key))
    if (shape_of(o)->flags & EXOTIC && !is_hidden(key)) return dyn_has(v, key, own);
  remember_read(start, key, o, n, o && PROPERTIES(shape_of(o))[n].flags & ACCESSOR);
  return own ? o == start : !!o;
}
static B dyn_has_at(V v, Site* site, B own) {
  if (!is_object(v)) return false;
  Body* b = body_of(V_P(v));
  Key key = site->answer.key;
  Memo* m = first_memo(READS, LAYOUT(b), key);
  if (UNLIKELY(!is_for(m, LAYOUT(b), key) || (SHAPE(b)->flags & EXOTIC && !is_hidden(key)) || !site->next || !(u8)(site_misses + 1))) return has_at_slowly(v, site, own);
  return site_misses++, own ? is_own(m) : m->where != REALM->undefined;
}
// For the prelude, which asks in order to find internal slots. So it stops at a proxy or a handle.
PURE B dyn_inherits(V v, P prototype) {
  if (!is_object(v) || shape_of(V_P(v))->flags & EXOTIC) return false;
  for (P o = V_P(v); (o = R_P(body_of(o)->proto));) if (o == prototype) return true;
  return false;
}
static B dyn_instanceof(V v, V f) {
  if (has_tag(f, FUNCTION_TAG, FUNCTION_TAG)) {
    Body* b = body_of(V_P(f));
    Memo* member = recall(b, REALM->has_instance_key) == REALM->has_instance ? find_memo(READS, b, REALM->prototype_key) : 0;
    if (member && member->key == REALM->prototype_key && is_own(member) && is_object(value_by(member, b))) {
      if (!is_object(v)) return false;
      for (P o = V_P(v), prototype = V_P(value_by(member, b)); !(shape_of(o)->flags & EXOTIC);)
        if (!(o = R_P(body_of(o)->proto)) || o == prototype) return o;
    }
  }
  return hook(ON_INSTANCEOF, v, f) == 3;
}
// The first site is for `prototype`, and the second for Symbol.hasInstance.
OUTLINE B instanceof_slowly(V v, V f, Site* prototype, Site* method) {
  for (Site* site : { prototype, method })
    if (Memo* m = has_tag(f, FUNCTION_TAG, FUNCTION_TAG) ? find_memo(READS, body_of(V_P(f)), site->answer.key) : 0; m && m->key == site->answer.key && is_own(m) == (site == prototype)) fill(site, m);
  return dyn_instanceof(v, f);
}
static B dyn_instanceof_at(V v, V f, Site* prototype, Site* method) {
  Body* b = (Body*)(f + 4);
  if (LIKELY(has_tag(f, FUNCTION_TAG, FUNCTION_TAG) && applies(&prototype->answer, b) && applies(&method->answer, b) && UNTYPED(V, R_P(method->answer.offset)) == REALM->has_instance)) {
    V wanted = UNTYPED(V, R_P(b->slots) + prototype->answer.offset);
    if (LIKELY(is_object(wanted))) {
      if (!is_object(v)) return false;
      for (b = body_of(V_P(v)); LIKELY(!(SHAPE(b)->flags & EXOTIC)); b = body_of(R_P(b->proto))) if (!b->proto || b->proto == wanted) return b->proto;
    }
  }
  return instanceof_slowly(v, f, prototype, method);
}
// The `this` of a constructor.
OUTLINE P instance_slowly(P target) {
  V prototype = get_key(target, REALM->prototype_key, P_V(target), 0);
  if (UNLIKELY(!THROWING && !is_object(prototype))) prototype = hook(ON_DEFAULT_PROTOTYPE, P_V(target));
  return THROWING ? 0 : dyn_create(is_object(prototype) ? prototype : REALM->object);
}
static P dyn_instance(P target) {
  Body* b = body_of(target);
  Memo* m = first_memo(READS, LAYOUT(b), REALM->prototype_key);
  return LIKELY(is_for(m, LAYOUT(b), REALM->prototype_key) && is_object(value_by(m, b))) ? dyn_create(value_by(m, b)) : instance_slowly(target);
}

// Writing

// Set on the way from sloppy code to `set_slowly`, on which no code runs.
static B is_quiet;
struct Quietly {
  Quietly() { is_quiet = true; }
  ~Quietly() { is_quiet = false; }
};
// The prelude does whatever is not plain.
static B host_set_byte(P handle, u64 index, f64);
OUTLINE void set_unless_length(V v, Key key, V value, B defines) {
  B hidden = is_hidden(key);
  V mode = std::exchange(is_quiet, false) ? 1 : 2 + defines;
  auto leave = [&] { hidden ? refuse(REFUSED_STORE, v, 0) : hook(ON_SET, v, key_value(key), value, mode); };
  if (!is_object(v)) return leave();
  P start = V_P(v), o = start;
  Body* b = body_of(start);
  if (TAG(o) == HOST_TAG && key & 1 && !defines && V_is_number(value) && host_set_byte(o, key_index(key), V_f64(value))) return;
  if (HAS_PARTS && SHAPE(b)->flags & EXOTIC && !hidden && !defines && set_in_proxy(o, key, value, v, mode == 1) != HOLE) return;
  if (!hidden && (SHAPE(b)->flags & (EXOTIC | BUILTIN) || is_typed_index(o, key) || (is_list(o) && SHAPE(b)->flags & FIXED_LENGTH))) return leave();
  if (TAG(o) == ARRAY_TAG && key == REALM->length_key) return leave();
  i64 flags = -1;
  for (; o && (flags = own_flags(o, key)) < 0; o = defines ? 0 : R_P(body_of(o)->proto))
    if (!hidden && (shape_of(o)->flags & EXOTIC || is_typed_index(o, key))) return leave();
  if (is_unseen_element(start, key, o)) o = 0, flags = -1;
  if (o && flags & ACCESSOR && !defines) {
    i64 n = find_own(o, key);
    V set = ELEMENT(V_P(SLOT(body_of(o), n)), 1);
    if (TAG(start) == OBJECT_TAG && !hidden) remember_read(start, key, o, n, true);
    return set ? (void)enter(V_P(set), v, 1, &value, 0) : leave();
  }
  if (!hidden && ((o && (defines ? flags : flags & READ_ONLY)) || (o != start && SHAPE(b)->flags & CLOSED))) return leave();
  if (defines && may_have_unseen(SHAPE(b), key)) return leave();
  Body before { b->shape, b->proto };
  B was_declared = is_declared(start);
  put_own(start, key, value, o == start ? flags & ~ACCESSOR : 0);
  if (was_declared) return;
  if ((o != start && SHAPE(b)->flags & UNIQUE) || (is_protocol_key(key) && (TAG(start) >= ARRAY_TAG || b->proto == REALM->array)) || !is_cacheable(start, key)) return;
  // It may be or become the method of a struct.
  if (HAS_PARTS && o == start && flags && SHAPE(b)->flags & UNIQUE && TAG(o) == OBJECT_TAG) return;
  // See "note_descent".
  if (HAS_PARTS && key == REALM->prototype_key && SHAPE(b)->flags & UNIQUE) return;
  if (o != start && !defines) watch_up_to(start, o);
  // A definition and an assignment have different answers.
  remember(STORES, o == start ? b : &before, key, o == start ? 8 * shape_find(SHAPE(b), key) : b->shape.word, defines);
}
// A length may collect. What earlier calls have left in that large frame would keep the previous long array alive.
OUTLINE void set_slowly(V v, Key key, V value, B defines) {
  B is_plain_length = key == REALM->length_key && !defines && is_object(v) && TAG(V_P(v)) == ARRAY_TAG && V_is_number(value) && (u64)V_i64(value) <= UINT32_MAX
    && V_i64(value) == V_f64(value) && !(shape_of(V_P(v))->flags & (EXOTIC | BUILTIN | FIXED_LENGTH)) && !(dyn_state(v) & ~(IRREGULAR | SPILLED));
  return is_plain_length ? is_quiet = false, set_length(V_P(v), V_i64(value)) : set_unless_length(v, key, value, defines);
}
INLINE void store_as(const Answer* a, Body* b, V value) {
  u32 next = a->mask, offset = a->offset;
  if (UNLIKELY(offset >= 8 * (b->room >> 1))) grow_slots(b);
  if (!next) return replace_at(R_P(b->slots) + offset, value);
  STORED(R_P(b->slots) + offset) = value;
  set_shape(b, next);
}
INLINE B inherits_nothing(const Body*, Key), may_search_twice(const Body*);
// The plain cases of `set_slowly`, for an object that no memo is about.
INLINE B set_first(Body* b, Key key, V value, B defines) {
  Shape* s = SHAPE(b);
  if (s->flags || !is_atom(key) || is_protocol_key(key) || fact_rows || (!defines && !may_search_twice(b))) return false;
  if (i64 n = shape_find(s, key); n >= 0) {
    if (PROPERTIES(s)[n].flags || n >= b->room >> 1) return false;
    return remember_for_good(STORES, b, key, 8 * n, defines), SLOT(b, n) = value, true;
  }
  if (may_have_unseen(s, key) || (!defines && !inherits_nothing(b, key))) return false;
  Body before { b->shape, b->proto };
  if (add_property(b, key, value, 0); !SHAPE(b)->flags) remember_for_good(STORES, &before, key, b->shape.word, defines);
  return true;
}
INLINE B is_changeable(const Shape* s) { return !(s->flags & ~(UNIQUE | WATCHED)); }
INLINE B replace_plainly(Body* b, u32 n, V value) { return !PROPERTIES(SHAPE(b))[n].flags && n < b->room >> 1 && (SLOT(b, n) = value, true); }
// Of a key that is new. False if something that the object inherits may have a say.
INLINE B add_plainly(Body* b, Key key, V value, B defines) {
  auto is_writable = [](Body* above, u32 n) -> B { return !(PROPERTIES(SHAPE(above))[n].flags & (ACCESSOR | READ_ONLY)); };
  if (defines ? may_have_unseen(SHAPE(b), key) : !search_chain(R_P(b->proto), key, is_writable, []() -> B { return true; }, []() -> B { return false; })) return false;
  return add_property(b, key, value, 0), true;
}
// The plain cases of `set_slowly` that lead to no memo: a dictionary, an integer or a key on the heap. The object has no elements.
OUTLINE B set_unremembered(Body* b, Key key, V value, B defines) {
  Shape* s = SHAPE(b);
  if (!is_changeable(s) || is_hidden(key)) return false;
  i64 n = find_unless_next(s, key);
  return n < 0 ? add_plainly(b, key, value, defines) : (!is_atom(key) || goes_without_memo(STORES, s, key)) && replace_plainly(b, n, value);
}
// The same under a string of the heap. If the image has the same, it only sets "atom" to that.
INLINE B set_by_text(Body* b, P name, V value, B defines, Key& atom) {
  if (UNLIKELY(!is_changeable(SHAPE(b)))) return false;
  if (i64 n = find_heap_key(SHAPE(b), name); n >= 0) return LIKELY(replace_plainly(b, n, value));
  Key key = key_of(P_V(name));
  if (is_atom(key)) return note_atom(P_V(name), atom = key), false;
  return key & 1 ? set_unremembered(b, key, value, defines) : add_plainly(b, key, value, defines);
}
// From here to `dyn_offer`, they take `value`.
OUTLINE void set_key(V v, Key key, V value, B defines, Site* site) {
  if (is_object(v) && (key != REALM->length_key || TAG(V_P(v)) < ARRAY_TAG)) {
    Body* b = body_of(V_P(v));
    if (Memo* m = find_memo(STORES, b, key); m && m->key == key + UNUSUAL * defines) {
      Answer answer = store_answer(m);
      return (site ? fill(site, m) : void()), store_as(&answer, b, value);
    } else if (static u8 turn; m && defines && ++turn && (is_own(m) ? !PROPERTIES(SHAPE(b))[m->where / 8].flags : !may_have_unseen(SHAPE(b), key))) {
      // An assignment does the same. The two would otherwise take the one memo from each other.
      // Now and then the definition does take it, since the assignment may never come again.
      Answer answer = store_answer(m);
      return store_as(&answer, b, value);
    } else if (!m && HAS_PARTS && TAG(V_P(v)) == OBJECT_TAG && set_first(b, key, value, defines)) return (void)(is_quiet = false);
    // A setter is found where its getter is.
    if (Memo* m = first_memo(READS, LAYOUT(b), key); is_for(m, LAYOUT(b), key + UNUSUAL) && !defines && TAG(V_P(v)) == OBJECT_TAG && !(SHAPE(b)->flags & (EXOTIC | BUILTIN)))
      if (V set = ELEMENT(V_P(value_by(m, b)), 1), given = value; set) return is_quiet = false, (void)enter(V_P(set), v, 1, &given, 0);
    if ((SHAPE(b)->flags & UNIQUE || !is_atom(key)) && TAG(V_P(v)) < ARRAY_TAG && set_unremembered(b, key, value, defines)) return (void)(is_quiet = false);
  }
  set_slowly(v, key, value, defines);
}
// As `set_key`, with no frame for the usual case.
INLINE void set_quickly(V v, Key key, V value, B defines, Site* site) {
  if (LIKELY(has_tag(v, OBJECT_TAG, OBJECT_TAG)) && (!site || site->next)) {
    Body* b = (Body*)(v + 4);
    if (Memo* m = first_memo(STORES, LAYOUT(b), key); LIKELY(is_for(m, LAYOUT(b), key + UNUSUAL * defines)) && (!site || (u8)(site_misses + 1))) {
      u32 where = m->where, offset = is_own(m) ? where : 8 * SHAPE(b)->count;
      site_misses += !!site;
      if (UNLIKELY(offset >= 8 * (b->room >> 1))) return set_key(v, key, value, defines, site);
      if (is_own(m)) return replace_at(R_P(b->slots) + offset, value);
      return STORED(R_P(b->slots) + offset) = value, set_shape(b, where);
    }
  }
  set_key(v, key, value, defines, site);
}
static void dyn_set_at(V v, Site* site, V value) { set_quickly(v, site->answer.key, value, false, site); }
static void dyn_define_at(V v, Site* site, V value) { set_quickly(v, site->answer.key, value, true, site); }
// False unless that is behind all elements of a plain array that stays sparse.
OUTLINE B append_far(P a, u64 index, V value) {
  if (!is_plainly_sparse(P_V(a)) || index <= LEN(a) || index >= 1 << 30 || !is_far(index + 1, LEN(a), shape_of(a)->count)) return false;
  Body* b = body_of(a);
  i64 length = place_of_length(SHAPE(b));
  return index >= (u64)V_i64(SLOT(b, length)) && (SLOT(b, length) = f64_V(index + 1), add_property(b, 2 * index + 1, value, 0), true);
}
// The new length, or 0 if it has done nothing.
static i64 dyn_push_far(V v, V value) {
  u64 length = is_plainly_sparse(v) ? V_i64(FAR_LENGTH(V_P(v))) : 0;
  return length && append_far(V_P(v), length, value) ? length + 1 : 0;
}
OUTLINE B sparse_list_takes(P a, u64 index) {
  if (index != LEN(a)) return index < LEN(a) || takes_far_element(dyn_length(a), LEN(a), shape_of(a)->count, 8);
  u64 length = dyn_length(a);
  return index < 1024 || list_takes(a, index >= length || is_far(length, index + 1, shape_of(a)->count) ? 1 : length - index);
}
OUTLINE void set_computed(V v, V name, V value, B defines) {
  if (u64 n = V_i64(name); V_is_number(name) && has_tag(v, ARRAY_TAG, BYTES_TAG) && n <= LEN(V_P(v)) && (i64)n == V_f64(name)) {
    P a = V_P(v);
    if (!is_list(a) && V_is_number(value)) return n < LEN(a) ? typed_set(a, n, V_f64(value)) : void();
    if (is_list(a) && !(list_flags(a) & ~(UNIQUE | WATCHED)) && (n < LEN(a) || TAG(a) == ARRAY_TAG)) {
      if (n < LEN(a)) return replace_at(DATA(a) + 8 * n, value);
      return list_takes(a, 1) ? (void)(ELEMENT(a, LEN(a)++) = value) : (void)refuse(REFUSED_ROOM, 0, 0);
    }
  } else if (has_tag(v, ARRAY_TAG, ARRAY_TAG) && n - LEN(V_P(v)) < 64 && i64_V(n) == name && !list_flags(V_P(v)) && !is_far_index(n, LEN(V_P(v))) && !outgrows_by_gap(V_P(v), n))
    return list_takes(V_P(v), n + 1 - LEN(V_P(v))) ? (resize(V_P(v), n + 1), (void)(ELEMENT(V_P(v), n) = value)) : (void)refuse(REFUSED_ROOM, 0, 0);
  else if (has_tag(v, ARRAY_TAG, ARRAY_TAG) && i64_V(n) == name && append_far(V_P(v), n, value)) return;
  if (V_is_number(name) && UNLIKELY(is_plainly_sparse(v))) {
    P a = V_P(v);
    u64 index = V_i64(name);
    if (i64 n = i64_V(index) == name && index < 1 << 30 ? find_far(a, index) : -1; n >= 0 && !PROPERTIES(shape_of(a))[n].flags) return replace_at(R_P(body_of(a)->slots) + 8 * n, value);
    if (!sparse_list_takes(a, index)) return (void)refuse(REFUSED_ROOM, 0, 0);
  }
  if (V_is_number(name) && has_tag(v, OBJECT_TAG, OBJECT_TAG) && V_i64(name) == V_f64(name) && !dyn_state(v))
    if (i64 n = find_index(V_P(v), V_i64(name)); n >= 0) return replace_at(R_P(body_of(V_P(v))->slots) + 8 * n, value);
  Key atom = 0;
  if (is_string(name) && name >= HEAP && has_tag(v, OBJECT_TAG, OBJECT_TAG) && set_by_text((Body*)(v + 4), V_P(name), value, defines, atom)) return keep(v);
  Key key = atom ?: to_key(name);
  if (key && !is_atom(key) && has_tag(v, OBJECT_TAG, OBJECT_TAG) && set_unremembered((Body*)(v + 4), key, value, defines)) return;
  if (key) set_quickly(v, key, value, defines, 0);
}
static void dyn_set(V v, V name, V value, B defines) { is_plain_name(name) ? set_quickly(v, name, value, defines, 0) : set_computed(v, name, value, defines); }
static void dyn_offer_at(V v, Site* site, V value) { Quietly {}, dyn_set_at(v, site, value); }
static void dyn_offer(V v, V name, V value) {
  if (LIKELY(!has_tag(name, OBJECT_TAG, ZERO_TAG))) return Quietly {}, dyn_set(v, name, value, false);
  Key key = to_key(name);
  if (key) Quietly {}, set_key(v, key, value, false, 0);
}
static void dyn_delete(V v, V name) {
  Key key = to_key(name);
  if (P a = V_P(v); key_index(key) < 1 << 30 && is_plainly_sparse(v))
    if (i64 n = find_far(a, key >> 1); n >= 0 && !PROPERTIES(shape_of(a))[n].flags) return remove_property(body_of(a), n);
  if (key && (!is_object(v) || dyn_state(v) & (EXOTIC | BUILTIN) || !remove_own(V_P(v), key, true))) hook(ON_DELETE, v, key_value(key));
}
// A method of a class or a literal that is being made. `kind` is 0, or 1 for a getter and 2 for a setter.
static void dyn_member(P o, V name, V f, u32 kind, u32 flags) {
  Key key = own_key(name);
  if (!kind) return put_own(o, key, f, flags);
  i64 n = find_own(o, key);
  V other = n >= 0 && PROPERTIES(shape_of(o))[n].flags & ACCESSOR ? +ELEMENT(V_P(SLOT(body_of(o), n)), 2 - kind) : 0;
  put_accessor(o, key, kind == 1 ? f : other, kind == 1 ? other : f, flags);
}
// `{ ...from }` into a literal that is being made. False if that could run code.
static B dyn_spread(P to, V from) {
  if (!has_tag(from, OBJECT_TAG, OBJECT_TAG) || dyn_state(from) & (EXOTIC | BUILTIN)) return false;
  Body *b = body_of(to), *source = body_of(V_P(from));
  Shape* s = SHAPE(source);
  u32 flags = 0;
  if (HAS_PARTS || s->flags || s->uses != PLAIN_RECORD) {
    if (!HAS_PARTS) record_shape(from);
    for (const Property* p = PROPERTIES(s); p < PROPERTIES(s) + s->count; p++) flags |= p->flags | (p->key && is_hidden(p->key) ? UNLISTED : 0);
  }
  if (flags & ACCESSOR) return false;
  if (!flags && !s->flags && !s->declared && b->shape == REALM->empty_shape && !(b->room & 1)) {
    if (b->room >> 1 < s->count) set_slots(b, alloc_slots(b, s->count + 2), s->count + 2);
    copy_bytes(R_P(b->slots), R_P(source->slots), 8 * s->count), note_stores(R_P(b->slots), 8 * s->count);
    return set_shape(b, source->shape), true;
  }
  for (u32 n = 0; n < s->count; n++) {
    Property p = PROPERTIES(s)[n];
    if (!p.key || p.flags & UNLISTED || is_hidden(p.key)) continue;
    // A key that leads to a successor is new.
    Shape *now = SHAPE(b), *next = now->flags & UNIQUE ? 0 : (Shape*)R_P(now->index);
    if (next && PROPERTIES(next)[now->count].key == p.key && !PROPERTIES(next)[now->count].flags && b->room >> 1 > now->count) SLOT(b, now->count) = SLOT(source, n), set_shape(b, now->index);
    else put_own(to, p.key, SLOT(source, n), 0);
  }
  return true;
}
// One source of Object.assign. False if it is left to the prelude.
static B dyn_assign(P to, V from) {
  Shape* s = record_shape(from);
  Body* source = (Body*)(from + 4);
  for (u32 n = 0; s && n < s->count && !THROWING; n++) {
    Key key = PROPERTIES(s)[n].key;
    // A setter may have changed the source.
    if (UNLIKELY(SHAPE(source) != s) && own_flags(V_P(from), key) & UNLISTED) continue;
    V value = LIKELY(SHAPE(source) == s) ? SLOT(source, n) : get_slowly(V_P(from), key, from);
    if (!THROWING) set_quickly(P_V(to), key, value, false, 0);
  }
  return s;
}
// Object.values or Object.entries, or else undefined.
static V dyn_entries(V o, B with_keys) {
  Shape* s = record_shape(o);
  P out = s ? dyn_array(s->count) : 0;
  for (u32 n = 0; s && n < s->count; n++) {
    V entry[] = { PROPERTIES(s)[n].key, SLOT((Body*)(o + 4), n) }, item = with_keys ? P_V(dyn_list(2, entry)) : entry[1];
    ELEMENT(out, LEN(out)++) = item;
  }
  return P_V(out);
}
// `fields` has the keys of a descriptor, which the prelude's reads put in the memos.
OUTLINE B plan_descriptor(DescriptorPlan* plan, const Body* b, P fields) {
  *plan = {};
  for (u32 n = 0; n < std::size(plan->at); n++) {
    // No other code may ever read these.
    if (Shape* s = SHAPE(b); HAS_PARTS && !s->flags && s->count <= UINT8_MAX && b->proto == REALM->object) {
      i64 at = shape_find(s, ELEMENT(fields, n));
      if (at < 0 ? shape_find(shape_of(R_P(b->proto)), ELEMENT(fields, n)) >= 0 : PROPERTIES(s)[at].flags & ACCESSOR) return false;
      if (at >= 0) plan->present |= 1 << n, plan->at[n] = at;
      continue;
    }
    Memo* m = find_memo(READS, b, ELEMENT(fields, n));
    if (!m || m->key != ELEMENT(fields, n) || (m->where > 8 * UINT8_MAX && m->where != REALM->undefined)) return false;
    if (is_own(m)) plan->present |= 1 << n, plan->at[n] = m->where / 8;
  }
  if (b->proto == REALM->object && shape_of(R_P(b->proto))->flags & GUARDED && !(SHAPE(b)->flags & UNIQUE)) plan->shape = b->shape;
  return true;
}
struct Descriptor { V value, get, set; u32 present, flags; };
enum { GIVES_VALUE = 8, GIVES_GET = 16 };
// False if it is wrong, or if to read it may run code.
INLINE B read_descriptor(Descriptor* d, V from, P fields) {
  Body* b = (Body*)(from + 4);
  if (!has_tag(from, OBJECT_TAG, OBJECT_TAG) || SHAPE(b)->flags & EXOTIC) return false;
  DescriptorPlan* plan = &descriptor_plans[b->shape * SHAPE_FACTOR >> 28];
  if (UNLIKELY(LAYOUT(b) != layout_of(plan->shape, REALM->object)) && !plan_descriptor(plan, b, fields)) return false;
  auto field = [&](u32 n) { return plan->present >> n & 1 ? +SLOT(b, plan->at[n]) : 0; };
  V enumerable = field(0), writable = field(1), configurable = field(2);
  *d = { field(3), field(4), field(5), plan->present, (enumerable != 3) * UNLISTED | (writable != 3) * READ_ONLY | (configurable != 3) * PERMANENT };
  if ((enumerable | writable | configurable) > 3) return false;
  return d->present < GIVES_GET || (!(d->present & (+READ_ONLY | GIVES_VALUE)) && (!d->get || is_function(d->get)) && (!d->set || is_function(d->set)));
}
// Fills in what it leaves as it is. False if the change needs a check.
INLINE B complete_descriptor(Descriptor* d, P o, Key key, i64 at) {
  // An error has a `stack` before its shape does, which is unlisted and has no other attributes.
  constexpr u32 all_else = +READ_ONLY | PERMANENT | GIVES_VALUE;
  if (at < 0) return LIKELY(key != REALM->stack_key) || (d->present & all_else) == all_else;
  u32 old = PROPERTIES(shape_of(o))[at].flags;
  if (old & (PERMANENT | ACCESSOR | +LAZY)) return false;
  if (!(d->present & GIVES_VALUE)) d->value = SLOT(body_of(o), at);
  return d->flags &= d->present | old, true;
}
INLINE void put_described(P o, Key key, const Descriptor& d) { d.present >= GIVES_GET ? put_accessor(o, key, d.get, d.set, d.flags) : put_own(o, key, d.value, d.flags); }
// Object.defineProperty, unless it needs a check or may run code.
static B dyn_define_plainly(P o, V name, V descriptor, P fields) {
  if (TAG(o) >= ARRAY_TAG || dyn_state(P_V(o))) return false;
  Key key = own_key(name);
  i64 at = TAG(o) == OBJECT_TAG ? find_unless_next(shape_of(o), key) : find_own(o, key);
  Descriptor d;
  return read_descriptor(&d, descriptor, fields) && complete_descriptor(&d, o, key, at) && (put_described(o, key, d), true);
}
// Object.defineProperties, if nothing can tell that the descriptors are not all read first. Otherwise it does nothing.
static B dyn_define_all(P o, V all, P fields) {
  Shape* s = TAG(o) >= ARRAY_TAG || shape_of(o)->flags ? 0 : record_shape(all);
  Descriptor read[16];
  Key keys[std::size(read)];
  if (!s || s->count > std::size(read)) return false;
  for (u32 n = 0; n < s->count; n++) {
    Key key = keys[n] = PROPERTIES(s)[n].key;
    if (is_last_index(key) || !read_descriptor(&read[n], SLOT((Body*)(all + 4), n), fields)) return false;
    if (!complete_descriptor(&read[n], o, key, shape_find(shape_of(o), key))) return false;
  }
  for (u32 n = 0; n < s->count; n++) put_described(o, keys[n], read[n]);
  return true;
}

// In units of 32 KB.
static i64 dyn_used_pages(void) { return (HAS_PARTS ? pages_in_use() * PAGE : marked_bytes) >> 15; }
// Likewise, of the buffers that are too large to share a page.
static i64 dyn_buffer_pages(void) {
  u64 pages = 0;
  for (u64 n = first_own_page; n < page_top; n++) pages += page_state[n] == USED && !state.pages[n].size && state.pages[state.pages[n].head].is_bytes;
  return ((pages - enclosed_pages) * PAGE + state.outside_bytes) >> 15;
}
// For each, a number that stands for its key and is negative for a brand, then its value.
static P dyn_private_fields(P o) {
  P out = dyn_array(2 * shape_of(o)->count);
  for (u32 n = 0; n < shape_of(o)->count; n++)
    if (Key key = PROPERTIES(shape_of(o))[n].key; key && is_private(key) && key != gap_key())
      ELEMENT(out, LEN(out)++) = i64_V(LEN(R_P(key)) == PRIVATE_BRAND ? -(i64)key : +key), ELEMENT(out, LEN(out)++) = dyn_own(o, key);
  return out;
}

// Operators

PURE B dyn_same_text(P a, P b) {
  if (TAG(a) != TAG(b)) return false;
  // A BigInt points at its digits.
  if (TAG(a) - BIGINT_TAG < 2u) return str_equals(R_P(UNTYPED(R, a + 4)), R_P(UNTYPED(R, b + 4)));
  return TAG(a) == STRING_TAG && str_equals(a, b);
}
// `f` is the prelude's version, for objects, symbols and BigInts.
static V dyn_operate(P f, V a, V b) {
  V args[] = { a, b };
  return enter(f, 0, 2, args, 0);
}
static V dyn_add(P f, V a, V b) {
  if (is_string(a) && is_string(b)) return P_V(str_add(V_P(a), V_P(b)));
  return has_tag(a, OBJECT_TAG, ZERO_TAG) || has_tag(b, OBJECT_TAG, ZERO_TAG) ? dyn_operate(f, a, b) : add_slow(a, b);
}
