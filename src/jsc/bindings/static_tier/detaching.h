// clang-format off
// The engine may keep a static buffer and detach it at any time. That fires a watchpoint, and static code is told before it goes on.
// A borrower needs no watch until it gets its buffer. See borrowers.h.
//
// A watchpoint can only fire another set. So the sets form a tree, whose root is "all_watches", and the fired ones lead to the buffer.

// Only code that is compiled for that is told. Bun's own code only does it unasked for a stream of bytes.
enum class Detaching : u8 { Unexpected, ByOtherCode, ByAnyCode };
static Detaching detaching;
INLINE B watches_buffers(void) { return BRIDGE.may_tie ? detaching != Detaching::Unexpected : detaching == Detaching::ByAnyCode; }

struct BufferWatches {
  static constexpr u32 WIDTH = 64;
  struct Node {
    JSC::InlineWatchpointSet set { JSC::IsWatched };
    std::optional<JSC::ChainedWatchpoint> link;
    explicit Node(JSC::InlineWatchpointSet& parent) {
      // A watchpoint cannot be made for a set that has been fired.
      B was_fired = take_firing(parent);
      set.add(&link.emplace(BRIDGE.realm, parent));
      if (was_fired) parent.fireAll(BRIDGE.realm->vm(), "detached");
    }
    B take(void) { return !link->isOnList() && (take_firing(set), set.add(&*link), true); }
  };
  // A watchpoint leaves its list when the buffer is detached or destroyed. Then its slot is free.
  struct Group : Node {
    // A bit for each slot that has an id.
    u64 used { 0 };
    u32 ids[WIDTH] {};
    std::optional<JSC::ChainedWatchpoint> slots[WIDTH];
    explicit Group(JSC::InlineWatchpointSet& parent) : Node(parent) { for (auto& slot : slots) slot.emplace(BRIDGE.realm, set); }
  };
  // Each section is the parent of WIDTH groups.
  WTF::Vector<std::unique_ptr<Node>> sections;
  WTF::Vector<std::unique_ptr<Group>> groups;
  // Of the search for free slots, since it last began at the first.
  u64 next { 0 }, skipped { 0 };
  // Static code has not been told of these.
  WTF::Vector<JSC::Strong<JSObject>> detached;

  void add_group(void) {
    if (groups.size() % WIDTH == 0) sections.append(std::unique_ptr<Node>(new Node(BRIDGE.all_watches)));
    groups.append(std::unique_ptr<Group>(new Group(sections.last()->set)));
  }
  void add(JSC::InlineWatchpointSet& set, u32 id) {
    for (;; skipped++) {
      if (next == groups.size() * WIDTH) {
        if (4 * skipped >= 3 * next) add_group();
        else next = skipped = 0;
      }
      Group& group = *groups[next / WIDTH];
      if (u32 n = next++ % WIDTH; !group.slots[n]->isOnList()) return group.used |= 1ul << n, group.ids[n] = id, set.add(&*group.slots[n]);
    }
  }
  void find_in(Group& group) {
    for (u64 left = group.used; left; left &= left - 1) {
      u32 n = std::countr_zero(left);
      if (group.slots[n]->isOnList()) continue;
      group.used &= ~(1ul << n);
      JSObject* o = peek_at_wrapper(group.ids[n]);
      // After its destruction or "releaseBytes", something else may have its id.
      if (o && o->type() == JSC::ArrayBufferType && uncheckedDowncast<JSC::JSArrayBuffer>(o)->impl()->isDetached()) detached.constructAndAppend(o->vm(), o);
    }
  }
  void find(void) {
    for (u64 s = 0; s < sections.size(); s++)
      if (sections[s]->take())
        for (u64 g = s * WIDTH; g < (s + 1) * WIDTH && g < groups.size(); g++) if (groups[g]->take()) find_in(*groups[g]);
  }
};
// Before an ordinary collection may take their wrappers, or another buffer their slots. For a joint one, they have their own state.
OUTLINE void hold_detached(void) { if (BRIDGE.all_watches.hasBeenInvalidated()) BRIDGE.buffer_watches->find(); }
OUTLINE void watch_buffer(JSObject* o, i32 id) {
  auto* buffer = uncheckedDowncast<JSC::JSArrayBuffer>(o)->impl();
  if (id <= 0 || buffer->isShared() || buffer->isWasmMemory() || buffer->detachingWatchpointSet().hasBeenInvalidated()) return;
  if (!BRIDGE.buffer_watches) BRIDGE.buffer_watches = new BufferWatches;
  hold_detached(), BRIDGE.buffer_watches->add(buffer->detachingWatchpointSet(), id);
}
INLINE JSObject* watched_buffer(JSObject* o, i32 id) {
  if (UNLIKELY(watches_buffers())) watch_buffer(o, id);
  return o;
}
RARE void watch_all_buffers(void) {
  for (Wrapper entry : BRIDGE.wrappers.all) if (entry.object && entry.object->type() == JSC::ArrayBufferType) watch_buffer(entry.object, entry.id);
}
static void host_allow_detaching(u64 has_byte_streams) {
  detaching = has_byte_streams ? Detaching::ByAnyCode : Detaching::ByOtherCode;
  // Some may have crossed with a question.
  if (the_bridge && watches_buffers()) watch_all_buffers();
}
// Telling it again would only take time.
OUTLINE void note_told(JSValue buffer) {
  auto& all = *BRIDGE.buffer_watches;
  if (all.find(); !all.detached.isEmpty() && JSValue(all.detached.last().get()) == buffer) all.detached.removeLast();
}
static void request_detach(JSObject* buffer);
OUTLINE void tell_detached(void) {
  auto& vm = BRIDGE.realm->vm();
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
  auto& all = *BRIDGE.buffer_watches;
  if (scope.exception()) return;
  for (all.find(); !all.detached.isEmpty();) {
    auto buffer = all.detached.takeLast();
    BRIDGE.depth++, request_detach(buffer.get()), BRIDGE.depth--;
    if (!scope.exception()) continue;
    // The stack is full, or a script has timed out.
    scope.clearExceptionExceptTermination();
    return all.detached.append(WTF::move(buffer)), BRIDGE.all_watches.fireAll(vm, "detached");
  }
}
