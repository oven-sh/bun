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

static const char* ways[] = { "reserve", "reserve+commit", "commit,decommit", "64K reserve", "64K reserve (VA2)", "64K reserve+commit", "64K commit,decommit" };
static char* get(int way)
{
    DWORD kind = MEM_RESERVE | (way >= 3 ? MEM_LARGE_PAGES | MEM_PHYSICAL : 0) | (way == 1 || way == 2 || way >= 5 ? MEM_COMMIT : 0);
    char* p = way >= 4 ? alloc2(0, 0, N, kind, PAGE_READWRITE, 0, 0) : VirtualAlloc(0, N, kind, PAGE_READWRITE);
    if (p && (way == 2 || way == 6) && !VirtualFree(p, N, MEM_DECOMMIT)) return 0;
    for (size_t i = 0; p && i < N; i += 512 * K) if (!VirtualAlloc(p + i, 512 * K, MEM_COMMIT, PAGE_READWRITE)) return 0;
    return p;
}
int main(void)
{
    setvbuf(stdout, 0, _IONBF, 0);
    alloc2 = (void*)GetProcAddress(GetModuleHandleA("kernelbase.dll"), "VirtualAlloc2");
    for (int way = 0; way < 7; way++) {
        double t[RUNS]; char* p = get(way);
        if (!p) { printf("%s: error %lu\n", ways[way], GetLastError()); continue; }
        printf("%-20s", ways[way]);
        for (size_t touched = 4 * K; touched <= 16 * K; touched *= 2) {
            double f = rss();
            for (size_t i = 0; i < N; i += 64 * K) fill(p + i, 1, touched);
            printf(" %zuK of each 64K: %.0f MiB,", (size_t)(touched / K), rss() - f); VirtualFree(p, 0, MEM_RELEASE); p = get(way);
        }
        for (int r = 0; r < RUNS; r++) { double a = now(); for (size_t i = 0; i < N; i += 64 * K) fill(p + i, 1, 64 * K); t[r] = now() - a; VirtualFree(p, 0, MEM_RELEASE); p = get(way); }
        fill(p, 1, N); double f = rss(); int ok = 1;
        for (size_t i = 0; i < N; i += 64 * K) { ok &= !!VirtualAlloc(p + i, 32 * K, MEM_RESET, PAGE_READWRITE); VirtualUnlock(p + i, 32 * K); }
        printf(" fill %.2f ms, holes ok %d gave back %.0f of 32\n", med(t), ok, f - rss()); VirtualFree(p, 0, MEM_RELEASE);
    }
}
