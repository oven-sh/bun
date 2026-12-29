/*
 * Copyright (C) 2017 Apple Inc. All rights reserved.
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
#include "WasmModule.h"

#if ENABLE(WEBASSEMBLY)

#include "JSWebAssemblyInstance.h"
#include "WasmCodeInImage.h"
#include "WasmFunctionIPIntMetadataGenerator.h"
#include "WasmIPIntGenerator.h"
#include "WasmIPIntPlan.h"
#include "WasmInstanceAnchor.h"
#include "WasmMergedProfile.h"
#include "WasmModuleInformation.h"
#include "WasmWorklist.h"
#include <wtf/SequesteredMalloc.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::Wasm {

Module::Module(IPIntPlan& plan, String&& sourceURL)
    : m_moduleInformation(plan.takeModuleInformation())
    , m_ipintCallees(plan.takeCallees())
    , m_wasmToJSExitStubs(plan.takeWasmToJSExitStubs())
{
    if (!sourceURL.isEmpty())
        m_moduleInformation->sourceURL = WTF::move(sourceURL);
}

Module::~Module()
{
}

Wasm::RTT const& Module::rttFromFunctionIndexSpace(FunctionSpaceIndex functionIndexSpace) const
{
    return m_moduleInformation->rtt(functionIndexSpace);
}

static Module::ValidationResult makeValidationResult(IPIntPlan& plan, String&& sourceURL = { })
{
    ASSERT(!plan.hasWork());
    if (plan.failed())
        return std::unexpected<String>(plan.errorMessage());
    return Module::ValidationResult(Module::create(plan, WTF::move(sourceURL)));
}

static Plan::CompletionTask makeValidationCallback(String&& sourceURL, Module::AsyncValidationCallback&& callback)
{
    return createSharedTask<Plan::CallbackType>([sourceURL = WTF::move(sourceURL), callback = WTF::move(callback)] (Plan& plan) mutable {
        ASSERT(!plan.hasWork());
        callback->run(makeValidationResult(static_cast<IPIntPlan&>(plan), WTF::move(sourceURL)));
    });
}

// The thread that waits for the plan does the plan's work. It does not wait for a thread of the shared pool: a long compile
// can keep the pool from this plan for seconds. A plan with work for one thread only does not go to the worklist at all. A
// larger one goes there first, so that the threads of the pool compile beside this one.
void Module::completeSync(IPIntPlan& plan)
{
#if USE(PROTECTED_JIT)
    // Must be constructed before we allocate anything using SequesteredArenaMalloc
    ArenaLifetime saLifetime { };
#endif
    bool isOnWorklist = !plan.prefersSynchronousExecution() && plan.hasWorkForSeveralThreads();
    if (isOnWorklist)
        Wasm::ensureWorklist().enqueue(plan);
    plan.runSynchronously();
    if (isOnWorklist)
        Wasm::ensureWorklist().removeCompletedPlan(plan);
}

Module::ValidationResult Module::validateSync(VM& vm, Vector<uint8_t>&& source, ValidationMode validationMode)
{
    Ref<IPIntPlan> plan = adoptRef(*new IPIntPlan(vm, WTF::move(source), CompilerMode::Validation, validationMode, Plan::dontFinalize()));
    completeSync(plan.get());
    return makeValidationResult(plan.get());
}

Module::ValidationResult Module::validateSync(VM& vm, std::span<const uint8_t> source, ValidationMode validationMode)
{
    Ref<IPIntPlan> plan = adoptRef(*new IPIntPlan(vm, source, CompilerMode::Validation, validationMode, Plan::dontFinalize()));
    completeSync(plan.get());
    return makeValidationResult(plan.get());
}

void Module::validateAsync(VM& vm, Vector<uint8_t>&& source, ValidationMode validationMode, Module::AsyncValidationCallback&& callback)
{
    validateAsync(vm, WTF::move(source), { }, validationMode, WTF::move(callback));
}

void Module::validateAsync(VM& vm, Vector<uint8_t>&& source, String&& sourceURL, ValidationMode validationMode, Module::AsyncValidationCallback&& callback)
{
    Ref<IPIntPlan> plan = adoptRef(*new IPIntPlan(vm, WTF::move(source), CompilerMode::Validation, validationMode, makeValidationCallback(WTF::move(sourceURL), WTF::move(callback))));
    if (plan->prefersSynchronousExecution()) {
        plan->runSynchronously();
        return;
    }
    Wasm::ensureWorklist().enqueue(WTF::move(plan));
}

Ref<CalleeGroup> Module::getOrCreateCalleeGroup(VM& vm, MemoryMode mode)
{
    RefPtr<CalleeGroup> calleeGroup;
    Locker locker { m_lock };
    calleeGroup = m_calleeGroups[static_cast<uint8_t>(mode)];
    // If a previous attempt at a compile errored out, let's try again.
    // Compilations from valid modules can fail because OOM and cancellation.
    // It's worth retrying.
    // FIXME: We might want to back off retrying at some point:
    // https://bugs.webkit.org/show_bug.cgi?id=170607
    if (!calleeGroup || (calleeGroup->compilationFinished() && !calleeGroup->runnable())) {
        m_calleeGroups[static_cast<uint8_t>(mode)] = calleeGroup = CalleeGroup::createFromIPInt(vm, mode, const_cast<ModuleInformation&>(moduleInformation()), m_ipintCallees.copyRef());
    }
    return calleeGroup.releaseNonNull();
}

void Module::applyCompileOptions(const WebAssemblyCompileOptions& options)
{
    m_moduleInformation->applyCompileOptions(options);
}

Ref<CalleeGroup> Module::compileSync(VM& vm, MemoryMode mode)
{
    Ref<CalleeGroup> calleeGroup = getOrCreateCalleeGroup(vm, mode);
    calleeGroup->waitUntilFinished();
    return calleeGroup;
}

void Module::compileAsync(VM& vm, MemoryMode mode, CalleeGroup::AsyncCompilationCallback&& task)
{
    Ref<CalleeGroup> calleeGroup = getOrCreateCalleeGroup(vm, mode);
    calleeGroup->compileAsync(vm, WTF::move(task));
}

void Module::copyInitialCalleeGroupToAllMemoryModes(MemoryMode initialMode)
{
    Locker locker { m_lock };
    ASSERT(m_calleeGroups[static_cast<uint8_t>(initialMode)]);
    const CalleeGroup& initialBlock = *m_calleeGroups[static_cast<uint8_t>(initialMode)];
    for (unsigned i = 0; i < numberOfMemoryModes; i++) {
        if (i == static_cast<uint8_t>(initialMode))
            continue;
        // We should only try to copy the group here if it hasn't already been created.
        // If it exists but is not runnable, it should get compiled during module evaluation.
        if (auto& group = m_calleeGroups[i]; !group)
            group = CalleeGroup::createFromExisting(static_cast<MemoryMode>(i), initialBlock, moduleInformation());
    }
}

void Module::createInterpreterMetadataIfNeeded(const CalleeGroup& group)
{
    if (group.imageCodePointers() || Options::crashIfInterpreterIsUsed())
        return;
    ModuleInformation& info = m_moduleInformation.get();
    Locker locker { info.interpreterMetadataLock };
    if (!info.moduleWithSkippedFunctions)
        return;
#if ENABLE(WEBASSEMBLY_OMGJIT)
    for (unsigned index = 0; index < info.internalFunctionCount(); ++index) {
        auto result = parseAndInitializeIPIntCallee(m_ipintCallees->at(index).get(), info, ExceptionProposalMode::EagerModule);
        RELEASE_ASSERT(result);
    }
#endif
    info.moduleWithSkippedFunctions = nullptr;
}

Ref<Wasm::InstanceAnchor> Module::registerAnchor(JSWebAssemblyInstance* instance)
{
    auto anchor = Wasm::InstanceAnchor::create(*this, instance);
    WTF::storeStoreFence();
    m_anchors.add(anchor.get());
    return anchor;
}

std::unique_ptr<MergedProfile> Module::createMergedProfile(const IPIntCallee& callee)
{
    auto result = makeUnique<MergedProfile>(callee);
    for (Ref anchor : m_anchors) {
        RefPtr<BaselineData> data;
        {
            Locker locker { anchor->m_lock };
            if (JSWebAssemblyInstance* instance = anchor->instance())
                data = instance->baselineData(callee.functionIndex());
        }
        if (!data)
            continue;
        result->merge(*this, callee, *data);
    }
    return result;
}

} // namespace JSC::Wasm

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(WEBASSEMBLY)
