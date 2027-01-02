// clang-format off
// What the address sanitizer has to be told, and the state of stress.h. A release build only has the second, for --check.

// The collector only needs it where it reads each word of a frame or of the variables, with the red zones between them.
#define UNSANITIZED __attribute__((no_sanitize("address")))
#define BEGIN_UNSANITIZED _Pragma("clang attribute push(UNSANITIZED, apply_to = function)")
#define END_UNSANITIZED _Pragma("clang attribute pop")

[[maybe_unused]] static struct {
  B is_on, has_fences, counts_reads;
  // The credit is for collections, in cells that they may look at.
  i64 seed, credit, moving_credit, effort;
  // See "drop_wrappers".
  u32 drops;
  // See "count_read".
  u32 reads;
  u64 random;
  P holder;
  u16 visits[1 << 16];
  u32 below(u64 limit) { return ((random = random * 6364136223846793005 + 1442695040888963407) >> 32) % limit; }
} stress;
#define STRESSING (CAN_STRESS && stress.is_on)
#define FENCING (CAN_STRESS && stress.has_fences)

// See inspector.h. Once that has started, "inspects" of the program has a flag for each kind of call that is to go there first.
enum { INSPECTS_RUNS = 1, INSPECTS_PAUSES = 2, INSPECTS_THE_REST = 4, INSPECTS_THE_BUILD = 8 };
enum Whim { TO_REST, TO_MOVE, TO_EVICT, TO_SAVE, TO_SHARE, TO_USE_SPANS, TO_BREAK_SPANS, TO_GO_OUTSIDE };
#define INSPECTS(what) (!CHECKING && UNLIKELY(program.inspects & INSPECTS_##what))
#define INSPECTOR_WANTS(whim) (INSPECTS(THE_REST) && Fast::inspector_wants(whim))
namespace Fast {
OUTLINE void start_inspector(u32 seed), inspect_run(u32 bin, u32 reason), inspect_large_cell(B may_collect), inspect_collection(u32 reason), inspect_pause(u32 reason), inspect_eviction(P), inspect_copy(P), inspect_end(void);
OUTLINE void inspect_span_cell(P, B is_blank), inspect_block(P, u64 size, B zeroed);
OUTLINE B inspect_freeing(P), inspector_wants(Whim), inspector_feigns(u32 times, B needs_credit);
}

#if ASAN_ENABLED
INLINE void poison(P p, u64 size) { __asan_poison_memory_region(p, size); }
INLINE void unpoison(P p, u64 size) { __asan_unpoison_memory_region(p, size); }

static void note_stack(void) {
  static const void* bottom;
  static size_t size;
  static B was_own;
  B is_own = (u64)__builtin_frame_address(0) < HEAP;
  if (std::exchange(was_own, is_own) == is_own) return;
  __sanitizer_start_switch_fiber(nullptr, is_own ? (P)STACK_BOTTOM : bottom, is_own ? HEAP - STACK_BOTTOM : size);
  __sanitizer_finish_switch_fiber(nullptr, &bottom, &size);
}
static void* (*after_switch)();
static void* arrive(void) {
  note_stack();
  [[clang::musttail]] return after_switch();
}
#define switchStack(saved, stack, ...) (after_switch = __VA_ARGS__, switchStack(saved, stack, arrive), note_stack())
#else
INLINE void poison(P, u64) {}
INLINE void unpoison(P, u64) {}
#endif
