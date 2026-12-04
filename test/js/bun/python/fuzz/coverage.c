// Linked into the reference implementation: reports edges like src/jsc/bindings/FuzzilliREPRL.cpp.
#include <fcntl.h>
#include <stdint.h>
#include <stdlib.h>
#include <sys/mman.h>

static struct { uint32_t count; uint8_t edges[]; }* shared;
static uint32_t *first, *last;

__attribute__((visibility("default"))) void _Py_ResetCoverage(void)
{
    for (uint32_t* guard = first; guard < last; ++guard)
        *guard = guard - first + 1;
}

__attribute__((visibility("default"))) void __sanitizer_cov_trace_pc_guard_init(uint32_t* start, uint32_t* stop)
{
    const char* key = getenv("SHM_ID");
    if (first || !key)
        return;
    shared = mmap(0, 0x200000, PROT_READ | PROT_WRITE, MAP_SHARED, shm_open(key, O_RDWR, 0600), 0);
    shared->count = (last = stop) - (first = start);
}

__attribute__((visibility("default"))) void __sanitizer_cov_trace_pc_guard(uint32_t* guard)
{
    uint32_t index = *guard;
    if (index)
        shared->edges[index / 8] |= 1 << index % 8, *guard = 0;
}
