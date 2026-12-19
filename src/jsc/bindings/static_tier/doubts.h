// clang-format off
// The tests of src/parts/doubts.ts. Objects that a plan owns stay on the heap here, and are only marked as dropped.

// As there.
enum Doubted { RESULT, SUBJECT, CALLEE_OF, RETURNED, OPERAND, REACHED };
enum { HAS_KNOWN_CALLERS = 1, CANNOT_RECURSE = 2, IS_UNTESTED = 8, IS_OF_SYSTEM = 16 };
enum PlannedHome { FRAME_HOME, REGION_HOME, CALLER_HOME, COROUTINE_HOME };
struct Planned { u32 depth : 2, home : 2, result : 2, is_written : 2, reg : 24, where; };

struct Possession { R object; Planned site; u64 digest; };
struct Activation {
  u64 fp;
  u32 id, flags, where, depth;
  R coroutine;
  // Of the instruction that it has got to.
  const V* callees;
  u32 calls_at, planned_callee;
  Planned planned;
  B has_called;
  // By the register of the site.
  std::map<u32, WTF::Vector<Possession>> possessions;
};
struct Doubts {
  std::vector<Activation> stack;
  std::map<R, decltype(Activation::possessions)> suspended;
  // Twice the place of its site, plus 1 once it is dropped.
  HashMap<R, u64> owned;
  HashSet<u64> reported;
  // What is left of the origins of all the places where an object has been, and the last place that has ruled some out.
  HashMap<R, std::pair<u32, u32>> origins;
};

RARE void refute(u32 where, const char* what, u64 detail = 0) {
  if (!doubts->reported.add((u64)what << 32 | where).isNewEntry) return;
  int error = errno, fd = getenv("BUN_STATIC_REFUTED") ? open(getenv("BUN_STATIC_REFUTED"), O_WRONLY | O_APPEND | O_CREAT | O_CLOEXEC, 0600) : 2;
  char source[61] {};
  for (u64 n = 0, at; parts.source && n < 60 && (at = parts.source + ((where + n) << parts.is_source_wide)) < program.notes_size; n++) source[n] = std::clamp<u8>(notes[at], ' ', '~');
  dprintf(fd, "refuted\t%s\t%u\t%lu\t%s\n", what, where, detail, source);
  fd == 2 ? die("the compiler has made a mistake") : (void)close(fd);
  errno = error;
}

// Values

// Its bits of MAY.
static u32 may_of(V v) {
  if (V_is_number(v)) return V_f64(v) >= -0x1p31 && V_f64(v) < 0x1p32 && i64_V(f64_i64(V_f64(v))) == v ? 32 | 64 : 64;
  if (!V_is_ref(v)) return 1 << v;
  return is_text(v) ? 128 : is_tagged(v, SYMBOL_TAG, SYMBOL_TAG) ? 256 : is_tagged(v, BIGINT_TAG, ZERO_TAG) ? 512 : is_function(v) ? 2048 : is_object(v) ? 1024 : ~0u;
}
// "kind" is an index of KINDS.
static const char* refute_kind(V v, u32 kind, B is_plain) {
  const struct { u32 tag; R shape, prototype; } kinds[] = { {}, { OBJECT_TAG, 0, REALM->object }, { ARRAY_TAG, 0, REALM->array }, { FUNCTION_TAG },
    { OBJECT_TAG, shapes.tables[0], parts.map_prototype }, { OBJECT_TAG, shapes.tables[1], parts.set_prototype },
    { OBJECT_TAG, shapes.tables[2], parts.weak_map_prototype }, { OBJECT_TAG, shapes.tables[3], parts.weak_set_prototype },
    { OBJECT_TAG, shapes.regexp, parts.regexp_prototype }, { OBJECT_TAG, shapes.promise, parts.promise_prototype }, { OBJECT_TAG, shapes.generator }, { OBJECT_TAG, shapes.async_generator } };
  if (!kind || kind >= std::size(kinds)) return 0;
  auto [tag, shape, prototype] = kinds[kind];
  // See "dyn_distrust_patterns".
  if (SHORT_TAG(v) != tag || (shape && ~shape && !begins_like(v, shape))) return "kind";
  if (!is_plain || tag == FUNCTION_TAG) return 0;
  Shape* s = shape_of(V_P(v));
  if (prototype && body_of(V_P(v))->proto != prototype) return "plain: prototype";
  if (tag == ARRAY_TAG && s->flags & (READ_ONLY | PERMANENT | CLOSED | FIXED_LENGTH | ODD)) return "plain: attributes";
  for (auto [key, flags] : std::span(PROPERTIES(s), std::min(s->count, 64u)))
    if (key && flags & ACCESSOR) return "plain: accessor";
    // The program may have added one that is listed.
    else if (int n = key && kind != 1 && prototype && !is_hidden(key) ? shape_find(shape_of(R_P(prototype)), key) : -1; n >= 0 && PROPERTIES(shape_of(R_P(prototype)))[n].flags & UNLISTED) return "plain: hidden method";
  if (Shape* above = s->count > 64 && kind != 1 && prototype ? shape_of(R_P(prototype)) : nullptr)
    for (auto [key, flags] : std::span(PROPERTIES(above), above->count)) if (key && flags & UNLISTED && !is_hidden(key) && shape_find(s, key) >= 0) return "plain: hidden method";
  return 0;
}
OUTLINE V part_doubt(V v, V known, V where) {
  static const char* const names[] = { "type of result", "type of subject", "type of callee", "type of return", "type of operand", "reached" };
  if (!(may_of(v) & known & 0xffff)) refute(where, names[known >> 24], may_of(v));
  else if (const char* what = is_object(v) ? refute_kind(v, known >> 16 & 31, known >> 21 & 1) : 0) refute(where, what, known >> 16 & 31);
  if (u64 mark = on_heap(v) ? doubts->owned.get(v) : 0; mark & 1) refute(mark / 2, "used after its drop", where);
  return 0;
}
// The solver has one name for an object, wherever that goes. So this notices a lost flow or escape, even if no type is wrong.
OUTLINE V part_doubt_origins(V v, V origins, V where) {
  if (!is_object(v)) return 0;
  auto entry = doubts->origins.add(v, std::pair<u32, u32>(origins, where));
  auto& [left, last] = entry.iterator->value;
  if (!(left & origins)) return refute(where, left & 1 || origins & 1 ? "escape" : "flow", last), 0;
  if (left & ~origins) left &= origins, last = where;
  // A fuzzer counts these, to see that its objects do not just escape.
  static B counts = getenv("BUN_STATIC_CONFIRM");
  if (counts && !entry.isNewEntry && !(origins & 1) && doubts->reported.add(where + 1).isNewEntry) dprintf(1, "\1");
  return 0;
}
// See RECHECK of optimize.ts.
OUTLINE V part_doubt_same(V assumed, V actual, V what) {
  if (assumed != actual) dprintf(2, "refuted\t%s\t%#lx is %#lx at %p\n", what ? what > 1 ? "range" : "rewrite" : "load", assumed, actual, __builtin_return_address(0)), die("the compiler has made a mistake");
  return 0;
}
OUTLINE V part_doubt_struct(V v, V number, V where) {
  if (is_object(v) && type_of_value(v) >> STRUCT_SHIFT != number) refute(where, "struct", number);
  return 0;
}
// As in src/parts/outline.ts.
constexpr u32 FIRST_FUNCTION = 2048;
static_assert(sizeof(State::functions) / sizeof(void*) < FIRST_FUNCTION);
// A list of ids ends with undefined. A built-in has that of its shortcut, or else 0.
static B lists(const V* ids, auto is_wanted) {
  for (; *ids; ids++) if (is_wanted(V_i64(*ids))) return true;
  return false;
}
OUTLINE V part_doubt_function(V f, V ids, V where) {
  if (!is_function(f)) return 0;
  B is_builtin = !is_in_part(INFO(f)->direct + 1);
  auto is_it = [&](u32 id) { return id >= FIRST_FUNCTION ? !is_builtin && id == id_of_callee(f) : is_builtin && (!id || INFO(f)->direct == (u64)state.functions[id - 1] || id == shortcut_of(f)); };
  if (!lists((V*)ids, is_it)) refute(where, is_builtin ? "function: a built-in" : "function", is_builtin ? 0 : INFO(f)->from());
  return 0;
}
// See src/parts/guards.ts. Unlike the rest, these are for ordinary builds.
OUTLINE V guard_slowly(V v, V known, V ids) {
  B holds = may_of(v) & known & 0xffff
    && (is_function(v) ? lists((V*)ids, [=](u32 id) { return id == id_of_callee(v); }) : !is_object(v) || !refute_kind(v, known >> 16 & 31, known >> 21));
  return holds ? 0 : end_by_fact(__builtin_return_address(0), "the program has a value that its build ruled out. Build it with --without solver");
}
static V part_guard(V v, V known, V ids) {
  if (u32 kind = known >> 16 & 31; known & 1024 && (kind - 4 < 4 ? is_standard(v, Receiver(kind - 4)) : kind == 2 ? is_standard(v, A_LIST) : kind == 8 && is_standard(v, A_PATTERN))) return 0;
  if (known & 128 && is_text(v)) return 0;
  TAIL guard_slowly(v, known, ids);
}
// The claim is 0 for a key that is absent, or else the slot plus 1, above bits for a store and for slots in place.
OUTLINE V part_doubt_key(V v, V key, V claim, V where) {
  if (v < 2 || (!claim && !is_object(v))) return 0;
  for (P o = V_P(v); !claim && o; o = R_P(body_of(o)->proto))
    if (shape_of(o)->flags & EXOTIC || shape_find(shape_of(o), key) >= 0) refute(where, "absent");
  if (!claim) return 0;
  i64 slot = is_tagged(v, OBJECT_TAG, OBJECT_TAG) ? shape_find(shape_of(V_P(v)), key) : -1;
  if (slot + 1 != claim >> 2) refute(where, "slot", slot + 1);
  else if (PROPERTIES(shape_of(V_P(v)))[slot].flags & (ACCESSOR | (claim & 2 ? READ_ONLY : 0))) refute(where, "slot: attributes");
  else if (claim & 1 && BODY(v)->slots != v + 20) refute(where, "slot: in place");
  return 0;
}

// Ownership

// Its size, below a hash of what it holds.
static u64 digest_of_possession(P o) {
  u32 size = 0, hash = 0;
  if (is_dynamic(o)) each_reference(o, [&](V v) { size++, hash = mix(v + hash); });
  return (u64)hash << 32 | size;
}
// At its drop, or when it goes to the caller.
static void examine(Possession p) {
  if (!p.site.is_written && digest_of_possession(R_P(p.object)) != p.digest) refute(doubts->owned.get(p.object) / 2, "was written", p.site.where);
}
static void drop_possessions(WTF::Vector<Possession>& all) {
  for (Possession p : all) examine(p), doubts->owned.find(p.object)->value |= 1;
  all.clear();
}
static void possess(Activation& a, R object, u32 is_written = 0) {
  Planned site = a.planned;
  site.is_written |= is_written, a.possessions[site.reg].append({ object, site, digest_of_possession(R_P(object)) });
}
static void end_activation(B suspends) {
  Activation a = std::move(doubts->stack.back());
  doubts->stack.pop_back();
  for (auto& [reg, all] : a.possessions)
    if (u32 home = all.size() ? all[0].site.home : FRAME_HOME; home == CALLER_HOME && a.depth) for (Possession p : all) examine(p), possess(doubts->stack.back(), p.object, p.site.is_written);
    else if (home == COROUTINE_HOME && suspends) doubts->suspended[a.coroutine][reg] = std::move(all);
    else drop_possessions(all);
}
// Those below have ended with an exception.
static Activation* activation_at(u64 fp) {
  auto& stack = doubts->stack;
  while (stack.size() && stack.back().fp < fp) end_activation(false);
  return stack.size() && stack.back().fp == fp ? &stack.back() : nullptr;
}
#define OWN_ACTIVATION (*activation_at(*(u64*)__builtin_frame_address(0)))
// In front of the site. With a callee of 1, at the head of its loop.
OUTLINE V part_doubt_site(V walked, V bits, V where, V callee) {
  Activation& a = OWN_ACTIVATION;
  auto site = std::bit_cast<Planned>(where << 32 | bits);
  // Only a loop over a plain array calls the copy of a callback.
  if (site.depth != a.depth || (walked && !is_standard(walked, A_LIST))) return 0;
  if (callee == 1 || site.home == FRAME_HOME || site.home == COROUTINE_HOME) drop_possessions(a.possessions[site.reg]);
  if (callee != 1) a.planned = site, a.planned_callee = callee, a.has_called = false;
  return 0;
}
// Behind it, or in a handler. The plan of a call only holds if that goes to a built-in, which makes the result itself.
OUTLINE V part_doubt_made(V v, V subject, V callee) {
  Activation& a = OWN_ACTIVATION;
  B is_ordinary = !is_object(subject) || subject < HEAP || (has_shape(subject, shapes.cursor) && is_object(v) && body_of(V_P(v))->proto == REALM->object);
  for (Receiver kind : { A_MAP, A_SET, A_LIST, A_PATTERN }) is_ordinary |= is_standard(subject, kind);
  // A method of strings returns what a hook of its pattern does.
  is_ordinary &= !(is_text(subject) && a.has_called);
  B is_made = v != subject && is_ordinary && (!callee || (is_function(callee) && !is_in_part(INFO(callee)->direct + 1) && callee < HEAP));
  if (a.planned.reg && !a.planned_callee && is_made && on_heap(v) && !is_text(v) && !is_tagged(v, I8_TAG, BYTES_TAG))
    v >= first_own() && doubts->owned.add(v, 2ul * a.planned.where).isNewEntry ? possess(a, v) : refute(a.planned.where, "is not new");
  return a.planned = {}, a.planned_callee = 0;
}

// Calls

OUTLINE V part_doubt_calls(V ids, V where) {
  Activation& a = OWN_ACTIVATION;
  return a.callees = (V*)ids, a.calls_at = where, 0;
}
OUTLINE UNSANITIZED V part_doubt_entry(V coroutine, V id, V flags, V where) {
  if (!doubts) doubts = new Doubts;
  u64 *own = *(u64**)__builtin_frame_address(0), *fp = own;
  auto is_frame = [&] { return has_own_caller(fp); };
  while (is_frame() && !is_in_part(return_address(fp))) fp = (u64*)*fp;
  Activation *caller = activation_at(is_frame() ? *fp : HEAP), a { (u64)own, (u32)id, (u32)flags, (u32)where, 0, (R)coroutine };
  const V* ids = caller ? (caller->has_called = true, caller->callees) : nullptr;
  // What a built-in calls is not listed, and an async function runs its own frame.
  // The prelude leaves some of its work to the system library.
  B is_helper = flags & IS_OF_SYSTEM && fp != own && ids && !*ids && !(caller->flags & IS_OF_SYSTEM);
  if (ids && !is_helper && !(coroutine && caller->id == id) && !lists(ids, [&](u32 n) { return n == id || n < FIRST_FUNCTION; })) refute(caller->calls_at, *ids ? "callees" : "runs no code", where);
  if (flags & HAS_KNOWN_CALLERS && !(caller && caller->flags & IS_UNTESTED) && !(ids && ids[0] == i64_V(id) && !ids[1])) refute(where, "known callers", caller ? caller->where : 0);
  if (flags & CANNOT_RECURSE) for (u64 size = doubts->stack.size(), n = 1; n <= i64_min(size, 64); n++) if (doubts->stack[size - n].id == id) refute(where, "has recursed");
  if (caller && caller->planned_callee == id && !coroutine) a.depth = caller->planned.result;
  if (auto kept = doubts->suspended.extract(coroutine)) a.possessions = std::move(kept.mapped());
  return doubts->stack.push_back(std::move(a)), 0;
}
// What a function has made before its frame goes with that.
OUTLINE V part_doubt_frame(V coroutine) {
  for (auto& [reg, all] : OWN_ACTIVATION.possessions) if (all.size() && all[0].site.home == COROUTINE_HOME) doubts->suspended[coroutine][reg] = std::exchange(all, {});
  return 0;
}
OUTLINE V part_doubt_exit(V suspends) { return (void)OWN_ACTIVATION, end_activation(suspends), 0; }

// Behind the marking of a collection. These tables keep nothing alive.
RARE void settle_doubts(Marker& m) {
  auto sweep = [&](auto& possessions) { for (auto& [reg, all] : possessions) all.removeAllMatching([&](Possession p) { return m.is_dead(p.object); }); };
  std::erase_if(doubts->suspended, [&](auto& entry) { return sweep(entry.second), m.is_dead(entry.first); });
  for (Activation& a : doubts->stack) sweep(a.possessions);
  doubts->origins.removeIf([&](auto& entry) { return m.is_dead(entry.key); });
  doubts->owned.removeIf([&](auto& entry) { return m.is_dead(entry.key); });
  if (m.is_young() || !getenv("BUN_STATIC_REFUTED")) return;
  // An escape that this run never reads. The stack may keep a few by accident.
  HashMap<u64, u32> counts;
  for (u64 mark : doubts->owned.values()) if (mark & 1 && ++counts.add(mark, 0).iterator->value == 20) refute(mark / 2, "suspect: still reachable");
}
