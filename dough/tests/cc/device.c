// A page that counts: each access to what is volatile happens once, and in its turn.
#define _GNU_SOURCE
#include <signal.h>
#include <sys/mman.h>
#include <ucontext.h>
#define APART __attribute__((noinline)) static
#define FLAGS(c) ((ucontext_t*)(c))->uc_mcontext.gregs[REG_EFL]
static char* page;
static volatile long count, trail;
static long plain;
static void fault(int s, siginfo_t* info, void* c) {
    long at = ((char*)info->si_addr - page) / 8;
    mprotect(page, 4096, PROT_READ | PROT_WRITE);
    trail = trail * 10 + at;
    ((long*)page)[at] = ++count;
    FLAGS(c) |= 0x100;
}
static void step(int s, siginfo_t* info, void* c) { mprotect(page, 4096, PROT_NONE), FLAGS(c) &= ~0x100; }
APART void note(void) { __asm__ volatile("" ::: "memory"); }
APART long waits(volatile long* d) { long n = 0; while (d[1] < 5) n++; return n; }
APART long gathers(volatile long* d, long most) { while (most > d[2]) plain += 3; return plain; }
APART long both(volatile long* d) { long a = d[1], b = d[2]; if (a < b) note(); return 7; }
APART long turned(volatile long* d) { long a = d[1], b = d[2]; if (b < a) note(); return 8; }
APART long first(volatile long* d) { long a = d[1], b = d[2]; if (a < 9) note(); return b; }
APART long ahead(volatile long* d) { long a = d[1]; d[2] = 4; if (a < 9) note(); return 6; }
APART long kept(volatile long* d, long x) { long a = d[3]; if (a > x) return a; note(); return -a; }
APART long told(volatile long* d, long x) { int c = d[3] < x; if (c) note(); return c; }
APART long chosen(volatile long* d, long x) { return d[4] < x ? x * 3 : x + 5; }
APART long never(volatile unsigned char* d) { if (d[8] == 300) return 1; note(); return 2; }
APART long narrow(volatile signed char* d, int x) { if (d[16] < x) note(); if (d[24] == -1) note(); if (d[32] < 2) note(); return 3; }
APART long half(volatile unsigned short* d) { if (d[4] > 40000) return 4; note(); return 5; }
APART long bit(volatile long* d) { if (d[5] & 1) note(); if (d[6] & 0x100) note(); return 9; }
APART long same(volatile long* d) { long a = d[1]; if (a == d[1]) return 0; note(); return 1; }
APART long beside(volatile long* d, const long* p) { long a = d[1], b = *p; if (a < b) note(); return *p; }
#define IS(call, result, order) (count = trail = 0, (call) == (result) && trail == (order))
int main(void) {
    page = mmap(0, 4096, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    sigaction(SIGSEGV, &(struct sigaction){ .sa_sigaction = fault, .sa_flags = SA_SIGINFO }, 0);
    sigaction(SIGTRAP, &(struct sigaction){ .sa_sigaction = step, .sa_flags = SA_SIGINFO }, 0);
    void* d = page;
    long two = 2;
    if (!IS(waits(d), 4, 11111) || !IS(gathers(d, 3), 6, 222) || !IS(both(d), 7, 12) || !IS(turned(d), 8, 12)) return 1;
    if (!IS(first(d), 2, 12) || !IS(ahead(d), 6, 12) || !IS(kept(d, 0), 1, 3) || !IS(kept(d, 1), -1, 3)) return 2;
    if (!IS(told(d, 2), 1, 3) || !IS(chosen(d, 2), 6, 4) || !IS(never(d), 2, 1) || !IS(narrow(d, 5), 3, 234)) return 3;
    return !IS(half(d), 5, 1) || !IS(bit(d), 9, 56) || !IS(same(d), 1, 11) || !IS(beside(d, &two), 2, 1) ? 4 : 0;
}
