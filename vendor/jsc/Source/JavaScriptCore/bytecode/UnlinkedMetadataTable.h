/*
 * Copyright (C) 2018-2023, 2026 Apple Inc. All rights reserved.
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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include "Opcode.h"
#include "ValueProfile.h"
#include <wtf/Ref.h>
#include <wtf/RefCounted.h>

#include <wtf/SystemMalloc.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

class VM;

DECLARE_ALLOCATOR_WITH_HEAP_IDENTIFIER(MetadataTable);
// using MetadataTableMalloc = SystemMalloc;
DECLARE_ALLOCATOR_WITH_HEAP_IDENTIFIER(UnlinkedMetadataTable);

class MetadataTable;

#if ENABLE(METADATA_STATISTICS)
struct MetadataStatistics {
    static size_t unlinkedMetadataCount;
    static size_t size32MetadataCount;
    static size_t totalMemory;
    static size_t perOpcodeCount[NUMBER_OF_BYTECODE_WITH_METADATA];
    static size_t numberOfCopiesFromLinking;
    static size_t linkingCopyMemory;

    static void reportMetadataStatistics();
};
#endif


class UnlinkedMetadataTable : public ThreadSafeRefCounted<UnlinkedMetadataTable> {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(UnlinkedMetadataTable, UnlinkedMetadataTable);
    friend class LLIntOffsetsExtractor;
    friend class MetadataTable;
    friend struct CachedMetadataSteps;
    template<typename> friend class CachedCodeBlock;
#if ENABLE(METADATA_STATISTICS)
    friend struct MetadataStatistics;
#endif
public:
    static constexpr unsigned s_maxMetadataAlignment = 8;

    struct LinkingData {
        Ref<UnlinkedMetadataTable> unlinkedMetadata;
        std::atomic<unsigned> refCount;
        // How many of the table's call sites own a CallSiteData (LazyCallLinkInfo): what the table does not hold inline any
        // more but still owns. Only the mutator writes it; collector threads read it (MetadataTable::sizeOfOwnCallSiteDatas()).
        std::atomic<unsigned> numberOfOwnCallSiteDatas { 0 };
        // One SpeculatedType per value profile, allocated the first time one of them has something to predict.
        std::atomic<SpeculatedType*> valueProfilePredictions { nullptr };
    };

#if CPU(ADDRESS64)
    static_assert(sizeof(LinkingData) == 3 * sizeof(void*), "numberOfOwnCallSiteDatas fits where there was padding");
#endif

    ~UnlinkedMetadataTable();

    unsigned addEntry(OpcodeID);
    unsigned addValueProfile();
    // A run of profiles that one operation names by the first of them.
    unsigned addValueProfiles(unsigned count);
    // Forget all entries and value profiles added so far (only valid before finalize()); used when the
    // instruction stream is re-emitted by the bytecode optimizer.
    void restartForReemit();

    size_t sizeInBytesForGC();

    [[nodiscard]] bool finalize();

    RefPtr<MetadataTable> link();

    static Ref<UnlinkedMetadataTable> create()
    {
        return adoptRef(*new UnlinkedMetadataTable);
    }

    template <typename Bytecode>
    unsigned numEntries();

    bool isFinalized() { return m_isFinalized; }
    bool hasMetadata() { return m_hasMetadata; }

    unsigned numValueProfiles() const { return m_numValueProfiles; }

    TriState didOptimize() const { return m_didOptimize; }
    void setDidOptimize(TriState didOptimize) { m_didOptimize = didOptimize; }

private:
    enum EmptyTag { Empty };

    UnlinkedMetadataTable();
    UnlinkedMetadataTable(bool is32Bit, unsigned numValueProfiles);
    UnlinkedMetadataTable(unsigned numValueProfiles, std::span<const uint32_t> persistentSteps);
    UnlinkedMetadataTable(EmptyTag);

    static Ref<UnlinkedMetadataTable> create(bool is32Bit, unsigned numValueProfiles)
    {
        return adoptRef(*new UnlinkedMetadataTable(is32Bit, numValueProfiles));
    }

    // The table as the bytecode cache stores it: (opcode << 24 | entry count) for each opcode that has entries, in memory
    // that outlives the VM. Counts, not offsets: sizeof(Op::Metadata) differs between the C++ ABIs a payload moves
    // between, so expandSteps() lays the table out with this build's sizes. Until a CodeBlock is linked the table owns
    // no buffer and expands the steps straight into the linked buffer at link().
    static constexpr unsigned stepIndexShift = 24;
    static constexpr uint32_t stepCountMask = (1u << stepIndexShift) - 1;
    static Ref<UnlinkedMetadataTable> createFromPersistentSteps(unsigned numValueProfiles, std::span<const uint32_t> steps)
    {
        return adoptRef(*new UnlinkedMetadataTable(numValueProfiles, steps));
    }
    // Offset of the end of the metadata (the table's last entry); with table null, computes only that.
    template<typename OffsetType> static unsigned expandSteps(std::span<const uint32_t>, OffsetType* table);
    static bool stepsNeed32BitOffsets(std::span<const uint32_t> steps) { return expandSteps<Offset32>(steps, nullptr) > UINT16_MAX; }
    bool isBackedBySteps() const { return m_isBackedBySteps; }

    static Ref<UnlinkedMetadataTable> empty()
    {
        return adoptRef(*new UnlinkedMetadataTable(Empty));
    }

    void unlink(MetadataTable&);

    size_t sizeInBytesForGC(MetadataTable&);

    unsigned totalSize() const
    {
        ASSERT(m_isFinalized);
        unsigned valueProfileSize = m_numValueProfiles * sizeof(EncodedJSValue);
        if (m_isBackedBySteps && !m_isLinked)
            return valueProfileSize + expandSteps<Offset32>(std::span { m_steps, m_stepsCount }, nullptr);
        if (m_is32Bit)
            return valueProfileSize + offsetTable32()[s_offsetTableEntries - 1];
        return valueProfileSize + offsetTable16()[s_offsetTableEntries - 1];
    }

    unsigned offsetTableSize() const
    {
        ASSERT(m_isFinalized);
        if (m_is32Bit)
            return s_offset16TableSize + s_offset32TableSize;
        return s_offset16TableSize;
    }


    using Offset32 = uint32_t;
    using Offset16 = uint16_t;

    static constexpr unsigned s_offsetTableEntries = NUMBER_OF_BYTECODE_WITH_METADATA + 1; // one extra entry for the "end" offset;

    // Not to break alignment of 32bit offset table, we round up size with sizeof(Offset32).
    static constexpr unsigned s_offset16TableSize = roundUpToMultipleOf<sizeof(Offset32)>(s_offsetTableEntries * sizeof(Offset16));
    // Not to break alignment of the metadata calculated based on the alignment of s_offset16TableSize, s_offset32TableSize must be rounded by 8.
    // Then, s_offset16TableSize and s_offset16TableSize + s_offset32TableSize offer the same alignment characteristics for subsequent Metadata.
    static constexpr unsigned s_offset32TableSize = roundUpToMultipleOf<s_maxMetadataAlignment>(s_offsetTableEntries * sizeof(Offset32));

    // While no MetadataTable shares m_rawBuffer (!m_isLinked), the buffer holds only the offset table.
    unsigned prefixSize() const { return m_isLinked ? m_numValueProfiles * sizeof(EncodedJSValue) + sizeof(LinkingData) : 0; }
    void* buffer() const { return m_rawBuffer + prefixSize(); }
    Offset32* preprocessBuffer() const { return std::bit_cast<Offset32*>(m_rawBuffer); }

    Offset16* offsetTable16() const
    {
        ASSERT(!m_is32Bit && (m_isLinked || !m_isBackedBySteps));
        return std::bit_cast<Offset16*>(m_rawBuffer + prefixSize());
    }
    Offset32* offsetTable32() const
    {
        ASSERT(m_is32Bit && (m_isLinked || !m_isBackedBySteps));
        return std::bit_cast<Offset32*>(m_rawBuffer + prefixSize() + s_offset16TableSize);
    }

    bool m_hasMetadata : 1;
    bool m_isFinalized : 1;
    bool m_isLinked : 1;
    bool m_is32Bit : 1;
    bool m_isBackedBySteps : 1 { false };
    TriState m_didOptimize : 2 { TriState::Indeterminate };
    unsigned m_numValueProfiles { 0 };
    unsigned m_stepsCount { 0 };
    const uint32_t* m_steps { nullptr };
    uint8_t* m_rawBuffer; // null while a steps-backed table has no CodeBlock linked
};

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
