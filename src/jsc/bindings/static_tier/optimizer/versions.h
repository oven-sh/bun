// clang-format off
// The function as it becomes, and what is known on its ways.

// It holds wherever its block dominates, until a later one replaces it. The bounds are those of a cell without a value.
struct Known : InArena, Range, Bounds {
  Version* block;
  Known* earlier;
  // Where cold ways have to stay apart from, for this to be known.
  Version* since;
  Value* value = nullptr;
  // What a search that gets here finds.
  Known* original = this;
  // The state of memory that a load has seen.
  int memory = 0;

  Known(Version* block, Known* earlier, Version* since) : block(block), earlier(earlier), since(since) {}
};
// Has an effect, or has to stay in its place. With a cell, it sets that to its operand or else reads it.
struct Step : InArena {
  const Line* line;
  Cell* cell;
  List<Value*> args;
  Value* result;
  bool is_needed = false;

  Step(const Line* line, Cell* cell, List<Value*> args, Value* result = nullptr) : line(line), cell(cell), args(args), result(result) {}
  static bool is_set(const Step* step) { return step->cell && !step->result; }
  static bool is_written(const Step* step) { return !step->cell || step->cell->variable >= 0; }
};
// By place, the time of the latest write on any way to a point. The first is that of a write without a place. Versions share them.
struct Writes : InArena, std::array<int, PLACES> {
  bool is_unchanged(int place, int since) const { return at(0) <= since && at(place) <= since; }
};
constexpr Writes NO_WRITES{};
inline const Writes* latest(const Writes* a, const Writes* b) {
  if (std::ranges::equal(*a, *b, std::greater_equal())) return a;
  Writes* both = new Writes;
  return std::ranges::transform(*a, *b, both->begin(), std::ranges::max), both;
}
using Ways = List<Version*>;
// A copy of a block, or an edge.
struct Version : InArena {
  Version* dominator;
  int depth;
  // They change with each write, and with each that may be to LAYOUTS.
  int memory = 0, layouts = 0;
  const Writes* writes = &NO_WRITES;
  // Of a lane, the time at which it begins, and the writes that it then takes to have happened.
  struct {
    int time;
    const Writes* writes;
  } start{};
  bool is_cold = false, is_rare = false, is_handler = false;
  // Since a check has moved up, it no longer dominates the way on which that fails.
  bool is_bypassed = false;
  int weight = -1, label = -1, visit = 0;
  Block* source = nullptr;
  // The second head of a loop, if each way comes from there and has passed no other head.
  Version* lane = nullptr;
  List<Step*> steps;
  // Without one it jumps.
  Step* end = nullptr;
  // The first are those that it was made from, and the last are all that lead to it in the end.
  Ways preds, succs, all_preds;
  List<Cell*> changed;
  // Its last Set of the cell at hand.
  Step* last_set = nullptr;

  Version(Version* dominator, Ways preds) : dominator(dominator), depth(dominator ? dominator->depth + 1 : 0), preds(preds) {
    if (!preds.empty()) memory = preds[0]->memory, layouts = preds[0]->layouts, writes = preds[0]->writes, is_cold = preds[0]->is_cold, lane = preds[0]->lane;
  }
  explicit Version(Version* from) : Version(from, {from}) {}
  // Whether it has only written what that lane does not count on.
  bool fits(const Version* to) const {
    for (int place = 0; place < PLACES; place++)
      if (writes->at(place) > to->start.time && to->start.writes->at(place) != to->start.time) return false;
    return true;
  }
  // The successor that a check goes on to, if the other one is cold.
  int passing_side() const { return end && end->line->op == Branch && succs[0]->is_cold != succs[1]->is_cold ? succs[0]->is_cold : -1; }
};

// Whether it takes a conversion to put it into its variable.
inline bool is_converted(const Value* v) { return v && (v->is_box() || v->op == IToD || v->integer); }
