/*
 * Copyright (C) 2018-2023 Apple Inc. All rights reserved.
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

#include "MetadataTable.h"
#include "Options.h"
#include "UnlinkedMetadataTable.h"
#include <algorithm>
#include <array>
#include <limits>
#include <wtf/CheckedArithmetic.h>
#include <wtf/FastMalloc.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

// The handlers of LowLevelInterpreterAOT.asm read the 32-bit offset without a look at the 16-bit one, and do not round what they compute from it.
ALWAYS_INLINE bool metadataTablesAlwaysHave32BitOffsets()
{
    return Options::runsCompiledImage();
}

// Every Metadata is aligned here, so all that follow are: they lie in the order of their alignments.
inline constexpr unsigned offsetOfFirstMetadata = roundUpToMultipleOf<UnlinkedMetadataTable::s_maxMetadataAlignment>((NUMBER_OF_BYTECODE_WITH_METADATA + 1) * sizeof(uint16_t));

ALWAYS_INLINE UnlinkedMetadataTable::UnlinkedMetadataTable()
    : m_hasMetadata(false)
    , m_isFinalized(false)
    , m_isLinked(false)
    , m_is32Bit(false)
    , m_rawBuffer(static_cast<uint8_t*>(MetadataTableMalloc::zeroedMalloc(s_offset32TableSize)))
{
}

// A finalized table as it comes out of the bytecode cache: the caller fills in the offset table; the value-profile /
// metadata buffer is allocated at link().
ALWAYS_INLINE UnlinkedMetadataTable::UnlinkedMetadataTable(bool is32Bit, unsigned numValueProfiles)
    : m_hasMetadata(true)
    , m_isFinalized(false)
    , m_isLinked(false)
    , m_is32Bit(is32Bit)
    , m_numValueProfiles(numValueProfiles)
    , m_rawBuffer(static_cast<uint8_t*>(MetadataTableMalloc::zeroedMalloc(is32Bit ? s_offset16TableSize + s_offset32TableSize : s_offset16TableSize)))
{
}

ALWAYS_INLINE UnlinkedMetadataTable::UnlinkedMetadataTable(unsigned numValueProfiles, std::span<const uint32_t> persistentSteps)
    : m_hasMetadata(true)
    , m_isFinalized(true)
    , m_isLinked(false)
    , m_is32Bit(false) // decided by link(), which lays the table out; nothing reads the offset table of an unlinked steps-backed table
    , m_isBackedBySteps(true)
    , m_numValueProfiles(numValueProfiles)
    , m_stepsCount(persistentSteps.size())
    , m_steps(persistentSteps.data())
    , m_rawBuffer(nullptr)
{
}

template<typename OffsetType>
unsigned UnlinkedMetadataTable::expandSteps(std::span<const uint32_t> steps, OffsetType* table)
{
    // finalize()'s layout, from (opcode, count) pairs instead of the preprocess buffer. 64-bit so that counts out of a
    // payload cannot wrap the offset; a table too big for 32-bit offsets is refused rather than truncated.
    static_assert(offsetOfFirstMetadata >= s_offset16TableSize);
    uint64_t offset = offsetOfFirstMetadata;
    unsigned i = 0;
    for (uint32_t step : steps) {
        unsigned opcode = step >> stepIndexShift;
        RELEASE_ASSERT(opcode >= i && opcode < s_offsetTableEntries - 1); // ascending, as the encoder wrote them
        for (; i <= opcode; ++i) {
            if (table)
                table[i] = offset; // aligned when accessed, as in finalize()
        }
        offset = roundUpToMultipleOf(metadataAlignment(static_cast<OpcodeID>(opcode)), offset);
        offset += static_cast<uint64_t>(step & stepCountMask) * metadataSize(static_cast<OpcodeID>(opcode));
        RELEASE_ASSERT(offset + s_offset32TableSize <= std::numeric_limits<Offset32>::max());
    }
    for (; i < s_offsetTableEntries; ++i) {
        if (table)
            table[i] = offset;
    }
    if (offset > UINT16_MAX || metadataTablesAlwaysHave32BitOffsets()) {
        ASSERT(!table || sizeof(OffsetType) == sizeof(Offset32));
        if (table) {
            for (i = 0; i < s_offsetTableEntries; ++i)
                table[i] += s_offset32TableSize;
        }
        return offset + s_offset32TableSize;
    }
    return offset;
}

ALWAYS_INLINE UnlinkedMetadataTable::UnlinkedMetadataTable(EmptyTag)
    : m_hasMetadata(false)
    , m_isFinalized(true)
    , m_isLinked(false)
    , m_is32Bit(false)
    , m_rawBuffer(nullptr)
{
}

ALWAYS_INLINE unsigned UnlinkedMetadataTable::addEntry(OpcodeID opcodeID)
{
    ASSERT(!m_isFinalized && opcodeID < s_offsetTableEntries - 1);
    m_hasMetadata = true;
    return preprocessBuffer()[opcodeID]++;
}

ALWAYS_INLINE void UnlinkedMetadataTable::restartForReemit()
{
    ASSERT(!m_isFinalized && !m_isBackedBySteps);
    memset(preprocessBuffer(), 0, sizeof(Offset32) * s_offsetTableEntries);
    m_numValueProfiles = 0;
    m_hasMetadata = false;
}

ALWAYS_INLINE unsigned UnlinkedMetadataTable::addValueProfile()
{
    return addValueProfiles(1);
}

ALWAYS_INLINE unsigned UnlinkedMetadataTable::addValueProfiles(unsigned count)
{
    ASSERT(!m_isFinalized && count);
    m_hasMetadata = true;
    // Nothing reads value profiles when compiled code runs without a JIT, so all operations share one. An operation that
    // names a run of them (op_restore_generator_locals) stores to every profile of its run, so the table has that many.
    if (Options::runsCompiledImage()) {
        m_numValueProfiles = std::max(m_numValueProfiles, count);
        return 1;
    }
    // The first value profile's offset is 1, since it's negative indexed.
    unsigned first = m_numValueProfiles + 1;
    CheckedUint32 checkedNumValueProfiles = m_numValueProfiles;
    checkedNumValueProfiles += count;
    m_numValueProfiles = checkedNumValueProfiles.hasOverflowed() ? std::numeric_limits<unsigned>::max() : checkedNumValueProfiles.value();
    return first;
}

template <typename Bytecode>
ALWAYS_INLINE unsigned UnlinkedMetadataTable::numEntries()
{
    constexpr auto opcodeID = Bytecode::opcodeID;
    ASSERT(!m_isFinalized && opcodeID < s_offsetTableEntries - 1);
    return preprocessBuffer()[opcodeID];
}

ALWAYS_INLINE size_t UnlinkedMetadataTable::sizeInBytesForGC()
{
    if (m_isFinalized && !m_hasMetadata)
        return 0;

    if (m_is32Bit)
        return s_offset16TableSize + s_offset32TableSize;
    return s_offset16TableSize;
}

ALWAYS_INLINE size_t UnlinkedMetadataTable::sizeInBytesForGC(MetadataTable& metadataTable)
{
    ASSERT(m_isFinalized);

    // In this case, we return the size of the table minus the offset table,
    // which was already accounted for in the UnlinkedCodeBlock.

    // Be careful not to touch m_rawBuffer if this metadataTable is not owning it.
    // It is possible that, m_rawBuffer is realloced in the other thread while we are accessing here.
    size_t result = metadataTable.totalSize();
    if (metadataTable.valueProfilePredictions())
        result += m_numValueProfiles * sizeof(SpeculatedType);
    if (metadataTable.buffer() == buffer()) {
        ASSERT(m_isLinked);
        if (m_is32Bit)
            return result - (s_offset16TableSize + s_offset32TableSize);
        return result - s_offset16TableSize;
    }
    return result;
}

ALWAYS_INLINE RefPtr<MetadataTable> UnlinkedMetadataTable::link()
{
    ASSERT(m_isFinalized);

    if (!m_hasMetadata)
        return nullptr;

    unsigned valueProfileSize = m_numValueProfiles * sizeof(EncodedJSValue);
    unsigned totalSize;
    std::array<Offset32, s_offsetTableEntries> expanded;
    bool expandsSteps = m_isBackedBySteps && !m_isLinked;
    if (expandsSteps) {
        // One walk over the steps sizes the allocation, decides the offset width and produces the table (narrowed below
        // if it fits 16 bits); later CodeBlocks of this UnlinkedCodeBlock copy the linked table.
        unsigned endOffset = expandSteps(std::span { m_steps, m_stepsCount }, expanded.data());
        m_is32Bit = endOffset > UINT16_MAX || metadataTablesAlwaysHave32BitOffsets();
        totalSize = valueProfileSize + endOffset;
    } else
        totalSize = this->totalSize();
    RELEASE_ASSERT(m_is32Bit || !metadataTablesAlwaysHave32BitOffsets());
    unsigned offsetTableSize = this->offsetTableSize();
    uint8_t* buffer = static_cast<uint8_t*>(MetadataTableMalloc::zeroedMalloc(sizeof(LinkingData) + totalSize));
    uint8_t* table = buffer + valueProfileSize + sizeof(LinkingData);
    if (expandsSteps) {
        if (m_is32Bit)
            memcpy(table + s_offset16TableSize, expanded.data(), s_offsetTableEntries * sizeof(Offset32)); // offsetTable16()[0] stays 0: MetadataTable::is32Bit()
        else {
            auto* table16 = std::bit_cast<Offset16*>(table);
            for (unsigned i = 0; i < s_offsetTableEntries; ++i)
                table16[i] = static_cast<Offset16>(expanded[i]);
        }
    } else
        memcpy(table, this->buffer(), offsetTableSize);
    if (!m_isLinked) {
        if (m_rawBuffer)
            MetadataTableMalloc::free(m_rawBuffer);
        m_rawBuffer = buffer;
        m_isLinked = true;
    } else {
#if ENABLE(METADATA_STATISTICS)
        MetadataStatistics::numberOfCopiesFromLinking++;
        MetadataStatistics::linkingCopyMemory += sizeof(LinkingData) + totalSize;
#endif
    }
    return adoptRef(*new (buffer + valueProfileSize + sizeof(LinkingData)) MetadataTable(*this));
}

ALWAYS_INLINE void UnlinkedMetadataTable::unlink(MetadataTable& metadataTable)
{
    ASSERT(m_isFinalized);
    if (!m_hasMetadata)
        return;

    if (metadataTable.buffer() == buffer()) {
        ASSERT(m_isLinked);
        if (m_isBackedBySteps) {
            MetadataTableMalloc::free(m_rawBuffer);
            m_rawBuffer = nullptr;
            m_isLinked = false;
            return;
        }
        unsigned offsetTableSize = this->offsetTableSize();
        uint8_t* compact = static_cast<uint8_t*>(MetadataTableMalloc::malloc(offsetTableSize));
        memcpy(compact, buffer(), offsetTableSize);
        MetadataTableMalloc::free(m_rawBuffer);
        m_rawBuffer = compact;
        m_isLinked = false;
        return;
    }
    MetadataTableMalloc::free(metadataTable.valueProfileBucketsEnd() + -static_cast<ptrdiff_t>(numValueProfiles()));
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
