#pragma once

#ifdef __cplusplus

#include "BPlatform.h"

#if BUSE(MIMALLOC)

#include "BAssert.h"
#include "BExport.h"
#include "BInline.h"
#include "mimalloc.h"
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstring>

#if BUSE(HARDENED_MALLOC)
// The consumer's allocator has these if it is built to keep domains apart, and otherwise this does not link. The vendored mimalloc does not have them,
// so they are declared here and not in mimalloc.h.
extern "C" mi_heap_t* mi_heap_new_in_domain(size_t domain);
extern "C" mi_heap_t* mi_heap_new_typed(size_t domain);
extern "C" bool mi_heap_make_permanent(mi_heap_t*);
extern "C" int mi_domain_of(const void*);
extern "C" size_t mi_usable_size_from(const void*);
extern "C" void mi_domain_windows(void** start, void** end) noexcept;
extern "C" size_t mi_domain_room(bool forSmallBlocks) noexcept;
#endif

namespace bmalloc {

// Where an allocation comes from is decided by who asks, not by what the memory will hold: by the function that is called, for the
// storage of a container by the type of its elements, and for an object by its class.
// The allocator never moves an address from one domain to another, also after it was unmapped: an address that held a block of
// one domain never holds a block of another. A heap that is "typed" keeps its pages as well: there an address does not change its
// size class either (see mi_heap_new_typed).
//
// What asks through none of these (malloc, operator new, mi_malloc) is of domain 0.
enum class MimallocHeap : uint8_t {
    PrimitiveBytes, // HeapKind::PrimitiveGigacage, and the characters of strings that own a buffer: no pointers.
    PrimitiveBlocks, // The MarkedBlocks of the cells that hold the bytes of small typed arrays.
    PrimitivePrecise, // The same for cells too large for a block.
    Buffers, // The storage of containers that grow, of plain numbers, and what names BufferMalloc.
    Storage, // What the engine builds for itself, and what has no class: the storage of containers of anything but plain numbers and JSValues, hash tables, fixed vectors of plain numbers, and what an allocator with a name allocates (WTF::StorageMalloc).
    Strings, // StringImpl: a header, and characters behind it.
    StringHeaders, // StringImpl without characters behind it: at most a pointer or two (the owner of a substring, how to free an external string).
    AuxiliaryBlocks, // MarkedBlocks of butterflies and other storage of cells.
    AuxiliaryPrecise,
    Values, // JSValues outside the garbage collector's heap, in arrays and tables (WTF::ValuesMalloc).
    CellBlocks, // MarkedBlocks of cells, where those have no cage.
    CellPrecise,
    // JSValues beside something else. Each has pages of its own:
    Microtasks, // JSC::QueuedTask.
    SizedValues, // Bun::WebStreams::ValueWithSize.
    WasmPayloads, // JSWebAssemblyException::Payload.
    WeakKeys, // WeakMapBuffer of keys and values (that of a WeakSet has keys only, and is Storage) and JSFinalizationRegistry::Registration.
    SparseArrays, // SparseArrayEntry.
    FixedValues, // A fixed vector of JSValues, which has its length in front.
    Unclassified, // fastMalloc called by itself. It names no kind, and lies with nothing that is sorted here.
    FirstOfObjects, // Objects: of classes with an operator new of their own (WTF_MAKE_TZONE_ALLOCATED, WTF_DEPRECATED_MAKE_FAST_ALLOCATED), or built on memory from WTF_MALLOC_FOR_CLASS, such as a fixed vector of anything but plain numbers and JSValues.
};

class MimallocDomains {
public:
    static constexpr unsigned numberOfObjectHeaps = 8;
    static constexpr unsigned numberOfHeaps = static_cast<unsigned>(MimallocHeap::FirstOfObjects) + numberOfObjectHeaps;
    static constexpr unsigned numberOfDomains = 13; // With domain 0, and with the last one, which the allocator keeps for itself.
    static constexpr int domainOfPrimitiveBytes = 1; // Also what Bun's own code allocates without pointers in it, from a heap of its own.
    static constexpr int domainOfPrimitiveCells = 3; // The cells that hold the bytes of small typed arrays.

    // For who cannot go on without the block. All of them end in the same way, here.
#if BOS(WINDOWS) && !BUSE(HARDENED_MALLOC)
    // Windows may refuse memory for a while, as when it grows the page file. These wait for it before they crash, so they need no test at their thousands of callers.
    BINLINE static void* malloc(MimallocHeap, size_t size) { return mi_new(size); }
    BINLINE static void* memalign(MimallocHeap, size_t alignment, size_t size) { return mi_new_aligned(size, alignment); }
    BEXPORT BNO_INLINE static void* zeroedMalloc(MimallocHeap, size_t);
    BEXPORT BNO_INLINE static void* zeroedMemalign(MimallocHeap, size_t alignment, size_t);
    BEXPORT BNO_INLINE static void* realloc(MimallocHeap, void*, size_t);
#else
    BINLINE static void* malloc(MimallocHeap which, size_t size) { return crashIfNull(tryMalloc(which, size)); }
    BINLINE static void* zeroedMalloc(MimallocHeap which, size_t size) { return crashIfNull(tryZeroedMalloc(which, size)); }
    BINLINE static void* memalign(MimallocHeap which, size_t alignment, size_t size) { return crashIfNull(tryMemalign(which, alignment, size)); }
    BINLINE static void* zeroedMemalign(MimallocHeap which, size_t alignment, size_t size) { return crashIfNull(tryZeroedMemalign(which, alignment, size)); }
    BINLINE static void* realloc(MimallocHeap which, void* block, size_t size) { return crashIfNull(tryRealloc(which, block, size)); }
    BINLINE static void* crashIfNull(void* block)
    {
        RELEASE_BASSERT(block);
        return block;
    }
#endif

#if !BUSE(HARDENED_MALLOC)

    // This build has one heap for everything.
    BINLINE static void* tryMalloc(MimallocHeap, size_t size) { return mi_malloc(size); }
    BINLINE static void* tryZeroedMalloc(MimallocHeap, size_t size) { return mi_zalloc(size); }
    BINLINE static void* tryMemalign(MimallocHeap, size_t alignment, size_t size) { return mi_malloc_aligned(size, alignment); }
    BINLINE static void* tryZeroedMemalign(MimallocHeap, size_t alignment, size_t size) { return mi_zalloc_aligned(size, alignment); }
    BINLINE static void* tryRealloc(MimallocHeap, void* block, size_t size) { return mi_realloc(block, size); }
    BINLINE static MimallocHeap heapOfObjects(uint32_t) { return MimallocHeap::FirstOfObjects; }
    BINLINE static int domainOf(const void*) { return -1; }

#else

    // A request that mimalloc cannot serve in the domain fails. Nothing goes to another heap.
    BINLINE static void* tryMalloc(MimallocHeap which, size_t size) { return mi_heap_malloc(heap(which), size); }
    BINLINE static void* tryZeroedMalloc(MimallocHeap which, size_t size) { return mi_heap_zalloc(heap(which), size); }
    BINLINE static void* tryMemalign(MimallocHeap which, size_t alignment, size_t size) { return mi_heap_malloc_aligned(heap(which), size, alignment); }
    BINLINE static void* tryZeroedMemalign(MimallocHeap which, size_t alignment, size_t size) { return mi_heap_zalloc_aligned(heap(which), size, alignment); }
    // A block stays in the heap that it is from, also where it is reallocated under another name. (mi_realloc allocates from the default heap if there is no block yet.)
    BINLINE static void* tryRealloc(MimallocHeap which, void* block, size_t size) { return block ? mi_realloc(block, size) : tryMalloc(which, size); }

    // Which classes share a heap differs from process to process.
    BINLINE static MimallocHeap heapOfObjects(uint32_t hashOfClassName)
    {
        static_assert(numberOfObjectHeaps == 8);
        uint64_t seed = s_seed.load(std::memory_order_relaxed);
        if (!seed) [[unlikely]] {
            ensureHeaps();
            seed = s_seed.load(std::memory_order_relaxed);
        }
        return static_cast<MimallocHeap>(static_cast<unsigned>(MimallocHeap::FirstOfObjects) + static_cast<unsigned>((hashOfClassName * seed) >> 61));
    }

    BINLINE static int domainOf(const void* pointer) { return mi_domain_of(pointer); }

    // How much more the allocator is willing to map under the limits of the process. It stops well before the system would.
    BINLINE static size_t room() { return mi_domain_room(false); }
    BINLINE static size_t roomForSmallBlocks() { return mi_domain_room(true); }

    // The allocator places its arenas below this address. Whoever else chooses addresses stays above it.
    BINLINE static uintptr_t endOfWindows()
    {
        void* start;
        void* end;
        mi_domain_windows(&start, &end);
        return reinterpret_cast<uintptr_t>(end);
    }

private:
    BEXPORT static void ensureHeaps();

    BINLINE static mi_heap_t* heap(MimallocHeap which)
    {
        if (mi_heap_t* heap = s_heaps[static_cast<unsigned>(which)].load(std::memory_order_acquire)) [[likely]]
            return heap;
        ensureHeaps();
        return s_heaps[static_cast<unsigned>(which)].load(std::memory_order_acquire);
    }

    BEXPORT static std::atomic<mi_heap_t*> s_heaps[numberOfHeaps];
    BEXPORT static std::atomic<uint64_t> s_seed;

#endif // !BUSE(HARDENED_MALLOC)
};

} // namespace bmalloc

#endif // BUSE(MIMALLOC)

#endif // __cplusplus
