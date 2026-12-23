// Preloaded, this treats the fixed addresses of a static program as a kernel would whose pages have SIZE bytes.
// It aborts for a call that such a kernel would refuse. The engine and the allocator learn the size in other ways.
#define _GNU_SOURCE
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <sys/syscall.h>
#include <unistd.h>

int getpagesize(void) { return SIZE; }

static size_t rounded(const char* call, void* at, size_t size, size_t offset)
{
    if ((size_t)at < FIRST || (size_t)at > 1ul << 32)
        return size;
    if (((size_t)at | offset) % SIZE)
        dprintf(2, "%s of %p is not aligned\n", call, at), abort();
    return (size + SIZE - 1) & -SIZE;
}
void* mmap(void* at, size_t size, int rights, int flags, int fd, off_t offset)
{
    return (void*)syscall(SYS_mmap, at, rounded("mmap", at, size, offset), rights, flags, fd, offset);
}
void* mmap64(void*, size_t, int, int, int, off64_t) __attribute__((alias("mmap")));
void* mremap(void* from, size_t before, size_t size, int flags, ...)
{
    va_list rest;
    va_start(rest, flags);
    void* to = flags & MREMAP_FIXED ? va_arg(rest, void*) : 0;
    va_end(rest);
    return (void*)syscall(SYS_mremap, from, before, rounded("mremap", to, size, 0), flags, to);
}
int mprotect(void* at, size_t size, int rights) { return syscall(SYS_mprotect, at, rounded("mprotect", at, size, 0), rights); }
int madvise(void* at, size_t size, int advice)
{
    if (advice == MADV_HUGEPAGE && size >= SIZE / 8 * SIZE && getenv("REPORTS_HUGE_PAGES"))
        dprintf(2, "%zu MB are to be in huge pages\n", size >> 20);
    return syscall(SYS_madvise, at, rounded("madvise", at, size, 0), advice);
}
