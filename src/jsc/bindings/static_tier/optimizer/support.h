// clang-format off
// Memory and text.

using u8 = uint8_t;
using u32 = uint32_t;
using u64 = uint64_t;
using i32 = int32_t;
using i64 = int64_t;
using std::optional, std::string_view;

[[noreturn]] inline void fail(const char* what, string_view text) {
  fprintf(stderr, "%s %.*s\n", what, (int)text.size(), text.data());
  _exit(1);
}

// All that is made for one function is freed at once, and has no destructor.
class Arena {
  // With that, each object is a chunk of its own.
  static constexpr size_t CHUNK = __has_feature(address_sanitizer) ? 0 : 1 << 16;
  void* last = nullptr;
  char *next = nullptr, *end = nullptr;
  [[gnu::noinline]] void grow(size_t size) {
    size = std::max(sizeof last + size, CHUNK);
    void** chunk = (void**)malloc(size);
    if (!chunk) fail("out of", "memory");
    *chunk = std::exchange(last, chunk);
    next = (char*)(chunk + 1), end = (char*)chunk + size;
  }

public:
  void* take(size_t size) {
    size = (size + 7) & -8;
    if (size > size_t(end - next)) grow(size);
    return std::exchange(next, next + size);
  }
  void clear() {
    while (last) free(std::exchange(last, *(void**)last));
    next = end = nullptr;
  }
};
static constinit Arena arena;
struct InArena {
  static void* operator new(size_t size) { return arena.take(size); }
  static void operator delete(void*) {}
};

// A copy shares the items, so only one of the two may change.
template <typename T> class List {
  T* items = nullptr;
  int count = 0, room = 0;
  [[gnu::noinline]] void grow(int least) {
    T* before = std::exchange(items, (T*)arena.take((room = std::max({least, 2 * room, 2})) * sizeof(T)));
    std::copy_n(before, count, items);
  }

public:
  List() = default;
  List(std::initializer_list<T> all) : items((T*)arena.take(all.size() * sizeof(T))), count(all.size()), room(count) { std::ranges::copy(all, items); }
  int size() const { return count; }
  bool empty() const { return !count; }
  T* begin() const { return items; }
  T* end() const { return items + count; }
  T& operator[](int n) const {
    if (u32(n) >= u32(count)) __builtin_trap();
    return items[n];
  }
  T& last() const { return (*this)[count - 1]; }
  // Adds items up to that one.
  T& reach(int n) {
    if (n >= room) grow(n + 1);
    while (count <= n) items[count++] = {};
    return (*this)[n];
  }
  void push(T item) {
    if (count == room) grow(count + 1);
    items[count++] = item;
  }
  T pop() {
    T item = last();
    return count--, item;
  }
  void shrink(int size) { count = size; }
  bool some(auto test) const { return std::any_of(begin(), end(), test); }
  bool every(auto test) const { return std::all_of(begin(), end(), test); }
  List filter(auto test) const {
    List passed;
    for (T item : *this)
      if (test(item)) passed.push(item);
    return passed;
  }
};

// The words of a line, which ends in a line feed.
struct Reader {
  const char* at;
  bool has_more() const { return *at != '\n'; }
  string_view word() {
    const char* from = at;
    while (*at != ' ' && *at != '\n') at++;
    return {from, std::exchange(at, at + (*at == ' '))};
  }
  // A dash alone is 0.
  int number() {
    bool is_negative = *at == '-';
    int n = 0;
    for (at += is_negative; *at != ' ' && *at != '\n'; at++) n = 10 * n + (*at - '0');
    at += *at == ' ';
    return is_negative ? -n : n;
  }
  // Goes on to the next line.
  string_view rest() {
    const char* from = at;
    while (has_more()) at++;
    return {from, at++};
  }
};

class Writer {
  char *start = nullptr, *at = nullptr, *end = nullptr;
  [[gnu::noinline]] void grow(size_t more) {
    size_t size = at - start, room = 2 * size + more + 4096;
    char* before = std::exchange(start, (char*)arena.take(room));
    at = std::copy_n(before, size, start), end = start + room;
  }
  void reserve(size_t more) {
    if (more > size_t(end - at)) grow(more);
  }
  void put(char c) { reserve(1), *at++ = c; }
  void put(string_view text) { reserve(text.size()), at = std::ranges::copy(text, at).out; }
  void put(int n) { reserve(11), at = std::to_chars(at, end, n).ptr; }

public:
  void operator()(auto... all) { (put(all), ...); }
  string_view text() const { return {start, at}; }
};
