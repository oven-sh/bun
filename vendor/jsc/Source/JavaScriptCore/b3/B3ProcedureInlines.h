/*
 * Copyright (C) 2015 Apple Inc. All rights reserved.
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

#if ENABLE(B3_JIT)

#include "AirCode.h"
#include "B3BasicBlock.h"
#include "B3Procedure.h"
#include "B3Value.h"

namespace JSC::B3 {

template<typename ValueType, typename... Arguments>
ValueType* Procedure::add(Arguments... arguments)
{
    if constexpr (std::is_same_v<ValueType, Value>) {
        if (Value::opcodeFromConstructor(arguments...) == Select)
            m_usesSelect = true;
    }
    if constexpr (std::is_same_v<ValueType, ConstPtrValue>)
        didAddPointerConstant(arguments...);
    return static_cast<ValueType*>(addValueImpl(Value::allocateIn<ValueType>(arenaOrNull(), arguments...)));
}

inline Type Procedure::extractFromTuple(Type tuple, unsigned index) const
{
    ASSERT(tuple.tupleIndex() < m_tuples.size());
    ASSERT(index < m_tuples[tuple.tupleIndex()].size());
    return m_tuples[tuple.tupleIndex()][index];
}

inline SparseCollection<Air::StackSlot>& Procedure::stackSlots() { return m_code->stackSlots(); }
inline const SparseCollection<Air::StackSlot>& Procedure::stackSlots() const { return m_code->stackSlots(); }

} // namespace JSC::B3

#endif // ENABLE(B3_JIT)
