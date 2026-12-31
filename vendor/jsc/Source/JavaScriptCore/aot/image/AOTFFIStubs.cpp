/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTFFIStubs.h"

#if ENABLE(AOT)

#include "AOTBuildContext.h"
#include "AOTBuiltinIDs.h"
#include "AOTCodeTemplates.h"
#include "AOTFacts.h"
#include "AOTImageBuilder.h"
#include "AOTImageFormat.h"
#include "AOTRelocation.h"
#include "AOTVector.h"
#include "FFIStubEmitters.h"
#include <wtf/MathExtras.h>

namespace JSC { namespace AOT {

bool mayUseFFI(const Typed::Facts& facts, const CompileOptions& options)
{
    if (options.excludesForeignCalls())
        return false;
    OptionSet<ImageFlag> flags = flagsForUnseenCode(facts, options);
    if (flags.contains(ImageFlag::AdmitsUnknownJavaScript) && (!options.excludesForeignCallsOfUnseenCode() || flags.contains(ImageFlag::AllowsLibrarySource)))
        return true;
    return facts.isUsedByOperation(Builtins::BunFFI) || facts.isUsedByOperation(Builtins::NativeBindgenFfiBindTsCc);
}

#if FFI_STUBS_SUPPORTED

static constexpr CodeSymbol callbackContextSymbol { SymbolSpace::FFI, 0 };

FFIStubs generateFFIStubs(BuildContext& context)
{
    constexpr unsigned numberOfCallbackEntries = 256;

    ImageAssembler jit;
    RelocationRecorder recorder(jit, context.assemblerPolicy());
    CCallHelpers::Label invoke = jit.label();
    jit.emitIndirectCallTarget();
    FFI::emitInvokeStub(jit);
    auto moveContextAddress = [&](CCallHelpers&, GPRReg destination) {
        recorder.moveAddress(callbackContextSymbol, destination, PCRelativeReach::Far);
    };
    Vector<CCallHelpers::Label> entries = FFI::emitCallbackEntries(jit, numberOfCallbackEntries, moveContextAddress);

    ImageLinkBuffer buffer(jit, LinkBuffer::Profile::Thunk);
    if (buffer.didFailToAllocate()) {
        reportLinkFailure(LinkFailure::OutOfMemory, FunctionID(), context);
        return { };
    }
    buffer.finalize(false, "FFI stubs"_s);
    auto relocations = recorder.link(buffer, &context);
    if (!relocations) {
        reportLinkFailure(relocations.error(), FunctionID(), context);
        return { };
    }

    auto templates = CodeTemplates::create(context.assemblerPolicy(), &context);
    if (!templates) {
        reportLinkFailure(templates.error(), FunctionID(), context);
        return { };
    }

    std::span<const uint8_t> code = buffer.bytes();
    size_t contextOffset = roundUpToMultipleOf<imagePageSize>(code.size());
    auto offsetOf = [&](CCallHelpers::Label label) {
        auto offset = safeCast<uint32_t>(buffer.linkBuffer().offsetOf(label));
        RELEASE_ASSERT(isValidIndirectCallTarget(code, offset));
        return offset;
    };

    FFIStubs result;
    result.codeAlignment = imagePageSize;
    result.callbackContextOffset = contextOffset;
    result.callbackContextSize = imagePageSize;
    result.code = Vector<uint8_t>(FillWith { }, contextOffset + imagePageSize, 0);
    std::span<uint8_t> bytes = result.code.mutableSpan();
    memcpySpan(bytes, code);
    templates->fillWithBreakpoints(bytes.subspan(code.size(), contextOffset - code.size()));

    FFI::StubDirectory directory { offsetOf(invoke), safeCast<uint32_t>(contextOffset), safeCast<uint32_t>(imagePageSize), numberOfCallbackEntries };
    Vector<uint32_t> entryOffsets = entries.map(offsetOf);
    result.directory.append(asByteSpan(directory));
    result.directory.append(asByteSpan(entryOffsets.span()));

    uint64_t numberApplied = applyRelocations(bytes, 0, relocations->span(), [&](const Relocation& relocation) -> std::optional<size_t> {
        RELEASE_ASSERT(relocation.codeSymbol() == callbackContextSymbol);
        return contextOffset;
    }, [&](const Relocation& relocation) {
        context.diagnostics().add(InternalError { .kind = InternalErrorKind::RelocationNotApplied, .count = relocation.offset });
    });
    RELEASE_ASSERT(context.diagnostics().hasErrors() || numberApplied == relocations->size());
    return result;
}

#else

FFIStubs generateFFIStubs(BuildContext&)
{
    return { };
}

#endif // FFI_STUBS_SUPPORTED

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
