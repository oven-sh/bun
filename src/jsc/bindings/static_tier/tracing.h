// clang-format off
// Frees what the compiler has not proven an owner for. A collection marks what the roots lead to,
// and allocation takes the other cells without reading them. Only moving.h moves any. See "Tracing" in DESIGN.md.
//
// A cell is old once two collections have marked it, or one while most survivors go on living. Its mark then stays until the next full collection.
// The others start from the cards that "note_store" has set.
//
// These are all the places where a collection may start. Each kind has its own test under BUN_STATIC_STRESS.
// 1. In the runtime, where it takes an object, a string or the large storage of an array, or asks for room. Not in "alloc" or "flatten".
//    Its frames are guessed at, so a pointer into a cell will do, but not one to its end. With AMID_OBJECT, an object that the stack
//    points at may be unfinished. Any other must be whole. The stores that fill a cell which the stack points at need no barrier.
// 2. On the way back to generated code, from whatever may call "flatten" or returns a cell that it has just taken. See returns.h. That includes functions
//    that only "read". No frame of the runtime is left, so all that is still needed has to be in the result, in a root or in "state.pair".
//    Only the result may be unfinished, and only in a program with a realm.
// 3. In malloc, while "waiting_frame" says that a native or the engine runs. See budget.h. Their frames are not searched, so they only
//    have what their caller or the bridge keeps, and change this heap within an "InHeap". They may be amid any change of their own data,
//    and hold any lock. So such a collection is never joint, lets go of nothing of the engine's, and leaves each view with its owner.
// 4. For the engine, wherever it could send a request. It switches to the program's stack, which is as in 1. See "host_switch".
// 5. Between jobs. Only here do cells move, other than those that a root or another thread has. See moving.h.
//
// In all but 3, the engine may collect too, if "can_engine_collect". See joint.h. It then frees any of its objects that has no root, but no script runs.
// In all but 3, a full collection may give a view other characters, unless the stack or a root of the runtime's own has the view or an address in its owner. See owners.h.
// In all of them, a word in a frame of generated code is no root if the table of that call takes it for dead or for a number. See stale.h.
// None starts within another. One that is asked for on the engine's stack in any other way is left out.
// If memory is short, any of them may be followed by others before its caller goes on. See pending.h.

// A bit for each GRANULE. After "settle", the second has the cells that it has reached only once.
static u64 *live_bits, *lone_bits;
// During a full collection, the first has the marks from before. In parts, the two have the age of each survivor instead:
// only the first until an epoch ends, only the second until the next one does, and both once it is old.
static u64 *older_bits, *ripe_bits;
// The cards as the last collection has found them. Those of the image and the build have an age there instead, and never get to 0 again.
static u8* earlier_cards;
constexpr u8 RECENT_CARD = 2, OLD_CARD = 1;
// Of each page, the most recent age.
LARGE_TABLE(u8, card_ages, PAGE_LIMIT);
#define WORDS_OF_PAGE (PAGE / GRANULE / 64)
INLINE B has_bit(const u64* bits, Address p) { return bits[p / GRANULE / 64] >> (p / GRANULE % 64) & 1; }
INLINE void put_bit(u64* bits, Address p, B value) { bits[p / GRANULE / 64] ^= (u64)(has_bit(bits, p) != value) << (p / GRANULE % 64); }
// Of a page.
INLINE u32 count_bits(const u64* bits, u64 n) {
  u32 count = 0;
  for (u64 word : std::span(bits + n * WORDS_OF_PAGE, WORDS_OF_PAGE)) count += std::popcount(word);
  return count;
}
INLINE B is_old(Address p) { return HAS_PARTS ? has_bit(older_bits, p) && has_bit(ripe_bits, p) : has_bit(live_bits, p); }
static B has_one_owner(P p) { return has_bit(lone_bits, P_R(p)); }
// Of a page: the cells in front of this offset have been handed out since the last collection, or have survived it.
#define SWEPT(page) (page).free
// What the build has allocated lies below.
INLINE Address first_own(void) { return i64_max(first_own_page, FIRST_PAGE) << PAGE_BITS; }
// Of the strings, only views lead anywhere.
INLINE B has_no_references(const Page& page) { return page.size ? (page.bin < BINS && page.bin != bin_of(VIEW_SIZE)) || page.bin >= NUMBERS_APART : page.is_string || page.is_bytes; }
INLINE u8* card_of(u64 p) { return (u8*)CARDS + p / CARD; }
// In the image or the build.
static B was_written(u64 p) { return *card_of(p) | earlier_cards[p / CARD]; }
OUTLINE void forget_in_tour(Address cell);
static B unmark(Address cell) {
  if (UNLIKELY(is_touring)) forget_in_tour(cell);
  if (!has_bit(live_bits, cell)) return false;
  if (HAS_PARTS) put_bit(older_bits, cell, false), put_bit(ripe_bits, cell, false);
  return put_bit(live_bits, cell, false), true;
}

// In parts, a bit for each granule of a page. Its cards are such bits too.
typedef u64 PageBits __attribute__((vector_size(PAGE / CARD), aligned(1), may_alias));
#define BITS_OF_PAGE(table, n) (((PageBits*)(table))[n])

// See lanes.h.
struct Marker;
struct Usage;
#if CPU(X86_64)
// As of the last collection.
NO_ROOT B has_lanes;
static void choose_lanes(void) {
  // What a build leaves must not depend on its processor.
  if (has_lanes = false; !program.lanes || is_prebuilding || has_finished || zones) return;
  NO_ROOT std::optional<B> has_avx2;
  if (UNLIKELY(!has_avx2)) has_avx2 = [](auto name) { return name == "haswell" || name == "icelake"; }(simdutf::get_active_implementation()->name());
  // The checks try both ways.
  has_lanes = *has_avx2 && (!(STRESSING || program.inspects) || collections % 3);
}
#define LANES_TARGET __attribute__((target("avx2,bmi,bmi2")))
#define WITH_LANES OUTLINE LANES_TARGET
namespace InLanes {
WITH_LANES u64 drain_round(Marker&, u32* batch, u64 length);
WITH_LANES u32 *flush(Marker&, u32* end), *pass_small_objects(Marker&, const u32* at, const u32* end);
WITH_LANES u32 *find_words(Marker&, u32* out, P at, u64 count, u32 pattern), *find_written_pages(u32* out, u64 from, u64 to, u8 ages);
WITH_LANES void search_run(u32 bin), scan_pages(Marker&, std::span<u32>), review_survivors(B again), sweep_pages(Marker&, Usage&, Usage& of_spans);
}
// A lane has no room for an address of the upper heap.
#define IF_LANES(condition, ...) if (has_lanes && !upper_size && (condition)) __VA_ARGS__
#else
INLINE void choose_lanes(void) {}
#define IF_LANES(condition, ...) if (false) (void)0
#endif

// Allocation
// In a small program, each size keeps its first page. If it is seldom used, most of that is never touched.
static u32 home_pages[ALL_BINS];
static u16 home_extents[ALL_BINS];
// A bulky cell may have taken the room that the last collection has counted on.
RARE void collect_before_last_page(void) {
  constexpr i64 enough = (1 << 20) / PAGE;
  i64 left = 0;
  for (u64 n = find_pages(1); n < page_limit() - 1 && left < enough; n++) left += page_state[n] != USED;
  if (left < enough) until_collection = i64_min(until_collection, left * PAGE / 2);
}
// Since "needed_mark_stack" has counted.
NO_ROOT u64 new_cells;
// A number that lasts and looks like an address would keep the cell that gets it, and of a linked queue all that follows. See "shun_pages".
LARGE_TABLE(u8, shunned_pages, PAGE_LIMIT / 8);
static u64 shunned_count;
// On each side of a multiple of 2 GB. Limits, headers, pairs of small integers and halves of native pointers point there.
constexpr u64 ROUND_PAGES = 8;
// The low half of a double is a multiple of this, if that is an integer of up to 26 bits or a round one.
constexpr u64 ROUND_HALF = 1 << 27;
// The same for 31 bits, as the counter of a long loop has. Only a large heap is likely to be hit.
constexpr u64 FINER_HALF = 1 << 22;
INLINE B is_shunned(u64 n) {
  // Other words in front of a small integer: a key of the image, and the high half of a double from 1 to 2 ** 32.
  if (u32 low = u32(n * PAGE); UNLIKELY(n > LOWER_PAGES) && (low - IMAGE < program.data_size || low - 0x3ff00000 < 32 << 20)) return true;
  if (UNLIKELY(n * PAGE % FINER_HALF == 0) && n < LOWER_PAGES && state.used_pages > (64 << 20) / PAGE) return true;
  return n * PAGE % ROUND_HALF == 0 || (n + ROUND_PAGES) * PAGE % (1ul << 31) < 2 * ROUND_PAGES * PAGE || (shunned_count && shunned_pages[n / 8] >> n % 8 & 1);
}
// Each becomes a large cell without references, which is garbage from the start.
RARE P skip_shunned_pages(P start) {
  // These are after wrong guesses.
  if (STRESSING || program.inspects || FINDS_DANGLING || is_prebuilding) return start;
  // They count as room, and in the end they are all that is left of it. A lower heap has few, and cells there would split what its garbage leaves.
  auto can_spare = [] { return !lacks_pages_for(PAGE) && room_in_heap() > (i64)(state.used_pages * PAGE / (upper_size ? 24 : 128)); };
  for (; is_shunned(P_R(start) / PAGE) && can_spare(); start = take_pages(PAGE, false))
    PAGE_OF(start)->is_bytes = PAGE_OF(start)->has_only_numbers = true, until_collection += PAGE;
  return start;
}
static Page* new_page(u32 bin) {
  u32 size = cell_size(bin);
  if (UNLIKELY(page_top * PAGE + (1 << 20) > heap_end()) && is_short_of(1 << 20) && !program.lower_room) collect_before_last_page();
  P start = take_pages(PAGE, false);
  if (UNLIKELY(is_shunned(P_R(start) / PAGE))) start = skip_shunned_pages(start);
  new_cells += PAGE / size;
  if (HAS_PARTS) pages_in_bin[bin]++;
  if (UNLIKELY(P_R(start) >= UPPER)) size = upper_cell_size(bin);
  // Nothing else writes the padding, and guesses read it.
  if (UNLIKELY(size != cell_size(bin)) && !CHECKING) memset(start, 0, PAGE);
  return &(*PAGE_OF(start) = Page { .bin = bin, .size = size, .carved = PAGE / size * size });
}
// Out of 256: how far a program in parts collects more often for a smaller heap. See "choose_thrift".
static i64 thrift;
// In bytes, since the last collection, beyond those that come for free or have been counted.
static i64 filled_holes;
// While someone at a terminal waits for the answer to a key, the next collection is put off by so many bytes.
static i64 grace;
// Before the heap takes another page. If many holes have been filled, a collection is worth its time already. They alone never cause one.
INLINE void count_holes(void) {
  if (filled_holes > 0 && until_collection > 0 && !grace) until_collection -= i64_min(std::exchange(filled_holes, 0) * (ceiling_bytes ? 256 : thrift) / 256, until_collection);
}
static Page* next_page(u32 bin) {
  while (is_asleep((u64)partial[bin] * PAGE)) partial[bin] = state.pages[partial[bin]].next;
  Page* page = &state.pages[partial[bin]];
  if (partial[bin]) partial[bin] = page->next, filled_holes += HAS_PARTS ? page->carved - page->used * page->size : 0;
  else count_holes(), until_collection += !HAS_PARTS * PAGE, page = new_page(bin);
  // In a large heap, the misses of the TLB cost more than the rest of a huge page, unless that goes to buffers, which may stay untouched. parts.h advises all of it.
  if (u64 n = page - state.pages; !HAS_PARTS && n + 1 == page_top && n * PAGE % HUGE_PAGE == 0 && state.used_pages > 8 * HUGE_PAGE / PAGE)
    if (std::all_of(page - HUGE_PAGE / PAGE, page, [](Page& earlier) { return earlier.size; })) madvise(PAGE_START(n), HUGE_PAGE, MADV_HUGEPAGE);
  if (!HAS_PARTS && !home_pages[bin]) home_pages[bin] = page - state.pages;
  __builtin_prefetch(state.pages + partial[bin]), __builtin_prefetch(live_bits + partial[bin] * WORDS_OF_PAGE);
  return page_contents[page - state.pages] = UNSEARCHED, state.current[bin] = page;
}
// Of each size, in a small program: none of its cells from SWEPT up to this address is marked.
static Address clear_until[ALL_BINS];
INLINE void count_bytes(u64 bytes) { until_collection -= bytes, state.allocated += bytes; }
// All words of what the stack points at count, even those that an earlier cell has left there. In a large heap, one of those may hold a lot.
// Each full collection pays for so many bytes. A program that goes on for longer without one makes little that lasts.
static i64 bytes_to_wipe;
INLINE B should_wipe(u32 bin) { return UNLIKELY(state.used_pages > (64 << 20) / PAGE) && HAS_PARTS && bin >= BINS && bin < NUMBERS_APART && bytes_to_wipe > 0; }
OUTLINE void wipe_run(const Run& run) {
  // These have their own patterns for what is free.
  if (CHECKING || program.inspects) return;
  bytes_to_wipe -= std::popcount(run.free) * run.size;
  for (u64 free = run.free, rest; free; free = rest)
    rest = free & (free + (free & -free)), memset(R_P(run.first) + std::countr_zero(free) * run.size, 0, std::popcount(free ^ rest) * run.size);
}
// A bit for each of so many cells of a page, and any bits after those. How many are marked is hard to predict, so nothing branches on that.
INLINE u64 marks_of_run(Address first, u32 size, u64 count) {
  u64 marked = 0, shift = 3 + HAS_PARTS;
  if (size > 8 << shift) {
#pragma nounroll
    for (u64 at = first + count * size; at > first;) at -= size, marked = 2 * marked + (live_bits[at >> shift >> 6] >> (at >> shift) % 64 & 1);
    return marked;
  }
  // The marks of sixteen cells are in one chunk.
  typedef u16 Offsets __attribute__((vector_size(32)));
  typedef B Bits __attribute__((ext_vector_type(16)));
  Offsets steps = Offsets { 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15 } * (u16)size;
  for (u32 n = 0; n < 64; n += 16, first += 16 * size) {
    Chunk bits = __builtin_convertvector((steps + (u16)(first % (8 << shift))) >> (u16)shift, Chunk);
    Chunk marks = look_up(CHUNK((P)live_bits + (first >> shift) / 8), bits >> 3) & look_up(Chunk { 1, 2, 4, 8, 16, 32, 64, 128 }, bits & 7);
    marked |= (u64)__builtin_bit_cast(u16, __builtin_convertvector(marks != 0, Bits)) << n;
  }
  return marked;
}
// Since the last collection for a bulky cell.
static u64 runs_after_bulk;
// A rare call leaves registers on the stack. If each collection starts from a frame with a hole there, none can wipe those.
INLINE void end_search(void) {
  NO_ROOT u8 searches;
  if (UNLIKELY(++searches == 61)) searches = 0, scrub_stack();
}
OUTLINE void search_any_run(u32 bin) {
  if (UNLIKELY(HAS_PARTS && zones)) zones->before_cell(bin);
  for (Page* page = state.current[bin]; !state.runs[bin].free;) {
    if (SWEPT(*page) >= page->carved) page = next_page(bin);
    u32 size = page->size;
    Address first = ((page - state.pages) << PAGE_BITS) + SWEPT(*page);
    u64 inverse = UINT32_MAX / size + 1ul, count = std::min<u64>((page->carved - SWEPT(*page)) * inverse >> 32, STRESSING || census || (HAS_PARTS && zones) ? 1 : HAS_PARTS ? 64 : std::clamp<u64>((first >> PAGE_BITS == home_pages[bin] ? 256 + (home_extents[bin] = std::max<u32>(home_extents[bin], SWEPT(*page))) / 2 : MAX_SMALL) * inverse >> 32, 1, 64));
    __builtin_prefetch(R_P(first), 1), SWEPT(*page) += count * size;
    u64 marked = page->used ? marks_of_run(first, size, count) : 0;
    state.runs[bin] = { ~marked & ~0ul >> (64 - count), first, size };
    if (should_wipe(bin)) wipe_run(state.runs[bin]);
    if (HAS_PARTS) continue;
    count_bytes(std::popcount(state.runs[bin].free) * size);
    u64 end = (first & -PAGE) + page->carved, at = page->used ? (first + count * size) / 512 : end;
    while (at * 512 < end && !live_bits[at]) at++;
    clear_until[bin] = count < 64 ? 0 : std::min(at * 512, end);
  }
  if (UNLIKELY(is_prebuilding)) if (wipe_run(state.runs[bin]); zones) zones->after_cell(state.runs[bin].first);
  if (census) count_allocation(R_P(state.runs[bin].first), state.runs[bin].size);
  end_search();
}
INLINE void search_run(u32 bin) {
  runs_after_bulk++;
  IF_LANES(!STRESSING && !census, return InLanes::search_run(bin));
  search_any_run(bin);
}
static B is_marked_cell(Address cell) { return cell < first_own() || has_bit(live_bits, cell); }
// Returns whether the collection waits for the operation to return. It does so for a few runs at most.
OUTLINE B waits_for_return(u32 bin, u32 reason) {
  constexpr u32 MAX_WAITS = 4;
  NO_ROOT u64 waits, counted_at;
  if (std::exchange(counted_at, collections) != collections) waits = (STRESSING || program.inspects) && collections % 2 ? MAX_WAITS : 0;
  if (reason & AT_ONCE || is_prebuilding || is_collecting || census || may_be_unmapped((page_top + 2 * ROUND_PAGES + shunned_count + 2) * PAGE)) return false;
  if (reason & BEFORE_CELL) return collect_on_return(reason);
  if (waits++ >= MAX_WAITS || !collect_on_return(reason | IF_NEW)) return false;
  Run& run = (search_run(bin), state.runs[bin]);
  return awaited_cell = run.first + std::countr_zero(run.free) * run.size, true;
}
// Its frame is small, since the stale words in it would be roots of every collection.
OUTLINE void collect_for_run(u32 bin, u32 reason) {
  if (!waits_for_return(bin, reason)) collect(reason & ~(AT_ONCE | BEFORE_CELL)), search_run(bin);
}
OUTLINE void collect_in_detour(DetourFrame* frame) {
  u32 reason = detour_reason;
  // The arguments of a tail call that is on its way to the loop may have no root.
  if (detoured_address = 0; collections == collections_at_detour && !waiting_call.many && (!(reason & IF_NEW) || frame->result == awaited_cell)) {
    SetForScope start(end_of_native, (P)frame);
    SetForScope registers(detour_frame, frame);
    collect(reason & ~(IF_NEW | BEFORE_CELL));
  }
  if (!(reason & BEFORE_CELL)) return;
  if (!has_cell(frame->result)) next_run(frame->result, AMID_OBJECT | AT_ONCE);
  frame->result = P_V(take_from_run(frame->result));
}
OUTLINE void next_run(u32 bin, u32 reason) {
  if (INSPECTS(RUNS)) TAIL Fast::inspect_run(bin, reason);
  if (check_in_heap(); STRESSING && reason != NEVER) provoke();
  if (UNLIKELY(until_collection < 0) && reason != NEVER) TAIL collect_for_run(bin, reason);
  if (UNLIKELY(until_collection < 0)) postpone_collection();
  Run& run = state.runs[bin];
  Page& page = *state.current[bin];
  u64 first = ((clear_until[bin] - 1) & -PAGE) + SWEPT(page), bytes = 64 * run.size;
  if (HAS_PARTS || !clear_until[bin] || first + bytes > clear_until[bin]) return search_run(bin);
  run.free = ~0ul, run.first = first, SWEPT(page) += bytes, count_bytes(bytes);
}
// The next allocation then looks whether a collection is due.
static void end_runs(void) {
  std::ranges::fill(clear_until, 0);
  for (u32 bin = 0; bin < ALL_BINS; bin++)
    if (Run run = std::exchange(state.runs[bin], {}); run.free) SWEPT(*state.current[bin]) = run.first % PAGE + __builtin_ctzl(run.free) * run.size;
}
#include "spans.h"
RARE void recycle_wiped(P p) { recycle((P)memset(p, 0, PAGE_OF(p)->size)); }
static void forget_storage(P p) {
  if (is_collecting || (u64)p < first_own()) return;
  if (INSPECTS(THE_REST) && !Fast::inspect_freeing(p)) return;
  Page* page = PAGE_OF(p);
  Address cell = page->size ? P_R(p) : page->head * PAGE;
  B is_marked = (unfence(p), unmark(cell));
  if (STRESSING && page->size && !is_marked) memset(p, 0xdb, page->size);
  if (UNLIKELY(is_span(*page))) return drop_in_span(p, is_marked);
  if (page->size) return is_marked || census ? (void)0 : LIKELY(!is_prebuilding) ? recycle(p) : zones ? (void)0 : recycle_wiped(p);
  IS_BULK(*PAGE_OF(cell)) ? (is_marked ? marked_bulk : young_bulk) -= size_of_cell(cell) : until_collection += size_of_cell(cell);
  state.allocated -= size_of_cell(cell), free_pages(page->head, PAGE_OF(cell)->count);
}
// The young ones that memos have. The first is 1 if there are too many.
static std::array<R, 64> recent_prototypes;
// Whether they have ever had one of the heap.
static B has_noted_prototypes;
static void note_prototype(Address p) {
  if (has_noted_prototypes = true; p < first_own() || is_old(p)) return;
  for (R word = p; R& known : recent_prototypes) if (!known.word || known.word == word.word) return (void)(known = word);
  recent_prototypes[0] = 1;
}

// Marking

static struct Doubts* doubts;
// It only links to the engine's stack. On ARM64, the saved registers lie between it and the top.
static P first_frame;
static u32* mark_stack;
static P map_room(u64 size) {
  if (UNLIKELY(lean.is_on) && live_bits) makes_room_beside_heap(size);
  P room = (P)mmap(0, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  if (room == MAP_FAILED) die("out of memory");
  return madvise(room, size, MADV_NOHUGEPAGE), room;
}
// Any object may be on it twice. The marker's buffers are in front.
static u64 mark_stack_size;
INLINE u64 mark_stack_for(u64 end) { return (end - pages_in_gap * PAGE - HEAP + program.data_size) / GRANULE * 2 * sizeof(R) + (1 << 20); }
// In a lean process, which cannot afford to take all cells for the smallest.
RARE u64 needed_mark_stack(void) {
  NO_ROOT u64 counted;
  auto size = [] { return (counted + new_cells + page_top - FIRST_PAGE + (program.heap_size + program.data_size) / GRANULE) * 2 * sizeof(R) + (1 << 20); };
  if (size() > mark_stack_size && new_cells > counted / 32) {
    counted = new_cells = 0;
    for (u64 n = first_own() / PAGE; n < page_top; n++) if (page_state[n] == USED && state.pages[n].size) counted += (u32)PAGE / state.pages[n].size;
  }
  return size();
}
static void fit_mark_stack(void) {
  u64 size = lean.is_on ? needed_mark_stack() : mark_stack_for(page_top * PAGE);
  if (size <= mark_stack_size) return;
  if (mark_stack) munmap((P)mark_stack - SEGMENT, SEGMENT + mark_stack_size);
  mark_stack_size = (size + (lean.is_on ? size / 16 + (1 << 20) : size / 4 + (32 << 20))) & -SEGMENT;
  mark_stack = (u32*)(map_room(SEGMENT + mark_stack_size) + SEGMENT);
}
#include "growth.h"
// All of it is given back after a collection. A small program would otherwise start "malloc" for these.
constexpr u64 SCRATCH_SIZE = 16 << 20;
static P scratch;
static u64 scratch_size, scratch_used;
static struct Overflow { Overflow* next; u64 size; }* scratch_overflow;
struct Scratch {
  static void* malloc(size_t size) {
    if (size = (size + 15) & -16; scratch_used + size <= scratch_size) return scratch + std::exchange(scratch_used, scratch_used + size);
    return blank(size);
  }
  // Zeros that take no memory until they are written to.
  static void* blank(size_t size) { return size += sizeof(Overflow), (scratch_overflow = new (map_room(size)) Overflow { scratch_overflow, size }) + 1; }
  static void release(void) {
    advise((u64)scratch + SEGMENT, (u64)scratch + std::exchange(scratch_used, 0), MADV_DONTNEED);
    while (Overflow* last = scratch_overflow) scratch_overflow = last->next, munmap(last, last->size);
  }
  static void* calloc(size_t size) { return memset(malloc(size), 0, size); }
  static void* tryMalloc(size_t size) { return malloc(size); }
  static void free(void*) {}
  static constexpr size_t nextCapacity(size_t capacity) { return 2 * capacity; }
};
// The bits of large cells are mostly in pages that have never been written to.
OUTLINE void clear_sparingly(u64* from, u64* to) {
  for (u64* end; from < to; from = end)
    if (end = std::min(to, (u64*)(((u64)from | 4095) + 1)); *from || memcmp(from, from + 1, 8 * (end - from - 1))) memset(from, 0, 8 * (end - from));
}
RARE void drop_bits(u64* from, u64* to) {
  P first = (P)roundUpToMultipleOf<MAX_SYSTEM_PAGE>((u64)from), last = (P)((u64)to & -MAX_SYSTEM_PAGE);
  if (madvise(first, last - first, MADV_DONTNEED)) first = last;
  memset(from, 0, first - (P)from), memset(last, 0, (P)to - last);
}
template<typename T> using List = WTF::Vector<T, 0, WTF::CrashOnOverflow, 64, Scratch>;
// Those of the stack that a search leaves out. Each word has a bit, from the outermost.
struct SkippedWords {
  P innermost;
  List<u32> bits {};
  B covers(P at) const { return at >= innermost && at < first_frame; }
  void add(P at) {
    u64 n = (first_frame - at) / 4;
    while (bits.size() <= n / 32) bits.append(0);
    bits[n / 32] |= 1u << 31 >> n % 32;
  }
  ALWAYS_INLINE void each_range_between(auto visit) const {
    P from = innermost;
    for (u64 n = bits.size(); n--;)
      for (u32 rest = bits[n]; rest; rest &= rest - 1) {
        P to = first_frame - 4 * (32 * n + 31 - __builtin_ctz(rest));
        visit(std::exchange(from, to + 4), to);
      }
    visit(from, first_frame);
  }
};
INLINE B is_indexed(P p) { return is_dynamic(p) ? TAG(p) >= ARRAY_TAG : TAG(p) < program.tags && OUTLINE_OF(p).element_size; }
// Any word in front of a small integer reads as an address of the upper heap, and any integer near a million as the data of an array there.
INLINE P object_around(Address p) { return page_state[p / PAGE] == USED && has_objects(*PAGE_OF(p)) ? R_P(start_of_cell(p)) : 0; }
INLINE B may_have_data(P p) { return is_indexed(p) || is_typed(p); }
// Of one that no cell starts at. If it is not aligned itself, it is a field of an object, which only points at elements or at a record.
OUTLINE B may_be_whole(P at, Address p) {
  P o = object_around(p);
  return !o || (u64)at % 8 == 0 || UNTYPED(u64, at) != p || may_have_data(o) || may_have_data(at - 8 * ((u64)at - IMAGE >= 8));
}
OUTLINE B may_be_data(P at, Address p) {
  // An array that "shift" has emptied may point at the end of its storage, which may be that of its page.
  p -= UNTYPED(u32, at + 4) == (OWNS_DATA | SHIFTED);
  if (P o = object_around(p)) return R_P(p) != o && (may_have_data(o) || may_have_data(at - 8));
  // A piece of text in a frame or a variable has no tag.
  return (u64)at - HEAP >= UPPER_END - HEAP || TAG(at - 8) - 1 < std::max(program.tags, 255u);
}
// For a search among words of unknown kinds: the addresses of the upper heap that this one may stand for, or be half of.
INLINE void each_upper_reading(P at, auto visit, u64 size = upper_size) {
  auto is_upper = [=](u64 address) { return address - UPPER < size; };
  u32 word = UNTYPED(u32, at);
  // That of a record without a header passes for a number.
  if (u64 whole = UNTYPED(u64, at) & ~(1ul << ADDRESS_BITS); is_upper(whole) && (whole % 16 == 0 || may_be_whole(at, whole))) visit(whole);
  if (word & 2 && is_upper(upper_address(word))) visit(upper_address(word));
  if (is_upper(upper_data(0, word)) && (u64)at - IMAGE >= 8)
    if (Address data = upper_data(UNTYPED(u32, at - 8), word); may_be_data(at, data)) visit(data);
}
// Its data is then the start of the next cell.
INLINE B is_array_without_room(P o, P end) {
  B is_array = end - o >= (i64)sizeof(Sequence) && is_indexed(o) && (!is_dynamic(o) || TAG(o) == ARRAY_TAG);
  return is_array && !LEN(o) && !(EXTRA(o) & ~SHIFTED) && ((Sequence*)o)->tested_data() == P_R(end);
}
// Visits the stretches of an unfinished object where its class may have references. They may still have anything.
// Its header, and the data of an array, are stored before anything else is allocated.
INLINE void each_possible_reference(P o, P end, auto visit) {
  if (HAS_PARTS || TAG(o) <= ZERO_TAG || TAG(o) >= program.tags || OUTLINE_OF(o).is_typed) return visit(o + (is_array_without_room(o, end) ? sizeof(Sequence) : 4), end);
  const Outline& outline = OUTLINE_OF(o);
  auto visit_word = [&](u32 offset) { if (o + offset < end) visit(o + offset, o + offset + 4); };
  for (auto step : std::span((Outline::Step*)R_P(outline.steps), outline.fields))
    visit_word(step.offset);
  for (u32 offset : outline.tables) if (offset) visit_word(offset);
  if (!outline.element_size || end - o < (i64)sizeof(Sequence)) return;
  if (DATA(o) <= o || DATA(o) > end || EXTRA(o) & OWNS_DATA) visit_word(8);
  else if (outline.element_steps) visit(DATA(o), end);
}
static B has_only_numbers(P p) { return is_indexed(p) && (is_dynamic(p) ? TAG(p) >= I8_TAG : !OUTLINE_OF(p).element_steps); }
template<B may_be_upper = true> INLINE V follow(P p, Outline::Step step) {
  return may_be_upper && step.shift ? +UNTYPED(R, p + step.offset) : UNTYPED(V, p + step.offset) << step.shift >> step.shift;
}
// Whether the marker would read this address there, if it came from the owner. An array may use any part of its storage.
OUTLINE B is_in_row(Address word, P at) {
  P cell = PAGE_START(PAGE_OF(at)->head);
  if (u32 tag = PAGE_OF(cell)[1].tag) {
    const Outline& o = ((const Outline*)R_P(program.outlines))[tag];
    if (o.element_size == sizeof(R)) return true;
    u64 offset = (u64)(at - cell) % o.element_size;
    return std::ranges::any_of(std::span((Outline::Step*)R_P(o.steps) + o.fields, o.element_steps), [&](auto step) { return step.offset == offset && follow(at - offset, step) == word; });
  }
  Table* t = (Table*)cell;
  u64 offset = at - (P)t->entries;
  if (offset >= t->length * sizeof(Entry)) return at == (P)&t->index;
  return offset % sizeof(Entry) == offsetof(Entry, key) || t->entries[offset / sizeof(Entry)].value == word;
}
INLINE B is_whole_value(Address word, P at) { return (u64)at % 8 == 0 && UNTYPED(V, at) == word; }
// Of an address that a search has read there. False if the page says that it is only part of a number.
INLINE B may_refer(Address word, P at) {
  if ((u64)at - HEAP >= page_top * PAGE - HEAP) return true;
  const Page& page = PAGE_OF(at)->size ? *PAGE_OF(at) : state.pages[PAGE_OF(at)->head];
  if (page.bin == OF_WORDS) return is_in_row(word, at);
  return page.bin < OF_VALUES || is_whole_value(word, at);
}
typedef u32 Words __attribute__((vector_size(16), aligned(1), may_alias));
// Appends those that are wanted, and writes all four.
INLINE u32* append_some(u32* out, Words words, auto wanted) {
  // A row across the end of a page would take many times as long to load.
  alignas(16) static constexpr auto orders = [] {
    std::array<std::array<u32, 4>, 16> orders {};
    for (u32 set = 0; set < 16; set++) for (u32 n = 0, at = 0; n < 4; n++) if (set >> n & 1) orders[set][at++] = 0x03020100 + 0x04040404 * n;
    return orders;
  }();
#if CPU(X86_64)
  u64 set = _mm_movemask_ps((__m128)wanted), count = std::popcount(set);
#else
  // Only the vector unit can count bits, so one sum has both.
  u32 sum = __builtin_reduce_add((Words)wanted & Words { 17, 18, 20, 24 }), set = sum % 16, count = sum / 16;
#endif
  return CHUNK(out) = look_up((Chunk)words, CHUNK(&orders[set])), out + count;
}

// See weak.h.
static void hide_weak_lists(Marker&), show_weak_lists(Marker&), settle_weakly(Marker&);
// Pairs of keys and values.
static VectorOf<R> weak_lists;
// See idle.h. A frame has no slots for properties, and in the place of their address a bit for each idle capture.
constexpr u32 ALL_IDLE = (1 << 29) - 1;
static_assert(ALL_IDLE < IMAGE);
INLINE u32 idle_slots(P f) { Body* b = (Body*)(f + 4); return TAG(f) == FUNCTION_TAG && b->slots.word <= ALL_IDLE && b->shape == REALM->empty_shape && !b->room ? b->slots.word : 0; }
// Of full and young collections. Sifting waits until the work that has been in vain is a small part of theirs.
// The bytes that it has freed lately pay for a look at more frames.
static struct { i64 debt, gain; } sifting[2];
// The number of lists, then each with its length in front, and then pairs of a slot and a list. An item below the heap is the number of a list.
static VectorOf<Address> remains;
OUTLINE void leave_remains(void);
// Texts, hashes and numbers share the cards of the image with references. They last, so each would keep whatever gets its address, for good.
// What src/image.ts says of each word has two bits. The low half of a value is a reference unless the other half makes it a number.
enum { NO_REFERENCE = 1, LOW_HALF, UNINSPECTED };
INLINE u32 kind_of_word(P at) {
  u64 offset = (u64)at - IMAGE;
  return offset >= program.data_size || !program.word_kinds ? 0 : notes[program.word_kinds + offset / 16] >> offset % 16 / 2 & 3;
}
INLINE B is_number(P at) {
  u32 kind = kind_of_word(at);
  return kind == NO_REFERENCE || (kind == LOW_HALF && V_is_number(UNTYPED(V, at)));
}
// See tour.h.
INLINE B ends_slice(Marker&), admit_to_slice(Marker&, Address);
INLINE void read_frame_in_slice(Marker&, P);
// See dormant.h.
OUTLINE void clear_awake_marks(void), mark_for_sleepers(Marker&);
RARE void verify_with_sleepers(Marker&), provoke_sleep(void);
RARE B prepare_sleepers(u32 reason), do_sleepers_hold_much(void);
// All that it holds is then taken care of. A large cell sleeps page by page.
INLINE B is_cell_asleep(Address cell) { return is_asleep(cell) && PAGE_OF(cell)->size; }
// See races.h.
static void review_pattern_aids(Marker&);
// See mortal.h.
OUTLINE void clear_dead_pieces(void);
static B was_full, has_cleared_pieces;
// How many are sorted out before any of them is looked at.
constexpr u64 PAGES_AT_ONCE = 256;
// Whether the caller of "collect" has asked the marker something, which a second one would answer again.
static B awaits_marks(void);
RARE void check_nothing_pending(u32 reason);
struct Marker {
  // What is collected. All else counts as marked.
  u64 low, size;
  u32 reason;
  B verifies = false;
  u32* top = mark_stack;
  // About the time that it has taken, in cycles.
  u64 work = 0;
  static constexpr u64 ROUND = 512, AHEAD = 14, MAX_EDGES = 1024, MAX_SHORT = 16, MAX_RESCANNED = 64;
  u32* edges = mark_stack - 5 * MAX_EDGES;
  // So many values, which have not been read yet.
  struct Values { u32 at; i32 count; };
  // Storage that a root points at. Unless an object turns out to own it, any of its words may be a reference.
  List<Address> unowned;
  List<Address> weak_tables;
  // From keys to values, in chains whose links count from 1.
  struct WeakEdge { R key, value; u32 next; };
  List<WeakEdge> weak_edges;
  List<u32> weak_heads;
  u32& weak_head(Address key) { return weak_heads[(key / 16 + key_hash(key / PAGE)) & (weak_heads.size() - 1)]; }
  // See "follow_chains" in joint.h.
  void (*on_visit)(Address) = nullptr;
  List<Values> long_lists;
  // For moving.h: where the references into loose pages are, the cells that stay, the tables whose keys may not,
  // and the views. Their owners are not marked yet. What there is no memory to list is pinned.
  u64 room_for_lists = (reason & (MOVING | SHELVING)) == MOVING && !upper_size ? memory_to_spare() : PLENTY;
  // Without all places, few pages can be emptied. So those may take three quarters of what is left.
  u64 max_places = upper_size ? 1 : std::min(state.used_pages * PAGE / 16, room_for_lists * 3 / 8 + 1);
  u32 *places = reason & MOVING ? (u32*)Scratch::malloc(max_places * sizeof(u32)) : 0, *end_of_places = places;
  u64* pin_bits = reason & MOVING ? new_bits() : 0;
  List<u32> hashed_tables, views;
  // For upper_moving.h, the words of those that it has read.
  List<u32> objects;
  // ALL_IDLE while it empties the idle slots of frames, for how many more frames it will, and what those had.
  u32 idle_limit = 0, idle_frames = 0;
  struct Idle { Address place, value; };
  List<Idle> idle;
  // Those of the gap would only take memory.
  u64* cleared(u64* bits) {
    if (low < first_own()) memset((P)bits + HEAP / GRANULE / 8, 0, program.heap_size / GRANULE / 8);
    u64 *from = bits + first_own() / GRANULE / 64, *to = bits + page_top * PAGE / GRANULE / 64;
    // A young collection sets few of these, and there may be one for each turn.
    if (UNLIKELY(upper_size) && bits == lone_bits && to - from > 1 << 19) return drop_bits(from, to), bits;
    return UNLIKELY(to - from > 1 << (has_little_memory ? 14 : 17)) ? clear_sparingly(from, to) : (void)memset(from, 0, 8 * (to - from)), bits;
  }
  u64* new_bits(void) {
    u64 size = (page_top * PAGE - low) / GRANULE / 8, skipped = low / GRANULE / 64;
    // The collection that is to make room must not be what uses it up.
    return (has_little_memory || upper_size) && size > 1 << 20 ? (u64*)Scratch::blank(size) - skipped : cleared((u64*)Scratch::malloc(size) - skipped);
  }

  B is_young(void) { return !(reason & FULLY); }
  // One small cell may hold all of these.
  u64 bytes_elsewhere = is_young() ? 0 : state.outside_bytes + (is_connected() ? engine_size() : 0);
  // Whether it takes pains to guess less. A small heap has not leaked much yet.
  B is_thorough(void) { return STRESSING || program.inspects || (reason & FULLY && state.used_pages * PAGE + bytes_elsewhere > 4 << 20); }
  B keeps_marks(void) { return !(reason & (FULLY | AGAIN)); }
  ALWAYS_INLINE B has_survived(Address cell) { return HAS_PARTS ? has_bit(older_bits, cell) || has_bit(ripe_bits, cell) : has_bit(is_young() ? live_bits : older_bits, cell); }
  B is_inside(V v) { return v - low < size; }
  B is_dead(V v) { return is_inside(v) && !has_bit(live_bits, v); }
  // The cell with this address in it stays where it is.
  void pin(V v) { if (UNLIKELY(reason & MOVING) && is_inside(v) && PAGE_OF(v)->is_loose) put_bit(pin_bits, start_of_cell(v), true); }
  void set_loosely(Address p) {
    if (STRESSING && verifies && is_dead(p)) report_misuse("a store has no barrier", R_P(p), stress.holder);
    if (is_inside(p)) live_bits[p / GRANULE / 64] |= 1ul << (p / GRANULE % 64);
  }
  void mark_loosely(V v) {
    if (!is_inside(v)) return;
    if (reason & FOR_OWNERS) put_bit(lone_bits, v, is_dead(v));
    if (is_dead(v)) set_loosely(v), *top++ = word_for(v);
  }
  void set(Address p) { pin(p), set_loosely(p); }
  void mark(V v) { pin(v), mark_loosely(v); }
  // See owners.h.
  B defers_owners = false;
  B defers_owner_of(Address view) { return defers_owners && view >= first_own() && PAGE_OF(view)->bin == bin_of(VIEW_SIZE); }
  // Once the stack and the runtime's own roots have been read. Whatever has a view there may have the address of its characters too.
  void defer_owners(void) {
    for (u64 n = 0; n < unowned.size(); n++) if (PAGE_OF(unowned[n])->bin == bin_of(VIEW_SIZE)) guess(OWNER(R_P(unowned[n]))), set(unowned[n]);
    defers_owners = true;
  }
  // Takes where a reference into the heap is, and returns that. Only the page tells the mover what a cell is, so it has to agree.
  u32 list_place(u32 place, B is_storage) {
    u32 p = UNTYPED(u32, R_P(place));
    if (UNLIKELY(end_of_places == places + max_places || has_storage(*PAGE_OF(p)) != is_storage)) return pin(p), p;
    return *end_of_places = place, end_of_places += PAGE_OF(p)->is_loose, p;
  }
  void mark_at(P at) {
    if (V v = UNTYPED(V, at); is_inside(v)) mark_loosely(reason & MOVING && !upper_size ? list_place(P_R(at), false) : v);
  }
  // For the pointer to the slots or the elements of an object.
  void list_storage(P o, u32& at, B owns_it) {
    if (!is_inside(at)) return;
    owns_it ? (void)list_place(P_R((P)&at), true) : at - P_R(o) > PAGE_OF(o)->size ? pin(at) : (void)0;
  }
  // Only these kinds move, and their storage. Native code may have the bytes of a typed array, and caches have the addresses of prototypes.
  void list_parts(P o) {
    u32 tag = TAG(o);
    if (tag == CELL_TAG || tag == STRING_TAG) return;
    if (tag != OBJECT_TAG && tag != FUNCTION_TAG && tag != ARRAY_TAG) pin(P_V(o));
    if (!is_object(P_V(o))) return;
    list_storage(o, body_of(o)->slots.word, body_of(o)->room & 1);
    if (tag == ARRAY_TAG && !(EXTRA(o) & SHIFTED)) list_storage(o, ((Sequence*)o)->data_word, EXTRA(o) & OWNS_DATA);
    else if (tag >= I8_TAG) pin(bytes_kept_by(o) ?: P_V(BYTES_OF(o)));
    else if (tag >= ARRAY_TAG) pin(P_V(o)), pin(storage_of(o) ?: P_R(DATA(o)));
    if (tag == ARRAY_TAG && is_hashed_table(o)) hashed_tables.append(P_R(o));
  }
  // The cell of a typed array's bytes, or their keeper. It is 0 for a view.
  static Address bytes_kept_by(P a) {
    P p = BYTES_OF(a);
    return !(HEADER(a) & (OWNS_BYTES | KEEPS_BYTES)) ? 0 : is_outside(p) ? outside->keeper_at(p) : LIKELY(owns_bytes(a)) ? P_R(p) : start_of_cell(P_R(p));
  }
  static Address any_storage_of(P a) { return is_typed(a) ? bytes_kept_by(a) : storage_of(a); }
  static Address storage_of(P a) { return !(EXTRA(a) & OWNS_DATA) ? 0 : UNLIKELY(EXTRA(a) & SHIFTED) ? start_of_cell(P_R(DATA(a)) - 1) : P_R(DATA(a)); }

  // The frame may be a cell that has not been filled yet. A string leads to no weak target, and does not come back.
  [[gnu::noinline]] void hide_idle(P f) {
    u32 bits = idle_slots(f);
    if (!bits || (u64)f < HEAP || 24 + 8u * std::bit_width(bits) > PAGE_OF(f)->size) return;
    if (!--idle_frames) idle_limit = 0;
    for (; bits; bits &= bits - 1) {
      P at = f + 24 + 8 * __builtin_ctzl(bits);
      V v = UNTYPED(V, at);
      if (!is_dead(v) || cell_at(v) != v) continue;
      UNTYPED(V, at) = 0;
      if (has_objects(*PAGE_OF(v))) idle.append({ P_R(at), v });
      else sifting[is_young()].gain += PAGE_OF(v)->size ?: PAGE;
    }
  }

  // The edges are the words that may be references to what is collected. In a collection that moves, they are the places of those that are.
  // Whoever adds them does not sort them out, so that the place of one does not wait for the load of the one before.
  static_assert(HEAP_END < 1ul << 32);
  ALWAYS_INLINE u32* append_inside(u32* out, u32* end) {
    u32 low = this->low, size = this->size;
    memset(end, 0, 4 * sizeof(Words));
    for (Words* at = (Words*)edges; (u32*)at < end; at += 4) {
      Words a = at[0], b = at[1], c = at[2], d = at[3];
      out = append_some(append_some(append_some(append_some(out, a, a - low < size), b, b - low < size), c, c - low < size), d, d - low < size);
    }
    return out;
  }
  static constexpr auto leads_on = [] {
    std::array<i8, 256> masks {};
    for (u32 bin = 0; bin < ALL_BINS; bin++) masks[bin] = -(bin - BINS < BINS || bin == VIEW_SIZE / 4);
    return masks;
  }();
  // Leaves those that are newly marked and may lead on. Neighbors tend to share a word of marks, so it works in four places at once.
  template<u32 granule> ALWAYS_INLINE void mark_edges(u32* end) {
    auto mark = [bits = live_bits](u64 p) __attribute__((always_inline)) -> u32 {
      u64 n = p / granule, was = bits[n / 64], now = bits[n / 64] = was | 1ul << n % 64;
      return p & leads_on[PAGE_OF(p)->bin] & -(was < now);
    };
    u64 step = (end - edges) / 4;
    for (u32 *at = edges, *stop = at + step; at < stop; at++) {
      u32 a = at[0], b = at[step], c = at[2 * step], d = at[3 * step];
      at[0] = mark(a), at[step] = mark(b), at[2 * step] = mark(c), at[3 * step] = mark(d);
    }
#pragma nounroll
    for (u32* at = edges + 4 * step; at < end; at++) *at = mark(*at);
  }
  [[gnu::noinline]] u32* flush(u32* end) {
    IF_LANES(!STRESSING && !(reason & (MOVING | FOR_OWNERS)), return InLanes::flush(*this, end));
    if (reason & MOVING) for (u32& edge : std::span(edges, end)) edge = list_place(edge, false);
    else end = append_inside(edges, end);
    if (STRESSING) {
      for (u32 p : std::span(edges, end))
        STRESSING && p >= first_own() && (cell_at(p) != p || (!is_asleep(p) && !HEADER(R_P(p)))) ? report_misuse("a live object holds a free one", R_P(p), stress.holder) : mark_loosely(p);
      return edges;
    }
    if (LIKELY(!(reason & FOR_OWNERS))) HAS_PARTS ? mark_edges<16>(end) : mark_edges<8>(end);
    else
#pragma nounroll
      for (u64 *bits = live_bits, *lone = lone_bits, shift = 3 + HAS_PARTS; u32& edge : std::span(edges, end)) {
        u64 p = edge, n = p >> shift, was = bits[n / 64], now = bits[n / 64] = was | 1ul << n % 64;
        lone[n / 64] = (lone[n / 64] & ~(1ul << n % 64)) | (was ^ now);
        edge = p & -((was != now) & (has_objects(*PAGE_OF(p)) | (PAGE_OF(p)->bin == VIEW_SIZE / 4)));
      }
    return top = append_inside(top, end), edges;
  }
  static u32 edge_of(V v) { return v & -!(v >> 32); }
  template<B moves> [[gnu::noinline]] u32* add_storage(P p, u32* out) {
    const Outline& o = OUTLINE_OF(p);
    auto add = [&, full = edges + MAX_EDGES](V v) __attribute__((always_inline)) {
      if (moves) return mark(v);
      if (*out++ = edge_of(v); UNLIKELY(out >= full)) out = flush(out);
    };
    if (o.element_size) set(any_storage_of(p)), work += 4ul * LEN(p) * o.element_steps;
    for (auto step : std::span((Outline::Step*)R_P(o.steps) + o.fields, o.element_steps))
      for (P at = DATA(p), end = at + (u64)LEN(p) * o.element_size; at < end; at += o.element_size) add(follow<moves>(at, step));
    for (u32 offset : o.tables)
      if (Table* t = offset ? TABLE((TableRef*)(p + offset)) : 0) {
        set(P_R((P)t)), set(keys_of(t)->index), work += 8 * keys_of(t)->length;
        if (is_tray(t)) {
          Table* keys = keys_of(t);
          set(P_R((P)keys));
          for (u32 n = 0; n < keys->length; n++) add(keys->entries[n].key & 1 ? 0 : +keys->entries[n].key), add(((Tray*)t)->values[n]);
        }
        EACH_ENTRY(e, t) add(e->key & 1 ? 0 : +e->key), add(e->value);
      }
    return out;
  }
  // Of four values, the low halves, and which of them are references to what is collected.
  static Words low_halves(u32 at) { return __builtin_shufflevector(((Words*)R_P(at))[0], ((Words*)R_P(at))[1], 0, 2, 4, 6); }
  static auto are_narrow(u32 at) { return __builtin_shufflevector(((Words*)R_P(at))[0], ((Words*)R_P(at))[1], 1, 3, 5, 7) == 0; }
  static auto are_inside(u32 at, u32 low, u32 size) { return (low_halves(at) - low < size) & are_narrow(at); }
  typedef i32 Counts __attribute__((vector_size(16)));
  static auto first_words(i32 count) { return Counts { 0, 1, 2, 3 } < count; }
  // It reads up to four values too many.
  template<B moves, B sorts_out = true> ALWAYS_INLINE static u32* add_four(u32* out, Values v, u32 low, u32 size) {
    if (!sorts_out) return *(Words*)out = low_halves(v.at) & (Words)(are_narrow(v.at) & first_words(v.count)), out + 4;
    return append_some(out, moves ? v.at + Words { 0, 8, 16, 24 } : low_halves(v.at), are_inside(v.at, low, size) & first_words(v.count));
  }
  static B has_any_of_sixteen(u32 at, u32 low, u32 size) { return hits_of(are_inside(at, low, size) | are_inside(at + 32, low, size) | are_inside(at + 64, low, size) | are_inside(at + 96, low, size)); }
  static B has_any_of_sixteen(Address at, u64 low, u64 size) {
    B has_any = false;
    for (u32 n = 0; n < 128; n += 8) has_any |= UNTYPED(V, at + n) - low < size;
    return has_any;
  }
  // Whether the values in its page can be skipped. Constants from the build are stored without the barrier, and short storage may rely on its object's card.
  template<typename Place> B lacks_references(Place value) {
    if (value < low || value % 8 || PAGE_OF(value)->size - 1u < 8 * MAX_RESCANNED || reason & COMPLETELY || is_prebuilding || verifies) return false;
    // After a slice, new cells go on filling the same pages.
    if (reason & IN_SLICE && PAGE_OF(value)->size) return false;
    Contents& known = page_contents[value / PAGE];
    for (Place at = value & -PAGE; known == UNSEARCHED; work += 32) {
      __builtin_prefetch(R_P(at) + 1024), __builtin_prefetch(R_P(at) + 1088);
      known = has_any_of_sixteen(at, (Place)low, (Place)size) ? SOME_REFERENCES : (at += 128) % PAGE ? UNSEARCHED : NO_REFERENCES;
    }
    return known == NO_REFERENCES;
  }
  // They take up less than a page.
  static Values awake_part(Values v) {
    i32 first = std::min<i32>(v.count, (PAGE - v.at % PAGE) / 8);
    if (first < v.count && is_asleep(v.at + 8 * first)) v.count = first;
    return is_asleep(v.at) ? Values { v.at + 8 * first, v.count - first } : v;
  }
  // A piece at a time, or one array would fill the stack. Many have only numbers.
  template<B moves> [[gnu::noinline]] void add_long_lists(void) {
    u32* out = edges;
    for (u32 low = this->low, size = this->size; long_lists.size() && out < edges + MAX_EDGES;) {
      Values v = long_lists.takeLast();
      if (v.count > 256) long_lists.append({ v.at + 8 * 256, std::exchange(v.count, 256) - 256 });
      if (UNLIKELY(sleeping_pages) && !(v = awake_part(v)).count) continue;
      if (lacks_references(v.at) && lacks_references(v.at + 8 * v.count - 8)) continue;
      P next = R_P(long_lists.size() ? long_lists[long_lists.size() - 1 - (v.count < 256 && long_lists.size() > 1)].at : v.at);
      for (work += 2 * v.count; v.count > 16; v.at += 128, v.count -= 16, next += 128) {
        __builtin_prefetch(next), __builtin_prefetch(next + 64);
        if (!has_any_of_sixteen(v.at, low, size)) continue;
        for (u32 n = 0; n < 128; n += 32) out = add_four<moves>(out, { v.at + n, 4 }, low, size);
      }
      for (__builtin_prefetch(next), __builtin_prefetch(next + 64); v.count > 0; v.at += 32, v.count -= 4) out = add_four<moves>(out, v, low, size);
    }
    work += 4 * (out - edges), flush(out);
  }
  // Takes many objects at a time, so that their cache misses overlap, and does not branch on what they hold.
  // Only a large program has too many shapes for the cache. The checks try both ways.
  void drain(void) { UNLIKELY(low + size > UPPER) ? drain_upper() : reason & MOVING ? drain<true>() : reason & IN_SLICE ? drain_slice() : has_large_build() || ((STRESSING || program.inspects) && collections % 2) ? drain<false>() : drain_small(); }
  template<B moves> [[gnu::noinline]] void drain(void) { drain_as<moves, true>(); }
  [[gnu::noinline]] void drain_small(void) { drain_as<false, false>(); }
  [[gnu::noinline]] void drain_slice(void) { drain_as<false, false, true>(); }
  // A score of the recent rounds that were not worth the lanes, and how many objects go without them now. See "drain_round".
  u32 losses = 0;
  i64 until_lanes = 0;
  template<B moves, B is_large, B in_slice = false> [[gnu::always_inline]] void drain_as(void) {
    const u64 low = this->low, size = this->size, first_inferred = program.realm ? SYMBOL_TAG : OBJECT_TAG;
    u32 *out = edges, *full = edges + MAX_EDGES, *batch = edges + 4 * MAX_EDGES;
    auto add = [&](V v) __attribute__((always_inline)) { moves ? mark(v) : (void)(*out++ = edge_of(v)); };
    auto add_at = [&](P at) __attribute__((always_inline)) { u32 v = UNTYPED(u32, at); *out = moves ? P_R(at) : v, out += !moves || v - low < size; };
    auto add_all = [&](P at, i32 count) __attribute__((always_inline)) {
      work += 4l * count;
      do if (out = add_four<moves, moves>(out, { P_R(at), count }, low, size); UNLIKELY(out >= full)) out = flush(out);
      while (at += 32, (count -= 4) > 0);
    };
    // For elements in storage, and for slots and captures, whose number is elsewhere. The rest of the round hides those misses. An object has two at most.
    static_assert((5 * MAX_EDGES + 4 * ROUND) * sizeof(u32) <= SEGMENT);
    struct Later { u32 at, count; } *later = (Later*)(edges - 4 * ROUND), *end_of_later = later;
    auto add_later = [&](P at, const void* count) __attribute__((always_inline)) {
      if (STRESSING && verifies) return add_all(at, UNTYPED(u32, count));
      __builtin_prefetch(at), __builtin_prefetch(count), *end_of_later++ = { P_R(at), P_R((P)count) };
    };
    auto add_body = [&](Body* b) __attribute__((always_inline)) {
      if (STRESSING && !may_have_shape(b, SHAPE(b))) die("an object does not fit its struct");
      u32 shape = b->shape.word, proto = b->proto.word, slots = b->slots.word, room = b->room;
      if (UNLIKELY(proto - low < size)) add(proto);
      if (room & 1) set_loosely(slots);
      if (is_large ? room : room & 1) add_later(R_P(slots), &((Shape*)R_P(shape))->count);
      else if (room) add_all(R_P(slots), ((Shape*)R_P(shape))->count);
    };
    // In a long chain, a round has one object, and vectors would only make it wait.
    auto end_round = [&](u64 length) __attribute__((always_inline)) {
      if (STRESSING || moves || out > edges + (length > 2 ? 8 : 64)) return flush(out);
      for (u32* at = edges; at < out; at++) [[clang::always_inline]] mark_loosely(*at);
      return edges;
    };
    for (u64 length; top != mark_stack || long_lists.size(); out = end_round(length)) {
      if (in_slice && ends_slice(*this)) return;
      if (UNLIKELY(long_lists.size()) && (top < mark_stack + ROUND || long_lists.size() > 4 * ROUND)) add_long_lists<moves>();
      length = std::min<u64>(top - mark_stack, ROUND);
      top -= length, work += 32 * length;
      auto fetch = [&](u64 n) { for (u32 offset : { 0, 56, 120 }) if (is_large || offset < 64) __builtin_prefetch(R_P(batch[n]) + offset); };
      IF_LANES(!moves && !in_slice && length >= 24 && !(reason & FOR_OWNERS) && !verifies && !on_visit && !weak_edges.size() && !parts.observations && (until_lanes -= length) < 0, length = InLanes::drain_round(*this, batch, length));
      else {
        for (u64 n = 0; n < std::min(length, AHEAD); n++) batch[n] = top[n], fetch(n);
        if (length > AHEAD) copy_chunks((P)(batch + AHEAD), (P)(top + AHEAD), 4 * (length - AHEAD));
      }
      for (u64 n = 0; UNLIKELY(on_visit) && n < length; n++) on_visit(batch[n]);
      for (u64 n = 0; UNLIKELY(weak_edges.size()) && n < length; n++)
        for (u32 at = weak_head(batch[n]); at--; at = weak_edges[at].next) if (weak_edges[at].key == batch[n]) mark(weak_edges[at].value);
      for (u64 n = 0; n < length; n++) {
        P p = R_P(batch[n]);
        u32 tag = (fetch(n + AHEAD), TAG(p));
        if (STRESSING) out = flush(out), stress.holder = p;
        if (moves) list_parts(p);
        if (in_slice && (tag >= ARRAY_TAG || (tag >= OBJECT_TAG && ((Body*)(p + 4))->room & 1)) && !admit_to_slice(*this, P_R(p))) continue;
        if (tag >= first_inferred) {
          const Outline& o = OUTLINE_OF(p);
#pragma nounroll
          for (auto step : std::span((Outline::Step*)R_P(o.steps), o.fields)) if (add(follow<false>(p, step)); UNLIKELY(out >= full)) out = flush(out);
          if (UNLIKELY(out >= full)) out = flush(out);
          if (!o.has_storage) continue;
          if (o.tables[0] | o.tables[1]  || (o.element_steps && (o.element_size != 4 || LEN(p) > MAX_EDGES))) { out = add_storage<moves>(p, out); continue; }
          if (o.is_typed) set(bytes_kept_by(p));
          else if (EXTRA(p) & OWNS_DATA) set(storage_of(p));
          if (!o.element_steps) continue;
#pragma nounroll
          for (P at = DATA(p), end = at + 4 * LEN(p); at < end; at += 4) add(UNTYPED(u32, at));
          if (work += 4 * LEN(p); UNLIKELY(out >= full)) out = flush(out);
        } else if (tag - OBJECT_TAG < 2) {
          if (!is_bodiless(p)) add_body((Body*)(p + 4));
          if (!has_fields(p)) continue;
          FieldRange d = range_of_fields(p);
#pragma nounroll
          for (u32 k = 0; k < d.halves; k++) add_at(p + d.start + 8 * d.values + 4 * k);
          if (add_all(p + d.start, d.values); UNLIKELY(parts.observations) && !prebuild && is_packed(p)) observe_survivor(declaration_for(p));
        } else if (tag - FUNCTION_TAG < 2) {
          if (in_slice && UNLIKELY(idle_slots(p))) { add_body((Body*)(p + 4)), read_frame_in_slice(*this, p); continue; }
          if (!in_slice && UNLIKELY(((Body*)(p + 4))->slots.word - 1 < idle_limit)) hide_idle(p);
          add_later(p + 24, &INFO(p)->captures), add_body((Body*)(p + 4));
        } else if (tag == STRING_TAG) !(EXTRA(p) & VIEW) ? (void)0 : UNLIKELY(is_rope(p)) ? (add_at((P)&ROPE(p)->left), add_at((P)&ROPE(p)->right), out >= full ? (void)(out = flush(out)) : (void)0) : moves && OWNER(p) >= first_own() && PAGE_OF(p)->is_loose && views.size() < room_for_lists / 32 ? views.append(P_R(p)) : !moves && !in_slice && defers_owner_of(P_R(p)) ? (void)0 : set(OWNER(p));
        else if (tag - ARRAY_TAG < I8_TAG - ARRAY_TAG) {
          set_loosely(storage_of(p)), add_body((Body*)(p + 16));
          if (UNLIKELY(is_weak_table(p))) weak_tables.append(P_R(p));
          else if (LEN(p)) LEN(p) > MAX_SHORT ? long_lists.append({ P_R(DATA(p)), LEN(p) }) : EXTRA(p) & OWNS_DATA ? add_later(DATA(p), &LEN(p)) : add_all(DATA(p), LEN(p));
        } else if (tag == CELL_TAG) add_all(p + 8, LEN(p));
        else if (tag >= I8_TAG) set_loosely(bytes_kept_by(p)), add_body((Body*)(p + 16));
      }
      if (UNLIKELY(sleeping_pages)) end_of_later = std::remove_if(later, end_of_later, [](Later item) { return is_cell_asleep(item.at); });
      for (Later *at = later, *end = std::exchange(end_of_later, later); at < end; at++) {
        if (at + 6 < end) __builtin_prefetch(R_P(at[6].at) + 8 * UNTYPED(u32, R_P(at[6].count)));
        add_all(R_P(at->at), UNTYPED(u32, R_P(at->count)));
      }
    }
  }

  // The same with an upper heap, whose addresses do not fit into those vectors. There are no slices then.
  // Its edges are addresses, and its usual paths have no sites, which would all be jumps by now.
  [[gnu::noinline]] Address* flush_upper(Address* end) {
    Address* first = (Address*)edges;
    if (STRESSING) {
      for (Address v : std::span(first, end))
        v >= first_own() && (cell_at(v) != v || !HEADER(v)) ? report_misuse("a live object holds a free one", R_P(v), stress.holder) : mark_loosely(v);
      return first;
    }
    u32* out = top;
    for (u64 *bits = live_bits, *lone = reason & FOR_OWNERS ? lone_bits : nullptr, shift = 3 + HAS_PARTS; Address v : std::span(first, end)) {
      u64 n = v >> shift, was = bits[n / 64], now = bits[n / 64] = was | 1ul << n % 64;
      if (lone) lone[n / 64] = (lone[n / 64] & ~(1ul << n % 64)) | (was ^ now);
      *out = v >> 32 ? upper_word(v) : v, out += (was != now) & leads_on[PAGE_OF(v)->bin];
    }
    return top = out, first;
  }
  struct UpperValues { Address at; u64 count; };
  List<UpperValues> upper_lists;
  [[gnu::noinline]] void add_upper_lists(void) {
    Address *first = (Address*)edges, *out = first;
    for (u64 low = this->low, size = this->size; upper_lists.size() && out < first + MAX_EDGES / 2;) {
      UpperValues v = upper_lists.takeLast();
      if (v.count > 256) upper_lists.append({ v.at + 8 * 256, std::exchange(v.count, 256) - 256 });
      if (lacks_references(v.at) && lacks_references(v.at + 8 * v.count - 8)) continue;
      if (upper_lists.size()) __builtin_prefetch(R_P(upper_lists.last().at));
      for (work += 2 * v.count; v.count--; v.at += 8) *out = UNTYPED(V, v.at), out += *out - low < size;
    }
    work += 4 * (out - first), flush_upper(out);
  }
  [[gnu::noinline]] void drain_upper(void) {
    const u64 low = this->low, size = this->size, first_inferred = program.realm ? SYMBOL_TAG : OBJECT_TAG;
    Address *out = (Address*)edges, *full = out + MAX_EDGES / 2, *batch = out + MAX_EDGES;
    u64 values = 0;
    // Only words of cells get here, and those that are less than the heap.
    auto widen = [](u64 word) __attribute__((always_inline)) { return word & 2 && word >= HEAP ? upper_address(word) : word; };
    auto add = [&](V v) __attribute__((always_inline)) { *out = v, out += v - low < size; };
    auto make_room = [&] __attribute__((always_inline)) { if (STRESSING || UNLIKELY(out >= full)) out = flush_upper(out); };
    auto add_all = [&](Address at, u64 count) __attribute__((always_inline)) {
      if (UNLIKELY(count > 2 * MAX_SHORT)) return add_many(at, count);
#pragma nounroll
      for (values += count; count--; at += 8) add(UNTYPED(V, at));
    };
    static_assert(5 * MAX_EDGES * sizeof(u32) + 2 * ROUND * sizeof(UpperValues) <= SEGMENT);
    UpperValues *later = (UpperValues*)edges - 2 * ROUND, *end_of_later = later;
    auto add_later = [&](Address at, u64 count) __attribute__((always_inline)) { __builtin_prefetch(R_P(at)), *end_of_later++ = { at, count }; };
    auto add_body = [&](Body* b) __attribute__((always_inline)) {
      u32 proto = b->proto.word, room = b->room;
      if (UNLIKELY(proto >= HEAP)) add(widen(proto));
      if (!room) return;
      Address slots = b->slots.tested(), count = ((Shape*)R_P(widen(b->shape.word)))->count;
      room & 1 ? (set_loosely(slots), add_later(slots, count)) : add_all(slots, count);
    };
    // In place of a count. The keys of many trays are the same.
    constexpr u64 OF_TABLE = ~0ul;
    u32 known_keys[8] {};
    auto add_table = [&](Address at) __attribute__((always_inline)) {
      Table* t = (set_loosely(at), (Table*)R_P(at));
      if (u32 keys = t->capacity; keys >= HEAP) {
        t = (Table*)R_P(widen(keys)), add_all(at + sizeof(Tray), t->length), values += t->length;
        if (LIKELY(std::exchange(known_keys[keys * 0x9e3779b1 >> 29], keys) == keys)) return;
        set_loosely(widen(keys));
      }
      set_loosely(widen(t->index.word)), values += 2 * t->length;
#pragma nounroll
      for (P e = (P)t->entries, end = e + t->length * sizeof(Entry); e < end; e += sizeof(Entry))
        if (u32 key = UNTYPED(u32, e)) add(key & 1 ? 0 : widen(key)), add(((Entry*)e)->value), make_room();
    };
    for (; top != mark_stack || upper_lists.size(); out = flush_upper(out)) {
      if (UNLIKELY(upper_lists.size()) && (top < mark_stack + ROUND || upper_lists.size() > 4 * ROUND)) add_upper_lists();
      u64 length = std::min<u64>(top - mark_stack, ROUND);
      top -= length, work += 32 * length;
      auto fetch = [&](u64 n) { __builtin_prefetch(R_P(batch[n])), __builtin_prefetch(R_P(batch[n]) + 56); };
      if (std::transform(top, top + length, batch, widen); reason & MOVING) objects.append(std::span(top, length));
      for (u64 n = 0; n < std::min(length, AHEAD); n++) fetch(n);
      for (u64 n = 0; UNLIKELY(on_visit) && n < length; n++) on_visit(batch[n]);
      for (u64 n = 0; UNLIKELY(weak_edges.size()) && n < length; n++)
        for (u32 at = weak_head(batch[n]); at--; at = weak_edges[at].next) if (weak_edges[at].key == batch[n]) mark(weak_edges[at].value);
      for (u64 n = 0; n < length; n++, make_room()) {
        Address o = batch[n];
        P p = (fetch(n + AHEAD), R_P(o));
        if (STRESSING) stress.holder = p;
        if (u32 tag = TAG(p); tag >= first_inferred) {
          const Outline& outline = OUTLINE_OF(p);
          auto add_field = [&](Address at, Outline::Step step) __attribute__((always_inline)) { add(step.shift ? widen(UNTYPED(u32, at + step.offset)) : UNTYPED(V, at + step.offset)), make_room(); };
#pragma nounroll
          for (auto step : std::span((Outline::Step*)R_P(outline.steps), outline.fields)) add_field(o, step);
          if (!outline.has_storage) continue;
          if (outline.is_typed || (outline.element_size && EXTRA(p) & SHIFTED)) { add_storage<true>(p, nullptr); continue; }
          for (u32 offset : outline.tables) if (u32 word = offset ? UNTYPED(u32, p + offset) : 0) add_later(widen(word), OF_TABLE);
          if (!outline.element_size) continue;
          Address data = ((Sequence*)p)->tested_data(), end = data + (u64)LEN(p) * outline.element_size;
          if (values += (u64)LEN(p) * outline.element_steps; EXTRA(p) & OWNS_DATA) set_loosely(data);
          for (auto step : std::span((Outline::Step*)R_P(outline.steps) + outline.fields, outline.element_steps))
            for (Address at = data; at < end; at += outline.element_size) add_field(at, step);
        } else if (tag - OBJECT_TAG < 2) {
          if (!is_bodiless(p)) add_body((Body*)(p + 4));
          if (!has_fields(p)) continue;
          FieldRange d = range_of_fields(p);
#pragma nounroll
          for (u32 k = 0; k < d.halves; k++) add(widen(UNTYPED(u32, p + d.start + 8 * d.values + 4 * k))), make_room();
          if (add_all(o + d.start, d.values); UNLIKELY(parts.observations) && is_packed(p)) observe_survivor(declaration_for(p));
        } else if (tag - FUNCTION_TAG < 2) {
          if (UNLIKELY(((Body*)(p + 4))->slots.word - 1 < idle_limit)) hide_idle(p);
          add_all(o + 24, INFO(p)->captures), add_body((Body*)(p + 4));
        } else if (tag == STRING_TAG) !(EXTRA(p) & VIEW) ? (void)0 : is_rope(p) ? (add(ROPE(p)->left), add(ROPE(p)->right)) : defers_owner_of(o) ? (void)0 : set_loosely(widen(OWNER(p).word));
        else if (tag - ARRAY_TAG < I8_TAG - ARRAY_TAG) {
          Address data = ((Sequence*)p)->tested_data();
          if (add_body((Body*)(p + 16)); EXTRA(p) & OWNS_DATA) set_loosely(UNLIKELY(EXTRA(p) & SHIFTED) ? storage_of(p) : data);
          if (UNLIKELY(is_weak_table(p))) weak_tables.append(o);
          else LEN(p) > MAX_SHORT ? upper_lists.append({ data, LEN(p) }) : EXTRA(p) & OWNS_DATA ? add_later(data, LEN(p)) : add_all(data, LEN(p));
        } else if (tag == CELL_TAG) add_all(o + 8, LEN(p));
        else if (tag - I8_TAG <= BYTES_TAG - I8_TAG) set_loosely(bytes_kept_by(p)), add_body((Body*)(p + 16));
      }
      for (auto [at, count] : std::span(later, std::exchange(end_of_later, later))) count == OF_TABLE ? add_table(at) : add_all(at, count), make_room();
    }
    work += 4 * values;
  }
  [[gnu::noinline]] void add_many(Address at, u64 count) { for (work += 4 * count; count--; at += 8) mark_loosely(UNTYPED(V, at)); }

  // Guesses. Nothing says which words of a root are references, so any that could be one is taken for one.

  // The texts of the image spell addresses all over the heap, and would pin a fixed share of the long strings. Nothing there points into one.
  B is_spelled(P at) {
    if (LIKELY(!(reason & MOVING)) || ((u64)at - IMAGE >= program.data_size && !(reason & SHELVING))) return false;
    Page& page = *PAGE_OF(UNTYPED(u32, at));
    if (!page.is_loose || page.size || UNTYPED(u32, at) <= page.head * PAGE + 16) return false;
    // In the heap only a view does, next to the address of its owner.
    return (u64)at - IMAGE < program.data_size || (u64)at - HEAP < HEAP_END - HEAP || is_stray(page.head * PAGE, UNTYPED(u32, at), at);
  }
  template<typename Visit> [[gnu::noinline]] void each_upper_word(P at, P end, Visit& visit) {
    auto consider = [&](Address address) { if (is_inside(address) && !is_in_canary(at)) work += 8, pin(address), visit(address, at); };
    for (work += end - at; at < end; at += 4) consider(UNTYPED(u32, at)), each_upper_reading(at, consider);
  }
  // The next place with an address of outside.h, or else the end. The last one may reach past that.
  [[gnu::noinline]] static P find_outside(P at, P end) {
    u32 first = (u64)outside->base >> 32, count = (outside->extent >> 32) + 2;
    auto least = [&](u32 n) { return __builtin_elementwise_min(((Words*)(at + 4))[n] - first, ((Words*)(at + 4))[n + 1] - first); };
    while (at < end) {
      while (at + 64 <= end && !hits_of(__builtin_elementwise_min(least(0), least(2)) < count)) at += 64;
      for (P stop = std::min(at + 64, end); at < stop; at += 4) if (outside->has(UNTYPED(P, at)) && !is_in_canary(at)) return at;
    }
    return end;
  }
  // The address of a block passes for that of its keeper.
  template<typename Visit> [[gnu::noinline]] void each_keeper(P at, P end, Visit visit) {
    for (; (at = find_outside(at, end)) < end; at += 4) if (Address cell = outside->keeper_at(UNTYPED(P, at))) work += 32, pin(cell), visit(cell, at);
  }
#if CPU(X86_64)
  // Which words are inside, and which of those are marked, is hard to predict. So they are sorted out first. The pattern has a bit for each of four words that counts.
  // It takes at least eight words. Returns how many are inside.
  u64 each_sorted_out(P from, P end, B skips_marked, u32 pattern, auto visit) {
    constexpr u32 AT_ONCE = 256;
    u64 count = 0;
    for (; from < end; from += 4 * AT_ONCE) {
      u32 offsets[AT_ONCE + 16], *last = InLanes::find_words(*this, offsets, from, i64_min((end - from + 3) / 4, AT_ONCE), pattern);
      if (count += last - offsets; skips_marked)
#pragma nounroll
        for (u64* bits = live_bits; u32 offset : std::span(offsets, std::exchange(last, offsets))) {
          u64 n = UNTYPED(u32, from + offset) / 16;
          *last = offset, last += !(bits[n / 64] >> n % 64 & 1);
        }
      for (u32 offset : std::span(offsets, last)) visit(from + offset);
    }
    return count;
  }
#endif
  template<typename Visit> void each_word(P at, P end, Visit visit, [[maybe_unused]] B may_skip_marked = false) {
    if (UNLIKELY(state.outside_bytes)) each_keeper(at, end, visit);
    if (UNLIKELY(low + size > UPPER)) return each_upper_word(at, end, visit);
    u32 low = this->low, size = this->size;
    auto least = [&](u32 n) { return __builtin_elementwise_min(((Words*)at)[n] - low, ((Words*)at)[n + 1] - low); };
    work += (end - at) / 8;
    IF_LANES(end - at > 64, {
      u64 count = each_sorted_out(at, end, may_skip_marked, 0b1111, [&](P at) { if (!is_spelled(at) && !is_in_canary(at)) pin(UNTYPED(u32, at)), visit(UNTYPED(u32, at), at); });
      return (void)(work += 8 * count);
    });
    while (at < end) {
      while (at + 64 <= end && !hits_of(__builtin_elementwise_min(least(0), least(2)) < size)) at += 64;
      for (P stop = std::min(at + 64, end); at < stop; at += 4) if (is_inside(UNTYPED(u32, at)) && !is_spelled(at) && !is_in_canary(at)) work += 8, pin(UNTYPED(u32, at)), visit(UNTYPED(u32, at), at);
    }
  }
  // Whether a guess does nothing to a cell that is marked already.
  B needs_no_guess_of_marked(void) { return !(reason & (MOVING | FOR_OWNERS)); }
  // The entries of a cache with a reference at this offset that is inside.
  template<u32 offset, typename Entry> void each_entry_inside(std::span<Entry> entries, B skips_marked, auto visit) {
    static_assert(sizeof(Entry) == 8 || sizeof(Entry) == 16);
    IF_LANES(entries.size_bytes() > 64,
      return (void)each_sorted_out((P)entries.data(), (P)entries.data() + entries.size_bytes(), skips_marked, (sizeof(Entry) == 8 ? 0b101 : 1) << offset / 4, [&](P at) { visit(*(Entry*)(at - offset)); }));
    for (Entry& entry : entries) if (Address p = UNTYPED(R, (P)&entry + offset); skips_marked ? is_dead(p) : is_inside(p)) visit(entry);
  }
  // That has this address and may be in use, or else 0. It may be garbage, but nothing that it holds has been used again.
  ALWAYS_INLINE Address cell_at(Address p) {
    if (!is_inside(p) || page_state[p >> PAGE_BITS] != USED) return 0;
    if (UNLIKELY(is_span(*PAGE_OF(p)))) return cell_in_span(p);
    Address cell = start_of_cell(p);
    return !PAGE_OF(p)->size || cell % PAGE < SWEPT(*PAGE_OF(p)) || (cell % PAGE < PAGE_OF(p)->carved && has_survived(cell)) ? cell : 0;
  }
  ALWAYS_INLINE void keep_cell(Address cell) {
    if (has_objects(*PAGE_OF(cell))) mark(cell);
    else if (has_no_references(*PAGE_OF(cell)) || PAGE_OF(cell)->has_only_numbers || (PAGE_OF(cell)->bin == bin_of(VIEW_SIZE) && !(EXTRA(R_P(cell)) & VIEW))) set(cell);
    else if (pin(cell); is_dead(cell)) unowned.append(cell);
  }
  ALWAYS_INLINE void guess(Address word) { if (pin(word); (reason & FOR_OWNERS ? word : is_dead(word)) && cell_at(word) == word) work += 24 * HAS_PARTS, keep_cell(word); }
  // In a large heap, most text looks like addresses.
  void guess_all(P from, P to) {
    each_word(from, to, [&, last = 0ul](Address word, P at) __attribute__((always_inline)) mutable {
      if (word % 4 || (word == last && !(reason & FOR_OWNERS))) return;
      if (!(reason & FOR_OWNERS) && !is_dead(word)) last = word;
      else if ((HAS_PARTS && is_whole_value(word, at)) || may_refer(word, at)) guess(last = word);
    }, needs_no_guess_of_marked());
  }
  // A long list of views would be copied to "unowned". What leads nowhere need not wait there.
  [[gnu::noinline]] void keep_leaves(u64 first) {
    for (Address cell : unowned.span().subspan(first)) {
      if (!is_dead(cell)) continue;
      B waits = !PAGE_OF(cell)->size;
      if (!waits && !defers_owner_of(cell)) each_word(R_P(cell), R_P(cell) + size_of_cell(cell), [&](Address word, P) { waits |= word % 4 == 0 && (reason & FOR_OWNERS || is_dead(word)) && cell_at(word) == word; });
      waits ? (void)(unowned[first++] = cell) : set(cell);
    }
    unowned.shrink(first);
  }
  void guess_and_drain(P from, P to) {
    for (; to - from > (i64)PAGE; from += PAGE) {
      u64 known = unowned.size();
      if (guess_all(from, from + PAGE), drain(); UNLIKELY(known > 1 << 18 || ((STRESSING || program.inspects) && collections % 2)) && !HAS_PARTS) keep_leaves(known);
    }
    guess_all(from, to);
  }
  void guess_awake(P cell, P end) {
    for (P at = cell; at < end; at += PAGE) if (!is_asleep((u64)at)) guess_all(at, std::min(at + PAGE, end)), drain();
  }
  Address guess_storage(P a) {
    P at = is_typed(a) ? (HEADER(a) & (OWNS_BYTES | KEEPS_BYTES) ? BYTES_OF(a) : 0) : is_indexed(a) && EXTRA(a) & OWNS_DATA ? DATA(a) - !!(EXTRA(a) & SHIFTED) : 0;
    Address cell = is_outside(at) ? outside->keeper_at(at) : cell_at(P_R(at));
    return cell && !has_objects(*PAGE_OF(cell)) ? cell : 0;
  }
  // Stale words would lead from storage to storage through all the garbage. True ones get from a region to a table, to a view, and to its string.
  static constexpr u32 MAX_UNOWNED_DEPTH = 4;
  void finish(void) {
    for (u32 depth = 0; drain(), !unowned.isEmpty(); depth++) {
      u64 count = unowned.size();
      for (u64 n = count; n--; drain()) {
        Address cell = unowned[n];
        u64 known = unowned.size();
        if (work += 64 * HAS_PARTS; n >= AHEAD) __builtin_prefetch(R_P(unowned[n - AHEAD]));
        if (P p = R_P(cell), end = p + size_of_cell(cell); is_dead(cell)) set(cell), defers_owner_of(cell) ? (void)0 : UNLIKELY(sleeping_pages) ? guess_awake(p, end) : guess_and_drain(p, end);
        // A view that a stale word has marked may be alive all the same, and is not looked at again.
        if (!HAS_PARTS && depth + 1 >= MAX_UNOWNED_DEPTH && PAGE_OF(cell)->bin != bin_of(VIEW_SIZE)) unowned.shrink(known);
      }
      unowned.removeAt(0, count);
    }
  }

  // The stack

  // The cells that it points into, and a table of them. Without one, they are sorted.
  List<Address> pinned, pinned_table;
  std::bitset<4096> may_be_pinned;
  // Half of any number or foreign pointer is likely to hit a huge cell. A true pointer far into one has 64 bits, unless a view of a string starts there.
  static B is_stray(Address cell, Address word, P at) {
    if (LIKELY(word - cell < MAX_SYSTEM_PAGE) || size_of_cell(cell) < 8 * HUGE_TEXT || PAGE_OF(word)->starts_view || UNTYPED(u64, at) == word) return false;
    if (has_no_references(*PAGE_OF(cell))) return true;
    // For a list, this is left to the frames that wait for a callback, since those of a server are full of such words.
    // A site loads all 64 bits of the data, so no compiler can keep less. That leaves an array in a frame that has been shifted, of whichever class.
    return RUNTIME_HAS_SITES && HAS_PARTS && frames_of_callers && at >= frames_of_callers && at < first_frame && !(UNTYPED(u32, at + 4) & SHIFTED && is_indexed(at - 8));
  }
  // Code that has a view by way of the heap may keep nothing but the end of its characters. See owners.h.
  List<Address> texts_before_words;
  // An owned array that "shift" has emptied may point at the end of its storage. The high half of an address may look like its flags.
  template<typename Visit> void each_pointee(P from, P to, Visit visit) {
    each_word(from, to, [&](Address word, P at) __attribute__((always_inline)) {
      if (Address cell = cell_at(word); cell && !is_stray(cell, word, at)) visit(cell);
      if (Address cell = reason & FULLY && word % 4 == 0 && has_no_references(*PAGE_OF(word - 1)) ? cell_at(word - 1) : 0; cell && cell + size_of_cell(cell) == word && (UNTYPED(u64, at) == word || !is_stray(cell, word - 1, at)) && is_dead(cell)) texts_before_words.append(cell);
      if (Address cell = UNLIKELY(UNTYPED(u32, at + 4) == (OWNS_DATA | SHIFTED)) && UNTYPED(u64, at) != word ? cell_at(word - 1) : 0) visit(cell);
    });
  }
  // A stale word may point at any cell, and "provoke" has wiped the true ones.
  void invent_stale_words(void) {
    for (u64 n = low / PAGE, pins = stress.below(4); (n = past_gap(n)) < page_top; n++)
      for (Address p = n * PAGE; page_state[n] == USED && state.pages[n].size && p < n * PAGE + state.pages[n].carved; p += state.pages[n].size, stress.credit -= 16)
        if (stress.below(2) && cell_at(p) == p) pins ? pinned.append(p), (void)(may_be_pinned[p / 16 % 4096] = true) : found.append(p);
  }
  // A compiler may keep new.target only as it is in state.call, since it folds the shifts that take it out and put it back.
  void each_packed_target(P from, auto visit) {
    P at = (P)((u64)from & -8), end = first_frame;
    // Of the high half of such a word.
    u32 first = low >> (32 - TARGET_SHIFT), range = (size >> (32 - TARGET_SHIFT)) + 1;
    auto least = [&](u32 n) { return __builtin_elementwise_min(((Words*)at)[n] - first, ((Words*)at)[n + 1] - first); };
    while (at < end) {
      while (at + 64 <= end && !hits_of(__builtin_elementwise_min(least(0), least(2)) < range)) at += 64;
      for (P stop = std::min(at + 64, end); at < stop; at += 8)
        if (Address f = UNTYPED(u64, at) >> TARGET_SHIFT; is_inside(f) && !is_in_canary(at) && cell_at(f) == f && has_objects(*PAGE_OF(f)) && (u32)SHORT_TAG(f) - FUNCTION_TAG <= HOST_FUNCTION_TAG - FUNCTION_TAG) pin(f), visit(f);
    }
  }
  void search_stack(P from) {
    // The frames of a recursion have the same cells over and over.
    auto keep = [&](Address cell) {
      work += 32, may_be_pinned[cell / 16 % 4096] = true;
      if (LIKELY(pinned.size() < 100000) || !std::ranges::contains(pinned.span().last(16), cell)) pinned.append(cell);
    };
    if (HAS_PARTS) each_packed_target(from, keep);
    SkippedWords skipped { from };
    // A small heap has not leaked much yet.
    if (reason & FULLY && (STRESSING || reason & ON_REQUEST || careful_switches || state.used_pages * PAGE + state.outside_bytes > 1 << 20)) work += each_stale_word<true>([&](P at) { if (skipped.covers(at) && (upper_size || is_inside(UNTYPED(u32, at)) || is_outside(UNTYPED(P, at)))) skipped.add(at); });
    skipped.each_range_between([&](P start, P end) { each_pointee(start, end, keep); });
    if (STRESSING && stress.seed && reason & AMID_OBJECT && !stress.below(4)) invent_stale_words();
    tabulate_pinned(), cells_on_stack = pinned.size();
  }
  Address& entry_of_pinned(Address cell) {
    for (u64 n = cell * 0x9e3779b97f4a7c15 >> 32;; n++) if (Address& entry = pinned_table[n & (pinned_table.size() - 1)]; !std::min(entry, entry ^ cell)) return entry;
  }
  // Each is then in the list once.
  void tabulate_pinned(void) {
    // A table would take more memory than recursion.h leaves.
    if (UNLIKELY(pinned.size() > 4096)) return pinned_table.shrink(0), std::ranges::sort(pinned), (void)removeRepeatedElements(pinned);
    pinned_table.resize(std::bit_ceil(2 * pinned.size() + 1)), std::ranges::fill(pinned_table, 0);
    u64 count = 0;
    for (Address cell : pinned) __builtin_prefetch(R_P(cell)), pinned[count] = cell, count += !std::exchange(entry_of_pinned(cell), cell);
    pinned.shrink(count);
  }
  B is_unfinished(Address cell) { return reason & AMID_OBJECT && may_be_pinned[cell / 16 % 4096] && (LIKELY(pinned_table.size()) ? entry_of_pinned(cell) : std::ranges::binary_search(pinned, cell)); }
  // Guessing would take all of their entries for strong. From here on, the pinned cells stay the same.
  void unpin_weak_tables(void) {
    u64 count = pinned.removeAllMatching([&](Address cell) {
      auto has_it = [&](auto& list) { return std::ranges::contains(std::span(list.items, list.length), word_for(cell), &R::word); };
      return has_objects(*PAGE_OF(cell)) && is_weak_table(R_P(cell)) && std::ranges::any_of(weak_tables_made, has_it) && (note_stores(R_P(cell), PAGE_OF(cell)->size), found.append(cell), true);
    });
    if (count) tabulate_pinned();
  }
  void keep_pinned(void) {
    for (Address cell : pinned) reason & AMID_OBJECT && has_objects(*PAGE_OF(cell)) ? set(cell) : keep_cell(cell);
    for (Address cell : pinned) {
      // The stores that fill a new cell have no barrier.
      if (cell >= first_own()) note_stores(R_P(cell), PAGE_OF(cell)->size);
      if (!(reason & AMID_OBJECT) || !has_objects(*PAGE_OF(cell))) continue;
      Address data = guess_storage(R_P(cell));
      if (data) keep_cell(data);
      if (data >= first_own() && TAG(R_P(cell)) < I8_TAG && program.realm) note_store(R_P(data));
      if (idle_limit) hide_idle(R_P(cell));
      each_possible_reference(R_P(cell), R_P(cell) + size_of_cell(cell), [&](P from, P to) { guess_all(from, to); });
    }
  }

  // Cards. Nothing is marked while they are read.

  List<Address> found;
  struct Range { Address from, to; };
  List<Range> found_in_large;
  Address latest = 0;
  // Those behind the symbols are in the order of their addresses.
  std::span<u32> fixed_objects;
  [[gnu::noinline]] B is_fixed_object(u32 p) {
    if (!fixed_objects.data()) {
      u32 *first = (u32*)R_P(program.objects), *end = first;
      for (; *end; end++) if (end > first && *end < end[-1]) first = end;
      fixed_objects = { first, end };
    }
    return std::ranges::binary_search(fixed_objects, p);
  }
  // If this looks like an array of the image, whose storage has more than its elements.
  B scan_elements(P a) {
    Address cell = (HEADER(a) & ~(0xffff | (upper_size ? DATA_IN_HEADER : OWNS_BYTES | KEEPS_BYTES))) == (u32)IMMORTAL ? guess_storage(a) : 0;
    if (!is_dead(cell)) return false;
    static u32 known[251];
    u32& entry = known[(u64)a / 32 % std::size(known)];
    if (entry != P_R(a) && is_fixed_object(P_R(a))) entry = P_R(a);
    // With an upper heap, its word may have several readings. Each visit would count as another owner of the elements.
    if (entry == P_R(a) && top > mark_stack && top[-1] == entry) return true;
    return entry == P_R(a) ? (void)(*top++ = entry) : found.append(cell), entry == P_R(a);
  }
  void scan_words(P from, P to) {
    each_word(from, to, [&](Address word, P at) { if (!((u64)at < HEAP && (u64)at >= IMAGE + 8 && scan_elements(at - 8)) && is_dead(word) && !(is_thorough() && is_number(at)) && may_refer(word, at)) found.append(word); }, (u64)from >= HEAP && !(reason & MOVING));
  }
  // Several at a time, so that their cache misses overlap. There are no edges yet.
  u64 postponed = 0;
  Range* postponed_ranges(void) { return (Range*)(edges + 4 * MAX_EDGES); }
  ALWAYS_INLINE void scan_later(Address from, Address to) {
    __builtin_prefetch(R_P(from)), __builtin_prefetch(R_P(to - 1)), postponed_ranges()[postponed] = { from, to };
    if (++postponed == 32) scan_postponed();
  }
  // Leaves those of the edges that are inside and have no mark.
  u32* keep_dead(u32* end) {
    u32* out = edges;
#pragma nounroll
    for (u64 *bits = live_bits, shift = 3 + HAS_PARTS; u32 p : std::span(edges, append_inside(edges, end))) *out = p, out += !(bits[p >> shift >> 6] >> (p >> shift) % 64 & 1);
    return out;
  }
  [[gnu::noinline]] void scan_postponed(void) {
    static_assert(MAX_EDGES + MAX_SMALL / 4 + 32 <= 4 * MAX_EDGES);
    u32* out = edges;
    auto sort_out = [&] { work += 2 * (out - edges), found.append(std::span(edges, keep_dead(std::exchange(out, edges)))); };
    for (auto [from, to] : std::span(postponed_ranges(), std::exchange(postponed, 0))) {
      if (from < HEAP || reason & MOVING || upper_size || state.outside_bytes || is_asleep(to + 63)) { scan_words(R_P(from), R_P(to)); continue; }
      // As "may_refer" says for a small cell.
      typedef V Eight __attribute__((vector_size(64), aligned(1), may_alias));
      V of_numbers = -(V)(PAGE_OF(from)->bin >= OF_VALUES) << 32;
      // This reads past the end. The heap is followed by room for that, but it would wake a page.
      for (u32 n = 0; n < to - from; n += 64) {
        Eight values = *(Eight*)(R_P(from) + n);
        *(Eight*)((P)out + n) = values & (Eight)((values & of_numbers) == 0);
      }
      if ((out += (to - from) / 4) >= edges + MAX_EDGES) sort_out();
    }
    if (out > edges) sort_out();
  }
  void scan_card(Address from) {
    work += 32;
    if (from < HEAP) return scan_later(from, from + CARD);
    if (has_no_references(*PAGE_OF(from))) return;
    if (!PAGE_OF(from)->size) return found_in_large.size() && found_in_large.last().to == from ? (void)(found_in_large.last().to += CARD) : found_in_large.append({ from, from + CARD });
    Page& page = *PAGE_OF(from);
    for (Address cell = start_of_cell(from), to = std::min(from + CARD, (from & -PAGE) + page.carved); cell < to; cell += page.size)
      if (has_objects(page)) *top = word_for(cell), top += (cell < low || has_bit(live_bits, cell)) & (std::exchange(latest, cell) != cell);
      else if (!is_dead(cell)) scan_later(std::max(cell, from), std::min(cell + page.size, to));
  }
  void scan_cards(u64 at, u64 hits) {
    for (hits &= ~0ul / ((1 << HIT_BITS) - 1); hits; hits &= hits - 1) scan_card(at + first_of(hits) * CARD);
  }
  // The pages that have a card set, or an earlier one of these ages.
  [[gnu::noinline]] static u32* find_written_pages(u32* out, u64 first, u64 end, u8 ages) {
    IF_LANES(true, return InLanes::find_written_pages(out, first, end, ages));
    auto has_any = [](u64 n, u64 count) __attribute__((always_inline)) {
      Chunk all {};
      for (u32 at = 0; at < count * PAGE / CARD; at += 16) all |= CHUNK(card_of(n * PAGE) + at);
      return hits_of(all != 0);
    };
    for (; first < end; first += 8)
      if (first * PAGE >= first_own() && are_unused(first)) continue;
      else if (UNTYPED(u64, card_ages + first) & ages * (~0ul / 255) || has_any(first, 8))
        for (u64 n = first; n < std::min(first + 8, end); n++) *out = n, out += !!((card_ages[n] & ages) | has_any(n, 1));
    return out;
  }
  void with_written_pages(u64 from, u64 to, u8 ages, auto visit) {
    work += 3 * (to - from) / PAGE;
    for (u64 first = from / PAGE, end = (to + PAGE - 1) / PAGE; first < end; first += PAGES_AT_ONCE) {
      u32 room[PAGES_AT_ONCE + 16];
      std::span pages(room, find_written_pages(room, first, std::min(first + PAGES_AT_ONCE, end), ages));
      work += 32 * pages.size();
      for (u64 n : pages) __builtin_prefetch(&BITS_OF_PAGE(earlier_cards, n)), __builtin_prefetch(live_bits + n * WORDS_OF_PAGE);
      visit(pages);
    }
  }
  void each_written_page(u64 from, u64 to, u8 ages, auto visit) { with_written_pages(from, to, ages, [&](std::span<u32> pages) { std::ranges::for_each(pages, visit); }); }
  // Nothing else tells a full collection where the image and the build point at the heap.
  void scan_fixed_cards(u64 from, u64 to) {
    u8 due = keeps_marks() ? 0 : is_young() ? RECENT_CARD : 255;
    each_written_page(from, to, due | RECENT_CARD, [&](u64 n) {
      if (!(reason & AMID_EPOCH)) card_ages[n] = OLD_CARD;
      for (u64 at = n * PAGE; at < (n + 1) * PAGE; at += 16 * CARD) {
        Chunk is_new = (Chunk)(CHUNK(card_of(at)) != 0), ages = CHUNK(earlier_cards + at / CARD);
        if (!(reason & AMID_EPOCH)) {
          CHUNK(card_of(at)) = Chunk {}, CHUNK(earlier_cards + at / CARD) = (is_new & (u8)(RECENT_CARD | OLD_CARD)) | (ages & OLD_CARD);
          if (hits_of(is_new)) card_ages[n] = RECENT_CARD;
        }
        if (n < FIRST_PAGE || page_state[n] == USED) scan_cards(at, hits_of((is_new | (ages & due)) != 0));
      }
    });
    // Those of the image may add to the stack, where the other cards keep a list.
    scan_postponed();
  }
  // Young cells lie between the old ones, and most stores go to them. So only the cells that a bit falls into are read.
  static constexpr u32 CARD_WORDS = PAGE / CARD / 8;
  void scan_short_cells(u64 n, const PageBits* cards) {
    u32 size = state.pages[n].size;
    u64 written[CARD_WORDS + 1] {}, near[CARD_WORDS + 1] {}, inverse = UINT32_MAX / size + 1ul;
    *(PageBits*)written = *(PageBits*)near = *cards;
    for (u32 left = (size + 11) / 16, step = 1; (step = std::min(step, left)); left -= step, step *= 2)
      for (u32 k = 0; k < CARD_WORDS; k++) near[k] |= near[k] >> step | near[k + 1] << (64 - step);
    u32* out = top;
    for (u32 k = 0; k < CARD_WORDS; k++)
      for (u64 bits = near[k] & live_bits[n * CARD_WORDS + k]; bits; bits &= bits - 1) {
        u32 first = 64 * k + __builtin_ctzl(bits), offset = ((16 * first + 15) * inverse >> 32) * size, last = (offset + size - 1) / 16;
        *out = word_for(n * PAGE + offset), out += !!(UNTYPED(u64, (P)written + first / 8) >> first % 8 & ((2ul << (last - first)) - 1));
      }
    if (has_objects(state.pages[n])) top = out;
    else for (Address cell : std::span((R*)top, (R*)out)) scan_later(cell, cell + size);
  }
  // Ages the cards of a page, and gives those that count for this collection. Returns whether they are to be read.
  ALWAYS_INLINE B take_cards(u64 n, PageBits* due) {
    static_assert(CARD == 8 * 16);
    Page& page = state.pages[n];
    PageBits written = *due = BITS_OF_PAGE(CARDS, n);
    u64 wanted = -(u64)(!!(reason & AGAIN) & !!card_ages[n]);
    B has_survivors = page_state[n] == USED && (page.size ? page.used : has_survived(page.head * PAGE)), ages = !(reason & AMID_EPOCH);
    page_contents[n] = UNSEARCHED;
    if (ages || !has_survivors) memset(card_of(n * PAGE), 0, PAGE / CARD), card_ages[n] = 0;
    if (!has_survivors) return false;
    if (HAS_PARTS) *due |= BITS_OF_PAGE(earlier_cards, n) & wanted;
    if (HAS_PARTS && ages) BITS_OF_PAGE(earlier_cards, n) = written, card_ages[n] = __builtin_reduce_or(written) ? RECENT_CARD : 0;
    return is_young() && (page.size ? !has_no_references(page) : !is_dead(page.head * PAGE));
  }
  void scan_page(u64 n, const PageBits* written) {
    Page& page = state.pages[n];
    if (HAS_PARTS && page.size - 1u < (has_objects(page) ? 768 : CARD)) return scan_short_cells(n, written);
    for (u64 at = n * PAGE; at < (n + 1) * PAGE; at += 16 * CARD) {
      Chunk cards = CHUNK((P)written + at % PAGE / CARD);
      // A short cell starts in the same card or at the end of the one before.
      typedef u16 Pairs __attribute__((vector_size(32), aligned(1), may_alias));
      if (P marks = (P)live_bits + at / 64; page.size - 1u < CARD)
        cards &= __builtin_convertvector((*(Pairs*)marks | (*(Pairs*)(marks - 2) & (u16)(65535 << (CARD - page.size) / 8))) != 0, Chunk);
      scan_cards(at, hits_of(cards != 0));
    }
  }
  void scan_own_cards(void) {
    with_written_pages(first_own(), page_top * PAGE, RECENT_CARD, [&](std::span<u32> pages) {
      IF_LANES(true, return InLanes::scan_pages(*this, pages));
      for (PageBits written; u64 n : pages) if (take_cards(n, &written)) scan_page(n, &written);
    });
  }
  // Of the objects that the cards have led to. Large storage is left to its own cards, unless it is new.
  void skip_old_storage(void) {
    auto has_much = [&](P o) {
      if (!is_dynamic(o))
        if (u32 at = OUTLINE_OF(o).tables[0]; at && UNTYPED(R, o + at) && TABLE((TableRef*)(o + at))->length > 64) return !is_dead(UNTYPED(R, o + at));
      return (is_indexed(o) && LEN(o) > MAX_RESCANNED) || (program.realm && is_object(P_V(o)) && body_of(o)->room > 128 && !is_dead(body_of(o)->slots));
    };
    auto sort_out = [&](u32* at, u32* end) {
      for (; at < end; at++) {
        P o = R_P(address_for(*at));
        __builtin_prefetch(R_P(address_for(at[12])));
        if (!is_unfinished(P_R(o))) LIKELY(!has_much(o)) || *at < HEAP || is_dead(guess_storage(o)) ? (void)(*top++ = *at) : scan_words(o + 4, o + size_of_cell(P_R(o)));
      }
    };
    u32 *at = mark_stack, *end = std::exchange(top, mark_stack);
    IF_LANES(true, for (std::fill_n(end, 8, (u32)P_R(EMPTY)); at < end; at += ROUND) sort_out(edges, InLanes::pass_small_objects(*this, at, std::min(at + ROUND, end))));
    sort_out(at, end);
  }

  // What depends on the marks

  // A shape has no barrier, but "sweep_build" has to clear its object. The card of a neighbor would lead there.
  static void note_lost_shape(Address body) { if (body < first_own() && ((Body*)R_P(body))->shape >= first_own()) note_store(R_P(body)); }
  // From this position on. The keys are strings, so they lead to no object.
  // The other positions stay with their bodies.
  void settle_shapes(VectorOf<Address>& bodies, u64 kept, std::initializer_list<u64*> positions = {}) {
    u32* out = edges;
    for (Address *next = bodies.items + kept, *end = bodies.items + bodies.length; next < end;) {
      auto ahead = [&](u64 n) { return (Body*)R_P(*std::min(next + n, end - 1)); };
      // This reads bodies and shapes, and would wake them.
      if (LIKELY(!sleeping_pages)) __builtin_prefetch(ahead(16)), __builtin_prefetch(SHAPE(ahead(8))), __builtin_prefetch(PROPERTIES(SHAPE(ahead(3))));
      Address at = *next++;
      if (is_asleep(at)) { bodies.items[kept++] = at; continue; }
      Shape* s = SHAPE((Body*)R_P(at));
      if (!is_inside(at) || !is_dead(start_of_cell(at))) bodies.items[kept++] = at, out = keep_shape(s, out);
      else for (destroy_shape(s), note_lost_shape(at); u64* position : positions) *position -= kept < *position;
    }
    if (out > edges) flush(out);
    bodies.length = kept, drain();
  }
  // Adds the keys to the edges.
  u32* keep_shape(Shape* s, u32* out) {
    if (is_asleep((u64)s)) return out;
    set(P_R((P)s)), set(s->properties), set(s->index), work += 32 + 4 * s->count;
    if (is_cell_asleep(s->properties)) return out;
    // Symbols on the heap are roots, so they only matter for the count of owners.
    B needs_keys = s->has_heap_keys || verifies || UNLIKELY(far_symbols.length && reason & FOR_OWNERS);
#pragma nounroll
    for (B at_once = STRESSING || reason & MOVING || upper_size; auto [key, flags] : std::span(PROPERTIES(s), needs_keys ? s->count : 0)) {
      if (at_once) mark(key & 1 ? 0 : +key);
      else if (*out++ = key & ((key & 1) - 1); UNLIKELY(out >= edges + MAX_EDGES)) out = flush(out);
    }
    return out;
  }
  // A root has pointed at those that are in use.
  void settle_shapes_of_owned(void) {
    for (Address s : std::span(shapes_of_owned.items, std::exchange(shapes_of_owned.length, 0)))
      is_dead(s) ? destroy_shape((Shape*)R_P(s)) : (void)(shapes_of_owned.items[shapes_of_owned.length++] = s);
  }
};

// A joint collection marks shared bytes last, since the engine may let go of some.
static B is_joint;
// How many the engine has taken part in.
NO_ROOT u64 joint_collections;
// The least allowance that pays for the share of the engine in this collection.
NO_ROOT i64 joint_allowance;
OUTLINE void mark_heirs(Marker&);
static void mark_bridge(auto& m) {
  auto guess = [&](P p) { if (m.is_inside(P_V(p))) m.guess(P_R(p)); };
  for (auto& item : BRIDGE.outgoing) guess(item.pointer);
  for (u64 n = BRIDGE.taken; n < BRIDGE.incoming.size(); n++) guess(BRIDGE.incoming[n].pointer);
  for (auto& entry : BRIDGE.long_strings) guess(entry.string);
  for (auto& member : BRIDGE.members) m.mark(member.handle);
  if (!is_joint) for (P p : BRIDGE.shared.values()) m.mark(P_V(p));
  m.work += 8 * (BRIDGE.outgoing.size() + BRIDGE.incoming.size() + BRIDGE.shared.size());
}
static void mark_prebuild(Marker& m) {
  auto& b = *prebuild;
  for (auto& variable : b.variables.values()) m.mark(variable.value);
  for (auto& kept : b.finals) m.mark(kept.object);
  for (auto& watched : b.history.last().changes) m.guess(watched.object);
  for (P o : b.of_system) m.mark(P_V(o));
  for (Address o : b.seen.keys()) m.mark(o);
}
// Any of the KEPT_VARIABLES is a root, but for a few large ones, and times, hashes and foreign addresses that last. Half of one may hit a cell.
static void each_stretch_of_roots(Marker& m, void visit(Marker&, P from, P to)) {
  auto span_of = [](auto& variable) { return std::pair((P)&variable, (P)(&variable + 1)); };
  static std::pair<P, P> skipped[] = { span_of(zone_offsets), span_of(small_integers), span_of(partial), span_of(memos), span_of(buckets), span_of(json_steps), span_of(json_leaps), span_of(json_leap_numbers),
    span_of(latest_match.registers), span_of(recent_frames), span_of(recent_handlers), span_of(copy_plans), span_of(structs), span_of(structs_by_name),
    span_of(structs_of_declared), span_of(recent_fields), span_of(unset_variables), span_of(descents),
    span_of(frames_of_build), span_of(retired_shapes), span_of(permanent_cells), span_of(unique_bodies), span_of(cards_of_build), span_of(shapes_of_owned), span_of(arena_chunks), span_of(arena_owners),
    span_of(outer_arenas), span_of(relied_keys), span_of(struct_shapes), span_of(unused_symbols), span_of(refusals), span_of(weak_tables_made), span_of(transitions),
    span_of(lasting_keys), span_of(watched_entries), span_of(buckets_of_entries),
    span_of(yarr_allocator), span_of(the_bridge), span_of(text), span_of(latest_match.piece.header), span_of(latest_match.piece.extra), span_of(skipped_elements),
    span_of(structs_without_setters), span_of(index_positions),
    span_of(started), span_of(rested_at), span_of(rest_cost), span_of(typed_at), { KEPT(stop, bss), nullptr } };
  if (static B is_sorted; !std::exchange(is_sorted, true)) std::ranges::sort(skipped);
  for (P at = KEPT(start, bss); auto [from, to] : skipped) if (at && from >= at) visit(m, (P)((u64)std::exchange(at, to) & -4), from);
  visit(m, KEPT(start, data), KEPT(stop, data));
}
static void mark_variables(Marker& m) {
  each_stretch_of_roots(m, [](Marker& m, P from, P to) { m.guess_all(from, to); });
  if (!HAS_PARTS) return;
  // Not the name, which is a hash.
  for (Struct& s : std::span(structs, struct_count)) for (Address word : { s.root, s.proto, s.constructor, s.fields, s.filled }) m.guess(word);
  m.work += 16 * struct_count, forget_molds();
}
// Only the stack and other regions point into a region, so its chunks are storage. Filling an object there has no barrier.
static void mark_regions(Marker& m) {
  for (Address chunk : std::span(arena_chunks.items, arena_chunks.length)) program.regions_hold ? m.keep_cell(chunk) : m.set(chunk);
  for (Address o : std::span(arena_owners.items, arena_owners.length)) if (Address data = m.any_storage_of(R_P(o))) m.keep_cell(data);
  m.work += 8 * arena_owners.length;
  if (!program.regions_hold) return;
  for (u64 n = 0; n < outer_arenas.length; n += 4) note_stores(R_P(outer_arenas.items[n]), outer_arenas.items[n + 1] - outer_arenas.items[n]);
  note_stores(state.arena.next, state.arena.end - state.arena.next);
}
// Their storage would be guessed, with what earlier cells have left in the spare room.
static void mark_fixed_objects(Marker& m) {
  // That is left to its own cards, since a run may have no other use for its pages.
  auto has_much_in_image = [](P o) {
    auto is_much = [](u64 storage, u64 count) { return storage < HEAP && count > Marker::MAX_RESCANNED; };
    if (is_indexed(o) && is_much((u64)(is_typed(o) ? BYTES_OF(o) : DATA(o)), LEN(o))) return true;
    if (is_dynamic(o)) return is_object(P_V(o)) && is_much(body_of(o)->slots, body_of(o)->room >> 1);
    return std::ranges::any_of(OUTLINE_OF(o).tables, [&](u32 at) { return at && UNTYPED(R, o + at) && is_much(UNTYPED(R, o + at), TABLE((TableRef*)(o + at))->length); });
  };
  // This takes the place of guesses that do not count as work. If it did, the heap would get more room.
  // One that mortal.h has cleared has no header.
  for (u32* o = (u32*)R_P(program.objects); *o; o++)
    if (m.work++; (was_written(*o) || was_written(*o + 28)) && HEADER(R_P(*o)) && !has_much_in_image(R_P(*o))) *m.top++ = *o, m.work -= 32;
  for (u64 at = 0; at < symbol_bytes; at += 16) if (*m.top++ = P_R(NEW_SYMBOLS + at); at % PAGE == 0) m.drain();
}
// The stack is searched from that frame on. The collector's own variables are below it, among words that the program has left there.
static void mark_roots(Marker& m, P frame, B defers_owners = false) {
  if (!has_finished) m.search_stack(frame);
  m.scan_fixed_cards(IMAGE, (u64)NEW_SYMBOLS + symbol_bytes);
  if (m.reason & COMPLETELY) for (Address at : std::span(cards_of_build.items, cards_of_build.length)) was_written(at) ? (void)0 : m.scan_card(at);
  else m.scan_fixed_cards(HEAP, HEAP + program.heap_size);
  m.scan_own_cards(), m.scan_postponed(), m.unpin_weak_tables(), m.skip_old_storage(), m.keep_pinned();
  HAS_PARTS ? m.guess(UNTYPED(V, R_P(parts.thrown))) : mark_regions(m);
  if (m.is_young()) for (Address p : recent_prototypes) m.mark(p);
  mark_variables(m);
  if (detour_frame && detour_frame->result == (V)state.pair) m.guess_all((P)state.pair, (P)std::end(state.pair));
  if (has_lent_rooms) for (drop_unused_rooms(); auto& room : *lent_rooms) m.guess(is_outside(room.cell) ? outside->keeper_at(room.cell) : P_R(room.cell));
  if (the_bridge) mark_bridge(m);
  if (the_bridge && !is_joint) mark_heirs(m);
  if (HAS_WASM) mark_running_wasm(m);
  if (UNLIKELY(Foreign::world)) Foreign::mark(m, frame);
  if (prebuild && !has_finished) mark_prebuild(m);
  // Before anything drains, which would mark most owners. The rest is the program's own data, which has no address of characters.
  if (defers_owners) m.defer_owners();
  for (Address word : m.found) m.guess(word);
  for (auto [from, to] : m.found_in_large) m.guess_and_drain(R_P(from), R_P(to));
  // In a young collection of a check, this would hide a missing barrier.
  if (!HAS_PARTS && !m.is_young() && m.is_thorough() && !(m.reason & FOR_OWNERS)) mark_fixed_objects(m);
}
// Each time that a large heap has grown, it looks for the roots that point where no small cells are yet, and keeps those away from there.
static u64 pages_at_shunning;
INLINE B is_shunning_due(void) { return state.used_pages > pages_at_shunning / 4 * 5 + ((16 << 20) + 8ul * program.data_size) / PAGE; }
RARE void shun_pages(Marker& m, P frame) {
  auto search = [](Marker&, P at, P end) {
    auto shun = [&](Address p) {
      u64 n = p / PAGE;
      if (n < FIRST_PAGE || n >= std::min(page_top + 4 * state.used_pages, PAGE_LIMIT) || (page_state[n] == USED && state.pages[n].size)) return;
      // Only the stack may point into the middle of a cell.
      if (!is_framed((V)at) && (p % (p < UPPER ? 4 : 16) || is_number(at))) return;
      if (!is_in_canary(at) && !is_shunned(n) && shunned_count < state.used_pages / 256) shunned_pages[n / 8] |= 1 << n % 8, shunned_count++;
    };
    for (; at < end; at += 4) shun(UNTYPED(u32, at)), each_upper_reading(at, shun, std::max(UPPER_END, UPPER) - UPPER);
  };
  pages_at_shunning = state.used_pages;
  // The outer frames are those that last.
  search(m, std::max(frame, first_frame - PAGE), first_frame), each_stretch_of_roots(m, search);
  for (u64 at = IMAGE; at < IMAGE + program.data_size; at += CARD) if (card_ages[at / PAGE] && was_written(at)) search(m, R_P(at), R_P(at + CARD));
}

// Collections

static void review_shared_buffers(Marker&);

template<typename Visit> INLINE void each_cell(u64 n, Visit visit) {
  for (Address p = n * PAGE, end = p + state.pages[n].carved; p < end; p += state.pages[n].size) visit(R_P(p), has_bit(live_bits, p));
}
template<typename Visit> static void each_object(u64 from, Visit visit) {
  for (u64 n = from / PAGE; (n = past_gap(n)) < page_top; n++) if (page_state[n] == USED && has_objects(state.pages[n])) each_cell(n, visit);
}
static void verify_targets(Marker&);
// Nothing that is marked may point at what is not.
static void verify_marks(Marker m) {
  auto verify = [&](P p) { if (!m.is_unfinished(P_R(p))) stress.holder = p, *m.top++ = word_for(P_R(p)), m.drain(), settle_weakly(m); };
  m.verifies = true, m.reason &= ~FOR_OWNERS;
  each_object(HEAP, [&](P p, B) { if (!m.is_dead(P_V(p))) verify(p); });
  for (u32* o = (u32*)R_P(program.objects); *o; o++) verify(R_P(*o));
  for (auto& tables : weak_tables_made) for (Address t : std::span(tables.items, tables.length)) m.set(t);
  verify_targets(m);
  stress.holder = 0, m.settle_shapes(unique_bodies[0], 0), m.settle_shapes(unique_bodies[1], 0);
  stress.credit -= 2000 + m.work / 4 + 64 * state.used_pages;
}
// The garbage of the build is never used again, but where it has been stored to, it is a root until it is cleared.
static void sweep_build(void) {
  for (u32 at = HEAP; at < HEAP + program.heap_size; at += CARD) {
    Page& page = *PAGE_OF(at);
    if (!was_written(at) || page_state[at / PAGE] != USED) continue;
    for (Address cell = start_of_cell(at); cell < at + CARD && (!page.size || cell % PAGE < page.carved); cell += size_of_cell(cell))
      if (!has_bit(live_bits, cell) && PAGE_OF(cell)->used != FOREVER) page.size ? memset(R_P(cell), 0, page.size) : memset(R_P(at), 0, CARD);
  }
}
#include "cold.h"
#include "moving.h"
#include "owners.h"
#include "upper_moving.h"
// In parts, before a young collection: the survivors that are not old either lose their marks, or are taken for old.
INLINE void review_page(u64 n, B again) {
  if (again) BITS_OF_PAGE(live_bits, n) = BITS_OF_PAGE(older_bits, n) & BITS_OF_PAGE(ripe_bits, n);
  else BITS_OF_PAGE(older_bits, n) = BITS_OF_PAGE(ripe_bits, n) = BITS_OF_PAGE(live_bits, n);
}
static void review_survivors(B again) {
  IF_LANES(true, return InLanes::review_survivors(again));
  for (u64 n = first_own() / PAGE, end = page_top; n < end; n++)
    if (are_unused(n)) n += 7;
    else if (state.pages[n].has_young) review_page(n, again);
}
// At rest, all survivors are taken for old. Until the next collection, the marks then say all that there is to know.
static B are_ages_forgotten;
static void forget_ages(Marker& m) {
  auto forget = [](void* table) {
    u64 from = (u64)table + first_own() / CARD, to = (u64)table + page_top * PAGE / CARD, step = getpagesize(), middle = (from + step - 1) & -step;
    if (memset((P)from, 0, middle - from); middle < to && madvise((P)middle, to - middle, MADV_DONTNEED)) memset((P)middle, 0, to - middle);
  };
  forget((P)CARDS), forget(earlier_cards), forget(older_bits), forget(ripe_bits), forget(lone_bits), are_ages_forgotten = true;
  for (Address cell : m.pinned) if (cell >= first_own()) note_stores(R_P(cell), PAGE_OF(cell)->size);
}
static void recall_ages(void) {
  if (!std::exchange(are_ages_forgotten, false)) return;
  for (u64 at = first_own() / CARD / 8; at < page_top * Marker::CARD_WORDS; at++) if (live_bits[at]) older_bits[at] = ripe_bits[at] = live_bits[at];
}
// In bytes: of the marked cells, and of their pages. In parts, also of those that are marked for the first time, and that are not old.
struct Usage { i64 live, used, newcomers, young; };
// Takes a page, and counts cells.
INLINE Usage age_survivors(u64 n, u32 reason) {
  Usage cells {};
  u64 *marks = live_bits + n * Marker::CARD_WORDS, *older = older_bits + n * Marker::CARD_WORDS, *ripe = ripe_bits + n * Marker::CARD_WORDS;
  for (u32 k = 0; k < Marker::CARD_WORDS; k++) {
    u64 live = marks[k], a = older[k], b = ripe[k];
    cells.live += std::popcount(live), cells.newcomers += std::popcount(live & ~(a | b));
    reason & AMID_EPOCH ? (a = live & (a | ~b), b &= live) : (a = live & b, b = live);
    cells.young += std::popcount(a ^ b), older[k] = a, ripe[k] = b;
  }
  return state.pages[n].has_young = cells.young, cells;
}
// All of the page counts as live, as in a large cell.
static void sweep_remnant(Marker& m, u64 n, Usage& usage) {
  if (u64 size = state.pages[n].size; !m.is_young() || state.pages[n].has_young) {
    Usage cells = HAS_PARTS ? age_survivors(n, m.reason) : Usage { count_bits(live_bits, n) };
    usage.newcomers += cells.newcomers * size, usage.young += cells.young * size;
    if (Address leading = cells.live ? 0 : cell_in_span(n * PAGE); !cells.live && !(leading && has_bit(live_bits, leading))) return free_pages(n, 1);
  }
  remnant_pages++, usage.live += PAGE, usage.used += PAGE;
}
// For one that has just been swept. Returns the number of pages that it has freed.
static u32 break_span(u64 first, Usage& usage) {
  u32 size = state.pages[first].size, count = span_pages(size), alive = live_cells_of_span(first), live = std::popcount(alive) * size, kept = 0;
  if (2 * live > count * PAGE) return 0;
  for (u32 at = 0; at < count * PAGE; at += size)
    if (has_bit(live_bits, first * PAGE + at)) kept |= (2 << (at + size - 1) / PAGE) - (1 << at / PAGE);
  u32 left = std::popcount(kept);
  if (3 * left > 2 * count) return 0;
  for (u32 n = 0; n < count; n++) kept >> n & 1 ? (void)(state.pages[first + n].next += REMNANT_SHIFT * size) : free_pages(first + n, 1);
  usage.live += left * PAGE - live, usage.used += std::popcount(purged_cells_of_span(first) & ~alive) * size - (count - left) * PAGE;
  live_cells_of_span(first) = 0, sparse_spans.free_pages -= count - live / PAGE, remnant_pages += left;
  return count - left;
}
// Purging gives no addresses back, and hardly any memory if the pages of the system are large.
OUTLINE void break_spans(Usage& usage) {
  i64 growth = std::exchange(sparse_spans.growth, 0), holes = sparse_spans.free_pages;
  // That is well before the heap is full.
  u64 limit = upper_size ? last_page_limit() : last_heap_end() / PAGE;
  i64 lacking = std::max(first_own_page, FIRST_PAGE) + state.used_pages + (limit - FIRST_PAGE) / 3 - limit, freed = 0;
  if ((STRESSING && stress.seed && !stress.below(4)) || INSPECTOR_WANTS(TO_BREAK_SPANS)) lacking = i64_max(lacking, holes / 2);
  i64 useful = getpagesize() > 4096 && holes > (i64)((4 << 20) / PAGE + state.used_pages / 8) ? is_pressed ? holes : 8 * growth : 0;
  for (B are_wanted : { false, true })
    for (i64 goal = are_wanted ? lacking : i64_max(lacking, useful); Spans& s : spans_by_size) {
      if (s.are_wanted != are_wanted || freed >= goal || !holes) continue;
      for (u32 first : std::span(s.partial.items, std::exchange(s.partial.length, 0)))
        if (u32 pages = freed < goal ? break_span(first, usage) : 0) freed += pages;
        else s.partial.items[s.partial.length++] = first;
    }
  for (Spans& s : spans_by_size) s.are_wanted = false;
}
// Takes its last page, and returns its first.
OUTLINE u64 sweep_span(Marker& m, u64 last, Usage& usage) {
  if (UNLIKELY(is_remnant(state.pages[last]))) return sweep_remnant(m, last, usage), last;
  u64 size = state.pages[last].size, count = span_pages(size), first = last + 1 - count;
  u32& alive = live_cells_of_span(first);
  if (!alive || !m.is_young() || (HAS_PARTS && std::any_of(state.pages + first, state.pages + last + 1, [](Page& page) { return page.has_young; }))) {
    for (u64 n = first; HAS_PARTS && n <= last; n++) {
      Usage cells = age_survivors(n, m.reason);
      usage.newcomers += cells.newcomers * size, usage.young += cells.young * size;
    }
    u32 found = 0, older = 0;
    for (u64 cell = (last + 1) * PAGE; cell > first * PAGE;)
      cell -= size, found = 2 * found + has_bit(live_bits, cell), older = 2 * older + (HAS_PARTS || m.is_young() || has_bit(older_bits, cell));
    alive = found, usage.newcomers += std::popcount(found & ~older) * size;
  }
  u64 live = std::popcount(alive) * size;
  for (P p = PAGE_START(first); STRESSING && p < PAGE_START(last + 1); p += size) if (!has_bit(live_bits, P_R(p))) memset(p, 0xdb, size), HEADER(p) = 0;
  if (!live) return free_pages(first, count), first;
  if (live < count * PAGE) vector_push(&spans_for(size).partial, first);
  u64 purged = 0;
  if (2 * live <= count * PAGE) {
    sparse_spans.free_pages += count - live / PAGE, purged = std::popcount(purged_cells_of_span(first) & ~alive) * size;
    if (live + purged < count * PAGE) vector_push(&sparse_spans.firsts, first);
  }
  return usage.live += live, usage.used += count * PAGE - purged, first;
}
INLINE void sweep_large_cell(u64 n, u32 reason, Usage& usage) {
  Page& head = state.pages[n];
  if (n == LOWER_PAGES) return;
  i64 size = head.count * PAGE;
  Usage cells = HAS_PARTS ? age_survivors(n, reason) : Usage {};
  if (head.used != FOREVER && !has_bit(live_bits, n * PAGE)) return free_pages(n, head.count);
  if (HAS_PARTS && head.is_string) shelf.text += size, shelf.evictable += (head.used == EVICTABLE) * size;
  if (size <= MAX_MEDIUM && has_no_references(head)) medium_pages += head.count;
  if (!cells.newcomers) IS_BULK(head) = false;
  if (!IS_BULK(head)) usage.newcomers += cells.newcomers * size, usage.young += cells.young * size;
  IS_BULK(head) ? marked_bulk += size : (usage.used += size, usage.live += size);
}
// In parts, a page with fewer free bytes takes no new cells.
constexpr u32 LEAST_HOLES = PAGE / 16;
OUTLINE Usage sweep_with_sleepers(Marker&);
static Usage sweep_pages(Marker& m) {
  Usage usage {}, of_spans {};
  close_spans();
  allocate_from(first_own() / PAGE), young_bulk = marked_bulk = 0;
  if (shelf.text) shelf.text = shelf.evictable = 0;
  std::ranges::fill(partial, 0), std::ranges::fill(state.current, &no_page), std::ranges::fill(state.free, 0);
  if (HAS_PARTS) std::ranges::fill(pages_in_bin, 0);
  IF_LANES(!STRESSING, InLanes::sweep_pages(m, usage, of_spans));
  else for (u64 n = page_top; n-- > first_own() / PAGE;) {
    Page& page = state.pages[n];
    if (has_large_build()) for (u64* bits : { live_bits, older_bits, ripe_bits }) __builtin_prefetch(bits + (n - 12) * Marker::CARD_WORDS);
    if (page_state[n] != USED) {
      for (u64 least = first_own() / PAGE + 8; n >= least && are_unused(n - 8);) n -= 8;
      continue;
    }
    if (!page.size) { sweep_large_cell(n = page.head, m.reason, usage); continue; }
    if (UNLIKELY(page.size >= MIN_MEDIUM)) {
      if (is_span(page)) { n = sweep_span(m, n, of_spans); continue; }
      medium_pages += !!page.used;
    }
    u32 swept = std::exchange(SWEPT(page), 0);
    if (swept || page.has_young || !m.is_young()) {
      if (has_finished || (STRESSING && !is_asleep(n * PAGE))) each_cell(n, [&](P p, B is_live) { if (!is_live) memset(p, has_finished ? 0 : 0xdb, page.size), HEADER(p) = 0; });
      Usage cells = HAS_PARTS ? age_survivors(n, m.reason) : Usage { count_bits(live_bits, n) };
      for (u64 at = n * WORDS_OF_PAGE; !HAS_PARTS && swept && !m.is_young() && at < (n + 1) * WORDS_OF_PAGE; at++) cells.newcomers += std::popcount(live_bits[at] & ~older_bits[at]);
      page.used = cells.live, usage.newcomers += cells.newcomers * page.size, usage.young += cells.young * page.size;
    }
    if (!page.used && n != home_pages[page.bin]) { free_pages(n, 1); continue; }
    usage.live += page.used * page.size, usage.used += PAGE;
    if (HAS_PARTS) pages_in_bin[page.bin]++;
    // What is made together should be close together.
    if (page.used * page.size <= PAGE - (is_prebuilding ? page.size : i64_max(page.size, HAS_PARTS ? LEAST_HOLES : PAGE / 4))) page.next = std::exchange(partial[page.bin], n);
  }
  if (HAS_PARTS && zones) zones->after_sweep();
  if (!doubts && UNLIKELY(uses_spans)) break_spans(of_spans);
  if (!doubts) after_sweeping_spans();
  return { usage.live + of_spans.live, usage.used + of_spans.used, usage.newcomers + of_spans.newcomers, usage.young + of_spans.young };
}
// Before cells move or age. Returns the bytes that are marked for the first time, but not the bulky ones.
RARE i64 sweep_outside(Marker& m) {
  auto& keepers = outside->keepers;
  u64 first = outside->old_keepers *= m.is_young();
  i64 newcomers = outside->spare_keepers = 0;
  for (Address cell : std::span(keepers.items + first, std::exchange(keepers.length, first) - first)) {
    Keeper& block = KEEPER(cell);
    if (m.work += 32; block.units && m.is_dead(cell)) outside->release(block);
    if (!block.units) continue;
    if (m.has_survived(cell)) block.is_bulk = false;
    else if (!block.is_bulk) newcomers += block.size();
    m.pin(keepers.items[keepers.length++] = cell);
  }
  return newcomers;
}
// Of "marked_bytes".
static i64 marked_outside;
INLINE i64 marked_inside(void) { return marked_bytes - marked_outside; }
// Once they have aged.
RARE void count_outside(Usage& usage, i64 newcomers) {
  auto& keepers = outside->keepers;
  marked_outside = state.outside_bytes;
  for (R& cell : std::span(keepers.items + outside->old_keepers, keepers.items + keepers.length))
    if (Keeper& block = KEEPER(cell); block.is_bulk) marked_bulk += block.size(), marked_outside -= block.size();
    else if (is_old(cell)) std::swap(cell, keepers.items[outside->old_keepers++]);
    else usage.young += block.size();
  usage.live += marked_outside, usage.used += marked_outside, usage.newcomers += newcomers;
}
#if CPU(X86_64)
#include "lanes.h"
#endif

// The next collection is of that kind once this many bytes are marked.
static i64 full_at = -1, complete_at = 64 << 20;
// Of the last full collection, and what may still be spent on those for "settle" before one of them is full.
static i64 full_work, settling_work;
// What a large program makes while it starts mostly stays. The collections of the build are not timed.
static u64 timed_collections;
INLINE B is_starting_up(void) { return timed_collections < 64; }
INLINE i64 least_heap(void) { return HAS_PARTS ? (512 << 10) + i64_min(program.code_size / 16, (2 + is_starting_up()) << 20) : 192 << 10; }
#include "patience.h"
#include "pacing.h"
#include "tour.h"
#include "upper.h"
#include "recursion.h"
// The bytes up to the last collection.
NO_ROOT i64 earlier_allocated;
static void plan_collection(Marker& m, Usage usage, MonotonicTime start) {
  i64 room = plan_room(m);
  i64 before = std::exchange(marked_bytes, usage.live), young = allowance - until_collection;
  i64 allocated = young + i64_max(filled_holes, 0);
  earlier_allocated += young;
  // It only pays for what stays. A full collection may hide the growth, and an early one says nothing.
  NO_ROOT u8 frugal_rounds;
  frugal_rounds = usage.live > (has_little_memory ? 8 : 48) << 20 && 8 * (usage.live - before) > allocated ? 2 : frugal_rounds - (frugal_rounds && allocated > usage.live / 16);
  is_frugal = !is_prebuilding && !has_finished && (STRESSING ? stress.seed % 3 == 1 : frugal_rounds || ceiling_bytes || INSPECTOR_WANTS(TO_SAVE));
  (program.realm ? fits_objects : makes_trays) = is_frugal && (STRESSING || usage.live > 512 << 20 || is_much_memory(usage.live));
  if (last_fitting) memset(fittings, 0, sizeof fittings), last_fitting = nullptr, last_fitted = nullptr;
  if (!makes_trays && tray_steps) tray_steps = nullptr;
  grace = 0;
  // A cache of the build that is replaced leaves the heap about twice as large, and no more.
  // So the work of the full collections pays for a complete one too, which then earns the heap no more room than they do.
  static i64 unpaid_work = INT64_MAX;
  if (m.reason & COMPLETELY) {
    complete_at = i64_max(4 * usage.live, 64 << 20);
    if (std::exchange(unpaid_work, 16 * m.work) < 0) m.work = i64_min(m.work, full_work);
  } else if (!m.is_young() && !(m.reason & TOURED) && (unpaid_work -= (i64)m.work) < 0) complete_at = 64 << 20;
  if (m.is_young()) settling_work -= m.reason & FOR_OWNERS || HAS_PARTS ? m.work : 0;
  else full_work = m.work, fully_marked_bytes = usage.live, settling_work = m.reason & FOR_OWNERS ? m.work : 0;
  if (!m.is_young() && is_marking_long() && start) note_long_collection(before + usage.newcomers, m.reason, start, was_full && young <= 0);
  if (i64 gone = m.is_young() ? 0 : i64_min(std::exchange(trimmed_bytes, 0), before - usage.live); gone > 0 && !HAS_PARTS) before -= gone, peak_bytes -= gone, peak_live -= gone;
  lately_trimmed -= std::clamp<i64>(young / 32, 0, lately_trimmed);
  allowance = HAS_PARTS ? pace_parts(m, usage, before, young, room) : pace(m, usage, before, young, room);
  // What waits for calls on files would be marked again and again, while their results die at once.
  if (i64 least = i64_min(i64_max(Natives::Loop::pacedJobs * 8192l, std::exchange(joint_allowance, 0)), i64_min(rationed(6 << 20), room / 16)); least > allowance && !STRESSING) allowance = least;
  if (HAS_PARTS && upper_size && !m.is_young()) is_move_overdue = !(m.reason & MOVING) && is_upper_move_due();
  if (is_launching) pace_launch(m);
  else if (program.tours) allowance = pace_pauses(m, usage, before, allocated, start);
  if (program.tours && m.is_young() && !STRESSING) note_surge(usage.live - before, start);
  if (shelf.text && has_shelf() && !upper_size && !has_finished) plan_shelving(room);
  least_allowance = i64_min(((i64)((page_top - FIRST_PAGE - pages_in_gap) * PAGE) - (1 << 30)) / 256, room / 4);
  allowance = i64_max(allowance, least_allowance);
  // Each collection reads all of the stack.
  until_collection = allowance = i64_max(allowance, (2 << HAS_PARTS) * (state.stack_top - (u64)__builtin_frame_address(0)));
}
// The stack is searched from "frame" on. ARM64 saves registers above the frame pointer, and the sizes that "collect" has left in those pass for addresses.
OUTLINE void mark_and_sweep(u32 reason, P frame = (P)currentStackPointer()) {
  Survivors &once = survived_once, &twice = survived_twice;
  B is_due = (HAS_PARTS ? old_bytes() + is_growing * (allowance - until_collection) > full_at : is_full_due(reason)) || (STRESSING && stress.seed && !stress.below(8));
  is_due |= trimmed_bytes > (4 << 20) + 2 * full_work;
  if ((reason & FOR_OWNERS && settling_work <= 0 && !(is_marking_long() && may_settle_later())) || (is_due && !(program.tours && leaves_to_tour(reason)))) reason |= FULLY;
  B has_sleepers = UNLIKELY(sleeping_pages) && reason & FULLY && prepare_sleepers(reason);
  if (reason & FULLY && !(reason & TOURED) && !has_sleepers && program.heap_size && (marked_bytes > complete_at || (STRESSING && stress.seed && !stress.below(4)))) reason |= COMPLETELY;
  if (!(reason & FULLY) && HAS_PARTS && (STRESSING && stress.seed ? stress.below(4) : !trust)) reason |= AGAIN;
  if (reason & (FULLY | AGAIN) && HAS_PARTS && !is_prebuilding && !has_finished && (STRESSING && stress.seed ? stress.below(2) : rest_of_epoch && !trust)) reason |= AMID_EPOCH;
  Address low = reason & COMPLETELY ? HEAP : first_own();
  // Inferred code fills an object before it allocates again.
  if (!program.realm) reason &= ~AMID_OBJECT;
  auto start = HAS_PARTS || state.used_pages > (16 << 20) / PAGE ? MonotonicTime::now() : MonotonicTime();
  if (program.trims && !is_prebuilding && !has_finished) purge_unneeded(start, reason);
  // An even seed tests the skipping.
  if (STRESSING && stress.seed & 1) poison_stale_words();
  choose_lanes(), fit_mark_stack(), recall_ages();
  Marker m { low, page_top * PAGE - low + 1, reason };
  auto clear = [&](u64* bits) { m.cleared(bits); };
  is_collecting = true, collections++, end_runs(), close_spans(), age_view_index();
  std::ranges::fill(dropped_boxes, 0), forget_traces(), empty_region();
  if (has_sleepers) clear_awake_marks();
  else if (!m.is_young()) HAS_PARTS ? (void)0 : std::swap(live_bits, older_bits), clear(live_bits);
  else if (HAS_PARTS) review_survivors(reason & AGAIN);
  if (is_touring) m.is_young() ? copy_cards() : end_tour(m);
  Survivors old = !m.is_young() ? Survivors {} : reason & AGAIN ? twice : once;
  if (reason & FOR_OWNERS) clear(lone_bits);
  if (reason & MOVING) upper_size ? UpperMover::loosen_pages() : Mover::loosen_pages(reason);
  auto& [debt, gain] = sifting[m.is_young()];
  m.idle_frames = 64 + (gain /= 2) / 128 + (m.is_young() ? 0 : 2 * state.used_pages);
  if (program.realm && !(reason & (COMPLETELY | FOR_OWNERS)) && !is_prebuilding && !has_finished && !doubts && (!debt || reason & TIGHTLY || STRESSING || program.inspects)) m.idle_limit = ALL_IDLE;

  frame = std::max(frame, end_of_native);
  // The mover has its own way. Foreign code that calls malloc may have the address of any characters.
  B may_copy_views = (reason & (FULLY | MOVING | TOURED)) == FULLY && !is_in_malloc && !is_prebuilding && !has_finished && !doubts && !census && !FENCING && !FINDS_DANGLING;
  hide_weak_lists(m), mark_roots(m, frame, may_copy_views && (Owners::is_due() || STRESSING || program.inspects));
  if (UNLIKELY(is_shunning_due()) && !(reason & MOVING) && !has_finished) shun_pages(m, frame);
  for (u32 n = 0; n <= !!(reason & COMPLETELY); n++) for (u64 k = old.permanent; k < permanent_cells[n].length; k++) m.set(permanent_cells[n].items[k]);
  for (u64 k = old.symbols; k < far_symbols.length; k++) if (m.mark(P_V(numbered_symbol(far_symbols.items[k]))); k % 512 == 0) m.drain();
  if (m.finish(); has_sleepers) mark_for_sleepers(m);
  settle_weakly(m), show_weak_lists(m), m.settle_shapes_of_owned();
  if (reason & COMPLETELY) m.settle_shapes(unique_bodies[1], 0);
  m.settle_shapes(unique_bodies[0], old.bodies, { &once.bodies, &twice.bodies });
  if (m.defers_owners) Owners(m).settle();
  if (!(reason & AMID_EPOCH)) twice = std::exchange(once, { unique_bodies[0].length, permanent_cells[0].length, far_symbols.length });
  if (has_finished) once = twice = {};
  for (Address p : std::span(retired_shapes.items, retired_shapes.length)) m.set(p);
  for (u32 n = 1 + !m.is_young(); n--;)
    for (Address t : std::span(weak_tables_made[n].items, std::exchange(weak_tables_made[n].length, 0)))
      if (!m.is_dead(t)) vector_push(&weak_tables_made[n || (!is_prebuilding && (t < first_own() || is_old(t)))], t);
  B is_listed = m.is_young() && recent_prototypes[0] != 1;
  for (Address p : std::exchange(recent_prototypes, {})) if (is_listed) note_prototype(p);
  if (has_noted_prototypes && !is_listed)
    for (Access access : { READS, STORES })
      m.each_entry_inside<offsetof(Memo, proto)>(std::span(memos + access * MEMOS, memo_masks[access] / 16 + 1), false, [&](Memo& memo) {
        m.is_dead(memo.proto) ? (void)(memo = {}) : (m.pin(memo.proto), recent_prototypes[0] == 1) ? (void)0 : note_prototype(memo.proto);
      });
  if (fact_rows && !is_prebuilding) note_survivors([&](auto count) { each_object(first_own(), [&](P p, B is_live) { if (is_live && !m.is_unfinished(P_R(p))) count(p); }); });
  if (doubts) settle_doubts(m);
  if (has_recent_texts)
    m.each_entry_inside<0>(std::span(recent_texts, std::size(recent_texts)), true, [](auto& recent) { recent = {}; });
  if (has_recent_texts && reason & MOVING)
    for (auto& recent : recent_texts) if (recent.string >= HEAP) recent = {};
  if (has_trimmed_arrays)
    for (Trimmed& known : trimmed_arrays) if (known.array >= HEAP && (reason & MOVING || m.is_dead(known.array))) known = {};
  review_pattern_aids(m);
  if (FENCING) review_fences(m);
  if (shelf.length) sweep_shelf(m);
  review_shared_buffers(m);
  i64 windows = HAS_WASM ? review_wasm(m) : 0;
  if (UNLIKELY(Foreign::world)) Foreign::review(m);
  i64 new_outside = outside ? sweep_outside(m) : 0;
  if (reason & MOVING) upper_size ? UpperMover(m).run() : Mover(m).run();
  if (HAS_WASM) follow_wasm_tables();
  if (STRESSING) sleeping_pages ? verify_with_sleepers(m) : verify_marks(m);
  if (reason & SHELVING) reason &= ~MOVING;
  m.reason = reason;

  if (reason & COMPLETELY) sweep_build(), memset((P)lone_bits + HEAP / GRANULE / 8, 0, program.heap_size / GRANULE / 8);
  auto frames = std::span(frames_of_build.items, frames_of_build.length);
  if (is_prebuilding || has_finished) frames_of_build.length -= std::ranges::remove_if(frames, [&](Address frame) { return m.is_dead(frame); }).size();
  else for (Address frame : frames) note_store(R_P(frame));
  if (HAS_PARTS && !m.is_young()) bytes_to_wipe = 4 * m.work, m.work += 128 * state.used_pages;
  u64 used_before = pages_in_use();
  Usage usage = UNLIKELY(page_sleep) ? sweep_with_sleepers(m) : sweep_pages(m);
  usage.used -= windows, usage.live -= windows;
  if (outside) count_outside(usage, new_outside);
  if (is_touring) prune_tour();
  if (!m.is_young()) tour_delay -= !!tour_delay;
  if (reason & MOVING) text_after_move = std::min(text_after_move, old_text());
  if (HAS_PARTS && !STRESSING && !is_prebuilding && !has_finished && !(reason & TIGHTLY)) note_time(start, reason, reason & TOURED ? tour.time : 0_s);
  if (reason & TIGHTLY && HAS_PARTS) forget_ages(m), usage.young = 0;
  plan_collection(m, usage, start), debt = i64_max(debt - (i64)m.work / 16, 0);
  is_collecting = false, full_collections += was_full = !m.is_young(), collected_at = start, loop_turns = 0;
  if (was_full) plan_review();
  if (!(reason & TIGHTLY)) join_small_pages();
  Scratch::release();
  if (reason & TIGHTLY || (reason & (ON_REQUEST | AMID_WORK)) == ON_REQUEST) stop_refilling();
  purge_surplus(i64_max(used_before - pages_in_use(), 0));
  if (outside) outside->purge_surplus();
  if (UNLIKELY(lean.is_on)) vacate_surplus();
  review_reads_if_due();
}
// Takes the bytes that were in use before the collection.
RARE void stay_below_ceiling(i64 before) {
  NO_ROOT i64 live, room;
  i64 least = marked_bytes / 32 + (1 << 20);
  if (is_pressed) live = marked_bytes, room = i64_max(i64_max(!!ceiling_bytes * room, before - live) * 3 / 4, least);
  if (was_full) ceiling_bytes = marked_bytes < live * 3 / 4 ? 0 : i64_max(live + room, marked_bytes + least);
  if (i64 excess = until_collection - i64_max(ceiling_bytes - marked_bytes, least); ceiling_bytes && excess > 0) allowance -= excess, until_collection -= excess;
}
// One only ends once its remains are left. After that, "collect_from" may start others. See pending.h.
NO_ROOT enum : u8 { NO_COLLECTION, AMID_COLLECTION, AFTER_COLLECTION } collection_stage;
// Its own frame is only searched by a collection that it starts in turn.
OUTLINE void collect_from(u32 reason, P frame) {
  // The frames on the engine's stack are not searched.
  if (is_collecting || (u64)frame >= HEAP) return;
  InHeap in_heap;
  // Or the address of errno would stay in a register. ARM64 saves that where the stack is searched, and half of it may spell the address of a cell.
  auto find_errno = __errno_location;
  asm("" : "+r"(find_errno));
  int error = *find_errno();
  check_sparing();
  if (collection_stage == NO_COLLECTION && is_feigned(3, !(reason & FULLY))) provoke_pressure();
  // The calls that have not returned yet.
  NO_ROOT u32 depth;
  NO_ROOT B was_pressed;
  depth++;
  if (has_cleared_pieces || ((is_pressed | is_relieving_both || (ceiling_bytes && marked_bytes > ceiling_bytes)) && !may_relieve_later())) reason |= FULLY;
  if (!(reason & FULLY) && is_marking_long() && lacks_room_for_written()) reason |= FULLY;
  is_descending = follow_descent(reason), awaited_cell = 0;
  // In pages, since it is on the stack.
  u32 before = i64_max(marked_bytes + allowance - until_collection, 0) / PAGE;
  // Giving a huge cell back leaves its address in the ended frames, and the next one is likely to get the same.
  B was_large = state.used_pages * PAGE + state.outside_bytes > 16 << 20;
  // If memory is short, what dead pieces have kept cannot wait for the next allocation.
  for (B may_repeat = is_pressed && !awaits_marks();; may_repeat = false, reason |= FULLY) {
    if (CHECKING || STRESSING || program.inspects) check_nothing_pending(reason);
    collection_stage = AMID_COLLECTION;
    INSPECTS(THE_REST) ? Fast::inspect_collection(reason) : mark_and_sweep(reason, frame);
    if (UNLIKELY(ceiling_bytes | is_pressed)) stay_below_ceiling(before * PAGE);
    if (program.piece_count && !has_finished) clear_dead_pieces();
    // If the remains make memory short, that takes a full collection of its own.
    was_pressed = is_pressed;
    // Before any other collection, which would free what they are to keep and add its plan to this one.
    if (UNLIKELY(remains.length)) leave_remains(), scrub_stack();
    collection_stage = AFTER_COLLECTION;
    if (!may_repeat || !has_cleared_pieces) break;
  }
  if (STRESSING && was_pressed && !was_full && !is_marking_long()) die("memory is short, and a young collection is all that is done about it");
  if (STRESSING && stress.seed > 1 && is_connected() && !has_finished && !stress.below(16 + collections / 4) && !(reason & FOR_OWNERS)) collect_jointly(stress.below(12), AMID_OBJECT);
  if (UNLIKELY(was_pressed) && is_pressed) {
    end_pressure();
    if (suspects_build(!!(reason & ON_SUSPICION))) is_pressed = true, collect(AMID_OBJECT | FULLY | ON_SUSPICION);
  } else if (UNLIKELY(has_lasting_room) && marked_bytes > 16 << 20) check_memory(0);
  else if (program.has_system && !is_launching) watch_memory();
  if (UNLIKELY(is_descending)) review_descent();
  if (UNLIKELY(page_sleep) && !(reason & MOVING) && do_sleepers_hold_much()) collect(reason | FULLY);
  if (was_large || state.used_pages * PAGE + state.outside_bytes > 4 << 20 || STRESSING) wipe_ended_frames(), scrub_stack();
  if (reason & ON_REQUEST && is_connected()) careful_switches = 64;
  if (!--depth) collection_stage = NO_COLLECTION;
  errno = error;
}
// The search begins at the KEPT_REGISTERS. A compiler's frame would have holes, right where the last large allocation has saved its array.
NAKED void collect(u32) {
#if CPU(X86_64)
  asm("push %%rbp; mov %%rsp, %%rbp; push %%r15; push %%r14; push %%r13; push %%r12; push %%rbx; pushq $0; mov %%rsp, %%rsi; call %c0;"
      "pop %%rax; pop %%rbx; pop %%r12; pop %%r13; pop %%r14; pop %%r15; pop %%rbp; ret"
    : : "Ws"(collect_from));
#else
#define X(op) op " x19, x20, [sp]\n" op " x21, x22, [sp, 16]\n" op " x23, x24, [sp, 32]\n" op " x25, x26, [sp, 48]\n" op " x27, x28, [sp, 64]\n" \
    op " d8, d9, [sp, 80]\n" op " d10, d11, [sp, 96]\n" op " d12, d13, [sp, 112]\n" op " d14, d15, [sp, 128]\n"
  asm("stp x29, x30, [sp, -16]!\n mov x29, sp\n sub sp, sp, 144\n" X("stp") "mov x1, sp\n bl %0\n" X("ldp") "mov sp, x29\n ldp x29, x30, [sp], 16\n ret"
    : : "S"(collect_from));
#undef X
#endif
}
// All that is new may be alive too. If that is much, the next full collection asks again.
static B can_afford_upper_move(void) {
  i64 most = marked_inside() + i64_max(allowance - until_collection, 0) + i64_max(filled_holes, 0), needed = 2 * most + state.used_pages * PAGE / 64;
  return most < 2 * MOST_MOVED_ABOVE && !lacks_room_beside_heap(needed) && has_memory_for(needed);
}
// Returns whether it has.
RARE B move_in_upper_heap(u32 reason, B is_provoked) {
  if (!program.moves || page_top * PAGE <= UPPER || is_prebuilding || doubts || program.inspects) return false;
  if (!is_provoked && !((is_move_overdue || reason & TIGHTLY) && is_upper_move_due() && can_afford_upper_move())) return false;
  if (STRESSING) std::swap(stress.credit, stress.moving_credit);
  forget_method_copies(), collect(reason | FULLY | MOVING), pages_after_upper_move = state.used_pages - enclosed_pages;
  if (STRESSING) std::swap(stress.credit, stress.moving_credit);
  else purge();
  return true;
}
OUTLINE void collect_between_jobs(u32 reason) {
  if (INSPECTS(PAUSES)) TAIL Fast::inspect_pause(reason);
  if (is_touring && !reason) continue_tour();
  if (STRESSING && stress.seed && !reason && provoke_tour()) return;
  B is_provoked = STRESSING && stress.seed && (stress.moving_credit += stress.effort) > 0 && !is_touring;
  if (!reason && !is_provoked && grace && until_collection >= 0 && !is_shelving_due) return;
  if (!reason && !is_provoked && !is_move_overdue && !is_shelving_due && (young_bulk >= bulk_budget() || until_collection >= allowance / 2)) return;
  if (!is_between_jobs()) return reason ? collect(reason & ~TIGHTLY) : (void)0;
  if (UNLIKELY(upper_size) && move_in_upper_heap(reason, is_provoked)) return;
  // The heap cannot be extended during a move. Young cells may move too, and each bin may need a page.
  u64 most_moved = marked_inside() + std::clamp<i64>(allowance - until_collection, 0, state.used_pages * PAGE) + (ALL_BINS + 2 * ROUND_PAGES + HEAP_END / ROUND_HALF + 2 * state.used_pages * PAGE / FINER_HALF + shunned_count) * PAGE;
  B can_move = program.moves && !upper_size && !is_prebuilding && !doubts && !census && !lacks_room_beside_heap(state.used_pages * PAGE / 2), may_move = can_move && !lacks_pages_for(most_moved);
  B shelves = (std::exchange(is_shelving_due, false) || (is_provoked && shelf.text && stress.seed % 2 && stress.below(2))) && can_move && has_shelf();
  is_move_overdue |= may_move && !is_launching && MonotonicTime::now() > move_paid_at && !are_ages_forgotten && is_compression_due();
  if (is_provoked || (is_move_overdue && may_move) || (old_bytes() > full_at && !(program.tours && leaves_to_tour(reason)))) reason |= FULLY;
  if (may_move && reason & FULLY && (is_move_overdue || is_move_due() || reason & TIGHTLY || STRESSING)) reason |= MOVING;
  if (std::exchange(is_move_overdue, false) && !reason && !shelves) return;
  if (shelves && is_provoked && stress.below(4)) reason = 0;
  // A rest gives back all that it can by itself.
  B trims = program.trims && (reason & (MOVING | TIGHTLY)) == MOVING && !(STRESSING && stress.seed && stress.below(8));
  if (trims) make_room_for_move();
  if (STRESSING) std::swap(stress.credit, stress.moving_credit);
  if (reason & MOVING) shelves |= unshelve_cells();
  if (!shelves || reason & (MOVING | TIGHTLY)) collect(reason);
  // As in "collect_from", which cannot tell whether cells can still move.
  while (UNLIKELY(page_sleep) && reason & MOVING && do_sleepers_hold_much()) collect(upper_size || lacks_pages_for(most_moved) ? reason & ~MOVING : reason);
  // That may have started an upper heap.
  if (shelves && !upper_size) shelve_strings();
  // It will take this program a while to grow back.
  if (trims && has_leisure && dirty_pages > allowance / PAGE) purge(dirty_pages - allowance / PAGE);
  if (STRESSING) std::swap(stress.credit, stress.moving_credit);
  if (is_provoked && !(reason & TIGHTLY)) provoke_sleep();
}
static void settle_all(void) { collect(FULLY | FOR_OWNERS | ON_REQUEST); }
static void collect_for_bulk(i64 bytes) {
  if (bytes > (16 << 20) + 4 * full_work && bytes > marked_bytes / 8) return collect(AMID_OBJECT | FULLY);
  // Up to three that follow at once are mostly made from the last, as bytes are from a text. A collection would only make that old.
  if (std::exchange(runs_after_bulk, runs_after_bulk + 32) < 96 && young_bulk + marked_bulk < (16 << 20) + headroom && until_collection > -headroom / 2)
    return (void)(extra_bulk = young_bulk);
  if (young_bulk + marked_bulk > bulk_budget() || until_collection < 0 || (old_bytes() > full_at && bytes > headroom / 4 && !grace))
    collect(AMID_OBJECT), runs_after_bulk = 0;
}
// Before a large allocation. Next to filling a very large one, a full collection costs little.
OUTLINE void collect_for(i64 bytes) {
  if (STRESSING) provoke();
  if (INSPECTS(THE_REST)) Fast::inspect_large_cell(true);
  if (may_be_unmapped(page_top * PAGE + bytes) && bytes >= 1 << 20 && lean.is_on) look_at_limits();
  large_since_shortage += bytes;
  UNLIKELY(lacks_pages_for(bytes)) && !extends_instead(bytes) ? wake_all_pages(), collect(AMID_OBJECT | FULLY) : pace_large_cell(bytes);
}
OUTLINE void pace_large_cell(i64 bytes) {
  if (UNLIKELY(fresh_bytes + bytes > FIRST_CHECK)) check_memory(bytes);
  if (UNLIKELY(is_pressed)) collect(AMID_OBJECT | FULLY);
  else if (is_bulky(bytes)) collect_for_bulk(bytes);
  else if (!HAS_PARTS && until_collection < bytes && 4 * until_collection < 4 * allowance - bytes && bytes > full_work / 2 && bytes > marked_bytes / 8) collect(AMID_OBJECT | FULLY);
  else if (until_collection < bytes && 2 * until_collection < allowance + bytes / 4) collect(AMID_OBJECT | (bytes > 2 * full_work && bytes > headroom / 2 ? FULLY : 0));
}
static void start_tracing(void) {
  Natives::Memory::runtime = &MEMORY_RUNTIME, state.sure_elements = MAX_SMALL / 8, start_budget();
  scratch_size = lean.is_on ? std::clamp(still_allowed().least() / 256, SEGMENT, SCRATCH_SIZE) : SCRATCH_SIZE;
  if (lean.is_on) scratch = map_room(scratch_size), place_marks(place_for_tables(), CARDED), start_growth();
  else scratch = map_room(SCRATCH_SIZE + size_of_marks(UPPER)), place_marks(scratch + SCRATCH_SIZE, UPPER);
  // The desk is before the cards.
  advise(CODE + program.code_size, STATE, MADV_NOHUGEPAGE);
  until_collection = allowance = headroom = program.prebuilt == PREBUILDS ? 0 : least_heap();
}
static void rest_tracing(void) { advise((u64)mark_stack, (u64)mark_stack + mark_stack_size, MADV_DONTNEED); }
// What the build has dropped must not get into the executable, so it only hands out cells that are wiped.
// That leaves what a copy in chunks has put behind a string, and the elements that an array no longer has.
static void wipe_spare_room(P p) {
  auto wipe = [](P from, P to) { if (from < to) memset(from, 0, to - from); };
  P end = p + size_of_cell(P_R(p));
  if (!has_objects(*PAGE_OF(p))) {
    if (TAG(p) == STRING_TAG && !(EXTRA(p) & VIEW) && ((Sequence*)p)->data() == P_R(p + 16)) wipe(p + 16 + ((u64)LEN(p) << IS_WIDE(p)), end);
  } else if (TAG(p) == ARRAY_TAG && (EXTRA(p) & OWNS_DATA || (DATA(p) > p && DATA(p) < end))) {
    wipe(DATA(p) + 8ul * LEN(p), DATA(p) + 8ul * (EXTRA(p) >> 2));
    if (EXTRA(p) & OWNS_DATA) wipe(DATA(p) - room_in_front(p), DATA(p));
  }
}
// After the last collection of the build. Only a complete one looks at these objects again.
static void end_tracing(void) {
  shapes_of_owned.length = 0;
  for (u32 at = IMAGE; at < (u64)NEW_SYMBOLS + symbol_bytes; at += CARD) if (was_written(at)) vector_push(&cards_of_build, at);
  std::ranges::fill(card_ages, 0);
  each_object(HEAP, [](P p, B is_live) { if (is_live) HEADER(p) |= IMMORTAL; });
  // The bytes of a buffer may lie among the strings, and spell the header of one.
  each_object(HEAP, [](P p, B is_live) { if (is_live && is_dynamic(p) && is_typed(p)) unmark(Marker::bytes_kept_by(p)); });
  for (u64 n = FIRST_PAGE; n < page_top && !FENCING; n++) {
    Page& page = state.pages[n];
    // A purge leaves those that share a page of the system with one in use.
    if (page_state[n] == DIRTY) memset(PAGE_START(n), 0, PAGE);
    if (page_state[n] != USED || has_storage(page)) continue;
    if (page.size) each_cell(n, [](P p, B is_live) { if (is_live) wipe_spare_room(p); });
    else if (page.head == n && page.is_string) wipe_spare_room(PAGE_START(n));
  }
  for (Page& page : std::span(state.pages + FIRST_PAGE, state.pages + page_top)) SWEPT(page) = page.carved;
  std::swap(permanent_cells[0], permanent_cells[1]), std::swap(unique_bodies[0], unique_bodies[1]);
}
