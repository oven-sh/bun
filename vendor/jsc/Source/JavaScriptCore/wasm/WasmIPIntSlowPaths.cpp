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

#include "config.h"
#include "WasmIPIntSlowPaths.h"

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

#if ENABLE(WEBASSEMBLY)

#include "AOTRemovableFeature.h"
#include "BytecodeStructs.h"
#include "CallFrame.h"
#include "ErrorInstance.h"
#include "FrameTracers.h"
#include "JITExceptions.h"
#include "JSWebAssemblyArrayInlines.h"
#include "JSWebAssemblyCompileError.h"
#include "JSWebAssemblyException.h"
#include "JSWebAssemblyInstance.h"
#include "LLIntData.h"
#include "LLIntExceptions.h"
#include "WasmBBQPlan.h"
#include "WasmBaselineData.h"
#include "WasmCallProfile.h"
#include "WasmCallee.h"
#include "WasmCallingConvention.h"
#include "WasmDebugServer.h"
#include "WasmExceptionType.h"
#include "WasmExecutionHandler.h"
#include "WasmIPIntGenerator.h"
#include "WasmMachineThreads.h"
#include "WasmModuleInformation.h"
#include "WasmOSREntryPlan.h"
#include "WasmOperationsInlines.h"
#include "WasmTypeDefinitionInlines.h"
#include "WasmWorklist.h"
#include "WebAssemblyFunction.h"
#include <bit>
#include <limits>
#include <wtf/LEBDecoder.h>

namespace JSC::IPInt {

#define WASM_RETURN_TWO(first, second) do { \
        return encodeResult(first, second); \
    } while (false)

static constexpr size_t ipintCalleeSaveSpaceStackAligned = WTF::roundUpToMultipleOf<stackAlignmentBytes()>((Wasm::numberOfIPIntCalleeSaveRegisters + Wasm::numberOfIPIntInternalRegisters) * sizeof(Register));
static constexpr size_t ipintLocalsBaseOffset = ipintCalleeSaveSpaceStackAligned + IPInt::LOCAL_SIZE;

IPIntLocal* FrameAccess::localBase()
{
    // Points to local[0], matching assembly's CFR - IPIntLocalsBaseOffset.
    return reinterpret_cast<IPIntLocal*>(reinterpret_cast<uint8_t*>(m_callFrame) - ipintLocalsBaseOffset);
}

IPIntLocal* FrameAccess::localSlot(unsigned index)
{
    return &localBase()[-static_cast<ptrdiff_t>(index)];
}

IPIntLocal* FrameAccess::rethrowSlot(unsigned index)
{
    return &localBase()[-static_cast<ptrdiff_t>(m_callee->localSizeToAlloc() + index)];
}

IPIntStackEntry* FrameAccess::stackEnd()
{
    // CFR - calleeSaveSpace - (localSizeToAlloc + rethrowSlots) * LocalSize
    return reinterpret_cast<IPIntStackEntry*>(
        reinterpret_cast<uint8_t*>(m_callFrame) - ipintCalleeSaveSpaceStackAligned
        - (m_callee->localSizeToAlloc() + m_callee->rethrowSlots()) * IPInt::LOCAL_SIZE);
}

#define WASM_CALL_RETURN(targetInstance, callTarget) do { \
        static_assert(callTarget.getTag() == WasmEntryPtrTag); \
        callTarget.validate(); \
        WASM_RETURN_TWO(callTarget.taggedPtr(), targetInstance); \
    } while (false)

#define IPINT_CALLEE(callFrame) \
    (uncheckedDowncast<Wasm::IPIntCallee>(uncheckedDowncast<Wasm::Callee>(callFrame->callee().asNativeCallee())))

#if ENABLE(WEBASSEMBLY_DEBUGGER)
// Sets a breakpoint at the callee entry when stepping into a call.
// Should Call this before WASM_CALL_RETURN in prepare_call* functions.
#define IPINT_HANDLE_STEP_INTO_CALL(callerVM, boxedCallee, calleeInstance) do { \
        if (Options::enableWasmDebugger()) [[unlikely]] { \
            Wasm::DebugServer& debugServer = Wasm::DebugServer::singleton(); \
            if (debugServer.isConnected()) \
                debugServer.execution().setStepIntoBreakpointForCall((callerVM), (boxedCallee), (calleeInstance)); \
        } \
    } while (false)

// Sets a breakpoint at the exception handler when stepping into a throw.
// Should Call this after genericUnwind() in throw/rethrow/throw_ref functions.
#define IPINT_HANDLE_STEP_INTO_THROW(throwVM) do { \
        if (Options::enableWasmDebugger()) [[unlikely]] { \
            Wasm::DebugServer& debugServer = Wasm::DebugServer::singleton(); \
            if (debugServer.isConnected()) \
                debugServer.execution().setStepIntoBreakpointForThrow((throwVM)); \
        } \
    } while (false)
#else
#define IPINT_HANDLE_STEP_INTO_CALL(callerVM, boxedCallee, calleeInstance) do { \
        UNUSED_PARAM(callerVM); \
        UNUSED_PARAM(boxedCallee); \
        UNUSED_PARAM(calleeInstance); \
    } while (false)
#define IPINT_HANDLE_STEP_INTO_THROW(throwVM) do { \
        UNUSED_PARAM(throwVM); \
    } while (false)
#endif


// For operation calls that may throw an exception, we return (<val>, 0)
// if it is fine, and (<exception value>, SlowPathExceptionTag) if it is not

#define EXCEPTION_VALUE(type) \
    std::bit_cast<void*>(static_cast<uintptr_t>(type))

#define IPINT_THROW(type) \
    WASM_RETURN_TWO(EXCEPTION_VALUE(type), std::bit_cast<void*>(SlowPathExceptionTag))

#define IPINT_END() WASM_RETURN_TWO(0, 0);

#define IPINT_RETURN(value) \
    WASM_RETURN_TWO(std::bit_cast<void*>(value), 0);

#if ENABLE(WEBASSEMBLY_BBQJIT)

static inline bool shouldJIT(Wasm::IPIntCallee* callee)
{
    if (!Options::useBBQJIT() || !Wasm::BBQPlan::ensureGlobalBBQAllowlist().containsWasmFunction(callee->functionIndex()))
        return false;
    if (!Options::wasmFunctionIndexRangeToCompile().isInRange(callee->functionIndex()))
        return false;
    return true;
}

enum class OSRFor { Prologue, Epilogue, Loop };

static inline RefPtr<Wasm::JITCallee> jitCompileAndSetHeuristics(Wasm::IPIntCallee& callee, JSWebAssemblyInstance* instance, OSRFor osrFor)
{
    RELEASE_ASSERT(!callee.isLazy());
    Wasm::IPIntTierUpCounter& tierUpCounter = callee.tierUpCounter();
    if (!tierUpCounter.checkIfOptimizationThresholdReached()) {
        dataLogLnIf(Options::verboseOSR(), "    JIT threshold should be lifted.");
        return nullptr;
    }

    MemoryMode memoryMode = instance->memory0Mode();
    Wasm::CalleeGroup& calleeGroup = *instance->calleeGroup();
    ASSERT(instance->memory0Mode() == memoryMode);
    ASSERT(memoryMode == calleeGroup.mode());

    if (!calleeGroup.canTierUp()) [[unlikely]] {
        // Not deferIndefinitely(): the counter is shared with the group for the other memory mode, which may tier up.
        tierUpCounter.optimizeAfterWarmUp();
        return nullptr;
    }

    Wasm::FunctionCodeIndex functionIndex = callee.functionIndex();
    const Wasm::ModuleInformation& moduleInformation = instance->module().moduleInformation();
    bool needsSIMDReplacement = !Options::useWasmIPIntSIMD() && moduleInformation.usesSIMD(functionIndex);

    auto getReplacement = [&] () -> RefPtr<Wasm::JITCallee> {
        switch (osrFor) {
        case OSRFor::Prologue: {
            if (!Options::useWasmIPInt() || needsSIMDReplacement) [[unlikely]] {
                // Deliberately not the lock-free lookup used for loops: needsSIMDReplacement means
                // IPInt cannot interpret this function at all, so we must find the JIT callee that
                // IPIntPlan forced to be compiled, whether it is BBQ or OMG. This path is disabled
                // in the default configuration, so it is not worth optimizing for contention.
                Locker locker { calleeGroup.m_lock };
                return calleeGroup.replacement(locker, callee.index());
            }
            return nullptr;
        }
        case OSRFor::Epilogue:
        case OSRFor::Loop: {
            // Reuse a retired-but-still-alive BBQCallee rather than compiling a new one:
            // overwriting it in the CalleeGroup slot would hide its direct calls from
            // updateCallsitesToCallUs().
            return calleeGroup.tryGetBBQCalleeForLoopOSRConcurrently(instance->vm(), functionIndex);
        }
        }
        RELEASE_ASSERT_NOT_REACHED();
        return nullptr;
    };

    if (RefPtr replacement = getReplacement()) {
        dataLogLnIf(Options::verboseOSR(), "    Code was already compiled.");
        // FIXME: This should probably be some optimizeNow() for calls or checkIfOptimizationThresholdReached() should have a different threshold for calls.
        tierUpCounter.optimizeSoon();
        return replacement;
    }

    bool compile = false;
    {
        Locker locker { tierUpCounter.m_lock };
        switch (tierUpCounter.compilationStatus(memoryMode)) {
        case Wasm::IPIntTierUpCounter::CompilationStatus::Idle:
            // Check the BBQ slot under tierUpCounter.m_lock before starting a compile:
            // getReplacement() above ran unlocked (and is skipped for Prologue OSR), so a
            // BBQCallee may have been installed and retired since then.
            if (calleeGroup.hasLiveBBQCalleeConcurrently(functionIndex)) {
                tierUpCounter.optimizeAfterWarmUp();
                break;
            }
            compile = true;
            tierUpCounter.setCompilationStatus(memoryMode, Wasm::IPIntTierUpCounter::CompilationStatus::Compiling);
            break;
        case Wasm::IPIntTierUpCounter::CompilationStatus::Compiling:
            tierUpCounter.optimizeAfterWarmUp();
            break;
        case Wasm::IPIntTierUpCounter::CompilationStatus::Failed:
            return nullptr;
        }
    }

    if (compile) {
        if (Wasm::BBQPlan::ensureGlobalBBQAllowlist().containsWasmFunction(functionIndex)) {
            auto plan = callRemovable<RemovableFeature::JIT, RemovedFeatureStub::Abort, &Wasm::BBQPlan::create>(instance->vm(), const_cast<Wasm::ModuleInformation&>(moduleInformation), functionIndex, Ref { callee }, Ref { instance->module() }, Ref(*instance->calleeGroup()), Wasm::Plan::dontFinalize());
            Wasm::ensureWorklist().enqueue(plan.get());
            if (!Options::useConcurrentJIT() || !Options::useWasmIPInt() || needsSIMDReplacement) [[unlikely]]
                plan->waitForCompletion();
            else
                tierUpCounter.optimizeAfterWarmUp();
        }
    }

    return getReplacement();
}

WASM_IPINT_EXTERN_CPP_DECL(prologue_osr, CallFrame* callFrame)
{
    Wasm::IPIntCallee* callee = IPINT_CALLEE(callFrame);

    if (!shouldJIT(callee)) {
        callee->tierUpCounter().deferIndefinitely();
        WASM_RETURN_TWO(nullptr, nullptr);
    }

    if (!Options::useWasmIPIntPrologueOSR())
        WASM_RETURN_TWO(nullptr, nullptr);

    dataLogLnIf(Options::verboseOSR(), *callee, ": Entered prologue_osr with tierUpCounter = ", callee->tierUpCounter());

    if (RefPtr replacement = jitCompileAndSetHeuristics(*callee, instance, OSRFor::Prologue)) {
        instance->ensureBaselineData(callee->functionIndex());
        Wasm::synchronizeCurrentThreadWithCodePublication();
        WASM_RETURN_TWO(replacement->entrypoint().taggedPtr(), nullptr);
    }
    WASM_RETURN_TWO(nullptr, nullptr);
}

// This needs to be kept in sync with BBQJIT::makeStackMap.
static ALWAYS_INLINE Wasm::Context::ScratchBufferEntry* buildEntryBufferForLoopOSR(Wasm::IPIntCallee* ipintCallee, Wasm::BBQCallee* bbqCallee, JSWebAssemblyInstance* instance, const Wasm::IPIntTierUpCounter::OSREntryData& osrEntryData, CallFrame* callFrame, IPIntStackEntry* sp)
{
    ASSERT(bbqCallee->compilationMode() == Wasm::CompilationMode::BBQMode);
    size_t osrEntryScratchBufferSize = bbqCallee->osrEntryScratchBufferSize();

    RELEASE_ASSERT(osrEntryScratchBufferSize >= ipintCallee->numLocals() + osrEntryData.numberOfStackValues + osrEntryData.tryDepth + Wasm::BBQCallee::extraOSRValuesForLoopIndex);

    auto* buffer = instance->vm().wasmContext.scratchBufferForSize(osrEntryScratchBufferSize);
    if (!buffer)
        return nullptr;
    auto* currentEntry = buffer;
    auto copyValueToBuffer = [&](const auto& entry) ALWAYS_INLINE_LAMBDA {
        *std::bit_cast<v128_t*>(currentEntry++) = entry.v128;
    };

    // The loop index isn't really an IPIntLocal value, but it occupies the first slot of the OSR scratch buffer
    IPIntLocal loopIndexLocal = { };
    loopIndexLocal.v128.u64x2[0] = osrEntryData.loopIndex;
    loopIndexLocal.v128.u64x2[1] = 0;
    copyValueToBuffer(loopIndexLocal);

    FrameAccess frame(callFrame, ipintCallee);
    for (uint32_t i = 0; i < ipintCallee->numLocals(); ++i)
        copyValueToBuffer(*frame.localSlot(i));

    if (ipintCallee->rethrowSlots()) {
        ASSERT(osrEntryData.tryDepth <= ipintCallee->rethrowSlots());
        for (uint32_t i = 0; i < osrEntryData.tryDepth; ++i)
            copyValueToBuffer(*frame.rethrowSlot(i));
    } else {
        // If there's no rethrow slots just 0 fill the buffer.
        IPIntLocal zeroValue = { };
        zeroValue.v128 = vectorAllZeros();
        for (uint32_t i = 0; i < osrEntryData.tryDepth; ++i)
            copyValueToBuffer(zeroValue);
    }

    auto stackSlots = std::span { sp, sp + osrEntryData.numberOfStackValues };
    for (auto& value : stackSlots | std::views::reverse)
        copyValueToBuffer(value);

    return buffer;
}


WASM_IPINT_EXTERN_CPP_DECL(loop_osr, CallFrame* callFrame, uint8_t* pc, IPIntStackEntry* sp)
{
    Wasm::IPIntCallee* callee = IPINT_CALLEE(callFrame);
    Wasm::IPIntTierUpCounter& tierUpCounter = callee->tierUpCounter();

    if (!Options::useWasmOSR() || !Options::useWasmIPIntLoopOSR() || !shouldJIT(callee)) {
        ipint_extern_prologue_osr(instance, callFrame);
        WASM_RETURN_TWO(nullptr, nullptr);
    }

    dataLogLnIf(Options::verboseOSR(), *callee, ": Entered loop_osr with tierUpCounter = ", callee->tierUpCounter());

    if (!tierUpCounter.checkIfOptimizationThresholdReached()) {
        dataLogLnIf(Options::verboseOSR(), "    JIT threshold should be lifted.");
        WASM_RETURN_TWO(nullptr, nullptr);
    }

    unsigned loopOSREntryBytecodeOffset = pc - callee->bytecodeStart();
    const auto& osrEntryData = tierUpCounter.osrEntryDataForLoop(loopOSREntryBytecodeOffset);

    if (!Options::useBBQJIT())
        WASM_RETURN_TWO(nullptr, nullptr);
    RefPtr compiledCallee = jitCompileAndSetHeuristics(*callee, instance, OSRFor::Loop);
    if (!compiledCallee)
        WASM_RETURN_TWO(nullptr, nullptr);

    auto* bbqCallee = uncheckedDowncast<Wasm::BBQCallee>(compiledCallee.get());
    ASSERT(bbqCallee->compilationMode() == Wasm::CompilationMode::BBQMode);

    // The BBQ frame may use more stack than the IPInt frame. If there's not enough stack space,
    // skip OSR and continue executing in IPInt.
    if (bbqCallee->stackCheckSize() != Wasm::stackCheckNotNeeded) {
        const uintptr_t stackPointer = reinterpret_cast<uintptr_t>(sp);
        const uintptr_t stackExtent = stackPointer - static_cast<uintptr_t>(bbqCallee->stackCheckSize());
        const uintptr_t stackLimit = reinterpret_cast<uintptr_t>(instance->softStackLimit());
        if (stackExtent >= stackPointer || stackExtent <= stackLimit) [[unlikely]]
            WASM_RETURN_TWO(nullptr, nullptr);
    }

    auto* buffer = buildEntryBufferForLoopOSR(callee, bbqCallee, instance, osrEntryData, callFrame, sp);
    if (!buffer)
        WASM_RETURN_TWO(nullptr, nullptr);

    auto sharedLoopEntrypoint = bbqCallee->sharedLoopEntrypoint();
    RELEASE_ASSERT(sharedLoopEntrypoint);

    instance->ensureBaselineData(callee->functionIndex());
    Wasm::synchronizeCurrentThreadWithCodePublication();
    WASM_RETURN_TWO(buffer, sharedLoopEntrypoint->taggedPtr());
}

WASM_IPINT_EXTERN_CPP_DECL(epilogue_osr, CallFrame* callFrame)
{
    Wasm::IPIntCallee* callee = IPINT_CALLEE(callFrame);

    if (!shouldJIT(callee)) {
        callee->tierUpCounter().deferIndefinitely();
        WASM_RETURN_TWO(nullptr, nullptr);
    }
    if (!Options::useWasmIPIntEpilogueOSR())
        WASM_RETURN_TWO(nullptr, nullptr);

    dataLogLnIf(Options::verboseOSR(), *callee, ": Entered epilogue_osr with tierUpCounter = ", callee->tierUpCounter());

    jitCompileAndSetHeuristics(*callee, instance, OSRFor::Epilogue);
    WASM_RETURN_TWO(nullptr, nullptr);
}
#endif

static void copyExceptionStackToPayload(const Wasm::RTT& tagType, const IPIntStackEntry* stackPointer, JSWebAssemblyException::Payload& payload)
{
    unsigned payloadIndex = payload.size();
    for (unsigned i = 0; i < tagType.argumentCount(); ++i) {
        unsigned argIndex = tagType.argumentCount() - i - 1;
        if (tagType.argumentType(argIndex).isV128()) {
            payload[--payloadIndex] = stackPointer[i].v128.u64x2[1];
            payload[--payloadIndex] = stackPointer[i].v128.u64x2[0];
        } else
            payload[--payloadIndex] = stackPointer[i].i64;
    }
    ASSERT(!payloadIndex);
}

static void copyExceptionPayloadToStack(const Wasm::RTT& tagType, const JSWebAssemblyException::Payload& payload, IPIntStackEntry* stackPointer)
{
    unsigned payloadIndex = payload.size();
    for (unsigned i = 0; i < tagType.argumentCount(); ++i) {
        unsigned argIndex = tagType.argumentCount() - i - 1;
        if (tagType.argumentType(argIndex).isV128()) {
            stackPointer[i].v128.u64x2[1] = payload[--payloadIndex];
            stackPointer[i].v128.u64x2[0] = payload[--payloadIndex];
        } else
            stackPointer[i].i64 = payload[--payloadIndex];
    }
    ASSERT(!payloadIndex);
}

WASM_IPINT_EXTERN_CPP_DECL(retrieve_and_clear_exception, CallFrame* callFrame, IPIntStackEntry* stackPointer)
{
    VM& vm = instance->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    RELEASE_ASSERT(!!throwScope.exception());

    Wasm::IPIntCallee* callee = IPINT_CALLEE(callFrame);
    if (callee->rethrowSlots()) {
        RELEASE_ASSERT(vm.targetTryDepthForThrow <= callee->rethrowSlots());
        FrameAccess frame(callFrame, callee);
        frame.rethrowSlot(vm.targetTryDepthForThrow - 1)->i64 = std::bit_cast<uint64_t>(throwScope.exception()->value());
    }

    if (stackPointer) {
        // We only have a stack pointer if we're doing a catch not a catch_all
        Exception* exception = throwScope.exception();
        auto* wasmException = downcast<JSWebAssemblyException>(exception->value());
        copyExceptionPayloadToStack(wasmException->tag().type(), wasmException->payload(), stackPointer);
    }

    // We want to clear the exception here rather than in the catch prologue
    // JIT code because clearing it also entails clearing a bit in an Atomic
    // bit field in VMTraps.
    (void)throwScope.tryClearException();

    WASM_RETURN_TWO(nullptr, nullptr);
}

WASM_IPINT_EXTERN_CPP_DECL(retrieve_clear_and_push_exception, CallFrame* callFrame, IPIntStackEntry* stackPointer)
{
    VM& vm = instance->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    RELEASE_ASSERT(!!throwScope.exception());

    Wasm::IPIntCallee* callee = IPINT_CALLEE(callFrame);
    if (callee->rethrowSlots()) {
        RELEASE_ASSERT(vm.targetTryDepthForThrow <= callee->rethrowSlots());
        FrameAccess frame(callFrame, callee);
        frame.rethrowSlot(vm.targetTryDepthForThrow - 1)->i64 = std::bit_cast<uint64_t>(throwScope.exception()->value());
    }

    Exception* exception = throwScope.exception();
    stackPointer[0].ref = JSValue::encode(exception->value());

    // We want to clear the exception here rather than in the catch prologue
    // JIT code because clearing it also entails clearing a bit in an Atomic
    // bit field in VMTraps.
    (void)throwScope.tryClearException();

    WASM_RETURN_TWO(nullptr, nullptr);
}

WASM_IPINT_EXTERN_CPP_DECL(retrieve_clear_and_push_exception_and_arguments, CallFrame* callFrame, IPIntStackEntry* stackPointer)
{
    VM& vm = instance->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    RELEASE_ASSERT(!!throwScope.exception());

    Wasm::IPIntCallee* callee = IPINT_CALLEE(callFrame);
    if (callee->rethrowSlots()) {
        RELEASE_ASSERT(vm.targetTryDepthForThrow <= callee->rethrowSlots());
        FrameAccess frame(callFrame, callee);
        frame.rethrowSlot(vm.targetTryDepthForThrow - 1)->i64 = std::bit_cast<uint64_t>(throwScope.exception()->value());
    }

    Exception* exception = throwScope.exception();
    auto* wasmException = downcast<JSWebAssemblyException>(exception->value());

    ASSERT(wasmException->payload().size() == wasmException->tag().parameterBufferSize());

    stackPointer[0].ref = JSValue::encode(exception->value());
    copyExceptionPayloadToStack(wasmException->tag().type(), wasmException->payload(), stackPointer + 1);

    // We want to clear the exception here rather than in the catch prologue
    // JIT code because clearing it also entails clearing a bit in an Atomic
    // bit field in VMTraps.
    (void)throwScope.tryClearException();

    WASM_RETURN_TWO(nullptr, nullptr);
}

WASM_IPINT_EXTERN_CPP_DECL(throw_exception, CallFrame* callFrame, IPIntStackEntry* arguments, unsigned exceptionIndex)
{
    VM& vm = instance->vm();
    SlowPathFrameTracer tracer(vm, callFrame);

    auto throwScope = DECLARE_THROW_SCOPE(vm);
    RELEASE_ASSERT(!throwScope.exception());

    JSGlobalObject* globalObject = instance->realm();
    Ref<const Wasm::Tag> tag = instance->tag(exceptionIndex);

    JSWebAssemblyException::Payload values(tag->parameterBufferSize());
    copyExceptionStackToPayload(tag->type(), arguments, values);

    ASSERT(tag->type().returnsVoid());
    JSWebAssemblyException* exception = JSWebAssemblyException::create(vm, globalObject->webAssemblyExceptionStructure(), WTF::move(tag), WTF::move(values));
    throwException(globalObject, throwScope, exception);

    genericUnwind(vm, callFrame);
    ASSERT(!!vm.callFrameForCatch);
    ASSERT(!!vm.targetMachinePCForThrow);

    IPINT_HANDLE_STEP_INTO_THROW(vm);
    WASM_RETURN_TWO(vm.targetMachinePCForThrow, nullptr);
}

WASM_IPINT_EXTERN_CPP_DECL(rethrow_exception, CallFrame* callFrame, unsigned tryDepth)
{
    SlowPathFrameTracer tracer(instance->vm(), callFrame);

    JSGlobalObject* globalObject = instance->realm();
    VM& vm = globalObject->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    Wasm::IPIntCallee* callee = IPINT_CALLEE(callFrame);
    RELEASE_ASSERT(tryDepth <= callee->rethrowSlots());
    FrameAccess frame(callFrame, callee);
    JSWebAssemblyException* exception = std::bit_cast<JSWebAssemblyException*>(frame.rethrowSlot(tryDepth - 1)->i64);
    RELEASE_ASSERT(exception);
    throwException(globalObject, throwScope, exception);

    genericUnwind(vm, callFrame);
    ASSERT(!!vm.callFrameForCatch);
    ASSERT(!!vm.targetMachinePCForThrow);

    IPINT_HANDLE_STEP_INTO_THROW(vm);
    WASM_RETURN_TWO(vm.targetMachinePCForThrow, nullptr);
}

WASM_IPINT_EXTERN_CPP_DECL(throw_ref, CallFrame* callFrame, EncodedJSValue exnref)
{
    SlowPathFrameTracer tracer(instance->vm(), callFrame);

    JSGlobalObject* globalObject = instance->realm();
    VM& vm = globalObject->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    auto* exception = downcast<JSWebAssemblyException>(JSValue::decode(exnref));
    RELEASE_ASSERT(exception);
    throwException(globalObject, throwScope, exception);

    genericUnwind(vm, callFrame);
    ASSERT(!!vm.callFrameForCatch);
    ASSERT(!!vm.targetMachinePCForThrow);

    IPINT_HANDLE_STEP_INTO_THROW(vm);
    WASM_RETURN_TWO(vm.targetMachinePCForThrow, nullptr);
}

static ALWAYS_INLINE std::optional<uint32_t> checkedTableOperand(uint64_t value, bool isTable64)
{
    if (!isTable64)
        value = static_cast<uint32_t>(value);
    if (value > std::numeric_limits<int32_t>::max()) [[unlikely]]
        return std::nullopt;
    return static_cast<uint32_t>(value);
}

WASM_IPINT_EXTERN_CPP_DECL(table_get, unsigned tableIndex, uint64_t index)
{
    // FuncRefTable::get materializes the funcref's JS wrapper on demand.
    WasmSlowPathWithoutCallFrameTracer tracer(instance->vm());
    const auto& info = instance->module().moduleInformation();
    auto checkedIndex = checkedTableOperand(index, info.table(tableIndex).addressType().is64Bit());
    if (!checkedIndex)
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsTableAccess);

    EncodedJSValue result = Wasm::tableGet(instance, tableIndex, *checkedIndex);
    if (!result)
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsTableAccess);
    IPINT_RETURN(result);
}

WASM_IPINT_EXTERN_CPP_DECL(table_set, unsigned tableIndex, uint64_t index, EncodedJSValue value)
{
    const auto& info = instance->module().moduleInformation();
    auto checkedIndex = checkedTableOperand(index, info.table(tableIndex).addressType().is64Bit());
    if (!checkedIndex)
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsTableAccess);

    if (!Wasm::tableSet(instance, tableIndex, *checkedIndex, value))
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsTableAccess);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(table_init, IPIntStackEntry* sp, TableInitMetadata* metadata)
{
    const auto& info = instance->module().moduleInformation();

    int32_t n = sp[0].i32;
    int32_t src = sp[1].i32;
    auto dst = checkedTableOperand(sp[2].i64, info.table(metadata->tableIndex).addressType().is64Bit());

    if (!dst)
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsTableAccess);

    WasmSlowPathWithoutCallFrameTracer tracer(instance->vm());
    if (!Wasm::tableInit(instance, metadata->elementIndex, metadata->tableIndex, *dst, src, n))
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsTableAccess);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(table_fill, IPIntStackEntry* sp, TableFillMetadata* metadata)
{
    const auto& info = instance->module().moduleInformation();
    const bool isTable64 = info.table(metadata->tableIndex).addressType().is64Bit();

    auto n = checkedTableOperand(sp[0].i64, isTable64);
    EncodedJSValue fill = sp[1].ref;
    auto offset = checkedTableOperand(sp[2].i64, isTable64);

    if (!n || !offset)
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsTableAccess);

    if (!Wasm::tableFill(instance, metadata->tableIndex, *offset, fill, *n))
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsTableAccess);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(table_grow, IPIntStackEntry* sp, TableGrowMetadata* metadata)
{
    const auto& info = instance->module().moduleInformation();

    auto n = checkedTableOperand(sp[0].i64, info.table(metadata->tableIndex).addressType().is64Bit());
    EncodedJSValue fill = sp[1].ref;

    if (!n)
        IPINT_RETURN(static_cast<intptr_t>(-1));

    WASM_RETURN_TWO(reinterpret_cast<void*>(Wasm::tableGrow(instance, metadata->tableIndex, fill, *n)), 0);
}

WASM_IPINT_EXTERN_CPP_DECL(memory_grow, int64_t delta, uint8_t memoryIndex)
{
    WasmSlowPathWithoutCallFrameTracer tracer(instance->vm());
    if (!instance->module().moduleInformation().memory(memoryIndex).isMemory64())
        delta = static_cast<uint32_t>(delta);
    WASM_RETURN_TWO(reinterpret_cast<void*>(Wasm::growMemory(instance, delta, memoryIndex)), 0);
}

WASM_IPINT_EXTERN_CPP_DECL(memory_size, uint8_t memoryIndex)
{
    ASSERT_WITH_MESSAGE(memoryIndex, "memory zero should go through the fast path");
    IPINT_RETURN(Wasm::memorySize(instance, memoryIndex));
}

WASM_IPINT_EXTERN_CPP_DECL(memory_init, int32_t dataIndex, IPIntStackEntry* sp, uint8_t memoryIndex)
{
    int32_t n = sp[0].i32;
    int32_t s = sp[1].i32;
    const auto& info = instance->module().moduleInformation();
    uint64_t d = info.memory(memoryIndex).isMemory64() ? sp[2].i64 : static_cast<uint32_t>(sp[2].i32);

    if (!Wasm::memoryInit(instance, dataIndex, d, s, n, memoryIndex))
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsMemoryAccess);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(data_drop, int32_t dataIndex)
{
    Wasm::dataDrop(instance, dataIndex);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(memory_copy, IPIntStackEntry* sp)
{
    uint8_t srcMemoryIndex = static_cast<uint8_t>(sp[0].i64);
    uint8_t dstMemoryIndex = static_cast<uint8_t>(sp[1].i64);
    const auto& info = instance->module().moduleInformation();
    bool bothMemory64 = info.memory(srcMemoryIndex).isMemory64() && info.memory(dstMemoryIndex).isMemory64();
    uint64_t count = bothMemory64 ? sp[2].i64 : static_cast<uint32_t>(sp[2].i32);
    uint64_t src = info.memory(srcMemoryIndex).isMemory64() ? sp[3].i64 : static_cast<uint32_t>(sp[3].i32);
    uint64_t dst = info.memory(dstMemoryIndex).isMemory64() ? sp[4].i64 : static_cast<uint32_t>(sp[4].i32);
    if (!Wasm::memoryCopy(instance, dst, src, count, dstMemoryIndex, srcMemoryIndex))
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsMemoryAccess);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(memory_fill, IPIntStackEntry* sp)
{
    uint8_t memoryIndex = static_cast<uint8_t>(sp[0].i64);
    const auto& info = instance->module().moduleInformation();
    uint64_t count = info.memory(memoryIndex).isMemory64() ? sp[1].i64 : static_cast<uint32_t>(sp[1].i32);
    int32_t targetValue = sp[2].i32;
    uint64_t dst = info.memory(memoryIndex).isMemory64() ? sp[3].i64 : static_cast<uint32_t>(sp[3].i32);
    if (!Wasm::memoryFill(instance, dst, targetValue, count, memoryIndex))
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsMemoryAccess);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(elem_drop, int32_t dataIndex)
{
    Wasm::elemDrop(instance, dataIndex);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(table_copy, IPIntStackEntry* sp, TableCopyMetadata* metadata)
{
    const auto& info = instance->module().moduleInformation();
    const bool dstIsTable64 = info.table(metadata->dstTableIndex).addressType().is64Bit();
    const bool srcIsTable64 = info.table(metadata->srcTableIndex).addressType().is64Bit();

    auto n = checkedTableOperand(sp[0].i64, dstIsTable64 && srcIsTable64);
    auto src = checkedTableOperand(sp[1].i64, srcIsTable64);
    auto dst = checkedTableOperand(sp[2].i64, dstIsTable64);

    if (!n || !src || !dst)
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsTableAccess);

    if (!Wasm::tableCopy(instance, metadata->dstTableIndex, metadata->srcTableIndex, *dst, *src, *n))
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsTableAccess);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(table_size, int32_t tableIndex)
{
    int32_t result = Wasm::tableSize(instance, tableIndex);
    WASM_RETURN_TWO(std::bit_cast<void*>(static_cast<size_t>(result)), 0);
}

// Wasm-GC
WASM_IPINT_EXTERN_CPP_DECL(struct_new, uint32_t type, IPIntStackEntry* sp)
{
    WasmSlowPathWithoutCallFrameTracer tracer(instance->vm());
    WebAssemblyGCStructure* structure = instance->gcObjectStructure(type);
    JSValue result = Wasm::structNew(instance, structure, false, sp);
    if (result.isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::BadStructNew);
    IPINT_RETURN(JSValue::encode(result));
}

WASM_IPINT_EXTERN_CPP_DECL(struct_new_default, uint32_t type)
{
    WasmSlowPathWithoutCallFrameTracer tracer(instance->vm());
    WebAssemblyGCStructure* structure = instance->gcObjectStructure(type);
    JSValue result = Wasm::structNew(instance, structure, true, nullptr);
    if (result.isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::BadStructNew);
    IPINT_RETURN(JSValue::encode(result));
}

WASM_IPINT_EXTERN_CPP_DECL(struct_get, EncodedJSValue object, uint32_t fieldIndex, IPIntStackEntry* result)
{
    UNUSED_PARAM(instance);
    if (JSValue::decode(object).isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::NullAccess);

    Wasm::structGet(object, fieldIndex, result);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(struct_get_s, EncodedJSValue object, uint32_t fieldIndex, IPIntStackEntry* result)
{
    UNUSED_PARAM(instance);
    if (JSValue::decode(object).isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::NullAccess);

    Wasm::structGet(object, fieldIndex, result);

    // sign extension
    JSWebAssemblyStruct* structObject = uncheckedDowncast<JSWebAssemblyStruct>(JSValue::decode(object).getObject());
    Wasm::StorageType type = structObject->fieldType(fieldIndex).type;
    ASSERT(type.is<Wasm::PackedType>());
    size_t elementSize = type.as<Wasm::PackedType>() == Wasm::PackedType::I8 ? sizeof(uint8_t) : sizeof(uint16_t);
    uint8_t bitShift = (sizeof(uint32_t) - elementSize) * 8;
    int32_t value = static_cast<int32_t>(result->i64);
    value = value << bitShift;

    result->i64 = static_cast<EncodedJSValue>(value >> bitShift);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(struct_set, EncodedJSValue object, uint32_t fieldIndex, IPIntStackEntry* sp)
{
    UNUSED_PARAM(instance);
    if (JSValue::decode(object).isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::NullAccess);
    Wasm::structSet(object, fieldIndex, sp);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(array_new, uint32_t type, uint32_t size, IPIntStackEntry* defaultValue)
{
    WasmSlowPathWithoutCallFrameTracer tracer(instance->vm());
    WebAssemblyGCStructure* structure = instance->gcObjectStructure(type);
    const Wasm::RTT& arraySignature = structure->rtt();
    Wasm::StorageType elementType = arraySignature.elementType().type;

    JSValue result;
    if (elementType.unpacked().isV128())
        result = Wasm::arrayNew(instance, structure, size, defaultValue->v128);
    else
        result = Wasm::arrayNew(instance, structure, size, defaultValue->i64);
    if (result.isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::BadArrayNew);
    IPINT_RETURN(JSValue::encode(result));
}

WASM_IPINT_EXTERN_CPP_DECL(array_new_default, uint32_t type, uint32_t size)
{
    WasmSlowPathWithoutCallFrameTracer tracer(instance->vm());
    UNUSED_PARAM(instance);
    WebAssemblyGCStructure* structure = instance->gcObjectStructure(type);
    const Wasm::RTT& arraySignature = structure->rtt();
    Wasm::StorageType elementType = arraySignature.elementType().type;
    EncodedJSValue defaultValue = 0;

    if (Wasm::isRefType(elementType)) {
        defaultValue = JSValue::encode(jsNull());
    } else if (elementType.unpacked().isV128()) {
        JSValue result = Wasm::arrayNew(instance, structure, size, vectorAllZeros());
        if (result.isNull()) [[unlikely]]
            IPINT_THROW(Wasm::ExceptionType::BadArrayNew);
        IPINT_RETURN(JSValue::encode(result));
    }

    JSValue result = Wasm::arrayNew(instance, structure, size, defaultValue);
    if (result.isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::BadArrayNew);
    IPINT_RETURN(JSValue::encode(result));
}

WASM_IPINT_EXTERN_CPP_DECL(array_new_fixed, uint32_t type, uint32_t size, IPIntStackEntry* arguments)
{
    WasmSlowPathWithoutCallFrameTracer tracer(instance->vm());
    WebAssemblyGCStructure* structure = instance->gcObjectStructure(type);

    JSValue result = Wasm::arrayNewFixed(instance, structure, size, arguments);
    if (result.isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::BadArrayNew);

    IPINT_RETURN(JSValue::encode(result));
}

WASM_IPINT_EXTERN_CPP_DECL(array_new_data, IPInt::ArrayNewDataMetadata* metadata, uint32_t offset, uint32_t size)
{
    WasmSlowPathWithoutCallFrameTracer tracer(instance->vm());
    EncodedJSValue result = Wasm::arrayNewData(instance, metadata->type, metadata->dataSegmentIndex, size, offset);
    if (JSValue::decode(result).isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::BadArrayNewInitData);

    IPINT_RETURN(result);
}

WASM_IPINT_EXTERN_CPP_DECL(array_new_elem, IPInt::ArrayNewElemMetadata* metadata, uint32_t offset, uint32_t size)
{
    WasmSlowPathWithoutCallFrameTracer tracer(instance->vm());
    EncodedJSValue result = Wasm::arrayNewElem(instance, metadata->type, metadata->elemSegmentIndex, size, offset);
    if (JSValue::decode(result).isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::BadArrayNewInitElem);

    IPINT_RETURN(result);
}

WASM_IPINT_EXTERN_CPP_DECL(array_get, uint32_t type, IPIntStackEntry* sp)
{
    // sp[1] = array / result
    // sp[0] = index (i32)

    EncodedJSValue array = sp[1].ref;
    uint32_t index = sp[0].i32;
    IPIntStackEntry* result = &sp[1];

    if (JSValue::decode(array).isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::NullAccess);
    JSValue arrayValue = JSValue::decode(array);
    ASSERT(arrayValue.isObject());
    JSWebAssemblyArray* arrayObject = uncheckedDowncast<JSWebAssemblyArray>(arrayValue.getObject());
    if (index >= arrayObject->size()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsArrayGet);
    Wasm::arrayGet(instance, type, array, index, result);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(array_get_s, uint32_t type, IPIntStackEntry* sp)
{
    // sp[1] = array / result
    // sp[0] = index (i32)

    EncodedJSValue array = sp[1].ref;
    uint32_t index = sp[0].i32;
    IPIntStackEntry* result = &sp[1];

    if (JSValue::decode(array).isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::NullAccess);
    JSValue arrayValue = JSValue::decode(array);
    ASSERT(arrayValue.isObject());
    JSWebAssemblyArray* arrayObject = uncheckedDowncast<JSWebAssemblyArray>(arrayValue.getObject());
    if (index >= arrayObject->size()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsArrayGet);

    Wasm::arrayGet(instance, type, array, index, result);

    // sign extension
    Wasm::StorageType elementType = arrayObject->elementType().type;
    ASSERT(elementType.is<Wasm::PackedType>());
    size_t elementSize = elementType.as<Wasm::PackedType>() == Wasm::PackedType::I8 ? sizeof(uint8_t) : sizeof(uint16_t);
    uint8_t bitShift = (sizeof(uint32_t) - elementSize) * 8;
    int32_t value = static_cast<int32_t>(result->i64);
    value = value << bitShift;

    result->i64 = static_cast<EncodedJSValue>(value >> bitShift);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(array_set, uint32_t type, IPIntStackEntry* sp)
{
    // sp[0] = value
    // sp[1] = index
    // sp[2] = array ref
    if (JSValue::decode(sp[2].ref).isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::NullAccess);

    JSValue arrayValue = JSValue::decode(sp[2].ref);
    ASSERT(arrayValue.isObject());
    JSWebAssemblyArray* arrayObject = uncheckedDowncast<JSWebAssemblyArray>(arrayValue.getObject());
    uint32_t index = static_cast<uint32_t>(sp[1].i32);

    if (index >= arrayObject->size()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsArraySet);

    Wasm::arraySet(instance, type, sp[2].ref, index, &sp[0]);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(array_fill, IPIntStackEntry* sp)
{
    // sp[0] = size
    // sp[1] = value
    // sp[2] = offset
    // sp[3] = array

    EncodedJSValue arrayref = sp[3].ref;
    JSValue arrayValue = JSValue::decode(arrayref);
    if (arrayValue.isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::NullAccess);

    ASSERT(arrayValue.isObject());
    JSWebAssemblyArray* arrayObject = uncheckedDowncast<JSWebAssemblyArray>(arrayValue.getObject());

    uint32_t offset = sp[2].i32;
    IPIntStackEntry* value = &sp[1];
    uint32_t size = sp[0].i32;

    bool success;
    if (arrayObject->elementType().type.unpacked().isV128())
        success = Wasm::arrayFill(instance->vm(), arrayref, offset, value->v128, size);
    else
        success = Wasm::arrayFill(instance->vm(), arrayref, offset, value->i64, size);

    if (!success) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsArrayFill);

    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(array_copy, IPIntStackEntry* sp)
{
    // sp[0] = size
    // sp[1] = src_offset
    // sp[2] = src
    // sp[3] = dest_offset
    // sp[4] = dest

    EncodedJSValue dst = sp[4].ref;
    uint32_t dstOffset = sp[3].i32;
    EncodedJSValue src = sp[2].ref;
    uint32_t srcOffset = sp[1].i32;
    uint32_t size = sp[0].i32;

    if (JSValue::decode(dst).isNull() || JSValue::decode(src).isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::NullAccess);

    if (!Wasm::arrayCopy(instance, dst, dstOffset, src, srcOffset, size)) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsArrayCopy);
    IPINT_END();
}

namespace {
ASCIILiteral opcodeName(uint8_t* pc)
{
    Wasm::OpType opcode = static_cast<Wasm::OpType>(*pc);

    size_t extOffset = 1;
    switch (opcode) {
    case Wasm::OpType::ExtGC: {
        unsigned extOpcode;
        if (!WTF::LEBDecoder::decodeUInt(unsafeMakeSpan(pc, 2), extOffset, extOpcode))
            return "! bad gc opcode !"_s;
        return makeString(static_cast<Wasm::ExtGCOpType>(extOpcode));
    }
    case Wasm::OpType::Ext1: {
        unsigned extOpcode;
        if (!WTF::LEBDecoder::decodeUInt(unsafeMakeSpan(pc, 2), extOffset, extOpcode))
            return "! bad ext1 opcode !"_s;
        return makeString(static_cast<Wasm::Ext1OpType>(extOpcode));
    }
    case Wasm::OpType::ExtSIMD: {
        unsigned extOpcode;
        if (!WTF::LEBDecoder::decodeUInt(unsafeMakeSpan(pc, 3), extOffset, extOpcode))
            return "! bad simd opcode !"_s;
        return makeString(static_cast<Wasm::ExtSIMDOpType>(extOpcode));
    }
    case Wasm::OpType::ExtAtomic: {
        unsigned extOpcode;
        if (!WTF::LEBDecoder::decodeUInt(unsafeMakeSpan(pc, 2), extOffset, extOpcode))
            return "! bad atomic opcode !"_s;
        return makeString(static_cast<Wasm::ExtAtomicOpType>(extOpcode));
    }
    default:
        return makeString(opcode);
    }
}
} // namespace

WASM_IPINT_EXTERN_CPP_DECL(trace, CallFrame* callFrame, uint8_t* pc, uint8_t* mc)
{
    if (!Options::traceWasmIPIntExecution())
        IPINT_END();

    Wasm::IPIntCallee* callee = IPINT_CALLEE(callFrame);
    SAFE_DATALOGF("<%p> %p%s / %p: executing +0x%x, %s, pc = %p, mc = %p\n",
        &Thread::currentSingleton(),
        instance,
        makeString(callee->indexOrName()),
        callFrame,
        static_cast<uint32_t>(pc - callee->bytecodeStart()),
        opcodeName(pc),
        pc, mc);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(array_init_data, uint32_t dataIndex, IPIntStackEntry* sp)
{
    // sp[0] = size
    // sp[1] = src_offset
    // sp[2] = dst_offset
    // sp[3] = dst

    EncodedJSValue dst = sp[3].ref;
    uint32_t dstOffset = sp[2].i32;
    uint32_t srcOffset = sp[1].i32;
    uint32_t size = sp[0].i32;

    if (JSValue::decode(dst).isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::NullArrayInitData);
    if (!Wasm::arrayInitData(instance, dst, dstOffset, dataIndex, srcOffset, size)) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsArrayInitData);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(array_init_elem, uint32_t elemIndex, IPIntStackEntry* sp)
{
    WasmSlowPathWithoutCallFrameTracer tracer(instance->vm());

    // sp[0] = size
    // sp[1] = src_offset
    // sp[2] = dst_offset
    // sp[3] = dst

    EncodedJSValue dst = sp[3].ref;
    uint32_t dstOffset = sp[2].i32;
    uint32_t srcOffset = sp[1].i32;
    uint32_t size = sp[0].i32;

    if (JSValue::decode(dst).isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::NullArrayInitElem);
    if (!Wasm::arrayInitElem(instance, dst, dstOffset, elemIndex, srcOffset, size)) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsArrayInitElem);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(any_convert_extern, EncodedJSValue value)
{
    UNUSED_PARAM(instance);
    IPINT_RETURN(Wasm::externInternalize(value));
}

WASM_IPINT_EXTERN_CPP_DECL(ref_test, int32_t heapType, bool allowNull, EncodedJSValue value)
{
    if (!Wasm::isTypeIndexHeapType(heapType)) {
        bool result = Wasm::refCast(value, allowNull, Wasm::typeIndexFromTypeKind(static_cast<Wasm::TypeKind>(heapType)));
        IPINT_RETURN(static_cast<uint64_t>(result));
    }

    auto& info = instance->module().moduleInformation();
    SUPPRESS_UNCOUNTED_ARG bool result = Wasm::refCast(value, allowNull, info.rtt(Wasm::ModuleInformation::typeSignatureIndexFromHeapType(heapType)).asTypeIndex());
    IPINT_RETURN(static_cast<uint64_t>(result));
}

WASM_IPINT_EXTERN_CPP_DECL(ref_cast, int32_t heapType, bool allowNull, EncodedJSValue value)
{
    if (!Wasm::isTypeIndexHeapType(heapType)) {
        if (!Wasm::refCast(value, allowNull, Wasm::typeIndexFromTypeKind(static_cast<Wasm::TypeKind>(heapType)))) [[unlikely]]
            IPINT_THROW(Wasm::ExceptionType::CastFailure);
        IPINT_RETURN(value);
    }

    auto& info = instance->module().moduleInformation();
    SUPPRESS_UNCOUNTED_ARG if (!Wasm::refCast(value, allowNull, info.rtt(Wasm::ModuleInformation::typeSignatureIndexFromHeapType(heapType)).asTypeIndex())) [[unlikely]] {
        if (!allowNull && JSValue::decode(value).isNull())
            IPINT_THROW(Wasm::ExceptionType::NullAccess);
        IPINT_THROW(Wasm::ExceptionType::CastFailure);
    }
    IPINT_RETURN(value);
}

WASM_IPINT_EXTERN_CPP_DECL(prepare_function_body, CallFrame* callFrame)
{
    Wasm::IPIntCallee* callee = IPINT_CALLEE(callFrame);
    instance->ensureBaselineData(callee->functionIndex()).incrementTotalCount();
    WASM_RETURN_TWO(callee, callee->data());
}

enum class PrepareCallKind : uint8_t { Call, TailCall };

static ALWAYS_INLINE void ensureCallBytecodeForKind(const Wasm::RTT& rtt, PrepareCallKind kind)
{
    if (kind == PrepareCallKind::TailCall)
        rtt.ensureTailCallBytecode();
    else
        rtt.ensureCallBytecode();
}

WASM_IPINT_EXTERN_CPP_DECL(lazy_initialize, CallFrame* callFrame)
{
    Ref callee = *IPINT_CALLEE(callFrame);
    if (!callee->isLazy())
        WASM_RETURN_TWO(nullptr, callee->data());

    VM& vm = instance->vm();
    SlowPathFrameTracer tracer(vm, callFrame);
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    JSGlobalObject* globalObject = instance->realm();

    if (vm.softStackLimit() > callFrame) [[unlikely]] {
        throwStackOverflowError(globalObject, throwScope);
        WASM_RETURN_TWO(nullptr, nullptr);
    }

    auto parseResult = parseAndInitializeIPIntCallee(callee.get(), instance->moduleInformation(), Wasm::ExceptionProposalMode::LazyCall);
    if (!parseResult) [[unlikely]] {
        auto* error = uncheckedDowncast<ErrorInstance>(createJSWebAssemblyCompileError(globalObject, vm, parseResult.error()));
        error->setCatchableFromWasm(false);
        throwException(globalObject, throwScope, error);
        WASM_RETURN_TWO(nullptr, nullptr);
    }

    ASSERT(callee->data());
    WASM_RETURN_TWO(nullptr, callee->data());
}

/**
 * Given a function index, determine the pointer to its executable code.
 * Return a pair of the target wasm instance and the code pointer (via WASM_CALL_RETURN).
 * For wasm imports, returns the target instance and the real entrypoint (bypassing the
 * wasm_to_wasm wrapper). For JS imports, returns the caller instance and the import stub.
 * Additionally, store the following into the 'calleeAndWasmInstanceReturn':
 *
 *  - calleeAndWasmInstanceReturn[0] - the callee to use, goes into the 'callee' slot of the CallFrame.
 *  - calleeAndWasmInstanceReturn[1] - the wasm instance to use, goes into the 'codeBlock' slot of the CallFrame. For JS this is reused for the function info.
 */
static ALWAYS_INLINE UGPRPair prepareCallImpl(JSWebAssemblyInstance* instance, CallFrame* callFrame, uint32_t callProfileIndex, Wasm::FunctionSpaceIndex functionIndex, Register* calleeAndWasmInstanceReturn)
{
    auto* callee = IPINT_CALLEE(callFrame);
    instance->ensureBaselineData(callee->functionIndex()).at(callProfileIndex).incrementCount();

    uint32_t importFunctionCount = instance->module().moduleInformation().importFunctionCount();

    Register& calleeReturn = calleeAndWasmInstanceReturn[0];
    Register& wasmInstanceReturn = calleeAndWasmInstanceReturn[1];
    CodePtr<WasmEntryPtrTag> codePtr;
    JSWebAssemblyInstance* targetInstance = instance;
    if (functionIndex < importFunctionCount) {
        auto* functionInfo = instance->importFunctionInfo(functionIndex);
        calleeReturn = functionInfo->boxedCallee.encodedBits();
        if (functionInfo->isJS()) {
            codePtr = functionInfo->importFunctionStub;
            wasmInstanceReturn = reinterpret_cast<uintptr_t>(functionInfo);
        } else {
            codePtr = functionInfo->entrypoint;
            targetInstance = functionInfo->targetInstance.get();
            wasmInstanceReturn = targetInstance;
        }
    } else {
        // Target is a wasm function within the same instance
        codePtr = instance->calleeGroup()->entrypointFromFunctionIndexSpace(functionIndex);
        auto nativeCallee = instance->calleeGroup()->wasmCalleeFromFunctionIndexSpace(functionIndex);
        calleeReturn = CalleeBits::encodeNativeCallee(nativeCallee.get());
        wasmInstanceReturn = instance;
    }

    IPINT_HANDLE_STEP_INTO_CALL(instance->vm(), CalleeBits(calleeReturn.encodedJSValue()), targetInstance);

    RELEASE_ASSERT(WTF::isTaggedWith<WasmEntryPtrTag>(codePtr));

    WASM_CALL_RETURN(targetInstance, codePtr);
}

// Returns the same outputs as prepareCallImpl: entrypoint and target instance
// via result registers, callee and function-info/instance via the stack slots.
static ALWAYS_INLINE UGPRPair prepareCallIndirectImpl(JSWebAssemblyInstance* instance, CallFrame* callFrame, const Wasm::RTT& rtt, uint32_t callProfileIndex, uint32_t tableIndex, Wasm::FunctionSpaceIndex* functionIndex)
{
    auto* callee = IPINT_CALLEE(callFrame);
    auto& callProfile = instance->ensureBaselineData(callee->functionIndex()).at(callProfileIndex);
    callProfile.incrementCount();

    auto checkedIndex = checkedTableOperand(*std::bit_cast<uint64_t*>(functionIndex), instance->module().moduleInformation().table(tableIndex).addressType().is64Bit());
    if (!checkedIndex) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::OutOfBoundsCallIndirect);

    Wasm::FunctionSpaceIndex callIndex(*checkedIndex);

    const Wasm::FuncRefTable::Function* function = nullptr;
    if (!tableIndex) {
        if (callIndex >= instance->cachedTable0Length()) [[unlikely]]
            IPINT_THROW(Wasm::ExceptionType::OutOfBoundsCallIndirect);
        function = &instance->cachedTable0Buffer()[callIndex];
    } else {
        Wasm::FuncRefTable* table = instance->table(tableIndex)->asFuncrefTable();
        if (callIndex >= table->length()) [[unlikely]]
            IPINT_THROW(Wasm::ExceptionType::OutOfBoundsCallIndirect);
        function = &table->function(callIndex);
    }

    if (!function->rtt) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::BadSignature);

    if (!function->rtt->isSubRTT(rtt)) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::BadSignature);

    auto boxedCallee = function->boxedCallee.encodedBits();
    Wasm::FunctionSpaceIndex savedFunctionIndex = callIndex;
    Register* calleeReturn = std::bit_cast<Register*>(functionIndex);
    *calleeReturn = boxedCallee;

    Register& functionInfoSlot = calleeReturn[1];
    if (function->isJS()) {
        Wasm::FuncRefTable* funcTable = instance->table(tableIndex)->asFuncrefTable();
        functionInfoSlot = reinterpret_cast<uintptr_t>(funcTable->get(savedFunctionIndex)->callLinkInfo());
    } else {
        auto* targetInstance = function->targetInstance.get();
        functionInfoSlot = targetInstance;
        if (instance != targetInstance)
            callProfile.observeCrossInstanceCall();
        else
            callProfile.observeCallIndirect(boxedCallee);
    }

    IPINT_HANDLE_STEP_INTO_CALL(instance->vm(), function->boxedCallee, function->targetInstance.get());

    auto callTarget = function->entrypoint;
    WASM_CALL_RETURN(function->targetInstance.get(), callTarget);
}

static ALWAYS_INLINE UGPRPair prepareCallRefImpl(JSWebAssemblyInstance* instance, CallFrame* callFrame, uint32_t callProfileIndex, IPIntStackEntry* sp)
{
    auto* callee = IPINT_CALLEE(callFrame);
    auto& callProfile = instance->ensureBaselineData(callee->functionIndex()).at(callProfileIndex);
    callProfile.incrementCount();

    JSValue targetReference = JSValue::decode(sp->ref);

    if (targetReference.isNull()) [[unlikely]]
        IPINT_THROW(Wasm::ExceptionType::NullReference);

    ASSERT(targetReference.isObject());
    JSObject* referenceAsObject = uncheckedDowncast<JSObject>(targetReference);

    ASSERT(referenceAsObject->inherits<WebAssemblyFunctionBase>());
    auto* wasmFunction = uncheckedDowncast<WebAssemblyFunctionBase>(referenceAsObject);
    auto& function = wasmFunction->importableFunction();
    JSWebAssemblyInstance* calleeInstance = wasmFunction->instance();
    auto boxedCallee = function.boxedCallee.encodedBits();
    sp->ref = boxedCallee;
    Register& functionInfoSlot = std::bit_cast<Register*>(sp)[1];
    if (function.isJS())
        functionInfoSlot = reinterpret_cast<uintptr_t>(wasmFunction->callLinkInfo());
    else {
        auto* targetInstance = function.targetInstance.get();
        functionInfoSlot = targetInstance;
        if (instance != targetInstance)
            callProfile.observeCrossInstanceCall();
        else
            callProfile.observeCallIndirect(boxedCallee);
    }

    IPINT_HANDLE_STEP_INTO_CALL(instance->vm(), function.boxedCallee, calleeInstance);

    auto callTarget = function.entrypoint;
    WASM_CALL_RETURN(calleeInstance, callTarget);
}

WASM_IPINT_EXTERN_CPP_DECL(prepare_call, CallFrame* callFrame, CallMetadata* call, Register* calleeAndWasmInstanceReturn)
{
    SUPPRESS_UNCOUNTED_LOCAL const auto& rtt = *call->signature.rtt;
    ensureCallBytecodeForKind(rtt, PrepareCallKind::Call);
    return prepareCallImpl(instance, callFrame, call->callProfileIndex, call->functionIndex, calleeAndWasmInstanceReturn);
}

WASM_IPINT_EXTERN_CPP_DECL(prepare_call_indirect, CallFrame* callFrame, Wasm::FunctionSpaceIndex* functionIndex, CallIndirectMetadata* call)
{
    SUPPRESS_UNCOUNTED_LOCAL const auto& rtt = *call->signature.rtt;
    ensureCallBytecodeForKind(rtt, PrepareCallKind::Call);
    return prepareCallIndirectImpl(instance, callFrame, rtt, call->callProfileIndex, call->tableIndex, functionIndex);
}

WASM_IPINT_EXTERN_CPP_DECL(prepare_call_ref, CallFrame* callFrame, CallRefMetadata* call, IPIntStackEntry* sp)
{
    SUPPRESS_UNCOUNTED_LOCAL const auto& rtt = *call->signature.rtt;
    ensureCallBytecodeForKind(rtt, PrepareCallKind::Call);
    return prepareCallRefImpl(instance, callFrame, call->callProfileIndex, sp);
}

WASM_IPINT_EXTERN_CPP_DECL(prepare_tail_call, CallFrame* callFrame, TailCallMetadata* call, Register* calleeAndWasmInstanceReturn)
{
    SUPPRESS_UNCOUNTED_LOCAL const auto& rtt = *call->rtt;
    ensureCallBytecodeForKind(rtt, PrepareCallKind::TailCall);
    return prepareCallImpl(instance, callFrame, call->callProfileIndex, call->functionIndex, calleeAndWasmInstanceReturn);
}

WASM_IPINT_EXTERN_CPP_DECL(prepare_tail_call_indirect, CallFrame* callFrame, Wasm::FunctionSpaceIndex* functionIndex, TailCallIndirectMetadata* call)
{
    SUPPRESS_UNCOUNTED_LOCAL const auto& rtt = *call->rtt;
    ensureCallBytecodeForKind(rtt, PrepareCallKind::TailCall);
    return prepareCallIndirectImpl(instance, callFrame, rtt, call->callProfileIndex, call->tableIndex, functionIndex);
}

WASM_IPINT_EXTERN_CPP_DECL(prepare_tail_call_ref, CallFrame* callFrame, TailCallRefMetadata* call, IPIntStackEntry* sp)
{
    SUPPRESS_UNCOUNTED_LOCAL const auto& rtt = *call->rtt;
    ensureCallBytecodeForKind(rtt, PrepareCallKind::TailCall);
    return prepareCallRefImpl(instance, callFrame, call->callProfileIndex, sp);
}

WASM_IPINT_EXTERN_CPP_DECL(set_global_ref, uint32_t globalIndex, JSValue value)
{
    instance->setGlobal(globalIndex, value);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(set_global_64, unsigned index, uint64_t value)
{
    instance->setGlobal(index, value);
    IPINT_END();
}

WASM_IPINT_EXTERN_CPP_DECL(get_global_64, unsigned index)
{
#if CPU(ARM64) || CPU(X86_64)
    WASM_RETURN_TWO(std::bit_cast<void*>(instance->loadI64Global(index)), 0);
#else
    UNUSED_PARAM(instance);
    UNUSED_PARAM(index);
    RELEASE_ASSERT_NOT_REACHED("IPInt only supports ARM64 and X86_64 (for now)");
#endif
}

WASM_IPINT_EXTERN_CPP_DECL(memory_atomic_wait32, IPIntStackEntry* args)
{
#if CPU(ARM64) || CPU(X86_64)
    uint8_t memoryIndex = args[4].i32;
    uint64_t timeout = args[5].i64;
    uint32_t value = args[6].i32;
    uint64_t pointerWithOffset = args[7].i64;
#if ENABLE(WEBASSEMBLY_DEBUGGER)
    if (Options::enableWasmDebugger()) [[unlikely]] {
        auto* callee = std::bit_cast<Wasm::IPIntCallee*>(args[0].i64);
        auto* callFrame = std::bit_cast<CallFrame*>(args[1].i64);
        auto* pc = std::bit_cast<uint8_t*>(args[2].i64);
        auto* mc = std::bit_cast<uint8_t*>(args[3].i64);
        auto* stack = args + 4; // wasm expression stack: [memoryIndex, timeout, value, pointer+offset]
        instance->vm().debugState()->setAtomicsWaitStopData(callee, instance, callFrame, pc, mc, stack);
    }
#endif
    int32_t result = Wasm::memoryAtomicWait32(instance, pointerWithOffset, value, timeout, memoryIndex);
    WASM_RETURN_TWO(std::bit_cast<void*>(static_cast<intptr_t>(result)), nullptr);
#else
    UNUSED_PARAM(instance);
    UNUSED_PARAM(args);
    RELEASE_ASSERT_NOT_REACHED("IPInt only supports ARM64 and X86_64 (for now)");
#endif
}

WASM_IPINT_EXTERN_CPP_DECL(memory_atomic_wait64, IPIntStackEntry* args)
{
#if CPU(ARM64) || CPU(X86_64)
    uint8_t memoryIndex = args[4].i32;
    uint64_t timeout = args[5].i64;
    uint64_t value = args[6].i64;
    uint64_t pointerWithOffset = args[7].i64;
#if ENABLE(WEBASSEMBLY_DEBUGGER)
    if (Options::enableWasmDebugger()) [[unlikely]] {
        auto* callee = std::bit_cast<Wasm::IPIntCallee*>(args[0].i64);
        auto* callFrame = std::bit_cast<CallFrame*>(args[1].i64);
        auto* pc = std::bit_cast<uint8_t*>(args[2].i64);
        auto* mc = std::bit_cast<uint8_t*>(args[3].i64);
        auto* stack = args + 4; // wasm expression stack: [memoryIndex, timeout, value, pointer+offset]
        instance->vm().debugState()->setAtomicsWaitStopData(callee, instance, callFrame, pc, mc, stack);
    }
#endif
    int32_t result = Wasm::memoryAtomicWait64(instance, pointerWithOffset, value, timeout, memoryIndex);
    WASM_RETURN_TWO(std::bit_cast<void*>(static_cast<intptr_t>(result)), nullptr);
#else
    UNUSED_PARAM(instance);
    UNUSED_PARAM(args);
    RELEASE_ASSERT_NOT_REACHED("IPInt only supports ARM64 and X86_64 (for now)");
#endif
}

WASM_IPINT_EXTERN_CPP_DECL(memory_atomic_notify, IPIntStackEntry* args)
{
#if CPU(ARM64) || CPU(X86_64)
    uint64_t offset = args[0].i64;
    uint8_t memoryIndex = args[1].i32;
    int32_t count = args[2].i32;
    uint64_t base = instance->module().moduleInformation().memory(memoryIndex).isMemory64() ? args[3].i64 : static_cast<uint32_t>(args[3].i32);
    int32_t result = Wasm::memoryAtomicNotify(instance, base, offset, count, memoryIndex);
    WASM_RETURN_TWO(std::bit_cast<void*>(static_cast<intptr_t>(result)), nullptr);
#else
    UNUSED_PARAM(instance);
    UNUSED_PARAM(args);
    RELEASE_ASSERT_NOT_REACHED("IPInt only supports ARM64 and X86_64 (for now)");
#endif
}

WASM_IPINT_EXTERN_CPP_DECL(ref_func, unsigned index)
{
    WasmSlowPathWithoutCallFrameTracer tracer(instance->vm());
    IPINT_RETURN(Wasm::refFunc(instance, index));
}

extern "C" void SYSV_ABI wasm_log_crash(CallFrame*, JSWebAssemblyInstance* instance)
{
    dataLogLn("Reached IPInt code that should never have been executed.");
    dataLogLn("Module internal function count: ", instance->module().moduleInformation().internalFunctionCount());
    RELEASE_ASSERT_NOT_REACHED();
}

extern "C" UGPRPair SYSV_ABI slow_path_wasm_throw_exception(CallFrame* callFrame, JSWebAssemblyInstance* instance, Wasm::ExceptionType exceptionType)
{
    if (instance->faultPC())
        instance->calleeGroup()->didFault(callFrame, instance->faultPC());
    // FaultPC is the exact PC causing the fault. When using it as a returnPC, we should point one next instruction instead.
    WasmOperationPrologueCallFrameTracer tracer(instance->vm(), callFrame, std::bit_cast<void*>(std::bit_cast<uintptr_t>(instance->faultPC()) + 1));
    instance->setFaultPC(Wasm::ExceptionType::Termination, nullptr);
    WASM_RETURN_TWO(Wasm::throwWasmToJSException(callFrame, exceptionType, instance), nullptr);
}

extern "C" UGPRPair SYSV_ABI slow_path_wasm_throw_exception_from_prologue(CallFrame* callFrame, JSWebAssemblyInstance* instance, Wasm::ExceptionType exceptionType)
{
    // No return PC: StackVisitor starts walking from a zombie frame's caller.
    WasmOperationPrologueCallFrameTracer tracer(instance->vm(), callFrame, nullptr);
    WASM_RETURN_TWO(Wasm::throwWasmToJSExceptionFromPrologue(callFrame, exceptionType, instance), nullptr);
}

// Similar logic to 'slow_path_wasm_throw_exception', but the exception is already sitting
// in the VM. We don't throw, we only unwind and go to the handler.
extern "C" UCPURegister SYSV_ABI slow_path_wasm_unwind_exception(CallFrame* callFrame, JSWebAssemblyInstance* instance)
{
    VM& vm = instance->vm();
    // FaultPC is the exact PC causing the fault. When using it as a returnPC, we should point one next instruction instead.
    WasmOperationPrologueCallFrameTracer tracer(instance->vm(), callFrame, std::bit_cast<void*>(std::bit_cast<uintptr_t>(instance->faultPC()) + 1));
    instance->setFaultPC(Wasm::ExceptionType::Termination, nullptr);
    genericUnwind(vm, callFrame);
    ASSERT(!!vm.callFrameForCatch);
    ASSERT(!!vm.targetMachinePCForThrow);
    return reinterpret_cast<UCPURegister>(vm.targetMachinePCForThrow);
}

extern "C" UGPRPair SYSV_ABI slow_path_wasm_popcount(const void* pc, uint32_t x)
{
    void* result = std::bit_cast<void*>(static_cast<size_t>(std::popcount(x)));
    WASM_RETURN_TWO(pc, result);
}

extern "C" UGPRPair SYSV_ABI slow_path_wasm_popcountll(const void* pc, uint64_t x)
{
    void* result = std::bit_cast<void*>(static_cast<size_t>(std::popcount(x)));
    WASM_RETURN_TWO(pc, result);
}

WASM_IPINT_EXTERN_CPP_DECL(check_stack_and_vm_traps, void* candidateNewStackPointer, Wasm::IPIntCallee* callee, CallFrame* callFrame)
{
    VM& vm = instance->vm();

#if ENABLE(WEBASSEMBLY_DEBUGGER)
    if (Options::enableWasmDebugger()) [[unlikely]]
        vm.debugState()->setPrologueStopData(instance, callee, callFrame);
#else
    UNUSED_PARAM(callee);
    UNUSED_PARAM(callFrame);
#endif

    if (vm.traps().handleTrapsIfNeeded()) {
        if (vm.hasPendingTerminationException())
            IPINT_THROW(Wasm::ExceptionType::Termination);
        ASSERT(!vm.exceptionForInspection());
    }

    // Redo stack check because we may really have gotten here due to an imminent StackOverflow.
    if (vm.softStackLimit() <= candidateNewStackPointer)
        IPINT_RETURN(encodedJSValue()); // No stack overflow. Carry on.

    IPINT_THROW(Wasm::ExceptionType::StackOverflow);
}

#if ENABLE(WEBASSEMBLY_DEBUGGER)
static UNUSED_FUNCTION void displayWasmDebugState(JSWebAssemblyInstance* instance, Wasm::IPIntCallee* callee, CallFrame* callFrame, IPIntStackEntry* sp)
{
    dataLogLn("=== WASM Debug State ===");

    uint32_t numLocals = callee->numLocals();
    dataLogLn("WASM Locals (", numLocals, " entries):");
    auto functionIndex = callee->functionIndex();
    const auto& moduleInfo = instance->module().moduleInformation();
    const Vector<Wasm::Type>& localTypes = moduleInfo.ensureFunctionDebugInfo(functionIndex).locals;
    FrameAccess frame(callFrame, callee);
    for (uint32_t i = 0; i < numLocals; ++i)
        logWasmLocalValue(i, *frame.localSlot(i), localTypes[i]);

    auto* stackEnd = frame.stackEnd();
    if (sp && std::bit_cast<uintptr_t>(sp) <= std::bit_cast<uintptr_t>(stackEnd)) {
        constexpr size_t STACK_ENTRY_SIZE = 16;
        size_t stackDepth = (reinterpret_cast<uint8_t*>(stackEnd) - reinterpret_cast<uint8_t*>(sp)) / STACK_ENTRY_SIZE;
        dataLogLn("WASM Stack (", stackDepth, " entries - showing all type interpretations):");

        IPIntStackEntry* currentEntry = sp;
        for (size_t i = 0; i < stackDepth; ++i) {
            dataLogLn("  Stack[", i, "]: i32=", currentEntry->i32, ", i64=", currentEntry->i64, ", f32=", currentEntry->f32, ", f64=", currentEntry->f64, ", ref=", currentEntry->ref);
            currentEntry++;
        }
    } else
        dataLogLn("WASM Stack: Invalid stack pointers");
    dataLogLn("=== End WASM Debug State ===");
}
#endif

WASM_IPINT_EXTERN_CPP_DECL(handle_debugger_trap_if_needed, CallFrame* callFrame, Register* sp)
{
    // Unreachable propagates the trap; otherwise resumes with the displaced opcode.
    Wasm::OpType resumeOpcode = Wasm::OpType::Unreachable;
#if ENABLE(WEBASSEMBLY_DEBUGGER)
    if (Options::enableWasmDebugger()) [[unlikely]] {
        Wasm::DebugServer& debugServer = Wasm::DebugServer::singleton();
        if (debugServer.isConnected()) {
            uint8_t* pc = static_cast<uint8_t*>(sp[2].pointer());
            uint8_t* mc = static_cast<uint8_t*>(sp[3].pointer());
            auto* callee = static_cast<Wasm::IPIntCallee*>(sp[1].pointer());
            auto* stack = std::bit_cast<IPIntStackEntry*>(sp + 4);
            auto exceptionType = static_cast<Wasm::ExceptionType>(callFrame->argumentCountIncludingThis());
            if (Options::verboseWasmDebugger() && exceptionType == Wasm::ExceptionType::Unreachable)
                displayWasmDebugState(instance, callee, callFrame, stack);
            resumeOpcode = debugServer.execution().handleDebuggerTrapIfNeeded(callFrame, instance, callee, pc, mc, stack, exceptionType);
        }
    }
#else
    UNUSED_PARAM(instance);
    UNUSED_PARAM(callFrame);
    UNUSED_PARAM(sp);
#endif
    IPINT_RETURN(static_cast<EncodedJSValue>(static_cast<uint32_t>(resumeOpcode)));
}

} // namespace JSC::IPInt

#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
