// On macOS, sends every block from malloc() in code linked into the executable to mimalloc. System libraries and native
// addons keep the system allocator.
//
// malloc, calloc, realloc, free and their relatives are defined here and not exported. Every object in the link binds to
// these definitions; every other image binds to libSystem by name.
//
// operator new and operator delete are those of the C++ library, in the executable as in every other image. An executable
// that exports its own makes dyld change every use of them in the system's libraries each time a process starts. One that
// keeps its own to itself cannot release what the C++ library allocates or have it release a block of the executable.
//
// free and realloc look the pointer up and give a block that is not mimalloc's back to the zone that owns it. Such blocks
// also reach the executable from operator new, realpath(path, nullptr), getcwd(nullptr, 0), __cxa_demangle,
// backtrace_symbols, getdelim, and native addons that hand over ownership.
//
// The other direction has no such check: never release a block from malloc with operator delete, and never hand one to a
// system API that releases it with its own free (kCFAllocatorMalloc, freeWhenDone:YES, DISPATCH_DATA_DESTRUCTOR_FREE, a
// heap block for _Block_release, a buffer for getline). Pass a callback that calls free, or allocate with
// malloc_zone_malloc(malloc_default_zone(), size).

#include "root.h"

#if OS(DARWIN) && USE(BUN_MIMALLOC) && !ASAN_ENABLED

#include "bun_malloc.h"
#include <algorithm>
#include <cstring>
#include <malloc/malloc.h>

namespace {

NEVER_INLINE void freeSystemBlock(void* block)
{
    malloc_zone_t* zone = malloc_zone_from_ptr(block);
    // No zone owns it: let the default zone report the bad pointer the way free() would.
    malloc_zone_free(zone ? zone : malloc_default_zone(), block);
}

ALWAYS_INLINE void freeBlock(void* block)
{
    if (mi_is_in_heap_region(block)) [[likely]]
        mi_free(block);
    else if (block)
        freeSystemBlock(block);
}

NEVER_INLINE void* moveSystemBlock(void* block, size_t newSize)
{
    void* result = mi_malloc(newSize);
    if (!result)
        return nullptr;
    std::memcpy(result, block, std::min(malloc_size(block), newSize));
    freeSystemBlock(block);
    return result;
}

} // namespace

#define BUN_LINKED_ONLY extern "C" __attribute__((used, visibility("hidden")))

BUN_LINKED_ONLY void* malloc(size_t size) { return mi_malloc(size); }
BUN_LINKED_ONLY void* calloc(size_t count, size_t size) { return mi_calloc(count, size); }
BUN_LINKED_ONLY void free(void* block) { freeBlock(block); }

BUN_LINKED_ONLY void* realloc(void* block, size_t newSize)
{
    if (!block || mi_is_in_heap_region(block)) [[likely]]
        return mi_realloc(block, newSize);
    return moveSystemBlock(block, newSize);
}

BUN_LINKED_ONLY void* reallocf(void* block, size_t newSize)
{
    void* result = realloc(block, newSize);
    if (!result)
        freeBlock(block);
    return result;
}

BUN_LINKED_ONLY void* valloc(size_t size) { return mi_valloc(size); }
BUN_LINKED_ONLY void* aligned_alloc(size_t alignment, size_t size) { return mi_aligned_alloc(alignment, size); }
BUN_LINKED_ONLY int posix_memalign(void** result, size_t alignment, size_t size) { return mi_posix_memalign(result, alignment, size); }
BUN_LINKED_ONLY char* strdup(const char* string) { return mi_strdup(string); }
BUN_LINKED_ONLY char* strndup(const char* string, size_t maxLength) { return mi_strndup(string, maxLength); }

#undef BUN_LINKED_ONLY

#endif
