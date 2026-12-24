// clang-format off
// Members of Optimizer: what is known in the current version.

static constexpr int MAX_SEARCH = 16;

Version* enter(Version* version) {
  path.reach(version->depth);
  for (Version* v = version; v->depth > current->depth || path[v->depth] != v; v = v->dominator) path[v->depth] = v;
  return current = version;
}
Version* begin(Version* version) { return versions.push(version), enter(version); }
bool dominates(const Version* v) const { return v->depth <= current->depth && path[v->depth] == v; }
Known* find(Subject* subject) {
  Known* known = subject->known;
  int steps = 0;
  for (int branch = current->branch(); known && !dominates(known->block); steps++) {
    bool is_elsewhere = known->first_branch && (branch < known->first_branch || branch > known->last_branch);
    known = is_elsewhere || known->oldest > current->number ? known->further : known->earlier;
  }
  work += steps;
  if (known) known = known->original;
  // The blocks below this one, which are all yet to come, need not go that far again.
  if (steps > MAX_SEARCH && current == versions.last()) note(subject)->original = known;
  return known;
}
Value* value_in(Cell* cell) {
  Known* known = find(cell);
  return known ? known->value : nullptr;
}
static Known* add_known(Subject* subject, Known* known) {
  Known *first = subject->known, *second = first ? first->further : nullptr;
  known->earlier = known->further = first, known->span = 1, known->oldest = known->block->number;
  known->first_branch = known->last_branch = known->block->branch();
  if (second && first->span == second->span) {
    known->further = second->further, known->span += 2 * first->span;
    known->oldest = std::min({known->oldest, first->oldest, second->oldest});
    known->first_branch = std::min({known->first_branch, first->first_branch, second->first_branch});
    known->last_branch = std::max({known->last_branch, first->last_branch, second->last_branch});
  }
  return subject->known = known;
}
Known* note(Subject* subject, Version* from = nullptr) { return add_known(subject, new Known(current, from)); }
void rely_on(Version* from) {
  if (!since || (from && from->depth < since->depth)) since = from;
}
Range noted_range(Value* v) {
  Range* known = find(v);
  return *(known ?: v);
}
Range range_of(Value* v, int depth = 0) {
  Range own = *v;
  if (Known* known = find(v)) own = *known, rely_on(known->since);
  if (!v->a || v->a->kind == 'd' || depth > 4 || own.min == own.max) return own;
  Range x = range_of(v->a, depth + 1);
  auto found = forward(*v, x, v->b ? range_of(v->b, depth + 1) : x);
  return found ? Range{std::max(own.min, found->min), std::min(own.max, found->max)} : own;
}
void assume(Value* condition, bool holds, Version* from = nullptr) {
  optional<Range> range = holds ? Range{1, ENDLESS} : NO;
  for (Value* v = condition; range && v->op != Const; v = v->a) {
    Range before = noted_range(v);
    Known* known = note(v, from);
    known->min = std::max(before.min, range->min), known->max = std::min(before.max, range->max);
    if (!v->a || v->a->kind == 'd') break;
    range = backward(*v, *known, noted_range(v->a), *(v->b ?: v));
  }
}
// The successor that a branch takes, or -1.
int side_of(Value* condition) {
  auto [min, max] = range_of(condition);
  return min ? 0 : max ? -1 : 1;
}
Value* step(const Line* line, Cell* cell, List<Value*> args, Value* result = nullptr) { return current->steps.push(new Step(line, cell, args, result)), result; }
void set(Cell* cell, Value* v) { step(nullptr, cell, {v}); }

// As in "doubt_same" of doubts.h.
enum Recheck { LOAD, REWRITE, RANGE };
void recheck(Recheck what, Value* a, Value* b) {
  auto bits_of = [](Value* v) {
    if (v->kind == 'f') v = new Value(FloatToDouble, 'd', v);
    return v->kind == 'i' ? v : new Value(v->kind == 'w' ? ZExt32 : BitwiseCast, 'i', v);
  };
  step(comparer, nullptr, {bits_of(a), bits_of(b), values.constant('i', what)});
}
Value* recheck_bounds(Value* v) {
  if (!comparer || v->kind != 'i' || std::isinf(v->high - v->low)) return v;
  recheck(RANGE, values.constant('i', 1), new Value(GreaterEqual, 'w', v, values.constant('i', v->low)));
  recheck(RANGE, values.constant('i', 1), new Value(LessEqual, 'w', v, values.constant('i', v->high)));
  return v;
}
void recheck_bare(Value* bare, Cell* cell) {
  if (comparer) recheck(REWRITE, dressed(bare, cell), read(cell));
}

Value* read(Cell* cell) {
  Known* known = find(cell);
  if (known && known->value) return rely_on(known->since), known->value;
  Value* value = note(cell)->value = new Value(Get, cell->kind);
  if (known) value->min = known->min;
  if (known && !std::isinf(known->high - known->low)) value->low = known->low, value->high = known->high;
  else if (cell->is_int) value->low = -WORD / 2, value->high = WORD - 1;
  if (!is_survey && cell->variable < 0) cell->variable = next_variable++;
  return recheck_bounds(step(nullptr, cell, {}, value));
}
void assign(Cell* cell, Value* value) {
  bool is_telling = cell->sets > 1 && (value->op == Const || value->floats());
  note(cell, since ?: is_telling ? current : nullptr)->value = value;
  current->changed.push(cell);
  set(cell, value);
}
Value* operand(const Line* of, int n) {
  Line* line = of->args[n];
  if (line->op != Const && line->block != of->block) return read(line);
  return rely_on(line->since), line->value;
}
// Keeps the cold ways out of the blocks from there to here, unless they are too long.
bool split(Version* from, bool only_asks = false) {
  // Where a function mostly computes, a copy spares far more than the one check.
  constexpr double DENSE_DISCOUNT = 8;
  if (!is_survey || !from || from == current) return true;
  // They are out of a lane anyway.
  if (Version* lane = from->lane; lane && lane == current->lane && lane->source->loop->steady && current->source && current->source->within == lane->source) return true;
  between.shrink(0), between.push(current);
  int visit = from->visit = ++clock;
  double size = 0;
  for (int n = 0; n < between.size(); n++) {
    Block* source = between[n]->source;
    size += !source || source->is_split ? 0.1 : source->is_dense ? source->size / DENSE_DISCOUNT : source->size;
    if (size > budget || (source && source->loop)) return false;
    for (Version* v : between[n]->preds)
      if (std::exchange(v->visit, visit) != visit) between.push(v);
  }
  for (Version* v : between)
    if (!only_asks && v->source) v->source->is_split = true;
  return true;
}
