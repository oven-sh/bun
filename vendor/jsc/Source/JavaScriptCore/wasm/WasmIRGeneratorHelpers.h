/*
 * Copyright (C) 2022-2024 Apple Inc. All rights reserved.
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

#if ENABLE(WEBASSEMBLY_OMGJIT) || ENABLE(WEBASSEMBLY_BBQJIT)

#include "AirCode.h"
#include "B3StackmapGenerationParams.h"
#include "B3StackmapValue.h"
#include "CCallHelpers.h"
#include "JSCConfig.h"
#include "JSWebAssemblyException.h"
#include "JSWebAssemblyInstance.h"
#include "LinkBuffer.h"
#include "ProbeContext.h"
#include "WasmBinding.h"
#include "WasmCallee.h"
#include "WasmCompilationContext.h"
#include "WasmOperations.h"

namespace JSC::Wasm {

static constexpr unsigned wasmInvalidCallSiteIndex = std::numeric_limits<unsigned>::max();

#if ENABLE(WEBASSEMBLY_OMGJIT)

class PatchpointExceptionHandle final : public RefCounted<PatchpointExceptionHandle> {
public:
    template <typename Generator>
    void collectStackMap(Generator* generator, const B3::StackmapGenerationParams& params) const
    {
        if (!m_hasExceptionHandlers)
            return;
        if (!m_numLiveValues)
            return;

        StackMap values(*m_numLiveValues);
        for (unsigned i = 0; i < *m_numLiveValues; ++i)
            values[i] = OSREntryValue(params[i + m_firstStackmapParamOffset], params.value()->child(i + m_firstStackmapChildOffset)->type());

        generator->addStackMap(m_callSiteIndex, WTF::move(values));
    }

    static Ref<PatchpointExceptionHandle> create(bool hasExceptionHandlers, unsigned callSiteIndex, unsigned numLiveValues, unsigned firstStackmapParamOffset, unsigned firstStackmapChildOffset)
    {
        return adoptRef(*new PatchpointExceptionHandle(hasExceptionHandlers, callSiteIndex, numLiveValues, firstStackmapParamOffset, firstStackmapChildOffset));
    }

private:
    PatchpointExceptionHandle(bool hasExceptionHandlers, unsigned callSiteIndex, unsigned numLiveValues, unsigned firstStackmapParamOffset, unsigned firstStackmapChildOffset)
        : m_hasExceptionHandlers(hasExceptionHandlers)
        , m_callSiteIndex(callSiteIndex)
        , m_numLiveValues(numLiveValues)
        , m_firstStackmapParamOffset(firstStackmapParamOffset)
        , m_firstStackmapChildOffset(firstStackmapChildOffset)
    { }

    bool m_hasExceptionHandlers;
    unsigned m_callSiteIndex { wasmInvalidCallSiteIndex };
    std::optional<unsigned> m_numLiveValues { };
    unsigned m_firstStackmapParamOffset { };
    unsigned m_firstStackmapChildOffset { };
};

#endif

static inline void computeExceptionHandlerAndLoopEntrypointLocations(Vector<CodeLocationLabel<ExceptionHandlerPtrTag>>& handlers, Vector<CodeLocationLabel<WasmEntryPtrTag>>& loopEntrypoints, const InternalFunction* function, const CompilationContext& context, LinkBuffer& linkBuffer)
{
    if (!context.procedure) {
        ASSERT(Options::useBBQJIT());

        for (auto label : function->bbqLoopEntrypoints)
            loopEntrypoints.append(linkBuffer.locationOf<WasmEntryPtrTag>(label));

        unsigned index = 0;
        for (const UnlinkedHandlerInfo& handlerInfo : function->exceptionHandlers) {
            if (handlerInfo.m_type == HandlerType::Delegate) {
                handlers.append({ });
                continue;
            }
            handlers.append(linkBuffer.locationOf<ExceptionHandlerPtrTag>(context.catchEntrypoints[index++]));
        }
        return;
    }

#if ENABLE(WEBASSEMBLY_OMGJIT)

    unsigned entrypointIndex = 1;
    unsigned numEntrypoints = context.procedure->numEntrypoints();
    for (const UnlinkedHandlerInfo& handlerInfo : function->exceptionHandlers) {
        if (handlerInfo.m_type == HandlerType::Delegate) {
            handlers.append({ });
            continue;
        }

        RELEASE_ASSERT(entrypointIndex < numEntrypoints);
        handlers.append(linkBuffer.locationOf<ExceptionHandlerPtrTag>(context.procedure->code().entrypointLabel(entrypointIndex)));
        ++entrypointIndex;
    }

    for (; entrypointIndex < numEntrypoints; ++entrypointIndex)
        loopEntrypoints.append(linkBuffer.locationOf<WasmEntryPtrTag>(context.procedure->code().entrypointLabel(entrypointIndex)));
#else
    RELEASE_ASSERT_NOT_REACHED();
#endif

}

static inline void computeExceptionHandlerLocations(Vector<CodeLocationLabel<ExceptionHandlerPtrTag>>& handlers, const InternalFunction* function, const CompilationContext& context, LinkBuffer& linkBuffer)
{
    Vector<CodeLocationLabel<WasmEntryPtrTag>> ignored;
    computeExceptionHandlerAndLoopEntrypointLocations(handlers, ignored, function, context, linkBuffer);
}

static inline void emitThrowRefImpl(CCallHelpers& jit)
{
    // JSWebAssemblyInstance in argumentGPR0
    // exception pointer in argumentGPR1

    GPRReg scratch = GPRInfo::nonPreservedNonArgumentGPR0;
    jit.loadPtr(CCallHelpers::Address(GPRInfo::argumentGPR0, JSWebAssemblyInstance::offsetOfVM()), scratch);
    jit.copyCalleeSavesToVMEntryFrameCalleeSavesBuffer(scratch);

    jit.prepareWasmCallOperation(GPRInfo::argumentGPR0);
    callOperation(jit, operationWasmRethrow);
    jit.farJump(GPRInfo::returnValueGPR, ExceptionHandlerPtrTag);
}

static inline void emitThrowImpl(CCallHelpers& jit, unsigned exceptionIndex)
{
    JIT_COMMENT(jit, "throw impl, index: ", exceptionIndex);
    // JSWebAssemblyInstance in argumentGPR0
    // arguments to the exception off of stack pointer

    GPRReg scratch = GPRInfo::nonPreservedNonArgumentGPR0;
    jit.loadPtr(CCallHelpers::Address(GPRInfo::argumentGPR0, JSWebAssemblyInstance::offsetOfVM()), scratch);
    jit.copyCalleeSavesToVMEntryFrameCalleeSavesBuffer(scratch);

    jit.move(MacroAssembler::TrustedImm32(exceptionIndex), GPRInfo::argumentGPR1);
    jit.move(MacroAssembler::stackPointerRegister, GPRInfo::argumentGPR2);
    jit.prepareWasmCallOperation(GPRInfo::argumentGPR0);
    callOperation(jit, operationWasmThrow);
    jit.farJump(GPRInfo::returnValueGPR, ExceptionHandlerPtrTag);
}

#if ENABLE(WEBASSEMBLY_OMGJIT)
static inline void SYSV_ABI buildEntryBufferForCatch(Probe::Context& context)
{
    CallFrame* callFrame = context.fp<CallFrame*>();
    CallSiteIndex callSiteIndex = callFrame->callSiteIndex();
    OptimizingJITCallee* callee = uncheckedDowncast<OptimizingJITCallee>(uncheckedDowncast<Wasm::Callee>(callFrame->callee().asNativeCallee()));
    JSWebAssemblyInstance* instance = callFrame->wasmInstance();
    const StackMap& stackmap = callee->stackmap(callSiteIndex);
    EncodedJSValue exception = context.gpr<EncodedJSValue>(GPRInfo::returnValueGPR);
    auto* buffer = instance->vm().wasmContext.scratchBufferForSize(stackmap.size());
    loadValuesIntoBuffer(context, stackmap, buffer);

    JSValue thrownValue = JSValue::decode(exception);
    void* payload = nullptr;
    if (JSWebAssemblyException* wasmException = dynamicDowncast<JSWebAssemblyException>(thrownValue))
        payload = std::bit_cast<void*>(wasmException->payload().span().data());

    context.gpr(GPRInfo::argumentGPR0) = std::bit_cast<uintptr_t>(buffer);
    context.gpr(GPRInfo::argumentGPR1) = exception;
    context.gpr(GPRInfo::argumentGPR2) = std::bit_cast<uintptr_t>(payload);

    context.gpr(GPRInfo::wasmContextInstancePointer) = std::bit_cast<uintptr_t>(instance);
    if (instance->moduleInformation().memoryCount()) {
        context.gpr(GPRInfo::wasmBaseMemoryPointer) = std::bit_cast<uintptr_t>(instance->memory(0)->basePointer());
        context.gpr(GPRInfo::wasmBoundsCheckingSizeRegister) = instance->memory(0)->memory().mappedCapacity();
    }
}

static inline void prepareForTailCall(CCallHelpers& jit, const B3::StackmapGenerationParams& params, const Checked<int32_t>& tailCallStackOffsetFromFP)
{
    Checked<int32_t> frameSize = params.code().frameSize();
    Checked<int32_t> newStackOffset = frameSize + tailCallStackOffsetFromFP;

    RegisterAtOffsetList calleeSaves = params.code().calleeSaveRegisterAtOffsetList();

    // We will use sp-based offsets since the frame pointer is already pointing to the previous frame.
    calleeSaves.adjustOffsets(frameSize);
    jit.emitRestore(calleeSaves, MacroAssembler::stackPointerRegister);

    // The return PC was saved on the stack in the tail call patchpoint.
#if CPU(X86_64)
    newStackOffset -= Checked<int32_t>(sizeof(Register));
#elif CPU(ARM64) || CPU(RISCV64)
    jit.loadPtr(CCallHelpers::Address(MacroAssembler::stackPointerRegister, newStackOffset - Checked<int32_t>(sizeof(Register))), MacroAssembler::linkRegister);
#if CPU(ARM64E) || ENABLE(RETURN_ADDRESS_SIGNING)
    GPRReg callerSP = jit.scratchRegister();
    jit.addPtr(MacroAssembler::TrustedImm32(frameSize + Checked<int32_t>(sizeof(CallerFrameAndPC))), MacroAssembler::stackPointerRegister, callerSP);
    jit.untagPtr(callerSP, MacroAssembler::linkRegister);
    jit.validateUntaggedPtr(MacroAssembler::linkRegister);
#endif
#else
    UNREACHABLE_FOR_PLATFORM();
#endif

    jit.addPtr(MacroAssembler::TrustedImm32(newStackOffset), MacroAssembler::stackPointerRegister);
}

#endif // ENABLE(WEBASSEMBLY_OMGJIT)

inline CCallHelpers::Jump branchIfCalleeNotWasmToJS(CCallHelpers& jit, GPRReg boxedCalleeGPR)
{
    return jit.branchPtr(CCallHelpers::NotEqual, boxedCalleeGPR,
        CCallHelpers::TrustedImmPtr(CalleeBits::boxNativeCallee(&WasmToJSCallee::singleton())));
}

// Emits a RestoreInstanceCallee frame to restore our instance when returning from a
// cross instance tail call chain. This is done lazily for performance of intra-module
// tail call chains.
// Note: since we know we're making a cross instance call it's likely valid to use
// GPRInfo::wasmBaseMemoryPointer and GPRInfo::wasmBoundsCheckingSizeRegister as
// two of the scratches. They'll be filled later anyway.
//
// FIXME: In OMG and BBQ, emit restore frame creation on an out-of-line slow path
// so the common case (same instance || restore frame exists) doesn't have to jump over
// this code.
inline void emitRestoreInstanceFrameIfNeeded(CCallHelpers& jit, GPRReg currentInstanceReg, Checked<int32_t> callerStackSize, Checked<int32_t> frameSize, Checked<int32_t> topSourceOffsetFromFP, GPRReg scratch1, GPRReg scratch2)
{
#if CPU(ARM64E)
    auto* restoreFrameReturnAddress = untagCodePtr<NativeToJITGatePtrTag>(g_jscConfig.llint.gateMap[static_cast<unsigned>(Gate::wasmRestoreFrame)]);
#else
    auto* restoreFrameReturnAddress = untagCodePtr<CFunctionPtrTag>(wasm_restore_frame_return);
#endif
    ASSERT(restoreFrameReturnAddress);
    ASSERT(noOverlap(currentInstanceReg, scratch1, scratch2));
    ASSERT(topSourceOffsetFromFP <= callerStackSize);
    ASSERT(isMultipleOf(stackAlignmentBytes(), topSourceOffsetFromFP));
    static constexpr unsigned restoreFrameSize = RestoreFrameCallee::restoreFrameSizeInBytes;
    Checked<int32_t> restoreFrameBase = callerStackSize - Checked<int32_t>(restoreFrameSize);
    bool needsCopy = topSourceOffsetFromFP != -frameSize;

#if ENABLE(RETURN_ADDRESS_SIGNING)
    // The word that the loop below moves is signed for the place where it lies now.
    const GPRReg returnAddress = jit.m_assembler.signsLinkRegister() ? ARM64Registers::lr : scratch1;
#else
    const GPRReg returnAddress = scratch1;
#endif

    JIT_COMMENT(jit, "Check for existing restore frame");
    jit.loadPtr(CCallHelpers::Address(MacroAssembler::framePointerRegister, CallFrame::returnPCOffset()), returnAddress);
#if CPU(ARM64E) || ENABLE(RETURN_ADDRESS_SIGNING)
    jit.removePtrTag(scratch1);
#endif
    CCallHelpers::Jump hasExistingThunk;
    if (isForImage(jit)) {
        loadImagePointer(jit, currentInstanceReg, ImagePointerTable::restoreFrameReturnAddress, scratch2);
        hasExistingThunk = jit.branchPtr(CCallHelpers::Equal, returnAddress, scratch2);
    } else
        hasExistingThunk = jit.branchPtr(CCallHelpers::Equal, returnAddress, CCallHelpers::TrustedImmPtr(restoreFrameReturnAddress));

    JIT_COMMENT(jit, "Restore frame body for callerStackSize: ", callerStackSize, " frameSize: ", frameSize, " topSourceOffsetFromFP: ", topSourceOffsetFromFP, " restoreFrameBase: ", restoreFrameBase);
    // Lower sp so we don't write below it if we take the loop.
    jit.subPtr(CCallHelpers::TrustedImm32(restoreFrameSize), MacroAssembler::stackPointerRegister);

    if (needsCopy) {
        // Copy [sp, cfr + topSourceOffsetFromFP) down by restoreFrameSize bytes, where sp is its
        // value before the adjustment above. The range above cfr is the caller's argument area.
        // OMG may reference these slots via positive-FP-offset ValueReps, so they must shift too.
        jit.addPtr(CCallHelpers::TrustedImm32(restoreFrameSize), MacroAssembler::stackPointerRegister, scratch1);

        jit.jitAssert([&] {
            jit.addPtr(CCallHelpers::TrustedImm32(topSourceOffsetFromFP), GPRInfo::callFrameRegister, scratch2);
            return jit.branchPtr(CCallHelpers::Above, scratch2, scratch1);
        });

        JIT_COMMENT(jit, "Copy loop start");
        auto loop = jit.label();
        {
            auto scratch3 = jit.scratchRegister();
            DisallowMacroScratchRegisterUsage disallowScratch(jit);
#if CPU(ARM64)
            jit.loadPair64(CCallHelpers::PostIndexAddress(scratch1, 16), scratch2, scratch3);
            jit.storePair64(scratch2, scratch3, CCallHelpers::Address(scratch1, -static_cast<int32_t>(restoreFrameSize) - 16));
#else
            jit.loadPair64(scratch1, scratch2, scratch3);
            jit.storePair64(scratch2, scratch3, CCallHelpers::Address(scratch1, -restoreFrameSize));
#endif
        }
#if !CPU(ARM64)
        jit.addPtr(CCallHelpers::TrustedImm32(16), scratch1);
#endif
        // FIXME: It'd be nice to use the address scratch on ARM64 to hold the end point.
        jit.addPtr(CCallHelpers::TrustedImm32(topSourceOffsetFromFP), GPRInfo::callFrameRegister, scratch2);
        jit.branchPtr(CCallHelpers::Below, scratch1, scratch2).linkTo(loop, &jit);
    }

    CCallHelpers::Address callerFrameAndPCAddress(GPRInfo::callFrameRegister, topSourceOffsetFromFP > 0 ? -static_cast<int32_t>(restoreFrameSize) : 0);

    JIT_COMMENT(jit, "Creating the restore frame");
#if CPU(ARM64E) || ENABLE(RETURN_ADDRESS_SIGNING)
    if (returnAddress == ARM64Registers::lr)
        jit.loadPtr(callerFrameAndPCAddress, scratch1);
    else
        jit.loadPairPtr(callerFrameAndPCAddress, scratch1, ARM64Registers::lr);
    jit.addPtr(CCallHelpers::TrustedImm32(sizeof(CallerFrameAndPC)), MacroAssembler::framePointerRegister, scratch2);
    jit.untagPtr(scratch2, ARM64Registers::lr);
    jit.validateUntaggedPtr(ARM64Registers::lr, scratch2);
    if (Options::allowNonSPTagging()) {
        jit.addPtr(CCallHelpers::TrustedImm32(restoreFrameBase + static_cast<int32_t>(sizeof(CallerFrameAndPC))), MacroAssembler::framePointerRegister, scratch2);
        jit.tagPtr(scratch2, ARM64Registers::lr);
    } else {
        jit.addPtr(CCallHelpers::TrustedImm32(restoreFrameBase + static_cast<int32_t>(sizeof(CallerFrameAndPC))), MacroAssembler::framePointerRegister, MacroAssembler::stackPointerRegister);
        jit.tagPtr(MacroAssembler::stackPointerRegister, ARM64Registers::lr);

        // SP was already moved down by restoreFrameSize above repeat that logic.
        // FIXME: We could probably elide the original SP shift above when isARM64E() && !Options::allowNonSPTagging().
        jit.subPtr(MacroAssembler::framePointerRegister, CCallHelpers::TrustedImm32(frameSize + restoreFrameSize), MacroAssembler::stackPointerRegister);
    }
    jit.storePairPtr(scratch1, ARM64Registers::lr, CCallHelpers::Address(MacroAssembler::framePointerRegister, restoreFrameBase));
#else
    jit.loadPairPtr(callerFrameAndPCAddress, scratch1, scratch2);
    jit.storePairPtr(scratch1, scratch2, CCallHelpers::Address(MacroAssembler::framePointerRegister, restoreFrameBase));
#endif
    // Store current instance and callee to the frame.
    if (isForImage(jit))
        loadImagePointer(jit, currentInstanceReg, ImagePointerTable::restoreFrameCallee, scratch1);
    else
        jit.move(CCallHelpers::TrustedImm64(g_restoreFrameCalleeBoxed), scratch1);
    jit.storePairPtr(currentInstanceReg, scratch1, CCallHelpers::Address(MacroAssembler::framePointerRegister, restoreFrameBase + static_cast<int32_t>(CallFrameSlot::codeBlock) * static_cast<int32_t>(sizeof(Register))));

    // Account for the lowering of callFrameRegister we're going to do below.
    jit.addPtr(CCallHelpers::TrustedImm32(restoreFrameBase), GPRInfo::callFrameRegister, scratch1);

    JIT_COMMENT(jit, "Update CallerFrameAndPC to return to the restore frame");
#if CPU(ARM64E) || ENABLE(RETURN_ADDRESS_SIGNING)
    // Move to where callFrameRegister will be when actually untagging.
    jit.subPtr(CCallHelpers::TrustedImm32(restoreFrameSize - sizeof(CallerFrameAndPC)), GPRInfo::callFrameRegister);
#if ENABLE(RETURN_ADDRESS_SIGNING)
    if (isForImage(jit)) {
        jit.loadPtr(CCallHelpers::Address(currentInstanceReg, JSWebAssemblyInstance::offsetOfImageCodePointers()), scratch2);
        jit.loadPtr(CCallHelpers::Address(scratch2, ImagePointerTable::signedRestoreFrameReturnAddress * sizeof(void*)), ARM64Registers::lr);
    } else
#endif
        jit.move(CCallHelpers::TrustedImmPtr(restoreFrameReturnAddress), ARM64Registers::lr);
    jit.tagPtr(GPRInfo::callFrameRegister, ARM64Registers::lr);
    jit.storePair64(scratch1, ARM64Registers::lr, CCallHelpers::PreIndexAddress(GPRInfo::callFrameRegister, -static_cast<ptrdiff_t>(sizeof(CallerFrameAndPC))));
#else
    if (isForImage(jit))
        loadImagePointer(jit, currentInstanceReg, ImagePointerTable::restoreFrameReturnAddress, scratch2);
    else
        jit.move(CCallHelpers::TrustedImmPtr(restoreFrameReturnAddress), scratch2);
    jit.subPtr(CCallHelpers::TrustedImm32(restoreFrameSize), GPRInfo::callFrameRegister);
    jit.storePairPtr(scratch1, scratch2, GPRInfo::callFrameRegister);
#endif

    hasExistingThunk.link(jit);
}

} // namespace JSC::Wasm

#endif // ENABLE(WEBASSEMBLY_OMGJIT) || ENABLE(WEBASSEMBLY_BBQJIT)
