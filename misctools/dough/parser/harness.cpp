// harness <parse|dump-nodes|dump-tokens|counts|fuzz> <iterations> <out> files...
#include <charconv>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <string>
#include <vector>
#include <fcntl.h>
#include <linux/perf_event.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>
#include "ctx.h"
extern "C" { u64 dough_counts[1 << 16], dough_hist[512 * 512]; extern const u32 dough_name_token, dough_number_token, dough_index, dough_per_token, dough_extra; void grow(Ctx *) { abort(); } }
static u32 decode(const u8 *p, int &n) { u8 c = *p; n = c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : c >= 0xc0 ? 2 : 1; u32 v = c & (0xff >> (n + 1)); for (int i = 1; i < n; i++) { if ((p[i] & 0xc0) != 0x80) { n = 1; return 0xfffd; } v = v << 6 | (p[i] & 63); } return v; }
static bool is_eol(u32 c) { return c == 0x2028 || c == 0x2029; }
static bool is_blank(u32 c) { return c == 0xa0 || c == 0xfeff || c == 0x1680 || (c >= 0x2000 && c <= 0x200a) || c == 0x202f || c == 0x205f || c == 0x3000; }
u64 foreign_name(Ctx *c) {
  for (const u8 *from = c->cur;;) {
    u8 b = *c->cur; int n;
    if (isalnum(b) || b == '_' || b == '$') c->cur++;
    else if (b == '\\') { c->cur++; if (*c->cur == 'u' && c->cur[1] == '{') { while (*c->cur && *c->cur != '}') c->cur++; if (*c->cur) c->cur++; } }
    else if (b >= 0x80) { u32 v = decode(c->cur, n); if (c->cur > from && (is_eol(v) || is_blank(v))) break; c->cur += n; }
    else break;
  }
  c->tok = dough_name_token; return 0;
}
u64 foreign_wide_trivia(Ctx *c) { int n; u32 v = decode(c->cur, n); if (!is_eol(v) && !is_blank(v)) return 0; if (!dough_index) c->flags |= is_eol(v); c->cur += n; return 1; }
u64 foreign_wide_eol(Ctx *c) { int n; return is_eol(decode(c->cur, n)); }
u64 foreign_legal(Ctx *c) { c->legal++; return 0; }
u64 foreign_pragma(Ctx *c) {
  for (const char *p : {"__PURE__", "jsx", " sourceMappingURL="}) if (!strncmp((const char *)c->cur, p, strlen(p))) { c->pragmas++; if (*p == '_') { if (dough_index) c->state[7] = u64(c->cur); else c->flags |= 4; } }
  return 0;
}
u64 foreign_number(Ctx *c) {
  const char *s = (const char *)c->start, *e = (const char *)c->cur; std::string clean;
  if (memchr(s, '_', e - s)) { for (; s < e; s++) if (*s != '_') clean += *s; s = clean.data(); e = s + clean.size(); }
  int radix = s[0] != '0' || e - s < 2 ? 10 : (s[1] | 32) == 'x' ? 16 : (s[1] | 32) == 'o' ? 8 : (s[1] | 32) == 'b' ? 2 : 10;
  if (radix != 10) s += 2; else if (s[0] == '0' && e - s > 1 && strspn(s, "01234567") >= size_t(e - s)) radix = 8;
  if (radix == 10) { std::from_chars(s, e, c->number); return 0; }
  u64 v = 0; double big = 0;
  for (const char *q = s; q < e; q++) { int d = *q <= '9' ? *q - '0' : (*q | 32) - 'a' + 10; v = v * radix + d; big = big * radix + d; }
  c->number = big < 1.8e19 ? double(v) : big; return 0;
}
u64 foreign_gap(Ctx *c) { for (const u8 *p = (const u8 *)c->flags; p < c->start; p++) { int n; if (*p == 10 || *p == 13 || (*p == 0xe2 && is_eol(decode(p, n)))) return 1; } return 0; }
u64 foreign_dump(Ctx *c) { u64 bits = 0; if (c->tok == dough_number_token) memcpy(&bits, &c->number, 8); u32 r[5] = {u32(c->start - c->base), u32(c->cur - c->base), u32(c->tok | (dough_index ? foreign_gap(c) : c->flags & 1) << 8), u32(bits), u32(bits >> 32)}; memcpy(c->dump, r, 20); c->dump += 5; return 0; }
static u8 *aligned4g(size_t n) { static u64 next = 0x100000000000; u8 *p = (u8 *)mmap((void *)next, n, 3, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED | MAP_NORESERVE, -1, 0); next += 1ull << 32; if (p == MAP_FAILED) abort(); return p; }
static int counter(u64 config, int group) { perf_event_attr a{}; a.type = PERF_TYPE_HARDWARE; a.size = sizeof a; a.config = config; a.exclude_kernel = 1; a.disabled = group < 0; a.read_format = PERF_FORMAT_GROUP; return syscall(SYS_perf_event_open, &a, 0, -1, group, 0); }
static size_t tape_size(size_t n) { return (n * dough_per_token + dough_extra) * 12; }
// The source with its 64 zero bytes and the tape both end at a page that cannot be touched. A hang ends in SIGALRM.
static int fuzz(int iterations, const char *out, const char *seeds) {
  const size_t room = 64 << 20; u8 *text = aligned4g(room + 4096), *tape = aligned4g(room * 8 + 4096), *index = aligned4g(room); static u32 no_regex[1] = {~0u};
  mprotect(text + room, 4096, PROT_NONE); mprotect(tape + room * 8, 4096, PROT_NONE);
  std::vector<std::string> small; { FILE *f = fopen(seeds, "rb"); u32 n; while (fread(&n, 4, 1, f)) { std::string s(n, 0); (void)!fread(s.data(), 1, n, f); small.push_back(s); } }
  int last = open(out, O_RDWR | O_CREAT | O_TRUNC, 0644); (void)!ftruncate(last, 4096); u8 *shown = (u8 *)mmap(0, 4096, 3, MAP_SHARED, last, 0); long runs = 0, parsed = 0;
  u8 *first = aligned4g(8192); mprotect(first + 4096, 4096, PROT_NONE);
  auto one = [&](std::string s) {
    bool hashbang = s.size() < 4000 && !s.compare(0, 2, "#!"); if (hashbang) s.insert(2, 4032 - s.size(), 'x'); // only offset 0 has one
    size_t n = s.size(); u8 *at = hashbang ? first : text + room - 64 - (dough_index ? (n + 63) / 64 * 64 : n); memcpy(at, s.data(), n); memset(at + n, 0, hashbang ? 64 : text + room - at - n);
    u32 keep = n < 4000 ? n : 4000; memcpy(shown, &keep, 4); memcpy(shown + 4, s.data(), keep);
    Ctx c{}; c.cur = c.start = c.base = at; c.end = at + n; c.out_end = tape + room * 8; c.out = c.out_base = c.out_end - tape_size(n); c.stack_limit = (u8 *)&c - (7 << 20); c.oracle = no_regex; c.index = (u64 *)index; c.self = &c;
    long error = dough_run(&c); parsed += !error; runs++;
    if (c.cur > c.end || (!error && (c.out < c.out_base || c.out > c.out_end))) abort();
  };
  u64 seed = 88172645463325252ull; auto next = [&] { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; return seed; };
  alarm(8);
  for (auto &s : small) { one(s); if (s.size() < 200) for (size_t n = 0; n < s.size(); n++) { one(s.substr(0, n)); one(s.substr(n)); std::string z = s; z[n] = 0; one(z); z.resize(n + 1); one(z); } }
  for (auto &s : small) if (s.size() < 24) for (size_t n = 1; n <= s.size(); n++) { std::string big, unit = s.substr(0, n); for (int k = 0; k < (n < 4 || n == s.size() ? 150000 : 300); k++) big += unit; one(big); }
  for (int i = 0; i < iterations; i++) {
    std::string s = small[next() % small.size()];
    for (int k = next() % 4; k >= 0; k--) {
      const std::string &other = small[next() % small.size()]; size_t at = next() % (s.size() + 1), from = next() % (other.size() + 1);
      switch (next() % 5) {
        case 0: s.insert(at, other.substr(from, next() % 12)); break;
        case 1: s.erase(at, next() % 6); break;
        case 2: s.insert(at, 1, "\0\\`$\"'/*{}()[]\n\r\xe2\x80\xa8#@._e0"[next() % 25]); break;
        case 3: s = s.substr(0, at) + other.substr(from); break;
        case 4: s.resize(at); break;
      }
    }
    one(s);
  }
  printf("{\"runs\":%ld,\"parsed\":%ld}\n", runs, parsed); return 0;
}
int main(int argc, char **argv) {
  if (!strcmp(argv[1], "fuzz")) return fuzz(atoi(argv[2]), argv[3], argv[4]);
  std::string mode = argv[1]; int iterations = atoi(argv[2]); FILE *out = fopen(argv[3], "wb");
  int group = counter(PERF_COUNT_HW_CPU_CYCLES, -1); counter(PERF_COUNT_HW_INSTRUCTIONS, group); counter(PERF_COUNT_HW_BRANCH_MISSES, group); counter(PERF_COUNT_HW_BRANCH_INSTRUCTIONS, group);
  ioctl(group, PERF_EVENT_IOC_ENABLE, PERF_IOC_FLAG_GROUP);
  for (int f = 4; f < argc; f++) {
    int fd = open(argv[f], O_RDONLY); struct stat st; fstat(fd, &st); size_t n = st.st_size;
    u8 *text = aligned4g(n + 4096), *tape = aligned4g(tape_size(n)), *index = aligned4g(n / 8 + 4096); if (read(fd, text, n) != ssize_t(n)) abort();
    std::vector<u32> regex(1 << 20, ~0u); if (FILE *r = fopen((std::string(argv[f]) + ".regex").c_str(), "rb")) (void)!fread(regex.data(), 4, regex.size() - 1, r);
    u32 *dump = mode == "dump-tokens" ? (u32 *)aligned4g(n * 20 + 4096) : nullptr;
    u64 best[5] = {0, ~0ull}, best_ns = ~0ull; Ctx c; long error = 0;
    for (int i = 0; i < iterations; i++) {
      c = Ctx{}; c.cur = c.start = c.base = text; c.end = text + n; c.out = c.out_base = tape; c.out_end = tape + tape_size(n); c.stack_limit = (u8 *)&c - (7 << 20); c.oracle = regex.data(); c.dump = dump; c.index = (u64 *)index; c.self = &c;
      c.state[1] = strstr(argv[f], ".mjs") != nullptr;
      u64 a[5], b[5]; timespec t0, t1; (void)!read(group, a, 40); clock_gettime(CLOCK_MONOTONIC, &t0);
      error = dough_run(&c);
      clock_gettime(CLOCK_MONOTONIC, &t1); (void)!read(group, b, 40);
      u64 ns = (t1.tv_sec - t0.tv_sec) * 1000000000ull + t1.tv_nsec - t0.tv_nsec; if (ns < best_ns) best_ns = ns;
      if (b[1] - a[1] < best[1]) for (int k = 1; k < 5; k++) best[k] = b[k] - a[k];
    }
    u64 hash = 0; for (u32 *p = (u32 *)tape; p < (u32 *)c.out; p++) hash = hash * 1099511628211ull + *p;
    printf("{\"file\":\"%s\",\"bytes\":%zu,\"error\":%ld,\"at\":%ld,\"ns\":%lu,\"cycles\":%lu,\"instructions\":%lu,\"misses\":%lu,\"branches\":%lu,\"nodes\":%ld,\"tape\":\"%lx\",\"lines\":%lu,\"count\":%lu,\"hash\":%lu}\n",
      argv[f], n, error, long(c.start - text), best_ns, best[1], best[2], best[3], best[4], long(c.out - tape) / 12, hash, c.state[0], c.state[3], c.state[4]);
    if (mode == "dump-nodes") fwrite(tape, 1, c.out - tape, out);
    if (mode == "dump-tokens") fwrite(dump, 4, c.dump - dump, out);
  }
  if (mode == "counts") { fwrite(dough_counts, 1, sizeof dough_counts, out); fwrite(dough_hist, 1, sizeof dough_hist, out); }
}
