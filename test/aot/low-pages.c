// LD_PRELOAD=low-pages.so LOW_PAGES=<words> <program>: a kernel that does not know MAP_FIXED_NOREPLACE, as far as the lowest 16 KB of the address space go.
// See low-pages.test.ts. /proc/sys/vm/mmap_min_addr is not there, so the program has to look at those pages itself.
// eopnotsupp, einval: mmap refuses the flag with that error (WSL1 does with EOPNOTSUPP). hint: it ignores the flag, as Linux before 4.17 does.
// min4096, selinux: RHEL 7, where a hint below 64 KB is rounded up to it and vm.mmap_min_addr is 4096. MAP_FIXED maps the other pages there, or SELinux says EACCES.
// killmincore, killmsync: a filter of system calls ends the process there (systemd's @system-service has no mincore). blindmadvise, blindmsync: it says 0 whatever is asked (gVisor, qemu).
// /proc/self/attr/current has a context of SELinux with selinux, and is empty otherwise.
// nomincore: mincore fails with ENOSYS (WSL1). free: everybody may map these pages (vm.mmap_min_addr is 0). taken: the third page is mapped.
// No page is really mapped down there: an access faults whatever is said. LOW_PAGES_LOG=1: each call goes to stderr.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/syscall.h>
#include <unistd.h>

#ifndef MAP_FIXED_NOREPLACE
#define MAP_FIXED_NOREPLACE 0x100000
#endif
#define PAGE 4096ul
#define REACH 16384ul

static unsigned char isMapped[REACH / PAGE];

static int has(const char* word)
{
    const char* words = getenv("LOW_PAGES");
    return words && strstr(words, word);
}
static void say(const char* call, const void* address, const char* result)
{
    if (!getenv("LOW_PAGES_LOG")) return;
    char line[128];
    int n = snprintf(line, sizeof line, "lowpages: %s %lu %s\n", call, (unsigned long)address, result);
    if (n > 0) (void)!write(2, line, n);
}
__attribute__((constructor)) static void begin(void)
{
    if (has("taken")) isMapped[2] = 1;
}
static int isLow(const void* address) { return (uintptr_t)address < REACH; }
static void* rawMap(void* a, size_t l, int p, int f, int fd, off_t o) { return (void*)syscall(SYS_mmap, a, l, p, f, fd, o); }
static void* fail(const char* call, const void* address, int error, const char* result)
{
    say(call, address, result);
    errno = error;
    return MAP_FAILED;
}
static void* take(const char* call, void* address)
{
    unsigned char* page = &isMapped[(uintptr_t)address / PAGE];
    say(call, address, *page ? "REPLACED" : "mapped");
    *page = 1;
    return address;
}

void* mmap(void* address, size_t length, int protection, int flags, int fd, off_t offset)
{
    int isFixed = flags & (MAP_FIXED | MAP_FIXED_NOREPLACE);
    if (!isLow(address) || !isFixed || length != PAGE) return rawMap(address, length, protection, flags, fd, offset);
    int page = (uintptr_t)address / PAGE;
    if (flags & MAP_FIXED) {
        if (has("free") || (has("min4096") && page)) return take("MAP_FIXED", address);
        if (has("selinux") && page) return fail("MAP_FIXED", address, EACCES, "EACCES");
        return fail("MAP_FIXED", address, EPERM, "EPERM");
    }
    if (has("eopnotsupp")) return fail("MAP_FIXED_NOREPLACE", address, EOPNOTSUPP, "EOPNOTSUPP");
    if (has("einval")) return fail("MAP_FIXED_NOREPLACE", address, EINVAL, "EINVAL");
    if (has("hint")) {
        if (has("free") && address && !isMapped[page]) return take("hint", address);
        say("hint", address, "elsewhere");
        return rawMap(has("free") || !address ? NULL : (void*)65536, length, protection, flags & ~MAP_FIXED_NOREPLACE, fd, offset);
    }
    if (has("selinux") && page) return fail("MAP_FIXED_NOREPLACE", address, EACCES, "EACCES");
    if (isMapped[page]) return fail("MAP_FIXED_NOREPLACE", address, EEXIST, "EEXIST");
    if (has("free")) return take("MAP_FIXED_NOREPLACE", address);
    return fail("MAP_FIXED_NOREPLACE", address, EPERM, "EPERM");
}
#if defined(__GLIBC__)
void* mmap64(void* a, size_t l, int p, int f, int fd, off_t o) { return mmap(a, l, p, f, fd, o); }
#endif

int mincore(void* address, size_t length, unsigned char* vector)
{
    if (has("killmincore")) raise(SIGSYS);
    if (!isLow(address)) return syscall(SYS_mincore, address, length, vector);
    if (has("nomincore")) return fail("mincore", address, ENOSYS, "ENOSYS") == MAP_FAILED ? -1 : 0;
    if (!isMapped[(uintptr_t)address / PAGE]) return fail("mincore", address, ENOMEM, "ENOMEM") == MAP_FAILED ? -1 : 0;
    say("mincore", address, "0");
    return 0;
}
int madvise(void* address, size_t length, int advice)
{
    if (!isLow(address)) return syscall(SYS_madvise, address, length, advice);
    if (!has("blindmadvise") && !isMapped[(uintptr_t)address / PAGE]) return fail("madvise", address, ENOMEM, "ENOMEM") == MAP_FAILED ? -1 : 0;
    say("madvise", address, "0");
    return 0;
}
int msync(void* address, size_t length, int flags)
{
    if (has("killmsync")) raise(SIGSYS);
    if (!isLow(address) || (!has("blindmsync") && !isMapped[(uintptr_t)address / PAGE])) return syscall(SYS_msync, address, length, flags);
    say("msync", address, "0");
    return 0;
}

static int openOrImitate(const char* path, int flags, int mode)
{
    if (strcmp(path, "/proc/self/attr/current")) return syscall(SYS_openat, AT_FDCWD, path, flags, mode);
    static const char context[] = "system_u:system_r:unconfined_service_t:s0";
    int ends[2];
    if (pipe(ends)) return -1;
    if (has("selinux")) (void)!write(ends[1], context, sizeof context);
    close(ends[1]);
    return ends[0];
}
#define OPEN(name) \
    int name(const char* path, int flags, ...) \
    { \
        va_list rest; \
        va_start(rest, flags); \
        int mode = (flags & O_CREAT) || (flags & O_TMPFILE) == O_TMPFILE ? va_arg(rest, int) : 0; \
        va_end(rest); \
        return openOrImitate(path, flags, mode); \
    }
OPEN(open)
#if defined(__GLIBC__)
OPEN(open64)
int __open_2(const char* path, int flags) { return openOrImitate(path, flags, 0); }
int __open64_2(const char* path, int flags) { return openOrImitate(path, flags, 0); }
#endif

FILE* fopen(const char* path, const char* mode)
{
    static FILE* (*real)(const char*, const char*);
    if (!real) real = dlsym(RTLD_NEXT, "fopen");
    if (!strcmp(path, "/proc/sys/vm/mmap_min_addr")) {
        errno = ENOENT;
        return NULL;
    }
    return real(path, mode);
}
#if defined(__GLIBC__)
FILE* fopen64(const char* path, const char* mode) { return fopen(path, mode); }
#endif
