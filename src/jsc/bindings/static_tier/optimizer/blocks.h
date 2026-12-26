// clang-format off
// Members of Optimizer: the run through the blocks.

// In instructions: what is copied to take one way straight to where a later test sends it.
static constexpr int MAX_THREADED = 8;
// Each may become two, at every test of a long chain.
static constexpr int MAX_THREADED_WAYS = 12;
static constexpr int MAX_COMPARED_WAYS = 6;
// Where a function mostly computes, ways are compared up to this product with their cells.
static constexpr int MAX_COMPARED = 4000;
// See optimize.ts.
enum Heap { LAYOUTS = 1, CONTENTS, CARDS };

void visit(Block* b) {
  Ways ways = std::exchange(b->arrivals, {});
  if (b->loop) b->loop->head = b->loop->lane = b->loop->steady = nullptr;
  else if (ways.size() > 1 && ways.size() <= MAX_THREADED_WAYS) ways = ways.filter([&](Version* way) { return !thread(way, b); });
  if (ways.empty() && (!b->loop || b->loop->has_one_entry)) return;
  if (b->loop) return b->has_hunches && ways.some([](Version* way) { return !way->is_cold; }) ? enter_lane(b, ways) : copy(b, ways, true);
  if (to_steady) {
    b->arrivals = ways.filter([](Version* way) { return way->is_cold; });
    ways = ways.filter([](Version* way) { return !way->is_cold; });
    if (b->has_hunches)
      for (Version*& way : ways) way = try_hunches(b, way, b->arrivals);
    if (!ways.empty()) copy(b, ways, false);
    return;
  }
  if (!b->has_hunches && !(b->is_split && ways.size() > 1)) return copy(b, ways, false);
  Version* lane = b->within ? b->within->loop->lane : nullptr;
  bool has_lane = lane && ways.some([&](Version* way) { return way->lane == lane && !way->is_cold; });
  Ways likely, others;
  for (Version* way : ways) (!way->is_cold && (!has_lane || way->lane == lane) ? likely : others).push(way);
  if (b->has_hunches)
    for (Version*& way : likely) way = try_hunches(b, way, others);
  // Those that have just turned cold box the same numbers.
  auto is_fresh = [](Version* way) { return way->is_rare && !way->is_handler && !way->dominator->is_cold; };
  if (Ways fresh = others.filter(is_fresh); (lane || b->is_dense) && fresh.size() > 1 && fresh.size() < others.size())
    others = others.filter(std::not_fn(is_fresh)), others.push(join(b, fresh));
  if (!b->is_split)
    for (Version* way : std::exchange(likely, {})) others.push(way);
  for (Ways some : {others, likely})
    if (!some.empty()) copy(b, some, false);
}
Version* join(Block* b, Ways ways, bool is_head = false) {
  if (ways.size() == 1 && !is_head) begin(new Version(ways[0], ways));
  else merge(b, ways, is_head ? b->loop : nullptr);
  for (Version* way : ways) way->succs = {current};
  return current;
}
void copy(Block* b, Ways ways, bool is_head) {
  join(b, ways, is_head);
  if (b->read && !current->is_cold && reuse_read(b)) return go_to(b, b->read->end);
  evaluate(b), finish(b);
}
// At the start of a read, returns whether its result is there already. At the end, notes that for the next one.
bool reuse_read(Block* b) {
  List<Value*> operands;
  for (Cell* cell : b->read->operands) operands.push(value_in(cell));
  if (!operands.every(std::identity())) return false;
  Subject* result = values.result_of(b->read->name, operands[0], operands.size() > 1 ? operands[1] : nullptr);
  Known* known = find(result);
  bool is_fresh = known && b->read->places.every([&](int place) { return current->writes->is_unchanged(place, known->memory); });
  if (is_fresh && b->read->places.some([](int place) { return place == BYTES; })) oldest_bytes = std::min(oldest_bytes, known->memory);
  current->source = b, since = nullptr;
  if (b == b->read->start) {
    if (!is_fresh || !known->value || !split(known->block)) note(result)->memory = current->memory;
    else if (!comparer) return since = known->block, assign(b->read->result, known->value), true;
  } else if (is_fresh && !known->value) {
    Known* noted = note(result);
    noted->memory = known->memory, noted->value = read(b->read->result);
  } else if (is_fresh && comparer) recheck(LOAD, known->value, read(b->read->result));
  return false;
}
// Notes a write, and returns its time.
int change(Version* version, int place = 0) {
  Writes* writes = new Writes(*version->writes);
  return version->writes = writes, version->memory = writes->at(place) = ++clock;
}
// With the cells that have changed since its dominator, and are still needed.
Version* meeting_of(Block* b, Ways ways) {
  Version* dominator = ways[0];
  int visit = ++clock;
  List<Cell*> cells;
  auto leave = [&](Version*& v) {
    work += 1 + v->changed.size();
    for (Cell* cell : v->changed)
      if (cell->last_use >= b->order && std::exchange(cell->visit, visit) != visit) cells.push(cell);
    v->visit = visit, v = v->dominator;
  };
  for (Version* v : ways)
    while (v != dominator && v->visit != visit) leave(v->depth > dominator->depth ? v : dominator);
  Version* version = new Version(dominator, ways);
  return version->changed = cells, version;
}
// Narrows what is known of each cell to what holds on all ways. Returns the numbers of those that are converted on any.
List<int> compare(Ways ways, List<Cell*> cells, List<Known*> merged) {
  List<int> converted;
  int visit = ++clock;
  for (Version* way : ways) {
    enter(way);
    for (int n = 0; n < cells.size(); n++) {
      Known *known = find(cells[n]), &all = *merged[n];
      Value* value = known ? known->value : nullptr;
      double min = value ? value->min : known ? known->min : 0;
      auto [low, high] = value ? Bounds(*value) : known ? Bounds(*known) : Bounds();
      bool is_first = way == ways[0];
      all.value = is_first || all.value == value ? value : nullptr;
      all.min = is_first ? min : std::min(all.min, min);
      all.low = is_first ? low : std::min(all.low, low);
      all.high = is_first ? high : std::max(all.high, high);
      if (is_converted(value) && !cells[n]->is_counter && std::exchange(cells[n]->visit, visit) != visit) converted.push(n);
      // The earlier Set is then dead, and the likely way need not compute the value.
      if (value && value->floats() && (way->is_rare || is_converted(value)) && !way->is_handler) set(cells[n], value);
    }
  }
  return converted;
}
void merge(Block* b, Ways ways, Loop* loop) {
  bool knows_nothing = loop && !loop->has_one_entry;
  Version* version = knows_nothing ? new Version(versions[0], ways) : meeting_of(b, ways);
  const List<Cell*> cells = version->changed;
  List<Known*> merged;
  while (merged.size() < cells.size()) merged.push(new Known(version, nullptr, nullptr));
  bool compares = ways.size() <= MAX_COMPARED_WAYS || ((b->is_within_hunches() || b->is_dense) && i64(ways.size()) * cells.size() <= MAX_COMPARED);
  // With what each has on each way.
  List<std::pair<Cell*, List<Value*>>> converted;
  if (compares && !cells.empty())
    for (int n : compare(ways, cells, merged))
      if (!loop && !merged[n]->value) converted.push({cells[n], {}});
  for (Version* way : ways)
    for (auto& [cell, all] : converted) enter(way), all.push(value_in(cell));
  for (auto& [cell, all] : converted) all = numbers_on(ways, all);
  for (auto [cell, numbers] : converted)
    for (int n = 0; comparer && n < numbers.size(); n++) enter(ways[n]), recheck_bare(numbers[n], cell);
  begin(version);
  for (int n = 0; n < cells.size(); n++) merged[n]->earlier = std::exchange(cells[n]->known, merged[n]);
  for (auto [cell, numbers] : converted) {
    if (numbers.empty()) continue;
    Cell* bare = bare_cell(numbers[0]->kind);
    Bounds all = *numbers[0];
    for (int n = 0; n < ways.size(); n++) {
      ways[n]->steps.push(new Step(nullptr, bare, {numbers[n]}));
      all = {std::min(all.low, numbers[n]->low), std::max(all.high, numbers[n]->high)};
    }
    since = version;
    assign(cell, dressed(get_bare(bare, all), cell));
  }
  auto differs = [&](auto member) { return loop || ways.some([&](Version* way) { return way->*member != version->*member; }); };
  if (differs(&Version::lane)) version->lane = nullptr;
  if (differs(&Version::memory)) version->memory = ++clock;
  if (differs(&Version::layouts)) version->layouts = ++clock;
  version->is_cold = !knows_nothing && ways.every([](Version* way) { return way->is_cold; });
  for (Version* way : ways) version->writes = latest(version->writes, way->writes);
  if (!loop) return;
  change(version);
  loop->head = version;
  for (Cell* cell : loop->cells) note(cell), version->changed.push(cell);
}
// Takes one way through a few pure blocks, if it brings the outcome of their test along.
bool thread(Version* way, Block* first) {
  Block* last = first;
  for (double size = 0;; last = last->succs[0]) {
    if (!last->is_pure || last->loop || way->is_handler || (size += last->size + 0.5) > MAX_THREADED) return false;
    if (last->succs.size() != 1) break;
  }
  // A way into the middle of a loop may be ahead of its head.
  if (last->succs.empty() || last->succs.some([&](Block* to) { return first->order < to->order && to->order <= last->order; })) return false;
  int count = versions.size();
  enter(way);
  for (Block* b = first; extend(current), evaluate(b), b != last;) b = b->succs[0];
  Value* condition = condition_of(last);
  if (side_of(condition) >= 0 || is_brought_along(condition)) return finish(last), true;
  versions.shrink(count);
  return false;
}
Value* condition_of(Block* b) { return since = nullptr, operand(b->lines.last(), 0); }
// Whether it is a comparison that an earlier block has made, and would have to keep in a register.
bool is_brought_along(Value* condition) {
  while (condition->op == Equal && condition->a->max == 1) condition = condition->a;
  return condition->max == 1 && condition->a && condition->line != current->source->order;
}
void evaluate(Block* b) {
  current->source = b;
  for (int n = 0; n < b->lines.size() - 1; n++) {
    since = nullptr;
    if (Value* value = compute(b->lines[n])) define(b->lines[n], value);
  }
}
void define(Line* line, Value* value) {
  line->value = value, line->kind = value->kind, line->since = since;
  if (line->last_use >= 0) assign(line, value);
}
Value* load(Line* line) {
  Value *base = operand(line, 0), *place = values.place(line->spelled, line->kind, base, line->tail, line->number);
  Known* known = find(place);
  int memory = line->number == LAYOUTS ? current->layouts : current->memory;
  bool is_fresh = known && (known->memory == memory || (line->place && line->number != LAYOUTS && current->writes->is_unchanged(line->place, known->memory)));
  if (is_fresh && line->place == BYTES) oldest_bytes = std::min(oldest_bytes, known->memory);
  // What is known of one that is too far off could not be used, and neither could what is found out from here on.
  if (is_fresh && split(known->block, true)) {
    if (comparer) {
      // The back end goes by the heaps too, and would take this out for the same reason.
      Line* again = new Line(*line);
      again->number = 0;
      recheck(LOAD, known->value, step(again, nullptr, {base}, new Value(Load, line->kind)));
    }
    return rely_on(known->block), known->value;
  }
  Value* value = new Value(Load, line->kind);
  if (line->spelled > Load && line->spelled <= LoadData) value->bound({0, value->max = BOX - 1});
  else if (line->spelled != Load) {
    double count = line->spelled < Load16Z ? 1 << 8 : 1 << 16, low = line->spelled == Load8S || line->spelled == Load16S ? -count / 2 : 0;
    value->bound({low, low + count - 1});
  }
  known = note(place), known->memory = memory, since = nullptr;
  return step(line, nullptr, {base}, known->value = value);
}
void note_write(const Line* line) {
  bool stores = line->op == Store;
  if (stores ? line->number != CARDS : line->place != FIXED) {
    if (stores ? line->number == CONTENTS : setup.keeps_layouts(line->number)) change(current, line->place);
    else current->layouts = change(current);
  }
  if (!stores || line->spelled > StoreCell) return;
  Value *value = operand(line, 0), *base = operand(line, 1);
  Known* stored = note(values.place(line->spelled == Store ? Load : LoadCell, value->kind, base, line->tail, 0));
  stored->value = value, stored->memory = current->memory;
}
Value* compute(Line* line) {
  Op op = line->op;
  if (op == Get) return read(line->cell);
  if (op == Set) return assign(line->cell, operand(line, 0)), nullptr;
  if (op == Load) return load(line);
  if (op == Store || op == Invoke) note_write(line);
  // Those are no pure expressions.
  if (op < Equal) {
    List<Value*> operands;
    for (int n = 0; n < line->args.size(); n++) operands.push(operand(line, n));
    since = nullptr;
    return step(line, nullptr, operands, new Value(op, op == Select ? operands[1]->kind : line->kind));
  }
  int spared = values.spared;
  Value *a = operand(line, 0), *b = line->args.size() > 1 ? operand(line, 1) : nullptr;
  Value *first = op == BitwiseCast ? a : simplest(a), *value = values.make(op, first, b ? simplest(b) : b);
  if (comparer && (value->op != op || value->a != a || value->b != b)) recheck(REWRITE, value, new Value(op, value->kind, a, b));
  if (spared != values.spared) split(since);
  // Until it is written out, its line is the block that has last made it.
  if (value->a == a || spared != values.spared) value->line = line->block->order;
  Value* computed = value->integer ?: value->op == IToD && op != IToD ? value->a : value;
  if (computed->a && !computed->floats()) step(nullptr, nullptr, {}, computed);
  return value;
}
void go_to(Block* from, Block* to) {
  Block* head = from->within;
  if (from->is_within_hunches() && (to == head || to->within != head)) leaving.push({current, head, to});
  if (to->order <= from->order) current->succs = {to->loop->head};
  else if (!is_survey || !current->is_cold) to->arrivals.push(current);
}
Version* edge(Version* from, int side) {
  Block *b = from->source, *to = b->succs[side];
  Version* edge = begin(new Version(from));
  edge->is_rare = b->rare == side;
  edge->is_cold |= edge->is_rare && to->weight <= 0 && !to->is_detour;
  edge->weight = edge->is_cold ? std::min(to->weight, 0) : to->weight;
  from->succs.push(edge);
  return go_to(b, to), edge;
}
void finish(Block* b) {
  Line* line = b->lines.last();
  Version* version = current;
  if (line->op == Jump) return go_to(b, b->succs[0]);
  if (line->op != Branch) {
    Value* result = compute(line);
    version->end = version->steps.pop();
    for (int side = 0; side < b->succs.size(); side++) {
      edge(version, side)->is_handler = line->op == Invoke && side;
      if (line->op == Invoke && !side) define(line, result);
    }
    return;
  }
  if (b->is_extra && version->is_cold) return go_to(b, b->succs[1]);
  Value* condition = condition_of(b);
  if (is_brought_along(condition)) split(since);
  int taken = side_of(condition);
  if (taken >= 0 && comparer && condition->op != Const)
    recheck(RANGE, values.constant('w', taken), new Value(Equal, 'w', condition, values.constant(condition->kind, 0)));
  if (taken >= 0 && split(since)) return go_to(b, b->succs[taken]);
  version->end = new Step(line, nullptr, {condition});
  bool comes_back = b->rare >= 0 && b->succs[b->rare]->weight <= 0 && !b->succs[b->rare]->succs.empty();
  for (int side : {0, 1})
    if (Version* way = edge(version, side); !is_survey || !way->is_cold) assume(condition, !side, comes_back ? way : nullptr);
  if (version->passing_side() >= 0) find_implied(version);
}
static Value* root_of(Value* v) { return v->a ? root_of(v->a) : v; }
static bool has_box(Value* v) { return v && v->floats() && (v->min > 0 || has_box(v->b) || has_box(v->a)); }
// What passes for an object is not null, so that need only be asked of what does not.
void find_implied(Version* second) {
  Version* edge = second;
  for (;; edge = edge->dominator) {
    if (edge->preds.size() != 1 || (edge->source && edge->source->loop) || !edge->steps.every(Step::is_set)) return;
    if (edge->dominator->end) break;
  }
  Version* first = edge->dominator;
  if (first->passing_side() < 0 || root_of(first->end->args[0]) != root_of(second->end->args[0])) return;
  // The result of arithmetic on what is no number is that value again, so its box only has its range behind the check.
  if (has_box(second->end->args[0])) return;
  // Without what an earlier check has shown, since that may come to be asked later too.
  enter(new Version(versions[0]));
  assume(second->end->args[0], !second->passing_side());
  if (side_of(first->end->args[0]) != first->passing_side()) return;
  enter(second);
  if (is_survey) split(edge);
  else implied.push({first, second});
}
void hoist(Version* first, Version* second) {
  Version *recheck = new Version(first), *rejoin = new Version(first);
  int before = first->passing_side(), after = second->passing_side();
  for (Version* v = second; v != first; v = v->dominator) {
    for (Step* step : v->steps | std::views::reverse) rejoin->steps.push(step);
    v->is_bypassed = true;
  }
  std::ranges::reverse(rejoin->steps);
  rejoin->succs = {second->succs[1 - after]};
  recheck->is_cold = recheck->is_rare = true, recheck->weight = rejoin->succs[0]->weight;
  recheck->end = std::exchange(first->end, std::exchange(second->end, nullptr));
  recheck->succs = std::exchange(first->succs, {recheck, recheck});
  first->succs[after] = std::exchange(recheck->succs[before], rejoin);
  second->succs = {second->succs[after]};
  versions.push(recheck), versions.push(rejoin);
}
