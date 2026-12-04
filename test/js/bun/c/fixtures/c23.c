#include <stdarg.h>
#include <stdio.h>
#include <string.h>

[[maybe_unused]] static constexpr int count = 3;
constexpr long double half = 0.5L;
struct record { unsigned small : 3; __int128 large; };
constexpr struct record record = {5, (__int128)1 << 70};
static int sized[count * 2], by_member[record.small + (int)(record.large >> 69)];
static_assert(sizeof sized == 6 * sizeof(int));
static_assert(1'000'000 == 0xf'4240 && 0b1'0 == 2 && 0x0'e-0xe == 0, "separators");
static auto inferred = 1.5f;
thread_local int of_thread = 7;
alignas(64) static char aligned;
static double twice = half * 4;
static int *counter(void) { return &(static int){40}; }
static int *counter_of_thread(void) { return &(static thread_local int){50}; }

struct [[gnu::packed]] packed { char c; int i [[deprecated("no")]]; };
enum [[nodiscard]] small : unsigned char { none [[maybe_unused]], all = 255 };
[[noreturn, gnu::cold]] void exit(int);
[[__gnu__::__noinline__, vendor::unknown(1, [2], {3})]] static int * [[gnu::unused]] same(int *p [[maybe_unused]]) { return p; }

#define PAIR(T) struct pair_##T { T first, second; }
static PAIR(int) swap(PAIR(int) p) { return (PAIR(int)){p.second, p.first}; }
struct node { struct node *next; };
struct node { struct node *next; };

static int sum(...) {
  va_list list;
  va_start(list);
  int all = 0;
  for (int n; (n = va_arg(list, int));) all += n;
  va_end(list);
  return all;
}
static void say(int *p) { printf("cleanup %d\n", *p); }

static const unsigned char head[] = {
#embed __FILE__ limit(8) prefix('<', ) suffix(, '>', 0)
};
static const char nothing[] = {
#embed __FILE__ limit(0) if_empty('-', 0)
};
#if __has_embed(__FILE__) != __STDC_EMBED_FOUND__ || __has_embed("missing") || __has_embed(__FILE__ limit(0)) != 2
#error __has_embed
#endif
#if !true || false || 1'0 != 10 || u8'\0' - 1 < 0
#error #if
#endif
#if __has_c_attribute(fallthrough) != 202311L || !__has_c_attribute(gnu::packed) || __has_c_attribute(vendor::packed)
#error __has_c_attribute
#endif
#define TEXT(a, ...) #__VA_OPT__(a ## 1 __VA_ARGS__)
#define JOIN(...) a##__VA_OPT__()##b
#if 0
int skipped = 1'2; R"(
#endif
)"
#endif

%:define DIGRAPHS(a, b) %:a, a %:%: b
static int digraphs(void) <%
  int list<:2:> = <%1, 2%>;
  if (list<:0:>) <% return list<:1:>; %>
  return 0;
%>

static void names_of_old(void) {
  typedef int bool;
  enum { false = 4, true };
  bool thread_local = 2, constexpr = 3, nullptr = 6;
  struct { int alignas, static_assert; } s = {.alignas = 7, .static_assert = 8};
  printf("%d %d %d %d %d %d %d %d\n", (int)sizeof(bool), thread_local, constexpr, false, true, nullptr, s.alignas, s.static_assert);
}

int main(int argc, char **argv) {
  bool yes = 256, no = false;
  printf("%d %d %d %d\n", yes, no, _Generic(true, bool: 1, default: 0), (int)sizeof(bool));
  printf("%d %d %g %g %d %d\n", count, (int)sizeof by_member, inferred, twice, of_thread, (int)((size_t)&aligned % 64));
  ++*counter(), ++*counter_of_thread();
  printf("%d %d %d %d %d\n", *counter(), *counter_of_thread(), (int)sizeof(struct packed), (int)sizeof(enum small), (int)alignof(double));
  PAIR(int) p = swap((PAIR(int)){1, 2});
  printf("%d %d %d\n", p.first, p.second, sum(1, 2, 3, 0));

  auto text = "text";
  const auto wide = 1ull << 40;
  typeof(nullptr) null = nullptr;
  int *pointer = nullptr;
  typeof_unqual(const volatile int[2]) plain = {};
  plain[1] = 9;
  printf("%s %llu %d %d %d %d\n", text, wide, pointer == null, !same(argc ? nullptr : pointer),
         _Generic(null, void *: 1, typeof(nullptr): 2), plain[0] + plain[1]);
  printf("%d %d %d\n", _Generic(const int, int: 1, const int: 2), _Generic(u8'a', unsigned char: 1), '\x{41}' + '\o{1}');

  for (int round = 0; round < 2; round++) {
    alignas(64) int zeros[argc + 20] = {};
    printf("%d %d ", zeros[argc + 19], (int)((size_t)zeros % 64));
    memset(zeros, 1, sizeof zeros);
  }
  switch (argc) {
  case 1: [[fallthrough]];
  case 2: int declared = 5; printf("%d\n", declared);
  default:
  }
  {
    [[gnu::cleanup(say)]] int first = 1;
    [[gnu::cleanup(say)]] auto second = 2;
  }

  printf("%s %s [%s] [%s]\n", head, nothing, TEXT(x), TEXT(x, y,  z));
  int JOIN(1) = 12, café = 1;
  printf("%d %d %s %d %d\n", ab, café, DIGRAPHS(a, b), digraphs());
#define STRING(...) #__VA_ARGS__
  puts(STRING(<td width=100%> <: %:));
  puts(R"x(raw "\n )" 
text)x");
  names_of_old();
}
