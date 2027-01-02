// clang-format off
// Members of Optimizer: hunches about numbers.
//
// A loop with hunches gets a second head behind their tests, where its lane begins. The ways that stay in the lane keep their numbers
// without boxes. All others finish the round in the copy for cold ways, and come back to the tests.
//
// A small loop may have a steady lane too. That is another copy, for the rounds behind one that has called nothing. It still knows what
// that round has loaded and checked, apart from what the loop stores to.

// What a lane keeps is less in magnitude. That leaves room for any index, and a step from there.
static double limit_in_lane(int bits) { return std::ldexp(1, bits - 1) + (bits == 32 ? WORD : 0); }

// Goes on where the condition holds.
void need(Value* condition, Ways& failures) {
  if (!side_of(condition)) return;
  Version *passing = new Version(current), *failing = new Version(current);
  current->succs = {passing, failing};
  current->end = new Step(new Line(Branch), nullptr, {condition});
  failing->is_cold = failing->is_rare = true, failing->weight = std::min(blocks[0]->weight, 0);
  if (!is_survey) failures.push(failing), versions.push(failing);
  assume(condition, true, begin(passing));
}
void extend(Version* way) { way->succs = {begin(new Version(way))}; }
Value* number_in(Cell* cell) { return cell->is_counter ? values.make(IToD, read(cell)) : read(cell); }
Value* double_in(Value* v) { return simplest(v->kind == 'd' ? v : values.unbox(v)); }
Value* simplest(Value* v) {
  Known* known = v->alias ? find(v->alias) : nullptr;
  return known ? (rely_on(known->block), known->value) : v;
}
Cell* bare_cell(char kind) {
  Cell* cell = new Cell;
  cell->kind = kind, cell->variable = is_survey ? -1 : next_variable++;
  return cell;
}
Value* get_bare(Cell* bare, Bounds bounds) {
  Value* value = new Value(Get, bare->kind);
  value->low = bounds.low, value->high = bounds.high;
  return recheck_bounds(step(nullptr, bare, {}, value));
}
// The same, but it is not computed again wherever it is used.
Value* pinned(Value* v) {
  if (!v->floats() || v->kind == 'd') return v;
  Cell* bare = bare_cell(v->kind);
  return set(bare, v), get_bare(bare, *v);
}
// The integer or the double, as that cell has it.
Value* dressed(Value* bare, const Cell* cell) {
  if (cell->is_counter) return bare;
  Value* number = bare->kind == 'd' ? bare : values.make(IToD, bare);
  return cell->kind == 'd' ? number : values.box(number);
}
// The integer, if the double is a product of two. They are the same where that is small enough, which the caller has to test.
Value* product_in(Value* number, Ways& failures) {
  if (number->op != Mul || !values.integer_in(number->a) || !values.integer_in(number->b)) return nullptr;
  Value *x = stripped(number->a, 32, failures), *y = stripped(number->b, 32, failures);
  Value *product = values.make(Mul, x, y), *zero = values.constant('i', 0);
  if (x->low > 0 || y->low > 0 || (x->low >= 0 && y->low >= 0)) return product;
  // Zero times a negative number is -0.
  Value* has_no_sign = values.make(ZExt32, values.make(GreaterEqual, values.make(BitOr, x, y), zero));
  return need(values.make(NotEqual, values.make(BitOr, product, has_no_sign), zero), failures), product;
}
// Tests a hunch. Behind that, the result has the very bits of the value if it is dressed again.
Value* stripped(Value* v, int bits, Ways& failures) {
  Value* number = double_in(v);
  if (bits == ANY_NUMBER) {
    if (v->kind == 'i') need(values.make(NotEqual, values.make(ZShr, v, values.constant('w', ADDRESS_BITS)), values.constant('i', 0)), failures);
    return number;
  }
  Value *n = values.integer_in(number) ?: product_in(number, failures), *shift = values.constant('w', 64 - bits);
  if (double limit = std::ldexp(1, bits - 1); n && n->low >= -limit && n->high < limit) return n;
  Value* whole = n ?: values.make(DToI, number);
  Value* cut = pinned(bits == 32 ? values.make(SExt32, values.make(Trunc, whole)) : values.make(SShr, values.make(Shl, whole, shift), shift));
  Value* fits = n ? values.make(Equal, cut, n) : values.make(Equal, values.make(BitwiseCast, values.make(IToD, cut)), values.make(BitwiseCast, number));
  if (setup.planted != UNTESTED_HUNCH) need(fits, failures);
  if (number->op != IToD && number->op != Const) note(number->alias = number->alias ?: new Subject)->value = values.make(IToD, cut);
  return cut;
}
// Returns the way on which the hunches of a block that is no head hold.
Version* try_hunches(Block* b, Version* way, Ways& failures) {
  extend(way);
  for (Hunch* hunch : b->hunches) {
    since = nullptr;
    Value *v = read(hunch->cell), *number = double_in(v), *n = number->integer ?: values.integer_in(number);
    bool is_known = n && n->high < ENDLESS;
    if (v->op == Const || (is_known && (is_converted(v) || number->integer))) continue;
    Value* bare = is_known ? n : stripped(v, hunch->bits, failures);
    recheck_bare(bare, hunch->cell);
    since = since ?: current;
    assign(hunch->cell, dressed(bare, hunch->cell));
    split(since);
    b->is_split = true;
  }
  return current;
}
void enter_lane(Block* b, Ways ways) {
  Ways failures;
  join(b, ways, true)->source = b;
  Value *first = values.constant('i', 1 << 28), *count = values.constant('i', BOX - (1 << 28));
  for (Hunch* hunch : b->hunches)
    if (hunch->bits == REFERENCE) need(values.make(Below, values.make(Sub, read(hunch->cell), first), count), failures);
  auto hunches = b->hunches.filter([](Hunch* hunch) { return hunch->bits != REFERENCE; });
  List<Value*> numbers;
  for (Hunch* hunch : hunches) numbers.push(stripped(number_in(hunch->cell), hunch->bits, failures));
  for (int n = 0; n < hunches.size(); n++) {
    Hunch& hunch = *hunches[n];
    recheck_bare(numbers[n], hunch.cell);
    if (hunch.is_set_in_loop) set(hunch.bare = bare_cell(numbers[n]->kind), numbers[n]);
    else note(hunch.cell)->value = dressed(numbers[n], hunch.cell);
  }
  extend(current);
  Version* lane = b->loop->lane = current->lane = current;
  int first_version = versions.size() - 1;
  lane->layouts = change(lane);
  begin_round(b);
  if (b->loop->body) enter_steady_lane(b, first_version);
  if (!failures.empty()) copy(b, failures, false);
}
// Makes the rest of a lane, and returns the ways to the steady one. The cold ways wait, so that they need only one copy for both lanes.
Ways finish_round(Loop* loop) {
  to_steady = Ways();
  leave_all();
  for (Block* b : *loop->body) visit(b), leave_all();
  return *std::exchange(to_steady, std::nullopt);
}
// How many loads and tests the versions from that one on have, without those on rare ways.
int cost_from(int first) {
  int cost = 0, rare = ++clock;
  for (Version* v : versions | std::views::drop(first))
    if (v->is_rare || v->preds.every([&](Version* from) { return from->visit == rare; })) v->visit = rare;
    else cost += !!v->end + std::ranges::count_if(v->steps, [](Step* step) { return step->line && step->line->op == Load; });
  return cost;
}
void enter_steady_lane(Block* b, int first) {
  // It may have this share of the loads and tests of the first one.
  constexpr double STEADY_SHARE = 0.85;
  Loop* loop = b->loop;
  Ways ways = finish_round(loop);
  if (ways.empty()) return loop->body.reset();
  int cost = is_survey ? cost_from(first) : 0;
  extend(join(b, ways));
  int second = versions.size() - 1;
  int began = oldest_bytes = (loop->steady = current)->memory = ++clock;
  Writes* writes = new Writes(*current->writes);
  std::ranges::replace_if(*writes, [&](int time) { return time > loop->lane->start.time; }, current->memory);
  current->writes = writes;
  begin_round(b);
  if (!is_survey) return;
  finish_round(loop);
  // A loop that reads the same bytes in each round may be waiting for another thread.
  if (oldest_bytes < began || cost_from(second) > STEADY_SHARE * cost) loop->body.reset();
}
void begin_round(Block* b) {
  Version* lane = current;
  lane->start = {lane->memory, lane->writes};
  for (Cell* cell : b->loop->cells) note(cell), lane->changed.push(cell);
  since = nullptr;
  for (Hunch* hunch : b->hunches) {
    double limit = hunch->bits ? limit_in_lane(hunch->bits) : ENDLESS;
    if (hunch->bare) assign(hunch->cell, dressed(get_bare(hunch->bare, {-limit, limit - 1}), hunch->cell));
  }
  evaluate(b), finish(b);
}
// For a way that has stayed in its lane.
void go_round(Version* way, Loop* loop) {
  if (to_steady && way->writes->at(0) == loop->lane->start.time) to_steady->push(way);
  else way->succs = {loop->steady && way->fits(loop->steady) ? loop->steady : loop->lane};
}
void leave_all() {
  while (!leaving.empty()) {
    auto [way, head, to] = leaving.pop();
    leave(way, head, to);
  }
}
void leave(Version* way, Block* head, Block* to) {
  Loop* loop = head->loop;
  if (way->is_handler || !loop->lane) return;
  bool stays_in_lane = to == head && way->lane == loop->lane && !way->is_cold;
  if (is_survey) return stays_in_lane ? go_round(way, loop) : void();
  auto changing = head->hunches.filter([](Hunch* hunch) { return hunch->bare; });
  if (stays_in_lane) {
    Ways failures;
    List<Value*> numbers;
    extend(way);
    for (Hunch* hunch : changing) {
      Value *v = number_in(hunch->cell), *n = hunch->bits ? values.integer_in(double_in(v)) : nullptr;
      double limit = limit_in_lane(hunch->bits);
      // An index has been compared with a length.
      bool fits = n && (range_of(n).max < limit || (n->low >= -limit && n->high < limit));
      Value* bare = fits ? n : stripped(v, hunch->bits, failures);
      numbers.push(n ?: bare);
    }
    for (int n = 0; n < changing.size(); n++) recheck_bare(numbers[n], changing[n]->cell), set(changing[n]->bare, numbers[n]);
    go_round(current, loop);
    if (failures.empty()) return;
    (way = join(head, failures))->succs = {loop->head};
  }
  // The earlier Sets are then dead, and the lane need not box what they have.
  enter(way);
  for (Hunch* hunch : changing)
    if (Value* value = value_in(hunch->cell); is_converted(value)) set(hunch->cell, value);
}
// The numbers that a cell has on some ways, if they can meet without a conversion that one of them would need.
List<Value*> numbers_on(Ways ways, List<Value*> all) {
  if (!all.some(is_converted) || !all.every(std::identity()) || ways.some([](Version* way) { return way->is_handler; })) return {};
  // Any other integer is no box, whatever its bits are.
  for (int n = 0; all[0]->kind == 'i' && n < all.size(); n++)
    if (enter(ways[n]); range_of(all[n]).min < BOX) return {};
  List<Value*> doubles, integers;
  for (int n = 0; n < all.size(); n++) enter(ways[n]), doubles.push(double_in(all[n])), integers.push(values.integer_in(doubles[n]));
  return integers.every(std::identity()) ? integers : all[0]->kind == 'i' ? doubles : List<Value*>();
}
