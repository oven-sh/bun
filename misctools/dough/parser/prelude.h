#include <immintrin.h>
#include <string.h>
#include "ctx.h"
#define NOINLINE __attribute__((noinline))
register u8 *stack_pointer asm("rsp");
#define LIKELY(x) __builtin_expect(!!(x), 1)
#define UNLIKELY(x) __builtin_expect(!!(x), 0)
#define UNDEFINED ({ u64 undefined; undefined; })
typedef __m128i V16; typedef __m256i V32;
#define LOAD16(p) _mm_loadu_si128((const __m128i *)(p))
#define LOAD32(p) _mm256_loadu_si256((const __m256i *)(p))
#define SHUF16 _mm_shuffle_epi8
#define SHUF32 _mm256_shuffle_epi8
#define EQ16 _mm_cmpeq_epi8
#define EQ32 _mm256_cmpeq_epi8
#define AND16 _mm_and_si128
#define AND32 _mm256_and_si256
#define OR16 _mm_or_si128
#define OR32 _mm256_or_si256
#define SHR16(x) _mm_srli_epi16(x, 4)
#define SHR32(x) _mm256_srli_epi16(x, 4)
#define MASK16(x) (unsigned)_mm_movemask_epi8(x)
#define MASK32(x) (unsigned)_mm256_movemask_epi8(x)
#ifdef __BMI2__
#define BZHI64 _bzhi_u64
#define BZHI32 _bzhi_u32
#else
#define BZHI64(x, n) ((n) < 64 ? (x) & ((1ull << (n)) - 1) : (x))
#define BZHI32(x, n) ((unsigned)((x) & ((1ull << (n)) - 1)))
#endif
#ifdef MODE_regcall
#define CC __attribute__((regcall))
#else
#define CC
#endif
#ifndef MORE
#define MORE
#endif
#ifndef LEX
#define LEX static inline __attribute__((always_inline))
#endif
#ifndef RULE
#define RULE NOINLINE
#endif
static __attribute__((cold, noinline)) CC u64 foreign(u64 (*f)(Ctx *), Ctx *it) { return f(it); }
#ifdef INDEX
#define c ((Ctx __seg_gs *)0)
#define SELF c->self
#define ENTER(it) __builtin_ia32_wrgsbase64((u64)it)
static inline u64 gap(const u8 *at, const u8 *start) {
  for (; at < start; at += 32) {
    V32 x = LOAD32(at); unsigned m = MASK32(OR32(OR32(EQ32(x, _mm256_set1_epi8(10)), EQ32(x, _mm256_set1_epi8(13))), x));
    if (LIKELY(m)) { at += __builtin_ctz(m); return at >= start ? 0 : *at < 128 ? 1 : 2; }
  }
  return 0;
}
#else
#define SELF c
#endif
#if defined(MODE_library)
#ifdef TOLD_padding
#define BYTE(k) c->cur[k]
#else
#define BYTE(k) (c->cur + (k) < c->end ? c->cur[k] : 0)
#endif
#ifdef TOLD_offsets
#define OFFSET(p) (u32)(u64)(p)
#else
#define OFFSET(p) (u32)((p) - c->base)
#endif
#define SAVE()
#define RESTORE()
__attribute__((cold, noinline)) void grow(Ctx *c);
#ifdef TOLD_unwind
typedef u64 Result;
static __attribute__((cold, noinline, noreturn)) void failed(Ctx *it, u64 why) { it->why = why; __builtin_longjmp(it->jump, 1); }
#define RUN long dough_run(Ctx *c) { if (__builtin_setjmp(c->jump)) return c->why; whole(c); return 0; }
#else
typedef struct { u64 error, value; } Result;
static __attribute__((cold, noinline)) Result failed(Ctx *c, u64 why) { (void)c; return (Result){why, 0}; }
#define RUN long dough_run(Ctx *c) { return whole(c).error; }
#endif
#else
#define OFFSET(p) (u32)(u64)(p)
static __attribute__((cold, noinline, noreturn)) CC void failed(Ctx *it, u64 why) {
  it->why = why;
#ifdef MODE_global
  __builtin_trap();
#else
  __builtin_longjmp(it->jump, 1);
#endif
}
#if defined(MODE_memory)
typedef u64 Result;
#define BYTE(k) c->cur[k]
#define SAVE()
#define RESTORE()
#define RUN long dough_run(Ctx *c) { if (__builtin_setjmp(c->jump)) return c->why; whole(c); return 0; }
#else
#define BYTE(k) cur[k]
#define SAVE() (c->cur = cur, c->start = start, c->out = out, c->tok = tok, c->flags = flags)
#define RESTORE() (cur = c->cur, start = c->start, out = c->out, tok = c->tok, flags = c->flags)
#if defined(MODE_regcall)
#ifdef INDEX
typedef struct { const u8 *cur, *start; u8 *out; u64 tok, flags, bits_; const u8 *block; u64 value; } Result;
#define RUN long dough_run(Ctx *it) { ENTER(it); if (__builtin_setjmp(it->jump)) return c->why; whole(it->cur, it->start, it->out, 0, 0, 0, 0 MORE); return 0; }
#else
typedef struct { const u8 *cur, *start; u8 *out; u64 tok, flags; Ctx *c; u64 value; } Result;
#define RUN long dough_run(Ctx *c) { if (__builtin_setjmp(c->jump)) return c->why; whole(c->cur, c->start, c->out, 0, 0, c MORE); return 0; }
#endif
#else
typedef u64 Result;
register const u8 *cur asm("r15"); register const u8 *start asm("r14"); register u64 tok asm("r13"); register u8 *out asm("r12"); register u64 flags asm("r11");
#ifdef INDEX
register u64 bits_ asm("rbx"); register const u8 *block asm("rbp");
#else
register Ctx *c asm("rbx");
#define ENTER(it) c = it
#endif
#define RUN long dough_inner(Ctx *it) { ENTER(it); RESTORE(); whole(); return 0; } asm(".globl dough_run\ndough_run: push %rbx; push %rbp; push %r12; push %r13; push %r14; push %r15; push %rax; call dough_inner; pop %rcx; pop %r15; pop %r14; pop %r13; pop %r12; pop %rbp; pop %rbx; ret");
#endif
#endif
#endif
