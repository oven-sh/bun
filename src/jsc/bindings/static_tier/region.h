// clang-format off
// Where the objects are that src/parts/plans.ts has found an owner for, unless they are in a frame. See "Ownership" in DESIGN.md.
//
// They are ordinary young cells, in a few piles by size. The tops of all piles are the one word "state.region", which an owner notes
// and puts back. That is all of a drop: the next objects take the same cells.
// The piles are no roots, and forgetting a cell is always right, since the collector then has it like any other.
//
// The invariant: a cell of a pile that is in use lies below the top, and below each top that was noted after it was taken.

enum Pile { SMALL_OBJECTS, MEDIUM_OBJECTS, LARGE_OBJECTS, VIEWS, SHORT_TEXTS, MEDIUM_TEXTS, LONG_TEXTS, PILES };
// The collector takes a string in a cell of any other size to hold no reference.
constexpr u64 VIEW_SIZE = 20;
// With 0, a cell has up to four times the size that is needed.
constexpr u64 PILE_SIZES[PILES] = { 64, 128, 0, VIEW_SIZE, 96, 320, 0 };
// Where each top is in the word.
constexpr u8 PILE_SHIFTS[PILES + 1] = { 0, 11, 21, 27, 38, 49, 57, 64 };
constexpr u64 limit_of(u32 pile) { return (1 << (PILE_SHIFTS[pile + 1] - PILE_SHIFTS[pile])) - 1; }
// A cell that is only used once costs more in a pile than outside. So a program that keeps losing them has to do without.
constexpr u32 MAX_REFILLS = 3 * limit_of(SMALL_OBJECTS);
// In the header of a string. Without it, a pile does not use the cell again.
constexpr i32 IS_PILED = 1 << 16;
PROCESS_VARIABLES
// The cells of a pile lie from its floor up to its ceiling. There is none at its limit.
static R piles[PILES][limit_of(SMALL_OBJECTS) + 1];
static u16 pile_floors[PILES], pile_ceilings[PILES];
// Tops below which there is no cell.
static u64 bare_region;
// The cells that the piles have got since the last collection, and before how many collections in a row that was the limit.
static u32 refills, shortages;
// See dangling.h.
constexpr u32 LENT_FRAMES = 256, LENT_SIZE = 512;
static struct {
  P frames;
  u8* named;
  char* log;
  u64 heap, drops, searches;
  f64 time;
  u32 kind, lent, turn;
  struct { u32 slot, size; R cell; } loans[CHECKING ? LENT_FRAMES / 2 : 1];
  B is_taken[CHECKING ? LENT_FRAMES : 1];
} dangling;
LARGE_TABLE(u16, dangling_visits, 1 << 18);
#define FINDS_DANGLING (CHECKING && dangling.frames)
static B keep_piles(void);
static V drop_piles_for_good(u64 tops), end_loan_of(R cell);
static void mark_dropped(P cell, u64 size), search_dangling(void);
KEPT_VARIABLES
static R kept_piles[CHECKING ? 2048 : 1];

INLINE P part_alloc(u64 size);
// Taking storage never collects, and a loop whose objects are all owned may take nothing else. So making one that may grow has to.
static V part_catch_up(void) { return UNLIKELY(state.is_overdue) ? (collect(0), state.is_overdue = 0) : 0; }
INLINE u64 top_of(u32 pile, u64 tops = state.region) { return tops >> PILE_SHIFTS[pile] & limit_of(pile); }
INLINE void raise_top(Pile pile) { state.region += 1ul << PILE_SHIFTS[pile]; }
INLINE B is_shut(Pile pile) { return refills == MAX_REFILLS || top_of(pile) == limit_of(pile); }
template<Pile pile> INLINE P take_owned(u64 size);
template<Pile pile> [[clang::preserve_most]] OUTLINE P add_to_pile(u64 size) {
  auto allocate = [](u64 size) { return pile < VIEWS ? part_alloc(size) : pile == VIEWS ? new_cell(size, false) : alloc_text(size); };
  auto is_too_large = [&](u64 n) { return piles[pile][n] && size_of_cell(piles[pile][n]) > 4 * size; };
  // Otherwise two sizes would take turns at replacing one cell.
  if (!PILE_SIZES[pile] && is_too_large(top_of(pile)) && !is_too_large(top_of(pile) + 1)) return raise_top(pile), take_owned<pile>(size);
  if (pile < VIEWS) part_catch_up();
  // The build tells objects apart by their addresses.
  if (is_shut(pile) || is_prebuilding) return allocate(size);
  refills++;
  P cell = allocate(PILE_SIZES[pile] ?: size);
  u16 top = top_of(pile);
  piles[pile][top] = P_R(cell), bare_region = 0;
  pile_floors[pile] = std::min(pile_floors[pile], top);
  // Filling the piles after one collection must not bring about the next.
  if (top >= pile_ceilings[pile]) pile_ceilings[pile] = top + 1, until_collection += PILE_SIZES[pile];
  return raise_top(pile), cell;
}
template<Pile pile> INLINE P take_owned(u64 size) {
  Address cell = loaded(piles[pile][top_of(pile)]);
  if (UNLIKELY(!cell || (pile >= VIEWS && !(HEADER(R_P(cell)) & IS_PILED)) || (!PILE_SIZES[pile] && size_of_cell(cell) - size > 3 * size))) {
    u32 bin = bin_of(size) + (pile < VIEWS) * BINS;
    return is_shut(pile) && size <= MAX_SMALL && has_cell(bin) ? take_from_run(bin) : add_to_pile<pile>(size);
  }
  return raise_top(pile), R_P(cell);
}
// From one of three piles.
template<Pile first> INLINE P owned_cell(u64 size) {
  return size <= PILE_SIZES[first] ? take_owned<first>(size) : size <= PILE_SIZES[first + 1] ? take_owned<Pile(first + 1)>(size) : take_owned<Pile(first + 2)>(size);
}

[[clang::preserve_most]] OUTLINE void release_piles(void) {
  for (u32 pile = 0; pile < PILES; pile++)
#pragma nounroll
    for (u16& floor = pile_floors[pile]; floor < top_of(pile); floor++) ((volatile u32*)piles[pile])[floor] = 0;
  bare_region = state.region;
}
// Leaves all that is in use to the collector. This comes before any code that no proof has looked at.
INLINE void release_region(void) {
  if (state.region != bare_region) release_piles();
}
OUTLINE void forget_piles(void) {
  if (FINDS_DANGLING && keep_piles()) return;
  for (u32 pile = 0; pile < PILES; pile++) std::fill_n(piles[pile], std::exchange(pile_ceilings[pile], 0), 0);
  state.region = bare_region = 0;
}
// For a collection, which may free any of the cells, or make it old.
static void empty_region(void) {
  if (!HAS_PARTS) return;
  forget_piles(), state.is_overdue = false;
  shortages = refills == MAX_REFILLS ? shortages + 1 : 0;
  if (shortages < 3 || shortages % 16 == 0) refills = 0;
}
// For a collection that has to wait.
INLINE void postpone_collection(void) {
  if (HAS_PARTS && !state.is_overdue) forget_piles(), state.is_overdue = true;
}
