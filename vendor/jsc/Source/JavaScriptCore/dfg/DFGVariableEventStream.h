/*
 * Copyright (C) 2012-2017 Apple Inc. All rights reserved.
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

#if ENABLE(DFG_JIT)

#include "DFGMinifiedGraph.h"
#include "DFGVariableEvent.h"
#include "Operands.h"
#include "ValueRecovery.h"
#include <wtf/FixedVector.h>
#include <wtf/Vector.h>

namespace JSC::DFG {

struct UndefinedOperandSpan {
    unsigned firstIndex;
    int minOffset;
    unsigned numberOfRegisters;
};

// Stores the VariableEvents as a byte stream; a stream index is a byte offset into it.
// Each event is a tag byte followed by an optional payload:
//
//   tag = VariableEventKind in the low 4 bits; MovHintEvent and SetLocalEvent carry the
//         OperandKind of their bytecode operand in the high 4 bits
//
//   Reset                     -
//   Birth, Death              ULEB128 MinifiedID
//   BirthToFill, Fill         ULEB128 MinifiedID, DataFormat, register (FPR when the
//                             format is DataFormatDouble, GPR otherwise)
//   BirthToSpill, Spill       ULEB128 MinifiedID, DataFormat, SLEB128 virtual register
//   MovHintEvent              ULEB128 MinifiedID, SLEB128 operand
//   SetLocalEvent             SLEB128 machine register, DataFormat, SLEB128 operand
class VariableEventStream {
public:
    VariableEventStream() = default;
    VariableEventStream(Vector<uint8_t>&& bytes, Vector<unsigned>&& resetOffsets)
        : m_bytes(WTF::move(bytes))
        , m_resetOffsets(WTF::move(resetOffsets))
    {
    }

    unsigned reconstruct(CodeBlock*, CodeOrigin, MinifiedGraph&, unsigned index, Operands<ValueRecovery>&) const;
    unsigned reconstruct(CodeBlock*, CodeOrigin, MinifiedGraph&, unsigned index, Operands<ValueRecovery>&, Vector<UndefinedOperandSpan>*) const;

    static void encode(Vector<uint8_t>&, const VariableEvent&);

private:
    static VariableEvent decode(std::span<const uint8_t>, size_t& offset);

    enum class ReconstructionStyle {
        Combined,
        Separated
    };
    template<ReconstructionStyle style>
    unsigned reconstruct(
        CodeBlock*, CodeOrigin, MinifiedGraph&,
        unsigned index, Operands<ValueRecovery>&, Vector<UndefinedOperandSpan>*) const;

    FixedVector<uint8_t> m_bytes;
    FixedVector<unsigned> m_resetOffsets;
};

class VariableEventStreamBuilder {
    WTF_MAKE_NONCOPYABLE(VariableEventStreamBuilder);
public:
    static constexpr bool verbose = false;

    VariableEventStreamBuilder()
    {
        m_bytes.reserveInitialCapacity(1024);
    }

    void appendAndLog(const VariableEvent& event)
    {
        if (verbose)
            logEvent(event);
        if (event.kind() == Reset)
            m_resetOffsets.append(m_bytes.size());
        VariableEventStream::encode(m_bytes, event);
    }

    unsigned size() const { return m_bytes.size(); }

    VariableEventStream finalize() { return { WTF::move(m_bytes), WTF::move(m_resetOffsets) }; }

private:
    void logEvent(const VariableEvent&);

    Vector<uint8_t> m_bytes;
    Vector<unsigned> m_resetOffsets;
};

} // namespace JSC::DFG

#endif // ENABLE(DFG_JIT)
