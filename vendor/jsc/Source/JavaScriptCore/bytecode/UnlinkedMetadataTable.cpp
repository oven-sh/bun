/*
 * Copyright (C) 2019-2023, 2026 Apple Inc. All rights reserved.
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

#include "config.h"
#include "UnlinkedMetadataTable.h"

#include "BytecodeStructs.h"
#include "UnlinkedMetadataTableInlines.h"
#include <wtf/CheckedArithmetic.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

DEFINE_ALLOCATOR_WITH_HEAP_IDENTIFIER(MetadataTable);
DEFINE_ALLOCATOR_WITH_HEAP_IDENTIFIER(UnlinkedMetadataTable);

#if CPU(ADDRESS64)
static_assert((UnlinkedMetadataTable::s_maxMetadataAlignment >=
#define JSC_ALIGNMENT_CHECK(size) size) && (size >=
FOR_EACH_BYTECODE_METADATA_ALIGNMENT(JSC_ALIGNMENT_CHECK)
#undef JSC_ALIGNMENT_CHECK
1));
#else
#define JSC_ALIGNMENT_CHECK(size) static_assert(size <= UnlinkedMetadataTable::s_maxMetadataAlignment);
FOR_EACH_BYTECODE_METADATA_ALIGNMENT(JSC_ALIGNMENT_CHECK)
#undef JSC_ALIGNMENT_CHECK
#endif

#if ENABLE(METADATA_STATISTICS)
size_t MetadataStatistics::unlinkedMetadataCount = 0;
size_t MetadataStatistics::size32MetadataCount = 0;
size_t MetadataStatistics::totalMemory = 0;
size_t MetadataStatistics::perOpcodeCount[NUMBER_OF_BYTECODE_WITH_METADATA] { 0 };
size_t MetadataStatistics::numberOfCopiesFromLinking = 0;
size_t MetadataStatistics::linkingCopyMemory = 0;

void MetadataStatistics::reportMetadataStatistics()
{
    static constexpr bool verbose = true;

    dataLogLn("\nMetadata statistics\n");

    totalMemory += unlinkedMetadataCount * sizeof(UnlinkedMetadataTable::LinkingData);
    totalMemory += size32MetadataCount * (UnlinkedMetadataTable::s_offset32TableSize);
    totalMemory += linkingCopyMemory;
    dataLogLn("total memory: ", totalMemory);
    if (verbose)
        dataLogLn("\t of which due to multiple linked copies: ", linkingCopyMemory);

    dataLogLn("# of unlinked metadata tables created: ", unlinkedMetadataCount);
    dataLogLn("# of which were 32bit: ", size32MetadataCount);
    dataLogLn("# of copies from linking: ", numberOfCopiesFromLinking);
    dataLogLn();

    if (!verbose)
        return;

    dataLogLn("Per opcode statistics:");
    std::array<unsigned, NUMBER_OF_BYTECODE_WITH_METADATA> opcodeIds;
    std::array<size_t, NUMBER_OF_BYTECODE_WITH_METADATA> memoryUsagePerOpcode;
    for (unsigned i = 0; i < NUMBER_OF_BYTECODE_WITH_METADATA; ++i) {
        opcodeIds[i] = i;
        memoryUsagePerOpcode[i] = perOpcodeCount[i] * metadataSize(static_cast<OpcodeID>(i));
    }
    std::ranges::sort(opcodeIds, [&](auto a, auto b) {
        return memoryUsagePerOpcode[a] > memoryUsagePerOpcode[b];
    });
    for (unsigned i = 0; i < NUMBER_OF_BYTECODE_WITH_METADATA; ++i) {
        auto id = opcodeIds[i];
        auto numberOfEntries = perOpcodeCount[id];
        if (!numberOfEntries)
            continue;
        dataLogLn(opcodeNames[id], ":");
        dataLogLn("\tnumber of entries: ", numberOfEntries);
        dataLogLn("\tmemory usage: ", memoryUsagePerOpcode[id]);
    }
}
#endif

bool UnlinkedMetadataTable::finalize()
{
    ASSERT(!m_isFinalized);
    m_isFinalized = true;
    if (!m_hasMetadata) {
        MetadataTableMalloc::free(m_rawBuffer);
        m_rawBuffer = nullptr;
        return true;
    }

    unsigned offset;
    {
        CheckedUint32 checkedOffset = offsetOfFirstMetadata;
        Offset32* buffer = preprocessBuffer();
        for (unsigned i = 0; i < s_offsetTableEntries - 1 && !checkedOffset.hasOverflowed(); i++) {
            unsigned numberOfEntries = buffer[i];
            if (!numberOfEntries) {
                buffer[i] = checkedOffset.value();
                continue;
            }
            buffer[i] = checkedOffset.value(); // We align when we access this.
            unsigned alignment = metadataAlignment(static_cast<OpcodeID>(i));
            ASSERT(alignment <= s_maxMetadataAlignment);

#if CPU(ADDRESS64)
            ASSERT(checkedOffset.value() == roundUpToMultipleOf(alignment, checkedOffset.value()));
#endif
            unsigned alignedOffset = roundUpToMultipleOf(alignment, checkedOffset.value());
            if (alignedOffset < checkedOffset.value()) {
                checkedOffset.overflowed();
                break;
            }
            checkedOffset = alignedOffset;

            checkedOffset += CheckedUint32(numberOfEntries) * metadataSize(static_cast<OpcodeID>(i));
#if ENABLE(METADATA_STATISTICS)
            // In the unlikely event of an overflow, MetadataStatistics::perOpcodeCount
            // will not be accurate. But this is OK because these stats are only used for
            // development time analysis where overflow is not expected.
            MetadataStatistics::perOpcodeCount[i] += numberOfEntries;
#endif
        }

        // Each computed offset is stored as Offset32 (with an additional s_offset32TableSize bias in the
        // 32-bit layout) and totalSize() sums the value profile size with that biased offset as unsigned.
        // Reject any function whose metadata cannot be addressed within those limits. The value profiles
        // and the LinkingData are allocated by link(), which sizes that allocation from totalSize().
        CheckedUint32 checkedValueProfileSize = m_numValueProfiles;
        checkedValueProfileSize *= static_cast<unsigned>(sizeof(EncodedJSValue));

        // On 32-bits, also guard against potential malloc size overflow in the link()
        // allocation, where we add sizeof(LinkingData). On 64-bit, sizes are
        // auto-casted to a 64-bit size_t that can handle the addition, and hence, does
        // not need this padding to reserve space for the size of sizeof(LinkingData).
        unsigned paddingFor32Bit = 0;
        if constexpr (sizeof(size_t) == sizeof(unsigned))
            paddingFor32Bit = sizeof(LinkingData);

        if ((checkedOffset + s_offset32TableSize + checkedValueProfileSize + paddingFor32Bit).hasOverflowed()) [[unlikely]] {
            MetadataTableMalloc::free(m_rawBuffer);
            m_rawBuffer = nullptr;
            m_hasMetadata = false;
            m_is32Bit = false;
            m_numValueProfiles = 0;
            return false; // Failure.
        }

        ASSERT(!checkedOffset.hasOverflowed());
        ASSERT(!checkedValueProfileSize.hasOverflowed());
        offset = checkedOffset.value();
        buffer[s_offsetTableEntries - 1] = offset;
        m_is32Bit = offset > UINT16_MAX || metadataTablesAlwaysHave32BitOffsets();
    }

#if ENABLE(METADATA_STATISTICS)
    MetadataStatistics::unlinkedMetadataCount++;
    if (m_is32Bit)
        MetadataStatistics::size32MetadataCount++;
    MetadataStatistics::totalMemory += offset;
    static std::once_flag once;
    std::call_once(once, [] {
        std::atexit(MetadataStatistics::reportMetadataStatistics);
    });
#endif

    ASSERT(!m_isLinked);
    if (m_is32Bit) {
        uint8_t* newBuffer = reinterpret_cast_ptr<uint8_t*>(MetadataTableMalloc::malloc(s_offset16TableSize + s_offset32TableSize));
        // An all-zero 16-bit offset table is how MetadataTable::is32Bit() recognizes this layout.
        zeroSpan(unsafeMakeSpan(newBuffer, s_offset16TableSize));
        Offset32* buffer = std::bit_cast<Offset32*>(newBuffer + s_offset16TableSize);
        for (unsigned i = 0; i < s_offsetTableEntries; ++i)
            buffer[i] = preprocessBuffer()[i] + s_offset32TableSize;
        MetadataTableMalloc::free(m_rawBuffer);
        m_rawBuffer = newBuffer;
    } else {
        uint8_t* newBuffer = reinterpret_cast_ptr<uint8_t*>(MetadataTableMalloc::malloc(s_offset16TableSize));
        Offset16* buffer = std::bit_cast<Offset16*>(newBuffer);
        for (unsigned i = 0; i < s_offsetTableEntries; ++i)
            buffer[i] = preprocessBuffer()[i];
        MetadataTableMalloc::free(m_rawBuffer);
        m_rawBuffer = newBuffer;
    }
    return true;
}

UnlinkedMetadataTable::~UnlinkedMetadataTable()
{
    ASSERT(!m_isLinked);
    if (m_hasMetadata && m_rawBuffer)
        MetadataTableMalloc::free(m_rawBuffer);
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
