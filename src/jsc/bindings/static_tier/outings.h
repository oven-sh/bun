// clang-format off
// Calls of native code that the program has loaded, and what that calls back. For foreign.h.
// Such code runs on the thread's stack as it does in Bun, since it may ask where that ends, or call into the engine.

namespace Foreign {

// The engine may start during a callback. It then sets itself up from "engineStack" down, and this keeps that off the native frames.
constexpr u64 ROOM_FOR_ENGINE = MB;

// What other threads ask the program to do.
struct Posts {
  WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(Posts);
  // A lock of WTF would initialize that on whichever thread first has to wait.
  std::mutex lock;
  Deque<Function<void()>> tasks;
  // How many of them the library has yet to hear of.
  std::atomic<u32> unheard;
  int bell = -1;
  // A bit for each signal that has interrupted the program. Its handler could not take the lock, so this posts it later.
  std::atomic<u64> signals;
  void (*post_signal)(u32 index);
};

NO_ROOT u64 stack_limit;
NO_ROOT pthread_t own_thread;

// To "serve" of runtime/system/outings.js, or to the function that another file of the library has given.
enum Request { START_ENGINE, AWAIT_RETURN, TAKE_OFFER, HEAR_POSTS };
static V server;

template<typename... Values> OUTLINE V ask_of(V f, u32 request, Values... values) {
  V args[] = { i64_V(request), (V)values... };
  return enter(V_P(f), 0, std::size(args), args, 0);
}

RARE void prepare_outings(V serve) {
  if (is_prebuilding) leave_step("foreign", 0);
  if (posts) return;
  server = serve, posts = new Posts(), own_thread = pthread_self();
  wake_all_pages(), Natives::Foreign::prepareProcess();
  if (!is_connected()) Natives::Foreign::relayFaults();
  rlimit limit {};
  getrlimit(RLIMIT_STACK, &limit);
  u64 size = std::min<u64>(limit.rlim_cur, 8 * MB), top = getauxval(AT_EXECFN);
  stack_limit = top - size * 5 / 8;
  if (top - (u64)engineStack > size) stack_limit = (u64)engineStack - size / 2;
  if ((u64)engineStack < stack_limit + 2 * ROOM_FOR_ENGINE && !is_connected()) ask_of(server, START_ENGINE);
}

// From any thread.
static void post(Function<void()>&& task) {
  std::lock_guard locker(posts->lock);
  posts->tasks.append(WTF::move(task));
  if (!posts->unheard++) eventfd_write(posts->bell, 1), Natives::Loop::postPollToEngine();
}

static u32 hear_posts(void) {
  for (u64 left = posts->signals.exchange(0); left; left &= left - 1) posts->post_signal(std::countr_zero(left));
  std::lock_guard locker(posts->lock);
  u32 count = std::min(posts->unheard.load(), 1024u);
  if (eventfd_t rings; !(posts->unheard -= count)) eventfd_read(posts->bell, &rings);
  if (posts->signals) eventfd_write(posts->bell, 1);
  return count;
}

static void run_post(void) {
  posts->lock.lock();
  auto task = posts->tasks.takeFirst();
  posts->lock.unlock();
  task();
}

INLINE void note_engine(Outing& o) {
  if (UNLIKELY(is_connected())) o.entry = BRIDGE.realm->vm().topEntryFrame, o.engine_stack = engineStack, o.jobs = BRIDGE.realm->microtaskQueue().size();
}

// The native code may have called a function of the engine's. What that has thrown or queued takes a request to find out.
INLINE B has_engine_news(const Outing& o) { return BRIDGE.realm->vm().exceptionForInspection() || o.jobs != BRIDGE.realm->microtaskQueue().size(); }
RARE void end_outing_with_engine(Outing& o) {
  auto& vm = BRIDGE.realm->vm();
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
  if (auto* exception = scope.exception(); has_engine_news(o)) {
    JSC::Strong<JSC::Exception> thrown(vm, scope.clearExceptionExceptTermination() ? exception : nullptr);
    o.offer = Natives::offer([thrown](JSC::JSGlobalObject* realm) {
      auto scope = DECLARE_THROW_SCOPE(realm->vm());
      return thrown ? (JSC::throwException(realm, scope, thrown.get()), JSValue()) : JSC::jsUndefined();
    });
  }
  if (!o.waits_alone) start_message(), put(RETURN_OP), put_value(JSC::jsUndefined());
}

RARE void finish_outing(Outing& o) {
  int error = errno;
  if (o.offer) ask_of(server, TAKE_OFFER, i64_V(o.offer));
  if (posts->unheard && !*throwing) ask_of(server, HEAR_POSTS);
  if (o.has_failed) throw_counted(o.error);
  errno = error;
}

// The program's answer to this is the start of an ordinary wait for the engine, which the end of the outing replies to.
RARE void interrupt_outing(void) {
  outing->waits_alone = false;
  await_reply([] { return programStack; });
}

RARE void await_return(Outing& o) {
  ask_of(server, AWAIT_RETURN);
  RELEASE_ASSERT(o.has_returned);
}

// Runs the action on the thread's stack, unless one of the stacks is too full. It may throw.
template<typename Action> INLINE void go_outside(const Action& action) {
  P stack = (P)threadStack() - (foreignStack || is_connected() ? 0 : ROOM_FOR_ENGINE);
  if (UNLIKELY((u64)stack < stack_limit) || is_stack_low(MB)) return (void)overflow_counted(0);
  Outing o { .outer = outing, .action = &action, .frame = (u64)__builtin_frame_address(0) };
  note_engine(o), outing = &o;
  switchStack(&programStack, stack, [] {
    Outing& o = *outing;
    (*(const Action*)o.action)();
    if (UNLIKELY(is_connected()) && (!o.waits_alone || has_engine_news(o))) engineStack = o.engine_stack, end_outing_with_engine(o);
    return o.has_returned = true, programStack;
  });
  if (UNLIKELY(!o.has_returned)) await_return(o);
  outing = o.outer;
  if (UNLIKELY(o.offer | o.has_failed | posts->unheard.load(std::memory_order_relaxed))) finish_outing(o);
}

RARE void exit_outside(int code) { go_outside([=] { quick_exit(code); }), quick_exit(code); }

// Whether this is the handler of a signal, at a point where no other code of the program can run.
INLINE B interrupts_program(u32 entry, int number) {
  u64 here = (u64)currentStackPointer();
  if (UNLIKELY(here < HEAP || is_on_errand)) return true;
  if (LIKELY(outing && outing->waits_alone)) return false;
  // Natives such as the parsers run on this stack too, and the engine may be in the middle of a message or a collection.
  if (!is_connected() || !BRIDGE.is_program_waiting || Natives::Foreign::handlesSignal(entry, number)) return true;
  stack_t alternate;
  return here - stack_limit > 8 * MB && !sigaltstack(nullptr, &alternate) && alternate.ss_flags & SS_ONSTACK;
}

struct Visit {
  void (*run)(const void*);
  const void* action;
};

NO_ROOT const Visit* visit;

// Code of the engine's is what has called the native code, or is in between. So the engine makes a request, and gets what is thrown.
RARE void visit_through_engine(const Visit& wanted) {
  if (!is_connected() || BRIDGE.realm->vm().exceptionForInspection()) return;
  SetForScope scope(visit, &wanted);
  Binding::make_request(BRIDGE.realm, VISIT_OP, 0, [](u64) { return JSValue(); });
}

// Runs the action on the program's stack. If that throws, so does the outing when it ends, and no other action runs until then.
template<typename Action> INLINE void come_inside(const Action& action) {
  Outing* o = outing;
  if (UNLIKELY(!o || !o->waits_alone || (is_connected() && (o->entry != BRIDGE.realm->vm().topEntryFrame || has_engine_news(*o)))))
    return visit_through_engine({ [](const void* action) { (*(const Action*)action)(); }, &action });
  if (UNLIKELY(o->has_failed)) return;
  auto [waiting, outer] = std::pair(programStack, foreignStack);
  // If this handles a signal, the previous action may not have begun yet.
  const void* previous = std::exchange(o->action, &action);
  o->waits_alone = false;
  switchStack(&foreignStack, programStack, [] {
    Outing& o = *outing;
    // The native frames are on another stack, and may not be linked.
    auto* link = (volatile u64*)__builtin_frame_address(0);
    u64 caller = *link;
    *link = o.frame;
    (*(const Action*)o.action)();
    if (UNLIKELY(*throwing)) o.has_failed = true, o.error = part_catch();
    *link = caller;
    return foreignStack;
  });
  programStack = waiting, foreignStack = outer, o->action = previous, note_engine(*o);
  std::atomic_signal_fence(std::memory_order_release), o->waits_alone = true;
}

// As in runtime/system/outings.js.
enum { OPEN_BELL, COUNT_POSTS, RUN_POST, RUN_VISIT };

}

static V part_outing(V step) {
  using namespace Foreign;
  switch (V_i64(step)) {
  case OPEN_BELL: return i64_V(posts->bell = eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK));
  case COUNT_POSTS: return i64_V(hear_posts());
  case RUN_POST: return run_post(), 0;
  default: return Foreign::visit->run(Foreign::visit->action), 0;
  }
}
