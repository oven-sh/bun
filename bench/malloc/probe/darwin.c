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
static char* base; static int threads, advised;
static void* worker(void* arg)
{
    for (size_t g = (size_t)arg; g < 32; g += threads)
        for (size_t i = 0; i < 4 * M; i += 64 * K) {
            if (advised) madvise(base + g * 4 * M + i, 64 * K, MADV_WILLNEED);
            fill(base + g * 4 * M + i, 1, 64 * K);
        }
    return 0;
}
static int regions(char* p, size_t n)
{
    int count = 0;
    for (mach_vm_address_t a = (mach_vm_address_t)p; a < (mach_vm_address_t)p + n; count++) {
        mach_vm_size_t s; vm_region_top_info_data_t i; mach_msg_type_number_t c = VM_REGION_TOP_INFO_COUNT; mach_port_t o;
        if (mach_vm_region(mach_task_self(), &a, &s, VM_REGION_TOP_INFO, (vm_region_info_t)&i, &c, &o)) break;
        a += s;
    }
    return count;
}
int main(void)
{
    P = getpagesize();
    setvbuf(stdout, 0, _IOLBF, 0);
    double t[RUNS], f = 0; long n = 0; int e;
    const char* ways[] = { "nothing", "WILLNEED", "REUSE", "REUSE+WILLNEED", "mlock" };
    for (int s = 0; s < 3; s++) for (size_t step = 64 * K; step <= M; step *= 16) for (int w = 0; w < 5; w++) {
        e = 0;
        for (int r = 0; r < RUNS; r++) {
            double f0 = foot(); char* p = prepare(s); n = faults(); double a = now();
            for (char* q = p; q < p + N; q += step) {
                if ((w & 2) && madvise(q, step, MADV_FREE_REUSE)) e = errno;
                if ((w & 1) && madvise(q, step, MADV_WILLNEED)) e = errno;
                if (w == 4 && (mlock(q, step) || munlock(q, step))) e = errno;
                fill(q, 2, step);
            }
            t[r] = now() - a; n = faults() - n; f = foot() - f0; munmap(p, 128 * M);
        }
        double m = med(t);
        printf("fill %-8s %4zuK %-15s %7.2f ms (min %.2f) faults %6ld footprint %.0f errno %d\n", states[s], step / K, ways[w], m, t[0], n, f, e);
    }
    const char* zs[] = { "memset", "MADV_ZERO", "mincore+memset", "mmap+munmap" };
    for (int s = 0; s < 4; s++) for (int w = 0; w < 4; w++) {
        double u[RUNS]; e = 0;
        for (int r = 0; r < RUNS; r++) {
            double f0 = foot(); char* p = prepare(s); double a = now(); char* to[64];
            for (int i = 0; i < 64; i++) {
                char* q = to[i] = p + i * M; char v[256];
                if (w == 0) fill(q, 0, M);
                if (w == 1 && madvise(q, M, ZERO)) e = errno;
                if (w == 2) { mincore(q, M, v); for (size_t j = 0; j < M / P; j++) if (v[j] & 1) fill(q + j * P, 0, P); }
                if (w == 3) to[i] = map(M);
            }
            t[r] = now() - a; f = foot() - f0; a = now();
            for (int i = 0; i < 64; i++) { fill(to[i], 3, M); if (w == 3) munmap(to[i], M); }
            u[r] = now() - a; munmap(p, 128 * M);
        }
        printf("zero %-8s %-15s %7.2f ms, then fill %7.2f ms, footprint %.0f errno %d\n", states[s], zs[w], med(t), med(u), f, e);
    }
    { char* p = prepare(2); char v[1024]; double a = now();
      for (int i = 0; i < 2000; i++) mincore(p + i * P, P, v);
      printf("mincore of a page %.2f us\n", (now() - a) / 2); a = now();
      for (int i = 0; i < 16; i++) mincore(p + i * 4 * M, 4 * M, v);
      printf("mincore of 64M %.2f ms\n", now() - a); a = now();
      for (int i = 0; i < 16; i++) madvise(p + i * 4 * M, 4 * M, MADV_FREE_REUSABLE);
      printf("REUSABLE of 64M %.2f ms\n", now() - a); munmap(p, 128 * M);
      for (int order = 0; order < 2; order++) {
        double f0 = foot(); p = prepare(2); a = now();
        for (int i = 0; i < 16; i++) { madvise(p + i * 4 * M, 4 * M, order ? ZERO : MADV_FREE_REUSABLE); madvise(p + i * 4 * M, 4 * M, order ? MADV_FREE_REUSABLE : ZERO); }
        a = now() - a; f = foot() - f0;
        printf("%s %.2f ms footprint %.0f byte %d\n", order ? "ZERO,REUSABLE" : "REUSABLE,ZERO", a, f, p[M]); munmap(p, 128 * M); } }
    const char* cs[] = { "memcpy", "WILLNEED+memcpy", "vm_copy", "vm_remap" };
    for (int s = 0; s < 3; s += 2) for (int w = 0; w < 4; w++) {
        double u[RUNS];
        for (int r = 0; r < RUNS; r++) {
            double f0 = foot(); char *p = prepare(2), *q = prepare(s); double a = now();
            if (w == 1) madvise(q, N, MADV_WILLNEED);
            if (w < 2) memcpy(q, p, N);
            if (w == 2) mach_vm_copy(mach_task_self(), (mach_vm_address_t)p, N, (mach_vm_address_t)q);
            if (w == 3) { mach_vm_address_t to = (mach_vm_address_t)q; vm_prot_t c, m; mach_vm_remap(mach_task_self(), &to, N, 0, VM_FLAGS_FIXED | VM_FLAGS_OVERWRITE, mach_task_self(), (mach_vm_address_t)p, 1, &c, &m, VM_INHERIT_COPY); }
            t[r] = now() - a; a = now(); fill(q, 2, N); fill(p, 3, N); u[r] = now() - a;
            madvise(p, N, MADV_FREE_REUSABLE); madvise(q, N, MADV_FREE_REUSABLE); f = foot() - f0;
            munmap(p, 128 * M); munmap(q, 128 * M);
        }
        printf("move to %-8s %-16s %7.2f ms, then write both %7.2f ms, footprint after purge %.0f\n", states[s], cs[w], med(t), med(u), f);
    }
    const char* ss[] = { "one mapping", "mmap each 4M", "behavior split", "inherit split" };
    for (threads = 1; threads <= 8; threads *= 2) for (advised = 0; advised < 2; advised++) for (int w = 0; w < 4; w++) {
        double u[RUNS]; int count = 0;
        for (int r = 0; r < RUNS; r++) {
            double f0 = foot(); base = map(128 * M); double a = now();
            for (int g = 0; g < 32; g++) {
                char* q = base + g * 4 * M;
                if (w == 1) mmap(q, 4 * M, 3, MAP_ANON | MAP_PRIVATE | MAP_FIXED, (240u + g % 2) << 24, 0);
                if (w == 2 && g % 2) madvise(q, 4 * M, MADV_NORMAL);
                if (w == 3 && g % 2) minherit(q, 4 * M, VM_INHERIT_COPY);
            }
            u[r] = now() - a; pthread_t ts[8]; a = now();
            for (long i = 0; i < threads; i++) pthread_create(ts + i, 0, worker, (void*)i);
            for (int i = 0; i < threads; i++) pthread_join(ts[i], 0);
            t[r] = now() - a; count = regions(base, 128 * M);
            for (int g = 0; g < 128; g++) madvise(base + g * M, M, MADV_FREE_REUSABLE);
            f = foot() - f0; munmap(base, 128 * M);
        }
        printf("threads %d willneed %d %-15s %7.2f ms, setup %.3f ms, regions %d, footprint after purge %.0f\n", threads, advised, ss[w], med(t), med(u), count, f);
    }
    { double a = now(); struct timespec s;
      for (int i = 0; i < 1000000; i++) clock_gettime(CLOCK_MONOTONIC, &s);
      printf("CLOCK_MONOTONIC %.1f ns\n", now() - a); a = now();
      for (int i = 0; i < 1000000; i++) mach_absolute_time();
      printf("mach_absolute_time %.1f ns\n", now() - a); a = now();
      for (int i = 0; i < 10000; i++) { char* p = map(M + 2 * P); munmap(p, P); munmap(p + P + M, P); munmap(p + P, M); }
      printf("mmap+trim %.2f us\n", (now() - a) / 10); a = now();
      for (int i = 0; i < 10000; i++) { mach_vm_address_t p = 0; mach_vm_map(mach_task_self(), &p, M, 65535, VM_FLAGS_ANYWHERE, 0, 0, 0, 3, 7, VM_INHERIT_COPY); munmap((void*)p, M); }
      printf("mach_vm_map %.2f us\n", (now() - a) / 10); }
    { double f0 = foot(); char* p = prepare(2); if (!fork()) _exit(0); wait(0);
      e = madvise(p, M, ZERO) ? errno : 0; printf("after fork: ZERO errno %d byte %d\n", e, p[P]);
      p[2 * M] = 5; e = madvise(p + 2 * M, M, ZERO) ? errno : 0; printf("after fork and write: ZERO errno %d bytes %d %d\n", e, p[2 * M], p[2 * M + 8 * P]);
      madvise(p, N, MADV_FREE_REUSABLE); printf("after fork and purge: footprint %.0f\n", foot() - f0); }
}
