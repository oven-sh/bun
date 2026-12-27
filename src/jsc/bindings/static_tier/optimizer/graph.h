// clang-format off
// The lines of a function as blocks.

// Besides the number of bits of an integer. See "Hunch" of optimize.ts.
constexpr int ANY_NUMBER = 0, REFERENCE = -1;
constexpr int SIZE_OF_CALL = 6;
// The size of a loop that may get a steady lane, with its slow paths.
constexpr int MAX_STEADY = 2500;
// See places.ts.
constexpr int FIXED = 1, BYTES = 4, PLACES = 32;

struct Block;
struct Step;
// A variable, or the result of a line, which needs one too once that has been copied.
struct Cell : Subject {
  char kind = 0;
  bool is_int = false, is_counter = false;
  // The last block that reads it. For a line, its own does not count.
  int last_use = -1;
  int sets = 0;
  // In the output, once something there reads it.
  int variable = -1;
  int visit = 0;
  // The head of the last loop that was found to set it.
  int set_in = -1;
  // Only if some of its Sets may be dropped.
  struct Mentions : InArena {
    // The last one in each.
    List<std::pair<Version*, Step*>> sets;
    List<Version*> live_at;
    // For rechecks, whether the last Set was taken out.
    Cell* flag = nullptr;
  }* mentions = nullptr;
};
struct Line : Cell {
  // The first is Load or Store for any width.
  Op op, spelled;
  // A heap or a callee.
  int number = 0;
  int place = 0;
  Block* block = nullptr;
  List<Line*> args;
  // The words before its operands, and an offset or the cases of a switch.
  string_view head, tail;
  Cell* cell = nullptr;
  // In the latest copy of its block.
  Value* value = nullptr;
  Version* since = nullptr;

  explicit Line(Op op) : op(op >= Load && op <= Load16S ? Load : op >= Store && op <= Store16 ? Store : op), spelled(op), head(NAMES[op]) {}
};
struct Hunch : InArena {
  Cell* cell;
  int bits;
  bool is_set_in_loop = false;
  // Has the number without its box, from one round of a loop to the next.
  Cell* bare = nullptr;
};
struct Loop : InArena {
  // What it sets.
  List<Cell*> cells;
  // A coroutine also enters loops in the middle.
  bool has_one_entry = true;
  // Its other blocks in order, as long as it is worth a steady lane.
  optional<List<Block*>> body;
  Version *head = nullptr, *lane = nullptr, *steady = nullptr;
};
// See optimize.ts.
struct Read : InArena {
  string_view name;
  Block *start, *end;
  Cell* result;
  List<Cell*> operands{};
  List<int> places{};
};
struct Block : InArena {
  int order = -1;
  // The successor that is rare, or -1.
  int rare = -1;
  int weight = -1;
  // Roughly in instructions.
  int size = 0;
  int visit = -1;
  bool is_pure = true;
  // Whether the likely ways get a copy of it for themselves.
  bool is_split = false;
  bool is_detour = false, is_extra = false, is_dense = false;
  // None of them may have been of use.
  bool has_hunches = false;
  List<Hunch*> hunches;
  // Without constants.
  List<Line*> lines;
  List<Block*> succs, preds;
  // Of a head.
  Loop* loop = nullptr;
  // The one that starts or ends here.
  Read* read = nullptr;
  // The head of its innermost loop.
  Block* within = nullptr;
  List<Version*> arrivals;

  bool is_head() const {
    return preds.some([&](Block* from) { return from->order >= order; });
  }
  bool is_within_hunches() const { return within && within->has_hunches; }
};

class Graph {
  Reader in;
  List<Block*> labels;
  List<Cell*> cells;
  Block* block = nullptr;

  Block* block_of(int label) { return labels.reach(label) ?: (labels[label] = new Block); }
  Cell* cell_of(int variable) { return cells.reach(variable) ?: (cells[variable] = new Cell); }
  char kind() { return *in.word().data(); }
  void successor() {
    int label = in.number();
    if (label < 0) block->rare = block->succs.size();
    if (label) block->succs.push(block_of(std::abs(label)));
  }
  // Line 0 has no value, and stands for an operand that is left out.
  void operands(Line* line, int count = -1) {
    while (count-- && in.has_more()) line->args.push(lines[in.number()]);
  }
  void read_line() {
    const char* start = in.at;
    Line* line = new Line(op_named(in.word()));
    line->block = block;
    lines.push(line);
    switch (line->op) {
    case Label: block = block_of(in.number()); return;
    case Parameters:
      for (int n = 0; !in.word().empty(); n++) cell_of(n)->variable = n;
      parameters = {start, in.at};
      lines[0]->op = Const, lines[0]->value = new Value(Omitted, 0);
      return;
    case Const: {
      char of = kind();
      line->value = values.constant(of, in.word());
      return;
    }
    case Mark: block->weight = in.number(); return;
    case Get:
      line->kind = kind();
      (line->cell = cell_of(in.number()))->kind = line->kind;
      break;
    case Set:
      operands(line, 1);
      (line->cell = cell_of(in.number()))->sets++;
      break;
    case Slot:
    case Frame: line->kind = 'i', line->head = Reader{start}.rest(), block->is_pure = false; break;
    case Invoke:
      line->kind = kind(), line->number = in.number(), in.number();
      line->head = {start, in.at - 1};
      successor(), successor(), operands(line);
      block->size += SIZE_OF_CALL, block->is_pure = false;
      break;
    case Jump: successor(); break;
    case Branch: operands(line, 1), successor(), successor(), block->size++; break;
    case Switch:
      operands(line, 1), successor();
      line->tail = Reader{in}.rest();
      while (in.has_more()) in.word(), successor();
      block->is_pure = false;
      break;
    case Load:
    case Store:
      line->kind = line->spelled == Load ? kind() : line->spelled <= LoadData ? 'i' : 'w';
      line->head = {start, in.at - 1};
      operands(line, line->op == Store ? 2 : 1);
      line->tail = in.word(), line->number = in.number();
      block->size++, block->is_pure = false;
      break;
    default: operands(line), block->size++;
    }
    if (line->op == Slot && block != labels[0] && !is_list(in)) return move_to_entry(line);
    block->lines.push(line);
  }
  // That follows the size of a slot. The back end finds out when such a one is in use.
  static bool is_list(Reader slot) { return slot.word(), slot.has_more() && slot.number(); }
  // The copies of a block share its slot. With one for each, the collector would keep what another copy has put in its own long ago.
  void move_to_entry(Line* slot) {
    List<Line*>& first = (slot->block = labels[0])->lines;
    first.push(std::exchange(first.last(), slot));
  }
  void put_in_order() {
    // With how many of its successors each has left.
    List<std::pair<Block*, int>> stack{{labels[0], labels[0]->succs.size()}};
    for (labels[0]->order = 0; !stack.empty();) {
      auto& [b, left] = stack.last();
      if (!left) blocks.push(stack.pop().first);
      else if (Block* next = b->succs[--left]; std::exchange(next->order, 0)) stack.push({next, next->succs.size()});
    }
    std::ranges::reverse(blocks);
    for (int order = 0; Block * b : blocks) {
      b->order = order++;
      for (Block* to : b->succs) to->preds.push(b);
      for (Line* line : b->lines) {
        if (line->op == Get) line->cell->last_use = b->order;
        for (Line* operand : line->args)
          if (operand->block != b) operand->last_use = b->order;
      }
    }
  }
  void add_read(Reader& hints) {
    Read* read = new Read{{}, hints.word(), labels[hints.number()], labels[hints.number()], cell_of(hints.number())};
    for (int left = hints.number(); left--;) read->operands.push(cell_of(hints.number()));
    for (int left = hints.number(); left--;) read->places.push(hints.number());
    for (Block* b : {read->start, read->end}) b->read = read, b->is_pure = false;
    for (Cell* cell : read->operands) cell->last_use = std::max(cell->last_use, read->end->order);
  }
  // Takes the text of "Hints" of optimize.ts.
  void apply(Reader hints) {
    for (int left = hints.number(); left--;) cell_of(hints.number())->is_int = true;
    for (int left = hints.number(); left--;) cell_of(hints.number())->is_counter = true;
    for (int left = hints.number(); left--;) labels[hints.number()]->is_extra = true;
    for (int left = hints.number(); left--;) {
      Line* line = lines[hints.number()];
      line->place = hints.number();
    }
    for (int left = hints.number(); left--;) add_read(hints);
    for (int left = hints.number(); left--;) labels[hints.number()]->is_detour = true;
    for (int left = hints.number(); left--;)
      for (int n = hints.number(), to = std::min(hints.number(), lines.size()); n < to; n++) lines[n]->block->is_dense |= lines[n]->op != Slot;
    for (bool is_head : {false, true})
      for (int left = hints.number(); left--;) {
        Block* b = labels[hints.number()];
        bool is_meant = is_head == b->is_head();
        if (is_meant) b->has_hunches = true, b->is_pure = false;
        for (int count = hints.number(); count--;) {
          Cell* cell = cell_of(hints.number());
          int bits = hints.number();
          bool fits = cell->is_counter ? is_head && bits > 0 : is_head || bits != REFERENCE;
          if (!is_meant || !cell->kind || !fits) continue;
          b->hunches.push(new Hunch{{}, cell, bits});
          cell->last_use = std::max(cell->last_use, b->order);
        }
      }
  }
  static void find_loop(Block* head) {
    Loop* loop = head->loop = new Loop;
    if (head->within) head->within->loop->body.reset();
    List<Block*> body;
    int size = 0;
    for (auto pending = head->preds.filter([&](Block* b) { return b->order >= head->order; }); !pending.empty();) {
      Block* b = pending.pop();
      if (b->order < head->order) return void(loop->has_one_entry = head->has_hunches = false);
      if (std::exchange(b->visit, head->order) == head->order) continue;
      b->within = head;
      // The ways back read them.
      for (Hunch* hunch : head->hunches) hunch->cell->last_use = std::max(hunch->cell->last_use, b->order);
      for (Line* line : b->lines)
        if (line->op == Set && std::exchange(line->cell->set_in, head->order) != head->order) loop->cells.push(line->cell);
      if (b == head) continue;
      body.push(b), size += b->size;
      for (Block* from : b->preds) pending.push(from);
    }
    for (Hunch* hunch : head->hunches) hunch->is_set_in_loop = hunch->cell->set_in == head->order;
    if (head->has_hunches && size <= MAX_STEADY) std::ranges::sort(body, {}, &Block::order), loop->body = body;
  }

public:
  Values values;
  List<Line*> lines;
  // In reverse postorder.
  List<Block*> blocks;
  string_view parameters;

  // An empty line ends the text. The hints may be null.
  Graph(const char* text, const char* hints, Range links) : in{text}, values(links) {
    for (; in.has_more(); in.rest()) read_line();
    put_in_order();
    if (hints) apply({hints});
    for (Block* b : blocks)
      if (b->is_head()) find_loop(b);
    for (Block* b : blocks) b->is_split = b->is_within_hunches();
  }
};
