/*
 * Copyright (C) 2016-2024 Apple Inc. All rights reserved.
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
#include "WasmBinding.h"

#include "CallFrame.h"

#if ENABLE(WEBASSEMBLY) && ENABLE(CODE_GENERATION)

#include "AOTWasmInterface.h"
#include "CCallHelpers.h"
#include "DisallowMacroScratchRegisterUsage.h"
#include "JSWebAssemblyInstance.h"
#include "LinkBuffer.h"
#include "WasmCallingConvention.h"

namespace JSC::Wasm {

using JIT = CCallHelpers;

bool isForImage(const CCallHelpers& jit)
{
    return jit.policy().recordsProcessAddresses;
}

void loadImagePointer(CCallHelpers& jit, GPRReg instance, uint32_t slot, GPRReg dest)
{
    jit.loadPtr(CCallHelpers::Address(instance, JSWebAssemblyInstance::offsetOfImageCodePointers()), dest);
    jit.loadPtr(CCallHelpers::Address(dest, safeCast<int32_t>(slot * sizeof(void*))), dest);
}

void callOperation(CCallHelpers& jit, CodePtr<OperationPtrTag> operation)
{
#if ENABLE(WEBASSEMBLY_OMGJIT)
    if (isForImage(jit)) {
        if (std::optional<uint32_t> slot = ImagePointerTable::slotOfOperation(operation.taggedPtr())) {
            GPRReg scratch = jit.scratchRegister();
            jit.loadPtr(CCallHelpers::Address(GPRInfo::wasmContextInstancePointer, JSWebAssemblyInstance::offsetOfImageCodePointers()), scratch);
            jit.call(CCallHelpers::Address(scratch, safeCast<int32_t>(*slot * sizeof(void*))), OperationPtrTag);
            return;
        }
    }
#endif
    jit.callOperation<OperationPtrTag>(operation);
}

void emitPrepareToCageMemoryBase(CCallHelpers& jit, GPRReg instance, GPRReg scratch)
{
#if GIGACAGE_ENABLED
    if (!isForImage(jit))
        return;
    auto loadPointer = [&](uint32_t slot) {
        loadImagePointer(jit, instance, slot, scratch);
    };
    loadPointer(ImagePointerTable::primitiveGigacageDisableRequest);
    auto isDisabled = jit.branchTest8(CCallHelpers::NonZero, CCallHelpers::Address(scratch));
    loadPointer(ImagePointerTable::primitiveGigacageBase);
    jit.loadPtr(CCallHelpers::Address(scratch), scratch);
    auto hasBase = jit.jump();
    isDisabled.link(&jit);
    jit.move(CCallHelpers::TrustedImm32(0), scratch);
    hasBase.link(&jit);
#else
    UNUSED_PARAM(jit);
    UNUSED_PARAM(instance);
    UNUSED_PARAM(scratch);
#endif
}

void emitCageMemoryBase(CCallHelpers& jit, GPRReg scratch)
{
#if GIGACAGE_ENABLED
    if (jit.policy().recordsProcessAddresses) {
        auto isNotCaged = jit.branchTestPtr(CCallHelpers::Zero, scratch);
        jit.and64(CCallHelpers::TrustedImm64(Gigacage::mask(Gigacage::Primitive)), GPRInfo::wasmBaseMemoryPointer);
        jit.addPtr(scratch, GPRInfo::wasmBaseMemoryPointer);
        isNotCaged.link(&jit);
        return;
    }
#endif
    jit.cageConditionally(Gigacage::Primitive, GPRInfo::wasmBaseMemoryPointer, GPRInfo::wasmBoundsCheckingSizeRegister, scratch);
}

void emitWasmToWasm(CCallHelpers& jit, const Wasm::ModuleInformation& info, unsigned importIndex)
{
    GPRReg scratch = wasmCallingConvention().prologueScratchGPRs[0];
    ASSERT(scratch != GPRReg::InvalidGPRReg);
    ASSERT(noOverlap(scratch, GPRInfo::wasmContextInstancePointer));
    static_assert(WasmCallableFunction::offsetOfEntrypoint() == WasmCallableFunction::offsetOfTargetInstance() + sizeof(void*));

    JIT_COMMENT(jit, "Store Callee's wasm callee for import function ", importIndex);
    jit.loadPtr(JIT::Address(GPRInfo::wasmContextInstancePointer, JSWebAssemblyInstance::offsetOfBoxedCallee(info, importIndex)), scratch);
    // We are halfway between being the caller and the callee: we have already made the call, but not yet completed the prologue.
    // On ARM64 this doesn't really matter, but on intel we need to worry about the pushed pc.
    jit.storeWasmCalleeToCalleeCallFrame(scratch, safeCast<int>(sizeof(CallerFrameAndPC)) - safeCast<int>(prologueStackPointerDelta()));

    emitPrepareToCageMemoryBase(jit, GPRInfo::wasmContextInstancePointer, wasmCallingConvention().prologueScratchGPRs[1]);
    jit.loadPairPtr(GPRInfo::wasmContextInstancePointer, CCallHelpers::TrustedImm32(JSWebAssemblyInstance::offsetOfTargetInstance(info, importIndex)), GPRInfo::wasmContextInstancePointer, scratch);

    // FIXME the following code assumes that all JSWebAssemblyInstance have the same pinned registers. https://bugs.webkit.org/show_bug.cgi?id=162952
    // Set up the callee's baseMemoryPointer register as well as the memory size registers.
    {
        // pinned registers always store base and size of memory 0
        jit.loadPairPtr(GPRInfo::wasmContextInstancePointer, CCallHelpers::TrustedImm32(JSWebAssemblyInstance::offsetOfCachedMemoryBaseSizePair(0)), GPRInfo::wasmBaseMemoryPointer, GPRInfo::wasmBoundsCheckingSizeRegister);
        emitCageMemoryBase(jit, wasmCallingConvention().prologueScratchGPRs[1]);
    }

    // Tail call into the callee WebAssembly function.
    jit.farJump(scratch, WasmEntryPtrTag);
}

std::expected<MacroAssemblerCodeRef<WasmEntryPtrTag>, BindingFailure> wasmToWasm(const Wasm::ModuleInformation& info, unsigned importIndex)
{
    // FIXME: Consider uniquify the stubs based on signature + index to see if this saves memory.
    // https://bugs.webkit.org/show_bug.cgi?id=184157
    JIT jit;
    emitWasmToWasm(jit, info, importIndex);

    LinkBuffer patchBuffer(jit, GLOBAL_THUNK_ID, LinkBuffer::Profile::WasmThunk, JITCompilationMustSucceed);
    if (patchBuffer.didFailToAllocate()) [[unlikely]]
        return makeUnexpected(BindingFailure::OutOfMemory);

    return FINALIZE_WASM_CODE(patchBuffer, WasmEntryPtrTag, nullptr, "WebAssembly->WebAssembly import[%i]", importIndex);
}

} // namespace JSC::Wasm

#endif // ENABLE(WEBASSEMBLY) && ENABLE(CODE_GENERATION)
