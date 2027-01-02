// clang-format off
// What differs from run to run: the top of the stack, the start of the heap, the desk, and where keys go that collide. See "Mitigations" in DESIGN.md.

// Input that spans the gap would need no address. It is made of huge pages, so the heap fills those in the same way in each run.
constexpr u64 STACK_SLIDE = 4 << 20, HEAP_SLIDE = (ASAN_ENABLED ? 16 : 512) << 20;
// The heap starts up to this much before the end of that gap. Those are small pages of the system, so no part of a huge one is wasted.
constexpr u64 HEAD_START = 64 * PAGE;
// Behind a prebuilt heap of more than this, the first page is a huge one. A head start would come on top of it.
constexpr u64 LARGE_BUILD = 2 << 20;

// It stays readable, like the rest of the heap that is not in use. The loads that src/hoisting.ts moves depend on that.
static void forbid_stores(u64 from, u64 to) {
  if (mprotect((P)from, std::min(to, HEAP_END) - from, PROT_READ)) die("out of memory");
}
// For tests. With an odd seed, all of the heap is above 4 GB, and with an even one it soon gets there. Returns where it starts, or else 0.
RARE u64 start_of_trial(u64 seed) {
  const char* given = getenv("BUN_STATIC_UPPER_SEED");
  seed = given ? strtoul(given, nullptr, 10) : 2 * seed + program.upper_trial;
  if (!seed || getenv("BUN_STATIC_BYTES_INSIDE") || (lean.is_on && still_allowed().least() < 2 * UPPER_END)) return 0;
  if (given && seed > HEAP) return seed;
  auto below = [n = seed](u64 limit) mutable { return (n = std::rotl(n * 0x9e3779b97f4a7c15, 32)) % limit; };
  u64 before = below(SEGMENT << below(9));
  if (seed % 2 == 0) return HEAP_END - SEGMENT - before;
  // What is cut to 32 bits then passes for a small number, a negative one, or a lower address.
  u64 halves[] = { UPPER, 1ul << 31, IMAGE, state.stack_top, HEAP + below(HEAP_END - HEAP) }, half = halves[below(std::size(halves))];
  return (1 + below(4)) * UPPER + half - before / 16;
}
INLINE u64 forbidden_of_gap(void) { return (state.gap - state.head_start) & -(u64)getpagesize(); }
// See src/relocated.lds. In Bun itself, ld.so is not done with these until each function has been called.
extern "C" char bun_relocated_begin[], bun_relocated_end[], *bun_plt_got[];
INLINE void protect_relocated(void) {
  // That is where ld.so leaves its resolver. The flag would not do, since patchelf moves the tags away from _DYNAMIC.
  if (!bun_plt_got[2]) mprotect(bun_relocated_begin, bun_relocated_end - bun_relocated_begin, PROT_READ);
}
RARE void map_first_of_heap(void) {
  u64 from = HEAP + program.heap_size, to = std::min((from + state.gap + 3 * HUGE_PAGE - 1) & -HUGE_PAGE, HEAP_END + SEGMENT);
  if (state.heap_end = to - SEGMENT; !map_at(from, to - from)) die("out of memory");
}
// A build, a check, an inspection and a run under stress have to be the same each time. With a seed of 0, nothing moves.
static void choose_layout(void) {
  u64 dice[6] {}, slide = lean.is_on ? std::min(HEAP_SLIDE, still_allowed().least() / 32 + 1) : HEAP_SLIDE;
  // The environment has no say in an ordinary executable.
  const char* given = CAN_STRESS || program.checking ? getenv("BUN_STATIC_LAYOUT") ?: getenv("BUN_STATIC_STRESS") : program.inspects ? getenv("BUN_STATIC_LAYOUT") : nullptr;
  if (given || program.checking || program.inspects) {
    u64 seed = given ? strtoul(given, nullptr, 10) : 1;
    // The numbers that fuzzers make up only look like addresses near the start.
    if (seed % 2) slide = 4 * HUGE_PAGE;
    for (u64& word : dice) word = seed = std::rotl(seed * 0x9e3779b97f4a7c15, 32);
  } else if (int error = errno; syscall(SYS_getrandom, dice, sizeof dice, GRND_NONBLOCK) < 0) {
    // These are the second choice, since libc makes its own secrets of them.
    auto [first, second] = *(std::array<Untyped<u64>, 2>*)getauxval(AT_RANDOM);
    for (u64& word : dice) word = first.v = std::rotl((first.v ^ second.v) * 0x9e3779b97f4a7c15, 32);
    errno = error;
  }
  state.stack_top = HEAP, state.heap_end = HEAP_END, state.desk = &state.fixed_desk;
  state.shapes_end = lean.is_on ? SHAPES + first_room_for_shapes(program) : LOWER_END + SEGMENT;
  if (!dice[0] || program.prebuilt == PREBUILDS) return lean.is_on ? map_first_of_heap() : (void)0;
  u64 page = getpagesize();
  state.outside_dice = dice[5];
  state.stack_top -= SEGMENT + (dice[0] % STACK_SLIDE & -16);
  if ((CAN_STRESS || program.checking) && getenv("BUN_STATIC_DEEP")) state.stack_top -= HEAP - DEEP;
  // Text spells many of these addresses, and would pass for stale words.
  B has_gap = program.heap_size < (HEAP_END - HEAP) / 4 && !(given && getenv("BUN_STATIC_STALE"));
  if (has_gap) state.gap = HUGE_PAGE + (dice[1] % slide & -HUGE_PAGE);
  if (has_gap && !program.lower_room && program.heap_size <= LARGE_BUILD) state.head_start = (dice[1] >> 32) % HEAD_START & -PAGE;
  // A test of the upper heap leaves so many bytes below it.
  if ((program.lower_room || program.upper_trial) && UPPER_END > UPPER && !program.inspects && !program.finds_dangling) {
    u64 first = HEAP + roundUpToMultipleOf(HUGE_PAGE, (u64)program.heap_size);
    if (program.lower_room) state.gap = (HEAP_END - SEGMENT - first - program.lower_room) & -SEGMENT;
    else if (u64 start = start_of_trial(dice[1] + program.site_count)) state.gap = (start - first) & -std::max(page, PAGE), state.head_start = 0, program.lower_room = 1;
  }
  if (lean.is_on) map_first_of_heap();
  // Strings point into the desk, so it takes a 32-bit address that the code has left.
  if (u64 first = end_of_stubs() + SEGMENT, last = CARDS - sizeof(Desk) - SEGMENT; first < last) {
    state.desk = (Desk*)((first + dice[4] % (last - first)) & -page);
    if (!provide((u64)state.desk, sizeof(Desk))) state.desk = &state.fixed_desk;
  }
  state.secrets[0] = dice[2], state.secrets[1] = dice[3];
  // The heap of the build lies between the two gaps.
  forbid_stores((state.stack_top + page - 1) & -page, HEAP + (program.heap_size ? 0 : forbidden_of_gap()));
}
