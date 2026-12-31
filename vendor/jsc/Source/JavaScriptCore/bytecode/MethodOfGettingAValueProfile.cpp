/*
 * Copyright (C) 2012-2020 Apple Inc. All rights reserved.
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
#include "MethodOfGettingAValueProfile.h"

#if ENABLE(DFG_JIT)

#include "ArithProfile.h"
#include "BytecodeStructs.h"
#include "CCallHelpers.h"
#include "CodeBlock.h"
#include "InlineCallFrame.h"
#include "JITOperations.h"
#include "JSCJSValueInlines.h"

namespace JSC {

void MethodOfGettingAValueProfile::emitReportGeneratorLocals(CCallHelpers& jit, VM& vm, const CodeOrigin& exitOrigin) const
{
    if (m_kind != Kind::GeneratorLocalValueProfiles)
        return;

    InlineCallFrame* inlineCallFrame = m_codeOrigin.inlineCallFrame();
    const CodeOrigin* codeOrigin = &exitOrigin;
    while (codeOrigin->inlineCallFrame() != inlineCallFrame) {
        if (!codeOrigin->inlineCallFrame())
            return;
        codeOrigin = codeOrigin->inlineCallFrame()->getCallerSkippingTailCalls();
        if (!codeOrigin)
            return;
    }

    CodeBlock* profiledBlock = jit.baselineCodeBlockFor(m_codeOrigin);
    // From op_save_generator_locals on, the scope has the locals of another yield. op_ret follows it.
    auto exitInstruction = profiledBlock->instructions().at(codeOrigin->bytecodeIndex());
    if (exitInstruction->is<OpSaveGeneratorLocals>() || exitInstruction->is<OpRet>())
        return;

    auto instruction = profiledBlock->instructions().at(m_codeOrigin.bytecodeIndex());
    VirtualRegister frame = remapOperand(inlineCallFrame, instruction->as<OpRestoreGeneratorLocals>().m_frame).virtualRegister();
    jit.loadPtr(CCallHelpers::addressFor(frame), GPRInfo::argumentGPR2);
    jit.setupArguments<decltype(operationOSRExitReportGeneratorLocals)>(CCallHelpers::TrustedImmPtr(profiledBlock), CCallHelpers::TrustedImmPtr(instruction.ptr()), GPRInfo::argumentGPR2);
    jit.prepareCallOperation(vm);
    jit.move(CCallHelpers::TrustedImmPtr(tagCFunction<OperationPtrTag>(operationOSRExitReportGeneratorLocals)), GPRInfo::nonArgGPR0);
    jit.call(GPRInfo::nonArgGPR0, OperationPtrTag);
}

void MethodOfGettingAValueProfile::emitReportValue(CCallHelpers& jit, CodeBlock* optimizedCodeBlock, GPRReg valueGPR, GPRReg tempGPR, TagRegistersMode mode) const
{
    if (m_kind == Kind::None)
        return;

    CodeBlock* baselineCodeBlock = optimizedCodeBlock->baselineAlternative();
    CodeBlock* profiledBlock = baselineCodeBlockForOriginAndBaselineCodeBlock(m_codeOrigin, baselineCodeBlock);
    switch (m_kind) {
    case Kind::None:
        RELEASE_ASSERT_NOT_REACHED();
        return;

    case Kind::GeneratorLocalValueProfiles:
        return;

    case Kind::LazyOperandValueProfile: {
        LazyOperandValueProfileKey key(m_codeOrigin.bytecodeIndex(), Operand::fromBits(m_rawOperand));
        
        LazyOperandValueProfile* profile = profiledBlock->lazyValueProfiles().addOperandValueProfile(key);
        jit.storeValue(valueGPR, profile->specFailBucket(0));
        return;
    }
        
    case Kind::UnaryArithProfile: {
        if (UnaryArithProfile* result = profiledBlock->unaryArithProfileForBytecodeIndex(m_codeOrigin.bytecodeIndex()))
            result->emitObserveResult(jit, valueGPR, tempGPR, mode);
        return;
    }

    case Kind::BinaryArithProfile: {
        if (BinaryArithProfile* result = profiledBlock->binaryArithProfileForBytecodeIndex(m_codeOrigin.bytecodeIndex()))
            result->emitObserveResult(jit, valueGPR, tempGPR, mode);
        return;
    }

    case Kind::ArgumentValueProfile: {
        auto& valueProfile = profiledBlock->valueProfileForArgument(Operand::fromBits(m_rawOperand).toArgument());
        jit.storeValue(valueGPR, valueProfile.specFailBucket(0));
        return;
    }

    case Kind::BytecodeValueProfile: {
        JSValue* bucket = profiledBlock->lazyValueProfiles().addSpeculationFailureValueProfile(m_codeOrigin.bytecodeIndex());
        jit.storeValue(valueGPR, bucket);
        return;
    }
    }
    
    RELEASE_ASSERT_NOT_REACHED();
}

} // namespace JSC

#endif // ENABLE(DFG_JIT)

