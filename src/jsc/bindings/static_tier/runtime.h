// clang-format off
// BunStaticTier.cpp includes this once for each value of CHECKING. primitives.ts has the paths that are generated in line.

INLINE f64 from_bits(u64 bits) { return __builtin_bit_cast(f64, bits); }
#if CPU(X86_64)
INLINE i64 f64_i64(f64 x) { return _mm_cvttsd_si64(_mm_set_sd(x)); }
#else
INLINE i64 f64_i64(f64 x) { return fabs(x) < 0x1p63 ? (i64)x : INT64_MIN; }
#endif
INLINE P R_P(R x) { return (P)(u64)x; }
INLINE R P_R(P x) { return (u64)x; }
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
INLINE N P_N(P x) { return INT64_MIN + (u64)x; }
INLINE N N32_N(N32 x) { return LIKELY(x >= INT32_MIN + 8) ? x : INT64_MIN + (x & 7); }
INLINE N32 N_N32(N x) { return LIKELY(N_is_int(x)) ? x : INT32_MIN + (x & 7); }
static const f64 special_numbers[8] = { NAN, 0, 0, 1, NAN, NAN, -0.0 };
INLINE f64 N_f64(N x) { return LIKELY(N_is_int(x)) ? x : special_numbers[x & 7]; }
INLINE N f64_N(f64 x) { return x != x ? INT64_MIN + 5 : !x && signbit(x) ? INT64_MIN + 6 : f64_i64(x); }
INLINE V N_V(N x) { return N_is_number(x) ? f64_V(N_f64(x)) : x & 7; }
INLINE N V_N(V x) { return V_is_number(x) ? f64_N(V_f64(x)) : P_N(V_P(x)); }

INLINE i64 i64_min(i64 a, i64 b) { return a < b ? a : b; }
INLINE i64 i64_max(i64 a, i64 b) { return a > b ? a : b; }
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
RARE __attribute__((const)) i32 wrap_int32(f64 x) { return isfinite(x) ? (i64)fmod(x, 4294967296.0) : 0; }
#define X(name) static f64 math_##name(f64 x) { return name(x); }
X(cbrt) X(sin) X(cos) X(tan) X(asin) X(acos) X(atan) X(sinh) X(cosh) X(tanh) X(exp) X(expm1) X(log) X(log2) X(log10) X(log1p)
#undef X
static f64 math_atan2(f64 y, f64 x) { return atan2(y, x); }
static f64 math_hypot(f64 x, f64 y) { return hypot(x, y); }
[[noreturn]] RARE void dead_code(void) { die("reached code that was inferred to be dead"); }

#include "heap.h"
#include "text.h"

// Values whose type is not known at compile time

INLINE i64 num_clamp(f64 x) { return fabs(x) < MAX_LENGTH ? (i64)x : x > 0 ? MAX_LENGTH : x < 0 ? -MAX_LENGTH : 0; }
INLINE B f64_truthy(f64 x) { return x < 0 || x > 0; }
OUTLINE f64 other_to_number(V v) {
  if (v < 16) return special_numbers[v];
  if (!is_string(v)) die("unsupported: this conversion of an object to a number");
  return parse_number(V_P(v), true);
}
INLINE f64 to_number(V v) { return LIKELY(V_is_number(v)) ? V_f64(v) : other_to_number(v); }
// Also makes property keys: a symbol passes through.
static P to_string(V v) {
  if (V_is_number(v)) return str_number(V_f64(v));
  if (v < 16) return str_ascii(std::array { "undefined", "null", "false", "true" }[v]);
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
static B loose_equals(V a, V b) {
  if (a < 2 || b < 2) return a < 2 && b < 2;
  return is_string(a) && is_string(b) ? str_equals(V_P(a), V_P(b)) : to_number(a) == to_number(b);
}
INLINE i64 hash_value(V v) {
  if (V_is_number(v)) return f64_truthy(V_f64(v)) ? mix(v) : 0;
  return is_string(v) ? str_hash(V_P(v)) : mix(v);
}

#include "object.h"

// The engine

static void host_number(f64 number) { mailbox().outgoing.append({ number }); }
static void host_text(P s) {
  Mailbox& box = mailbox();
  auto copy = [&] { return IS_WIDE(s) ? String(std::span((const char16_t*)DATA(s), LEN(s))) : String(std::span((const Latin1Character*)DATA(s), LEN(s))); };
  if ((u64)s < HEAP) return box.outgoing.append({ 0, box.constants.ensure(P_R(s), copy).iterator->value });
  if (LEN(s) < 1024) return box.outgoing.append({ 0, copy() });
  if (s != box.longString) {
    retain(s);
    if (P old = std::exchange(box.longString, s)) str_release(old);
    box.longText = copy();
  }
  box.outgoing.append({ 0, box.longText });
}
// The engine may destroy the buffer on any thread.
static RefPtr<JSC::ArrayBuffer> share_bytes(P bytes) {
  return JSC::ArrayBuffer::createFromBytes({ (const u8*)DATA(bytes), LEN(bytes) }, createSharedTask<void(void*)>([bytes](void*) {
    Locker locker(mailbox().lock);
    mailbox().releasedBytes.append(bytes);
  }));
}
static void host_bytes(P bytes) {
  retain(bytes);
  mailbox().outgoing.append({ .wrap = share_bytes, .bytes = bytes });
}
static void host_switch(void) {
  enterStack(&programStack, (u64)engineStack & -16, continueEngine);
  Locker locker(mailbox().lock);
  for (P bytes : std::exchange(mailbox().releasedBytes, {})) V_release(P_V(bytes), 0);
}
static f64 host_take_number(void) { return purify(mailbox().incoming[mailbox().taken++].number); }
static P host_take_text(void) {
  const String& text = mailbox().incoming[mailbox().taken++].text;
  if (text.isEmpty()) return EMPTY;
  P s = str_new(text.length(), !text.is8Bit());
  copy_bytes(DATA(s), text.is8Bit() ? (P)text.span8().data() : (P)text.span16().data(), text.sizeInBytes());
  return s;
}

// A key at or above HEAP is a string, so a new symbol goes behind the image, and is never freed.
static u64 symbol_bytes;
static P symbol_new(P example) {
  P symbol = (P)IMAGE + program.data_size + symbol_bytes;
  if (!(symbol_bytes % SEGMENT) && (symbol >= (P)CODE || mprotect(symbol, SEGMENT, PROT_READ | PROT_WRITE))) die("out of memory: too many symbols");
  symbol_bytes += 16;
  HEADER(symbol) = HEADER(example);
  return symbol;
}
// Null if that object of the image is no symbol, and undefined behind the last one.
static P symbol_at(P example, u64 n) {
  P o = R_P(((R*)R_P(program.objects))[n]);
  return !o || TAG(o) == TAG(example) ? o : (P)1;
}

// Buffers. These clamp their ranges, and take the length of any typed array for its number of bytes, which is no more.

static P bytes_text(P bytes, u64 from, u64 to, B utf8) {
  to = std::min<u64>(to, LEN(bytes));
  if (from >= to) return EMPTY;
  return utf8 ? str_decode((u8*)DATA(bytes) + from, to - from) : str_latin1(DATA(bytes) + from, to - from);
}
static i64 bytes_move(P target, u64 at, P source, u64 from, u64 to) {
  to = std::min<u64>(to, LEN(source));
  if (from >= to || at >= LEN(target)) return 0;
  u64 count = std::min(to - from, LEN(target) - at);
  memmove(DATA(target) + at, DATA(source) + from, count);
  return count;
}
static void bytes_fill(P bytes, u64 from, u64 to, u64 value) {
  to = std::min<u64>(to, LEN(bytes));
  if (from < to) memset(DATA(bytes) + from, value, to - from);
}
static i64 bytes_compare(P a, P b) {
  i64 order = (LEN(a) && LEN(b) ? memcmp(DATA(a), DATA(b), i64_min(LEN(a), LEN(b))) : 0) ?: (i64)LEN(a) - LEN(b);
  return (order > 0) - (order < 0);
}
static i64 bytes_write(P target, u64 at, P s) {
  if (!IS_WIDE(s)) return bytes_move(target, at, s, 0, LEN(s));
  u64 count = 0;
  for (; count < LEN(s) && at < LEN(target); count++) DATA(target)[at++] = str_code(s, count);
  return count;
}
// Step 0 starts a hash, 1 adds the bytes, and 2 writes the digest over them.
static void bytes_hash(P context, u64 size, u64 step, P bytes) {
  auto run = [&]<typename Context>(int (*start)(Context*), auto add, auto finish) {
    Context c;
    RELEASE_ASSERT(LEN(context) >= sizeof c && (step != 2 || LEN(bytes) == size));
    memcpy(&c, DATA(context), sizeof c);
    step == 0 ? start(&c) : step == 1 ? add(&c, DATA(bytes), LEN(bytes)) : finish((u8*)DATA(bytes), &c);
    memcpy(DATA(context), &c, sizeof c);
  };
  if (size == 16) run(MD5_Init, MD5_Update, MD5_Final);
  if (size == 20) run(SHA1_Init, SHA1_Update, SHA1_Final);
  if (size == 32) run(SHA256_Init, SHA256_Update, SHA256_Final);
  if (size == 64) run(SHA512_Init, SHA512_Update, SHA512_Final);
}
static P str_utf8(P s) {
  u8 all = IS_WIDE(s) ? 128 : 0;
  for (u64 n = 0; n < LEN(s); n++) all |= DATA(s)[n];
  if (all < 128) return retain(s), s;
  u64 length;
  char* bytes = str_encode(s, &length);
  P binary = str_latin1(bytes, length);
  dealloc(bytes);
  return binary;
}

// The process

static B sys_is_terminal(i64 fd) { return isatty(fd); }
static P sys_directory(void) {
  char path[PATH_MAX];
  return getcwd(path, sizeof path) ? str_decode((u8*)path, strlen(path)) : 0;
}
// In milliseconds. NaN where libc and the engine, which has tables of its own, are not known to agree.
static f64 sys_zone_offset(f64 time) {
  static const B agrees = [] {
    const char* zone = getenv("TZ");
    char path[PATH_MAX] = {};
    tzset();
    // The engine goes by the link's name, and a container may have another zone mounted over its UTC file.
    if (!zone) return readlink("/etc/localtime", path, sizeof path - 1) > 0 ? !strstr(path, "UTC") || !strcmp(tzname[0], "UTC") : errno == ENOENT;
    snprintf(path, sizeof path, "/usr/share/zoneinfo/%s", zone);
    return !strcmp(zone, "UTC") || (isASCIIUpper(*zone) && strchr(zone, '/') && !strchr(zone, '.') && !getenv("TZDIR") && !access(path, R_OK));
  }();
  if (!agrees || !(time >= 0 && time < 2e12)) return NAN;
  static struct { time_t second; f64 offset; } recent[7];
  time_t second = time / 1000;
  auto& entry = recent[second % 7];
  struct tm local;
  if (entry.second != second + 1) entry = { second + 1, localtime_r(&second, &local) && !(local.tm_gmtoff % 60) ? local.tm_gmtoff * 1000.0 : NAN };
  return entry.offset;
}
static i64 sys_argc(void) { return argumentCount; }
static P sys_arg(i64 n) { return str_decode((u8*)arguments[n], strlen(arguments[n])); }
static P sys_environment(i64 n) { return environ[n] ? str_decode((u8*)environ[n], strlen(environ[n])) : 0; }
static void assume_unset(P name) {
  char* bytes = str_encode(name);
  if (getenv(bytes)) die(str_encode(str_add(str_ascii("this program was built for an environment without "), name)));
  dealloc(bytes);
}
static void sys_write(int fd, P s) {
  u64 length;
  char* bytes = str_encode(s, &length);
  for (u64 at = 0; at < length;) {
    i64 written = write(fd, bytes + at, length - at);
    pollfd writable { fd, POLLOUT, 0 };
    if (written >= 0) at += written;
    else if (errno == EAGAIN) poll(&writable, 1, -1);
    else if (errno != EINTR) break;
  }
  dealloc(bytes);
}
static int read_error;
static P sys_read_error(void) { return str_ascii(Bun__errnoName(read_error) ?: "UNKNOWN"); }
static P sys_read(P path) {
  u64 length;
  char* name = str_encode(path, &length);
  errno = EINVAL;
  FILE* file = strlen(name) == length ? fopen(name, "rb") : 0;
  read_error = errno;
  dealloc(name);
  if (!file) return 0;
  Vector bytes = {};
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
  static u64 seed;
  while (!seed)
    if (syscall(SYS_getrandom, &seed, 8, 0) < 0 && errno != EINTR) die("unsupported: a kernel without getrandom");
  seed ^= seed >> 12, seed ^= seed << 25, seed ^= seed >> 27;
  return (seed * 0x2545f4914f6cdd1d >> 11) * 0x1p-53;
}
[[noreturn]] static void sys_exit(int code) {
  if (program.claims_acyclic && program.has_cycles) collect_cycles();
  if (getenv("BUN_STATIC_STATS")) fprintf(stderr, "cycle collections: %lu\n", collections);
  _exit(code);
}
[[noreturn]] RARE void sys_trap(P what) { die(str_encode(str_add(str_ascii("unsupported: "), what))); }

[[noreturn]] RARE void sys_broken(P rule) { die(str_encode(str_add(rule, str_ascii(" does not hold")))); }

// Every object in `gray` is garbage, so another one points at it. Following those pointers backward ends in a cycle.
static R *holders, holder;
static int by_address(const void* a, const void* b) { return (*(R*)a > *(R*)b) - (*(R*)a < *(R*)b); }
static void note_holder(P p) {
  R key = P_R(p), *found = (R*)bsearch(&key, gray.items, gray.length, 4, by_address);
  if (found) holders[found - gray.items] = holder;
}
static P class_name(P o) { return R_P(DESCRIPTIONS[TAG(o)].name); }
RARE void report_cycle(void) {
  if (!(holders = (R*)calloc(gray.length, 4))) die("out of memory");
  for (holder = 0; holder < gray.length; holder++) visit_children(R_P(gray.items[holder]), note_holder);
  u32 start = 0, shown = 0;
  for (u64 n = 0; n < gray.length; n++) start = holders[start];
  P path = class_name(R_P(gray.items[start]));
  for (u32 at = start; shown++ < 12;) {
    P parts[] = { class_name(R_P(gray.items[at = holders[at]])), str_ascii(" -> "), path };
    path = str_concat(3, parts);
    if (at == start) break;
  }
  die(str_encode(str_add(str_ascii("`acyclic` does not hold: "), path)));
}

static void start(void) {
  started = sys_clock(true);
  void** function = state.functions;
#define X(name, effects) *function++ = (void*)name;
  RUNTIME_FUNCTIONS(X)
#undef X
  std::ranges::fill(state.current, &no_page);
  state.next_collection = MIN_COLLECTION_PAGES;
  generated(program.run);
  if (CHECKING) {
    generated(program.release_globals);
    V_release(P_V(mailbox().longString), 0);
    for (u64 at = 0; at < symbol_bytes; at += 16) clear_any((P)IMAGE + program.data_size + at);
    for (R* o = (R*)R_P(program.objects); *o; o++) clear_any(R_P(*o));
    for (u64 before = -1; program.has_cycles && before != live_allocations(); collect_cycles()) before = live_allocations();
    if (live_allocations()) die("memory leak");
  }
  sys_exit(0);
}
