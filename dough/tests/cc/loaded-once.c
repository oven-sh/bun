// What has been loaded once stays what it is. The page changes after each instruction that touches it.
#define _GNU_SOURCE
#include <signal.h>
#include <sys/mman.h>
#include <ucontext.h>
typedef unsigned char u8; typedef unsigned long u64;
typedef struct { u64 a[40]; } Large;
typedef struct { union { struct { unsigned a, b; } x; struct { u8 a, b; } y; } u; u8 tag; } Either;
static u8* page; static u64 state = 1; static int wrong;
static void let(int n, siginfo_t* i, void* c) { mprotect(page, 4096, 3), ((ucontext_t*)c)->uc_mcontext.gregs[REG_EFL] |= 256; }
static void shut(int n, siginfo_t* i, void* c) {
    for (int k = 0; k < 4096; k += 8) *(u64*)(page + k) = state = state * 6364136223846793005ul + 1442695040888963407ul;
    mprotect(page, 4096, 0), ((ucontext_t*)c)->uc_mcontext.gregs[REG_EFL] &= ~256;
}
#define APART static __attribute__((noinline))
APART void same(u64 a, u64 b) { wrong += a != b; }
APART u64 seventh(const Large* it) { __asm__ volatile("" :: "r"(it) : "memory"); return it->a[7]; }
APART void copied(const Large* p) { Large v = *p; same(v.a[7], seventh(&v)); }
APART void twice(const Large* p, int n) { Large v = *p, w = v; for (int i = 0; i < n; i++) same(v.a[39], w.a[39]); }
APART void cases(const Either* p) { Either v = *p; if (v.tag & 1) { Either w = v; same(v.u.x.b, w.u.x.b), same(w.tag & 1, 1); } else same(v.u.y.b, v.u.y.b + (v.tag & 1)); }
#define WIDTHS(name, step) APART void name(const u8* p, int n) { static u8 a[70]; static u64 b[70]; unsigned sum = 0; \
    for (int i = 0; i < n; i++) { u8 x = p[i * step]; a[i] = x, b[i] = x < 90 ? x : 90, sum += x; } \
    for (volatile int i = 0; i < n; i++) same(b[i], a[i] < 90 ? a[i] : 90), sum -= a[i]; same(sum, 0); }
WIDTHS(dense, 1) WIDTHS(pairs, 2) WIDTHS(triples, 3)
APART __attribute__((target("bmi2"))) void operand(const u64* p) { u64 x = *p; same(__builtin_ia32_pext_di(~0ul, x) + 1, 1ul << __builtin_popcountl(x)); }
int main(void) {
    page = mmap(0, 4096, 0, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    sigaction(SIGSEGV, &(struct sigaction){ .sa_sigaction = let, .sa_flags = SA_SIGINFO }, 0);
    sigaction(SIGTRAP, &(struct sigaction){ .sa_sigaction = shut, .sa_flags = SA_SIGINFO }, 0);
    for (int n = 0; n < 70; n += 3) {
        copied((void*)page), twice((void*)page, n & 3), cases((void*)page), dense(page, n), pairs(page, n), triples(page, n);
        if (__builtin_cpu_supports("bmi2")) operand((void*)page);
    }
    return wrong != 0;
}
