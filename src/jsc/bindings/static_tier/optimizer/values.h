// clang-format off
// Each pure expression exists once, in its simplest form, and has a range.

#define OPERATIONS(X) \
  X(Const) X(Parameters) X(Mark) X(Get) X(Set) X(Slot) X(Frame) X(Invoke) X(Jump) X(Branch) X(Switch) X(Select) X(Return) X(Oops) \
  X(Load) X(LoadCell) X(LoadSlots) X(LoadData) X(Load8Z) X(Load8S) X(Load16Z) X(Load16S) X(Store) X(StoreCell) X(StoreSlots) X(StoreData) X(Store8) X(Store16) \
  X(Equal) X(NotEqual) X(Below) X(LessThan) X(LessEqual) X(GreaterThan) X(GreaterEqual) \
  X(Trunc) X(ZExt32) X(SExt32) X(DToI) X(IToD) X(FloatToDouble) X(DoubleToFloat) X(Floor) X(Ceil) X(FTrunc) \
  X(Add) X(Sub) X(Mul) X(Div) X(Mod) X(BitAnd) X(BitOr) X(BitXor) X(Shl) X(SShr) X(ZShr) X(Clz) X(BitwiseCast) X(Abs) X(Sqrt) \
  X(MulHigh) X(FMin) X(FMax) X(Min) X(Max)
#define X(name) name,
enum Op : u8 { Label, OPERATIONS(X) Omitted };
#undef X
#define X(name) #name,
constexpr string_view NAMES[] = {"Block", OPERATIONS(X)};
#undef X

constexpr u8 hash_of(string_view name) { return 31 * name.size() + 7 * name.front() + name.back(); }
inline Op op_named(string_view name) {
  static constexpr auto table = [] {
    std::array<Op, 256> table;
    table.fill(Omitted);
    for (u8 op = 0; op < Omitted; op++) {
      u8 at = hash_of(NAMES[op]);
      while (table[at] != Omitted) at++;
      table[at] = Op(op);
    }
    return table;
  }();
  for (u8 at = name.empty() ? 0 : hash_of(name); table[at] != Omitted; at++)
    if (NAMES[table[at]] == name) return table[at];
  fail("cannot optimize", name);
}
constexpr bool is_comparison(Op op) { return op >= Equal && op <= GreaterEqual; }

// Ranges are unsigned. A bound from HUGE_BOUND on is not exact: the lower one stays there, and the upper one is infinite.
constexpr double HUGE_BOUND = 0x1p52, WORD = 0x1p32, ENDLESS = INFINITY;
// As in layout.h.
constexpr int ADDRESS_BITS = 36;
constexpr double BOX = u64(1) << ADDRESS_BITS;
constexpr int MAX_DEPTH = 200;
struct Range {
  double min = 0, max = ENDLESS;
};
// Of an integer with its sign. They only decide whether arithmetic is exact, and hold wherever the value is computed.
struct Bounds {
  double low = -ENDLESS, high = ENDLESS;
  // Whether a double holds each integer from the one to the other. Rounding cannot make a bound pass that should not.
  bool is_exact() const { return low > -0x1p53 && high < 0x1p53; }
};
struct Known;
struct Version;
struct Subject : InArena {
  // What branches have shown about it, or for a place in memory what was loaded from there.
  Known* known = nullptr;
};
struct Value : Subject, Range, Bounds {
  Op op;
  // As the lines spell it.
  char kind;
  // How many of its operands in a row are computed along with it.
  int depth;
  Value *a, *b;
  // Of a double that is equal to this, but may be -0.
  Value* integer = nullptr;
  // Of a double: where a hunch about it has held, what is known of this is the same double, made from its integer.
  Subject* alias = nullptr;
  // Of a constant.
  double number = NAN;
  u64 bits = 0;
  // That of a constant, the offset of a place, or the name of a read.
  string_view text;
  int heap = 0;
  // Where it was last written out.
  int line = 0;
  Version* written_in = nullptr;

  Value(Op op, char kind, Value* a = nullptr, Value* b = nullptr) : op(op), kind(kind), a(a), b(b) {
    depth = std::max(a && a->floats() ? a->depth + 1 : 0, b && b->floats() ? b->depth + 1 : 0);
    if (kind == 'w') max = WORD - 1, low = -WORD / 2, high = WORD / 2 - 1;
  }
  // It keeps no more alive if it is computed where it is used. So a number is only boxed on the ways that need that.
  bool floats() const { return integer || (a && (!b || b->op == Const || max == 1) && op != Div && op != Mod); }
  // Whether it is a number that has been boxed here.
  bool is_box() const { return op == Add && min == BOX; }
  void bound(Bounds to) {
    if (kind == 'w' ? to.low >= -WORD / 2 && to.high < WORD / 2 : to.is_exact()) low = to.low, high = to.high;
  }
};

// The least and the greatest result of an operation on integers, unless it overflows.
inline Bounds bounds_of(Op op, const Value& a, const Value& b) {
  int width = a.kind == 'w' ? 32 : 64;
  double all = a.kind == 'w' ? 0x1p32 : 0x1p64, scale = b.low == b.high ? u64(1) << (i64(b.low) & (width - 1)) : 0;
  switch (op) {
  case ZExt32: return a.low < 0 ? Bounds{0, WORD - 1} : Bounds(a);
  case SExt32:
  case Trunc: return a;
  case Add: return {a.low + b.low, a.high + b.high};
  case Sub: return {a.low - b.high, a.high - b.low};
  case Mul: {
    if (std::isinf(a.high - a.low) || std::isinf(b.high - b.low)) return {};
    auto [low, high] = std::minmax({a.low * b.low, a.low * b.high, a.high * b.low, a.high * b.high});
    return {low, high};
  }
  case Min: return {std::min(a.low, b.low), std::min(a.high, b.high)};
  case Max: return {std::max(a.low, b.low), std::max(a.high, b.high)};
  case Mod: return b.low > 0 ? Bounds{a.low < 0 ? 1 - b.high : 0, b.high - 1} : Bounds{};
  case BitAnd: return {0, std::min(a.low < 0 ? ENDLESS : a.high, b.low < 0 ? ENDLESS : b.high)};
  case BitOr:
  case BitXor: return a.low < 0 || b.low < 0 ? Bounds{} : Bounds{0, a.high + b.high};
  case Shl: return scale ? Bounds{a.low * scale, a.high * scale} : Bounds{};
  case ZShr:
    if (a.low < 0) return scale ? Bounds{0, all / scale - 1} : Bounds{};
    [[fallthrough]];
  case SShr: {
    if (!scale) return {std::min(a.low, 0.), std::max(a.high, 0.)};
    double most = all / 2 / scale;
    return {std::max(std::floor(a.low / scale), -most), std::min(std::floor(a.high / scale), most - 1)};
  }
  default: return {};
  }
}
// The result for each outcome of the one test that it is made from, as a boxed boolean is.
struct Outcomes {
  Value* test = nullptr;
  double no = 0, yes = 0;
};
inline Outcomes outcomes_of(Value* v) {
  for (double sum = 0;; v = v->a) {
    if (v->max == 1 && v->op != Const) return {v, sum, sum + 1};
    if (v->op == Add && v->kind == 'w' && v->b->number < 16) sum += v->b->number;
    else if (v->op != ZExt32 && v->op != Trunc) return {};
  }
}
inline bool is_integer(double n, double low, double high) { return n >= low && n <= high && n == std::trunc(n); }

class Values {
  // Where a link may be.
  Range links;
  struct Entry {
    u64 hash;
    Value* value;
  };
  List<Entry> table;
  int count = 0;

  Entry& entry_of(u64 hash, auto is_it) {
    for (u64 at = hash >> 32;; at++)
      if (Entry& entry = table[at & (table.size() - 1)]; !entry.value || (entry.hash == hash && is_it(*entry.value))) return entry;
  }
  // Returns whether it is new.
  std::pair<Value*, bool> intern(Op op, char kind, Value* a, Value* b, string_view text = {}, int heap = 0) {
    if (2 * count >= table.size()) {
      List<Entry> before = std::exchange(table, {});
      table.reach(std::max(4 * before.size(), 128) - 1);
      for (Entry entry : before)
        if (entry.value) entry_of(entry.hash, [](Value&) { return false; }) = entry;
    }
    constexpr u64 ODD = 0x9e3779b97f4a7c15;
    u64 hash = ((u64(a) + op) * ODD + u64(b) + heap) * ODD;
    for (char c : text) hash = (hash + c) * ODD;
    Entry& entry = entry_of(hash, [&](Value& v) { return v.op == op && v.kind == kind && v.a == a && v.b == b && v.heap == heap && v.text == text; });
    if (entry.value) return {entry.value, false};
    entry = {hash, new Value(op, kind, a, b)};
    entry.value->text = text, entry.value->heap = heap, count++;
    return {entry.value, true};
  }
  Value* shifted(Op op, Value* x, double divisor) {
    if (!x || !x->is_exact() || !is_integer(divisor, 2, WORD / 2) || !std::has_single_bit(u32(divisor))) return nullptr;
    int bits = std::countr_zero(u32(divisor));
    auto shift = [&](Op op, Value* v, int by) { return make(op, v, constant('w', by)); };
    if (op == Floor) return make(IToD, shift(SShr, x, bits));
    return shift(SShr, x->low < 0 ? make(Add, x, shift(ZShr, shift(SShr, x, 63), 64 - bits)) : x, bits);
  }
  // Does with integers what would be done with doubles that are such.
  Value* of_integers(Op op, Value* a, Value* b) {
    if (a->op == Div && (op == DToI || op == Floor)) return shifted(op, integer_in(a->a), a->b->number);
    Value* x = a->integer ?: integer_in(a);
    if (!x) return nullptr;
    if (op == Abs && x->is_exact()) return make(IToD, make(Max, x, make(Sub, constant('i', 0), x)));
    if (!b) return op == DToI ? x : op == Floor || op == Ceil || op == FTrunc ? a : nullptr;
    Value* y = b->integer ?: integer_in(b);
    if (!y) return nullptr;
    if (is_comparison(op)) return make(op, x, y);
    if ((op == FMin || op == FMax) && !a->integer && !b->integer) return make(IToD, make(op == FMin ? Min : Max, x, y));
    if ((op != Add && op != Sub && op != Mul) || !bounds_of(op, *x, *y).is_exact()) return nullptr;
    if (std::max({a->depth, b->depth, x->depth, y->depth}) > MAX_DEPTH) return nullptr;
    auto has_sign = [](Value* zero, Value* other) { return zero->low <= 0 && zero->high >= 0 && other->low < 0; };
    bool may_be_negative_zero = op == Mul ? a->integer || b->integer || has_sign(x, y) || has_sign(y, x) : a->integer && (op == Sub || b->integer);
    Value* integer = make(op, x, y);
    if (!may_be_negative_zero) return make(IToD, integer);
    Value* v = intern(op, 'd', a, b).first;
    return v->integer = integer, v;
  }
  // Of a test of integers, or of the lowest bit.
  Value* simpler_test(Op op, Value* a, Value* b) {
    // See LEAST_INTEGER of optimize.ts.
    if (op == NotEqual && a->is_exact() && b->text == "-9223372036854775808") return constant('w', 1);
    // An integer that has only been boxed to be compared with a constant.
    if (Value* boxed = op == Equal && a->is_box() && b->op == Const && b->min == HUGE_BOUND ? integer_in(a->a->a) : nullptr)
      if (double other = std::bit_cast<double>(b->bits - u64(BOX)); other && is_integer(other, -WORD / 2, WORD / 2 - 1))
        return spared++, make(op, boxed, constant('i', other));
    if (a == b && op != BitAnd) return constant('w', op == Equal);
    double n = b->min;
    if (n != b->max || (op == BitAnd && a->kind != 'w')) return nullptr;
    auto [test, no, yes] = outcomes_of(a);
    if (!test) return nullptr;
    auto at = [&](double x) -> bool { return op == Below ? x < n : op == BitAnd ? i64(x) & 1 : (x == n) == (op == Equal); };
    if (at(no) == at(yes)) return constant('w', at(no));
    return at(yes) ? test : plain(Equal, test, constant('w', 0));
  }
  Value* simpler(Op op, Value* a, Value* b) {
    if (a->kind == 'd' && op != BitwiseCast) {
      if (Value* v = of_integers(op, a, b)) return spared++, v;
      // As an integer, the negation of zero has no sign.
      if (Value* negated = op == DToI && a->op == Mul && a->b->number == -1 ? integer_in(a->a) : nullptr) return spared++, make(Sub, constant('i', 0), negated);
    } else if (a->kind == 'f') {
      // Nothing is known of these.
    } else if (op == BitwiseCast) {
      if (a->op == op) return spared++, a->a;
      // A constant that is a boxed number.
      if (a->kind == 'i' && a->op == Sub && a->b->number == BOX && a->a->op == Const && a->a->min >= BOX) return constant('d', a->a->bits - u64(BOX));
    } else if (op == Add || op == Sub) {
      if (a->b == b && a->op == (op == Add ? Sub : Add)) return a->a;
    } else if (op == GreaterEqual) {
      // The test whether a double has fitted into an integer.
      if (a->op == BitXor && a->kind == 'i' && !b->max && a->b->op == Add && a->b->a == a->a && a->b->b == a->a && a->a->is_exact()) return constant('w', 1);
    } else if (op == Trunc) {
      if (a->op == ZExt32 || a->op == SExt32) return a->a;
    } else if (op == Equal || op == NotEqual || op == Below || (op == BitAnd && b->number == 1))
      return simpler_test(op, a, b);
    return nullptr;
  }
  static char kind_of(Op op, char operand) {
    switch (op) {
    case Trunc: return 'w';
    case ZExt32:
    case SExt32:
    case DToI: return 'i';
    case IToD:
    case FloatToDouble: return 'd';
    case DoubleToFloat: return 'f';
    case BitwiseCast: return operand == 'd' ? 'i' : 'd';
    default: return is_comparison(op) ? 'w' : operand;
    }
  }
  Value* plain(Op op, Value* a, Value* b) {
    Value* v = intern(op, kind_of(op, a->kind), a, b).first;
    if (is_comparison(op)) v->bound({0, v->max = 1});
    // A boxed number.
    else if (op == Add && v->kind == 'i' && a->op == BitwiseCast && b->number == BOX) v->min = BOX;
    else if (a->kind == 'w' || a->kind == 'i') {
      v->bound(bounds_of(op, *a, *(b ?: a)));
      if (op == ZExt32) v->max = WORD - 1;
    }
    return v;
  }

public:
  // Counts the conversions that have been spared.
  int spared = 0;

  explicit Values(Range links) : links(links) {}
  Value* constant(char kind, string_view text) {
    auto [v, is_new] = intern(Const, kind, nullptr, nullptr, text);
    if (!is_new) return v;
    char* copy = (char*)arena.take(text.size());
    v->text = {copy, std::ranges::copy(text, copy).out};
    // With a sign, it may be a shape.
    if (text.starts_with('@')) return v->min = links.min, v->max = text[1] == '+' ? UINT32_MAX : links.max, v;
    bool is_negative = text.starts_with('-');
    auto [end, error] = std::from_chars(text.data() + is_negative, text.data() + text.size(), v->bits);
    if (error != std::errc() || end != text.data() + text.size()) return v;
    double n = v->bits;
    if (is_negative) v->bits = -v->bits, n = -n;
    if (kind == 'd') return v->number = std::bit_cast<double>(v->bits), v;
    v->number = kind == 'w' ? u32(v->bits) : n;
    if (v->number >= 0 && v->number < HUGE_BOUND) v->min = v->max = v->number;
    else v->min = HUGE_BOUND;
    if (kind == 'w') n = i32(v->bits);
    return v->bound({n, n}), v;
  }
  Value* constant(char kind, i64 n) {
    char digits[20];
    return constant(kind, {digits, std::to_chars(digits, std::end(digits), n).ptr});
  }
  // What a load of that kind reads.
  Value* place(Op load, char kind, Value* base, string_view offset, int heap) { return intern(load, kind, base, nullptr, offset, heap).first; }
  // What a Read of that name gives.
  Subject* result_of(string_view name, Value* a, Value* b) { return intern(Omitted, 0, a, b, name).first; }
  // The emitter only converts integers that a double holds exactly.
  Value* integer_in(Value* v) {
    if (v->op == IToD) return v->a->kind == 'i' ? v->a : nullptr;
    return is_integer(v->number, 1 - 0x1p53, 0x1p53 - 1) && (v->number || !std::signbit(v->number)) ? constant('i', v->number) : nullptr;
  }
  Value* box(Value* number) { return make(Add, make(BitwiseCast, number), constant('i', BOX)); }
  Value* unbox(Value* v) { return make(BitwiseCast, make(Sub, v, constant('i', BOX))); }
  Value* make(Op op, Value* a, Value* b = nullptr) { return simpler(op, a, b) ?: plain(op, a, b); }
};

constexpr Range NO{0, 0}, YES{1, 1};
inline Range range_from(double min, double max) { return {std::min(min, HUGE_BOUND), max < HUGE_BOUND ? max : ENDLESS}; }
inline double limit_of(const Value& v) { return v.kind == 'w' ? WORD : HUGE_BOUND; }
inline optional<Range> only_if(bool holds, Range range) { return holds ? optional(range) : std::nullopt; }
inline optional<Range> less(Range x, Range y, Range yes, Range no) { return x.max < y.min ? yes : only_if(x.min >= y.max, no); }
// Of a shift by so many bits, or 0.
inline double scale_of(const Value& v, Range bits) { return bits.min == bits.max && bits.min < (v.kind == 'w' ? 32 : 64) ? u64(1) << int(bits.min) : 0; }

// What follows for an expression from the ranges of its operands, which are integers.
inline optional<Range> forward(const Value& v, Range x, Range y) {
  bool are_positive = std::max(x.max, y.max) < limit_of(*v.a) / 2;
  switch (v.op) {
  case Equal:
  case NotEqual:
    if (x.max < y.min || y.max < x.min) return v.op == Equal ? NO : YES;
    return only_if(x.min == x.max && y.min == y.max, v.op == Equal ? YES : NO);
  case Below: return less(x, y, YES, NO);
  case LessThan: return are_positive ? less(x, y, YES, NO) : std::nullopt;
  case GreaterEqual: return are_positive ? less(x, y, NO, YES) : std::nullopt;
  case GreaterThan: return are_positive ? less(y, x, YES, NO) : std::nullopt;
  case LessEqual: return are_positive ? less(y, x, NO, YES) : std::nullopt;
  case ZExt32:
  case Trunc: return only_if(x.max < WORD, x);
  case Add: return only_if(x.max + y.max < limit_of(v), range_from(x.min + y.min, x.max + y.max));
  case Mul: return only_if(x.max * y.max < limit_of(v), range_from(x.min * y.min, x.max * y.max));
  case Sub:
    if (x.min >= y.max) return range_from(x.min - y.max, x.max - y.min);
    return only_if(x.max < y.min && y.max < HUGE_BOUND, range_from(limit_of(v) - y.max, v.max));
  case BitAnd:
    if (are_positive && x.min == x.max && y.min == y.max && y.min < WORD / 2) return range_from(i64(x.min) & i64(y.min), i64(x.min) & i64(y.min));
    return range_from(0, std::min(x.max, y.max));
  case ZShr:
    if (double scale = scale_of(v, y)) return range_from(std::floor(x.min / scale), std::floor(x.max / scale));
    return {};
  default: return {};
  }
}
// What follows for the first operand from the range of the expression.
inline optional<Range> backward(const Value& v, Range own, Range x, Range y) {
  auto [min, max] = own;
  switch (v.op) {
  case Equal:
  case NotEqual:
    if (min != max) return {};
    if (!!min == (v.op == Equal)) return y;
    return only_if(y.min == y.max, range_from(x.min + (x.min == y.min), x.max - (x.max == y.min)));
  case Below: return only_if(min == max, min ? range_from(0, y.max - 1) : range_from(y.min, ENDLESS));
  case ZExt32: return range_from(min, max);
  case Sub: return only_if(max + y.max < limit_of(v), range_from(min + y.min, max + y.max));
  case ZShr:
    if (double scale = scale_of(v, y)) return range_from(min * scale, (max + 1) * scale - 1);
    return {};
  default: return {};
  }
}
