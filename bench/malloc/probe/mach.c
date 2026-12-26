#include <errno.h>
#include <mach/mach.h>
#include <mach/mach_time.h>
#include <mach/mach_vm.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#define K 1024ul
#define M (K * K)
#define N (64 * M)
#define RUNS 9
#define ZERO 11
static size_t P;
static double now(void) { return clock_gettime_nsec_np(CLOCK_UPTIME_RAW) / 1e6; }
static int cmp(const void* a, const void* b) { return *(double*)a < *(double*)b ? -1 : 1; }
static double med(double* t) { qsort(t, RUNS, 8, cmp); return t[RUNS / 2]; }
static char* map(size_t n) { return mmap(0, n, 3, MAP_ANON | MAP_PRIVATE, 240u << 24, 0); }
static double foot(void) { task_vm_info_data_t i; mach_msg_type_number_t c = TASK_VM_INFO_COUNT; task_info(mach_task_self(), TASK_VM_INFO, (task_info_t)&i, &c); return i.phys_footprint / 1048576.; }
static long faults(void) { task_events_info_data_t i; mach_msg_type_number_t c = TASK_EVENTS_INFO_COUNT; task_info(mach_task_self(), TASK_EVENTS_INFO, (task_info_t)&i, &c); return i.faults; }
static void fill(char* p, int v, size_t n) { memset(p, v, n); __asm__ volatile("" ::"r"(p) : "memory"); }
static const char* states[] = { "fresh", "reusable", "resident", "sparse" };
static char* prepare(int state)
{
    char* p = map(128 * M);
    p[127 * M] = 1;
    if (state == 1 || state == 2) fill(p, 1, N);
    if (state == 1) for (size_t i = 0; i < N; i += 4 * M) madvise(p + i, 4 * M, MADV_FREE_REUSABLE);
    if (state == 3) for (size_t i = 0; i < N; i += M) p[i] = 1;
    return p;
}
#include <dlfcn.h>
#include <stdatomic.h>
#include <sys/sysctl.h>
#define ME mach_task_self()
typedef mach_vm_address_t A;
static int error;
static char* remap(char* to, char* from, size_t n, int copy)
{
    A a = (A)to; vm_prot_t c, m;
    error |= mach_vm_remap(ME, &a, n, 0, to ? VM_FLAGS_FIXED | VM_FLAGS_OVERWRITE : VM_FLAGS_ANYWHERE, ME, (A)from, copy, &c, &m, VM_INHERIT_COPY);
    return (char*)a;
}
static void readAll(char* p, size_t n) { for (size_t i = 0; i < n; i += 64) (void)((volatile char*)p)[i]; }
int __ulock_wait(unsigned, void*, uint64_t, unsigned);
int __ulock_wake(unsigned, void*, uint64_t);
static _Atomic unsigned word, stop; static int op;
static void lock(void)
{
    unsigned me = pthread_mach_thread_np(pthread_self()) | 1;
    for (int spins = 0;; spins++) {
        unsigned s = word;
        if (!s) { if (atomic_compare_exchange_strong(&word, &s, me)) return; }
        else if (spins > 100 && atomic_compare_exchange_strong(&word, &s, s & ~1)) { __ulock_wait(op, &word, s & ~1, 0); me &= ~1; }
    }
}
static void unlock(void) { if (!(atomic_exchange(&word, 0) & 1)) __ulock_wake(op, &word, 0); }
static void work(int n) { for (volatile int i = 0; i < n; i++) { } }
static void* low(void* _) { pthread_set_qos_class_self_np(QOS_CLASS_UTILITY, 0); while (!stop) { lock(); work(2000); unlock(); work(2000); } return 0; }
static void* busy(void* _) { while (!stop) { } return 0; }
int main(void)
{
    P = getpagesize();
    setvbuf(stdout, 0, _IOLBF, 0);
    alarm(200);
    system("sysctl kern.hv_vmm_present");
    double t[RUNS], u[RUNS], v[RUNS], f = 0;
    const char* gs[] = { "memcpy fresh", "WILLNEED+memcpy", "memcpy resident", "remap move", "remap COW", "vm_copy", "move+WILLNEED" };
    for (size_t n = M; n <= 64 * M; n *= 8) for (int w = 0; w < 7; w++) {
        error = 0;
        for (int r = 0; r < RUNS; r++) {
            char *p = map(n), *q = map(2 * n); fill(p, 1, n);
            if (w == 2) fill(q, 1, n);
            double a = now();
            if (w == 1) madvise(q, n, MADV_WILLNEED);
            if (w < 3) memcpy(q, p, n);
            else if (w == 5) mach_vm_copy(ME, (A)p, n, (A)q);
            else remap(q, p, n, w == 4);
            if (w >= 3) munmap(p, n);
            if (w == 6) madvise(q, n, MADV_WILLNEED);
            t[r] = now() - a; a = now(); readAll(q, n); u[r] = now() - a; a = now(); fill(q, 2, n); v[r] = now() - a;
            if (w < 3) munmap(p, n);
            munmap(q, 2 * n);
        }
        printf("grow %2zuM %-16s move %.3f read %.3f write %.3f ms error %d\n", n / M, gs[w], med(t), med(u), med(v), error);
    }
    const char* as[] = { "memcpy", "remap COW", "remap swap" };
    for (int w = 0; w < 3; w++) {
        double g = 0; error = 0;
        for (int r = 0; r < RUNS; r++) {
            double f0 = foot(); char *all = map(128 * M), *p = all + 32 * M, *q = all + 80 * M; size_t n = 32 * M; fill(all, 1, 64 * M);
            double a = now();
            if (w == 0) memcpy(q, p, n);
            if (w == 1) remap(q, p, n, 1);
            if (w == 2) { char* spare = remap(0, q, n, 0); remap(q, p, n, 0); remap(p, spare, n, 0); munmap(spare, n); }
            t[r] = now() - a; a = now(); readAll(q, n); u[r] = now() - a; a = now(); fill(all, 2, 128 * M); v[r] = now() - a; g = foot() - f0;
            madvise(all, 128 * M, MADV_FREE_REUSABLE); f = foot() - f0; munmap(all, 128 * M);
        }
        printf("in arena 32M %-11s move %.3f read %.3f fill arena %.3f ms footprint %.0f after purge %.0f error %d\n", as[w], med(t), med(u), med(v), g, f, error);
    }
    const char* ps[] = { "mincore+memset+REUSABLE", "ZERO+REUSABLE", "behavior_set both", "purgable EMPTY", "vm_map OVERWRITE" };
    for (int w = 0; w < 5; w++) {
        double g = 0; error = 0;
        for (int r = 0; r < RUNS; r++) {
            double f0 = foot(); char* p = map(N); char vec[1024];
            for (int i = 0; i < 16 && w >= 3; i++) { A a = (A)p + i * 4 * M; error |= mach_vm_map(ME, &a, 4 * M, 0, VM_FLAGS_OVERWRITE | (240u + i % 2) << 24 | (w == 3 ? VM_FLAGS_PURGABLE : 0), 0, 0, 0, 3, 7, VM_INHERIT_COPY); }
            double s = now(); fill(p, 1, N); v[r] = now() - s; s = now();
            for (int i = 0; i < 16; i++) {
                char* q = p + i * 4 * M; A a = (A)q; int state = VM_PURGABLE_EMPTY;
                if (w == 0) { mincore(q, 4 * M, vec); fill(q, 0, 4 * M); }
                if (w == 1) error |= madvise(q, 4 * M, ZERO);
                if (w < 2) madvise(q, 4 * M, MADV_FREE_REUSABLE);
                if (w == 2) error |= mach_vm_behavior_set(ME, a, 4 * M, 12) | mach_vm_behavior_set(ME, a, 4 * M, VM_BEHAVIOR_REUSABLE);
                if (w == 3) { error |= mach_vm_purgable_control(ME, a, VM_PURGABLE_SET_STATE, &state); state = VM_PURGABLE_NONVOLATILE; mach_vm_purgable_control(ME, a, VM_PURGABLE_SET_STATE, &state); }
                if (w == 4) error |= mach_vm_map(ME, &a, 4 * M, 0, VM_FLAGS_OVERWRITE | (240u + i % 2) << 24, 0, 0, 0, 3, 7, VM_INHERIT_COPY);
            }
            t[r] = now() - s; f = foot() - f0; s = now(); fill(p, 2, N); u[r] = now() - s; g = foot() - f0; munmap(p, N);
        }
        printf("purge 64M %-24s first fill %.2f purge %.2f refill %.2f ms footprint %.0f refilled %.0f error %d\n", ps[w], med(v), med(t), med(u), f, g, error);
    }
    { char* p = prepare(2); int d[1024]; double a = now();
      for (int i = 0; i < 16; i++) { mach_vm_size_t c = 4 * M / P; mach_vm_page_range_query(ME, (A)p + i * 4 * M, 4 * M, (A)d, &c); }
      printf("page_range_query of 64M %.2f ms\n", now() - a); munmap(p, 128 * M); }
#ifdef __arm64__
    { A p = 0; printf("superpage error %d\n", mach_vm_allocate(ME, &p, 2 * M, VM_FLAGS_ANYWHERE | VM_FLAGS_SUPERPAGE_SIZE_2MB)); }
#endif
    { int (*ring)(void**, unsigned, unsigned) = dlsym(RTLD_DEFAULT, "mach_vm_reclaim_ring_allocate"); void* r;
      if (ring) { int e = ring(&r, 512, 512); printf("reclaim ring %x %s\n", e, mach_error_string(e)); } else puts("no reclaim ring"); }
    for (int round = 0; round < 4; round++) {
        op = 1 + round % 2; stop = 0; int n = sysconf(_SC_NPROCESSORS_ONLN) + 1, count = 0; pthread_t ts[n]; double worst = 0, sum = 0;
        for (int i = 0; i < n; i++) pthread_create(ts + i, 0, i ? busy : low, 0);
        for (double end = now() + 500; now() < end; count++) { usleep(200); double a = now(); lock(); a = now() - a; unlock(); sum += a; if (a > worst) worst = a; }
        stop = 1;
        for (int i = 0; i < n; i++) pthread_join(ts[i], 0);
        printf("lock %s mean %.3f worst %.3f ms\n", op == 1 ? "COMPARE_AND_WAIT" : "UNFAIR_LOCK", sum / count, worst);
    }
}
