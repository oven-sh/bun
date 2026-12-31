/*
 * Copyright (C) 2023-2024 Apple Inc. All rights reserved.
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

#include <wtf/Compiler.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

#include <wtf/Platform.h>

#if ENABLE(WEBASSEMBLY)

#include "BytecodeConventions.h"
#include "HandlerInfo.h"
#include "InstructionStream.h"
#include "MacroAssemblerCodeRef.h"
#include "SIMDInfo.h"
#include "WasmFormat.h"
#include "WasmHandlerInfo.h"
#include "WasmIPIntTierUpCounter.h"
#include "WasmOps.h"
#include <array>
#include <limits>
#include <wtf/BitVector.h>
#include <wtf/HashMap.h>
#include <wtf/RefCountedFixedVector.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/Vector.h>

namespace JSC {

class JITCode;

namespace Wasm {

class IPIntCallee;
struct JumpTableEntry;

#define WRITE_TO_METADATA(dst, src, type) \
    do { \
        type tmp = (src); \
        memcpy((dst), &tmp, sizeof(type)); \
    } while (false)

class FunctionIPIntMetadataGenerator {
    WTF_MAKE_TZONE_ALLOCATED(FunctionIPIntMetadataGenerator);
    WTF_MAKE_NONCOPYABLE(FunctionIPIntMetadataGenerator);

    friend class IPIntGenerator;
    friend class IPIntCallee;

public:
    explicit FunctionIPIntMetadataGenerator(size_t bytecodeSize)
    {
        if (bytecodeSize > inlineMetadataCapacity)
            m_metadata.tryReserveInitialCapacity(bytecodeSize);
    }

    bool usesSIMD() const { return m_usesSIMD; }
    bool usesLegacyExceptions() const { return m_usesLegacyExceptions; }
    bool usesModernExceptions() const { return m_usesModernExceptions; }

    const uint8_t* getMetadata() const LIFETIME_BOUND { return m_metadata.span().data(); }

    HashMap<IPIntPC, IPIntTierUpCounter::OSREntryData>& tierUpCounter() LIFETIME_BOUND { return m_tierUpCounter; }

    void addCallTarget(unsigned callProfileIndex, FunctionSpaceIndex target)
    {
        if (callProfileIndex >= m_callTargets.size())
            m_callTargets.grow(callProfileIndex + 1);
        m_callTargets[callProfileIndex] = target;
    }

    static constexpr unsigned numTrackedHotLocals = 6;
    using HotLocals = std::array<uint32_t, numTrackedHotLocals>;
    using LocalInitBytecode = Vector<uint8_t, 8>;
    static constexpr uint32_t noHotLocal = std::numeric_limits<uint32_t>::max();

    static constexpr int32_t minimumHotLocalScore = 4;

    // Both a pinned local and a cached one store through to the slot. Pinning still costs
    // a move on a write from a temp, because that temp's register cannot be stolen. A
    // non-pinned local can take the temp's register.
    void recordLocalRead(uint32_t index) { adjustLocalScore(index, 1); }
    void recordLocalWrite(uint32_t index) { adjustLocalScore(index, -1); }

    void enterLoop()
    {
        if (!m_loopDepth && m_localScores.isEmpty() && m_numLocals)
            m_localScores.fill(0, m_numLocals);
        ++m_loopDepth;
    }
    void exitLoop()
    {
        ASSERT(m_loopDepth);
        --m_loopDepth;
    }
    unsigned loopDepth() const { return m_loopDepth; }

    void adjustLocalScore(uint32_t index, int32_t delta)
    {
        if (!m_loopDepth)
            return;
        ASSERT(index < m_localScores.size());
        m_localScores[index] += delta;
    }

    HotLocals hotLocals() const;

private:
    static constexpr size_t inlineMetadataCapacity = 256;

    struct MetadataBufferMalloc final : public FastMalloc {
        static constexpr ALWAYS_INLINE size_t nextCapacity(size_t capacity) { return capacity + capacity; }
    };
    using MetadataBuffer = Vector<uint8_t, inlineMetadataCapacity, UnsafeVectorOverflow, 16, MetadataBufferMalloc>;

    inline void addBlankSpace(size_t);
    template <typename T> inline void addBlankSpace() { addBlankSpace(sizeof(T)); };

    template <typename T> inline void appendMetadata(T t)
    {
        auto size = m_metadata.size();
        addBlankSpace<T>();
        WRITE_TO_METADATA(m_metadata.mutableSpan().data() + size, t, T);
    };

    void addLength(size_t length);
    void addMemorySize(uint8_t memoryIndex, size_t length);
    void addMemoryGrow(uint8_t memoryIndex, size_t length);
    void addTableAccess(uint32_t index, size_t length);
    void addRefFunc(uint32_t index, size_t length);
    void addElemDrop(uint32_t index, size_t length);
    void addDataAccess(uint32_t index, size_t length);
    void addMemoryInit(uint8_t memoryIndex, uint32_t dataIndex, size_t length);
    void addMemoryFill(uint8_t memoryIndex, size_t length);
    void addMemoryCopy(uint8_t dstMemoryIndex, uint8_t srcMemoryIndex, size_t length);
    void addAtomicMemoryAccess(uint8_t memoryIndex, uint64_t offset, size_t length);

    MetadataBuffer m_metadata { };

    uint32_t m_bytecodeOffset { 0 };
    float m_expectedFunctionCost { 0 };
    Vector<float, 4> m_loopCosts;
    unsigned m_stackCheckSizeInV128 { 0 };
    unsigned m_maxCalleeStackSize { 0 };
    unsigned m_maxStackSize { 0 };
    unsigned m_maxTryDepth { 0 };
    unsigned m_numLocals { 0 };
    unsigned m_numAlignedRethrowSlots { 0 };
    unsigned m_numArguments { 0 };
    unsigned m_nonArgLocalOffset { 0 };
    bool m_usesSIMD { false };
    bool m_usesLegacyExceptions { false };
    bool m_usesModernExceptions { false };
    Vector<FunctionSpaceIndex> m_callTargets { };
    LocalInitBytecode m_localInitBytecode { };
    Vector<int32_t, 8> m_localScores { };
    unsigned m_loopDepth { 0 };

    HashMap<IPIntPC, IPIntTierUpCounter::OSREntryData> m_tierUpCounter;
    Vector<UnlinkedHandlerInfo> m_exceptionHandlers;
};

void FunctionIPIntMetadataGenerator::addBlankSpace(size_t size)
{
    m_metadata.grow(m_metadata.size() + size);
}

} } // namespace JSC::Wasm

#endif // ENABLE(WEBASSEMBLY)

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
