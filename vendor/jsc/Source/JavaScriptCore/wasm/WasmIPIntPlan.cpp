/*
 * Copyright (C) 2023 Apple Inc. All rights reserved.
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
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHAIP APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "WasmIPIntPlan.h"

#if ENABLE(WEBASSEMBLY)

#include "AOTRuntimeReporter.h"
#include "CCallHelpers.h"
#include "CalleeBits.h"
#include "JITCompilation.h"
#include "JITOpaqueByproducts.h"
#include "JSToWasm.h"
#include "LLIntData.h"
#include "LLIntThunks.h"
#include "LinkBuffer.h"
#include "NativeCalleeRegistry.h"
#include "WasmCallee.h"
#include "WasmCodeInImage.h"
#include "WasmFunctionIPIntMetadataGenerator.h"
#include "WasmIPIntGenerator.h"
#include "WasmTypeDefinitionInlines.h"
#include <wtf/text/MakeString.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::Wasm {

IPIntPlan::IPIntPlan(VM& vm, Vector<uint8_t>&& source, CompilerMode compilerMode, ValidationMode validationMode, CompletionTask&& task, UsesCodeInImage usesCodeInImage)
    : Base(vm, WTF::move(source), compilerMode, WTF::move(task))
    , m_lazyParsing(validationMode == ValidationMode::Lazy && Options::useWasmIPIntLazyParsing())
{
    parseSource(vm, m_moduleInformation->retainedBinary(), usesCodeInImage);
}

IPIntPlan::IPIntPlan(VM& vm, std::span<const uint8_t> source, CompilerMode compilerMode, ValidationMode validationMode, CompletionTask&& task)
    : Base(vm, Vector<uint8_t> { }, compilerMode, WTF::move(task))
    , m_lazyParsing(validationMode == ValidationMode::Lazy && Options::useWasmIPIntLazyParsing())
{
    parseSource(vm, source);
}

void IPIntPlan::parseSource(VM& vm, std::span<const uint8_t> source, UsesCodeInImage usesCodeInImage)
{
#if ENABLE(WEBASSEMBLY_OMGJIT)
    Vector<uint8_t> binary;
    bool looksInImages = usesCodeInImage == UsesCodeInImage::Yes && !Options::useBBQJIT() && !Options::useOMGJIT();
    if (looksInImages) {
        m_moduleInformation->moduleWithSkippedFunctions = CodeInImage::findBeforeParsing(source, m_moduleInformation.get());
        // The binary is retained for bodies that are parsed at their first call. These are skipped, so the sections copy what
        // they keep, as a streamed module's do, and it is freed on return. The debugger copies it in takeModuleInformation().
        if (m_moduleInformation->moduleWithSkippedFunctions && m_moduleInformation->isRetainedBinary(source) && !Options::enableWasmDebugger()) {
            binary = std::exchange(m_moduleInformation->m_retainedBinary, { });
            source = binary.span();
        }
    }
#endif
    if (!parseAndValidateModule(source))
        return;
#if ENABLE(WEBASSEMBLY_OMGJIT)
    if (looksInImages) {
        bool hasSkippedBodies = m_moduleInformation->moduleWithSkippedFunctions;
        m_moduleInImage = CodeInImage::find(m_moduleInformation.get());
        RELEASE_ASSERT(!hasSkippedBodies || m_moduleInImage);
        m_moduleInformation->moduleWithSkippedFunctions = m_moduleInImage;
#if ENABLE(AOT)
        if (hasSkippedBodies && vm.hasCompiledCode())
            AOT::countEvent(vm, AOT::RuntimeCounterID::WasmModulesFoundBeforeParsing);
#endif
    }
#endif
    prepare();
}

IPIntPlan::IPIntPlan(VM& vm, Ref<ModuleInformation> info, Ref<IPIntCallees> callees, CompletionTask&& task)
    : Base(vm, WTF::move(info), CompilerMode::FullCompile, WTF::move(task))
    , m_ipintCallees(WTF::move(callees))
    , m_calleesAlreadyRegistered(true)
{
    m_areWasmToJSStubsCompiled = true;
    prepare();
    m_currentIndex = m_moduleInformation->functions.size();
}

IPIntPlan::IPIntPlan(VM& vm, Ref<ModuleInformation> info, CompilerMode compilerMode, ValidationMode validationMode, CompletionTask&& task)
    : Base(vm, WTF::move(info), compilerMode, WTF::move(task))
    , m_lazyParsing(validationMode == ValidationMode::Lazy && Options::useWasmIPIntLazyParsing())
{
    prepare();
    m_currentIndex = m_moduleInformation->functions.size();
}

void IPIntPlan::prepareImpl()
{
    if (!m_ipintCallees)
        m_ipintCallees = IPIntCallees::create(m_moduleInformation->functions.size());

#if ENABLE(JIT)
    if (Options::useJIT())
        m_entrypoint = LLInt::inPlaceInterpreterEntryThunk().retaggedCode<WasmEntryPtrTag>();
#endif
    if (!m_entrypoint)
        m_entrypoint = LLInt::getCodeFunctionPtr<CFunctionPtrTag>(ipint_trampoline);
}

void IPIntPlan::compileFunction(FunctionCodeIndex functionIndex)
{
    auto functionIndexSpace = m_moduleInformation->toSpaceIndex(functionIndex);
    const auto& function = m_moduleInformation->functions[functionIndex];
    ASSERT(&m_moduleInformation->rtt(functionIndexSpace) == &m_moduleInformation->rtt(m_moduleInformation->internalFunctionTypeSignatureIndices[functionIndex]));

    auto callee = IPIntCallee::create(functionIndex, functionIndexSpace, m_moduleInformation->rtt(functionIndexSpace), { }, function.data.span());
    callee->setEntrypointWithoutRegistration(m_entrypoint);

#if ENABLE(WEBASSEMBLY_OMGJIT)
    if (m_moduleInImage) {
        bool usesVectors = CodeInImage::functionsOf(*m_moduleInImage, ImageCodeFlavor::Checking)[functionIndex.rawIndex()].usesVectors;
        m_moduleInformation->markFunctionSeen(functionIndex, usesVectors);
        // The same check as in parseAndInitializeIPIntCallee(), which does not run for a function of an image.
        if (m_moduleInformation->usesSIMD(functionIndex) && !Options::useBBQJIT() && !Options::useWasmIPIntSIMD()) {
            Locker locker { m_lock };
            failFunctionCompilation(functionIndex, makeString("JIT is disabled, but the entrypoint for "_s, functionIndex.rawIndex(), " requires JIT"_s));
            return;
        }
        m_ipintCallees->at(functionIndex) = WTF::move(callee);
        return;
    }
#endif

    if (m_lazyParsing) {
        m_ipintCallees->at(functionIndex) = WTF::move(callee);
        return;
    }

    beginCompilerSignpost(CompilationMode::IPIntMode, functionIndexSpace);
    auto entrypointResult = parseAndInitializeIPIntCallee(callee.get(), protect(m_moduleInformation).get(), ExceptionProposalMode::EagerModule);
    endCompilerSignpost(CompilationMode::IPIntMode, functionIndexSpace);

    if (!entrypointResult) [[unlikely]] {
        Locker locker { m_lock };
        failFunctionCompilation(functionIndex, WTF::move(entrypointResult.error()));
        return;
    }

    m_ipintCallees->at(functionIndex) = WTF::move(callee);
}

void IPIntPlan::didCompleteCompilation()
{
    generateStubsIfNecessary();

    unsigned functionCount = m_moduleInformation->functions.size();
    if (!m_calleesAlreadyRegistered && functionCount) {
        // Set names here rather than at IPIntCallee creation: during streaming the name section
        // (which follows the code section) has not been parsed yet when a function is compiled.
        auto& nameSection = m_moduleInformation->nameSection();
        for (Ref callee : *m_ipintCallees)
            callee->setName(nameSection.get(callee->index()));

        NativeCalleeRegistry::singleton().registerCallees(*m_ipintCallees);
        if (Options::useWasmTailCalls()) {
            RestoreFrameCallee::singleton();
            WasmToJSCallee::singleton();
        }
    }
}

void IPIntPlan::completeInStreaming()
{
    Locker locker { m_lock };
    if (failIfMixedExceptionHandlingProposals())
        return;
    complete();
}

void IPIntPlan::didCompileFunctionInStreaming()
{
    Locker locker { m_lock };
    if (hasWork())
        moveToState(EntryPlan::State::Compiled);
}

void IPIntPlan::didFailInStreaming(String&& message)
{
    Locker locker { m_lock };
    if (!m_errorMessage)
        fail(WTF::move(message));
}

void IPIntPlan::work()
{
    switch (m_state) {
    case State::Prepared:
        compileFunctions();
        break;
    case State::Compiled:
        break;
    default:
        break;
    }
}

bool IPIntPlan::didReceiveFunctionData(FunctionCodeIndex, const FunctionData&)
{
    // Validation is done inline by the parser
    return true;
}

} // namespace JSC::Wasm

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(WEBASSEMBLY)
