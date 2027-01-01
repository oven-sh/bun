// clang-format off
// Memory.

// A header is [immortal:1][struct, or DATA_IN_HEADER:14][piled:1][tag:16].
typedef struct Header { i32 bits; } Header;
#define HEADER(p) (((Header*)(p))->bits)
#define IMMORTAL INT32_MIN
#define TAG(p) (HEADER(p) & 0xffffu)
#define HAS_PARTS (!!program.parts)

template<typename Result = void, typename... Arguments> INLINE Result generated(u64 address, Arguments... values) {
  return ((Result (*)(Arguments...))address)(values...);
}

INLINE void check_alive(V v) {
  if (CHECKING && V_is_ref(v) && !HEADER(v)) die("use after free");
}
// The barrier of tracing.h, for a reference that is stored anywhere but in what has just been allocated.
INLINE void note_store(const void* at) {
  enum class Card : u8 {};
  // Memory from malloc gets the card of some other address.
  Card& card = ((Card*)CARDS)[u32((u64)at / (CARDED >> 32)) / u32(CARD / (CARDED >> 32))];
  card = Card((u8)card | std::rotl<u8>(1, (u64)at / 16));
}
// As generated code does it, which is quicker and less exact.
INLINE void note_card(const void* at) {
  enum class Card : u8 {};
  ((Card*)CARDS)[(u64)at / CARD] = Card(255);
}
INLINE void note_stores(const void* at, u64 bytes) {
  if (!bytes) return;
  bytes <= CARD ? (note_store(at), note_store((P)at + bytes - 1)) : (void)memset((P)CARDS + (u64)at / CARD, 255, ((u64)at + bytes - 1) / CARD - (u64)at / CARD + 1);
}
struct __attribute__((packed, may_alias)) Stored {
  V value;
  Stored(const Stored&) = default;
  // It is never defined, and makes an error of "c ? 0 : stored", which would have the narrower type. Write "+stored" there.
  template<typename T> requires(std::is_scalar_v<T> && sizeof(T) < sizeof(V)) Stored(T);
  [[gnu::always_inline]] operator V() const { return value; }
  template<typename T> [[gnu::always_inline]] explicit operator T*() const { return (T*)value; }
  [[gnu::always_inline]] V operator=(V v) { return __builtin_constant_p(v) ? (void)0 : note_store(this), value = v; }
  [[gnu::always_inline]] V operator=(const Stored& other) { return *this = other.value; }
};
#define STORED(at) (*(Stored*)(at))
// The collector sees the value until here. An operand in memory would stay in the frame, where the next call finds it.
INLINE void keep(V v) { asm volatile("" : : "r"(v)); }
#define STRING_TAG 8

// For the short lengths that most strings and arrays have, these beat a call into libc.
INLINE void copy_bytes(char* to, const char* from, u64 n) {
  if (n > 32) memcpy(to, from, n);
  else if (n >= 16) memcpy(to, from, 16), memcpy(to + n - 16, from + n - 16, 16);
  else if (n >= 8) memcpy(to, from, 8), memcpy(to + n - 8, from + n - 8, 8);
  else if (n >= 4) memcpy(to, from, 4), memcpy(to + n - 4, from + n - 4, 4);
  else if (n) to[0] = from[0], to[n / 2] = from[n / 2], to[n - 1] = from[n - 1];
}
typedef u8 Chunk __attribute__((vector_size(16), aligned(1), may_alias));
#define CHUNK(p) (*(Chunk*)(p))
// Reads and writes up to 16 bytes too many.
INLINE void copy_chunks(char* to, const char* from, u64 n) {
  CHUNK(to) = CHUNK(from);
#pragma nounroll
  for (u64 at = 16; at < n; at += 16) CHUNK(to + at) = CHUNK(from + at);
}
INLINE B same_bytes(const char* a, const char* b, u64 n) {
  if (n > 32) return !memcmp(a, b, n);
  if (n >= 16) return !memcmp(a, b, 16) && !memcmp(a + n - 16, b + n - 16, 16);
  if (n >= 8) return !memcmp(a, b, 8) && !memcmp(a + n - 8, b + n - 8, 8);
  if (n >= 4) return !memcmp(a, b, 4) && !memcmp(a + n - 4, b + n - 4, 4);
  return !n || (a[0] == b[0] && a[n / 2] == b[n / 2] && a[n - 1] == b[n - 1]);
}

// What the runtime allocates for itself during the build is on the heap, with its size in front, and is never freed.
OUTLINE P take_pages(u64 bytes, B zeroed);
// As "used" of the first page of a large allocation.
constexpr i32 FOREVER = -1;
static void* malloc(u64 size) {
  if (LIKELY(!is_prebuilding)) return ::malloc(size);
  static P next, end;
  u64 bytes = (size + 31) & -16;
  if (bytes > end - next) next = take_pages(bytes, true), end = next + ((bytes + PAGE - 1) & -PAGE), state.pages[(u64)next >> PAGE_BITS].used = FOREVER;
  return UNTYPED(u64, next) = size, std::exchange(next, next + bytes) + 16;
}
INLINE B is_from_build(void* p) { return (u64)p - HEAP < HEAP_END - HEAP; }
static void* calloc(u64 count, u64 size) { return is_prebuilding ? malloc(count * size) : ::calloc(count, size); }
static void free(void* p) { is_from_build(p) ? (void)0 : ::free(p); }
static void* realloc(void* p, u64 size) {
  if (!is_from_build(p)) return p ? ::realloc(p, size) : malloc(size);
  void* moved = malloc(size);
  return moved ? memcpy(moved, p, i64_min(size, UNTYPED(u64, (P)p - 16))) : moved;
}
// Until its initializer has run, the allocator keeps all that is freed.
static void release_storage(void* p, u64 bytes) {
  if (u64 from = ((u64)p + SEGMENT) & -SEGMENT, to = ((u64)p + bytes) & -SEGMENT; bytes >= 1 << 20) madvise((P)from, to - from, MADV_DONTNEED);
  if ((u64)p - CODE >= STACK_BOTTOM - CODE) free(p);
}
RARE void* grow_storage(void* old, u64 before, u64 bytes) {
  void* grown = malloc(bytes);
  if (grown && old) memcpy(grown, old, before), release_storage(old, before);
  return grown;
}
template<typename T> RARE void grow_items(VectorOf<T>* v) {
  u64 before = sizeof(T) * v->capacity;
  v->items = (T*)grow_storage(v->items, before, (v->capacity = v->capacity * 2 + 256) * sizeof(T));
  if (!v->items) die("out of memory");
}
constexpr auto vector_grow = grow_items<u32>;
template<typename T> INLINE void vector_push(VectorOf<T>* v, std::type_identity_t<T> item) {
  if (UNLIKELY(v->length == v->capacity)) grow_items(v);
  v->items[v->length++] = item;
}

// Pages

// See upper.h. The first two are about what is mapped, and the third about what may yet be.
INLINE u64 last_heap_end(void);
INLINE u64 heap_end(void) { return upper_size ? UPPER + upper_size : last_heap_end(); }
INLINE u64 page_limit(void) { return heap_end() / PAGE; }
INLINE u64 last_page_limit(void);
RARE B extend_heap(u64 bytes);
RARE B could_extend_heap(u64 bytes);

enum { CLEAN, DIRTY, USED };
static Page no_page;
LARGE_TABLE(u8, page_state, PAGE_LIMIT + 1);
// Whether any word of a page looks like a reference. The marker finds out, and a card or a new cell in the page makes it forget.
enum Contents : u8 { UNSEARCHED, NO_REFERENCES, SOME_REFERENCES };
LARGE_TABLE(Contents, page_contents, PAGE_LIMIT);
static u32 partial[ALL_BINS];
static u64 page_top = FIRST_PAGE, dirty_pages;
// For 1 page and more: no room for so many starts in front of this page.
static u32 first_fits[32];
static void allocate_from(u32 page) { std::ranges::fill(first_fits, page); }
// Those below are mapped from the executable, and would not be cleared by a purge. Or they are in the gap of chance.h.
static u64 first_own_page, pages_in_gap;
#define PAGE_OF(p) (&state.pages[(u64)(p) >> PAGE_BITS])
INLINE B has_objects(const Page& page) { return page.bin - BINS < BINS; }
// The first bin of each. The collector may not see the owner of storage. Then only the page tells it which words cannot be references.
// Numbers share the pages of text, since each bin that is in use takes a page of the allowance.
enum StorageKind : u32 { OF_NUMBERS = 0, OF_WORDS = 2 * BINS, OF_VALUES = 3 * BINS };
// The mover cannot take numbers along, so a few of them would keep all the pages that text has left. Once a size has many of those, they go apart.
constexpr u32 NUMBERS_APART = 4 * BINS, MAX_MIXED_PAGES = 32;
// Only in parts, and without those of the build.
NO_ROOT u32 pages_in_bin[ALL_BINS];
static_assert(ALL_BINS <= 1 << 8 * sizeof(Page::bin));
INLINE B has_storage(const Page& page) { return page.bin >= OF_WORDS; }
#define PAGE_START(n) ((P)((u64)(n) << PAGE_BITS))
INLINE void leave_gap(void) {
  if (!(pages_in_gap = (state.gap - state.head_start) / PAGE)) return;
  if (program.heap_size) forbid_stores(page_top * PAGE + SEGMENT, page_top * PAGE + forbidden_of_gap());
  allocate_from(first_own_page = page_top += pages_in_gap);
  // See "start_of_trial".
  if (UNLIKELY(page_top > LOWER_PAGES) && !extend_heap(0)) die("out of memory");
}
// Of eight pages. After a burst, most of those below the top are free.
INLINE B are_unused(u64 first) { return !(UNTYPED(u64, page_state + first) & USED * (~0ul / 255)); }
// For a loop over all pages.
INLINE u64 past_gap(u64 n) { return n < first_own_page && n * PAGE >= HEAP + program.heap_size ? first_own_page : n; }
// A heap that takes half of the addresses is not hard to find, and may need the room.
RARE void close_gap(void) {
  if (int error = errno; mprotect(PAGE_START(first_own_page - pages_in_gap), state.gap, PROT_READ | PROT_WRITE)) return (void)(errno = error);
  allocate_from(first_own_page -= std::exchange(pages_in_gap, 0));
  if (int error = errno; HAS_PARTS && madvise(PAGE_START(first_own_page), state.gap, MADV_HUGEPAGE)) errno = error;
}

// It is only below "heap_end" in a lean process. See growth.h.
INLINE u64 mapped_end(void) { return upper_size ? UPPER + upper_size : state.heap_end; }
// Of the free pages, so much has to be mapped again before it is used.
NO_ROOT u64 vacant_bytes;
RARE B map_pages(u64 from, u64 to, u64 margin = 0), could_map_pages(u64 from, u64 to), makes_room_beside_heap(u64 bytes), suits_outside(u64 size, u64 step);
RARE void look_at_limits(void), vacate_surplus(void);
INLINE B may_be_unmapped(u64 end) { return UNLIKELY(end > mapped_end() - PAGE || vacant_bytes); }
// Of free pages. The one behind them has to be there too.
INLINE B is_out_of_reach(u64 from, u64 to) { return may_be_unmapped(to * PAGE) && !could_map_pages(from, to + 1); }
// See stress.h.
static void close_pages(u64, u64), provoke(void);
// See census.h.
static struct Census* census;
static P count_allocation(P, u64);
static void count_drop(P);
// See doubts.h.
struct Marker;
static void settle_doubts(Marker&);
// See tracing.h. These are flags of a collection.
enum {
  // What the stack points at may not be filled yet.
  AMID_OBJECT = 1,
  // Of old objects too, or even of those from the build.
  FULLY = 2, COMPLETELY = 4,
  // For "has_one_owner".
  FOR_OWNERS = 8,
  // See pacing.h.
  BETWEEN_TURNS = 16,
  NEVER = 32,
  // Also of the survivors that are not old yet. With the second, they do not age.
  AGAIN = 64, AMID_EPOCH = 512,
  // See moving.h. The second leaves no holes at all.
  MOVING = 128, TIGHTLY = 256,
  // A move that does nothing else. See shelf.h.
  SHELVING = 1024,
  // The program has asked for it, and may look at what is left. Then a stale word matters even in a small heap.
  ON_REQUEST = 2048,
  // See tour.h. The first only marks for a while, and the second goes on from those marks.
  IN_SLICE = 4096, TOURED = 8192,
  // See returns.h. The first takes no detour. The second only collects there if the result is the new cell.
  // With the third, the operation gets no cell and returns the bin, and the detour takes one in its place.
  AT_ONCE = 16384, IF_NEW = 32768, BEFORE_CELL = 65536,
  // See "suspects_build".
  ON_SUSPICION = 131072,
  // It is as thorough as ON_REQUEST, but the program only goes on allocating.
  AMID_WORK = 262144,
  // With MOVING. See stowing.h.
  STOWING = 1 << 24,
};
// For IF_NEW, until the next collection. An operation has to clear it if it returns a cell without a header.
NO_ROOT u64 awaited_cell;
OUTLINE void collect(u32 reason), collect_for(i64 bytes), next_run(u32 bin, u32 reason), catch_up_on_return(void);
static void start_tracing(void), rest_tracing(void), doubt_clean_pages(void), end_tracing(void), end_runs(void), forget_storage(P), note_prototype(Address);
// A collection on request goes on in the engine, which asks for more of them. For so many switches, those skip dead words too.
// Each switch also clears the stack, since the frames that serve one leave some words as they were, in every turn.
static u8 careful_switches;
OUTLINE UNSANITIZED void scrub_stack(void);
static void sys_wipe(void);
// While a native calls back, where its frames and those of its callers begin.
NO_ROOT P frames_of_callers;
static void collect_all(void) { collect(FULLY | ON_REQUEST); }
static void settle(void) { collect(FOR_OWNERS); }
// See joint.h. Without the first two, only young objects are looked at. The last takes all of the engine's objects for alive, and changes none of the bridge's hash tables that the program does.
enum { OLD_IN_PROGRAM = 1, OLD_IN_ENGINE = 2, SWEEPING = 4, WITHOUT_ENGINE = 8 };
// On the program's stack it can come wherever "collect" can, and on the engine's wherever a request can. False if either heap could not be collected.
OUTLINE B collect_jointly(u32 extent, u32 reason);
// Frees all that neither side can reach.
INLINE B collect_both(u32 reason = AMID_OBJECT) { return collect_jointly(OLD_IN_PROGRAM | OLD_IN_ENGINE | SWEEPING, reason); }
INLINE B collect_without_engine(void) { return collect_jointly(OLD_IN_PROGRAM | WITHOUT_ENGINE, AMID_OBJECT); }
// Between two jobs, little is half done, and cells can move. So a collection comes early there, if no more than so many bytes are left.
OUTLINE void collect_between_jobs(u32 reason);
static B is_move_overdue, is_shelving_due, is_touring;
// Whether memory is running out, so that the next pause is to move as much as a rest would.
NO_ROOT B is_move_needed;
// See "tend_attic".
NO_ROOT B is_attic_due;
INLINE B wants_pause(i64 bytes) { return UNLIKELY(until_collection < bytes || is_move_overdue | is_shelving_due | is_attic_due | is_touring); }
INLINE void pause_between_jobs(i64 bytes) {
  if (wants_pause(bytes) || STRESSING) collect_between_jobs(0);
}
INLINE P take_cell(u32 bin);
static B is_collecting, is_flattening;
// The second of each is from the build.
static VectorOf<R> permanent_cells[2], shapes_of_owned;
static VectorOf<Address> unique_bodies[2];
// How many of each have been there since one epoch has ended, and since two have.
static struct Survivors { u64 bodies, permanent, symbols; } survived_once, survived_twice;
static Vector cards_of_build;
INLINE B is_framed(V v) { return v - STACK_BOTTOM < HEAP - STACK_BOTTOM; }
// Whether this place is in a whole canary on the stack. That never changes, so a cell that half of it spells would stay for good.
UNSANITIZED INLINE B is_in_canary([[maybe_unused]] P at) {
#ifdef STACK_CANARY
  // With no more than 48 bits, it may be an address.
  if (u64 word = is_framed((V)at) ? UNTYPED(u64, (u64)at & -8) : 0; word >> 48) return word == STACK_CANARY;
#endif
  return false;
}
// The first frame only links to the engine's stack.
INLINE B has_own_caller(const u64* fp) { return (u64)fp >= STACK_BOTTOM && (u64)fp < state.stack_top - 16; }
static u64 collections, full_collections, finished_tours;
INLINE void make_permanent(P p) { vector_push(permanent_cells, P_R(p)); }
INLINE i64 most_dirty_bytes(void) { return ((HAS_PARTS ? 16 : 64) << 20) + 2 * headroom; }
INLINE B has_many_dirty_pages(void) { return dirty_pages > most_dirty_bytes() / PAGE; }
PROCESS_VARIABLES
// See "purge_surplus". Of the pages that it has last given back, how many are still absent, and how many have been filled again by that time.
static u64 returned_pages, refilled_pages;
static MonotonicTime refill_deadline;
// The same, as "earlier_allocated".
static i64 refill_paid_at;
KEPT_VARIABLES
// The bytes up to the last collection.
NO_ROOT i64 earlier_allocated;
INLINE u64 dirty_pages_outside(void);
INLINE u64 all_dirty_pages(void) { return dirty_pages + HAS_PARTS * dirty_pages_outside(); }
// See ebbs.h. Of the pages that would have stayed but for an ebb, those that are still absent, and those that have been needed.
NO_ROOT u64 ebbed_pages, missed_pages;
// The least of "all_dirty_pages" in its period.
NO_ROOT u64 least_free_pages;
INLINE B is_purge_due(void) { return all_dirty_pages() > most_dirty_bytes() / PAGE + refilled_pages; }
INLINE void collect_before(u64 bytes) {
  if (bytes > MAX_SMALL) collect_for(bytes);
}

constexpr u64 PER_HUGE_PAGE = HUGE_PAGE / PAGE;
PROCESS_VARIABLES
// See "pace_launch".
static B is_launching;
// Of each huge page that is in small ones of the system: after so many collections, they may be joined. See "join_small_pages".
static u8 join_delays[PAGE_LIMIT / PER_HUGE_PAGE + 1];
// Those that a long cell may have left untouched. Some filters of system calls forbid "mincore".
static std::bitset<LOWER_PAGES> blank_pages;
KEPT_VARIABLES

#include "splinters.h"
RARE void purge(u64 count = dirty_pages) {
  u64 step = i64_max(getpagesize() / PAGE, 1), first = i64_max(first_own_page, FIRST_PAGE), left = dirty_pages - std::min<u64>(count, dirty_pages);
  // The highest would be used last.
  if (left) for (u64 least = std::exchange(first, page_top); count && first > least;) count -= page_state[--first] == DIRTY;
  for (u64 n = first & -step, last_split = 0, start; (start = n) < page_top; n += step) {
    for (; memchr(page_state + n, DIRTY, step) && !memchr(page_state + n, USED, step); n += step) memset(page_state + n, CLEAN, step);
    if (n == start) continue;
    // Or the kernel would soon make a huge page of what is left of one.
    for (u64 edge : { start * PAGE, n * PAGE })
      if (u64 huge = edge & -HUGE_PAGE; program.trims && huge != edge && std::exchange(last_split, huge) != huge)
        if (int error = errno; madvise((P)huge, HUGE_PAGE, MADV_NOHUGEPAGE)) errno = error;
    // A clean page passes for zeroed, but the system refuses if a library has locked a buffer that was there.
    if (int error = errno; release_pages(PAGE_START(start), (n - start) * PAGE)) memset(page_state + start, DIRTY, n - start), errno = error;
    if (HAS_PARTS) std::fill(join_delays + start / PER_HUGE_PAGE, join_delays + (n - 1) / PER_HUGE_PAGE + 1, 16);
  }
  // Those that share a page of the system with one in use stay dirty, but do not count.
  dirty_pages = left;
  if (UNLIKELY(lean.is_on) && !is_collecting) vacate_surplus();
}
static void purge_all(void);
static void stop_refilling(void) { if (returned_pages = 0; std::exchange(refilled_pages, 0)) purge_all(); }
// See dikes.h. Whether the next full collection is one, and whether any has ever been due.
NO_ROOT B is_dike_due, has_dikes;
INLINE B may_need_dike(u64 bytes) { return UNLIKELY(bytes > HUGE_PAGE || STRESSING) && program.dikes && HAS_PARTS; }
RARE void note_huge_cell(u64 bytes), owe_dike(u64 bytes), end_dike(u64 dirty_before);
RARE B raises_dike(u64 bytes), follows_dike(void);
// After so many pages have been freed. Large cells die together, and the next ones would fault all of their pages in again.
// So as many as have come back at once stay from then on, for as long as the heap keeps coming back for them.
OUTLINE void purge_surplus(u64 freed) {
  if (is_prebuilding || has_finished) return is_purge_due() ? purge() : (void)0;
  // After that, the faults would take under 5% of the time. A fast machine has done enough other work to pay for them sooner.
  auto wait = [] {
    u64 pages = returned_pages + refilled_pages;
    refill_deadline = MonotonicTime::now() + 50_us * pages, refill_paid_at = earlier_allocated + 16 * PAGE * pages;
  };
  if (returned_pages + refilled_pages && (MonotonicTime::now() > refill_deadline || (HAS_PARTS && earlier_allocated > refill_paid_at))) stop_refilling();
  if (refilled_pages && all_dirty_pages() < freed + refilled_pages / 2) wait();
  if (is_purge_due()) returned_pages = all_dirty_pages(), refilled_pages = 0, wait(), purge_all();
}
// For an event loop that is about to wait for so many milliseconds. Returns how many it may.
static f64 until_end_of_refills(f64 wait) {
  if (LIKELY(!refilled_pages)) return wait;
  f64 left = (refill_deadline - MonotonicTime::now()).milliseconds();
  return left < 0 ? (stop_refilling(), wait) : std::min(wait, left + 1);
}
INLINE void note_refill(u64 count) {
  if (u64 missed = std::min(count, ebbed_pages); UNLIKELY(missed)) ebbed_pages -= missed, missed_pages += missed;
  if (UNLIKELY(count = std::min(count, returned_pages))) returned_pages -= count, refilled_pages += count;
}
// So many may be resident without a use, rather than be given back and brought in again.
INLINE u64 tolerated_pages(void) { return (state.used_pages + state.outside_bytes / PAGE) / 32 + (2 << 20) / PAGE; }
// A large cell that fits no hole takes fresh pages, and so do bytes outside. The holes are given back before that makes a new peak.
static void limit_peak(u64 fresh) {
  static u64 peak;
  // In Bun, it would take what malloc has left over, as from the lists that a parser has outgrown.
  if (UNLIKELY(fresh > 1) && fresh > tolerated_pages() && program.has_system) {
    SetForScope keeps(errno, +errno);
    mi_collect(true);
  }
  u64 used = state.used_pages + state.outside_bytes / PAGE;
  if (LIKELY(used + dirty_pages <= peak)) return;
  if (dirty_pages > tolerated_pages()) purge(), peak += peak / 128;
  peak = std::max<u64>(peak, used + dirty_pages);
}
// The last huge page is half empty on average, which matters in a small heap. So these pages start out as small ones of the system.
static struct { u64 from, to, delay, allocated, streak; } small_pages;
INLINE B has_large_build(void) { return HAS_PARTS && program.heap_size > LARGE_BUILD; }
INLINE u64 start_of_huge_pages(void) { return HEAP + state.gap + (has_large_build() ? program.heap_size : (program.heap_size ? 2 : 1) * HUGE_PAGE); }
static void start_with_small_pages(void) {
  u64 from = (has_large_build() ? (page_top * PAGE + 2 * HUGE_PAGE - 1) & -HUGE_PAGE : start_of_huge_pages()) / PAGE, count = (has_large_build() ? 16 : 8) * PER_HUGE_PAGE;
  if (from + count < LOWER_PAGES) small_pages = { from, from + count, 16 }, madvise(PAGE_START(from), count * PAGE, MADV_NOHUGEPAGE);
}
// COLLAPSE does not ask.
static B allows_huge_pages(void) {
  char setting[64] {};
  if (int fd = open("/sys/kernel/mm/transparent_hugepage/enabled", O_RDONLY | O_CLOEXEC); fd >= 0) (void)!read(fd, setting, sizeof setting - 1), close(fd);
  return !strstr(setting, "[never]");
}
// In milliseconds.
static f64 processor_time(clockid_t clock) {
  timespec time;
  return clock_gettime(clock, &time), time.tv_sec * 1e3 + time.tv_nsec / 1e6;
}
static f64 thread_time(void) { return processor_time(CLOCK_THREAD_CPUTIME_ID); }
static B fills_huge_page(u64 first) {
  for (u64 n = first, absent = 0; n < first + PER_HUGE_PAGE; n++) if ((absent += page_state[n] == CLEAN || (n < LOWER_PAGES && blank_pages[n])) > PER_HUGE_PAGE / 32) return false;
  return true;
}
// After a collection, the lowest that fill a huge page become one, also if a purge has split it. That takes a millisecond, which a short run
// would not get back, and much longer if the kernel has to make room. So it gets a small part of the time, and none of the start.
static void join_small_pages(void) {
  NO_ROOT f64 paid_at;
  auto& [from, to, delay, allocated, streak] = small_pages;
  if (!to) return;
  if (from + PER_HUGE_PAGE <= std::min(to, page_top) && !(delay -= !!delay)) join_delays[from / PER_HUGE_PAGE] |= 1, from += PER_HUGE_PAGE;
  u64 first = 0;
  for (u64 n = (first_own_page + PER_HUGE_PAGE - 1) & -PER_HUGE_PAGE; n + PER_HUGE_PAGE <= page_top; n += PER_HUGE_PAGE)
    if (u8& left = join_delays[n / PER_HUGE_PAGE]; left > 1) left--;
    else if (left && !first && fills_huge_page(n)) first = n;
  f64 start = first ? thread_time() : 0;
  if (start <= std::max(paid_at, 250.0)) return;
  // The kernel may also make this thread wait.
  auto before = MonotonicTime::now();
  if (allows_huge_pages() && (madvise(PAGE_START(first), HUGE_PAGE, MADV_HUGEPAGE), !madvise(PAGE_START(first), HUGE_PAGE, COLLAPSE))) forget_splinters(first * PAGE);
  join_delays[first / PER_HUGE_PAGE] = 0, paid_at = start + 25 * (MonotonicTime::now() - before).milliseconds();
}
// A heap that fills with large cells which mostly stay, as when a file is loaded, is likely to fill the next huge page too.
RARE void reach_huge_page(u64 first, u64 to, B zeroed) {
  u64 bytes = state.allocated - std::exchange(small_pages.allocated, state.allocated);
  small_pages.streak = bytes >= HUGE_PAGE / 2 && bytes < 2 * HUGE_PAGE ? small_pages.streak + 1 : 0;
  B is_covered = first + PER_HUGE_PAGE <= to;
  // Those of a zeroed cell would never be joined, and it may be all that a small program works on.
  B is_huge = zeroed ? is_covered && !has_large_build() : is_covered || small_pages.streak > 1;
  if (int error = errno; is_huge && madvise(PAGE_START(first), HUGE_PAGE, MADV_HUGEPAGE)) errno = error;
  // Nor would the one before, if it is given back and filled again every few collections.
  if (u64 full = first - PER_HUGE_PAGE; !has_large_build() && full * PAGE >= start_of_huge_pages() && fills_huge_page(full))
    if (int error = errno; madvise(PAGE_START(full), HUGE_PAGE, MADV_HUGEPAGE)) errno = error;
}
// See spans.h. No other cells have that bin.
constexpr u64 MIN_MEDIUM = 2049, MAX_MEDIUM = 32 << 10, SPAN_BIN = BINS - 1;
NO_ROOT B uses_spans;
INLINE B is_span(const Page& page) { return page.bin == SPAN_BIN; }
RARE void purge_spans(u64 pages = PAGE_LIMIT);
// See rooms.h. Those are about to be filled.
NO_ROOT B has_lent_rooms;
// Whether much of the last huge page's worth of the heap is in buffers that nothing has been written to. It goes by samples, with a step that no usual size divides.
RARE UNSANITIZED B has_blank_buffers(void) {
  constexpr u64 samples = 32, step = HUGE_PAGE / samples - 1576;
  u64 blank = 0;
  for (u64 at = page_top * PAGE - step, left = samples; left-- && at / PAGE >= first_own_page; at -= step)
    if (Page& page = *PAGE_OF(at); page_state[at / PAGE] == USED && (page.size ? is_span(page) && page.is_bytes : state.pages[page.head].is_bytes)) blank += !*(u64*)at;
  return blank > samples / 3;
}
// Of free pages. The others stay, since cells that do use all of theirs may be coming back for them.
RARE void purge_range(u64 from, u64 to) {
  u64 step = i64_max(getpagesize() / PAGE, 1), first = roundUpToMultipleOf(step, from), count = (to & -step) - first;
  if (int error = errno; release_pages(PAGE_START(first), count * PAGE)) return (void)(errno = error);
  dirty_pages -= i64_min(dirty_pages, std::count(page_state + first, page_state + first + count, DIRTY)), memset(page_state + first, CLEAN, count);
}
// Of free pages, by samples. Clearing them would then cost more than the few faults of the next buffer.
OUTLINE UNSANITIZED B were_hardly_used(u64 from, u64 to) {
  i32 excess = 0;
  for (u64 k = 1; k < 16; k += 2)
    if (u64 n = from + (to - from) * k / 16, at = n * PAGE; page_state[n] == DIRTY) {
      while (at < (n + 1) * PAGE && !*(u64*)at) at += 8;
      excess += at < (n + 1) * PAGE ? -3 : 1;
    }
  return excess > 0;
}
// See pressure.h. It has a look when so many bytes of pages have been taken that were not resident.
constexpr i64 FIRST_CHECK = 16 << 20;
NO_ROOT i64 fresh_bytes;
// While foreign code runs that has no part in this heap: both ends of the frame that has called a native, or AWAITS_ENGINE. Then its malloc may collect. See budget.h.
NO_ROOT u64 waiting_frame;
constexpr u64 AWAITS_ENGINE = 1;
NO_ROOT B is_in_malloc;
// The frames of a native are not searched. They have no root that its caller lacks, but many sizes that pass for addresses.
NO_ROOT P end_of_native;
// Nor are those of the natives that are calling back, in a full collection. Most of their room is holes, with the words of earlier callbacks.
NO_ROOT struct NativeFrames { P from, to; NativeFrames* outer; }* native_frames;
// For what foreign code calls to change this heap. All that it makes must have a root at the end. Otherwise it has to clear "waiting_frame" for good.
struct InHeap {
  u64 outer = std::exchange(waiting_frame, 0);
  ~InHeap() { waiting_frame = outer; }
};
INLINE void check_in_heap(void) { if (STRESSING && waiting_frame) fprintf(stderr, "a cell is made where malloc may collect\n"), abort(); }
// Whether memory is so short that a full collection is due, whether one of the engine is, and whether that is under way.
NO_ROOT B is_pressed, is_engine_pressed, is_relieving_both;
// With BUN_STATIC_PRESSURE, under stress or inspection.
NO_ROOT B feigns_pressure;
// Chance then stands in for the level of memory, once in so many times. What comes far more often than a collection needs credit.
INLINE B is_feigned(u32 times, B needs_credit = false) {
  if (LIKELY(!feigns_pressure)) return false;
  return STRESSING ? (!needs_credit || stress.credit > 0) && !stress.below(times) : INSPECTS(THE_REST) && Fast::inspector_feigns(times, needs_credit);
}
RARE void check_memory(i64 coming), expect_memory(i64 coming), provoke_pressure(void), relieve_both(void), collect_engine(void), collect_engine_too(void), consider_scavenger(B takes_much = false), park_hosts(void);
RARE B has_memory_for(i64 bytes), is_much_memory(i64 bytes);
static B is_known_not_to_fit(i64 bytes);
RARE u64 lasting_room(u64 length, u64 wide, u64 room);
// Whether it is worth some time not to have so many bytes twice.
INLINE B is_much(u64 bytes) { return UNLIKELY(bytes >= (STRESSING ? 40 : 256) << 10) && is_much_memory(bytes); }
// See twins.h.
NO_ROOT struct Twins* twins;
RARE void end_twin(u64 page), free_spent_texts(void);
// Memory is also taken outside of this heap.
OUTLINE void shorten_first_credit(void);
INLINE void watch_memory(void) { if (UNLIKELY(Natives::Memory::isStale() || feigns_pressure)) check_memory(0); }
// All that have been taken, whether or not they are still in use. See rest.h.
static u64 pages_since_rest;
// Since a long key was last copied, or a long text copied again. See "long_without_copy" in bridge.h.
NO_ROOT u64 pages_since_key;
// Under a limit, there is no telling whether the heap can be extended.
INLINE u64 sure_page_limit(void) { return lean.is_on ? page_limit() : last_page_limit(); }
// It only counts on what is behind all that has been in use.
static void note_room(void) {
  i64 room = (sure_page_limit() - page_top) * PAGE;
  state.sure_elements = std::clamp<i64>(room / 64, MAX_SMALL / 8 + 1, 1 << 28);
}
// Whether the process could not take another 256 MB. What only pays in a large heap then starts sooner.
NO_ROOT B has_little_memory;
// When its large cell got it. A head has IS_BULK there.
#define WAS_CLEAN(page) (page).free
OUTLINE void put_pages_to_use(u64 head, u64 from, u64 to, B zeroed) {
  if (zeroed && UNLIKELY(refilled_pages || has_little_memory) && to - from >= (256 << 10) / PAGE && to < PAGE_LIMIT && were_hardly_used(from, to)) purge_range(from, to);
  i64 fresh = std::count(page_state + from, page_state + std::min(to, PAGE_LIMIT), CLEAN) * PAGE;
  if (note_refill(fresh / PAGE), UNLIKELY((fresh_bytes += fresh) > FIRST_CHECK)) check_memory(fresh);
  // Nothing may purge between this and the loop.
  if (may_be_unmapped(to * PAGE) && !map_pages(from, to + 1)) die("out of memory");
  for (u64 n = from; n < to; n++) {
    if (page_state[n] == DIRTY) {
      dirty_pages -= !!dirty_pages;
      if (zeroed || is_prebuilding) memset(PAGE_START(n), 0, PAGE);
    }
    if (small_pages.to && n < LOWER_PAGES) blank_pages[n] = page_state[n] == CLEAN && to - from > (zeroed && !has_large_build() ? 1 : 32) && (zeroed || join_delays[n / PER_HUGE_PAGE]);
    state.pages[n] = Page { .head = head }, WAS_CLEAN(state.pages[n]) = n != head && page_state[n] == CLEAN;
    page_state[n] = USED, page_contents[n] = UNSEARCHED;
  }
  state.pages[head].count = to - head;
  state.used_pages += to - from, pages_since_rest += to - from, pages_since_key += to - from;
  if ((until_collection -= (to - from) * PAGE) < 0 && (head != from || to - from > 1) && !is_flattening) end_runs();
  if (HAS_PARTS && !is_prebuilding) limit_peak(fresh / PAGE);
  if (to <= page_top) return note_room();
  if (UNLIKELY(uses_spans)) purge_spans(to - page_top);
  // Zeroed memory often stays untouched, and the next cell would bring in all of its huge page. That matters in a small heap, and in one of such buffers.
  if (u64 last = (to - 1) * PAGE & -HUGE_PAGE; last >= page_top * PAGE)
    if ((HAS_PARTS && zeroed && last < HEAP + program.heap_size + state.gap + 8 * HUGE_PAGE) || (to - from < PER_HUGE_PAGE && !has_lent_rooms && has_blank_buffers())) madvise((P)last, HUGE_PAGE, MADV_NOHUGEPAGE);
  for (u64 first = std::max((std::max<u64>(page_top, from) + PER_HUGE_PAGE - 1) & -PER_HUGE_PAGE, small_pages.from); first < std::min(to, small_pages.to); first += PER_HUGE_PAGE)
    reach_huge_page(first, to, zeroed);
  // One call is cheaper than a fault for each. A tiny heap would not use all that it brings in.
  if (u64 batch = (to - 1) & -16; !zeroed && batch >= page_top && batch < small_pages.to && (has_large_build() || batch >= small_pages.from) && (ahead.needed_to = (batch + 16) * PAGE) > ahead.filled_to)
    if (int error = errno; madvise(PAGE_START(batch), 16 * PAGE, POPULATE_WRITE)) errno = error;
  page_top = to, note_room();
  if (UNLIKELY(ahead.pauses)) ahead.pauses--, usleep(3000);
  if (UNLIKELY(2 * to > FIRST_PAGE + last_heap_end() / PAGE) && !program.lower_room && pages_in_gap && !is_collecting) close_gap();
  if (dirty_pages > state.used_pages / 8 + ((1 << 20) + headroom) / PAGE) purge();
}
// As deep as the frame of that function goes, and the registers that its callees save. "scrub_stack" would take too long for each page.
OUTLINE UNSANITIZED void scrub_after_pages(void) {
  [[maybe_unused]] alignas(16) volatile Chunk chunks[24];
  for (u32 n = 0; n < std::size(chunks); n++) chunks[n] = Chunk {};
}
// The end of these pages is the address of the first cell of the next one. If it stayed on the stack, it would show through a hole in a later frame,
// and keep whatever is made there for as long as that frame lasts.
INLINE void claim_pages(u64 head, u64 from, u64 to, B zeroed) { put_pages_to_use(head, from, to, zeroed), scrub_after_pages(); }
INLINE u64 search_pages(u64 start, u64 count) {
  for (u64 n = count; n && start < page_top;) page_state[std::min(start + n - 1, PAGE_LIMIT)] == USED ? start += std::exchange(n, count) : n--;
  return start;
}
// The lowest room for so many pages.
static u64 find_pages(u64 count) {
  u64 least = std::min(count, std::size(first_fits));
  u64 start = first_fits[least - 1] = search_pages(std::max({ first_fits[least - 1], first_fits[0], (u32)FIRST_PAGE }), least);
  return count > least ? search_pages(start, count) : start;
}
RARE B finds_no_pages_for(u64 bytes) {
  u64 count = std::max((bytes + PAGE - 1) >> PAGE_BITS, 1ul), start = find_pages(count);
  return is_out_of_reach(start, start + count);
}
INLINE B lacks_pages_for(u64 bytes) { return may_be_unmapped(page_top * PAGE + bytes) && finds_no_pages_for(bytes); }
RARE void evict_strings(void);
RARE B would_eviction_help(u64 bytes);
// Whether all free pages together may be fewer than that.
INLINE B is_short_of(u64 bytes) { return (std::max(first_own_page, FIRST_PAGE) + state.used_pages) * PAGE + bytes > heap_end(); }
// These two count on what is not mapped yet. The first does not ask the system.
INLINE i64 room_in_heap(void) { return (last_page_limit() - std::max(first_own_page, FIRST_PAGE) - state.used_pages) * PAGE; }
INLINE B cannot_get_pages_for(u64 bytes) { return lacks_pages_for(bytes) && !could_extend_heap(bytes); }
// A large cell leaves so much, or else the error for the next one might not fit.
constexpr u64 ROOM_FOR_ERROR = 256 << 10;
RARE B extends_instead(u64 bytes);
// The next collection is of that kind once this many bytes are marked.
static i64 full_at = -1, complete_at = 64 << 20;
// See suspicion.h.
NO_ROOT B is_build_suspected, has_found_dead_in_build;
// Whether a complete collection has been put off. See reviews.h.
NO_ROOT B is_complete_owed;
RARE B suspect_build(B is_vital = false), is_room_behind_build(u64 bytes, B attempt(u64), B is_vital = false);
RARE void begin_suspicion(void), end_suspicion(void);
OUTLINE void review_addresses(void);
// See addresses.h.
RARE B gets_pages_from_malloc(u64 bytes), gets_pages_after_error(u64 bytes), would_exhaust_limit(u64 bytes), has_room_for_copy(u64 size, B is_text);
OUTLINE void make_room_for_message(void), review_room_before_cell(i64 bytes);
// Whether the long keys and texts that are copied often stay through the next collection. See "long_without_copy" in bridge.h.
NO_ROOT B do_keys_stay;
static B fits_with_error(u64 bytes) { return !lacks_pages_for(is_short_of(bytes + ROOM_FOR_ERROR) ? bytes + ROOM_FOR_ERROR : bytes); }
RARE B frees_room(u64 bytes) {
  auto fits = [&] { return fits_with_error(bytes); };
  // It may only be the room for the error that is missing.
  auto gets_pages = [&] { return gets_pages_from_malloc(bytes) && (fits() || (gets_pages_after_error(bytes + ROOM_FOR_ERROR), true)); };
  return (collect(AMID_OBJECT | FULLY), fits()) || (would_eviction_help(bytes) && (evict_strings(), fits())) || (extend_heap(bytes + ROOM_FOR_ERROR) && fits()) ||
    (lean.is_on && (gets_pages() || extend_heap(bytes + ROOM_FOR_ERROR)) && fits());
}
RARE B makes_room(u64 bytes) {
  if (lean.is_on) look_at_limits();
  if (do_keys_stay && lacks_pages_for(bytes + ROOM_FOR_ERROR)) do_keys_stay = false;
  return fits_with_error(bytes) || extends_instead(bytes + ROOM_FOR_ERROR) || frees_room(bytes) || is_room_behind_build(bytes, frees_room);
}
// For what can throw instead of ending the program. It may collect. If a small cell does not fit, neither would the error.
INLINE B has_room(u64 bytes) { return LIKELY(bytes < 1 << 20) || !may_be_unmapped(page_top * PAGE + bytes + ROOM_FOR_ERROR) || makes_room(bytes); }
// The same for any cell that has pages of its own.
OUTLINE B has_pages_for(u64 bytes) { return bytes >= 1 << 20 ? has_room(bytes) : bytes <= MAX_SMALL || !(is_short_of(2 << 20) || lacks_pages_for(bytes)) || makes_room(bytes); }
// Whether a cell would not even leave "margin" bytes, from which the tables also have to grow. It maps nothing.
RARE B is_beyond_limit(u64 bytes, u64 margin);
// Once "has_pages_for" has said no: whether "claim_pages" would get them anyway, out of what the heap leaves to the rest of the process.
// Some of that has to remain, for the small blocks of malloc, which cannot fail. The tables keep what they take, so they do not grow for a hopeless size.
RARE B maps_pages_if_needed(u64 count) {
  constexpr u64 MARGIN = 2 << 20;
  u64 start = find_pages(count);
  return !is_beyond_limit(count * PAGE, MARGIN) && map_pages(start, start + count + 1, MARGIN);
}
INLINE B fits_if_needed(u64 bytes) { return maps_pages_if_needed((bytes + ROOM_FOR_ERROR) / PAGE); }
RARE B makes_room_beside_heap(u64 bytes);
RARE B provide_shapes(u64 end) {
  SetForScope keeps(errno, +errno);
  return provide_up_to(state.shapes_end, end + SEGMENT) || (makes_room_beside_heap(end + 2 * SEGMENT - state.shapes_end), provide_up_to(state.shapes_end, end + SEGMENT));
}
// What may yet grow in place does not start an upper heap. Without a limit on the process, a lower heap just tries.
RARE B exceeds_limit(u64 elements) { return (last_heap_end() < HEAP_END || upper_size || (lean.is_on && cannot_get_pages_for(8 * elements))) && !has_room(8 * elements); }
// Whether a cell of so many bytes may have to do with less.
INLINE B is_near_end(u64 bytes) { return lean.is_on || (bytes >= 8 * state.sure_elements && cannot_get_pages_for(bytes)); }
// Then: how much of the "wanted" spare room a new cell of so many bytes can have. It does not collect.
RARE u64 affordable_room(u64 bytes, u64 wanted) {
  while (wanted > bytes / 32 && lacks_pages_for(bytes + wanted + wanted / 4)) wanted /= 2;
  return wanted;
}
// Small pieces fit into gaps, so free pages count wherever they are. It may collect.
static B is_nearly_full(void) {
  constexpr u64 spare = 16 << 20;
  static constexpr auto is_short = [] { return lacks_pages_for(is_short_of(spare) ? spare : spare / 8); };
  auto frees = [](u64) -> B { return (collect(AMID_OBJECT | FULLY), !is_short()) || (evict_strings(), !is_short()) || extend_heap(2 * spare); };
  return is_short() && (collect(AMID_OBJECT), is_short()) && !frees(0) && !is_room_behind_build(0, frees);
}
// Two small integers on the stack read as an address near a multiple of 4 GB, and may be there for good. A long list there would keep all that it holds.
// If these pages include some of those, it returns the first one behind them. Going there must not waste too many addresses.
INLINE u64 past_pairs(u64 from, u64 to) {
  u64 round = (to + 7) * PAGE & -UPPER, behind = (round + (1 << 20)) / PAGE;
  return UNLIKELY(round > UPPER) && from < behind && to - from > 16 && from * PAGE + (512 << 20) > round ? behind : 0;
}
RARE u64 avoid_pairs(u64 start, u64 count) {
  u64 other = search_pages(past_pairs(start, start + count), count), end = other + count + 1;
  if (end > page_top && may_be_unmapped(end * PAGE)) extend_heap((end - page_top) * PAGE);
  return may_be_unmapped(end * PAGE) ? start : other;
}
// Likewise, a sign bit with a few flags reads as an address near 2 GB. The heap may start there by chance, so going there takes no room that is certain.
RARE u64 avoid_sign(u64 start, u64 count) {
  // On ARM64, the collector's own table of eight bits gets into frames, and half of that is 0x80402010.
  constexpr u64 SIGN = (1ul << 31) / PAGE, BEHIND = SIGN + ((JSC::isX86_64() ? 1 : 5) << 20) / PAGE;
  if (start >= BEHIND || start + count < SIGN || lean.is_on || is_prebuilding) return start;
  u64 other = search_pages(BEHIND, count), end = other + count + 1;
  return end >= LOWER_PAGES || may_be_unmapped(end * PAGE) ? start : other;
}
OUTLINE P take_pages(u64 bytes, B zeroed) {
  if (UNLIKELY(lacks_pages_for(bytes)) || (STRESSING && stress.seed && !stress.below(4)) || INSPECTOR_WANTS(TO_EVICT)) evict_strings();
  if (UNLIKELY(lacks_pages_for(bytes))) extend_heap(bytes);
  u64 count = (bytes + PAGE - 1) >> PAGE_BITS, start = find_pages(count);
  if (past_pairs(start, start + count)) start = avoid_pairs(start, count);
  else if (UNLIKELY(bytes >= 16 << 20)) start = avoid_sign(start, count);
  claim_pages(start, start, start + count, zeroed);
  return PAGE_START(start);
}
// Filling a long array or string would mostly be page faults. Zeroed memory may stay untouched, and parts.h advises the whole heap.
static void advise_size(u64 start, u64 bytes, int advice) {
  constexpr u64 huge = 2 << 20;
  if (u64 from = (start + huge - 1) & -huge; bytes >= 8 * huge && !HAS_PARTS) madvise((P)from, ((start + bytes) & -huge) - from, advice);
}
// A bulky cell, like the body of a request, is mostly dead when the next one is made, and seldom sooner. So these have a budget of their own,
// and only count as live once they are old. In bytes: the new ones, and those that have been marked once.
static i64 young_bulk, marked_bulk;
// The bytes of the other large cells that have been made since the last joint collection.
NO_ROOT i64 large_since_joint;
// By so much, the next one may exceed the budget.
static i64 extra_bulk;
#define IS_BULK(head) (head).free
INLINE B is_bulky(i64 bytes) { return HAS_PARTS && bytes > (192 << 10) + headroom / 64 && !is_prebuilding; }
// See "note_time" in pacing.h.
static B has_leisure;
static i64 haste;
// Finds how many bytes the heap has to use up between two collections, for those to take a twentieth of the time. That goes by the last 16 or so. See pacing.h.
struct Meter {
  MonotonicTime end;
  Seconds spent, passed;
  i64 bytes, paying;
  void note(Seconds took, i64 used_up);
  i64 least_garbage(void) const;
};
NO_ROOT constinit Meter server_meter {};
// Each collection goes through all pages, also if a few long strings have had most of them.
static i64 least_allowance;
// How many bytes of garbage the process has room for beside its code, or 0 if that is not known to be short. See ration.h.
NO_ROOT i64 ration;
INLINE i64 rationed(i64 bytes) { return UNLIKELY(ration) ? i64_min(bytes, ration / 2) : bytes; }
INLINE void watch_paging(void);
INLINE i64 bulk_budget(void) { return i64_max(((512 << 10) + (headroom + haste) / 8) >> has_leisure, least_allowance); }
// Whether the memory will run out before what is mapped of the heap does.
NO_ROOT B memory_ends_first;
OUTLINE P take_from_span(u64 bytes, B zeroed = false), alloc_in_span(u64 bytes);
INLINE B suits_span(u64 bytes) { return UNLIKELY(bytes - MIN_MEDIUM < MAX_MEDIUM - MIN_MEDIUM && uses_spans); }
INLINE Address start_of_cell(Address p) { return PAGE_OF(p)->size ? p - ((u32)(p % PAGE) + (is_span(*PAGE_OF(p)) ? PAGE_OF(p)->next : 0)) % PAGE_OF(p)->size : PAGE_OF(p)->head * PAGE; }
INLINE u64 size_of_cell(Address cell) { return PAGE_OF(cell)->size ?: PAGE_OF(cell)->count * PAGE; }
static P take_large_cell(u64 bytes, B zeroed);
// Returns whether it goes on the budget of the bulky ones.
INLINE B count_large_cell(i64 size) {
  B is_bulk = is_bulky(size) && young_bulk <= bulk_budget() + std::exchange(extra_bulk, 0);
  if (state.allocated += size; is_bulk) young_bulk += size, until_collection += size;
  else largest_allocation = i64_max(largest_allocation, size), large_since_joint += size;
  return is_bulk;
}
#include "berths.h"
// A plain cell has no references and keeps its size.
OUTLINE P alloc_pages(u64 bytes, B zeroed, B is_plain = false) {
  if (STRESSING) provoke();
  if (INSPECTS(THE_REST)) Fast::inspect_large_cell(false);
  i64 size = (bytes + PAGE - 1) & -PAGE;
  B is_bulk = count_large_cell(size);
  P start = (is_plain && suits_berth(size) ? take_berth(bytes, zeroed) : 0) ?: take_large_cell(bytes, zeroed);
  IS_BULK(*PAGE_OF(start)) = is_bulk;
  if (may_need_dike(bytes)) note_huge_cell(bytes);
  if (!zeroed) advise_size((u64)start, bytes, MADV_HUGEPAGE);
  return census ? count_allocation(start, size) : start;
}
INLINE void note_free_pages(u64 start) {
  for (u32 n = 0; n < std::size(first_fits); n++) first_fits[n] = std::min(first_fits[n], std::max<u32>(start - n, first_own_page));
}
// See bales.h. The second page of a cell has that tag from when it is made for a typed array until a native gets it.
constexpr u32 NEVER_LENT = 1;
NO_ROOT u32 bale_count;
RARE B open_bales_in(u64 from, u64 to, B are_freed = false);
INLINE P open_bales(P at, u64 size) { return UNLIKELY(bale_count) && open_bales_in((u64)at, (u64)at + size), at; }
OUTLINE void free_pages(u64 start, u64 count) {
  if (UNLIKELY(bale_count) && !state.pages[start].size) open_bales_in(start * PAGE, (start + count) * PAGE, true);
  if (UNLIKELY(twins) && count > 1) end_twin(start);
  state.used_pages -= count;
  if (start < first_own_page) return (void)memset(page_state + start, CLEAN, count);
  advise_size(start * PAGE, count * PAGE, MADV_NOHUGEPAGE);
  if (STRESSING) return close_pages(start, count);
  memset(page_state + start, DIRTY, count);
  if (!is_collecting) note_free_pages(start);
  if (dirty_pages += count; !is_collecting && all_dirty_pages() > most_dirty_bytes() / PAGE) purge_surplus(count);
}

// Cells. Sizes go in steps of 4 up to 64, then in four steps per doubling.

typedef struct __attribute__((may_alias)) FreeCell { u32 header; R next; } FreeCell;

INLINE u32 computed_bin(u64 size) {
  if (size <= 64) return size <= 8 ? 2 : (size + 3) >> 2;
  u32 shift = 61 - __builtin_clzl(size - 1);
  return 17 + (shift - 4) * 4 + (((size - 1) >> shift) & 3);
}
INLINE u32 bin_of(u64 size) { return !__builtin_constant_p(size) && LIKELY(size <= MAX_TABULATED) ? state.bins[(size + 3) >> 2] : computed_bin(size); }
INLINE u32 bin_size(u32 bin) { return bin <= 16 ? bin * 4 : (5 + (bin - 17) % 4) << (4 + (bin - 17) / 4); }
INLINE u64 usable_size(u64 size) { return size <= MAX_SMALL ? bin_size(bin_of(size)) : (size + PAGE - 1) & -PAGE; }

// The least size of a cell. Only inferred objects are that small.
#define GRANULE (8ul << HAS_PARTS)
INLINE u32 cell_size(u32 bin) { return std::max<u32>(bin_size(bin % BINS), bin < BINS || bin >= BINS + 4 ? 16 : GRANULE); }
INLINE u32 upper_cell_size(u32 bin) { return bin - BINS < BINS ? (cell_size(bin) + 15) & -16 : (cell_size(bin) + 31) & -32; }
INLINE B has_cell(u32 bin) { return state.runs[bin].free; }
INLINE P take_from_run(u32 bin) {
  Run& run = state.runs[bin];
  if (CHECKING && !run.free) die("a cell is taken from an empty run");
  P cell = R_P(run.first + __builtin_ctzl(run.free) * (__builtin_constant_p(bin) ? cell_size(bin) : run.size));
  // Or both terms would stay in registers.
  asm inline("" : "+r"(cell));
  // The stores to the cell do not have to wait for a branch, as they would for a multiplication.
  if (__builtin_constant_p(bin) && upper_cell_size(bin) != cell_size(bin) && UNLIKELY(run.size != cell_size(bin)))
    cell = R_P(*(volatile Address*)&run.first + __builtin_ctzl(*(volatile u64*)&run.free) * upper_cell_size(bin));
  __builtin_assume((u64)cell >= 16);
  __builtin_prefetch(cell + 384, 1);
  return run.free &= run.free - 1, cell;
}
INLINE P take_cell(u32 bin) {
  if (UNLIKELY(!has_cell(bin))) next_run(bin, AMID_OBJECT);
  return take_from_run(bin);
}
// For generated code, which only takes the first cell of a run by itself.
OUTLINE P refill(u32 bin) {
  if (!has_cell(bin) && (next_run(bin, AMID_OBJECT | BEFORE_CELL), UNLIKELY(!has_cell(bin)))) return (P)(u64)bin;
  Run& run = state.runs[bin];
  u64 skipped = __builtin_ctzl(run.free), cell = run.first + skipped * run.size;
  return run.free = run.free >> skipped >> 1, run.first = cell + run.size, R_P(cell);
}
INLINE u32 bin_of_numbers(u32 bin) {
  if (HAS_PARTS && (pages_in_bin[bin] > MAX_MIXED_PAGES || ((STRESSING || program.inspects) && collections % 2)) && !is_prebuilding) return NUMBERS_APART + bin;
  // They must not pass for a view, nor for a string at the end of the build.
  return UNLIKELY(bin == VIEW_SIZE / 4 || is_prebuilding) ? OF_WORDS + bin : bin;
}
// This never collects, but its operation may on the way back.
INLINE P take_storage(u32 bin, StorageKind kind = OF_WORDS) {
  if (STRESSING) catch_up_on_return();
  bin = kind == OF_NUMBERS ? bin_of_numbers(bin) : kind + bin;
  if (P cell = R_P(state.free[bin])) return state.free[bin] = ((FreeCell*)cell)->next, cell;
  if (UNLIKELY(!has_cell(bin))) next_run(bin, NEVER);
  return take_from_run(bin);
}
INLINE P new_cell(u64 size, B is_object) {
  if (size > MAX_SMALL) die("unsupported: an object of more than 8 KB");
  return take_cell(bin_of(size) + is_object * BINS);
}
// The next collection empties these lists.
INLINE void recycle(P cell) {
  R* list = &state.free[PAGE_OF(cell)->bin];
  *(FreeCell*)cell = FreeCell { 0, *list };
  *list = P_R(cell);
}
// How --check drops an object. A later use finds no header.
static void spoil(P o) { check_alive(P_V(o)), memset(o, 0xdb, PAGE_OF(o)->size), HEADER(o) = 0; }
// See fences.h.
constexpr u64 FENCE = 64;
struct Marker;
static void start_fences(void), end_fences(void), review_fences(Marker&), fence_text(u64), lift_fences(P, u64), set_fence(P, u64 used, u64 asked, u64 size);
static P fence_cell(P, u64 used, u64 asked);
static u32 move_fence(P cell);
// For what grows in a small cell. It is 0 for a large one.
INLINE u32 room_of_cell(P cell) { return FENCING ? move_fence(cell) : PAGE_OF(cell)->size; }
INLINE u64 with_fence(u64 size) { return !FENCING ? size : size <= MAX_SMALL ? std::min(size + FENCE, MAX_SMALL) : size + FENCE; }
INLINE P fenced(P cell, u64 asked, u64 used = 0) { return FENCING ? fence_cell(cell, used, asked) : cell; }
OUTLINE P alloc_pages_of_storage(u64 size, B zeroed, B is_plain = false) {
  if (UNLIKELY(until_collection < 0) || STRESSING) catch_up_on_return();
  return alloc_pages(size, zeroed, is_plain);
}
INLINE P alloc_long_storage(u64 size, StorageKind kind, B zeroed = false, B is_plain = false) {
  P p = alloc_pages_of_storage(size, zeroed, is_plain);
  if (kind == OF_NUMBERS) PAGE_OF(p)->has_only_numbers = true;
  if (kind == OF_VALUES) PAGE_OF(p)->bin = OF_VALUES;
  return p;
}
INLINE P alloc(u64 size, StorageKind kind = OF_WORDS) { return fenced(LIKELY(size <= MAX_SMALL) ? take_storage(bin_of(with_fence(size)), kind) : alloc_long_storage(with_fence(size), kind), size); }
OUTLINE P alloc_long_text(u64 size, B is_string) {
  P p = (collect_before(size), alloc_pages(size, false, true));
  return PAGE_OF(p)->has_only_numbers = true, PAGE_OF(p)->is_string = is_string, PAGE_OF(p)->is_bytes = !is_string, p;
}
INLINE P alloc_text(u64 size, B is_string = true) { return fenced(LIKELY(size <= MAX_SMALL) ? take_cell(bin_of(with_fence(size))) : alloc_long_text(with_fence(size), is_string), size); }
// The same for a cell that need not start a page, however long it is.
OUTLINE P alloc_medium_text(u64 size, B is_string) { return (suits_span(size) ? alloc_in_span(size) : 0) ?: alloc_text(size, is_string); }
INLINE P alloc_packed_text(u64 size, B is_string = true) { return LIKELY(size < MIN_MEDIUM) ? alloc_text(size, is_string) : alloc_medium_text(size, is_string); }
// For large storage in which numbers may lie between the references: the elements of an array with that tag, or a Table if it is 0.
INLINE void note_rows(P p, u32 tag) { PAGE_OF(p)->bin = OF_WORDS, PAGE_OF(p)[1].tag = tag; }
static B has_only_numbers(P array);
INLINE StorageKind kind_of_elements(P list);
INLINE P alloc_elements(P array, u64 size, B is_typed, B zeroed = false) {
  if (P p = is_typed && suits_span(size) ? take_from_span(size, zeroed) : 0) return p;
  StorageKind kind = is_typed ? OF_NUMBERS : kind_of_elements(array);
  if (size <= MAX_SMALL) return zeroed ? (P)memset(alloc(size, kind), 0, size) : alloc(size, kind);
  P p = fenced(alloc_long_storage(with_fence(size), kind, zeroed, is_typed), size, is_typed * size);
  if (kind == OF_WORDS) note_rows(p, TAG(array));
  if (is_typed) PAGE_OF(p)[1].tag = NEVER_LENT;
  return PAGE_OF(p)->has_only_numbers = has_only_numbers(array), PAGE_OF(p)->is_bytes = is_typed, p;
}
INLINE void unfence(P p) {
  if (FENCING && (u64)p >= HEAP) lift_fences(R_P(start_of_cell(P_R(p))), size_of_cell(start_of_cell(P_R(p))));
}
OUTLINE void dealloc(P p) { forget_storage(p); }
static B grow_in_place(P p, u64 bytes) {
  Page* page = PAGE_OF(p);
  if (page->size || page->head < first_own_page) return false;
  u64 from = page->head + page->count, to = page->head + (bytes >> PAGE_BITS);
  if (past_pairs(page->head, to) && !past_pairs(page->head, from)) return false;
  for (u64 n = from; n < to; n++)
    if (n >= PAGE_LIMIT || page_state[n] == USED) return false;
  if ((FENCING && to <= from) || (may_be_unmapped(to * PAGE) && !(could_map_pages(from, to + 1) && map_pages(from, to + 1)))) return false;
  unfence(p), claim_pages(page->head, from, to, false);
  return true;
}

#include "outside.h"
#include "handover.h"

// Where an object of an inferred class has references. A step is an offset, and the bits to leave out of the 64 there.
struct Outline {
  struct Step { u16 offset, shift; };
  // Those of the fields, then those of an element.
  u32 steps;
  u16 fields, element_steps;
  // These are 0 in a class without elements or without that side table.
  u16 element_size, tables[2];
  B has_storage, is_typed : 1;
  // Of the elements. Even without steps, they may refer to the image.
  B are_numbers : 1, are_values : 1;
  // Whether more steps follow, to what can only refer to the image. The first has their two counts.
  B has_fixed_steps : 1;
  std::span<const Step> traced_steps(B of_element) const { return { (Step*)R_P(steps) + of_element * fields, of_element ? element_steps : fields }; }
  std::span<const Step> fixed_steps(B of_element) const {
    if (!has_fixed_steps) return {};
    const Step* counts = (Step*)R_P(steps) + fields + element_steps;
    return { counts + 1 + of_element * counts->offset, of_element ? counts->shift : counts->offset };
  }
};
#define OUTLINE_OF(p) ((const Outline*)R_P(program.outlines))[TAG(p)]

// Regions

// Owners are the objects in a region that may have storage outside of it.
static VectorOf<Address> arena_chunks, arena_owners, outer_arenas;

OUTLINE P arena_refill(void) {
  constexpr u64 size = 4 * MAX_SMALL;
  P chunk = alloc_pages(size, false);
  vector_push(&arena_chunks, P_R(chunk));
  state.arena.end = chunk + size;
  return chunk;
}
static void arena_own(P p) { vector_push(&arena_owners, P_R(p)); }
static void arena_enter(void) {
  if (UNLIKELY(!state.arena.next)) state.arena.next = arena_refill();
  for (u64 word : { (u64)state.arena.next, (u64)state.arena.end, arena_chunks.length, arena_owners.length }) vector_push(&outer_arenas, word);
}
INLINE void array_free(P), bytes_free(P);
INLINE B is_typed(P);
static void arena_leave(void) {
  auto [next, end, chunks, owners] = *(Address(*)[4])(outer_arenas.items + (outer_arenas.length -= 4));
  for (P o; arena_owners.length > owners;) is_typed(o = R_P(arena_owners.items[--arena_owners.length])) ? bytes_free(o) : array_free(o);
  while (arena_chunks.length > chunks) dealloc(R_P(arena_chunks.items[--arena_chunks.length]));
  if (CHECKING) memset(R_P(next), 0, end - next);
  state.arena.next = R_P(CHECKING ? end : next);
  state.arena.end = R_P(end);
}

// Arrays. Strings begin the same way.

enum { OWNS_DATA = 1, SHIFTED = 2 };
// `extra` is capacity << 2 with the flags above.
struct Sequence {
  Header header;
  u32 length, data_word, extra;
  Sequence() = default;
  [[gnu::always_inline]] Sequence(Header header, u32 length = 0, Address data = 0, u32 extra = 0) : header(header), length(length), extra(extra) { point_at(data); }
  [[gnu::always_inline]] Address data(void) const {
#if RUNTIME_HAS_SITES
    return load_site<DATA_WORD, 8>(data_word);
#else
    return LIKELY(data_word >= LEAST_DATA) ? data_word : tested_data();
#endif
  }
  [[gnu::always_inline]] Address tested_data(void) const { return data_word - 1 < LEAST_DATA - 1 ? upper_data(header.bits, data_word) : data_word; }
  [[gnu::always_inline]] void point_at(Address data) {
    if (UNLIKELY(data >> 32)) header.bits ^= (header.bits ^ (u32)data << STRUCT_SHIFT) & DATA_IN_HEADER, data >>= DATA_BITS;
    data_word = (u32)data;
  }
};
#define LEN(p) (((Sequence*)(p))->length)
INLINE P data_of(Sequence* p) {
  if (CHECKING && !p->data_word && TAG(p) == STRING_TAG) die("a rope is taken for flat");
  if (CAN_STRESS && is_typed((P)p)) die("a typed array is taken for a list or a string");
  return R_P(p->data());
}
#define DATA(p) data_of((Sequence*)(p))
// These two have no barrier.
INLINE void point_data(auto a, auto data) {
#if RUNTIME_HAS_SITES
  if (!__builtin_constant_p((Address)data < UPPER)) return store_site<DATA_WORD, 8>(((Sequence*)a)->data_word, (Address)data);
#endif
  ((Sequence*)a)->point_at((Address)data);
}
INLINE void shift_data(auto a, i64 bytes) { point_data(a, ((Sequence*)a)->data() + bytes); }
#define EXTRA(p) (((Sequence*)(p))->extra)
// Quicker than to assign one. The compiler forgets what has been stored before the data.
INLINE void set_sequence(P p, i32 header, u32 length, Address data, u32 extra) { HEADER(p) = header, point_data(p, data), LEN(p) = length, EXTRA(p) = extra; }
INLINE void set_data(P a, P data) { point_data(a, data), note_store(a + 8); }
#define MAX_LENGTH (1 << 29)
static_assert(MAX_LENGTH < IMAGE);
// These three are as in snapshot.ts. In 32 bits, the sum of the lengths of two strings fits, and so do the bytes of one, but nothing more.
#define TOO_LONG ((i64)program.too_long)
#define MAX_TEXT i64_min(TOO_LONG + (1 << 15), 1l << 31)
#define MAX_POSITION ((i64)program.max_position)
// Of a view. The same, or as in types.ts.
#define MAX_BYTES ((i64)program.max_bytes)
// No cache ever sees the bytes of an ArrayBuffer, so their length may be an address.
constexpr u64 MAX_BUFFER = UINT32_MAX;
#define HOLE 4
static u64 skipped_elements;
// The engine also takes an array for sparse if no more than one in so many elements is there.
constexpr u64 SPARSE_COST = 8;
// Whether an array should rather be sparse, if it has `count` elements behind the `dense` ones. A length that was asked for may be far larger.
INLINE B is_far(u64 length, u64 dense, u64 count) {
  // A few tables with wide gaps are faster dense, but thousands would fill the heap.
  u64 near = skipped_elements < (CHECKING ? 1 << 18 : 1 << 21) ? 1 << 17 : MIN_FAR;
  return length > MAX_LENGTH || (length > near + 1 && length > dense + 256 + (length > MAX_PADDED / 4 ? 4 : HAS_PARTS ? SPARSE_COST : 32) * count);
}
INLINE B is_far_index(u64 index, u64 dense) {
  if (index > dense + MIN_FAR && index <= 1 << 17) skipped_elements += index - dense;
  return is_far(index + 1, dense, 0);
}
// That of the latest long `Array(n)`.
NO_ROOT u64 expected_length;
// The latest lengths that have left an array sparse although there would have been room.
NO_ROOT u32 postponed_lengths[16], postponements;
// The most that was left of a gigabyte when such a length was set. What was in use by then is no padding.
NO_ROOT i64 room_before_padding;
// In parts, the latest of them that has turned out to be meant as room. Being sparse at first would split the gaps that the next such arrays need.
NO_ROOT u64 gathered_length;
// The latest array that was padded for that reason. Its storage may have been freed, so what is there is only a hint.
NO_ROOT struct { P data; u64 length; } trusted_padding;
INLINE void note_padding(P a, u64 length) { if (UNLIKELY(length > FREELY_PADDED) && length == trusted_padding.length) trusted_padding.data = DATA(a); }
// How often such an array has stayed empty.
NO_ROOT u32 wasted_paddings;
UNSANITIZED RARE B was_padding_used(void) {
  auto [data, length] = trusted_padding;
  u32 holes = 0, elements = 0;
  // A program may only mark the middle or the like.
  for (u64 n = 1; data && n < 64; n++) if (V x = ((V*)data)[length * n / 64 + 1009]) x == HOLE ? holes++ : elements++;
  return !data || elements > 1 || (wasted_paddings += !!holes, false);
}
// After each of those, eight times as many lengths in a row have to be meant as room.
static void note_gathering(u64 length) {
  NO_ROOT u32 streak, latest;
  streak = postponements - std::exchange(latest, postponements) > 1 ? 1 : streak + 1;
  if (streak >> 3 * std::min(wasted_paddings, 10u)) gathered_length = length, trusted_padding = {};
}
// Holes may take a small part of the memory that the process is allowed. It may need the rest later.
INLINE B has_memory_to_pad(u64 length) {
  NO_ROOT u64 granted, refused;
  u64 total = state.used_pages * PAGE + 16 * length;
  if (total > std::max(granted, 32ul << 20) && total <= refused - 1) (has_memory_for(12 * total) ? granted : refused) = total;
  return total <= std::max(granted, 32ul << 20);
}
constexpr u64 HOLES_PER_ELEMENT = 512;
static void array_expect(u64 length) { expected_length = length; }
// A length that is far beyond the elements is often only meant as a limit.
RARE B is_far_long_length(P a, u64 length) {
  if (length > MAX_PADDED) return is_far(length, LEN(a), 0);
  if ((length == std::exchange(expected_length, 0) && (i64)(8 * length + (last_heap_end() - HEAP) / 4) < room_in_heap()) || length <= HOLES_PER_ELEMENT * LEN(a) || length <= EXTRA(a) >> 2) return false;
  if (length <= 2 * gathered_length && 2 * length >= gathered_length) {
    if (was_padding_used()) return trusted_padding = { 0, length }, false;
    gathered_length = 0;
  }
  room_before_padding = i64_max(room_before_padding, (1 << 30) - state.used_pages * PAGE);
  if (length <= MAX_PADDED / 4 && state.used_pages * PAGE + room_before_padding < 1536 << 20 && !lacks_pages_for(16 * length) && has_memory_to_pad(length)) return false;
  return postponed_lengths[postponements++ % std::size(postponed_lengths)] = length, true;
}
// Whether a sparse array with so many entries has room for the next ones, and for being dense if it is about to be. It may collect.
RARE B has_room_while_far(u64 length, u64 dense, u64 count, u64 size) {
  return has_room(64 * count + (is_far(length, dense, count + 1024) ? 0 : size * length));
}
INLINE B takes_far_element(u64 length, u64 dense, u64 count, u64 size) { return LIKELY(count % 1024 || !count) || has_room_while_far(length, dense, count, size); }
// As is_far, for one that is sparse. A length that was meant as room shows by being used.
static B stays_far(u64 length, u64 dense, u64 count) {
  if (!is_far(length, dense, count)) return false;
  if (!postponements || length > HOLES_PER_ELEMENT * (dense + count) || !std::ranges::count(postponed_lengths, length)) return true;
  // Looking for room takes too long to do it for each element. Only in parts may this collect.
  if (!HAS_PARTS) return (page_top * PAGE + 9 * length > heap_end() - PAGE && (dense + count) % 4096) || cannot_get_pages_for(9 * length);
  if (!lacks_pages_for(9 * length) || makes_room(8 * length)) return note_gathering(length), false;
  return std::ranges::replace(postponed_lengths, (u32)length, 0u), true;
}
INLINE B is_far_length(P a, u64 length) { return UNLIKELY(length > FREELY_PADDED) && is_far_long_length(a, length); }

[[noreturn]] RARE void out_of_bounds(void) { die("unsupported: an array shrank while a built-in was walking it"); }
INLINE void array_free(P a) {
  if (!(EXTRA(a) & OWNS_DATA)) return;
  P data = DATA(a);
  if (UNLIKELY(EXTRA(a) & SHIFTED)) {
    u32 size = PAGE_OF(--data)->size;
    if (size) data -= ((u64)data & (PAGE - 1)) % size;
  }
  dealloc(data);
}
// In bytes, of an array that owns its elements.
static u64 room_in_front(P a) {
  if (!(EXTRA(a) & SHIFTED)) return 0;
  P before = DATA(a) - 1;
  Page* page = PAGE_OF(before);
  return 1 + (page->size ? ((u64)before & (PAGE - 1)) % page->size : before - PAGE_START(page->head));
}
// With room for so many elements on each side.
static void array_center(P a, u64 count, u64 size) {
  u64 room = count * size;
  P moved = (P)memcpy(alloc_elements(a, 2 * room + LEN(a) * size, false) + room, DATA(a), LEN(a) * size);
  // The collector must not take what was there before for the start of a string.
  HEADER(moved - room) = 0, array_free(a);
  set_data(a, moved), EXTRA(a) = (LEN(a) + count) << 2 | OWNS_DATA | SHIFTED;
}
// Gives the room in front back, and returns whether so many elements fit then. One that keeps having hardly any gets a little more.
OUTLINE B array_slide(P a, u64 count, u64 size) {
  static u32 misses;
  u64 bytes = room_in_front(a), capacity = (EXTRA(a) >> 2) + bytes / size;
  if (capacity - LEN(a) < LEN(a) / 128 && ++misses % 61 == 0) array_center(a, LEN(a) / 32, size);
  else if (bytes && count <= capacity) {
    set_data(a, (P)memmove(DATA(a) - bytes, DATA(a), LEN(a) * size)), note_stores(DATA(a), LEN(a) * size);
    EXTRA(a) = capacity << 2 | OWNS_DATA;
  }
  return count <= EXTRA(a) >> 2;
}
PROCESS_VARIABLES
// Some of the arrays that have given up their room, with the length that was left, and the capacity that they had until they get it back.
// The last is a sample, which stays for longer. Collections take out the dead.
struct Trimmed { R array; u32 length, capacity; };
static std::array<Trimmed, 512 + 1> trimmed_arrays;
static B has_trimmed_arrays;
// Since the sample was taken, and until the next is. And so many short arrays keep their room.
static struct { u32 count, period, pause; } trimming;
// Of marked storage, since the last full collection. The pace counts on them until the next.
static i64 trimmed_bytes;
// Of marked storage too, over many collections. Once that is more than all of the heap, arrays must be taking the room back.
static i64 lately_trimmed;
KEPT_VARIABLES
// Returns whether the room counts as gone. To take it back then costs several full collections, which is only little next to an array that is most of the heap.
INLINE B note_trimmed(u64 bytes, B is_marked) {
  i64 all = (page_top - i64_max(first_own_page, FIRST_PAGE)) * PAGE;
  lately_trimmed = i64_min(lately_trimmed + is_marked * bytes, 2 * all);
  if (lately_trimmed > all && 2 * bytes <= state.used_pages * PAGE) return false;
  return trimmed_bytes += is_marked * bytes, true;
}
INLINE Trimmed& trimmed_at(P a) { return trimmed_arrays[(u32)P_R(a) * 0x9e3779b1u >> 23]; }
// One that is being filled again gets what it had, since doubling would end above that. The next few are likely to be filled again too.
INLINE u64 regained_capacity(P a, u64 wanted) {
  Trimmed& known = trimmed_at(a);
  if (LIKELY(!has_trimmed_arrays || known.array != P_R(a)) || known.capacity > 16 * wanted || known.capacity < wanted) return wanted;
  // A few more elements are no sign of that, and would not pay for the copy when it is cut again.
  if (wanted < 4ul * known.length) return wanted;
  return trimming.pause = std::min(trimming.pause + 32, std::max(trimming.pause, 1u << 14)), std::exchange(known.capacity, 0);
}
// Under a limit, an array that cannot double grows by less, and in place if it can. Returns its new size in bytes, or 0 if it has to move.
RARE u64 array_stretch(P a, u64 least, u64 most) {
  for (u64 spare = most - least; (EXTRA(a) & 3) == OWNS_DATA; spare /= 2) {
    if (u64 bytes = usable_size(least + spare); !is_short_of(spare + spare / 4) && grow_in_place(DATA(a), bytes)) return bytes;
    if (spare <= least / 32) break;
  }
  return 0;
}
// The bytes to move to, or 0 if it has grown in place. It may collect.
RARE u64 affordable_storage(P a, u64 least, u64 most, u64 size) {
  if (most <= least + PAGE || (lean.is_on ? look_at_limits() : (void)0, !lacks_pages_for(most + most / 8))) return most;
  collect(AMID_OBJECT | FULLY);
  if (u64 bytes = array_stretch(a, least, most)) return EXTRA(a) = i64_min(bytes / size, MAX_LENGTH) << 2 | OWNS_DATA, 0;
  return usable_size(least + affordable_room(least, most - least));
}
// The first elements of a local array lie beside it, where the collector would go on finding them.
INLINE void wipe_first_storage(P a, P data, u32 size) {
  if (LIKELY(LEN(a) * size < 64) || (u64)a < STACK_BOTTOM) return;
  if (HAS_PARTS ? data == a + 32 : (u64)a < HEAP && u64(data - a) < 160) memset(data, 0, LEN(a) * size);
}
OUTLINE void clear_sparingly(u64* from, u64* to);
// Of storage that is new or has just grown. A search does not know how much of it is in use, and would find what earlier cells have left.
INLINE void blank_spare_room(P data, u64 used, u64 bytes) {
  // These have their own patterns for what is free, which show a read of the spare room. Only clearing shows that it is none.
  if (((CHECKING || program.inspects) && collections % 2) || used >= bytes) return;
  // The elements bring in the system's pages up to here. The others may never have been touched.
  u64 at = std::min(bytes, roundUpToMultipleOf<4096>(used));
  for (memset(data + used, 0, at - used); at < bytes; at += 4096)
    if (at < PAGE || !WAS_CLEAN(*PAGE_OF(data + at))) clear_sparingly((u64*)(data + at), (u64*)(data + std::min(bytes, at + 4096)));
}
// A bit for each bin that a growing list or text does not skip. See stops.h.
NO_ROOT u64 list_stops, text_stops;
// Whether the heap is much of the memory that there is, and whether lists have had a stop since, in a program with dynamic objects.
NO_ROOT B saves_room, fits_lists;
// The size for what needs so many bytes, and would usually get more.
INLINE u64 next_stop(u64 stops, u64 needed, u64 usual) {
  if (LIKELY(!stops) || needed > MAX_SMALL) return usual;
  return (stops &= -1ul << bin_of(needed)) ? std::min<u64>(bin_size(std::countr_zero(stops)), usual) : usual;
}
template<B may_refuse> INLINE B move_elements(P a, u64 count, u32 size) {
  if (may_refuse && count > MAX_LENGTH) return false;
  if (count > MAX_LENGTH) die("out of memory: an array of more than 2^29 elements");
  if (Page* page = (EXTRA(a) & 3) == (OWNS_DATA | SHIFTED) && count < MAX_LENGTH / 2 ? PAGE_OF(DATA(a) - 1) : 0)
    // Each slide stands for a `splice` that has not moved the elements.
    if (!page->size && state.pages[page->head].outgrown && (state.pages[page->head].outgrown = false, array_slide(a, count, size))) return true;
  // A short queue would move every few steps.
  u64 least = (EXTRA(a) & 3) == (OWNS_DATA | SHIFTED) ? std::clamp<u64>(2 * PAGE_OF(DATA(a) - 1)->size, 16, 256) : 16;
  u64 bytes = usable_size(i64_max(regained_capacity(a, i64_max(count, LEN(a) * (LEN(a) < 16 ? 3ul : 2ul))) * size, least));
  if (!(EXTRA(a) & SHIFTED)) bytes = next_stop(list_stops, count * size, bytes);
  if (UNLIKELY(bytes > 1 << 20) && is_near_end(bytes) && !(bytes = affordable_storage(a, count * size, bytes, size))) return true;
  // Growing in place could take the room that the error needs.
  if (may_refuse && UNLIKELY(bytes >= 8 * state.sure_elements) && !has_pages_for(bytes)) return false;
  if (bytes <= MAX_SMALL || (EXTRA(a) & 3) != OWNS_DATA || !grow_in_place(DATA(a), bytes)) {
    // A collection here guesses at all of the array's cell. Its spare room has the elements of an earlier one, whose addresses are in use again.
    if (UNLIKELY(bytes > MAX_SMALL) && !LEN(a) && !(EXTRA(a) & 3) && u64(DATA(a) - a) < 64) memset(DATA(a), 0, (EXTRA(a) >> 2) * size);
    P data = (collect_before(bytes), alloc_elements(a, bytes, false));
    UNLIKELY(bytes > MAX_SMALL) && EXTRA(a) & OWNS_DATA ? hand_over(data, DATA(a), (u64)LEN(a) * size) : copy_bytes(data, DATA(a), (u64)LEN(a) * size);
    EXTRA(a) & OWNS_DATA ? array_free(a) : wipe_first_storage(a, DATA(a), size);
    set_data(a, data);
  }
  if (kind_of_elements(a) != OF_NUMBERS) blank_spare_room(DATA(a), i64_max(count, LEN(a)) * size, bytes);
  return EXTRA(a) = i64_min(size & (size - 1) ? bytes / size : bytes >> __builtin_ctz(size), MAX_LENGTH) << 2 | OWNS_DATA, true;
}
OUTLINE void array_move(P a, u64 count, u32 size) { move_elements<false>(a, count, size); }
OUTLINE B array_moves(P a, u64 count, u32 size) { return move_elements<true>(a, count, size); }
INLINE B stays_short(P a, u64 count, u32 size) { return count <= 32 && (size == 4 || size == 8) && !(EXTRA(a) & SHIFTED); }
INLINE void grow_short(P a, u64 count, u32 size) {
  u32 capacity = count <= 4 ? 4 : count <= 8 && !LEN(a) ? 8 : count <= 16 ? 16 : 32;
  if (UNLIKELY(list_stops)) capacity = next_stop(list_stops, count * size, capacity * size) >> std::countr_zero(size);
  P old = DATA(a), data = take_storage(state.bins[capacity * size / 4], kind_of_elements(a));
  if (LEN(a)) (ASAN_ENABLED ? copy_bytes : copy_chunks)(data, old, LEN(a) * size);
  set_data(a, data);
  if (std::exchange(EXTRA(a), capacity << 2 | OWNS_DATA) & OWNS_DATA) dealloc(old);
  else wipe_first_storage(a, old, size);
}
OUTLINE void array_grow(P a, u64 count, u32 size) { stays_short(a, count, size) ? grow_short(a, count, size) : array_move(a, count, size); }
// For what can throw. An array that finds no room stays as it is.
OUTLINE B array_grows(P a, u64 count, u32 size) { return stays_short(a, count, size) ? (grow_short(a, count, size), true) : array_moves(a, count, size); }
INLINE B list_takes(P a, u64 more) { return LIKELY(LEN(a) + more <= EXTRA(a) >> 2) || array_grows(a, LEN(a) + more, 8); }
[[clang::preserve_most]] RARE B long_list_fits(u64 count) { return count <= MAX_LENGTH && has_pages_for(8 * count); }
// Of a new one. It may collect.
INLINE B list_fits(u64 count) { return LIKELY(count < state.sure_elements) || long_list_fits(count); }
INLINE void array_reserve(P a, u64 count, u32 size) {
  if (UNLIKELY(count > EXTRA(a) >> 2)) array_grow(a, count, size);
}
static B is_marked_cell(Address);
OUTLINE void give_up_room(P a, u64 size, Trimmed& known) {
  u64 capacity = i64_max(LEN(a), 4);
  Address old = P_R(DATA(a)) - !!(EXTRA(a) & SHIFTED);
  if (!(EXTRA(a) & OWNS_DATA) || EXTRA(a) >> 2 < 8 * capacity || old < first_own_page * PAGE || is_framed(P_V(a)) || is_prebuilding) return;
  // A small cell that has survived a collection is not free before another, so an array that is filled again would have two.
  if ((PAGE_OF(old)->size && is_marked_cell(start_of_cell(old))) || lacks_pages_for(with_fence(capacity * size))) return;
  auto& [count, period, pause] = trimming;
  // More are taking turns than the table holds.
  if (trimmed_arrays.back().array == P_R(a)) pause = 32 * std::exchange(count, 0);
  if (++count > period) trimmed_arrays.back().array = P_R(a), count = 0, period = period < 1 << 18 ? 2 * period + 1024 : 0;
  known = { P_R(a), LEN(a), EXTRA(a) >> 2 }, has_trimmed_arrays = true;
  Address cell = start_of_cell(old);
  i64 most = note_trimmed(size_of_cell(cell), is_marked_cell(cell)) ? i64_max(until_collection, allowance) : INT64_MAX;
  P data = alloc_elements(a, capacity * size, false);
  // Nothing else may ever write to it, and the inspector takes a cell that is all poison for a free one.
  HEADER(data) = 0, copy_bytes(data, DATA(a), LEN(a) * size), array_free(a);
  set_data(a, data), EXTRA(a) = capacity << 2 | OWNS_DATA;
  // Or garbage would fill all of that room, even what the array has never touched.
  until_collection = i64_min(until_collection, most);
}
// After a new length has cut off many elements. An array that has been filled again keeps its room from then on. It does not collect.
OUTLINE void array_trim(P a, u64 size) {
  Trimmed& known = trimmed_at(a);
  if (known.array == P_R(a)) return;
  if (trimming.pause && EXTRA(a) >> 2 <= 2048) trimming.pause--;
  else give_up_room(a, size, known);
}
// For the lists of a table that has shrunk. It does not collect.
OUTLINE void array_fit(P a, u64 size) {
  u64 capacity = i64_max(LEN(a), 4);
  if ((EXTRA(a) & 3) != OWNS_DATA || EXTRA(a) >> 2 < 3 * capacity || P_R(DATA(a)) < first_own_page * PAGE || is_framed(P_V(a)) || is_prebuilding || lacks_pages_for(with_fence(capacity * size))) return;
  P data = alloc_elements(a, capacity * size, false);
  HEADER(data) = 0, copy_bytes(data, DATA(a), LEN(a) * size), array_free(a);
  set_data(a, data), EXTRA(a) = capacity << 2 | OWNS_DATA;
}
// An array under ever new ids has holes in all but its last part. "delete" in src/emit.ts has the same test.
INLINE u64 most_when_thin(P a) { return LEN(a) / (LEN(a) > MAX_PADDED / 4 ? 16 : 128); }
INLINE B may_be_thin(P a, u64 deleted) { return UNLIKELY(LEN(a) >= MIN_THINNED) && deleted + most_when_thin(a) >= LEN(a); }
// It has to have grown since it was first found so: one that is only emptied may be filled again.
template<typename T> static B is_thin(P a, T hole) {
  static u64 credit;
  static struct { R array; u32 length; } found[251];
  if ((credit += 32) < LEN(a) || is_prebuilding) return false;
  u64 left = most_when_thin(a);
  if (credit = 0; !std::ranges::all_of(std::span((T*)DATA(a), LEN(a)), [&](T item) { return item == hole || left--; })) return false;
  auto& first = found[P_R(a) % std::size(found)];
  if (first.array != P_R(a) || first.length > LEN(a)) first = { P_R(a), LEN(a) };
  return LEN(a) > first.length && std::exchange(first.array, 0);
}
// Its elements behind MIN_FAR are elsewhere now.
static void cut_thin(P a, u64 size) {
  Trimmed unknown;
  LEN(a) = MIN_FAR + 1, give_up_room(a, size, unknown);
}
// For long arrays of R or V.
static void array_pad(P a, u64 count, u64 size) {
  auto pad = [&](auto* elements) { std::fill(elements + LEN(a), elements + count, HOLE); };
  size == 4 ? pad((u32*)DATA(a)) : pad((u64*)DATA(a));
}
// Takes a few elements from near the start of a long array to its end. That makes a queue of `splice` amortized O(1), in the room that it has.
OUTLINE B array_advance(P a, u64 from, u64 count, u64 size) {
  u64 length = LEN(a), bytes = count * size;
  if (length + count > EXTRA(a) >> 2 && !array_slide(a, length + count, size)) return false;
  if (Page* page = PAGE_OF(DATA(a)); !page->size) state.pages[page->head].outgrown = true;
  P data = DATA(a);
  note_stores(memcpy(data + length * size, data + from * size, bytes), bytes);
  if (from) note_stores(memmove(data + bytes, data, from * size), from * size);
  // The collector may search all of the storage.
  memset(data, 0, bytes);
  return set_data(a, data + bytes), EXTRA(a) = (EXTRA(a) - (count << 2)) | SHIFTED, true;
}
// Moves the elements from `middle` on in front of those from `from` on.
static void array_rotate(P a, u64 from, u64 middle, u64 size) {
  if (from >= middle || middle >= LEN(a)) return;
  char few[512];
  u64 left = (middle - from) * size, right = (LEN(a) - middle) * size;
  if ((STRESSING ? 4 * middle < LEN(a) : right > 16384 && 64 * middle < LEN(a)) && EXTRA(a) & OWNS_DATA && LEN(a) < MAX_LENGTH / 2 && array_advance(a, from, middle - from, size)) return;
  P at = DATA(a) + from * size;
  if (!from && left > 1024 && 8 * right < left && EXTRA(a) & OWNS_DATA && LEN(a) < MAX_LENGTH / 2 && (room_in_front(a) > right || list_fits(LEN(a) * size / 4))) {
    // Room in front makes `unshift` amortized O(1).
    if (room_in_front(a) <= right) array_center(a, LEN(a) / 2, size), at = DATA(a);
    copy_bytes(at - right, at + left, right), note_stores(at - right, right);
    set_data(a, at - right);
    EXTRA(a) += (LEN(a) - middle) << 2;
    return;
  }
  note_stores(at, left + right);
  if (right <= sizeof few) copy_bytes(few, at + left, right), memmove(at + right, at, left), copy_bytes(at, few, right);
  else if (left <= sizeof few) copy_bytes(few, at, left), memmove(at, at + left, right), copy_bytes(at + right, few, left);
  else std::rotate(at, at + left, at + left + right);
}
// Moves the element at `from` down to `to`.
static void array_sink(P a, u64 to, u64 from, u64 size) {
  if (to >= from || from >= LEN(a)) return;
  P first = DATA(a) + to * size, last = DATA(a) + from * size;
  note_stores(first, last + size - first);
  auto sink = [&](auto item) { memcpy(&item, last, sizeof item), memmove(first + sizeof item, first, last - first), memcpy(first, &item, sizeof item); };
  if (size == 4) return sink(u32 {});
  if (size == 8) return sink(u64 {});
  char item[256];
  if (size > sizeof item) std::rotate(first, last, last + size);
  else copy_bytes(item, last, size), memmove(first + size, first, last - first), copy_bytes(first, item, size);
}

// Typed arrays

// The bytes may be anywhere. See outside.h.
struct __attribute__((packed, aligned(4))) Typed { Header header; u32 length; P bytes; };
INLINE P typed_bytes(P view) {
  if (CAN_STRESS && TAG(view) && !is_typed(view)) die("a list or a string is taken for a typed array");
  return ((Typed*)view)->bytes;
}
#define BYTES_OF(view) typed_bytes((P)(view))
// Of a typed array or a flat string.
INLINE P start_of_bytes(P p) { return TAG(p) == STRING_TAG ? DATA(p) : BYTES_OF(p); }
INLINE B owns_bytes(P view) { return HEADER(view) & OWNS_BYTES; }
RARE void note_long_view(u32 length, P bytes);
INLINE void set_bytes(P view, u64 length, P bytes, i32 flags) {
  if (UNLIKELY(length >= IMAGE)) note_long_view(length, bytes);
  HEADER(view) = (HEADER(view) & ~(OWNS_BYTES | KEEPS_BYTES)) | flags, LEN(view) = length, ((Typed*)view)->bytes = bytes;
  if (flags) note_store(view + 8);
}
INLINE void dealloc_bytes(P p) { is_outside(p) ? free_outside(p) : dealloc(p); }
INLINE void bytes_free(P view) { if (owns_bytes(view)) dealloc_bytes(BYTES_OF(view)); }
INLINE B is_too_long(u64 count, u64 size) { return UNLIKELY(count > MAX_LENGTH) && count > MAX_BYTES / size; }
INLINE void give_bytes(P a, u64 count, u64 bytes, B zeroed) {
  set_bytes(a, count, try_outside(bytes, zeroed) ?: (collect_before(bytes), alloc_elements(a, bytes, true, zeroed)), OWNS_BYTES);
}
INLINE void array_typed(P a, u64 count, u64 size, B zeroed) {
  if (is_too_long(count, size)) die("out of memory: an array of more than 2^29 elements");
  give_bytes(a, count, count * size, zeroed);
}
// For the bytes of an ArrayBuffer, which have had none so far.
RARE void bytes_lengthen(P bytes, u64 size) { bytes_free(bytes), set_bytes(bytes, 0, 0, 0), give_bytes(bytes, (u32)size, (u32)size, true); }
OUTLINE void array_zeroed(P a, u64 count, u64 size) { array_typed(a, count, size, true); }
INLINE u32 clamp_byte(f64 x) { return x > 255 ? 255 : x > 0 ? nearbyint(x) : 0; }
// The pages that dyn_detach has to search.
LARGE_TABLE(B, has_views, PAGE_LIMIT);
// Each search begins an epoch. The views of a buffer are only on pages that have got one since the epoch in which it was made.
LARGE_TABLE(u32, view_epochs, PAGE_LIMIT);
static u32 view_epoch;
// The latest views, with their epochs. Those of a new buffer are all here. Any of them may have been freed.
NO_ROOT struct { R view; u32 epoch; } latest_views[32];
NO_ROOT u32 view_count;
INLINE auto& latest_view(u32 n) { return latest_views[(view_count - n) % std::size(latest_views)]; }
struct [[gnu::packed]] IndexedView {
  u64 bytes : 56, view : 40;
  B operator<(const IndexedView& other) const { return bytes < other.bytes; }
};
// Once dyn_detach has searched the same pages often: the views from before an epoch, each with its bytes. Neither of those moves.
// All but the last few are sorted. Any of them may have been freed.
static struct { WTF::Vector<IndexedView>* entries; u32 epoch, view_count, pages, idle_collections; u64 sorted, limit, searched_pages; } view_index;
INLINE void drop_view_index(void) { delete std::exchange(view_index, {}).entries; }
INLINE void age_view_index(void) { if (view_index.idle_collections++ > 2) drop_view_index(); }
INLINE void note_view(P view) {
  if (program.realm || UNLIKELY(view_epoch)) has_views[(u64)view >> PAGE_BITS] = true;
  if (UNLIKELY(view_epoch)) view_epochs[(u64)view >> PAGE_BITS] = view_epoch, view_count++, latest_view(0) = { P_R(view), view_epoch };
}
INLINE void keep_data(P view) { set_bytes(view, LEN(view), BYTES_OF(view), KEEPS_BYTES); }
static void bytes_adopt(P bytes, P owner, u64 size) {
  note_view(owner);
  if (LEN(owner) * size > MAX_BUFFER) die("out of memory: a buffer of 2^32 bytes");
  bytes_free(bytes), set_bytes(bytes, LEN(owner) * size, BYTES_OF(owner), HEADER(owner) & (OWNS_BYTES | KEEPS_BYTES));
  HEADER(owner) &= ~(OWNS_BYTES | KEEPS_BYTES);
}
// Takes a new Uint8Array without a buffer, and leaves it empty.
static void bytes_hand_over(P to, P from) { bytes_adopt(to, from, 1), set_bytes(from, 0, 0, 0); }
static B bytes_view(P view, P bytes, u64 offset, u64 count, u64 size) {
  if (offset > LEN(bytes) || count > (LEN(bytes) - offset) / size || is_too_long(count, size)) return false;
  return bytes_free(view), note_view(view), set_bytes(view, count, BYTES_OF(bytes) + offset, 0), true;
}
INLINE i64 bytes_offset(P view, P bytes) { return std::min<u64>(BYTES_OF(view) - BYTES_OF(bytes), MAX_BUFFER); }
static void bytes_copy(P to, u64 at, P from, u64 size) { memmove(BYTES_OF(to) + at * size, BYTES_OF(from), LEN(from) * size); }
// These two count in elements of that size, and clamp their ranges.
static void typed_move(P to, u64 at, P source, u64 from, i64 count, u64 size) {
  if (at < LEN(to) && from < LEN(source) && count > 0) memmove(BYTES_OF(to) + at * size, BYTES_OF(source) + from * size, i64_min(count, i64_min(LEN(to) - at, LEN(source) - from)) * size);
}
static void typed_repeat(P a, u64 from, i64 to, u64 size) {
  i64 count = i64_min(to, LEN(a)) - from;
  if (i64 bytes = count * size; bytes >= 16 && bytes <= 512) {
    P at = BYTES_OF(a) + from * size, last = at + bytes - 16;
    u64 word = size == 1 ? (u8)*at * 0x0101010101010101ul : size == 2 ? UNTYPED(u16, at) * 0x0001000100010001ul : size == 4 ? UNTYPED(u32, at) * 0x100000001ul : UNTYPED(u64, at);
    u64 __attribute__((vector_size(16))) both = { word, word };
    for (; at < last; at += 16) memcpy(at, &both, 16);
    return (void)memcpy(last, &both, 16);
  }
  for (i64 done = 1; done < count; done *= 2) typed_move(a, from + done, a, from, i64_min(done, count - done), size);
}
static void bytes_move_within(u64 memory, u64 to, u64 from, u64 count) { memmove((P)(memory + to), (P)(memory + from), count); }
static void wasm_fill(P memory, u64 to, u64 byte, u64 count) { memset(memory + to, byte, count); }
INLINE u64 in_order(u64 bits, u64 size, B big) { return big ? __builtin_bswap64(bits) >> (64 - 8 * size) : bits; }
INLINE i64 bytes_get(P view, u64 at, u64 size, B big) {
  P p = BYTES_OF(view) + at;
  return in_order(size == 4 ? UNTYPED(u32, p) : size == 8 ? UNTYPED(u64, p) : size == 2 ? UNTYPED(u16, p) : (u8)*p, size, big);
}
INLINE void bytes_set(P view, u64 at, u64 size, B big, u64 bits) {
  bits = in_order(bits, size, big);
  copy_bytes(BYTES_OF(view) + at, (P)&bits, size);
}
// A NaN with an arbitrary payload would be a pointer once it is in a V.
INLINE f64 purify(f64 x) { return LIKELY(x == x) ? x : NAN; }
INLINE f64 bytes_get_float(P view, u64 at, u64 size, B big) {
  u64 bits = bytes_get(view, at, size, big);
  return purify(size == 4 ? __builtin_bit_cast(f32, (u32)bits) : from_bits(bits));
}
INLINE void bytes_set_float(P view, u64 at, u64 size, B big, f64 x) {
  bytes_set(view, at, size, big, size == 4 ? __builtin_bit_cast(u32, (f32)x) : __builtin_bit_cast(u64, x));
}
