/*
 * Copyright (C) 2020 Apple Inc. All rights reserved.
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

#include "ArrayProfile.h"
#include "BytecodeStructs.h"
#include "JSAsyncFunctionGenerator.h"
#include "JSAsyncGenerator.h"
#include "JSGenerator.h"
#include "JSInternalFieldObjectImpl.h"
#include "JSLexicalEnvironment.h"
#include "ScopeOffset.h"
#include "ValueProfile.h"
#include <wtf/BitVector.h>

namespace JSC {

// A generator body saves its locals into trailing slots of its generator object, where slot is an
// internal field index. A module with top-level await saves them into its module environment,
// where slot is a ScopeOffset.
inline ptrdiff_t offsetOfGeneratorFrameSlot(CodeType codeType, unsigned slot)
{
    if (codeType == ModuleCode)
        return JSLexicalEnvironment::offsetOfVariable(ScopeOffset(slot));
    return JSInternalFieldObjectImpl<>::offsetOfInternalField(slot);
}

template<typename Functor>
inline decltype(auto) visitGeneratorFrame(JSCell* frame, const Functor& functor)
{
    switch (frame->type()) {
    case JSGeneratorType:
        return functor(uncheckedDowncast<JSGenerator>(frame));
    case JSAsyncGeneratorType:
        return functor(uncheckedDowncast<JSAsyncGenerator>(frame));
    case JSAsyncFunctionGeneratorType:
        return functor(uncheckedDowncast<JSAsyncFunctionGenerator>(frame));
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
}

inline WriteBarrierBase<Unknown>& generatorFrameSlot(CodeType codeType, JSCell* frame, unsigned slot)
{
    if (codeType == ModuleCode)
        return uncheckedDowncast<JSLexicalEnvironment>(frame)->variableAt(ScopeOffset(slot));
    return visitGeneratorFrame(frame, [&]<typename Generator>(Generator* generator) -> WriteBarrierBase<Unknown>& {
        return generator->frameSlots()[slot - Generator::firstFrameSlotIndex];
    });
}

// The body's bytecode can be regenerated after the wrapper allocated the generator.
inline void validateGeneratorFrameSlots(CodeType codeType, JSCell* frame, unsigned firstSlot, unsigned numberOfSlots)
{
    if (codeType == ModuleCode)
        return;
    visitGeneratorFrame(frame, [&]<typename Generator>(Generator* generator) {
        RELEASE_ASSERT(firstSlot == Generator::firstFrameSlotIndex);
        RELEASE_ASSERT(numberOfSlots <= generator->numberOfFrameSlots());
    });
}

// Keep in sync with LowLevelInterpreter64.asm.
// FIXME: Pass the rank to the functor so callers stop tracking m_valueProfile themselves.
template<typename Block, typename Bytecode, typename Functor>
void forEachLiveGeneratorLocal(Block* codeBlock, const Bytecode& bytecode, const Functor& functor)
{
    unsigned slot = bytecode.m_firstSlot;
    codeBlock->bitVector(bytecode.m_liveLocals).forEachSetBit([&](size_t index) {
        functor(virtualRegisterForLocal(index), slot++);
    });
}

template<typename Block, typename Functor>
void forEachClearedGeneratorSlot(Block* codeBlock, const OpSaveGeneratorLocals& bytecode, const Functor& functor)
{
    unsigned liveLocals = codeBlock->bitVector(bytecode.m_liveLocals).bitCount();
    for (unsigned slot = liveLocals; slot < bytecode.m_numberOfSlots; ++slot)
        functor(bytecode.m_firstSlot + slot);
}

template <typename Bytecode>
unsigned valueProfileOffsetFor(const Bytecode& bytecode, unsigned checkpointIndex)
{
    UNUSED_PARAM(checkpointIndex);
    if constexpr (Bytecode::opcodeID == op_iterator_open) {
        switch (checkpointIndex) {
        case OpIteratorOpen::symbolCall: return bytecode.m_iteratorValueProfile;
        case OpIteratorOpen::getNext: return bytecode.m_nextValueProfile;
        default: RELEASE_ASSERT_NOT_REACHED();
        }

    } else if constexpr (Bytecode::opcodeID == op_async_iterator_open) {
        switch (checkpointIndex) {
        case OpAsyncIteratorOpen::symbolCall: return bytecode.m_iteratorValueProfile;
        case OpAsyncIteratorOpen::getNext: return bytecode.m_nextValueProfile;
        default: RELEASE_ASSERT_NOT_REACHED();
        }

    } else if constexpr (Bytecode::opcodeID == op_iterator_next) {
        switch (checkpointIndex) {
        case OpIteratorNext::computeNext: return bytecode.m_nextResultValueProfile;
        case OpIteratorNext::getDone: return bytecode.m_doneValueProfile;
        case OpIteratorNext::getValue: return bytecode.m_valueValueProfile;
        default: RELEASE_ASSERT_NOT_REACHED();
        }
    } else if constexpr (Bytecode::opcodeID == op_instanceof) {
        switch (checkpointIndex) {
        case OpInstanceof::getHasInstance: return bytecode.m_hasInstanceValueProfile;
        case OpInstanceof::getPrototype: return bytecode.m_prototypeValueProfile;
        default: RELEASE_ASSERT_NOT_REACHED();
        }
    } else 
        return bytecode.m_valueProfile;
}

template<typename Bytecode>
Operand destinationFor(const Bytecode& bytecode, unsigned checkpointIndex, JITType type = JITType::None)
{
    UNUSED_PARAM(checkpointIndex);
    if constexpr (Bytecode::opcodeID == op_iterator_open) {
        switch (checkpointIndex) {
        case OpIteratorOpen::symbolCall: return bytecode.m_iterator;
        case OpIteratorOpen::getNext: return bytecode.m_next;
        default: RELEASE_ASSERT_NOT_REACHED();
        }
        return { };
    } else if constexpr (Bytecode::opcodeID == op_async_iterator_open) {
        switch (checkpointIndex) {
        case OpAsyncIteratorOpen::symbolCall: return bytecode.m_iterator;
        case OpAsyncIteratorOpen::getNext: return bytecode.m_next;
        default: RELEASE_ASSERT_NOT_REACHED();
        }
        return { };
    } else if constexpr (Bytecode::opcodeID == op_iterator_next) {
        switch (checkpointIndex) {
        case OpIteratorNext::computeNext: {
            if (type == JITType::DFGJIT || type == JITType::FTLJIT)
                return Operand::tmp(OpIteratorNext::nextResult);
            return bytecode.m_value; // We reuse value as a temp because its either not used in subsequent bytecodes or written as the temp object .
        }
        case OpIteratorNext::getDone: return bytecode.m_done;
        case OpIteratorNext::getValue: return bytecode.m_value;
        default: RELEASE_ASSERT_NOT_REACHED();
        }
        return { };
    } else if constexpr (Bytecode::opcodeID == op_call_ignore_result) {
        return { };
    } else
        return bytecode.m_dst;
}

// Call-like opcode locations

template<typename Bytecode>
VirtualRegister calleeFor(const Bytecode& bytecode, unsigned checkpointIndex)
{
    UNUSED_PARAM(checkpointIndex);
    if constexpr (Bytecode::opcodeID == op_iterator_open) {
        ASSERT(checkpointIndex == OpIteratorOpen::symbolCall);
        return bytecode.m_symbolIterator;
    } else if constexpr (Bytecode::opcodeID == op_async_iterator_open) {
        ASSERT(checkpointIndex == OpAsyncIteratorOpen::symbolCall);
        return bytecode.m_symbolIterator;
    } else if constexpr (Bytecode::opcodeID == op_iterator_next) {
        ASSERT(checkpointIndex == OpIteratorNext::computeNext);
        return bytecode.m_next;
    } else if constexpr (Bytecode::opcodeID == op_async_iterator_next) {
        return bytecode.m_next;
    } else
        return bytecode.m_callee;
}

template<typename Bytecode>
unsigned argumentCountIncludingThisFor(const Bytecode& bytecode, unsigned checkpointIndex)
{
    UNUSED_PARAM(checkpointIndex);
    if constexpr (Bytecode::opcodeID == op_iterator_open) {
        ASSERT(checkpointIndex == OpIteratorOpen::symbolCall);
        return 1;
    } else if constexpr (Bytecode::opcodeID == op_async_iterator_open) {
        ASSERT(checkpointIndex == OpAsyncIteratorOpen::symbolCall);
        return 1;
    } else if constexpr (Bytecode::opcodeID == op_iterator_next) {
        ASSERT(checkpointIndex == OpIteratorNext::computeNext);
        return 1;
    } else if constexpr (Bytecode::opcodeID == op_async_iterator_next) {
        // yield* forwards a resume value to next() (m_hasValue); for-await calls next() with just `this`.
        return bytecode.m_hasValue ? 2 : 1;
    } else
        return bytecode.m_argc;
}

template<typename Bytecode>
ptrdiff_t stackOffsetInRegistersForCall(const Bytecode& bytecode, unsigned checkpointIndex)
{
    UNUSED_PARAM(checkpointIndex);
    if constexpr (Bytecode::opcodeID == op_iterator_open) {
        ASSERT(checkpointIndex == OpIteratorOpen::symbolCall);
        return CallFrame::headerSizeInRegisters - bytecode.m_iterable.offset();
    } else if constexpr (Bytecode::opcodeID == op_async_iterator_open) {
        ASSERT(checkpointIndex == OpAsyncIteratorOpen::symbolCall);
        return CallFrame::headerSizeInRegisters - bytecode.m_iterable.offset();
    } else if constexpr (Bytecode::opcodeID == op_iterator_next) {
        ASSERT(checkpointIndex == OpIteratorNext::computeNext);
        return CallFrame::headerSizeInRegisters - bytecode.m_iterator.offset();
    } else if constexpr (Bytecode::opcodeID == op_async_iterator_next) {
        return CallFrame::headerSizeInRegisters - bytecode.m_iterator.offset();
    } else
        return bytecode.m_argv;
}

// op_async_iterator_next has no stored VirtualRegister for its optional resume value: like op_call's
// argc/argv model, it's call argument index 1, addressed via m_stackOffset. Only valid when m_hasValue.
inline VirtualRegister resumeValueOperandFor(const OpAsyncIteratorNext& bytecode)
{
    ASSERT(bytecode.m_hasValue);
    return virtualRegisterForArgumentIncludingThis(1, -static_cast<int>(bytecode.m_stackOffset));
}

} // namespace JSC
