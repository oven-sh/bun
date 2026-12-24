// clang-format off
// Part of the compiler: spells out for the back end the lines that load or store the words of references.h. See src/words.ts.
// Each becomes a site of sites.h, or else has a test on its usual path.

class WordLowering {
  using View = std::string_view;
  enum Action : u8 { OTHER, LOAD, STORE, WIDEN, NARROW };
  struct Line {
    View text, op;
    // Its operands are these words, of which the operation is the first.
    u32 first = 1, end = ~0u;
    Action action = OTHER;
    WordForm form = CELL_WORD;
    // Whether the word will not do in place of the address.
    B needs_address = false;
    u32 result = 0;

    View from(u32 n) const {
      size_t at = 0;
      while (n-- && at < text.size()) at = std::min(text.find(' ', at), text.size() - 1) + 1;
      return text.substr(at);
    }
    i64 operator[](u32 n) const {
      i64 number = -1;
      return std::from_chars(from(n).data(), text.data() + text.size(), number), number;
    }
    // "visit" gets each operand's position, line and digits.
    void each_operand(auto visit) const {
      for (auto [n, rest] = std::pair { first, from(first) }; n < end && rest.size(); n++) {
        View word = rest.substr(0, rest.find(' '));
        if (u32 number; std::from_chars(word.data(), word.data() + word.size(), number).ec == std::errc()) visit(n, number, word);
        rest.remove_prefix(std::min(word.size() + 1, rest.size()));
      }
    }
  };
  std::vector<Line> lines;
  std::string out;
  u32 count = 0;
  i64 blocks = 1, variables = 0;
  B has_marks = false, makes_sites;

  void read(View text) {
    Line line { text, text.substr(0, text.find(' ')) };
    View op = line.op;
    if (op == "Const" || op == "Get" || op == "Block" || op == "Jump" || op == "Slot" || op == "Mark" || op == "Parameters") line.end = 0;
    else if (op == "Set" || op == "Branch" || op == "Switch") line.end = 2;
    else if (op.starts_with("Load")) line.first += op == "Load", line.end = line.first + 1;
    else if (op.starts_with("Store")) line.end = 3;
    else line.first = op == "Invoke" ? 6 : op.ends_with("Call") ? 3 : 1;
    if (op == "Block") blocks = std::max(blocks, line[1] + 1);
    if (op == "Get" || op == "Set") variables = std::max(variables, line[2] + 1);
    if (op == "Parameters") variables = text.size() / 2;
    has_marks |= op == "Mark";
    line.form = op.ends_with("Slots") ? SLOTS_WORD : op.ends_with("Data") ? DATA_WORD : CELL_WORD;
    if (line.form || op.ends_with("Cell")) line.action = op[0] == 'L' ? LOAD : op[0] == 'S' ? STORE : op[0] == 'W' ? WIDEN : NARROW;
    lines.push_back(line);
  }
  B is_cell_word(const Line& line) { return line.form == CELL_WORD && (line.action == LOAD || line.action == WIDEN); }
  // A cell's word and its address compare alike with anything below the heap, and words are only equal if their addresses are.
  B takes_word(const Line& user, u32 position, const Line& word) {
    if (user.action == STORE || user.action == NARROW) return position == 1 && user.form == CELL_WORD && word.form == CELL_WORD;
    if (user.op != "Equal" && user.op != "NotEqual" && user.op != "Below") return user.op == "Branch";
    const Line& other = lines[user[3 - position]];
    return other.op == "Const" && (word.form == CELL_WORD ? (u64)other[2] < HEAP : !other[2]);
  }
  B is_own_word(const Line& value) {
    if (value.op == "Add") return lines[value[1]].op == "Slot";
    return value.op == "Const" || value.op == "Slot" || value.op == "ZExt32" || (is_cell_word(value) && !value.needs_address);
  }

  void put(View word) { out += word; }
  void put(i64 number) {
    char digits[24];
    out.append(digits, std::to_chars(digits, std::end(digits), number).ptr);
  }
  u32 add(View op, auto... words) { return put(op), ((out += ' ', put(words)), ...), out += '\n', count++; }
  u32 with_word(View op, u32 x, i32 n) { return add(op, x, add("Const", "w", n)); }
  u32 with_long(View op, u32 x, i64 n) { return add(op, x, add("Const", "i", n)); }
  u32 unless(u32 is_upper, View kind, u32 usual, auto upper) {
    i64 result = variables++, rare = blocks++, join = blocks++;
    add("Set", usual, result), add("Branch", is_upper, -rare, join), add("Block", rare);
    if (has_marks) add("Mark", 0);
    add("Set", upper(), result), add("Jump", join), add("Block", join);
    return add("Get", kind, result);
  }
  u32 widen(WordForm form, u32 word, u32 base, i64 offset) {
    u32 is_upper = form == DATA_WORD ? with_long("Below", word, LEAST_DATA) : with_long("BitAnd", word, form == SLOTS_WORD ? 3 : 2);
    return unless(is_upper, "i", word, [&] {
      if (form == DATA_WORD) {
        u32 rest = add("ZExt32", with_word("ZShr", with_word("Shl", add("Load", "w", base, offset - 8, 0), 1), STRUCT_SHIFT + 1));
        return add("Select", with_long("Equal", word, 0), word, add("Add", with_word("Shl", word, DATA_BITS), rest));
      }
      u32 cell = with_word("Shl", with_long("BitAnd", with_long("Sub", word, UPPER_BIAS / 8 - 1), -2), 3);
      // 2 and 3 are the booleans.
      u32 other = form == CELL_WORD ? word : with_long("Add", add("Add", base, word), offset - 1);
      return add("Select", with_long("Below", word, HEAP), other, cell);
    });
  }
  u32 narrow(WordForm form, u32 address, u32 base, i64 offset, i64 heap) {
    u32 word = add("Trunc", address);
    return unless(with_word("ZShr", address, 32), "w", word, [&] {
      // Generated code only stores those that are in the object.
      if (form == SLOTS_WORD) return with_word("Sub", add("Sub", word, add("Trunc", base)), offset - 1);
      if (form == CELL_WORD) {
        u32 odd = with_word("BitAnd", with_word("ZShr", word, 4), 1);
        return with_word("Add", add("Sub", add("Trunc", with_word("ZShr", address, 3)), odd), UPPER_BIAS / 8);
      }
      u32 header = add("Load", "w", base, offset - 8, 0);
      u32 change = with_word("BitAnd", add("BitXor", header, with_word("Shl", word, STRUCT_SHIFT)), ((1 << DATA_BITS) - 1) << STRUCT_SHIFT);
      add("Store", add("BitXor", header, change), base, offset - 8, heap);
      return add("Trunc", with_word("ZShr", address, DATA_BITS));
    });
  }
  u32 write(const Line& line) {
    if (line.action == OTHER) {
      const char* from = line.text.data();
      line.each_operand([&](u32, u32 n, View digits) { out.append(from, digits.data()), put(lines[n].result), from = digits.data() + digits.size(); });
      return add({ from, line.text.data() + line.text.size() });
    }
    constexpr B has_upper = UPPER_END > UPPER;
    u32 operand = lines[line[1]].result;
    // The back end has to see the accesses to a frame.
    if (has_upper && makes_sites && line.action <= STORE && lines[line[line.end - 1]].op != "Slot") {
      i64 note = SITE_NOTE + 16 * line.form;
      if (line.action == LOAD && line.needs_address) return add("Site", note, "Load i", operand, line.from(2));
      if (line.action == STORE && !is_own_word(lines[line[1]])) return add("Site", note, "Store", operand, lines[line[2]].result, line.from(3));
    }
    if (line.action == LOAD || line.action == WIDEN) {
      u32 word = add("ZExt32", line.action == LOAD ? add("Load", "w", operand, line.from(2)) : operand);
      return has_upper && line.needs_address ? widen(line.form, word, operand, line[2]) : word;
    }
    u32 base = line.action == STORE ? lines[line[2]].result : 0;
    u32 word = !has_upper || is_own_word(lines[line[1]]) ? add("Trunc", operand) : narrow(line.form, operand, base, line[3], line[4]);
    return line.action == STORE ? add("Store", word, base, line.from(3)) : word;
  }

public:
  explicit WordLowering(B makes_sites) : makes_sites(makes_sites) {}
  // Of one function. It is empty if that needs no change.
  std::string run(View text) && {
    if (!text.contains("Cell ") && !text.contains("Slots ") && !text.contains("Data ")) return {};
    for (size_t at = 0, end; at < text.size(); at = end + 1) read(text.substr(at, (end = std::min(text.find('\n', at), text.size())) - at));
    B looks_ahead = false;
    for (const Line& user : lines)
      user.each_operand([&](u32 position, u32 n, View) {
        looks_ahead |= &lines[n] > &user;
        if (lines[n].action) lines[n].needs_address |= !takes_word(user, position, lines[n]);
      });
    out.reserve(text.size() * 5 / 4);
    // The first pass finds the new numbers.
    for (u32 pass = !looks_ahead; pass < 2; pass++) {
      out.clear(), count = 0;
      SetForScope same_blocks(blocks, +blocks), same_variables(variables, +variables);
      for (Line& line : lines) line.result = write(line);
    }
    return out.pop_back(), std::move(out);
  }
};
