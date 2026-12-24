// clang-format off
// A static promise and its copy in the engine each keep their own reactions. One of the static ones is a job that settles the copy.
// The copy's then go into the queue among the static ones that follow, in the order in which they were all added.

// What a reaction is known by while it waits. The first may have no cell yet.
constexpr u64 FIRST_REACTION = 1;
static u64 mark_of(JSC::JSPromiseReaction* reaction) { return reaction->next() ? (u64)reaction : FIRST_REACTION; }
static JSC::JSPromiseReaction* latest_reaction(JSC::JSPromise* promise) { return uncheckedDowncast<JSC::JSPromiseReaction>(promise->payloadCell()); }

// Static code has added a reaction to the promise of this id.
static void host_note_reaction(u64 id) {
  auto* copy = pending_promise(peek_at_wrapper(id));
  if (!copy) return;
  u64 latest = copy->hasInlineReaction() ? FIRST_REACTION : copy->payloadCell() ? mark_of(latest_reaction(copy)) : 0;
  auto& runs = BRIDGE.static_reactions.add(table_key(id), WTF::Vector<Bridge::Run, 1>()).iterator->value;
  if (runs.isEmpty() || runs.last().behind != latest) runs.append({ latest, 0 });
  runs.last().length++;
}
// For each reaction of the copy, how many static ones come before it. Empty if there are none.
static WTF::Vector<u64, 8> places_of_reactions(JSC::JSPromise* copy, i32 id) {
  auto runs = BRIDGE.static_reactions.take(table_key(id));
  WTF::Vector<u64, 8> places;
  if (runs.isEmpty()) return places;
  if (copy->hasInlineReaction()) places.append(FIRST_REACTION);
  else for (auto* reaction = latest_reaction(copy); reaction; reaction = reaction->next()) places.append(mark_of(reaction));
  places.reverse();
  u64 previous = 0, count = 0, at = 0;
  for (u64& place : places) {
    if (at < runs.size() && runs[at].behind == previous) count += runs[at++].length;
    previous = std::exchange(place, count);
  }
  return places;
}

// Resolving would look for `then` once more.
static void settle_copy(JSC::JSPromise* copy, B is_fulfilled, JSValue value) { is_fulfilled ? copy->fulfill(copy->vm(), value) : copy->reject(copy->vm(), value); }
// Moves the microtasks that follow the first so many to their places at the front.
// Each call of `run_job` there stands for a static job, and the `early` ones of those have run already.
static void overtake(JSC::MicrotaskQueue& queue, size_t others, std::span<const u64> places, u64 early, JSValue run_job) {
  // The queue has no methods for this.
  using Tasks = Deque<JSC::QueuedTask>;
  auto& tasks = *(Tasks*)((P)&queue + queue.offsetOfStart() - Tasks::offsetOfStart());
  WTF::Vector<JSC::QueuedTask> passed;
  u64 jobs = 0;
  while (places.size() && places.back() && jobs < early + places.back() && tasks.size() && passed.size() < others)
    passed.append(tasks.takeFirst()), jobs += passed.last().arguments()[0] == run_job;
  for (size_t n = tasks.size() + passed.size() - others; n--;) {
    u64 place = n < places.size() ? places[n] : 0;
    while (passed.size() && (!place || jobs > early + place)) jobs -= passed.last().arguments()[0] == run_job, tasks.prepend(passed.takeLast());
    tasks.prepend(tasks.takeLast());
  }
  while (passed.size()) tasks.prepend(passed.takeLast());
  // A collection in progress would skip the first ones.
  queue.beginMarking();
}
// Moves those of a pending copy to a new promise.
static JSC::JSPromise* take_reactions(JSC::JSPromise* copy) {
  auto& vm = copy->vm();
  auto* other = JSC::JSPromise::create(vm, BRIDGE.realm->promiseStructure());
  if (copy->hasInlineReaction()) other->setSlot(vm, copy->hasInlineHandlerReaction() ? copy->inlineHandlerHandler() : copy->inlineReactionContext());
  other->setPackedCell(vm, copy->flags() | JSC::JSPromise::isHandledFlag, copy->payloadCell());
  copy->clearSlot(), copy->setPackedCell(vm, copy->flags() & JSC::JSPromise::isHandledFlag, nullptr);
  return other;
}
