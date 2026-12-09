// Included by the one C file that a program compiles to.

#define _GNU_SOURCE
#include <ctype.h>
#include <emmintrin.h>
#include <errno.h>
#include <fenv.h>
#include <math.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/random.h>
#include <time.h>
#include <ucontext.h>
#include <unistd.h>

typedef int8_t i8;
typedef uint8_t u8;
typedef int16_t i16;
typedef uint16_t u16;
typedef int32_t i32;
typedef uint32_t u32;
typedef int64_t i64;
typedef uint64_t u64;
typedef float f32;
typedef double f64;
typedef bool B;
// A pointer, or 0 undefined, 1 null, 2 false, 3 true, 4 hole. R is the same in storage.
typedef char* P;
typedef u32 R;
// An integer, or the minimum plus one of the codes above, 5 for NaN or 6 for -0. N32 is the same in storage.
typedef i64 N;
typedef i32 N32;
// Anything: a P, or the bits of a double plus 2^32.
typedef u64 V;

#define INLINE static inline __attribute__((always_inline))
#define OUTLINE static __attribute__((noinline))
#define PURE static __attribute__((pure))
#define COLD static __attribute__((noinline, cold))
#define LIKELY(x) __builtin_expect(!!(x), 1)
#define UNLIKELY(x) __builtin_expect(!!(x), 0)
#define UNREACHABLE() (CHECKING ? die("reached code that was inferred to be dead") : __builtin_trap())
#define UNTYPED(type, p) (((struct __attribute__((packed, may_alias)) { type v; }*)(p))->v)
#define SAFE 9007199254740991

COLD _Noreturn void die(const char* message) {
  fflush(stdout);
  fprintf(stderr, "fatal: %s\n", message);
  _exit(70);
}

INLINE f64 from_bits(u64 bits) { return __builtin_bit_cast(f64, bits); }
INLINE i64 f64_i64(f64 x) { return _mm_cvttsd_si64(_mm_set_sd(x)); }
INLINE f64 i64_f64(i64 x) { return x; }
INLINE P R_P(R x) { return (P)(u64)x; }
INLINE R P_R(P x) { return (u64)x; }
INLINE P B_P(B x) { return R_P(2 + x); }
INLINE B P_B(P x) { return x == (P)3; }
INLINE V P_V(P x) { return (V)x; }
INLINE P V_P(V x) { return (P)x; }
INLINE B P_is_ref(P x) { return (u64)x >= 16; }
INLINE B V_is_ref(V x) { return x - 16 < (1ul << 32) - 16; }
INLINE B V_is_number(V x) { return x >> 32; }
INLINE V f64_V(f64 x) {
  V v = __builtin_bit_cast(u64, x) + (1ul << 32);
  __builtin_assume(v >> 32);
  return v;
}
INLINE f64 V_f64(V x) { return from_bits(x - (1ul << 32)); }
INLINE V i64_V(i64 x) { return f64_V(x); }
INLINE i64 V_i64(V x) { return f64_i64(V_f64(x)); }
INLINE B N_is_int(N x) { return x >= INT64_MIN + 8; }
INLINE B N_is_number(N x) { return x >= INT64_MIN + 5; }
INLINE N i64_N(i64 x) {
  __builtin_assume(x >= INT64_MIN + 8);
  return x;
}
INLINE i64 N_i64(N x) { return x; }
INLINE N P_N(P x) { return INT64_MIN + (u64)x; }
INLINE P N_P(N x) { return R_P(x & 7); }
INLINE N N32_N(N32 x) { return LIKELY(x >= INT32_MIN + 8) ? x : INT64_MIN + (x & 7); }
INLINE N32 N_N32(N x) { return LIKELY(N_is_int(x)) ? x : INT32_MIN + (x & 7); }
static const f64 special_numbers[8] = { NAN, 0, 0, 1, NAN, NAN, -0.0 };
INLINE f64 N_f64(N x) { return LIKELY(N_is_int(x)) ? x : special_numbers[x & 7]; }
INLINE N f64_N(f64 x) { return x != x ? INT64_MIN + 5 : !x && signbit(x) ? INT64_MIN + 6 : f64_i64(x); }
INLINE V N_V(N x) { return N_is_number(x) ? f64_V(N_f64(x)) : x & 7; }
INLINE N V_N(V x) { return V_is_number(x) ? f64_N(V_f64(x)) : P_N(V_P(x)); }

INLINE i64 i64_min(i64 a, i64 b) { return a < b ? a : b; }
INLINE i64 i64_max(i64 a, i64 b) { return a > b ? a : b; }
INLINE i64 i64_mod(i64 a, i64 b) { return a % b; }
INLINE f64 f64_min(f64 a, f64 b) { return a < b ? a : b < a ? b : a != b ? NAN : signbit(a) ? a : b; }
INLINE f64 f64_max(f64 a, f64 b) { return a > b ? a : b > a ? b : a != b ? NAN : signbit(a) ? b : a; }
INLINE f64 f64_mod(f64 a, f64 b) {
  i64 x = f64_i64(a), y = f64_i64(b);
  return LIKELY(x > 0 && y > 0 && x == a && y == b) ? x % y : fmod(a, b);
}
// Small integer exponents go by squaring, to round as JavaScriptCore does.
static f64 f64_pow(f64 a, f64 b) {
  if (b != b || (fabs(a) == 1 && isinf(b))) return NAN;
  if (fabs(b) == 0.5 && a > 0) return b > 0 ? sqrt(a) : 1 / sqrt(a);
  if (b < 0 || b > 1000 || b != (int)b) return pow(a, b);
  f64 result = 1;
  for (int n = b; n; n >>= 1, a *= a)
    if (n & 1) result *= a;
  return result;
}
INLINE f64 round_half_up(f64 x) { return copysign(ceil(x) - (ceil(x) - 0.5 > x), x); }
INLINE i64 round_counter(i64 x) {
  if (LIKELY((u64)x + SAFE <= 2 * SAFE)) return x;
  if (llabs(x) >= 1l << 62) die("unsupported: an integer counter passed 2^62");
  return f64_i64(x);
}
COLD __attribute__((const)) i32 wrap_int32(f64 x) { return isfinite(x) ? (i64)fmod(x, 4294967296.0) : 0; }
INLINE i32 to_int32(f64 x) { return LIKELY(f64_i64(x) != INT64_MIN) ? f64_i64(x) : wrap_int32(x); }
INLINE i32 N_int32(N x) { return LIKELY(N_is_int(x)) ? x : (x & 7) == 3; }
INLINE f64 num_fround(f32 x) { return x; }
INLINE i64 num_imul(u32 a, u32 b) { return (i32)(a * b); }
INLINE i64 num_clz(u32 x) { return x ? __builtin_clz(x) : 32; }

#include "heap.h"
#include "text.h"

// Values whose type is not known at compile time

static B throwing;
static V thrown;
COLD void type_error(P message);
COLD __attribute__((noreturn)) void uncaught(void);

INLINE i64 num_clamp(f64 x) { return fabs(x) < MAX_LENGTH ? (i64)x : x > 0 ? MAX_LENGTH : x < 0 ? -MAX_LENGTH : 0; }
INLINE u32 tag_of(V v) { return V_is_number(v) ? 5 : v < 16 ? v : TAG(v); }
INLINE B f64_truthy(f64 x) { return x < 0 || x > 0; }
INLINE B N_truthy(N x) { return N_is_int(x) ? x != 0 : (x & 7) == 3; }
INLINE B P_truthy(P p) { return P_is_ref(p) ? TAG(p) != STRING_TAG || LEN(p) : P_B(p); }
INLINE B V_truthy(V v) { return V_is_number(v) ? f64_truthy(V_f64(v)) : P_truthy(V_P(v)); }
OUTLINE f64 other_to_number(V v) {
  if (v < 16) return special_numbers[v];
  if (!is_string(v)) die("unsupported: this conversion of an object to a number");
  return parse_number(V_P(v), true);
}
INLINE f64 to_number(V v) { return LIKELY(V_is_number(v)) ? V_f64(v) : other_to_number(v); }
INLINE f64 number_or_nan(V v) { return LIKELY(v) ? V_f64(v) : NAN; }
// Also makes property keys: a symbol passes through.
static P to_string(V v) {
  if (V_is_number(v)) return str_number(V_f64(v));
  if (v < 16) return str_ascii((const char*[]) { "undefined", "null", "false", "true" }[v]);
  retain(V_P(v));
  return V_P(v);
}
OUTLINE V add_slow(V a, V b) {
  if (!is_string(a) && !is_string(b)) return f64_V(to_number(a) + to_number(b));
  P x = to_string(a), y = to_string(b), sum = str_add(x, y);
  str_release(x);
  str_release(y);
  return P_V(sum);
}
INLINE V add_values(V a, V b) { return V_is_number(a) && V_is_number(b) ? f64_V(V_f64(a) + V_f64(b)) : add_slow(a, b); }
static inline B strict_equals(V a, V b) {
  if (V_is_number(a)) return V_is_number(b) && V_f64(a) == V_f64(b);
  return a == b || (is_string(a) && is_string(b) && str_equals(V_P(a), V_P(b)));
}
static B loose_equals(V a, V b) {
  if (a < 2 || b < 2) return a < 2 && b < 2;
  return is_string(a) && is_string(b) ? str_equals(V_P(a), V_P(b)) : to_number(a) == to_number(b);
}
INLINE i64 hash_value(V v) {
  if (V_is_number(v)) return f64_truthy(V_f64(v)) ? mix(v) : 0;
  return is_string(v) ? str_hash(V_P(v)) : mix(v);
}
INLINE u64 f64_index(f64 x) { return LIKELY(f64_i64(x) == x) ? f64_i64(x) : -1; }
INLINE u64 N_index(N x) { return x == INT64_MIN + 6 ? 0 : x; }
PURE u64 key_index(P key) {
  if (TAG(key) != STRING_TAG || LEN(key) - 1 >= 10 || (LEN(key) > 1 && str_code(key, 0) == '0')) return -1;
  u64 index = 0;
  for (u64 n = 0; n < LEN(key); n++) {
    u64 digit = str_code(key, n) - '0';
    if (digit > 9) return -1;
    index = index * 10 + digit;
  }
  return index < UINT32_MAX ? index : -1;
}
INLINE u64 V_index(V v) {
  if (LIKELY(V_is_number(v))) return f64_index(V_f64(v));
  if (v < 16) return -1;
  if (key_index(V_P(v)) == -1) die("unsupported: a computed name on an array or string");
  return key_index(V_P(v));
}

// Side tables hold the properties that have no fixed offset, in insertion order. A deleted entry has no key.

#define HOLE 4
typedef struct __attribute__((packed)) Entry { R key; V value; } Entry;
typedef struct Table { u32 length, capacity; R index; Entry entries[]; } Table;
typedef struct TableRef { R table; } TableRef;
#define TABLE(ref) ((Table*)R_P((ref)->table))
#define EACH_ENTRY(e, t) \
  if (t) \
    for (Entry* e = (t)->entries; e < (t)->entries + (t)->length; e++) \
      if (e->key)

INLINE u32 index_mask(Table* t) { return ~0u >> (__builtin_clz(t->capacity) - 1); }
static void index_insert(Table* t, Entry* e) {
  u32 *index = (u32*)R_P(t->index), at = hash_value(e->key);
  while (index[at & index_mask(t)]) at++;
  index[at & index_mask(t)] = P_R((P)e);
}
OUTLINE Entry* table_search(Table* t, P key) {
  if (!t || t->length <= 8) {
    EACH_ENTRY(e, t) if (strict_equals(e->key, P_V(key))) return e;
    return 0;
  }
  if (!t->index) {
    u64 bytes = 4 * (index_mask(t) + 1ul);
    t->index = P_R(memset(alloc(bytes), 0, bytes));
    EACH_ENTRY(e, t) index_insert(t, e);
  }
  for (u32 at = hash_value(P_V(key));; at++) {
    Entry* e = (Entry*)R_P(((u32*)R_P(t->index))[at & index_mask(t)]);
    if (!e || strict_equals(e->key, P_V(key))) return e;
  }
}
// Without computed keys, every key is in the image and compares by address.
INLINE Entry* table_find(Table* t, P key, B computed) {
  if (computed) return table_search(t, key);
  EACH_ENTRY(e, t) if (e->key == P_R(key)) return e;
  return 0;
}
// Where each field was last found.
static u32 table_hints[4096];
OUTLINE V table_get_slow(Table* t, P key, B computed, u32 hint) {
  Entry* e = table_find(t, key, computed);
  if (e) table_hints[hint] = e - t->entries;
  return e ? e->value : HOLE;
}
INLINE V table_get(TableRef* ref, P key, B computed, u32 hint) {
  Table* t = TABLE(ref);
  if (!t) return HOLE;
  u32 n = table_hints[hint];
  return LIKELY(n < t->length && t->entries[n].key == P_R(key)) ? t->entries[n].value : table_get_slow(t, key, computed, hint);
}
INLINE void table_dealloc(Table* t) {
  if (t && t->index) dealloc(R_P(t->index));
  if ((u64)t >= HEAP) dealloc((P)t);
}
OUTLINE void table_set(TableRef* ref, P key, B computed, V value) {
  Table* t = TABLE(ref);
  Entry* found = table_find(t, key, computed);
  if (found) {
    V old = found->value;
    found->value = value;
    return V_release(old, 0);
  }
  if (!t || t->length == t->capacity) {
    u64 capacity = 2;
    EACH_ENTRY(e, t) capacity += 2;
    Table* grown = (Table*)alloc(sizeof(Table) + capacity * sizeof(Entry));
    *grown = (Table) { 0, capacity };
    EACH_ENTRY(e, t) grown->entries[grown->length++] = *e;
    table_dealloc(t);
    ref->table = P_R((P)(t = grown));
  }
  retain(key);
  t->entries[t->length++] = (Entry) { P_R(key), value };
  if (t->index) index_insert(t, &t->entries[t->length - 1]);
}
static void table_delete(TableRef* ref, V name) {
  P key = to_string(name);
  Entry* e = table_search(TABLE(ref), key);
  str_release(key);
  if (!e) return;
  str_release(R_P(e->key));
  e->key = 0;
  V_release(e->value, 0);
}
static void table_free(TableRef* ref, int depth) {
  Table* t = TABLE(ref);
  EACH_ENTRY(e, t) {
    str_release(R_P(e->key));
    V_release(e->value, depth);
  }
  table_dealloc(t);
}
INLINE void table_visit(TableRef* ref, void visit(P)) {
  EACH_ENTRY(e, TABLE(ref)) if (V_is_ref(e->value)) visit(V_P(e->value));
}

// Reflection, for the classes that are accessed by computed key or enumerated.

enum { REP_B, REP_R, REP_i32, REP_N32, REP_i64, REP_N, REP_f64, REP_V };
typedef struct Member { R key; u32 offset; u8 rep; B enumerable, writable, accessor; } Member;
typedef struct Description {
  const Member* members;
  // The keys of built-in prototypes. Their values are not compiled in.
  const R* builtins;
  R proto;
  u32 table;
  B error;
} Description;
static const Description descriptions[TAG_COUNT];
#define DESCRIPTION(o) (&descriptions[TAG(o)])

static V member_get(P o, const Member* m) {
  if (m->accessor) die("unsupported: a computed access to an accessor");
  o += m->offset;
  switch (m->rep) {
  case REP_B: return 2 + *o;
  case REP_R: return UNTYPED(R, o);
  case REP_i32: return i64_V(UNTYPED(i32, o));
  case REP_N32: return N_V(N32_N(UNTYPED(N32, o)));
  case REP_f64: return f64_V(UNTYPED(f64, o));
  case REP_V: return UNTYPED(V, o);
  }
  return N_V(UNTYPED(N, o));
}
static void member_set(P o, const Member* m, V value) {
  V old = member_get(o, m);
  o += m->offset;
  switch (m->rep) {
  case REP_B: *o = value == 3; break;
  case REP_R: UNTYPED(R, o) = value; break;
  case REP_i32:
  case REP_N32: UNTYPED(N32, o) = N_N32(V_N(value)); break;
  case REP_f64: UNTYPED(f64, o) = V_f64(value); break;
  case REP_V: UNTYPED(V, o) = value; break;
  default: UNTYPED(N, o) = V_N(value);
  }
  V_release(old, 0);
}
static const Member* find_member(P o, P key) {
  for (const Member* m = DESCRIPTION(o)->members; m->key; m++)
    if (strict_equals(m->key, P_V(key))) return m;
  return 0;
}
INLINE Table* table_of(P o) { return DESCRIPTION(o)->table ? TABLE((TableRef*)(o + DESCRIPTION(o)->table)) : 0; }
static V lookup(P o, V name, B own, B presence) {
  P key = to_string(name);
  V value = HOLE;
  for (; o && value == HOLE; o = own ? 0 : R_P(DESCRIPTION(o)->proto)) {
    const Member* m = find_member(o, key);
    Entry* e = m ? 0 : table_search(table_of(o), key);
    value = m ? (presence && m->accessor ? 0 : member_get(o, m)) : e ? e->value : HOLE;
    for (const R* builtin = DESCRIPTION(o)->builtins; !own && value == HOLE && *builtin; builtin++) {
      if (!strict_equals(*builtin, P_V(key))) continue;
      if (!presence) die("unsupported: a computed read of a member of a built-in prototype");
      value = 0;
    }
  }
  str_release(key);
  return value;
}
OUTLINE V reflect_get(P o, V name, B known_own) {
  V value = lookup(o, name, known_own, false);
  if (known_own && value == HOLE) die("unsupported: a property was deleted while a built-in was walking the object");
  return value == HOLE ? 0 : value;
}
OUTLINE B reflect_has(P o, V name, B own) { return lookup(o, name, own, true) != HOLE; }
static B key_is(P key, const char* name) {
  if (TAG(key) != STRING_TAG || LEN(key) != strlen(name)) return false;
  for (u64 n = 0; name[n]; n++)
    if (str_code(key, n) != name[n]) return false;
  return true;
}
OUTLINE void reflect_set(P o, V name, V value) {
  P key = to_string(name);
  const Member *own = find_member(o, key), *m = own;
  P holder = o;
  while (!m && DESCRIPTION(holder)->proto) m = find_member(holder = R_P(DESCRIPTION(holder)->proto), key);
  if (m ? !m->writable : *DESCRIPTION(holder)->builtins && key_is(key, "__proto__")) die("unsupported: a computed store to an accessor or read-only property");
  if (own) member_set(o, own, value);
  else table_set((TableRef*)(o + DESCRIPTION(o)->table), key, true, value);
  str_release(key);
}
static B is_enumerable(P o, P key) { return !DESCRIPTION(o)->error || !(key_is(key, "message") || key_is(key, "cause")); }
static void copy_property(P to, P from, R key, V value) {
  if (value == HOLE || !is_enumerable(from, R_P(key))) return;
  if (V_is_ref(value)) retain(V_P(value));
  reflect_set(to, key, value);
}
OUTLINE void reflect_copy(P to, P from) {
  for (const Member* m = DESCRIPTION(from)->members; m->key; m++)
    if (m->enumerable) copy_property(to, from, m->key, member_get(from, m));
  EACH_ENTRY(e, table_of(from)) copy_property(to, from, e->key, e->value);
}
static int by_index(const void* a, const void* b) { return key_index(R_P(UNTYPED(R, a))) < key_index(R_P(UNTYPED(R, b))) ? -1 : 1; }
static void add_key(P out, P receiver, P holder, P key, B indices) {
  if (TAG(key) != STRING_TAG || (key_index(key) != -1) != indices || !is_enumerable(holder, key)) return;
  for (; receiver != holder; receiver = R_P(DESCRIPTION(receiver)->proto))
    if (reflect_has(receiver, P_V(key), true)) return;
  retain(key);
  array_reserve(out, LEN(out) + 1, 4);
  UNTYPED(R, DATA(out) + 4ul * LEN(out)++) = P_R(key);
}
OUTLINE void reflect_keys(P out, P receiver, B inherited) {
  for (P o = receiver; o; o = inherited ? R_P(DESCRIPTION(o)->proto) : 0) {
    for (int indices = 1; indices >= 0; indices--) {
      u64 start = LEN(out);
      for (const Member* m = DESCRIPTION(o)->members; m->key; m++)
        if (m->enumerable) add_key(out, receiver, o, R_P(m->key), indices);
      EACH_ENTRY(e, table_of(o)) add_key(out, receiver, o, R_P(e->key), indices);
      if (indices && LEN(out) > start) qsort(DATA(out) + 4 * start, LEN(out) - start, 4, by_index);
    }
  }
}

// The process

static int argument_count;
static char** arguments;
static i64 sys_argc(void) { return argument_count; }
static P sys_arg(i64 n) { return str_decode((u8*)arguments[n], strlen(arguments[n])); }
static void sys_write(int fd, P s) {
  u64 length;
  char* bytes = str_encode(s, &length);
  fwrite(bytes, 1, length, fd == 1 ? stdout : stderr);
  fflush(stdout);
  dealloc(bytes);
}
static int read_error;
static P sys_read_error(void) { return str_ascii(strerrorname_np(read_error) ?: "UNKNOWN"); }
static P sys_read(P path) {
  u64 length;
  char* name = str_encode(path, &length);
  errno = EINVAL;
  FILE* file = strlen(name) == length ? fopen(name, "rb") : 0;
  read_error = errno;
  dealloc(name);
  if (!file) return 0;
  Vector bytes = { 0 };
  for (length = 0; length == bytes.capacity * 4; length += fread((u8*)bytes.items + length, 1, bytes.capacity * 4 - length, file)) vector_grow(&bytes);
  read_error = errno;
  P s = ferror(file) ? 0 : str_decode((u8*)bytes.items, length);
  fclose(file);
  free(bytes.items);
  return s;
}
static f64 started;
static f64 sys_clock(B monotonic) {
  struct timespec now;
  clock_gettime(monotonic ? CLOCK_MONOTONIC : CLOCK_REALTIME, &now);
  return now.tv_sec * 1e3 + now.tv_nsec / 1e6 - monotonic * started;
}
static f64 sys_random(void) {
  static u64 state;
  while (!state) getrandom(&state, 8, 0);
  state ^= state >> 12, state ^= state << 25, state ^= state >> 27;
  return (state * 0x2545f4914f6cdd1d >> 11) * 0x1p-53;
}
static _Noreturn void sys_exit(int code) {
  if (getenv("BUN_STATIC_STATS")) fprintf(stderr, "cycle collections: %lu\n", collections);
  exit(code);
}
COLD _Noreturn void sys_trap(P what) { die(str_encode(str_add(str_ascii("unsupported: "), what), &(u64) { 0 })); }

static void run(void);
static void release_roots(void);
static void start(void) {
  run();
#if CHECKING
  release_roots();
  for (u64 before = -1; HAS_CYCLES && before != live_allocations(); collect_cycles()) before = live_allocations();
  if (live_allocations()) die("memory leak");
#endif
  sys_exit(0);
}
static void on_fault(int, siginfo_t* info, void*) {
  if (STACK_BOTTOM - (u64)info->si_addr <= 1 << 20) die("unsupported: stack overflow");
}

__asm__(".data\n.balign 4096\nimage_bytes: .incbin \"image.bin\"\n.text");
extern char image_bytes[] __attribute__((visibility("hidden")));

int main(int argc, char** argv) {
  argument_count = argc;
  arguments = argv;
  started = sys_clock(true);
  if (mmap((P)IMAGE, HEAP_END - IMAGE, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE | MAP_FIXED_NOREPLACE, -1, 0) != (P)IMAGE
    || mprotect((P)STACK_BOTTOM, HEAP_END - STACK_BOTTOM, PROT_READ | PROT_WRITE)
    || mremap(image_bytes, IMAGE_SIZE, IMAGE_SIZE, MREMAP_MAYMOVE | MREMAP_FIXED, IMAGE) != (P)IMAGE)
    die("cannot map the heap");
  static char signal_stack[1 << 16];
  sigaltstack(&(stack_t) { .ss_sp = signal_stack, .ss_size = sizeof signal_stack }, 0);
  sigaction(SIGSEGV, &(struct sigaction) { .sa_sigaction = on_fault, .sa_flags = SA_SIGINFO | SA_ONSTACK | SA_RESETHAND }, 0);
  // Objects on the stack need 32-bit addresses too.
  ucontext_t context;
  getcontext(&context);
  context.uc_stack = (stack_t) { .ss_sp = (P)STACK_BOTTOM, .ss_size = HEAP - STACK_BOTTOM };
  makecontext(&context, start, 0);
  setcontext(&context);
}
