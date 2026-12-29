/*
 * Copyright (C) 2011-2025 Apple Inc. All rights reserved.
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
#include "LLIntSlowPaths.h"

#include "AOTInterpreterSlowPaths.h"
#include "AOTMembersLeftOut.h"
#include "AOTPropertyCachesAnswers.h"
#include "AOTRemovableFeature.h"
#include "AOTRuntimeHooks.h"
#include "AbortReason.h"
#include "ArrayConstructor.h"
#include "BaselineJITPlan.h"
#include "BytecodeGenerator.h"
#include "BytecodeOperandsForCheckpoint.h"
#include "CallFrame.h"
#include "CheckpointOSRExitSideState.h"
#include "CodeBlockInlines.h"
#include "CommonSlowPathsInlines.h"
#include "Error.h"
#include "ErrorHandlingScope.h"
#include "Exception.h"
#include "ExceptionFuzz.h"
#include "ExceptionHelpers.h"
#include "FrameTracers.h"
#include "FunctionAllowlist.h"
#include "FunctionCodeBlock.h"
#include "GetterSetter.h"
#include "InterpreterInlines.h"
#include "JITExceptions.h"
#include "JITWorklist.h"
#include "JSAsyncFromSyncIterator.h"
#include "JSAsyncFunction.h"
#include "JSAsyncGenerator.h"
#include "JSAsyncGeneratorFunction.h"
#include "JSCInlines.h"
#include "JSCJSValue.h"
#include "JSGeneratorFunction.h"
#include "JSGlobalObjectFunctions.h"
#include "JSLexicalEnvironmentInlines.h"
#include "JSModuleEnvironment.h"
#include "JSMicrotask.h"
#include "JSSentinel.h"
#include "JSString.h"
#include "LLIntCommon.h"
#include "LLIntData.h"
#include "LLIntEntrypoint.h"
#include "LLIntExceptions.h"
#include "LLIntPrototypeLoadAdaptiveStructureWatchpoint.h"
#include "LLIntThunks.h"
#include "MaxFrameExtentForSlowPathCall.h"
#include "ObjectConstructor.h"
#include "ObjectPropertyConditionSet.h"
#include "ProtoCallFrameInlines.h"
#include "RegExpObjectInlines.h"
#include "RepatchInlines.h"
#include "ShadowChicken.h"
#include "SuperSampler.h"
#include "SymbolTableInlines.h"
#include "VMInlines.h"
#include "VMTrapsInlines.h"
#include <wtf/NeverDestroyed.h>
#include <wtf/StringPrintStream.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::LLInt {

#define LLINT_BEGIN_NO_SET_PC() \
    CodeBlock* codeBlock = callFrame->codeBlock(); \
    JSGlobalObject* globalObject = codeBlock->globalObject(); \
    VM& vm = codeBlock->vm(); \
    SlowPathFrameTracer tracer(vm, callFrame); \
    dataLogLnIf(LLINT_TRACING && Options::traceLLIntSlowPath(), "Calling slow path ", WTF_PRETTY_FUNCTION); \
    auto throwScope = DECLARE_THROW_SCOPE(vm)

#ifndef NDEBUG
#define LLINT_SET_PC_FOR_STUBS() do { \
        codeBlock->bytecodeOffset(pc); \
        callFrame->setCurrentVPC(pc); \
    } while (false)
#else
#define LLINT_SET_PC_FOR_STUBS() do { \
        callFrame->setCurrentVPC(pc); \
    } while (false)
#endif

#define LLINT_BEGIN()                           \
    LLINT_BEGIN_NO_SET_PC();                    \
    LLINT_SET_PC_FOR_STUBS()

NODELETE static inline JSValue getNonConstantOperand(CallFrame* callFrame, VirtualRegister operand) { return callFrame->uncheckedR(operand).jsValue(); }
NODELETE static inline JSValue getOperand(CallFrame* callFrame, VirtualRegister operand) { return callFrame->r(operand).jsValue(); }

#define LLINT_RETURN_TWO(first, second) do {       \
        return encodeResult(first, second);        \
    } while (false)

#define LLINT_END_IMPL() LLINT_RETURN_TWO(pc, nullptr)

#define LLINT_THROW_IMPL() LLINT_RETURN_TWO(pc, exceptionSignal())

#define LLINT_THROW(exceptionToThrow) do {                          \
        throwException(globalObject, throwScope, exceptionToThrow); \
        pc = returnToThrow(vm);                                     \
        LLINT_THROW_IMPL();                                         \
    } while (false)

#define LLINT_CHECK_EXCEPTION() do {                    \
        doExceptionFuzzingIfEnabled(globalObject, throwScope, "LLIntSlowPaths", pc);    \
        if (throwScope.exception()) [[unlikely]] {      \
            pc = returnToThrow(vm);                     \
            LLINT_THROW_IMPL();                         \
        }                                               \
    } while (false)

#define LLINT_END() do {                        \
        LLINT_CHECK_EXCEPTION();                \
        LLINT_END_IMPL();                       \
    } while (false)

#define JUMP_OFFSET(targetOffset) \
    ((targetOffset) ? (targetOffset) : codeBlock->outOfLineJumpOffset(pc))

#define JUMP_TO(target) do { \
        pc = reinterpret_cast<const JSInstruction*>(reinterpret_cast<const uint8_t*>(pc) + (target)); \
    } while (false)

#define LLINT_BRANCH(condition) do {                  \
        bool __b_condition = (condition);                         \
        LLINT_CHECK_EXCEPTION();                                  \
        if (__b_condition)                                        \
            JUMP_TO(JUMP_OFFSET(bytecode.m_targetLabel));         \
        else                                                      \
            JUMP_TO(pc->size()); \
        LLINT_END_IMPL();                                         \
    } while (false)

#define LLINT_RETURN(value) do {                \
        JSValue __r_returnValue = (value);      \
        LLINT_CHECK_EXCEPTION();                \
        callFrame->uncheckedR(bytecode.m_dst) = __r_returnValue;          \
        LLINT_END_IMPL();                       \
    } while (false)

#define LLINT_RETURN_PROFILED(value) do {               \
        JSValue __rp_returnValue = (value);                     \
        LLINT_CHECK_EXCEPTION();                                \
        callFrame->uncheckedR(bytecode.m_dst) = __rp_returnValue;                         \
        LLINT_PROFILE_VALUE(__rp_returnValue);          \
        LLINT_END_IMPL();                                       \
    } while (false)

#define LLINT_PROFILE_VALUE(value) do { \
        codeBlock->valueProfileForOffset(bytecode.m_valueProfile).m_buckets[0] = JSValue::encode(value); \
    } while (false)

#define LLINT_CALL_END_IMPL(callFrame, callTarget, callTargetTag) \
    LLINT_RETURN_TWO((retagCodePtr<callTargetTag, JSEntrySlowPathPtrTag>(callTarget)), (callFrame))

#define LLINT_CALL_THROW(globalObject, exceptionToThrow) do {                   \
        JSGlobalObject* __ct_globalObject = (globalObject);                                  \
        throwException(__ct_globalObject, throwScope, exceptionToThrow);        \
        LLINT_CALL_END_IMPL(nullptr, callToThrow(vm).code().taggedPtr(), ExceptionHandlerPtrTag);                 \
    } while (false)

#define LLINT_CALL_CHECK_EXCEPTION(globalObject) do {               \
        JSGlobalObject* __cce_globalObject = (globalObject);                                 \
        doExceptionFuzzingIfEnabled(__cce_globalObject, throwScope, "LLIntSlowPaths/call", nullptr); \
        if (throwScope.exception()) [[unlikely]]                           \
            LLINT_CALL_END_IMPL(nullptr, callToThrow(vm).code().taggedPtr(), ExceptionHandlerPtrTag); \
    } while (false)

#define LLINT_CALL_RETURN(globalObject, calleeFrame, callTarget, callTargetTag) do { \
        JSGlobalObject* __cr_globalObject = (globalObject); \
        CallFrame* __cr_calleeFrame = (calleeFrame); \
        void* __cr_callTarget = (callTarget); \
        LLINT_CALL_CHECK_EXCEPTION(__cr_globalObject);         \
        LLINT_CALL_END_IMPL(__cr_calleeFrame, __cr_callTarget, callTargetTag); \
    } while (false)

#define LLINT_RETURN_CALLEE_FRAME(calleeFrame) do { \
        CallFrame* __rcf_calleeFrame = (calleeFrame); \
        LLINT_RETURN_TWO(pc, __rcf_calleeFrame); \
    } while (false)

#if LLINT_TRACING

template<typename... Types>
void slowPathLog(const Types&... values)
{
    dataLogIf(Options::traceLLIntSlowPath(), values...);
}

template<typename... Types>
void slowPathLn(const Types&... values)
{
    dataLogLnIf(Options::traceLLIntSlowPath(), values...);
}

template<typename... Types>
void slowPathLogF(const char* format, const Types&... values)
{
ALLOW_NONLITERAL_FORMAT_BEGIN
    IGNORE_WARNINGS_BEGIN("format-security")
    if (Options::traceLLIntSlowPath())
        dataLogF(format, values...);
    IGNORE_WARNINGS_END
ALLOW_NONLITERAL_FORMAT_END
}

#else // not LLINT_TRACING

template<typename... Types> NODELETE void slowPathLog(const Types&...) { }
template<typename... Types> void slowPathLogLn(const Types&...) { }
template<typename... Types> NODELETE void slowPathLogF(const char*, const Types&...) { }

#endif // LLINT_TRACING

extern "C" UGPRPair SYSV_ABI llint_trace_operand(CallFrame* callFrame, const JSInstruction* pc, int fromWhere, int operand)
{
    if (!Options::traceLLIntExecution())
        LLINT_END_IMPL();

    LLINT_BEGIN();
    dataLogF(
        "<%p> %p / %p: executing bc#%zu, op#%u: Trace(%d): %d\n",
        &Thread::currentSingleton(),
        callFrame->codeBlock(),
        globalObject,
        static_cast<intptr_t>(callFrame->codeBlock()->bytecodeOffset(pc)),
        pc->opcodeID(),
        fromWhere,
        operand);
    LLINT_END();
}

extern "C" UGPRPair SYSV_ABI llint_trace_value(CallFrame* callFrame, const JSInstruction* pc, int fromWhere, VirtualRegister operand)
{
    if (!Options::traceLLIntExecution())
        LLINT_END_IMPL();

    JSValue value = getOperand(callFrame, operand);
    union {
        struct {
            uint32_t tag;
            uint32_t payload;
        } bits;
        EncodedJSValue asValue;
    } u;
    u.asValue = JSValue::encode(value);
    SAFE_DATALOGF(
        "<%p> %p / %p: executing bc#%zu, op#%u: Trace(%d): %d: %08x:%08x: %s\n",
        &Thread::currentSingleton(),
        callFrame->codeBlock(),
        callFrame,
        static_cast<intptr_t>(callFrame->codeBlock()->bytecodeOffset(pc)),
        std::to_underlying(pc->opcodeID()),
        fromWhere,
        operand.offset(),
        u.bits.tag,
        u.bits.payload,
        toUTF8CString(value));
    LLINT_END_IMPL();
}

LLINT_SLOW_PATH_DECL(trace_prologue)
{
    if (!Options::traceLLIntExecution())
        LLINT_END_IMPL();

    CodeBlock* codeBlock = callFrame->codeBlock();
    dataLogF("<%p> %p / %p: in prologue of ", &Thread::currentSingleton(), codeBlock, callFrame);
    dataLog(codeBlock, "\n");
    LLINT_END_IMPL();
}

static void traceFunctionPrologue(CallFrame* callFrame, const char* comment, CodeSpecializationKind kind)
{
    if (!Options::traceLLIntExecution())
        return;

    JSFunction* callee = uncheckedDowncast<JSFunction>(callFrame->jsCallee());
    FunctionExecutable* executable = callee->jsExecutable();
    CodeBlock* codeBlock = executable->codeBlockFor(kind);
    dataLogF("<%p> %p / %p: in %s of ", &Thread::currentSingleton(), codeBlock, callFrame, comment);
    dataLog(codeBlock);
    dataLogF(" function %p, executable %p; numVars = %u, numParameters = %u, numCalleeLocals = %u, caller = %p.\n",
        callee, executable, codeBlock->numVars(), codeBlock->numParameters(), codeBlock->numCalleeLocals(), callFrame->callerFrame());
}

LLINT_SLOW_PATH_DECL(trace_prologue_function_for_call)
{
    traceFunctionPrologue(callFrame, "call prologue", CodeSpecializationKind::CodeForCall);
    LLINT_END_IMPL();
}

LLINT_SLOW_PATH_DECL(trace_prologue_function_for_construct)
{
    traceFunctionPrologue(callFrame, "construct prologue", CodeSpecializationKind::CodeForConstruct);
    LLINT_END_IMPL();
}

LLINT_SLOW_PATH_DECL(trace_arityCheck_for_call)
{
    traceFunctionPrologue(callFrame, "call arity check", CodeSpecializationKind::CodeForCall);
    LLINT_END_IMPL();
}

LLINT_SLOW_PATH_DECL(trace_arityCheck_for_construct)
{
    traceFunctionPrologue(callFrame, "construct arity check", CodeSpecializationKind::CodeForConstruct);
    LLINT_END_IMPL();
}

LLINT_SLOW_PATH_DECL(trace)
{
    if (!Options::traceLLIntExecution())
        LLINT_END_IMPL();

    CodeBlock* codeBlock = callFrame->codeBlock();
    OpcodeID opcodeID = pc->opcodeID();
    SAFE_DATALOGF("<%p> %p / %p: executing bc#%zu, %s, pc = %p\n",
            &Thread::currentSingleton(),
            codeBlock,
            callFrame,
            static_cast<intptr_t>(codeBlock->bytecodeOffset(pc)),
            pc->name(),
            pc);
    if (opcodeID == op_enter) {
        dataLogF("Frame will eventually return to %p\n", callFrame->returnPCForInspection());
        *std::bit_cast<volatile char*>(callFrame->returnPCForInspection());
    }
    if (opcodeID == op_ret) {
        dataLogF("Will be returning to %p\n", callFrame->returnPCForInspection());
        dataLogF("The new cfr will be %p\n", callFrame->callerFrame());
    }
    LLINT_END_IMPL();
}

enum EntryKind { Prologue, ArityCheck };

#if ENABLE(JIT)
static FunctionAllowlist& ensureGlobalJITAllowlist()
{
    static NeverDestroyed<FunctionAllowlist> baselineAllowlist(Options::jitAllowlist());
    return baselineAllowlist;
}

static inline bool shouldJIT(CodeBlock* codeBlock)
{
    unsigned instructionsSize = codeBlock->instructionsSize();
    if (!WTF::isValidCapacityForVector<MacroAssembler::Label>(instructionsSize)
        || !Options::bytecodeRangeToJITCompile().isInRange(instructionsSize)
        || !ensureGlobalJITAllowlist().contains(codeBlock))
        return false;
#if ENABLE(AOT)
    if (AOT::RuntimeHooks::isInNoHelperThreadsScope()) [[unlikely]]
        return false;
#endif

    return Options::useBaselineJIT();
}

static void enqueueBaselinePlan(CodeBlock* codeBlock)
{
    Ref<BaselineJITPlan> plan = adoptRef(*new BaselineJITPlan(codeBlock));
    JITWorklist::ensureGlobalWorklist().enqueue(WTF::move(plan));
}

enum class CountedAt : bool { CallOrReturn, LoopBackEdge };

// Returns true if we should try to OSR.
static inline bool jitCompileAndSetHeuristics(VM& vm, CodeBlock* codeBlock, CountedAt countedAt)
{
    DeferGCForAWhile deferGC(vm); // My callers don't set top callframe, so we don't want to GC here at all.
    ASSERT(Options::useJIT());

    auto installSharedBaselineCode = [&] {
        RefPtr<BaselineJITCode> baselineRef = codeBlock->sharedBaselineCode();
        if (!baselineRef)
            return false;
        codeBlock->setupWithUnlinkedBaselineCode(baselineRef.releaseNonNull());
        codeBlock->ownerExecutable()->installCode(codeBlock);
        codeBlock->jitNextInvocation();
        return true;
    };

    if (codeBlock->jitType() != JITType::BaselineJIT && installSharedBaselineCode())
        return true;

    if (!codeBlock->checkIfJITThresholdReached()) {
        CODEBLOCK_LOG_EVENT(codeBlock, "delayJITCompile", ("threshold not reached, counter = ", codeBlock->llintExecuteCounter()));
        dataLogLnIf(Options::verboseOSR(), "    JIT threshold should be lifted.");
        return false;
    }

    if (countedAt == CountedAt::CallOrReturn && codeBlock->bytecodeCost() >= Options::minimumBytecodeCostToScaleBaselineThresholdForCalls()) {
        // The counter crossed the threshold at a function entry or return, which for a huge function usually means it runs
        // straight through once per call. Its Baseline code is slow to compile and slow on its first runs, so it only pays off
        // after many more calls than a small function needs. A loop back edge reaching the threshold still compiles right away.
        JITWorklist* worklist = JITWorklist::existingGlobalWorklistOrNull();
        bool isQueued = worklist && worklist->compilationState(vm, JITCompilationKey(codeBlock->unlinkedCodeBlock(), JITCompilationMode::Baseline)) != JITWorklist::NotKnown;
        double threshold = codeBlock->unlinkedCodeBlock()->thresholdForJIT(Options::thresholdForJITAfterWarmUp()) * codeBlock->optimizationThresholdScalingFactor();
        if (!isQueued && codeBlock->llintExecuteCounter().count() < threshold) {
            dataLogLnIf(Options::verboseOSR(), "    Delaying JIT of a large code block that reached the threshold at a call or return.");
            return false;
        }
    }

    // Must precede the worklist query so that a plan becoming ready afterwards can still force the slow path. finalize() overrides it.
    codeBlock->jitSoon();

    JITWorklist::State worklistState = JITWorklist::ensureGlobalWorklist().completeAllReadyPlansForVM(vm, JITCompilationKey(codeBlock->unlinkedCodeBlock(), JITCompilationMode::Baseline));

    if (codeBlock->jitType() == JITType::BaselineJIT) {
        dataLogLnIf(Options::verboseOSR(), "    Code was already compiled.");
        codeBlock->jitNextInvocation();
        return true;
    }

    switch (worklistState) {
    case JITWorklist::NotKnown: {
        callRemovable<RemovableFeature::JIT, RemovedFeatureStub::Abort, &enqueueBaselinePlan>(codeBlock);
        return codeBlock->jitType() == JITType::BaselineJIT;
    }
    case JITWorklist::Compiled:
        // Either our compile failed, or the plan belonged to another CodeBlock sharing this UnlinkedCodeBlock.
        return installSharedBaselineCode();
    case JITWorklist::Compiling:
        return false;
    }
    RELEASE_ASSERT_NOT_REACHED();
    return false;
}

static UGPRPair entryOSR(CodeBlock* codeBlock, const char *name, EntryKind kind)
{
    dataLogLnIf(Options::verboseOSR(),
        *codeBlock, ": Entered ", name, " with executeCounter = ",
        codeBlock->llintExecuteCounter());
    
    if (!shouldJIT(codeBlock)) {
        codeBlock->dontJITAnytimeSoon();
        LLINT_RETURN_TWO(nullptr, nullptr);
    }
    VM& vm = codeBlock->vm();
    if (!jitCompileAndSetHeuristics(vm, codeBlock, CountedAt::CallOrReturn))
        LLINT_RETURN_TWO(nullptr, nullptr);
    
    CODEBLOCK_LOG_EVENT(codeBlock, "OSR entry", ("in prologue"));
    
    if (kind == Prologue)
        LLINT_RETURN_TWO(codeBlock->jitCode()->executableAddress(), nullptr);
    ASSERT(kind == ArityCheck);
    LLINT_RETURN_TWO(codeBlock->jitCode()->addressForCall(ArityCheckMode::MustCheckArity).taggedPtr(), nullptr);
}
#else // ENABLE(JIT)
static UGPRPair entryOSR(CodeBlock* codeBlock, const char*, EntryKind)
{
    codeBlock->dontJITAnytimeSoon();
    LLINT_RETURN_TWO(nullptr, nullptr);
}
#endif // ENABLE(JIT)

LLINT_SLOW_PATH_DECL(entry_osr)
{
    UNUSED_PARAM(pc);
    return entryOSR(callFrame->codeBlock(), "entry_osr", Prologue);
}

LLINT_SLOW_PATH_DECL(entry_osr_function_for_call)
{
    UNUSED_PARAM(pc);
    return entryOSR(uncheckedDowncast<JSFunction>(callFrame->jsCallee())->jsExecutable()->codeBlockForCall(), "entry_osr_function_for_call", Prologue);
}

LLINT_SLOW_PATH_DECL(entry_osr_function_for_construct)
{
    UNUSED_PARAM(pc);
    return entryOSR(uncheckedDowncast<JSFunction>(callFrame->jsCallee())->jsExecutable()->codeBlockForConstruct(), "entry_osr_function_for_construct", Prologue);
}

LLINT_SLOW_PATH_DECL(entry_osr_function_for_call_arityCheck)
{
    UNUSED_PARAM(pc);
    return entryOSR(uncheckedDowncast<JSFunction>(callFrame->jsCallee())->jsExecutable()->codeBlockForCall(), "entry_osr_function_for_call_arityCheck", ArityCheck);
}

LLINT_SLOW_PATH_DECL(entry_osr_function_for_construct_arityCheck)
{
    UNUSED_PARAM(pc);
    return entryOSR(uncheckedDowncast<JSFunction>(callFrame->jsCallee())->jsExecutable()->codeBlockForConstruct(), "entry_osr_function_for_construct_arityCheck", ArityCheck);
}

LLINT_SLOW_PATH_DECL(loop_osr)
{
    LLINT_BEGIN_NO_SET_PC();
    UNUSED_PARAM(throwScope);
    UNUSED_PARAM(globalObject);

#if ENABLE(JIT)
    dataLogLnIf(Options::verboseOSR(),
            *codeBlock, ": Entered loop_osr with executeCounter = ",
            codeBlock->llintExecuteCounter());

    if (Options::returnEarlyFromInfiniteLoopsForFuzzing() && codeBlock->loopHintsAreEligibleForFuzzingEarlyReturn()) [[unlikely]] {
        uintptr_t* ptr = vm.getLoopHintExecutionCounter(pc);
        *ptr += codeBlock->llintExecuteCounter().m_activeThreshold;
        if (*ptr >= Options::earlyReturnFromInfiniteLoopsLimit())
            LLINT_RETURN_TWO(LLInt::fuzzerReturnEarlyFromLoopHintEntrypoint().code().taggedPtr(), callFrame->topOfFrame());
    }

    if (!shouldJIT(codeBlock)) {
        codeBlock->dontJITAnytimeSoon();
        LLINT_RETURN_TWO(nullptr, nullptr);
    }

    if (!jitCompileAndSetHeuristics(vm, codeBlock, CountedAt::LoopBackEdge))
        LLINT_RETURN_TWO(nullptr, nullptr);

    auto loopOSREntryBytecodeIndex = BytecodeIndex(codeBlock->bytecodeOffset(pc));
    CODEBLOCK_LOG_EVENT(codeBlock, "osrEntry", ("at ", loopOSREntryBytecodeIndex));

    RELEASE_ASSERT(codeBlock->jitType() == JITType::BaselineJIT);

    const JITCodeMap& codeMap = codeBlock->jitCodeMap();
    CodeLocationLabel<JSEntryPtrTag> codeLocation = codeMap.find(loopOSREntryBytecodeIndex);
    ASSERT(codeLocation);

    void* jumpTarget = codeLocation.taggedPtr();
    ASSERT(jumpTarget);
    
    LLINT_RETURN_TWO(jumpTarget, callFrame->topOfFrame());
#else // ENABLE(JIT)
    UNUSED_PARAM(pc);
    codeBlock->dontJITAnytimeSoon();
    LLINT_RETURN_TWO(0, 0);
#endif // ENABLE(JIT)
}

LLINT_SLOW_PATH_DECL(replace)
{
    LLINT_BEGIN_NO_SET_PC();
    UNUSED_PARAM(throwScope);
    UNUSED_PARAM(globalObject);

#if ENABLE(JIT)
    dataLogLnIf(Options::verboseOSR(),
        *codeBlock, ": Entered replace with executeCounter = ",
        codeBlock->llintExecuteCounter());
    
    if (shouldJIT(codeBlock))
        jitCompileAndSetHeuristics(vm, codeBlock, CountedAt::CallOrReturn);
    else
        codeBlock->dontJITAnytimeSoon();
    LLINT_END_IMPL();
#else // ENABLE(JIT)
    codeBlock->dontJITAnytimeSoon();
    LLINT_END_IMPL();
#endif // ENABLE(JIT)
}

UGPRPair SYSV_ABI llint_check_stack_and_vm_traps(CallFrame* callFrame, const JSInstruction* pc, void* newTopOfStack)
{
    // It's ok to create the SlowPathFrameTracer here before we
    // convertToZombieFrame() because this function is always called
    // after the frame has been propulated with a proper CodeBlock and callee.
    LLINT_BEGIN();

    if (Options::traceLLIntSlowPath()) [[unlikely]] {
        slowPathLogF("Checking VMTraps and stack height with callFrame = %p.\n", callFrame);
        slowPathLog("CodeBlock = ", codeBlock, "\n");
        if (codeBlock) {
            slowPathLogF("Num callee registers = %u.\n", codeBlock->numCalleeLocals());
            slowPathLogF("Num vars = %u.\n", codeBlock->numVars());
        }
        slowPathLogF("Current OS stack end is at %p.\n", vm.softStackLimit());
#if ENABLE(C_LOOP)
        slowPathLogF("Current C Loop stack end is at %p.\n", vm.cloopStackLimit());
#endif
    }

    if (vm.traps().handleTrapsIfNeeded()) {
        if (vm.hasPendingTerminationException()) {
            throwScope.release();
            callFrame->convertToZombieFrame(vm, codeBlock);
            pc = returnToThrow(vm);
            LLINT_RETURN_TWO(pc, callFrame);
        }
    }
    throwScope.assertNoException();

    // Redo stack check because we may really have gotten here due to an imminent StackOverflow.
    bool imminentOverflowDetected = false;

#if ENABLE(C_LOOP)
    Register* newTopOfStackRegister = reinterpret_cast<Register*>(newTopOfStack);
    if (newTopOfStackRegister < reinterpret_cast<Register*>(callFrame)) {
        if (!vm.ensureJSStackCapacityFor(newTopOfStackRegister))
            imminentOverflowDetected = true;
    } else
        imminentOverflowDetected = true; // Stack underflow == overflow.
#else // not C_LOOP case

    void* softStackLimit = vm.softStackLimit();
#if CPU(ADDRESS32)
    // With 32-bit addresses, there's a chance that we can underflow, and need this check.
    // The new stack pointer should only grow smaller. The only way it can be larger than
    // the callFrame is if subtracting the stack frame size resulted in an underflow.
    if (std::bit_cast<uintptr_t>(newTopOfStack) > std::bit_cast<uintptr_t>(callFrame))
        imminentOverflowDetected = true;
#endif
    if (newTopOfStack < softStackLimit)
        imminentOverflowDetected = true;

#endif // end of not C_LOOP case

    // If the stack check succeeds and we don't need to throw any errors, then
    // we'll return 0 instead. The prologue will check for a non-zero value
    // when determining whether to set the callFrame or not.
    if (!imminentOverflowDetected)
        LLINT_RETURN_TWO(pc, 0);

    // Hence, if we get here, then we know a stack overflow is imminent. So, just
    // throw the StackOverflowError unconditionally.
    callFrame->convertToZombieFrame(vm, codeBlock);
    ErrorHandlingScope errorScope(vm);
    throwStackOverflowError(globalObject, throwScope);
    pc = returnToThrow(vm);
    LLINT_RETURN_TWO(pc, callFrame);
}

extern "C" UGPRPair SYSV_ABI llint_default_call(CallFrame* calleeFrame, CallLinkInfo* callLinkInfo)
{
    JSCell* owner = callLinkInfo->ownerForSlowPath(calleeFrame);
    VM& vm = owner->vm();
    NativeCallFrameTracer tracer(vm, calleeFrame);
    sanitizeStackForVMInCallSlowPath(vm);
    ASSERT_CALL_SLOW_PATH_RUNS_IN_CLEARED_STACK(calleeFrame);
    auto scope = DECLARE_THROW_SCOPE(vm);
    calleeFrame->setCodeBlock(nullptr);
    void* callTarget = linkFor(vm, owner, calleeFrame, callLinkInfo);
    ensureStillAliveHere(owner);
    if (scope.exception()) [[unlikely]]
        return encodeResult(callTarget, std::bit_cast<void*>(&vm));
    return encodeResult(callTarget, nullptr);
}

// The first call of a call site does not touch a CallLinkInfo when the callee is a JS function. Returns null when that is not
// the case, or when the call throws.
static ALWAYS_INLINE void* firstCallToJSFunction(VM& vm, CallFrame* calleeFrame, CodeSpecializationKind kind)
{
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    auto* function = dynamicDowncast<JSFunction>(calleeFrame->guaranteedJSValueCallee());
    if (!function) [[unlikely]]
        return nullptr;
    ExecutableBase* executable = function->executable();
    if (executable->isHostFunction()) [[unlikely]]
        return nullptr;
    auto* functionExecutable = uncheckedDowncast<FunctionExecutable>(executable);
    if (!isCall(kind) && functionExecutable->constructAbility() == ConstructAbility::CannotConstruct) [[unlikely]]
        return nullptr;

    DeferTraps deferTraps(vm); // We can't jettison if we're going to call this CodeBlock.
    CodeBlock** codeBlockSlot = calleeFrame->addressOfCodeBlock();
    functionExecutable->prepareForExecution<FunctionExecutable>(vm, function, function->scopeUnchecked(), kind, *codeBlockSlot);
    RETURN_IF_EXCEPTION(throwScope, nullptr);
    ArityCheckMode arity = calleeFrame->argumentCountIncludingThis() < static_cast<size_t>((*codeBlockSlot)->numParameters()) ? ArityCheckMode::MustCheckArity : ArityCheckMode::ArityCheckNotRequired;
    return functionExecutable->entrypointFor(kind, arity).taggedPtr();
}

// Where the CallLinkInfos shared by the call sites that have not run twice yet send their calls: llint_unlinked_call() without
// the JIT, operationUnlinkedCall() with it, from the LLInt and from Baseline code. The first call of a site does not need a
// CallLinkInfo of its own; the second one gets it and links it, as the default call slow path would have.
//
// All the callee gets is the shared CallLinkInfo, so the site is what the caller left in its frame. That holds under this
// contract, all of which is checked: the caller runs in the LLInt or in Baseline code, which store the call site before every
// call; it still has its frame (a tail call has not: tail call sites get their own CallLinkInfo before they run, see
// prepareCallSiteForTailCall in the LLInt and JIT::compileOpCall); and the site does point at a shared CallLinkInfo.
void* handleUnlinkedCall(VM& vm, CallFrame* calleeFrame)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    CallFrame* callerFrame = calleeFrame->callerFrame();
    CodeBlock* owner = callerFrame->codeBlock();
    RELEASE_ASSERT(JITCode::couldBeInterpreted(owner->jitType()));
    // Both of those tiers store the bytecode offset there (CallSiteIndex::bytecodeIndex()). No checkpoint, like the CodeOrigins
    // CodeBlock::finishCreation() makes.
    BytecodeIndex bytecodeIndex { callerFrame->callSiteAsRawBits() };
    const JSInstruction* instruction = owner->instructionAt(bytecodeIndex);
    LazyCallLinkInfo* site;
    CallLinkInfo::CallType callType;
    switch (instruction->opcodeID()) {
#define CASE(__op) \
    case __op::opcodeID: \
        site = &instruction->as<__op>().metadata(owner).m_callLinkInfo; \
        callType = CallLinkInfo::callTypeFor(__op::opcodeID); \
        break;

    FOR_EACH_OPCODE_WITH_LAZY_CALL_LINK_INFO(CASE)

#undef CASE
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
    LazyCallLinkInfo& lazyCallLinkInfo = *site;
    RELEASE_ASSERT(callType != CallLinkInfo::TailCall);
    RELEASE_ASSERT(!lazyCallLinkInfo.get());
    calleeFrame->setCodeBlock(nullptr);
    void* callTarget;
    if (lazyCallLinkInfo.hasNeverExecuted(vm)) {
        lazyCallLinkInfo.setExecutedOnce(vm);
        callTarget = firstCallToJSFunction(vm, calleeFrame, CallLinkInfo::specializationKindFor(callType));
        if (!callTarget && !scope.exception()) {
            DataOnlyCallLinkInfo callLinkInfo;
            callLinkInfo.initialize(vm, owner, callType, CodeOrigin { bytecodeIndex });
            JSCell* calleeAsFunctionCellIgnored;
            calleeFrame->setCodeBlock(nullptr);
            callTarget = virtualForWithFunction(vm, owner, calleeFrame, &callLinkInfo, calleeAsFunctionCellIgnored);
        }
    } else {
        auto& callLinkInfo = lazyCallLinkInfo.ensure(vm, owner, callType, CodeOrigin { bytecodeIndex });
        // Both tiers have noted the structure of |this| in the ArrayProfile of the CallSiteData the site had until now, which
        // nobody reads (compiler threads only ever look at a site's own: LazyCallLinkInfo::arrayProfile()).
        if (JSValue thisValue = calleeFrame->thisValue(); thisValue.isCell())
            lazyCallLinkInfo.arrayProfile()->observeStructureID(thisValue.asCell()->structureID());
        callTarget = linkFor(vm, owner, calleeFrame, &callLinkInfo);
    }
    ensureStillAliveHere(owner);
    scope.release(); // The caller checks.
    return callTarget;
}

extern "C" UGPRPair SYSV_ABI llint_unlinked_call(CallFrame* calleeFrame, CallLinkInfo*)
{
    VM& vm = calleeFrame->callerFrame()->codeBlock()->vm();
    NativeCallFrameTracer tracer(vm, calleeFrame);
    sanitizeStackForVMInCallSlowPath(vm);
    ASSERT_CALL_SLOW_PATH_RUNS_IN_CLEARED_STACK(calleeFrame);
    auto scope = DECLARE_THROW_SCOPE(vm);
    void* callTarget = handleUnlinkedCall(vm, calleeFrame);
    if (scope.exception()) [[unlikely]]
        return encodeResult(callTarget, std::bit_cast<void*>(&vm));
    return encodeResult(callTarget, nullptr);
}

extern "C" UGPRPair SYSV_ABI llint_virtual_call(CallFrame* calleeFrame, CallLinkInfo* callLinkInfo)
{
    JSCell* owner = callLinkInfo->ownerForSlowPath(calleeFrame);
    VM& vm = owner->vm();
    NativeCallFrameTracer tracer(vm, calleeFrame);
    sanitizeStackForVMInCallSlowPath(vm);
    ASSERT_CALL_SLOW_PATH_RUNS_IN_CLEARED_STACK(calleeFrame);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSCell* calleeAsFunctionCellIgnored;
    calleeFrame->setCodeBlock(nullptr);
    void* callTarget = virtualForWithFunction(vm, owner, calleeFrame, callLinkInfo, calleeAsFunctionCellIgnored);
    ensureStillAliveHere(owner);
    if (scope.exception()) [[unlikely]]
        return encodeResult(callTarget, std::bit_cast<void*>(&vm));
    return encodeResult(callTarget, nullptr);
}

extern "C" UGPRPair SYSV_ABI llint_polymorphic_call(CallFrame* calleeFrame, CallLinkInfo* callLinkInfo)
{
    JSCell* owner = callLinkInfo->ownerForSlowPath(calleeFrame);
    VM& vm = owner->vm();
    NativeCallFrameTracer tracer(vm, calleeFrame);
    sanitizeStackForVMInCallSlowPath(vm);
    ASSERT_CALL_SLOW_PATH_RUNS_IN_CLEARED_STACK(calleeFrame);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSCell* calleeAsFunctionCell;
    calleeFrame->setCodeBlock(nullptr);
    void* callTarget = virtualForWithFunction(vm, owner, calleeFrame, callLinkInfo, calleeAsFunctionCell);
    if (scope.exception()) [[unlikely]]
        return encodeResult(callTarget, std::bit_cast<void*>(&vm));
    // A null cell means virtualForWithFunction did a host call that ran JS and may have freed *callLinkInfo; don't link.
    if (calleeAsFunctionCell) [[likely]]
        linkPolymorphicCall(vm, owner, calleeFrame, *callLinkInfo, CallVariant(calleeAsFunctionCell));
    ensureStillAliveHere(owner);
    if (scope.exception()) [[unlikely]]
        return encodeResult(callTarget, std::bit_cast<void*>(&vm));
    return encodeResult(callTarget, nullptr);
}

LLINT_SLOW_PATH_DECL(slow_path_new_object)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpNewObject>();
    auto& metadata = bytecode.metadata(codeBlock);
    LLINT_RETURN(constructEmptyObject(vm, metadata.m_objectAllocationProfile.structure()));
}

LLINT_SLOW_PATH_DECL(slow_path_new_array)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpNewArray>();
    auto& metadata = bytecode.metadata(codeBlock);
    LLINT_RETURN(constructArrayNegativeIndexed(globalObject, &metadata.m_arrayAllocationProfile, std::bit_cast<JSValue*>(&callFrame->uncheckedR(bytecode.m_argv)), bytecode.m_argc));
}

LLINT_SLOW_PATH_DECL(slow_path_new_array_with_size)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpNewArrayWithSize>();
    auto& metadata = bytecode.metadata(codeBlock);
    LLINT_RETURN(constructArrayWithSizeQuirk(globalObject, &metadata.m_arrayAllocationProfile, getOperand(callFrame, bytecode.m_length)));
}

LLINT_SLOW_PATH_DECL(slow_path_new_reg_exp)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpNewRegExp>();
    RegExp* regExp = uncheckedDowncast<RegExp>(getOperand(callFrame, bytecode.m_regexp));
    static constexpr bool areLegacyFeaturesEnabled = true;
    LLINT_RETURN(RegExpObject::create(vm, globalObject->regExpStructure(), regExp, areLegacyFeaturesEnabled));
}

LLINT_SLOW_PATH_DECL(slow_path_new_reg_exp_shared)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpNewRegExpShared>();
    RegExp* regExp = uncheckedDowncast<RegExp>(getOperand(callFrame, bytecode.m_regexp));
    LLINT_RETURN(RegExpObject::literalAsReceiver(globalObject, codeBlock, regExp, bytecode.m_forTest, bytecode.metadata(codeBlock).m_cachedObject));
}

LLINT_SLOW_PATH_DECL(slow_path_create_lexical_environment)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpCreateLexicalEnvironment>();
    JSScope* currentScope = callFrame->uncheckedR(bytecode.m_scope).Register::scope();
    SymbolTable* symbolTable = uncheckedDowncast<SymbolTable>(getOperand(callFrame, bytecode.m_symbolTable));
    JSValue initialValue = getOperand(callFrame, bytecode.m_initialValue);
    ASSERT(initialValue == jsUndefined() || initialValue == jsTDZValue());
    JSScope* newScope = JSLexicalEnvironment::create(vm, globalObject, currentScope, symbolTable, initialValue);
#if ENABLE(AOT)
    if (Options::runsCompiledImage())
        AOT::Interpreter::checkSymbolTableOffsets(*symbolTable);
#endif
    LLINT_RETURN(newScope);
}

LLINT_SLOW_PATH_DECL(slow_path_save_generator_locals)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpSaveGeneratorLocals>();
    JSCell* frame = getNonConstantOperand(callFrame, bytecode.m_frame).asCell();
    CodeType codeType = codeBlock->codeType();
    validateGeneratorFrameSlots(codeType, frame, bytecode.m_firstSlot, bytecode.m_numberOfSlots);
    bool storedCell = false;
    forEachLiveGeneratorLocal(codeBlock, bytecode, [&](VirtualRegister local, unsigned slot) {
        JSValue value = getNonConstantOperand(callFrame, local);
        storedCell |= value && value.isCell();
        generatorFrameSlot(codeType, frame, slot).setWithoutWriteBarrier(value);
    });
    forEachClearedGeneratorSlot(codeBlock, bytecode, [&](unsigned slot) {
        generatorFrameSlot(codeType, frame, slot).setWithoutWriteBarrier(jsUndefined());
    });
    if (storedCell)
        vm.writeBarrier(frame);
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_restore_generator_locals)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpRestoreGeneratorLocals>();
    JSCell* frame = getNonConstantOperand(callFrame, bytecode.m_frame).asCell();
    CodeType codeType = codeBlock->codeType();
    validateGeneratorFrameSlots(codeType, frame, bytecode.m_firstSlot, codeBlock->bitVector(bytecode.m_liveLocals).bitCount());
    unsigned valueProfile = bytecode.m_valueProfile;
    forEachLiveGeneratorLocal(codeBlock, bytecode, [&](VirtualRegister local, unsigned slot) {
        JSValue value = generatorFrameSlot(codeType, frame, slot).get();
        callFrame->uncheckedR(local) = value;
        codeBlock->valueProfileForOffset(valueProfile++).m_buckets[0] = JSValue::encode(value);
    });
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_create_direct_arguments)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpCreateDirectArguments>();
    LLINT_RETURN(DirectArguments::createByCopying(globalObject, callFrame));
}

LLINT_SLOW_PATH_DECL(slow_path_create_scoped_arguments)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpCreateScopedArguments>();
    JSLexicalEnvironment* scope = uncheckedDowncast<JSLexicalEnvironment>(getOperand(callFrame, bytecode.m_scope));
    ScopedArgumentsTable* table = scope->symbolTable()->arguments();
    LLINT_RETURN(ScopedArguments::createByCopying(globalObject, callFrame, table, scope));
}

LLINT_SLOW_PATH_DECL(slow_path_create_cloned_arguments)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpCreateClonedArguments>();
    auto result = ClonedArguments::createWithMachineFrame(globalObject, callFrame, ArgumentsMode::Cloned);
    EXCEPTION_ASSERT(throwScope.exception() || result);
#if ENABLE(AOT)
    if (vm.hasCompiledCode())
        AOT::Interpreter::didCreateClonedArguments(globalObject);
#endif
    LLINT_RETURN(result);
}

LLINT_SLOW_PATH_DECL(slow_path_get_by_id_direct)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpGetByIdDirect>();
    const Identifier& ident = codeBlock->identifier(bytecode.m_property);
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    PropertySlot slot(baseValue, PropertySlot::PropertySlot::InternalMethodType::GetOwnProperty);

    bool found = baseValue.getOwnPropertySlot(globalObject, ident, slot);
    LLINT_CHECK_EXCEPTION();
    JSValue result = found ? slot.getValue(globalObject, ident) : jsUndefined();
    LLINT_CHECK_EXCEPTION();

    if (Options::useLLIntICs() && slot.isCacheable() && !slot.isUnset()) {
        auto& metadata = bytecode.metadata(codeBlock);
        {
            StructureID oldStructureID = metadata.m_structureID;
            if (oldStructureID) {
                Structure* a = oldStructureID.decode();
                Structure* b = baseValue.asCell()->structure();

                if (Structure::shouldConvertToPolyProto(a, b)) {
                    ASSERT(a->rareData()->sharedPolyProtoWatchpoint().get() == b->rareData()->sharedPolyProtoWatchpoint().get());
                    a->rareData()->sharedPolyProtoWatchpoint()->invalidate(vm, StringFireDetail("Detected poly proto opportunity."));
                }
            }
        }

        JSCell* baseCell = baseValue.asCell();
        Structure* structure = baseCell->structure();
        if (slot.isValue()) {
            // Start out by clearing out the old cache.
            metadata.m_structureID = StructureID();
            metadata.m_offset = 0;

            if (structure->propertyAccessesAreCacheable() && !structure->needImpurePropertyWatchpoint()) {
                {
                    ConcurrentJSLocker locker(codeBlock->m_lock);
                    metadata.m_structureID = structure->id();
                    metadata.m_offset = slot.cachedOffset();
                }
                vm.writeBarrier(codeBlock);
            }
        }
    }

    LLINT_RETURN_PROFILED(result);
}

LLINT_SLOW_PATH_DECL(slow_path_get_by_id_with_this)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpGetByIdWithThis>();
    const Identifier& ident = codeBlock->identifier(bytecode.m_property);
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    JSValue thisVal = getOperand(callFrame, bytecode.m_thisValue);
    PropertySlot slot(thisVal, PropertySlot::PropertySlot::InternalMethodType::Get);
    JSValue result = baseValue.get(globalObject, ident, slot);
    LLINT_RETURN_PROFILED(result);
}

static void setupGetByIdPrototypeCache(JSGlobalObject* globalObject, VM& vm, CodeBlock* codeBlock, BytecodeIndex bytecodeIndex, GetByIdModeMetadata& metadata, JSCell* baseCell, PropertySlot& slot, const Identifier& ident)
{
    Structure* structure = baseCell->structure();

    if (structure->typeInfo().prohibitsPropertyCaching())
        return;
    
    if (structure->needImpurePropertyWatchpoint())
        return;

#if ENABLE(AOT)
    if (structure->typeInfo().type() == CompiledClosureType && AOT::Interpreter::isClassWithLazyMembers(vm, baseCell))
        return;
#endif

    if (structure->isDictionary()) {
        if (!structure->canFlattenForCaching())
            return;
        structure->flattenDictionaryStructure(vm, uncheckedDowncast<JSObject>(baseCell));
    }

    prepareChainForCaching(globalObject, baseCell, ident.impl(), slot);

    ObjectPropertyConditionSet conditions;
    if (slot.isUnset())
        conditions = generateConditionsForPropertyMiss(vm, codeBlock, globalObject, structure, ident.impl());
    else
        conditions = generateConditionsForPrototypePropertyHit(vm, codeBlock, globalObject, structure, slot.slotBase(), ident.impl());

    if (!conditions.isValid())
        return;

    PropertyOffset offset = invalidOffset;
    CodeBlock::StructureWatchpointMap& watchpointMap = codeBlock->llintGetByIdWatchpointMap();
    FixedVector<LLIntPrototypeLoadAdaptiveStructureWatchpoint> watchpoints(conditions.size());
    unsigned index = 0;
    for (ObjectPropertyCondition condition : conditions) {
        auto& watchpoint = watchpoints[index++];
        if (!condition.isWatchable(PropertyCondition::MakeNoChanges))
            return;
        if (condition.condition().kind() == PropertyCondition::Presence)
            offset = condition.condition().offset();
        watchpoint.initialize(codeBlock, condition, bytecodeIndex);
        watchpoint.install(vm);
    }

    ASSERT((offset == invalidOffset) == slot.isUnset());
    auto result = watchpointMap.add(std::make_tuple(structure->id(), bytecodeIndex), WTF::move(watchpoints));
    ASSERT_UNUSED(result, result.isNewEntry);

    {
        ConcurrentJSLocker locker(codeBlock->m_lock);
        if (slot.isUnset())
            metadata.setUnsetMode(structure);
        else {
            ASSERT(slot.isValue());
            metadata.setProtoLoadMode(structure, offset, slot.slotBase());
        }
#if ENABLE(AOT)
        // llint_aot_op_get_by_id compares the Structure before it checks the mode. Every VM of the process executes it.
        if (Options::runsCompiledImage() && codeBlock->instructionAt(bytecodeIndex)->is<OpGetById>())
            metadata.defaultMode.cachedOffset |= AOT::Interpreter::siteCacheHasOtherMode;
#endif
    }
    vm.writeBarrier(codeBlock);
}

#if ENABLE(AOT)
// A site's cache holds one Structure. llint_aot_op_get_by_id counts the misses (objects with other Structures) in GetByIdModeMetadataDefault::padding1, from a negative number up to zero. At zero the next miss replaces the cached Structure.
// Each wait is twice as long as the previous one (GetByIdModeMetadata::padding4 counts the doublings), so a site that two kinds of objects share is refilled about twenty times in total.
// Both fields overlap the pointer of a ProtoLoad cache, so they are meaningful only from one cached Structure to the next. A cache that held no Structure starts with the shortest wait.
static void startWaitForOtherStructure(GetByIdModeMetadata& metadata, bool cacheHadStructure)
{
    constexpr uint32_t shortestWait = 16;
    constexpr uint16_t maxDoublings = 20;
    uint16_t doublings = cacheHadStructure ? std::min(metadata.padding4, maxDoublings) : 0;
    metadata.defaultMode.padding1 = 0u - (shortestWait << doublings);
    metadata.padding4 = doublings + 1;
}

static bool cacheServesOtherStructures(const GetByIdModeMetadata& metadata)
{
    switch (metadata.mode) {
    case GetByIdMode::Default:
        return metadata.defaultMode.structureID && metadata.defaultMode.padding1;
    case GetByIdMode::ProtoLoad:
    case GetByIdMode::ArrayLength:
        return true;
    case GetByIdMode::Unset:
        return !!metadata.unsetMode.structureID;
    }
    return false;
}
#endif

#if ENABLE(AOT)
// setupGetByIdPrototypeCache() tries once, and a watchpoint may empty the cache that it fills. Neither is tried again.
static bool cacheHoldsNothingInherited(const GetByIdModeMetadata& metadata, JSValue base, const PropertySlot& slot)
{
    return metadata.mode == GetByIdMode::Default && !metadata.defaultMode.structureID && !metadata.hitCountForLLIntCaching && slot.isCacheableValue() && slot.slotBase() != base;
}
#endif

template<bool hasCompiledCode>
static ALWAYS_INLINE JSValue performLLIntGetByIDImpl(BytecodeIndex bytecodeIndex, CodeBlock* codeBlock, JSGlobalObject* globalObject, JSValue baseValue, const Identifier& ident, GetByIdModeMetadata& metadata, [[maybe_unused]] bool handlerReadsTable = false, [[maybe_unused]] bool isAbsentFromTable = false)
{
    VM& vm = globalObject->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);
#if ENABLE(AOT)
    // The result of a proxy's handler cannot be cached.
    bool mayBeFiled = baseValue.isObject() ? baseValue.asCell()->type() != ProxyObjectType : baseValue.isString();
    Structure* structureBefore = hasCompiledCode && mayBeFiled ? WTF::opaque(baseValue.asCell()->structure()) : nullptr;
    if (structureBefore && !isAbsentFromTable) {
        if (std::optional<JSValue> result = AOT::Interpreter::tryGetById(globalObject, baseValue.asCell(), ident))
            RELEASE_AND_RETURN(throwScope, *result);
        EXCEPTION_ASSERT(!throwScope.exception());
    }
#endif
    PropertySlot slot(baseValue, PropertySlot::PropertySlot::InternalMethodType::Get);

    vm.didEnterVM = false;
    JSValue result = baseValue.get<true>(globalObject, ident, slot);
    bool didEnterVM = std::exchange(vm.didEnterVM, true);
    RETURN_IF_EXCEPTION(throwScope, { });
    if (didEnterVM && (slot.isValue() || slot.isUnset()))
        return result;
#if ENABLE(AOT)
    const bool keepsOffset = !structureBefore || baseValue.asCell()->structure()->propertyAccessesAreCacheable();
    if (structureBefore) {
        bool isStoredInTable = handlerReadsTable && (cacheServesOtherStructures(metadata) || cacheHoldsNothingInherited(metadata, baseValue, slot)) && !(structureBefore->isDictionary() && structureBefore->hasBeenFlattenedBefore());
        AOT::Interpreter::didGetById(globalObject, baseValue.asCell(), structureBefore, ident, slot, isStoredInTable);
        if (isStoredInTable)
            return result;
    }
#endif

    if (Options::useLLIntICs()
        && baseValue.isCell()
        && slot.isCacheable()
        && !slot.isUnset()) {
        {
            StructureID oldStructureID;
            switch (metadata.mode) {
            case GetByIdMode::Default:
                oldStructureID = metadata.defaultMode.structureID;
                break;
            case GetByIdMode::Unset:
                oldStructureID = metadata.unsetMode.structureID;
                break;
            case GetByIdMode::ProtoLoad:
                oldStructureID = metadata.protoLoadMode.structureID;
                break;
            default:
                oldStructureID = StructureID();
            }
            if (oldStructureID) {
                Structure* a = oldStructureID.decode();
                Structure* b = baseValue.asCell()->structure();

                if (Structure::shouldConvertToPolyProto(a, b)) {
                    ASSERT(a->rareData()->sharedPolyProtoWatchpoint().get() == b->rareData()->sharedPolyProtoWatchpoint().get());
                    a->rareData()->sharedPolyProtoWatchpoint()->invalidate(vm, StringFireDetail("Detected poly proto opportunity."));
                }
            }
        }

        JSCell* baseCell = baseValue.asCell();
        Structure* structure = baseCell->structure();
        if (slot.isValue() && slot.slotBase() == baseValue) {
            ConcurrentJSLocker locker(codeBlock->m_lock);
            // Start out by clearing out the old cache.
#if ENABLE(AOT)
            bool cacheHadStructure = hasCompiledCode && metadata.mode == GetByIdMode::Default && metadata.defaultMode.structureID;
#endif
            metadata.clearToDefaultModeWithoutCache();

            // Prevent the prototype cache from ever happening.
            metadata.hitCountForLLIntCaching = 0;
        
            bool isCacheable = structure->propertyAccessesAreCacheable() && !structure->needImpurePropertyWatchpoint();
#if ENABLE(AOT)
            isCacheable = isCacheable && keepsOffset;
#endif
            if (isCacheable) {
                metadata.defaultMode.structureID = structure->id();
                metadata.defaultMode.cachedOffset = slot.cachedOffset();
#if ENABLE(AOT)
                if constexpr (hasCompiledCode)
                    startWaitForOtherStructure(metadata, cacheHadStructure);
#endif
                vm.writeBarrier(codeBlock);
            }
        } else if (metadata.hitCountForLLIntCaching && slot.isValue()) [[unlikely]] {
            ASSERT(slot.slotBase() != baseValue);

            if (!(--metadata.hitCountForLLIntCaching))
                setupGetByIdPrototypeCache(globalObject, vm, codeBlock, bytecodeIndex, metadata, baseCell, slot, ident);
        }
    } else if (Options::useLLIntICs() && isJSArray(baseValue) && ident == Identifiers::lengthAtom())
        metadata.setArrayLengthMode();

    return result;
}

#if ENABLE(AOT)
static NEVER_INLINE JSValue performLLIntGetByIDWithCompiledCode(BytecodeIndex bytecodeIndex, CodeBlock* codeBlock, JSGlobalObject* globalObject, JSValue baseValue, const Identifier& ident, GetByIdModeMetadata& metadata, bool handlerReadsTable = false, bool isAbsentFromTable = false)
{
    return performLLIntGetByIDImpl<true>(bytecodeIndex, codeBlock, globalObject, baseValue, ident, metadata, handlerReadsTable, isAbsentFromTable);
}
#endif

static JSValue performLLIntGetByID(BytecodeIndex bytecodeIndex, CodeBlock* codeBlock, JSGlobalObject* globalObject, JSValue baseValue, const Identifier& ident, GetByIdModeMetadata& metadata)
{
#if ENABLE(AOT)
    if (globalObject->vm().hasCompiledCode()) [[unlikely]]
        return performLLIntGetByIDWithCompiledCode(bytecodeIndex, codeBlock, globalObject, baseValue, ident, metadata);
#endif
    return performLLIntGetByIDImpl<false>(bytecodeIndex, codeBlock, globalObject, baseValue, ident, metadata);
}

#if ENABLE(AOT)
// llint_aot_op_get_by_id treats an empty slot as a miss. No other reader of this cache does.
static void cacheFieldOfCompiledObject(VM& vm, CodeBlock* codeBlock, JSGlobalObject* globalObject, Structure* structure, const Identifier& ident, GetByIdModeMetadata& metadata)
{
    if (!Options::useLLIntICs() || metadata.mode != GetByIdMode::Default)
        return;
    bool cacheHasStructure = !!metadata.defaultMode.structureID;
    if (cacheHasStructure && (metadata.defaultMode.padding1 || metadata.defaultMode.structureID == structure->id()))
        return;
    std::optional<PropertyOffset> offset = AOT::Interpreter::fieldOffsetForSiteCache(globalObject, structure, ident);
    ConcurrentJSLocker locker(codeBlock->m_lock);
    if (!offset || *offset == invalidOffset) {
        // The cached entry keeps serving the objects that it was created for.
        if (cacheHasStructure)
            startWaitForOtherStructure(metadata, true);
        else if (offset)
            metadata.mode = GetByIdMode::Unset;
        return;
    }
    metadata.hitCountForLLIntCaching = 0;
    metadata.defaultMode.structureID = structure->id();
    metadata.defaultMode.cachedOffset = *offset;
    startWaitForOtherStructure(metadata, cacheHasStructure);
    vm.writeBarrier(codeBlock);
}
#endif

LLINT_SLOW_PATH_DECL(slow_path_get_by_id)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpGetById>();
    auto& metadata = bytecode.metadata(codeBlock);
    const Identifier& ident = codeBlock->identifier(bytecode.m_property);
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
#if ENABLE(AOT)
    if (vm.hasCompiledCode()) [[unlikely]] {
        bool isCompiledObject = baseValue.isCell() && baseValue.asCell()->type() == CompiledObjectType;
        Structure* structure = isCompiledObject ? WTF::opaque(baseValue.asCell()->structure()) : nullptr;
        JSValue result = performLLIntGetByIDWithCompiledCode(codeBlock->bytecodeIndex(pc), codeBlock, globalObject, baseValue, ident, metadata.m_modeMetadata, true);
        if (isCompiledObject) {
            if (!throwScope.exception())
                cacheFieldOfCompiledObject(vm, codeBlock, globalObject, structure, ident, metadata.m_modeMetadata);
        } else if (GetByIdModeMetadata& cache = metadata.m_modeMetadata; cache.mode == GetByIdMode::Default && cache.defaultMode.structureID && !cache.defaultMode.padding1) {
            // The wait ended on an access that the cache cannot hold.
            startWaitForOtherStructure(cache, true);
        }
        LLINT_RETURN_PROFILED(result);
    }
#endif

    JSValue result = performLLIntGetByID(codeBlock->bytecodeIndex(pc), codeBlock, globalObject, baseValue, ident, metadata.m_modeMetadata);
    LLINT_RETURN_PROFILED(result);
}

#if ENABLE(AOT)
extern "C" uintptr_t SYSV_ABI llint_aot_put_to_dictionary(CallFrame* callFrame, JSObject* object, UniquedStringImpl* uid, EncodedJSValue encodedValue)
{
    VM& vm = callFrame->codeBlock()->vm();
    StructureID structureID = object->structureID();
    Structure* structure = structureID.decode();
    ASSERT(object->type() == FinalObjectType && structure->isUncacheableDictionary());
    if (structure->mayBePrototype() || structure->mayHaveImmutableProperties() || structure->didPreventExtensions() || !object->canPerformFastPutInline(vm, uid) || parseIndex(*uid)) [[unlikely]]
        return 0;
    SlowPathFrameTracer tracer(vm, callFrame);
    auto [offset, attributes, isAdded] = structure->addOrReplacePropertyWithoutTransition(vm, uid, 0, [&](const GCSafeConcurrentJSLocker&, PropertyOffset, PropertyOffset newMaxOffset) {
        unsigned oldCapacity = structure->outOfLineCapacity();
        unsigned newCapacity = Structure::outOfLineCapacity(newMaxOffset);
        if (newCapacity == oldCapacity) {
            structure->setMaxOffset(vm, newMaxOffset);
            return;
        }
        Butterfly* butterfly = object->allocateMoreOutOfLineStorage(vm, oldCapacity, newCapacity);
        object->nukeStructureAndSetButterfly(vm, structureID, butterfly);
        structure->setMaxOffset(vm, newMaxOffset);
        WTF::storeStoreFence();
        object->setStructureIDDirectly(structureID);
    });
    if (!isAdded) {
        if (attributes & (PropertyAttribute::ReadOnly | PropertyAttribute::AccessorOrCustomAccessorOrValue)) [[unlikely]]
            return 0;
        structure->didReplaceProperty(offset);
    }
    object->putDirectOffset(vm, offset, JSValue::decode(encodedValue));
    return 1;
}

extern "C" uintptr_t SYSV_ABI llint_aot_delete_from_dictionary(CallFrame* callFrame, JSObject* object, UniquedStringImpl* uid)
{
    VM& vm = callFrame->codeBlock()->vm();
    Structure* structure = object->structure();
    ASSERT(object->type() == FinalObjectType && structure->isUncacheableDictionary());
    if (structure->mayBePrototype() || structure->mayHaveImmutableProperties() || vm.aotState().hasObjectsBeingFilled || vm.deletePropertyMode() != VM::DeletePropertyMode::Default || parseIndex(*uid)) [[unlikely]]
        return 0;
    unsigned attributes;
    PropertyOffset offset = structure->get(vm, uid, attributes);
    if (offset == invalidOffset)
        return 1;
    if (attributes & PropertyAttribute::DontDelete) [[unlikely]]
        return 0;
    SlowPathFrameTracer tracer(vm, callFrame);
    structure->removePropertyWithoutTransition(vm, uid, [](const GCSafeConcurrentJSLocker&, PropertyOffset, PropertyOffset) { });
    object->locationForOffset(offset)->clear();
    return 1;
}

// The base is not a compiled object, and the property table has no entry for its Structure and the name.
LLINT_SLOW_PATH_DECL(slow_path_aot_get_uncached)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpGetById>();
    GetByIdModeMetadata& cache = bytecode.metadata(codeBlock).m_modeMetadata;
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    JSValue result = performLLIntGetByIDWithCompiledCode(codeBlock->bytecodeIndex(pc), codeBlock, globalObject, baseValue, codeBlock->identifier(bytecode.m_property), cache, true, true);
    if (cache.mode == GetByIdMode::Default && cache.defaultMode.structureID && !cache.defaultMode.padding1)
        startWaitForOtherStructure(cache, true);
    LLINT_RETURN(result);
}

LLINT_SLOW_PATH_DECL(slow_path_aot_get_by_symbol)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpGetByVal>();
    JSObject& base = *asObject(getOperand(callFrame, bytecode.m_base));
    SymbolImpl& symbol = uncheckedDowncast<Symbol>(getOperand(callFrame, bytecode.m_property).asCell())->uid();
    LLINT_RETURN(AOT::Interpreter::getBySymbol(globalObject, base, symbol));
}
#endif

LLINT_SLOW_PATH_DECL(slow_path_get_length)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpGetLength>();
    auto& metadata = bytecode.metadata(codeBlock);
    const Identifier& ident = Identifiers::lengthAtom();
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);

    if (baseValue.isCell())
        metadata.m_arrayProfile.observeStructure(baseValue.asCell()->structure());
    JSValue result = performLLIntGetByID(codeBlock->bytecodeIndex(pc), codeBlock, globalObject, baseValue, ident, metadata.m_modeMetadata);
    LLINT_RETURN_PROFILED(result);
}

LLINT_SLOW_PATH_DECL(slow_path_iterator_open_get_next)
{
    LLINT_BEGIN();

    auto bytecode = pc->as<OpIteratorOpen>();
    auto& metadata = bytecode.metadata(codeBlock);
    JSValue iterator = getOperand(callFrame, bytecode.m_iterator);
    Register& nextRegister = callFrame->uncheckedR(bytecode.m_next);

    if (!iterator.isObject())
        LLINT_THROW(createTypeError(globalObject, "Iterator result interface is not an object."_s));

    JSValue result = performLLIntGetByID(codeBlock->bytecodeIndex(pc).withCheckpoint(OpIteratorOpen::getNext), codeBlock, globalObject, iterator, Identifiers::nextAtom(), metadata.m_modeMetadata);
    LLINT_CHECK_EXCEPTION();
    nextRegister = result;
    codeBlock->valueProfileForOffset(bytecode.m_nextValueProfile).m_buckets[0] = JSValue::encode(result);
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_iterator_next_get_done)
{
    LLINT_BEGIN();

    auto bytecode = pc->as<OpIteratorNext>();
    auto& metadata = bytecode.metadata(codeBlock);
    // We use m_value to hold the iterator return value since it's either not live past this bytecode or it's going to be filled later.
    JSValue iteratorReturn = getOperand(callFrame, bytecode.m_value);
    Register& doneRegister = callFrame->uncheckedR(bytecode.m_done);

    if (!iteratorReturn.isObject())
        LLINT_THROW(createTypeError(globalObject, "Iterator result interface is not an object."_s));

    JSValue result = performLLIntGetByID(codeBlock->bytecodeIndex(pc).withCheckpoint(OpIteratorNext::getDone), codeBlock, globalObject, iteratorReturn, Identifiers::doneAtom(), metadata.m_doneModeMetadata);
    LLINT_CHECK_EXCEPTION();
    doneRegister = result;
    codeBlock->valueProfileForOffset(bytecode.m_doneValueProfile).m_buckets[0] = JSValue::encode(result);
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_iterator_next_get_value)
{
    LLINT_BEGIN();

    auto bytecode = pc->as<OpIteratorNext>();
    auto& metadata = bytecode.metadata(codeBlock);
    // We use m_value to hold the iterator return value tmp since it's either not live past this bytecode or it's going to be filled later.
    Register& valueRegister = callFrame->uncheckedR(bytecode.m_value);
    JSValue iteratorReturn = valueRegister.jsValue();

    if (callFrame->uncheckedR(bytecode.m_done).jsValue().toBoolean(globalObject))
        LLINT_END();

    JSValue result = performLLIntGetByID(codeBlock->bytecodeIndex(pc).withCheckpoint(OpIteratorNext::getValue), codeBlock, globalObject, iteratorReturn, Identifiers::valueAtom(), metadata.m_valueModeMetadata);
    LLINT_CHECK_EXCEPTION();
    valueRegister = result;
    codeBlock->valueProfileForOffset(bytecode.m_valueValueProfile).m_buckets[0] = JSValue::encode(result);
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_get_hasInstance_from_instanceof)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpInstanceof>();
    auto& metadata = bytecode.metadata(codeBlock);
    JSValue constructor = getOperand(callFrame, bytecode.m_constructor);
    JSValue result = performLLIntGetByID(codeBlock->bytecodeIndex(pc).withCheckpoint(OpInstanceof::getHasInstance), codeBlock, globalObject, constructor, Identifiers::hasInstanceSymbol(), metadata.m_hasInstanceModeMetadata);
    LLINT_CHECK_EXCEPTION();

    callFrame->uncheckedR(bytecode.m_hasInstanceOrPrototype) = result;
    codeBlock->valueProfileForOffset(bytecode.m_hasInstanceValueProfile).m_buckets[0] = JSValue::encode(result);
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_get_prototype_from_instanceof)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpInstanceof>();
    auto& metadata = bytecode.metadata(codeBlock);
    JSValue constructor = getOperand(callFrame, bytecode.m_constructor);
    JSValue result = performLLIntGetByID(codeBlock->bytecodeIndex(pc).withCheckpoint(OpInstanceof::getPrototype), codeBlock, globalObject, constructor, Identifiers::prototypeAtom(), metadata.m_prototypeModeMetadata);
    LLINT_CHECK_EXCEPTION();

    callFrame->uncheckedR(bytecode.m_hasInstanceOrPrototype) = result;
    codeBlock->valueProfileForOffset(bytecode.m_prototypeValueProfile).m_buckets[0] = JSValue::encode(result);
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_instanceof_from_instanceof)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpInstanceof>();
    JSValue value = getOperand(callFrame, bytecode.m_value);
    JSValue proto = getOperand(callFrame, bytecode.m_hasInstanceOrPrototype);
    LLINT_RETURN(jsBoolean(JSObject::defaultHasInstance(globalObject, value, proto)));
}

LLINT_SLOW_PATH_DECL(slow_path_instanceof)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpInstanceof>();
    auto& metadata = bytecode.metadata(codeBlock);
    JSValue value = getOperand(callFrame, bytecode.m_value);
    JSValue constructor = getOperand(callFrame, bytecode.m_constructor);

    if (!constructor.isObject())
        LLINT_THROW(createTypeError(globalObject, "Right hand side of instanceof is not an object"_s));

    bool result = false;
    JSValue hasInstance = performLLIntGetByID(codeBlock->bytecodeIndex(pc).withCheckpoint(OpInstanceof::getHasInstance), codeBlock, globalObject, constructor, Identifiers::hasInstanceSymbol(), metadata.m_hasInstanceModeMetadata);
    LLINT_CHECK_EXCEPTION();
    if (hasInstance != globalObject->functionProtoHasInstanceSymbolFunction() || !constructor.getObject()->structure()->typeInfo().implementsDefaultHasInstance()) {
        result = constructor.getObject()->hasInstance(globalObject, value, hasInstance);
    } else if (!value.isObject())
        result = false;
    else {
        JSValue prototype = performLLIntGetByID(codeBlock->bytecodeIndex(pc).withCheckpoint(OpInstanceof::getPrototype), codeBlock, globalObject, constructor, Identifiers::prototypeAtom(), metadata.m_prototypeModeMetadata);
        LLINT_CHECK_EXCEPTION();
        bool hasInstanceResult = JSObject::defaultHasInstance(globalObject, value, prototype);
        LLINT_CHECK_EXCEPTION();
        result = hasInstanceResult;
    }

    LLINT_RETURN(jsBoolean(result));
}

LLINT_SLOW_PATH_DECL(slow_path_put_by_id)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpPutById>();
    auto& metadata = bytecode.metadata(codeBlock);
    const Identifier& ident = codeBlock->identifier(bytecode.m_property);
    
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
#if ENABLE(AOT)
    if (baseValue.isCell() && baseValue.asCell()->type() == CompiledObjectType && !bytecode.m_flags.isDirect()) {
        if (AOT::Interpreter::tryPutById(globalObject, baseValue.asCell(), ident, getOperand(callFrame, bytecode.m_value), bytecode.m_flags.ecmaMode().isStrict()))
            LLINT_END();
    }
#endif
    PutPropertySlot slot(baseValue, bytecode.m_flags.ecmaMode().isStrict(), codeBlock->putByIdContext());

    Structure* oldStructure = baseValue.isCell() ? baseValue.asCell()->structure() : nullptr;
    vm.didEnterVM = false;
    if (bytecode.m_flags.isDirect())
        CommonSlowPaths::putDirectWithReify(vm, globalObject, asObject(baseValue), ident, getOperand(callFrame, bytecode.m_value), slot, &oldStructure);
    else
        baseValue.putInline(globalObject, ident, getOperand(callFrame, bytecode.m_value), slot);
    bool didEnterVM = std::exchange(vm.didEnterVM, true);
    LLINT_CHECK_EXCEPTION();
    if (didEnterVM && slot.isCacheablePut())
        slot.disableCaching();
#if ENABLE(AOT)
    if (vm.hasCompiledCode() && baseValue.isObject() && !bytecode.m_flags.isDirect()
        && ((metadata.m_oldStructureID && metadata.m_oldStructureID != oldStructure->id()) || slot.isCacheableSetter() || baseValue.asCell()->structure()->outOfLineCapacity() != oldStructure->outOfLineCapacity())) [[unlikely]]
        AOT::Interpreter::didPutById(globalObject, asObject(baseValue), oldStructure, ident, slot);
#endif

    if (Options::useLLIntICs()
        && baseValue.isCell()
        && slot.isCacheablePut()
        && oldStructure->propertyAccessesAreCacheable()
        && !oldStructure->mayBePrototype()) {
        {
            StructureID oldStructureID = metadata.m_oldStructureID;
            if (oldStructureID) {
                Structure* a = oldStructureID.decode();
                Structure* b = baseValue.asCell()->structure();
                if (slot.type() == PutPropertySlot::NewProperty)
                    b = b->previousID();

                if (Structure::shouldConvertToPolyProto(a, b)) {
                    a->rareData()->sharedPolyProtoWatchpoint()->invalidate(vm, StringFireDetail("Detected poly proto opportunity."));
                    b->rareData()->sharedPolyProtoWatchpoint()->invalidate(vm, StringFireDetail("Detected poly proto opportunity."));
                }
            }
        }

        // Start out by clearing out the old cache.
        metadata.m_oldStructureID = StructureID();
        metadata.m_offset = 0;
        metadata.m_newStructureID = StructureID();
        metadata.m_structureChain.clear();
        
        JSCell* baseCell = baseValue.asCell();
        Structure* newStructure = baseCell->structure();
        
        if (newStructure->propertyAccessesAreCacheable() && baseCell == slot.base()) {
            if (slot.type() == PutPropertySlot::NewProperty) {
                DeferGC deferGC(vm);
                if (!newStructure->isDictionary() && (!vm.mayHaveUncacheableTransitions() || newStructure->isCacheableTransitionFrom(oldStructure)) && newStructure->previousID()->outOfLineCapacity() == newStructure->outOfLineCapacity() && newStructure->previousID() == oldStructure) {
                    ASSERT(oldStructure->transitionWatchpointSetHasBeenInvalidated());

                    bool sawPolyProto = false;
                    auto result = normalizePrototypeChain(globalObject, baseCell, sawPolyProto);
                    if (result != InvalidPrototypeChain && !sawPolyProto) {
                        ASSERT(oldStructure->isObject());
                        StructureChain* chain = nullptr;
                        if (!(bytecode.m_flags.isDirect())) {
                            chain = newStructure->prototypeChain(vm, globalObject, asObject(baseCell));
                            ASSERT(chain);
                        }

                        ConcurrentJSLocker locker(codeBlock->m_lock);
                        metadata.m_oldStructureID = oldStructure->id();
                        metadata.m_offset = slot.cachedOffset();
                        metadata.m_newStructureID = newStructure->id();
                        if (chain)
                            metadata.m_structureChain.set(vm, codeBlock, chain);
#if ENABLE(AOT)
                        if (Options::runsCompiledImage())
                            metadata.m_offset = AOT::Interpreter::storeSiteOffset(slot.cachedOffset(), chain ? AOT::Interpreter::StoreSiteKind::AddsWithChain : AOT::Interpreter::StoreSiteKind::Adds);
#endif
                        vm.writeBarrier(codeBlock);
                    }
                }
            } else {
                // This assert helps catch bugs if we accidentally forget to disable caching
                // when we transition then store to an existing property. This is common among
                // paths that reify lazy properties. If we reify a lazy property and forget
                // to disable caching, we may come down this path. The Replace IC does not
                // know how to model these types of structure transitions (or any structure
                // transition for that matter).
                RELEASE_ASSERT(newStructure == oldStructure);
                // Caching a replace permanently invalidates the property's replacement watchpoint, which DFG/FTL need to
                // fold loads of it. Many properties are stored only once, so wait for a second store, as the baseline IC does.
                if (!metadata.m_sawReplace && !newStructure->propertyReplacementWatchpointSet(slot.cachedOffset())) {
                    {
                        ConcurrentJSLocker locker(codeBlock->m_lock);
                        metadata.m_sawReplace = true;
                    }
                    LLINT_END();
                }
                newStructure->didCachePropertyReplacement(vm, slot.cachedOffset());
                {
                    ConcurrentJSLocker locker(codeBlock->m_lock);
                    metadata.m_oldStructureID = newStructure->id();
                    metadata.m_offset = slot.cachedOffset();
#if ENABLE(AOT)
                    if (Options::runsCompiledImage())
                        metadata.m_offset = AOT::Interpreter::storeSiteOffset(slot.cachedOffset(), AOT::Interpreter::StoreSiteKind::Replaces);
#endif
                }
                vm.writeBarrier(codeBlock);
            }
        }
    }
    
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_del_by_id)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpDelById>();
    JSObject* baseObject = getOperand(callFrame, bytecode.m_base).toObject(globalObject);
    LLINT_CHECK_EXCEPTION();
    bool couldDelete = JSCell::deleteProperty(baseObject, globalObject, codeBlock->identifier(bytecode.m_property));
    LLINT_CHECK_EXCEPTION();
    if (!couldDelete && bytecode.m_ecmaMode.isStrict())
        LLINT_THROW(createTypeError(globalObject, UnableToDeletePropertyError));
    LLINT_RETURN(jsBoolean(couldDelete));
}

static ALWAYS_INLINE JSValue getByVal(VM& vm, JSGlobalObject* globalObject, CodeBlock* codeBlock, JSValue baseValue, JSValue subscript, OpGetByVal bytecode)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

#if ENABLE(AOT)
    if (baseValue.isCell() && baseValue.asCell()->type() == CompiledObjectType) {
        if (std::optional<JSValue> result = AOT::Interpreter::tryGetByVal(globalObject, baseValue.asCell(), subscript))
            RELEASE_AND_RETURN(scope, *result);
    }
#endif
    if (baseValue.isObject() && subscript.isString()) [[likely]] {
        auto existingAtomString = asString(subscript)->toExistingAtomString(globalObject);
        RETURN_IF_EXCEPTION(scope, JSValue());
        if (existingAtomString)
            RELEASE_AND_RETURN(scope, CommonSlowPaths::getByValObject(globalObject, vm, asObject(baseValue), existingAtomString.data));
    }
    
    if (std::optional<uint32_t> index = subscript.tryGetAsUint32Index()) {
        uint32_t i = *index;
        auto& metadata = bytecode.metadata(codeBlock);
        ArrayProfile* arrayProfile = &metadata.m_arrayProfile;

        if (isJSString(baseValue)) {
            if (asString(baseValue)->canGetIndex(i)) {
                scope.release();
                return asString(baseValue)->getIndex(globalObject, i);
            }
            arrayProfile->setOutOfBounds();
        } else if (baseValue.isObject()) {
            JSObject* object = asObject(baseValue);
            if (JSValue result = object->tryGetIndexQuickly(i, arrayProfile))
                return result;

            if (object->indexingType() == ArrayWithContiguous && i < object->butterfly()->publicLength()) {
                // FIXME: expand this to ArrayStorage, Int32, and maybe Double:
                // https://bugs.webkit.org/show_bug.cgi?id=182940
                auto* globalObject = object->realm();
                if (globalObject->isOriginalArrayStructure(object->structure()) && globalObject->arrayPrototypeChainIsSane())
                    return jsUndefined();
            }

            if (!CommonSlowPaths::canAccessArgumentIndexQuickly(*object, i))
                arrayProfile->setOutOfBounds();
        }

        scope.release();
        return baseValue.get(globalObject, i);
    } else if (subscript.isNumber() && baseValue.isCell()) {
        auto& metadata = bytecode.metadata(codeBlock);
        ArrayProfile* arrayProfile = &metadata.m_arrayProfile;
        arrayProfile->setOutOfBounds();
        if (subscript == jsNumber(-1)) {
            if (auto* array = dynamicDowncast<JSArray>(baseValue.asCell()); array && array->definitelyNegativeOneMiss()) [[likely]]
                return jsUndefined();
        }
    }

    baseValue.requireObjectCoercible(globalObject);
    RETURN_IF_EXCEPTION(scope, JSValue());
    auto property = subscript.toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, JSValue());
    scope.release();
    return baseValue.get(globalObject, property);
}

LLINT_SLOW_PATH_DECL(slow_path_get_by_val)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpGetByVal>();
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    JSValue subscript = getOperand(callFrame, bytecode.m_property);
    LLINT_RETURN_PROFILED(getByVal(vm, globalObject, codeBlock, baseValue, subscript, bytecode));
}

LLINT_SLOW_PATH_DECL(slow_path_get_private_name)
{
    LLINT_BEGIN();

    auto bytecode = pc->as<OpGetPrivateName>();
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    JSValue subscript = getOperand(callFrame, bytecode.m_property);
    ASSERT(subscript.isSymbol());

    JSObject* baseObject = baseValue.toObject(globalObject);
    LLINT_CHECK_EXCEPTION();
    auto property = subscript.toPropertyKey(globalObject);
    LLINT_CHECK_EXCEPTION();
    ASSERT(property.isPrivateName());

    PropertySlot slot(baseObject, PropertySlot::InternalMethodType::GetOwnProperty);
    baseObject->getPrivateField(globalObject, property, slot);
    LLINT_CHECK_EXCEPTION();

    if (Options::useLLIntICs() && baseValue.isCell() && slot.isCacheable() && !slot.isUnset()) {
        auto& metadata = bytecode.metadata(codeBlock);
        {
            StructureID oldStructureID = metadata.m_structureID;
            if (oldStructureID) {
                Structure* a = oldStructureID.decode();
                Structure* b = baseValue.asCell()->structure();

                if (Structure::shouldConvertToPolyProto(a, b)) {
                    ASSERT(a->rareData()->sharedPolyProtoWatchpoint().get() == b->rareData()->sharedPolyProtoWatchpoint().get());
                    a->rareData()->sharedPolyProtoWatchpoint()->invalidate(vm, StringFireDetail("Detected poly proto opportunity."));
                }
            }
        }

        JSCell* baseCell = baseValue.asCell();
        Structure* structure = baseCell->structure();
        if (slot.isValue()) {
            // Start out by clearing out the old cache.
            metadata.m_structureID = StructureID();
            metadata.m_offset = 0;

            if (!structure->isUncacheableDictionary()) {
                {
                    ConcurrentJSLocker locker(codeBlock->m_lock);
                    metadata.m_structureID = structure->id();
                    metadata.m_offset = slot.cachedOffset();

                    //  Update the cached private symbol
                    metadata.m_property.set(vm, codeBlock, subscript.asCell());
                }
                vm.writeBarrier(codeBlock);
            }
        }
    }

    LLINT_RETURN_PROFILED(slot.getValue(globalObject, property));
}

LLINT_SLOW_PATH_DECL(slow_path_put_by_val)
{
    LLINT_BEGIN();
    
    auto bytecode = pc->as<OpPutByVal>();
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    JSValue subscript = getOperand(callFrame, bytecode.m_property);
    JSValue value = getOperand(callFrame, bytecode.m_value);
    bool isStrictMode = bytecode.m_ecmaMode.isStrict();
    auto& metadata = bytecode.metadata(codeBlock);
    
    if (std::optional<uint32_t> index = subscript.tryGetAsUint32Index()) {
        uint32_t i = *index;
        if (baseValue.isObject()) {
            JSObject* object = asObject(baseValue);
            if (!object->trySetIndexQuickly(vm, i, value, &metadata.m_arrayProfile))
                object->methodTable()->putByIndex(object, globalObject, i, value, isStrictMode);
            LLINT_END();
        }
        baseValue.putByIndex(globalObject, i, value, isStrictMode);
        LLINT_END();
    }

#if ENABLE(AOT)
    if (baseValue.isCell() && baseValue.asCell()->type() == CompiledObjectType) {
        if (AOT::Interpreter::tryPutByVal(globalObject, baseValue.asCell(), subscript, value, isStrictMode))
            LLINT_END();
    }
#endif
    baseValue.requireObjectCoercible(globalObject);
    LLINT_CHECK_EXCEPTION();

    auto property = subscript.toPropertyKey(globalObject);
    LLINT_CHECK_EXCEPTION();
    PutPropertySlot slot(baseValue, isStrictMode);
    baseValue.put(globalObject, property, value, slot);
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_put_by_val_direct)
{
    LLINT_BEGIN();
    
    auto bytecode = pc->as<OpPutByValDirect>();
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    JSValue subscript = getOperand(callFrame, bytecode.m_property);
    JSValue value = getOperand(callFrame, bytecode.m_value);
    RELEASE_ASSERT(baseValue.isObject());
    JSObject* baseObject = asObject(baseValue);
    bool isStrictMode = bytecode.m_ecmaMode.isStrict();
    if (std::optional<uint32_t> index = subscript.tryGetAsUint32Index()) {
        baseObject->putDirectIndex(globalObject, *index, value, 0, isStrictMode ? PutDirectIndexShouldThrow : PutDirectIndexShouldNotThrow);
        LLINT_END();
    }

    // Don't put to an object if toString threw an exception.
    auto property = subscript.toPropertyKey(globalObject);
    if (throwScope.exception()) [[unlikely]]
        LLINT_END();

    if (std::optional<uint32_t> index = parseIndex(property))
        baseObject->putDirectIndex(globalObject, index.value(), value, 0, isStrictMode ? PutDirectIndexShouldThrow : PutDirectIndexShouldNotThrow);
    else {
        PutPropertySlot slot(baseObject, isStrictMode);
        CommonSlowPaths::putDirectWithReify(vm, globalObject, baseObject, property, value, slot);
    }
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_put_private_name)
{
    LLINT_BEGIN();

    auto bytecode = pc->as<OpPutPrivateName>();
    auto& metadata = bytecode.metadata(codeBlock);
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    JSValue subscript = getOperand(callFrame, bytecode.m_property);
    JSValue value = getOperand(callFrame, bytecode.m_value);

    JSObject* baseObject = baseValue.toObject(globalObject);
    LLINT_CHECK_EXCEPTION();

    auto property = subscript.toPropertyKey(globalObject);
    LLINT_CHECK_EXCEPTION();
    ASSERT(property.isPrivateName());

    // Bun: definePrivateField() can run the isExtensible trap of a Proxy, which can collect while only this function holds the Structure.
    Structure* oldStructure = baseValue.isCell() ? WTF::opaque(baseValue.asCell()->structure()) : nullptr;

    // Private fields can only be accessed within class lexical scope
    // and class methods are always in strict mode
    const bool isStrictMode = true;
    PutPropertySlot slot(baseObject, isStrictMode);
    if (bytecode.m_putKind.isDefine())
        baseObject->definePrivateField(globalObject, property, value, slot);
    else {
        ASSERT(bytecode.m_putKind.isSet());
        baseObject->setPrivateField(globalObject, property, value, slot);
    }
    LLINT_CHECK_EXCEPTION();

    if (Options::useLLIntICs()
        && baseValue.isCell()
        && slot.isCacheablePut()
        && subscript.isCell()
        && oldStructure->propertyAccessesAreCacheable()) {
        {
            StructureID oldStructureID = metadata.m_oldStructureID;
            if (oldStructureID) {
                Structure* a = oldStructureID.decode();
                Structure* b = baseValue.asCell()->structure();
                if (slot.type() == PutPropertySlot::NewProperty)
                    b = b->previousID();

                if (Structure::shouldConvertToPolyProto(a, b)) {
                    a->rareData()->sharedPolyProtoWatchpoint()->invalidate(vm, StringFireDetail("Detected poly proto opportunity."));
                    b->rareData()->sharedPolyProtoWatchpoint()->invalidate(vm, StringFireDetail("Detected poly proto opportunity."));
                }
            }
        }

        // Start out by clearing out the old cache.
        // m_property stays: CodeBlock::propagateTransitions() reads this cache on marking threads, and assumes that
        // m_property is set whenever both structure IDs are.
        metadata.m_oldStructureID = StructureID();
        metadata.m_offset = 0;
        metadata.m_newStructureID = StructureID();
        
        JSCell* baseCell = baseValue.asCell();
        Structure* newStructure = baseCell->structure();
        
        if (newStructure->propertyAccessesAreCacheable() && baseCell == slot.base()) {
            if (slot.type() == PutPropertySlot::NewProperty) {
                DeferGC deferGC(vm);
                if (!newStructure->isDictionary() && (!vm.mayHaveUncacheableTransitions() || newStructure->isCacheableTransitionFrom(oldStructure)) && newStructure->previousID()->outOfLineCapacity() == newStructure->outOfLineCapacity() && oldStructure == newStructure->previousID() && oldStructure->privateElementAdditionsAreCacheable()) {
                    ASSERT(oldStructure->transitionWatchpointSetHasBeenInvalidated());

                    bool sawPolyProto = false;
                    auto result = normalizePrototypeChain(globalObject, baseCell, sawPolyProto);
                    if (result != InvalidPrototypeChain && !sawPolyProto) {
                        ASSERT(oldStructure->isObject());

                        ConcurrentJSLocker locker(codeBlock->m_lock);
                        metadata.m_oldStructureID = oldStructure->id();
                        metadata.m_offset = slot.cachedOffset();
                        metadata.m_newStructureID = newStructure->id();
                        metadata.m_property.set(vm, codeBlock, subscript.asCell());
                        vm.writeBarrier(codeBlock);
                    }
                }
            } else {
                // This assert helps catch bugs if we accidentally forget to disable caching
                // when we transition then store to an existing property. This is common among
                // paths that reify lazy properties. If we reify a lazy property and forget
                // to disable caching, we may come down this path. The Replace IC does not
                // know how to model these types of structure transitions (or any structure
                // transition for that matter).
                RELEASE_ASSERT(newStructure == oldStructure);
                newStructure->didCachePropertyReplacement(vm, slot.cachedOffset());
                {
                    ConcurrentJSLocker locker(codeBlock->m_lock);
                    metadata.m_oldStructureID = newStructure->id();
                    metadata.m_offset = slot.cachedOffset();
                    metadata.m_property.set(vm, codeBlock, subscript.asCell());
                }
                vm.writeBarrier(codeBlock);
            }
        }
    }

    LLINT_END();    
}

LLINT_SLOW_PATH_DECL(slow_path_set_private_brand)
{
    LLINT_BEGIN();

    auto bytecode = pc->as<OpSetPrivateBrand>();
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    JSValue brand = getOperand(callFrame, bytecode.m_brand);
    auto& metadata = bytecode.metadata(codeBlock);
    ASSERT(baseValue.isObject());
    ASSERT(brand.isSymbol());

    JSObject* baseObject = asObject(baseValue);
    // Bun: as in slow_path_put_private_name.
    Structure* oldStructure = WTF::opaque(baseObject->structure());

    baseObject->setPrivateBrand(globalObject, brand);
    LLINT_CHECK_EXCEPTION();

    if (Options::useLLIntICs() && !oldStructure->isDictionary() && (!vm.mayHaveUncacheableTransitions() || baseObject->structure()->isCacheableTransitionFrom(oldStructure))) {
        GCSafeConcurrentJSLocker locker(codeBlock->m_lock, vm);

        // Start out by clearing out the old cache.
        metadata.m_oldStructureID = StructureID();
        metadata.m_newStructureID = StructureID();
        metadata.m_brand.clear();

        if (oldStructure->propertyAccessesAreCacheable() && oldStructure->privateElementAdditionsAreCacheable()) {
            SUPPRESS_UNCOUNTED_ARG Structure* newStructure = Structure::setBrandTransitionFromExistingStructureConcurrently(oldStructure, &asSymbol(brand)->uid());
            if (newStructure && newStructure == baseObject->structure() && !newStructure->isDictionary()) {
                ASSERT(newStructure->previousID() == oldStructure);
                ASSERT(oldStructure->transitionWatchpointSetHasBeenInvalidated());
                metadata.m_oldStructureID = oldStructure->id();
                metadata.m_newStructureID = newStructure->id();
                metadata.m_brand.set(vm, codeBlock, brand.asCell());
            }
        }
        vm.writeBarrier(codeBlock);
    }

    LLINT_END();    
}

LLINT_SLOW_PATH_DECL(slow_path_check_private_brand)
{
    LLINT_BEGIN();

    auto bytecode = pc->as<OpCheckPrivateBrand>();
    auto& metadata = bytecode.metadata(codeBlock);
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    JSValue brand = getOperand(callFrame, bytecode.m_brand);

    JSObject* baseObject = baseValue.toObject(globalObject);
    LLINT_CHECK_EXCEPTION();

    ASSERT(brand.isSymbol());

    baseObject->checkPrivateBrand(globalObject, brand);
    LLINT_CHECK_EXCEPTION();

    // Since a brand can't ever be removed from an object, it's safe to
    // rely on StructureID even if it's an uncacheable dictionary.
    Structure* structure = baseObject->structure();
    if (Options::useLLIntICs() && !structure->isCompiledStructure()) {
        GCSafeConcurrentJSLocker locker(codeBlock->m_lock, vm);

        metadata.m_structureID = structure->id();
        metadata.m_brand.set(vm, codeBlock, brand.asCell());
        vm.writeBarrier(codeBlock);
    }

    LLINT_END();    
}

LLINT_SLOW_PATH_DECL(slow_path_del_by_val)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpDelByVal>();
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    JSObject* baseObject = baseValue.toObject(globalObject);
    LLINT_CHECK_EXCEPTION();

    JSValue subscript = getOperand(callFrame, bytecode.m_property);
    
    bool couldDelete;
    
    uint32_t i;
    if (subscript.getUInt32(i))
        couldDelete = baseObject->methodTable()->deletePropertyByIndex(baseObject, globalObject, i);
    else {
        LLINT_CHECK_EXCEPTION();
        auto property = subscript.toPropertyKey(globalObject);
        LLINT_CHECK_EXCEPTION();
        couldDelete = JSCell::deleteProperty(baseObject, globalObject, property);
    }
    LLINT_CHECK_EXCEPTION();

    if (!couldDelete && bytecode.m_ecmaMode.isStrict())
        LLINT_THROW(createTypeError(globalObject, UnableToDeletePropertyError));
    
    LLINT_RETURN(jsBoolean(couldDelete));
}

LLINT_SLOW_PATH_DECL(slow_path_in_by_id)
{
    LLINT_BEGIN();

    auto bytecode = pc->as<OpInById>();
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    if (!baseValue.isObject())
        LLINT_THROW(createInvalidInParameterError(globalObject, baseValue));

    LLINT_RETURN(jsBoolean(asObject(baseValue)->hasProperty(globalObject, codeBlock->identifier(bytecode.m_property))));
}

LLINT_SLOW_PATH_DECL(slow_path_in_by_val)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpInByVal>();
    auto& metadata = bytecode.metadata(codeBlock);
    LLINT_RETURN(jsBoolean(CommonSlowPaths::opInByVal(globalObject, getOperand(callFrame, bytecode.m_base), getOperand(callFrame, bytecode.m_property), &metadata.m_arrayProfile)));
}

#if ENABLE(AOT)
LLINT_SLOW_PATH_DECL(slow_path_aot_in_by_id)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpInById>();
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    if (baseValue.isObject()) {
        if (std::optional<bool> result = AOT::Interpreter::tryInById(globalObject, asObject(baseValue), codeBlock->identifier(bytecode.m_property)))
            LLINT_RETURN(jsBoolean(*result));
    }
    RELEASE_AND_RETURN(throwScope, llint_slow_path_in_by_id(callFrame, pc));
}

LLINT_SLOW_PATH_DECL(slow_path_aot_in_by_val)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpInByVal>();
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    if (baseValue.isObject()) {
        if (std::optional<bool> result = AOT::Interpreter::tryInByVal(globalObject, asObject(baseValue), getOperand(callFrame, bytecode.m_property)))
            LLINT_RETURN(jsBoolean(*result));
    }
    RELEASE_AND_RETURN(throwScope, llint_slow_path_in_by_val(callFrame, pc));
}

LLINT_SLOW_PATH_DECL(slow_path_aot_instanceof)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpInstanceof>();
    std::optional<bool> result = AOT::Interpreter::tryInstanceOf(globalObject, getOperand(callFrame, bytecode.m_value), getOperand(callFrame, bytecode.m_constructor));
    LLINT_CHECK_EXCEPTION();
    if (result)
        LLINT_RETURN(jsBoolean(*result));
    RELEASE_AND_RETURN(throwScope, llint_slow_path_instanceof(callFrame, pc));
}

LLINT_SLOW_PATH_DECL(slow_path_aot_get_property_enumerator)
{
    LLINT_BEGIN();
    JSValue baseValue = getOperand(callFrame, pc->as<OpGetPropertyEnumerator>().m_base);
    if (vm.aotState().hasObjectsBeingFilled && baseValue.isCell() && baseValue.asCell()->type() == FinalObjectType && baseValue.asCell()->structure()->isDictionary())
        AOT::flattenOnce(vm, asObject(baseValue));
    RELEASE_AND_RETURN(throwScope, slow_path_get_property_enumerator(callFrame, pc));
}

LLINT_SLOW_PATH_DECL(slow_path_aot_get_from_proxy)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpGetById>();
    LLINT_RETURN(getOperand(callFrame, bytecode.m_base).get(globalObject, codeBlock->identifier(bytecode.m_property)));
}

LLINT_SLOW_PATH_DECL(slow_path_aot_enumerator_get_by_val)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpEnumeratorGetByVal>();
    if (std::optional<JSValue> result = AOT::Interpreter::tryGetByVal(globalObject, getOperand(callFrame, bytecode.m_base).asCell(), getOperand(callFrame, bytecode.m_propertyName)))
        LLINT_RETURN_PROFILED(*result);
    RELEASE_AND_RETURN(throwScope, slow_path_enumerator_get_by_val(callFrame, pc));
}

// llint_aot_op_new_object resumes at the instruction that this returns, so this skips the new_object itself.
LLINT_SLOW_PATH_DECL(slow_path_aot_new_object)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpNewObject>();
    ObjectAllocationProfile& profile = bytecode.metadata(codeBlock).m_objectAllocationProfile;
    AOT::Interpreter::planObjectLiteral(globalObject, codeBlock, pc, profile);
    pc += pc->size();
    const AOT::Interpreter::ObjectLiteralPlan* plan = AOT::Interpreter::ObjectLiteralPlan::of(profile);
    if (!plan)
        LLINT_RETURN(constructEmptyObject(vm, profile.structure()));
    uint8_t* cell = plan->allocateCell(vm);
    for (uint16_t offset : plan->valueOffsets()) {
        *reinterpret_cast<EncodedJSValue*>(cell + offset) = JSValue::encode(getOperand(callFrame, pc->as<OpPutById>().m_value));
        pc += pc->size();
    }
    vm.mutatorFence();
    LLINT_RETURN(reinterpret_cast<JSObject*>(cell));
}

LLINT_SLOW_PATH_DECL(slow_path_aot_new_empty_array)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpNewArray>();
    LLINT_RETURN(AOT::Interpreter::createEmptyArray(globalObject, bytecode.metadata(codeBlock).m_arrayAllocationProfile));
}

extern "C" EncodedJSValue SYSV_ABI llint_aot_index_of_character(const Latin1Character* characters, uint64_t lengthAndStart, uint32_t character)
{
    const uint64_t start = lengthAndStart >> 32;
    size_t place = WTF::find(unsafeMakeSpan(characters + start, static_cast<uint32_t>(lengthAndStart) - start), static_cast<Latin1Character>(character));
    return JSValue::encode(jsNumber(place == notFound ? -1 : static_cast<int32_t>(start + place)));
}

// llint_aot_op_get_by_id already found the accessor, so there is no second lookup.
extern "C" UGPRPair SYSV_ABI llint_slow_path_aot_call_custom_getter(CallFrame* callFrame, const JSInstruction* pc, const AOT::CustomAccessorRecord* record, JSCell* base)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpGetById>();
    LLINT_RETURN(AOT::Interpreter::callCustomGetter(*record, base, codeBlock->identifier(bytecode.m_property)));
}
#endif

LLINT_SLOW_PATH_DECL(slow_path_has_private_name)
{
    LLINT_BEGIN();

    auto bytecode = pc->as<OpHasPrivateName>();
    auto baseValue = getOperand(callFrame, bytecode.m_base);
    if (!baseValue.isObject())
        LLINT_THROW(createInvalidInParameterError(globalObject, baseValue));

    auto propertyValue = getOperand(callFrame, bytecode.m_property);
    ASSERT(propertyValue.isSymbol());
    auto property = propertyValue.toPropertyKey(globalObject);
    LLINT_CHECK_EXCEPTION();

    LLINT_RETURN(jsBoolean(asObject(baseValue)->hasPrivateField(globalObject, property)));
}

LLINT_SLOW_PATH_DECL(slow_path_has_private_brand)
{
    LLINT_BEGIN();

    auto bytecode = pc->as<OpHasPrivateBrand>();
    auto baseValue = getOperand(callFrame, bytecode.m_base);
    if (!baseValue.isObject())
        LLINT_THROW(createInvalidInParameterError(globalObject, baseValue));

    LLINT_RETURN(jsBoolean(asObject(baseValue)->hasPrivateBrand(globalObject, getOperand(callFrame, bytecode.m_brand))));
}

LLINT_SLOW_PATH_DECL(slow_path_has_structure_with_flags)
{
    LLINT_BEGIN();

    auto bytecode = pc->as<OpHasStructureWithFlags>();
    ASSERT(getOperand(callFrame, bytecode.m_operand).isObject());
    JSObject* object = asObject(getOperand(callFrame, bytecode.m_operand));
    unsigned flags = bytecode.m_flags;

    LLINT_RETURN(jsBoolean(object->structure()->hasAnyOfBitFieldFlags(flags)));
}

LLINT_SLOW_PATH_DECL(slow_path_put_getter_by_id)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpPutGetterById>();
    ASSERT(getNonConstantOperand(callFrame, bytecode.m_base).isObject());
    JSObject* baseObj = asObject(getNonConstantOperand(callFrame, bytecode.m_base));

    unsigned options = bytecode.m_attributes;

    JSValue getter = getNonConstantOperand(callFrame, bytecode.m_accessor);
    ASSERT(getter.isObject());

    baseObj->putGetter(globalObject, codeBlock->identifier(bytecode.m_property), asObject(getter), options);
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_put_setter_by_id)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpPutSetterById>();
    ASSERT(getNonConstantOperand(callFrame, bytecode.m_base).isObject());
    JSObject* baseObj = asObject(getNonConstantOperand(callFrame, bytecode.m_base));

    unsigned options = bytecode.m_attributes;

    JSValue setter = getNonConstantOperand(callFrame, bytecode.m_accessor);
    ASSERT(setter.isObject());

    baseObj->putSetter(globalObject, codeBlock->identifier(bytecode.m_property), asObject(setter), options);
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_put_getter_setter_by_id)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpPutGetterSetterById>();
    ASSERT(getNonConstantOperand(callFrame, bytecode.m_base).isObject());
    JSObject* baseObject = asObject(getNonConstantOperand(callFrame, bytecode.m_base));

    JSValue getter = getOperand(callFrame, bytecode.m_getter);
    JSValue setter = getOperand(callFrame, bytecode.m_setter);
    ASSERT(getter.isObject() || setter.isObject());
    GetterSetter* accessor = GetterSetter::create(vm, globalObject, getter, setter);

    CommonSlowPaths::putDirectAccessorWithReify(vm, globalObject, baseObject, codeBlock->identifier(bytecode.m_property), accessor, bytecode.m_attributes);
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_put_getter_by_val)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpPutGetterByVal>();
    ASSERT(getNonConstantOperand(callFrame, bytecode.m_base).isObject());
    JSObject* baseObj = asObject(getNonConstantOperand(callFrame, bytecode.m_base));
    JSValue subscript = getOperand(callFrame, bytecode.m_property);

    unsigned options = bytecode.m_attributes;

    JSValue getter = getNonConstantOperand(callFrame, bytecode.m_accessor);
    ASSERT(getter.isObject());

    auto property = subscript.toPropertyKey(globalObject);
    LLINT_CHECK_EXCEPTION();

    baseObj->putGetter(globalObject, property, asObject(getter), options);
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_put_setter_by_val)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpPutSetterByVal>();
    ASSERT(getNonConstantOperand(callFrame, bytecode.m_base).isObject());
    JSObject* baseObj = asObject(getNonConstantOperand(callFrame, bytecode.m_base));
    JSValue subscript = getOperand(callFrame, bytecode.m_property);

    unsigned options = bytecode.m_attributes;

    JSValue setter = getNonConstantOperand(callFrame, bytecode.m_accessor);
    ASSERT(setter.isObject());

    auto property = subscript.toPropertyKey(globalObject);
    LLINT_CHECK_EXCEPTION();

    baseObj->putSetter(globalObject, property, asObject(setter), options);
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_jtrue)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpJtrue>();
    LLINT_BRANCH(getOperand(callFrame, bytecode.m_condition).toBoolean(globalObject));
}

LLINT_SLOW_PATH_DECL(slow_path_jfalse)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpJfalse>();
    LLINT_BRANCH(!getOperand(callFrame, bytecode.m_condition).toBoolean(globalObject));
}

LLINT_SLOW_PATH_DECL(slow_path_less)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpLess>();
    LLINT_RETURN(jsBoolean(jsLess<true>(globalObject, getOperand(callFrame, bytecode.m_lhs), getOperand(callFrame, bytecode.m_rhs))));
}

LLINT_SLOW_PATH_DECL(slow_path_lesseq)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpLesseq>();
    LLINT_RETURN(jsBoolean(jsLessEq<true>(globalObject, getOperand(callFrame, bytecode.m_lhs), getOperand(callFrame, bytecode.m_rhs))));
}

LLINT_SLOW_PATH_DECL(slow_path_greater)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpGreater>();
    LLINT_RETURN(jsBoolean(jsLess<false>(globalObject, getOperand(callFrame, bytecode.m_rhs), getOperand(callFrame, bytecode.m_lhs))));
}

LLINT_SLOW_PATH_DECL(slow_path_greatereq)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpGreatereq>();
    LLINT_RETURN(jsBoolean(jsLessEq<false>(globalObject, getOperand(callFrame, bytecode.m_rhs), getOperand(callFrame, bytecode.m_lhs))));
}

LLINT_SLOW_PATH_DECL(slow_path_jless)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpJless>();
    LLINT_BRANCH(jsLess<true>(globalObject, getOperand(callFrame, bytecode.m_lhs), getOperand(callFrame, bytecode.m_rhs)));
}

LLINT_SLOW_PATH_DECL(slow_path_jnless)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpJnless>();
    LLINT_BRANCH(!jsLess<true>(globalObject, getOperand(callFrame, bytecode.m_lhs), getOperand(callFrame, bytecode.m_rhs)));
}

LLINT_SLOW_PATH_DECL(slow_path_jgreater)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpJgreater>();
    LLINT_BRANCH(jsLess<false>(globalObject, getOperand(callFrame, bytecode.m_rhs), getOperand(callFrame, bytecode.m_lhs)));
}

LLINT_SLOW_PATH_DECL(slow_path_jngreater)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpJngreater>();
    LLINT_BRANCH(!jsLess<false>(globalObject, getOperand(callFrame, bytecode.m_rhs), getOperand(callFrame, bytecode.m_lhs)));
}

LLINT_SLOW_PATH_DECL(slow_path_jlesseq)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpJlesseq>();
    LLINT_BRANCH(jsLessEq<true>(globalObject, getOperand(callFrame, bytecode.m_lhs), getOperand(callFrame, bytecode.m_rhs)));
}

LLINT_SLOW_PATH_DECL(slow_path_jnlesseq)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpJnlesseq>();
    LLINT_BRANCH(!jsLessEq<true>(globalObject, getOperand(callFrame, bytecode.m_lhs), getOperand(callFrame, bytecode.m_rhs)));
}

LLINT_SLOW_PATH_DECL(slow_path_jgreatereq)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpJgreatereq>();
    LLINT_BRANCH(jsLessEq<false>(globalObject, getOperand(callFrame, bytecode.m_rhs), getOperand(callFrame, bytecode.m_lhs)));
}

LLINT_SLOW_PATH_DECL(slow_path_jngreatereq)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpJngreatereq>();
    LLINT_BRANCH(!jsLessEq<false>(globalObject, getOperand(callFrame, bytecode.m_rhs), getOperand(callFrame, bytecode.m_lhs)));
}

LLINT_SLOW_PATH_DECL(slow_path_jeq)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpJeq>();
    LLINT_BRANCH(JSValue::equal(globalObject, getOperand(callFrame, bytecode.m_lhs), getOperand(callFrame, bytecode.m_rhs)));
}

LLINT_SLOW_PATH_DECL(slow_path_jneq)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpJneq>();
    LLINT_BRANCH(!JSValue::equal(globalObject, getOperand(callFrame, bytecode.m_lhs), getOperand(callFrame, bytecode.m_rhs)));
}

LLINT_SLOW_PATH_DECL(slow_path_jstricteq)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpJstricteq>();
    LLINT_BRANCH(JSValue::strictEqual(globalObject, getOperand(callFrame, bytecode.m_lhs), getOperand(callFrame, bytecode.m_rhs)));
}

LLINT_SLOW_PATH_DECL(slow_path_jnstricteq)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpJnstricteq>();
    LLINT_BRANCH(!JSValue::strictEqual(globalObject, getOperand(callFrame, bytecode.m_lhs), getOperand(callFrame, bytecode.m_rhs)));
}

LLINT_SLOW_PATH_DECL(slow_path_switch_imm)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpSwitchImm>();
    JSValue scrutinee = getOperand(callFrame, bytecode.m_scrutinee);
    double value = scrutinee.asNumber();
    int32_t intValue = truncateDoubleToInt32(value);
    auto& unlinkedTable = codeBlock->unlinkedSwitchJumpTable(bytecode.m_tableIndex);
    if (value == intValue) [[likely]] {
        if (!unlinkedTable.isList()) {
            JUMP_TO(unlinkedTable.offsetForValue(intValue));
            LLINT_END();
        }

        for (unsigned i = 0; i < unlinkedTable.m_branchOffsets.size(); i += 2) {
            if (unlinkedTable.m_branchOffsets[i] == intValue) {
                JUMP_TO(unlinkedTable.m_branchOffsets[i + 1]);
                LLINT_END();
            }
        }
    }
    JUMP_TO(unlinkedTable.defaultOffset());
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_switch_char)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpSwitchChar>();
    JSValue scrutinee = getOperand(callFrame, bytecode.m_scrutinee);
    ASSERT(scrutinee.isString());
    JSString* string = asString(scrutinee);
    ASSERT(string->length() == 1);
    auto& unlinkedTable = codeBlock->unlinkedSwitchJumpTable(bytecode.m_tableIndex);
    auto str = string->value(globalObject);
    int32_t intValue = str[0];
    if (!unlinkedTable.isList()) {
        JUMP_TO(unlinkedTable.offsetForValue(intValue));
        LLINT_END();
    }

    for (unsigned i = 0; i < unlinkedTable.m_branchOffsets.size(); i += 2) {
        if (unlinkedTable.m_branchOffsets[i] == intValue) {
            JUMP_TO(unlinkedTable.m_branchOffsets[i + 1]);
            LLINT_END();
        }
    }
    JUMP_TO(unlinkedTable.defaultOffset());
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_switch_string)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpSwitchString>();
    JSValue scrutinee = getOperand(callFrame, bytecode.m_scrutinee);
    auto& unlinkedTable = codeBlock->unlinkedStringSwitchJumpTable(bytecode.m_tableIndex);
    int32_t defaultOffset = unlinkedTable.defaultOffset();
    if (!scrutinee.isString())
        JUMP_TO(defaultOffset);
    else {
        auto* string = asString(scrutinee);

        unsigned length = string->length();
        if (length < unlinkedTable.minLength() || length > unlinkedTable.maxLength())
            JUMP_TO(defaultOffset);
        else {
            auto scrutineeString = string->value(globalObject);
            LLINT_CHECK_EXCEPTION();

            JUMP_TO(unlinkedTable.offsetForValue(scrutineeString->get()));
        }
    }
    LLINT_END();
}

#if ENABLE(AOT)
LLINT_SLOW_PATH_DECL(slow_path_aot_get_by_id_with_this)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpGetByIdWithThis>();
    const Identifier& ident = codeBlock->identifier(bytecode.m_property);
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    JSValue thisValue = getOperand(callFrame, bytecode.m_thisValue);
    Structure* structureBefore = baseValue.isObject() && baseValue.asCell()->type() != ProxyObjectType ? WTF::opaque(baseValue.asCell()->structure()) : nullptr;
    PropertySlot slot(thisValue, PropertySlot::PropertySlot::InternalMethodType::Get);
    JSValue result = baseValue.get(globalObject, ident, slot);
    LLINT_CHECK_EXCEPTION();
    if (structureBefore && !(structureBefore->isDictionary() && structureBefore->hasBeenFlattenedBefore()) && baseValue.asCell()->type() != CompiledObjectType && (slot.isUnset() || slot.isCacheableValue()))
        AOT::Interpreter::didGetById(globalObject, baseValue.asCell(), structureBefore, ident, slot, true);
    LLINT_RETURN(result);
}

static JSString* stringFromInteger(VM& vm, int32_t value)
{
    RELEASE_ASSERT(static_cast<const void*>(vm.numericStrings.smallIntCache()) == &vm.numericStrings);
    return vm.numericStrings.addJSString(vm, value);
}

LLINT_SLOW_PATH_DECL(slow_path_aot_add_number_to_string)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpAdd>();
    JSValue left = getOperand(callFrame, bytecode.m_lhs);
    JSValue right = getOperand(callFrame, bytecode.m_rhs);
    // This also caches the string.
    if (right.isInt32() && left.isString())
        LLINT_RETURN(jsString(globalObject, asString(left), stringFromInteger(vm, right.asInt32())));
    if (left.isInt32() && right.isString())
        LLINT_RETURN(jsString(globalObject, stringFromInteger(vm, left.asInt32()), asString(right)));
    LLINT_RETURN(jsAdd(globalObject, left, right));
}

LLINT_SLOW_PATH_DECL(slow_path_aot_to_string)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpToString>();
    JSValue operand = getOperand(callFrame, bytecode.m_operand);
    if (operand.isInt32())
        LLINT_RETURN(stringFromInteger(vm, operand.asInt32()));
    LLINT_RETURN(operand.toString(globalObject));
}

LLINT_SLOW_PATH_DECL(slow_path_aot_enumerator_put_by_val)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpEnumeratorPutByVal>();
    JSValue baseValue = getOperand(callFrame, bytecode.m_base);
    JSValue value = getOperand(callFrame, bytecode.m_value);
    auto mode = static_cast<JSPropertyNameEnumerator::Flag>(callFrame->uncheckedR(bytecode.m_mode).jsValue().asUInt32());
    JSString* name = asString(callFrame->uncheckedR(bytecode.m_propertyName).jsValue());
    if (mode == JSPropertyNameEnumerator::IndexedMode || !baseValue.isCell() || baseValue.asCell()->type() != FinalObjectType) {
        auto& metadata = bytecode.metadata(codeBlock);
        auto* enumerator = uncheckedDowncast<JSPropertyNameEnumerator>(callFrame->uncheckedR(bytecode.m_enumerator).jsValue());
        unsigned index = callFrame->uncheckedR(bytecode.m_index).jsValue().asInt32();
        CommonSlowPaths::opEnumeratorPutByVal(globalObject, baseValue, name, value, bytecode.m_ecmaMode, index, mode, enumerator, &metadata.m_arrayProfile, &metadata.m_enumeratorMetadata);
        LLINT_END();
    }
    auto ident = name->toIdentifier(globalObject);
    LLINT_CHECK_EXCEPTION();
    JSObject* base = asObject(baseValue);
    Structure* structureBefore = WTF::opaque(base->structure());
    PutPropertySlot slot(base, bytecode.m_ecmaMode.isStrict());
    base->methodTable()->put(base, globalObject, ident, value, slot);
    LLINT_CHECK_EXCEPTION();
    if (!parseIndex(ident))
        AOT::Interpreter::didPutById(globalObject, base, structureBefore, ident, slot);
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_aot_switch_string)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpSwitchString>();
    auto& unlinkedTable = codeBlock->unlinkedStringSwitchJumpTable(bytecode.m_tableIndex);
    int32_t offset = unlinkedTable.defaultOffset();
    if (JSValue scrutinee = getOperand(callFrame, bytecode.m_scrutinee); scrutinee.isString()) {
        auto* string = asString(scrutinee);
        unsigned length = string->length();
        if (length >= unlinkedTable.minLength() && length <= unlinkedTable.maxLength()) {
            auto scrutineeString = string->value(globalObject);
            LLINT_CHECK_EXCEPTION();
            offset = unlinkedTable.offsetForValue(scrutineeString->get());
        }
        if (StringImpl* impl = string->tryGetValueImpl(); impl && impl->isAtom())
            AOT::Interpreter::rememberSwitchTarget(globalObject, pc, *impl, offset);
    }
    JUMP_TO(offset);
    LLINT_END();
}
#endif

LLINT_SLOW_PATH_DECL(slow_path_new_func)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpNewFunc>();
    JSScope* scope = callFrame->uncheckedR(bytecode.m_scope).Register::scope();
    slowPathLogF("Creating function!\n");
    FunctionExecutable* executable = codeBlock->functionDecl(bytecode.m_functionDecl);
    JSFunction* function = JSFunction::create(vm, globalObject, executable, scope);
#if ENABLE(AOT)
    if (vm.hasCompiledCode())
        AOT::Interpreter::didCreateFunction(globalObject, executable, function);
#endif
    LLINT_RETURN(function);
}

LLINT_SLOW_PATH_DECL(slow_path_new_generator_func)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpNewGeneratorFunc>();
    JSScope* scope = callFrame->uncheckedR(bytecode.m_scope).Register::scope();
    slowPathLogF("Creating function!\n");
    LLINT_RETURN(JSGeneratorFunction::create(vm, globalObject, codeBlock->functionDecl(bytecode.m_functionDecl), scope));
}

LLINT_SLOW_PATH_DECL(slow_path_new_async_func)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpNewAsyncFunc>();
    JSScope* scope = callFrame->uncheckedR(bytecode.m_scope).Register::scope();
    slowPathLogF("Creating async function!\n");
    LLINT_RETURN(JSAsyncFunction::create(vm, globalObject, codeBlock->functionDecl(bytecode.m_functionDecl), scope));
}

LLINT_SLOW_PATH_DECL(slow_path_new_async_generator_func)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpNewAsyncGeneratorFunc>();
    JSScope* scope = callFrame->uncheckedR(bytecode.m_scope).Register::scope();
    slowPathLogF("Creating async generator function!\n");
    LLINT_RETURN(JSAsyncGeneratorFunction::create(vm, globalObject, codeBlock->functionDecl(bytecode.m_functionDecl), scope));
}
    
LLINT_SLOW_PATH_DECL(slow_path_new_func_exp)
{
    LLINT_BEGIN();
    
    auto bytecode = pc->as<OpNewFuncExp>();
    JSScope* scope = callFrame->uncheckedR(bytecode.m_scope).Register::scope();
    FunctionExecutable* executable = codeBlock->functionExpr(bytecode.m_functionDecl);
#if ENABLE(AOT)
    // With compiled code no other tier runs, and the assembly makes the next function of an executable that has made one
    // (AOT::Interpreter::didCreateFunction()). A body that its wrapper keeps would be asked for here at every call, and
    // would give the wrapper of an async function rare data, with which compiled code calls a function the long way
    // (callEngineFunction() in AOTStubsCalls.cpp). So the body of a generator or async function is made as before
    // WebKit/WebKit@22542a3def.
    if (vm.hasCompiledCode()) {
        JSFunction* function = JSFunction::create(vm, globalObject, executable, scope);
        AOT::Interpreter::didCreateFunction(globalObject, executable, function);
        LLINT_RETURN(function);
    }
#endif
    if (isGeneratorOrAsyncFunctionBodyParseMode(executable->parseMode()))
        LLINT_RETURN(JSFunction::createGeneratorBody(vm, globalObject, executable, scope, callFrame->jsCallee()));

    LLINT_RETURN(JSFunction::create(vm, globalObject, executable, scope));
}

LLINT_SLOW_PATH_DECL(slow_path_new_generator_func_exp)
{
    LLINT_BEGIN();

    auto bytecode = pc->as<OpNewGeneratorFuncExp>();
    JSScope* scope = callFrame->uncheckedR(bytecode.m_scope).Register::scope();
    FunctionExecutable* executable = codeBlock->functionExpr(bytecode.m_functionDecl);

    LLINT_RETURN(JSGeneratorFunction::create(vm, globalObject, executable, scope));
}

LLINT_SLOW_PATH_DECL(slow_path_new_async_func_exp)
{
    LLINT_BEGIN();
    
    auto bytecode = pc->as<OpNewAsyncFuncExp>();
    JSScope* scope = callFrame->uncheckedR(bytecode.m_scope).Register::scope();
    FunctionExecutable* executable = codeBlock->functionExpr(bytecode.m_functionDecl);
    
    LLINT_RETURN(JSAsyncFunction::create(vm, globalObject, executable, scope));
}
    
LLINT_SLOW_PATH_DECL(slow_path_new_async_generator_func_exp)
{
    LLINT_BEGIN();
        
    auto bytecode = pc->as<OpNewAsyncGeneratorFuncExp>();
    JSScope* scope = callFrame->uncheckedR(bytecode.m_scope).Register::scope();
    FunctionExecutable* executable = codeBlock->functionExpr(bytecode.m_functionDecl);
        
    LLINT_RETURN(JSAsyncGeneratorFunction::create(vm, globalObject, executable, scope));
}

LLINT_SLOW_PATH_DECL(slow_path_set_function_name)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpSetFunctionName>();
    JSFunction* func = uncheckedDowncast<JSFunction>(getNonConstantOperand(callFrame, bytecode.m_function));
    JSValue name = getOperand(callFrame, bytecode.m_name);
    func->setFunctionName(globalObject, name);
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_async_iterator_open_get_next)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpAsyncIteratorOpen>();
    auto& metadata = bytecode.metadata(codeBlock);
    JSValue iterator = getOperand(callFrame, bytecode.m_iterator);
    Register& nextRegister = callFrame->uncheckedR(bytecode.m_next);

    if (!iterator.isObject())
        LLINT_THROW(createTypeError(globalObject, "Iterator result interface is not an object."_s));

    JSValue result = performLLIntGetByID(codeBlock->bytecodeIndex(pc).withCheckpoint(OpAsyncIteratorOpen::getNext), codeBlock, globalObject, iterator, Identifiers::nextAtom(), metadata.m_modeMetadata);
    LLINT_CHECK_EXCEPTION();
    nextRegister = result;
    codeBlock->valueProfileForOffset(bytecode.m_nextValueProfile).m_buckets[0] = JSValue::encode(result);
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_async_iterator_next_with_driver)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpAsyncIteratorNext>();
    auto& metadata = bytecode.metadata(codeBlock);
    metadata.m_iterationMetadata.seenModes = metadata.m_iterationMetadata.seenModes | IterationMode::FastAsyncGenerator;
    JSObject* iterator = asObject(getNonConstantOperand(callFrame, bytecode.m_iterator).asCell());
    auto* driver = asObject(getNonConstantOperand(callFrame, bytecode.m_driver).asCell());
    JSValue resumeValue = bytecode.m_hasValue ? getOperand(callFrame, resumeValueOperandFor(bytecode)) : JSValue();
    JSValue result = asyncIteratorNextWithDriver(globalObject, iterator, driver, resumeValue, &vm.syncResumeCallCache());
    LLINT_RETURN(result);
}

static UGPRPair handleHostCall(CallFrame* calleeFrame, JSValue callee, CodeSpecializationKind kind)
{
    slowPathLog("Performing host call.\n");
    
    CallFrame* callFrame = calleeFrame->callerFrame();
    CodeBlock* callerCodeBlock = callFrame->codeBlock();
    JSGlobalObject* globalObject = callerCodeBlock->globalObject();
    VM& vm = callerCodeBlock->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    calleeFrame->setCodeBlock(nullptr);
    calleeFrame->clearReturnPC();

    if (kind == CodeSpecializationKind::CodeForCall) {
        auto callData = JSC::getCallDataInline(callee);
        ASSERT(callData.type != CallData::Type::JS);

        if (callData.type == CallData::Type::Native) {
            SlowPathFrameTracer tracer(vm, calleeFrame);
            calleeFrame->setCallee(asObject(callee));
            vm.encodedHostCallReturnValue = callData.native.function(asObject(callee)->realm(), calleeFrame);
            AssertNoGC assertNoGC;
            auto* callerSP = calleeFrame + CallerFrameAndPC::sizeInRegisters;
            LLINT_CALL_RETURN(globalObject, callerSP, LLInt::getHostCallReturnValueEntrypoint().code().taggedPtr(), JSEntryPtrTag);
        }
#if ENABLE(AOT)
        if (callData.type == CallData::Type::Compiled) {
            auto* callerSP = calleeFrame + CallerFrameAndPC::sizeInRegisters;
            LLINT_CALL_RETURN(globalObject, callerSP, const_cast<void*>(callData.compiled.entrypoint), JSEntryPtrTag);
        }
#endif
        
        slowPathLog("Call callee is not a function: ", callee, "\n");

        ASSERT(callData.type == CallData::Type::None);
#if ENABLE(AOT)
        JSObject* error = createNotAFunctionError(globalObject, callee);
        if (globalObject->vm().hasCompiledCode()) [[unlikely]]
            AOT::explainOmittedMemberError(globalObject, error, calleeFrame->thisValue());
        LLINT_CALL_THROW(globalObject, error);
#else
        LLINT_CALL_THROW(globalObject, createNotAFunctionError(globalObject, callee));
#endif
    }

    ASSERT(kind == CodeSpecializationKind::CodeForConstruct);

    auto constructData = JSC::getConstructDataInline(callee);
    ASSERT(constructData.type != CallData::Type::JS);

    if (constructData.type == CallData::Type::Native) {
        SlowPathFrameTracer tracer(vm, calleeFrame);
        calleeFrame->setCallee(asObject(callee));
        vm.encodedHostCallReturnValue = constructData.native.function(asObject(callee)->realm(), calleeFrame);
        AssertNoGC assertNoGC;
        auto* callerSP = calleeFrame + CallerFrameAndPC::sizeInRegisters;
        LLINT_CALL_RETURN(globalObject, callerSP, LLInt::getHostCallReturnValueEntrypoint().code().taggedPtr(), JSEntryPtrTag);
    }
#if ENABLE(AOT)
    if (constructData.type == CallData::Type::Compiled) {
        auto* callerSP = calleeFrame + CallerFrameAndPC::sizeInRegisters;
        LLINT_CALL_RETURN(globalObject, callerSP, const_cast<void*>(constructData.compiled.entrypoint), JSEntryPtrTag);
    }
#endif
    
    slowPathLog("Constructor callee is not a function: ", callee, "\n");

    ASSERT(constructData.type == CallData::Type::None);
    LLINT_CALL_THROW(globalObject, createNotAConstructorError(globalObject, callee));
}

static inline UGPRPair setUpCall(CallFrame* calleeFrame, CodeSpecializationKind kind, JSValue calleeAsValue)
{
    CallFrame* callFrame = calleeFrame->callerFrame();
    CodeBlock* callerCodeBlock = callFrame->codeBlock();
    JSGlobalObject* globalObject = callerCodeBlock->globalObject();
    VM& vm = callerCodeBlock->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    slowPathLogF("Performing call with recorded PC = %p\n", callFrame->currentVPC());
    
    JSCell* calleeAsFunctionCell = getJSFunction(calleeAsValue);
    if (!calleeAsFunctionCell) {
        if (calleeAsValue.inherits<InternalFunction>()) {
            CodePtr<JSEntryPtrTag> codePtr = vm.getCTIInternalFunctionTrampolineFor(kind);
            ASSERT(!!codePtr);
            assertIsTaggedWith<JSEntryPtrTag>(codePtr.taggedPtr());
            auto* callerSP = calleeFrame + CallerFrameAndPC::sizeInRegisters;
            LLINT_CALL_RETURN(globalObject, callerSP, codePtr.taggedPtr(), JSEntryPtrTag);
        }
        RELEASE_AND_RETURN(throwScope, handleHostCall(calleeFrame, calleeAsValue, kind));
    }
    JSFunction* callee = uncheckedDowncast<JSFunction>(calleeAsFunctionCell);
    JSScope* scope = callee->scopeUnchecked();
    ExecutableBase* executable = callee->executable();

    DeferTraps deferTraps(vm); // We can't jettison this code if we're about to run it.

    CodePtr<JSEntryPtrTag> codePtr;
    // FIXME: Support wasm IC.
    // https://bugs.webkit.org/show_bug.cgi?id=220339
    if (executable->isHostFunction())
        codePtr = executable->entrypointFor(kind, ArityCheckMode::MustCheckArity);
    else {
        FunctionExecutable* functionExecutable = static_cast<FunctionExecutable*>(executable);
        if (!isCall(kind) && functionExecutable->constructAbility() == ConstructAbility::CannotConstruct)
            LLINT_CALL_THROW(globalObject, createNotAConstructorError(globalObject, callee));

        CodeBlock** codeBlockSlot = calleeFrame->addressOfCodeBlock();
        functionExecutable->prepareForExecution<FunctionExecutable>(vm, callee, scope, kind, *codeBlockSlot);
        LLINT_CALL_CHECK_EXCEPTION(globalObject);

        CodeBlock* codeBlock = *codeBlockSlot;
        ASSERT(codeBlock);

        ArityCheckMode arity;
        if (calleeFrame->argumentCountIncludingThis() < static_cast<size_t>(codeBlock->numParameters()))
            arity = ArityCheckMode::MustCheckArity;
        else
            arity = ArityCheckMode::ArityCheckNotRequired;
        codePtr = functionExecutable->entrypointFor(kind, arity);
    }

    ASSERT(!!codePtr);
    assertIsTaggedWith<JSEntryPtrTag>(codePtr.taggedPtr());
    auto* callerSP = calleeFrame + CallerFrameAndPC::sizeInRegisters;
    LLINT_CALL_RETURN(globalObject, callerSP, codePtr.taggedPtr(), JSEntryPtrTag);
}

LLINT_SLOW_PATH_DECL(slow_path_ensure_call_link_info)
{
    LLINT_BEGIN_NO_SET_PC();
    UNUSED_VARIABLE(globalObject);
    UNUSED_VARIABLE(throwScope);
    LLINT_RETURN_TWO(pc, &codeBlock->ensureCallLinkInfoAt(pc));
}

LLINT_SLOW_PATH_DECL(slow_path_size_frame_for_varargs)
{
    LLINT_BEGIN();
    // This needs to:
    // - Set up a call frame while respecting the variable arguments.
    
    unsigned numUsedStackSlots;
    JSValue arguments;
    int firstVarArg;
    switch (pc->opcodeID()) {
    case op_call_varargs: {
        auto bytecode = pc->as<OpCallVarargs>();
        numUsedStackSlots = -bytecode.m_firstFree.offset();
        arguments = getOperand(callFrame, bytecode.m_arguments);
        firstVarArg = bytecode.m_firstVarArg;
        break;
    }
    case op_tail_call_varargs: {
        auto bytecode = pc->as<OpTailCallVarargs>();
        numUsedStackSlots = -bytecode.m_firstFree.offset();
        arguments = getOperand(callFrame, bytecode.m_arguments);
        firstVarArg = bytecode.m_firstVarArg;
        break;
    }
    case op_construct_varargs: {
        auto bytecode = pc->as<OpConstructVarargs>();
        numUsedStackSlots = -bytecode.m_firstFree.offset();
        arguments = getOperand(callFrame, bytecode.m_arguments);
        firstVarArg = bytecode.m_firstVarArg;
        break;
    }
    case op_super_construct_varargs: {
        auto bytecode = pc->as<OpSuperConstructVarargs>();
        numUsedStackSlots = -bytecode.m_firstFree.offset();
        arguments = getOperand(callFrame, bytecode.m_arguments);
        firstVarArg = bytecode.m_firstVarArg;
        break;
    }
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
    unsigned length = sizeFrameForVarargs(globalObject, callFrame, vm, arguments, numUsedStackSlots, firstVarArg);
    LLINT_CALL_CHECK_EXCEPTION(globalObject);
    
    CallFrame* calleeFrame = calleeFrameForVarargs(callFrame, numUsedStackSlots, length + 1);
    vm.varargsLength = length;
    vm.newCallFrameReturnValue = calleeFrame;

    LLINT_RETURN_CALLEE_FRAME(calleeFrame);
}

LLINT_SLOW_PATH_DECL(slow_path_size_frame_for_varargs_with_spread)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpCallVarargsWithSpread>();
    unsigned numUsedStackSlots = -bytecode.m_firstFree.offset();
    const BitVector& bitVector = codeBlock->unlinkedCodeBlock()->bitVector(bytecode.m_bitVector);
    JSValue* values = std::bit_cast<JSValue*>(&callFrame->r(bytecode.m_argv));
    unsigned length = sizeFrameForVarargsWithSpread(globalObject, callFrame, vm, values, bytecode.m_argc, bitVector, numUsedStackSlots);
    LLINT_CALL_CHECK_EXCEPTION(globalObject);

    CallFrame* calleeFrame = calleeFrameForVarargs(callFrame, numUsedStackSlots, length + 1);
    vm.varargsLength = length;
    vm.newCallFrameReturnValue = calleeFrame;

    LLINT_RETURN_CALLEE_FRAME(calleeFrame);
}

enum class SetArgumentsWith {
    Object,
    CurrentArguments,
    Spread
};

template<typename Op, SetArgumentsWith set>
static inline UGPRPair varargsSetup(CallFrame* callFrame, const JSInstruction* pc, CodeSpecializationKind)
{
    LLINT_BEGIN_NO_SET_PC();

    // This needs to:
    // - Figure out what to call and compile it if necessary.
    // - Return a tuple of machine code address to call and the new call frame.

    auto bytecode = pc->as<Op>();
    auto& metadata = bytecode.metadata(codeBlock);
    JSValue calleeAsValue = getOperand(callFrame, bytecode.m_callee);

    CallFrame* calleeFrame = vm.newCallFrameReturnValue;
    unsigned argumentCountIncludingThis = vm.varargsLength + 1;
    if constexpr (set == SetArgumentsWith::Object) {
        setupVarargsFrameAndSetThis(globalObject, callFrame, calleeFrame, getOperand(callFrame, bytecode.m_thisValue), getOperand(callFrame, bytecode.m_arguments), bytecode.m_firstVarArg, vm.varargsLength);
        LLINT_CALL_CHECK_EXCEPTION(globalObject);
    } else if constexpr (set == SetArgumentsWith::Spread) {
        const BitVector& bitVector = codeBlock->unlinkedCodeBlock()->bitVector(bytecode.m_bitVector);
        JSValue* values = std::bit_cast<JSValue*>(&callFrame->r(bytecode.m_argv));
        setupVarargsFrameWithSpreadAndSetThis(globalObject, callFrame, calleeFrame, getOperand(callFrame, bytecode.m_thisValue), values, bytecode.m_argc, bitVector, vm.varargsLength);
    } else
        setupForwardArgumentsFrameAndSetThis(globalObject, callFrame, calleeFrame, getOperand(callFrame, bytecode.m_thisValue), vm.varargsLength);

    calleeFrame->setCallerFrame(callFrame);
    calleeFrame->uncheckedR(VirtualRegister(CallFrameSlot::callee)) = calleeAsValue;
    callFrame->setCurrentVPC(pc);

    metadata.m_callLinkInfo.updateMaxArgumentCountIncludingThisForVarargs(argumentCountIncludingThis);

    auto* callerSP = calleeFrame + CallerFrameAndPC::sizeInRegisters;
    LLINT_RETURN_TWO(pc, callerSP);
}

LLINT_SLOW_PATH_DECL(slow_path_call_varargs)
{
    return varargsSetup<OpCallVarargs, SetArgumentsWith::Object>(callFrame, pc, CodeSpecializationKind::CodeForCall);
}

LLINT_SLOW_PATH_DECL(slow_path_tail_call_varargs)
{
    return varargsSetup<OpTailCallVarargs, SetArgumentsWith::Object>(callFrame, pc, CodeSpecializationKind::CodeForCall);
}

LLINT_SLOW_PATH_DECL(slow_path_construct_varargs)
{
    return varargsSetup<OpConstructVarargs, SetArgumentsWith::Object>(callFrame, pc, CodeSpecializationKind::CodeForConstruct);
}

LLINT_SLOW_PATH_DECL(slow_path_super_construct_varargs)
{
    return varargsSetup<OpSuperConstructVarargs, SetArgumentsWith::Object>(callFrame, pc, CodeSpecializationKind::CodeForConstruct);
}

LLINT_SLOW_PATH_DECL(slow_path_call_varargs_with_spread)
{
    return varargsSetup<OpCallVarargsWithSpread, SetArgumentsWith::Spread>(callFrame, pc, CodeSpecializationKind::CodeForCall);
}

static inline UGPRPair commonCallDirectEval(CallFrame* callFrame, const JSInstruction* pc, MacroAssemblerCodeRef<JSEntryPtrTag> returnPoint)
{
    LLINT_BEGIN_NO_SET_PC();
    auto bytecode = pc->as<OpCallDirectEval>();
    JSValue calleeAsValue = getNonConstantOperand(callFrame, bytecode.m_callee);
    
    CallFrame* calleeFrame = callFrame - bytecode.m_argv;
    
    calleeFrame->setArgumentCountIncludingThis(bytecode.m_argc);
    calleeFrame->setCallerFrame(callFrame);
    calleeFrame->uncheckedR(VirtualRegister(CallFrameSlot::callee)) = calleeAsValue;
    calleeFrame->setReturnPC(returnPoint.code().taggedPtr());
    calleeFrame->setCodeBlock(nullptr);
    callFrame->setCurrentVPC(pc);
    
    JSScope* callerScopeChain = uncheckedDowncast<JSScope>(getOperand(callFrame, bytecode.m_scope));
    JSValue thisValue = getOperand(callFrame, bytecode.m_thisValue);
    JSValue result = eval(calleeFrame, thisValue, callerScopeChain, codeBlock, BytecodeIndex(codeBlock->bytecodeOffset(pc)), bytecode.m_lexicallyScopedFeatures);
    LLINT_CALL_CHECK_EXCEPTION(globalObject);
    if (!result)
        RELEASE_AND_RETURN(throwScope, setUpCall(calleeFrame, CodeSpecializationKind::CodeForCall, calleeAsValue));

    vm.encodedHostCallReturnValue = JSValue::encode(result);
    AssertNoGC assertNoGC;
    auto* callerSP = calleeFrame + CallerFrameAndPC::sizeInRegisters;
    LLINT_CALL_RETURN(globalObject, callerSP, LLInt::getHostCallReturnValueEntrypoint().code().taggedPtr(), JSEntryPtrTag);
}
    
LLINT_SLOW_PATH_DECL(slow_path_call_direct_eval)
{
    return commonCallDirectEval(callFrame, pc, LLInt::genericReturnPointEntrypoint(OpcodeSize::Narrow));
}

LLINT_SLOW_PATH_DECL(slow_path_call_direct_eval_wide16)
{
    return commonCallDirectEval(callFrame, pc, LLInt::genericReturnPointEntrypoint(OpcodeSize::Wide16));
}

LLINT_SLOW_PATH_DECL(slow_path_call_direct_eval_wide32)
{
    return commonCallDirectEval(callFrame, pc, LLInt::genericReturnPointEntrypoint(OpcodeSize::Wide32));
}

LLINT_SLOW_PATH_DECL(slow_path_strcat)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpStrcat>();
    LLINT_RETURN(jsStringFromRegisterArray(globalObject, &callFrame->uncheckedR(bytecode.m_src), bytecode.m_count));
}

LLINT_SLOW_PATH_DECL(slow_path_to_primitive)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpToPrimitive>();
    LLINT_RETURN(getOperand(callFrame, bytecode.m_src).toPrimitive(globalObject));
}

LLINT_SLOW_PATH_DECL(slow_path_throw)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpThrow>();
    LLINT_THROW(getOperand(callFrame, bytecode.m_value));
}

LLINT_SLOW_PATH_DECL(slow_path_handle_traps)
{
    LLINT_BEGIN_NO_SET_PC();
    ASSERT(vm.traps().needHandling(VMTraps::AsyncEvents));
    vm.traps().handleTraps(VMTraps::AsyncEvents);
    UNUSED_PARAM(pc);
    LLINT_RETURN_TWO(throwScope.exception(), globalObject);
}

LLINT_SLOW_PATH_DECL(slow_path_debug)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpDebug>();
    auto data = getOperand(callFrame, bytecode.m_data);
    vm.interpreter.debug(callFrame, bytecode.m_debugHookType, data);
    
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_handle_exception)
{
    VM& vm = callFrame->deprecatedVM();
    SlowPathFrameTracer tracer(vm, callFrame);
    genericUnwind(vm, callFrame);
    // We use LLINT_END_IMPL here instead of LLINT_THROW_IMPL because the throw
    // trampoline (which is what LLINT_THROW_IMPL eventually triggers) comes
    // here via callSlowPath(). If we used LLINT_THROW_IMPL, then the throw
    // trampoline would keep calling itself forever.
    LLINT_END_IMPL();
}

LLINT_SLOW_PATH_DECL(slow_path_get_from_scope)
{
    LLINT_BEGIN();
    auto bytecode = pc->as<OpGetFromScope>();
    auto& metadata = bytecode.metadata(codeBlock);
    const Identifier& ident = codeBlock->identifier(bytecode.m_var);
    JSObject* scope = uncheckedDowncast<JSObject>(getNonConstantOperand(callFrame, bytecode.m_scope));

    // ModuleVar is always converted to ClosureVar for get_from_scope.
    ASSERT(metadata.m_getPutInfo.resolveType() != ModuleVar);

    if (metadata.m_getPutInfo.resolveType() == LazyClosureVar)
        LLINT_RETURN_PROFILED(JSModuleEnvironment::readLazyClosureVar(vm, scope, ScopeOffset(metadata.m_operand)));

#if ENABLE(AOT)
    if (vm.hasCompiledCode() && scope == globalObject) {
        std::optional<JSValue> value = AOT::Interpreter::tryGetFromContext(globalObject, ident);
        LLINT_CHECK_EXCEPTION();
        if (value)
            LLINT_RETURN(*value);
    }
#endif

    LLINT_RETURN(CommonSlowPaths::getPropertySlotForGetFromScope(globalObject, scope, ident, [&] (bool found, PropertySlot& slot) -> JSValue {
        if (!found) {
            if (CommonSlowPaths::shouldThrowForMissingVariable(scope, metadata.m_getPutInfo))
                return throwException(globalObject, throwScope, createUndefinedVariableError(globalObject, ident));
            return jsUndefined();
        }

        JSValue result = JSValue();
        if (scope->isGlobalLexicalEnvironment()) {
            // When we can't statically prove we need a TDZ check, we must perform the check on the slow path.
            result = slot.getValue(globalObject, ident);
            if (result == jsTDZValue())
                return throwException(globalObject, throwScope, createTDZError(globalObject, ident.string()));
        }

        CommonSlowPaths::tryCacheGetFromScopeGlobal(globalObject, codeBlock, vm, bytecode, scope, slot, ident);

        if (!result)
            return slot.getValue(globalObject, ident);
        return result;
    }));
}

LLINT_SLOW_PATH_DECL(slow_path_put_to_scope)
{
    LLINT_BEGIN();

    auto bytecode = pc->as<OpPutToScope>();
    auto& metadata = bytecode.metadata(codeBlock);
    const Identifier& ident = codeBlock->identifier(bytecode.m_var);
    JSObject* scope = uncheckedDowncast<JSObject>(getNonConstantOperand(callFrame, bytecode.m_scope));
    JSValue value = getOperand(callFrame, bytecode.m_value);
    if (metadata.m_getPutInfo.resolveType() == ResolvedClosureVar) {
        JSLexicalEnvironment* environment = uncheckedDowncast<JSLexicalEnvironment>(scope);
        environment->variableAt(ScopeOffset(metadata.m_operand)).set(vm, environment, value);
        
        // Have to do this *after* the write, because if this puts the set into IsWatched, then we need
        // to have already changed the value of the variable. Otherwise we might watch and constant-fold
        // to the Undefined value from before the assignment.
        if (metadata.m_watchpointSet)
            metadata.m_watchpointSet->touch(vm, "Executed op_put_scope<ResolvedClosureVar>");
        LLINT_END();
    }

#if ENABLE(AOT)
    if (vm.hasCompiledCode() && scope == globalObject && !isInitialization(metadata.m_getPutInfo.initializationMode())) {
        PutPropertySlot slot(globalObject, metadata.m_getPutInfo.ecmaMode().isStrict());
        if (AOT::Interpreter::tryPutToContext(globalObject, ident, value, slot))
            LLINT_END();
    }
#endif

    bool hasProperty = scope->hasProperty(globalObject, ident);
    LLINT_CHECK_EXCEPTION();
    if (hasProperty
        && scope->isGlobalLexicalEnvironment()
        && !isInitialization(metadata.m_getPutInfo.initializationMode())) {
        // When we can't statically prove we need a TDZ check, we must perform the check on the slow path.
        PropertySlot slot(scope, PropertySlot::InternalMethodType::Get);
        JSGlobalLexicalEnvironment::getOwnPropertySlot(scope, globalObject, ident, slot);
        if (slot.getValue(globalObject, ident) == jsTDZValue())
            LLINT_THROW(createTDZError(globalObject, ident.string()));
    }

    if (metadata.m_getPutInfo.resolveMode() == ThrowIfNotFound && !hasProperty)
        LLINT_THROW(createUndefinedVariableError(globalObject, ident));

    PutPropertySlot slot(scope, metadata.m_getPutInfo.ecmaMode().isStrict(), PutPropertySlot::UnknownContext, isInitialization(metadata.m_getPutInfo.initializationMode()));
    scope->methodTable()->put(scope, globalObject, ident, value, slot);
    LLINT_CHECK_EXCEPTION();

    CommonSlowPaths::tryCachePutToScopeGlobal(globalObject, codeBlock, bytecode, scope, slot, ident);

    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_retrieve_and_clear_exception_if_catchable)
{
    LLINT_BEGIN();
    UNUSED_PARAM(globalObject);
    RELEASE_ASSERT(!!throwScope.exception());

    Exception* exception = throwScope.exception();
    // We want to clear the exception here rather than in the catch prologue
    // JIT code because clearing it also entails clearing a bit in an Atomic
    // bit field in VMTraps.
    if (!throwScope.tryClearException())
        LLINT_RETURN_TWO(pc, nullptr);

    LLINT_RETURN_TWO(pc, exception);
}

LLINT_SLOW_PATH_DECL(slow_path_log_shadow_chicken_prologue)
{
    LLINT_BEGIN();
    
    auto bytecode = pc->as<OpLogShadowChickenPrologue>();
    JSScope* scope = callFrame->uncheckedR(bytecode.m_scope).Register::scope();
    ShadowChicken* shadowChicken = vm.shadowChicken();
    RELEASE_ASSERT(shadowChicken);
    shadowChicken->log(vm, callFrame, ShadowChicken::Packet::prologue(callFrame->jsCallee(), callFrame, callFrame->callerFrame(), scope));
    
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_log_shadow_chicken_tail)
{
    LLINT_BEGIN();

    auto bytecode = pc->as<OpLogShadowChickenTail>();
    JSValue thisValue = getNonConstantOperand(callFrame, bytecode.m_thisValue);
    JSScope* scope = callFrame->uncheckedR(bytecode.m_scope).Register::scope();
    
    CallSiteIndex callSiteIndex(BytecodeIndex(codeBlock->bytecodeOffset(pc)));

    ShadowChicken* shadowChicken = vm.shadowChicken();
    RELEASE_ASSERT(shadowChicken);
    shadowChicken->log(vm, callFrame, ShadowChicken::Packet::tail(callFrame, thisValue, scope, codeBlock, callSiteIndex));
    
    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_profile_catch)
{
    LLINT_BEGIN();

    auto* buffer = codeBlock->ensureCatchLivenessIsComputedForBytecodeIndex(callFrame->bytecodeIndex());
    if (!buffer)
        LLINT_END();
    buffer->forEach([&] (ValueProfileAndVirtualRegister& profile) {
        profile.sample(callFrame->uncheckedR(profile.m_operand).jsValue());
    });

    LLINT_END();
}

LLINT_SLOW_PATH_DECL(slow_path_out_of_line_jump_target)
{
    pc = callFrame->codeBlock()->outOfLineJumpTarget(pc);
    LLINT_END_IMPL();
}

static void throwArityCheckStackOverflowError(JSGlobalObject* globalObject, ThrowScope& scope)
{
    JSObject* error = createStackOverflowError(globalObject);
    throwException(globalObject, scope, error);
#if LLINT_TRACING
    if (Options::traceLLIntSlowPath()) [[unlikely]]
        dataLog("Throwing exception ", JSValue(scope.exception()), ".\n");
#endif
}

NODELETE static ALWAYS_INLINE int numberOfExtraSlots(int argumentCountIncludingThis)
{
    int frameSize = argumentCountIncludingThis + CallFrame::headerSizeInRegisters;
    int alignedFrameSize = WTF::roundUpToMultipleOf(stackAlignmentRegisters(), frameSize);
    return alignedFrameSize - frameSize;
}

NODELETE static ALWAYS_INLINE int numberOfStackPaddingSlotsWithExtraSlots(CodeBlock* codeBlock, int argumentCountIncludingThis)
{
    if (static_cast<unsigned>(argumentCountIncludingThis) >= codeBlock->numParameters())
        return 0;
    return CommonSlowPaths::numberOfStackPaddingSlots(codeBlock, argumentCountIncludingThis) + numberOfExtraSlots(argumentCountIncludingThis);
}

NODELETE static ALWAYS_INLINE int arityCheckFor(VM& vm, CallFrame* callFrame, CodeBlock* newCodeBlock)
{
    ASSERT(callFrame->argumentCountIncludingThis() < static_cast<unsigned>(newCodeBlock->numParameters()));
    int slotsToAdd = numberOfStackPaddingSlotsWithExtraSlots(newCodeBlock, callFrame->argumentCountIncludingThis());
    Register* newStackPointer = callFrame->registers() - WTF::roundUpToMultipleOf(stackAlignmentRegisters(), slotsToAdd) - newCodeBlock->numCalleeLocals() - maxFrameExtentForSlowPathCallInRegisters;
    if (!vm.ensureJSStackCapacityFor(newStackPointer)) [[unlikely]]
        return -1;
    return slotsToAdd;
}

LLINT_SLOW_PATH_DECL(slow_path_arityCheck)
{
    LLINT_BEGIN();
    int slotsToAdd = arityCheckFor(vm, callFrame, codeBlock);
    if (slotsToAdd < 0) [[unlikely]] {
        callFrame->convertToZombieFrame(vm, codeBlock);
        SlowPathFrameTracer tracer(vm, callFrame);
        ErrorHandlingScope errorScope(vm);
        throwScope.release();
        throwArityCheckStackOverflowError(globalObject, throwScope);
        LLINT_RETURN_TWO(std::bit_cast<void*>(static_cast<uintptr_t>(1)), callFrame);
    }
    LLINT_RETURN_TWO(nullptr, std::bit_cast<void*>(static_cast<uintptr_t>(slotsToAdd)));
}

template<typename Opcode>
static void handleVarargsCheckpoint(VM& vm, CallFrame* callFrame, JSGlobalObject* globalObject, const Opcode& bytecode, CheckpointOSRExitSideState& sideState)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    unsigned argumentCountIncludingThis = sideState.tmps[Opcode::argCountIncludingThis].asUInt32();
    unsigned firstVarArg = bytecode.m_firstVarArg;

    MarkedArgumentBuffer args;
    args.fill(vm, argumentCountIncludingThis - 1, [&](JSValue* buffer) {
        loadVarargs(globalObject, buffer, callFrame->r(bytecode.m_arguments).jsValue(), firstVarArg, argumentCountIncludingThis - 1);
    });
    if (args.hasOverflowed()) {
        throwStackOverflowError(globalObject, scope);
        return;
    }
    
    RETURN_IF_EXCEPTION(scope, void());

    JSValue result;
    if (Opcode::opcodeID != op_construct_varargs && Opcode::opcodeID != op_super_construct_varargs)
        result = call(globalObject, getOperand(callFrame, bytecode.m_callee), getOperand(callFrame, bytecode.m_thisValue), args, ""_s);
    else {
        JSValue callee = getOperand(callFrame, bytecode.m_callee);
        auto constructData = JSC::getConstructData(callee);
        if (constructData.type == CallData::Type::None) [[unlikely]] {
            throwTypeError(globalObject, scope, ""_s);
            return;
        }
        result = constructAllowingPrimitiveResult(globalObject, callee, constructData, args, getOperand(callFrame, bytecode.m_thisValue));
    }

    RETURN_IF_EXCEPTION(scope, void());
    callFrame->uncheckedR(bytecode.m_dst) = result;
}

static void handleVarargsWithSpreadCheckpoint(VM& vm, CallFrame* callFrame, JSGlobalObject* globalObject, CodeBlock* codeBlock, const OpCallVarargsWithSpread& bytecode, CheckpointOSRExitSideState& sideState)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    const BitVector& bitVector = codeBlock->unlinkedCodeBlock()->bitVector(bytecode.m_bitVector);
    JSValue* values = std::bit_cast<JSValue*>(&callFrame->r(bytecode.m_argv));
    unsigned argc = bytecode.m_argc;
    unsigned length = sideState.tmps[OpCallVarargsWithSpread::argCountIncludingThis].asUInt32() - 1;

    if (length > maxArguments) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return;
    }

    MarkedArgumentBuffer args;
    args.fill(vm, length, [&](JSValue* buffer) {
        JSValue* dest = buffer;
        for (unsigned i = 0; i < argc; ++i) {
            JSValue value = values[-static_cast<int>(i)];
            if (bitVector.get(i)) {
                JSCellButterfly* array = uncheckedDowncast<JSCellButterfly>(value);
                unsigned n = array->publicLength();
                array->copyToArguments(globalObject, dest, 0, n);
                dest += n;
            } else
                *dest++ = value;
        }
    });
    if (args.hasOverflowed()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return;
    }

    RETURN_IF_EXCEPTION(scope, void());

    JSValue result = call(globalObject, getOperand(callFrame, bytecode.m_callee), getOperand(callFrame, bytecode.m_thisValue), args, ""_s);

    RETURN_IF_EXCEPTION(scope, void());
    callFrame->uncheckedR(bytecode.m_dst) = result;
}

static void handleIteratorOpenCheckpoint(VM& vm, CallFrame* callFrame, JSGlobalObject* globalObject, const OpIteratorOpen& bytecode)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue iterator = callFrame->uncheckedR(bytecode.m_iterator).jsValue();
    if (!iterator.isObject()) {
        throwVMTypeError(globalObject, scope, "Iterator result interface is not an object."_s);
        return;
    }

    JSValue next = iterator.get(globalObject, Identifiers::nextAtom());
    RETURN_IF_EXCEPTION(scope, void());
    callFrame->uncheckedR(bytecode.m_next) = next;
}

static void handleAsyncIteratorOpenCheckpoint(VM& vm, CallFrame* callFrame, JSGlobalObject* globalObject, const OpAsyncIteratorOpen& bytecode)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue iterator = callFrame->uncheckedR(bytecode.m_iterator).jsValue();
    if (!iterator.isObject()) {
        throwVMTypeError(globalObject, scope, "Iterator result interface is not an object."_s);
        return;
    }

    JSValue next = iterator.get(globalObject, Identifiers::nextAtom());
    RETURN_IF_EXCEPTION(scope, void());
    callFrame->uncheckedR(bytecode.m_next) = next;
}

static void handleIteratorNextCheckpoint(VM& vm, CallFrame* callFrame, JSGlobalObject* globalObject, const OpIteratorNext& bytecode, CheckpointOSRExitSideState& sideState)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    unsigned checkpointIndex = sideState.bytecodeIndex.checkpoint();

    auto iteratorResultObject = sideState.tmps[OpIteratorNext::nextResult];
    auto next = callFrame->uncheckedR(bytecode.m_next).jsValue();    
    RELEASE_ASSERT_WITH_MESSAGE(next, "We should not OSR exit to a checkpoint for fast cases.");

    if (!iteratorResultObject.isObject()) {
        throwVMTypeError(globalObject, scope, "Iterator result interface is not an object."_s);
        return;
    }

    auto& doneRegister = callFrame->uncheckedR(bytecode.m_done);
    if (checkpointIndex == OpIteratorNext::getDone) {
        JSValue done = iteratorResultObject.get(globalObject, Identifiers::doneAtom());
        RETURN_IF_EXCEPTION(scope, void());
        doneRegister = done;
    }

    auto& valueRegister = callFrame->uncheckedR(bytecode.m_value);
    if (doneRegister.jsValue().toBoolean(globalObject)) {
        valueRegister = jsUndefined();
        return;
    }
    JSValue value = iteratorResultObject.get(globalObject, Identifiers::valueAtom());
    RETURN_IF_EXCEPTION(scope, void());
    valueRegister = value;
}

static void handleOpInstanceofCheckpoint(VM& vm, CallFrame* callFrame, JSGlobalObject* globalObject, const OpInstanceof& bytecode, CheckpointOSRExitSideState& sideState)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    unsigned checkpointIndex = sideState.bytecodeIndex.checkpoint();
    ASSERT(checkpointIndex != OpInstanceof::getHasInstance);

    auto value = getOperand(callFrame, bytecode.m_value);
    auto hasInstanceOrPrototype = getOperand(callFrame, bytecode.m_hasInstanceOrPrototype);
    auto& dst = callFrame->uncheckedR(bytecode.m_dst);

    if (checkpointIndex == OpInstanceof::getPrototype) {
        auto constructor = getOperand(callFrame, bytecode.m_constructor);
        if (hasInstanceOrPrototype != globalObject->functionProtoHasInstanceSymbolFunction() || !constructor.getObject()->structure()->typeInfo().implementsDefaultHasInstance()) {
            bool result = constructor.getObject()->hasInstance(globalObject, value, hasInstanceOrPrototype);
            RETURN_IF_EXCEPTION(scope, void());
            dst = jsBoolean(result);
            return;
        }
        if (!value.isObject()) {
            dst = jsBoolean(false);
            return;
        }
        hasInstanceOrPrototype = constructor.get(globalObject, Identifiers::prototypeAtom());
        RETURN_IF_EXCEPTION(scope, void());
    }

    bool result = JSObject::defaultHasInstance(globalObject, value, hasInstanceOrPrototype);
    RETURN_IF_EXCEPTION(scope, void());
    dst = jsBoolean(result);
}

static inline UGPRPair dispatchToNextInstructionDuringExit(ThrowScope& scope, CodeBlock* codeBlock, JSInstructionStream::Ref pc)
{
    if (scope.exception())
        return encodeResult(returnToThrow(scope.vm()), nullptr);

    if (Options::forceOSRExitToLLInt() || codeBlock->jitType() == JITType::InterpreterThunk) {
        const JSInstruction* nextPC = pc.next().ptr();
#if ENABLE(JIT)
        return encodeResult(nextPC, LLInt::normalOSRExitTrampolineThunk().code().taggedPtr());
#else
        return encodeResult(nextPC, LLInt::getCodeRef<JSEntryPtrTag>(normal_osr_exit_trampoline).code().taggedPtr());
#endif
    }

#if ENABLE(JIT)
    ASSERT(codeBlock->jitType() == JITType::BaselineJIT);
    BytecodeIndex nextBytecodeIndex = pc.next().index();
    auto nextBytecode = codeBlock->jitCodeMap().find(nextBytecodeIndex);
    return encodeResult(std::bit_cast<void*>(static_cast<uintptr_t>(1)), nextBytecode.taggedPtr());
#endif
    RELEASE_ASSERT_NOT_REACHED();
}

static inline UGPRPair dispatchToCurrentInstructionDuringExit(ThrowScope& scope, CodeBlock* codeBlock, JSInstructionStream::Ref pc)
{
    if (scope.exception())
        return encodeResult(returnToThrow(scope.vm()), nullptr);

    if (Options::forceOSRExitToLLInt() || codeBlock->jitType() == JITType::InterpreterThunk) {
        const JSInstruction* currentPC = pc.ptr();
#if ENABLE(JIT)
        return encodeResult(currentPC, LLInt::normalOSRExitTrampolineThunk().code().taggedPtr());
#else
        return encodeResult(currentPC, LLInt::getCodeRef<JSEntryPtrTag>(normal_osr_exit_trampoline).code().taggedPtr());
#endif
    }

#if ENABLE(JIT)
    ASSERT(codeBlock->jitType() == JITType::BaselineJIT);
    auto currentBytecode = codeBlock->jitCodeMap().find(pc.index());
    return encodeResult(std::bit_cast<void*>(static_cast<uintptr_t>(1)), currentBytecode.taggedPtr());
#endif
    RELEASE_ASSERT_NOT_REACHED();
}

extern "C" UGPRPair SYSV_ABI llint_slow_path_checkpoint_osr_exit_from_inlined_call(CallFrame* callFrame, EncodedJSValue result)
{
    // Since all our calling checkpoints do right now is move result into our dest we can just do that here and return.
    LLINT_BEGIN_NO_SET_PC();

    std::unique_ptr<CheckpointOSRExitSideState> sideState = vm.popCheckpointOSRSideState(callFrame);
    BytecodeIndex bytecodeIndex = sideState->bytecodeIndex;
    ASSERT(bytecodeIndex.checkpoint());

    auto pc = codeBlock->instructions().at(bytecodeIndex);

    auto opcode = pc->opcodeID();
    switch (opcode) {
    case op_call_varargs: {
        callFrame->uncheckedR(pc->as<OpCallVarargs>().m_dst) = JSValue::decode(result);
        break;
    }
    case op_call_varargs_with_spread: {
        callFrame->uncheckedR(pc->as<OpCallVarargsWithSpread>().m_dst) = JSValue::decode(result);
        break;
    }
    case op_construct_varargs: {
        callFrame->uncheckedR(pc->as<OpConstructVarargs>().m_dst) = JSValue::decode(result);
        break;
    }
    case op_super_construct_varargs: {
        callFrame->uncheckedR(pc->as<OpSuperConstructVarargs>().m_dst) = JSValue::decode(result);
        break;
    }
    // op_tail_call_varargs should never return if the thing it was calling was inlined.

    case op_iterator_open: {
        ASSERT(bytecodeIndex.checkpoint() == OpIteratorOpen::getNext);
        callFrame->uncheckedR(destinationFor(pc->as<OpIteratorOpen>(), bytecodeIndex.checkpoint()).virtualRegister()) = JSValue::decode(result);
        break;
    }
    case op_async_iterator_open: {
        ASSERT(bytecodeIndex.checkpoint() == OpAsyncIteratorOpen::getNext);
        callFrame->uncheckedR(destinationFor(pc->as<OpAsyncIteratorOpen>(), bytecodeIndex.checkpoint()).virtualRegister()) = JSValue::decode(result);
        break;
    }
    case op_iterator_next: {
        callFrame->uncheckedR(destinationFor(pc->as<OpIteratorNext>(), bytecodeIndex.checkpoint()).virtualRegister()) = JSValue::decode(result);
        switch (bytecodeIndex.checkpoint()) {
        case OpIteratorNext::computeNext: // First one is not handled by checkpoint.
            RELEASE_ASSERT_NOT_REACHED();
            break;
        case OpIteratorNext::getDone: {
            const auto& bytecode = pc->as<OpIteratorNext>();
            auto& doneRegister = callFrame->uncheckedR(bytecode.m_done);
            auto& valueRegister = callFrame->uncheckedR(bytecode.m_value);
            if (doneRegister.jsValue().toBoolean(globalObject))
                valueRegister = jsUndefined();
            else {
                auto iteratorResultObject = sideState->tmps[OpIteratorNext::nextResult];
                valueRegister = iteratorResultObject.get(globalObject, Identifiers::valueAtom());
            }
            break;
        }
        case OpIteratorNext::getValue:
            break;
        }
        break;
    }

    case op_instanceof: {
        const auto& bytecode = pc->as<OpInstanceof>();
        switch (bytecodeIndex.checkpoint()) {
        case OpInstanceof::getHasInstance: // First one is not handled by checkpoint.
        case OpInstanceof::instanceof: // No inlined calls exist at the last checkpoint.
            RELEASE_ASSERT_NOT_REACHED();
            break;
        case OpInstanceof::getPrototype: {
            auto& dst = callFrame->uncheckedR(bytecode.m_dst);
            auto value = getOperand(callFrame, bytecode.m_value);
            auto prototype = JSValue::decode(result);
            bool result = JSObject::defaultHasInstance(globalObject, value, prototype);
            RETURN_IF_EXCEPTION(throwScope, { });
            dst = jsBoolean(result);
            break;
        }
        }
        break;
    }

    default:
        CRASH_WITH_INFO(opcode);
        break;
    }

    return dispatchToNextInstructionDuringExit(throwScope, codeBlock, pc);
}

extern "C" UGPRPair SYSV_ABI llint_slow_path_checkpoint_osr_exit(CallFrame* callFrame, EncodedJSValue /* needed for cCall2 in CLoop */)
{
    LLINT_BEGIN_NO_SET_PC();

    std::unique_ptr<CheckpointOSRExitSideState> sideState = vm.popCheckpointOSRSideState(callFrame);
    BytecodeIndex bytecodeIndex = sideState->bytecodeIndex;
    ASSERT(bytecodeIndex.checkpoint());

    auto pc = codeBlock->instructions().at(bytecodeIndex);

    auto opcode = pc->opcodeID();
    switch (opcode) {
    case op_call_varargs:
        handleVarargsCheckpoint(vm, callFrame, globalObject, pc->as<OpCallVarargs>(), *sideState.get());
        break;
    case op_call_varargs_with_spread:
        handleVarargsWithSpreadCheckpoint(vm, callFrame, globalObject, codeBlock, pc->as<OpCallVarargsWithSpread>(), *sideState.get());
        break;
    case op_construct_varargs:
        handleVarargsCheckpoint(vm, callFrame, globalObject, pc->as<OpConstructVarargs>(), *sideState.get());
        break;
    case op_super_construct_varargs:
        handleVarargsCheckpoint(vm, callFrame, globalObject, pc->as<OpSuperConstructVarargs>(), *sideState.get());
        break;
    case op_tail_call_varargs:
        ASSERT_WITH_MESSAGE(pc.next()->opcodeID() == op_ret || pc.next()->opcodeID() == op_jmp, "We strongly assume all tail calls are followed by an op_ret (or sometimes a jmp to a ret).");
        handleVarargsCheckpoint(vm, callFrame, globalObject, pc->as<OpTailCallVarargs>(), *sideState.get());
        break;

    case op_iterator_open: {
        handleIteratorOpenCheckpoint(vm, callFrame, globalObject, pc->as<OpIteratorOpen>());
        break;
    }
    case op_async_iterator_open: {
        handleAsyncIteratorOpenCheckpoint(vm, callFrame, globalObject, pc->as<OpAsyncIteratorOpen>());
        break;
    }
    case op_iterator_next: {
        handleIteratorNextCheckpoint(vm, callFrame, globalObject, pc->as<OpIteratorNext>(), *sideState.get());
        break;
    }
    case op_instanceof: {
        handleOpInstanceofCheckpoint(vm, callFrame, globalObject, pc->as<OpInstanceof>(), *sideState.get());
        break;
    }
    default:
        RELEASE_ASSERT_NOT_REACHED();
        break;
    }

    return dispatchToNextInstructionDuringExit(throwScope, codeBlock, pc);
}

extern "C" UGPRPair SYSV_ABI llint_slow_path_array_sort_comparator_return(CallFrame* callFrame, EncodedJSValue /* comparator return -- discarded */)
{
    // Called when the DFG ArraySortIntrinsic inlined the comparator and an OSR exit
    // inside the comparator body routed through this trampoline. For example:
    //
    //     function test() {
    //         array.sort(function userDefinedComparator(a, b) { ... });
    //     }
    //
    //  If we inline both and userDefinedComparator OSR-exits, the stack is:
    //
    //      [ test frame                  ]
    //      [ returnAddress => this fn    ]
    //      [ userDefinedComparator frame ]
    //
    //  After the comparator's baseline finishes we land here. We re-execute
    //  the sort call instead of advancing past it. This is safe because
    //  ArraySortCommit (the only node that mutates the array) is downstream of
    //  the comparator in the DFG graph and has not yet run, and the spec allows
    //  Array.prototype.sort to invoke the comparator any number of times.
    LLINT_BEGIN_NO_SET_PC();
    UNUSED_PARAM(globalObject);

    // reifyInlinedCallFrames stored CallSiteIndex of the sort call in argumentCountIncludingThis's tag.
    BytecodeIndex bytecodeIndex = callFrame->bytecodeIndex();
    auto pc = codeBlock->instructions().at(bytecodeIndex);
    ASSERT_UNUSED(pc, pc->opcodeID() == op_call || pc->opcodeID() == op_call_ignore_result || pc->opcodeID() == op_tail_call);
    return dispatchToCurrentInstructionDuringExit(throwScope, codeBlock, pc);
}

extern "C" UGPRPair SYSV_ABI llint_throw_stack_overflow_error(VM* vm, ProtoCallFrame* protoFrame)
{
    CallFrame* callFrame = vm->topCallFrame;
    auto scope = DECLARE_THROW_SCOPE(*vm);
    JSGlobalObject* globalObject = nullptr;
    if (callFrame)
        globalObject = vm->topFrameGlobalObject();
    else
        globalObject = protoFrame->callee()->realm();
    throwStackOverflowError(globalObject, scope);
    return encodeResult(nullptr, nullptr);
}

#if ENABLE(C_LOOP)
extern "C" UGPRPair SYSV_ABI llint_stack_check_at_vm_entry(VM* vm, Register* newTopOfStack)
{
    bool success = vm->ensureJSStackCapacityFor(newTopOfStack);
    return encodeResult(reinterpret_cast<void*>(success), 0);
}
#endif

extern "C" void SYSV_ABI llint_write_barrier_slow(CallFrame* callFrame, JSCell* cell)
{
    VM& vm = callFrame->codeBlock()->vm();
    vm.writeBarrier(cell);
}

extern "C" UGPRPair SYSV_ABI llint_check_vm_entry_permission(VM*, ProtoCallFrame*)
{
    VM::checkVMEntryPermission();
    return encodeResult(nullptr, nullptr);
}

extern "C" void SYSV_ABI llint_dump_value(EncodedJSValue value);
extern "C" void SYSV_ABI llint_dump_value(EncodedJSValue value)
{
    dataLogLn(JSValue::decode(value));
}

extern "C" NO_RETURN_DUE_TO_CRASH void SYSV_ABI llint_crash()
{
    CRASH();
}

} // namespace JSC::LLInt

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
