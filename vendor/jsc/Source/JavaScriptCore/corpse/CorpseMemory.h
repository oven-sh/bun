/*
 * Copyright (C) 2026 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#if ENABLE(LIB_JSC_TOOLS)

#include <JavaScriptCore/CorpseAddress.h>
#include <JavaScriptCore/CorpseTaskHandle.h>
#include <stdint.h>
#include <wtf/ForbidHeapAllocation.h>
#include <wtf/HashMap.h>
#include <wtf/RefPtr.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/Vector.h>

#if OS(DARWIN)
#include <mach/mach.h>
#endif

namespace JSC::Corpse {

// Memory represents the memory map of the Snapshot, and is the manager through which
// the client can request views into the remote memory. The views are requested as
// a Memory::Ptr to a type, or a Memory::Span of a range of memory. Memory will map
// the remote memory into this process' address space as Regions (in multiples of
// pages), and manage the life cycle of these Regions.
//
// When mapping a Region, Memory aims to map the smallest range possible. Hence, it is
// possible that subsequest requests land in the same address range as an existing
// Region but spans more pages beyond the end of the existing Region. In such a
// scenario, we'll map a new Region that may overlap an existing Region. We do expect
// this scenario to be rare. Regardless, as a consequence of these multiple mappings,
// when comparing addresses for uniqueness, the client should always use the remote
// Address.
//
// Wnen searching for matching Regions, we always use the Address at the start of the
// page that the object of interest is located in. Theoretically, it is possible that
// there exists a Region that started on a lower Address page and spans past the end of
// the object. However, we do not bother searching for this case because:
//
// 1. For the common case, we'll be asking for objects that fit entirely within a page.
//    So, overlapping Regions don't come into play there.
// 2. For cases where an object spans multiple pages, and the object starts in this
//    page, there wouldn't be a preceding object that would span past this page since
//    2 objects cannot overlap.
// 3. There's a chance that the object is embedded in a much bigger object that spans
//    multiple pages. This is the only case where it is possible to have the extra large
//    pre-existing Region that can starts at a lower Address but still spans past the
//    end of the object. This case should be rare enough that the extra cost (of having
//    a redundant Region mapping) is ok to accept.
//
// Ptr and Span will ref and deref the Region that serves as their underlying
// backing.

class Memory {
    WTF_FORBID_HEAP_ALLOCATION; // Because Memory is always embedded in its owner Snapshot.
public:
#if OS(DARWIN)
    using KernelResult = kern_return_t;
    static constexpr KernelResult kernelSuccess = KERN_SUCCESS;
#else
    using KernelResult = int; // An errno.
    static constexpr KernelResult kernelSuccess = 0;
#endif

    enum class Error : uint8_t {
        None,
        InvalidRequest,    // Zero size, or the range runs off the end of the address space.
        UnmappedHole,      // The corpse does not have the range mapped over its whole length.
        NotReadable,       // Some page of the range denies read access.
        OutOfAddressSpace, // No room to place the mapping in this process.
        Unknown,           // kernelResult() says what the kernel reported.
    };

    template<typename T> class Ptr; // See CorpseMemoryPtr.h.
    template<typename T> class Span; // See CorpseMemorySpan.h.

    explicit Memory(TaskHandle::Cookie snapshotCookie);
    ~Memory();

    Memory(const Memory&) = delete;
    Memory& operator=(const Memory&) = delete;

    template<typename T> Ptr<T> ptr(Address);
    template<typename T> Span<T> span(Address, size_t count);

    size_t regionCount() const;
    size_t mappedPageCount() const;

    void dump(const char* indent = "    ") const;

    static size_t pageSize();

private:
    struct MapResult;

    class Region {
        WTF_MAKE_TZONE_ALLOCATED(Region);
    public:
        static MapResult create(Memory&, Address remoteBase, size_t pageCount, size_t offset);
        ~Region();

        Address remoteBase() const { return m_remoteBase; }
        size_t pageCount() const { return m_pageCount; }
        const uint8_t* localBase() const { return m_localBase; }
        unsigned refCount() const { return m_refCount; }

        void ref() { ++m_refCount; }
        void deref();

    private:
        Region(Memory&, Address remoteBase, size_t pageCount, const uint8_t* localBase);

        Memory& m_memory;
        Address m_remoteBase;
        size_t m_pageCount { 0 };
        const uint8_t* m_localBase { nullptr };
        unsigned m_refCount { 1 };
    };

    struct MapResult {
        RefPtr<Region> region { };
        const uint8_t* data { nullptr };
        Error error { Error::None };
        KernelResult kernelResult { kernelSuccess };
    };

    MapResult map(Address, size_t bytes);

    void addRegion(RefPtr<Region>);
    void removeRegion(Region*);

    TaskHandle::Cookie m_snapshotCookie { TaskHandle::invalidCookie };

    // The Address key must be page aligned. The value is a Vector because there
    // can be more than one Region of different sizes which start at the same page
    // Address. The Vector is sorted in ascending size (i.e. pageCount).
    HashMap<Address, Vector<RefPtr<Region>>> m_regions;
};

} // namespace JSC::Corpse

#include <JavaScriptCore/CorpseMemoryPtr.h>
#include <JavaScriptCore/CorpseMemorySpan.h>

#endif // ENABLE(LIB_JSC_TOOLS)
