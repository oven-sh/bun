// clang-format off
// How an open program, or one in parts, keeps its promises and what waits for them. A program under load has more of those than of anything else.
//
// A promise is an object with one slot. Its state is in "marks", the low bits of where a packed object has the number of its struct.
// Once it has settled, the slot has the value or the reason. Until then it has the reactions, and the first of those mostly takes no cell.
// Only generated code runs a reaction, or steps.h. src/open/promises.ts and runtime/open/reactions.js have the same numbers.

enum : u32 { IS_PENDING = 1, IS_FULFILLED, IS_REJECTED, STATE_MARKS = 3, IS_PAIR = 16, KIND_MARKS = 28, HAS_WAITER = 32, IS_HANDLED = 64, IS_COPIED = 128 };
// The kinds of reactions. The target is a function without parameters, a sink, the next promise, or the record of Promise.all and the like.
// A pair also has a detail: the handler, or the position of an item. A promise has it as two halves, where its slot was when it was made.
enum : u32 { CALLS = 4, FOLLOWS = 8, IN_RECORD = 12, HANDLES_VALUE = 16, HANDLES_ERROR = 20, HANDLES_EITHER = 24, ARRIVES = 28 };
static_assert(2 * IS_COPIED == STRUCT_BIAS);
struct Reaction { u32 kind; V target, detail; };
// With the target on top, the slot passes for a number. The waiter is that of runtime/open/traces.js.
constexpr u32 DETAIL_AT = 20, TARGET_AT = 24, WAITER_AT = 28;

// These take a record too.
INLINE u32 marks_of(V promise) { return (u32)HEADER(promise) >> STRUCT_SHIFT; }
INLINE void add_marks(V promise, u32 added) { HEADER(promise) |= added << STRUCT_SHIFT; }
INLINE void replace_marks(V promise, u32 all, u32 added) { HEADER(promise) = (HEADER(promise) & ~(all << STRUCT_SHIFT)) | added << STRUCT_SHIFT; }
INLINE u32 outcome_of(V promise) { return marks_of(promise) & STATE_MARKS; }
INLINE u32 kind_of_reaction(V promise) { return marks_of(promise) & KIND_MARKS; }
INLINE B is_pending(V promise) { return outcome_of(promise) == IS_PENDING; }
INLINE B is_fulfilled(V promise) { return outcome_of(promise) == IS_FULFILLED; }
INLINE B is_rejected(V promise) { return outcome_of(promise) == IS_REJECTED; }

// Takes any cell.
INLINE B is_promise(V v) { return check_alive(v), has_tag(v, OBJECT_TAG, OBJECT_TAG) && !is_packed(V_P(v)) && outcome_of(v); }
#define PROMISED(promise) FIELD(promise, 0)
// It is copied if the engine has subscribed, which then reports its rejection.
INLINE u32 handling_of(V promise) { return marks_of(promise) & (IS_HANDLED | IS_COPIED); }
// It is neither rejected nor waited for.
INLINE B is_vacant(V promise) { return LIKELY((marks_of(promise) & (KIND_MARKS | STATE_MARKS)) < IS_REJECTED); }

// For whatever goes through the heap: whether an object has references outside of its slots, and where.
constexpr u32 FIELD_BITS = PACKED_BITS | (IS_PAIR | HAS_WAITER) << STRUCT_SHIFT;
INLINE B has_fields(P o) { return UNLIKELY(HEADER(o) & FIELD_BITS); }
struct FieldRange { u32 start, values, halves; };
INLINE FieldRange range_of_fields(P o) {
  if (HEADER(o) & PACKED_BITS) return { declaration_for(o).start, declaration_for(o).values, declaration_for(o).halves };
  u32 kind = kind_of_reaction(P_V(o)), start = kind == ARRIVES ? TARGET_AT : kind & IS_PAIR ? DETAIL_AT : WAITER_AT;
  return { start, 0, (WAITER_AT - start) / 4 + !!(marks_of(P_V(o)) & HAS_WAITER) };
}
// Takes any cell.
INLINE std::span<R> halves_of_promise(P o) { return is_promise(P_V(o)) ? std::span((R*)(o + range_of_fields(o).start), range_of_fields(o).halves) : std::span<R>(); }

// A job is a function without parameters, or a record.

INLINE void store_with_card(auto& slot, V v) { UNTYPED(V, &slot) = v, note_card(&slot); }
INLINE void append_job_to(P jobs, V job) { store_with_card(ELEMENT(jobs, LEN(jobs)++), job); }
// As `make_room`, so that the usual case saves no registers.
template<auto f, typename... Arguments> [[clang::preserve_most]] OUTLINE void call_preserving(Arguments... values) {
#if defined(__aarch64__)
  asm volatile("" : : : "x19");
#endif
  f(values...);
}
// A queue that is never empty wanders through its storage, so a short one would have to move every few jobs.
INLINE void grow_jobs(P jobs) {
  u64 count = i64_max(LEN(jobs) + 1, EXTRA(jobs) & SHIFTED ? 128 : 0);
  // That only blanks what comes behind so many.
  array_grow(jobs, count, 8), memset(DATA(jobs) + 8ul * LEN(jobs), 0, 8 * (count - LEN(jobs)));
}
INLINE void queue_job(V job) {
  P jobs = R_P(program.jobs);
  if (UNLIKELY(LEN(jobs) >= EXTRA(jobs) >> 2)) clear_spare_registers(), call_preserving<grow_jobs>(jobs);
  append_job_to(jobs, job);
}

// Any other reaction is a record, with its kind in its marks. Those of a promise form a ring, of which it has the last.
// As a job, a record has the outcome in its marks, and the value in place of its link. Only a long one has a second handler and a context,
// and one that calls has no detail.

enum { REACTION_LINK, REACTION_VALUE = 0, REACTION_TARGET, REACTION_DETAIL, REACTION_TO_ERROR, REACTION_CONTEXT };
#define RECORDED(record, n) STORED((record) + 8 + 8 * (n))
template<typename... Values> INLINE V new_reaction(u32 own_marks, Values... values) {
  constexpr u32 size = 8 + 8 * sizeof...(values);
  u32 bin = bin_of(size);
  P cell = R_P(dropped_boxes[bin]);
  if (cell) dropped_boxes[bin] = UNTYPED(R, cell + 8), note_card(cell);
  else {
    if (UNLIKELY(!has_cell(BINS + bin))) clear_spare_registers(), call_preserving<next_run>(BINS + bin, (u32)AMID_OBJECT);
    cell = take_from_run(BINS + bin);
  }
  HEADER(cell) = CELL_TAG | own_marks << STRUCT_SHIFT, LEN(cell) = sizeof...(values);
  return with(values...)(cell + 8), P_V(cell);
}
INLINE B is_long_reaction(V record) { return LEN(record) > REACTION_CONTEXT; }
INLINE void drop_reaction(V record, B is_long = false) { is_long ? drop_box(record, 16 + 8 * REACTION_CONTEXT) : drop_box(record, 16 + 8 * REACTION_DETAIL); }
INLINE Reaction reaction_in(V record) { return { kind_of_reaction(record), RECORDED(record, REACTION_TARGET), LEN(record) > REACTION_DETAIL ? +RECORDED(record, REACTION_DETAIL) : 0 }; }
INLINE V record_for(Reaction r, V link) { return r.kind == CALLS ? new_reaction(CALLS, link, r.target) : new_reaction(r.kind, link, r.target, r.detail); }
// It may have no next promise.
INLINE Reaction reaction_with(V next, V on_value, V on_error, V context, u32 kind = HANDLES_VALUE) {
  if (!context && next) {
    if (on_error < 2) { if (is_callable(on_value)) return { kind, next, on_value }; }
    else if (on_value < 2 && is_callable(on_error)) return { HANDLES_ERROR, next, on_error };
  }
  return { IN_RECORD, new_reaction(kind, 0ul, next, on_value, on_error, context), 0 };
}

// What a pending promise has in itself.
INLINE Reaction own_reaction(V promise) {
  u32 kind = kind_of_reaction(promise);
  if (!(kind & IS_PAIR)) return { kind, PROMISED(promise), 0 };
  return { kind, UNTYPED(R, promise + TARGET_AT), kind == ARRIVES ? i64_V(UNTYPED(u32, promise + DETAIL_AT)) : +UNTYPED(R, promise + DETAIL_AT) };
}
INLINE void set_own_reaction(V promise, Reaction r, u32 added = 0) {
  if (r.kind == ARRIVES) UNTYPED(u32, promise + DETAIL_AT) = V_i64(r.detail);
  else if (r.kind & IS_PAIR) UNTYPED(R, promise + DETAIL_AT) = r.detail, note_card(V_P(promise) + DETAIL_AT);
  else if (r.kind == IN_RECORD) UNTYPED(V, &RECORDED(r.target, REACTION_LINK)) = r.target;
  if (r.kind & IS_PAIR) UNTYPED(R, promise + TARGET_AT) = r.target, note_card(V_P(promise) + TARGET_AT);
  else store_with_card(PROMISED(promise), r.target);
  add_marks(promise, r.kind | added);
}
// These have no kind if there is none.
INLINE Reaction first_reaction(V promise) { return kind_of_reaction(promise) == IN_RECORD ? reaction_in(RECORDED(PROMISED(promise), REACTION_LINK)) : own_reaction(promise); }
INLINE Reaction last_reaction(V promise) { return kind_of_reaction(promise) == IN_RECORD ? reaction_in(PROMISED(promise)) : own_reaction(promise); }
static void each_reaction(V promise, auto visit) {
  if (kind_of_reaction(promise) != IN_RECORD) return kind_of_reaction(promise) ? visit(own_reaction(promise)) : void();
  V last = PROMISED(promise), at = last;
  do visit(reaction_in(at = RECORDED(at, REACTION_LINK)));
  while (at != last);
}
// The last record of a promise that has a reaction.
INLINE V ring_of(V promise) {
  if (kind_of_reaction(promise) == IN_RECORD) return PROMISED(promise);
  V record = record_for(own_reaction(promise), 0);
  return replace_marks(promise, KIND_MARKS, 0), set_own_reaction(promise, { IN_RECORD, record, 0 }), record;
}
// Takes the record behind this one out of the ring.
static V remove_reaction(V promise, V before) {
  V record = RECORDED(before, REACTION_LINK);
  if (record == before) return replace_marks(promise, KIND_MARKS, 0), PROMISED(promise) = 0, record;
  if (record == PROMISED(promise)) PROMISED(promise) = before;
  return RECORDED(before, REACTION_LINK) = +RECORDED(record, REACTION_LINK), record;
}
// In parts, the last reaction of a promise that the loader watches is a mark. The next one takes its place.
INLINE B has_lead_mark(V promise) { return UNLIKELY(last_reaction(promise).target == parts.helpers[LEAD_MARK]) && last_reaction(promise).kind == CALLS; }
RARE void remove_lead_mark(V promise) {
  V last = ring_of(promise), before = last;
  while (RECORDED(before, REACTION_LINK) != last) before = RECORDED(before, REACTION_LINK);
  remove_reaction(promise, before), queue_job(parts.helpers[ANNOUNCE_LEAD]);
}

// Settling

INLINE V as_job(V record, u32 outcome, V value) { return store_with_card(RECORDED(record, REACTION_VALUE), value), add_marks(record, outcome), record; }
INLINE V job_of_record(V record, u32 outcome, V value) {
  if (kind_of_reaction(record) != CALLS) return as_job(record, outcome, value);
  V f = RECORDED(record, REACTION_TARGET);
  return drop_box(record, 16 + 8 * REACTION_TARGET), f;
}
// One that comes in a record does not call.
INLINE V job_for(Reaction r, u32 outcome, V value) {
  return r.kind == CALLS ? r.target : r.kind == IN_RECORD ? as_job(r.target, outcome, value) : new_reaction(r.kind | outcome, value, r.target, r.detail);
}
INLINE void set_outcome(V promise, u32 outcome, V value) { store_with_card(PROMISED(promise), value), replace_marks(promise, STATE_MARKS | KIND_MARKS | HAS_WAITER, outcome); }
OUTLINE V conclude_ring(V promise, u32 outcome, V value) {
  V last = PROMISED(promise), next = RECORDED(last, REACTION_LINK), at;
  set_outcome(promise, outcome, value);
  do at = std::exchange(next, RECORDED(next, REACTION_LINK)), queue_job(job_of_record(at, outcome, value));
  while (at != last);
  return 0;
}
OUTLINE V conclude_with_records(V promise, u32 outcome, V value) {
  if (kind_of_reaction(promise) == IN_RECORD) {
    V last = PROMISED(promise);
    if (RECORDED(last, REACTION_LINK) != last || !is_long_reaction(last)) TAIL conclude_ring(promise, outcome, value);
    return set_outcome(promise, outcome, value), queue_job(as_job(last, outcome, value)), 0;
  }
  auto [kind, target, detail] = own_reaction(promise);
  return set_outcome(promise, outcome, value), queue_job(new_reaction(kind | outcome, value, target, detail)), 0;
}
template<auto queue = queue_job> INLINE V conclude(V promise, u32 outcome, V value) {
  if (kind_of_reaction(promise) > CALLS) return conclude_with_records(promise, outcome, value);
  B calls = kind_of_reaction(promise);
  V f = PROMISED(promise);
  if (set_outcome(promise, outcome, value); calls) queue(f);
  return 0;
}

// Subscribing

INLINE void subscribe_to_vacant(V promise, Reaction r) {
  is_fulfilled(promise) ? add_marks(promise, IS_HANDLED), queue_job(job_for(r, IS_FULFILLED, PROMISED(promise))) : set_own_reaction(promise, r, IS_HANDLED);
}
INLINE void add_to_ring(V promise, Reaction r) {
  V last = ring_of(promise), first = RECORDED(last, REACTION_LINK);
  V record = r.kind == IN_RECORD ? store_with_card(RECORDED(r.target, REACTION_LINK), first), r.target : record_for(r, first);
  store_with_card(RECORDED(last, REACTION_LINK), record), store_with_card(PROMISED(promise), record);
}
// Returns whether it comes behind others. The promise does not count as handled for that.
OUTLINE B add_reaction(V promise, u32 kind, V target, V detail) {
  if (!is_pending(promise)) return queue_job(job_for({ kind, target, detail }, outcome_of(promise), PROMISED(promise))), false;
  B has_others = kind_of_reaction(promise);
  if (has_lead_mark(promise)) remove_lead_mark(promise);
  return kind_of_reaction(promise) ? add_to_ring(promise, { kind, target, detail }) : set_own_reaction(promise, { kind, target, detail }), has_others;
}

// The items of Promise.all or the like share a record, which has the promise until that is resolved. Its marks are its kind. That of a race ends with the context.
enum Gathering { GATHERS_VALUES, GATHERS_OUTCOMES, GATHERS_ERRORS, GATHERS_NOTHING };
enum { GATHERED_PROMISE, GATHERED_CONTEXT, GATHERED_LIST, GATHERED_LEFT };
INLINE V new_gathering(V promise, V context, V list, u32 count, u32 kind) {
  return kind == GATHERS_NOTHING ? new_reaction(kind, promise, context) : new_reaction(kind, promise, context, list, f64_V(count));
}
// Returns whether any are left.
static B dyn_count_items(V gathering, i64 added) { return (UNTYPED(V, &RECORDED(gathering, GATHERED_LEFT)) = f64_V(V_f64(RECORDED(gathering, GATHERED_LEFT)) + added)) != f64_V(0); }
// Returns the promise, the first time.
static V dyn_end_gathering(V gathering) {
  if (LEN(gathering) > GATHERED_LIST) RECORDED(gathering, GATHERED_LIST) = 0;
  V promise = RECORDED(gathering, GATHERED_PROMISE);
  return RECORDED(gathering, GATHERED_PROMISE) = 0, RECORDED(gathering, GATHERED_CONTEXT) = 0, promise;
}

// For the prelude. Those that subscribe return what "add_reaction" does.

INLINE V promise_only(V v) { return LIKELY(is_promise(v)) ? v : (dead_code(), 0); }
// Takes a new object, and NEW_PROMISE.
static void dyn_make_promise(P o, P model) {
  Body* b = body_of(o);
  u32 count = shape_of(model)->count;
  if (HEADER(o) != OBJECT_TAG || b->shape != REALM->empty_shape || !b->room || b->room & 1) dead_code();
  if (b->room >> 1 < count) set_slots(b, alloc(8 * count, OF_VALUES), count), shape_of(R_P(b->proto))->expected = count;
  for (u32 n = 0; n < count; n++) SLOT(b, n) = 0;
  set_shape(b, body_of(model)->shape), add_marks(P_V(o), IS_PENDING);
}
static void pass_context_to_first(V promise);
INLINE void pass_context_behind(V promise) { if (kind_of_reaction(promise) && program.has_system) pass_context_to_first(promise); }
OUTLINE void settle_in_context(V promise, u64 fails, V value) { pass_context_to_first(promise), conclude(promise, fails ? IS_REJECTED : IS_FULFILLED, value); }
static void dyn_settle(V promise, u64 fails, V value) {
  if (kind_of_reaction(promise_only(promise)) && program.has_system) TAIL settle_in_context(promise, fails, value);
  conclude(promise, fails ? IS_REJECTED : IS_FULFILLED, value);
}
INLINE B handle_with(V promise, Reaction r) {
  if (is_vacant(promise_only(promise))) return subscribe_to_vacant(promise, r), false;
  return add_marks(promise, IS_HANDLED), add_reaction(promise, r.kind, r.target, r.detail);
}
static B dyn_subscribe(V promise, V f) { return handle_with(promise, { CALLS, f, 0 }); }
static B dyn_follow(V promise, V sink) { return handle_with(promise, { FOLLOWS, sink, 0 }); }
OUTLINE B handle_with_record(V promise, V next, V on_value, V on_error, V context) {
  return handle_with(promise, { IN_RECORD, new_reaction(HANDLES_VALUE, 0ul, next, on_value, on_error, context), 0 });
}
static B dyn_then(V promise, V next, V on_value, V on_error, V context) {
  if (LIKELY(!context)) {
    if (on_error < 2 && is_callable(on_value)) return handle_with(promise, { HANDLES_VALUE, next, on_value });
    if (on_value < 2 && is_callable(on_error)) return handle_with(promise, { HANDLES_ERROR, next, on_error });
  }
  TAIL handle_with_record(promise, next, on_value, on_error, context);
}
// Its value is the promise that it has yet to subscribe to.
static void dyn_follow_later(V promise, V sink) { queue_job(new_reaction(FOLLOWS | +IS_PENDING, promise, sink, 0ul)); }
// Takes such a job, which is queued again as the reaction if the promise is fulfilled. Returns whether it is.
static B dyn_follow_fulfilled(V job) {
  V promise = RECORDED(job, REACTION_VALUE);
  if (!is_fulfilled(promise)) return false;
  return add_marks(promise, IS_HANDLED), replace_marks(job, STATE_MARKS, 0), queue_job(as_job(job, IS_FULFILLED, PROMISED(promise))), true;
}
// The loop over the items counts as one of them.
static V dyn_gathering(V promise, V context, V list, u64 kind) { return new_gathering(promise, context, list, 1, kind); }
static B dyn_gather(V promise, V gathering, u64 at) {
  if (LEN(gathering) > GATHERED_LEFT) dyn_count_items(gathering, 1);
  return handle_with(promise, { ARRIVES, gathering, i64_V(at) });
}
// Moves the first reaction.
static B dyn_pass_reaction(V from, V to) {
  if (!kind_of_reaction(promise_only(from))) return false;
  V record = remove_reaction(from, ring_of(from));
  auto [kind, target, detail] = is_long_reaction(record) ? Reaction { IN_RECORD, record, 0 } : reaction_in(record);
  return add_reaction(promise_only(to), kind, target, detail);
}
