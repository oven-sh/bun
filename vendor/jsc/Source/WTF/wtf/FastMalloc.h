/*
 *  Copyright (C) 2005-2025 Apple Inc. All rights reserved.
 *
 *  This library is free software; you can redistribute it and/or
 *  modify it under the terms of the GNU Library General Public
 *  License as published by the Free Software Foundation; either
 *  version 2 of the License, or (at your option) any later version.
 *
 *  This library is distributed in the hope that it will be useful,
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 *  Library General Public License for more details.
 *
 *  You should have received a copy of the GNU Library General Public License
 *  along with this library; see the file COPYING.LIB.  If not, write to
 *  the Free Software Foundation, Inc., 51 Franklin Street, Fifth Floor,
 *  Boston, MA 02110-1301, USA.
 *
 */

#pragma once

#include <bmalloc/BPlatform.h>
#include <bmalloc/CompactAllocationMode.h>
#include <bmalloc/Gigacage.h>
#include <new>
#include <stdlib.h>
#include <wtf/DebugHeap.h>
#include <wtf/MallocCommon.h>
#include <wtf/StdLibExtras.h>

// Enable USE(LIBPAS)
// FIXME: Replaces uses of `#if !USE(SYSTEM_MALLOC) \n #if BUSE(LIBPAS)` with `#if USE(LIBPAS)`
#if !USE(SYSTEM_MALLOC) && BUSE(LIBPAS)
#define USE_LIBPAS 1
#endif

namespace WTF {

// There are several malloc-related macros to annotate class / struct. If these annotations are attached,
// allocation is handled by libpas or bmalloc, depending on which if any of these memory allocators is available.
//
// TLDR; Here is a quick guidance.
//   1. WTF_DEPRECATED_MAKE_FAST_ALLOCATED, and all its variants, are deprecated for new types as we continue
//      our effort to move all remaining consumers to instead use TZoneMalloc.
//      Whenever possible, prefer to use WTF_MAKE_TZONE_ALLOCATED or one of its variants.
//      If there are reasons your type cannot use TZone -- e.g. it's dynamically sized or migrating it shows
//      a performance regression -- then you should still use WTF_DEPRECATED_MAKE_FAST_ALLOCATED, as it remains
//      preferable to the system allocator.
//
//   2. If your class / struct /template is derived from a base class which uses:
//          WTF_MAKE_TZONE_ALLOCATED
//          WTF_MAKE_TZONE_ALLOCATED_EXPORT
//          WTF_MAKE_STRUCT_TZONE_ALLOCATED
//          WTF_MAKE_TZONE_ALLOCATED_TEMPLATE
//          WTF_MAKE_TZONE_ALLOCATED_TEMPLATE_EXPORT
//          WTF_MAKE_COMPACT_TZONE_ALLOCATED
//          WTF_MAKE_COMPACT_TZONE_ALLOCATED_EXPORT
//          WTF_MAKE_STRUCT_COMPACT_TZONE_ALLOCATED
//          WTF_MAKE_STRUCT_COMPACT_TZONE_ALLOCATED_EXPORT
//          any of the WTF_MAKE_*TZONE_ALLOCATED_WITH_HEAP_IDENTIFIER variants
//      then you must use the same TZONE_ALLOCATED annotation as well. If your class is a template, use one of
//      the template forms (WTF_MAKE_TZONE_ALLOCATED_TEMPLATE or WTF_MAKE_TZONE_ALLOCATED_TEMPLATE_EXPORT).
//      If your class is not a template, use one of the non-template forms.
//
//   3. If your class / struct is particularly memory consuming and if you think tracking footprint of your class
//      is helpful for memory-reduction work, use WTF_MAKE_TZONE_ALLOCATED_WITH_HEAP_IDENTIFIER /
//      WTF_MAKE_STRUCT_TZONE_ALLOCATED_WITH_HEAP_IDENTIFIER (or one of their variants).
//
//   4. For classes / structs that are fixed sized, use a TZONE_ALLOCATED annotation
//
//   5. Otherwise, use WTF_DEPRECATED_MAKE_FAST_ALLOCATED / WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED.
//
//   6. If your template uses a WTF_MAKE_TZONE_ALLOCATED_TEMPLATE or WTF_MAKE_TZONE_ALLOCATED_TEMPLATE_EXPORT
//      annotation, then you must use WTF_MAKE_TZONE_ALLOCATED_TEMPLATE_IMPL or
//      WTF_MAKE_TZONE_ALLOCATED_TEMPLATE_IMPL_WITH_MULTIPLE_OR_SPECIALIZED_PARAMETERS after the template definition
//      (in the header file as well if that's there the template is defined).
//
// Let's explain the differences in detail.
//
// - WTF_DEPRECATED_MAKE_FAST_ALLOCATED
// - WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED
//     class / struct is allocated with FastMalloc (bmalloc if it is available).
//     While preferable to the system allocator, FastMalloc is nevertheless deprecated (as mentioned above): it has no significant
//     perf edge over TZoneMalloc, and using it fragments memory further while obviating whatever extent TZones would improve
//     security for a given type. Prefer to use TZoneMalloc whenever possible.
//     Some types use FastMalloc simply because they have not been migrated (thus the deprecation);
//     others, because they are variable-size and do not neatly fit in the TZone type-segregation scheme.
//     However: if your type cannot use TZoneMalloc (for whatever reason), it is still preferable to use
//     WTF_DEPRECATED_MAKE_FAST_ALLOCATED over letting the class fall back to the default, i.e. the system allocator.
//     N.b.: WTF_DEPRECATED_MAKE_FAST_ALLOCATED is for classes and WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED is for structs.
//     The difference between them is how we use `public:` / `private:` access specifiers in the expanded macro.
//
// - WTF_DEPRECATED_MAKE_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(ClassName, HeapGroup)
// - WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(ClassName, HeapGroup)
//     Deprecated: use WTF_MAKE_TZONE_ALLOCATED_WITH_HEAP_IDENTIFIER and its variants (see below), which behave
//     the same way with MallocHeapBreakdown enabled and use TZoneMalloc otherwise.
//     Normally, these are identical to WTF_DEPRECATED_MAKE_FAST_ALLOCATED.
//     When the MallocHeapBreakdown debugging feature is enabled, these macros act differently. bmalloc is switched
//     to using system malloc internally, and bmalloc creates a named MallocZone per this annotation. MallocZone allows us to track heap usage
//     per this annotation, offering quick way of breaking down memory usage.
//     To enable MallocHeapBreakdown, set ENABLE_MALLOC_HEAP_BREAKDOWN in WTF and BENABLE_MALLOC_HEAP_BREAKDOWN in bmalloc.
//     For the details of MallocHeapBreakdown, please look at ChangeLog of https://trac.webkit.org/changeset/253987/webkit.
//
// - WTF_MAKE_TZONE_ALLOCATED(ClassName)
// - WTF_MAKE_TZONE_ALLOCATED_EXPORT(ClassName, exportMacro)
// - WTF_MAKE_STRUCT_TZONE_ALLOCATED(ClassName)
// - WTF_MAKE_TZONE_ALLOCATED_TEMPLATE(ClassName)
// - WTF_MAKE_TZONE_ALLOCATED_TEMPLATE_EXPORT(ClassName, exportMacro)
// - WTF_MAKE_COMPACT_TZONE_ALLOCATED(ClassName)
// - WTF_MAKE_COMPACT_TZONE_ALLOCATED_EXPORT(ClassName, exportMacro)
// - WTF_MAKE_STRUCT_COMPACT_TZONE_ALLOCATED(ClassName)
// - WTF_MAKE_STRUCT_COMPACT_TZONE_ALLOCATED_EXPORT(ClassName, exportMacro)
//     class / struct / template is allocated from a fixed set of shared libpas heaps with the same size and alignment. Each set of shared heaps is
//     known as a TZone Group. The particular bucket is selected using SHA 256 hashing on a process startup value along with particulars of the
//     class / struct being allocated. This sharing provides protections from type confusion and use-after-free bugs, but with less memory overhead of
//     IsoHeap allocated objects. This is the preferred allocation method.
//     For example, if Event is annotated with WTF_MAKE_TZONE_ALLOCATED(Event), all derived classes of Event must be annotated with
//     WTF_MAKE_TZONE_ALLOCATED(XXX). When you annotate a class with WTF_MAKE_TZONE_ALLOCATED(XXX), you need to add WTF_MAKE_TZONE_ALLOCATED_IMPL(XXX)
//     in cpp file side.
//     These annotations should be the default choice for allocations.
//     Because WTF_MAKE_TZONE_ALLOCATED_IMPL defines functions on the cpp side, you sometimes need to annotate these functions with export macros when your
//     class is used outside of the component defining your class (e.g. your class is in WebCore and it is also used in WebKit). In this case,
//     you can use WTF_MAKE_TZONE_ALLOCATED_EXPORT(XXX). to annotate these functions with appropriate export macros:
//        e.g. WTF_MAKE_TZONE_ALLOCATED_EXPORT(Special, JS_EXPORT_PRIVATE)).
//
//     WTF_MAKE_STRUCT_TZONE_ALLOCATED is the same as WTF_MAKE_TZONE_ALLOCATED, but for structs.
//
//     WTF_MAKE_TZONE_ALLOCATED_TEMPLATE and WTF_MAKE_TZONE_ALLOCATED_TEMPLATE_EXPORT are the template analogs of WTF_MAKE_TZONE_ALLOCATED and
//     WTF_MAKE_TZONE_ALLOCATED_EXPORT. Templates definitions annotated with these macros must be followed by WTF_MAKE_TZONE_ALLOCATED_TEMPLATE_IMPL
//     or WTF_MAKE_TZONE_ALLOCATED_TEMPLATE_IMPL_WITH_MULTIPLE_OR_SPECIALIZED_PARAMETERS to provide the instantiation of statics used by the allocator.
//
//     WTF_MAKE_COMPACT_TZONE_ALLOCATED and WTF_MAKE_COMPACT_TZONE_ALLOCATED_EXPORT are analogs of WTF_MAKE_TZONE_ALLOCATED and
//     WTF_MAKE_TZONE_ALLOCATED_EXPORT, but or special classes whose object pointers need to be stored in some custom scheme e.g. in CompactPtrs.
//     WTF_MAKE_STRUCT_COMPACT_TZONE_ALLOCATED and WTF_MAKE_STRUCT_COMPACT_TZONE_ALLOCATED_EXPORT are the same, but for structs, and need
//     WTF_MAKE_STRUCT_COMPACT_TZONE_ALLOCATED_IMPL(ClassName) in the cpp file.
//
// - WTF_MAKE_TZONE_ALLOCATED_WITH_HEAP_IDENTIFIER(ClassName, HeapGroup)
// - WTF_MAKE_TZONE_ALLOCATED_WITH_HEAP_IDENTIFIER_EXPORT(ClassName, HeapGroup, exportMacro)
// - WTF_MAKE_STRUCT_TZONE_ALLOCATED_WITH_HEAP_IDENTIFIER(ClassName, HeapGroup)
// - WTF_MAKE_STRUCT_TZONE_ALLOCATED_WITH_HEAP_IDENTIFIER_EXPORT(ClassName, HeapGroup, exportMacro)
// - WTF_MAKE_COMPACT_TZONE_ALLOCATED_WITH_HEAP_IDENTIFIER(ClassName, HeapGroup)
// - WTF_MAKE_COMPACT_TZONE_ALLOCATED_WITH_HEAP_IDENTIFIER_EXPORT(ClassName, HeapGroup, exportMacro)
// - WTF_MAKE_STRUCT_COMPACT_TZONE_ALLOCATED_WITH_HEAP_IDENTIFIER(ClassName, HeapGroup)
// - WTF_MAKE_STRUCT_COMPACT_TZONE_ALLOCATED_WITH_HEAP_IDENTIFIER_EXPORT(ClassName, HeapGroup, exportMacro)
//     Replacements for the deprecated WTF_DEPRECATED_MAKE_*FAST*_ALLOCATED_WITH_HEAP_IDENTIFIER macros.
//     When MallocHeapBreakdown is enabled, the type is allocated from the named HeapGroup (declared with
//     DECLARE_ALLOCATOR_WITH_HEAP_IDENTIFIER / DECLARE_COMPACT_ALLOCATOR_WITH_HEAP_IDENTIFIER), exactly as with the deprecated macros.
//     Otherwise they are identical to the corresponding WTF_MAKE_*TZONE_ALLOCATED macro above and the HeapGroup is ignored.
//     Like the other TZone annotations, they need the matching _IMPL in the cpp file, e.g.
//     WTF_MAKE_TZONE_ALLOCATED_WITH_HEAP_IDENTIFIER_IMPL(ClassName); with MallocHeapBreakdown enabled the _IMPL expands to nothing.
//     The _EXPORT variants only matter when TZoneMalloc is in use; the heap group allocator needs no per-class export.

#if !defined(NDEBUG)
WTF_EXPORT_PRIVATE void fastSetMaxSingleAllocationSize(size_t);
#endif

WTF_EXPORT_PRIVATE bool isFastMallocEnabled();

// These functions call CRASH() if an allocation fails.
NODELETE WTF_EXPORT_PRIVATE PRESERVE_MOST void* fastMalloc(size_t) RETURNS_NONNULL;
NODELETE WTF_EXPORT_PRIVATE void* fastZeroedMalloc(size_t) RETURNS_NONNULL;
NODELETE WTF_EXPORT_PRIVATE void* fastCalloc(size_t numElements, size_t elementSize) RETURNS_NONNULL;
WTF_EXPORT_PRIVATE void* fastRealloc(void*, size_t) RETURNS_NONNULL;
NODELETE WTF_EXPORT_PRIVATE char* fastStrDup(const char*) RETURNS_NONNULL;
NODELETE WTF_EXPORT_PRIVATE void* fastMemDup(const void*, size_t);

NODELETE WTF_EXPORT_PRIVATE PRESERVE_MOST TryMallocReturnValue tryFastMalloc(size_t);
NODELETE WTF_EXPORT_PRIVATE TryMallocReturnValue tryFastZeroedMalloc(size_t);
NODELETE WTF_EXPORT_PRIVATE TryMallocReturnValue tryFastCalloc(size_t numElements, size_t elementSize);
WTF_EXPORT_PRIVATE TryMallocReturnValue tryFastRealloc(void*, size_t);

WTF_EXPORT_PRIVATE PRESERVE_MOST void fastFree(void*);

// fastFree's calling convention is not the default one, so its address cannot be handed to C APIs
// that take a plain function pointer (GDestroyNotify, sqlite3_mem_methods, and friends). Pass this
// instead at those call sites; taking the address of fastFree there is a compile error.
WTF_EXPORT_PRIVATE void fastFreeCallback(void*);

// Like fastMalloc and tryFastMalloc, or their compact counterparts, for memory the caller writes from
// start to end: a helper thread faults a large result in ahead of the writes.
NODELETE WTF_EXPORT_PRIVATE PRESERVE_MOST void* fastMallocWithBackgroundPrefault(size_t, bmalloc::CompactAllocationMode) RETURNS_NONNULL;
NODELETE WTF_EXPORT_PRIVATE PRESERVE_MOST TryMallocReturnValue tryFastMallocWithBackgroundPrefault(size_t, bmalloc::CompactAllocationMode);

NODELETE WTF_EXPORT_PRIVATE PRESERVE_MOST void* fastAlignedMalloc(size_t alignment, size_t) RETURNS_NONNULL;
NODELETE WTF_EXPORT_PRIVATE PRESERVE_MOST void* tryFastAlignedMalloc(size_t alignment, size_t);

// These functions behave like their non-compact counterparts, but guarantee
// that the pointer returned can be stored as a CompactPtr or PackedPtr.

NODELETE WTF_EXPORT_PRIVATE PRESERVE_MOST void* fastCompactMalloc(size_t) RETURNS_NONNULL;
NODELETE WTF_EXPORT_PRIVATE void* fastCompactZeroedMalloc(size_t) RETURNS_NONNULL;
NODELETE WTF_EXPORT_PRIVATE void* fastCompactCalloc(size_t numElements, size_t elementSize) RETURNS_NONNULL;
WTF_EXPORT_PRIVATE void* fastCompactRealloc(void*, size_t) RETURNS_NONNULL;
NODELETE WTF_EXPORT_PRIVATE PRESERVE_MOST TryMallocReturnValue tryFastCompactMalloc(size_t);
NODELETE WTF_EXPORT_PRIVATE TryMallocReturnValue tryFastCompactZeroedMalloc(size_t);
NODELETE WTF_EXPORT_PRIVATE TryMallocReturnValue tryFastCompactCalloc(size_t numElements, size_t elementSize);
WTF_EXPORT_PRIVATE TryMallocReturnValue tryFastCompactRealloc(void*, size_t);
NODELETE WTF_EXPORT_PRIVATE char* fastCompactStrDup(const char*) RETURNS_NONNULL;
NODELETE WTF_EXPORT_PRIVATE void* fastCompactMemDup(const void*, size_t);
NODELETE WTF_EXPORT_PRIVATE PRESERVE_MOST void* fastCompactAlignedMalloc(size_t alignment, size_t) RETURNS_NONNULL;
NODELETE WTF_EXPORT_PRIVATE PRESERVE_MOST void* tryFastCompactAlignedMalloc(size_t alignment, size_t);

WTF_EXPORT_PRIVATE size_t fastMallocSize(const void*);

// FIXME: This is non-helpful; fastMallocGoodSize will be removed soon.
WTF_EXPORT_PRIVATE size_t fastMallocGoodSize(size_t);

WTF_EXPORT_PRIVATE void releaseFastMallocFreeMemory();
WTF_EXPORT_PRIVATE void releaseFastMallocFreeMemoryForThisThread();
// For a thread that is idle and about to block for a while. See bmalloc::api::scavengeThisThreadOnIdle.
WTF_EXPORT_PRIVATE void releaseFastMallocFreeMemoryForIdleThread();

WTF_EXPORT_PRIVATE void fastCommitAlignedMemory(void*, size_t);
WTF_EXPORT_PRIVATE void fastDecommitAlignedMemory(void*, size_t);

WTF_EXPORT_PRIVATE void fastEnableMiniMode(bool forceMiniMode = false);

WTF_EXPORT_PRIVATE void fastDisableScavenger();

#if HAVE(QOS_CLASSES)
WTF_EXPORT_PRIVATE void fastSetScavengerThreadQOSClass(unsigned);
#endif

// allocate with guard pages at a rate of 1/guardMallocRate
WTF_EXPORT_PRIVATE void forceEnablePGM(uint16_t guardMallocRate);

struct FastMallocStatistics {
    size_t reservedVMBytes;
    size_t committedVMBytes;
    size_t freeListBytes;
};
WTF_EXPORT_PRIVATE FastMallocStatistics fastMallocStatistics();

NODELETE WTF_EXPORT_PRIVATE void fastMallocDumpMallocStats();

// This defines a type which holds an unsigned integer and is the same
// size as the minimally aligned memory allocation.
typedef unsigned long long AllocAlignmentInteger;

// C++ STL allocator implementation. You can integrate fastMalloc into STL containers.
// e.g. std::unordered_map<Key, Value, std::hash<Key>, std::equal_to<Key>, FastAllocator<std::pair<const Key, Value>>>.
template<typename T>
class FastAllocator {
public:
    using value_type = T;

    FastAllocator() = default;

    template<typename U> FastAllocator(const FastAllocator<U>&) { }

    T* allocate(size_t count);

    void deallocate(T* pointer, size_t)
    {
        fastFree(pointer);
    }

    template <typename U>
    struct rebind {
        using other = FastAllocator<U>;
    };
};

template<typename T, typename U> inline bool operator==(const FastAllocator<T>&, const FastAllocator<U>&) { return true; }

// Memory that is kept apart from what fastMalloc returns, by who asks for it. See bmalloc/MimallocDomains.h, whose MimallocHeap this mirrors.
// Freed with fastFree. Where the allocator has no domains this is fastCompactMalloc.
enum class MallocDomain : uint8_t {
    PrimitiveBytes,
    PrimitiveBlocks,
    PrimitivePrecise,
    Buffers,
    Storage,
    Strings,
    StringHeaders,
    AuxiliaryBlocks,
    AuxiliaryPrecise,
    Values,
    CellBlocks,
    CellPrecise,
    Microtasks,
    SizedValues,
    WasmPayloads,
    WeakKeys,
    SparseArrays,
    FixedValues,
    Unclassified,
};

WTF_EXPORT_PRIVATE void* tryDomainMalloc(MallocDomain, size_t);
WTF_EXPORT_PRIVATE void* tryDomainZeroedMalloc(MallocDomain, size_t);
WTF_EXPORT_PRIVATE void* tryDomainAlignedMalloc(MallocDomain, size_t alignment, size_t);
WTF_EXPORT_PRIVATE void* tryDomainRealloc(MallocDomain, void*, size_t);
// These crash if the allocation fails, as fastMalloc does.
WTF_EXPORT_PRIVATE void* domainMalloc(MallocDomain, size_t) RETURNS_NONNULL;
WTF_EXPORT_PRIVATE void* domainZeroedMalloc(MallocDomain, size_t) RETURNS_NONNULL;
WTF_EXPORT_PRIVATE void* domainAlignedMalloc(MallocDomain, size_t alignment, size_t) RETURNS_NONNULL;
WTF_EXPORT_PRIVATE void* domainRealloc(MallocDomain, void*, size_t) RETURNS_NONNULL;
WTF_EXPORT_PRIVATE void* fastMallocForClass(size_t, uint32_t hashOfClassName) RETURNS_NONNULL;
WTF_EXPORT_PRIVATE void* tryFastMallocForClass(size_t, uint32_t hashOfClassName);
WTF_EXPORT_PRIVATE void* fastZeroedMallocForClass(size_t, uint32_t hashOfClassName) RETURNS_NONNULL;
WTF_EXPORT_PRIVATE void* fastAlignedMallocForClass(size_t alignment, size_t, uint32_t hashOfClassName) RETURNS_NONNULL;
WTF_EXPORT_PRIVATE void* tryFastAlignedMallocForClass(size_t alignment, size_t, uint32_t hashOfClassName);
// The number of the allocator's domain that holds the block, or -1: not a block of the allocator, or it has no domains.
WTF_EXPORT_PRIVATE int mallocDomainOf(const void*);
// Whether the block may back what scripts read and write byte by byte. True in the domain of those who ask for bytes, among the cells of small typed
// arrays, and for what is no block of the allocator.
WTF_EXPORT_PRIVATE bool isInDomainOfBytesOrForeign(const void*);
// For a pointer to, or into the first 16 MB of, a block of the allocator. (Further in it answers 0.)
WTF_EXPORT_PRIVATE size_t sizeFromHereToEndOfMallocedBlock(const void*);

constexpr uint32_t hashOfClassName(const char* name)
{
    uint32_t hash = 2166136261u;
    for (; *name; ++name)
        hash = (hash ^ static_cast<uint8_t>(*name)) * 16777619u;
    return hash;
}

// The name of this function has that of T in it, with its namespaces, its enclosing classes and its template arguments.
template<typename T> constexpr uint32_t hashOfType() { return hashOfClassName(__PRETTY_FUNCTION__); }

template<MallocDomain domain>
struct DomainMalloc {
    static void* malloc(size_t size) { return domainMalloc(domain, size); }
    static void* tryMalloc(size_t size) { return tryDomainMalloc(domain, size); }
    static void* zeroedMalloc(size_t size) { return domainZeroedMalloc(domain, size); }
    static void* tryZeroedMalloc(size_t size) { return tryDomainZeroedMalloc(domain, size); }
    static void* realloc(void* p, size_t size) { return domainRealloc(domain, p, size); }
    static void* tryRealloc(void* p, size_t size) { return tryDomainRealloc(domain, p, size); }
    static void* alignedMalloc(size_t alignment, size_t size) { return domainAlignedMalloc(domain, alignment, size); }
    static void* tryAlignedMalloc(size_t alignment, size_t size) { return tryDomainAlignedMalloc(domain, alignment, size); }
    static void free(void* p) { ::WTF::fastFree(p); }
    static void fastFree(void* p) { ::WTF::fastFree(p); }
    static constexpr ALWAYS_INLINE size_t nextCapacity(size_t capacity) { return std::max(capacity + capacity / 2, capacity + 1); }
    using CompactMalloc = DomainMalloc;
};

struct FastCompactMalloc;
class Float16;
template<typename, typename> struct KeyValuePair;
template<typename> class Range;

struct FastMalloc {
    static void* malloc(size_t size) { return fastMalloc(size); }
    
    static void* tryMalloc(size_t size)
    {
        auto result = tryFastMalloc(size);
        void* realResult;
        if (result.getValue(realResult))
            return realResult;
        return nullptr;
    }

    static void* zeroedMalloc(size_t size) { return fastZeroedMalloc(size); }

    static void* tryZeroedMalloc(size_t size)
    {
        auto result = tryFastZeroedMalloc(size);
        void* realResult;
        if (result.getValue(realResult))
            return realResult;
        return nullptr;
    }

    static void* realloc(void* p, size_t size) { return fastRealloc(p, size); }

    static void* tryRealloc(void* p, size_t size)
    {
        auto result = tryFastRealloc(p, size);
        void* realResult;
        if (result.getValue(realResult))
            return realResult;
        return nullptr;
    }
    
    static void* alignedMalloc(size_t alignment, size_t size) { return fastAlignedMalloc(alignment, size); }

    static void* tryAlignedMalloc(size_t alignment, size_t size) { return tryFastAlignedMalloc(alignment, size); }

    static void free(void* p) { fastFree(p); }

    static void fastFree(void* p) { ::WTF::fastFree(p); }

    static constexpr ALWAYS_INLINE size_t nextCapacity(size_t capacity)
    {
        return std::max(capacity + capacity / 2, capacity + 1);
    }

    using CompactMalloc = FastCompactMalloc;
};

struct FastAlignedMalloc {
    static void* alignedMalloc(size_t alignment, size_t size) { return fastAlignedMalloc(alignment, size); }
    static void* tryAlignedMalloc(size_t alignment, size_t size) { return tryFastAlignedMalloc(alignment, size); }
    static void free(void* p) { fastFree(p); }
};

struct FastCompactMalloc {
    static void* malloc(size_t size) { return fastCompactMalloc(size); }

    static void* tryMalloc(size_t size)
    {
        auto result = tryFastCompactMalloc(size);
        void* realResult;
        if (result.getValue(realResult))
            return realResult;
        return nullptr;
    }

    static void* zeroedMalloc(size_t size) { return fastCompactZeroedMalloc(size); }

    static void* tryZeroedMalloc(size_t size)
    {
        auto result = tryFastCompactZeroedMalloc(size);
        void* realResult;
        if (result.getValue(realResult))
            return realResult;
        return nullptr;
    }

    static void* realloc(void* p, size_t size) { return fastCompactRealloc(p, size); }

    static void* tryRealloc(void* p, size_t size)
    {
        auto result = tryFastCompactRealloc(p, size);
        void* realResult;
        if (result.getValue(realResult))
            return realResult;
        return nullptr;
    }

    static void* alignedMalloc(size_t alignment, size_t size) { return fastCompactAlignedMalloc(alignment, size); }

    static void* tryAlignedMalloc(size_t alignment, size_t size) { return tryFastCompactAlignedMalloc(alignment, size); }

    static void free(void* p) { fastFree(p); }

    static void fastFree(void* p) { ::WTF::fastFree(p); }

    static constexpr ALWAYS_INLINE size_t nextCapacity(size_t capacity)
    {
        return std::max(capacity + capacity / 2, capacity + 1);
    }
};

// Numbers and characters by themselves. Of a struct it says no, also of one that has only numbers in it. It needs no complete type.
template<typename T> inline constexpr bool isPlainNumbers = std::is_arithmetic_v<T> || std::is_enum_v<T>;
template<> inline constexpr bool isPlainNumbers<Latin1Character> = true;
template<> inline constexpr bool isPlainNumbers<Float16> = true;
template<typename T, typename U> inline constexpr bool isPlainNumbers<std::pair<T, U>> = isPlainNumbers<T> && isPlainNumbers<U>;
template<typename T, typename U> inline constexpr bool isPlainNumbers<KeyValuePair<T, U>> = isPlainNumbers<T> && isPlainNumbers<U>;
template<typename T> inline constexpr bool isPlainNumbers<Range<T>> = isPlainNumbers<T>;

// The allocator for containers of a class with JSValues in it, where the container names none. It is specialized right
// behind the declaration of the class, before any container of it. It needs no complete type. Any other class: void.
template<typename T> struct AllocatorOfElements {
    using Type = void;
};

#if BUSE(HARDENED_MALLOC)
// What the engine builds for itself, and what has no class with an operator new, lies apart from what fastMalloc returns to those who call it by themselves.
// An allocator with a name of its own is StorageMalloc (DECLARE_ALLOCATOR_WITH_HEAP_IDENTIFIER, DebugHeap.h). Integers that are pointers have to name it, or ValuesMalloc (EncodedJSValue).
using StorageMalloc = DomainMalloc<MallocDomain::Storage>;
// JSValues that scripts make, in an array or a table. They lie neither with storage that holds other pointers nor with bytes. (Containers of JSValue and
// of WriteBarrier<Unknown> get it from AllocatorOfElements. Any other names it.) Only for JSValues: BufferMalloc is for raw numbers.
using ValuesMalloc = DomainMalloc<MallocDomain::Values>;
// JSValues beside something else. Each has pages of its own (see bmalloc/MimallocDomains.h).
using MicrotasksMalloc = DomainMalloc<MallocDomain::Microtasks>;
using SizedValuesMalloc = DomainMalloc<MallocDomain::SizedValues>;
using WasmPayloadsMalloc = DomainMalloc<MallocDomain::WasmPayloads>;
using WeakKeysMalloc = DomainMalloc<MallocDomain::WeakKeys>;
using SparseArraysMalloc = DomainMalloc<MallocDomain::SparseArrays>;
using FixedValuesMalloc = DomainMalloc<MallocDomain::FixedValues>;
// Plain numbers, also in a fixed vector.
using BufferMalloc = DomainMalloc<MallocDomain::Buffers>;

// FastMalloc, FastCompactMalloc and StorageMalloc, under any of their names, give way to the heaps of objects. Any other allocator is asked itself.
template<typename Malloc> inline constexpr bool givesWayToHeapsOfObjects = std::is_same_v<Malloc, FastMalloc> || std::is_same_v<Malloc, FastCompactMalloc> || std::is_same_v<Malloc, StorageMalloc>;

// Every container asks through one of these two, for each of its allocations: its type and its Malloc stay what they are.
// An array of plain numbers is a buffer. An array of anything else may hold pointers, lengths and offsets.
template<typename T, typename Malloc> using MallocForElements = std::conditional_t<!givesWayToHeapsOfObjects<Malloc>, Malloc,
    std::conditional_t<!std::is_void_v<typename AllocatorOfElements<T>::Type>, typename AllocatorOfElements<T>::Type,
    std::conditional_t<!isPlainNumbers<T> || std::is_same_v<Malloc, StorageMalloc>, StorageMalloc, BufferMalloc>>>;
// A hash table is storage, whatever its keys are. So is a fixed vector of numbers, unless it names BufferMalloc.
template<typename Malloc> using MallocForTables = std::conditional_t<givesWayToHeapsOfObjects<Malloc>, StorageMalloc, Malloc>;
template<typename Malloc> using MallocForHashTable = MallocForTables<Malloc>;

template<typename Malloc>
ALWAYS_INLINE void* mallocForClass(size_t size, uint32_t hashOfClassName)
{
    if constexpr (givesWayToHeapsOfObjects<Malloc>)
        return fastMallocForClass(size, hashOfClassName);
    else
        return Malloc::malloc(size);
}

template<typename Malloc>
ALWAYS_INLINE void* alignedMallocForClass(size_t alignment, size_t size, uint32_t hashOfClassName)
{
    if constexpr (givesWayToHeapsOfObjects<Malloc>)
        return fastAlignedMallocForClass(alignment, size, hashOfClassName);
    else
        return Malloc::alignedMalloc(alignment, size);
}

template<typename Malloc>
ALWAYS_INLINE void* tryAlignedMallocForClass(size_t alignment, size_t size, uint32_t hashOfClassName)
{
    if constexpr (givesWayToHeapsOfObjects<Malloc>)
        return tryFastAlignedMallocForClass(alignment, size, hashOfClassName);
    else
        return Malloc::tryAlignedMalloc(alignment, size);
}
#else
using StorageMalloc = FastMalloc;
using ValuesMalloc = FastMalloc;
using MicrotasksMalloc = FastMalloc;
using SizedValuesMalloc = FastMalloc;
using WasmPayloadsMalloc = FastMalloc;
using WeakKeysMalloc = FastMalloc;
using SparseArraysMalloc = FastMalloc;
using BufferMalloc = FastMalloc;
template<typename T, typename Malloc> using MallocForElements = Malloc;
template<typename Malloc> using MallocForTables = Malloc;
template<typename Malloc> using MallocForHashTable = Malloc;
#endif

template<typename T>
T* FastAllocator<T>::allocate(size_t count)
{
    return static_cast<T*>(MallocForElements<T, FastMalloc>::malloc(sizeof(T) * count));
}

template<typename T>
struct FastFree {
    static_assert(std::is_trivially_destructible<T>::value);

    void operator()(T* pointer) const
    {
        fastFree(const_cast<typename std::remove_cv<T>::type*>(pointer));
    }
};

template<typename T>
struct FastFree<T[]> {
    static_assert(std::is_trivially_destructible<T>::value);

    void operator()(T* pointer) const
    {
        fastFree(const_cast<typename std::remove_cv<T>::type*>(pointer));
    }
};

template<typename T, typename Malloc>
struct NonDestructingDeleter {
    void operator()(T* pointer) const
    {
        Malloc::free(const_cast<typename std::remove_cv<T>::type*>(pointer));
    }
};

// This replicates the same logic as bmalloc::TZoneL::usesTZoneHeap() so that
// FastMalloc.h doesn't have to include TZoneHeap.h.
template<typename T>
inline constexpr bool usesTZoneHeap()
{
    if constexpr (requires { std::remove_pointer_t<T>::usesTZoneHeap; })
        return std::remove_pointer_t<T>::usesTZoneHeap();
    return false;
}

} // namespace WTF

namespace Gigacage {

WTF_EXPORT_PRIVATE void* tryAlignedMalloc(Kind, size_t alignment, size_t);
WTF_EXPORT_PRIVATE void* tryMalloc(Kind, size_t);
WTF_EXPORT_PRIVATE void* tryZeroedMalloc(Kind, size_t);
WTF_EXPORT_PRIVATE void* tryRealloc(Kind, void*, size_t);
WTF_EXPORT_PRIVATE void free(Kind, void*);

WTF_EXPORT_PRIVATE void* tryAllocateZeroedVirtualPages(Kind, size_t);
WTF_EXPORT_PRIVATE void freeVirtualPages(Kind, void* basePtr, size_t);

WTF_EXPORT_PRIVATE void* tryMallocArray(Kind, size_t numElements, size_t elementSize);

WTF_EXPORT_PRIVATE void* malloc(Kind, size_t);
WTF_EXPORT_PRIVATE void* zeroedMalloc(Kind, size_t);
WTF_EXPORT_PRIVATE void* mallocArray(Kind, size_t numElements, size_t elementSize);

} // namespace Gigacage

#if !defined(NDEBUG)
using WTF::fastSetMaxSingleAllocationSize;
#endif

template<typename T>
struct AllowCompactPointers : std::false_type { };

#define WTF_ALLOW_COMPACT_POINTERS_TO_INCOMPLETE_TYPE(className) \
template<> \
struct AllowCompactPointers<className*> : std::true_type { }

#define WTF_ALLOW_COMPACT_POINTERS_IMPL \
    constexpr static bool allowCompactPointers = true

#define WTF_ALLOW_COMPACT_POINTERS \
public: \
    WTF_ALLOW_COMPACT_POINTERS_IMPL; \
private: \
using __thisIsAlsoHereToForceASemicolonAfterThisMacro UNUSED_TYPE_ALIAS = int

#define WTF_ALLOW_STRUCT_COMPACT_POINTERS \
public: \
    WTF_ALLOW_COMPACT_POINTERS_IMPL; \
using __thisIsAlsoHereToForceASemicolonAfterThisMacro UNUSED_TYPE_ALIAS = int

template<typename T>
inline constexpr bool allowCompactPointers()
{
    // We want to support compact pointers to incomplete types too, so AllowCompactPointers can be
    // specialized on their pointer type. This is mostly accomplished using the above
    // WTF_ALLOW_COMPACT_POINTERS_TO_INCOMPLETE_TYPE macro, which must precede any compact pointer to the type.
    if constexpr (AllowCompactPointers<std::remove_cv_t<std::remove_pointer_t<T>>*>::value)
        return true;
    else if constexpr (WTF::IsTypeComplete<std::remove_pointer_t<T>>)
        return std::remove_pointer_t<T>::allowCompactPointers;
    else
        return false;
}

using WTF::FastAlignedMalloc;
using WTF::FastAllocator;
using WTF::FastMalloc;
using WTF::DomainMalloc;
using WTF::MallocDomain;
using WTF::StorageMalloc;
using WTF::ValuesMalloc;
using WTF::MicrotasksMalloc;
using WTF::SizedValuesMalloc;
using WTF::WasmPayloadsMalloc;
using WTF::WeakKeysMalloc;
using WTF::SparseArraysMalloc;
using WTF::BufferMalloc;
using WTF::tryDomainAlignedMalloc;
using WTF::tryDomainMalloc;
using WTF::tryDomainRealloc;
using WTF::tryDomainZeroedMalloc;
using WTF::FastCompactMalloc;
using WTF::FastFree;
using WTF::isFastMallocEnabled;
using WTF::fastCalloc;
using WTF::fastFree;
using WTF::fastFreeCallback;
using WTF::fastMalloc;
using WTF::fastMallocGoodSize;
using WTF::fastMallocSize;
using WTF::fastMemDup;
using WTF::fastRealloc;
using WTF::fastStrDup;
using WTF::fastZeroedMalloc;
using WTF::tryFastAlignedMalloc;
using WTF::tryFastCalloc;
using WTF::tryFastMalloc;
using WTF::tryFastZeroedMalloc;
using WTF::fastAlignedMalloc;
using WTF::fastCompactCalloc;
using WTF::fastCompactMalloc;
using WTF::fastCompactMemDup;
using WTF::fastCompactRealloc;
using WTF::fastCompactStrDup;
using WTF::fastCompactZeroedMalloc;
using WTF::tryFastCompactAlignedMalloc;
using WTF::tryFastCompactCalloc;
using WTF::tryFastCompactMalloc;
using WTF::tryFastCompactZeroedMalloc;
using WTF::fastCompactAlignedMalloc;

// Objects of a class with an operator new of its own come from other memory than what fastMalloc returns to those who call it
// by themselves (see bmalloc/MimallocDomains.h). The class that is named chooses one of several heaps, the same one wherever it is
// named. A class that inherits its operator new is the class that declares it.
#if BUSE(HARDENED_MALLOC)
#define WTF_HASH_OF_CLASS(_type) std::integral_constant<uint32_t, ::WTF::hashOfType<_type>()>::value
#define WTF_MALLOC_FOR_CLASS(_type, size) ::WTF::fastMallocForClass(size, WTF_HASH_OF_CLASS(_type))
#define WTF_TRY_MALLOC_FOR_CLASS(_type, size) ::WTF::tryFastMallocForClass(size, WTF_HASH_OF_CLASS(_type))
#define WTF_ZEROED_MALLOC_FOR_CLASS(_type, size) ::WTF::fastZeroedMallocForClass(size, WTF_HASH_OF_CLASS(_type))
#define WTF_ALIGNED_MALLOC_FOR_CLASS(_type, alignment, size) ::WTF::fastAlignedMallocForClass(alignment, size, WTF_HASH_OF_CLASS(_type))
#define WTF_COMPACT_MALLOC_FOR_CLASS(_type, size) WTF_MALLOC_FOR_CLASS(_type, size)
#define WTF_COMPACT_ALIGNED_MALLOC_FOR_CLASS(_type, alignment, size) WTF_ALIGNED_MALLOC_FOR_CLASS(_type, alignment, size)
// For an object that is built on memory from an allocator that is a parameter or an alias.
#define WTF_MALLOC_FOR_CLASS_WITH_ALLOCATOR(_type, _malloc, size) ::WTF::mallocForClass<_malloc>(size, WTF_HASH_OF_CLASS(_type))
#define WTF_ALIGNED_MALLOC_FOR_CLASS_WITH_ALLOCATOR(_type, _malloc, alignment, size) ::WTF::alignedMallocForClass<_malloc>(alignment, size, WTF_HASH_OF_CLASS(_type))
#define WTF_TRY_ALIGNED_MALLOC_FOR_CLASS_WITH_ALLOCATOR(_type, _malloc, alignment, size) ::WTF::tryAlignedMallocForClass<_malloc>(alignment, size, WTF_HASH_OF_CLASS(_type))
// For a macro that is not told the name of the class it stands in. The name of the function has it: operator new and operator new[] draw apart.
#define WTF_MALLOC_FOR_CLASS_OF_THIS_FUNCTION_WITH_ALLOCATOR(_malloc, size) ::WTF::mallocForClass<_malloc>(size, std::integral_constant<uint32_t, ::WTF::hashOfClassName(__PRETTY_FUNCTION__)>::value)
#else
#define WTF_MALLOC_FOR_CLASS(_type, size) ::WTF::fastMalloc(size)
#define WTF_TRY_MALLOC_FOR_CLASS(_type, size) ::WTF::FastMalloc::tryMalloc(size)
#define WTF_ZEROED_MALLOC_FOR_CLASS(_type, size) ::WTF::fastZeroedMalloc(size)
#define WTF_ALIGNED_MALLOC_FOR_CLASS(_type, alignment, size) ::WTF::fastAlignedMalloc(alignment, size)
#define WTF_COMPACT_MALLOC_FOR_CLASS(_type, size) ::WTF::fastCompactMalloc(size)
#define WTF_COMPACT_ALIGNED_MALLOC_FOR_CLASS(_type, alignment, size) ::WTF::fastCompactAlignedMalloc(alignment, size)
#define WTF_MALLOC_FOR_CLASS_WITH_ALLOCATOR(_type, _malloc, size) _malloc::malloc(size)
#define WTF_ALIGNED_MALLOC_FOR_CLASS_WITH_ALLOCATOR(_type, _malloc, alignment, size) _malloc::alignedMalloc(alignment, size)
#define WTF_TRY_ALIGNED_MALLOC_FOR_CLASS_WITH_ALLOCATOR(_type, _malloc, alignment, size) _malloc::tryAlignedMalloc(alignment, size)
#define WTF_MALLOC_FOR_CLASS_OF_THIS_FUNCTION_WITH_ALLOCATOR(_malloc, size) _malloc::malloc(size)
#endif

#define WTF_DEPRECATED_MAKE_FAST_ALLOCATED_IMPL(_type) \
    static_assert(!WTF::usesTZoneHeap<_type>(), "Decendents of TZONE_ALLOCATED classes must also be TZONE_ALLOCATED"); \
    \
    void* operator new(size_t, void* p) { return p; } \
    void* operator new[](size_t, void* p) { return p; } \
    \
    void* operator new(size_t size) \
    { \
        return WTF_MALLOC_FOR_CLASS(_type, size); \
    } \
    \
    void operator delete(void* p) \
    { \
        ::WTF::fastFree(p); \
    } \
    \
    void* operator new[](size_t size) \
    { \
        return WTF_MALLOC_FOR_CLASS(_type, size); \
    } \
    \
    void operator delete[](void* p) \
    { \
        ::WTF::fastFree(p); \
    } \
    \
    /* Over-aligned types (e.g. alignas(64)) select these; without them the */ \
    /* plain operator new above is chosen and the alignment is silently lost. */ \
    void* operator new(size_t size, std::align_val_t alignment) \
    { \
        return WTF_ALIGNED_MALLOC_FOR_CLASS(_type, static_cast<size_t>(alignment), size); \
    } \
    \
    void operator delete(void* p, std::align_val_t) \
    { \
        ::WTF::fastFree(p); \
    } \
    \
    void* operator new[](size_t size, std::align_val_t alignment) \
    { \
        return WTF_ALIGNED_MALLOC_FOR_CLASS(_type, static_cast<size_t>(alignment), size); \
    } \
    \
    void operator delete[](void* p, std::align_val_t) \
    { \
        ::WTF::fastFree(p); \
    } \
    void* operator new(size_t, NotNullTag, void* location) \
    { \
        ASSERT(location); \
        return location; \
    } \
    static void freeAfterDestruction(void* p) \
    { \
        ::WTF::fastFree(p); \
    } \
    using WTFIsFastMallocAllocated = int; \

#define WTF_DEPRECATED_MAKE_FAST_COMPACT_ALLOCATED_IMPL(_type) \
    static_assert(!WTF::usesTZoneHeap<_type>(), "Decendents of TZONE_ALLOCATED classes must also be TZONE_ALLOCATED"); \
    \
    WTF_ALLOW_COMPACT_POINTERS_IMPL; \
    void* operator new(size_t, void* p) { return p; } \
    void* operator new[](size_t, void* p) { return p; } \
    \
    void* operator new(size_t size) \
    { \
        return WTF_COMPACT_MALLOC_FOR_CLASS(_type, size); \
    } \
    \
    void operator delete(void* p) \
    { \
        ::WTF::fastFree(p); \
    } \
    \
    void* operator new[](size_t size) \
    { \
        return WTF_COMPACT_MALLOC_FOR_CLASS(_type, size); \
    } \
    \
    void operator delete[](void* p) \
    { \
        ::WTF::fastFree(p); \
    } \
    \
    /* Over-aligned types (e.g. alignas(64)) select these; without them the */ \
    /* plain operator new above is chosen and the alignment is silently lost. */ \
    void* operator new(size_t size, std::align_val_t alignment) \
    { \
        return WTF_COMPACT_ALIGNED_MALLOC_FOR_CLASS(_type, static_cast<size_t>(alignment), size); \
    } \
    \
    void operator delete(void* p, std::align_val_t) \
    { \
        ::WTF::fastFree(p); \
    } \
    \
    void* operator new[](size_t size, std::align_val_t alignment) \
    { \
        return WTF_COMPACT_ALIGNED_MALLOC_FOR_CLASS(_type, static_cast<size_t>(alignment), size); \
    } \
    \
    void operator delete[](void* p, std::align_val_t) \
    { \
        ::WTF::fastFree(p); \
    } \
    void* operator new(size_t, NotNullTag, void* location) \
    { \
        ASSERT(location); \
        return location; \
    } \
    static void freeAfterDestruction(void* p) \
    { \
        ::WTF::fastFree(p); \
    } \
    using WTFIsFastMallocAllocated = int; \

// FIXME: WTF_DEPRECATED_MAKE_FAST_ALLOCATED should take class name so that we can create malloc_zone per this macro.
// https://bugs.webkit.org/show_bug.cgi?id=205702
#define WTF_DEPRECATED_MAKE_FAST_ALLOCATED(name) \
public: \
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED_IMPL(name) \
private: \
using __thisIsHereToForceASemicolonAfterThisMacro UNUSED_TYPE_ALIAS = int

#define WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(name) \
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED_IMPL(name) \
using __thisIsHereToForceASemicolonAfterThisMacro UNUSED_TYPE_ALIAS = int

#define WTF_DEPRECATED_MAKE_FAST_COMPACT_ALLOCATED(name) \
public: \
    WTF_DEPRECATED_MAKE_FAST_COMPACT_ALLOCATED_IMPL(name) \
private: \
using __thisIsHereToForceASemicolonAfterThisMacro UNUSED_TYPE_ALIAS = int

#define WTF_DEPRECATED_MAKE_STRUCT_FAST_COMPACT_ALLOCATED(name) \
    WTF_DEPRECATED_MAKE_FAST_COMPACT_ALLOCATED_IMPL(name) \
using __thisIsHereToForceASemicolonAfterThisMacro UNUSED_TYPE_ALIAS = int

#if ENABLE(MALLOC_HEAP_BREAKDOWN)

#define WTF_DEPRECATED_MAKE_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER_IMPL(classname, heapgroup) \
    void* operator new(size_t, void* p) { return p; } \
    void* operator new[](size_t, void* p) { return p; } \
    \
    void* operator new(size_t size) \
    { \
        return heapgroup##Malloc::malloc(size); \
    } \
    \
    void operator delete(void* p) \
    { \
        heapgroup##Malloc::free(p); \
    } \
    \
    void* operator new[](size_t size) \
    { \
        return heapgroup##Malloc::malloc(size); \
    } \
    \
    void operator delete[](void* p) \
    { \
        heapgroup##Malloc::free(p); \
    } \
    void* operator new(size_t, NotNullTag, void* location) \
    { \
        ASSERT(location); \
        return location; \
    } \
    static void freeAfterDestruction(void* p) \
    { \
        heapgroup##Malloc::free(p); \
    } \
    using WTFIsFastMallocAllocated = int; \

#define WTF_DEPRECATED_MAKE_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(classname, heapgroup) \
public: \
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER_IMPL(classname, heapgroup) \
private: \
using __thisIsHereToForceASemicolonAfterThisMacro UNUSED_TYPE_ALIAS = int

#define WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(className, heapgroup) \
private: \
public: \
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER_IMPL(className, heapgroup) \
using __thisIsHereToForceASemicolonAfterThisMacro UNUSED_TYPE_ALIAS = int

#define WTF_DEPRECATED_MAKE_FAST_COMPACT_ALLOCATED_WITH_HEAP_IDENTIFIER(className, heapgroup) \
    WTF_ALLOW_COMPACT_POINTERS; \
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(className, heapgroup)

#define WTF_DEPRECATED_MAKE_STRUCT_FAST_COMPACT_ALLOCATED_WITH_HEAP_IDENTIFIER(className, heapgroup) \
    WTF_ALLOW_STRUCT_COMPACT_POINTERS; \
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(className, heapgroup)

#else // ENABLE(MALLOC_HEAP_BREAKDOWN)

#define WTF_DEPRECATED_MAKE_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER_IMPL(className, heapgroup) \
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED_IMPL(className)

#define WTF_DEPRECATED_MAKE_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(className, heapgroup) \
public: \
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER_IMPL(className, heapgroup) \
private: \
using __thisIsHereToForceASemicolonAfterThisMacro UNUSED_TYPE_ALIAS = int

#define WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(className, heapgroup) \
public: \
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER_IMPL(className, heapgroup) \
using __thisIsHereToForceASemicolonAfterThisMacro UNUSED_TYPE_ALIAS = int

#define WTF_DEPRECATED_MAKE_FAST_COMPACT_ALLOCATED_WITH_HEAP_IDENTIFIER_IMPL(className, heapgroup) \
    WTF_DEPRECATED_MAKE_FAST_COMPACT_ALLOCATED_IMPL(className)

#define WTF_DEPRECATED_MAKE_FAST_COMPACT_ALLOCATED_WITH_HEAP_IDENTIFIER(className, heapgroup) \
public: \
    WTF_DEPRECATED_MAKE_FAST_COMPACT_ALLOCATED_WITH_HEAP_IDENTIFIER_IMPL(className, heapgroup) \
private: \
using __thisIsHereToForceASemicolonAfterThisMacro UNUSED_TYPE_ALIAS = int

#define WTF_DEPRECATED_MAKE_STRUCT_FAST_COMPACT_ALLOCATED_WITH_HEAP_IDENTIFIER(className, heapgroup) \
public: \
    WTF_DEPRECATED_MAKE_FAST_COMPACT_ALLOCATED_WITH_HEAP_IDENTIFIER_IMPL(className, heapgroup) \
using __thisIsHereToForceASemicolonAfterThisMacro UNUSED_TYPE_ALIAS = int

#endif // ENABLE(MALLOC_HEAP_BREAKDOWN)

// delete(T*, std::destroying_delete_t, size_t) is preferred over delete(void*)
// in overload resolution, so we can use it to interpose before calling delete(void*).
// Note: WTF_OVERRIDE_DELETE_FOR_CHECKED_PTR must be declared in every subclass.
#define WTF_OVERRIDE_DELETE_FOR_CHECKED_PTR_IMPL(T) \
void operator delete(T* object, std::destroying_delete_t, size_t size) { \
    ASSERT_UNUSED(size, sizeof(T) == size); \
    object->setDidBeginCheckedPtrDeletion(); \
    object->T::~T(); \
    if (object->checkedPtrCountWithoutThreadCheck()) [[unlikely]] { \
        secureZeroBytes(*object); \
        return; \
    } \
    T::operator delete(object); \
} \
using WTFDidOverrideDeleteForCheckedPtr = int;

// Note: WTF_OVERRIDE_DELETE_FOR_CHECKED_PTR must be declared in the most derived subclass.
#define WTF_OVERRIDE_DELETE_FOR_CHECKED_PTR(ClassName) \
public: \
    WTF_OVERRIDE_DELETE_FOR_CHECKED_PTR_IMPL(ClassName) \
private: \
using __thisIsHereToForceASemicolonAfterWTFOverrideDelete UNUSED_TYPE_ALIAS = int

#define WTF_STRUCT_OVERRIDE_DELETE_FOR_CHECKED_PTR(ClassName) \
    WTF_OVERRIDE_DELETE_FOR_CHECKED_PTR_IMPL(ClassName) \
using __thisIsHereToForceASemicolonAfterWTFOverrideDelete UNUSED_TYPE_ALIAS = int
