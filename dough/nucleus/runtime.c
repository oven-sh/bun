#define _GNU_SOURCE
#ifdef __aarch64__
#define BY_MACHINE(x64, arm64) arm64
#define BACK back,
#else
#define BY_MACHINE(x64, arm64) x64
#define BACK
#endif
#define PAUSE BY_MACHINE("pause", "isb")
#ifdef ADDITION // It can be compiled where the system has no headers.
#undef __STDC_HOSTED__
#define __STDC_HOSTED__ 0
typedef __INT8_TYPE__ int8_t; typedef __INT16_TYPE__ int16_t; typedef __INT32_TYPE__ int32_t; typedef __INT64_TYPE__ int64_t;
typedef __UINT8_TYPE__ uint8_t; typedef __UINT16_TYPE__ uint16_t; typedef __UINT32_TYPE__ uint32_t; typedef __UINT64_TYPE__ uint64_t;
typedef struct { long registers[BY_MACHINE(8, 22)]; int hasMask; unsigned long mask[16]; } sigjmp_buf[1];
struct timespec { long tv_sec, tv_nsec; };
enum { false, true, MADV_DONTNEED = 4, CLOCK_REALTIME = 0, CLOCK_MONOTONIC };
#define bool _Bool
#define INT32_MAX 2147483647
#define INT64_MIN (-9223372036854775807L - 1)
#pragma GCC visibility push(default)
extern void* stderr;
void *memcpy(void* restrict, const void* restrict, uint64_t), *memmove(void*, const void*, uint64_t), *memset(void*, int, uint64_t);
int memcmp(const void*, const void*, uint64_t), fprintf(void*, const char*, ...), madvise(void*, uint64_t, int), clock_gettime(int, struct timespec*), vfork(void);
uint64_t strlen(const char*);
__attribute__((noreturn)) void abort(void), siglongjmp(sigjmp_buf, int);
extern char** environ;
#pragma GCC visibility pop
#else
#include <dlfcn.h>
#include <elf.h>
#include <pthread.h>
#include <setjmp.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/auxv.h>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>
unsigned long number_in(const char*, char**, int) __asm__("strtoul"); // which the headers of glibc 2.38 turn into what older ones lack
#endif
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
typedef void* ptr;
typedef struct { ptr p; u32 len, cap; } Vec;
typedef struct { ptr p; i64 len; } Sl;
typedef Vec Vec16 __attribute__((aligned(16)));
typedef Sl Sl16 __attribute__((aligned(16)));
struct Fixed { u32 unused, len; };
struct Clo { u32 cid, origin; ptr code; };
typedef struct Cx Cx;
#define INLINE static inline __attribute__((always_inline))
#define SPAN_OF(words) (__builtin_ctzll(words) * 8 | (64 - __builtin_clzll(words) - __builtin_ctzll(words)) * 8 << 10)
#define NOINLINE static __attribute__((noinline))
#define COLD static __attribute__((noinline, cold))
struct Piece { u64 count; ptr* literals; u32 usableIn; }; // Has a bit for each kind of isolate that lacks nothing it names.
#ifdef __AVX2__
enum { CPU_NEEDED = 1 };
#else
enum { CPU_NEEDED = 0 };
#endif
struct Addition { u64 host, cpu, stages, before, count; const struct Kind* kinds; const u32* inOrder; void (*install)(Cx*); const struct Guest* const* guests; const struct Piece* pieces[]; };
// `from`: the first of the kinds, numbers of classes, stages and bytes for globals that it has been given. `count`: how many it takes.
struct Guest { u64 host; u32 from[4], count[4], texts; const struct Kind* kinds; ptr* text; void (*mark)(Cx*); ptr door; }; // `door` returns a closure
#ifdef __AT_ONCE__
#define REPEATED __attribute__((selectany)) // All say the same, so our compiler may look into it.
#else
#define REPEATED __attribute__((weak))
#endif
#if defined HOST || defined ADDITION // or GUEST, which is one
#define IS_HOST 1
#else
#define IS_HOST 0
#endif
#define ADDED_KINDS 4096
#define MORE_KINDS (IS_HOST * (ADDED_KINDS + 4096))
#define OFFERED __attribute__((visibility("default")))
#ifdef ADDITION
#ifdef PART
#define IN_PART(n) (PART == n)
#else
#define IN_PART(n) 1
#endif
#define FN
#define SHARED extern
#define IS(...)
#elif !defined PART
#define IN_PART(n) 1
#ifdef HOST
#define FN
#else
#define FN static
#endif
#define SHARED FN
#define IS(...) = __VA_ARGS__
#else
#define IN_PART(n) (PART == n)
#define FN
#if PART == 0
#define SHARED
#define IS(...) = __VA_ARGS__
#else
#define SHARED extern
#define IS(...)
#endif
#endif
#if __has_attribute(musttail) && __has_attribute(preserve_none)
#define JUMP __attribute__((musttail))
#define CASE __attribute__((preserve_none))
#endif
#if __STENCILS__ != 3
#undef __STENCILS__
#endif
#ifdef __STENCILS__ // bun/cc: the state of an interpreter lies where the stack ends between two cases, and the last one returns
ptr __above(u64, bool), __opens(u64), __bare(ptr);
#define ABOVE(T) ((sizeof(T) + 7 & -16) + 8)
#define STATE(T, isLent) ((T*)__above(ABOVE(T), isLent))
#define AMONG ptr none; (void)S
#define PASSED none
#define JUMP_IN JUMP
#define ENTRANCE(R, name, formal, actual) NOINLINE OURS R name##_bare formal; \
    FN OURS R name formal { return ((OURS R(*)formal)__bare(name##_bare)) actual; } NOINLINE OURS R name##_bare formal
#define OPENED(T) ptr none; __opens(ABOVE(T))
#else
#define STATE(T, isLent) given
#define AMONG
#define PASSED given
#define JUMP_IN
#define ENTRANCE(R, name, formal, actual) FN OURS R name formal
#define OPENED(T) T state, *given = &state
#endif
#ifndef HAS_BRAIDS
#define HAS_BRAIDS 0 // 2 with plaits
#endif
#if defined __STENCILS__ && defined __BRAIDS__ // or where the first argument points, as there can be calls in between
ptr __loose0(void), __loose1(void), __bare1(ptr), __bare2(ptr);
#define LOOSE_STATE(T, isLent) given
#define LOOSE_AMONG ptr none, inner; f64 nil; u64 by; int how = 0; __loose0()
#define LOOSE_PASSED given
#define LOOSE_ENTRANCE(R, name, formal, actual) FN OURS R name formal
#define LOOSE_OPENED(T) T state, *given = &state
#define LOOSE(braided, plain) braided
#define BELOW BY_MACHINE(8, -8) // arm64 has the address to return to in a register, or else in the first word of the frame
#define NOTE_BACK BY_MACHINE(, __asm__ volatile("mov %0,x30" : "=r"(S->back));)
#else
#undef __BRAIDS__
#undef __PLAITS__
#define LOOSE_STATE STATE
#define LOOSE_AMONG AMONG
#define LOOSE_PASSED PASSED
#define LOOSE_ENTRANCE ENTRANCE
#define LOOSE_OPENED OPENED
#define LOOSE(braided, plain) plain
#endif
#if __has_attribute(swiftcall) // the context has a register of its own, which calls leave alone
#define OURS __attribute__((swiftcall))
#define STAYS __attribute__((swift_context))
#define OFTEN(x, chance) __builtin_expect_with_probability(!!(x), 1, chance)
#else
#define OURS
#define STAYS
#define OFTEN(x, chance) (x)
#endif
#define UNLIKELY(x) __builtin_expect(!!(x), 0)
#define LIKELY(x) __builtin_expect(!!(x), 1)
//@types

// At once, whatever other threads do. The address is aligned. No earlier store gets behind a `give` or is dropped for one that is behind it.
// Our compiler knows the names. It merges these, moves loads, and makes them operands, but it does not repeat, split or widen them. Nor does it load a number twice.
#ifdef __AT_ONCE__
#define ONCE static __attribute__((noinline))
#define NUMBER(T, place) (place)
#else
#define ONCE INLINE
#define NUMBER(T, place) (*(volatile T*)&(place))
#endif
typedef u64 Two __attribute__((vector_size(16), aligned(16), may_alias));
#define ONCE_OF(n, T) typedef T __attribute__((may_alias)) Once##n; ONCE T __take##n(const void* p) { return *(const volatile Once##n*)p; } \
    ONCE void __give##n(void* p, T v) { BY_MACHINE(__atomic_signal_fence(__ATOMIC_RELEASE); *(volatile Once##n*)p = v, __atomic_store_n((Once##n*)p, v, __ATOMIC_RELEASE)); }
ONCE_OF(1, u8) ONCE_OF(2, u16) ONCE_OF(4, u32) ONCE_OF(8, u64) ONCE_OF(8p, ptr)
// x86-64 keeps loads, and stores, in order by itself.
#define FENCE(how) BY_MACHINE(__atomic_signal_fence, __atomic_thread_fence)(how)
#define COUNT_OF(threads) BY_MACHINE(threads, __atomic_load_n(&threads, __ATOMIC_ACQUIRE)) // Who finds none finds what they have written.
#ifdef __aarch64__ // Without LSE2 a pair has only been read at once if it can be written back.
SHARED bool g_hasPairs IS(0);
INLINE Two __take16(const void* p) {
    u64 a, b;
    u32 failed;
    if (g_hasPairs) __asm__ volatile("ldp %0,%1,%2" : "=&r"(a), "=r"(b) : "Q"(*(const Two*)p));
    else __asm__ volatile("1: ldxp %0,%1,%3; stxp %w2,%0,%1,%3; cbnz %w2,1b" : "=&r"(a), "=&r"(b), "=&r"(failed), "+Q"(*(Two*)p));
    return (Two){ a, b };
}
INLINE void __give16(void* p, Two v) {
    u64 a, b;
    if (g_hasPairs) __asm__ volatile("dmb ish; stp %1,%2,%0" : "=Q"(*(Two*)p) : "r"(v[0]), "r"(v[1]) : "memory");
    else __asm__ volatile("1: ldxp %0,%1,%2; stlxp %w0,%3,%4,%2; cbnz %w0,1b" : "=&r"(a), "=&r"(b), "+Q"(*(Two*)p) : "r"(v[0]), "r"(v[1]) : "memory");
}
#elif defined __clang__
ONCE_OF(16, Two)
#else
ONCE Two __take16(const void* p) { Two v; __asm__ volatile("movaps %1, %0" : "=x"(v) : "m"(*(const Two*)p)); return v; }
ONCE void __give16(void* p, Two v) { __asm__ volatile("movaps %1, %0" : "=m"(*(Two*)p) : "x"(v) : "memory"); }
#endif
// How many threads share the heap of the first.
SHARED u32 g_racing IS(0);
#define EITHER_WAY(to, from, size, step, ...) if ((u64)((char*)(to) - (char*)(from)) >= (size)) for (u64 i = 0; i < (size); i += step) { __VA_ARGS__ } \
    else for (u64 i = (size); i;) { i -= step; __VA_ARGS__ }
#define PIECES(n) if (piece == n) EITHER_WAY(to, from, size, n, __give##n(to + i, __take##n(from + i));)
INLINE void move_in_pieces(char* to, char* from, u64 size, u32 piece) { PIECES(16) PIECES(8) PIECES(4) PIECES(2) PIECES(1) }
// Upwards, as the tag comes last.
INLINE void zero(char* p, u64 n) {
    if (!THREADS || !COUNT_OF(g_racing) || ((u64)p | n) & 7) memset(p, 0, n);
    else for (char* end = p + n; p < end; p += 8) __give8(p, 0);
}

// -- values --

#define HEAD(p) (*(u32*)(p))
#define CID(p) ((u32)(u16)HEAD(p))
// Above the class there is 0, or else the class is the one that is `Badged`, and the tail is at least so long.
struct Badge { u16 cid, it; };
#define BADGE(p) (((struct Badge*)(p))->it)
#define SAYS(badge) ((badge) & 31)
#define SHED(p) (BADGE(p) = 0)
#define P_badgeOf(C, p) ((void)cx, BADGE(p))
#define P_award(C, p, badge) ((void)cx, (void)(BADGE(p) = SAYS(badge) <= FIXED_LEN(TAIL((C*)(p))) ? (badge) : 0))
#define AT_MOST(x, most) ({ u32 x_ = (x); x_ < (most) ? x_ : (most); })
#define FIXED_LEN(p) (((struct Fixed*)(p))->len)
#define FIXED_DATA(p) ((char*)(p) + 8)
// The C compiler cannot count from the end of the array, which would not keep it alive. Where it is `sealed`, the collector does not run.
enum { sealed = 0 };
#define HIDDEN(i) ({ i64 hidden_ = (i); if (!sealed) __asm__("" : "+r"(hidden_)); hidden_; })
#define TAIL(x) ((ptr)((char*)((x) + 1) - 8))
#define PURE_NAN __builtin_nan("")
#define INFINITY __builtin_inf()
#define IS_SAFE(x) ((u64)(((i64)(x) >> 53) + 1) <= 1)
#define TAG_I32 0xFFFE000000000000ull
#define TAG_F64 0x0002000000000000ull
#define PLAIN_IS_I32(x) ((x) >= TAG_I32)
#define IS_I32 PLAIN_IS_I32
#define IS_NUM(x) ((x) >= TAG_F64)
#define IS_CELL(x) (!((x) & (TAG_I32 | BY_MACHINE(2, 3) /* which an instruction has room for */)))
#define IS_CELL0(x) (!(((u64)(x) - 16) >> 48)) // all that is neither a number nor an address is below 16
#define BOX_I32(x) (TAG_I32 | (u32)(x))
#define SHL_u64(a, b) ((u64)(b) < 64 ? (u64)(a) << (b) : 0)
#define SHR_u64(a, b) ((u64)(b) < 64 ? (a) >> (b) : 0)
#define SHR_i64(a, b) ((a) >> ((u64)(b) < 64 ? (b) : 63))

INLINE u64 bits_of(f64 d) { union { f64 d; u64 u; } x = { .d = d }; return x.u; }
INLINE f64 f64_of(u64 u) { union { u64 u; f64 d; } x = { .u = u }; return x.d; }
INLINE f64 purified(f64 d) { return d == d ? d : PURE_NAN; }
#define TRUNCATED(d) ((i64)_mm_cvttsd_si64(_mm_set_sd(d))) // a cast is undefined for what does not fit
#define P_truncated(d) TRUNCATED(d)
INLINE u64 box_f64(f64 d) {
    i32 i = (i32)TRUNCATED(d);
    if (bits_of((f64)i) == bits_of(d)) return BOX_I32(i);
    return bits_of(d) + TAG_F64;
}
#if __has_attribute(preserve_all)
__attribute__((preserve_all))
#endif
COLD u64 rarely_box_f64(f64 d) { return box_f64(d); }
#ifdef SHARES_BUFFERS // the program can put any bits in a Float64Array
#define box_f64(d) box_f64(purified(d))
#define rarely_box_f64(d) rarely_box_f64(purified(d))
#define ANY(T) typedef T __attribute__((may_alias)) any_##T;
ANY(i8) ANY(u8) ANY(i16) ANY(u16) ANY(i32) ANY(u32) ANY(i64) ANY(u64) ANY(f32) ANY(f64)
#endif
INLINE u64 box_int(i64 x) { return LIKELY(x == (i32)x) ? BOX_I32(x) : bits_of((f64)x) + TAG_F64; }
INLINE u64 box_sum(i32 a, i32 b) { i32 r; return LIKELY(!__builtin_add_overflow(a, b, &r)) ? BOX_I32(r) : bits_of((f64)a + b) + TAG_F64; }
INLINE u64 box_difference(i32 a, i32 b) { i32 r; return LIKELY(!__builtin_sub_overflow(a, b, &r)) ? BOX_I32(r) : bits_of((f64)a - b) + TAG_F64; }
INLINE f64 unbox_f64(u64 x) { return IS_I32(x) ? (f64)(i32)x : f64_of(x - TAG_F64); }
INLINE i64 unbox_int(u64 x) { return IS_I32(x) ? (i64)(i32)x : (i64)f64_of(x - TAG_F64); }
INLINE bool f64_is_int(f64 d, f64 lo, f64 hi) { return d >= lo && d <= hi && (f64)BY_MACHINE((i64)d, TRUNCATED(d)) == d; }
INLINE bool f64_is_u64(f64 d) { return d >= 0 && d < 18446744073709551616.0 && (f64)(u64)d == d; }
INLINE bool any_is_int(u64 x, f64 lo, f64 hi) { return IS_NUM(x) && f64_is_int(unbox_f64(x), lo, hi); }
INLINE i64 floor_div(i64 a, i64 b) { i64 q = a / b; return q - ((a % b != 0) & ((a ^ b) < 0)); }
#if __has_attribute(preserve_all)
__attribute__((preserve_all))
#endif
NOINLINE __attribute__((const)) i32 to_int32_slow(f64 d) {
    u64 b = bits_of(d);
    i32 e = (i32)((b >> 52) & 0x7ff) - 1075;
    if (e >= 32 || e < 0) return 0;
    u32 m = (u32)(((b & 0xFFFFFFFFFFFFFull) | 0x10000000000000ull) << e);
    return (i32)(b >> 63 ? 0 - m : m);
}
INLINE i32 to_int32(f64 d) { i64 i = TRUNCATED(d); return LIKELY(i != INT64_MIN) ? (i32)i : to_int32_slow(d); }
FN bool str_same(ptr a, ptr literal);

FN void survive(void);
#ifndef TRAP_FORM
#define TRAP_FORM "%s"
#define TRAP_PARTS(n) traps[n]
#endif
FN void go_over(const char* host, const char* lastWords, uint64_t len, uint8_t code);
#if defined ADDITION || !defined NOTES_TRAPS && !defined HOST || defined BUN
#define WATCHES 0
#define GO_OVER(...) ((void)0)
#elif defined HOST
#define WATCHES 1
#define GO_OVER(...) go_over(0, __VA_ARGS__)
#else
#define WATCHES 1
#define GO_OVER(...) go_over(GOES_OVER, __VA_ARGS__)
#endif
#ifdef NOTES_TRAPS // The path of a file that is there. Only in a program that a host has compiled: see engine/host/guests.ts.
FN int open_notes(void);
#define NOTE_TRAP(...) ({ char line_[600] = "trap: "; int n_ = snprintf(line_ + 6, 594, __VA_ARGS__); if (n_ < 594 && dprintf(open_notes(), "%s", line_ + 6) == n_) GO_OVER(line_, n_ + 6, 134); })
#else
#define NOTE_TRAP(...)
#endif
COLD __attribute__((noreturn)) void trap(int n) {
    if (BESIDE) survive();
    NOTE_TRAP(TRAP_FORM "\n", TRAP_PARTS(n));
    fprintf(stderr, "trap: " TRAP_FORM "\n", TRAP_PARTS(n));
    abort();
}
COLD __attribute__((noreturn)) void fatal(const char* what) {
    if (BESIDE) survive();
    NOTE_TRAP("%s\n", what);
    fprintf(stderr, "trap: %s\n", what);
    abort();
}

// -- memory: the mechanism. The policy is lib/heap.ts, and README.md says what holds whatever it does --

#define LOW (1ull << 37)
#define TABLES (BY_MACHINE(3, 6) * LOW) // behind the cards and `TASKS`, for addresses of 47 bits, or 48
#define HEAP ((char*)(BY_MACHINE(2ull, 3ull) << 45)) // An emulator of arm64 puts libraries at 2^46, as Linux does with `ulimit -s unlimited`.
#define MAPPED (HEAP_SIZE + BLOCK)
#define HEAP_SIZE (1ull << 40)
#ifndef HEAP_END
#define HEAP_END HEAP_SIZE
#define DENSE (1ull << 34)
#define UNUSED PAGE
#define GRANTED(end)
#endif
// Blocks have 1 KB up to SMALL and 32 KB from there on. From DENSE on the system is asked for large pages.
#define SMALL (768ull << 20)
// From there on short blocks are for copies of a pattern, by large pages. The last ones are for what has been hashed.
#define COPIES (256ull << 20)
#define ASIDE (SMALL - (16 << 20))
#define BLOCK 32768
#define PAGE BY_MACHINE(4096, 65536) // The largest there may be. What is kept in images goes by it.
#define PAGE_HERE BY_MACHINE(4096, getauxval(AT_PAGESZ))
#define DROP(p, n) BY_MACHINE(madvise(p, n, MADV_DONTNEED), drop((ptr)(p), n))
#define LARGE_PAGES BY_MACHINE(MADV_HUGEPAGE, (PAGE_HERE > 4096 ? MADV_NOHUGEPAGE /* they have 32 MB or more */ : MADV_HUGEPAGE))
#define GUARD (4 << 20)
#define BLOCK_OF(o) ((o) < SMALL ? (o) / 1024 : (o) / BLOCK + SMALL / 1024)
#define START_OF(block) ((block) < SMALL / 1024 ? (u64)(block) * 1024 : ((block) - SMALL / 1024) * BLOCK)
#define META ((struct Meta*)(TABLES + (916ull << 20))) // What each start touches begins in the same GB, as the system needs a table for each.
#define META_OF(p) (&META[BLOCK_OF((u64)(p) & (HEAP_SIZE - 1))])
#define AT(o) (HEAP + ((u64)(o) & (HEAP_SIZE - 8)))
#define CLASSES 128
#define SPARES 8
#define HUGE (16 << 20)
struct Kind { void (*trace)(Cx*, ptr, u64); u32 size; u64 cid; u32 blank; u16 hides, hasKeys; u64 form[3]; const u16* words; void (*exact)(Cx*, ptr, u64); void (*rows)(ptr, ptr, u64); u8 hasTurns, isPrivate, isRaw; u16 lodge; };
#define ROW_FORM(bits, first, size, mayBeInside) ((bits) | (u64)(first) / 8 << 32 | (u64)(mayBeInside) << 38 | (u64)(size) / 8 << 40)
// There may be more free cells before `stop`. `starts` has the marks of cells without a gap. The note is for the policy.
struct Slot { char *cur, *end, *stop; u64 starts; u32 note, then; };
#define AIM(s, from, to, last) ((s)->cur = (from), (s)->end = (to), (s)->stop = (last))
// All the memory for one kind of thing of one size.
// What owners have freed is listed from `spares` to `top`.
struct Dir { struct Slot slot; ptr *top, *spares, *limit; ptr few[SPARES]; };
// Of a block in which a cell begins. `back` blocks before it is the first one of its span. `who` is the number of its owner << 48 | its tracer.
struct Meta { u64 who; u32 units, dir : 23, isLent : 1, back : 6, isOfImage : 1, away : 1; };
// Free cells in a span that a thread has handed over. It may have them for its next tasks, unless the owner has collected or touched the span since.
struct Rest { u32 dir; char *from, *end; };
#define RESTS 4096
#define OWNS(m) (((m)->who ^ cx->self) >> 48 == 0)
#define OWNS_BY_NOW(m) ((__atomic_load_n(&(m)->who, __ATOMIC_ACQUIRE) ^ cx->self) >> 48 == 0) // First, as another thread may be about to get the span.
// Another thread may have a view of it. What an image has brought is taken to be alive, and so would be all that a later owner leaves in it.
#define FREES(p) (OWNS(META_OF(p)) && (!P_threads() || is_apart(cx, p)) && (LIKELY(!META_OF(p)->isOfImage && META_OF(p)->dir % CLASSES) || only_clears(cx, p)))
#define IS_LODGED(p) ((p) && !(META_OF(p)->dir % CLASSES)) // A list in the cell that has it. Buffers have a size class.
#define EVERYBODY (0xFFFFull << 48)
#define IS_SHARED(m) ((m)->who >= EVERYBODY)
struct Cx {
    u64 exc;
    char* stackLow;
    char* volatile stackAsked; // not below it
    i64 timer;
    char* stackHigh;
    // The far memory of the functions that touch it without tests, and that of the next `land`. Where the last one has left the stack, and what is thrown there.
    char *far, *aim;
    ptr* landing;
    // Itself only if `isMarking` is false: a test and a jump that the processor takes for one instruction.
    struct Cx* unmarked;
    // By stage: 256 times where the list of its fields starts, and their number.
    const u32* inOrder;
    // How much of a `Stack` the last collection has taken to be in use.
    u32 seen;
    // Numbers that woven code finds here.
    u64 always[4];
    // Other threads are marking. The policy is called from a barrier, where it may only look.
    bool isMarking;
    u8 isBarred; // Or without the turn of this thread (`BY_ITSELF`).
    // Threads collect what they have kept to themselves. This one has a copy of the variables of the policy, and wants to be asked where its stack is not so deep.
    bool isAloof, isByItself;
    u32 restDepth;
    // Of a process, whose heap it has inherited.
    bool isCopy;
    // A constant has been set since they were last looked at.
    u64 news, askedAt, fault;
    u64* asksAt; // The frames of the policy are below, with what has been left there.
    // Addresses are being put right, and the word at hand.
    bool isPutting;
    enum { GETS_READY = 1, IS_READY, IS_TAKEN } isModel; // for a pattern
    u64 *word, like;
    // Whose spans it may change, and whose it may trace.
    u64 self, traces;
    // Of a thread that runs tasks: its number, what has been lent to the task, and the spans that the thread has got.
    u64 task, lent, lentSize;
    u32 wanted, taken, borrowed, pauses, stale, rests;
    u64 clean, scans, rested;
    struct Lane { u64 from, end; } lanes[5], own /* of a copy */;
    struct Rest* rest;
    // By block: it is one of the owners of that shared span.
    u8* held;
    struct Letter* letter;
    // The task is only being tried: it goes to `leave` before it does what a task must not.
    bool isTried;
    // Threads work ahead of this one. Their spans have yet to be adopted. It, or such a thread, has made too much since they began.
    bool isOut, hasCrew, isOverdrawn, sleepsMuch;
    // The system calls that the task at hand has made, how far it has got in them, and whether it is making one.
    Sl* record;
    u64 read, recordsUsed;
    u32 recordKind, worksFor, current, bell;
    u8 isCalling;
    // The frames that a task which is tried is in.
    u32 depth;
    ptr running[64];
    ptr crew;
    // Of an isolate. It can be ended wherever it is, unless it `holds`.
    volatile u32 holds, mustEnd, lingers; // If it `lingers`, it is asked, and hears of it from the descriptor below that number.
    u32 serial, isCalled, thread, entry, argument, isOpen; // To foreign code
    u32 runs; // The bit for its kind
    char *tables, *shortTables;
    u64 stackSize;
    bool isFurnished; // The last one has left its spans, and the policy as it was.
    bool isBlank; // The variables of the program have just been cleared. To read them would map their pages.
    Cx* next;
    // Threads share the heap and the policy of `home`, which lists them by `mate`. The `keeper` has the policy for the moment.
    Cx *home, *mate, *hired, *aide, *policy;
    _Alignas(64) u32* owners; // All read this line all the time, and take the next from each other.
    u32 threads, stops;
    _Alignas(64) Cx* keeper;
    u32 gate, entered, standing;
    // From where on its stack has to be looked at, while it waits. What it is to do. The directories in which it has a run, and those in which it can have spares.
    _Alignas(64) u64 *waitsAt, *waitedAt, job[8];
    void (*work)(Cx*, ptr);
    u32 *aimed, aimedCount, *spared, sparedCount;
    u16 stamp;
    u64 leftAt, parted;
    struct Seat { u64 core, movedAt, keepsAway; } seat;
    bool hasPassed, isBorrowed, lends, isTogether, isExcused;
    sigjmp_buf leave;
    u64* marks;
    struct Slot slots[KINDS + MORE_KINDS + 1];
    ptr gates[HAS_BRAIDS ? HAS_BRAIDS << 18 : 1]; // into braids, or into their interpreter. Then into plaits.
    // Where the next woven code goes, and the lists for it.
    char *woofAt, *woofEnd;
    u64 openFrom, openTo, woven;
    struct Bolt* bolt;
    struct { ptr list; u32 kind; } yarns[8];
    Sl settled[16];
    _Alignas(64) struct Globals g; // where a guest finds it
};
_Static_assert(_Alignof(struct Globals) <= 64, "");
#define HOLD(cx) ({ if (ISOLATES || BESIDE) { cx->holds++; __asm__ volatile("" ::: "memory"); } })
#define LET(cx) ({ if (ISOLATES || BESIDE) { __asm__ volatile("" ::: "memory"); if (!--cx->holds && FOUND(cx->mustEnd)) siglongjmp(cx->leave, 1); } })
COLD void give_up(Cx* cx) { if (cx->isTried) siglongjmp(cx->leave, 1); }
#define RUNS(F) ({ if (cx->isTried) { if (cx->depth == 64) give_up(cx); cx->running[cx->depth] = F; __asm__ volatile("" ::: "memory"); cx->depth++; __asm__ volatile("" ::: "memory"); } })
#define STOPS() ({ __asm__ volatile("" ::: "memory"); cx->depth -= cx->isTried; })
#define AT_ONCE(e) ({ HOLD(cx); e; LET(cx); })
_Static_assert(KINDS + MORE_KINDS < 65536, "too many kinds");
#define ROOM_FOR_GUESTS (32 << 20)
#define FOR_GUESTS(cx) ((char*)(cx) + ROOM_FOR_GUESTS)
_Static_assert(sizeof(Cx) <= ROOM_FOR_GUESTS || !IS_HOST, "too many globals");
#ifdef GUEST
#define G (*(struct Own*)(FOR_GUESTS(cx) + GUEST))
#else
#define G (cx->g)
#endif
#define HOME(cx) (THREADS ? (cx)->home : (cx))
#define H (HOME(cx)->g)
#define P_threads() (THREADS ? (u16)COUNT_OF(FOUND(cx->home->threads)) : 0)
FN void enter(Cx* cx), leave(Cx* cx), go_on(Cx* cx), spin(Cx* cx), meanwhile(Cx* cx, u32 depth), set_aloof(Cx* cx, bool yes), borrow_cell(Cx* cx, u32 dir, u32 from), drop_runs(Cx* cx, Cx* t), start_thread(Cx* cx, void (*work)(Cx*, ptr), ptr args, u64 size);
FN u16 stop_all(Cx* cx, u32 patience);
FN bool hire_thread(Cx* cx);
#define TAKE_TURN() ({ if (THREADS && UNLIKELY(COUNT_OF(FOUND(cx->home->threads)))) enter(cx); })
#define END_TURN() ({ if (THREADS && UNLIKELY(FOUND(cx->home->keeper) == cx)) leave(cx); })
// Who marks beside the program and finds an address also finds what the policy has noted about it.
#define KEEPING(...) ({ TAKE_TURN(); __VA_ARGS__; BY_MACHINE(, FENCE(__ATOMIC_RELEASE)); END_TURN(); })
#define KEPT(...) ({ TAKE_TURN(); __auto_type kept_ = __VA_ARGS__; BY_MACHINE(, FENCE(__ATOMIC_RELEASE)); END_TURN(); kept_; })
#define DIRS(cx) ((struct Dir*)((char*)(cx) + (IS_HOST ? 2 * ROOM_FOR_GUESTS : (sizeof(Cx) + PAGE - 1) & -PAGE)))
// Those of rows are numbered as they are met, once for all contexts, so that they lie together. Until then it is the first one, which never has anything to give.
#define NUMBERS ((u16*)(TABLES + (642ull << 20) + PAGE))
#define DIR(cx, dir) (&DIRS(cx)[FOUND(NUMBERS[dir])])
#define TAILS(cx, dir) ((struct Slot*)(DIRS(cx) + 65536) + (dir))
#define THROWN(x) ({ u64 thrown_ = (u64)(x); __asm__("" : "+r"(thrown_)); thrown_ ?: 2; }) // An address that has been followed is not taken for tested.
#define REQUIRE(c) if (UNLIKELY(!(c))) fatal("index out of bounds")
#define FITS(n, size)
#define INSIST(c) if (UNLIKELY(!(c))) fatal("refused: " #c)

#if __has_attribute(preserve_most)
#define RARE __attribute__((preserve_most, noinline))
#else
#define RARE
#endif
RARE FN ptr refill(Cx* cx, u32 dir);
RARE FN ptr run_on(Cx* cx, u64 slot, u32 dir, u64 size);

// The write barrier comes before the store. There is a card at a / 512 for every address a from HEAP on. It is 1 if there is nothing to tell.
// A field of an object goes by the card of the object, and anything else by its own. Where it is `calm`, `dirty` has nothing to do.
enum { calm = 0 };
RARE u32 dirty(ptr key, ptr at, u32 n);
RARE FN void seen(Cx* cx, u64 value);
#if __has_attribute(preserve_most) && !defined TSAN
// No other store changes a card, and `dirty` changes nothing that the program can see.
typedef unsigned _BitInt(8) Card;
static __attribute__((naked, pure)) RARE u32 next_card(ptr key, ptr at, u32 n) { __asm__(BY_MACHINE("jmp *dirty@GOTPCREL(%rip)", "adrp x16,:got:dirty; ldr x16,[x16,:got_lo12:dirty]; br x16")); }
#else
typedef u8 Card;
#define next_card dirty
#endif
#define CARD(p) (*(Card*)((u64)(p) >> 9))
#if defined __AT_ONCE__ && !defined NO_BARRIER // Our compiler is told the same by the name.
static RARE void __unseen_card(char* key, i32 at, u32 n) { CARD(key) = dirty(key, key + at, n); }
#define BEFORE_IN(key, p, n) ((void)(calm ? CARD(key) = 1 : UNLIKELY(CARD(key) != 1) && (__unseen_card((ptr)(key), (char*)(p) - (char*)(key), n), 0)))
#elif !defined NO_BARRIER
#define BEFORE_IN(key, p, n) ((void)(calm ? CARD(key) = 1 : UNLIKELY(CARD(key) != 1) && (CARD(key) = next_card(key, p, n))))
#else
#define BEFORE_IN(key, p, n) ((void)(key), (void)(p))
#endif
#define BEFORE(p, n) BEFORE_IN(p, p, n)
#define ENDS(p, n) (BEFORE(p, n), (n) > 8 ? BEFORE_IN((p) + (n) - 8, p, n) : (void)0)
#define ABOUT(at) (sizeof *(at) > 512 ? before((ptr)(at), sizeof *(at)) : sizeof *(at) > 8 ? ENDS((char*)(at), sizeof *(at)) : BEFORE(at, 8))
// The compiler may say from where to where there are addresses in what is put (`SPAN_OF`).
enum { span = 0 };
#define NOTE_PUT(at) (span ? ENDS((char*)(at) + (span & 1023), span >> 10) : ABOUT(at))
#define IS_MARKING (!calm && UNLIKELY(cx->unmarked != cx)) // or it may be
#define IS_CALM (calm || LIKELY(!(cx->isMarking | cx->isCopy | (THREADS && cx->isAloof))))
#define PUT_SHORT(T, place, notes, ...) { T v_ = __VA_ARGS__, *at_ = &place; if (notes) NOTE_PUT(at_); memcpy(at_, &v_, sizeof(T) - 4); }
#define ABOUT_IN(object, at) ((char*)(at + 1) - (char*)(object) <= 512 ? BEFORE_IN(object, at, sizeof *at) : NOTE_PUT(at))
#define PUT(T, place, ...) { T *at_ = &place, v_ = __VA_ARGS__; NOTE_PUT(at_); *at_ = v_; }
#define PUT_IN(object, T, place, ...) { T *at_ = &place, v_ = __VA_ARGS__; ABOUT_IN(object, at_); *at_ = v_; }
// What is stored has no address in it.
#define PUT_OVER(T, place, ...) { T* at_ = &place; if (IS_MARKING) NOTE_PUT(at_); *at_ = __VA_ARGS__; }
#define PUT_OVER_IN(object, T, place, ...) { T* at_ = &place; if (IS_MARKING) ABOUT_IN(object, at_); *at_ = __VA_ARGS__; }
#define WEAK(e) ({ __auto_type w_ = (e); if (IS_MARKING && cx->isMarking) seen(cx, (u64)w_); w_; })
#define FOUND(e) (e)
#ifdef TSAN
#include TSAN
#endif
RARE NOINLINE void before_much(char* p, u64 n) {
    char *end = p + n, *next = (char*)(((u64)p | 511) + 1);
    for (; next < end; p = next, next += 512) BEFORE(p, next - p);
    BEFORE(p, end - p);
}
// The same for what other threads may get at: `from` is what is going to be there, or `NO_NEWS` if it has been in that cell.
#define NO_NEWS ((ptr)1)
RARE void hear(char* key, char* at, u32 n, u64* from);
static RARE void __unseen_news(char* key, char* p, u32 n, ptr from) {
    if (CARD(key) != 1) hear(key, p, n, from);
    if (key == p && n > 8 && CARD(p + n - 8) != 1) hear(p + n - 8, p, n, from);
}
RARE NOINLINE void much_news(char* p, char* from, u64 n) {
    for (u64 some; n; p += some, n -= some, from += from == NO_NEWS ? 0 : some) if (some = 512 - (u64)p % 512, some = some < n ? some : n, CARD(p) != 1) hear(p, p, some, (ptr)from);
}
// What has been stored in between may have changed the card.
#define CARD_NOW(p) (*(volatile u8*)&CARD(p))
#define IS_HEARD(key, last) (calm ? (CARD(key) = CARD(last) = 1) : CARD_NOW(key) == 1 && (__builtin_constant_p((char*)(key) == (char*)(last)) && (char*)(key) == (char*)(last) || CARD_NOW(last) == 1))
#define NEWS_OF(key, last, at, v) ({ if (UNLIKELY(!IS_HEARD(key, last))) { _Alignas(8) _Alignas(__typeof__(*(at))) __typeof__(*(at)) c_ = v; __unseen_news((ptr)(key), (ptr)(at), sizeof c_, &c_); } })
#define NEWS(at, v) ({ if (sizeof *(at) > 512) { __typeof__(*(at)) m_ = v; much_news((ptr)(at), (ptr)&m_, sizeof m_); } else NEWS_OF(at, (char*)((at) + 1) - 8, at, v); })
#define NEWS_IN(object, at, v) ({ if ((char*)(at + 1) - (char*)(object) <= 512) NEWS_OF(object, object, at, v); else NEWS(at, v); })
#define ABOUT_OLD(at) ({ if (sizeof *(at) > 512) much_news((ptr)(at), NO_NEWS, sizeof *(at)); else if (UNLIKELY(!IS_HEARD(at, (char*)((at) + 1) - 8))) __unseen_news((ptr)(at), (ptr)(at), sizeof *(at), NO_NEWS); })
INLINE void before(char* p, u64 n) {
    if (UNLIKELY(n > 512)) before_much(p, n);
    else if (n) BEFORE(p, n), BEFORE_IN(p + n - 1, p, n);
}

// There is a byte for every KB, with the number of the thread whose tasks may write there.
#define TASKS ((u8*)(BY_MACHINE(2, 4) * LOW))
#define TASK_AT(p) TASKS[(u64)(p) >> 10]
// With this bit, threads that work ahead can load some of what is there.
#define SHOWN 128
enum { ASKS, WAITS, PASSES }; // What their parent does: it passes if they do not load what it writes.
RARE FN bool may_write(Cx* cx, u64 p, u64 size, u32 how);
RARE FN void halt(Cx* cx);
INLINE bool is_mine(Cx* cx, u64 p) {
#if defined __clang__ && !BESIDE
    u64 owner, task, lent, size;
    __asm__(BY_MACHINE("movzbl (%1,%2),%k0", "ldrb %w0,[%1,%2]") : "=r"(owner) : "r"(TASKS), "r"(p >> 10));
    __asm__(BY_MACHINE("movq %c2(%1),%0", "ldr %0,[%1,%c2]") : "=r"(task) : "r"(cx), "i"(__builtin_offsetof(Cx, task)));
    if (LIKELY(owner == task)) return true;
    __asm__(BY_MACHINE("movq %c4(%2),%0; movq %c5(%2),%1", "ldr %0,[%2,%c4]; ldr %1,[%2,%c5]") : "=&r"(lent), "=r"(size) : "r"(cx), "r"(p), "i"(__builtin_offsetof(Cx, lent)), "i"(__builtin_offsetof(Cx, lentSize)));
    return p - lent < size;
#else
    return TASK_AT(p) == cx->task || p - cx->lent < cx->lentSize;
#endif
}
#define MAY_STILL(p, size, how) (BESIDE ? may_write(cx, p, size, how) : !cx->task && how != ASKS && TASK_AT(p) == 255)
#define MAY(p, how) (!(HAS_TASKS || HAS_LETTERS) || is_mine(cx, (u64)(p)) || MAY_STILL((u64)(p), 1, how))
#define MAY_ALL(p, size) (size <= 1024 && is_mine(cx, (u64)(p)) && (size <= 8 || is_mine(cx, (u64)(p) + size - 1)) || may_write(cx, (u64)(p), size, WAITS))
#define MAY_PART(s, size, how) (!(HAS_TASKS || HAS_LETTERS) || is_mine(cx, (u64)s.p) || !s.len || MAY_STILL((u64)s.p, s.len * (size), how))
#define MINE(p) MAY(p, PASSES)
#define P_willWrite(s) ((void)0)

RARE FN void number(u32 dir);
INLINE struct Dir* numbered(Cx* cx, u32 dir) { return UNLIKELY(!FOUND(NUMBERS[dir])) ? number(dir) : (void)0, DIR(cx, dir); }
FN struct Slot* slot_of(Cx* cx, u32 dir);
INLINE u32 class_of(u64 n) {
    if (n <= 256) return (u32)(n + 15) >> 4;
    if (UNLIKELY(n > 1ull << 35)) fatal("out of memory");
    u32 e = 63 - __builtin_clzll(n - 1);
    return 17 + (e - 8) * 4 + (((n - 1) >> (e - 2)) & 3);
}
INLINE u64 class_room(u32 c) { return c <= 16 ? c * 16 : (u64)(5 + ((c - 17) & 3)) << (6 + ((c - 17) >> 2)); }
// A line more, or the rows of a table would all fall into the same few sets of the caches.
INLINE u64 class_size(u32 c) { u64 n = class_room(c); return n % 2048 || n - 1 >= BLOCK - 1 ? n : n + 64; }

#define AHEAD 512
#define EXPECT(p) __builtin_prefetch(p, 1, 3)
// A cell has in it what has been there before, unless it is long.
INLINE ptr new_cell(Cx* cx, u32 kind, u32 size, u32 cid, bool clears) {
    struct Slot* s = &cx->slots[kind];
    char* p = s->cur;
    char* next = p + size;
    if (UNLIKELY(next > s->end)) p = cid == 1 ? refill(cx, kind * CLASSES) : run_on(cx, (char*)s - (char*)cx, kind * CLASSES, size), next = p + size;
    s->cur = next;
    EXPECT(p + AHEAD);
    if (clears) size > 256 ? zero(p, size) : (void)memset(p, 0, size);
    if (cid) HEAD(p) = cid;
    return p;
}
// For the quick forms of plaits, which cannot call once they have written: they look first, and leave spares alone.
#define HAS_CELL(kind, size) (cx->slots[kind].cur + (size) <= cx->slots[kind].end)
INLINE ptr sure_cell(Cx* cx, u32 kind, u32 size, u32 cid, bool clears) {
    char* p = cx->slots[kind].cur;
    cx->slots[kind].cur = p + size;
    EXPECT(p + AHEAD);
    if (clears) memset(p, 0, size);
    HEAD(p) = cid;
    return p;
}
// Nor is a long one cleared before `clean`, where an element begins: the caller writes so much at once, or it has no references.
// Nothing has to be cleared. So much is about to be written, which is only a hint.
#define AS_IT_IS(n) (1ull << 63 | (n))
INLINE ptr new_sized(Cx* cx, struct Slot* s, u32 kind, u32 cls, u64 size, u64 clean) {
    char* p = s->cur;
    char* next = p + size;
    if (UNLIKELY(next > s->end)) {
        if (size > BLOCK) cx->stale = kind * CLASSES + cls, cx->clean = clean;
        p = run_on(cx, (char*)s - (char*)cx, kind * CLASSES + cls, size), next = p + size;
    }
    s->cur = next;
    EXPECT(p + AHEAD);
    return p;
}
INLINE void clear_rest(char* p, u32 elem, u64 used, u64 size) {
    if (size <= 256) (elem == 8 || used & 8) && memset(p + size - 8, 0, 8);
    else if (size <= BLOCK) zero(p + used, size - used);
}
// An element ends at `from`, and it must not lose its tag alone.
INLINE void clear_short(char* p, u64 from, u64 size) {
    if (from & 8) memset(p + (from & -8), 0, 8);
    for (from = (from + 8) & -16; from < size; from += 16) {
        memset(p + from, 0, 16);
        if (IF_CLANG(!__builtin_constant_p(from), 0)) __asm__("" : "+r"(from));
    }
}
INLINE void clear_from(char* p, u64 from, u64 size) { size > 256 ? zero(p + from, size - from) : clear_short(p, from, size); }
INLINE ptr any_tail(Cx* cx, u32 kind, u32 head, u32 elem, u32 n, u32 cid, bool clearsHead, bool clearsTail, bool refers) {
    u32 cls = class_of(head + (u64)n * elem);
    char* p = new_sized(cx, cid ? TAILS(cx, kind * CLASSES + cls) : &DIR(cx, kind * CLASSES + cls)->slot, kind, cls, class_size(cls), clearsTail ? 0 : refers ? head + (u64)n * elem : AS_IT_IS((u64)n * elem));
    if (clearsTail && class_size(cls) <= BLOCK) clear_from(p, head, class_size(cls));
    else if (refers) clear_rest(p, elem, head + (u64)n * elem, class_size(cls));
    if (clearsHead) memset(p, 0, head);
    HEAD(p) = cid;
    FIXED_LEN(p + head - 8) = n;
    return p;
}
RARE FN ptr any_cell(Cx* cx, u32 kind, u32 size, u32 cid), long_tail(Cx* cx, u64 how, u32 n, u32 cid);
INLINE ptr new_tail(Cx* cx, u64 kind, u64 head, u64 elem, u32 n, u32 cid, u64 clearsHead, u64 clearsTail, u64 refers, bool isRare) {
    if ((head | elem) >> 16 || !isRare && LIKELY(head + n * elem <= 256)) return any_tail(cx, kind, head, elem, n, cid, clearsHead, clearsTail, refers);
    return long_tail(cx, kind | head << 16 | elem << 32 | clearsHead << 48 | clearsTail << 49 | refers << 50, n, cid);
}
INLINE ptr any_buffer(Cx* cx, u32 kind, u32 cls, bool refers, u64 zeroFrom) {
    struct Dir* d = DIR(cx, kind * CLASSES + cls);
    u64 size = class_size(cls);
    bool isSpare = d->top != d->spares;
    char* p = isSpare ? *--d->top : new_sized(cx, &d->slot, kind, cls, size, zeroFrom);
    if (isSpare && refers) size == 16 ? BEFORE(p, 16) : before(p, size);
    if (zeroFrom < size && (isSpare ? size < HUGE : size <= BLOCK)) clear_from(p, zeroFrom, size);
    return p;
}
INLINE ptr unused_buffer(Cx* cx, u32 kind, u32 cls, bool refers, u64 zeroFrom) {
    char* p = new_sized(cx, &DIR(cx, kind * CLASSES + cls)->slot, kind, cls, class_size(cls), zeroFrom);
    if (zeroFrom < class_size(cls) && class_size(cls) <= BLOCK) clear_from(p, zeroFrom, class_size(cls));
    return p;
}
// The same up to 256 bytes, but not cleared.
INLINE ptr short_buffer(Cx* cx, u32 kind, u64 size, bool refers) {
    struct Dir* d = DIR(cx, kind * CLASSES + size / 16);
    bool isSpare = d->top != d->spares;
    char* p = isSpare ? *--d->top : new_sized(cx, &d->slot, kind, size / 16, size, 0);
    if (isSpare && refers) before(p, size);
    return p;
}
FN ptr new_buffer(Cx* cx, u32 kind, u32 cls, bool refers, u64 zeroFrom);
FN Sl wider(Cx* cx, Sl from, u64 need, u64 how);
RARE FN struct Dir* more_spares(Cx* cx, u32 dir);
RARE FN bool only_clears(Cx* cx, ptr p), is_apart(Cx* cx, ptr p);
INLINE void spare(Cx* cx, u32 dir, ptr p) {
    struct Dir* d = DIR(cx, dir);
    if (UNLIKELY(d->top == d->limit)) d = more_spares(cx, dir);
    *d->top++ = p;
}
INLINE void set_aside(Cx* cx, struct Meta* m, ptr p) {
    if (UNLIKELY(m->units >= HUGE / 16) && (cx->isMarking || DROP(p, m->units * 16ull))) return;
    spare(cx, m->dir, p);
}
INLINE void free_buffer(Cx* cx, ptr p) { if (LIKELY(FREES(p))) set_aside(cx, META_OF(p), p); }
INLINE u32 capacity(u32 cls, u32 elem) {
    u64 cap = elem == 8 ? class_room(cls) >> 3 : class_room(cls) / elem;
    return cap > INT32_MAX ? INT32_MAX : cap;
}
// The caller is about to write all elements up to `need` if it `fills`.
INLINE Sl grown(Cx* cx, ptr old, u32 len, u32 oldCap, u64 need, u64 how) {
    u32 kind = (u16)how, zero = how >> 16 & 1, fills = how >> 17 & 1, elem = how >> 32;
    u64 cap = (u64)oldCap * 2;
    if (cap < need) cap = need;
    if (cap > INT32_MAX) cap = INT32_MAX;
    if (need > cap) fatal("array too long");
    u32 cls = class_of(cap * elem);
    u64 used = (u64)len * elem;
    bool isTight = !oldCap && fills && cls <= 16;
    char* p = any_buffer(cx, kind, cls, zero, (!zero || isTight ? AS_IT_IS(0) : 0) | (fills ? need * elem : used));
    if (zero && isTight) clear_rest(p, elem, need * elem, cls * 16);
    if (old) {
        memmove(p, old, used);
        free_buffer(cx, old);
    }
    return (Sl){ p, capacity(cls, elem) };
}
RARE FN Sl vec_grown(Cx* cx, ptr old, u32 len, u32 oldCap, u64 need, u64 how), four_words(Cx* cx, u64 how), few_words(Cx* cx, u64 need, u64 how);
// No macro has this in its body: compiler/plaits.ts looks for it in the text of a form.
#define NEW(...) new_cell(cx, __VA_ARGS__)
#define FIRST_BUFFER any_buffer
#define NEW_TAIL(kind, head, elem, n, ...) ({ FITS(n, elem); new_tail(cx, kind, head, elem, n, __VA_ARGS__); })
#define BOX_NEW(T, kind, Z, ...) ({ T in = __VA_ARGS__, *box = any_buffer(cx, kind, class_of(sizeof(T)), Z, Z && sizeof(T) <= 8 ? sizeof(T) : ~0ull); *box = in; (ptr)box; })
#define PIN_NEW(T, make, kind, size, ...) ({ T in = __VA_ARGS__, *cell = make(cx, kind, size, 0, false); *cell = in; (ptr)cell; })
#define BOX_FREE(T, kind, p) if (!(HAS_TASKS || ISOLATES || THREADS) || FREES(p)) spare(cx, kind * CLASSES + class_of(sizeof(T)), p)
#define BUF_FREE(p) do { if (p) free_buffer(cx, p); } while (0)
#define VEC_FREE(v) BUF_FREE((v).p)
#define NO_DROP(...) ((void)0)

#define TELL(f, e) do { u64 o_ = (u64)(e) - (u64)HEAP; if (o_ < HEAP_SIZE) f(cx, o_); } while (0)
#ifdef GUEST
#define PUTS(e) 0
#else
#define PUTS(e) (UNLIKELY(cx->isPutting) && (put_word(cx, (u64*)&(e)), 1))
#endif
FN void put_word(Cx* cx, u64* word), put_right(Cx* cx, u64 cell), point_to(Cx* cx, u64 from, u64 to), copy_cell(Cx* cx, u64 from, u64 to, bool keepsHash), forsake(Cx* cx, u32 head, u32 end), want(Cx* cx, u64 like), blank_spares(Cx* cx, u32 dir);
FN bool may_move(Cx* cx);
FN u64 heap_end(void), memory_size(void);
RARE FN u32 hash_slowly(u64 at);
#define MARK(e) do { if (!PUTS(e)) TELL(policy_mark, FOUND(e)); } while (0)
#define MARK_INSIDE(e) do { if (!PUTS(e) && (u64)(e) - (u64)p >= size) TELL(policy_markInside, e); } while (0)
#define MARKERS NOINLINE void mark_at(Cx* cx, u64* e) { MARK(*e); } NOINLINE void mark_inside_at(Cx* cx, u64* e, ptr p, u64 size) { MARK_INSIDE(*e); }
#define MARK_BY_CALL(e) mark_at(cx, (u64*)&(e))
#define INSIDE_BY_CALL(e) mark_inside_at(cx, (u64*)&(e), p, size)
#define FITTING(n, head, elem) ((n) < (size - (head)) / (elem) ? (n) : (size - (head)) / (elem))
FN ptr table(Cx* cx, u64 n);
FN u64 form_of(u32 dir, u32 i), used_in(u32 region);
FN u32 grant(Cx* cx, u32 region);
FN void run(Cx* cx, u64 from, u64 to, u64 stop, bool clears);
FN void erase_cell(Cx* cx, u64 cell, u64 from, u64 to);
FN void release(Cx* cx, u32 head, u32 end);
FN void offer(Cx* cx, u32 head);
FN u32 take(Cx* cx, u32 dir);
FN u64 value_at(Cx* cx, u64 o);
FN void attempt(Cx* cx, void (*work)(Cx*, ptr), ptr args);
FN void fork_join(Cx* cx, void (*work)(Cx*, ptr), ptr args);
typedef void Show(Cx* cx, ptr p, u64 n);
FN void fork_beside(Cx* cx, void (*work)(Cx*, ptr), ptr args, u32 sight);
FN Show show_bytes, show_too_much;
FN void show_cell(Cx* cx, ptr p), show_owned(Cx* cx, ptr p, u64 n, Show* how), show_part(Cx* cx, Sl part, u64 size, Show* how), show_pinned(Cx* cx, ptr p, Show* how);
FN void show_but(Cx* cx, ptr p, u64 size, const u32* holes), flag(Cx* cx, u64 o);
SHARED u64* g_shown IS(0);
_Static_assert(sizeof(struct Globals) < 64 << 20 || !BESIDE, "too many globals");
#define P_shown(o, plane) g_shown[(u64)(o) >> 9 << 2 | (plane)]
#define P_setShown(o, plane, bits) ((void)cx, __atomic_store_n(&P_shown(o, plane), bits, __ATOMIC_RELAXED))
#define P_flag(o) flag(cx, o)
// The thread would take for its own what it has made for an earlier item.
#define IS_OF_TASK(p) (IN_HEAP(p) && TASK_AT(p) % SHOWN)
FN i64 show(Cx* cx, u32 how, ptr value, bool lasts);
FN void recall(Cx* cx), afresh(Cx* cx), tell(u32 news), await_news(u32 known);
FN u32 news(void);
FN bool works_beside(Cx* cx, bool isMuch, bool isTooMuch);
#define P_show(T, how, v, lasts) ({ T v_ = v; show(cx, how, &v_, lasts); })
#define P_recall() ({ if (BESIDE && cx->hasCrew) recall(cx); })
#define P_afresh() afresh(cx)
#define P_news() ((void)cx, news())
#define P_tell() AT_ONCE(tell(1))
#define P_awaitNews(known) ((void)cx, await_news(known))
#define P_isOut() (BESIDE && FOUND(HOME(cx)->isOut) || P_threads() && !cx->home->stops)
#define P_worksBeside(isMuch, isTooMuch) (BESIDE && works_beside(cx, isMuch, isTooMuch))
FN bool let_go(Cx* cx, u32 head, bool keeps);
typedef void Step(Cx* cx, ptr* buffer, u64 used, u32 kind);
#define A_STRING -1u
#define A_TICKET -2u
FN Step bring, measure, pack, unpack;
FN ptr new_letter(Cx* cx, u32 kind, u64 size);
FN void post(Cx* cx, u32 box);
FN ptr fetch(Cx* cx, u32 box, u32 kind);
FN void discard(Cx* cx);
FN void share(Cx* cx, ptr buffer, bool isOpen);
FN Sl unfence(Sl a, u64 n);
FN u64 recruit(Cx* cx);
FN void launch(Cx* cx, u64 who, u32 entry, u32 argument);
FN void terminate(Cx* cx, u64 who), ask_after(Cx* cx, u32 ms);
FN bool confine(u32 seconds, u64 bytes, i32 nowhere);
FN u32 crew_size(void);
FN bool summon(Cx* cx, u32 most, bool goesOn);
FN void dismiss(Cx* cx);
FN void scan_stack(Cx* cx);
FN void trace_words(Cx* cx, ptr p, u64 size);
FN u64 scan_globals(Cx* cx, u64 parts);
FN void clear_stack(void);
#define P_reserve(T, K, D, Z, n) ({ _Static_assert(!Z, "only numbers"); INSIST((n) <= INT32_MAX); (Sl){ table(cx, (u64)(n) * sizeof(T)), n }; })
#define P_grant(region) ({ u32 head_; AT_ONCE(head_ = grant(cx, region)); head_; })
#define P_run(from, to, stop, clears) AT_ONCE(run(cx, from, to, stop, clears))
#define P_reserveBytes(n) ((Sl){ table(cx, n), n })
#define P_letters(s) ({ INSIST(!IN_HEAP(s) && CID(s) == CID_STR8); (Sl){ (Str8*)(s) + 1, STR_LEN(s) }; })
#define OTHER_MARKS ((HEAP_SIZE >> 10) - 512)
#define P_showMarks(a) ({ INSIST(a.len >= OTHER_MARKS + (HEAP_SIZE >> 10)); cx->marks = a.p; (void)0; })
#define P_next(dir) ((u64)slot_of(cx, dir)->cur & (HEAP_SIZE - 1))
INLINE void forget_spares(Cx* cx, u32 dir) { DIR(cx, dir)->top = DIR(cx, dir)->spares; }
#define P_reset(dir) ((void)AIM(slot_of(cx, dir), 0, 0, 0))
#define P_dropSpares(dir) forget_spares(cx, dir)
#define P_spare(dir, i) ((i) < DIR(cx, dir)->top - DIR(cx, dir)->spares ? (char*)DIR(cx, dir)->spares[i] - HEAP : 0)
#define P_erase(cell, from, to) erase_cell(cx, cell, from, to)
#define P_release(head, end) AT_ONCE(release(cx, head, end))
#define P_letGo(head) ({ bool isLast_; AT_ONCE(isLast_ = let_go(cx, head, true)); isLast_; })
#define P_crewSize() ({ u32 n_; AT_ONCE(n_ = crew_size()); n_; })
#define P_setMarking(yes) ({ INSIST(!(yes) || !P_threads()); (void)(cx->unmarked = (cx->isMarking = (yes)) ? 0 : cx); })
#define P_summon(most, goesOn) summon(cx, most, goesOn)
#define P_dismiss() dismiss(cx)
#define WORD(a, i) ({ REQUIRE((u64)(i) < a.len); (u64*)a.p + (i); })
#define P_fetch(a, i) ((void)cx, __atomic_load_n(WORD(a, i), __ATOMIC_ACQUIRE))
#define P_fetchAdd(a, i, n) ((void)cx, __atomic_fetch_add(WORD(a, i), n, __ATOMIC_ACQ_REL))
#define P_setsBit(a, i, bit) ((void)cx, !(__atomic_fetch_or(WORD(a, i), bit, __ATOMIC_ACQ_REL) & (bit)))
#define P_pause() ({ if (++cx->pauses % 256) __asm__ volatile(PAUSE); else SYS(24 /* sched_yield */, 0); })
#define P_isTask() (HAS_TASKS && cx->task)
#define P_offer(head) AT_ONCE(offer(cx, head))
#define P_take(dir) ({ u32 head_; AT_ONCE(head_ = take(cx, dir)); head_; })
#define P_cards(page) FOUND(((u64*)&CARD(HEAP))[page])
#define P_clean(page) ((void)cx, __atomic_store_n((u64*)&CARD(HEAP) + (page), 0, __ATOMIC_RELAXED))
#define P_cardsOf(small) (((u16*)&CARD(HEAP))[small])
#define P_cardAt(o) FOUND(((u8*)&CARD(HEAP))[(o) >> 9])
#define P_setCard(o, to) ((void)cx, (void)(((u8*)&CARD(HEAP))[(o) >> 9] = (to)))
#define P_showOwners(table) ({ INSIST(table.len >= BLOCK_OF(HEAP_SIZE)); (void)(cx->home->owners = table.p); })
#define P_setAloof(yes) set_aloof(cx, yes)
#define P_isAloof() (THREADS && FOUND(cx->isAloof))
#define P_restAt(depth) ((void)(cx->restDepth = (depth)))
#define P_noteOf(dir) (FOUND(NUMBERS[dir]) ? DIR(cx, dir)->slot.note : 0)
#define P_borrowCell(dir, from) borrow_cell(cx, dir, from)
#define P_rest(dir, all) ({ struct Slot* s_ = slot_of(cx, dir); (u32)((((all) && s_->stop > s_->end ? s_->stop : s_->end) - s_->cur) / 16); })
#define P_useUp(dir) ({ struct Slot* s_ = slot_of(cx, dir); (void)AIM(s_, s_->end, s_->end, 0); })
#define P_passOver(o) ({ struct Slot* s_ = slot_of(cx, META_OF(o)->dir); if (AT(o) >= s_->cur && AT(o) < s_->end) s_->end = AT(o); (void)0; })
#define P_dropRuns() drop_runs(cx, cx)
#define P_cleanSmall(small) ((void)cx, (void)(((u16*)&CARD(HEAP))[small] = 0))
#define P_expect(b) ({ EXPECT(&META[b]); EXPECT(&CARD(HEAP + START_OF((u64)(b)))); for (int i_ = 0; i_ < 40; i_ += 8) EXPECT(cx->marks + START_OF((u64)(b)) / 1024 + i_); (void)0; })
#define P_prefetch(o) __builtin_prefetch(HEAP + (o), 0, 3)
#define P_scanStack() scan_stack(cx)
#define P_clearStack() ((void)cx, clear_stack())
#define P_scanGlobals(parts) scan_globals(cx, parts)
#define P_trace(o) ({ struct Meta* m_ = META_OF(o); u64 t_ = BY_MACHINE(m_->who, __atomic_load_n(&m_->who, __ATOMIC_ACQUIRE)) ^ cx->traces; if (t_ - 1 < (1ull << 48) - 1) ((void (*)(Cx*, ptr, u64))t_)(cx, AT(o), m_->units * 16ull); (void)0; })
#define P_mayMove() (may_move(cx) && !cx->isBarred)
#define P_blankSpares(dir) blank_spares(cx, dir)
#define P_want(like) want(cx, like)
#define P_copy(from, to, keepsHash) copy_cell(cx, from, to, keepsHash)
#define P_putRight(cell) put_right(cx, cell)
#define P_pointTo(from, to) point_to(cx, from, to)
#define P_forsake(head, end) AT_ONCE(forsake(cx, head, end))
#define P_hashed(word) ((void)cx, HASHED[word])
#define P_noteHashed(cell) ({ INSIST(may_move(cx)); (void)hash_slowly((u64)HEAP + (cell)); })
#define P_stays(word) ((void)cx, POINTED[word])
#define P_blank(T, K, D, Z, a) ({ u64 p_ = (u64)a.p; _Static_assert(!Z, "only numbers"); \
    INSIST(p_ > (u64)cx->held && p_ <= (u64)HOME(cx)->tables && !(p_ & 4095)); (void)madvise(a.p, a.len * sizeof(T) & -4096, MADV_DONTNEED); })
FN void bring_table(Cx* cx, u64 from, u64 to);
#define P_bring(T, K, D, Z, a) ({ _Static_assert(!Z, "only numbers"); bring_table(cx, (u64)a.p, ((u64)a.p + a.len * sizeof(T) + PAGE - 1) & -PAGE); })
#define P_form(dir, i) form_of(dir, i)
#define P_heapEnd() ((void)cx, heap_end())
#define P_goesOnWith(block, times) ((void)(slot_of(cx, cx->wanted)->then = (block) | (times) << 25))
#define P_expectIn(T, K, D, Z, a, i) ((void)cx, EXPECT((T*)a.p + (i)), EXPECT((char*)((T*)a.p + (i) + 1) - 1))
#define P_stopAll(patience) (THREADS ? stop_all(cx, patience) : 1)
#define P_goOn() ({ if (THREADS) go_on(cx); })
#define P_hire() hire_thread(cx)
#define P_isThread() (HOME(cx) != cx)
#define P_spin() spin(cx)
#define MAY_REST() ({ if (THREADS && UNLIKELY(DEPTH() < cx->restDepth)) meanwhile(cx, DEPTH()); })
#define MEANWHILE() ({ FENCE(__ATOMIC_SEQ_CST); if (THREADS && UNLIKELY(FOUND(cx->home->stops) || DEPTH() < cx->restDepth)) meanwhile(cx, DEPTH()); })
FN bool come_together(Cx* cx);
FN void part(Cx* cx);
#define P_comeTogether() come_together(cx)
#define P_part() part(cx)
#define P_typedAddress(T, K, D, Z, a, i) ((void)cx, (u64)((T*)a.p + (i)))
#define P_mayHaveThreads() (cx->self == 1ull << 48 && !cx->task && !cx->record && BY_MACHINE(cpu_has & 1, 1)) // Only with AVX are sixteen bytes moved at once.
#define P_isTogether() (THREADS && cx->isTogether)
#define P_memory() ((void)cx, memory_size())
#define P_usedIn(region) used_in(region)
#define P_offsetIn(o, word) (__atomic_load_n((u64*)(HEAP + (o)) + (word), __ATOMIC_RELAXED) ^ (u64)HEAP)
#define P_unitsAt(block) ((i64)META[block].units)
#define P_dirAt(block) ((i32)META[block].dir)
#define P_backAt(block) (META[block].back)
#define P_isAway(block) (META[block].away)
#define SEWN(block) cx->held[(3 << 24) + (block) / 8] // behind the last block
#define P_isSewn(block) (FOUND(SEWN(block)) >> (block) % 8 & 1)
FN bool is_filled(u32 head);
#define P_isFilled(head) is_filled(head)
#define P_fill(head) ((void)(META[head].isOfImage || madvise(HEAP + START_OF((u64)(head)), AT_MOST(META[head].units, 1 << 18) * 16ull, 23 /* MADV_POPULATE_WRITE */)))
#define P_peek(o) FOUND(*(u64*)AT(o))
#define P_valueAt(o) WEAK(value_at(cx, o))
#define P_refAt(o) ({ u64 w_ = FOUND(*(u64*)AT(o)) - (u64)HEAP; (i64)(w_ < HEAP_SIZE ? w_ : 0); })

// -- isolates --

// A value outside of all heaps. `spans` are the long cells that go with it as they are, and the tickets in it with the highest bit set.
struct Letter { u32 kind, count, next, *spans; u64 size, used; _Alignas(16) char data[]; };
// Tables after TASKS. By block: the next span in the list that it is in, or how many share it. By directory: the spans that nobody owns.
#define LINKS ((u32*)TABLES)
#define POOL (LINKS + (1 << 26))
#define BOXES ((struct Letter**)(POOL + (1 << 26)))
// For every 32 KB: a copy has set a card.
#define WRITTEN ((u8*)(POOL + (1 << 25)))
#define P_written(i) ((void)cx, __atomic_exchange_n((u64*)WRITTEN + (i), 0, __ATOMIC_RELAXED))
#define P_isWritten(i) (((u64*)WRITTEN)[i] != 0)
#define CONTEXTS ((Cx**)(BOXES + (1 << 24)))
#define COMMON ((u8*)META - (1 << 28))
#define IN_HEAP(p) ((u64)(p) - (u64)HEAP < HEAP_SIZE)
// For every KB with cells that threads keep to themselves: the context whose threads it belongs to. The first one has 0.
#define STAMPS ((u16*)(TABLES + (3ull << 29)))
#define IS_PRIVATE(dir) (THREADS && kinds[(dir) / CLASSES].isPrivate)
#define IS_KEPT(p) (!THREADS || !IN_HEAP(p) || STAMPS[((u64)(p) - (u64)HEAP) >> 10] == cx->stamp)
_Static_assert((u64)(CONTEXTS + 65536) <= (u64)NUMBERS - PAGE && (u64)(NUMBERS + 65536 * CLASSES) <= (u64)COMMON && (u64)&META[BLOCK_OF(HEAP_SIZE) + 1] <= (u64)STAMPS, "");
// Where cells may be moved: the blocks into which a number points, the cells that have been hashed, and the hashes of those that have been moved.
#define POINTED ((u64*)(TABLES + (4ull << 30)))
#define HASHED (POINTED + (HEAP_SIZE >> 10))
// The hash of what lies before the first may not be its address. Before the second, it may have to be noted that one has been taken.
#define HASHED_TO ((u64*)NUMBERS)[-1]
#define NOTES_TO ((u64*)NUMBERS)[-2]
// Neither holds for so many bytes from there on, to which an image has brought nothing that was moved.
#define UNMOVED ((u64*)NUMBERS - 4)
#define FORMER ((u32*)(HASHED + (HEAP_SIZE >> 10)))
#define P_common() (BESIDE ? survive() : (void)0, (Sl){ COMMON, 1 << 28 })
#define P_seal(T, K, D, Z, box, v) ({ T v_ = v; struct Letter size_ = { 0 }; cx->letter = &size_; D(cx, &v_, measure); \
    AT_ONCE(T* to_ = new_letter(cx, K, sizeof(T)); *to_ = v_; D(cx, to_, pack); post(cx, box)); })
#define P_open(T, K, D, Z, box) ({ T v_; AT_ONCE(v_ = *(T*)fetch(cx, box, K); D(cx, &v_, unpack); discard(cx)); v_; })
#define P_discard(box) AT_ONCE(fetch(cx, box, A_STRING); discard(cx))
#define P_shorter(a, n) ({ REQUIRE((u64)(n) <= (u64)a.len); (Sl){ a.p, n }; })
#define P_share(a, n) ({ REQUIRE((u64)(n) <= (u64)a.len); AT_ONCE(share(cx, a.p, true)); (Sl){ a.p, n }; })
// So many bytes from there on are of one buffer.
#define REACH (5ull << 30)
#define IS_FAR(p) ((u64)(p) - (u64)HEAP - SMALL < HEAP_SIZE - SMALL && !((u64)(p) % BLOCK) && META_OF(p)->units >= REACH / 16)
#define P_isFar(a) ((void)cx, IS_FAR(a.p) && IS_SHARED(META_OF(a.p)))
#define P_fence(a) ({ REQUIRE(IS_FAR(a.p)); INSIST(!mprotect(a.p, REACH, PROT_NONE)); AT_ONCE(share(cx, a.p, false)); (Sl){ a.p, 0 }; })
#define P_unfence(a, n) ({ REQUIRE(P_isShared(a) && IS_FAR(a.p) && (u64)(n) <= REACH && (n) >= a.len); unfence(a, n); })
#define P_aim(a, e) ({ REQUIRE(P_isFar(P_alsoShared(a))); cx->aim = a.p, cx->fault = THROWN(e); (void)0; })
#define P_isAimedAt(a, isNow) (((isNow) ? cx->far : cx->aim) == (char*)a.p)
#ifdef __BRAIDS__ // For bun/cc all that precedes a volatile access has been done by then.
#define FAR(T) typedef volatile UNALIGNED(T) far_##T;
#else
#define FAR(T)
#endif
FAR(u8) FAR(i8) FAR(u16) FAR(i16) FAR(u32) FAR(i32) FAR(u64) FAR(f32) FAR(f64) FAR(u64x2)
FN void land(void);
#if __has_attribute(swiftcall) && defined CASE // It keeps no registers, and gets the arguments where they are to be.
#define LAND_AGAIN(clo, a, b, c, d, e) \
    ({ INSIST(!P_isTask()); BY_MACHINE(((u64(CASE*)(u64, Cx*, u64, u64, ptr, u64, u64, u64, u64, u64))land)(0, cx, 0, 0, clo, (u64)(a), (u64)(b), (u64)(c), (u64)(d), (u64)(e)), \
        ((u64(CASE*)(Cx*, Cx*, u64, u64, u64, u64, u64, u64, u64, ptr, u64, u64, u64, u64, u64))land)(cx, BY_MACHINE(0, cx), 0, 0, 0, 0, 0, 0, 0, clo, (u64)(a), (u64)(b), (u64)(c), (u64)(d), (u64)(e))); })
#if defined __STENCILS__ && !defined __aarch64__ // With no landing to be put aside, it jumps. Then not even rbp is kept.
FN void land_first(void);
#define LAND(plainly, clo, a, b, c, d, e) (cx->landing ? LAND_AGAIN(clo, a, b, c, d, e) : ({ INSIST(!P_isTask()); \
    u64 r_ = ((OURS u64(*)(Cx* STAYS, ptr, u64, u64, u64, u64, u64))__bare(land_first))(cx, clo, (u64)(a), (u64)(b), (u64)(c), (u64)(d), (u64)(e)); cx->far = 0, cx->landing = 0; r_; }))
#else
#define LAND(plainly, ...) LAND_AGAIN(__VA_ARGS__)
#endif
#else
#define LAND(plainly, ...) plainly
#endif
#define ONE_MORE(head) (cx->held[head] += cx->held[head] < 255) // No fewer than its owners here. The count ends at 255.
#define P_isShared(a) ((void)cx, IN_HEAP(a.p) && IS_SHARED(META_OF(a.p)) && (char*)a.p == HEAP + START_OF((u64)(META_OF(a.p) - META)))
#define P_alsoShared(a) ({ INSIST(P_isShared(a) && cx->held[META_OF(a.p) - META]); ONE_MORE(META_OF(a.p) - META); a; })
#define P_self() (BESIDE && cx->task ? cx->worksFor : cx->self >> 48 | (u64)cx->serial << 16)
#define P_taskNumber() (cx->task)
#define P_sleepsMuch(yes) ((void)(cx->sleepsMuch = (yes)))
#define P_current() (cx->current)
#define P_setCurrent(crew) ((void)(cx->current = (crew)))
#define STAND_STILL() ({ if (cx->isOut) halt(cx); cx->current = 0; })
#define KEEP_AWAY(ends) ({ if (UNLIKELY(cx->task)) give_up(cx); else if (UNLIKELY(cx->current || cx->record)) { if (ends) P_endRecord(); STAND_STILL(); } })
#define P_hold() ({ if (BESIDE && P_stackIsLow(0)) survive(); HOLD(cx); })
#define P_letBe() LET(cx)
#define P_lingering() (cx->lingers ? 1 + FOUND(cx->mustEnd) : 0)
#define P_leave() ({ INSIST(cx->isCalled); siglongjmp(cx->leave, 1); })
#define P_recruit() (NOTE(), recruit(cx))
#define P_launch(who, entry, argument) launch(cx, who, entry, argument)
#define P_terminate(who) terminate(cx, who)
#define P_askAfter(ms) (NOTE(), ask_after(cx, ms))
#define P_askedIn() (u32)(IS_WOVEN(cx->askedAt) ? 1 : cx->askedAt - (u64)ask_after + (1 << 29) < 1 << 30 ? 2 : 0)
#define P_confine(seconds, bytes, nowhere) ((void)cx, confine(seconds, bytes, nowhere))

// -- arrays --

// A header may lie in a buffer that it shares with another owner: it is read first, written next, and the elements come last.
#define V(a) ((Vec*)(a))
INLINE Sl left(Vec v) { return (Sl){ v.p, v.len }; }
// On Zen `rep movsb`, which the C library takes above 2 KB, is fifteen times slower where it writes 1 to 15 bytes further into a page than it reads.
RARE NOINLINE void move_much(char* to, const char* from, u64 n) {
    u64 ahead = (u64)to - (u64)from, step = ahead >= n && (ahead - 1 & 4095) < 15 ? 2048 : n;
    for (u64 i = 0; i < n; i += step) memmove(to + i, from + i, n - i < step ? n - i : step);
}
// To write where a distant processor has read takes ten times as long, unless it goes past the cache.
NOINLINE void move_past(char* to, const char* from, u64 n) {
    if (BY_MACHINE(n < 4096 || (u64)to - (u64)from < n || (u64)from - (u64)to < n, 1)) return move_much(to, from, n);
    typedef UNALIGNED(Two) Loose;
    u64 i = -(u64)to % 64, end = n - (n - i) % 64;
    memcpy(to, from, i), memcpy(to + end, from + end, n - end);
    BY_MACHINE(for (; i < end; i += 16) __asm__ volatile("movntdq %1,%0" : "=m"(*(Two*)(to + i)) : "x"(*(const Loose*)(from + i))); __asm__ volatile("sfence" ::: "memory"), );
}
#define P_copyPast(a, to) ({ REQUIRE((u64)a.len <= (u64)to.len); move_past(to.p, a.p, a.len); })
#define MOVE(T, Z, to, from, n) ({ T* to_ = (to); u64 size_ = (n) * sizeof(T); if (Z) before((ptr)to_, size_); UNLIKELY(size_ > 2048) ? move_much((ptr)to_, (ptr)(from), size_) : (void)memmove(to_, from, size_); })
#define CLEAR(T, Z, e, n) if (Z) before((ptr)(e), (n) * sizeof(T)), memset(e, 0, (n) * sizeof(T))
// The address of a variable comes as a `u16*`, or as a `u32*` if it is likely to be empty and to get a constant number of elements.
#define IS_NEW(a) ((sizeof *(a) == 4 || __builtin_constant_p(!V(a)->p)) && !V(a)->p)
#define GROW(T, K, Z, a, need, fills) ({ u32 l_ = V(a)->len; u64 to_ = (need), how_ = K | Z << 16 | fills << 17 | sizeof(T) << 32; FITS(to_, sizeof(T)); \
    Sl g_ = IS_NEW(a) && IF_CLANG(__builtin_constant_p(to_), 1) && to_ <= 256 / sizeof(T) ? grown(cx, 0, l_, V(a)->cap, to_, how_) \
        : sizeof(T) != 8 || to_ > 32 || V(a)->p ? vec_grown(cx, V(a)->p, l_, V(a)->cap, to_, how_) : to_ == 4 ? four_words(cx, how_) : few_words(cx, to_, how_); \
    if (sizeof *(a) != 2 && sizeof *(a) != 4) BEFORE(a, 8); *V(a) = (Vec){ g_.p, l_, g_.len }; (void)0; })
#define ROOM(T, K, Z, a, n, fills) if (UNLIKELY((u64)V(a)->len + (n) > V(a)->cap)) GROW(T, K, Z, a, (u64)V(a)->len + (n), fills)
#define P_vecPush(T, K, D, Z, a, v) ({ (void)cx; u32 n_ = V(a)->len; if (UNLIKELY(n_ == V(a)->cap)) GROW(T, K, Z, a, n_ ? n_ + 1ull : 4, 0); T* e_ = V(a)->p; if (Z) ABOUT(e_ + n_); V(a)->len = n_ + 1; e_[n_] = v; (void)0; })
#define P_vecPop(T, K, D, Z, a) ({ REQUIRE(V(a)->len); T* e_ = (T*)V(a)->p + V(a)->len - 1; T v_ = *e_; if (Z) ABOUT(e_); V(a)->len--; if (Z) memset(e_, 0, sizeof(T)); v_; })
#define P_vecReserve(T, K, D, Z, a, n) ({ (void)cx; ROOM(T, K, Z, a, (u64)(n), 0); (void)0; })
// Room for `n` elements, of which an empty variable is about to get `m`, one `vecNext` after the other.
#define P_vecBegun(T, K, D, Z, a, n, m) ({ u32 c_ = class_of((n) * sizeof(T)); *V(a) = (Vec){ FIRST_BUFFER(cx, K, c_, Z, Z ? (m) * sizeof(T) : ~0ull), 0, capacity(c_, sizeof(T)) }; (void)0; })
#define P_vecFirst(T, K, D, Z, a, n) P_vecBegun(T, K, D, Z, a, n, n)
#define P_vecNext(T, K, D, Z, a, v) ((void)(((T*)V(a)->p)[V(a)->len++] = v))
#define P_vecTruncate(T, K, D, Z, a, n) ({ u32 n_ = V(a)->len; REQUIRE((u64)(n) <= n_); T* e_ = V(a)->p; V(a)->len = (n); for (u32 i_ = (n); i_ < n_; i_++) D(cx, &e_[i_]); CLEAR(T, Z && (n) < n_, e_ + (n), n_ - (n)); (void)0; })
#define P_vecSwap(T, K, D, Z, a, i, j) ({ REQUIRE((u64)(i) < V(a)->len && (u64)(j) < V(a)->len); T* e_ = V(a)->p; if (Z) ABOUT(e_ + (i)), ABOUT(e_ + (j)); T t_ = e_[i]; e_[i] = e_[j]; e_[j] = t_; (void)0; })
#define P_vecInsert(T, K, D, Z, a, i, v) ({ (void)cx; u32 n_ = V(a)->len; REQUIRE((u64)(i) <= n_); ROOM(T, K, Z, a, 1, 1); T* e_ = (T*)V(a)->p + (i); V(a)->len = n_ + 1; MOVE(T, Z, e_ + 1, e_, n_ - (i)); if (Z) ABOUT(e_); *e_ = v; (void)0; })
#define P_vecRemove(T, K, D, Z, a, i) ({ REQUIRE((u64)(i) < V(a)->len); T* e_ = (T*)V(a)->p + (i); u32 n_ = --V(a)->len - (i); T v_ = *e_; MOVE(T, Z, e_, e_ + 1, n_); CLEAR(T, Z, e_ + n_, 1); v_; })
#define P_vecDrain(T, K, D, Z, a, i, n) ({ (void)cx; Vec r_ = { 0 }; if (n) GROW(T, K, Z, (u16*)&r_, n, 1); REQUIRE((u64)(i) <= V(a)->len && (u64)(n) <= V(a)->len - (i)); if (n) { T* e_ = (T*)V(a)->p + (i); u32 n_ = (V(a)->len -= (n)) - (i); MOVE(T, 0, r_.p, e_, n); r_.len = (n); MOVE(T, Z, e_, e_ + (n), n_); CLEAR(T, Z, e_ + n_, n); } r_; })
#define P_vecInsertAll(T, K, D, Z, a, i, b) ({ (void)cx; u32 n_ = V(a)->len; REQUIRE((u64)(i) <= n_); if (b.len) { ROOM(T, K, Z, a, b.len, 1); T* e_ = (T*)V(a)->p + (i); V(a)->len = n_ + b.len; MOVE(T, Z, e_ + b.len, e_, n_ - (i)); MOVE(T, Z, e_, b.p, b.len); } if (b.p) free_buffer(cx, b.p); (void)0; })
#define P_vecAppendCopies(T, K, D, Z, a, b, i, n) ({ (void)cx; REQUIRE((u64)(i) <= V(b)->len && (u64)(n) <= V(b)->len - (i)); if (n) { bool new_ = !V(a)->p; ROOM(T, K, Z, a, (u64)(n), 1); MOVE(T, Z && !new_, (T*)V(a)->p + V(a)->len, (T*)V(b)->p + (i), n); V(a)->len += (n); } (void)0; })
#define P_vecMove(T, K, D, Z, a, to, from, n) ({ REQUIRE((u64)(to) <= V(a)->len && (u64)(n) <= V(a)->len - (to) && (u64)(from) <= V(a)->len && (u64)(n) <= V(a)->len - (from)); MOVE(T, Z, (T*)V(a)->p + (to), (T*)V(a)->p + (from), n); (void)0; })
#define P_vecPut(T, K, D, Z, a, i, v) ({ (void)cx; REQUIRE((u64)(i) < V(a)->cap); T* e_ = (T*)V(a)->p + (i); if (Z) ABOUT(e_); *e_ = v; (void)0; })
#define P_lodge(T, K, D, Z, a, room, n) ({ (void)cx; REQUIRE(!V(a)->p && (u64)(n) <= room.len); for (u64 i_ = (n); i_ < room.len; i_++) ((u64*)room.p)[i_] = 0; *V(a) = (Vec){ room.p, (n), room.len }; (void)0; })
#define P_vecClaim(T, K, D, Z, a, n) ({ (void)cx; REQUIRE((u64)(n) <= V(a)->cap); V(a)->len = (n); (void)0; })
#define P_holdsAddress(T, K, D, Z) Z
#define P_moveHere(T, K, D, Z, a, i) ({ REQUIRE((u64)(i) < V(a)->len); T* e_ = (T*)V(a)->p + (i); T v_ = *e_; CLEAR(T, Z, e_, 1); D(cx, &v_, bring); v_; })
#define P_lendPart(T, K, D, Z, a, i, n) ({ Sl s_ = P_typedSub(T, K, D, Z, a, i, n); INSIST(!IS_SHARED(META_OF(a.p))); if (TASK_AT(s_.p) != cx->task) cx->lent = (u64)s_.p, cx->lentSize = s_.len * sizeof(T); \
    __asm__ volatile("" : "+r"(s_.p) :: "memory"); s_; })
#define ATOM(s, i, log2, OF) ({ char* p_ = (char*)s.p + (i); REQUIRE((u64)(i) < (u64)s.len && (u64)(s.len - (i)) >> (log2) && !((u64)p_ & ((1 << (log2)) - 1))); \
    (log2) == 0 ? OF(u8) : (log2) == 1 ? OF(u16) : (log2) == 2 ? OF(u32) : OF(u64); })
#define LOADED(T) (u64)__atomic_load_n((T*)p_, __ATOMIC_SEQ_CST)
#define SWAPPED(T) ({ T found_ = old_; __atomic_compare_exchange_n((T*)p_, &found_, new_, 0, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST); (u64)found_; })
#define P_atomicLoad(s, i, log2) ((void)cx, ATOM(s, i, log2, LOADED))
#define P_compareExchange(s, i, log2, old, new) ({ (void)cx; u64 old_ = (old), new_ = (new); ATOM(s, i, log2, SWAPPED); })
#define EXCHANGED(T) (u64)__atomic_exchange_n((T*)p_, new_, __ATOMIC_SEQ_CST)
#define ADDED(T) (u64)__atomic_fetch_add((T*)p_, new_, __ATOMIC_SEQ_CST)
#define P_exchange(s, i, log2, new) ({ (void)cx; u64 new_ = (new); ATOM(s, i, log2, EXCHANGED); })
#define P_atomicAdd(s, i, log2, more) ({ (void)cx; u64 new_ = (more); ATOM(s, i, log2, ADDED); })
#define P_isMine(s) (MAY(s, ASKS) && !P_threads())
#define P_typedNew(T, K, D, Z, n) ({ FITS(n, sizeof(T)); REQUIRE((u64)(n) < (1ull << 38)); (Sl){ (n) ? new_buffer(cx, K, class_of((n) * sizeof(T)), 0, 0) : 0, n }; })
#define P_typedStale(T, K, D, Z, n) ({ FITS(n, sizeof(T)); REQUIRE((u64)(n) < (1ull << 38)); (Sl){ (n) ? new_buffer(cx, K, class_of((n) * sizeof(T)), 0, AS_IT_IS((n) * sizeof(T))) : 0, n }; })
#define P_typedPart(T, K, D, Z, a, i, n) ((Sl){ (T*)a.p + (i), n })
#define P_typedSub(T, K, D, Z, a, i, n) ({ REQUIRE((u64)(i) <= (u64)a.len && (u64)(n) <= (u64)(a.len - (i))); P_typedPart(T, K, D, Z, a, i, n); })
#define P_typedCopy(T, K, D, Z, a, at, b) ({ REQUIRE((u64)(at) <= (u64)a.len && (u64)b.len <= (u64)(a.len - (at))); MOVE(T, Z, (T*)a.p + (at), b.p, b.len); (void)0; })
#define P_typedLarger(T, K, D, Z, a, n, v) ({ u64 n_ = (n) > a.len ? (n) : a.len; FITS(n_, sizeof(T)); Sl g_ = vec_grown(cx, 0, 0, 0, n_ + !n_, K | Z << 16 | 1 << 17 | sizeof(T) << 32); \
    memmove(g_.p, a.p, a.len * sizeof(T)); for (i64 i_ = a.len; i_ < g_.len; i_++) ((T*)g_.p)[i_] = v; g_; })
#define P_typedWider(T, K, D, Z, a, n) ({ u64 n_ = (n) > a.len ? (n) : a.len; FITS(n_, sizeof(T)); wider(cx, a, n_ + !n_, K | Z << 16 | sizeof(T) << 32); })
#define P_typedMoved(T, K, D, Z, a, n) ({ (void)cx; Sl m_ = P_typedWider(T, K, D, Z, a, n); CLEAR(T, Z, a.p, a.len); m_; })
#define P_typedOne(T, K, D, Z, p) ((Sl){ p, 1 })
#define P_lastingAs(T, K, D, Z, a) ({ REQUIRE(!((u64)a.p & (sizeof(T) - 1))); (Sl){ a.p, (u64)a.len / sizeof(T) }; })
#define P_lastingBytes(T, K, D, Z, a) ((Sl){ a.p, a.len * sizeof(T) })
#define P_typedNear(T, K, D, Z, bytes) ((void)cx, (Sl){ 0, 0 })
#define LARGER_AT(at, T, K, D, Z, a, n, v) ((u64)a.len > (n) ? P_typedLarger(T, K, D, Z, a, n, v) : ({ T *p_ = (ptr)(at), v_ = v; memmove(p_, a.p, a.len * sizeof(T)); for (i64 i_ = a.len; i_ < (n); i_++) p_[i_] = v_; (Sl){ p_, n }; }))
#define P_typedOffset(T, K, D, Z, a, b) (((u64)b.p - (u64)a.p) / sizeof(T))
#define P_typedApart(T, K, D, Z, a, b) (a.p == b.p || (T*)a.p + a.len <= (T*)b.p || (T*)b.p + b.len <= (T*)a.p)
#define P_typedSame(T, K, D, Z, a, at, b) ({ REQUIRE((u64)(at) <= (u64)a.len && (u64)b.len <= (u64)(a.len - (at))); !memcmp((T*)a.p + (at), b.p, b.len * sizeof(T)); })
#define P_fixedNew(T, K, D, Z, n, clears) ({ FITS(n, sizeof(T)); new_tail(cx, K, 8, sizeof(T), n, 0, 0, clears, Z, false); })
#define P_isZero(T, K, D, Z, v) ({ T v_ = v; !memcmp(&v_, (char[sizeof(T) + 1]){ 0 }, sizeof(T)); })
#define P_fixedCopy(T, K, D, Z, a, at, b, from, n) ({ REQUIRE((u64)(at) <= FIXED_LEN(a) && (u64)(n) <= FIXED_LEN(a) - (at) && (u64)(from) <= FIXED_LEN(b) && (u64)(n) <= FIXED_LEN(b) - (from)); MOVE(T, Z, (T*)FIXED_DATA(a) + (at), (T*)FIXED_DATA(b) + (from), n); (void)0; })
#define P_fixedLoad(T, K, D, Z, a, b, from) ({ u64 n_ = FIXED_LEN(a); REQUIRE((u64)(from) <= V(b)->len && n_ <= V(b)->len - (from)); T *in_ = (T*)FIXED_DATA(a), *of_ = (T*)V(b)->p + (from); \
    if (n_ > 16) MOVE(T, Z, in_, of_, n_); else { if (Z) before((ptr)in_, n_ * sizeof(T)); for (u64 i_ = 0; i_ < n_; i_++) { in_[i_] = of_[i_]; __asm__("" : "+r"(i_)); } } (void)0; })
#define P_fixedSame(T, K, D, Z, a, i, b, j, n) ({ REQUIRE((u64)(i) <= FIXED_LEN(a) && (u64)(n) <= FIXED_LEN(a) - (i) && (u64)(j) <= FIXED_LEN(b) && (u64)(n) <= FIXED_LEN(b) - (j)); !memcmp((T*)FIXED_DATA(a) + (i), (T*)FIXED_DATA(b) + (j), (n) * sizeof(T)); })
#define P_textNew(v, n) ({ REQUIRE((u64)(n) <= sizeof(v)); ptr s_ = new_tail(cx, KIND_STR8, sizeof(Str8), 1, sizeof(v), CID_STR8, 0, 0, 0, false); \
    *(UNALIGNED(__typeof__(v))*)((Str8*)s_ + 1) = (v); STR_HASH(s_) = 0; STR_LEN(s_) = (n); s_; })
#define P_longerTextNew(v, n) ((void)cx, P_textNew(v, n))
#define P_weakNew(T, K, D, Z, n) ((void)cx, P_fixedNew(T, K, D, Z, n, 1))
#define P_pairsNew(T, K, D, Z, n) ((void)cx, P_fixedNew(T, K, D, Z, n, 1))
#define P_stackNew(T, K, D, Z, n) ((void)cx, P_fixedNew(T, K, D, Z, n, 1))
#define P_watch(T, K, D, Z, a, tag) P_stackInUse(a, tag)
#define P_stackInUse(a, n) ((void)cx, ((struct Fixed*)(a))->unused = (n), (void)0)
#define P_seen() (cx->seen)
#define P_setSeen(n) ((void)(HOME(cx)->seen = (n)))
#define P_stackUsed(a) ((void)cx, (i64)((struct Fixed*)(a))->unused)
#define P_windowAt(T, K, D, Z, a, i) ({ (void)cx; REQUIRE((u64)(i) + 65536 <= FIXED_LEN(a)); (ptr)((char*)((T*)FIXED_DATA(a) + (i)) + 128); })
#define WINDOW(T, w) ((T*)((char*)(w) - 128)) // Twice as many are within a byte's reach.
FN i32 load(Cx* cx, Sl path, bool isForAll);
FN ptr take_up(Cx* cx, u32 i);
SHARED const struct Addition* g_addition;
#define IS_FIRST(cx) (cx->self == 1ull << 48 && HOME(cx) == cx)
#define P_load(path) (IS_FIRST(cx) ? load(cx, path, false) : -1)
#define P_loadForAll(path) ({ HOLD(cx); i32 n_ = load(cx, path, true); LET(cx); n_; })
#define P_takeUp(i) take_up(cx, i)
static ptr* added_literal(u64 i) {
    static const struct Addition* of;
    static const struct Piece* const* p;
    static u64 from;
    REQUIRE(g_addition);
    if (of != g_addition || i < from) of = g_addition, p = of->pieces, from = 0;
    for (;; from += (*p++)->count) {
        REQUIRE(*p);
        if (i - from < (*p)->count) return (*p)->literals + (i - from);
    }
}
#define P_added(i) ({ REQUIRE(IS_FIRST(cx)); *added_literal(i); })
#define P_useInstead(i, s) ({ ptr* o_ = added_literal(i); REQUIRE(IS_FIRST(cx) && CID(*o_) == CID(s) && IS_ATOM(s) && IS_ATOM(*o_) && str_same(s, *o_)); *o_ = (s); (void)0; })
#define P_install() ({ REQUIRE(IS_FIRST(cx) && g_addition); g_addition->install(cx); })
FN i32 welcome(Sl path);
// The last stage is in the range, and the number is that of a stage.
#define IS_DECLARED(x, first, more) ({ u64 h_; memcpy(&h_, x, 8); (((u32)(h_ << 16 | h_ >> 48) & 0x8000FFFFu) - (0x80000000u + (first)) <= (more)); })
SHARED const struct Guest* g_guests[256];
SHARED u32 g_unclaimed[4];
#define GUEST_AT(i) ({ REQUIRE(IS_FIRST(cx) && g_guests[(u8)(i)]); g_guests[(u8)(i)]; })
#define P_welcome(path) (NOTE(), IS_FIRST(cx) ? welcome(path) : -1)
#define P_freeForGuests(g, what) (IS_HOST && IS_FIRST(cx) ? (i64)(g_guests[(u8)(g)] ? g_guests[(u8)(g)]->from : g_unclaimed)[(what) & 3] : -1)
#define P_textOfGuest(g, i) ((u64)(i) < GUEST_AT(g)->texts ? GUEST_AT(g)->text[i] : 0)
#define P_atomForGuest(g, i, s) ({ ptr t_ = P_textOfGuest(g, i); REQUIRE(t_ && CID(t_) == CID(s) && IS_ATOM(s) && str_same(s, t_)); GUEST_AT(g)->text[i] = (s); (void)0; })
// A guest has said: what has that class leads, after its header, to a cell with a number at that place.
#define P_hasSpot(x, w) (IS_CELL0(x) && CID(x) == (u32)(w))
#define SPOT(x, w) ({ REQUIRE(P_hasSpot(x, w)); (f64*)(((char**)(x))[1] + ((w) >> 32)); })
#define P_numberAtSpot(x, w) purified(*SPOT(x, w))
#define P_putAtSpot(x, w, d) ((void)(*SPOT(x, w) = (d)))
#define P_doorOfGuest(T, K, D, Z, g) (((OURS ptr (*)(Cx* STAYS))GUEST_AT(g)->door)(cx))
#define P_arbitrary(T, K, D, Z) ({ (void)cx; fatal("only a model"); T none_; none_; })
FN void mark_for(Cx* cx, u64 at, bool inside);
#define P_single(c) literals[(u8)(c)]
#define P_literalAt(i) places[(u32)(i) & (sizeof places / sizeof *places - 1)]
#define P_literal(i) ((u64)(i) < sizeof literals / sizeof *literals && !cut_off((u64)literals[i]) ? literals[i] : 0)
#define P_asAtom(s) (s)
#define LOAD(T, s, i) ({ T v_; memcpy(&v_, (char*)s.p + (i), sizeof(T)); v_; })
#define STORE(T, s, i, v) ({ T v_ = (v); memcpy((char*)s.p + (i), &v_, sizeof(T)); (void)0; })
#define P_load16(s, i) LOAD(u16, s, i)
#define P_load32(s, i) LOAD(u32, s, i)
#define P_load64(s, i) LOAD(u64, s, i)
#define P_store16(s, i, v) STORE(u16, s, i, v)
#define P_store32(s, i, v) STORE(u32, s, i, v)
#define P_store64(s, i, v) STORE(u64, s, i, v)
#define P_bitsOf32(x) ({ f32 f_ = (x); u32 u_; memcpy(&u_, &f_, 4); u_; })
#define P_rawOf32(x) ({ u32 u_ = (x); f32 f_; memcpy(&f_, &u_, 4); f_; })
#define P_floatOf32(x) ({ u32 u_ = (x); f32 f_; memcpy(&f_, &u_, 4); f_ == f_ ? f_ : (f32)PURE_NAN; })
#define P_bytesOf(a) ((Sl){ FIXED_DATA(a), FIXED_LEN(a) })
#define P_unitsOf(a) P_bytesOf(a)
#define P_bytesOfUnits(a) ((Sl){ FIXED_DATA(a), FIXED_LEN(a) * 2ll })

// -- numbers --

#define P_trunc(x) __builtin_trunc(x)
#define P_floor(x) __builtin_floor(x)
#define P_ceil(x) __builtin_ceil(x)
INLINE f64 P_round(f64 x) { f64 c = P_ceil(x); return c - 0.5 > x ? c - 1.0 : c; }
#if defined __clang__ || defined __aarch64__
#define P_sqrt(x) __builtin_sqrt(x)
#else
#define P_sqrt(x) _mm_cvtsd_f64(_mm_sqrt_pd(_mm_set_sd(x))) // the builtin is a call
#endif
#define P_clz32(x) ((x) ? __builtin_clz(x) : 32)
#define P_ctz64(x) ((x) ? __builtin_ctzll(x) : 64)
#define P_popcount(x) __builtin_popcountll(x)
#define P_clz64(x) ((x) ? __builtin_clzll(x) : 64)
#define P_bitsOf(x) bits_of(x)
#define P_rawOf(x) f64_of(x)
#define IS_NAN(b) (b << 1 > 0xFFE0000000000000ull)
#define PLAIN_IS_NAN(b) (b << 1 > 0xFFE0000000000000ull)
#define P_floatOf(x) ({ u64 b_ = (x); UNLIKELY(IS_NAN(b_)) ? PURE_NAN : f64_of(b_); })
#define P_toFloat(T, K, D, Z, x) ((f64)(x))
#define OF_TWO(name, is, signs, arm64) /* which of them it is cannot be foretold, so there is no branch for it */ \
    INLINE f64 name(f64 a, f64 b) { \
        if (UNLIKELY(__builtin_isunordered(a, b))) return PURE_NAN; \
        f64 x = a is b ? a : b, y = b is a ? b : a; \
        BY_MACHINE(__asm__(signs " %1,%0" : "+x"(x) : "x"(y)), __asm__(arm64 " %d0,%d1,%d2" : "=w"(x) : "w"(a), "w"(b))); \
        return x; \
    }
OF_TWO(larger, >, "andpd", "fmax") OF_TWO(smaller, <, "orpd", "fmin")
#define P_orNaN(isMissing, x) (UNLIKELY(isMissing) ? PURE_NAN : (x))
#ifdef __QUIETS_NANS__ // x * 1 is not taken for x
#define UNQUIET(isMissing, x) (x)
#else
#define UNQUIET P_orNaN
#endif
#define HASH_OF(x, to) ({ u64 a_ = (u64)(x); UNLIKELY(a_ - (u64)HEAP < (to) && a_ - UNMOVED[0] >= UNMOVED[1]) ? hash_slowly(a_) : (u32)(a_ >> 4); })
#define P_addressHash(T, K, D, Z, x) HASH_OF(x, NOTES_TO)
#define P_hashOfKey(T, K, D, Z, x) HASH_OF(x, HASHED_TO)
#define P_sameWord(a, b) ((a) == (b))
#define P_asWord(T, K, D, Z, x) ((u64)(x))
#define P_mulHigh(a, b) ((u64)(((unsigned __int128)(a) * (b)) >> 64))

// -- the system --

SHARED int g_argc, g_envc;
SHARED char** g_argv;
#ifndef __aarch64__
INLINE i64 system_call(i64 n, i64 a, i64 b, i64 c, i64 d, i64 e, i64 f) {
    register i64 r10 __asm__("r10") = d, r8 __asm__("r8") = e, r9 __asm__("r9") = f;
    __asm__ volatile("syscall" : "+a"(n) : "D"(a), "S"(b), "d"(c), "r"(r10), "r"(r8), "r"(r9) : "rcx", "r11", "memory");
    return n;
}
#endif
// While an image is being made for the file `g_image`, the process ends before it hears of what is outside of it, and says how far it has got. Copies do not run then.
SHARED u64 g_step, g_seed;
SHARED i32 g_image, g_isPlaced;
SHARED bool g_isConfined;
FN i32 preserve(Cx* cx, u32 word, bool isTrial);
FN bool make_pattern(Cx* cx, u32 entry);
FN __attribute__((noreturn)) void start_afresh(u64 seed), outside(void);
#if (defined HOST || PRESERVES) && !defined ADDITION && !defined BUN
#define HAS_IMAGES 1
#define NOTE() ((void)(UNLIKELY(g_step) && (outside(), 0)))
#else
#define HAS_IMAGES 0
#define NOTE() 0
#endif
#define P_forbid(step) ({ u64 was_ = g_step | (u64)cx->isExcused << 63; cx->isExcused = (step) >> 63; g_step = g_image ? (step) << 1 >> 1 : 0; was_; })
SHARED bool g_hasActed, g_watches;
FN bool watch(bool isOn);
#define P_mindCalls(isOn) ((void)cx, WATCHES && watch(isOn))
#ifndef MADE_BY
#define MADE_BY 0
#endif
#define P_madeBy(out) ((void)cx, copy_out(MADE_BY, out))
#define P_mayGoOver() ((void)cx, WATCHES && g_watches && g_named && !g_hasActed)
#define P_goOver(lastWords, code) ((void)cx, GO_OVER(lastWords.p, lastWords.len, code))
#define P_isPreserved() ((void)cx, g_image != 0)
#define P_hasImage() ((void)cx, g_isPlaced != 0)
#define P_makePattern(entry) (IS_FIRST(cx) && make_pattern(cx, entry))
#define P_preserve(word, isTrial) (IS_FIRST(cx) ? preserve(cx, word, isTrial) : -1)
#define P_startAfresh(seed) ((void)cx, start_afresh(seed))
#define P_givenSeed() (IS_FIRST(cx) ? g_seed : 0)
// By call: the function of libc with the same arguments, if what has been preloaded has replaced it. Null if it has replaced none.
typedef i64 Named(i64, ...);
SHARED Named** g_named;
RARE FN i64 call_by_name(const i64* r);
#define AS_LIBC_WOULD(n, a, b, c, d, e, f) (UNLIKELY(g_named) ? call_by_name((i64[]){ n, a, b, c, d, e, f }) : system_call(n, a, b, c, d, e, f))
// What the compiler makes of a line of lib/calls.ts.
FN i64 call_aside(i64 n, i64 a, i64 b, i64 c, i64 d, i64 e, i64 f);
#define CALL(...) (NOTE(), CALL6(__VA_ARGS__, 0, 0, 0, 0, 0, 0))
#define CALL6(n, a, b, c, d, e, f, ...) (THREADS ? call_aside(n, (i64)(a), (i64)(b), (i64)(c), (i64)(d), (i64)(e), (i64)(f)) : AS_LIBC_WOULD(n, (i64)(a), (i64)(b), (i64)(c), (i64)(d), (i64)(e), (i64)(f)))
// A request to end counts until the call has been made, and again when the descriptor has its owner: `$hasOwner` lets be.
#define UNTIL_OWNED(call) ({ if (!cx->holds) *(volatile u8*)&cx->isCalling = 2; P_hold(); i64 fd_ = call; *(volatile u8*)&cx->isCalling = 0; fd_; })
#define SYS(...) (NOTE(), SYS6(__VA_ARGS__, 0, 0, 0, 0, 0, 0))
#define SYS6(n, a, b, c, d, e, f, ...) system_call(n, (i64)(a), (i64)(b), (i64)(c), (i64)(d), (i64)(e), (i64)(f))
#ifdef NOTES_TRAPS
FN int open_notes(void) { return SYS6(257 /* openat */, -100, NOTES_TRAPS, 0406001 /* O_NOFOLLOW, O_NONBLOCK, O_APPEND, O_WRONLY */, 0, 0, 0); }
#endif
struct Buffer { ptr p; u64 size; enum { GIVEN, FILLED, COUNTED, LAST } is; };
struct Record { u64 firm; }; // Where the last entry ends that has changed something.
RARE FN i64 call_recorded(Cx* cx, const i64* r, const struct Buffer* buffers, bool looks);
#define RECORDED(buffers, looks, ...) RECORDED6(buffers, looks, __VA_ARGS__, 0, 0, 0, 0, 0, 0)
#define RECORDED6(buffers, looks, n, a, b, c, d, e, f, ...) (cx->task || cx->record ? call_recorded(cx, (i64[]){ n, (i64)(a), (i64)(b), (i64)(c), (i64)(d), (i64)(e), (i64)(f) }, buffers, looks) : CALL(n, a, b, c, d, e, f))
#define P_again(what, value) (BESIDE && (cx->task || cx->record) ? call_recorded(cx, (i64[7]){ -1, value }, (struct Buffer[]){ { &(u64){ ~(what) }, 8, GIVEN }, { 0, 0, LAST } }, 1) : (value))
INLINE u64 atomically(i64 how, u64* p, u64 a, u64 b) {
    u16 owner = a;
    if (how == -6 && a >> 16) return __atomic_exchange_n((u16*)p, b, __ATOMIC_SEQ_CST);
    if (how == -6) return __atomic_compare_exchange_n((u16*)p, &owner, b, 0, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST), owner;
    if (how == -5) return __atomic_compare_exchange_n(p, &a, b, 0, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST), a;
    return how == -2 ? __atomic_load_n(p, __ATOMIC_SEQ_CST) : how == -3 ? __atomic_fetch_add(p, a, __ATOMIC_SEQ_CST) : __atomic_exchange_n(p, a, __ATOMIC_SEQ_CST);
}
#define P_recordsUsed() (cx->task ? 0 : cx->recordsUsed)
#define P_atomically(how, s, a, b, madeIn) ({ REQUIRE(s.len); (cx->task ? MAY(s.p, ASKS) : !BESIDE || !cx->record || madeIn == cx->recordsUsed) ? atomically(how, s.p, a, b) \
    : call_recorded(cx, (i64[7]){ how, (i64)s.p, a, b }, (struct Buffer[]){ { (u64[]){ ~(u64)s.p, how, a, b }, 32, GIVEN }, { 0, 0, LAST } }, how == -2); })
#define P_changeOwner(s, from, to, as) ({ REQUIRE(s.len >= 2); (u16)(!BESIDE || !(cx->isTried || cx->record) ? atomically(-6, s.p, from, to) \
    : call_recorded(cx, (i64[7]){ -6, (i64)s.p, from, to }, (struct Buffer[]){ { (u64[]){ ~(u64)s.p, from, as }, 24, GIVEN }, { 0, 0, LAST } }, 0)); })
#define P_ringAtTheEnd(number) ((void)(cx->bell = (number) + 1))
#define P_useRecord(T, K, D, Z, a, i) ({ REQUIRE((u64)(i) < V(a)->len); P_endRecord(); cx->recordsUsed++, cx->read = sizeof(struct Record), cx->recordKind = K, cx->record = (Sl*)V(a)->p + (i); (void)0; })
#define P_replays() (BESIDE && cx->record && cx->record->len >= sizeof(struct Record) && cx->read < ((struct Record*)cx->record->p)->firm)
#define P_endRecord() ({ if (P_replays()) fatal("a task does not make the system calls that it has made before"); P_dropRecord(); })
#define P_dropRecord() ((void)(cx->record = 0))
#define UINT8ARRAY(s) s.p, s.len
#define STRUCT(s, n) s.p
#define ROWS(s, n) s.p, s.len / n
#define COUNTED(s) s.p, &(u32){ s.len }
#define CELL(x) &(i32){ x }, 4
static i64 copy_out(const char* s, Sl out) { if (!s) return -1; i64 n = strlen(s); memcpy(out.p, s, n < out.len ? n : out.len); return n; }
// tools/fix-address.ts names the second word ".bun", where `bun build --compile` leaves the address of what it has added to the segment.
SHARED volatile u64 g_carried[2] IS({ 0x6e75622e3e2d2d2d });
// How much of it there is after `from`, or -1 if the file has been cut off
FN i64 carried(u64 from, Sl out);
FN void leave_terminal(u32 fd, Sl settings);
static i64 nanoseconds(int clock) { struct timespec t; clock_gettime(clock, &t); return t.tv_sec * 1000000000 + t.tv_nsec; }
#define P_addressOf(s) ({ u64 o_ = (u64)s.p - (u64)HEAP; \
    if (UNLIKELY(o_ < NOTES_TO) && NOTES_TO == HEAP_SIZE) for (u64 e_ = o_ - (o_ && !s.len); e_ <= o_; e_++) __atomic_fetch_or(&POINTED[e_ >> 10], 1ull << (e_ >> 4 & 63), __ATOMIC_RELAXED); (u64)s.p; })
#define P_addressAsName(s) P_addressOf(s)
#define P_offBy(s) ((u64)s.p & 63)
SHARED i32 g_borrowed;
#define P_borrowedChild(shared) ({ NOTE(); HOLD(cx); cx->isBorrowed = true; __atomic_fetch_add(&g_borrowed, 1, __ATOMIC_SEQ_CST); __asm__ volatile("" :: "r"(shared.p) : "memory"); i32 child_ = vfork(); cx->isBorrowed = !child_; if (child_) __atomic_fetch_sub(&g_borrowed, 1, __ATOMIC_SEQ_CST), LET(cx); child_; })
FN i32 fork_process(Cx* cx, bool isSilent, i32 code);
#define P_fork(isSilent, code) (NOTE(), fork_process(cx, isSilent, code))
#define P_argument(i, out) ((void)cx, NOTE(), copy_out((i) < g_argc ? g_argv[i] : 0, out))
#define P_environment(i, out) ((void)cx, NOTE(), copy_out((i) < g_envc ? environ[i] : 0, out))
#define P_carried(from, out) ((void)cx, NOTE(), carried(from, out))
#define P_leaveTerminal(fd, settings) ((void)cx, NOTE(), leave_terminal(fd, settings))
#define P_clock(wall) ((void)cx, NOTE(), nanoseconds(wall ? CLOCK_REALTIME : CLOCK_MONOTONIC) * 1e-6)
#define P_busy() ((void)cx, NOTE(), nanoseconds(CLOCK_THREAD_CPUTIME_ID) * 1e-6)
#define P_cycles() BY_MACHINE(({ u32 l_, h_; __asm__ volatile("rdtsc" : "=a"(l_), "=d"(h_)); (u64)h_ << 32 | l_; }), ({ u64 n_; __asm__ volatile("mrs %0,cntvct_el0" : "=r"(n_)); n_; }))
#define P_ticks(wall) ((void)cx, NOTE(), (u64)nanoseconds(wall ? CLOCK_REALTIME : CLOCK_MONOTONIC))
#ifdef __clang__
#define DEPTH() ({ char* sp_; __asm__(BY_MACHINE("mov %%rsp,%0", "mov %0,sp") : "=r"(sp_)); (u64)(cx->stackHigh - sp_); })
#define P_stackIsLow(more) ({ char* sp_; __asm__(BY_MACHINE("mov %%rsp,%0", "mov %0,sp") : "=r"(sp_)); sp_ + (more) < ((more) == 1 ? cx->stackAsked : cx->stackLow); })
#else
#define DEPTH() (u64)(cx->stackHigh - (char*)__builtin_frame_address(0))
#define P_stackIsLow(more) ((char*)__builtin_frame_address(0) + ((more) & -2) < ((more) == 1 ? cx->stackAsked : cx->stackLow))
#endif
#define P_stackLeft() ({ char* at_ = __builtin_frame_address(0); (u32)(at_ > cx->stackLow ? at_ - cx->stackLow : 0); })
#define P_allowStack(n) ((void)(NOTE(), cx->task || __sync_bool_compare_and_swap(&cx->stackAsked, /* unless it has been asked */ \
    __atomic_exchange_n(&cx->stackLow, cx->stackHigh - ((n) < cx->stackSize / 4 * 3 ? (n) : cx->stackSize / 4 * 3), __ATOMIC_RELAXED), cx->stackHigh - ((n) < cx->stackSize / 4 * 3 ? (n) : cx->stackSize / 4 * 3))))
#define P_abort() ((void)cx, abort())
// -- woven code --
struct Stencil { u16 hot, cold; i32 coldAt; u16 mends, hotAt; u8 step, target, takes, traits; u32 narrows; struct { u16 at, how; i32 add; } mend[]; }; // bun/cc/opt/holes.ts
enum { LISTS = 5 };
struct Loom { u32 count; const struct Stencil *const *all, *entry; bool (*admits)(ptr units, i64 place); ptr worn; u32 kinds[LISTS]; const u32* forms;
    const struct Needs { u8 reads[4], writes[4], sewn[8], where, spoils, does, room, badge, field; }* needs; const u64* fits; u32 types; bool (*is)(u64 v, u32 type);
    const struct Stencil *const *twins; const u8* least; const u16* widths; u16 badged; }; // compiler/stencils.ts, plaits.ts
struct Cloth { const u32* doors; const struct Loom* loom; ptr units, lists[LISTS]; struct Bolt* bolt; u64 count; struct Clo clo; char entry[]; };
enum { WOOF = 1 << 30 };
SHARED char* g_woof IS((char*)-(u64)WOOF);
#define IS_WOVEN(clo) ((u64)(clo) - (u64)g_woof < WOOF)
#define CLOTH_OF(it) ((struct Cloth*)((char*)(it) - __builtin_offsetof(struct Cloth, clo)))
FN ptr weave(Cx* cx, const struct Loom* loom, const struct Clo* like, Sl plan, ptr units, Sl declared, u32 ticket);
FN ptr take_woven(Cx* cx, const struct Loom* loom, u32 ticket, bool isWanted, ptr units);
enum { NOW, FOR_LATER, TAKEN, LEFT };
FN void unweave(Cx* cx, ptr clo);
#if defined __STENCILS__ && !defined ADDITION
void __holds(ptr, u64), __seldom0(void), __seldom1(void);
u64 __listed0(u64), __listed1(u64), __listed2(u64), __listed3(u64), __listed4(u64), __never(void), __never1(void), __never2(void);
extern char __hole1[], __hole2[], __hole3[], __hole4[], __hole5[], __hole6[], __hole7[], __hole8[], __hole9[], __hole10[], __hole11[], __hole12[], __hole13[], __hole14[];
u64 __small0(u64), __small1(u64);
#ifdef __TAGS__
int __small2(u64, u64);
ptr __bare4(ptr, u64, u64);
#define IS_TAGGED(x) __small2(x, TAG_I32)
#define DOOR(p) BY_MACHINE(__bare4(p, TAG_I32, TAG_I32 | 2), (p))
#else
#define IS_TAGGED PLAIN_IS_I32
#define DOOR(p) (p)
#endif
#define WITH_LOOM(loom, ...) ({ extern const struct Loom loom; __VA_ARGS__; })
#else
#define WITH_LOOM(loom, ...) 0
#endif
#define P_weave(loom, like, plan, units, how, ticket) WITH_LOOM(loom, ptr w_; AT_ONCE(w_ = (how) > FOR_LATER ? take_woven(cx, &loom, ticket, (how) == TAKEN, units) : weave(cx, &loom, like, plan, units, (Sl){}, ticket)); w_)
#define STENCILS(loom) ((loom)->twins && cpu_has & 1 ? (loom)->twins : (loom)->all)
#define P_traits(loom, like, i) WITH_LOOM(loom, const struct Stencil* s_ = (i) < loom.count ? STENCILS(&loom)[i] : loom.entry; s_ && s_->hot ? 1u << 31 | *(u32*)&s_->step : 0)
#define P_unweave(T, K, D, Z, cloth) AT_ONCE(unweave(cx, cloth))
#if defined __BRAIDS__ && !defined ADDITION
#define WITH_BRAIDS WITH_LOOM
#else
#define WITH_BRAIDS(loom, ...) 0
#endif
FN void unbraid(Cx* cx, u32 bolt);
enum { GATES = 0x1ffff8, DESCENDS = 1, PASSES_ON, ASCENDS, GOES_BY_ROW, BRANCHES, DESCENDS_ASIDE };
#define GATE(n) (*(ptr*)((char*)cx->gates + ((n) & GATES * !!HAS_BRAIDS)))
#define POST(n) (*(ptr*)((char*)cx->gates + (HAS_BRAIDS == 2 ? GATES + 8 + ((n) & GATES) : 0)))
#if defined __PLAITS__ && !defined ADDITION
#define WITH_PLAITS WITH_LOOM
#else
#define WITH_PLAITS(loom, ...) 0
#endif
#define P_plait(loom, like, plan, declared, ticket) WITH_PLAITS(loom, ptr w_; AT_ONCE(w_ = weave(cx, &loom, 0, plan, 0, declared, ticket)); (u32)(u64)w_)
#define P_takePlait(ticket, isWanted) ({ ptr a_; AT_ONCE(a_ = take_woven(cx, 0, ticket, isWanted, 0)); (u32)(u64)a_; })
#define P_demands(loom, like, i, k) WITH_PLAITS(loom, (i) >= loom.count ? 0 : (k) < 5 ? ((UNALIGNED(u32)*)&loom.needs[i])[k] : 1u << 31 | loom.forms[i])
#define P_bar(loom, like, n) ((void)cx, (void)WITH_PLAITS(loom, POST(n) = loom.worn))
#define P_spools() ((ptr)0)
#define P_sewnAs(unit) 0
#define P_spread(a) (g1 = (u64)a.p, g2 = a.len)
#define P_spreadList(a) (g1 = (u64)V(a)->p, g2 = V(a)->len)
#define P_regroup(size) (g1 = h2 / (size))
// With the tag taken off, all that is no double is NaN. Ahead of the first element is the length.
typedef u64 Words __attribute__((vector_size(16), aligned(8), may_alias)); typedef f64 Doubles __attribute__((vector_size(16))); typedef i32 Halves __attribute__((vector_size(16)));
#define AT_HAND (*(Words*)cx->always)
#define TWO_AT(all, i) Words w_ = *(Words*)((u64*)FIXED_DATA(all) + (i) - 1), t_ = __builtin_shufflevector(AT_HAND, AT_HAND, 0, 0)
#define ONE_TAKEN(d) ({ f64 d_ = (d); LIKELY(d_ == d_) ? (g1 = d_, 1) : 0; })
#define BOTH_TAKEN(d, e) ({ f64 d_ = (d), e_ = (e); LIKELY(!__builtin_isunordered(d_, e_)) ? (g1 = d_, g2 = e_, 1) : 0; })
#define PLAIN_EVENLY(w, t) ((Doubles){ ONE_EVENLY((w)[0]), ONE_EVENLY((w)[1]) })
#define ONE_EVENLY(x) f64_of(IS_I32(x) ? bits_of((f64)(i32)(x)) : (x) - TAG_F64)
#define WIDE_EVENLY(w, t) __builtin_ia32_blendvpd((Doubles)((w) + (t)), __builtin_convertvector(__builtin_shufflevector((Halves)(w), (Halves)(w), 0, 2), Doubles), (Doubles)((Halves)(w) == (Halves)(t)))
#define WIDE_takeNumber(x) ({ Words w_ = { x }; Halves h_ = (Halves)w_; \
    ONE_TAKEN(__builtin_ia32_blendvpd((Doubles)(w_ + AT_HAND), __builtin_convertvector(__builtin_shufflevector(h_, h_, 0, 1), Doubles), (Doubles)(h_ == (Halves)AT_HAND))[0]); })
#define PLAIN_takeNumber(x) ONE_TAKEN(ONE_EVENLY(x))
#define EVENLY PLAIN_EVENLY
#define P_takeNumber PLAIN_takeNumber
#define P_takeFraction(x) ONE_TAKEN(BY_MACHINE(((Doubles)((Words){ x } + AT_HAND))[0], f64_of((x) - TAG_F64)))
#define P_takeTwo(all, i, it) ({ TWO_AT(all, i); Doubles v_ = (Doubles)(w_ + t_); BOTH_TAKEN(v_[0], v_[1]); })
#define P_takeTwoNumbers(all, i, it) ({ TWO_AT(all, i); Doubles v_ = EVENLY(w_, t_); BOTH_TAKEN(v_[0], v_[1]); })
#define TWO_OF(a, i, how) ((u64)(i) + 1 < V(a)->len && ({ Words w_ = *(Words*)((u64*)V(a)->p + (i)), t_ = __builtin_shufflevector(AT_HAND, AT_HAND, 0, 0); Doubles v_ = how; BOTH_TAKEN(v_[0], v_[1]); }))
#define P_takeTwoOf(a, i) TWO_OF(a, i, (Doubles)(w_ + t_))
#define P_takeTwoNumbersOf(a, i) TWO_OF(a, i, EVENLY(w_, t_))
#define PUT_TWO(all, i, may, v, w) ({ u64* at_ = (u64*)FIXED_DATA(all) + (i); LIKELY((may) && (IS_TOLD || !IS_MARKING)) ? (at_[-1] = (v), *at_ = (w), 1) : 0; }) // not at 0: NOT_FIRST
#define P_putTwo(all, i, it, d, e) PUT_TWO(all, i, bits_of(d) & 0x1FFFFF && bits_of(e) & 0x1FFFFF, bits_of(d) + TAG_F64, bits_of(e) + TAG_F64)
#define P_putTwoNumbers(all, i, it, d, e) PUT_TWO(all, i, 1, box_f64(d), box_f64(e))
#define P_typedSettle(T, K, D, Z, a, i) (sizeof(T) == 1 && IN_HEAP(a.p) && META_OF(a.p)->units && META_OF(a.p)->dir / CLASSES == K && (cx->settled[(i) & 15] = a, true))
#define P_settled() ((void)0)
#define P_giveUp() ((void)cx)
// The units 6 and 7. No store passes the load.
#define P_isShowing(isCell, x, cid, badge) ((void)cx, (isCell) && *(UNALIGNED(u32)*)(x) == ((u32)(cid) | (u32)(badge) << 16))
// What is no address of a cell cannot be read, and `on_fault` takes that for another badge.
#define SEEMS_CELL IS_CELL
#define SEEMS_CELL_AT_ONCE(x) BY_MACHINE(1, IS_CELL(x))
#define P_seemsShowing P_isShowing
#define P_pinOn(x, cid, badge) ((void)cx, (void)(HEAD(x) = (u32)(cid) | (u32)(badge) << 16))
#define P_branch() ((void)cx, (void)TURN(BRANCHES, 0, 0))
#define P_handed() ((void)cx, (u32)e1)
#define P_callThrough(n, count) ((void)cx, (void)TURN(DESCENDS, n, count))
#define P_jumpThrough(n, count) ((void)cx, (void)TURN(PASSES_ON, n, count))
#define P_goBack(x) ((void)cx, (void)TURN(ASCENDS, x, 0))
#define P_wordIn(n) ({ u32 n_ = (n); (void)cx; INSIST(n_ < 8 + (e3 >> 56)); n_ < 8 ? W[n_] : ((u64*)e1)[n_ - 8]; })
#define P_valueIn(n) ({ u32 i_ = (n); (void)cx; INSIST((i_ < 64 ? e2 : e3) >> i_ % 64 & 1); P_wordIn(i_); })
#define P_floatIn(n) ((void)cx, purified(D[(n) & 7]))
#define P_anyLevel(x) (x)
#define P_takeThrown() ({ u64 e_ = cx->exc; REQUIRE(e_); cx->exc = 0; e_; })
#define P_tellOf(C, size, p) ((void)cx, BEFORE_IN(p, (char*)(p) + 8, sizeof(C) - 8 + (size) * (FIXED_LEN(TAIL((C*)(p))) < 32 ? FIXED_LEN(TAIL((C*)(p))) : 32)))
#define P_told(p) (p)
#define P_stackPlace() ((void)cx, (u64)PLACE_OF_FRAME)
#define PLACE_OF_FRAME frame
#define PLACE_OF_QUICK_FRAME BY_MACHINE(({ char* sp_; __asm__("mov %%rsp,%0" : "=r"(sp_)); sp_; }), frame)
#define P_placeOfWindow(a, w) P_startIn(w, a)
#define P_stackPlaceHere() ((void)cx, (u64)__builtin_frame_address(0))
#define P_fraction(x) (x)
#define P_cutEvenly(x) ({ u64 w_ = (x); i64 t_ = TRUNCATED(f64_of(w_ - TAG_F64)); IS_I32(w_) ? (i64)(i32)w_ : t_; })
#define P_evenly(x) ({ u64 w_ = (x), i_ = bits_of((f64)(i32)w_), f_ = w_ - TAG_F64; REQUIRE(IS_NUM(w_)); f64_of(IS_I32(w_) ? i_ : f_); })
#define P_braid(loom, like, plan, ticket) WITH_BRAIDS(loom, ptr w_; AT_ONCE(w_ = weave(cx, &loom, 0, plan, 0, (Sl){}, ticket)); (u32)(u64)w_)
#define P_forms(loom, like, i) WITH_BRAIDS(loom, (i) < loom.count ? loom.forms[i] : loom.widths && (u64)(i) - 65536 < loom.count ? loom.widths[(i) - 65536] : 0)
#define P_shut(loom, like, n) ((void)cx, (void)WITH_BRAIDS(loom, GATE(n) = loom.worn))
#define P_leadLike(n, other) ((void)cx, (void)(GATE(n) = GATE(other)))
#define P_unbraid(n) AT_ONCE(unbraid(cx, n))
#define P_isMade(n) ((void)cx, GATE(n) != 0)
#define P_isOpen(n) ((void)cx, IS_WOVEN(GATE(n)))
#define PLAIN_TURN(way, n, w) 0
#define PLAIN_NESTED 0
#define PLAIN_STAY 0
#define PLAIN_BRAIDED 0
#define PLAIN_DEMAND REQUIRE
#define TURN PLAIN_TURN
#define NESTED PLAIN_NESTED
#define STAY PLAIN_STAY
#define BRAIDED PLAIN_BRAIDED
#define DEMAND PLAIN_DEMAND
#define P_descend(n, w) ((void)cx, (void)TURN(DESCENDS, n, w))
#define P_descendAside(w) ((void)cx, (void)TURN(DESCENDS_ASIDE, 0, w))
#define P_passOn(n) ((void)cx, (void)TURN(PASSES_ON, n, 0))
#define P_ascend(x) ((void)cx, (void)TURN(ASCENDS, x, 0))
#define P_byRow(n) ((void)cx, (void)TURN(GOES_BY_ROW, n, 0))
#define P_isNested() ((void)cx, NESTED)
#define P_stay() ((void)cx, STAY)
#define P_isBraided() BRAIDED
#define P_numberFrom(unit) ((void)cx)
// All of them into the same list, with a word to spare.
#define P_roomyWindowAt(T, K, D, Z, a, i) ({ (void)cx; REQUIRE((u64)(i) + 65537 <= FIXED_LEN(a)); P_windowAt(T, K, D, Z, a, i); })
#define P_wideAt(w, i) (*(UNALIGNED(u64x2)*)(WINDOW(u64, w) + (i)))
#define P_setWide(w, i, x) (P_wideAt(w, i) = (x))
#define P_grasped(T, K, D, Z, w, i) (fatal("only in braids"), (T)0)
#define P_grasp(T, K, D, Z, w, i, x) fatal("only in braids")
#define P_fitsAbove(w, n, last) ((u64*)(w) + (n) <= (u64*)(last))
#define P_windowAbove(w, n, last) ({ (void)cx; DEMAND(P_fitsAbove(w, n, last)); (ptr)((u64*)(w) + (n)); })
#define P_windowBelow(w, n, first) ({ (void)cx; DEMAND((u64*)(w) - (n) >= (u64*)(first)); (ptr)((u64*)(w) - (n)); })
#define P_startIn(w, a) ((u32)(WINDOW(u64, w) - (u64*)FIXED_DATA(a)))
#define P_distance(a, s) ({ (void)cx; REQUIRE(FIXED_LEN(a) <= FIXED_LEN(s)); P_addressOf(((Sl){ (ptr)FIXED_DATA(s), 0 })) - (u64)FIXED_DATA(a); })
#define P_windowBeside(w, n) ((ptr)((char*)(w) + (n)))
#define SPOOL1(e) e
#define SPOOL2(e) e
#define SPOOL3(e) e
#define SPOOL4(e) e
#define WIDE1(e) e
#define WIDE2(e) e
#define WIDE3(e) e
#define WIDE4(e) e
#define GRASP(x, e) e
#define GRASPED1(e) e
#define GRASPED2(e) e
#define GRASPED3(e) e
#define GRASPED4(e) e
#define P_fixedYarn(T, K, D, Z, i, a) ((void)(cx->yarns[(i) & 7].list = (a), cx->yarns[(i) & 7].kind = (K) + 1))
#define GLUED(a, b) GLUE(a, b)
#define GLUE(a, b) a##b
#define SETTLED_IN(T, a, i) ({ REQUIRE((u64)(i) < FIXED_LEN(a)); ((T*)FIXED_DATA(a))[i]; })
#define PLAIN_SETTLED(T, K, a, i) SETTLED_IN(T, a, i)
#define PLAIN_HOLD_ON(x) 0
#define PLAIN_HELD(T, a) SETTLED_IN(T, a, 0)
#define PLAIN_WEAR(c) 0
#define PLAIN_SELDOM(n) 0
#define PLAIN_UNITS(a) (a)
#define PLAIN_EARLY(k, x) (x)
#define PLAIN_USUALLY(x, c) (x)
#define PLAIN_ALIKE(T, c, args) ((T)((struct Clo*)c)->code)args
#define SETTLED PLAIN_SETTLED
#define HOLD_ON PLAIN_HOLD_ON
#define HELD PLAIN_HELD
#define WEAR PLAIN_WEAR
#define SELDOM PLAIN_SELDOM
#define UNITS PLAIN_UNITS
#define EARLY PLAIN_EARLY
#define USUALLY PLAIN_USUALLY
#define ALIKE PLAIN_ALIKE
#define P_fixedSettled(T, K, D, Z, a, i) SETTLED(T, K, a, i)
#define P_fixedHold(T, K, D, Z, a, x) ((void)cx, (void)HOLD_ON(x))
#define P_fixedHeld(T, K, D, Z, a) HELD(T, a)
#define P_wear(T, K, D, Z, c) ((void)cx, (void)WEAR(c))
#define P_atLength() ((void)cx, (void)SELDOM(0))
#define P_aside() ((void)cx, (void)SELDOM(1))
#define STEP 0
#define P_takeStep() ((void)cx, (void)STEP)
#define P_units(a) UNITS(a)
#define P_anywhere(x) (x)
#define P_anyLength(a) (a)
#define P_early(k, x) EARLY(k, x)
#define P_usually(T, K, D, Z, x, c) USUALLY(x, c)
#define P_select(x) ((x) & 255)
#define P_selectAmong(x) ((x) & 255)

#define P_isSpecialized() 0
#define P_isProfiled() 0
#define P_isInlined() 0
#define P_mayLend() 0
#define P_doesLend() 1
#define P_lent(T, K, D, Z, a) (a)
#define P_expose(T, K, D, Z, r, first, count) ((void)0)
#define P_exposeFor(T, K, D, Z, r, pc, into) ((void)0)
#define P_mayBeNumber(x) 1
#define P_rarely() ((void)0)
#define P_oneOf(i, count) (i)
#define P_isGiven() 0
#define P_isWrapper() 0
#define P_atLeast(T, K, D, Z, a, count) ({ (void)cx; REQUIRE(FIXED_LEN(a) >= (count)); (ptr)(a); })
#define P_isMarked(x, mark, low, high) ((u32)((mark) - (low)) <= (u32)((high) - (low)))
#define P_promiseMark(x, mark) ((void)0)
#define P_promiseCode(f, id) ((void)0)
#define P_promiseKind(x, kind, whole) ((void)0)
#define P_staysPut(owner) ((void)0)
#define P_lasts(value, scope, index, isOwnFunction) ((void)0)
#define P_meetsParts(x) 1
#define P_forLater(x) (x)
#define P_planFor(T, K, D, Z, name, writes, blank) (blank)
#define P_bitOf(x) ((i32)(x))
#define P_unexpected() ((void)0)
#define P_giveWay(pc) ((void)0)
#define P_astray() ((void)0)
#define P_isAstray() 0
#define P_isGeneral() 0
#define P_isCool() 0
#define P_isUneventful() 0
#define P_isNew() 0
#define P_isCodeKnown(f) 0
#define P_isClear(word, bits) (((word) & (bits)) == 0)
#define P_isMarkKnown(x) 0
#define P_guessCode(f, code, name) ((void)0)
#define P_isAsSeen(x) 0
#define P_ignoresSign(register) 0
#define P_originOf(T, K, D, Z, f) (((struct Clo*)(f))->origin)
#define P_originOfClass(x) (IS_CELL0(x) && CID(x) < sizeof origins / sizeof *origins ? origins[CID(x)] : 0)
#define P_unusual() ((void)0)
#define P_takesAdditions() (IS_HOST && IS_FIRST(cx))
FN bool cut_off(u64 at);
#define P_hasTools() (!cut_off(0))
#define P_isArm64() ((void)cx, BY_MACHINE(0, 1))
#define P_bytesInPage() ((void)cx, (u32)PAGE_HERE)
FN bool touch_at(Cx* cx, u64 at);
#define P_touch(at) touch_at(cx, at)
FN void begin_large(bool isForGood);
FN void spare_later(u8 ms);
#define P_sparePages(ms) ((void)cx, spare_later(ms))
#define P_beginLarge(isForGood) ((void)cx, begin_large(isForGood))
#define P_generation(current) (current)
#define STAGED(x) ({ u64 s_ = (x); REQUIRE(IS_CELL(s_) && CID((ptr)s_) >= CID_STAGED); (ptr)s_; })
#define P_stageOf(x) (CID(STAGED(x)) - CID_STAGED)
#define P_finalOf(x) FINAL(STAGED(x))
enum { OR_NULL = 2, OR_UNDEFINED = 10, AN_I32, A_BOOL, AN_F64 };
#define IN_ORDER(T, f, zero, number) ((number) << 17 | sizeof(char[__builtin_offsetof(T, f) < 8192 ? __builtin_offsetof(T, f) : -1]) << 4 | _Generic(((T*)0)->f, i32: AN_I32, bool: A_BOOL, f64: AN_F64, ptr: zero, u64: zero))
#if defined CID_STAGED && !defined GUEST
INLINE u64 field_in_order(Cx* cx, ptr o, u64 i) {
    REQUIRE(CID(o) - CID_STAGED < 16384 - GUEST_STAGES);
    u32 head = cx->inOrder[CID(o) - CID_STAGED], half;
    REQUIRE(i < (head & 511));
    u32 entry = cx->inOrder[(head >> 9) + i], form = entry & 15;
    char* at = (char*)o + (entry >> 4 & 8191);
    if (form == A_BOOL) return 6 | *at;
    if (form == AN_I32) return memcpy(&half, at, 4), BOX_I32(half);
    u64 word;
    memcpy(&word, at, 8);
    return form == AN_F64 ? box_f64(f64_of(word)) : word ? word : form;
}
#endif
#define P_fieldInOrder(x, i) field_in_order(cx, STAGED(x), i)
// The number of the field, its place and its form, or 0.
INLINE u32 entry_in_order(const u32* all, u32 stage, u32 i) { return stage < *all >> 9 && i < (all[stage] & 511) ? all[(all[stage] >> 9) + i] : 0; }
#define P_entryInOrder(stage, i) entry_in_order(cx->inOrder, stage, i)
// Behind the heads: for each field what it takes that is no cell, and the first and the last class. In the place of field 0 is their number.
enum { TAKES_UNDEFINED = 1, TAKES_NULL, TAKES_BOOL = 4, TAKES_I32 = 8, TAKES_F64 = 16, IS_ADDRESS = 32 };
INLINE u32 taken_by(const u32* all, u32 entry, u32 k) { return entry >> 17 && entry >> 17 < all[*all >> 9] ? all[(*all >> 9) + (entry >> 17) * 2 + k % 2] : 0; }
#define P_takenBy(entry, k) taken_by(cx->inOrder, entry, k)
#define P_classOfCell(x) ((void)cx, IS_CELL(x) ? CID(x) : 0)
// The units are as `find_field` has left them.
#define AT_ONE(x, second, third, first) (SEEMS_CELL(x) && HEAD(x) == (first))
#define AT_ONLY(x, second, third, first) (IS_CELL(x) && HEAD(x) == (first))
#define AT_ANY(x, second, third, first) (IS_CELL(x) && (HEAD(x) == (first) || HEAD(x) == (second) || HEAD(x) == (third)))
#define FIELD(T, is, x, second, third, first, at) (*({ (void)cx; if (!IS_SURE && UNLIKELY(!is(x, second, third, first))) goto again_; (T*)((char*)(x) + (at)); }))
#define P_beAtStage(is, x, second, third, first) (void)&FIELD(char, is, x, second, third, first, 0)
#define P_bornAtStage(kind, size, stage, final) ({ char *p_ = new_cell(cx, kind, size, 0, false), *q_ = p_, *e_ = p_ + (size) - 32; \
    memset(e_, 0, 32); do memset(q_, 0, 32); while (UNLIKELY((q_ += 32) < e_)); HEAD(p_) = (stage), FINAL(p_) = (final); (ptr)p_; })
#define P_goToStage(is, x, low, more, first, to) ({ P_beAtStage(AT_ONE, x, 0, 0, first); if (UNLIKELY((u32)FINAL(x) - (low) > (more))) goto again_; (void)(HEAD(x) = (to)); })
#define P_valueInField(is, x, second, third, first, at, nothing, isRare) ({ u64 w_ = FIELD(u64, is, x, second, third, first, at); \
    if (!(isRare)) w_ = w_ ? w_ : (nothing); else if (UNLIKELY(!w_)) w_ = (nothing); w_; })
#define P_intInField(...) FIELD(i32, __VA_ARGS__)
#define P_truthInField(...) FIELD(bool, __VA_ARGS__)
#define P_numberInField(...) FIELD(f64, __VA_ARGS__)
#define P_putIntInField(is, x, second, third, first, at, v) (void)(FIELD(i32, is, x, second, third, first, at) = (v))
#define P_putTruthInField(is, x, second, third, first, at, v) (void)(FIELD(bool, is, x, second, third, first, at) = (v))
#define P_putNumberInField(is, x, second, third, first, at, v) (void)(FIELD(f64, is, x, second, third, first, at) = (v))
#define OVER_FIELD(is, x, second, third, first, at, v) ({ u64* at_ = &FIELD(u64, is, x, second, third, first, at); if (!IS_TOLD && IS_MARKING) BEFORE_IN(x, at_, 8); (void)(*at_ = (v)); })
#define P_boxIntInField(is, x, second, third, first, at, v) OVER_FIELD(is, x, second, third, first, at, BOX_I32(v))
#define P_boxedInField(is, x, second, third, first, at, other, v) ({ if (UNLIKELY(!IS_NUM(v) && (v) != (u8)(other))) goto again_; OVER_FIELD(is, x, second, third, first, at, v); })
#define P_wholeInField(is, x, second, third, first, at, other, v) ({ if (UNLIKELY(!IS_I32(v) && (v) != (u8)(other))) goto again_; OVER_FIELD(is, x, second, third, first, at, v); })
#define P_putAnyInField(is, x, second, third, first, at, v) ({ u64* at_ = &FIELD(u64, is, x, second, third, first, at); if (!IS_TOLD) BEFORE_IN(x, at_, 8); (void)(*at_ = (v)); })
#define P_putOtherInField(is, x, second, third, first, at, other) OVER_FIELD(is, x, second, third, first, at, other)
#define P_putCellInField(is, x, low, more, first, at, other, v, isOne) ({ u64 *at_ = &FIELD(u64, AT_ONE, x, 0, 0, first, at), v_ = (v); \
    if (UNLIKELY(!IS_CELL(v_))) { if (v_ != (u8)(other)) goto again_; v_ = (other) >> 8; } else if (UNLIKELY((isOne) ? HEAD(v_) != (low) : CID(v_) - (low) > (more))) goto again_; \
    if (!IS_TOLD) BEFORE_IN(x, at_, 8); (void)(*at_ = v_); })
#define P_leaveStage(x) ((void)cx, (void)(HEAD(STAGED(x)) = CID_STAGED))
#define P_isAtStage(x, low, high) 0
#define P_fieldAt(x, field) ({ __builtin_trap(); 0; })
#define P_staged(first, final) ({ (void)cx; __builtin_trap(); 0; })
#define P_fitsField(field, value) 0
#define P_setField(x, field, value) ((void)cx, __builtin_trap())
#define P_canAdvance(x, stage) 0
#define P_advance(x, stage) ((void)cx, __builtin_trap())
#define P_promiseNumber(x, n) ((void)0)
#define P_numberKnown(x) 0
#define P_saveFor(T, K, D, Z, registers, to, pc, into) ((void)0)
#define P_restoreFrom(T, K, D, Z, registers, from, sent, mode) ((void)0)
//@program
#undef G
#define G ((THREADS ? cx->policy : cx)->g)
#undef CALL
#define CALL SYS
//@nucleus

FN bool str_same(ptr a, ptr literal) {
    if (a == literal) return true;
    u32 n = STR_LEN(a);
    return n == STR_LEN(literal) && same_text(a, literal);
}

// Some systems take a large page wherever they can, and of most tables little is used. From Linux 6.7 on the flag says as much.
// To dump core, the system would go through terabytes page by page.
static ptr in_small_pages(ptr p, u64 n) { return p == MAP_FAILED || (madvise(p, n, MADV_NOHUGEPAGE), n >> 30 && madvise(p, n, MADV_DONTDUMP)), p; }
static ptr map(u64 at, u64 n, int access) {
    ptr p = mmap((ptr)at, n, access, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE | MAP_STACK | (at ? MAP_FIXED_NOREPLACE : 0), -1, 0);
    return access ? in_small_pages(p, n) : p;
}
#define HAS_CARD(p) ((u64)(p) >= LOW << 9)
static ptr reserve(u64 n) {
    static u64 next = BY_MACHINE(0x57ull, 0x77ull) << 40;
    ptr p = map(0, n, PROT_READ | PROT_WRITE);
    if (!HAS_CARD(p)) munmap(p, n), p = map(__atomic_fetch_add(&next, (n + PAGE - 1) & -PAGE, __ATOMIC_RELAXED), n, PROT_READ | PROT_WRITE); // with `ulimit -s unlimited`, and in emulators
    INSIST(p != MAP_FAILED);
    return p;
}
static void anew(ptr from, ptr to) { INSIST(in_small_pages(mmap(from, (char*)to - (char*)from, 3, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE | MAP_STACK | MAP_FIXED, -1, 0), (char*)to - (char*)from) == from); }
static void clear(ptr start, ptr end) {
    char *from = start, *to = end, *first = from + -(u64)from % PAGE_HERE, *last = to - (u64)to % PAGE_HERE;
    if (first < last) anew(first, last), zero(last, to - last), to = first;
    zero(from, to - from);
}
#ifdef __aarch64__
// The pages at the ends may be shared with neighbours.
FN int drop(char* from, u64 n) {
    char *to = from + n, *first = from + -(u64)from % PAGE_HERE, *last = to - (u64)to % PAGE_HERE;
    if (first >= last) return zero(from, n), 0;
    return zero(from, first - from), zero(last, to - last), madvise(first, last - first, MADV_DONTNEED);
}
#endif
// What comes after a `Cx`.
#define OWN_TABLES (48ull << 30)
// Short ones lie together, so that the system needs fewer tables of pages.
#define BEGIN_TABLES(cx) ((cx)->shortTables = (char*)(cx)->held + (1 << 26), (cx)->tables = (cx)->shortTables + (1 << 23))
FN ptr table(Cx* cx, u64 n) {
    char** next = cx->shortTables && n <= 1 << 19 && cx->shortTables + n <= (char*)cx->held + (9 << 23) ? &cx->shortTables : &cx->tables;
    char* p = *next;
    *next += (n + PAGE - 1) & -PAGE;
    INSIST(cx->tables - (char*)cx <= OWN_TABLES);
    return p;
}
#define LISTED (1 << 23)
RARE FN bool only_clears(Cx* cx, ptr p) { return cx->isMarking || memset(p, 0, META_OF(p)->units * 16 - kinds[META_OF(p)->dir / CLASSES].lodge), false; }
RARE FN bool is_apart(Cx* cx, ptr p) { return IS_PRIVATE(META_OF(p)->dir) && IS_KEPT(p); }
RARE FN void number(u32 dir) {
    static u32 count;
    u32 next = __atomic_add_fetch(&count, 1, __ATOMIC_RELAXED);
    if (next >> 16) fatal("out of memory");
    __atomic_compare_exchange_n(&NUMBERS[dir], &(u16){ 0 }, next, 0, __ATOMIC_RELAXED, __ATOMIC_RELAXED);
}
FN struct Slot* slot_of(Cx* cx, u32 dir) {
    if (dir / CLASSES >= sizeof kinds / sizeof *kinds) return TAILS(cx, dir);
    return !(dir % CLASSES) ? &cx->slots[dir / CLASSES] : kinds[dir / CLASSES].cid ? TAILS(cx, dir) : &numbered(cx, dir)->slot;
}
RARE FN struct Dir* more_spares(Cx* cx, u32 dir) {
    struct Dir* d = numbered(cx, dir);
    u64 count = d->top - d->spares, room = count ? count * 2 | 511 : SPARES;
    if (THREADS && !d->limit) cx->spared[cx->sparedCount++ % LISTED] = dir;
    if (count >> 22 || count && cx->tables - (char*)cx > OWN_TABLES - (1 << 27)) return d->top--, d;
    ptr *was = d->spares, *to = count ? memcpy(table(cx, room * 8), was, count * 8) : d->few;
    AT_ONCE(d->spares = to; d->top = to + count; d->limit = to + room);
    if (count > SPARES) madvise(was, count * 8, MADV_DONTNEED);
    return d;
}
INLINE u64 size_of(u32 dir) { return dir % CLASSES ? class_size(dir % CLASSES) : kinds[dir / CLASSES].size; }
INLINE u64 span_of(u64 size, u64 o) { return o < SMALL ? (size + 1023) & -1024 : ((size <= 2048 ? 1 : size <= BLOCK ? size * 8 : size) + BLOCK - 1) & -BLOCK; }
INLINE u64 span_around(u64 o) { return START_OF(BLOCK_OF(o) - META_OF(o)->back); }
INLINE bool refers(u32 kind) { return kinds[kind].trace || kinds[kind].form[0] | kinds[kind].form[1] | kinds[kind].form[2]; }
INLINE u32 traits_of(u32 kind) { return refers(kind) | !!kinds[kind].blank << 1 | !!kinds[kind].cid << 2 | kinds[kind].hides << 7; }
static __thread Cx* g_self;
static u64 g_parted, g_partings;
#define g_meetings (g_parted % 0xffff)
static bool g_hasStarted, g_hasOwn;
static u32 *g_stamped, g_stampedCount; // What goes to the first thread when they part
enum { OUTLIVES = 1, STAYS_BEHIND };
FN u64 form_of(u32 dir, u32 i) {
    if (dir / CLASSES >= sizeof kinds / sizeof *kinds) return 0;
    const struct Kind* k = &kinds[dir / CLASSES];
    return i < 3 ? k->form[i] : i == 3 ? !!k->trace : i == 4 ? k->cid == 1 : i == 5 ? k->blank : i == 7 ? k->hasKeys : i == 9 ? g_meetings : i == 10 ? 1 : i == 12 ? (u64)g_meetings << 16 | (g_self->stamp ?: 1) : i == 13 ? (g_self->stale == dir ? g_self->clean & ~AS_IT_IS(0) : 0) : i == 11 ? PAGE
        : i == 8 ? (IS_PRIVATE(dir) ? 1ull << 48 | (u64)(k->isPrivate == OUTLIVES ? g_meetings : 0xffff) << 32 | g_self->stamp * 0x10001ull : 0) : traits_of(dir / CLASSES);
}
static u32 g_lock, g_isPooled;
static u64 g_used[] = { UNUSED, SMALL + UNUSED / SMALL * BLOCK, DENSE, ASIDE, COPIES };
static u64 g_kept[3]; // how much of that comes from an image, whose pages would come back as the file has them
FN u64 used_in(u32 region) { return __atomic_load_n(&g_used[region], __ATOMIC_RELAXED); }
static void lock(void) { while (__atomic_exchange_n(&g_lock, 1, __ATOMIC_ACQUIRE)) __asm__ volatile(PAUSE); }
static void unlock(void) { __atomic_store_n(&g_lock, 0, __ATOMIC_RELEASE); }
static void set_owner(struct Meta* head, u64 owner, bool away) {
    u64 size = head->units * 16ull, start = START_OF((u64)(head - META));
    struct Meta* end = size > BLOCK ? head + 1 : &META[BLOCK_OF(start + span_of(size, start))];
    for (struct Meta* m = head; m < end; m++) m->away = away, m->isLent = m->isOfImage = 0, __atomic_store_n(&m->who, owner | (away ? 0 : (u64)kinds[m->dir / CLASSES].trace), __ATOMIC_RELEASE);
}
static void let_write(u32 task, u32 head) {
    u64 start = START_OF(head), span = span_of(META[head].units * 16ull, start);
    if (span >= REACH && !task) clear(&TASK_AT(HEAP + start), &TASK_AT(HEAP + start + span));
    else if (start >= SMALL) memset(&TASK_AT(HEAP + start), task, span / 1024);
}
static void set_stamp(u32 head, u16 stamp) {
    u64 start = START_OF(head), size = META[head].units * 16ull;
    for (u64 i = size > BLOCK ? 1 : span_of(size, start) / 1024; i--;) STAMPS[start / 1024 + i] = stamp;
}
static void give(Cx* to, u32 head) {
    set_owner(&META[head], to->self, META[head].away);
    let_write(to->task, head);
    if (to->task) LINKS[head] = to->taken, to->taken = head;
}

#define BARRED(e) ({ cx->isBarred = 1; e; cx->isBarred = 0; })
RARE NOINLINE u32 ask_about(Cx* cx, ptr key, ptr at, u32 n) {
    u32 card;
    BARRED(card = policy_before(cx, (char*)key - HEAP, (char*)at - HEAP, n & 1023));
    return card;
}
// The policy has the variables of a thread that helps to mark.
enum { ALLOTS = 2, LOOKS };
#define BY_ITSELF(how, ...) ({ cx->isBarred = how, cx->policy = cx->aide; __VA_ARGS__; cx->isBarred = 0, cx->policy = cx->home; })
#define OWNER(o) (u16)cx->home->owners[BLOCK_OF((o) & (HEAP_SIZE - 1))]
#define ME (cx->stamp ?: 1)
// Only what is new is of interest, or only what may get to other threads.
enum { WATCHED_CARD = 4, LISTED_CARD = 8 };
RARE NOINLINE u32 pass_on(Cx* cx, char* key, u64* from, u64* end) {
    if ((u64)(cx->stackHigh - key) < cx->stackSize || cx->stamp && (u64)(key - (char*)cx) < sizeof *cx) return 1;
    if (!cx->isByItself) return 2;
    u32 card;
    BY_ITSELF(LOOKS, card = policy_about(cx, IN_HEAP(key) ? key - HEAP : 0, from < end ? 2 : (ptr)from > NO_NEWS ? 3 : !!from, ME);
        for (; !card && from < end; from++) TELL(policy_markInside, *from);
        if (!card) policy_heard(cx));
    BY_MACHINE(, FENCE(__ATOMIC_RELEASE));
    return card;
}
RARE __attribute__((used)) u32 dirty(ptr key, ptr at, u32 n) {
    Cx* cx = g_self;
    if (THREADS && cx->isAloof) return CARD(key) == LISTED_CARD && OWNER((char*)key - HEAP) == ME ? LISTED_CARD : pass_on(cx, key, 0, 0);
    if (cx->isCopy && IN_HEAP(key)) WRITTEN[((char*)key - HEAP) / BLOCK] = 1;
    if (!cx->isMarking || !IN_HEAP(key) || !IN_HEAP(at)) return 1;
    u64 o = n == 8 && CARD(key) == 2 ? *(u64*)at - (u64)HEAP : 0;
    return o < HEAP_SIZE && !(cx->marks[OTHER_MARKS + (o >> 10)] >> (o >> 4 & 63) & 1) ? ask_about(cx, key, at, n) : 2;
}
RARE void hear(char* key, char* at, u32 n, u64* from) {
    Cx* cx = g_self;
    if (!THREADS || !cx->isAloof) return (void)(CARD(key) = dirty(key, at, n));
    u64 *end = (ptr)from > NO_NEWS ? from + n / 8 : from, o;
    while (from < end && ((o = *from - (u64)HEAP) >= HEAP_SIZE || OWNER(o) != ME || cx->marks[OTHER_MARKS + (o >> 10)] >> (o >> 4 & 63) & 1)) from++;
    u32 card = from < end || from == NO_NEWS || (IN_HEAP(key) ? CARD(key) < WATCHED_CARD && OWNER(key - HEAP) == ME : !CARD(key)) ? pass_on(cx, key, from, end) : 0;
    if (card || !CARD(key)) CARD(key) = card ?: 2;
}
RARE FN void seen(Cx* cx, u64 value) { if (IN_HEAP(value)) BARRED(policy_seen(cx, value - (u64)HEAP)); }
INLINE void expect(char* from, char* to) { for (char* at = from; at < to && at < from + AHEAD; at += 64) EXPECT(at); }
// Nobody has to hear of what is written to free cells.
INLINE void is_new(u32 dir, u64 from, u64 to) {
    u64 first = (from + 511) & -512;
    if (refers(dir / CLASSES) && first + 512 <= to) memset(&CARD(HEAP + first), 1, (to - first) / 512);
}
static void aim(Cx* cx, u32 dir, u64 from, u64 to, u64 stop) {
    is_new(dir, from, to);
    struct Slot* s = slot_of(cx, dir);
    if (!s->starts) for (u64 at = (s->starts = 1, size_of(dir) / 16); at < 64; at *= 2) s->starts |= s->starts << at;
    INSIST(!THREADS || !cx->stamp || cx->aimedCount < LISTED);
    if (THREADS && !s->end) cx->aimed[cx->aimedCount++ % LISTED] = dir;
    AIM(s, HEAP + from, HEAP + to, HEAP + stop);
    expect(HEAP + from, HEAP + to);
}
// The slot has been left with `stop` where they begin.
static bool takes_rest(Cx* cx, u32 dir) {
    struct Slot* s = slot_of(cx, dir);
    if (s->stop <= HEAP || s->stop >= s->end) return false;
    u32 head = BLOCK_OF(span_around(s->stop - HEAP));
    if (!META[head].isLent || LINKS[head] != cx->task) return false;
    memset(&TASK_AT(s->stop), cx->task, &TASK_AT(s->end + 1023) - &TASK_AT(s->stop));
    AIM(s, s->stop, s->end, 0);
    return true;
}
static bool is_lent(Cx* cx, struct Meta* head);
FN void survive(void) { if (g_self && !g_self->holds) give_up(g_self); }
static __attribute__((noinline)) void pass(Cx* cx), sit_down(struct Seat* s);
#define COPY(to, from, first, end) memcpy(&to.first, &from.first, __builtin_offsetof(struct Globals, end) - __builtin_offsetof(struct Globals, first))
// A limit on the addresses of the process, or 0. Then nothing is reserved. The system has no reason to put anything where tables are meant to be, and they are mapped as they are touched.
static u64 g_limit;
static Cx* new_aide(void);
static void set_out(Cx* cx, struct Slot* got) {
    if (!cx->isByItself) cx->aide = cx->aide ?: new_aide(), COPY(cx->aide->g, H, ofPolicy, ofProgram);
    BY_ITSELF(LOOKS, policy_got(cx, got->note, got->cur - HEAP, !cx->isByItself, cx->stamp ?: 1));
    cx->isByItself = true;
}
static __attribute__((noinline)) void ask_policy(Cx* cx, u32 dir, struct Slot* own, struct Slot* common) {
    bool isAlone = THREADS && cx->isByItself && !FOUND(cx->home->stops);
    if (isAlone) BY_ITSELF(ALLOTS, own->note = policy_refillAlone(cx, dir, size_of(dir) / 16, traits_of(dir / CLASSES), own->note, own->then >> 25, ME); BY_MACHINE(, FENCE(__ATOMIC_RELEASE)));
    if (isAlone && own->cur + size_of(dir) <= own->end) return;
    KEEPING(own->note = policy_refill(cx, dir, size_of(dir) / 16, traits_of(dir / CLASSES), common->note, own->then >> 25); if (P_threads() && (cx->isAloof || !g_limit)) set_out(cx, own); if (!P_isAloof()) common->note = own->note);
}
// A caller that knows its callee keeps values in registers that the callee leaves alone: what has this leaves none alone.
#ifdef __aarch64__
#define SAVE_REGISTERS() u64 registers[12]; \
    register u64* x0_ __asm__("x0") = registers; \
    __asm__ volatile("mov x9,sp; stp x9,x19,[%0]; stp x20,x21,[%0,16]; stp x22,x23,[%0,32]; stp x24,x25,[%0,48]; stp x26,x27,[%0,64]; stp x28,x29,[%0,80]" ::"r"(x0_) : "memory", \
        "x30", "x1", "x2", "x3", "x4", "x5", "x6", "x7", "x8", "x9", "x10", "x11", "x12", "x13", "x14", "x15", "x16", "x17", "x18", "v0", "v1", "v2", "v3", "v4", "v5", "v6", "v7", "v8", "v9", "v10", "v11", "v12", \
        "v13", "v14", "v15", "v16", "v17", "v18", "v19", "v20", "v21", "v22", "v23", "v24", "v25", "v26", "v27", "v28", "v29", "v30", "v31")
#else
#define SAVE_REGISTERS() u64 registers[7]; \
    __asm__ volatile("movq %%rsp,0(%0); movq %%rbx,8(%0); movq %%rbp,16(%0); movq %%r12,24(%0); movq %%r13,32(%0); movq %%r14,40(%0); movq %%r15,48(%0)" ::"a"(registers) : "memory", \
        "rcx", "rdx", "rsi", "rdi", "r8", "r9", "r10", "r11", "xmm0", "xmm1", "xmm2", "xmm3", "xmm4", "xmm5", "xmm6", "xmm7", "xmm8", "xmm9", "xmm10", "xmm11", "xmm12", "xmm13", "xmm14", "xmm15")
#endif
// A page that is read before it is written costs an interrupt of all threads. Who is the first to need one with slots has it written for the others.
static struct { u64 pages[8]; u32 count; Cx* all[256]; } g_met;
#define IS_MET(page) (FOUND(g_met.pages[(page) / 64]) >> (page) % 64 & 1)
RARE NOINLINE void meet(Cx* cx, u64 page);
RARE FN ptr refill(Cx* cx, u32 dir) {
    if (BESIDE && cx->isOverdrawn) survive(), P_recall();
    if (BESIDE && (size_of(dir) >> 28 || P_stackIsLow(0))) survive();
    HOLD(cx);
    if (!HAS_TASKS || !cx->task || !takes_rest(cx, dir)) {
        struct Slot *own = slot_of(cx, cx->wanted = dir), *common = own->note || IS_PRIVATE(dir) ? own : slot_of(HOME(cx), dir);
        u32 then = own->then & 0x1ffffff;
        EXPECT(&kinds[dir / CLASSES]), P_expect(then), policy_expect(cx, common->note, then);
        u64 page = ((char*)own - (char*)cx) / 4096, isBlank = cx->stale == dir && !cx->clean;
        if (P_threads() && page < 512 && !IS_MET(page)) meet(cx, page);
        if (P_threads()) *(volatile u32*)&own->then = own->then; // The page comes before it is this thread's turn.
        SAVE_REGISTERS();
        cx->asksAt = (ptr)*registers;
        ask_policy(cx, dir, own, common);
        cx->stale = 0, cx->asksAt = 0;
        if (isBlank && g_met.count && size_of(dir) - 16384 < 1 << 20) madvise((ptr)((u64)own->cur & -PAGE), size_of(dir), 23);
        if (cx->task || (P_threads() ? !cx->isByItself || ++cx->pauses % 16 == 0 : IS_FIRST(cx))) sit_down(&cx->seat);
        if (cx->hasPassed) cx->hasPassed = false, pass(cx);
    }
    INSIST(slot_of(cx, dir)->cur + size_of(dir) <= slot_of(cx, dir)->end);
    LET(cx);
    return slot_of(cx, dir)->cur;
}
RARE FN ptr run_on(Cx* cx, u64 slot, u32 dir, u64 size) {
    struct Slot* s = (ptr)((char*)cx + slot);
    for (char* p = s->cur; p + size <= s->stop && !(THREADS && FOUND(cx->home->stops));) {
        u64 o = p - HEAP, rest = cx->marks[o >> 10] >> (o >> 4 & 63), starts = s->starts & ~0ull >> (o >> 4 & 63);
        p += starts & ~rest ? __builtin_ctzll(starts & ~rest) * 16 : __builtin_popcountll(starts) * size;
        if (!(starts & ~rest) || p + size > s->stop) continue;
        rest >>= __builtin_ctzll(starts & ~rest);
        char* end = p;
        while (!rest && (end = (char*)(((u64)end | 1023) + 1)) < s->stop) rest = cx->marks[(end - HEAP) >> 10];
        if (rest) end += __builtin_ctzll(rest) * 16;
        expect(p, s->end = end < s->stop ? end : s->stop);
        return p;
    }
    char* p = refill(cx, dir);
    return slot_of(cx, dir)->cur = p + size, p; // The caller may have the first one.
}
RARE NOINLINE ptr large_cell(Cx* cx, u32 kind, u32 size, u32 cid) { return new_cell(cx, kind, size, cid, true); }
RARE FN ptr(any_cell)(Cx* cx, u32 kind, u32 size, u32 cid) {
    struct Slot* s = &cx->slots[kind];
    char* p = s->cur;
    if (UNLIKELY(size > 256 || size & 15 || p + size > s->end)) return large_cell(cx, kind, size, cid);
    s->cur = p + size, EXPECT(p + AHEAD);
    clear_short(p, 0, size);
    if (cid) HEAD(p) = cid;
    return p;
}
RARE FN ptr long_tail(Cx* cx, u64 how, u32 n, u32 cid) { return any_tail(cx, (u16)how, (u16)(how >> 16), (u16)(how >> 32), n, cid, how >> 48 & 1, how >> 49 & 1, how >> 50); }
FN ptr(new_buffer)(Cx* cx, u32 kind, u32 cls, bool refers, u64 zeroFrom) { return any_buffer(cx, kind, cls, refers, zeroFrom); }
NOINLINE Sl much_wider(Cx* cx, Sl from, u64 need, u64 how) {
    u64 elem = how >> 32, used = from.len * elem;
    if (need > INT32_MAX) fatal("array too long");
    u32 cls = class_of(need * elem);
    char* p = memmove(any_buffer(cx, (u16)how, cls, how >> 16 & 1, cls > 16 && how >> 16 & 1 ? used : AS_IT_IS(used)), from.p, used);
    if (cls <= 16 && how >> 16 & 1) memset(p + used, 0, cls * 16 - used);
    return (Sl){ p, capacity(cls, elem) };
}
// If the collector is wrong, `from` may be further on in the same cell.
#define BOTH_ENDS(T) { T first = *(UNALIGNED(T)*)q, last = *(UNALIGNED(T)*)(q + used - sizeof(T)); *(T*)p = first, *(UNALIGNED(T)*)(p + used - sizeof(T)) = last; }
FN Sl(wider)(Cx* cx, Sl from, u64 need, u64 how) {
    u64 elem = how >> 32, used = from.len * elem, size = (need * elem + 15) & -16;
    if (need > 256 || size > 256 || size - used < 16 || used - 1 < 3) return much_wider(cx, from, need, how);
    char *p = short_buffer(cx, (u16)how, size, how >> 16 & 1), *q = from.p;
    if (used > 16) {
        u64 last[] = { *(UNALIGNED(u64)*)(q + used - 16), *(UNALIGNED(u64)*)(q + used - 8) };
        for (u64 i = 0; i + 16 < used; i += 16) {
            memmove(p + i, q + i, 16);
            __asm__("" : "+r"(i));
        }
        memcpy(p + used - 16, last, 16);
    } else if (used >= 8) BOTH_ENDS(u64)
    else if (used) BOTH_ENDS(u32)
    if (how >> 16 & 1) memset(p + used, 0, 16);
    for (u64 i = (used + 16) & -16; i < size && how >> 16 & 1; i += 16) {
        memset(p + i, 0, 16);
        __asm__("" : "+r"(i));
    }
    return (Sl){ p, elem & (elem - 1) ? need : size >> __builtin_ctzll(elem) };
}
RARE NOINLINE Sl much_grown(Cx* cx, ptr old, u32 len, u32 oldCap, u64 need, u64 how) { return grown(cx, old, len, oldCap, need, how); }
// Up to 256 bytes it calls nothing for which registers have to be saved.
RARE NOINLINE Sl grown_among_threads(Cx* cx, ptr old, u32 len, u64 cap, u64 need, u64 how) {
    u64 elem = how >> 32, kind = (u16)how, from = (how >> 16 & 1 ? 0 : AS_IT_IS(0)) | (how >> 17 & 1 ? need : len) * elem;
    if (need > INT32_MAX) fatal("array too long");
    u32 cls = class_of((cap > INT32_MAX ? INT32_MAX : cap) * elem);
    u64 size = class_size(cls);
    struct Dir* d = DIR(cx, kind * CLASSES + cls);
    bool isSpare = d->top != d->spares;
    char* p = isSpare ? *--d->top : new_sized(cx, &d->slot, kind, cls, size, from);
    if (isSpare && how >> 16 & 1) before(p, size);
    if (from < size && (isSpare ? size < HUGE : size <= BLOCK)) kinds[kind].rows ? kinds[kind].rows(p + from, 0, size - from) : zero(p + from, size - from);
    kinds[kind].rows ? kinds[kind].rows(p, old, len * elem) : from >> 63 && elem < 8 ? (void)memmove(p, old, len * elem)
        : elem == 8 || elem % 16 == 0 ? move_in_pieces(p, old, (len * elem + 15) & -16, 16) : move_in_pieces(p, old, len * elem, elem & -elem);
    return (Sl){ p, capacity(cls, elem) };
}
RARE FN Sl(vec_grown)(Cx* cx, ptr old, u32 len, u32 oldCap, u64 need, u64 how) {
    u64 elem = how >> 32, cap = oldCap * 2ull < need ? need : oldCap * 2ull;
    if (THREADS && UNLIKELY(P_threads()) && (old || how >> 16 & 1) && !kinds[(u16)how].isRaw && !kinds[(u16)how].isPrivate) return grown_among_threads(cx, old, len, cap, need, how);
    if (cap > 256 || cap * elem > 256 || elem & (elem - 1) && len * elem - 1 < 15) return much_grown(cx, old, len, oldCap, need, how);
    u64 size = (cap * elem + 15) & -16;
    char* p = short_buffer(cx, (u16)how, size, how >> 16 & 1);
    if (how >> 16 & 1) clear_short(p, (how >> 17 & 1 ? need : len) * elem, size);
    for (u64 i = 0, last = elem & (elem - 1) ? len * elem - 16 : size; i < len * elem; i += 16) {
        memmove(p + (i < last ? i : last), (char*)old + (i < last ? i : last), 16);
        __asm__("" : "+r"(i));
    }
    if (old && FREES(old)) spare(cx, META_OF(old)->dir, old);
    return (Sl){ p, elem & (elem - 1) ? cap : size >> __builtin_ctzll(elem) };
}
RARE FN Sl few_words(Cx* cx, u64 need, u64 how) {
    u64 size = (need * 8 + 15) & -16;
    struct Dir* d = DIR(cx, (u16)how * CLASSES + size / 16);
    char* p = d->slot.cur;
    if (d->top != d->spares || p + size > d->slot.end) return vec_grown(cx, 0, 0, 0, need, how);
    d->slot.cur = p + size, EXPECT(p + AHEAD);
    how >> 17 & 1 ? (void)memset(p + size - 16, 0, 16) : clear_short(p, 0, size);
    return (Sl){ p, size / 8 };
}
RARE FN Sl four_words(Cx* cx, u64 how) {
    struct Dir* d = DIR(cx, (u16)how * CLASSES + 2);
    bool isSpare = d->top != d->spares;
    char* p = isSpare ? d->top[-1] : d->slot.cur;
    if (isSpare ? how >> 16 & 1 && CARD(p) != 1 : p + 32 > d->slot.end) return vec_grown(cx, 0, 0, 0, 4, how);
    isSpare ? (void)d->top-- : (d->slot.cur = p + 32, EXPECT(p + AHEAD));
    return (Sl){ memset(p, 0, 32), 4 };
}
// A thread that has the system bring in the large pages that come next, with their cards and marks.
#define LARGE (2 << 20)
#define FAULTS (1ull << (SIGSYS - 1) | 1ull << (SIGSEGV - 1) | 1 << (SIGBUS - 1) | 1 << (SIGILL - 1) | 1 << (SIGFPE - 1))
#define TOUCH BY_MACHINE(0x000f80f0, 0x383f301f) // lock orb $0, (%rdi), or stsetb wzr, [x0]. Unlike `madvise`, it does not hold up who changes a mapping. `on_fault` skips it if the page has been given back.
#define TOUCH_AT(p) BY_MACHINE(__asm__ volatile("lock orb $0, (%0)" : : "D"(p)), touch_page(p))
static u32 g_passed, g_program /* its thread, unless that is the first */, g_made /* threads, none of which ends */;
static bool g_handles, g_isDense, g_isHelped;
FN bool touch_at(Cx* cx, u64 at) {
    if (!g_handles || !IN_HEAP(at) && at - LOW >= TABLES + (28ull << 30) - LOW && at - (u64)cx >= OWN_TABLES) return false;
    TOUCH_AT((char*)at);
    return true;
}
RARE NOINLINE void meet(Cx* cx, u64 page) {
    __atomic_fetch_or(&g_met.pages[page / 64], 1ull << page % 64, __ATOMIC_SEQ_CST);
    for (u32 i = __atomic_load_n(&g_met.count, __ATOMIC_SEQ_CST); i--;) if (g_met.all[i] != cx) TOUCH_AT((char*)g_met.all[i] + page * 4096);
}
static u64 g_largeFrom; // until the system has been told
// With several threads, the table of descriptors only grows when all processors have been idle.
static void before_threads(void) {
    static u32 last = 8191;
    while ((ISOLATES || HAS_TASKS) && last >= 1023) last = SYS(3, SYS(72 /* fcntl */, 2, 1030 /* F_DUPFD_CLOEXEC */, last)) ? last >> 3 : 0;
}
static void await(u32* word, u32 value), wake(u32* word);
// A large page is dear if the system has to move or evict pages for it, or if its host has taken back what was free in one piece.
// What follows has small ones then, unless they cost as much. Another large one is tried soon, and then less and less often.
// Cheap ones may just have been left by a process like this one, and small ones leave nothing for the next: what they save is spent on dear ones.
static struct { u64 first /* of the last that are marked as small */, large, small /* what they usually take, the former if dear */, tryAt, gap, seenTo; i64 lost /* by large ones */; u32 smallOnes; bool isSmall, hasShort, wasDear; } g_price;
enum { BEARABLE = 2000000 };
#define IS_DEAR() (FOUND(g_price.lost) > BEARABLE)
// Small ones also take longer to find and to give back.
#define SMALL_PRICE() ((g_price.small ?: 800000) + 500000)
static void paid(u64 took, bool isTry, u32 waiting) {
    i64 more = (took = AT_MOST(took, 20000000)) - SMALL_PRICE();
    if ((g_price.wasDear = more > 0)) g_price.large = g_price.large ? g_price.large + took / 4 - g_price.large / 4 : took;
    if (isTry) g_price.lost = BEARABLE + 1;
    if (!isTry || more < 0) g_price.lost += more < 0 ? more : more * waiting;
    if (took > 900000) g_price.small -= g_price.small / 16; // to be found out again
}
static void advise(u64 from, bool isSmall) {
    u64 at = (used_in(0) + LARGE - 1) & -LARGE;
    if ((g_price.isSmall = isSmall)) g_price.first = from;
    else from = g_price.first;
    madvise(HEAP + from, heap_end() - from, isSmall ? MADV_NOHUGEPAGE : LARGE_PAGES);
    if (g_price.hasShort && at < COPIES) madvise(HEAP + at, COPIES - at, isSmall ? MADV_NOHUGEPAGE : LARGE_PAGES);
}
// The first page from there on that nobody has seen to, or 0
static u64 see_to(u64 from, u64 to, u32 waiting) {
    u64 was = FOUND(g_price.seenTo);
    do if ((from = was > from ? was : from) >= to || from + LARGE >= heap_end()) return 0;
    while (!__atomic_compare_exchange_n(&g_price.seenTo, &was, from + LARGE, 0, __ATOMIC_RELAXED, __ATOMIC_RELAXED));
    bool isSmall = IS_DEAR() && g_price.first && SMALL_PRICE() < g_price.large, isTry = isSmall && g_price.isSmall && from >= g_price.tryAt;
    if (isTry || isSmall > g_price.isSmall) g_price.gap = AT_MOST(g_price.gap * 4, 32) ?: 2, g_price.tryAt = from + (g_price.gap + isTry) * LARGE;
    if (isSmall != FOUND(g_price.isSmall)) advise(from, isSmall);
    if (isTry) isSmall = false, madvise(HEAP + g_price.first, from + LARGE - g_price.first, LARGE_PAGES), g_price.first = from + LARGE;
    u64 since = nanoseconds(CLOCK_THREAD_CPUTIME_ID), took = 0;
    if (!isSmall && g_handles) {
        TOUCH_AT(HEAP + from);
        since += took = nanoseconds(CLOCK_THREAD_CPUTIME_ID) - since;
    }
    for (u64 at = from; at < from + LARGE; at += LARGE / 8) madvise(HEAP + at, LARGE / 8, 23 /* MADV_POPULATE_WRITE */); // The system may have none.
    u64 rest = nanoseconds(CLOCK_THREAD_CPUTIME_ID) - since;
    if (rest > 100000) g_price.smallOnes++, g_price.small = g_price.small ? g_price.small + AT_MOST(rest, 8000000) / 4 - g_price.small / 4 : rest;
    else if (took > 20000 /* or somebody has been quicker */) paid(took, isTry, waiting);
    return from;
}
// The system can leave a new thread on the processor of its maker while another has nothing to do. A filter of system calls may kill who asks.
static u64 g_cores[16];
static bool g_isSent;
static void elsewhere(pthread_attr_t* attributes) {
    u64 others[16] = { 0 }, any = 0;
    u32 here = 0;
    if (SYS(157 /* prctl */, 21 /* PR_GET_SECCOMP */) || SYS(204 /* sched_getaffinity */, 0, sizeof others, others) < 0 || SYS(309 /* getcpu */, &here, 0, 0)) return;
    memcpy(g_cores, others, sizeof others), others[here / 64 % 16] &= ~(1ull << here % 64);
    for (int i = 0; i < 16; i++) any |= others[i];
    if (any) g_isSent = true, pthread_attr_setaffinity_np(attributes, sizeof others, (ptr)others);
}
#define ANYWHERE() (g_isSent && SYS(203 /* sched_setaffinity */, 0, sizeof g_cores, g_cores))
// It can also wake a thread where another one is at work, and leave both there. So they say where they are, and who comes second moves on.
int sched_getcpu(void);
static struct Seat* g_seats[1024][8];
#define SEAT(core) g_seats[(core) % 1024][0]
static bool takes(struct Seat* s, u32 core) { return __atomic_compare_exchange_n(&SEAT(core), &(struct Seat*){ 0 }, s, 0, __ATOMIC_RELAXED, __ATOMIC_RELAXED) && (s->core = core, true); }
static void stand_up(struct Seat* s) { if (FOUND(g_isSent) && FOUND(SEAT(s->core)) == s) __atomic_store_n(&SEAT(s->core), 0, __ATOMIC_RELAXED); }
static bool has_room(void) {
    for (u32 i = 0; i < 16; i++) for (u64 left = g_cores[i]; left; left &= left - 1) if (!FOUND(SEAT(i * 64 + __builtin_ctzll(left)))) return true;
    return !g_isSent;
}
#define IS_CROWDED() (FOUND(g_racing) && !has_room())
static void move_on(struct Seat* s, u32 here) {
    static u64 othersUntil; // It takes long to get to where other processes are at work.
    u64 cores[16] = { 0 }, one[16] = { 0 }, mask, now = nanoseconds(CLOCK_MONOTONIC);
    if (now - s->movedAt < 1000000 || now < FOUND(othersUntil)) return;
    s->movedAt = now - 900000;
    if (!has_room() || SYS(157 /* prctl */, 21 /* PR_GET_SECCOMP */) || SYS(204 /* sched_getaffinity */, 0, sizeof cores, cores) < 0) return;
    if (s->keepsAway) memcpy(cores, g_cores, sizeof cores), cores[here / 64] &= ~(1ull << here % 64);
    for (u32 i = 1, core; core = (here + i) % 1024, i < 1024; i++) {
        if (!(cores[core / 64] >> core % 64 & 1) || !takes(s, core)) continue;
        s->movedAt = now, one[core / 64] = 1ull << core % 64;
        SYS(14, SIG_SETMASK, &(u64){ ~FAULTS }, &mask, 8), SYS(203 /* sched_setaffinity */, 0, sizeof one, one);
        u64 took = nanoseconds(CLOCK_MONOTONIC) - now;
        if (took > 400000) __atomic_store_n(&othersUntil, now + 100 * took, __ATOMIC_RELAXED);
        return SYS(203, 0, sizeof cores, cores), (void)SYS(14, SIG_SETMASK, &mask, 0, 8);
    }
}
static __attribute__((noinline)) void sit_down(struct Seat* s) {
    u32 here;
    if (!FOUND(g_isSent) || FOUND(SEAT(here = sched_getcpu() % 1024u)) == s) return;
    stand_up(s);
    if (!takes(s, here)) move_on(s, here);
}
static u64 g_helpsFrom = -1; // After a start from an image, short blocks are brought in ahead from there on.
FN void begin_large(bool isForGood) {
    u64 at = (used_in(0) + LARGE - 1) & -LARGE;
    if (isForGood && at < COPIES) g_price.hasShort = true, g_price.isSmall || madvise(HEAP + at, COPIES - at, LARGE_PAGES);
    else if (*g_kept && at < g_helpsFrom && at < COPIES) {
        u64 since = nanoseconds(CLOCK_MONOTONIC);
        madvise(HEAP + at, LARGE, LARGE_PAGES), g_helpsFrom = at + LARGE - LARGE / 4;
        if (g_handles) TOUCH_AT(HEAP + at);
        paid(AT_MOST(nanoseconds(CLOCK_MONOTONIC) - since, 2400000), false, 1);
    }
}
static u8 g_spares;
FN void spare_later(u8 ms) { __atomic_store_n(&g_spares, ms, __ATOMIC_RELAXED); }
static void spare_pages(void);
static void* go_ahead(void* marks) { // It stays where it has been sent: woken anywhere, it often takes the processor of who it works for.
    static struct Seat seat = { .keepsAway = true };
    u64 began = nanoseconds(CLOCK_MONOTONIC);
    for (u64 seen = 0, small = 0, last = 0, then = 0, pages = 1;; stand_up(&seat), began && FOUND(g_spares) ? (void)SYS(202, &g_passed, 128 /* FUTEX_WAIT_PRIVATE */, seen, ((u64[]){ 0, 2000000 })) : await(&g_passed, seen)) {
        seen = __atomic_load_n(&g_passed, __ATOMIC_ACQUIRE);
        if (began && FOUND(g_spares) && nanoseconds(CLOCK_MONOTONIC) - began > FOUND(g_spares) * 1000000ull) began = 0, spare_pages();
        if (IS_CROWDED()) continue;
        sit_down(&seat);
        if (used_in(0) + LARGE / 8 > small && (small = (used_in(0) & -PAGE) + LARGE / 4) < COPIES) madvise(HEAP + small - LARGE / 4, LARGE / 4, 23);
        for (u64 from; FOUND(g_isDense);) {
            u64 next = (used_in(2) + LARGE - 1) & -LARGE, now = nanoseconds(CLOCK_MONOTONIC);
            if (next > last) pages = 1 + (now - then < (next - last) / LARGE * 2000000 && last), last = next, then = now;
            if (!(from = see_to(next - (IS_DEAR() ? LARGE : 0), next + (IS_DEAR() ? 3 : pages) * LARGE, 1))) break;
            madvise(&CARD(HEAP + from), LARGE / 512, 23), madvise((ptr)(((u64)marks + from / 128) & -PAGE_HERE), LARGE / 128 + PAGE_HERE, 23);
        }
    }
}
static __attribute__((noinline)) void pass(Cx* cx) {
    u32 passed = cx->isCopy ? 0 : __atomic_add_fetch(&g_passed, 1, __ATOMIC_RELEASE);
    u64 mask, next = (used_in(2) + LARGE - 1) & -LARGE;
    pthread_attr_t attributes;
    if (passed == 1 && crew_size() > 1) {
        g_isHelped = true, pthread_attr_init(&attributes), elsewhere(&attributes);
        before_threads(), SYS(14, SIG_SETMASK, &(u64){ ~FAULTS }, &mask, 8), pthread_create(&(pthread_t){ 0 }, &attributes, go_ahead, cx->marks) || __atomic_add_fetch(&g_made, 1, __ATOMIC_RELAXED), SYS(14, SIG_SETMASK, &mask, 0, 8);
        pthread_attr_destroy(&attributes);
    }
    if (passed > 1 && !IS_CROWDED()) wake(&g_passed);
    else if (passed > 1 && FOUND(g_isDense)) see_to(next, next + (FOUND(g_price.wasDear) ? 4 : 2) * LARGE, 2); // or all threads would wait for it
    if (passed > 8 && crew_size() == 1) see_to(used_in(2) & -LARGE, used_in(2) | 1, 1);
    if (passed == 256) madvise(cx->marks, (OTHER_MARKS + (HEAP_SIZE >> 10)) * 8 & -4096, LARGE_PAGES), madvise(&CARD(HEAP), HEAP_SIZE >> 9, LARGE_PAGES);
}
// Threads in a hurry do not wait for the same large page, and what lasts does not hold on to one that could be given back.
static u64 carve(struct Lane* l, u64 span, u32 region) {
    u64 step = region ? LARGE : BLOCK;
    if (l->from + span > l->end) {
        if (l->end - l->from >= step / 16) return __atomic_fetch_add(&g_used[region], span, __ATOMIC_RELAXED);
        l->from = used_in(region);
        do l->end = (l->from + span + step - 1) & -step;
        while (!__atomic_compare_exchange_n(&g_used[region], &l->from, l->end, 0, __ATOMIC_RELAXED, __ATOMIC_RELAXED));
    }
    return (l->from += span) - span;
}
static u64 ends[] = { COPIES, DENSE, HEAP_END, SMALL };
static bool g_agrees; // to any advice, as emulators do
static bool g_isWary; // systemd kills for calls that its usual list lacks
#define LACKS_GUARDS (PAGE_HERE > BLOCK || g_agrees)
FN u64 heap_end(void) { return ends[2]; }
FN u64 memory_size(void) {
    u64 about[16] = { 0 }, text[4] = { 0 };
    i64 fd = SYS6(257 /* openat */, -100, "/sys/fs/cgroup/memory.max", 02000000 /* O_CLOEXEC */, 0, 0, 0);
    if (fd >= 0) SYS6(0, fd, text, 31, 0, 0, 0), SYS6(3, fd, 0, 0, 0, 0, 0);
    SYS6(99 /* sysinfo */, about, 0, 0, 0, 0, 0);
    return number_in((ptr)text, 0, 10) ?: about[4];
}
// With a limit the heap can only be written as far as it has been granted, so it does not count before. What lies below `done` keeps the fences that it may have got.
static u32 g_isOpening;
static bool is_writable(u32 region, u64 end) {
    static u64 done[] = { 0, SMALL, DENSE };
    if (LIKELY(!g_limit) || end <= __atomic_load_n(&done[region], __ATOMIC_ACQUIRE)) return true;
    while (__atomic_exchange_n(&g_isOpening, 1, __ATOMIC_ACQUIRE)) __asm__ volatile(PAUSE);
    u64 from = done[region], to = (end + LARGE - 1) & -LARGE;
    bool is = end <= from || to <= ends[region] + LARGE && !mprotect(HEAP + from, to - from, 3);
    if (is && end > from) __atomic_store_n(&done[region], to, __ATOMIC_RELEASE);
    __atomic_store_n(&g_isOpening, 0, __ATOMIC_RELEASE);
    return is;
}
static u32 grant_in(Cx* cx, u32 dir, u32 region, u32 lane) {
    INSIST(!cx->isBarred || cx->isBarred == ALLOTS && !cx->task);
    u64* next = !region && cx->own.from + span_of(size_of(dir), 0) <= cx->own.end ? &cx->own.from : &g_used[region];
    u64 last = next == &cx->own.from ? SMALL : ends[region];
    if (FOUND(*next) >= last) return 0; // or the count could wrap around
    u64 large = region == 2 ? FOUND(g_largeFrom) : 0;
    if (UNLIKELY(large)) g_price.seenTo = g_price.first = large, advise(large, false), g_largeFrom = 0;
    u64 size = size_of(dir), span = span_of(size, ends[region] - 1);
    u64 more = size >= REACH ? -BLOCK % (u64)PAGE : 0; // It may get a fence.
    if (!is_writable(region, used_in(region) + span)) return 0; // before the addresses are gone
    u64 start = region == 2 && (lane || cx->task || BESIDE && cx->hasCrew || P_threads()) && span <= LARGE / 4
        ? (lane ? ({ lock(); u64 at = carve(&HOME(cx)->lanes[lane], span, 2); unlock(); at; }) : carve(cx->lanes, span, 2))
        : next == g_used && P_threads() && span <= BLOCK / 8 ? carve(&cx->lanes[4], span, 0) // Tables have many short blocks in a line.
        : __atomic_fetch_add(next, span + more, __ATOMIC_RELAXED) + more & ~more;
    INSIST(size && (region % 3 || (size <= BLOCK && !cx->task)));
    if (start + span >= last || !is_writable(region, start + span + BLOCK)) return 0;
    u64 step = region == 2 ? LARGE : LARGE / 8, late = start + (region == 2 && FOUND(g_isHelped) ? LARGE / 2 : 0); // Half a page is time enough for the next.
    if ((region == 2 || next == g_used && (start > g_helpsFrom || FOUND(g_passed))) && !cx->task && size <= LARGE / 4 && (late / step != (late + span) / step || region == 2 && *g_kept && !FOUND(g_isDense) && !P_threads())) g_isDense |= region == 2, cx->hasPassed = true;
    u32 block = BLOCK_OF(start), count = size > BLOCK ? 1 : BLOCK_OF(start + span) - block;
    for (u32 i = 0; i < count; i++) META[block + i].units = size / 16, META[block + i].dir = dir, META[block + i].back = i;
    if (IS_PRIVATE(dir) && cx->stamp) set_stamp(block, cx->stamp), kinds[dir / CLASSES].isPrivate == OUTLIVES ? (void)(g_stamped[__atomic_fetch_add(&g_stampedCount, 1, __ATOMIC_RELAXED)] = block) : (void)(g_hasOwn = true);
    if (cx->task) give(cx, block);
    else set_owner(&META[block], cx->self, false);
    GRANTED(start + span);
    return block;
}
FN u32 grant(Cx* cx, u32 region) {
    u32 dir = cx->like ? cx->like - 1 : cx->wanted, lane = region > 2 ? region - 2 : 0, block = grant_in(cx, dir, region - lane, lane);
    u64 start = START_OF((u64)block), size = size_of(dir);
    cx->like = 0;
    if (block) aim(cx, dir, start, start + span_of(size, start) / size * size, 0);
    return block;
}
// The system has come up with half of its pages, or does not tell.
FN bool is_filled(u32 head) {
    u8 is[LARGE / 4096];
    u64 count = AT_MOST(META[head].units / 256, sizeof is) * 4096 / PAGE_HERE, there = 0;
    if (g_isWary || SYS(27 /* mincore */, HEAP + START_OF((u64)head), count * PAGE_HERE, is)) return true;
    for (u64 i = 0; i < count; i++) there += is[i] & 1;
    return there * 2 >= count;
}
FN i64 carried(u64 from, Sl out) {
    u64 at = g_carried[1] + from, left = 0;
    for (const Elf64_Phdr *p = (ptr)getauxval(AT_PHDR), *end = p + getauxval(AT_PHNUM); g_carried[1] && p < end; p++) {
        if (p->p_type == PT_LOAD && at - p->p_vaddr < p->p_filesz) left = p->p_filesz - (at - p->p_vaddr);
    }
    u64 n = left < out.len ? left : out.len;
    if (n && SYS(28 /* madvise */, at & -PAGE_HERE, n + at % PAGE_HERE, 22 /* MADV_POPULATE_READ */) == -14 /* EFAULT */) return -1;
    return memcpy(out.p, (ptr)at, n), left;
}
FN u64 value_at(Cx* cx, u64 o) {
    struct Meta* m = META_OF(o);
    u64 size = m->units * 16ull, start = span_around(o);
    if (!size || P_threads() || !OWNS(m) || m->away || kinds[m->dir / CLASSES].cid < 2 || (o - start) % size || o - start + size > span_of(size, o)) return 10;
    return CID(HEAP + o) ? (u64)(HEAP + o) : 10;
}
static void none_runs(struct Meta* m, u64 from, u64 to) {
    if (kinds[m->dir / CLASSES].cid == 1) for (; from < to; from += m->units * 16ull) INSIST(((struct Clo*)(HEAP + from))->origin != -1u);
}
// Another task may be looking at these cells. It never finds one without its class: who is not alone does not give such spans back, nor take any that have been.
static bool g_moves;
FN void run(Cx* cx, u64 from, u64 to, u64 stop, bool clears) {
    struct Meta* m = META_OF(from);
    INSIST(OWNS_BY_NOW(m));
    u64 size = m->units * 16ull, start = span_around(from), span = span_of(size, from), first = from, last = to;
    u64 cid = kinds[m->dir / CLASSES].cid, rest = 0, clean = 8;
    INSIST((!cx->isBarred || cx->isBarred == ALLOTS && !m->away) && from < to && to <= stop && stop - start <= span && !is_lent(cx, m - m->back));
    INSIST(size > BLOCK ? from == start && to - from == size : (u32)(from - start) % (u32)size == 0 && (u32)(to - from) % (u32)size == 0);
    // That of another thread may be cleared while it stands still.
    bool isForeign = IS_PRIVATE(m->dir) && STAMPS[start / 1024] != cx->stamp;
    INSIST(!isForeign || clears && !cx->isBarred && (!P_threads() || cx->home->stops));
    for (u64 o = from, bits; g_moves && o < to; o = (o | 1023) + 1) {
        bits = -1ull << (o >> 4 & 63) & (to >> 10 > o >> 10 ? -1ull : (1ull << (to >> 4 & 63)) - 1);
        if (FOUND(POINTED[o >> 10]) & bits) __atomic_fetch_and(&POINTED[o >> 10], ~bits, __ATOMIC_RELAXED);
    }
    if (m->away) {
        INSIST(!(cid && P_isOut() && !(P_threads() && IS_PRIVATE(m->dir))) && (!cid && size >= LARGE || LACKS_GUARDS || !madvise(HEAP + start, span, 103 /* MADV_GUARD_REMOVE */)));
        set_owner(m - m->back, cx->self, false);
        first = start, last = cid ? start + span / size * size : start;
    } else {
        none_runs(m, first, last);
        if (!clears && cx->stale && (m->dir == cx->stale || m->dir / CLASSES == cx->stale / CLASSES && !refers(m->dir / CLASSES) && cx->clean >> 63) && cx->clean > clean) clean = cx->clean;
        if (!clears && (size <= BLOCK || clean >= size)) last = first;
        else if (size < HUGE || (clean | 4095) + 1 >= size || P_threads()) rest = size - clean;
        else rest = -clean & 4095, DROP(HEAP + from + clean + rest, size - clean - rest);
    }
    if (rest && P_threads() && kinds[m->dir / CLASSES].hasTurns) {
        void (*rows)(ptr, ptr, u64) = kinds[m->dir / CLASSES].rows;
        for (clean = clean == 8 ? 0 : clean; rows && first < last; first += size) rows(HEAP + first + clean, 0, size - clean);
        last = first;
    }
    for (; first < last; first += size) *(u64*)(HEAP + first) = cid, rest && (zero(HEAP + first + clean, rest), 0);
    if (HAS_TASKS && !cx->isBarred && (m - m->back)->isLent) (m - m->back)->isLent = 0;
    if (!isForeign) aim(cx, m->dir, from, to, stop);
}
// It is taken at once.
FN void borrow_cell(Cx* cx, u32 dir, u32 from) {
    struct Slot* s = slot_of(cx, from);
    u64 o = s->cur - HEAP, size = size_of(from), kind = dir / CLASSES;
    INSIST(cx->isBarred == ALLOTS && dir == cx->wanted && kind == from / CLASSES && dir % CLASSES && dir < from && !kinds[kind].cid && s->cur + size <= s->end);
    if (refers(kind) && size <= BLOCK) kinds[kind].rows ? kinds[kind].rows(s->cur, 0, size) : zero(s->cur, size);
    s->cur += size, aim(cx, dir, o, o + size_of(dir), o + size_of(dir));
}
// This span, and those after it that begin before the block `end`.
FN void release(Cx* cx, u32 head, u32 end) {
    u64 start = START_OF(head), to = start, size;
    bool mayBeZero = true;
    do {
        struct Meta* m = &META[BLOCK_OF(to)];
        INSIST(OWNS_BY_NOW(m) && !cx->isBarred && start >= SMALL && !m->back && !m->away && !is_lent(cx, m));
        size = m->units * 16ull, mayBeZero &= !kinds[m->dir / CLASSES].cid;
        // The system takes pages away before it bars them, and who looks in between finds zeros next to what was there.
        const struct Kind* k = &kinds[m->dir / CLASSES];
        if (P_threads() && !cx->home->stops && (k->cid || (IS_PRIVATE(m->dir) ? STAMPS[to / 1024] != cx->stamp : k->hasTurns)) || BESIDE && FOUND(HOME(cx)->isOut) && !k->isRaw) return;
        none_runs(m, to, to + span_of(size, to) / size * size);
        to += span_of(size, to);
    } while (BLOCK_OF(to) < end);
    bool isOfFile = start < g_kept[1 + (start >= DENSE)];
    if (!mayBeZero && (cx->task || BESIDE && FOUND(HOME(cx)->isOut) || isOfFile) || BY_MACHINE(0, g_image && (start | to) % PAGE /* an image could not leave it out */)) return;
    if (isOfFile) BY_MACHINE(anew, clear)(HEAP + start, HEAP + to);
    if (to - start >= REACH) INSIST(!mprotect(HEAP + start - start % PAGE_HERE, to - start + start % PAGE_HERE, PROT_READ | PROT_WRITE));
    i64 said = mayBeZero && size >= LARGE ? DROP(HEAP + start, to - start) : LACKS_GUARDS ? -22 : SYS6(28 /* madvise */, HEAP + start, to - start, 102 /* MADV_GUARD_INSTALL */, 0, 0, 0);
    INSIST(!said || said == -22 /* EINVAL */);
    if (!said) for (; start < to; start += span_of(META_OF(start)->units * 16ull, start)) set_owner(META_OF(start), cx->self, true);
    else if (mayBeZero) DROP(HEAP + start, to - start);
}
// Cells are only moved for an image, or to try that out. `g_hashed` is where the large pages begin and end that `FORMER` is about.
static u32 loads;
static u64 g_hashed[2];
#define FORMER_AT(o) FORMER[((o) < SMALL ? (o) : (o) - *g_hashed + SMALL) / 16]
RARE FN u32 hash_slowly(u64 at) {
    u64 o = at - (u64)HEAP;
    if (g_moves) __atomic_fetch_or(&HASHED[o >> 10], 1ull << (o >> 4 & 63), __ATOMIC_RELAXED);
    return (o >= SMALL && (o >= g_hashed[1] || o < *g_hashed) ? 0 : FORMER_AT(o)) ?: at >> 4;
}
FN bool may_move(Cx* cx) { return g_moves && !cx->isMarking && !cx->task && !P_isOut() && !cx->isCopy && !g_hasStarted && !g_hasOwn && !(IS_HOST && (g_guests[0] || loads > 1)); }
static bool is_cell(Cx* cx, u64 o) {
    struct Meta* m = META_OF(o);
    u64 size = m->units * 16ull, in = o - span_around(o);
    return may_move(cx) && OWNS(m) && size && !m->away && !is_lent(cx, m - m->back) && in % size == 0 && in + size <= span_of(size, o);
}
FN void blank_spares(Cx* cx, u32 dir) {
    struct Dir* d = DIR(cx, dir);
    if (d->limit - (d->top = d->spares) > SPARES) madvise(d->spares, (d->limit - d->spares) * 8, MADV_DONTNEED);
}
FN void want(Cx* cx, u64 like) { INSIST(is_cell(cx, like)); cx->like = META_OF(like)->dir + 1; }
FN void copy_cell(Cx* cx, u64 from, u64 to, bool keepsHash) {
    struct Meta* m = META_OF(from);
    INSIST(!cx->isBarred && is_cell(cx, from) && is_cell(cx, to) && m->dir == META_OF(to)->dir && (!kinds[m->dir / CLASSES].cid || CID(HEAP + from)));
    none_runs(m, from, from + 1), none_runs(m, to, to + 1);
    memmove(HEAP + to, HEAP + from, m->units * 16ull);
    if (!keepsHash || !g_image) return;
    if (to >= SMALL && !*g_hashed) *g_hashed = to;
    u64 end = to + m->units * 16ull;
    INSIST(to < SMALL || to >= *g_hashed && end - *g_hashed < 1ull << 34);
    for (; to < end; to += 16, from += 16) if (HASHED[from >> 10] >> (from >> 4 & 63) & 1) {
        u32 hash = hash_slowly((u64)(HEAP + from));
        if (hash != (u32)((u64)(HEAP + from) >> 4)) FORMER_AT(from) = 0;
        hash_slowly((u64)(HEAP + to)), FORMER_AT(to) = hash;
    }
    if (end > g_hashed[1]) HASHED_TO = g_hashed[1] = end;
}
// A length and a capacity can look like an address. So a tracer only reads meanwhile, as it may be called for any address, and the bar sees to it that no tag changes.
static void note_word(Cx* cx, u64* word);
FN void put_word(Cx* cx, u64* word) { if (cx->isModel == IS_TAKEN) note_word(cx, word); else if (IN_HEAP(*word)) cx->word = word, cx->isPutting = false, policy_moved(cx, *word - (u64)HEAP), cx->isPutting = true, cx->word = 0; }
// As if `from` had been freed too early, and had been used again for what is in `to`.
FN void point_to(Cx* cx, u64 from, u64 to) {
    struct Meta* m = META_OF(from);
    INSIST(cx->word && is_cell(cx, from) && is_cell(cx, to) && m->dir == META_OF(to)->dir && *cx->word - (u64)HEAP - from < m->units * 16ull);
    INSIST(!kinds[m->dir / CLASSES].cid || CID(HEAP + from) == CID(HEAP + to));
    *cx->word += to - from;
}
static void put_words(Cx* cx, u64* at, u64 words) { for (; words; words &= words - 1) put_word(cx, at + __builtin_ctzll(words)); }
// 0 stands for all that is not in the heap.
FN void put_right(Cx* cx, u64 cell) {
    INSIST(!cx->isBarred && (cell ? is_cell(cx, cell) : may_move(cx)));
    const struct Kind* k = &kinds[META_OF(cell)->dir / CLASSES];
    u64 *p = (ptr)(HEAP + cell), words = META_OF(cell)->units * 2ull, row = k->form[2];
    cx->isPutting = cx->isBarred = true;
    if (!cell) {
        scan_globals(cx, -1);
        if (IS_HOST && g_addition && IS_FIRST(cx)) for (const struct Piece* const* a = g_addition->pieces; *a; a++) for (u64 i = 0; i < (*a)->count; i++) put_word(cx, (ptr)&(*a)->literals[i]);
    } else if (k->blank) for (u64 i = 1; i < words; i++) put_word(cx, p + i);
    else if (k->exact ?: k->trace) (k->exact ?: k->trace)(cx, p, words * 8);
    else {
        put_words(cx, p, k->form[0] | k->form[1] << 8 >> 8);
        for (u64 at = row >> 32 & 63, step = row >> 40; step && at + step <= words; at += step) put_words(cx, p + at, (u32)row);
    }
    cx->isPutting = cx->isBarred = false;
}
// Whole pages, which nobody gets again.
FN void forsake(Cx* cx, u32 head, u32 end) {
    u64 start = START_OF(head), to = start, span;
    INSIST(may_move(cx) && !cx->isBarred);
    for (; BLOCK_OF(to) < end; to += span) {
        struct Meta* m = META_OF(to);
        INSIST(OWNS(m) && !m->back && !is_lent(cx, m));
        span = span_of(m->units * 16ull, to);
        if (!m->away) none_runs(m, to, to + span / (m->units * 16ull) * m->units * 16);
    }
    INSIST(to > start && !((start | to) % PAGE) && mmap(HEAP + start, to - start, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE | MAP_FIXED, -1, 0) == HEAP + start);
    for (u64 block = head; block < BLOCK_OF(to); block++) META[block] = (struct Meta){ .away = 1 };
}
static void part_with(Cx* cx, u32 head, u64 owner) {
    struct Meta* m = &META[head];
    INSIST(OWNS_BY_NOW(m));
    bool isHeldOn = owner == EVERYBODY && (kinds[m->dir / CLASSES].cid == CID_STR8 || kinds[m->dir / CLASSES].cid == CID_STR16); // as `let_go` refuses
    INSIST(!cx->isBarred && !m->back && !cx->task && !is_lent(cx, m) && (isHeldOn || !P_isSewn(head)));
    struct Slot* slot = slot_of(cx, m->dir);
    if (slot->end && span_around(slot->end - 1 - HEAP) == START_OF(head) || m->units > BLOCK / 16) AIM(slot, 0, 0, 0);
    forget_spares(cx, m->dir), __atomic_add_fetch(&g_partings, 1, __ATOMIC_RELAXED);
    set_owner(m, owner, m->away);
}
#define LIST(dir, region) POOL[(dir) | ((region) == 3 ? 2 : !(region)) << 23]
FN void offer(Cx* cx, u32 head) {
    part_with(cx, head, 0);
    INSIST(!THREADS || !STAMPS[START_OF(head) / 1024]);
    u32* list = &LIST(META[head].dir, head >= SMALL / 1024 ? 1 : head >= ASIDE / 1024 ? 3 : 0);
    lock();
    LINKS[head] = *list, *list = head, g_isPooled = true;
    unlock();
}
static u32 take_from(Cx* cx, u32 dir, u32 region) {
    INSIST(!cx->isBarred);
    if (!FOUND(g_isPooled) || !FOUND(LIST(dir, region)) || IS_PRIVATE(dir) && cx->stamp) return 0;
    lock();
    u32 head = LIST(dir, region);
    if (head && (cx->task || P_isOut()) && META[head].away && kinds[dir / CLASSES].cid) head = 0;
    if (head) LIST(dir, region) = LINKS[head];
    unlock();
    if (head) give(cx, head);
    return head;
}
FN u32 take(Cx* cx, u32 dir) { return take_from(cx, dir, 1) ?: cx->task ? 0 : take_from(cx, dir, 0); }
// A long cell without addresses stays where it is.
INLINE bool stays(ptr p) { return META_OF(p)->units > BLOCK / 16 && !refers(META_OF(p)->dir / CLASSES); }
FN void bring(Cx* cx, ptr* buffer, u64 used, u32 kind) {
    struct Meta* m = META_OF(*buffer);
    if (!*buffer || MINE(*buffer)) return;
    INSIST(!IS_SHARED(m));
    if (stays(*buffer)) {
        let_write(cx->task, m - META);
        LINKS[m - META] = cx->borrowed, cx->borrowed = m - META;
        return;
    }
    ptr to = used ? new_buffer(cx, kind, class_of(used), true, used) : 0;
    memcpy(to, *buffer, used);
    PUT(ptr, *buffer, to);
}
static void abandon(Cx* cx, u32 head) {
    give(cx, head);
    if (START_OF(head) >= SMALL && !META[head].away) release(cx, head, head);
    offer(cx, head);
}
static void one_less(Cx* cx, u32 head) { if (!IS_SHARED(&META[head]) || !__atomic_sub_fetch(&LINKS[head], 1, __ATOMIC_ACQ_REL)) abandon(cx, head); }
// Whether it is the caller's own now.
FN bool let_go(Cx* cx, u32 head, bool keeps) {
    INSIST(cx->held[head] && !cx->isBarred && !P_isSewn(head));
    cx->held[head] = 0;
    if (!keeps || META[head].units >= REACH / 16) return one_less(cx, head), false;
    return !__atomic_sub_fetch(&LINKS[head], 1, __ATOMIC_ACQ_REL) && (give(cx, head), true);
}
static void arrive(Cx* cx, u32 head) {
    u32 dir = META[head].dir, isShared = IS_SHARED(&META[head]);
    if (cx->held[head]) return ONE_MORE(head), WEAK(HEAP + START_OF((u64)head)), one_less(cx, head);
    if (isShared) cx->held[head] = 1;
    else give(cx, head);
    KEEPING(slot_of(HOME(cx), dir)->note = policy_arrive(cx, head, isShared, slot_of(HOME(cx), dir)->note));
}
static void depart(Cx* cx, u32 head, u64 owner) {
    INSIST(stays(HEAP + START_OF(head)) && !META[head].away);
    KEEPING(policy_depart(cx, head); part_with(cx, head, owner));
}
FN Sl unfence(Sl a, u64 n) {
    memset(&TASK_AT((char*)a.p + a.len), 255, (n + PAGE - 1 & -PAGE) / 1024 - a.len / 1024);
    return (Sl){ a.p, mprotect((char*)a.p + (a.len & -PAGE), n - (a.len & -PAGE), PROT_READ | PROT_WRITE) ? a.len : n };
}
FN void share(Cx* cx, ptr buffer, bool isOpen) {
    u32 head = META_OF(buffer) - META;
    depart(cx, head, EVERYBODY);
    if (isOpen) let_write(255, head);
    else if ((u64)buffer - (u64)HEAP >= g_kept[2]) madvise(buffer, 4 * LARGE, MADV_DONTNEED); // Behind a fence, what has been brought in ahead is of no use.
    LINKS[head] = 1;
    arrive(cx, head);
}
INLINE bool goes_along(Cx* cx, ptr p, u32 kind) { return stays(p) && !(kind == A_STRING ? IS_ATOM(p) : P_isSewn(META_OF(p) - META)); }
FN void measure(Cx* cx, ptr* p, u64 used, u32 kind) {
    if (kind == A_TICKET) return (void)cx->letter->count++;
    if (kind == A_STRING && IN_HEAP(*p)) PUT(ptr, *p, library_flat(cx, *p));
    if (!IN_HEAP(*p)) return;
    if (goes_along(cx, *p, kind)) cx->letter->count++;
    else cx->letter->size += kind == A_STRING ? META_OF(*p)->units * 16ull : (used + 15) & -16;
}
FN ptr new_letter(Cx* cx, u32 kind, u64 size) {
    u64 used = (size + 15) & -16, all = used + cx->letter->size;
    struct Letter* l = malloc(sizeof *l + all + cx->letter->count * 4ull);
    if (!l) fatal("out of memory");
    *l = (struct Letter){ kind, cx->letter->count, 0, (u32*)(l->data + all), all, used };
    return (cx->letter = l)->data;
}
static void attach(struct Letter* l, u32 what) {
    INSIST(l->next < l->count);
    l->spans[l->next++] = what;
}
FN void pack(Cx* cx, ptr* p, u64 used, u32 kind) {
    struct Letter* l = cx->letter;
    if (kind == A_TICKET) return attach(l, *(u32*)p | 1u << 31);
    struct Meta* m = META_OF(*p);
    if (!IN_HEAP(*p)) return;
    if (goes_along(cx, *p, kind)) {
        if (kind == A_STRING && OWNS(m)) share(cx, *p, true);
        if (cx->held[m - META] == 1 && kind != A_STRING && !IS_FAR(*p)) { // Its only owner here leaves.
            INSIST(!cx->isBarred && !cx->task);
            KEEPING(policy_depart(cx, m - META); cx->held[m - META] = 0);
        } else if (cx->held[m - META]) __atomic_add_fetch(&LINKS[m - META], 1, __ATOMIC_RELAXED), cx->held[m - META] -= cx->held[m - META] - 2u < 253;
        else depart(cx, m - META, 0);
        return attach(l, m - META);
    }
    if (kind == A_STRING) used = m->units * 16ull;
    INSIST(used <= l->size - l->used && (kind != A_STRING || CID(*p) == CID_STR8 || CID(*p) == CID_STR16));
    ptr to = used ? l->data + l->used : 0;
    used < 16384 ? (void)memcpy(to, *p, used) : move_past(to, *p, used);
    l->used += (used + 15) & -16;
    if (kind == A_STRING) STR_HASH(to) = m->dir;
    else free_buffer(cx, *p);
    *p = to;
}
FN void post(Cx* cx, u32 box) {
    cx->letter->count = cx->letter->next, cx->letter->next = 0;
    INSIST(box < 1 << 24 && !__atomic_exchange_n(&BOXES[box], cx->letter, __ATOMIC_RELEASE));
}
FN ptr fetch(Cx* cx, u32 box, u32 kind) {
    INSIST(box < 1 << 24 && (cx->letter = __atomic_exchange_n(&BOXES[box], 0, __ATOMIC_ACQUIRE)) && (kind == A_STRING || kind == cx->letter->kind));
    return cx->letter->data;
}
FN void unpack(Cx* cx, ptr* p, u64 used, u32 kind) {
    struct Letter* l = cx->letter;
    if (kind == A_TICKET) return (void)(l->next += l->next < l->count && l->spans[l->next] >> 31);
    u64 at = (char*)*p - l->data;
    if (IN_HEAP(*p)) {
        INSIST(l->next < l->count && *p == HEAP + START_OF((u64)l->spans[l->next]));
        arrive(cx, l->spans[l->next++]);
        PUT(ptr, *p, *p); // The policy may have read it when it meant nothing.
        return KEEPING(policy_arrived(cx));
    }
    if (at >= l->used) return;
    u32 dir = kind == A_STRING ? STR_HASH(*p) : 0;
    if (dir) used = size_of(dir);
    INSIST(used <= l->used - at);
    PUT(ptr, *p, memcpy(dir ? new_sized(cx, slot_of(cx, dir), dir / CLASSES, dir % CLASSES, used, used) : new_buffer(cx, kind, class_of(used), true, used), *p, used));
    if (dir) STR_HASH(*p) = 0;
}
FN void discard(Cx* cx) {
    struct Letter* l = cx->letter;
    for (u32 *what = l->spans + l->next; what < l->spans + l->count; what++) *what >> 31 ? library_lost(cx, *what ^ 1u << 31) : one_less(cx, *what);
    free(l);
}
FN void erase_cell(Cx* cx, u64 cell, u64 from, u64 to) {
    struct Meta* m = META_OF(cell);
    u64 start = span_around(cell), blank = kinds[m->dir / CLASSES].blank;
    INSIST(OWNS(m) && !cx->isBarred && !P_isOut() && blank && start <= from && to - start <= span_of(m->units * 16ull, cell));
    for (; from < to; from += 8) *(u64*)AT(from) = blank;
}
static __attribute__((noinline)) void scan_woven(Cx* cx, Cx* of, u64* w); // or its table would be part of what is scanned
FN __attribute__((noinline)) void scan_stack(Cx* cx) {
    SAVE_REGISTERS();
    if (cx->isBarred < ALLOTS) HOME(cx)->scans++;
    for (u64* w = cx->asksAt ?: (ptr)*registers; (char*)w < cx->stackHigh; w++) TELL(policy_onStack, *w);
    scan_woven(cx, cx, cx->asksAt ?: (ptr)*registers);
    for (Cx* t = cx->isBarred >= ALLOTS ? cx : HOME(cx); THREADS && (cx->isBarred >= ALLOTS || cx->home->stops) && t; t = cx->isBarred >= ALLOTS ? 0 : t->mate) {
        for (u64* w = t->job; w < t->job + 8; w++) TELL(policy_onStack, *w);
        for (u64* w = t->waitedAt; t != cx && (char*)w < t->stackHigh; w++) TELL(policy_onStack, *w);
        if (t != cx) scan_woven(cx, t, t->waitedAt);
    }
}
// What functions that have returned have left there would keep their garbage alive.
FN __attribute__((noinline)) void clear_stack(void) {
    char below[2048] = { 0 };
    __asm__ volatile("" ::"r"(below) : "memory");
}
static void scan_own(Cx* cx, u64 parts) {
    if (cx == HOME(cx) && !cx->isBlank) mark_constants(cx, parts | cx->news), mark_globals(cx);
    if (cx->isBarred < ALLOTS) cx->news = 0;
    mark_own(cx);
    if (IS_HOST && IS_FIRST(cx)) for (u32 i = 0; g_guests[i]; i++) g_guests[i]->mark(cx);
    MARK(cx->exc);
    MARK(cx->fault);
    TELL(policy_markInside, cx->far);
    cx->aim = 0;
}
FN u64 scan_globals(Cx* cx, u64 parts) {
    u64 news = 0;
    if (cx->isBarred >= ALLOTS) return scan_own(cx, 0), 0;
    for (Cx* t = HOME(cx); t; t = t->mate) news |= t->news, scan_own(t, parts);
    for (struct Rest* r = cx->rest; r < cx->rest + cx->rests; r++) {
        struct Slot* s = slot_of(cx, r->dir);
        if (TASK_AT(r->from) != cx->task || !refers(r->dir / CLASSES)) continue;
        for (u64* w = (u64*)r->from; (char*)w < (s->end == r->end ? s->cur : r->end); w++) TELL(policy_markInside, *w);
    }
    return news;
}

// No two guests have a kind, a number or a byte in common.
static i32 admit(const struct Guest* g) {
#if defined HOST && defined CID_STAGED
    static const u32 all[] = { MORE_KINDS - ADDED_KINDS, GUEST_CLASSES, GUEST_STAGES, ROOM_FOR_GUESTS };
    u32 count = 0;
    for (; g_guests[count]; count++) if (g_guests[count] == g) return count;
    if (g->host != HOST || count == 255) return -1;
    for (u32 i = 0; i < 4; i++) if (g->from[i] != g_unclaimed[i] || g->count[i] > all[i] - g_unclaimed[i]) return -1;
    memcpy(kinds + KINDS + ADDED_KINDS + g_unclaimed[0], g->kinds, g->count[0] * sizeof *kinds);
    for (u32 i = 0; i < 4; i++) g_unclaimed[i] += g->count[i];
    g_guests[count] = g;
    return count;
#else
    return -1;
#endif
}

// For a stage that is too large for a form.
FN void trace_words(Cx* cx, ptr p, u64 size) {
    for (const u16* w = kinds[META_OF(p)->dir / CLASSES].words; *w; w++) MARK(((u64*)p)[*w]);
}
static u64 stages[256]; // each adds to the one before it
static u32 last, known;
static u64 g_texts[4096][2]; // where the code of each addition begins, and how far it goes
static const struct Addition* g_forAll[4096];
static u32 count_loads(void) { return __atomic_load_n(&loads, __ATOMIC_ACQUIRE); }
#ifdef HOST
static i32 note_load(const struct Addition* a, u64 base, bool isForAll) {
    lock();
    i32 n = loads < 4096 ? loads : -1;
    if (n >= 0) g_texts[n][0] = base, g_texts[n][1] = (u64)a - base, g_forAll[n] = isForAll ? a : 0, __atomic_store_n(&loads, n + 1, __ATOMIC_RELEASE);
    return unlock(), n;
}
static bool is_for(Cx* cx, const struct Addition* a) {
    bool is = HOME(cx) == cx && !cx->task && !a->count && !a->stages && !*a->guests;
    for (const struct Piece* const* p = a->pieces; *p; p++) {
        is &= !!((*p)->usableIn & cx->runs);
        for (u64 i = 0; is && i < (*p)->count; i++) is = !IS_ATOM((*p)->literals[i]);
    }
    return is;
}
#endif
// Its last text, or null
FN ptr take_up(Cx* cx, u32 i) {
    ptr text = 0;
#ifdef HOST
    const struct Addition* a = i < count_loads() ? g_forAll[i] : 0;
    if (!a || !is_for(cx, a)) return 0;
    a->install(cx);
    for (const struct Piece* const* p = a->pieces; *p; p++) if ((*p)->count) text = (*p)->literals[(*p)->count - 1];
#endif
    return text;
}
// The file is trusted like the program itself, once it says that it was made for this very program.
FN i32 load(Cx* cx, Sl path, bool isForAll) {
#ifdef HOST
    REQUIRE(path.len && !((char*)path.p)[path.len - 1]);
    ptr library = dlopen(path.p, RTLD_NOW);
    const struct Addition* a = library ? dlsym(library, "dough_addition") : 0;
    Dl_info in;
    if (!a || a->host != HOST || (a->cpu & ~cpu_has) || a->count > ADDED_KINDS || !dladdr(a, &in)) return -1;
    if (isForAll) return is_for(cx, a) ? note_load(a, (u64)in.dli_fbase, true) : -1;
    u32 i = 0;
    while (i <= last && stages[i] != a->stages) i++;
    if (i > last && (a->before != stages[last] || i == 256)) return -1;
    for (const struct Guest* const* g = a->guests; *g; g++) if (admit(*g) < 0) return -1;
    if (note_load(a, (u64)in.dli_fbase, false) < 0) return -1;
    for (; known < a->count; known++) kinds[KINDS + known] = a->kinds[known];
    if (i > last) stages[last = i] = a->stages, __atomic_store_n(&cx->inOrder, a->inOrder, __ATOMIC_RELEASE);
    g_addition = a;
    i32 count = 0;
    for (const struct Piece* const* p = a->pieces; *p; p++) count += (*p)->count;
    return count;
#else
    return -1;
#endif
}

FN i32 welcome(Sl path) { // Likewise.
#ifdef HOST
    REQUIRE(path.len && !((char*)path.p)[path.len - 1]);
    ptr library = dlopen(path.p, RTLD_NOW);
    const struct Guest* const* g = library ? dlsym(library, "dough_guest") : 0;
    return g ? admit(*g) : -1;
#else
    return -1;
#endif
}
FN void mark_for(Cx* cx, u64 at, bool inside) { inside ? policy_markInside(cx, at) : policy_mark(cx, at); }

// -- threads --

enum { PIECE = 1 << 16 };
// tools/fix-address.ts puts a host at the first and its addition at the second. If there is an image, the first stack follows, and the first context begins where that ends.
#define PLACE(n) ((BY_MACHINE(0x420ull, 0x620ull) + (n)) << 36)
#define FIRST_CX (PLACE(2) + (17 << 20))
int mallopt(int, int);
static bool is_to_come(u64 at) { return g_limit && (at - LOW < TABLES - LOW + (28ull << 30) || at - PLACE(4) < PLACE(256) - PLACE(4)); }
// It calls the closure in its first argument. compiler/landing.ts says what can be between here and a fault.
_Static_assert(__builtin_offsetof(Cx, far) == 40 && __builtin_offsetof(Cx, aim) == 48 && __builtin_offsetof(Cx, landing) == 56, "");
#if __has_attribute(swiftcall) && defined CASE
FN __attribute__((naked)) void land(void) {
    __asm__(BY_MACHINE("push %rbp; pushq 40(%r13); pushq 56(%r13); mov 48(%r13),%rax; mov %rax,40(%r13); mov %rsp,56(%r13); call *8(%rdi); popq 56(%r13); popq 40(%r13); pop %rbp; ret",
        "stp x29,x30,[sp,-32]!; ldp x9,x10,[x20,40]; ldr x11,[x20,56]; stp x9,x11,[sp,16]; mov x11,sp; str x10,[x20,40]; str x11,[x20,56]; ldr x9,[x0,8]; blr x9;"
        "ldp x9,x11,[sp,16]; str x9,[x20,40]; str x11,[x20,56]; ldp x29,x30,[sp],32; ret"));
}
#ifndef __aarch64__
FN __attribute__((naked)) void land_first(void) { __asm__("mov 48(%r13),%rax; mov %rax,40(%r13); lea 8(%rsp),%rax; mov %rax,56(%r13); jmp *8(%rdi)"); }
#endif
#endif
static i64 g_key; // of the pages with woven code, or 0
// A handler cannot even read them, nor can who jumps out of one.
static bool may_weave(bool writes) {
#ifndef __aarch64__
    u32 rights, none;
    __asm__ volatile(".byte 15,1,0xee" /* rdpkru */ : "=a"(rights), "=d"(none) : "c"(0));
    __asm__ volatile(".byte 15,1,0xef" /* wrpkru */ ::"a"(rights & ~(3u << g_key * 2) | (u32)!writes << (g_key * 2 + 1)), "c"(0), "d"(0) : "memory");
#endif
    return true;
}
#define REGISTERS(context) ((greg_t*)((ucontext_t*)(context))->uc_mcontext.BY_MACHINE(gregs, regs))
#ifndef CID_BADGED
#define CID_BADGED 0
#endif
// cmpl $number, (%register); jne
static bool skip_badge(i64* ip, greg_t* flags) {
    const u8* at = (ptr)*ip;
    while (*at == 0x2e) at++;
    at += *at >> 1 == 0x20;
    if ((*at | 2) != 0x83 || at[1] >> 3 != 7 || (at[1] & 6) == 4 || (*at & 2 ? at[2] : *(UNALIGNED(u16)*)(at + 2)) != CID_BADGED && (*at & 2 || *(UNALIGNED(u32)*)(at + 2) >> 15 != 1)) return false;
    at += *at & 2 ? 3 : 6;
    return (*at == 0x75 || at[0] == 0x0f && at[1] == 0x85) && (*flags &= ~64 /* not equal */, *ip = (i64)at);
}
// When a process ends, one processor takes its pages back. If many are small, all threads are stopped for good, and then some share the work.
static struct { u32 process, stopped, isHere; u64 next[3]; } g_end;
static void give_back(void) {
    for (u32 region = 3; region-- > 0;)
        for (u64 at, end = used_in(region); (at = __atomic_fetch_add(&g_end.next[region], LARGE, __ATOMIC_RELAXED)) < end;) SYS6(28, HEAP + at, LARGE, MADV_DONTNEED, 0, 0, 0);
}
static void stop_for_good(void) {
    SYS6(14, SIG_BLOCK, &(u64){ -1 }, 0, 8, 0, 0); // so it is counted once
    if (__atomic_fetch_add(&g_end.stopped, 1, __ATOMIC_SEQ_CST) < 3) {
        while (!__atomic_load_n(&g_end.isHere, __ATOMIC_ACQUIRE)) SYS6(202, &g_end.isHere, 128 /* FUTEX_WAIT_PRIVATE */, 0, 0, 0, 0);
        give_back();
    }
    for (;;) SYS6(202, &g_end.process, 128, g_end.process, 0, 0, 0);
}
static void on_fault(int sig, siginfo_t* info, void* context) {
    if (FOUND(g_end.process) && g_end.process == SYS6(39 /* getpid */, 0, 0, 0, 0, 0, 0)) stop_for_good();
    if (g_key) may_weave(false);
    u64 at = (u64)info->si_addr, sp = REGISTERS(context)[REG_RSP];
    bool missing = sig == SIGSEGV && info->si_code > 0 /* not sent */ && info->si_code != SI_KERNEL;
    i64* ip = (i64*)&REGISTERS(context)[REG_RIP];
    if (missing && at - (u64)HEAP < HEAP_SIZE && *ip != at && *(UNALIGNED(u32)*)*ip == TOUCH) return (void)(*ip += 4);
    i64 said = missing && is_to_come(at) ? SYS(9 /* mmap */, at & -PIECE, PIECE, 3, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE | MAP_FIXED_NOREPLACE, -1, 0) : 0;
    if (said > 0 || said == -17 /* EEXIST: another thread has been first */) return;
    if (said) fatal("out of memory");
    greg_t* r = REGISTERS(context);
    if (missing && IS_WOVEN(r[REG_RIP]) && !IS_WOVEN(at) && BY_MACHINE(*(u8*)r[REG_RIP] == 0x3e /* ds */, GOES_FAR(*(u32*)r[REG_RIP]))) return (void)(r[REG_RAX] = 0, r[REG_RIP] = (u64)*((Cx*)r[REG_R13])->gates);
    if (BY_MACHINE(CID_BADGED && sig == SIGSEGV && info->si_code > 0 && IS_WOVEN(*ip) && skip_badge(ip, &r[REG_EFL]), 0)) return;
    u32 i = 0, all = count_loads();
    while (i < all && r[REG_RIP] - g_texts[i][0] >= g_texts[i][1]) i++;
    Cx* cx = missing && i < all ? *(Cx**)((ucontext_t*)context)->uc_stack.ss_sp : 0;
    if (cx && cx->landing && cx->far && at - (u64)cx->far < REACH)
        return (void)(cx->exc = cx->fault, r[REG_RAX] = 0, r[REG_RSP] = (u64)cx->landing, r[REG_R13] = (u64)cx, r[REG_RIP] = BY_MACHINE((u64)cx->landing[-1], (u64)land + 36 /* behind the call */));
    const char* what = missing && at + 128 < LOW ? "null" : missing && (at - (u64)HEAP < HEAP_SIZE || IS_WOVEN(at)) ? "given back" : missing && at - sp + GUARD < 2 * GUARD ? "stack overflow"
        : info->si_code == SEGV_ACCERR && at - IF_CLANG(getauxval(AT_PHDR), (u64)literals[0]) < (u64)literals - IF_CLANG(getauxval(AT_PHDR), (u64)literals[0]) ? "read-only" : info->si_code <= 0 ? "ended from outside" : "WILD";
    if (BESIDE && (*what == 'n' || *what == 's')) survive();
    if (*what == 'n' || *what == 's') NOTE_TRAP("%s\n", what);
    dprintf(2, "trap: %s, signal %d at %p\n", what, sig, info->si_addr);
    abort();
}
#define CAN_WIPE() (!SYS(28, HEAP, 0, 18)) // since Linux 4.14
static void wipe_in_copies(ptr from, ptr to) { i64 said = SYS(28, from, (char*)to - (char*)from, 18 /* MADV_WIPEONFORK */); INSIST(!said || *g_kept || g_limit && said == -12 /* there are gaps */ || !CAN_WIPE()); }
static bool g_isCopy;
#define ADOPT_WITH(cx, room) (g_self = cx, sigaltstack(&(stack_t){ .ss_sp = memcpy(room, &cx, 8), .ss_size = 65536 }, 0))
#define ADOPT(cx) ADOPT_WITH(cx, reserve(65536))
// The process ends with `code`. Another one goes on in its memory and on this stack, when nobody else is at work there.
static i32 outlive(i32 code) {
    i64 pid = SYS(39 /* getpid */, 0), said = g_limit || g_borrowed ? -1 : SYS(434 /* pidfd_open */, pid);
    u64 all = -1, before;
    if (said < 0) return -1;
    SYS(3, said), SYS(14 /* rt_sigprocmask */, 2, &all, &before, 8), said = 56 /* clone */;
#ifdef __aarch64__
    __asm__ volatile("mov x0,%1; mov x1,0; mov x8,220; svc 0; cmp x0,0; b.le 1f; mov w0,%w2; mov x8,94; svc 0; 1: mov %0,x0" : "=r"(said) : "i"(0x100 | SIGCHLD), "r"(code) : "x0", "x1", "x8", "cc", "memory");
#else
    __asm__ volatile("syscall; test %%eax,%%eax; jle 1f; mov %%edx,%%edi; mov $231,%%eax; syscall; 1:" : "+a"(said) : "D"(0x100 /* CLONE_VM */ | SIGCHLD), "S"(0), "d"(code) : "rcx", "r11", "memory");
#endif
    if (said) return SYS(14, 2, &before, 0, 8), -1;
    i32 end[2] = { SYS(434, pid), 1 /* POLLIN */ };
    if ((end[0] < 0 ? end[0] != -3 /* ESRCH */ : SYS(7 /* poll */, end, 1, 5000) != 1) || g_borrowed) SYS(231, 0);
    before |= 1; // SIGHUP comes if a session has lost its leader.
    return SYS(3, end[0]), SYS(14, 2, &before, 0, 8);
}
// The tables for which the policy has asked wait in the image, mapped in one piece, until it asks again.
static struct { struct Part { u64 at, size, from, how; } *first, *end; u64 at, count, asked[32][2]; } g_late;
// In the copy all cards are clean, and the policy starts from nothing.
FN i32 fork_process(Cx* cx, bool isSilent, i32 code) {
    char* tables = (char*)cx->held + (1 << 26);
    if (P_isTogether() || !CAN_WIPE()) return -1;
    wipe_in_copies((ptr)LOW, TASKS), wipe_in_copies(POOL, BOXES), wipe_in_copies(DIRS(cx), cx->held), wipe_in_copies(tables, (char*)cx + OWN_TABLES);
#if defined __AT_ONCE__ || defined __clang__
    i32 process = code >= 0 ? outlive(code) : g_named && !isSilent ? fork() : SYS(56 /* clone */, isSilent ? 0 : SIGCHLD);
#else // Bun compiles while the program runs, and has locks to look after.
    i32 process = isSilent || code >= 0 ? -1 : fork();
#endif
    if (process > 0 && isSilent && g_passed) __atomic_fetch_add(&g_used[2], -used_in(2) & (LARGE - 1), __ATOMIC_RELAXED);
    if (process) return process;
    if (isSilent || code >= 0 || g_watches) g_named = 0;
    cx->timer = g_borrowed = g_program = g_isOpening = 0, g_isSent && memset(g_seats, 0, sizeof g_seats);
    if (code >= 0 || g_agrees) anew(POOL, BOXES);
    if (code >= 0) ADOPT(cx);
    if (*g_kept || code >= 0 || g_agrees) anew((ptr)LOW, TASKS), anew(DIRS(cx), cx->held), anew(tables, (char*)cx + OWN_TABLES);
    if (g_used[2] > DENSE + COPIES / 4 && g_used[0] < COPIES / 2) g_used[0] = (g_used[0] + LARGE - 1) & -LARGE, madvise(HEAP + g_used[0], COPIES - g_used[0], LARGE_PAGES);
    u64 small = (g_used[0] + PAGE - 1) & -PAGE; // Fresh pages are quicker to get than copies of those that have been brought in ahead.
    if (g_passed && small < *ends - LARGE) madvise(HEAP + small, LARGE / 2, MADV_DONTNEED);
    if (g_passed) g_used[2] = (g_used[2] + LARGE - 1) & -LARGE, madvise(HEAP + g_used[2], 3 * LARGE, MADV_DONTNEED), g_price.seenTo = g_used[2], g_passed = 0;
    clear(cx->slots, cx->gates), madvise(cx, (char*)&cx->slots[KINDS] - (char*)cx, 23 /* MADV_POPULATE_WRITE */);
    BEGIN_TABLES(cx), g_late.end = 0;
    cx->isCopy = g_isCopy = true, memset(cx->lanes, 0, sizeof cx->lanes), cx->own.end = 0;
    cx->mate = cx->keeper = cx->hired = cx->aide = 0, cx->isAloof = cx->isByItself = 0, cx->threads = cx->gate = cx->stops = cx->standing = cx->aimedCount = cx->sparedCount = 0;
    start_policy(cx);
    return 0;
}
#define STACK (g_limit - 1 < 16ull << 30 ? g_limit / 32 & -LARGE : 512 << 20)
#define SIGEND 55 // Emulators keep the last few to themselves.
static ptr reserve_at(u64 at, u64 n) {
    ptr p = g_isPlaced && at ? map(at, n, PROT_READ | PROT_WRITE) : MAP_FAILED;
    return p == MAP_FAILED ? reserve(n) : p;
}
static u32 g_contexts;
static Cx* g_first;
static Cx* new_context_at(u32 task, char* at) {
    u64 number = __atomic_add_fetch(&g_contexts, 1, __ATOMIC_RELAXED);
    if (g_limit && (number > 250 || map(PLACE(5 + number), (sizeof(Cx) + PIECE - 1) & -PIECE, 3) == MAP_FAILED)) fatal("out of memory");
    Cx* cx = g_limit ? (ptr)PLACE(5 + number) : at ?: reserve_at(number == 1 ? FIRST_CX : number == 2 && g_image ? PLACE(3) : 0, OWN_TABLES);
    cx->inOrder = in_order;
    if (number == 1) g_first = cx;
    cx->self = cx->traces = number << 48, cx->unmarked = cx;
    INSIST(cx->self < EVERYBODY && HAS_CARD(cx));
    cx->task = task, cx->home = cx->policy = cx;
    cx->isCopy = g_isCopy;
    cx->tables = (char*)cx;
    table(cx, (char*)DIRS(cx) - (char*)cx);
    table(cx, 65536 * (sizeof(struct Dir) + CLASSES * sizeof(struct Slot)));
    if (task) cx->rest = table(cx, RESTS * sizeof(struct Rest));
    if (THREADS) cx->aimed = table(cx, LISTED * 4), cx->spared = table(cx, LISTED * 4);
    cx->held = table(cx, 1 << 26);
    BEGIN_TABLES(cx);
    return cx;
}
#define new_context(task) new_context_at(task, 0)
static u64 stack_in(char* room) {
    u64 stack = ((u64)room + 2 * GUARD) & -BLOCK;
    INSIST(HAS_CARD(stack - GUARD) && !mprotect((ptr)(stack - GUARD), GUARD, PROT_NONE));
    return stack;
}
static u64 new_stack(Cx* cx, u64 size) { return stack_in(reserve_at(IS_FIRST(cx) ? FIRST_CX - size - 2 * GUARD : 0, size + 2 * GUARD)); }
// Who maps something holds up all others, so this is done before there are any.
#define TASK_STACK (STACK / 8 > 16 << 20 ? STACK / 8 : 16 << 20)
#define SIDE_STACK (g_limit ? TASK_STACK : STACK)
static struct { char* contexts; u64 stacks[32]; i32 left, stacksLeft; } g_lot;
static void fill_lot(u64 count) {
    u64 each = SIDE_STACK + 2 * GUARD, size = count * (2 * OWN_TABLES + each);
    char *all = map(0, size, PROT_NONE), *stacks = all + 2 * count * OWN_TABLES;
    if (all == MAP_FAILED || !HAS_CARD(all) || mprotect(all, size, 3)) return (void)munmap(all, size);
    wipe_in_copies(in_small_pages(all, stacks - all), stacks), madvise(stacks, count * each, MADV_NOHUGEPAGE);
    for (u64 i = 0; i < count; i++) g_lot.stacks[i] = stack_in(stacks + i * each);
    g_lot.contexts = all, g_lot.stacksLeft = count, __atomic_store_n(&g_lot.left, 2 * count, __ATOMIC_RELEASE);
}
static Cx* new_wiped_context(void) {
    i32 lot = __atomic_sub_fetch(&g_lot.left, 1, __ATOMIC_ACQUIRE);
    Cx* cx = new_context_at(0, lot < 0 ? 0 : g_lot.contexts + lot * OWN_TABLES);
    if (lot < 0) wipe_in_copies(cx, (char*)cx + OWN_TABLES);
    return cx;
}
// 0 if the system has none to spare. The stack is there for the next try.
static pthread_t new_thread(void* (*start)(void*), Cx* cx, u64 size) {
    if (g_limit && munmap(map(0, 2 * size, PROT_NONE), 2 * size)) return 0; // It fails if `map` has.
    u64 stack = (u64)(cx->stackLow = cx->stackLow ?: (char*)new_stack(cx, cx->stackSize = size));
    pthread_attr_t attributes;
    pthread_attr_init(&attributes);
    pthread_attr_setstack(&attributes, (ptr)stack, size - BLOCK);
    if (!IS_FIRST(cx)) elsewhere(&attributes);
    pthread_t thread;
    u64 mask;
    before_threads(), SYS(14, SIG_SETMASK, &(u64){ ~FAULTS }, &mask, 8);
    if (pthread_create(&thread, &attributes, start, cx)) thread = 0;
    else __atomic_add_fetch(&g_made, 1, __ATOMIC_RELAXED);
    SYS(14, SIG_SETMASK, &mask, 0, 8);
    pthread_attr_destroy(&attributes);
    return thread;
}
#define SETTLE(cx) (ANYWHERE(), ADOPT_WITH(cx, cx->stackLow - GUARD - 65536), cx->stackHigh = __builtin_frame_address(0), cx->stackAsked = cx->stackLow = cx->stackHigh - (8 << 20))
static void await(u32* word, u32 value) {
    for (u32 i = 0; __atomic_load_n(word, __ATOMIC_ACQUIRE) == value; i++) if (i < 2000) __asm__ volatile(PAUSE); else g_self ? stand_up(&g_self->seat) : (void)0, SYS(202, word, 128 /* FUTEX_WAIT_PRIVATE */, value);
}
static void wake(u32* word) { SYS(202, word, 129 /* FUTEX_WAKE_PRIVATE */, 255); }

// The threads that run tasks, or help with marking if there is no `work`. They have one parent at a time, which waits for them unless they are `alone`.
// `inside` counts them, below the bit that lets no more in.
#define CLOSED 256
static struct { Cx *all[255], *parent; u32 count, wanted, process, isBusy, alone, round, inside, allowed, most, news, asleep, idle, woken; void (*work)(Cx*, ptr); ptr args; struct Globals shown, *from; } g_crew;
#define FORGET_KEPT() memset(&G.kept, 0, (char*)&G.scratch - (char*)&G.kept)
static bool gets_in(void) {
    u32 inside = __atomic_load_n(&g_crew.inside, __ATOMIC_ACQUIRE);
    while (inside < FOUND(g_crew.most) && !__atomic_compare_exchange_n(&g_crew.inside, &inside, inside + 1, 0, __ATOMIC_ACQUIRE, __ATOMIC_ACQUIRE));
    return inside < FOUND(g_crew.most);
}
static void get_out(bool closes) {
    if (closes) __atomic_fetch_or(&g_crew.inside, CLOSED, __ATOMIC_RELAXED);
    lock();
    bool alone = g_crew.alone, isLast = __atomic_sub_fetch(&g_crew.inside, 1, __ATOMIC_RELEASE) == CLOSED;
    if (isLast && alone) g_crew.alone = 0, g_crew.parent = 0, __atomic_store_n(&g_crew.isBusy, 0, __ATOMIC_RELEASE);
    unlock();
    if (isLast) wake(&g_crew.inside);
}
static Cx* new_aide(void) {
    Cx* aide = new_wiped_context();
    start_marker(aide);
    return aide;
}
static void assist(Cx* aide) {
    COPY(aide->g, g_crew.shown, ofPolicy, ofProgram);
    aide->traces = g_crew.parent->self;
    policy_assist(aide);
}
static void* serve(void* context) {
    Cx *cx = context, *aide = new_aide();
    SETTLE(cx);
    cx->holds = 1, __atomic_store_n(&cx->thread, SYS(186 /* gettid */, 0), __ATOMIC_RELEASE);
    SYS(14, SIG_SETMASK, &(u64){ ~(FAULTS | 1ull << (SIGEND - 1)) }, 0, 8);
    wipe_in_copies(cx, (char*)cx + OWN_TABLES);
    for (u32 round = 0, isReady = 0;;) {
        await(&g_crew.round, round);
        round = __atomic_load_n(&g_crew.round, __ATOMIC_ACQUIRE);
        sit_down(&cx->seat);
        if (!gets_in()) continue;
        if (g_crew.work) {
            if (!isReady) {
                memset(&TASK_AT(cx->stackHigh - cx->stackSize) + 1024, cx->task, cx->stackSize / 1024 - 1023);
                memset(&TASK_AT(&G.ofThread), cx->task, &TASK_AT(G.after) - &TASK_AT(&G.ofThread) + 1);
                isReady = 1, start_policy(cx);
            }
            policy_enlisted(cx, g_crew.allowed);
            COPY(G, (*g_crew.from), ofProgram, end);
            memcpy(&G.ofThread, &G.atFirst, (char*)&G.kept - (char*)&G.ofThread);
            FORGET_KEPT();
            cx->inOrder = g_crew.parent->inOrder, cx->worksFor = g_crew.parent->self >> 48, cx->current = -1;
            g_crew.work(cx, g_crew.args);
            policy_retire(cx);
        } else assist(aide);
        get_out(true);
    }
}
FN u32 crew_size(void) {
    if (g_image) return 1;
    if (__atomic_load_n(&g_crew.process, __ATOMIC_ACQUIRE) == SYS(39, 0)) return g_crew.wanted;
    u64 cores[16] = { 0 };
    u32 wanted = 0;
    SYS(204 /* sched_getaffinity */, 0, sizeof cores, cores);
    for (int i = 0; i < 16; i++) wanted += __builtin_popcountll(cores[i]);
    if (g_limit && wanted > g_limit >> 28) wanted = g_limit >> 28 ?: 1; // Each maps about 48 MB.
    if (getenv("DOUGH_THREADS")) wanted = atoi(getenv("DOUGH_THREADS"));
    lock();
    if (g_crew.process != SYS(39, 0)) g_crew.count = g_crew.isBusy = g_crew.alone = 0, g_crew.parent = 0, g_crew.wanted = wanted;
    __atomic_store_n(&g_crew.process, SYS(39, 0), __ATOMIC_RELEASE);
    unlock();
    return wanted;
}
// For a thread, its aide, the aides that others have yet to make and the tables that have yet to be mapped
static bool has_space(void) {
    u64 size = (FOUND(g_contexts) + 2) * sizeof(Cx) + (128 << 20);
    return !g_limit || FOUND(g_contexts) <= 240 && !munmap(map(0, size, PROT_NONE), size);
}
static bool hire(void) {
    if (has_space() && new_thread(serve, g_crew.all[g_crew.count] = new_context(g_crew.count + 1), TASK_STACK)) return ++g_crew.count;
    return g_crew.wanted = g_crew.count ?: 1, false;
}
static bool call_crew(Cx* cx, u32 most, void (*work)(Cx*, ptr), ptr args, bool alone) {
    HOLD(cx);
    u32 wanted = crew_size();
    if (cx->task || work && P_isThread() || __atomic_exchange_n(&g_crew.isBusy, 1, __ATOMIC_ACQUIRE)) return LET(cx), false;
    u32 count = wanted - (!work || alone && !cx->sleepsMuch) < most ? wanted - (!work || alone && !cx->sleepsMuch) : most;
    u32 here = THREADS && !work ? FOUND(cx->home->standing) : 0;
    if (here > count) count = here < 31 ? here : 31;
    for (u32 now = work && alone ? 1 : count - (here < count ? here : count); wanted > 1 && g_crew.count < now;) if (!hire()) now = count = g_crew.count;
    if (wanted < 2 || !count) return __atomic_store_n(&g_crew.isBusy, 0, __ATOMIC_RELEASE), LET(cx), false;
    if (work) KEEPING(g_crew.allowed = policy_forking(cx) / (count > g_crew.count ? count : g_crew.count); cx->lends = true);
    else COPY(g_crew.shown, H, ofPolicy, ofProgram);
    if (work && alone) COPY(g_crew.shown, G, ofProgram, end);
    for (u32 i = 0; i < g_crew.count; i++) g_crew.all[i]->isOverdrawn = 0, __atomic_store_n(&g_crew.all[i]->mustEnd, 0, __ATOMIC_RELAXED);
    g_crew.from = alone ? &g_crew.shown : &G, g_crew.news = g_crew.woken = 0;
    __atomic_store_n(&g_crew.most, !work || alone ? count : CLOSED, __ATOMIC_RELAXED);
    for (u32 i = 0; work && i < g_crew.count; i++) {
        for (Cx* to = g_crew.all[i]; to->rests && to->rested != cx->self + cx->scans;) to->rests--, AIM(slot_of(to, to->rest[to->rests].dir), 0, 0, 0);
    }
    g_crew.parent = cx, g_crew.work = work, g_crew.args = args, g_crew.alone = alone && !work;
    __atomic_store_n(&g_crew.inside, 0, __ATOMIC_RELEASE);
    __atomic_add_fetch(&g_crew.round, 1, __ATOMIC_RELEASE);
    if ((!work || !alone) && here < count) SYS(202, &g_crew.round, 129 /* FUTEX_WAKE_PRIVATE */, here ? count - here : 255);
    return true;
}
static void await_crew(void) { for (u32 inside; (inside = __atomic_load_n(&g_crew.inside, __ATOMIC_ACQUIRE)) != CLOSED;) await(&g_crew.inside, inside); }
FN bool summon(Cx* cx, u32 most, bool goesOn) {
    INSIST(!cx->isBarred);
    bool comes = call_crew(cx, most, 0, 0, goesOn);
    if (comes) LET(cx);
    return comes;
}
FN void dismiss(Cx* cx) {
    HOLD(cx);
    lock();
    bool isMine = g_crew.parent == cx && !g_crew.work;
    if (isMine) g_crew.alone = 0;
    unlock();
    if (isMine) {
        __atomic_fetch_or(&g_crew.inside, CLOSED, __ATOMIC_RELAXED);
        await_crew();
        g_crew.parent = 0;
        __atomic_store_n(&g_crew.isBusy, 0, __ATOMIC_RELEASE);
    }
    LET(cx);
}
FN __attribute__((noinline)) void attempt(Cx* cx, void (*work)(Cx*, ptr), ptr args) {
    INSIST(cx->task && !cx->isTried);
    cx->isTried = 1;
    if (!sigsetjmp(cx->leave, 0)) LET(cx), work(cx, args), HOLD(cx);
    else if (BESIDE) cx->holds = 1, cx->exc = 0, cx->isCalling = 0, FORGET_KEPT(), SYS(14, SIG_SETMASK, &(u64){ ~(FAULTS | 1ull << (SIGEND - 1)) }, 0, 8);
    else cx->holds = 1, FORGET_KEPT();
    while (cx->depth) ((struct Clo*)cx->running[--cx->depth])->origin = 0;
    cx->isTried = 0;
}
// From the next whole KB to the last one. How many units that leaves unused.
static u32 leave_rest(Cx* cx, u32 head) {
    u32 dir = META[head].dir;
    struct Slot* s = slot_of(cx, dir);
    u64 size = size_of(dir), start = START_OF(head), next = ((u64)s->cur + 1023) & -1024, end = s->end - HEAP;
    if (size > BLOCK) return AIM(s, 0, 0, 0), 0;
    if (!s->end || span_around(end - 1) != start) return 0;
    char* from = HEAP + start + (next - (u64)HEAP - start + size - 1) / size * size;
    char* to = end + size > start + span_of(size, start) ? s->end : from + (((u64)s->end & -1024) - (u64)from) / size * size;
    if (from + 1024 > s->end || from >= to || cx->rests == RESTS || kinds[dir / CLASSES].blank) return AIM(s, 0, 0, 0), 0;
    cx->rest[cx->rests++] = (struct Rest){ dir, from, to };
    META[head].isLent = 1, LINKS[head] = cx->task;
    AIM(s, to, to, from);
    return (to - from) / 16;
}
static bool is_lent(Cx* cx, struct Meta* head) {
    Cx* to = BESIDE && FOUND(HOME(cx)->hasCrew) && head->isLent ? g_crew.all[LINKS[head - META] - 1] : 0;
    for (u32 i = 0; to && i < to->rests; i++) if (span_around(to->rest[i].from - HEAP) == START_OF((u64)(head - META))) return true;
    return false;
}
// The policy of an isolate that has been ended does not have to know.
static void join(Cx* cx, bool tells) {
    u32 used = 0;
    TAKE_TURN();
    for (u32 i = 0; i < g_crew.count; i++) {
        Cx* from = g_crew.all[i];
        u32 before = from->rests;
        from->rests = 0, from->rested = cx->self + cx->scans;
        for (struct Rest* r = from->rest; r < from->rest + before; r++) {
            struct Rest was = *r;
            u32 head = BLOCK_OF(span_around(was.from - HEAP));
            if (slot_of(from, was.dir)->stop == was.from) from->rest[from->rests++] = was;
            if (TASK_AT(was.from) != from->task || !META[head].isLent) continue;
            memset(&TASK_AT(was.from), 0, &TASK_AT(was.end + 1023) - &TASK_AT(was.from));
            used += (was.end - was.from) / 16 - leave_rest(from, head);
        }
        for (from->lentSize = 0; from->borrowed; from->borrowed = LINKS[from->borrowed]) let_write(0, from->borrowed);
        for (u32 head = from->taken; head; head = from->taken) {
            u32 dir = META[head].dir;
            from->taken = LINKS[head];
            forget_spares(from, dir);
            give(cx, head);
            if (tells) slot_of(cx, dir)->note = policy_adopt(cx, head, traits_of(dir / CLASSES), slot_of(cx, dir)->note, leave_rest(from, head));
            else AIM(slot_of(from, dir), 0, 0, 0);
        }
    }
    g_crew.parent = 0, cx->lends = false;
    __atomic_store_n(&g_crew.isBusy, 0, __ATOMIC_RELEASE);
    LET(cx);
    if (tells) policy_joined(cx, used);
    END_TURN();
}
FN void fork_join(Cx* cx, void (*work)(Cx*, ptr), ptr args) {
    if (!call_crew(cx, BESIDE ? SHOWN - 2 : 254, work, args, false)) return work(cx, args);
    await_crew();
    join(cx, true);
}

// Threads that share a heap. They are only stopped where the compiler expects the collector: when they ask for cells, call the system or spin.
// A function that calls nothing has its frame below the pointer to the stack.
#define STEP_ASIDE() SAVE_REGISTERS(); __atomic_store_n(&cx->waitsAt, (u64*)*registers - 16, __ATOMIC_RELEASE)
static void stand_still(Cx* cx) {
    Cx* home = cx->home;
    if (!FOUND(home->stops)) return;
    __atomic_add_fetch(&home->standing, !g_limit, __ATOMIC_RELAXED);
    for (u32 i = 0, round = FOUND(g_crew.round) - 1; i < 100000 && !g_limit && FOUND(home->stops); i++) {
        P_pause();
        if (round == FOUND(g_crew.round) || HOME(FOUND(g_crew.parent) ?: cx) != home) continue;
        round = FOUND(g_crew.round), i = 0, cx->aide = cx->aide ?: new_aide();
        if (!gets_in()) continue;
        bool marks = !g_crew.work;
        if (marks) assist(cx->aide);
        get_out(marks);
    }
    __atomic_sub_fetch(&home->standing, !g_limit, __ATOMIC_RELAXED);
    await(&home->stops, 1);
}
static void come_back(Cx* cx) {
    for (u64* at; at = __atomic_exchange_n(&cx->waitsAt, 0, __ATOMIC_SEQ_CST), __atomic_load_n(&cx->home->stops, __ATOMIC_SEQ_CST); stand_still(cx)) {
        __atomic_store_n(&cx->waitsAt, at, __ATOMIC_RELEASE);
    }
    sit_down(&cx->seat);
}
enum { SEND = 507, RECEIVE, TIMES_OF, ANY_CALL, NAMED = 570 };
static char g_returns[NAMED];
int* __errno_location(void);
#if WATCHES
// Ordinary TypeScript that traps begins again in the engine, if it has done nothing but to look, to read its input and to print. What has been printed is expected again, and not printed twice.
enum { IN = 1, OUT, ERR, OWN, BELL, SIGNALS, FDS = 1024, KEPT = 1 << 24, WORDS = 4096 };
struct Run { char* p; u64 len; };
static struct { char* kept; u64 has[4], paid[4]; i64 from; bool isAgain, isArmed, goes, isBusy[4]; u8 is[FDS]; } g_seen = { .from = -2, .is = { IN, OUT, ERR } };
#define KEPT_OF(kind) (g_seen.kept + ((kind) - 1ull) * KEPT)
#define OWES() (g_seen.isAgain && (g_seen.paid[OUT] < g_seen.has[OUT] || g_seen.paid[ERR] < g_seen.has[ERR]))
#define AT_ONCE_SET(x, to) __atomic_exchange_n(&(x), to, __ATOMIC_SEQ_CST)
#define AT_ONCE_GET(x) __atomic_load_n(&(x), __ATOMIC_SEQ_CST)
static u32 type_of(i64 fd) {
    struct { u32 mask, size; u64 attributes; u32 links, user, group; u16 mode; char rest[226]; } about;
    return SYS6(332 /* statx */, fd, "", 0x1000 /* AT_EMPTY_PATH */, 1, &about, 0) ? ~0 : about.mode >> 12;
}
static bool put(i64 fd, const char* p, u64 len) {
    for (i64 n; len; p += n, len -= n) if ((n = SYS6(1 /* write */, fd, p, len, 0, 0, 0)) <= 0) return false;
    return true;
}
// Before the program has begun. Whether this is the second time.
FN bool watch(bool isOn) {
    static Named* none[NAMED];
    ptr kept = !isOn || g_watches || g_named || g_image ? MAP_FAILED : mmap(0, 3ull * KEPT, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    if (kept != MAP_FAILED) g_seen.kept = kept, g_watches = true, g_named = none;
    if (isOn ? !g_seen.isArmed : !g_seen.isAgain) g_seen.isArmed = true, g_hasActed = !isOn;
    return g_seen.isAgain;
}
static void expect_again(i64 fd) {
    watch(true);
    INSIST(g_watches && SYS6(17 /* pread */, fd, g_seen.has, 32, 0, 0, 0) == 32);
    for (u64 k = IN, at = 32; k <= ERR; at += g_seen.has[k++]) INSIST(g_seen.has[k] <= KEPT && SYS6(17, fd, KEPT_OF(k), g_seen.has[k], at, 0, 0) == g_seen.has[k]);
    close(fd), g_seen.isAgain = true, g_seen.isArmed = false;
}
// It ends as it would have the first time.
static __attribute__((noreturn)) void astray(void) { put(2, KEPT_OF(IN), g_seen.has[IN]), _exit(*g_seen.has); }
static bool only_looks(const i64* r, u32 kind) {
    switch (r[0]) {
    case 3 /* close */: return (u32)r[1] > 2 && (kind || SYS6(72 /* fcntl */, r[1], 1 /* F_GETFD */, 0, 0, 0, 0));
    case 8 /* lseek */: return kind == OWN || !r[2] && r[3] == 1;
    case 9 /* mmap */: return !(r[4] & MAP_SHARED);
    case 16 /* ioctl */: return (u32)r[2] == 0x5401 /* TCGETS */ || (u32)r[2] == 0x5413 /* TIOCGWINSZ */ || (u32)r[2] == 0x541b /* FIONREAD */;
    case 72 /* fcntl */: return (u32)r[2] == 2 /* F_SETFD */ ? kind && (u32)r[1] > 2 : (u32)r[2] <= 4 /* F_SETFL */ || (u32)r[2] == 1030 /* F_DUPFD_CLOEXEC */;
    case 157 /* prctl */: return (u32)r[1] == 21 /* PR_GET_SECCOMP */;
    case 257 /* openat */: return !(r[3] & 01103 /* O_TRUNC, O_CREAT, O_RDWR, O_WRONLY */);
    case 302 /* prlimit */: return !r[3];
    case 0: case 1: case 19: case 20: case 44: case 45: case 327: case 328: return kind == OWN || kind == BELL && r[0] < 2 && r[3] == 8 || kind == SIGNALS || (i32)r[1] < 0;
    case 4: case 5: case 6: case 7: case 10: case 11: case 14: case 17: case 21: case 24: case 27: case 28: case 35: case 39: case 53: case 63: case 79: case 89: case 98: case 99: case 102: case 104: case 107:
    case 108: case 110: case 115: case 137: case 138: case 140: case 186: case 202: case 203: case 204: case 217: case 221: case 228: case 230: case 231: case 232: case 233: case 262: case 267: case 269:
    case 283: case 286: case 289: case 290: case 291: case 293: case 309: case 318: case 319: case 332: case 441: return true;
    }
    return false;
}
static i64 watched(const i64* r) {
    u64 n = r[0], fd = (u32)r[1];
    bool isAside = g_self && g_self->isExcused, isExcused = isAside || !g_seen.isArmed, owes = OWES();
    if (g_self && g_self->isBorrowed) {
        if (!isExcused && (AT_ONCE_SET(g_hasActed, true), owes || AT_ONCE_GET(g_seen.goes))) _exit(127);
        return system_call(n, r[1], r[2], r[3], r[4], r[5], r[6]);
    }
    if (n < 2 && fd < FDS && !g_seen.is[fd] && r[3] == 8 && !type_of(fd) && SYS6(72 /* fcntl */, fd, 1 /* F_GETFD */, 0, 0, 0, 0) == 1) g_seen.is[fd] = BELL;
    u32 kind = fd < FDS ? g_seen.is[fd] : 0;
    bool hasPieces = n == 19 || n == 20 || (n == 327 || n == 328) && r[4] == -1;
    bool moves = !isAside && (kind == IN ? n == 0 || n == 45 && !(r[4] & 2 /* MSG_PEEK */) || hasPieces && n & 1 : kind - OUT < 2 && (n == 1 || n == 44 || hasPieces && !(n & 1)));
    const struct Run one = { (char*)r[2], r[3] }, *piece = hasPieces ? (ptr)r[2] : &one, *end = piece + (hasPieces ? r[3] : 1);
    bool holds = moves && !AT_ONCE_SET(g_seen.isBusy[kind], true), looks = holds || !moves && (isExcused || only_looks(r, kind));
    if (holds && kind == IN && g_seen.from == -2 && (g_seen.from = SYS6(8 /* lseek */, 0, 0, 1, 0, 0, 0)) < 0) g_seen.from = -1, looks = g_seen.isAgain || type_of(0) == 1 /* S_IFIFO */ || type_of(0) == 12 /* S_IFSOCK */;
    if (!looks) AT_ONCE_SET(g_hasActed, true);
    while ((moves || !looks) && AT_ONCE_GET(g_seen.goes)) SYS6(24 /* sched_yield */, 0, 0, 0, 0, 0, 0);
    if ((AT_ONCE_GET(g_hasActed) && g_seen.isArmed || n == 231 /* exit_group */) && OWES()) astray();
    i64 said = 0;
    for (; owes && moves && kind != IN && piece < end && g_seen.paid[kind] < g_seen.has[kind]; piece++) {
        u64 left = g_seen.has[kind] - g_seen.paid[kind], len = piece->len < left ? piece->len : left;
        if (memcmp(KEPT_OF(kind) + g_seen.paid[kind], piece->p, len)) astray();
        g_seen.paid[kind] += len, said += len;
        i64 more = len < piece->len ? system_call(1 /* write */, fd, (i64)piece->p + len, piece->len - len, 0, 0, 0) : 0;
        if (more > 0) said += more;
    }
    if (!said) said = system_call(n, r[1], r[2], r[3], r[4], r[5], r[6]);
    for (u64 left = said > 0 && holds && !g_seen.isAgain && (kind != IN || g_seen.from < 0) ? said : 0, len; left && piece < end && !g_hasActed; left -= len, piece++) {
        len = piece->len < left ? piece->len : left;
        if (g_seen.has[kind] + len > KEPT) AT_ONCE_SET(g_hasActed, true);
        else memcpy(KEPT_OF(kind) + g_seen.has[kind], piece->p, len), g_seen.has[kind] += len;
    }
    if (holds) AT_ONCE_SET(g_seen.isBusy[kind], false);
    bool copies = n == 72 && ((u32)r[2] == 0 || (u32)r[2] == 1030), makes = n == 257 || n == 41 || n == 283 || n - 289 < 3 || n == 319;
    const u32* pair = said ? 0 : (ptr)(n == 53 ? r[4] : n == 293 ? r[1] : 0);
    if (n == 257 && !isExcused && said >= 0 && type_of(said) != 8 /* S_IFREG */ && type_of(said) != 4 /* S_IFDIR */ || copies && said >= FDS && kind && kind < OWN || kind == SIGNALS && !n && said > 0) AT_ONCE_SET(g_hasActed, true);
    if ((copies || makes) && (u64)said < FDS) g_seen.is[said] = copies ? kind : n == 289 /* signalfd */ ? SIGNALS : OWN;
    for (int i = 0; pair && i < 2; i++) if (pair[i] < FDS) g_seen.is[pair[i]] = OWN;
    if (n == 3 && fd < FDS) g_seen.is[fd] = 0;
    if (g_seen.isAgain ? !owes : g_hasActed) g_named = 0, madvise(g_seen.kept, 3ull * KEPT, MADV_DONTNEED);
    return said;
}
// What has been taken from a pipe comes through another, and then the rest.
static bool give_back_input(void) {
    i32 ends[2];
    if (g_seen.from >= 0 || !g_seen.has[IN]) return g_seen.from < 0 || SYS6(8 /* lseek */, 0, g_seen.from, 0, 0, 0, 0) >= 0;
    if (type_of(0) == 1 ? SYS6(293 /* pipe2 */, ends, 02000000 /* O_CLOEXEC */, 0, 0, 0, 0) : SYS6(53 /* socketpair */, 1, 02000001, 0, ends, 0, 0)) return false;
    i64 child = SYS6(56 /* clone */, 0, 0, 0, 0, 0, 0);
    if (child) return child > 0 && SYS6(61 /* wait4 */, child, 0, 0x40000000 /* __WALL */, 0, 0, 0) == child && dup2(ends[0], 0) == 0;
    if (SYS6(56, 0, 0, 0, 0, 0, 0)) _exit(0);
    dup2(ends[1], 1), SYS6(436 /* close_range */, 2, ~0u, 0, 0, 0, 0), munmap(HEAP, MAPPED);
    for (i64 n = g_seen.has[IN]; n == -11 /* EAGAIN */ || n > 0 && put(1, g_seen.kept, n); n = SYS6(0 /* read */, 0, g_seen.kept, 65536, 0, 0, 0)) {
        struct { i32 fd; u16 events, came; } both[] = { { 0, 1 /* POLLIN */ }, { 1 } };
        if (SYS6(7 /* poll */, both, 2, -1, 0, 0, 0) < 0 || both[1].came) break;
    }
    _exit(0);
}
// To `host`, or else to what this is. It returns if that cannot be, and the process is to end then.
FN void go_over(const char* host, const char* lastWords, u64 len, u8 code) {
    static char *words[WORDS], number[32];
    if (!g_watches || g_seen.isAgain || !g_named || g_argc + g_envc + 4 > WORDS || host && !*host || AT_ONCE_SET(g_seen.goes, true)) return;
    bool isQuiet = !AT_ONCE_GET(g_hasActed) && !AT_ONCE_GET(g_seen.isBusy[IN]) && !AT_ONCE_GET(g_seen.isBusy[OUT]) && !AT_ONCE_GET(g_seen.isBusy[ERR]);
    i64 fd = isQuiet ? SYS6(319 /* memfd_create */, "", 0, 0, 0, 0, 0) : -1;
    if (fd > 2 && len <= KEPT && put(fd, (ptr)(u64[]){ code, len, g_seen.has[OUT], g_seen.has[ERR] }, 32) && put(fd, lastWords, len) && put(fd, KEPT_OF(OUT), g_seen.has[OUT]) && put(fd, KEPT_OF(ERR), g_seen.has[ERR]) && give_back_input()) {
        for (int i = 3; i < FDS; i++) if (g_seen.is[i] && i != fd) SYS6(72 /* fcntl */, i, 2 /* F_SETFD */, 1, 0, 0, 0);
        char **variables = words + g_argc + 2, **to = variables;
        words[0] = (ptr)host, memcpy(words + 1, g_argv, g_argc * sizeof *words), sprintf(*to++ = number, "DOUGH_SAID=%d", (int)fd);
        for (int i = 0; i < g_envc && environ[i]; i++) *to++ = environ[i];
        execve(host ?: "/proc/self/exe", words + !host, variables);
    }
    AT_ONCE_SET(g_hasActed, true), AT_ONCE_SET(g_seen.goes, false);
}
#else
#define watched(r) 0
#define expect_again(fd)
#endif
static void look_for_preloaded(void) {
    static Named* found[NAMED];
    char all[] = "0lread 1lwrite 3iclose 5ifstat 7ipoll 8llseek 16iioctl 17lpread 18lpwrite 20lwritev 33idup2 35inanosleep 39igetpid 40lsendfile 41isocket 42iconnect 44lsendto 45lrecvfrom "
        "48ishutdown 49ibind 50ilisten 51igetsockname 52igetpeername 53isocketpair 54isetsockopt 55igetsockopt 59iexecve 61iwait4 62ikill 63iuname 72ifcntl 73iflock 74ifsync 75ifdatasync "
        "76itruncate 77iftruncate 80ichdir 91ifchmod 93ifchown 95uumask 98igetrusage 99isysinfo 102ugetuid 104ugetgid 107ugeteuid 108ugetegid 110igetppid 112isetsid 115igetgroups "
        "137istatfs 138ifstatfs 141isetpriority 157iprctl 193lfgetxattr 196lflistxattr 217lgetdents64 221iposix_fadvise 232iepoll_wait 233iepoll_ctl 254iinotify_add_watch 255iinotify_rm_watch 257iopenat "
        "258imkdirat 260ifchownat 262ifstatat 263iunlinkat 264irenameat 265ilinkat 266isymlinkat 267lreadlinkat 268ifchmodat 269ifaccessat 280iutimensat 283itimerfd_create 285ifallocate "
        "286itimerfd_settime 288iaccept4 290ieventfd 291iepoll_create1 293ipipe2 294iinotify_init1 296lpwritev 299irecvmmsg 302iprlimit 307isendmmsg 316irenameat2 318lgetrandom "
        "319imemfd_create 326lcopy_file_range 332istatx 424ipidfd_send_signal 434ipidfd_open 436iclose_range 441iepoll_pwait2 507lsend 508lrecv 509ifutimens 510lsyscall "
        "555iraise 556irmdir 557iopen 558imkdir 563iunlink 564irename 565ilink 566isymlink 567lreadlink 568ichmod 569iaccess", name[32];
    ptr libc = *(getenv("LD_PRELOAD") ?: "") ? dlopen("libc.so.6", RTLD_LAZY | RTLD_NOLOAD) : 0;
    for (char* at = libc ? strtok(all, " ") : 0; at; at = strtok(0, " ")) {
        u32 n = number_in(at, &at, 10);
        g_returns[n] = *at++;
        for (const char* end = "64"; end; end = *end ? "" : 0) {
            Named* f = dlsym(0 /* RTLD_DEFAULT */, strcat(strcpy(name, at), end));
            if (f != dlsym(libc, name)) (g_named = found)[n] = f;
        }
    }
}
// It may have locks, so whoever is to end does so where it waits for the system. A borrowed child may not come back.
RARE FN i64 call_by_name(const i64* r) {
    if (WATCHES && g_watches) return watched(r);
    u64 n = r[0] == 44 && !r[5] ? SEND : r[0] == 45 && !r[5] ? RECEIVE : r[0] == 280 && !r[2] ? TIMES_OF : r[0] == 316 && !r[5] ? 264 : r[0];
    bool isOfTwo = n - 264 < 2, isHere = n - 257 < 13 && (i32)r[1 + (n == 266)] == -100 /* AT_FDCWD */ && (!isOfTwo || (i32)r[3] == -100 && !r[5]);
    u64 plain = isHere ? n == 263 && r[3] ? 556 : n + 300 : n == 62 && r[1] == SYS(39 /* getpid */, 0) ? 555 : 0;
    i64 rest[7] = { 0, r[2 - (n == 266)], r[isOfTwo ? 4 : 3], r[4] };
    if (plain && g_named[plain]) n = plain, r = rest;
    bool isOurs = n == 13 || n == 14 || n == 28 || n == 202 || n == 231, isNamed = n < NAMED && g_named[n] && (n != 318 || r[3] /* or else for a secret */);
    if (isOurs || !isNamed && !g_named[n = ANY_CALL]) return system_call(r[0], r[1], r[2], r[3], r[4], r[5], r[6]);
    Cx* cx = g_self && !g_self->isBorrowed ? g_self : 0;
    bool wasCalling = cx && cx->isCalling;
    if (cx) cx->isCalling |= !cx->holds, HOLD(cx);
    i64 said = BY_MACHINE(!isNamed ? g_named[n](r[0], r[1], r[2], r[3], r[4], r[5], r[6]) : g_named[n](r[1], r[n == TIMES_OF ? 3 : 2], r[3], r[4], r[5], r[6]),
        call_through(g_named[n], isNamed ? n | BY_NAME : r[0], r[1], r[n == TIMES_OF ? 3 : 2], r[3], r[4], r[5], r[6]));
    i32 error = *__errno_location();
    if (cx) cx->isCalling = wasCalling, LET(cx);
    if (g_returns[n] == 'u') return (u32)said;
    if (g_returns[n] == 'i') said = (i32)said;
    return said >= 0 ? said : error - 1u < 4095 ? -error : -5 /* EIO */;
}
#ifdef BUN
static void before_the_end(void) {}
#else
static void aligned_on_fault(int sig, siginfo_t* info, void* context);
static void before_the_end(void) {
    static char names[8192];
    u64 action[4], about[18], others = 0, stopped, process = SYS(39 /* getpid */, 0), since = nanoseconds(CLOCK_MONOTONIC);
    if (SYS(14, SIG_BLOCK, &(u64){ -1 }, 0, 8) || SYS(13 /* rt_sigaction */, SIGBUS, 0, action, 8) || *action != (u64)aligned_on_fault || __atomic_exchange_n(&g_end.process, process, __ATOMIC_SEQ_CST)) return;
    i64 all = SYS(257 /* openat */, -100, "/proc/self/task", 0), size = SYS(217 /* getdents64 */, all, names, sizeof names), me = SYS(186 /* gettid */, 0);
#define ARE_ALL(count) (!SYS(5 /* fstat */, all, about) && about[2] /* links */ == (count) + 3 /* this one, "." and ".." */)
    if (!ARE_ALL(FOUND(g_made))) return; // One that is not ours may have no room for a signal.
    for (i64 at = 0, thread; at < size; at += *(u16*)(names + at + 16)) if ((thread = atoi(names + at + 19)) && thread != me) others += !SYS(234 /* tgkill */, process, thread, SIGBUS);
    for (u32 i = 0; (stopped = __atomic_load_n(&g_end.stopped, __ATOMIC_SEQ_CST)) < others; i++) if (nanoseconds(CLOCK_MONOTONIC) - since > 500000 || i >> 20) return;
    if (!stopped || !ARE_ALL(stopped)) return;
    for (u32 region = 0; region < 3; region++) g_end.next[region] = used_in(region) - AT_MOST((used_in(region) - (g_kept[region] ?: (u64[]){ 0, SMALL, DENSE }[region])) / LARGE, 2048) * (u64)LARGE + LARGE - 1 & -LARGE;
    __atomic_store_n(&g_end.isHere, 1, __ATOMIC_RELEASE), wake(&g_end.isHere), give_back();
}
#endif
FN __attribute__((noinline)) i64 call_aside(i64 n, i64 a, i64 b, i64 c, i64 d, i64 e, i64 f) {
    Cx* cx = g_self;
    if (n == 231 /* exit_group */ && g_price.smallOnes >= 16 && cx && !cx->isBorrowed && !FOUND(g_borrowed) && !g_watches && !g_isConfined && !g_isCopy) before_the_end(), SYS(231, a);
    bool mayWait = n < 64 ? 0x2000240800000081 >> n & 1 : n == 202 && !(b & 1) || n == 232 || n == 441 || n - 73 < 3ull;
    if (cx && mayWait) stand_up(&cx->seat);
    if (!cx || !P_threads() || cx->isBorrowed) return AS_LIBC_WOULD(n, a, b, c, d, e, f);
    volatile i64 kept[] = { a, b, c, d, e, f };
    STEP_ASIDE();
    n = AS_LIBC_WOULD(n, a, b, c, d, e, f);
    return come_back(cx), n;
}
FN __attribute__((noinline)) void spin(Cx* cx) {
    if (!FOUND(cx->home->stops)) return P_pause();
    STEP_ASIDE();
    come_back(cx);
}
FN __attribute__((noinline)) void enter(Cx* cx) {
    Cx* home = cx->home;
    if (FOUND(home->keeper) == cx) return (void)home->entered++;
    if (__atomic_exchange_n(&home->gate, 1, __ATOMIC_ACQUIRE)) {
        STEP_ASIDE();
        while (FOUND(home->gate) || __atomic_exchange_n(&home->gate, 1, __ATOMIC_ACQUIRE)) stand_still(cx), P_pause();
        cx->waitsAt = 0;
    }
    home->keeper = cx, home->entered = 1;
}
FN void leave(Cx* cx) { if (!--cx->home->entered) cx->home->keeper = 0, __atomic_store_n(&cx->home->gate, 0, __ATOMIC_RELEASE); }
static void drop_spares(Cx* cx, Cx* t) {
    for (u32 i = 0; i < t->sparedCount; i++) for (struct Dir* d = DIR(t, t->spared[i % LISTED]); d->top != d->spares;) policy_freed(cx, (char*)*--d->top - HEAP);
}
FN void drop_runs(Cx* cx, Cx* t) {
    drop_spares(cx, t);
    for (struct Slot* s; t->aimedCount && (s = slot_of(t, t->aimed[--t->aimedCount % LISTED])); AIM(s, 0, 0, 0)) EXPECT(slot_of(t, t->aimed[(t->aimedCount - 8) % LISTED])), policy_unused(cx, s->note, (u16)(((s->stop > s->end ? s->stop : s->end) - s->cur) / 16));
}
NOINLINE void look_around(Cx* cx, u32 depth) { BY_ITSELF(ALLOTS, policy_meanwhileAlone(cx, depth, ME)); }
FN void set_aloof(Cx* cx, bool yes) {
    INSIST((!cx->home->threads || cx->home->keeper == cx && cx->home->stops) && cx->home->owners);
    for (Cx* t = cx->home; t; t = t->mate) t->isAloof = yes;
    memset(&CARD(&H), 0, sizeof H / 512 + 2);
}
FN __attribute__((noinline)) void meanwhile(Cx* cx, u32 depth) {
    cx->restDepth *= cx->isByItself && cx->isAloof;
    if (!cx->restDepth || FOUND(cx->home->stops)) return spin(cx);
    SAVE_REGISTERS();
    cx->asksAt = (ptr)*registers, cx->wanted = 0;
    look_around(cx, depth);
    cx->asksAt = 0;
}
FN void go_on(Cx* cx) {
    u32 all = cx->aimedCount;
    for (u32 i = cx->aimedCount = 0; i < all; i++) if (slot_of(cx, cx->aimed[i % LISTED])->end) cx->aimed[cx->aimedCount++ % LISTED] = cx->aimed[i % LISTED];
    if (FOUND(cx->home->keeper) == cx && cx->home->stops) __atomic_store_n(&cx->home->stops, 0, __ATOMIC_SEQ_CST), wake(&cx->home->stops);
}
FN u16 stop_all(Cx* cx, u32 patience) {
    Cx* home = cx->home;
    INSIST(!home->threads || home->keeper == cx);
    if (!home->threads || home->stops) return true;
    if (home->lends) return false;
    __atomic_store_n(&home->stops, 1, __ATOMIC_SEQ_CST);
    i64 until = nanoseconds(CLOCK_MONOTONIC) + patience * 1000ll;
    for (Cx* t = home; t; t = t->mate) while (t != cx && !(t->waitedAt = __atomic_load_n(&t->waitsAt, __ATOMIC_SEQ_CST))) {
        P_pause();
        if (cx->pauses % 64 == 0 && nanoseconds(CLOCK_MONOTONIC) > until) return go_on(cx), false;
    }
    u16 busy = 1;
    for (Cx* t = home; t; t = t->mate) busy += t != cx && (t->aimedCount || t->isByItself), drop_runs(cx, t), t->isByItself = t->restDepth = 0;
    return busy;
}
static struct { Cx* first; u32 process; } g_spare;
static void* share_heap(void* context) {
    Cx* cx = context;
    SETTLE(cx);
    madvise(DIRS(cx), 2048 * sizeof(struct Dir), 23 /* MADV_POPULATE_WRITE */);
    if (!g_limit) cx->aide = new_aide();
    madvise(TAILS(cx, 0), 3 * CLASSES * sizeof(struct Slot), 23);
    for (u64 page = 0; page < 512; page++) if (IS_MET(page)) TOUCH_AT((char*)cx + page * 4096);
    u64 upTo[] = { FOR_THREADS }, size = (char*)&cx->slots[*upTo] - (char*)cx, from = (u64)&NUMBERS[upTo[1] * CLASSES] & -PAGE;
    if (*upTo) madvise(cx, size, 23), madvise(g_first, size, 23), madvise((ptr)from, (u64)&NUMBERS[upTo[2] * CLASSES] - from, 23);
    for (;;) {
        await(&cx->isCalled, 0);
        come_back(cx);
        cx->work(cx, cx->job);
        INSIST(!cx->exc);
        enter(cx);
        drop_spares(cx, cx), cx->leftAt = cx->home->scans + FOUND(g_partings), cx->parted = g_parted;
        Cx** at = &cx->home->mate;
        while (*at != cx) at = &(*at)->mate;
        *at = cx->mate, cx->isCalled = 0;
        if (cx->home->threads == 1) cx->home->isAloof = cx->home->isByItself = 0;
        __atomic_sub_fetch(&cx->home->threads, 1, __ATOMIC_RELEASE);
        leave(cx);
        lock();
        cx->next = g_spare.first, g_spare.first = cx;
        unlock();
        if (!__atomic_sub_fetch(&g_racing, 1, __ATOMIC_RELEASE)) wake(&g_racing);
    }
}
FN bool come_together(Cx* cx) {
    if (!P_mayHaveThreads() || cx->isOut || cx->isTogether) return false;
    return cx->isTogether = true;
}
FN void part(Cx* cx) {
    INSIST(!P_isThread());
    for (u32 left; (left = __atomic_load_n(&g_racing, __ATOMIC_ACQUIRE));) call_aside(202, (i64)&g_racing, 128 /* FUTEX_WAIT_PRIVATE */, left, 0, 0, 0);
    while (g_stampedCount) set_stamp(g_stamped[--g_stampedCount], 0);
    g_parted += g_hasStarted, g_hasStarted = false;
    cx->isTogether = false;
}
FN bool hire_thread(Cx* cx) {
    if (cx->hired) return true;
    if (cx->self != 1ull << 48 || g_image) return false;
    u32 crew = crew_size();
    lock();
    if (!g_stamped && !g_limit) fill_lot(AT_MOST(crew, 32));
    if (!g_stamped) g_stamped = reserve((BLOCK_OF(heap_end()) * 4ull + 4095) & -4096);
    if (g_spare.process != getpid()) g_spare.process = getpid(), g_spare.first = 0, *g_met.all = g_first, g_met.count = 1;
    if ((cx->hired = g_spare.first)) g_spare.first = cx->hired->next;
    unlock();
    if (cx->hired) return true;
    if (g_limit && FOUND(g_contexts) >= AT_MOST(g_limit >> 27, 200) || !has_space()) return false;
    Cx* t = new_wiped_context();
    i32 lot = __atomic_sub_fetch(&g_lot.stacksLeft, 1, __ATOMIC_RELAXED);
    if (lot >= 0) t->stackLow = (ptr)g_lot.stacks[lot], t->stackSize = SIDE_STACK;
    t->stamp = t->self >> 48;
    lock();
    if (g_met.count < 256) g_met.all[g_met.count] = t, __atomic_add_fetch(&g_met.count, 1, __ATOMIC_SEQ_CST);
    unlock();
    if (cx == cx->home) madvise(DIRS(cx), 2048 * sizeof(struct Dir), 23);
    return new_thread(share_heap, t, SIDE_STACK) && (cx->hired = t);
}
FN void start_thread(Cx* cx, void (*work)(Cx*, ptr), ptr args, u64 size) {
    Cx *t = cx->hired, *home = cx->home;
    INSIST(t && size <= sizeof t->job && !home->isMarking && cx->isTogether);
    cx->hired = 0;
    COPY(t->g, cx->g, ofCopies, end);
    own_rooms(t);
    memcpy(&t->g.ofThread, &G.atFirst, (char*)&G.kept - (char*)&G.ofThread), memset(&t->g.kept, 0, (char*)&G.scratch - (char*)&G.kept);
    t->home = t->policy = home, t->self = t->traces = home->self, t->marks = home->marks, t->held = home->held, t->inOrder = cx->inOrder, t->isCopy = home->isCopy;
    t->lent = 0, t->lentSize = -1, t->work = work, t->waitsAt = (ptr)-8, t->isTogether = true;
    __atomic_add_fetch(&g_racing, 1, __ATOMIC_RELAXED);
    enter(cx);
    memcpy(memset(t->job, 0, sizeof t->job), args, size);
    if (cx->isAloof) hear((ptr)t, 0, sizeof t->job, t->job), hear((ptr)t, 0, (char*)&G.end - (char*)&G.ofCopies, &t->g.ofCopies);
    t->isAloof = home->isAloof, t->isByItself &= t->isAloof && t->leftAt == home->scans + FOUND(g_partings), t->restDepth *= t->isByItself;
    for (u32 i = 0; !home->threads && i < cx->sparedCount; i++) forget_spares(cx, cx->spared[i % LISTED]);
    u32 all = t->aimedCount; // It goes on where the last one in this context has stopped.
    for (u32 i = t->aimedCount = 0; i < all; i++) {
        bool isLost = t->leftAt != home->scans + FOUND(g_partings) || t->parted != g_parted && kinds[t->aimed[i % LISTED] / CLASSES].isPrivate == OUTLIVES;
        if (isLost) AIM(slot_of(t, t->aimed[i % LISTED]), 0, 0, 0);
        else t->aimed[t->aimedCount++ % LISTED] = t->aimed[i % LISTED];
    }
    g_hasStarted = true;
    t->mate = home->mate, home->mate = t;
    __atomic_add_fetch(&home->threads, 1, __ATOMIC_RELEASE);
    leave(cx);
    __atomic_store_n(&t->isCalled, 1, __ATOMIC_RELEASE), wake(&t->isCalled);
}

// What threads that work ahead can load. The functions that the compiler writes go through it, and lib/heap-shown.ts keeps the marks.
#define STOP (1u << 31)
#define STEPS (1 << 22)
static struct { struct Step { Show* how; ptr p; u64 n; bool lasts; }* steps; u32 left, done; Show* const* byKind; bool lasts; } g_way;
// A global has the same place in a KB.
#define OFFSET(p) (IN_HEAP(p) ? (u64)(p) - (u64)HEAP : HEAP_SIZE + (u64)(p) - ((u64)&G & -1024))
FN void flag(Cx* cx, u64 o) {
    u64* marks = &g_shown[o >> 10 << 3];
    u8 *owner = &TASK_AT(o < HEAP_SIZE ? (u64)HEAP + o : ((u64)&G & -1024) + o - HEAP_SIZE), was = FOUND(*owner);
    INSIST(cx->hasCrew && o < HEAP_SIZE + sizeof G + 1024);
    if (was != 255) __atomic_store_n(owner, marks[0] | marks[3] | marks[4] | marks[7] ? was | SHOWN : was & ~SHOWN, __ATOMIC_RELAXED);
}
INLINE struct Meta* cell_around(ptr p, u64* cell) {
    u64 o = (char*)p - HEAP;
    struct Meta* m = META_OF(o);
    while (!m->units) m--;
    u64 start = START_OF((u64)(m - m->back - META)), size = m->units * 16ull;
    return *cell = size > BLOCK ? start : start + (u32)(o - start) / (u32)size * size, m;
}
static void step(Show* how, ptr p, u64 n, bool lasts) { if (how && ++g_way.done < STEPS) g_way.steps[g_way.left++] = (struct Step){ how, p, n, lasts }; }
static void visit(Cx* cx, Show* how, ptr p, u64 n) {
    u32 met = policy_visit(cx, (u64)how, (u64)p, n, g_way.lasts);
    if (met) step(how, p, n, met == 2);
}
FN void show_bytes(Cx* cx, ptr p, u64 size) { policy_paint(cx, OFFSET(p), OFFSET(p) + size, g_way.lasts); }
// `holes`: where they begin and how long they are, in order, and two zeros.
FN void show_but(Cx* cx, ptr p, u64 size, const u32* holes) {
    u64 from = 0;
    for (; holes[1] && !IS_OF_TASK(p); from = holes[0] + holes[1], holes += 2) show_bytes(cx, (char*)p + from, holes[0] - from);
    show_bytes(cx, (char*)p + from, size - from);
}
FN void show_cell(Cx* cx, ptr p) {
    u64 cell;
    if (!IN_HEAP(p)) return;
    struct Meta* m = cell_around(p, &cell);
    Show* how = g_way.byKind[m->dir / CLASSES];
    if (how == show_bytes || !how && IS_OF_TASK(p)) show_bytes(cx, HEAP + cell, m->units * 16ull);
    else if (how && !m->away) visit(cx, how, HEAP + cell, m->units * 16ull);
}
FN void show_pinned(Cx* cx, ptr p, Show* how) { if (IN_HEAP(p)) visit(cx, how, p, 1); }
// `p` is where the cell begins.
FN void show_too_much(Cx* cx, ptr p, u64 n) { g_way.done = STEPS; }
static void unless_shared(ptr p) { if (IN_HEAP(p) && TASK_AT(p) == 255 && !kinds[META_OF(span_around((char*)p - HEAP))->dir / CLASSES].cid) g_way.done = STEPS; }
FN void show_owned(Cx* cx, ptr p, u64 n, Show* how) {
    unless_shared(p);
    if (IN_HEAP(p)) show_bytes(cx, p, META_OF(p)->units * 16ull - kinds[META_OF(p)->dir / CLASSES].lodge);
    if ((u64)p > 2 && n) step(how, p, n, g_way.lasts);
}
FN void show_part(Cx* cx, Sl part, u64 size, Show* how) {
    u64 cell, whole = part.len && IN_HEAP(part.p) ? cell_around(part.p, &cell)->units * 16ull : 0;
    if (whole) unless_shared(part.p), policy_paintAround(cx, cell, cell + whole), show_bytes(cx, part.p, part.len * size);
    if (part.len && how) visit(cx, how, part.p, part.len);
}
static i64 show_by(Cx* cx, Show* how, ptr value, bool lasts) {
    INSIST(cx->isOut);
    HOLD(cx), TAKE_TURN();
    policy_showing(cx);
    for (g_way.done = 0, step(how, value, 1, lasts); g_way.left;) {
        struct Step s = g_way.steps[--g_way.left];
        g_way.lasts = s.lasts;
        s.how(cx, s.p, s.n);
    }
    i64 number = policy_shownAll(cx);
    if (number < 0 || g_way.done >= STEPS) number = -1, halt(cx);
    END_TURN(), LET(cx);
    return number;
}
FN i64 show(Cx* cx, u32 how, ptr value, bool lasts) { return show_by(cx, shown_by[how], value, lasts); }
static bool is_shown(u64 from, u64 to) {
    for (u64 o = from; o < to; o = (o | 511) + 1) if (FOUND(P_shown(o, 0)) >> (o >> 3 & 63) << ((to - 1) >> 9 > o >> 9 ? 0 : 63 - ((to - 1) >> 3) + (o >> 3))) return true;
    return false;
}
RARE FN bool may_write(Cx* cx, u64 p, u64 size, u32 how) {
    u64 owner = FOUND(TASK_AT(p));
    if (!IN_HEAP(p) && p - (u64)&G >= sizeof G) return owner == cx->task;
    if (owner == 255 && (cx->task || how == ASKS)) return false;
    bool looks = cx->task ? owner >= SHOWN : cx->isOut && how != PASSES;
    if (!looks || !is_shown(OFFSET(p), OFFSET(p) + size)) return cx->task ? owner % SHOWN == cx->task : cx->hasCrew || owner == 255 || !owner;
    if (cx->task || how == ASKS) return false;
    return halt(cx), true;
}
FN u32 news(void) { return __atomic_load_n(&g_crew.news, __ATOMIC_ACQUIRE); }
FN void tell(u32 news) {
    if (news == STOP) __atomic_fetch_or(&g_crew.news, STOP, __ATOMIC_SEQ_CST);
    else __atomic_fetch_add(&g_crew.news, news, __ATOMIC_SEQ_CST);
    if (__atomic_load_n(&g_crew.asleep, __ATOMIC_SEQ_CST)) SYS(202, &g_crew.news, 129 /* FUTEX_WAKE_PRIVATE */, news == STOP ? 255 : 1);
    else if (news != STOP && !FOUND(g_crew.idle) && g_crew.woken < g_crew.most) {
        if (g_crew.woken++ < g_crew.count) SYS(202, &g_crew.round, 129, 1);
        else if (!hire()) g_crew.woken = g_crew.most;
    }
}
FN void await_news(u32 known) {
    __atomic_add_fetch(&g_crew.idle, 1, __ATOMIC_RELAXED);
    for (u32 i = 0; i < 4000 && news() == known; i++) __asm__ volatile(PAUSE);
    __atomic_sub_fetch(&g_crew.idle, 1, __ATOMIC_RELAXED);
    if (news() != known) return;
    __atomic_add_fetch(&g_crew.asleep, 1, __ATOMIC_SEQ_CST);
    stand_up(&g_self->seat), SYS(202, &g_crew.news, 128 /* FUTEX_WAIT_PRIVATE */, known), sit_down(&g_self->seat);
    __atomic_sub_fetch(&g_crew.asleep, 1, __ATOMIC_SEQ_CST);
}
// They give up wherever they are.
RARE FN void halt(Cx* cx) {
    HOLD(cx);
    tell(STOP);
    __atomic_fetch_or(&g_crew.inside, CLOSED, __ATOMIC_RELAXED);
    for (u32 i = 0; i < g_crew.count; i++) {
        Cx* c = g_crew.all[i];
        __atomic_store_n(&c->mustEnd, 1, __ATOMIC_SEQ_CST);
        if (!__atomic_load_n(&c->holds, __ATOMIC_SEQ_CST)) SYS(234 /* tgkill */, getpid(), c->thread, SIGEND);
    }
    for (u32 i = 0; i < 2000 && FOUND(g_crew.inside) != CLOSED; i++) __asm__ volatile(PAUSE);
    for (u32 inside; (inside = __atomic_load_n(&g_crew.inside, __ATOMIC_ACQUIRE)) != CLOSED; SYS(202, &g_crew.inside, 128, inside, ((i64[]){ 0, 1000000 }))) {
        for (u32 i = 0; i < g_crew.count; i++) if (FOUND(g_crew.all[i]->isTried)) SYS(234, getpid(), g_crew.all[i]->thread, SIGEND);
    }
    KEEPING(policy_hideAll(cx));
    if (cx->bell) SYS(1, cx->bell - 1, &(u64){ 1 }, 8), cx->bell = 0;
    cx->isOut = false;
    LET(cx);
}
static void call_back(Cx* cx, bool tells) {
    HOLD(cx);
    if (cx->isOut) halt(cx);
    cx->hasCrew = cx->isOverdrawn = false;
    join(cx, tells);
}
FN void recall(Cx* cx) { call_back(cx, true); }
// `args` is one address.
FN void fork_beside(Cx* cx, void (*work)(Cx*, ptr), ptr args, u32 sight) {
    cx->crew = *(ptr*)args;
    if (!call_crew(cx, SHOWN - 2, work, &cx->crew, true)) return;
    if (!g_shown) g_shown = g_limit ? (ptr)PLACE(4) : reserve((HEAP_SIZE + (128 << 20)) / 16), g_way.steps = reserve(STEPS * sizeof(struct Step));
    g_way.byKind = sights[sight] + 1;
    cx->isOut = cx->hasCrew = true;
    show_by(cx, sights[sight][0], 0, true);
    LET(cx);
}
FN void afresh(Cx* cx) {
    COPY(G, g_crew.shown, ofCaches, atFirst);
    memcpy(&G.ofThread, &G.atFirst, (char*)&G.kept - (char*)&G.ofThread);
}
// A task that is run again gets the same answers, up to the last change. It may leave out what has not changed anything.
struct Entry { u64 what, room; u32 size; i32 call; i64 result; }; // And what has come back.
enum { CHANGES = 1 }; // In `size`.
static u64 mix(u64 h, const char* p, u64 size) {
    u64 a = h ^ size, b = a >> 32, c = 0, last[3] = { 0 }, odd = 0x9e3779b97f4a7c15;
    for (const UNALIGNED(u64)* w = (ptr)p; size; w += 3, size -= 24) {
        if (size < 24) w = memcpy(last, w, size), size = 24;
        a = _mm_crc32_u64(a, w[0]), b = _mm_crc32_u64(b, w[1]), c = _mm_crc32_u64(c, w[2]);
    }
    return (a << 32 | b) * odd + c;
}
static i64 perform(const i64* r) { return r[0] == -1 ? r[1] : r[0] < 0 ? atomically(r[0], (u64*)r[1], r[2], r[3]) : (NOTE(), AS_LIBC_WOULD(r[0], r[1], r[2], r[3], r[4], r[5], r[6])); }
INLINE u64 came(const struct Buffer* b, i64 result) { return result < 0 || b->is == GIVEN ? 0 : b->is == FILLED ? b->size : result; }
RARE FN i64 call_recorded(Cx* cx, const i64* r, const struct Buffer* buffers, bool looks) {
    if (!cx->record) give_up(cx), fatal("a task calls the system");
    u64 what = 0, most = 0, room = 0, size = sizeof(struct Entry), len = cx->record->len;
    for (const struct Buffer* b = buffers; b->is != LAST; b++) b->is == GIVEN ? what = mix(what, b->p, b->size) : (most += b->size, room = b->is == COUNTED ? b->size : room);
    struct Record* all = cx->record->p;
    while (P_replays()) {
        INSIST(cx->read + size <= len);
        char* at = (char*)all + cx->read;
        struct Entry e = *(struct Entry*)at;
        u64 whole = e.size & -8;
        INSIST(whole >= size && whole <= len - cx->read);
        cx->read += whole;
        bool differs = e.what != what || e.call != r[0] || e.room != room && (r[0] == 217 /* getdents */ || e.result >= e.room || e.result > room);
        if (differs && e.size & CHANGES) give_up(cx), cx->read = 0, P_endRecord();
        if (differs) continue;
        INSIST(r[0] < 0 || r[0] == 8 /* lseek */ || (u64)e.result + 4095 < (1ull << 31) + 4095);
        for (const struct Buffer* b = buffers; b->is != LAST; size += came(b++, e.result)) {
            INSIST(came(b, e.result) <= b->size && size + came(b, e.result) <= whole);
            memcpy(b->p, at + size, came(b, e.result));
        }
        return e.result;
    }
    if (!cx->task) return P_dropRecord(), perform(r);
    bool isStandard = buffers->size > 8 && (u64)r[1] <= 2 || r[0] == 40 && r[2] <= 2 || r[0] == 326 && r[3] <= 2;
    if (isStandard || g_named || most + cx->read >> 26 || P_stackIsLow(0)) give_up(cx);
    HOLD(cx);
    cx->isCalling = 1;
    i64 result = perform(r);
    bool changes = !looks && (result >= 0 || r[0] < 0 || r[0] == 3 && result != -9 /* EBADF */);
    cx->isCalling = 0;
    if (result == -4 /* EINTR */ && r[0] >= 0 && r[0] != 3 && FOUND(cx->mustEnd)) give_up(cx);
    for (const struct Buffer* b = buffers; b->is != LAST; size += came(b++, result)) INSIST(came(b, result) <= b->size);
    size = size + 7 & -8;
    if (cx->read + size > len) {
        u64 more = class_size(class_of(cx->read * 2 + size + 256));
        ptr larger = new_buffer(cx, cx->recordKind, class_of(more), false, ~0ull);
        cx->read <= len ? memcpy(larger, all, cx->read) : memset(larger, 0, cx->read);
        PUT(ptr, cx->record->p, larger);
        all = larger, cx->record->len = more;
    }
    char* to = (char*)all + cx->read;
    *(struct Entry*)to = (struct Entry){ what, room, size | changes, r[0], result };
    to += sizeof(struct Entry);
    for (const struct Buffer* b = buffers; b->is != LAST; to += came(b++, result)) memcpy(to, b->p, came(b, result));
    cx->read += size;
    if (changes) all->firm = cx->read;
    LET(cx);
    return result;
}
// For a policy that would like to collect.
FN bool works_beside(Cx* cx, bool isMuch, bool isTooMuch) {
    if (cx->task ? g_crew.from != &g_crew.shown : !cx->hasCrew) return false;
    if (isMuch) tell(STOP);
    cx->isOverdrawn = isTooMuch || !(cx->task || cx->isOut);
    return true;
}

// The stack seems to be low when the thread has run for so long. Time in the kernel does not count, so no system call is cut short.
#define SIGASK 54
static void on_ask(int sig, siginfo_t* info, void* context) {
    Cx** settled = ((ucontext_t*)context)->uc_stack.ss_sp;
    if (settled) (*settled)->stackAsked = (char*)-1, (*settled)->askedAt = REGISTERS(context)[REG_RIP];
}
FN void ask_after(Cx* cx, u32 ms) {
    cx->stackAsked = cx->stackLow;
    if (P_lingering() == 2) cx->stackAsked = (char*)-1;
#ifndef BUN
    if (!cx->timer && !SYS(222 /* timer_create */, -3, ((i32[16]){ [2] = SIGASK, 4 /* SIGEV_THREAD_ID */, SYS(186, 0) }), &cx->timer)) cx->timer++;
    if (cx->timer) SYS(223 /* timer_settime */, cx->timer - 1, 0, ((i64[]){ 0, 0, ms / 1000, ms % 1000 * 1000000 }), 0);
#endif
}

// No address is used twice, and none can be written and run at the same time.
enum { BOLT = 1 << 16, DOOR = 1u << 31, NUMBER = 0, LONG_WORD, FIXED, WITHIN, NEAR, NEXT, TARGET, AGAIN, BYTE, SPOOL, GIVES = 1, FALLS = 2 };
static const u64 __always[] = { __builtin_offsetof(Cx, always), TAG_I32, TAG_I32 | 2, TAG_F64, TAG_I32 - TAG_F64 };
struct Stitch { u16 stencil, unit[7]; u32 place, to[3], hot, cold, narrow, state, isAside, gap, together, mark; };
static bool g_weaves, g_mindsEdges;
static u64 g_woven;
static struct Bolt { Cx* owner; u32 cloths, size, used; } g_bolts[WOOF / BOLT]; // Each piece ends with its size.
// Code to which nothing leads yet. Each word that is still to be sewn in has the place of the one before, the index, and the type or the list.
enum { TICKETS = 256 };
#define NOBODY ((Cx*)1)
static struct Ahead { const struct Loom* loom; struct Bolt* bolt; struct Cloth* cloth; char* to; u32 last, doors, furthest, settled[16], door[][2]; }* g_ahead[TICKETS];
static bool open_woof(char* at, u64 size, int access) { return g_key ? may_weave(access & PROT_WRITE) : !mprotect((ptr)((u64)at & -PAGE_HERE), (u64)at % PAGE_HERE + size, access); }
static void copy_code(char* to, const char* from, u32 n) { for (u32 k = 0; k < n; k += 16) memcpy(to + k, from + k, 16); }
// Some processors decode anew, each time, what lies around a jump that reaches a multiple of 32. How far a stitch has to move, and 256 if it has to stay there.
static u32 gap_for(const struct Stitch* s, const struct Stencil* t, u64 at, bool falls) {
    u64 bad = 0;
#ifdef __EDGES__
    const u32* jumps = (u32*)((char*)t + t->hotAt) - 1;
    for (u32 k = 1; k <= *jumps; k++) {
        u32 it = jumps[-(i64)k], less = 3 * __builtin_popcount(s->narrow & ~(-1u << (it >> 27))), size = (it >> 16 & 63) - less + 3 * __builtin_popcount(s->narrow & ~(-1u << (it >> 22 & 31)));
        if (!falls || (u16)it < t->hot) bad |= ~(-1ull << size) * (1ull << 32 | 1) >> (at + (u16)it - less) % 32;
    }
#endif
    return __builtin_ctzll(~bad & ~0u | 1ull << 32) % 32 | !!bad << 8;
}
// Nops take time. Prefixes that mean nothing do not, of which `gap` has the number times 256. How many more its first instruction takes.
static u32 room_in(const struct Stitch* s, const struct Stencil* t) {
#if __EDGES__ > 1
    const u32* jumps = (u32*)((char*)t + t->hotAt) - 1;
    if (!s->isAside) return jumps[-1 - (i64)*jumps] - (s->gap >> 8);
#endif
    return 0;
}
static void put_nops(char* to, u32 n) {
    static const char* const all[] = { "\x90", "\x0f\x1f\0", "\x0f\x1f\x44\0\0", 0, "\x0f\x1f\x84\0\0\0\0\0" };
    for (u32 m, k; n; n -= m, to += m) m = n > 11 ? 11 : n, k = m > 7 ? 8 : m > 4 ? 5 : m > 2 ? 3 : 1, memset(to, 0x66, m - k), memcpy(to + m - k, all[k / 2], k);
}
// Whoever is still in it, or gets there, ends at a fault.
static void drop_bolt(struct Bolt* b) {
    mmap(g_woof + (b - g_bolts) * BOLT, b->size, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE | MAP_FIXED, -1, 0), b->owner = 0;
}
static void close_rest(Cx* cx) {
    if (cx->openFrom < cx->openTo) mmap(g_woof + cx->openFrom, cx->openTo - cx->openFrom, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE | MAP_FIXED, -1, 0);
    cx->openFrom = cx->openTo = 0;
}
static void drop_if_left(Cx* cx, struct Bolt* b) {
    u64 from = (u64)g_woof + (b - g_bolts) * BOLT;
    if (FOUND(b->owner) != cx || b->cloths || b == cx->bolt) return;
    for (u64* p = __builtin_frame_address(0); p < (u64*)cx->stackHigh; p++) if (*p - from < b->size) return;
    drop_bolt(b);
}
// What a piece has the address of stays as long as the native stack points into the piece.
static void scan_woven(Cx* cx, Cx* of, u64* w) {
    for (u64 met[509] = { 0 }; (char*)w < of->stackHigh; w++) {
        if (!IS_WOVEN(*w) || *w - (u64)g_woof >= FOUND(g_woven) || met[*w % 509] == *w) continue;
        const struct Bolt* b = g_bolts + ((met[*w % 509] = *w) - (u64)g_woof) / BOLT;
        while (b > g_bolts && !b->size) b--;
        if (FOUND(b->owner) != of) continue;
        char *from = g_woof + (b - g_bolts) * BOLT + __atomic_load_n(&b->used, __ATOMIC_ACQUIRE), *to = from;
        while ((u64)from > *w) to = from, from -= ((u32*)to)[-1];
        if (met[(u64)to % 509] == (u64)to + 1) continue;
        met[(u64)to % 509] = (u64)to + 1;
        // All addresses in the heap have the same sixth byte.
        for (from += 5; from + 3 <= to && (from = memchr(from, (u64)HEAP >> 40, to - 2 - from)); from++) TELL(policy_onStack, *(UNALIGNED(u64)*)(from - 5));
    }
}
// A span into which code may point does not go to another thread.
static u64 sewn_in(Cx* cx, u64 word) {
    u64 head = IN_HEAP(word) ? META_OF(word) - META_OF(word)->back - META : 0;
    if (head && !P_isSewn(head)) __atomic_fetch_or(&SEWN(head), 1 << head % 8, __ATOMIC_RELAXED);
    return word;
}
static i64 number_for(const struct Stitch* s, u32 how) {
    u32 which = how & 63;
    const u16* unit = &s->stencil + (which & 7);
    i64 v = which < 8 ? *unit : which < 16 ? s->place & ~DOOR : which < 24 ? (i16)*unit : which < 32 ? (u8)*unit : *unit | (u32)unit[1] << 16;
    if (which >= 40) v &= which < 48 ? 0x1fffffff : which < 56 ? -1 : GATES;
    return v << (how >> 6 & 3);
}
enum { LESS = BY_MACHINE(3, 4), JUMP_SIZE = BY_MACHINE(5, 4) };
// A register that is changed has one name only.
static bool keeps_apart(const struct Stitch* s, const struct Stencil* t) {
    for (u32 k = 0; k < 4; k++) for (u32 j = 0; t->target >> 4 >> k & 1 && j < 4; j++)
        if (j != k && t->traits >> 4 >> j & 1 && !((t->takes >> j ^ t->takes >> k) & 1) && !((s->unit[j] ^ s->unit[k]) & 7)) return false;
    return true;
}
// The types of what eight registers for words, eight for floats and the words of the frame have, and the size of the frame. Then for how many elements each has shown room.
enum { FRAME = 127, PLACES, VALUE = 1, SAME = 255, CALLS = 1, LOSES_FLOATS = 2, LOSES_WORDS = 4, PASSES_SIX = 8, LEAVES = 16, OPENS = 32, CLOSES = 64, IS_CALM_ALL_ALONG = 128, SHOWS_ROOM = 8, NEEDS_ROOM = 16,
    // From SPREAD on the types are for where elements begin and how many they are. In place of the room they have a number, the same for what belongs together.
    // Those from SETTLED on are for what `cx->settled` has, of which the plan says how long it is at least.
    // An i32 has there among which elements it is a place: their number, below MARKED or up to 31 for what is settled, and their size.
    IS_SETTLED = 4, SPREADS = 32, REGROUPS = 64, USES_SPREAD = 128, SPREAD = 57, BITS = 63, SETTLED = 240, MARKED = 24,
    // What has been seen at one of three stages has there the number under which `marks` has these.
    AT_STAGE = SPREAD - 1,
    // Beside the room of an instance: the collector has heard of what may be written to it, and has not been let in since.
    FINDS = 1, PINS, TELLS = 4, NEEDS_TOLD = 8, AT_FIVE = 16, NOT_FIRST = 32, TOLD = 128 };
// Room for more than 64 is noted in eights: what is shown is rounded down, what is needed up.
#define MARK_OF_ROOM(n, up) ((n) <= 64 ? (n) : ((n) + 448 + (up)) / 8)
typedef u8 State[2 * PLACES];
struct Types { const struct Loom* loom; State now, *all; u32 declared, used, settled[16]; bool hasSpread; u64 marks[TOLD], furthest; };
static void hand_on(struct Types* y, const struct Stitch* from, struct Stitch* to) {
    if (!to->state) { INSIST(to > from); memcpy(y->all[to->state = ++y->used], y->now, sizeof(State)); }
    u8* wanted = y->all[to->state];
    for (u32 i = 0; to > from && to->state > y->declared && i < 16 + wanted[FRAME]; i++) if (wanted[i] && wanted[i] < SPREAD) wanted[PLACES + i] &= y->now[PLACES + i] | (TOLD - 1);
    INSIST(wanted[FRAME] == y->now[FRAME]);
    for (u32 i = 0; y->hasSpread && i < 16 + wanted[FRAME]; i++)
        if (wanted[i] == *y->loom->least && wanted[PLACES + i] && wanted[PLACES + i] != y->now[PLACES + i]) { INSIST(to > from && to->state > y->declared); wanted[PLACES + i] = 0; }
    for (u32 i = 0; i < 16 + wanted[FRAME]; i++) INSIST(y->loom->fits[y->now[i]] >> wanted[i] & 1 && y->now[PLACES + i] % TOLD >= wanted[PLACES + i] % TOLD && y->now[PLACES + i] >= (wanted[PLACES + i] & TOLD) && (wanted[i] < AT_STAGE || !((y->now[PLACES + i] ^ wanted[PLACES + i]) & (wanted[i] == AT_STAGE ? TOLD - 1 : 255)))
        && (y->now[i] != AT_STAGE || wanted[i] != VALUE || !wanted[PLACES + i]));
}
#define PAIR(s, k) ((s)->unit[k] | (u32)(s)->unit[(k) + 1] << 16)
static u64 settled_at(Cx* cx, u64 i, u32 size) {
    INSIST(i < 16 && cx->settled[i].len >= size);
    return (u64)cx->settled[i].p;
}
static void forget_spread(struct Types* y, u32 number) {
    for (u32 i = 0; y->hasSpread && i < 16 + y->now[FRAME]; i++) if (y->now[i] >= SPREAD && (number ? y->now[PLACES + i] == number : y->now[PLACES + i] < SETTLED)) y->now[i] = y->now[PLACES + i] = 0;
        else if (y->now[i] == *y->loom->least && number < MARKED && y->now[PLACES + i] >> 2 == number) y->now[PLACES + i] = 0;
}
static u64 values_in(const struct Types* y, u32 half) {
    u64 all = half ? (u64)y->now[FRAME] << 56 : 0;
    for (u32 i = half * 64; i < 8 + y->now[FRAME] && i < half * 64 + 64; i++) all |= (y->loom->fits[y->now[i < 8 ? i : i + 8]] >> VALUE & 1) << i % 64;
    return all;
}
enum { ITS_VALUE = 1, A_CELL = 5, A_BOXED_I32, A_NUMBER_OR, AN_I32_OR, ANY_VALUE, THE_OTHER, NO_FIELD, GOES_ON, IS_BORN };
// `ways`: a bit for each of `to` that it goes to. Whether it hands on to the next, which nothing else has led to.
static bool check_types(struct Types* y, struct Stitch* all, struct Stitch* s, u32 ways, u32 rows) {
    const struct Needs* n = y->loom->needs + s->stencil;
    u8 *now = y->now, *at[4];
    for (u32 k = 0; k < 4; k++) {
        u32 where = n->where >> 2 * k & 3, unit = s->unit[where == 3 ? 0 : k];
        INSIST(where != 2 || unit < now[FRAME]);
        at[k] = where == 3 ? at[0] : now + (where == 2 ? 16 + unit : where * 8 + unit % 8);
        INSIST(y->loom->fits[*at[k]] >> n->reads[k] & 1);
    }
    for (u32 i = 0; n->does & PASSES_SIX && i < 6; i++) INSIST(y->loom->fits[now[i]] >> VALUE & 1);
    INSIST(n->does & CALLS ? now[FRAME] & 1 : n->does & (LEAVES | OPENS) ? !now[FRAME] : !(n->does & CLOSES) || now[FRAME] == s->unit[0]);
    u8 copied[] = { *at[1], *at[0], at[1][PLACES], at[0][PLACES] }, *room = at[n->room & 3] + PLACES;
    u8 *place = at[n->room + 1 & 3] + PLACES, mark = *room - 1u < MARKED - 1 ? *room << 2 | n->sewn[0] : *room - SETTLED < 32u - MARKED ? *room - SETTLED + MARKED << 2 | n->sewn[0] : 0;
    INSIST(!(n->room & NEEDS_ROOM) || (n->room & USES_SPREAD ? mark && *place == mark : *room % TOLD >= MARK_OF_ROOM(s->unit[4] + 1, 7)));
    u8* holder = at[!!n->writes[0]];
    INSIST(!n->field || n->reads[!!n->writes[0]] != AT_STAGE || s->mark && holder[PLACES] % TOLD == s->mark);
    if (n->badge & FINDS && copied[0] == AT_STAGE) copied[2] = 0;
    INSIST(!(n->badge & PINS) || SAYS(s->unit[6]) <= (n->writes[0] ? n->sewn[0] : at[0][PLACES] % TOLD));
    INSIST(!(n->badge & NEEDS_TOLD) || (at[0][PLACES] & TOLD && (!(n->badge & AT_FIVE) || s->unit[4] < 32)));
    INSIST(!(n->badge & NOT_FIRST) || s->unit[4]);
    if (!(n->room & IS_SETTLED)) { INSIST(n->room & USES_SPREAD ? n->room & NEEDS_ROOM || *room && *room == at[3][PLACES] : !(n->room & SPREADS) || s->unit[4] - 1u < SETTLED - 1); }
    else if (n->room & USES_SPREAD) { INSIST(*room >= SETTLED && (u64)PAIR(s, 3) << n->sewn[0] <= y->settled[*room - SETTLED]); }
    else { INSIST(s->unit[4] < 16 && (i32)PAIR(s, 5) >= 0 && (!y->settled[s->unit[4]] || y->settled[s->unit[4]] == PAIR(s, 5))); y->settled[s->unit[4]] = PAIR(s, 5); }
    if (!(n->does & IS_CALM_ALL_ALONG)) forget_spread(y, 0);
    for (u32 i = 0; !(n->does & IS_CALM_ALL_ALONG) && i < 16 + now[FRAME]; i++) if (now[i] && now[i] < SPREAD) now[PLACES + i] %= TOLD;
    if (n->badge & FINDS && !(n->does & IS_CALM_ALL_ALONG)) copied[2] %= TOLD;
    if (n->room & SPREADS && !(n->room & IS_SETTLED)) forget_spread(y, s->unit[4]);
    for (u32 k = 0; k < 4; k++) if (n->spoils >> k & 1) *at[k] = 0;
    if (n->does & LOSES_FLOATS) memset(now + 8, 0, 8);
    if (ways & 4) hand_on(y, s, all + s->to[2]);
    if (n->field && n->field < IS_BORN && s->mark) holder[PLACES] = s->mark | (*holder == AT_STAGE ? holder[PLACES] & TOLD : 0), *holder = AT_STAGE;
    if (n->does & LOSES_WORDS) memset(now, 0, 8);
    if (n->does & (OPENS | CLOSES)) memset(now + 16, 0, PLACES - 16);
    if (n->does & OPENS) { INSIST(s->unit[0] <= FRAME - 16); now[FRAME] = s->unit[0]; }
    if (n->room & SHOWS_ROOM && n->room & USES_SPREAD) { if (n->room & IS_SETTLED || s->unit[4]) *place = mark; }
    else if (n->room & SHOWS_ROOM && *room % TOLD < MARK_OF_ROOM(s->unit[4] + 1, 0) && MARK_OF_ROOM(s->unit[4] + 1, 0) < TOLD) *room = (*room & TOLD) | MARK_OF_ROOM(s->unit[4] + 1, 0);
    for (u32 k = 0; k < 4; k++) if (n->writes[k]) *at[k] = n->writes[k] == SAME ? copied[k & 1] : n->writes[k], at[k][PLACES] = n->writes[k] == SAME ? copied[2 + (k & 1)] : !k && n->sewn[0] && !(n->room & (IS_SETTLED | USES_SPREAD)) ? n->sewn[0] : y->loom->least[n->writes[k]];
    if (n->room & SPREADS) at[0][PLACES] = at[!(n->room & IS_SETTLED)][PLACES] = s->unit[4] + (n->room & IS_SETTLED ? SETTLED : 0);
    if (n->room & REGROUPS) at[0][PLACES] = copied[2];
    if (n->badge & FINDS && at[0][PLACES] < SAYS(s->unit[6])) at[0][PLACES] = SAYS(s->unit[6]);
    if (n->badge & FINDS) at[0][PLACES] = copied[2] % TOLD < at[0][PLACES] ? (copied[2] & TOLD) | at[0][PLACES] : copied[2];
    if (n->badge & TELLS) at[0][PLACES] |= TOLD;
    if (n->field == IS_BORN && s->mark) *at[0] = AT_STAGE, at[0][PLACES] = s->mark | TOLD;
    for (u32 k = 1; k <= rows; k++) hand_on(y, s, all + s[k].to[0]);
    if (ways & 2) hand_on(y, s, all + s->to[1]);
    if (ways & 1 && (all + s->to[0] != s + 1 || s[1].state)) hand_on(y, s, all + s->to[0]), ways = 0;
    return ways & 1;
}
// The state has a bit for each register for words that has 32 bits at most, and above them for each that has an object.
static void check_spools(const struct Stitch* all, const struct Stitch* end, const struct Stitch* s, const struct Stencil* t, u32 how, u32 ways, u32 rows) {
    const struct Stitch* row = all + s->to[1];
    u32 needs = how & 7, kept = needs == 7 ? 0 : s->state, again = kept, isSmall = how >> 3 & 1;
    INSIST(needs - 1 > 3 || kept >> s->unit[needs - 1] % 8 & 1);
    for (u32 k = 0; k < 4; k++) if (how >> 4 >> k & 1) isSmall &= kept >> s->unit[k] % 8;
    for (u32 k = 0; k < 4; k++) INSIST(!(how >> 8 >> k & 1) || s->state >> 8 >> s->unit[k] % 8 & 1);
    for (u32 k = 0; k < 4; k++) if (t->target >> 4 >> k & ~t->takes >> k & 1) kept &= ~(257 << s->unit[k] % 8), again &= ~((how >> 8 >> k & 1 ? 1 : 257) << s->unit[k] % 8);
    u32 now = kept | (isSmall | (how >> 12 & 1) << 8) << s->unit[0] % 8;
    for (u32 k = 0; k < 3; k++) INSIST(!(ways >> k & 1 && all[s->to[k]].state & ~(k == 2 ? again : now)));
    for (u32 k = 0; k < rows; k++) INSIST(all + row[k].to[0] < end && !(all[row[k].to[0]].state & ~now));
}
// The units 6, 3 and 4 name stages, and get their classes. The last says which of their fields it is, and gets its place. Only the first thread loads more.
#ifndef CID_STAGED
#define CID_STAGED 0 // There is no stage to go to, and none has a field.
#endif
static void find_field(struct Types* y, struct Stitch* s, u32 form) {
    const u32* all = __atomic_load_n(&g_first->inOrder, __ATOMIC_ACQUIRE);
    u32 entry = entry_in_order(all, s->unit[5], s->unit[6]), has = entry & 15, at = entry >> 4 & 8191, takes = taken_by(all, entry, 0), classes = taken_by(all, entry, 1);
    u32 other = (u8)s->unit[4], mark = s->mark = s->unit[4] >> 8; // what else may be put
    u64 first = s->unit[form == GOES_ON ? 6 : 5], these = (form == A_CELL || form >= GOES_ON ? first * 0x10001 : PAIR(s, 2)) | (1 << 16 | first) << 32;
    INSIST(mark < TOLD && (!y->marks[mark] || y->marks[mark] == these));
    if (mark) y->marks[mark] = these;
    if (form >= GOES_ON) { // Ahead of the fields of a stage: the last stages of what has room for them, and the kind of what ends there.
        INSIST(first && s->unit[5] < *all >> 9 && s->unit[6] && s->unit[6] < *all >> 9);
        classes = all[(all[first] >> 9) - 1], y->furthest = s->unit[6] > y->furthest ? s->unit[6] : y->furthest;
        u32 kind = all[(all[s->unit[6]] >> 9) - 2];
        INSIST(form == GOES_ON || kind && kinds[kind].size >= 32 && s->unit[6] - (u16)classes <= (classes >> 16) - (u16)classes && first <= s->unit[6]);
        if (form != GOES_ON) return (void)(s->unit[2] = kind, s->unit[3] = kinds[kind].size, s->unit[5] += CID_STAGED);
        return (void)(s->unit[2] = classes, s->unit[3] = (classes >> 16) - (u16)classes, s->unit[5] += CID_STAGED, s->unit[6] += CID_STAGED);
    }
    INSIST(form == NO_FIELD || entry && (has == OR_NULL ? OR_UNDEFINED : has) == OR_UNDEFINED - 1 + (form < A_CELL ? form : ITS_VALUE));
    INSIST(form < A_CELL || form == NO_FIELD || entry >> 17 && at <= 504 && (form == A_CELL || (form == THE_OTHER ? other : form == ANY_VALUE ? takes == IS_ADDRESS - 1 && classes == 0xffff0000 : takes & (form == A_NUMBER_OR ? TAKES_F64 : TAKES_I32))));
    INSIST(!other || takes & (other == OR_UNDEFINED ? TAKES_UNDEFINED : other == OR_NULL ? TAKES_NULL : (other | 1) == 7 ? TAKES_BOOL : 0));
    for (u32 k = 2; form != A_CELL && k < 4; k++) { INSIST(form == NO_FIELD || entry_in_order(all, s->unit[k], s->unit[6]) == entry); s->unit[k] += CID_STAGED; }
    u32 stored = takes & IS_ADDRESS && other == has ? 0 : other;
    s->unit[4] = form == ITS_VALUE ? has : form == THE_OTHER ? stored : other | stored << 8, s->unit[5] += CID_STAGED, s->unit[6] = at;
    if (form == A_CELL) s->unit[2] = classes, s->unit[3] = (classes >> 16) - (u16)classes;
}
// Without units it is a braid. What has no stencil there is a door or a row.
static ptr weave_from(Cx* cx, const struct Loom* loom, const struct Clo* like, struct Stitch* all, struct Stitch* end, ptr units, struct Types* y, struct Ahead* later) {
    u64 count = units ? FIXED_LEN(units) : 1 << 25, ahead = units ? count * 4 + 15 & -16 : 0, size = units ? ahead + sizeof(struct Cloth) : 0;
    for (int i = 0; i < LISTS; i++) INSIST(later || !loom->kinds[i] || loom->kinds[i] == cx->yarns[i].kind);
    const struct Stencil* const* stencils = STENCILS(loom);
#define OF(s) ((s)->stencil < loom->count ? stencils[(s)->stencil] : loom->entry)
    bool enters = OF(all) == loom->entry;
    if (!enters && units) size += 16;
    for (struct Stitch* s = all; s < end; s++) {
        const struct Stencil* t = OF(s);
        INSIST(t && (t == loom->entry ? !units || s == all && t->hot : t->hot) && (s->place & ~DOOR) < count && loom->admits(units, y ? 0 : s->place & ~DOOR));
        INSIST(units || keeps_apart(s, t));
        if (y && t != loom->entry) y->hasSpread |= !!(loom->needs[s->stencil].room & SPREADS);
        if (y && t != loom->entry && loom->needs[s->stencil].badge & (FINDS | PINS)) s->unit[5] = loom->badged;
        if (y && t != loom->entry && loom->needs[s->stencil].field) find_field(y, s, loom->needs[s->stencil].field);
        if (y) { INSIST(later ? (later->furthest = y->furthest, 1) : !y->furthest || y->furthest < *cx->inOrder >> 9); } // Not all threads know all stages.
        if (y && t == loom->entry) { INSIST(s->to[0] < end - all); if (s->place & DOOR) hand_on(y, all - 1, all + s->to[0]); }
        else if (y) s->place = 0;
        s->narrow = 0;
        for (u32 left = t->narrows, k; left; left &= left - 1) k = __builtin_ctz(left), s->narrow |= BY_MACHINE(((u32)number_for(s, t->mend[k].how) + t->mend[k].add + 128 < 256),
            is_needless((ptr)t + t->hotAt + t->mend[k].at, t->mend[k].how >> 8, number_for(s, t->mend[k].how) + t->mend[k].add)) << k;
    }
    for (u32 aside = 0; aside < 2; aside++, size += 32 /* for what `copy_code` writes too much */)
        for (struct Stitch *s = all, *before = 0, *run = all; s < end; s++) if (s->isAside == aside) {
            if (before && OF(before)->traits & FALLS && all + before->to[0] == s) size -= JUMP_SIZE; else run = s;
            u32 span = 0;
            for (const struct Stitch* p = s; p < s + s->together && p < end; p++) span += OF(p)->hot - LESS * __builtin_popcount(p->narrow) - (OF(p)->traits & FALLS ? JUMP_SIZE : 0);
            u32 nops = span && size % 64 + (span - 1) % 64 > 63 ? -size % 64 : 0; // a line less
            size += nops;
            const struct Stitch* next = s + 1;
            while (!aside && next < end && next->isAside) next++;
            u32 how = !units && !aside && g_mindsEdges && OF(s) != loom->entry ? gap_for(s, OF(s), size, OF(s)->traits & FALLS && all + s->to[0] == next) : 256, left = how & 31, room = 0;
            s->gap = 0, s->hot = size;
            for (const struct Stitch* p = s; left && p >= run; p--) room += room_in(p, OF(p));
            if (nops) s->hot += left, s->gap = nops + left;
            else if (left > room) s->hot += s->gap = left;
            else for (struct Stitch* p = s; left; p--) if (!p->isAside) room = room_in(p, OF(p)), room = room < left ? room : left, p->hot += left, p->gap += room << 8, left -= room;
            if (how >> 8 || nops) run = s + 1;
            size += (how & 31) + OF(s)->hot - LESS * __builtin_popcount(s->narrow), before = s;
        }
    for (struct Stitch* s = all; s < end; s++) s->cold = size, size += OF(s)->cold;
    size = size + 79 & -64;
    if (BY_MACHINE(0, size >> 20)) return 0; // as far as a jump on a condition gets
    INSIST(!cx->bolt || !later == (FOUND(cx->bolt->owner) == cx));
    if (cx->woofEnd - cx->woofAt < size) {
        u64 more = size + BOLT - 1 & -BOLT, at = cx->openFrom, to = cx->openTo;
        if (to - at < more) {
            close_rest(cx), at = FOUND(g_woven);
            // A thread that has made much fills large pages of its own.
            for (u64 was = at, step = g_key && cx->woven >= LARGE / 2 ? LARGE : BOLT;; was = at)
                if (__atomic_compare_exchange_n(&g_woven, &at, to = (was + step - 1 & -step) + (more + step - 1 & -step), 0, __ATOMIC_RELAXED, __ATOMIC_RELAXED)) { at = was + step - 1 & -step; break; }
            if (to > WOOF) return 0;
            if (g_key && SYS(329 /* pkey_mprotect */, g_woof + at, to - at, 7, g_key)) { if (at) return 0; g_key = 0; }
            if (!g_key && mprotect(g_woof + at, to - at, PROT_READ | PROT_EXEC)) return g_weaves = false, (ptr)0; // where memory that has been written may not run
            if (to - at >= LARGE && !IS_DEAR()) madvise(g_woof + at, to - at, LARGE_PAGES);
        }
        cx->openFrom = at + more, cx->openTo = to, cx->woven += more;
        if (cx->bolt) open_woof(cx->woofAt, cx->woofEnd - cx->woofAt, PROT_READ | PROT_EXEC); // or the kernel counts two mappings for each bolt
        cx->woofEnd = (cx->woofAt = g_woof + at) + more;
        if (later && cx->bolt) __atomic_fetch_sub(&cx->bolt->cloths, 1, __ATOMIC_RELEASE);
        *(cx->bolt = &g_bolts[at / BOLT]) = (struct Bolt){ later ? NOBODY : cx, !!later /* as long as it is being filled */, more };
        for (struct Bolt* b = g_bolts; b < cx->bolt; b++) drop_if_left(cx, b);
    }
    char* to = cx->woofAt;
    if (!open_woof(to, size, PROT_READ | PROT_WRITE)) return 0;
    if (g_key && cx->woofEnd - to == cx->bolt->size) madvise(to, cx->bolt->size, 23 /* MADV_POPULATE_WRITE */);
    struct Cloth* cloth = (ptr)(to + ahead);
    if (units) *cloth = (struct Cloth){ (ptr)to, loom, units, {}, cx->bolt, count, { 15 /* of no class */, like->origin, loom->worn } };
    if (!enters && units) BY_MACHINE((*cloth->entry = 0xe9 /* jmp */, *(UNALIGNED(i32)*)(cloth->entry + 1) = (char*)like->code - cloth->entry - 5),
        memcpy(cloth->entry, (u64[]){ 0xd61f020058000050 /* ldr x16,.+8; br x16 */, (u64)like->code }, 16));
    for (int i = 0; units && !later && i <= LISTS; i++) (&cloth->units)[i] = (ptr)sewn_in(cx, (u64)(i ? cx->yarns[i - 1].list : units));
    const struct Stitch* rows = all;
    bool follows = false;
    for (struct Stitch* s = all; s < end; s++) {
        const struct Stencil* t = OF(s);
        const char *hot = (char*)t + t->hotAt, *cold = (char*)t + t->coldAt;
        u32 place = s->place & ~DOOR, from = 0, less = 0, last = 0, ways = 0, gone = -1;
        if (!units && t == loom->entry) {
            const struct Stitch* then = all + s->to[0];
            INSIST(then < end && OF(then) != t && !(loom->widths && s->place & DOOR && then->state));
            if (s->place & DOOR && later) later->door[later->doors][0] = place, later->door[later->doors++][1] = then->hot;
            else if (s->place & DOOR) *(y ? &POST(place) : &GATE(place)) = to + then->hot;
            else if (t->cold == 8) *(UNALIGNED(u64)*)(to + s->cold) = (u64)to + then->hot;
            else *(UNALIGNED(i32)*)(to + s->cold) = then->hot - rows->cold;
            continue;
        }
        if (y && !follows) memcpy(y->now, y->all[s->state], sizeof(State));
        for (rows = loom->widths ? all + s->to[1] : s + 1; !units && rows + last < end && OF(rows + last) == loom->entry && !(rows[last].place & DOOR);) last++;
        for (u32 left = s->narrow, upTo; left; left &= left - 1, from = upTo + LESS, less += LESS) upTo = t->mend[__builtin_ctz(left)].at + 4 - LESS, copy_code(to + s->hot + from - less, hot + from, upTo - from);
        copy_code(to + s->hot + from - less, hot + from, t->hot - from), copy_code(to + s->cold, cold, t->cold);
        if (s->gap >> 8) memset(to + s->hot - (s->gap >> 8), 0x2e, s->gap >> 8); else put_nops(to + s->hot - s->gap, s->gap);
        if (s->place & DOOR && units) { INSIST(!t->takes && t != loom->entry); ((u32*)to)[place] = s->hot; }
        for (u32 k = less = 0; k < t->mends; k++) {
            u32 at = t->mend[k].at, how = t->mend[k].how, which = how & 63, list = how >> 8 & 15;
            i32 add = t->mend[k].add;
            char* here = to + (at < t->hot ? s->hot + at - less : s->cold + at - t->hot);
            i64 v = number_for(s, how);
            if (how >> 12 == BYTE) { BY_MACHINE(*here = v, *(u32*)here = with_small_number(*(u32*)here, add, v)); continue; }
            if (how >> 12 == SPOOL) {
#ifdef __aarch64__
                if (at != gone) *(u32*)here ^= ((add >> 16 ^ (s->unit[(which & 7) - 1] & 7) + (how & 8 ? 0 : 4)) & 31) << (add & 31);
                continue;
#endif
                u32 by = (add >> 16 ^ (how & 8 ? 8 | s->unit[(which & 7) - 1] & 7 : "\10\11\12\13\6\7\16\17"[s->unit[(which & 7) - 1] & 7])) & 15;
                *here ^= (by & 7) * (add & 15) | (by > 7 ? add >> 8 : 0);
                continue;
            }
            if (how >> 12 <= LONG_WORD && (which == 11 || which == 12)) { INSIST(last); v = (i64)(last - 1) << (how >> 6 & 3); }
            if (how >> 12 == NUMBER) v += add;
            else if (how >> 12 == LONG_WORD && which == 12) v = (i64)to + rows->cold + add, memcpy(here + 4, (char*)&v + 4, 4);
            else if (how >> 12 == LONG_WORD && (which == 13 || which == 14)) v = values_in(y, which - 13), memcpy(here + 4, (char*)&v + 4, 4);
            else if (how >> 12 == LONG_WORD && later && (y || units && (list || which == 9))) {
                v = list ? v + add : add + (1 << 23);
                INSIST(here > to && (u64)v < 1 << 24 && (!y || list == 1 && which < 8));
                if (y && loom->needs[s->stencil].sewn[which] == BITS) later->settled[v & 15] = PAIR(s, 5);
                v = later->last | v << 32 | (u64)(y ? loom->needs[s->stencil].sewn[which] : list) << 56, later->last = here - to, memcpy(here + 4, (char*)&v + 4, 4);
            } else if (how >> 12 == LONG_WORD && y && list && loom->needs[s->stencil].sewn[which & 7] == BITS) {
                v = settled_at(cx, v + add, PAIR(s, 5)), memcpy(here + 4, (char*)&v + 4, 4);
            } else if (how >> 12 == LONG_WORD) {
                ptr from = list ? cx->yarns[list - 1].list : 0;
                v = !list ? (i64)(which == 9 ? FIXED_DATA(units) : (ptr)cloth) + add : (u64)(v + add) < FIXED_LEN(from) ? sewn_in(cx, ((u64*)FIXED_DATA(from))[v + add]) : 0;
                INSIST(!y || !v || which < 8 && loom->is(v, loom->needs[s->stencil].sewn[which]));
                memcpy(here + 4, (char*)&v + 4, 4);
            } else if (how >> 12 == FIXED) {
                const char* was = at < t->hot ? hot + at : cold + at - t->hot;
                v = BY_MACHINE(*(UNALIGNED(i32)*)was + (was - here), pages_in(*(u32*)was) + ((i64)was >> 12) - ((i64)here >> 12));
                BY_MACHINE(INSIST(v == (i32)v), INSIST(v == v << 43 >> 43 && (*(u32*)was & 0x9f000000) == 0x90000000 /* adrp */));
            } else if (how >> 12 < NEXT) {
                u32 there = (u16)add;
                v = to + (there < t->hot ? s->hot + there - LESS * __builtin_popcount(s->narrow & ~(-1u << (add >> 16))) : s->cold + there - t->hot) - here - BY_MACHINE((how >> 12 == NEAR ? 1 : 4), 0);
            } else {
                const struct Stitch* then = all + s->to[(how >> 12) - NEXT];
                INSIST(then < end && OF(then) != loom->entry && (!units || !OF(then)->takes || how >> 12 == NEXT && t->traits & GIVES));
                v = to + then->hot - here - BY_MACHINE(4, 0), ways |= 1 << (how >> 12) - NEXT;
            }
#ifdef __aarch64__
            if (k < 32 && s->narrow >> k & 1) {
                if (list == USER_OF_SUM) ((u32*)here)[-1] = in_place_of(((u32*)here)[-1], *(u32*)(hot + at)); else gone = at;
                less += 4;
                continue;
            }
            if (how >> 12 != LONG_WORD) v = how >> 12 ? aimed(*(u32*)here, v) : with_number(*(u32*)here, list, v, k - 2 < 32 && s->narrow >> (k - 2) & 1);
            memcpy(here, &v, 4);
            continue;
#endif
            INSIST(k > 31 || !(s->narrow >> k & 1) || (u32)v + 128 < 256);
            if (k < 32 && s->narrow >> k & 1) *(here - (list & 7)) ^= list & 8 ? 0x81 ^ 0x83 : 0x80 ^ 0x40, *here = v, less += 3;
            else if (how >> 12 == NEAR) *here = v;
            else memcpy(here, &v, 4);
        }
        if (y) follows = check_types(y, all, s, ways, last);
        if (loom->widths) check_spools(all, end, s, t, loom->widths[s->stencil], ways, last);
    }
    ((u32*)(to + size))[-1] = size;
    BY_MACHINE(, __builtin___clear_cache(to, to + size));
    INSIST(open_woof(to, size, PROT_READ | PROT_EXEC));
    __atomic_fetch_add(&cx->bolt->used, size, __ATOMIC_RELEASE);
    cx->woofAt += size, __atomic_fetch_add(&cx->bolt->cloths, 1, __ATOMIC_RELAXED);
    if (later) later->loom = loom, later->bolt = cx->bolt, later->cloth = units ? cloth : 0, later->to = to;
    return units ? &cloth->clo : (ptr)(cx->bolt - g_bolts + 1);
}
FN ptr weave(Cx* cx, const struct Loom* loom, const struct Clo* like, Sl plan, ptr units, Sl declared, u32 ticket) {
    memcpy(cx->always, __always + 1, sizeof cx->always);
    if (ticket && !(g_key && FOUND(g_woven))) return 0;
    u64 count = plan.len / 8, known = declared.len / sizeof(State), doors = 0;
    struct Stitch* all = g_weaves && !g_isConfined && !cx->task && count && !(count >> 20 || units && FIXED_LEN(units) >> 24) ? malloc(count * sizeof *all + (loom->needs ? (1 + known + count) * sizeof(State) : 0)) : 0;
    if (!all) return 0;
    for (u64 i = 0; i < count; i++) memcpy(all + i, (u32*)plan.p + i * 8, 32), doors += all[i].place >> 31;
    struct Types types = { loom, { VALUE, VALUE, VALUE, VALUE, VALUE, VALUE }, (State*)(all + count), known, known }; // as at a door
    if (loom->needs) memset(types.all, 0, sizeof(State)), memcpy(types.all + 1, declared.p, known * sizeof(State));
    for (u64 i = PLACES; loom->needs && i < (1 + known) * PLACES; i++) INSIST(types.all[i / PLACES][i % PLACES] < (i % PLACES == FRAME ? FRAME - 15 : loom->types));
    for (u64 i = 0; i < count; i++) all[i].isAside = !units && all[i].place >> 30 & 1, all[i].place &= ~(all[i].isAside << 30), all[i].state = all[i].place <= known ? all[i].place : 0, all[i].together = 0;
    for (u64 i = 0; loom->widths && i < count; i++) all[i].state = all[i].to[0] >> 24 | all[i].to[1] >> 24 << 8, all[i].together = BY_MACHINE(all[i].to[2] >> 24, 0), all[i].to[0] &= 0xffffff, all[i].to[1] &= 0xffffff, all[i].to[2] &= 0xffffff;
    struct Ahead *later = ticket ? calloc(1, sizeof *later + doors * 8) : 0, *none = 0;
    ptr cloth = ticket && !later ? 0 : weave_from(cx, loom, like, all, all + count, units, loom->needs ? &types : 0, later);
    free(all);
    if (!cloth) free(later);
    INSIST(!cloth || !later || __atomic_compare_exchange_n(g_ahead + ticket % TICKETS, &none, later, 0, __ATOMIC_RELEASE, __ATOMIC_RELAXED));
    return later && units ? 0 : cloth;
}
FN ptr take_woven(Cx* cx, const struct Loom* loom, u32 ticket, bool isWanted, ptr units) {
    struct Ahead* it = __atomic_exchange_n(g_ahead + ticket % TICKETS, 0, __ATOMIC_ACQUIRE);
    Cx* none = NOBODY;
    if (!it) return 0;
    INSIST(g_key && cx->bolt && !cx->task && (loom ? it->loom == loom && it->cloth && it->cloth->count == FIXED_LEN(units) : !units && !it->cloth));
    INSIST(__atomic_compare_exchange_n(&it->bolt->owner, &none, cx, 0, __ATOMIC_RELAXED, __ATOMIC_RELAXED) || none == cx);
    INSIST(!it->furthest || it->furthest < *cx->inOrder >> 9);
    isWanted &= g_weaves && !g_isConfined;
    for (int i = 0; isWanted && i < LISTS; i++) INSIST(!it->loom->kinds[i] || it->loom->kinds[i] == cx->yarns[i].kind);
    may_weave(isWanted);
    for (u64 at = it->last, was, v; isWanted && at; at = (u32)was) {
        memcpy(&was, it->to + at, 8);
        u32 i = was >> 32 & 0xffffff, what = was >> 56;
        bool isUnit = units && !what;
        ptr from = isUnit ? 0 : cx->yarns[units ? what - 1 : 0].list;
        v = isUnit ? (u64)FIXED_DATA(units) + i - (1 << 23) : i < FIXED_LEN(from) ? sewn_in(cx, ((u64*)FIXED_DATA(from))[i]) : 0;
        if (!units && what == BITS) v = settled_at(cx, i, it->settled[i & 15]);
        else INSIST(units || !v || it->loom->is(v, what));
        memcpy(it->to + at, &v, 8);
    }
    for (int i = 0; isWanted && units && i <= LISTS; i++) (&it->cloth->units)[i] = (ptr)sewn_in(cx, (u64)(i ? cx->yarns[i - 1].list : units));
    may_weave(false);
    // What another processor has written is only run after an instruction that serializes: iretq to the next one, below the red zone.
    BY_MACHINE(__asm__ volatile(".byte 0x48,0x89,0xe0,0x48,0x83,0xc4,0x80,0x8c,0xd1,0x51,0x50,0x9c,0x8c,0xc9,0x51,0x48,0x8d,0x0d,3,0,0,0,0x51,0x48,0xcf" ::: "rax", "rcx", "memory", "cc"), abort());
    for (u32 i = 0; isWanted && i < it->doors; i++) *(it->loom->needs ? &POST(it->door[i][0]) : &GATE(it->door[i][0])) = it->to + it->door[i][1];
    u64 bolt = it->bolt - g_bolts + 1;
    ptr made = !isWanted ? 0 : units ? &it->cloth->clo : (ptr)bolt;
    free(it);
    if (!isWanted) unbraid(cx, bolt);
    return made;
}
FN void unbraid(Cx* cx, u32 bolt) {
    INSIST(bolt - 1 < WOOF / BOLT && g_bolts[bolt - 1].owner == cx && g_bolts[bolt - 1].cloths);
    __atomic_fetch_sub(&g_bolts[bolt - 1].cloths, 1, __ATOMIC_RELAXED);
}
FN void unweave(Cx* cx, ptr clo) {
    if (!IS_WOVEN(clo)) return;
    struct Bolt* bolt = CLOTH_OF(clo)->bolt;
    INSIST(bolt->owner == cx && bolt->cloths);
    __atomic_fetch_sub(&bolt->cloths, 1, __ATOMIC_RELAXED);
}

// How a shadow opens a file. What it writes goes nowhere. It reads files and directories, since anything else may notice.
enum { WRITES = 020003103 /* all that writes or creates */, ONLY_NEW = 0200, ONLY_PATH = 010000000, LOOKED_AT = 0x80000000 };
static i32 g_nowhere;
static void on_opening(int sig, siginfo_t* info, void* context) {
    greg_t* r = REGISTERS(context);
    if (info->si_code != 1 /* SYS_SECCOMP */) return;
    u32 flags = BY_MACHINE(r[REG_RDX], OPEN_FLAGS(r[REG_RDX])), writes = flags & WRITES;
    i64 about[18] = { 0 }, fd = (writes & ~0102) || writes && (flags & ONLY_NEW) ? -2 : SYS(257, r[REG_RDI], r[REG_RSI], ONLY_PATH | flags & 0600000 /* O_NOFOLLOW, O_DIRECTORY */);
    if (fd < 0) return (void)(r[REG_RAX] = writes ? SYS(72, g_nowhere, 1030, 0) : fd);
    char name[32];
    snprintf(name, sizeof name, "/proc/self/fd/%d", (int)fd);
    u32 kind = SYS(138 /* fstatfs */, fd, about) || about[0] == 0x6969 /* NFS, which does not remove what is open */ || SYS(5, fd, about) ? 0 : about[3] & 0170000;
    bool isPlain = kind == 0100000 || kind == 040000 || kind == 020000 && (about[5] == 0x103 /* null */ || about[5] == 0x105 /* zero */ || about[5] == 0x109 /* urandom */);
    r[REG_RAX] = isPlain ? SYS(257, -100, name, flags & 0204000 /* O_DIRECTORY, O_NONBLOCK */ | LOOKED_AT) : -13;
    SYS(3, fd);
}
// A filter may refuse a call by a signal. One that has been sent goes on to the program's thread by a number that can be blocked.
#define SIGSENT 56
static void on_refusal(int sig, siginfo_t* info, void* context) {
    if (sig == SIGSENT) signal(SIGSYS, SIG_DFL), raise(SIGSYS);
    else if (info->si_code == 1 /* SYS_SECCOMP */) REGISTERS(context)[REG_RAX] = -38 /* ENOSYS */;
    else SYS(234 /* tgkill */, getpid(), g_program ?: getpid(), SIGSENT);
}
#define NUMBER_OF_CALL(n) BY_MACHINE(n, number_of_call(n))
FN bool confine(u32 seconds, u64 bytes, i32 nowhere) {
    before_threads();
    bool isShadow = nowhere >= 0;
    g_isConfined = !isShadow, g_named = 0;
#ifdef BUN
    return false;
#else
    enum { LOAD_AT = 0x20, AND = 0x54, IS = 0x15, END = 6, ALLOW = 0x7fff0000, FAIL = 0x50000, TRAP = 0x30000, KILL = 0x80000000, OF_SHADOWS = 7 };
    static const u16 pretended[] = { 73, 74, 75, 76, 86, 88, 90, 91, 93, 258, 260, 263, 264, 265, 266, 268, 280, 285, 316, 452 }, alsoHarmless[] = { 44, 45, 63, 99, 107, 108, 137, 329 };
    static const u16 harmless[] = { 0, 1, 3, 5, 7, 8, 11, 12, 13, 14, 15, 17, 18, 20, 24, 35, 39, 60, 77, 79, 80, 95, 98, 102, 104, 110, 131, 138, 186, 204, 217, 219, 223, 231, 232, 233,
        262, 267, 269, 273, 283, 286, 289, 290, 291, 318, 327, 328, 332, 334, 441 };
    i32 last = 0;
    if (SYS(222 /* timer_create */, 1, ((i32[16]){ [2] = SIGKILL }), &last) || SYS(223, last, 0, ((i64[]){ 0, 0, seconds, 0 }), 0)) return false;
    const u32 rows[][5] = { // The call, an argument, some of its bits, what they are, and what happens then. The first that fits counts.
        { 257 /* openat */, 2, ONLY_PATH, ONLY_PATH, ALLOW }, { 257, 2, LOOKED_AT | WRITES, LOOKED_AT, ALLOW }, { 257, 2, LOOKED_AT | WRITES | ONLY_NEW, LOOKED_AT | 0301, ALLOW }, { 257, 0, 0, 0, TRAP },
        { 9 /* mmap */, 3, MAP_SHARED, 0, ALLOW }, { 10 /* mprotect */, 0, 0, 0, ALLOW }, { 72 /* fcntl */, 1, -1, 37 /* F_OFD_SETLK */, FAIL },
        { 257, 2, WRITES, 0, ALLOW }, { 257, 0, 0, 0, FAIL | 30 }, { 435 /* clone3, which libc does without */, 0, 0, 0, FAIL | 38 },
        { 56 /* clone */, 0, 0x7e030000 /* CLONE_THREAD, CLONE_NEW... */, 0x10000, ALLOW }, { 234 /* tgkill */, 0, -1, SYS(39 /* getpid */, 0), ALLOW }, { 223, 0, -1, last, FAIL | 1 },
        { 222, 0, -1, -3 /* as in `ask_after` */, ALLOW }, { 228 /* clock_gettime: not those of other processes */, 0, -16, 0, ALLOW },
        { 72 /* fcntl */, 2, 020000 /* O_ASYNC */, 020000, FAIL | 1 }, { 72, 1, -4, 0, ALLOW }, { 72, 1, -1, 4 /* F_SETFL */, ALLOW }, { 72, 1, -1, 1030 /* F_DUPFD_CLOEXEC */, ALLOW },
        { 9 /* mmap */, 2, PROT_EXEC, PROT_EXEC, FAIL | 1 }, { 9, 3, MAP_SHARED | MAP_ANONYMOUS, MAP_ANONYMOUS, ALLOW }, { 10 /* mprotect */, 2, PROT_EXEC, 0, ALLOW },
        { 28 /* madvise */, 2, -1, 4, ALLOW }, { 28, 2, -2, 14, ALLOW }, { 28, 2, -1, 16, ALLOW }, { 28, 2, -1, 18, ALLOW }, { 28, 2, -2, 22, ALLOW }, { 28, 2, -2, 102, ALLOW }, { 28, 0, 0, 0, KILL },
        { 202 /* futex: wait and wake */, 1, ~0x181, 0, ALLOW }, { 202, 1, ~0x180, 9, ALLOW }, { 202, 1, ~0x180, 10, ALLOW } };
    struct Rule { u16 code; u8 yes, no; u32 k; } rules[sizeof rows / 20 * 6 + sizeof harmless + sizeof pretended + sizeof alsoHarmless + 5] = { { LOAD_AT, 0, 0, 4 }, { IS, 1, 0, BY_MACHINE(0xc000003e, 0xc00000b7) }, { END, 0, 0, KILL } }, *to = rules + 3;
    for (const u32* r = rows[isShadow ? 0 : OF_SHADOWS]; r < rows[sizeof rows / 20]; r += 5, to += 6) {
        memcpy(to, (struct Rule[]){ { LOAD_AT, 0, 0, 0 }, { IS, 0, 4, NUMBER_OF_CALL(r[0]) }, { LOAD_AT, 0, 0, 16 + 8 * r[1] }, { AND, 0, 0, r[2] }, { IS, 0, 1, r[3] }, { END, 0, 0, r[4] } }, 48);
    }
    *to++ = (struct Rule){ LOAD_AT, 0, 0, 0 };
    for (u32 i = 0; i < sizeof harmless / 2; i++) *to++ = (struct Rule){ IS, 0, 1, NUMBER_OF_CALL(harmless[i]) }, *to++ = (struct Rule){ END, 0, 0, ALLOW };
    for (u32 i = 0; isShadow && i < sizeof alsoHarmless / 2; i++) *to++ = (struct Rule){ IS, 0, 1, NUMBER_OF_CALL(alsoHarmless[i]) }, *to++ = (struct Rule){ END, 0, 0, ALLOW };
    for (u32 i = 0; isShadow && i < sizeof pretended / 2; i++) *to++ = (struct Rule){ IS, 0, 1, NUMBER_OF_CALL(pretended[i]) }, *to++ = (struct Rule){ END, 0, 0, FAIL };
    *to++ = (struct Rule){ END, 0, 0, FAIL | 1 };
    if (isShadow) {
        g_nowhere = nowhere;
        sigaction(SIGSYS, &(struct sigaction){ .sa_sigaction = on_opening, .sa_flags = SA_ONSTACK | SA_SIGINFO }, 0);
        SYS(14, SIG_UNBLOCK, &(u64){ 1 << (SIGSYS - 1) }, 0, 8);
    }
    if (bytes < ends[2] - DENSE) ends[2] = DENSE + bytes;
    return !SYS(157 /* prctl */, 1 /* PR_SET_PDEATHSIG */, isShadow ? 0 : SIGKILL) && !SYS(157, 4 /* PR_SET_DUMPABLE */, 0)
        && !SYS(317 /* seccomp */, 1, 1 /* all threads */, (&(struct { u16 count; struct Rule* rules; }){ to - rules, rules }));
#endif
}

// The thread of an isolate that has ended waits for the next one.
static struct { Cx *first, *withoutThread; u32 process; } g_idle;
static void on_end(int sig, siginfo_t* info, void* context) {
    Cx* cx = *(Cx**)((ucontext_t*)context)->uc_stack.ss_sp;
    if (g_key) may_weave(false);
    bool isAtCall = cx->isCalling && BY_MACHINE(*(UNALIGNED(u16)*)REGISTERS(context)[REG_RIP] == 0x050f, *(u32*)REGISTERS(context)[REG_RIP] == 0xd4000001); // It has not been made, or is to be made again.
    bool isAhead = cx->isCalling == 2 && cx->holds == 1 && BY_MACHINE(*(UNALIGNED(u16)*)(REGISTERS(context)[REG_RIP] - 2) != 0x050f, *(u32*)(REGISTERS(context)[REG_RIP] - 4) != 0xd4000001);
    if (FOUND(cx->mustEnd) && (!cx->holds || isAtCall || isAhead)) siglongjmp(cx->leave, 1);
    if (cx->lingers) cx->stackAsked = (char*)-1, SYS(1 /* write */, cx->lingers - 1, &(u64){ 1 }, 8);
}
#if ISOLATES
// No frame runs any more, no secret is left, and no run or list that was being changed.
static void go_through(Cx* cx, bool leaves) {
    for (u64 region = 0; region < 5; region++) {
        u64 from = ((u64[]){ 0, SMALL, DENSE, ASIDE, COPIES })[region], used = used_in(region), limit = ((u64[]){ *ends, DENSE, HEAP_SIZE, SMALL, ASIDE })[region];
        for (u32 block = BLOCK_OF(from), end = BLOCK_OF(used < limit ? used : limit); block < end; block++) {
            struct Meta* m = &META[block];
            if (leaves && cx->held[block]) let_go(cx, block, false);
            if ((FOUND(m->who) ^ cx->self) >> 48 || m->back) continue;
            u64 start = START_OF(block), size = m->units * 16ull, span = span_of(size, start);
            for (u64 at = start; kinds[m->dir / CLASSES].cid == 1 && !m->away && at + size <= start + span; at += size) if (((struct Clo*)(HEAP + at))->origin == -1u) memset(HEAP + at, 0, size);
            if (kinds[m->dir / CLASSES].hides && !m->away) run(cx, start, start + (size > BLOCK ? size : span / size * size), start + span, true);
            AIM(slot_of(cx, m->dir), 0, 0, 0), forget_spares(cx, m->dir);
            if (leaves) abandon(cx, block);
        }
    }
}
// The policy goes on as in a thread that has dropped all that it had.
static bool stays_furnished(Cx* cx) {
    clear(&G, &G.ofMarker), clear(&G.ofProgram, cx + 1);
    cx->isBlank = 1, cx->isFurnished = policy_vacated(cx), cx->isBlank = 0;
    return cx->isFurnished;
}
static void clear_out(Cx* cx, bool isCalm) {
    if (cx->bolt && FOUND(cx->bolt->owner) != cx) __atomic_fetch_sub(&cx->bolt->cloths, 1, __ATOMIC_RELEASE);
    for (struct Bolt* b = g_bolts; cx->bolt && b < g_bolts + WOOF / BOLT; b++) if (FOUND(b->owner) == cx) drop_bolt(b);
    if (cx == HOME(cx)) madvise(&SEWN(0), 1 << 23, MADV_DONTNEED);
    DROP((ptr)(((u64)cx->stackHigh & -BLOCK) - (cx->stackSize - 4 * BLOCK)), cx->stackSize - 5 * BLOCK);
    close_rest(cx);
    if (HAS_BRAIDS && cx->bolt) clear(cx->gates, &cx->woofAt);
    memset(&cx->woofAt, 0, (char*)&G - (char*)&cx->woofAt);
    if (isCalm) go_through(cx, false);
    if (isCalm && stays_furnished(cx)) return;
    cx->isFurnished = 0;
    go_through(cx, true);
    madvise(DIRS(cx), cx->tables - (char*)DIRS(cx), MADV_DONTNEED), cx->aimedCount = cx->sparedCount = 0;
    BEGIN_TABLES(cx);
    clear(&cx->marks, cx + 1);
}
static void stand_by(Cx* cx) {
    lock();
    Cx** at = &g_idle.first;
    while (!cx->isFurnished && *at && (*at)->isFurnished) at = &(*at)->next;
    cx->next = *at, *at = cx;
    unlock();
}
// If not, it cannot be for now.
static bool is_recruited(Cx* cx) {
    lock();
    Cx** at = &g_idle.first;
    while (*at && *at != cx) at = &(*at)->next;
    bool is = !*at;
    if (!is) *at = cx->next;
    unlock();
    return is;
}
#ifdef PATTERNS
// What an isolate has when its modules have run. The places are the context, spans, and after a span whose cells have been hashed its part of `FORMER`.
// For a span there is what the policy has said about it << 25 | its kind and class << 2 | its region. Rows follow: how many words << 56 | where they go, which of them are addresses, and the words. An address is the number of its place << 40 | how far within.
static const struct Pattern { u64 words, count; u32 entry, places[]; }* g_pattern;
#define HASHES -1u
#define DIR_OF(place) ((place) >> 2 & 0x7fffff)
#define ROWS(p) ((u64*)(p) + 3 + (p)->count / 2)
#define WHERE(w) (starts[(w) >> 40 & 0xffff] + ((w) & HEAP_SIZE - 1))
// Where the model has had its context, there is nothing.
static bool g_isShut;
#define BEFORE_COPIES() if (g_pattern && !g_isShut && !(g_isShut = map(PLACE(3), OWN_TABLES, PROT_NONE) == (ptr)PLACE(3) && !mprotect((ptr)g_pattern, g_pattern->words * 8, PROT_READ) && (madvise(HEAP + COPIES, ASIDE - COPIES, LARGE_PAGES), 1))) g_pattern = 0
// `clear_out` drops what is far down on the stack. A span that a wrong policy has offered may have readers, who only get to see words as they are meant to be.
NOINLINE bool copy_pattern(Cx* cx, const struct Pattern* p) {
    INSIST(!g_limit);
    u64 starts[p->count], lacking = 0, taken = 0;
    for (u32 i = 1; i < p->count; i++) {
        u32 dir = DIR_OF(p->places[i]), region = p->places[i] & 3;
        u64 used = p->places[i] == HASHES ? 0 : take_from(cx, dir, region), o = starts[i] = START_OF(used), size = size_of(dir), span = span_of(size, o);
        if (o) taken++, run(cx, o, o + span / size * size, o + span, true), AIM(slot_of(cx, dir), 0, 0, 0), policy_allotted(cx, used, traits_of(dir / CLASSES), false, p->places[i] >> 25);
        else if (!region) lacking += span;
    }
    if (lacking >= LARGE / 2 && cx->own.end - cx->own.from < lacking && used_in(4) < ASIDE) {
        u64 size = (lacking + LARGE / 2) & -LARGE, from = __atomic_fetch_add(&g_used[4], size, __ATOMIC_RELAXED);
        if (from + size <= ASIDE) cx->own = (struct Lane){ from, from + size };
    }
    if (cx->own.end - cx->own.from < lacking / 2 && used_in(0) > COPIES / 4 * 3) return false; // What is left is for all.
    for (u32 i = 1; i < p->count; i++) {
        u32 dir = DIR_OF(p->places[i]), region = p->places[i] & 3;
        if (p->places[i] == HASHES) { starts[i] = (u64)&FORMER[(starts[i - 1] - (u64)HEAP) / 16]; continue; }
        if (!starts[i]) {
            u32 head = grant_in(cx, dir, region, 0);
            if (!head) return false;
            starts[i] = START_OF((u64)head), is_new(dir, starts[i], starts[i] + span_of(size_of(dir), starts[i])), policy_allotted(cx, head, traits_of(dir / CLASSES), true, p->places[i] >> 25);
        }
        starts[i] += (u64)HEAP;
    }
    *starts = (u64)cx;
    for (const u64* row = ROWS(p); row < (u64*)p + p->words; row += 2 + (*row >> 56)) {
        u64* to = (ptr)WHERE(*row);
        for (u64 i = 0; taken && i < *row >> 56; i++) __atomic_store_n(to + i, row[1] >> i & 1 ? WHERE(row[2 + i]) : row[2 + i], __ATOMIC_RELAXED);
        if (taken) continue;
        memcpy(to, row + 2, (*row >> 56) * 8);
        for (u64 bits = row[1]; bits; bits &= bits - 1) to[__builtin_ctzll(bits)] = WHERE(row[2 + __builtin_ctzll(bits)]);
    }
    return cx->news = -1, true;
}
// If so, it has been let be.
static bool is_copied(Cx* cx) {
    const struct Pattern* p = FOUND(g_pattern);
    if (cx->isFurnished) return false;
    start_policy(cx);
    if (!p || p->entry != cx->entry || cx->isCopy || g_image) return false;
    bool fits = copy_pattern(cx, p);
    if (fits && (library_asCopy(cx) || cx->exc)) return true;
    if (fits) g_pattern = 0;
    return clear_out(cx, false), start_policy(cx), false;
}
#else
#define BEFORE_COPIES()
#endif
static void* host(void* context) {
    Cx* cx = context;
    SETTLE(cx);
    __atomic_store_n(&cx->thread, SYS(186 /* gettid */, 0), __ATOMIC_RELEASE);
    SYS(14, SIG_SETMASK, &(u64){ ~(FAULTS | 1ull << (SIGEND - 1)) }, 0, 8);
    for (;;) {
        if (cx->isFurnished) stand_up(&cx->seat), SYS(202, &cx->isCalled, 128 /* FUTEX_WAIT_PRIVATE */, 0, ((u64[]){ 1, 0 }));
        if (cx->isFurnished && !is_recruited(cx)) clear_out(cx, false), stand_by(cx);
        await(&cx->isCalled, 0);
        if (!sigsetjmp(cx->leave, 1)) isolates[cx->entry](cx, cx->argument);
        cx->holds = 1, cx->lingers = cx->isOpen = cx->isCalling = 0;
        bool isCalm = !cx->isMarking && !cx->isBarred && !cx->hasCrew;
        cx->exc = cx->isMarking = cx->isBarred = 0, cx->unmarked = cx;
        cx->far = cx->aim = 0, cx->landing = 0;
        if (BESIDE && cx->hasCrew) call_back(cx, false);
        cx->record = 0, cx->current = cx->bell = 0;
        library_ended(cx);
        dismiss(cx);
        clear_out(cx, isCalm);
        lock();
        cx->serial++, cx->mustEnd = cx->isCalled = 0;
        unlock();
        stand_by(cx);
    }
}
FN u64 recruit(Cx* cx) {
    INSIST(cx->holds);
    lock();
    BEFORE_COPIES();
    if (g_idle.process != getpid()) g_idle.process = getpid(), g_idle.first = g_idle.withoutThread = 0;
    Cx **from = g_idle.first ? &g_idle.first : &g_idle.withoutThread, *c = *from;
    if (c) *from = c->next;
    unlock();
    if (!c && !has_space()) return 0;
    if (!c) c = new_context(0), c->holds = 1;
    if (from != &g_idle.first && !new_thread(host, CONTEXTS[c->self >> 48] = c, g_limit ? STACK / 8 + (16 << 20) & -LARGE : STACK)) return lock(), c->next = *from, *from = c, unlock(), 0;
    c->next = cx;
    return c->self >> 48 | (u64)c->serial << 16;
}
FN void launch(Cx* cx, u64 who, u32 entry, u32 argument) {
    Cx* c = CONTEXTS[who & 0xFFFF];
    INSIST(c && c->next == cx && entry < ISOLATES);
    c->next = 0, c->entry = entry, c->argument = argument;
    __atomic_store_n(&c->isCalled, 1, __ATOMIC_RELEASE);
    wake(&c->isCalled);
}
FN void terminate(Cx* cx, u64 who) {
    Cx* c = CONTEXTS[who & 0xFFFF];
    HOLD(cx);
    lock();
    bool isMeant = c && c->serial == who >> 16;
    if (isMeant) __atomic_store_n(&c->mustEnd, 1, __ATOMIC_SEQ_CST);
    unlock();
    u32 thread = isMeant ? __atomic_load_n(&c->thread, __ATOMIC_ACQUIRE) : 0;
    if (thread) SYS(234 /* tgkill */, getpid(), thread, SIGEND);
    LET(cx);
}
#endif

static void* start(void* context) {
    Cx* cx = context;
    SETTLE(cx);
    g_program = SYS(186 /* gettid */, 0);
    SYS(14, SIG_SETMASK, &(u64){ 1 << (SIGPIPE - 1) | 1 << (SIGXFSZ - 1) }, 0, 8);
    dough_main(cx);
    exit(0);
}

// -- images: the memory of a process that has one thread, in a file --

#ifndef BUN
extern char** __libc_stack_end;
static __attribute__((noreturn)) void again(const char* name, const char* value) {
    // The name can be that of a script, whose first line is among the arguments already.
    const char* self = getauxval(AT_SECURE) ? "" : (ptr)getauxval(AT_EXECFN);
    i64 fd = SYS6(2 /* open */, self, 02004000 /* O_CLOEXEC, O_NONBLOCK */, 0, 0, 0, 0), first = 0;
    setenv(name, value, 1);
    if (fd >= 0 && SYS6(17 /* pread */, fd, &first, 4, 0, 0, 0) == 4 && !memcmp(&first, "\177ELF", 4)) execv(self, __libc_stack_end + 1);
    execv("/proc/self/exe", __libc_stack_end + 1);
    if (fd < 0) execv(self, __libc_stack_end + 1);
    fatal("cannot start again");
}
#endif
#if HAS_IMAGES
enum { READ = 8, GONE = 16, NEW = 32, LATE = 64, PARTS = 8192, AT_FIRST = 65536 /* until it is known whether a large page is worth it */ };
struct Image {
    u64 used[3], hashed[2], stages[256], count, patches, user, read;
    u32 last;
    const struct Addition* addition;
    const struct Guest* guest;
    u64 pattern;
    ptr jump[BY_MACHINE(5, 21)];
    struct { ptr* at; u64 which; } patch[64];
    struct Part parts[PARTS];
};
struct Seal { u64 at, size, before, cpu, host, word, name, terminals, time, digest; };
#define IMPORTS { abort, fprintf, &stderr, madvise, memmove, memset, memcpy, memcmp, strlen, clock_gettime, &environ, vfork, siglongjmp, __libc_start_main }
extern int __libc_start_main();
// What tools/fix-address.ts has made of all bytes of the file, or 0.
static u64 stamp(void) { const Elf64_Phdr* p = (ptr)getauxval(AT_PHDR); return (u64)p >> 36 == PLACE(0) >> 36 && p->p_paddr != p->p_vaddr ? p->p_paddr : 0; }
static u64 name_in(u64 word) {
    u64 hash = word;
    if (word && word < g_argc) for (const char* c = strrchr(g_argv[word], '/') ?: g_argv[word] - 1; *++c;) hash = hash * 31 + *c;
    return hash;
}
static u64 digest(i32 fd, u64 end) {
    u64 chunk[8192], hash[4] = { end };
    for (i64 at = 0, n; at < end; at += n) {
        if ((n = SYS(17 /* pread */, fd, chunk, end - at < sizeof chunk ? end - at : sizeof chunk, at)) <= 0) return 0;
        for (u64 i = 0, *h; i < n / 8; i++) h = &hash[i & 3], *h = (*h ^ chunk[i]) * 0x9e3779b97f4a7c15, *h ^= *h >> 29;
    }
    return ((hash[0] * 31 + hash[1]) * 31 + hash[2]) * 31 + hash[3];
}
static u64 g_user, g_pages;
static void prepare_for_image(void) {
    u32 ids[66] = { getauxval(AT_EUID), getauxval(AT_EGID) };
    g_user = SYS(115 /* getgroups */, 64, ids + 2);
    for (u32 i = 0; i < 66; i++) g_user = g_user * 0x9e3779b97f4a7c15 + ids[i];
    if (g_image) g_pages = SYS(2 /* open */, "/proc/self/pagemap", 02000000 /* O_CLOEXEC */);
    g_isPlaced = true;
}
static bool note(struct Image* i, u64 at, u64 size, u64 from, u64 how) {
    if (i->count == PARTS) return dprintf(2, "the image has too many parts\n"), false;
    i->parts[i->count].at = at, i->parts[i->count].size = size, i->parts[i->count].from = from, i->parts[i->count++].how = how;
    return true;
}
static bool is_blank(u64 page) {
    static u64 pages[512], from;
    u64 number = page / PAGE_HERE;
    if (from != number >> 9) INSIST(SYS(17 /* pread */, g_pages, pages, 4096, (from = number >> 9) * 4096) == 4096);
    return !(pages[number & 511] >> 62) || !*(u64*)page && !memcmp((ptr)page, (ptr)(page + 8), 4088);
}
static bool write_all(i32 fd, u64 at, u64 end) {
    for (i64 n; at < end; at += n) if ((n = SYS(1 /* write */, fd, at, end - at)) <= 0) return false;
    return true;
}
#ifdef PATTERNS
#define PATTERN ((u64)g_pattern)
static struct { u64 from[3], *bits, *starts; const char* flaw; } g_model;
static bool is_zero(ptr p, u64 n) { return !n || !*(u8*)p && !memcmp(p, (u8*)p + 1, n - 1); }
#define IS_COPIED(at) ((at) - (u64)&G < (u64)&G.ofMarker - (u64)&G || (at) - (u64)&G.ofProgram <= (u64)(cx + 1) - (u64)&G.ofProgram)
#define BIT_OF(word) (IN_HEAP(word) ? ((u64)(word) - (u64)HEAP) / 8 : HEAP_SIZE / 8 + ((u64)(word) - (u64)cx) / 8)
INLINE u64 place_of(u64 at) { return IN_HEAP(at) ? LINKS[BLOCK_OF(at - (u64)HEAP)] : 0; }
static bool is_static(u64 at) {
    for (const Elf64_Phdr *p = (ptr)getauxval(AT_PHDR), *end = p + getauxval(AT_PHNUM); p < end; p++) if (p->p_type == PT_LOAD && at - p->p_vaddr <= p->p_memsz) return true;
    return false;
}
// What the model has left faults for good.
static void note_word(Cx* cx, u64* word) {
    u64 at = *word, o = at - (u64)HEAP, bit = BIT_OF(word);
    if (at < 65536 || at >> BY_MACHINE(47, 48) || is_static(at)) return;
    if (!IN_HEAP(word) && !IS_COPIED((u64)word)) { if (IN_HEAP(at)) g_model.flaw = "the policy refers to a cell"; }
    else if (IN_HEAP(word) && kinds[META_OF(g_model.starts[place_of((u64)word)])->dir / CLASSES].blank == 10) g_model.flaw = "a stack is in use";
    else if (IN_HEAP(at) ? o >= g_model.from[(o >= SMALL) + (o >= DENSE)] && place_of(at) : IS_COPIED(at)) g_model.bits[bit / 64] |= 1ull << bit % 64;
    else if (!IN_HEAP(at) || o < g_model.from[(o >= SMALL) + (o >= DENSE)] || META_OF(o)->units && !META_OF(o)->away) g_model.flaw = "an address leads outside";
}
static u64* write_rows(Cx* cx, u64* to, u64 place, u64 from, u64 end, bool refers) {
    for (u64 *w = (ptr)from, n; w < (u64*)end; w += 64) {
        for (n = AT_MOST((u64*)end - w, 64); n && !w[n - 1];) n--;
        if (!n) continue;
        to[0] = n << 56 | place << 40 | (u64)w - g_model.starts[place], to[1] = 0;
        for (u64 i = 0, bit = BIT_OF(w); i < n; i++, bit++) {
            bool is = refers && g_model.bits[bit / 64] >> bit % 64 & 1;
            if (refers && !place && !is && (w[i] - (u64)cx < OWN_TABLES || w[i] - (u64)cx->stackLow < FIRST_CX + OWN_TABLES - (u64)cx->stackLow)) g_model.flaw = "a word is in doubt";
            to[1] |= (u64)is << i, to[2 + i] = is ? place_of(w[i]) << 40 | w[i] - g_model.starts[place_of(w[i])] : w[i];
        }
        to += 2 + n;
    }
    return to;
}
static void take_pattern(Cx* cx) {
    struct Pattern* p = (ptr)(((u64)reserve(COPIES) + PAGE - 1) & -PAGE);
    u64* starts = g_model.starts = reserve(65536 * 8);
    g_model.bits = reserve(HEAP_SIZE / 64 + sizeof(Cx)), *starts = (u64)cx, p->count = 1, p->entry = cx->entry;
    if (cx->isModel != IS_READY || !may_move(cx) || cx->isBarred || cx->exc || cx->fault || cx->far || cx->letter || cx->timer || cx->depth || cx->bolt || cx->record || cx->lent || g_shown || g_contexts != 2
        || !is_zero(&cx->woofAt, (char*)&G - (char*)&cx->woofAt) || owes(cx, -1, 0)) return (void)(g_model.flaw = "something is under way");
    for (u32 r = 0; r < 3; r++) clear(&LINKS[BLOCK_OF(g_model.from[r])], &LINKS[BLOCK_OF(g_used[r]) + 1]);
    for (u32 r = 0; r < 3; r++) for (u64 o = g_model.from[r], span; o < g_used[r] && p->count < 65000; o += span) {
        struct Meta* m = META_OF(o);
        span = m->units ? span_of(m->units * 16ull, o) : r ? BLOCK : 1024;
        if (!m->units || m->away || !OWNS(m)) continue;
        bool isHashed = !is_zero(&HASHED[o >> 10], span / 128);
        if (isHashed && r || m->dir / CLASSES >= KINDS || m->units >= REACH / 16 || !is_zero(&POINTED[o >> 10], span / 128) || TASK_AT(HEAP + o) || THREADS && STAMPS[o / 1024]) g_model.flaw = "a span does not fit";
        for (u64 b = BLOCK_OF(o); b < BLOCK_OF(o + span); b++) LINKS[b] = p->count;
        starts[p->count] = (u64)HEAP + o, p->places[p->count++] = AT_MOST(policy_inUse(cx, BLOCK_OF(o)), 64) << 25 | m->dir << 2 | (isHashed ? 3 : r);
        if (!isHashed) continue;
        for (u64 at = o; at < o + span; at += 16) FORMER[at / 16] = HASHED[at >> 10] >> (at >> 4 & 63) & 1 ? hash_slowly((u64)HEAP + at) : 0;
        starts[p->count] = (u64)&FORMER[o / 16], p->places[p->count++] = HASHES;
    }
    cx->isModel = IS_TAKEN, put_right(cx, 0), cx->isPutting = true, mark_rooms(cx), cx->isPutting = false;
    for (u32 i = 1; i < p->count; i++) {
        if (p->places[i] == HASHES) continue;
        u64 kind = DIR_OF(p->places[i]) / CLASSES, size = size_of(DIR_OF(p->places[i])), o = starts[i] - (u64)HEAP;
        for (u64 at = o; at + size <= o + span_of(size, o); at += size) {
            if (is_zero(HEAP + at, size)) *(u64*)(HEAP + at) = kinds[kind].cid;
            else if (kinds[kind].hides || owes(cx, kind, HEAP + at) || kinds[kind].cid == 1 && ((struct Clo*)(HEAP + at))->origin == -1u) g_model.flaw = "a cell is not to be copied";
            if (refers(kind)) put_right(cx, at);
        }
    }
    u64* to = write_rows(cx, ROWS(p), 0, (u64)&G, (u64)&G.ofMarker, true);
    to = write_rows(cx, write_rows(cx, to, 0, (u64)&G.ofProgram, (u64)&G.after, true), 0, (u64)&G.after, (u64)(cx + 1), false);
    for (u32 i = 1; i < p->count; i++) {
        u32 isSpan = p->places[i] != HASHES, dir = DIR_OF(p->places[i - !isSpan]);
        to = write_rows(cx, to, i, starts[i], starts[i] + span_of(size_of(dir), starts[i - !isSpan] - (u64)HEAP) / (isSpan ? 1 : 4), isSpan && refers(dir / CLASSES));
    }
    p->words = to - (u64*)p;
    if (p->count >= 65000) g_model.flaw = "it has too many spans";
    if (!g_model.flaw) g_pattern = p;
}
// The model runs on this stack, below the caller. It cannot get at what isolates have in common.
FN bool make_pattern(Cx* cx, u32 entry) {
    if (!g_image || !stamp() || g_contexts != 1 || g_pattern || !may_move(cx) || cx->isBarred || *g_used > COPIES / 2) return false;
    u64 hashed[] = { *g_hashed, g_hashed[1] };
    for (u32 r = 0, dir = KIND_STR8 * CLASSES + 2; r < 3; g_model.from[r] = g_used[r], r++) while (g_used[r] % PAGE) {
        u32 head = (cx->like = dir + 1, grant(cx, r));
        INSIST(head);
        AIM(slot_of(cx, dir), 0, 0, 0), policy_allotted(cx, head, traits_of(KIND_STR8), true, 64);
    }
    Cx* model = new_context(0);
    model->holds = 1, model->isModel = GETS_READY, model->entry = entry, model->stackHigh = __builtin_frame_address(0), model->stackAsked = model->stackLow = cx->stackLow;
    clear(POOL, WRITTEN), ADOPT(model);
    INSIST((u64)model == PLACE(3) && !mprotect(COMMON, 1 << 28, PROT_NONE));
    isolates[entry](model, 0), clear_stack();
    if (model->isModel == IS_READY) library_asModel(model);
    take_pattern(model);
    INSIST(!mprotect(COMMON, 1 << 28, 3));
    clear(POOL, WRITTEN), ADOPT(cx);
    for (u32 r = 0; r < 3; r++) if (g_used[r] > g_model.from[r]) {
        u64 from = g_model.from[r], to = g_used[r] = (g_used[r] + 65536) & -65536;
        INSIST(mmap(HEAP + from, to - from, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE | MAP_FIXED, -1, 0) == HEAP + from);
        for (u64 block = BLOCK_OF(from); block < BLOCK_OF(to); block++) META[block] = (struct Meta){ .away = 1 }, LINKS[block] = 0;
        clear(&CARD(HEAP + from), &CARD(HEAP + to)), clear(&TASK_AT(HEAP + from), &TASK_AT(HEAP + to)), clear(&HASHED[from >> 10], &HASHED[to >> 10]), clear(&POINTED[from >> 10], &POINTED[to >> 10]);
    }
    clear(&FORMER[*g_model.from / 16], &FORMER[*g_used / 16]);
    if (g_hashed[1] > SMALL) clear(&FORMER_AT(hashed[1] > SMALL ? hashed[1] : *g_hashed), &FORMER_AT(g_hashed[1]));
    *g_hashed = *hashed, HASHED_TO = g_hashed[1] = hashed[1];
    munmap(model, OWN_TABLES), g_contexts = 1;
    if (g_model.flaw) dprintf(2, "There is no pattern: %s\n", g_model.flaw);
    return g_pattern;
}
static void find_pattern(struct Image* i) {
    for (struct Part* p = g_late.first; i->pattern && p < g_late.end; p++) if (p->at == i->pattern) g_pattern = (ptr)(g_late.at + p->from);
    if (!g_pattern) return;
    u64 from = g_hashed[1] > SMALL ? *g_kept : g_hashed[1];
    UNMOVED[0] = (u64)HEAP + from, UNMOVED[1] = ASIDE - from;
    if (g_hashed[1] < SMALL) HASHED_TO = NOTES_TO = SMALL;
}
#else
#define PATTERN 0ull
#define find_pattern(i)
FN bool make_pattern(Cx* cx, u32 entry) { return false; }
static void note_word(Cx* cx, u64* word) {}
#endif
// But for long stretches of zeros. What is going to be read comes last, in one piece.
static u64 g_gap;
static bool keep(struct Image* i, i32 fd, u64 from, u64 to, u64 how) {
    to = (to + 4095) & -4096;
    for (u64 at = from & -4096, end; at < to; at = end) {
        if (!(how & NEW) && is_blank(at)) { end = at + 4096; continue; }
        for (u64 page = end = at; page < to && (how & NEW || page < end + g_gap); page += 4096) if (how & NEW || !is_blank(page)) end = page + 4096;
        bool isRead = how == READ || how == 3 && end - at <= 8192;
        u64 ahead = isRead ? 0 : at % PAGE, behind = isRead ? 0 : -end % PAGE; // zeros
        u64 fitting = isRead || end - at < 2 * LARGE || *g_hashed < DENSE || g_used[2] - *g_hashed < 64 * LARGE ? ahead : (at - SYS(8 /* lseek */, fd, 0, SEEK_CUR)) % LARGE;
        if (fd < 0 || !note(i, at - ahead, ahead + end - at + behind, SYS(8, fd, fitting, SEEK_CUR) - ahead, isRead ? READ : how) || !isRead && !write_all(fd, at, end)) return false;
        SYS(8, fd, behind, SEEK_CUR);
    }
    return true;
}
// The addresses of what other libraries have, which may be elsewhere the next time.
static bool look_for_imports(struct Image* i, ptr* from, ptr* to, bool mayBeStale) {
    ptr imports[] = IMPORTS;
    for (; from < to; from++) {
        u64 which = 0;
        if ((u64)*from - (u64)HEAP < PLACE(4) - (u64)HEAP || (u64)*from < TABLES + (28ull << 30) || (u64)*from >> BY_MACHINE(47, 48)) continue;
        while (which < sizeof imports / 8 && imports[which] != *from) which++;
        if (which == sizeof imports / 8 ? !mayBeStale && dladdr(*from, &(Dl_info){}) : i->patches == 64) return false;
        if (which < sizeof imports / 8) i->patch[i->patches].at = from, i->patch[i->patches++].which = which;
    }
    return true;
}
// What is away does not come back.
static bool keep_heap(struct Image* i, i32 fd, u64 from, u64 end) {
    for (u64 o = from, to; (to = o) < end; o = to) {
        struct Meta* m = META_OF(o);
        bool isGone = m->away;
        do to += META_OF(to)->units ? span_of(META_OF(to)->units * 16ull, to) : to < SMALL ? 1024 : BLOCK;
        while (isGone && to < end && (META_OF(to)->away || !META_OF(to)->units));
        for (struct Meta* each = m; !isGone && m->units <= BLOCK / 16 && each <= META_OF(to - 1); each++) each->isOfImage = !!m->units;
        if (isGone && fd == g_image) memset(m, 0, (BLOCK_OF(to - 1) + 1 - BLOCK_OF(o)) * sizeof *m);
        if (!isGone && m->units < HUGE / 16) continue;
        if (isGone && (o | to) % PAGE || !keep(i, fd, (u64)HEAP + from, (u64)HEAP + o, 3) || !(isGone ? note(i, (u64)HEAP + o, to - o, 0, GONE) : keep(i, fd, (u64)HEAP + o, (u64)HEAP + to, READ))) return false;
        from = to;
    }
    return keep(i, fd, (u64)HEAP + from, (u64)HEAP + end, 3);
}
NOINLINE bool write_image(Cx* cx, struct Image* i, i32 fd, u32 word) {
    u64 low = (u64)__builtin_frame_address(0), blocks = BLOCK_OF(g_used[2]) + 1;
    const Elf64_Ehdr* e = (ptr)PLACE(1);
    char copy[512]; // the file begins with the addition
    bool fine = !loads || SYS(17 /* pread */, fd, copy, 512, 0) == 512 && !memcmp(copy, e, 512);
    u64 before = SYS(8, fd, 0, SEEK_END);
    g_gap = g_carried[1] ? BY_MACHINE(32768, 65536) : word ? 131072 : 327680;
    fine = fine && SYS(8, fd, (before + PAGE - 1) & -PAGE, SEEK_SET) >= 0;
    for (const Elf64_Phdr *p = loads ? (ptr)((char*)e + e->e_phoff) : 0, *end = p + (loads ? e->e_phnum : 0); fine && p < end; p++) {
        u64 at = p->p_vaddr & -4096, to = p->p_vaddr + p->p_memsz;
        if (p->p_type != PT_LOAD) continue;
        if (p->p_flags & PF_W) fine = look_for_imports(i, (ptr)at, (ptr)(to & -8), false) && keep(i, fd, at, to, 3 | NEW);
        else fine = note(i, at, to - at, p->p_offset & -4096, PROT_READ | (p->p_flags & PF_X ? PROT_EXEC : 0) | NEW);
    }
    fine = fine && keep_heap(i, fd, 0, g_used[0]) && keep_heap(i, fd, SMALL, g_used[1]) && keep_heap(i, fd, DENSE, g_used[2]);
    fine = fine && keep(i, fd, (u64)META, (u64)(META + blocks), 3) && keep(i, fd, (u64)&CARD(HEAP), (u64)&CARD(HEAP + g_used[2]), 3);
    fine = fine && keep(i, fd, (u64)FORMER, (u64)&FORMER_AT(g_hashed[1] > SMALL ? g_hashed[1] : COPIES - 16) + 4, PROT_READ);
    fine = fine && keep(i, fd, (u64)&TASK_AT(HEAP), (u64)&TASK_AT(HEAP + g_used[2]), READ) && keep(i, fd, (u64)LINKS, (u64)POOL, READ) && keep(i, fd, (u64)WRITTEN, (u64)BOXES, READ);
    fine = fine && keep(i, -1 /* there are no letters */, (u64)BOXES, (u64)NUMBERS - PAGE, READ) && keep(i, fd, (u64)COMMON, (u64)COMMON + (1 << 28), READ);
    fine = fine && keep(i, fd, (u64)cx, (u64)DIRS(cx), 3);
    for (u64 at = (u64)cx->held, to, how; fine && at < (u64)cx->tables; fine = keep(i, fd, at, to, how), at = to) {
        to = (u64)cx->tables, how = 3;
        for (u64(*t)[2] = g_late.asked; how == 3 && t < g_late.asked + 32; t++) if (**t == at) to = (*t)[1], how |= LATE; else if (**t > at && **t < to) to = **t;
    }
    fine = fine && (!(i->pattern = PATTERN) || keep(i, fd, PATTERN, PATTERN + *(u64*)PATTERN * 8, LATE | NEW));
    fine = fine && look_for_imports(i, (ptr)low, (ptr)cx->stackHigh, true) && keep(i, fd, low, (u64)cx->stackHigh, READ);
    i->read = SYS(8, fd, 0, SEEK_CUR);
    for (__auto_type p = i->parts; fine && p < i->parts + i->count; p++) fine = p->how != READ || write_all(fd, p->at, p->at + p->size);
    u64 size = (char*)&i->parts[i->count] - (char*)i;
    struct Seal seal = { SYS(8, fd, 0, SEEK_CUR) + size, size, before, cpu_has, stamp(), (u16)word, name_in((u16)word), word >> 16, (time(0) - 2) & -2 };
    fine = fine && SYS(1, fd, i, size) == size && SYS(1, fd, &seal, sizeof seal - 8) == sizeof seal - 8;
    return fine && SYS(1, fd, &(u64){ digest(fd, seal.at + sizeof seal - 8) }, 8) == 8;
}
// It ends the process, or returns -1, as after a trial, which goes to the next descriptor. It returns 1 in one that has started from the file, and has the same name for that argument, and 2 if that is another user's.
FN __attribute__((noinline)) i32 preserve(Cx* cx, u32 word, bool isTrial) {
    static struct Image image;
    bool isInPlace = stamp() && (u64)cx == FIRST_CX && FIRST_CX - (u64)cx->stackHigh < STACK && (!loads || loads == 1 && (u64)g_addition >> 36 == PLACE(1) >> 36);
    if (!isInPlace || !g_image || g_contexts != 1 || g_guests[0] && (g_guests[1] || !loads || (u64)g_guests[0] >> 36 != PLACE(1) >> 36) || g_shown || cx->isCopy || cx->isMarking || cx->holds || cx->letter || cx->timer) return -1;
    if (BY_MACHINE(__builtin_setjmp, note_place)(image.jump)) return g_user ? 2 : 1;
    memset(cx->slots, 0, sizeof cx->slots);
    memcpy(image.used, g_used, sizeof image.used), memcpy(image.stages, stages, sizeof stages), memcpy(image.hashed, g_hashed, sizeof g_hashed);
    image.last = last, image.addition = g_addition, image.guest = g_guests[0], image.user = g_user;
    image.count = image.patches = 0;
    bool fine = write_image(cx, &image, g_image + isTrial, word);
    if (!isTrial || !fine) SYS(231 /* exit_group */, !fine), abort();
    return -1;
}
static u32 g_passedOver;
FN void start_afresh(u64 seed) { char how[32]; sprintf(how, "+%c%lu", '1' + g_passedOver, seed ?: g_seed), again("DOUGH_AFRESH", how); }
FN void outside(void) { dprintf(2, "outside %llu\n", (unsigned long long)g_step), _exit(3); }
// The file is trusted like the program itself, once it says that it was made by this very program, and has not been written since or still has the same bytes.
static struct Seal seal;
static u64 g_moved; // by what `bun build --compile` has put before it
static bool is_sealed(i64 fd, u64 end, bool isOwn) {
    if (SYS(17 /* pread */, fd, &seal, sizeof seal, end - sizeof seal) != sizeof seal) return false;
    if (isOwn && g_carried[1]) g_moved = (end - sizeof seal - seal.at) & -4096;
    seal.at += g_moved, seal.before += g_moved;
    return seal.host == stamp() && seal.at == end - sizeof seal && seal.size <= sizeof(struct Image)
        && !(seal.cpu & ~cpu_has) && seal.name == name_in(seal.word);
}
// There may be several, each for the descriptors 0 to 2 in the lower bits being terminals as the next three bits have it.
static i64 open_image(const char* path, u32 tried) {
    // Its name is quicker to open, but can be that of a script. The stamp tells hosts apart, but not what they carry.
    const char* names[] = { path ?: g_carried[1] || getauxval(AT_SECURE) ? "" : (ptr)getauxval(AT_EXECFN), path ? "" : "/proc/self/exe" };
    i64 fd = -1, about[18], are = 0;
    bool fits = false;
    for (u32 i = 0; stamp() && !fits && i < 2; i++) {
        if (fd >= 0) SYS(3, fd);
        fits = (fd = SYS(2 /* open */, names[i], 02000000 /* O_CLOEXEC */)) >= 0 && (path || i || SYS(17, fd, about, 120, 0) == 120 && !memcmp(about, (ptr)PLACE(0), 120))
            && !SYS(5 /* fstat */, fd, about) && is_sealed(fd, about[6], !path);
    }
    if (fits && path && (about[11] != seal.time || about[12]) && digest(fd, about[6] - 8) != seal.digest) fits = false, unsetenv("DOUGH_LOAD"), dprintf(2, "%s is damaged\n", path);
    for (u32 i = 0; fits && seal.terminals && i < 3; i++) are |= !SYS(16 /* ioctl */, i, 0x5401 /* TCGETS */, about) << i;
    while (fits && (g_passedOver < tried || (are & seal.terminals) != seal.terminals >> 3)) g_passedOver++, fits = is_sealed(fd, seal.before, false);
    return fits ? fd : (fd < 0 || SYS(3, fd), -1);
}
FN void bring_table(Cx* cx, u64 from, u64 to) {
    if ((u64)cx->policy != FIRST_CX) return;
    INSIST((!P_threads() || cx->home->keeper == cx) && from > (u64)cx->held && to <= (u64)cx->policy->tables && !(from % PAGE));
    if (g_image && to > from) g_late.asked[g_late.count % 32][0] = from, g_late.asked[g_late.count++ % 32][1] = to;
    for (struct Part* p = g_late.first; p < g_late.end; p++) {
        if (!(p->how & LATE) || p->at < from || p->at + p->size > to) continue;
        if (p->how = 0, p->size <= 8192 || SYS6(25 /* mremap */, g_late.at + p->from, p->size, p->size, 3 /* to this place */, p->at, 0) != p->at) move_in_pieces((ptr)p->at, (ptr)(g_late.at + p->from), p->size, 16);
    }
}
static struct Image image;
// A fault in a file maps the pages around it too, which is quick for a start and a waste later on. Not so where writes may be watched, which they never are.
// That lasts for as long as the descriptor, which this thread keeps to itself. What nearly all programs run lies before `usual_ends`.
NOINLINE void usual_ends(void) { g_spares = 0; } // Nobody calls it. With nothing to do it would be put with its twins.
static void spare_pages(void) {
    if (SYS(157 /* prctl */, 21 /* PR_GET_SECCOMP */) || SYS(436 /* close_range */, 0, ~0u, 2 /* CLOSE_RANGE_UNSHARE */)) return;
    i64 fd = SYS(323 /* userfaultfd */, 1 /* UFFD_USER_MODE_ONLY */), pages = SYS(2 /* open */, "/proc/self/pagemap", 0);
    if (SYS(16 /* ioctl */, fd, 0xc018aa3f /* UFFDIO_API */, ((u64[]){ 0xaa, 1 << 15 /* UFFD_FEATURE_WP_ASYNC */, 0 }))) return;
#define SINGLY(from, to) SYS(16, fd, 0xc020aa00 /* UFFDIO_REGISTER */, ((u64[]){ from, (to) - (from), 2 /* UFFDIO_REGISTER_MODE_WP */, 0 }))
    for (__auto_type p = image.parts; p < image.parts + image.count; p++) if (FOUND(p->how) & 7 && !(FOUND(p->how) & LATE)) SINGLY(p->at, p->at + p->size);
    for (i32 i = -1, all = __atomic_load_n(&loads, __ATOMIC_ACQUIRE); stamp() && i < all; i++) {
        const Elf64_Ehdr* file = (ptr)(i < 0 ? PLACE(0) : g_texts[i][0]);
        if (!i && image.addition) continue;
        for (const Elf64_Phdr *first = 0, *p = (ptr)((char*)file + file->e_phoff), *end = p + file->e_phnum; p < end; p++) {
            if (p->p_type != PT_LOAD) continue;
            first = first ?: p;
            u64 from = (u64)file + p->p_vaddr - first->p_vaddr + PAGE_HERE - 1 & -PAGE_HERE, to = (u64)file + p->p_vaddr - first->p_vaddr + p->p_filesz & -PAGE_HERE;
            if (to <= from) continue;
            u64 rare = (u64)usual_ends - from < to - from ? (u64)usual_ends & -PAGE_HERE : from;
            SINGLY(rare, to);
            u64 found[3], written[] = { 96, 0, from, to, 0, (u64)found, 1, 1, 4 /* not */, 4 /* PAGE_IS_FILE */, 24 /* PAGE_IS_PRESENT, PAGE_IS_SWAPPED */, 24 }; // by a debugger
            if (!(p->p_flags & PF_W) && !SYS(16, pages, 0xc0606610 /* PAGEMAP_SCAN */, written)) madvise((ptr)from, to - from, MADV_DONTNEED);
        }
    }
}
static void resume(Cx* cx, i64 fd) {
    bool fine = (u64)cx == FIRST_CX && SYS(17, fd, &image, seal.size, seal.at - seal.size) == seal.size && new_stack(cx, STACK) == FIRST_CX - STACK;
    static u64 rows[PARTS][2];
    _Static_assert(sizeof rows >= 65536, "they are the stack for signals afterwards");
    u64 count = 0;
    image.read += g_moved;
    for (__auto_type p = image.parts; fine && p < image.parts + image.count; p++) {
        if (p->how == GONE) fine = !mprotect((ptr)p->at, p->size, PROT_NONE);
        else if (p->how == READ) rows[count][0] = p->at, rows[count++][1] = p->size;
        else if (p->how & LATE) g_late.first = g_late.first ?: p, g_late.end = p + 1;
        else fine = mmap((ptr)p->at, p->size, p->how & 7, MAP_PRIVATE | (p->how & NEW ? MAP_FIXED_NOREPLACE : MAP_FIXED), fd, p->from + g_moved) == (ptr)p->at;
    }
    for (i64 at = 0, n; fine && at < count; at += 1024 /* IOV_MAX */, image.read += n) fine = (n = SYS(295 /* preadv */, fd, rows + at, count - at < 1024 ? count - at : 1024, image.read)) >= 0;
    if (fine && g_late.first) {
        u64 from = g_late.first->from, at = (u64)mmap(0, g_late.end[-1].from + g_late.end[-1].size - from, 3, MAP_PRIVATE, fd, from + g_moved);
        fine = at != (u64)MAP_FAILED, g_late.at = at - from;
    }
    if (!fine || image.read != seal.at - seal.size) start_afresh(0);
    SYS(3, fd);
    ptr imports[] = IMPORTS;
    for (u64 i = 0; i < image.patches; i++) *image.patch[i].at = imports[image.patch[i].which];
    memcpy(g_used, image.used, sizeof g_kept), memcpy(g_kept, image.used, sizeof g_kept), memcpy(stages, image.stages, sizeof stages);
    last = image.last, g_addition = image.addition, loads = !!g_addition, g_used[2] = (g_used[2] + LARGE - 1) & -LARGE;
    if (*g_used < COPIES - 2 * LARGE) *g_used = ((*g_used + AT_FIRST + LARGE - 1) & -LARGE) - AT_FIRST;
    g_helpsFrom = *g_used + LARGE / 4;
    if (loads) g_texts[0][0] = PLACE(1), g_texts[0][1] = (u64)g_addition - PLACE(1);
    for (; loads && known < g_addition->count; known++) kinds[KINDS + known] = g_addition->kinds[known];
    INSIST(!image.guest || !admit(image.guest));
    g_user -= image.user;
    memcpy(g_hashed, image.hashed, sizeof g_hashed), HASHED_TO = NOTES_TO = g_hashed[1];
    if (*g_hashed > *g_kept) UNMOVED[0] = (u64)HEAP + *g_kept, UNMOVED[1] = *g_hashed - *g_kept;
    find_pattern(&image);
    if (g_largeFrom) g_largeFrom = g_used[2];
    ADOPT_WITH(cx, rows), cx->aimedCount = cx->sparedCount = cx->hasPassed = 0, memset(cx->lanes, 0, sizeof cx->lanes);
    SYS(14, SIG_SETMASK, &(u64){ 1 << (SIGPIPE - 1) | 1 << (SIGXFSZ - 1) }, 0, 8);
    BY_MACHINE(__builtin_longjmp, go_back)(image.jump, 1);
}
#else
FN i32 preserve(Cx* cx, u32 word, bool isTrial) { return -1; }
FN bool make_pattern(Cx* cx, u32 entry) { return false; }
static void note_word(Cx* cx, u64* word) {}
FN void start_afresh(u64 seed) { fatal("there is no image"); }
FN void bring_table(Cx* cx, u64 from, u64 to) {}
static void spare_pages(void) {}
#define open_image(path, tried) -1
#define prepare_for_image()
#define resume(cx, fd)
#endif

// tools/fix-address.ts notes where the code and the constants can be cut off. 0: anything
#define EACH_CUT(p) for (const Elf64_Phdr *p = (ptr)getauxval(AT_PHDR), *end = p + getauxval(AT_PHNUM); p < end; p++) if (p->p_type == PT_LOAD && p->p_paddr == p->p_vaddr + p->p_memsz)
FN bool cut_off(u64 at) {
    EACH_CUT(p) if (!at || at - p->p_paddr < p[1].p_vaddr - p->p_paddr) return true;
    return false;
}
static bool maps(u64 from, u64 to, int access) { return map(from, to - from, access) == (ptr)from; }
static bool prepare(bool hasFailed) {
    if (!BY_MACHINE(__builtin_cpu_supports("x86-64-v2"), getauxval(AT_HWCAP) & 128 /* crc32 */)) fatal("this processor is too old");
    BY_MACHINE(, if (g_hasPairs = getauxval(AT_HWCAP) >> 25 /* uscat */ & 1, PAGE_HERE > PAGE) fatal("pages are too large"));
    const char* without = getenv("DOUGH_CPU_WITHOUT") ?: "";
    cpu_has = HAS(1, "avx2") | HAS(2, "vbmi") | HAS(4, "aes") | HAS(8, "wide") | HAS(16, "sha") | HAS(32, "avx512");
    g_agrees = !SYS(28 /* madvise */, HEAP, PAGE, -1), g_isWary = getenv("INVOCATION_ID") && SYS(157 /* prctl */, 21 /* PR_GET_SECCOMP */);
    EACH_CUT(p) {
        u64 to = p[1].p_vaddr & -PAGE_HERE;
        if (!maps(p->p_paddr, to, PROT_NONE) && mprotect((ptr)p->p_paddr, to - p->p_paddr, PROT_NONE)) return false; // An emulator has left them reserved.
    }
    for (const Elf64_Phdr *first = (ptr)getauxval(AT_PHDR), *p = first + getauxval(AT_PHNUM); --p > first;) {
        u64 at = (u64)first - first->p_vaddr + p->p_vaddr, zeros = (at + p->p_filesz + PAGE_HERE - 1) & -PAGE_HERE;
        if (p->p_type == PT_LOAD && p->p_memsz - p->p_filesz > LARGE) in_small_pages((ptr)zeros, at + p->p_memsz - zeros);
    }
    // A host may lie low.
    u64 host = getauxval(AT_PHDR) & -4096, limits[4] = { -1, -1, -1 };
    SYS(97 /* getrlimit */, 9 /* RLIMIT_AS */, limits), SYS(97, 2 /* RLIMIT_DATA */, limits + 2);
    bool hasRoom = *limits >> 33;
    if (limits[2] < *limits) *limits = limits[2];
    for (u64 n = 1ull << 41; hasFailed && n >> 28 && munmap(map(0, n, 3), n);) if ((n /= 2) < *limits) *limits = n; // with vm.overcommit_memory=2
#ifdef __STENCILS__
    u64 woof = (host & -LARGE) - WOOF;
    if (host > LOW && hasRoom && strcmp(getenv("DOUGH_WEAVE") ?: "", "0") && maps(woof, woof + WOOF, PROT_NONE)) g_woof = (ptr)woof, g_weaves = true, g_mindsEdges = BY_MACHINE(!__builtin_cpu_supports("sha") /* what has that error has not */, 0);
    if (BY_MACHINE(g_weaves, 0) && !g_isWary && strcmp(getenv("DOUGH_WEAVE") ?: "", "pages") && (g_key = SYS(330 /* pkey_alloc */, 0, 2 /* nobody writes */)) < 0) g_key = 0;
#endif
    if (*limits < BY_MACHINE(1400ull, 1800ull) << 30 /* what is reserved otherwise does not fit */ && host > LOW) {
        INSIST(!g_agrees); // It would not drop what has gaps.
        g_limit = *limits >> 36 ? 1ull << 36 : *limits, mallopt(-8 /* M_ARENA_MAX */, 1), *ends = COPIES / 4, ends[1] = SMALL + *ends, ends[2] = DENSE + (g_limit / 2 & -LARGE);
        for (u64 i = 0, from = 0; i < 3; from = i++ ? DENSE : SMALL)
            if (!maps((u64)HEAP + from, (u64)HEAP + ends[i] + LARGE, PROT_NONE) || !in_small_pages(HEAP + from, ends[i] + LARGE - from) || !is_writable(i, from + 1)) return false;
        return g_largeFrom = DENSE;
    }
    bool fits = host < LOW ? maps(65536, host, PROT_NONE) && maps(((u64)sbrk(0) + PAGE_HERE - 1) & -PAGE_HERE, LOW, PROT_NONE) : maps(65536, LOW, PROT_NONE);
    fits = fits && maps(LOW, TABLES + (28ull << 30), PROT_READ | PROT_WRITE);
    fits = fits && maps((u64)HEAP, (u64)HEAP + MAPPED, PROT_READ | PROT_WRITE);
    INSIST(!fits || !g_agrees || (*HEAP = 1, !madvise(HEAP, PAGE, MADV_DONTNEED) && !*HEAP));
    if (!getenv("DOUGH_GC_SMALL_PAGES")) g_largeFrom = DENSE;
    return fits;
}
#ifndef BUN
// qemu before 9.1 does not align the stack for handlers.
#define ALIGNED(f) static void aligned_##f(int sig, siginfo_t* info, void* context) { \
    BY_MACHINE(__asm__ volatile("mov %%rsp,%%rbx; and $-16,%%rsp; call *%0; mov %%rbx,%%rsp" : : "a"(f), "D"(sig), "S"(info), "d"(context) : "rbx", "memory"), f(sig, info, context)); }
static struct { i32 process; u8 settings[36]; } g_terminals[3];
static void on_death(int sig, siginfo_t* info, void* context) {
    i32 self = SYS(39 /* getpid */, 0);
    SYS(14 /* rt_sigprocmask */, 0, &(u64){ 1 << 21 /* TTOU */ }, 0, 8);
    for (int fd = 0; fd < 3; fd++) if (g_terminals[fd].process == self) SYS(16 /* ioctl */, fd, 0x5402 /* TCSETS */, g_terminals[fd].settings);
    SYS(62 /* kill */, self, sig);
    SYS(231 /* exit_group */, 128 + sig);
}
ALIGNED(on_fault) ALIGNED(on_end) ALIGNED(on_death)
FN void leave_terminal(u32 fd, Sl settings) {
    static i32 prepared;
    i32 self = SYS(39 /* getpid */, 0);
    REQUIRE(fd < 3 && settings.len >= 36);
    memcpy(g_terminals[fd].settings, settings.p, 36);
    __atomic_store_n(&g_terminals[fd].process, self, __ATOMIC_RELEASE);
    for (int i = __atomic_exchange_n(&prepared, self, __ATOMIC_RELAXED) == self ? 2 : 0; i < 2; i++)
        sigaction(i ? SIGTERM : SIGINT, &(struct sigaction){ .sa_sigaction = aligned_on_death, .sa_flags = SA_ONSTACK | SA_SIGINFO | SA_RESETHAND | SA_NODEFER }, 0);
}
int main(int argc, char** argv) {
    g_argc = argc;
    g_argv = argv;
    // A loader that puts the program just anywhere gets another chance.
    u64 tries = strlen(getenv("DOUGH_TRIES") ?: "");
    bool fits = prepare(tries);
    if (!fits && tries < 3) again("DOUGH_TRIES", &"xxx"[2 - tries]);
    INSIST(fits);
    unsetenv("DOUGH_TRIES");
    int said = WATCHES && IS_HOST ? atoi(getenv("DOUGH_SAID") ?: "") : 0;
    if (said) unsetenv("DOUGH_SAID");
    while (environ[g_envc]) g_envc++;
    if ((g_handles = !getenv("DOUGH_NO_HANDLER"))) for (int i = 0; i < 4; i++) {
        sigaction((int[]){ SIGSEGV, SIGBUS, SIGILL, SIGFPE }[i], &(struct sigaction){ .sa_sigaction = aligned_on_fault, .sa_flags = SA_ONSTACK | SA_SIGINFO }, 0);
    }
    sigaction(SIGASK, &(struct sigaction){ .sa_sigaction = on_ask, .sa_flags = SA_ONSTACK | SA_SIGINFO | SA_RESTART }, 0);
    for (int i = 0; i < 2; i++) sigaction(i ? SIGSENT : SIGSYS, &(struct sigaction){ .sa_sigaction = on_refusal, .sa_flags = SA_ONSTACK | SA_SIGINFO | SA_RESTART }, 0);
    if (ISOLATES || BESIDE) sigaction(SIGEND, &(struct sigaction){ .sa_sigaction = aligned_on_end, .sa_flags = SA_ONSTACK | SA_SIGINFO | SA_RESTART }, 0);
    SYS(14, SIG_SETMASK, &(u64){ ~FAULTS }, 0, 8);
    g_image = HAS_IMAGES ? atoi(getenv("DOUGH_PRESERVE") ?: "") : 0;
    const char* tried = getenv("DOUGH_AFRESH") ?: "+0";
    i64 image = g_image || g_limit || said || *tried != '+' ? -1 : open_image(getenv("DOUGH_IMAGE") ?: getenv("DOUGH_LOAD"), tried[1] - '0');
    if (*tried == '+' && tried[1]) g_seed = number_in(tried + 2, 0, 10);
    g_moves = g_image || image < 0 && getenv("DOUGH_GC_MOVES");
    if (g_moves) NOTES_TO = HEAP_SIZE, g_weaves = false;
    if (g_image || image >= 0) prepare_for_image();
    else if (KINDS > 4096) madvise(HEAP, COPIES, LARGE_PAGES);
    Cx* cx = new_context(0);
    if (!g_image) look_for_preloaded();
    if (image >= 0) resume(cx, image);
    if (said) expect_again(said);
#if WATCHES && !defined HOST
    watch(true);
#endif
    g_step = !!g_image;
    unsetenv("DOUGH_AFRESH");
    pthread_t first = new_thread(start, cx, STACK);
    INSIST(first);
    pthread_join(first, 0);
    return 0;
}
#endif
