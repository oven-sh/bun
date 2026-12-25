// clang-format off
// What the solver is given: the code of src/parts/ir.ts, and the names in it. See "Proofs" in DESIGN.md.

typedef uint8_t u8;
typedef uint16_t u16;
typedef uint32_t u32;
typedef int32_t i32;
typedef uint64_t u64;
typedef bool B;
template<typename T> using List = std::vector<T>;
using std::span, std::string, std::string_view;

// src/parts/solver.ts makes an error of this.
[[noreturn]] static void fail(const string& why) { dprintf(1, "%s\n", why.c_str()), _exit(1); }

// The pools that grow reserve some 50 GB of addresses together. Under "ulimit -v", all shrink alike to less than half of that limit.
static u32 room_for(u32 count) {
  rlimit limit { RLIM_INFINITY };
  getrlimit(RLIMIT_AS, &limit);
  for (u64 bytes = 128ul << 30; bytes > limit.rlim_cur; bytes /= 2) count /= 2;
  return count;
}
// Its items start as zeros and never move. Number 0 is none.
template<typename T> struct Pool {
  T* items;
  u32 size = 1, limit;
  explicit Pool(u32 limit = room_for(1 << 27)) : items((T*)mmap(0, sizeof(T) * limit, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0)), limit(limit) {
    if (items == MAP_FAILED) fail("cannot reserve its address space, which a limit such as \"ulimit -v\" may prevent");
    // With larger pages, each pool would start with 32 or 512 MB.
    madvise(items, sizeof(T) * limit, getpagesize() > 4096 ? MADV_NOHUGEPAGE : MADV_HUGEPAGE);
  }
  // Another thread takes the page faults.
  void prepare(u64& ready) const {
    constexpr u64 STEP = 2 << 20, POPULATE_WRITE = 23;
    for (u64 used = sizeof(T) * __atomic_load_n(&size, __ATOMIC_RELAXED); ready < used + std::min(used, 8 * STEP); ready += STEP) madvise((char*)items + ready, STEP, POPULATE_WRITE);
  }
  T& operator[](u32 n) const { return items[n]; }
  u32 take(u32 count = 1) { return count > limit - size ? fail("has no room"), 0 : (size += count) - count; }
  u32 add(const T& item) { return items[take()] = item, size - 1; }
  // From any thread.
  span<T> keep(const List<T>& all) {
    u32 at = __atomic_fetch_add(&size, all.size(), __ATOMIC_RELAXED);
    if (at + all.size() > limit) fail("has no room");
    return std::ranges::copy(all, items + at), span(items + at, all.size());
  }
};
// From two numbers, of which the first is not 0, to a third.
struct Pairs {
  struct Entry { u32 a, b, value; };
  u32 shift = 64 - 12, count = 0;
  Pool<Entry> entries { 1 << 12 };
  Entry& find(u32 a, u32 b) const {
    for (u32 n = ((u64)a << 32 | b) * 0x9e3779b97f4a7c15 >> shift;; n = (n + 1) & (entries.limit - 1))
      if (Entry& e = entries[n]; !e.a || (e.a == a && e.b == b)) return e;
  }
  // Valid until the next one is added.
  u32& at(u32 a, u32 b) {
    if (2 * count > entries.limit) {
      Pool<Entry> old = std::exchange(entries, Pool<Entry>(2 * entries.limit));
      for (shift--; Entry& e : span(old.items, old.limit)) if (e.a) find(e.a, e.b) = e;
      munmap(old.items, sizeof(Entry) * old.limit);
    }
    Entry& e = find(a, b);
    return count += !e.a, e.a = a, e.b = b, e.value;
  }
};
static void in_parallel(u32 count, auto work) {
  std::atomic<u32> next = 0;
  List<std::thread> threads;
  while (threads.size() < std::min(count, std::max(std::thread::hardware_concurrency(), 1u))) threads.emplace_back([&] { for (u32 n; (n = next++) < count;) work(n); });
  for (auto& thread : threads) thread.join();
}

// A value is a set of these bits, or an object with its kind in the lowest four. A mask has a bit for each kind too.

// As KINDS of facts.ts. Something OPAQUE may be any object or function, as far as tests go.
enum Kind : u32 { ACCESSOR, OBJECT, ARRAY, FUNCTION, MAP, SET, WEAK_MAP, WEAK_SET, REGEXP, PROMISE, GENERATOR, ASYNC_GENERATOR, ITERATOR, KNOWN_SYMBOL, OPAQUE };
constexpr u32 bit_of(u32 kind) { return 1 << (16 + kind); }
// As MAY of facts.ts. A foreign object is one that has escaped, or that the solver has never seen.
constexpr u32 UNDEFINED = 1, NUL = 2, NO = 4, YES = 8, HOLE = 16, INT = 32, DOUBLE = 64, STRING = 128, SYMBOL = 256, BIGINT = 512, FOREIGN_OBJECT = 1024, FOREIGN_FUNCTION = 2048, WORD = 4096;
// Only in a property: it may be missing, or unknown code may have made anything of it.
constexpr u32 ABSENT = 1 << 14, LOST = 1 << 15, IS_BITS = 1u << 31;
constexpr u32 NULLISH = UNDEFINED | NUL, BOOLEAN = NO | YES, NUMBER = INT | DOUBLE, FOREIGN = FOREIGN_OBJECT | FOREIGN_FUNCTION;
constexpr u32 PRIMITIVE = NULLISH | BOOLEAN | NUMBER | STRING | SYMBOL | BIGINT, ANY = PRIMITIVE | FOREIGN, EVERYTHING = ~IS_BITS;
constexpr u32 TRACKED = bit_of(OPAQUE + 1) - bit_of(OBJECT) - bit_of(KNOWN_SYMBOL), OBJECTS = TRACKED | FOREIGN, SYMBOLS = SYMBOL | bit_of(KNOWN_SYMBOL);
constexpr u32 VALUES = ANY | TRACKED | SYMBOLS, FUNCTIONS = bit_of(FUNCTION) | FOREIGN_FUNCTION;

// Keys and other names

typedef u32 Key;
constexpr u32 INDEXES = 8;
enum : Key {
  // What is stored under a key that is not known, and all that such a key may find. The spreads of a literal store under COPIED.
  SOME_ELEMENT = 1, SOME_KEY, COPIED, ALL_ELEMENTS, ALL_KEYS,
  FIRST_INDEX,
  // These are no properties. The contents are those of a collection, a promise or an iterator.
  CONTENTS = FIRST_INDEX + INDEXES, MAP_KEYS, RETURNED, SENT, AWAITED, ITERATED, CONVERTED, SERIALIZED, IRREGULAR, ELEMENTS, HOOKED, CONSULTED, IS_NAMESPACE,
  FIRST_NAME,
};
// The first letter of its text is "." for a string, "@" for a symbol, or that of a Link.
struct Name { const string* text; u32 node, strays; B is_private, is_hidden; };
struct Names : Pool<Name> {
  struct Shard { std::mutex lock; std::unordered_map<string, Key> numbers; } shards[256];
  // These depend on the order of the threads, so nothing else may depend on their order.
  std::atomic<Key> next = FIRST_NAME;
  Key of(const string& text) {
    Shard& shard = shards[std::hash<string>()(text) >> 24 & 255];
    std::lock_guard locked(shard.lock);
    auto [entry, is_new] = shard.numbers.try_emplace(text);
    if (is_new && (entry->second = next++) >= limit) fail("has no room");
    if (is_new) items[entry->second] = { &entry->first, 0, 0, text.starts_with(".__slot_private"), text.starts_with(".__slot_") };
    return entry->second;
  }
  // The text of a number is an element, and what only might be one is not known.
  Key key(const string& text) {
    if (text.size() == 1 && (u32)text[0] - '0' < INDEXES) return FIRST_INDEX + text[0] - '0';
    B is_number = text.find_first_not_of("0123456789.e+-") == text.npos && text.find_first_of("0123456789") < 2;
    if (is_number) return text[0] != '0' && text.size() < 16 && text.find_first_not_of("0123456789") == text.npos ? SOME_ELEMENT : SOME_KEY;
    return text == "NaN" || text == "Infinity" || text == "-Infinity" ? SOME_ELEMENT : of("." + text);
  }
};

// As in ir.ts.
enum { IS_ASYNC = 1, IS_GENERATOR = 2, IS_CLASS = 4, IS_DERIVED = 8, CONSTRUCTS = 16, IS_SLOPPY = 32, IS_SYSTEM = 64, RUNS_ONCE = 128, IS_ROOT = 256, IS_PACKED = 512 };
enum { X_SPECIAL, X_INTEGER, X_NUMBER, X_TEXT, X_LINK, X_FUNCTION, X_KEYS, X_CALL };
enum { SPREADS = 1, HAS_TARGET = 2, IS_COUNTED = 4, IS_UNARY = 8, IS_UPDATE = 16 };
struct Instr {
  u32 kind : 3, flags : 5, op : 24;
  i32 dst, x;
  u32 count;
  span<const i32> args() const { return { (const i32*)(this + 1), count }; }
};
struct Head { u32 id, name, flags, parent, captures, registers; i32 self, promise; u32 constants, blocks, instructions; };
struct BlockHead { u32 heat; i32 handler; u32 instructions, succs; };
struct Body;
struct Part {
  const u32* words;
  // Until the parts are linked. An operand has the position of a function's id here.
  List<Body> bodies;
  List<u32> mentioned;
  // The number of its first function.
  u32 first;
  span<const u32> ids() const { return { words + words[2], words[0] }; }
  const Head* head(u32 n) const { return (const Head*)(words + words[words[2] + words[0] + n]); }
  span<const u16> letters(u32 n) const { return { (const u16*)(words + words[4]) + words[words[3] + n], words[words[3] + n + 1] - words[words[3] + n] }; }
  string text(u32 n) const {
    string out;
    for (u16 c : letters(n)) c < 128 ? out += c : out += { (char)(0xe0 | c >> 12), (char)(128 | (c >> 6 & 63)), (char)(128 | (c & 63)) };
    return out;
  }
};
