// LD_PRELOAD=place-code.so <program>: answers the first PLACE_CODE_CALLS requests to map a file at an address from PLACE_CODE_LOW up to PLACE_CODE_HIGH
// as a kernel does that finds something there. WSL1 refuses (ENOMEM), Linux maps elsewhere (MOVED). mremap(MREMAP_DONTUNMAP) is refused as WSL1 refuses it.
// Each such request is said on stderr. See place-code.test.ts.
#define _GNU_SOURCE
#include <errno.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/syscall.h>
#include <unistd.h>

static void say(const char* what, unsigned long address)
{
    char line[96];
    int n = snprintf(line, sizeof line, "placecode: %s %lx\n", what, address);
    if (n > 0) (void)!write(2, line, n);
}

static unsigned long number(const char* name, unsigned long otherwise)
{
    const char* text = getenv(name);
    return text ? strtoul(text, NULL, 0) : otherwise;
}

__attribute__((constructor)) static void begin(void)
{
    (void)!write(2, "placecode: ready\n", 17);
}

void* mmap(void* address, size_t length, int protection, int flags, int fd, off_t offset)
{
    uintptr_t start = (uintptr_t)address;
    if (address && fd >= 0 && !(flags & (MAP_FIXED | 0x100000)) && start >= number("PLACE_CODE_LOW", 0) && start < number("PLACE_CODE_HIGH", ~0ul)) {
        static unsigned long calls;
        if (__atomic_fetch_add(&calls, 1, __ATOMIC_RELAXED) < number("PLACE_CODE_CALLS", 0)) {
            const char* how = getenv("PLACE_CODE_ANSWER");
            say("refused", 0);
            if (how && !strcmp(how, "MOVED")) return (void*)syscall(SYS_mmap, NULL, length, protection, flags, fd, offset);
            errno = how && !strcmp(how, "EEXIST") ? EEXIST : how && !strcmp(how, "EACCES") ? EACCES : ENOMEM;
            return MAP_FAILED;
        }
        void* mapped = (void*)syscall(SYS_mmap, address, length, protection, flags, fd, offset);
        say(mapped == address ? "at" : "elsewhere", (unsigned long)(uintptr_t)mapped);
        return mapped;
    }
    return (void*)syscall(SYS_mmap, address, length, protection, flags, fd, offset);
}
#if defined(__GLIBC__)
void* mmap64(void* a, size_t l, int p, int f, int fd, off_t o) { return mmap(a, l, p, f, fd, o); }
#endif

void* mremap(void* old, size_t oldLength, size_t length, int flags, ...)
{
    if (flags & 4) {
        errno = EINVAL;
        return MAP_FAILED;
    }
    va_list arguments;
    va_start(arguments, flags);
    void* target = flags & MREMAP_FIXED ? va_arg(arguments, void*) : NULL;
    va_end(arguments);
    return (void*)syscall(SYS_mremap, old, oldLength, length, flags, target);
}
