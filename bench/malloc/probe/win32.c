#include <windows.h>
#include <psapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define K 1024ull
#define M (K * K)
#define N (64 * M)
#define RUNS 9
static LONG(NTAPI* setInfo)(HANDLE, int, SIZE_T, void*, void*, ULONG);
static PVOID(WINAPI* alloc2)(HANDLE, PVOID, SIZE_T, ULONG, ULONG, void*, ULONG);
static double now(void) { LARGE_INTEGER c, f; QueryPerformanceCounter(&c); QueryPerformanceFrequency(&f); return c.QuadPart * 1e3 / f.QuadPart; }
static int cmp(const void* a, const void* b) { return *(double*)a < *(double*)b ? -1 : 1; }
static double med(double* t) { qsort(t, RUNS, 8, cmp); return t[RUNS / 2]; }
static PROCESS_MEMORY_COUNTERS counters(void) { PROCESS_MEMORY_COUNTERS c; K32GetProcessMemoryInfo((HANDLE)-1, &c, sizeof c); return c; }
static double rss(void) { return counters().WorkingSetSize / 1048576.; }
static void fill(char* p, int v, size_t n) { memset(p, v, n); __asm__ volatile("" ::"r"(p) : "memory"); }
static const char* ways[] = { "nothing", "Prefetch", "PrefetchToWS", "Lock+Unlock", "64K pages" };
static char* base; static int threads, way; static size_t step; static volatile LONG error;
static DWORD WINAPI worker(void* arg)
{
    for (size_t g = (size_t)arg; g < 16; g += threads)
        for (size_t i = 0; i < 4 * M; i += step) {
            char* q = base + g * 4 * M + i; WIN32_MEMORY_RANGE_ENTRY range = { q, step }; ULONG flags = way - 1; LONG s;
            if (i % (512 * K) == 0 && !VirtualAlloc(q, max(step, 512 * K), MEM_COMMIT, PAGE_READWRITE)) return error = GetLastError();
            if ((way == 1 || way == 2) && (s = setInfo((HANDLE)-1, 0, 1, &range, &flags, 4))) error = s;
            if (way == 3 && !(VirtualLock(q, step) && VirtualUnlock(q, step))) error = GetLastError();
            fill(q, 1, step);
        }
    return 0;
}
int main(void)
{
    setvbuf(stdout, 0, _IONBF, 0);
    setInfo = (void*)GetProcAddress(GetModuleHandleA("ntdll.dll"), "NtSetInformationVirtualMemory");
    alloc2 = (void*)GetProcAddress(GetModuleHandleA("kernelbase.dll"), "VirtualAlloc2");
    double t[RUNS], u[RUNS], f = 0; long n = 0;
    const char* states[] = { "fresh", "reset", "resident" };
    for (int s = 0; s < 3; s++) for (threads = 1; threads <= (s ? 1 : 4); threads *= 4) for (step = 16 * K; step <= M; step *= 4) for (way = 0; way < (s || step != 64 * K ? 4 : 5); way++) {
        error = 0;
        for (int r = 0; r < RUNS; r++) {
            base = way == 4 ? alloc2(0, 0, N, MEM_RESERVE | MEM_COMMIT | MEM_LARGE_PAGES | MEM_PHYSICAL, PAGE_READWRITE, 0, 0) : VirtualAlloc(0, N, MEM_RESERVE, PAGE_READWRITE);
            if (!base) { error = GetLastError(); t[r] = u[r] = 0; continue; }
            if (s) fill(VirtualAlloc(base, N, MEM_COMMIT, PAGE_READWRITE), 1, N);
            if (s == 1) { VirtualAlloc(base, N, MEM_RESET, PAGE_READWRITE); VirtualUnlock(base, N); }
            HANDLE ts[4]; n = counters().PageFaultCount; double a = now();
            for (size_t i = 0; i < threads; i++) ts[i] = CreateThread(0, 0, worker, (void*)i, 0, 0);
            WaitForMultipleObjects(threads, ts, 1, INFINITE);
            t[r] = now() - a; n = counters().PageFaultCount - n; a = now();
            VirtualFree(base, N, MEM_DECOMMIT); u[r] = now() - a; VirtualFree(base, 0, MEM_RELEASE);
        }
        double m = med(t);
        printf("fill %-8s threads %d %4zuK %-13s %7.2f ms (min %.2f) decommit %.2f faults %6ld error %lx\n", states[s], threads, (size_t)(step / K), ways[way], m, t[0], med(u), n, error);
    }
    const char* ds[] = { "RESET+Unlock", "Discard", "decommit+commit", "DirtyState+Unlock", "RESET+batch remove" };
    static WIN32_MEMORY_RANGE_ENTRY ranges[8192];
    for (step = 4 * K; step <= 256 * K; step *= 8) for (way = 0; way < 5; way++) {
        error = 0;
        for (int r = 0; r < RUNS; r++) {
            char* p = VirtualAlloc(0, N, MEM_RESERVE | MEM_COMMIT, PAGE_READWRITE); fill(p, 1, N); f = rss(); double a = now(); size_t count = 0; ULONG zero = 0;
            for (char* q = p; q < p + N; q += 2 * step) {
                ranges[count++] = (WIN32_MEMORY_RANGE_ENTRY) { q, step };
                if (way == 0 || way == 4) VirtualAlloc(q, step, MEM_RESET, PAGE_READWRITE);
                if (way == 1) error = DiscardVirtualMemory(q, step);
                if (way == 2) { VirtualFree(q, step, MEM_DECOMMIT); VirtualAlloc(q, step, MEM_COMMIT, PAGE_READWRITE); }
                if (way == 3) error = setInfo((HANDLE)-1, 3, 1, ranges + count - 1, &zero, 4);
                if (way == 0 || way == 3) VirtualUnlock(q, step);
            }
            if (way == 4) error = setInfo((HANDLE)-1, 7, count, ranges, &zero, 4);
            t[r] = now() - a; f -= rss(); a = now(); fill(p, 2, N); u[r] = now() - a; VirtualFree(p, 0, MEM_RELEASE);
        }
        printf("holes %4zuK %-19s %7.2f ms, refill %7.2f ms, gave back %.0f error %lx\n", (size_t)(step / K), ds[way], med(t), med(u), f, error);
    }
    double a = now();
    for (int i = 0; i < 1000; i++) FreeEnvironmentStringsW(GetEnvironmentStringsW());
    printf("environment %.2f us\n", now() - a); a = now();
    for (int i = 0; i < 1000000; i++) now();
    printf("clock %.1f ns\n", now() - a); a = now();
    for (int i = 0; i < 1000000; i++) { void* volatile p = malloc(64); free(p); }
    printf("CRT malloc+free %.1f ns\n", now() - a);
    char* p = VirtualAlloc(0, 512 * M, MEM_RESERVE, PAGE_READWRITE); a = now();
    for (int i = 0; i < 1000; i++) VirtualAlloc(p + i * 512 * K, 512 * K, MEM_COMMIT, PAGE_READWRITE);
    printf("commit 512K %.2f us\n", now() - a);
}
