// clang-format off
// Members of Optimizer: from the versions to lines again.

static bool is_dead(const Step* step) { return Step::is_set(step) && step->cell->mentions && !step->is_needed; }
// The back end would compute what they set all the same, and use that on the ways that really need it.
void drop_dead_sets() {
  List<Cell*> cells;
  for (Version* v : versions)
    for (Step* step : v->steps)
      if (Step::is_set(step) && step->cell->variable >= 0 && is_converted(step->args[0]) && !step->cell->mentions)
        step->cell->mentions = new Cell::Mentions, cells.push(step->cell);
  if (cells.empty()) return;
  auto keep = [&](Step* set) { set->is_needed = setup.planted != DROPPED_SETS; };
  for (Version* v : versions) {
    // What nothing leads to may go back to a head that has no version.
    for (Version* to : v->succs)
      if (to) to->all_preds.push(v);
    for (Step* step : v->steps) {
      if (!step->cell || !step->cell->mentions) continue;
      auto& [sets, live_at, flag] = *step->cell->mentions;
      bool is_set_here = !sets.empty() && sets.last().first == v;
      if (!Step::is_set(step)) is_set_here ? keep(sets.last().second) : live_at.push(v);
      else if (is_set_here) sets.last().second = step;
      else sets.push({v, step});
    }
  }
  work = 0;
  for (Ways pending; Cell * cell : cells) {
    for (auto [v, set] : cell->mentions->sets) v->last_set = set;
    for (Version* v : cell->mentions->live_at) pending.push(v);
    for (int visit = ++clock; !pending.empty();) {
      Version* v = pending.pop();
      if (std::exchange(v->visit, visit) == visit) continue;
      work += 8;
      for (Version* from : v->all_preds) from->last_set ? keep(from->last_set) : pending.push(from);
    }
    for (auto [v, set] : cell->mentions->sets) v->last_set = nullptr;
    if (is_too_long()) return;
  }
  if (comparer) recheck_sets(cells);
  for (Version* v : versions) v->steps.shrink(std::remove_if(v->steps.begin(), v->steps.end(), is_dead) - v->steps.begin());
}
void recheck_sets(List<Cell*> cells) {
  for (Cell* cell : cells) cell->mentions->flag = bare_cell('i');
  for (Version* v : versions)
    for (Step* step : std::exchange(enter(v)->steps, {})) {
      v->steps.push(step);
      if (!step->cell || !step->cell->mentions) continue;
      if (Cell* flag = step->cell->mentions->flag; Step::is_set(step)) set(flag, values.constant('i', is_dead(step)));
      else recheck(REWRITE, values.constant('i', 0), get_bare(flag, {}));
    }
}

Writer out;
int next_line = 0, next_label = 1;
// The version that begins the block which is being written, and its line.
Version* leader = nullptr;
int start = 0;
// What "visit" of a version says: that it is written, or has had its turn without a label.
int written = 0, passed = 0;
List<int> operand_lines;

int end_line(auto... words) { return out(words..., '\n'), next_line++; }
int line_of(Value* v) {
  if (!v->a && v->op != Const) return v->line;
  bool floats = v->floats();
  if (Version* in = v->written_in; in && (floats ? in == leader : dominates(in) && ((v->a && !in->is_bypassed) || v->line > start))) return v->line;
  if (!v->a) out("Const ", v->kind, ' ', v->text);
  else if (int a = line_of(v->a); !v->b) out(NAMES[v->op], ' ', a);
  else if (int b = line_of(v->b); v->op != Min && v->op != Max) out(NAMES[v->op], ' ', a, ' ', b);
  // The back end has no such operations for integers.
  else out("Select ", end_line(NAMES[v->op == Min ? LessThan : GreaterThan], ' ', a, ' ', b), ' ', a, ' ', b);
  v->written_in = floats ? leader : current;
  return v->line = end_line();
}
// Past the blocks that only jump.
void write_label(Version* v, bool skips = true) {
  out(v->is_rare ? " -" : " ");
  for (; skips && v->label < 0 && !v->end && !(v->source && v->source->loop) && !v->steps.some(Step::is_written); v = v->succs[0]) {
    if (v->weight < 0) continue;
    if (v->weight || !v->succs[0]->is_cold || v->succs[0]->visit == written) break;
    v->succs[0]->weight = 0;
  }
  if (v->label < 0) {
    v->label = next_label++;
    if (v->visit == passed) versions.push(v);
  }
  out(v->label);
}
void write(const Step& step, Ways succs = {}) {
  auto [line, cell, result] = std::tie(step.line, step.cell, step.result);
  if (!line && !cell) return void(line_of(result));
  operand_lines.shrink(0);
  for (Value* v : step.args) operand_lines.push(v->op == Omitted ? -1 : line_of(v));
  if (cell) return void(result ? result->line = end_line("Get ", cell->kind, ' ', cell->variable) : end_line("Set ", operand_lines[0], ' ', cell->variable));
  out(line->head);
  if (line->op == Invoke) succs.empty() ? out(" 0 0") : (write_label(succs[0], false), write_label(succs[1]));
  for (int n : operand_lines) n < 0 ? out(" -") : out(' ', n);
  // Each copy of a load with a heap of its own needs another, or the back end would reuse the first.
  int heap = line->op == Load && line->number > CARDS ? CARDS + next_line : line->number;
  if (line->op == Load || line->op == Store) out(' ', line->tail, ' ', heap);
  Reader cases{line->tail.data()};
  for (int n = 0; line->op != Invoke && n < succs.size(); n++) {
    if (n && line->op == Switch) out(' ', cases.word()), cases.word();
    write_label(succs[n]);
  }
  if (int n = end_line(); result) result->line = n;
}
string_view write() {
  written = ++clock, passed = ++clock;
  versions[0]->label = 0, versions[0]->weight = blocks[0]->weight;
  for (int n = 0; n < versions.size(); n++) {
    if ((leader = versions[n])->visit == written) continue;
    if (leader->visit = passed; leader->label < 0) continue;
    start = end_line("Block ", leader->label);
    if (!leader->label) end_line(parameters);
    if (leader->weight >= 0) end_line("Mark ", leader->weight);
    Version* v = leader;
    for (;; v = v->succs[0]) {
      enter(v)->visit = written;
      for (Step* step : v->steps)
        if (Step::is_written(step)) write(*step);
      if (v->end) break;
      if (Version* next = v->succs[0]; next->preds.size() != 1 || next->label >= 0 || (next->source && next->source->loop)) break;
    }
    if (v->end) write(*v->end, v->succs);
    else out("Jump"), write_label(v->succs[0]), end_line();
  }
  return end_line(), out.text();
}
