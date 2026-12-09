// What SQLite needs of the C library. It runs in the sandbox too.
// What looks at 16 bytes at a time may look past the end of a block, but not past the end of the memory: see `extend`.
#include <wasm_simd128.h>
#include "libc.h"
typedef unsigned u32;
typedef unsigned long long u64;
typedef unsigned char u8;

static u32 same(const void *p, v128_t q) { return wasm_i8x16_bitmask(wasm_i8x16_eq(wasm_v128_load(p), q)); }

int memcmp(const void *a, const void *b, size_t n) {
  const u8 *x = a, *y = b;
  for (;; x += 16, y += 16, n -= 16) {
    u32 at = __builtin_ctz(~same(x, wasm_v128_load(y)));
    if (at >= n) return 0;
    if (at < 16) return x[at] - y[at];
  }
}

void *memchr(const void *s, int c, size_t n) {
  for (const u8 *p = s;; p += 16, n -= 16) {
    u32 at = __builtin_ctz(same(p, wasm_i8x16_splat(c)) | 1 << 16);
    if (at >= n) return 0;
    if (at < 16) return (void *)(p + at);
  }
}

static size_t before(const char *s, char a, char b) {
  for (const char *p = s;; p += 16) {
    u32 found = same(p, wasm_i8x16_splat(0)) | same(p, wasm_i8x16_splat(a)) | same(p, wasm_i8x16_splat(b));
    if (found) return p - s + __builtin_ctz(found);
  }
}

size_t strlen(const char *s) { return before(s, 0, 0); }

int strncmp(const char *a, const char *b, size_t n) {
  for (; n; a++, b++, n--) if (*a != *b || !*a) return (u8)*a - (u8)*b;
  return 0;
}

int strcmp(const char *a, const char *b) { return strncmp(a, b, -1); }

char *strchr(const char *s, int c) {
  s += before(s, c, c);
  return *s == (char)c ? (char *)s : 0;
}

char *strrchr(const char *s, int c) {
  for (const char *p = s + strlen(s); p >= s; p--) if (*p == (char)c) return (char *)p;
  return 0;
}

size_t strspn(const char *s, const char *set) {
  size_t n = 0;
  while (s[n] && strchr(set, s[n])) n++;
  return n;
}

size_t strcspn(const char *s, const char *set) {
  if (!set[0] || !set[1] || !set[2]) return before(s, set[0], set[0] ? set[1] : 0);
  size_t n = 0;
  while (!strchr(set, s[n])) n++;
  return n;
}

static void swap(u8 *a, u8 *b, size_t size) {
  for (u8 t; size--; a++, b++) t = *a, *a = *b, *b = t;
}

static void sink(u8 *all, size_t at, size_t n, size_t size, int (*order)(const void *, const void *)) {
  for (size_t child; (child = 2 * at + 1) < n; at = child) {
    if (child + 1 < n && order(all + child * size, all + (child + 1) * size) < 0) child++;
    if (order(all + at * size, all + child * size) >= 0) return;
    swap(all + at * size, all + child * size, size);
  }
}

void qsort(void *all, size_t n, size_t size, int (*order)(const void *, const void *)) {
  for (size_t i = n / 2; i--;) sink(all, i, n, size, order);
  while (n > 1) {
    swap(all, (u8 *)all + --n * size, size);
    sink(all, 0, n, size, order);
  }
}

#define ONE(f) IMPORT(f) double host_##f(double); double f(double x) { return host_##f(x); }
#define TWO(f) IMPORT(f) double host_##f(double, double); double f(double x, double y) { return host_##f(x, y); }
MATH(ONE, TWO)
double sqrt(double x) { return __builtin_sqrt(x); }
double trunc(double x) { return __builtin_trunc(x); }

IMPORT(mulHigh) u64 mulHigh(u64, u64);

void __multi3(u64 *result, u64 a, u64 aHigh, u64 b, u64 bHigh) {
  result[0] = a * b;
  result[1] = mulHigh(a, b) + a * bHigh + aHigh * b;
}

IMPORT(zoneOffset) int zoneOffset(time_t);

struct tm *localtime(const time_t *utc) {
  static struct tm t;
  time_t s = *utc + zoneOffset(*utc) + 719468ll * 86400;
  int days = s / 86400, era = days / 146097, ofEra = days % 146097;
  int year = (ofEra - ofEra / 1460 + ofEra / 36524 - ofEra / 146096) / 365;
  int fromMarch = ofEra - (365 * year + year / 4 - year / 100), month = (5 * fromMarch + 2) / 153;
  t.tm_sec = s % 60, t.tm_min = s / 60 % 60, t.tm_hour = s / 3600 % 24;
  t.tm_mday = fromMarch - (153 * month + 2) / 5 + 1;
  t.tm_mon = (month + 2) % 12;
  t.tm_year = era * 400 + year + (month > 9) - 1900;
  return &t;
}

// Blocks lie end to end. The free ones are in lists by their size, eight for each power of two, and never next to each other.
// Small ones are kept as they are until memory is short.
typedef struct Block Block;
struct Block { u32 sizeBefore, size; Block *next, *previous; };
enum { FREE = 1, AFTER_FREE = 2, HEAD = 8, LARGEST_KEPT = 1024, PAGE = 65536 };
static u32 powers, parts[32], keptBytes;
static Block *lists[32][8], *kept[LARGEST_KEPT / 8 + 1], *end;
extern u8 __heap_base;

static u32 sizeOf(Block *b) { return b->size & ~7u; }
static Block *after(Block *b) { return (Block *)((u8 *)b + sizeOf(b)); }
static u32 powerOf(u32 size) { return 31 - __builtin_clz(size); }
static u32 partOf(u32 size) { return size >> (powerOf(size) - 3) & 7; }

static void take(Block *b) {
  u32 power = powerOf(sizeOf(b)), part = partOf(sizeOf(b));
  if (b->next) b->next->previous = b->previous;
  if (b->previous) b->previous->next = b->next;
  else if (!(lists[power][part] = b->next) && !(parts[power] &= ~(1u << part))) powers &= ~(1u << power);
  b->size &= ~FREE;
  after(b)->size &= ~AFTER_FREE;
}

static void give(Block *b) {
  if (after(b)->size & FREE) {
    take(after(b));
    b->size += sizeOf(after(b));
  }
  if (b->size & AFTER_FREE) {
    Block *before = (Block *)((u8 *)b - b->sizeBefore);
    take(before);
    before->size += sizeOf(b);
    b = before;
  }
  u32 size = sizeOf(b), power = powerOf(size), part = partOf(size);
  b->size |= FREE;
  after(b)->size |= AFTER_FREE;
  after(b)->sizeBefore = size;
  b->previous = 0;
  if ((b->next = lists[power][part])) b->next->previous = b;
  lists[power][part] = b;
  parts[power] |= 1u << part;
  powers |= 1u << power;
}

static void trim(Block *b, u32 size) {
  if (sizeOf(b) - size < sizeof(Block)) return;
  Block *rest = (Block *)((u8 *)b + size);
  rest->size = sizeOf(b) - size;
  b->size -= rest->size;
  give(rest);
}

static Block *find(u32 size) {
  size += (1u << (powerOf(size) - 3)) - 1;
  u32 power = powerOf(size), here = parts[power] & ~0u << partOf(size);
  if (!here) {
    u32 larger = powers & ~1u << power;
    if (!larger) return 0;
    here = parts[power = __builtin_ctz(larger)];
  }
  return lists[power][__builtin_ctz(here)];
}

static Block *extend(u32 size) {
  if (!end) end = (Block *)(((u32)&__heap_base + 7) & ~7u);
  u32 spare = end->size & AFTER_FREE ? end->sizeBefore : 0;
  u64 wanted = (u64)(u32)end + (spare > size ? 0 : size - spare) + 4 * PAGE, pages = wanted / PAGE, now = __builtin_wasm_memory_size(0);
  if (pages >= 65536 || (pages > now && __builtin_wasm_memory_grow(0, pages - now) == -1)) return 0;
  Block *b = end;
  end = (Block *)(__builtin_wasm_memory_size(0) * PAGE - 32);
  b->size += (u8 *)end - (u8 *)b;
  give(b);
  return (Block *)((u8 *)end - end->sizeBefore);
}

static u32 rounded(size_t n) { return n < 8 ? sizeof(Block) : (n + HEAD + 7) & ~7u; }

static __attribute__((noinline)) void *carve(u32 size) {
  Block *b = find(size);
  if (!b && keptBytes > 16 * PAGE) {
    for (u32 i = 0; i <= LARGEST_KEPT / 8; i++) for (Block *k; (k = kept[i]); give(k)) kept[i] = k->next;
    keptBytes = 0;
    b = find(size);
  }
  if (!b && !(b = extend(size))) return 0;
  take(b);
  trim(b, size);
  return &b->next;
}

EXPORT(malloc) void *malloc(size_t n) {
  if (n > 0x7fffff00) return 0;
  u32 size = rounded(n);
  Block *b = size <= LARGEST_KEPT ? kept[size / 8] : 0;
  if (!b) return carve(size);
  kept[size / 8] = b->next;
  keptBytes -= size;
  return &b->next;
}

EXPORT(free) void free(void *p) {
  if (!p) return;
  Block *b = (Block *)((u8 *)p - HEAD);
  u32 size = sizeOf(b);
  if (size > LARGEST_KEPT) return give(b);
  b->next = kept[size / 8];
  kept[size / 8] = b;
  keptBytes += size;
}

size_t malloc_usable_size(void *p) { return p ? sizeOf((Block *)((u8 *)p - HEAD)) - HEAD : 0; }

void *realloc(void *p, size_t n) {
  if (!p) return malloc(n);
  if (n > 0x7fffff00) return 0;
  Block *b = (Block *)((u8 *)p - HEAD), *next = after(b);
  u32 size = rounded(n);
  if (size > sizeOf(b) && next->size & FREE && sizeOf(b) + sizeOf(next) >= size) {
    take(next);
    b->size += sizeOf(next);
  }
  if (size <= sizeOf(b)) return trim(b, size), p;
  void *moved = malloc(n);
  if (moved) memcpy(moved, p, sizeOf(b) - HEAD), free(p);
  return moved;
}
