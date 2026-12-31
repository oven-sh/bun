#include "MimallocDomains.h"

#if BUSE(MIMALLOC) && BOS(WINDOWS) && !BUSE(HARDENED_MALLOC)

#include <chrono>
#include <thread>

namespace bmalloc {

template<typename Functor>
BINLINE static void* allocateOrCrash(const Functor& tryAllocate)
{
    void* block = tryAllocate();
    for (unsigned waits = 0; !block && waits < 80; ++waits) {
        std::this_thread::sleep_for(std::chrono::milliseconds(20));
        block = tryAllocate();
    }
    RELEASE_BASSERT(block);
    return block;
}

void* MimallocDomains::zeroedMalloc(MimallocHeap which, size_t size)
{
    return allocateOrCrash([&] { return tryZeroedMalloc(which, size); });
}

void* MimallocDomains::zeroedMemalign(MimallocHeap which, size_t alignment, size_t size)
{
    return allocateOrCrash([&] { return tryZeroedMemalign(which, alignment, size); });
}

void* MimallocDomains::realloc(MimallocHeap which, void* block, size_t size)
{
    return allocateOrCrash([&] { return tryRealloc(which, block, size); });
}

} // namespace bmalloc

#endif // BUSE(MIMALLOC) && BOS(WINDOWS) && !BUSE(HARDENED_MALLOC)

#if BUSE(HARDENED_MALLOC)

#include "CryptoRandom.h"
#include "Mutex.h"
#include <unistd.h>

// Bun's Rust, Bun's C++ and this library each sort their allocations into domains, if they are compiled for that. Each defines one of these; this library and
// Bun's C++ refer to both others, Rust to this one's. So a program in which one of them is switched off does not link.
extern "C" const uint8_t Bun__webkitSortsIntoDomains;
const uint8_t Bun__webkitSortsIntoDomains = 1;
extern "C" const uint8_t Bun__rustSortsIntoDomains;
extern "C" const uint8_t Bun__bindingsSortIntoDomains;

namespace bmalloc {

static Mutex s_lock;
std::atomic<mi_heap_t*> MimallocDomains::s_heaps[MimallocDomains::numberOfHeaps];
std::atomic<uint64_t> MimallocDomains::s_seed { 0 };

namespace {

struct Placement {
    size_t domain;
    bool isTyped;
};

// 0 is everything that asks for no domain; 8 and 10 are Bun's, which also has a heap in 1; the last one is the allocator's own.
constexpr Placement placementOf(unsigned which)
{
    if (which >= static_cast<unsigned>(MimallocHeap::FirstOfObjects))
        return { 9, true };
    switch (static_cast<MimallocHeap>(which)) {
    case MimallocHeap::PrimitiveBytes:
        return { MimallocDomains::domainOfPrimitiveBytes, false };
    case MimallocHeap::PrimitiveBlocks:
    case MimallocHeap::PrimitivePrecise:
        return { MimallocDomains::domainOfPrimitiveCells, true };
    case MimallocHeap::Buffers:
        return { 4, false };
    case MimallocHeap::Storage:
        return { 2, false };
    case MimallocHeap::Strings:
    case MimallocHeap::StringHeaders:
        return { 5, true };
    case MimallocHeap::AuxiliaryBlocks:
    case MimallocHeap::AuxiliaryPrecise:
    // Typed, as the others of domain 6 are.
    case MimallocHeap::Values:
    case MimallocHeap::Microtasks:
    case MimallocHeap::SizedValues:
    case MimallocHeap::WasmPayloads:
    case MimallocHeap::WeakKeys:
    case MimallocHeap::SparseArrays:
    case MimallocHeap::FixedValues:
        return { 6, true };
    case MimallocHeap::CellBlocks:
    case MimallocHeap::CellPrecise:
        return { 7, true };
    case MimallocHeap::Unclassified:
        return { 11, false };
    case MimallocHeap::FirstOfObjects:
        break;
    }
    return { 0, false };
}

static_assert([] {
    for (unsigned which = 0; which < MimallocDomains::numberOfHeaps; ++which) {
        if (!placementOf(which).domain)
            return false;
    }
    return true;
}(), "placementOf() names every heap");

static_assert(placementOf(static_cast<unsigned>(MimallocHeap::Unclassified)).domain + 2 == MimallocDomains::numberOfDomains);

// The pages of an ordinary heap go back to the arenas of its domain, where a typed heap takes them: an address of the one would come to hold what is in the other.
static_assert([] {
    for (unsigned a = 0; a < MimallocDomains::numberOfHeaps; ++a) {
        for (unsigned b = 0; b < a; ++b) {
            if (placementOf(a).domain == placementOf(b).domain && placementOf(a).isTyped != placementOf(b).isTyped)
                return false;
        }
    }
    return true;
}(), "all heaps of a domain are typed, or none is");

} // namespace

void MimallocDomains::ensureHeaps()
{
    LockHolder locker(s_lock);
    if (s_seed.load(std::memory_order_relaxed))
        return;

    asm volatile("" ::"r"(&Bun__rustSortsIntoDomains), "r"(&Bun__bindingsSortIntoDomains));
    // Not a lack of memory, as below: in an allocator with fewer domains the last one here is its own, where no heap can be made.
    constexpr size_t sizeOfWindow = size_t { 1 } << 41;
    void* startOfWindows;
    void* endOfWindows;
    mi_domain_windows(&startOfWindows, &endOfWindows);
    RELEASE_BASSERT(reinterpret_cast<uintptr_t>(endOfWindows) - reinterpret_cast<uintptr_t>(startOfWindows) == numberOfDomains * sizeOfWindow);
    for (unsigned which = 0; which < numberOfHeaps; ++which) {
        auto [domain, isTyped] = placementOf(which);
        mi_heap_t* heap = isTyped ? mi_heap_new_typed(domain) : mi_heap_new_in_domain(domain);
        // A process without it would have to take these blocks from another heap. It ends as it does where Rust asks first: it is a limit, not a bug.
        if (!heap) [[unlikely]] {
            static constexpr char lastWords[] = "error: no memory for the heaps of WebKit's allocator. If there is a limit on address space or data (ulimit -v, ulimit -d), raise it.\n";
            BUNUSED(write(STDERR_FILENO, lastWords, sizeof(lastWords) - 1));
            _exit(1);
        }
        mi_heap_make_permanent(heap);
        s_heaps[which].store(heap, std::memory_order_release);
    }

    uint64_t seed = 0;
    cryptoRandom(&seed, sizeof(seed));
    s_seed.store(seed | 1, std::memory_order_release);
}

} // namespace bmalloc

#endif // BUSE(HARDENED_MALLOC)
