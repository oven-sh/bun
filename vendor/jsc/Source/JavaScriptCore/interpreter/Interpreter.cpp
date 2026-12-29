/*
 * Copyright (C) 2008-2025 Apple Inc. All rights reserved.
 * Copyright (C) 2008 Cameron Zwarich <cwzwarich@uwaterloo.ca>
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 *
 * 1.  Redistributions of source code must retain the above copyright
 *     notice, this list of conditions and the following disclaimer.
 * 2.  Redistributions in binary form must reproduce the above copyright
 *     notice, this list of conditions and the following disclaimer in the
 *     documentation and/or other materials provided with the distribution.
 * 3.  Neither the name of Apple Inc. ("Apple") nor the names of
 *     its contributors may be used to endorse or promote products derived
 *     from this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE AND ITS CONTRIBUTORS "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL APPLE OR ITS CONTRIBUTORS BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
 * THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "Interpreter.h"

#include "AOTAsyncResumption.h"
#include "AOTCompiledCall.h"
#include "AOTCompiledCallee.h"
#include "AOTCompiledFrame.h"
#include "AOTRemovableFeature.h"
#include "AOTRuntimeReporter.h"
#include "AOTStackTrace.h"
#include "AOTUnwinding.h"
#include "AOTVMState.h"
#include "AbortReason.h"
#include "AbstractModuleRecord.h"
#include "ArgList.h"
#include "BatchedTransitionOptimizer.h"
#include "BuiltinNames.h"
#include "Bytecodes.h"
#include "CallLinkInfo.h"
#include "CheckpointOSRExitSideState.h"
#include "CodeBlock.h"
#include "Debugger.h"
#include "DirectArguments.h"
#include "DirectEvalCodeCache.h"
#include "DirectEvalCodeCacheInlines.h"
#include "DirectEvalExecutable.h"
#include "EvalCodeBlock.h"
#include "ExecutableBaseInlines.h"
#include "FrameTracers.h"
#include "GlobalObjectMethodTable.h"
#include "InlineCallFrame.h"
#if USE(BUN_JSC_ADDITIONS)
#include "InternalFieldTuple.h"
#endif
#include "InterpreterInlines.h"
#include "JITCode.h"
#include "JSArrayInlines.h"
#include "JSAsyncFunctionGenerator.h"
#include "JSBoundFunctionInlines.h"
#include "JSCInlines.h"
#include "JSCellButterfly.h"
#include "JSGenericTypedArrayViewInlines.h"
#include "JSLexicalEnvironment.h"
#include "JSModuleEnvironment.h"
#include "JSModuleRecord.h"
#include "JSObject.h"
#include "JSPromise.h"
#include "JSPromiseCombinatorsGlobalContext.h"
#include "JSPromiseReaction.h"
#include "JSRemoteFunction.h"
#include "JSString.h"
#include "JSWebAssemblyException.h"
#include "LLIntThunks.h"
#include "LiteralParser.h"
#include "MicrotaskCall.h"
#include "ModuleProgramCodeBlock.h"
#include "NativeCallee.h"
#include "ProgramCodeBlock.h"
#include "ProtoCallFrameInlines.h"
#include "Register.h"
#include "RegisterAtOffsetList.h"
#include "ScopedArguments.h"
#include "SourceProfiler.h"
#include "StackFrame.h"
#include "StackVisitor.h"
#include "StrictEvalActivation.h"
#include "TopExceptionScope.h"
#include "VMEntryScopeInlines.h"
#include "VMInlines.h"
#include "VMTrapsInlines.h"
#include "VirtualRegister.h"
#include "WasmThunks.h"
#include "parser/ParserModes.h"
#include <stdio.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/Scope.h>
#include <wtf/SmallSet.h>
#include <wtf/StdLibExtras.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/StringBuilder.h>

#if ENABLE(WEBASSEMBLY)
#include "JSWebAssemblyInstance.h"
#include "WasmCodeInImage.h"
#include "WasmContext.h"
#include "WebAssemblyFunction.h"
#endif

namespace JSC {

struct DirectEvalSite {
    CallFrame* callFrame;
    JSScope* scope;
    JSValue thisValue;
    CodeBlock* codeBlockWithCache;
    DirectEvalCodeCache* cache;
    BytecodeIndex callSite;
};

template<typename DescribeCaller>
static ALWAYS_INLINE JSValue evaluateDirectEvalAt(JSGlobalObject* globalObject, JSValue program, const DirectEvalSite& site, NOESCAPE const DescribeCaller& describeCaller)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto clobberizeValidator = makeScopeExit([&] {
        vm.didEnterVM = true;
    });

    JSString* programString = nullptr;
    bool isTrusted = false;
    if (program.isString()) [[likely]]
        programString = asString(program);
    else {
        if (Options::useTrustedTypes() && program.isObject()) {
            auto* structure = globalObject->trustedScriptStructure();
            if (structure == asObject(program)->structure()) {
                programString = program.toString(globalObject);
                RETURN_IF_EXCEPTION(scope, { });
                isTrusted = true;
            } else {
                auto code = globalObject->globalObjectMethodTable()->codeForEval(globalObject, program);
                RETURN_IF_EXCEPTION(scope, { });
                if (!code.isNull()) {
                    programString = jsString(vm, code.impl());
                    isTrusted = true;
                }
            }
        }

        if (!programString) [[unlikely]]
            return program;
    }

    if (globalObject->trustedTypesEnforcement() != TrustedTypesEnforcement::None && !isTrusted) [[unlikely]] {
        auto programSource = programString->value(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        bool canCompileStrings = globalObject->globalObjectMethodTable()->canCompileStrings(globalObject, CompilationType::DirectEval, programSource->get(), *vm.emptyList);
        RETURN_IF_EXCEPTION(scope, { });
        if (!canCompileStrings) [[unlikely]] {
            throwException(globalObject, scope, createEvalError(globalObject, "Refused to evaluate a string as JavaScript because this document requires a 'Trusted Type' assignment."_s));
            return { };
        }
    }

    TopCallFrameSetter topCallFrame(vm, site.callFrame);
    if (!globalObject->evalEnabled() && globalObject->trustedTypesEnforcement() != TrustedTypesEnforcement::EnforcedWithEvalEnabled) [[unlikely]] {
        auto programSource = programString->value(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        globalObject->globalObjectMethodTable()->reportViolationForUnsafeEval(globalObject, programSource->get());
        throwException(globalObject, scope, createEvalError(globalObject, globalObject->evalDisabledErrorMessage().impl()));
        return { };
    }

    auto programStr = programString->value(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    auto cacheKey = DirectEvalCodeCache::CacheLookupKey(programStr->get(), site.callSite);
    DirectEvalCodeCache* cache = site.codeBlockWithCache ? &site.codeBlockWithCache->directEvalCodeCache() : site.cache;
    DirectEvalExecutable* eval = cache ? cache->get(cacheKey) : nullptr;
    if (!eval) {
        // GC needs to be deferred as it's possible cacheKey holds one of programString's fibers'
        // contents as a raw StringImpl*. Even though programString is on the stack, rope
        // flattening could cause that fiber JSString to be unreachable by the GC, causing its
        // content StringImpl to be deref'd if when the JSString is swept.
        DeferGC deferGC(vm);

        const DirectEvalCaller& caller = describeCaller();
        String programSource = programStr->get();
        if (SourceProfiler::isActive()) [[unlikely]] {
            SourceTaintedness sourceTaintedOrigin = computeNewSourceTaintednessFromStack(vm, caller.callFrame);
            auto source = makeSource(programSource, caller.sourceOrigin, sourceTaintedOrigin);
            SourceProfiler::profile(SourceProfiler::Type::Eval, globalObject, source);
        }

        if (!(caller.lexicallyScopedFeatures & StrictModeLexicallyScopedFeature)) {
            JSValue parsedValue = tryEvalAsJSON(globalObject, programSource, caller.codeBlockWithCache);
            RETURN_IF_EXCEPTION(scope, { });
            if (parsedValue)
                RELEASE_AND_RETURN(scope, parsedValue);
        }
        
        TDZEnvironment variablesUnderTDZ;
        PrivateNameEnvironment privateNameEnvironment;
        JSScope::collectClosureVariablesUnderTDZ(caller.scope, variablesUnderTDZ, privateNameEnvironment);
        SourceTaintedness sourceTaintedOrigin = computeNewSourceTaintednessFromStack(vm, caller.callFrame);

        eval = DirectEvalExecutable::create(globalObject, makeSource(programSource, caller.sourceOrigin, sourceTaintedOrigin), caller.lexicallyScopedFeatures, caller.derivedContextType, caller.needsClassFieldInitializer, caller.privateBrandRequirement, caller.isArrowFunctionContext, caller.isInsideOrdinaryFunction, caller.evalContextType, &variablesUnderTDZ, caller.privateNames ? caller.privateNames : &privateNameEnvironment);
        EXCEPTION_ASSERT(!!scope.exception() == !eval);
        if (!eval) [[unlikely]]
            return { };

        // Skip the eval cache if tainted since another eval call could have a different taintedness.
        if (cache && !sourceTaintedOrigin.couldBeTainted()) {
            JSCell* cacheOwner = caller.codeBlockWithCache ? caller.codeBlockWithCache : caller.cacheOwner;
            cache->set(globalObject, cacheOwner, cacheKey, eval);
        }
    }

    // Template objects belong to the top-level executable and every evaluation needs its own, so eval code with
    // tagged templates always runs in a fresh executable, sharing only the unlinked code of a cacheable one.
    if (!eval->canShareExecutable())
        eval = DirectEvalExecutable::createSharingUnlinkedCode(globalObject, *eval);

    RELEASE_AND_RETURN(scope, vm.interpreter.executeEval(eval, site.thisValue, site.scope));
}

JSValue eval(CallFrame* callFrame, JSValue thisValue, JSScope* callerScopeChain, CodeBlock* callerBaselineCodeBlock, BytecodeIndex bytecodeIndex, LexicallyScopedFeatures lexicallyScopedFeatures)
{
    JSGlobalObject* globalObject = callerBaselineCodeBlock->globalObject();

    if (callFrame->guaranteedJSValueCallee() != globalObject->evalFunction()) [[unlikely]]
        return { };

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto clobberizeValidator = makeScopeExit([&] {
        vm.didEnterVM = true;
    });

    if (!callFrame->argumentCount())
        return jsUndefined();

    JSValue program = callFrame->uncheckedArgument(0);

    auto describeCaller = [&]() -> DirectEvalCaller {
        UnlinkedCodeBlock* callerUnlinkedCodeBlock = callerBaselineCodeBlock->unlinkedCodeBlock();

        bool isArrowFunctionContext = callerUnlinkedCodeBlock->isArrowFunction() || callerUnlinkedCodeBlock->isArrowFunctionContext();

        DerivedContextType derivedContextType = callerUnlinkedCodeBlock->derivedContextType();
        if (!isArrowFunctionContext && callerUnlinkedCodeBlock->isClassContext()) {
            derivedContextType = callerUnlinkedCodeBlock->isConstructor()
                ? DerivedContextType::DerivedConstructorContext
                : DerivedContextType::DerivedMethodContext;
        }

        EvalContextType evalContextType;
        if (isFunctionParseMode(callerUnlinkedCodeBlock->parseMode()) || callerUnlinkedCodeBlock->codeType() == EvalCode)
            evalContextType = callerUnlinkedCodeBlock->evalContextType();
        else
            evalContextType = EvalContextType::None;

        return DirectEvalCaller {
            .callFrame = callFrame,
            .scope = callerScopeChain,
            .thisValue = thisValue,
            .sourceOrigin = callerBaselineCodeBlock->source().provider()->sourceOrigin(),
            .lexicallyScopedFeatures = lexicallyScopedFeatures,
            .derivedContextType = derivedContextType,
            .evalContextType = evalContextType,
            .needsClassFieldInitializer = callerUnlinkedCodeBlock->needsClassFieldInitializer(),
            .privateBrandRequirement = callerUnlinkedCodeBlock->privateBrandRequirement(),
            .isArrowFunctionContext = isArrowFunctionContext,
            .isInsideOrdinaryFunction = callerBaselineCodeBlock->ownerExecutable()->isInsideOrdinaryFunction(),
            .privateNames = nullptr,
            .codeBlockWithCache = callerBaselineCodeBlock,
            .callSite = bytecodeIndex,
        };
    };
    DirectEvalSite site { callFrame, callerScopeChain, thisValue, callerBaselineCodeBlock, nullptr, bytecodeIndex };
    RELEASE_AND_RETURN(scope, evaluateDirectEvalAt(globalObject, program, site, describeCaller));
}

JSValue evaluateDirectEval(JSGlobalObject* globalObject, JSValue program, const DirectEvalCaller& caller)
{
    ASSERT(!caller.cache || caller.cacheOwner);
    DirectEvalSite site { caller.callFrame, caller.scope, caller.thisValue, caller.codeBlockWithCache, caller.cache, caller.callSite };
    return evaluateDirectEvalAt(globalObject, program, site, [&]() -> const DirectEvalCaller& {
#if ENABLE(AOT)
        AOT::countEvent(globalObject->vm(), AOT::RuntimeCounterID::DirectEvalsParsed);
#endif
        return caller;
    });
}

unsigned sizeOfVarargs(JSGlobalObject* globalObject, JSValue arguments, uint32_t firstVarArgOffset)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!arguments.isCell()) [[unlikely]] {
        if (arguments.isUndefinedOrNull())
            return 0;
        
        throwException(globalObject, scope, createInvalidFunctionApplyParameterError(globalObject, arguments));
        return 0;
    }
    
    JSCell* cell = arguments.asCell();
    unsigned length;
    switch (cell->type()) {
    case DirectArgumentsType:
        length = clampToUnsigned(uncheckedDowncast<DirectArguments>(cell)->length(globalObject));
        break;
    case ScopedArgumentsType:
        length = clampToUnsigned(uncheckedDowncast<ScopedArguments>(cell)->length(globalObject));
        break;
    case ClonedArgumentsType:
        length = clampToUnsigned(uncheckedDowncast<ClonedArguments>(cell)->length(globalObject));
        break;
    case JSCellButterflyType:
        length = uncheckedDowncast<JSCellButterfly>(cell)->length();
        break;
    case StringType:
    case SymbolType:
    case HeapBigIntType:
        throwException(globalObject, scope, createInvalidFunctionApplyParameterError(globalObject,  arguments));
        return 0;
        
    default:
        RELEASE_ASSERT(arguments.isObject());
        length = clampToUnsigned(toLength(globalObject, uncheckedDowncast<JSObject>(cell)));
        break;
    }
    RETURN_IF_EXCEPTION(scope, 0);
    
    if (length > maxArguments)
        throwStackOverflowError(globalObject, scope);

    if (length >= firstVarArgOffset)
        length -= firstVarArgOffset;
    else
        length = 0;
    
    return length;
}

unsigned sizeFrameForForwardArguments(JSGlobalObject* globalObject, CallFrame* callFrame, VM& vm, unsigned numUsedStackSlots)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    unsigned length = callFrame->argumentCount();
    CallFrame* calleeFrame = calleeFrameForVarargs(callFrame, numUsedStackSlots, length + 1);
    if (!vm.ensureJSStackCapacityFor(calleeFrame->registers())) [[unlikely]]
        throwStackOverflowError(globalObject, scope);

    return length;
}

unsigned sizeFrameForVarargs(JSGlobalObject* globalObject, CallFrame* callFrame, VM& vm, JSValue arguments, unsigned numUsedStackSlots, uint32_t firstVarArgOffset)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    unsigned length = sizeOfVarargs(globalObject, arguments, firstVarArgOffset);
    RETURN_IF_EXCEPTION(scope, 0);

    CallFrame* calleeFrame = calleeFrameForVarargs(callFrame, numUsedStackSlots, length + 1);
    if (length > maxArguments || !vm.ensureJSStackCapacityFor(calleeFrame->registers())) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return 0;
    }

    return length;
}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN
unsigned sizeFrameForVarargsWithSpread(JSGlobalObject* globalObject, CallFrame* callFrame, VM& vm, JSValue* values, unsigned argc, const BitVector& bitVector, unsigned numUsedStackSlots)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    CheckedUint32 checkedLength = 0;
    for (unsigned i = 0; i < argc; ++i) {
        if (bitVector.get(i)) {
            JSCellButterfly* array = uncheckedDowncast<JSCellButterfly>(values[-static_cast<int>(i)]);
            checkedLength += array->publicLength();
        } else
            checkedLength += 1U;
    }

    if (checkedLength.hasOverflowed() || checkedLength > maxArguments) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return 0;
    }

    unsigned length = checkedLength;
    CallFrame* calleeFrame = calleeFrameForVarargs(callFrame, numUsedStackSlots, length + 1);
    if (!vm.ensureJSStackCapacityFor(calleeFrame->registers())) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return 0;
    }

    return length;
}
WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

static bool NEVER_INLINE loadTypedArrayVarargs(JSCell* cell, JSValue* firstElementDest, uint32_t offset, uint32_t length)
{
    switch (cell->type()) {
#define JSC_LOAD_VARARGS_TYPED_ARRAY_CASE(name) \
    case name##ArrayType: { \
        if constexpr (!JS##name##Array::Adaptor::canConvertToJSQuickly) \
            return false; \
        else { \
            auto* typedArray = uncheckedDowncast<JS##name##Array>(cell); \
            uint64_t arrayLength = typedArray->length(); \
            uint64_t inBounds = arrayLength > offset ? std::min<uint64_t>(length, arrayLength - offset) : 0; \
            uint64_t i = 0; \
            for (; i < inBounds; ++i) \
                firstElementDest[i] = typedArray->getIndexQuickly(i + offset); \
            for (; i < length; ++i) \
                firstElementDest[i] = jsUndefined(); \
            return true; \
        } \
    }
        FOR_EACH_TYPED_ARRAY_TYPE_EXCLUDING_DATA_VIEW(JSC_LOAD_VARARGS_TYPED_ARRAY_CASE)
#undef JSC_LOAD_VARARGS_TYPED_ARRAY_CASE
    default:
        return false;
    }
}

void loadVarargs(JSGlobalObject* globalObject, JSValue* firstElementDest, JSValue arguments, uint32_t offset, uint32_t length)
{
    if (!arguments.isCell()) [[unlikely]]
        return;
    if (!length)
        return;

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSCell* cell = arguments.asCell();

    switch (cell->type()) {
    case DirectArgumentsType:
        scope.release();
        uncheckedDowncast<DirectArguments>(cell)->copyToArguments(globalObject, firstElementDest, offset, length);
        return;
    case ScopedArgumentsType:
        scope.release();
        uncheckedDowncast<ScopedArguments>(cell)->copyToArguments(globalObject, firstElementDest, offset, length);
        return;
    case ClonedArgumentsType:
        scope.release();
        uncheckedDowncast<ClonedArguments>(cell)->copyToArguments(globalObject, firstElementDest, offset, length);
        return;
    case JSCellButterflyType:
        scope.release();
        uncheckedDowncast<JSCellButterfly>(cell)->copyToArguments(globalObject, firstElementDest, offset, length);
        return;
    default: {
        ASSERT(arguments.isObject());
        JSObject* object = uncheckedDowncast<JSObject>(cell);
        if (isJSArray(object)) {
            scope.release();
            uncheckedDowncast<JSArray>(object)->copyToArguments(globalObject, firstElementDest, offset, length);
            return;
        }
        if (loadTypedArrayVarargs(cell, firstElementDest, offset, length))
            return;
        unsigned i;
        for (i = 0; i < length && object->canGetIndexQuickly(i + offset); ++i)
            firstElementDest[i] = object->getIndexQuickly(i + offset);
        for (; i < length; ++i) {
            JSValue value = object->get(globalObject, i + offset);
            RETURN_IF_EXCEPTION(scope, void());
            firstElementDest[i] = value;
        }
        return;
    }
    }
}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

void setupVarargsFrame(JSGlobalObject* globalObject, CallFrame* callFrame, CallFrame* newCallFrame, JSValue arguments, uint32_t offset, uint32_t length)
{
    VirtualRegister calleeFrameOffset(newCallFrame - callFrame);
    
    loadVarargs(
        globalObject,
        std::bit_cast<JSValue*>(&callFrame->r(calleeFrameOffset + CallFrame::argumentOffset(0))),
        arguments, offset, length);
    
    newCallFrame->setArgumentCountIncludingThis(length + 1);
}

void setupVarargsFrameAndSetThis(JSGlobalObject* globalObject, CallFrame* callFrame, CallFrame* newCallFrame, JSValue thisValue, JSValue arguments, uint32_t firstVarArgOffset, uint32_t length)
{
    setupVarargsFrame(globalObject, callFrame, newCallFrame, arguments, firstVarArgOffset, length);
    newCallFrame->setThisValue(thisValue);
}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN
void setupVarargsFrameWithSpread(JSGlobalObject* globalObject, CallFrame* callFrame, CallFrame* newCallFrame, JSValue* values, unsigned argc, const BitVector& bitVector, unsigned length)
{
    VirtualRegister calleeFrameOffset(newCallFrame - callFrame);
    JSValue* dest = std::bit_cast<JSValue*>(&callFrame->r(calleeFrameOffset + CallFrame::argumentOffset(0)));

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

    newCallFrame->setArgumentCountIncludingThis(length + 1);
}
WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

void setupVarargsFrameWithSpreadAndSetThis(JSGlobalObject* globalObject, CallFrame* callFrame, CallFrame* newCallFrame, JSValue thisValue, JSValue* values, unsigned argc, const BitVector& bitVector, unsigned length)
{
    setupVarargsFrameWithSpread(globalObject, callFrame, newCallFrame, values, argc, bitVector, length);
    newCallFrame->setThisValue(thisValue);
}

// A buffer slot is a spread iff it is a JSCellButterfly (user values never are), so no bitVector.
WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN
unsigned sizeFrameForVarargsWithSpreadBuffer(JSGlobalObject* globalObject, CallFrame* callFrame, VM& vm, JSValue* buffer, unsigned argc, unsigned numUsedStackSlots)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    ActiveScratchBufferScope activeScratchBufferScope(ScratchBuffer::fromData(buffer), argc);

    CheckedUint32 checkedLength = 0;
    for (unsigned i = 0; i < argc; ++i) {
        if (JSCellButterfly* array = dynamicDowncast<JSCellButterfly>(buffer[i]))
            checkedLength += array->publicLength();
        else
            checkedLength += 1U;
    }

    if (checkedLength.hasOverflowed() || checkedLength > maxArguments) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return 0;
    }

    unsigned length = checkedLength;
    CallFrame* calleeFrame = calleeFrameForVarargs(callFrame, numUsedStackSlots, length + 1);
    if (!vm.ensureJSStackCapacityFor(calleeFrame->registers())) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return 0;
    }

    return length;
}

void setupVarargsFrameWithSpreadBuffer(JSGlobalObject* globalObject, CallFrame* callFrame, CallFrame* newCallFrame, JSValue* buffer, unsigned argc, unsigned length)
{
    ActiveScratchBufferScope activeScratchBufferScope(ScratchBuffer::fromData(buffer), argc);
    VirtualRegister calleeFrameOffset(newCallFrame - callFrame);
    JSValue* dest = std::bit_cast<JSValue*>(&callFrame->r(calleeFrameOffset + CallFrame::argumentOffset(0)));

    for (unsigned i = 0; i < argc; ++i) {
        JSValue value = buffer[i];
        if (JSCellButterfly* array = dynamicDowncast<JSCellButterfly>(value)) {
            unsigned n = array->publicLength();
            array->copyToArguments(globalObject, dest, 0, n);
            dest += n;
        } else
            *dest++ = value;
    }

    newCallFrame->setArgumentCountIncludingThis(length + 1);
}
WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

void setupForwardArgumentsFrame(JSGlobalObject*, CallFrame* execCaller, CallFrame* execCallee, uint32_t length)
{
    ASSERT(length == execCaller->argumentCount());
    unsigned offset = execCaller->argumentOffset(0) * sizeof(Register);
WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN
    memcpy(reinterpret_cast<char*>(execCallee) + offset, reinterpret_cast<char*>(execCaller) + offset, length * sizeof(Register));
WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
    execCallee->setArgumentCountIncludingThis(length + 1);
}

void setupForwardArgumentsFrameAndSetThis(JSGlobalObject* globalObject, CallFrame* execCaller, CallFrame* execCallee, JSValue thisValue, uint32_t length)
{
    setupForwardArgumentsFrame(globalObject, execCaller, execCallee, length);
    execCallee->setThisValue(thisValue);
}

Interpreter::Interpreter()
{
#if ASSERT_ENABLED
    static std::once_flag assertOnceKey;
    std::call_once(assertOnceKey, [] {
        // The handlers that LLInt::initialize() installs under useAOT have no embedded OpcodeID.
        if (g_jscConfig.vmEntryDisallowed || Options::runsCompiledImage())
            return;
        for (unsigned i = 0; i < NUMBER_OF_BYTECODE_IDS; ++i) {
            OpcodeID opcodeID = static_cast<OpcodeID>(i);
            RELEASE_ASSERT(getOpcodeID(getOpcode(opcodeID)) == opcodeID);
        }
    });
#endif // ASSERT_ENABLED
}

Interpreter::~Interpreter() = default;

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

#if ENABLE(COMPUTED_GOTO_OPCODES)
#if !ENABLE(LLINT_EMBEDDED_OPCODE_ID) || ASSERT_ENABLED
HashMap<Opcode, OpcodeID>& Interpreter::opcodeIDTable()
{
    static NeverDestroyed<HashMap<Opcode, OpcodeID>> opcodeIDTable = [] {
        HashMap<Opcode, OpcodeID> table;
        const Opcode* opcodeTable = LLInt::opcodeMap();
        for (unsigned i = 0; i < NUMBER_OF_BYTECODE_IDS; ++i)
            table.add(opcodeTable[i], static_cast<OpcodeID>(i));
        return table;
    }();

    return opcodeIDTable;
}
#endif // !ENABLE(LLINT_EMBEDDED_OPCODE_ID) || ASSERT_ENABLED
#endif // ENABLE(COMPUTED_GOTO_OPCODES)

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#if ASSERT_ENABLED
bool Interpreter::isOpcode(Opcode opcode)
{
#if ENABLE(COMPUTED_GOTO_OPCODES)
    return opcode != HashTraits<Opcode>::emptyValue()
        && !HashTraits<Opcode>::isDeletedValue(opcode)
        && opcodeIDTable().contains(opcode);
#else
    return opcode >= 0 && opcode <= op_bitnot;
#endif
}
#endif // ASSERT_ENABLED

void Interpreter::appendAsyncStackFrame(VM& vm, JSCell* owner, Vector<StackFrame>& results, JSAsyncFunctionGenerator* currentGenerator)
{
    auto computeBytecodeIndex = [&](CodeBlock* codeBlock, JSAsyncFunctionGenerator* generator) -> BytecodeIndex {
        BytecodeIndex bytecodeIndex(0);
        JSValue stateValue = generator->internalField(static_cast<unsigned>(JSAsyncFunctionGenerator::Field::State)).get();
        if (stateValue.isInt32()) {
            int32_t state = stateValue.asInt32();
            size_t numberOfJumpTables = codeBlock->numberOfUnlinkedSwitchJumpTables();
            if (state > 0 && numberOfJumpTables > 0) {
                size_t lastTableIndex = numberOfJumpTables - 1;
                const UnlinkedSimpleJumpTable& jumpTable = codeBlock->unlinkedSwitchJumpTable(lastTableIndex);
                int32_t offset = jumpTable.offsetForValue(state);
                if (offset)
                    bytecodeIndex = BytecodeIndex(offset);
            }
        }
        return bytecodeIndex;
    };

    JSValue nextValue = currentGenerator->internalField(static_cast<unsigned>(JSAsyncFunctionGenerator::Field::Next)).get();
    JSFunction* asyncFunction = dynamicDowncast<JSFunction>(nextValue);
    if (asyncFunction && !asyncFunction->isHostOrPrivateBuiltinFunction()) {
        if (FunctionExecutable* executable = asyncFunction->jsExecutable()) {
            // If a CodeBlock doesn't already exist, the stack trace will only show the filename and won't show line column
            if (CodeBlock* codeBlock = executable->codeBlockForCall()) {
                BytecodeIndex bytecodeIndex = computeBytecodeIndex(codeBlock, currentGenerator);
                results.append(StackFrame(vm, owner, asyncFunction, codeBlock, bytecodeIndex, /* isAsyncFrame */ true));
            } else
                results.append(StackFrame(vm, owner, asyncFunction, /* isAsyncFrame */ true));
        }
    }
}

void Interpreter::appendAsyncStackFrame(VM& vm, JSCell* owner, Vector<StackFrame>& results, JSCell* awaiter)
{
    if (auto* generator = dynamicDowncast<JSAsyncFunctionGenerator>(awaiter)) {
        appendAsyncStackFrame(vm, owner, results, generator);
        return;
    }
#if ENABLE(AOT)
    AOT::appendSuspendedAsyncFunction(vm, owner, results, awaiter);
#endif
}

JSCell* Interpreter::asyncFunctionIn(JSValue context)
{
    if (!context || !context.isCell())
        return nullptr;
    JSCell* cell = context.asCell();
    if (dynamicDowncast<JSAsyncFunctionGenerator>(cell))
        return cell;
#if ENABLE(AOT)
    if (AOT::isSuspendedAsyncFunction(cell))
        return cell;
#endif
    return nullptr;
}

JSPromise* Interpreter::asyncFunctionPromise(JSCell* awaiter)
{
    if (auto* generator = dynamicDowncast<JSAsyncFunctionGenerator>(awaiter)) {
        JSValue context = generator->internalField(static_cast<unsigned>(JSAsyncFunctionGenerator::Field::Context)).get();
        return context ? dynamicDowncast<JSPromise>(context) : nullptr;
    }
#if ENABLE(AOT)
    return AOT::asyncFunctionPromise(awaiter);
#else
    return nullptr;
#endif
}

JSCell* Interpreter::appendDirectAsyncCallers(VM& vm, JSCell* owner, Vector<StackFrame>& results, JSCell* awaiter, size_t maxStackSize)
{
    if (dynamicDowncast<JSAsyncFunctionGenerator>(awaiter))
        return awaiter;
#if ENABLE(AOT)
    return AOT::appendDirectAsyncCallers(vm, owner, results, awaiter, maxStackSize);
#else
    UNUSED_PARAM(vm);
    UNUSED_PARAM(owner);
    UNUSED_PARAM(results);
    UNUSED_PARAM(maxStackSize);
    return awaiter;
#endif
}

template<typename IsFirstVisitOfPromise, typename IsFirstVisitOfCombinator>
static ALWAYS_INLINE JSCell* findAsyncCallerOf(JSCell* awaiter, const IsFirstVisitOfPromise& isFirstVisitOfPromise, const IsFirstVisitOfCombinator& isFirstVisitOfCombinator)
{
    auto getContextValueFromPromise = [&](JSPromise* promise) -> JSValue {
        if (!promise)
            return { };
        JSValue context = promise->asyncStackTraceContext();
#if USE(BUN_JSC_ADDITIONS)
        // JSPromise::resolveWithInternalMicrotaskForAsyncAwait stores
        // InternalFieldTuple(context, asyncContext) when ALS is active.
        if (context) {
            if (auto* tuple = dynamicDowncast<InternalFieldTuple>(context))
                return tuple->getInternalField(0);
        }
#endif
        return context;
    };

    JSPromise* awaitedPromise = Interpreter::asyncFunctionPromise(awaiter);
    if (!awaitedPromise || !isFirstVisitOfPromise(awaitedPromise))
        return nullptr;
    JSValue promiseContext = getContextValueFromPromise(awaitedPromise);

    if (!promiseContext)
        return nullptr;

    // handle simple `await`
    if (auto* generator = Interpreter::asyncFunctionIn(promiseContext))
        return generator;

    if (!promiseContext.isCell() || !isFirstVisitOfCombinator(promiseContext.asCell()))
        return nullptr;

    // handle `Promise.all`, `Promise.allSettled`, and `Promise.any`
    if (auto* globalContext = dynamicDowncast<JSPromiseCombinatorsGlobalContext>(promiseContext)) {
        JSValue promiseValue = globalContext->promise();
        ASSERT(promiseValue);
        if (auto* promise = dynamicDowncast<JSPromise>(promiseValue)) {
            if (JSValue promiseContext = getContextValueFromPromise(promise)) {
                if (auto* generator = Interpreter::asyncFunctionIn(promiseContext))
                    return generator;
            }
        }
    }

    // handle and `Promise.race`
    if (auto* contextPromise = dynamicDowncast<JSPromise>(promiseContext)) {
        if (JSValue parentContext = getContextValueFromPromise(contextPromise)) {
            if (auto* generator = Interpreter::asyncFunctionIn(parentContext))
                return generator;
        }
    }

    return nullptr;
}

JSCell* Interpreter::findAsyncCaller(JSCell* awaiter)
{
    auto isFirstVisit = [](JSCell*) { return true; };
    return findAsyncCallerOf(awaiter, isFirstVisit, isFirstVisit);
}

void Interpreter::getAsyncStackTrace(JSCell* owner, Vector<StackFrame>& results, JSCell* awaiter, size_t maxStackSize)
{
    RELEASE_ASSERT(Options::useAsyncStackTrace());
    ASSERT(awaiter);

    AssertNoGC assertNoGC;

    VM& vm = this->vm();

    SmallSet<JSCell*> visitedCombinators;
    SmallSet<JSCell*> visitedPromises;
    auto getParentGenerator = [&](JSCell* awaiter) -> JSCell* {
        auto isFirstVisitOfPromise = [&](JSCell* promise) { return visitedPromises.add(promise).isNewEntry; };
        auto isFirstVisitOfCombinator = [&](JSCell* combinator) { return visitedCombinators.add(combinator).isNewEntry; };
        return findAsyncCallerOf(awaiter, isFirstVisitOfPromise, isFirstVisitOfCombinator);
    };

    auto next = [&](JSCell* current) -> JSCell* {
        JSCell* last = appendDirectAsyncCallers(vm, owner, results, current, maxStackSize);
        return last ? getParentGenerator(last) : nullptr;
    };
    JSCell* currentGenerator = next(awaiter);
    while (currentGenerator && results.size() < maxStackSize) {
        appendAsyncStackFrame(vm, owner, results, currentGenerator);
        currentGenerator = next(currentGenerator);
    }
    if (results.size() > maxStackSize)
        results.shrink(maxStackSize);
}

void Interpreter::getAsyncStackTrace(JSCell* owner, Vector<StackFrame>& results, JSAsyncFunctionGenerator* generator, size_t maxStackSize)
{
    RELEASE_ASSERT(Options::useAsyncStackTrace());
    ASSERT(generator);

    AssertNoGC assertNoGC;

    VM& vm = this->vm();

    auto getContextValueFromPromise = [&](JSPromise* promise) -> JSValue {
        if (!promise)
            return { };
        JSValue context = promise->asyncStackTraceContext();
#if USE(BUN_JSC_ADDITIONS)
        // JSPromise::resolveWithInternalMicrotaskForAsyncAwait stores
        // InternalFieldTuple(context, asyncContext) when ALS is active.
        if (context) {
            if (auto* tuple = dynamicDowncast<InternalFieldTuple>(context))
                return tuple->getInternalField(0);
        }
#endif
        return context;
    };

    SmallSet<JSCell*> visitedCombinators;
    auto getParentGenerator = [&](JSAsyncFunctionGenerator* gen) ALWAYS_INLINE_LAMBDA -> JSAsyncFunctionGenerator* {
        JSValue generatorContext = gen->internalField(static_cast<unsigned>(JSAsyncFunctionGenerator::Field::Context)).get();
        ASSERT(generatorContext);
        JSPromise* awaitedPromise = dynamicDowncast<JSPromise>(generatorContext);
        JSValue promiseContext = getContextValueFromPromise(awaitedPromise);

        if (!promiseContext)
            return nullptr;

        // handle simple `await`
        if (auto* generator = dynamicDowncast<JSAsyncFunctionGenerator>(promiseContext))
            return generator;

        if (!promiseContext.isCell() || !visitedCombinators.add(promiseContext.asCell()).isNewEntry)
            return nullptr;

        // handle `Promise.all`, `Promise.allSettled`, and `Promise.any`
        if (auto* globalContext = dynamicDowncast<JSPromiseCombinatorsGlobalContext>(promiseContext)) {
            JSValue promiseValue = globalContext->promise();
            ASSERT(promiseValue);
            if (auto* promise = dynamicDowncast<JSPromise>(promiseValue)) {
                if (JSValue promiseContext = getContextValueFromPromise(promise)) {
                    if (auto* generator = dynamicDowncast<JSAsyncFunctionGenerator>(promiseContext))
                        return generator;
                }
            }
        }

        // handle and `Promise.race`
        if (auto* contextPromise = dynamicDowncast<JSPromise>(promiseContext)) {
            if (JSValue parentContext = getContextValueFromPromise(contextPromise)) {
                if (auto* generator = dynamicDowncast<JSAsyncFunctionGenerator>(parentContext))
                    return generator;
            }
        }

        return nullptr;
    };

    JSAsyncFunctionGenerator* currentGenerator = getParentGenerator(generator);
    while (currentGenerator && results.size() < maxStackSize) {
        JSValue nextValue = currentGenerator->internalField(static_cast<unsigned>(JSAsyncFunctionGenerator::Field::Next)).get();
        JSFunction* asyncFunction = dynamicDowncast<JSFunction>(nextValue);
        if (asyncFunction && !asyncFunction->isHostOrPrivateBuiltinFunction()) {
            if (FunctionExecutable* executable = asyncFunction->jsExecutable()) {
                // If a CodeBlock doesn't already exist, the stack trace will only show the filename and won't show line column
                if (CodeBlock* codeBlock = executable->codeBlockForCall()) {
                    BytecodeIndex bytecodeIndex = currentGenerator->resumeBytecodeIndex(*codeBlock).value_or(BytecodeIndex(0));
                    results.append(StackFrame(vm, owner, asyncFunction, codeBlock, bytecodeIndex, /* isAsyncFrame */ true));
                } else
                    results.append(StackFrame(vm, owner, asyncFunction, /* isAsyncFrame */ true));
            }
        }
        currentGenerator = getParentGenerator(currentGenerator);
    }
}

void Interpreter::getStackTrace(JSCell* owner, Vector<StackFrame>& results, size_t framesToSkip, size_t maxStackSize, JSCell* caller, JSCell* ownerOfCallLinkInfo, CallLinkInfo* callLinkInfo, const StackFrameFilter* filter)
{
    AssertNoGC assertNoGC;
    VM& vm = this->vm();
    CallFrame* callFrame = vm.topCallFrame;
    if (!callFrame || !maxStackSize)
        return;

    size_t skippedFrames = 0;

    auto isImplementationVisibilityPrivate = [&](CodeBlock* codeBlock) {
        if (auto* executable = codeBlock->ownerExecutable())
            return executable->implementationVisibility() != ImplementationVisibility::Public;
        return false;
    };

    // This is OK since we never cause GC inside it (see AssertNoGC).
    auto appendFrame = [&](CodeBlock* codeBlock, BytecodeIndex bytecodeIndex) {
        if (results.size() >= maxStackSize)
            return IterationStatus::Done;

        if (skippedFrames < framesToSkip) {
            skippedFrames++;
            return IterationStatus::Continue;
        }
        if (isImplementationVisibilityPrivate(codeBlock))
            return IterationStatus::Continue;

        results.append(StackFrame(vm, owner, codeBlock, bytecodeIndex));
        return IterationStatus::Continue;
    };

    if (!caller && ownerOfCallLinkInfo && callLinkInfo && callLinkInfo->isTailCall()) {
        // Reconstruct the top frame from CallLinkInfo*
        CodeBlock* codeBlock = dynamicDowncast<CodeBlock>(ownerOfCallLinkInfo);
        if (codeBlock) {
            CodeOrigin codeOrigin = callLinkInfo->codeOrigin();
            if (codeOrigin.inlineCallFrame()) {
                for (auto currentCodeOrigin = &codeOrigin; currentCodeOrigin && currentCodeOrigin->inlineCallFrame(); currentCodeOrigin = currentCodeOrigin->inlineCallFrame()->getCallerSkippingTailCalls()) {
                    if (appendFrame(baselineCodeBlockForInlineCallFrame(currentCodeOrigin->inlineCallFrame()), currentCodeOrigin->bytecodeIndex()) == IterationStatus::Done)
                        return;
                }
            } else
                if (appendFrame(codeBlock, codeOrigin.bytecodeIndex())  == IterationStatus::Done)
                    return;
        }
    }

#if ENABLE(AOT)
    if (vm.hasCompiledCode()) [[unlikely]] {
        if (skippedFrames < framesToSkip && vm.aotState().importFrameInLoader == callFrame) [[unlikely]]
            ++skippedFrames;
        if (caller || !AOT::tryGetStackTrace(vm, owner, results, framesToSkip - skippedFrames, maxStackSize, filter))
            appendStackTrace(owner, results, { .callFrame = callFrame, .framesToSkip = framesToSkip - skippedFrames, .caller = caller, .filter = filter }, maxStackSize);
        return;
    }
#endif

    bool foundCaller = !caller;
    JSAsyncFunctionGenerator* asyncStackTraceOriginGenerator = nullptr;
    size_t asyncStackTraceInsertPos = 0;
    EntryFrame* previousEntryFrame = nullptr;
    size_t previousEntryFrameStackTraceInsertPos = 0;
    auto updateAsyncStackTraceOriginGenerator = [&]() -> void {
        ASSERT(Options::useAsyncStackTrace());
        auto* record = vmEntryRecord(previousEntryFrame);
        if (record->m_context) {
            if (auto* generator = dynamicDowncast<JSAsyncFunctionGenerator>(record->m_context)) {
                asyncStackTraceOriginGenerator = generator;
                asyncStackTraceInsertPos = previousEntryFrameStackTraceInsertPos;
            }
        }
    };

    auto appendIfWanted = [&](StackFrame&& frame) ALWAYS_INLINE_LAMBDA {
        if (!filter || (*filter)(frame)) [[likely]]
            results.append(WTF::move(frame));
    };

    StackVisitor::visitWithoutCompiledFrames(callFrame, vm, [&] (StackVisitor& visitor) ALWAYS_INLINE_LAMBDA {
        if (results.size() >= maxStackSize)
            return IterationStatus::Done;

        if (skippedFrames < framesToSkip) {
            skippedFrames++;
            return IterationStatus::Continue;
        }

        if (!foundCaller) {
            if (!visitor->callee().isNativeCallee() && visitor->callee().asCell() == caller)
                foundCaller = true;
            skippedFrames++;
            return IterationStatus::Continue;
        }

        auto* currentEntryFrame = visitor->entryFrame();
        if (Options::useAsyncStackTrace()) {
            if (currentEntryFrame != previousEntryFrame && previousEntryFrame)
                updateAsyncStackTraceOriginGenerator();
        }

        if (!visitor->isImplementationVisibilityPrivate()) {
            if (visitor->isNativeCalleeFrame()) {
                auto* nativeCallee = visitor->callee().asNativeCallee();
                switch (nativeCallee->category()) {
                case NativeCallee::Category::Wasm: {
                    appendIfWanted(StackFrame(visitor->wasmFunctionIndexOrName(), visitor->wasmFunctionIndex()));
                    break;
                }
                case NativeCallee::Category::InlineCache: {
                    break;
                }
                }
#if USE(ALLOW_LINE_AND_COLUMN_NUMBER_IN_BUILTINS)
            } else if (!!visitor->codeBlock())
#else
            } else if (!!visitor->codeBlock() && !visitor->codeBlock()->unlinkedCodeBlock()->isBuiltinFunction())
#endif
                appendIfWanted(StackFrame(vm, owner, visitor->callee().asCell(), visitor->codeBlock(), visitor->bytecodeIndex()));
            else
                appendIfWanted(StackFrame(vm, owner, visitor->callee().asCell()));

            previousEntryFrame = currentEntryFrame;
            previousEntryFrameStackTraceInsertPos = results.size();
        }
        return IterationStatus::Continue;
    });

#if USE(BUN_JSC_ADDITIONS)
    // Add the single async frame if it exists and we have space
    if (maxStackSize > results.size()) {
        const auto& appender = vm.onAppendStackTrace();
        if (appender)
            appender(vm, owner, results, maxStackSize - results.size());
    }
#endif

    if (Options::useAsyncStackTrace()) {
        // Check if the last entry frame had a generator context
        // that wasn't captured during stack traversal (e.g. TLA)
        if (!asyncStackTraceOriginGenerator && previousEntryFrame)
            updateAsyncStackTraceOriginGenerator();
        if (asyncStackTraceOriginGenerator) {
            Vector<StackFrame> asyncFrames;
            getAsyncStackTrace(owner, asyncFrames, asyncStackTraceOriginGenerator, maxStackSize);
            if (!asyncFrames.isEmpty())
                results.insertVector(asyncStackTraceInsertPos, asyncFrames);
        }
    }
}

void Interpreter::appendStackTrace(JSCell* owner, Vector<StackFrame>& results, const StackTraceStart& start, size_t maxStackSize)
{
    AssertNoGC assertNoGC;
    VM& vm = this->vm();

    ASSERT(start.numberOfFramesAbove <= maxStackSize);
    size_t maxResultsSize = maxStackSize - start.numberOfFramesAbove;
    size_t skippedFrames = 0;
    size_t framesToSkip = start.framesToSkip;
    JSCell* caller = start.caller;
    bool foundCaller = !caller;
    JSCell* asyncStackTraceOriginGenerator = nullptr;
    size_t asyncStackTraceInsertPos = 0;
    EntryFrame* previousEntryFrame = start.entryFrameOfFramesAbove;
    size_t previousEntryFrameStackTraceInsertPos = results.size();
    EntryFrame* entryFrameWhoseContextWaits = nullptr;
    auto updateAsyncStackTraceOriginGenerator = [&]() -> void {
        ASSERT(Options::useAsyncStackTrace());
        if (previousEntryFrame == entryFrameWhoseContextWaits)
            return;
        if (JSCell* awaiter = asyncFunctionIn(vmEntryRecord(previousEntryFrame)->m_context)) {
            asyncStackTraceOriginGenerator = awaiter;
            asyncStackTraceInsertPos = previousEntryFrameStackTraceInsertPos;
        }
    };

    auto appendIfWanted = [&](StackFrame&& frame) ALWAYS_INLINE_LAMBDA {
        if (!start.filter || (*start.filter)(frame)) [[likely]]
            results.append(WTF::move(frame));
    };

#if ENABLE(AOT)
    bool listsEachRunAtOnce = !start.compiledFramesBelow;
    AOT::ShownFrameFilter shownFrameFilter(!!start.compiledFrameExit);
    auto appendCompiledFrames = [&] (StackVisitor& visitor) {
        EntryFrame* currentEntryFrame = visitor->entryFrame();
        AOT::RunListing listing { maxResultsSize, framesToSkip - std::min(skippedFrames, framesToSkip), foundCaller ? nullptr : caller, start.filter };
        IterationStatus status = AOT::appendShownFramesOfRun(vm, visitor.compiledFrames(), shownFrameFilter, results, listing);
        skippedFrames = framesToSkip - listing.framesToSkip;
        foundCaller = !listing.caller;
        if (listing.hasReachedFrame && Options::useAsyncStackTrace() && currentEntryFrame != previousEntryFrame && previousEntryFrame)
            updateAsyncStackTraceOriginGenerator();
        if (listing.hasListedFrame) {
            if (listing.isAboveFramesThatWait && Options::useAsyncStackTrace())
                entryFrameWhoseContextWaits = currentEntryFrame;
            previousEntryFrame = currentEntryFrame;
            previousEntryFrameStackTraceInsertPos = results.size();
        }
        return status;
    };
#endif

    auto appendFrame = [&] (StackVisitor& visitor) ALWAYS_INLINE_LAMBDA {
#if ENABLE(AOT)
        if (listsEachRunAtOnce) {
            if (visitor->isCompiledFrame())
                return appendCompiledFrames(visitor);
            shownFrameFilter = AOT::ShownFrameFilter(true);
        }
#endif
        if (results.size() >= maxResultsSize)
            return IterationStatus::Done;

        if (skippedFrames < framesToSkip) {
            skippedFrames++;
            return IterationStatus::Continue;
        }

        if (!foundCaller) {
            if (visitor->isFrameOf(caller))
                foundCaller = true;
            skippedFrames++;
            return IterationStatus::Continue;
        }

        auto* currentEntryFrame = visitor->entryFrame();
        if (Options::useAsyncStackTrace()) {
            if (currentEntryFrame != previousEntryFrame && previousEntryFrame)
                updateAsyncStackTraceOriginGenerator();
        }

#if ENABLE(AOT)
        if (void* stackPointerOfImport = vm.aotState().stackPointerOfImport; stackPointerOfImport && visitor->callFrame() >= stackPointerOfImport) [[unlikely]]
            return IterationStatus::Done;
        if (start.compiledFramesBelow && visitor->isCompiledFrame()) {
            if (!asyncStackTraceOriginGenerator)
                start.compiledFramesBelow->emplace(visitor.compiledFrames());
            return IterationStatus::Done;
        }
        if (auto classFrame = AOT::tryGetClassCallWithoutNewFrame(vm, visitor->callFrame())) [[unlikely]] {
            appendIfWanted(StackFrame(*classFrame));
            previousEntryFrame = currentEntryFrame;
            previousEntryFrameStackTraceInsertPos = results.size();
            return IterationStatus::Continue;
        }
#endif

        if (!visitor->isImplementationVisibilityPrivate()) {
            if (visitor->isNativeCalleeFrame()) {
                auto* nativeCallee = visitor->callee().asNativeCallee();
                switch (nativeCallee->category()) {
                case NativeCallee::Category::Wasm: {
                    appendIfWanted(StackFrame(visitor->wasmFunctionIndexOrName(), visitor->wasmFunctionIndex()));
                    break;
                }
                case NativeCallee::Category::InlineCache: {
                    break;
                }
                }
#if USE(ALLOW_LINE_AND_COLUMN_NUMBER_IN_BUILTINS)
            } else if (!!visitor->codeBlock())
#else
            } else if (!!visitor->codeBlock() && !visitor->codeBlock()->unlinkedCodeBlock()->isBuiltinFunction())
#endif
                appendIfWanted(StackFrame(vm, owner, visitor->callee().asCell(), visitor->codeBlock(), visitor->bytecodeIndex()));
            else
                appendIfWanted(StackFrame(vm, owner, visitor->callee().asCell()));

            previousEntryFrame = currentEntryFrame;
            previousEntryFrameStackTraceInsertPos = results.size();
        }
        return IterationStatus::Continue;
    };
#if ENABLE(AOT)
    auto compiledFrameVisit = listsEachRunAtOnce ? StackVisitor::CompiledFrameVisit::EachRunOnce : StackVisitor::CompiledFrameVisit::ShownFramesAndCalledBuiltins;
    if (start.compiledFrameExit) {
        if (start.compiledFrameExit->callFrame)
            StackVisitor::visitFrom(vm, *start.compiledFrameExit, appendFrame, compiledFrameVisit);
    } else if (start.callFrame)
        StackVisitor::visitWithCompiledFrames(start.callFrame, vm, appendFrame, false, compiledFrameVisit);
#else
    StackVisitor::visit(start.callFrame, vm, appendFrame);
#endif

#if ENABLE(AOT)
    if (start.compiledFramesBelow)
        return;
#endif

#if USE(BUN_JSC_ADDITIONS)
    // Add the single async frame if it exists and we have space
    if (maxResultsSize > results.size()) {
        const auto& appender = vm.onAppendStackTrace();
        if (appender)
            appender(vm, owner, results, maxResultsSize - results.size());
    }
#endif

    if (Options::useAsyncStackTrace()) {
        // Check if the last entry frame had a generator context
        // that wasn't captured during stack traversal (e.g. TLA)
        if (!asyncStackTraceOriginGenerator && previousEntryFrame)
            updateAsyncStackTraceOriginGenerator();
        if (asyncStackTraceOriginGenerator && asyncStackTraceInsertPos == results.size())
            getAsyncStackTrace(owner, results, asyncStackTraceOriginGenerator, maxStackSize < std::numeric_limits<size_t>::max() - results.size() ? results.size() + maxStackSize : std::numeric_limits<size_t>::max());
        else if (asyncStackTraceOriginGenerator) {
            Vector<StackFrame> asyncFrames;
            getAsyncStackTrace(owner, asyncFrames, asyncStackTraceOriginGenerator, maxStackSize);
            if (!asyncFrames.isEmpty())
                results.insertVector(asyncStackTraceInsertPos, asyncFrames);
        }
    }
}

String Interpreter::stackTraceAsString(VM& vm, const Vector<StackFrame>& stackTrace)
{
    static constexpr unsigned expectedLengthOfFrame = 96;
    StringBuilder builder;
    builder.reserveCapacity(std::min<size_t>(stackTrace.size() * expectedLengthOfFrame, String::MaxLength));
    for (unsigned i = 0; i < stackTrace.size(); i++) {
        stackTrace[i].appendTo(vm, builder);
        if (i != stackTrace.size() - 1)
            builder.append('\n');
    }
    return WTF::move(builder).toString();
}

ALWAYS_INLINE static HandlerInfo* findExceptionHandler(StackVisitor& visitor, CodeBlock* codeBlock, RequiredHandler requiredHandler)
{
    ASSERT(codeBlock);
#if ENABLE(DFG_JIT)
    ASSERT(!visitor->isInlinedDFGFrame());
#endif

    CallFrame* callFrame = visitor->callFrame();
    unsigned exceptionHandlerIndex;
    if (JSC::JITCode::isOptimizingJIT(codeBlock->jitType()))
        exceptionHandlerIndex = callFrame->callSiteIndex().bits();
    else
        exceptionHandlerIndex = callFrame->bytecodeIndex().offset();

    return codeBlock->handlerForIndex(exceptionHandlerIndex, requiredHandler);
}

class GetCatchHandlerFunctor {
public:
    GetCatchHandlerFunctor()
        : m_handler(nullptr)
    {
    }

    HandlerInfo* handler() { return m_handler; }

    IterationStatus operator()(StackVisitor& visitor) const
    {
        visitor.unwindToMachineCodeBlockFrame();

        CodeBlock* codeBlock = visitor->codeBlock();
        if (!codeBlock)
            return IterationStatus::Continue;

        m_handler = findExceptionHandler(visitor, codeBlock, RequiredHandler::CatchHandler);
        // An optimized handler table can omit in-frame catches. The debugger needs to
        // know whether there is a catch, even when unwinding won't consult that table.
        if (!m_handler && codeBlock->baselineAlternative() != codeBlock)
            m_handler = codeBlock->baselineAlternative()->handlerForBytecodeIndex(visitor->bytecodeIndex(), RequiredHandler::CatchHandler);
        if (m_handler)
            return IterationStatus::Done;

        return IterationStatus::Continue;
    }

private:
    mutable HandlerInfo* m_handler;
};

// Optimized CodeBlocks only record the innermost handler at each call site, and none at all for
// exception checks that jump to an in-frame catch, so consult the bytecode's full handler table.
static std::optional<bool> isCatchingHandlerUserCatchClause(UnlinkedCodeBlock* unlinkedCodeBlock, BytecodeIndex bytecodeIndex)
{
    unsigned offset = bytecodeIndex.offset();
    // Handlers are ordered innermost first.
    for (size_t i = 0; i < unlinkedCodeBlock->numberOfExceptionHandlers(); ++i) {
        auto& handler = unlinkedCodeBlock->exceptionHandler(i);
        if (offset < handler.start || offset >= handler.end)
            continue;
        switch (handler.type()) {
        case HandlerType::Finally:
        case HandlerType::SynthesizedFinally:
            continue;
        case HandlerType::Catch:
            return !unlinkedCodeBlock->isBuiltinFunction();
        case HandlerType::SynthesizedCatch:
            return false;
        }
    }
    return std::nullopt;
}

bool Interpreter::isExceptionCaughtByUserCatchClause()
{
    AssertNoGC assertNoGC;
    VM& vm = this->vm();
    bool result = false;
    StackVisitor::visit(vm.topCallFrame, vm, [&](auto& visitor) ALWAYS_INLINE_LAMBDA {
#if ENABLE(AOT)
        if constexpr (std::remove_reference_t<decltype(visitor)>::visitsCompiledFrames) {
            if (visitor->isCompiledFrame()) {
                result = AOT::isCaughtByCompiledCode(vm, visitor.compiledFrames());
                return IterationStatus::Done;
            }
        }
#endif
        if (visitor->isNativeCalleeFrame())
            return IterationStatus::Done;

        if (CodeBlock* codeBlock = visitor->codeBlock()) {
            if (auto isUserCatchClause = isCatchingHandlerUserCatchClause(codeBlock->unlinkedCodeBlock(), visitor->bytecodeIndex())) {
                result = *isUserCatchClause;
                return IterationStatus::Done;
            }
        } else if (JSC::isRemoteFunction(visitor->callFrame()->jsCallee()))
            return IterationStatus::Done;

        if (visitor->isInlinedDFGFrame())
            return IterationStatus::Continue;
        // Native code reaches JS only through a VM entry, so stopping there means a host frame is
        // only ever visited as the thrower, never as a caller that could catch the throw.
        return visitor->callerIsEntryFrame() ? IterationStatus::Done : IterationStatus::Continue;
    });
    return result;
}

#if ENABLE(AOT)
// Checks the first frame that isExceptionCaughtByUserCatchClause() visits, if it is the interpreter's. The record that an operation of compiled
// code publishes as the top frame is not a CallFrame: its return address is in compiled code, but not after a stub's call of a function.
bool Interpreter::isCaughtByInterpretedTopFrame()
{
    VM& vm = this->vm();
    CallFrame* top = vm.topCallFrame;
    auto compiledCode = AOT::compiledCodeOf(vm);
    const void* returnPC = top->returnPCForInspection();
    if (std::bit_cast<uintptr_t>(returnPC) - std::bit_cast<uintptr_t>(compiledCode.data()) < compiledCode.size() && !AOT::isCallStubReturnSite(vm, returnPC))
        return false;
    if (top->isZombieFrame() || top->isNativeCalleeFrame())
        return false;
    CodeBlock* codeBlock = top->codeBlock();
    return codeBlock && isCatchingHandlerUserCatchClause(codeBlock->unlinkedCodeBlock(), top->bytecodeIndex()).value_or(false);
}
#endif

CatchInfo::CatchInfo(const HandlerInfo* handler, CodeBlock* codeBlock)
{
    m_valid = !!handler;
    if (m_valid) {
        m_type = handler->type();
#if ENABLE(CODE_GENERATION)
        m_nativeCode = handler->nativeCode;
#endif

        // handler->target is meaningless for getting a code offset when catching
        // the exception in a DFG/FTL frame. This bytecode target offset could be
        // something that's in an inlined frame, which means an array access
        // with this bytecode offset in the machine frame is utterly meaningless
        // and can cause an overflow. OSR exit properly exits to handler->target
        // in the proper frame.
        if (!JSC::JITCode::isOptimizingJIT(codeBlock->jitType()))
            m_catchPCForInterpreter = { codeBlock->instructions().at(handler->target).ptr() };
        else
            m_catchPCForInterpreter = { static_cast<JSInstruction*>(nullptr) };
    }
}

#if ENABLE(WEBASSEMBLY)
CatchInfo::CatchInfo(const Wasm::HandlerInfo* handler, const Wasm::Callee* callee)
{
    m_valid = !!handler;
    if (m_valid) {
        m_type = HandlerType::Catch;
#if ENABLE(CODE_GENERATION)
        m_nativeCode = handler->m_nativeCode;
        m_nativeCodeForDispatchAndCatch = nullptr;
#endif
        m_catchPCForInterpreter = { static_cast<JSInstruction*>(nullptr) };
        if (callee->compilationMode() == Wasm::CompilationMode::IPIntMode) {
            m_catchPCForInterpreter = handler->m_target;
            m_catchMetadataPCForInterpreter = handler->m_targetMetadata;
            m_tryDepthForThrow = handler->m_tryDepth;
        } else {
#if ENABLE(JIT)
            CodePtr<ExceptionHandlerPtrTag> runway;
#if ENABLE(WEBASSEMBLY_OMGJIT)
            // Where code comes from an image, nothing generates a thunk.
            if (Options::runsCompiledImage())
                runway = Wasm::CodeInImage::catchRunwayFor(handler->m_nativeCode.untaggedPtr());
#endif
            m_nativeCode = runway ? runway : Wasm::Thunks::singleton().stub(Wasm::catchInWasmThunkGenerator).template retagged<ExceptionHandlerPtrTag>().code();
            m_nativeCodeForDispatchAndCatch = handler->m_nativeCode;
#endif
        }
    }
}
#endif

class UnwindFunctor : UnwindFunctorBase {
public:
    UnwindFunctor(VM& vm, CallFrame*& callFrame, Exception* exception, JSValue thrownValue, CodeBlock*& codeBlock, CatchInfo& handler, JSRemoteFunction*& seenRemoteFunction)
        : UnwindFunctorBase(vm)
        , m_callFrame(callFrame)
        , m_isTermination(vm.isTerminationException(exception))
        , m_codeBlock(codeBlock)
        , m_handler(handler)
        , m_seenRemoteFunction(seenRemoteFunction)
#if ENABLE(WEBASSEMBLY)
    {

        if (!m_isTermination) {
            if (JSWebAssemblyException* wasmException = dynamicDowncast<JSWebAssemblyException>(thrownValue)) {
                m_catchableFromWasm = true;
                callRemovableBody<RemovableFeature::WebAssembly, RemovedFeatureStub::Abort, void>(nullptr, [&] {
                    m_wasmTag = &wasmException->tag();
                    if (m_wasmTag == &Wasm::Tag::jsExceptionTag())
                        exception->tryUnwrapValueForJSTag(m_vm);
                });
            } else if (ErrorInstance* error = dynamicDowncast<ErrorInstance>(thrownValue))
                m_catchableFromWasm = error->isCatchableFromWasm();
            else
                m_catchableFromWasm = true;

        }
    }
#else
    {
        UNUSED_PARAM(thrownValue);
    }
#endif

#if ENABLE(WEBASSEMBLY)
    JSGlobalObject* realmOfJSTagHandler() const { return m_realmOfJSTagHandler; }
#endif

#if ENABLE(AOT)
    NEVER_INLINE IterationStatus unwindCompiledFrames(const AOT::CompiledFrameIterator& frames) const
    {
        m_codeBlock = nullptr;
        AOT::CompiledUnwindResult result = AOT::unwindCompiledFrames(m_vm, frames, *m_vmEntryRecord, m_isTermination);
        switch (result.status) {
        case AOT::CompiledUnwindStatus::FoundHandler:
            m_callFrame = result.handler.framePointer;
            m_handler = CatchInfo(result.handler);
            break;
        case AOT::CompiledUnwindStatus::LeftCompiledCode:
            m_exitFromCompiledCode = result.exit;
            break;
        case AOT::CompiledUnwindStatus::ReachedEntryFrame:
            break;
        }
        return IterationStatus::Done;
    }

    std::optional<AOT::CompiledFrameIterator::Exit> takeExitFromCompiledCode() const { return std::exchange(m_exitFromCompiledCode, std::nullopt); }
#endif

    template<typename Visitor>
    IterationStatus operator()(Visitor& visitor) const
    {
        visitor.unwindToMachineCodeBlockFrame();
        m_callFrame = visitor->callFrame();
#if ENABLE(AOT)
        if constexpr (Visitor::visitsCompiledFrames) {
            if (visitor->isCompiledFrame())
                return unwindCompiledFrames(visitor.compiledFrames());
        }
#endif
        m_codeBlock = visitor->codeBlock();

        m_handler.m_valid = false;
        if (m_codeBlock) {
            if (!m_isTermination) {
                m_handler = { findExceptionHandler(visitor, m_codeBlock, RequiredHandler::AnyHandler), m_codeBlock };
                if (m_handler.m_valid)
                    return IterationStatus::Done;
            }
        }

        CalleeBits callee = visitor->callee();
        if (callee.isNativeCallee()) {
            NativeCallee* nativeCallee = callee.asNativeCallee();
            switch (nativeCallee->category()) {
            case NativeCallee::Category::Wasm: {
#if ENABLE(WEBASSEMBLY)
                bool isFound = callRemovableBody<RemovableFeature::WebAssembly, RemovedFeatureStub::Abort, bool>(nullptr, [&] {
                    if (!m_catchableFromWasm)
                        return false;
                    auto* wasmCallee = uncheckedDowncast<Wasm::Callee>(nativeCallee);
                    if (wasmCallee->hasExceptionHandlers()) {
                        // https://webassembly.github.io/exception-handling/js-api/#create-a-host-function
                        if (!m_wasmTag)
                            m_wasmTag = &Wasm::Tag::jsExceptionTag();
                        JSWebAssemblyInstance* instance = m_callFrame->wasmInstance();
                        unsigned exceptionHandlerIndex = visitor->wasmCallSiteIndex().bits();
                        auto* wasmHandler = wasmCallee->handlerForIndex(*instance, exceptionHandlerIndex, protect(m_wasmTag).get());
                        m_handler = { wasmHandler, wasmCallee };
                        if (m_handler.m_valid) {
                            if (m_wasmTag == &Wasm::Tag::jsExceptionTag())
                                m_realmOfJSTagHandler = instance->realm();
                            m_callFrame->setCallSiteIndex(visitor->wasmCallSiteIndex());
                            return true;
                        }
                    }
                    return false;
                });
                if (isFound)
                    return IterationStatus::Done;
#endif
                break;
            }
            case NativeCallee::Category::InlineCache: {
                break;
            }
            }
        }

        if (!m_callFrame->isNativeCalleeFrame() && JSC::isRemoteFunction(m_callFrame->jsCallee()) && !m_isTermination) {
            // Continue searching for a handler, but mark that a marshalling function was on the stack so that we can
            // translate the exception before jumping to the handler.
            m_seenRemoteFunction = uncheckedDowncast<JSRemoteFunction>(m_callFrame->jsCallee());
#if ENABLE(WEBASSEMBLY)
            m_wasmTag = nullptr;
            m_catchableFromWasm = true;
#endif
        }

        JSGlobalObject* globalObject = m_callFrame->lexicalGlobalObject(m_vm);
        notifyDebuggerOfUnwinding(globalObject, m_callFrame);

        copyCalleeSavesToEntryFrameCalleeSavesBuffer(visitor);

        bool shouldStopUnwinding = visitor->callerIsEntryFrame();
        if (shouldStopUnwinding)
            return IterationStatus::Done;

        return IterationStatus::Continue;
    }

private:
    CallFrame*& m_callFrame;
    bool m_isTermination;
    CodeBlock*& m_codeBlock;
    CatchInfo& m_handler;
    JSRemoteFunction*& m_seenRemoteFunction;

#if ENABLE(WEBASSEMBLY)
    mutable JSGlobalObject* m_realmOfJSTagHandler { nullptr };
    // Kept alive by the exception, or by the process if it is the tag of JavaScript exceptions.
    mutable const Wasm::Tag* m_wasmTag { nullptr };
    mutable bool m_catchableFromWasm { false };
#endif
#if ENABLE(AOT)
    mutable std::optional<AOT::CompiledFrameIterator::Exit> m_exitFromCompiledCode;
#endif
};

// Replace an exception which passes across a marshalling boundary with a TypeError for its handler's global object.
static void sanitizeRemoteFunctionException(VM& vm, JSRemoteFunction* remoteFunction, Exception* exception)
{
    ASSERT(vm.traps().isDeferringTermination());
    auto scope = DECLARE_THROW_SCOPE(vm);
    ASSERT(exception);
    ASSERT(!vm.isTerminationException(exception));

    JSGlobalObject* globalObject = remoteFunction->realm();
    JSValue exceptionValue = exception->value();
    TRY_CLEAR_EXCEPTION(scope, void());

    // Avoid user-observable ToString()
    String exceptionString;
    if (exceptionValue.isPrimitive())
        exceptionString = exceptionValue.toWTFString(globalObject);
    else if (exceptionValue.asCell()->inherits<ErrorInstance>())
        exceptionString = static_cast<ErrorInstance*>(exceptionValue.asCell())->sanitizedMessageString(globalObject);

    TRY_CLEAR_EXCEPTION(scope, void());

    if (exceptionString.length()) {
        throwVMTypeError(globalObject, scope, exceptionString.impl());
        return;
    }

    throwVMTypeError(globalObject, scope);
}

NEVER_INLINE CatchInfo Interpreter::unwind(VM& vm, CallFrame*& callFrame, Exception* exception)
{
    // If we're unwinding the stack due to a regular exception (not a TerminationException), then
    // we want to use a DeferTerminationForAWhile scope. This is because we want to avoid a
    // TerminationException being raised (due to a concurrent termination request) in the middle
    // of unwinding. The unwinding code only checks if we're handling a TerminationException before
    // it starts unwinding and is not expecting this status to change in the middle. Without the
    // DeferTerminationForAWhile scope, control flow may end up in an exception handler, and effectively
    // "catch" the newly raised TerminationException, which should not be catchable.
    //
    // On the other hand, if we're unwinding the stack due to a TerminationException, we do not need
    // nor want the DeferTerminationForAWhile scope. This is because on exit, DeferTerminationForAWhile
    // will set the VMTraps NeedTermination bit if termination is in progress. The system expects the
    // NeedTermination bit to be have been cleared by VMTraps::handleTraps() once the TerminationException
    // has been raised. Some legacy client apps relies on this and expects to be able to re-enter the
    // VM after it exits due to termination. If the NeedTermination bit is set, upon re-entry, the
    // VM will behave as if a termination request is pending and terminate almost immediately, thereby
    // breaking the legacy client apps.
    //
    // FIXME: Revisit this once we can deprecate this legacy behavior of being able to re-enter the VM
    // after termination.
    std::optional<DeferTerminationForAWhile> deferScope;
    if (!vm.isTerminationException(exception))
        deferScope.emplace(vm);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);

    ASSERT(reinterpret_cast<void*>(callFrame) != vm.topEntryFrame);
    CodeBlock* codeBlock = callFrame->isNativeCalleeFrame() ? nullptr : callFrame->codeBlock();

    JSValue exceptionValue = exception->value();
    ASSERT(!exceptionValue.isEmpty());
    ASSERT(!exceptionValue.isCell() || exceptionValue.asCell());
    // This shouldn't be possible (hence the assertions), but we're already in the slowest of
    // slow cases, so let's harden against it anyway to be safe.
    if (exceptionValue.isEmpty() || (exceptionValue.isCell() && !exceptionValue.asCell()))
        exceptionValue = jsNull();

    EXCEPTION_ASSERT_UNUSED(scope, scope.exception());

    // Calculate an exception handler vPC, unwinding call frames as necessary.
    CatchInfo catchInfo;
    JSRemoteFunction* seenRemoteFunction = nullptr;
    UnwindFunctor functor(vm, callFrame, exception, exceptionValue, codeBlock, catchInfo, seenRemoteFunction);
#if ENABLE(AOT)
    if (vm.hasCompiledCode()) [[unlikely]] {
        StackVisitor::visitWithCompiledFrames<StackVisitor::TerminateIfTopEntryFrameIsEmpty>(callFrame, vm, functor);
        while (auto exit = functor.takeExitFromCompiledCode())
            StackVisitor::visitFrom(vm, *exit, functor);
    } else
#endif
        StackVisitor::visitWithoutCompiledFrames<StackVisitor::TerminateIfTopEntryFrameIsEmpty>(callFrame, vm, functor);

    if (seenRemoteFunction) {
        ASSERT(!vm.isTerminationException(exception));
        sanitizeRemoteFunctionException(vm, seenRemoteFunction, exception);
        exception = scope.exception(); // clear m_needExceptionCheck
    }

#if ENABLE(WEBASSEMBLY)
    if (JSGlobalObject* realm = functor.realmOfJSTagHandler()) {
        callRemovableBody<RemovableFeature::WebAssembly, RemovedFeatureStub::Abort, void>(nullptr, [&] {
            exception->wrapValueForJSTag(realm);
        });
    }
#endif

    if (vm.hasCheckpointOSRSideState())
        vm.popAllCheckpointOSRSideStateUntil(callFrame);

    return catchInfo;
}

static JSPromise* toPromise(JSCell* cell)
{
    if (auto* generator = dynamicDowncast<JSAsyncFunctionGenerator>(cell))
        return dynamicDowncast<JSPromise>(generator->context());
    return dynamicDowncast<JSPromise>(cell);
}

void Interpreter::notifyDebuggerOfExceptionToBeThrown(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame, Exception* exception)
{
    ASSERT(!vm.isTerminationException(exception));

    Debugger* debugger = globalObject->debugger();
    if (debugger && debugger->needsExceptionCallbacks() && !exception->didNotifyInspectorOfThrow()) [[unlikely]] {
        // This code assumes that if the debugger is enabled then there is no inlining.
        // If that assumption turns out to be false then we'll ignore the inlined call
        // frames.
        // https://bugs.webkit.org/show_bug.cgi?id=121754

        GetCatchHandlerFunctor functor;
        if (callFrame)
            StackVisitor::visit(callFrame, vm, functor);
        HandlerInfo* handler = functor.handler();
        ASSERT(!handler || handler->isCatchHandler());
        bool hasCatchHandler = !!handler;
        if (!hasCatchHandler) {
            if (vm.topEntryFrame) {
                auto* entryRecord = vmEntryRecord(vm.topEntryFrame);
                if (auto* context = entryRecord->m_context) {
                    JSPromise* promise = toPromise(context);
                    hasCatchHandler = !promise || !promise->hasUnhandledRejectionChain();
                }
            }
        }

        debugger->exception(globalObject, callFrame, exception->value(), hasCatchHandler);
    }
    exception->setDidNotifyInspectorOfThrow();
}

#if USE(BUN_JSC_ADDITIONS)
JSValue Interpreter::executeProgram(const SourceCode& source, JSGlobalObject*, JSObject* thisObj, UnlinkedProgramCodeBlock* precompiled)
#else
JSValue Interpreter::executeProgram(const SourceCode& source, JSGlobalObject*, JSObject* thisObj)
#endif
{
    VM& vm = this->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    JSScope* scope = thisObj->realm()->globalScope();
    JSGlobalObject* globalObject = scope->realm();
    JSCallee* globalCallee = globalObject->globalCallee();

    VMEntryScope entryScope(vm, globalObject);

    auto clobberizeValidator = makeScopeExit([&] {
        vm.didEnterVM = true;
    });

    if (SourceProfiler::isActive()) [[unlikely]]
        SourceProfiler::profile(SourceProfiler::Type::Program, globalObject, source);

    ProgramExecutable* program = ProgramExecutable::create(globalObject, source);
    EXCEPTION_ASSERT(throwScope.exception() || program);
    RETURN_IF_EXCEPTION(throwScope, { });

    if (globalObject->globalScopeExtension())
        program->setTaintedByWithScope();

    ASSERT(!vm.isCollectorBusyOnCurrentThread());
    RELEASE_ASSERT(vm.currentThreadIsHoldingAPILock());

    if (!vm.isSafeToRecurseSoft()) [[unlikely]]
        return throwStackOverflowError(globalObject, throwScope);

    if (vm.disallowVMEntryCount) [[unlikely]]
        return VM::checkVMEntryPermission();

#if USE(BUN_JSC_ADDITIONS)
    // Earlier than ScriptExecutable::prepareForExecutionImpl: a program acts before it has a CodeBlock. JSONP needs none, and its global declarations come first.
    if (vm.runsOnlyStaticCode() && source.provider()->provenance() != SourceProvenance::Static) [[unlikely]]
        return throwNonStaticCodeError(globalObject, throwScope);
#endif

    JSC_BEGIN_REMOVABLE_ENTRY_POINT(Interpreter, Abort, JSValue)
    // First check if the "program" is actually just a JSON object. If so,
    // we'll handle the JSON object here. Else, we'll handle real JS code
    // below at failedJSONP.

    Vector<JSONPData> JSONPData;
    bool parseResult;
    StringView programSource = program->source().view();
    // Skip JSONP if the program is tainted. We want there to be a tainted
    // frame on the stack in case the program does an eval via a setter.
    if (source.provider()->couldBeTainted())
        goto failedJSONP;

    if (programSource.isNull())
        return jsUndefined();
    if (programSource.is8Bit()) {
        LiteralParser<Latin1Character, JSONReviverMode::Disabled> literalParser(globalObject, programSource.span8(), JSONP);
        parseResult = literalParser.tryJSONPParse(JSONPData, globalObject->globalObjectMethodTable()->supportsRichSourceInfo(globalObject));
    } else {
        LiteralParser<char16_t, JSONReviverMode::Disabled> literalParser(globalObject, programSource.span16(), JSONP);
        parseResult = literalParser.tryJSONPParse(JSONPData, globalObject->globalObjectMethodTable()->supportsRichSourceInfo(globalObject));
    }

    // FIXME: The patterns to trigger JSONP fast path should be more idiomatic.
    // https://bugs.webkit.org/show_bug.cgi?id=243578
    RETURN_IF_EXCEPTION(throwScope, { });
    if (parseResult) {
        JSValue result;
        for (unsigned entry = 0; entry < JSONPData.size(); entry++) {
            Vector<JSONPPathEntry> JSONPPath;
            JSONPPath.swap(JSONPData[entry].m_path);
            JSValue JSONPValue = JSONPData[entry].m_value.get();
            if (JSONPPath.size() == 1 && JSONPPath[0].m_type == JSONPPathEntryTypeDeclareVar) {
                if (!globalObject->isStructureExtensible()) [[unlikely]]
                    goto failedJSONP;
                globalObject->createGlobalVarBinding<BindingCreationContext::Global>(JSONPPath[0].m_pathEntryName);
                RETURN_IF_EXCEPTION(throwScope, { });
                PutPropertySlot slot(globalObject);
                globalObject->methodTable()->put(globalObject, globalObject, JSONPPath[0].m_pathEntryName, JSONPValue, slot);
                RETURN_IF_EXCEPTION(throwScope, { });
                result = jsUndefined();
                continue;
            }
            JSValue baseObject(globalObject);
            for (unsigned i = 0; i < JSONPPath.size() - 1; i++) {
                ASSERT(JSONPPath[i].m_type != JSONPPathEntryTypeDeclareVar);
                switch (JSONPPath[i].m_type) {
                case JSONPPathEntryTypeDot: {
                    if (i == 0) {
                        RELEASE_ASSERT(baseObject == globalObject);

                        auto doGet = [&] (JSSegmentedVariableObject* scope) {
                            PropertySlot slot(scope, PropertySlot::InternalMethodType::Get);
                            if (scope->getPropertySlot(globalObject, JSONPPath[i].m_pathEntryName, slot))
                                return slot.getValue(globalObject, JSONPPath[i].m_pathEntryName);
                            return JSValue();
                        };

                        JSValue result = doGet(globalObject->globalLexicalEnvironment());
                        RETURN_IF_EXCEPTION(throwScope, JSValue());
                        if (result) {
                            baseObject = result;
                            continue;
                        }

                        result = doGet(globalObject);
                        RETURN_IF_EXCEPTION(throwScope, JSValue());
                        if (result) {
                            baseObject = result;
                            continue;
                        }

                        if (entry)
                            return throwException(globalObject, throwScope, createUndefinedVariableError(globalObject, JSONPPath[i].m_pathEntryName));
                        goto failedJSONP;
                    }

                    baseObject = baseObject.get(globalObject, JSONPPath[i].m_pathEntryName);
                    RETURN_IF_EXCEPTION(throwScope, JSValue());
                    continue;
                }
                case JSONPPathEntryTypeLookup: {
                    baseObject = baseObject.get(globalObject, static_cast<unsigned>(JSONPPath[i].m_pathIndex));
                    RETURN_IF_EXCEPTION(throwScope, JSValue());
                    continue;
                }
                default:
                    RELEASE_ASSERT_NOT_REACHED();
                    return jsUndefined();
                }
            }

            const Identifier& ident = JSONPPath.last().m_pathEntryName;
            if (JSONPPath.size() == 1 && JSONPPath.last().m_type != JSONPPathEntryTypeLookup) {
                RELEASE_ASSERT(baseObject == globalObject);
                JSGlobalLexicalEnvironment* scope = globalObject->globalLexicalEnvironment();
                bool hasProperty = scope->hasProperty(globalObject, ident);
                RETURN_IF_EXCEPTION(throwScope, JSValue());
                if (hasProperty) {
                    PropertySlot slot(scope, PropertySlot::InternalMethodType::Get);
                    JSGlobalLexicalEnvironment::getOwnPropertySlot(scope, globalObject, ident, slot);
                    if (slot.getValue(globalObject, ident) == jsTDZValue())
                        return throwException(globalObject, throwScope, createTDZError(globalObject, ident.string()));
                    baseObject = scope;
                }
            }

            PutPropertySlot slot(baseObject);
            switch (JSONPPath.last().m_type) {
            case JSONPPathEntryTypeCall: {
                JSValue function = baseObject.get(globalObject, ident);
                RETURN_IF_EXCEPTION(throwScope, JSValue());
                auto callData = JSC::getCallDataInline(function);
                if (callData.type == CallData::Type::None)
                    return throwException(globalObject, throwScope, createNotAFunctionError(globalObject, function));
                auto jsonArg = WTF::toArray<EncodedJSValue>({
                    JSValue::encode(JSONPValue),
                });
                JSValue thisValue = JSONPPath.size() == 1 ? jsUndefined() : baseObject;
                JSONPValue = JSC::call(globalObject, function, callData, thisValue, ArgList { jsonArg.data(), jsonArg.size() });
                RETURN_IF_EXCEPTION(throwScope, JSValue());
                break;
            }
            case JSONPPathEntryTypeDot: {
                baseObject.put(globalObject, ident, JSONPValue, slot);
                RETURN_IF_EXCEPTION(throwScope, JSValue());
                break;
            }
            case JSONPPathEntryTypeLookup: {
                baseObject.putByIndex(globalObject, JSONPPath.last().m_pathIndex, JSONPValue, slot.isStrictMode());
                RETURN_IF_EXCEPTION(throwScope, JSValue());
                break;
            }
            default:
                RELEASE_ASSERT_NOT_REACHED();
                return jsUndefined();
            }
            result = JSONPValue;
        }
        return result;
    }
failedJSONP:
    // If we get here, then we have already proven that the script is not a JSON
    // object.

    // Compile source to bytecode if necessary:
#if USE(BUN_JSC_ADDITIONS)
    JSObject* error = program->initializeGlobalProperties(vm, globalObject, scope, precompiled);
#else
    JSObject* error = program->initializeGlobalProperties(vm, globalObject, scope);
#endif
    EXCEPTION_ASSERT(!throwScope.exception() || !error || vm.hasPendingTerminationException());
    RETURN_IF_EXCEPTION(throwScope, throwScope.exception());
    if (error) [[unlikely]]
        return throwException(globalObject, throwScope, error);

    if (scope->structure()->isUncacheableDictionary())
        scope->flattenDictionaryObject(vm);

    RefPtr<JSC::JITCode> jitCode;
    ProtoCallFrame protoCallFrame;
    {
        DeferTraps deferTraps(vm); // We can't jettison this code if we're about to run it.

        ProgramCodeBlock* codeBlock;
        {
            CodeBlock* tempCodeBlock;
            program->prepareForExecution<ProgramExecutable>(vm, nullptr, scope, CodeSpecializationKind::CodeForCall, tempCodeBlock);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(throwScope, throwScope.exception());
            codeBlock = uncheckedDowncast<ProgramCodeBlock>(tempCodeBlock);
            ASSERT(codeBlock && codeBlock->numParameters() == 1); // 1 parameter for 'this'.
        }

        {
            AssertNoGC assertNoGC; // Ensure no GC happens. GC can replace CodeBlock in Executable.
            jitCode = program->generatedJITCode();
            protoCallFrame.init(codeBlock, globalObject, globalCallee, thisObj, nullptr, 1);
        }
    }

    // Execute the code:
    throwScope.release();
    ASSERT(jitCode == program->generatedJITCode().ptr());
    JSValue result = JSValue::decode(vmEntryToJavaScript(jitCode->addressForCall(), &vm, &protoCallFrame));
    // This executable was made for this one run; only the functions it created still refer to it.
    if (Options::useRunOnceCodeRelease() && program->canReleaseLinkedCodeNow(vm))
        program->clearCode(Heap::ScriptExecutableSpaceAndSets::clearableCodeSetFor(*program->subspace()));
    return result;
    JSC_END_REMOVABLE_ENTRY_POINT
}

// Never inlined: executeCall would otherwise have words in its frame that only a call of a bound function writes, and the
// conservative scan reads whatever an earlier call left in them.
NEVER_INLINE JSValue Interpreter::executeBoundCall(VM& vm, JSBoundFunction* function, JSCell* context, const ArgList& args)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    // Only one-level unwrap is enough! We already made JSBoundFunction's nest smaller.
    if (function->isTainted())
        vm.setMightBeExecutingTaintedCode();

    JSObject* targetFunction = function->targetFunction();
    JSValue boundThis = function->boundThis();
    auto callData = JSC::getCallDataInline(targetFunction);
    ASSERT(callData.type != CallData::Type::None);

    // This is the simplest path, just replacing |this|.
    if (!function->boundArgsLength())
        RELEASE_AND_RETURN(scope, executeCallImpl(vm, targetFunction, callData, boundThis, context, args));

    MarkedArgumentBuffer combinedArgs;
    combinedArgs.ensureCapacity(function->boundArgsLength() + args.size());
    function->forEachBoundArg([&](JSValue argument) -> IterationStatus {
        combinedArgs.append(argument);
        return IterationStatus::Continue;
    });
    for (unsigned i = 0; i < args.size(); ++i)
        combinedArgs.append(args.at(i));

    if (combinedArgs.hasOverflowed()) [[unlikely]]
        return throwStackOverflowError(function->realm(), scope);

    RELEASE_AND_RETURN(scope, executeCallImpl(vm, targetFunction, callData, boundThis, context, combinedArgs));
}

ALWAYS_INLINE JSValue Interpreter::executeCallImpl(VM& vm, JSObject* function, const CallData& callData, JSValue thisValue, JSCell* context, const ArgList& args)
{
#if ENABLE(AOT)
    // callCompiledCode() sets vm.didEnterVM itself. This frame can be gone during the call.
    if (callData.type == CallData::Type::Compiled)
        return AOT::callCompiledCode(vm, function, callData, thisValue, context, args);
#endif

    auto clobberizeValidator = makeScopeExit([&] {
        vm.didEnterVM = true;
    });

    auto scope = DECLARE_THROW_SCOPE(vm);

    scope.assertNoException();

    ASSERT(!vm.isCollectorBusyOnCurrentThread());

    bool isJSCall = callData.type == CallData::Type::JS;
    JSScope* functionScope = nullptr;
    FunctionExecutable* functionExecutable = nullptr;
    TaggedNativeFunction nativeFunction;
    JSGlobalObject* globalObject = nullptr;

    if (isJSCall) {
        functionScope = callData.js.scope;
        functionExecutable = callData.js.functionExecutable;
        globalObject = functionScope->realm();
    } else {
        ASSERT(callData.type == CallData::Type::Native);
        nativeFunction = callData.native.function;
        globalObject = function->realm();
    }

    size_t argsCount = 1 + args.size(); // implicit "this" parameter

    VMEntryScope entryScope(vm, globalObject);
    if (!vm.isSafeToRecurseSoft() || args.size() > maxArguments) [[unlikely]]
        return throwStackOverflowError(globalObject, scope);

    if (vm.disallowVMEntryCount) [[unlikely]]
        return VM::checkVMEntryPermission();

    void* entry = nullptr;
    ProtoCallFrame protoCallFrame;
    {
        DeferTraps deferTraps(vm); // We can't jettison this code if we're about to run it.

        CodeBlock* newCodeBlock = nullptr;
        if (isJSCall) {
            // Compile the callee:
            functionExecutable->prepareForExecution<FunctionExecutable>(vm, uncheckedDowncast<JSFunction>(function), functionScope, CodeSpecializationKind::CodeForCall, newCodeBlock);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, scope.exception());
            ASSERT(newCodeBlock);
        }

        {
            AssertNoGC assertNoGC; // Ensure no GC happens. GC can replace CodeBlock in Executable.
            if (isJSCall)
                entry = functionExecutable->generatedJITCodeAddressForCall();
            protoCallFrame.init(newCodeBlock, globalObject, function, thisValue, context, argsCount, args.data());
        }
    }

    // Execute the code:
    scope.release();
    if (isJSCall) {
        ASSERT(entry == functionExecutable->generatedJITCodeAddressForCall());
        return JSValue::decode(vmEntryToJavaScript(entry, &vm, &protoCallFrame));
    }

#if ENABLE(WEBASSEMBLY)
    if (callData.native.isWasm) {
        return callRemovableBody<RemovableFeature::WebAssembly, RemovedFeatureStub::Abort, JSValue>(nullptr, [&] {
            return JSValue::decode(vmEntryToWasm(uncheckedDowncast<WebAssemblyFunction>(function)->jsToWasm(ArityCheckMode::MustCheckArity).taggedPtr(), &vm, &protoCallFrame));
        });
    }
#endif

    return JSValue::decode(vmEntryToNative(nativeFunction.taggedPtr(), &vm, &protoCallFrame));
}

JSValue Interpreter::executeCall(JSObject* function, const CallData& callData, JSValue thisValue, JSCell* context, const ArgList& args)
{
    VM& vm = this->vm();
    if (callData.type != CallData::Type::Native || !callData.native.isBoundFunction)
        return executeCallImpl(vm, function, callData, thisValue, context, args);
    return executeBoundCall(vm, uncheckedDowncast<JSBoundFunction>(function), context, args);
}

JSValue Interpreter::executeConstructAllowingPrimitiveResult(JSObject* constructor, const CallData& constructData, const ArgList& args, JSValue newTarget)
{
    VM& vm = this->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    auto clobberizeValidator = makeScopeExit([&] {
        vm.didEnterVM = true;
    });

    throwScope.assertNoException();
    ASSERT(!vm.isCollectorBusyOnCurrentThread());

#if ENABLE(AOT)
    if (constructData.type == CallData::Type::Compiled)
        RELEASE_AND_RETURN(throwScope, AOT::constructCompiledCode(vm, constructor, constructData, args, newTarget));
#endif

    bool isJSConstruct = (constructData.type == CallData::Type::JS);
    JSScope* scope = nullptr;
    size_t argsCount = 1 + args.size(); // implicit "this" parameter

    JSGlobalObject* globalObject;

    if (isJSConstruct) {
        scope = constructData.js.scope;
        globalObject = scope->realm();
    } else {
        ASSERT(constructData.type == CallData::Type::Native);
        globalObject = constructor->realm();
    }

    VMEntryScope entryScope(vm, globalObject);
    if (!vm.isSafeToRecurseSoft() || args.size() > maxArguments) [[unlikely]] {
        throwStackOverflowError(globalObject, throwScope);
        return { };
    }

    if (vm.disallowVMEntryCount) [[unlikely]] {
        VM::checkVMEntryPermission();
        return globalObject->globalThis();
    }

    RefPtr<JSC::JITCode> jitCode;
    ProtoCallFrame protoCallFrame;
    {
        DeferTraps deferTraps(vm); // We can't jettison this code if we're about to run it.

        CodeBlock* newCodeBlock = nullptr;
        if (isJSConstruct) {
            // Compile the callee:
            constructData.js.functionExecutable->prepareForExecution<FunctionExecutable>(vm, uncheckedDowncast<JSFunction>(constructor), scope, CodeSpecializationKind::CodeForConstruct, newCodeBlock);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(throwScope, { });
            ASSERT(newCodeBlock);
        }

        {
            AssertNoGC assertNoGC; // Ensure no GC happens. GC can replace CodeBlock in Executable.
            if (isJSConstruct)
                jitCode = constructData.js.functionExecutable->generatedJITCodeForConstruct();
            protoCallFrame.init(newCodeBlock, globalObject, constructor, newTarget, nullptr, argsCount, args.data());
        }
    }

    EncodedJSValue result;
    // Execute the code.
    if (isJSConstruct) {
        ASSERT(jitCode == constructData.js.functionExecutable->generatedJITCodeForConstruct().ptr());
        result = vmEntryToJavaScript(jitCode->addressForCall(), &vm, &protoCallFrame);
    } else
        result = vmEntryToNative(constructData.native.function.taggedPtr(), &vm, &protoCallFrame);

    RETURN_IF_EXCEPTION(throwScope, { });
    return JSValue::decode(result);
}

JSObject* Interpreter::executeConstruct(JSObject* constructor, const CallData& constructData, const ArgList& args, JSValue newTarget)
{
    VM& vm = this->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    JSValue result = executeConstructAllowingPrimitiveResult(constructor, constructData, args, newTarget);
    // We need to do an explicit exception check so that we don't return a non-null JSObject*
    // if an exception was thrown.
    RETURN_IF_EXCEPTION(throwScope, nullptr);
    if (!result.isObject()) [[unlikely]] {
        throwTypeError(constructor->realm(), throwScope, "The constructor did not return an object"_s);
        return nullptr;
    }
    return asObject(result);
}

CodeBlock* Interpreter::prepareForCachedCall(CachedCall& cachedCall, JSFunction* function)
{
    VM& vm = this->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    throwScope.assertNoException();

    // Compile the callee:
    CodeBlock* newCodeBlock;
    cachedCall.functionExecutable()->prepareForExecution<FunctionExecutable>(vm, function, cachedCall.scope(), CodeSpecializationKind::CodeForCall, newCodeBlock);
    RETURN_IF_EXCEPTION(throwScope, { });

    ASSERT(newCodeBlock);

    cachedCall.m_addressForCall = newCodeBlock->jitCode()->addressForCall();
    newCodeBlock->linkIncomingCall(nullptr, &cachedCall);
    return newCodeBlock;
}

CodeBlock* Interpreter::prepareForMicrotaskCall(MicrotaskCall& microtaskCall, JSFunction* function)
{
    VM& vm = this->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    // Compile the callee:
    CodeBlock* newCodeBlock;
    microtaskCall.functionExecutable()->prepareForExecution<FunctionExecutable>(vm, function, function->scope(), CodeSpecializationKind::CodeForCall, newCodeBlock);
    RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(throwScope, { });

    ASSERT(newCodeBlock);

    microtaskCall.m_addressForCall = newCodeBlock->jitCode()->addressForCall();
    newCodeBlock->linkIncomingCall(nullptr, &microtaskCall);
    return newCodeBlock;
}

NEVER_INLINE JSValue Interpreter::executeEval(EvalExecutable* eval, JSValue thisValue, JSScope* scope)
{
    JSC_REMOVABLE_DEFINITION(Interpreter, &Interpreter::executeEval);
    VM& vm = this->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    auto clobberizeValidator = makeScopeExit([&] {
        vm.didEnterVM = true;
    });

    ASSERT(&vm == &scope->vm());
    throwScope.assertNoException();
    ASSERT(!vm.isCollectorBusyOnCurrentThread());
    ASSERT(vm.currentThreadIsHoldingAPILock());

    JSGlobalObject* globalObject = scope->realm();
    if (!vm.isSafeToRecurseSoft()) [[unlikely]]
        return throwStackOverflowError(globalObject, throwScope);

    auto topLevelFunctionDecls = eval->topLevelFunctionDecls();
    auto variables = eval->variables();
    auto functionHoistingCandidates = eval->functionHoistingCandidates();

    if (!variables.empty() || !topLevelFunctionDecls.empty() || !functionHoistingCandidates.empty()) {
        JSScope* variableObject = nullptr;
        if ((!variables.empty() || !topLevelFunctionDecls.empty()) && eval->isInStrictContext()) {
            scope = StrictEvalActivation::create(vm, globalObject->strictEvalActivationStructure(), scope);
            variableObject = scope;
        } else {
            for (JSScope* node = scope; ; node = node->next()) {
                RELEASE_ASSERT(node);
                if (node->isGlobalObject()) {
                    variableObject = node;
                    break;
                }
                if (node->isJSLexicalEnvironment()) {
                    JSLexicalEnvironment* lexicalEnvironment = uncheckedDowncast<JSLexicalEnvironment>(node);
                    if (lexicalEnvironment->symbolTable()->scopeType() == SymbolTable::ScopeType::VarScope) {
                        variableObject = node;
                        break;
                    }
                }
            }
            if (variableObject->structure()->isUncacheableDictionary())
                variableObject->flattenDictionaryObject(vm);
        }

        EvalCodeBlock* codeBlock = nullptr;
        {
            CodeBlock* tempCodeBlock;
            eval->prepareForExecution<EvalExecutable>(vm, nullptr, scope, CodeSpecializationKind::CodeForCall, tempCodeBlock);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(throwScope, throwScope.exception());
            codeBlock = uncheckedDowncast<EvalCodeBlock>(tempCodeBlock);
            ASSERT(codeBlock && codeBlock->numParameters() == 1); // 1 parameter for 'this'.
        }

        auto functionDecls = codeBlock->functionDecls();
        BatchedTransitionOptimizer optimizer(vm, variableObject);
        if (variableObject->next() && !eval->isInStrictContext())
            variableObject->realm()->varInjectionWatchpointSet().fireAll(vm, "Executed eval, fired VarInjection watchpoint");

        if (!eval->isInStrictContext()) {
            for (auto& ident : variables) {
                JSValue resolvedScope = JSScope::resolveScopeForHoistingFuncDeclInEval(globalObject, scope, ident);
                RETURN_IF_EXCEPTION(throwScope, throwScope.exception());
                if (resolvedScope.isUndefined())
                    return throwSyntaxError(globalObject, throwScope, makeString("Can't create duplicate variable in eval: '"_s, StringView(ident.impl()), '\'').impl());
            }

            for (auto& slot : functionDecls) {
                FunctionExecutable* function = slot.get();
                JSValue resolvedScope = JSScope::resolveScopeForHoistingFuncDeclInEval(globalObject, scope, function->name());
                RETURN_IF_EXCEPTION(throwScope, throwScope.exception());
                if (resolvedScope.isUndefined())
                    return throwSyntaxError(globalObject, throwScope, makeString("Can't create duplicate variable in eval: '"_s, StringView(function->name().impl()), '\'').impl());
            }
        }

        bool isGlobalVariableEnvironment = variableObject->isGlobalObject();
        if (isGlobalVariableEnvironment) {
            for (auto& slot : functionDecls) {
                FunctionExecutable* function = slot.get();
                bool canDeclare = uncheckedDowncast<JSGlobalObject>(variableObject)->canDeclareGlobalFunction(function->name());
                RETURN_IF_EXCEPTION(throwScope, throwScope.exception());
                if (!canDeclare)
                    return throwException(globalObject, throwScope, createErrorForInvalidGlobalFunctionDeclaration(globalObject, function->name()));
            }

            if (!variableObject->isStructureExtensible()) {
                for (auto& ident : variables) {
                    bool canDeclare = uncheckedDowncast<JSGlobalObject>(variableObject)->canDeclareGlobalVar(ident);
                    RETURN_IF_EXCEPTION(throwScope, throwScope.exception());
                    if (!canDeclare)
                        return throwException(globalObject, throwScope, createErrorForInvalidGlobalVarDeclaration(globalObject, ident));
                }
            }
        }

        auto ensureBindingExists = [&](const Identifier& ident) {
            bool hasProperty = variableObject->hasOwnProperty(globalObject, ident);
            RETURN_IF_EXCEPTION(throwScope, void());
            if (!hasProperty) {
                bool shouldThrow = true;
                PutPropertySlot slot(variableObject, shouldThrow);
                variableObject->methodTable()->put(variableObject, globalObject, ident, jsUndefined(), slot);
                RETURN_IF_EXCEPTION(throwScope, void());
            }
        };

        if (!eval->isInStrictContext()) {
            for (auto& ident : functionHoistingCandidates) {
                JSValue resolvedScope = JSScope::resolveScopeForHoistingFuncDeclInEval(globalObject, scope, ident);
                RETURN_IF_EXCEPTION(throwScope, throwScope.exception());
                if (!resolvedScope.isUndefined()) {
                    if (isGlobalVariableEnvironment) {
                        bool canDeclare = uncheckedDowncast<JSGlobalObject>(variableObject)->canDeclareGlobalVar(ident);
                        RETURN_IF_EXCEPTION(throwScope, throwScope.exception());
                        if (canDeclare) {
                            uncheckedDowncast<JSGlobalObject>(variableObject)->createGlobalVarBinding<BindingCreationContext::Eval>(ident);
                            RETURN_IF_EXCEPTION(throwScope, throwScope.exception());
                        }
                    } else {
                        ensureBindingExists(ident);
                        RETURN_IF_EXCEPTION(throwScope, throwScope.exception());
                    }
                }
            }
        }

        for (auto& slot : functionDecls) {
            FunctionExecutable* function = slot.get();
            if (isGlobalVariableEnvironment) {
                uncheckedDowncast<JSGlobalObject>(variableObject)->createGlobalFunctionBinding<BindingCreationContext::Eval>(function->name());
                RETURN_IF_EXCEPTION(throwScope, throwScope.exception());
            } else {
                ensureBindingExists(function->name());
                RETURN_IF_EXCEPTION(throwScope, throwScope.exception());
            }
        }

        for (auto& ident : variables) {
            if (isGlobalVariableEnvironment) {
                uncheckedDowncast<JSGlobalObject>(variableObject)->createGlobalVarBinding<BindingCreationContext::Eval>(ident);
                RETURN_IF_EXCEPTION(throwScope, throwScope.exception());
            } else {
                ensureBindingExists(ident);
                RETURN_IF_EXCEPTION(throwScope, throwScope.exception());
            }
        }

        ensureStillAliveHere(codeBlock);
    }

    EvalCodeBlock* codeBlock = nullptr;
    JSCallee* callee = globalObject->evalCallee();
#if CPU(ARM64) && CPU(ADDRESS64) && !ENABLE(C_LOOP)
    void* entry = nullptr;
    {
        DeferTraps deferTraps(vm); // We can't jettison this code if we're about to run it.

        // Reload CodeBlock. It is possible that we replaced CodeBlock while setting up the environment.
        {
            CodeBlock* tempCodeBlock;
            eval->prepareForExecution<EvalExecutable>(vm, nullptr, scope, CodeSpecializationKind::CodeForCall, tempCodeBlock);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(throwScope, throwScope.exception());
            codeBlock = uncheckedDowncast<EvalCodeBlock>(tempCodeBlock);
            entry = codeBlock->jitCode()->addressForCall();
            ASSERT(codeBlock && codeBlock->numParameters() == 1); // 1 parameter for 'this'.
        }
    }
    callee->setScope(vm, scope);
    EncodedJSValue result = vmEntryToJavaScriptWith0Arguments(entry, &vm, codeBlock, callee, thisValue, nullptr);
    callee->setScope(vm, nullptr);
#else
    RefPtr<JSC::JITCode> jitCode;
    ProtoCallFrame protoCallFrame;
    {
        DeferTraps deferTraps(vm); // We can't jettison this code if we're about to run it.

        // Reload CodeBlock. It is possible that we replaced CodeBlock while setting up the environment.
        {
            CodeBlock* tempCodeBlock;
            eval->prepareForExecution<EvalExecutable>(vm, nullptr, scope, CodeSpecializationKind::CodeForCall, tempCodeBlock);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(throwScope, throwScope.exception());
            codeBlock = uncheckedDowncast<EvalCodeBlock>(tempCodeBlock);
            ASSERT(codeBlock && codeBlock->numParameters() == 1); // 1 parameter for 'this'.
        }

        {
            AssertNoGC assertNoGC; // Ensure no GC happens. GC can replace CodeBlock in Executable.
            jitCode = eval->generatedJITCode();
            protoCallFrame.init(codeBlock, globalObject, callee, thisValue, nullptr, 1);
        }
    }

    // Execute the code:
    throwScope.release();
    ASSERT(jitCode == eval->generatedJITCode().ptr());
    // eval code only uses scope at the beginning (op_enter).
    // We can replace the current scope for the subsequent run.
    callee->setScope(vm, scope);
    EncodedJSValue result = vmEntryToJavaScript(jitCode->addressForCall(), &vm, &protoCallFrame);
    callee->setScope(vm, nullptr);
#endif
    ensureStillAliveHere(eval);
    ensureStillAliveHere(codeBlock);
    return JSValue::decode(result);
}

JSValue Interpreter::executeModuleProgram(JSModuleRecord* record, ModuleProgramExecutable* executable, JSGlobalObject* lexicalGlobalObject, JSModuleEnvironment* scope, JSValue sentValue, JSValue resumeMode)
{
    VM& vm = this->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    auto clobberizeValidator = makeScopeExit([&] {
        vm.didEnterVM = true;
    });

    ASSERT_UNUSED(lexicalGlobalObject, &vm == &lexicalGlobalObject->vm());
    throwScope.assertNoException();
    ASSERT(!vm.isCollectorBusyOnCurrentThread());
    RELEASE_ASSERT(vm.currentThreadIsHoldingAPILock());

    JSGlobalObject* globalObject = scope->realm();
    VMEntryScope entryScope(vm, scope->realm());
    if (!vm.isSafeToRecurseSoft()) [[unlikely]]
        return throwStackOverflowError(globalObject, throwScope);

    if (vm.disallowVMEntryCount) [[unlikely]]
        return VM::checkVMEntryPermission();

    if (scope->structure()->isUncacheableDictionary())
        scope->flattenDictionaryObject(vm);

    RELEASE_ASSERT(scope->symbolTable() == executable->moduleEnvironmentSymbolTable());

    const unsigned numberOfArguments = static_cast<unsigned>(AbstractModuleRecord::Argument::NumberOfArguments);
    JSCallee* callee = JSCallee::create(vm, globalObject, scope);
    RefPtr<JSC::JITCode> jitCode;

    ProtoCallFrame protoCallFrame;
    EncodedJSValue args[numberOfArguments] = {
        JSValue::encode(record),
        JSValue::encode(record->internalField(JSModuleRecord::Field::State).get()),
        JSValue::encode(sentValue),
        JSValue::encode(resumeMode),
        JSValue::encode(scope),
    };

    {
        DeferTraps deferTraps(vm); // We can't jettison this code if we're about to run it.

        ModuleProgramCodeBlock* codeBlock;
        {
            CodeBlock* tempCodeBlock;
            executable->prepareForExecution<ModuleProgramExecutable>(vm, nullptr, scope, CodeSpecializationKind::CodeForCall, tempCodeBlock);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(throwScope, throwScope.exception());
            codeBlock = uncheckedDowncast<ModuleProgramCodeBlock>(tempCodeBlock);
            ASSERT(codeBlock && codeBlock->numParameters() == numberOfArguments + 1);
        }

        {
            AssertNoGC assertNoGC; // Ensure no GC happens. GC can replace CodeBlock in Executable.
            jitCode = executable->generatedJITCode();

            // The |this| of the module is always `undefined`.
            // http://www.ecma-international.org/ecma-262/6.0/#sec-module-environment-records-hasthisbinding
            // http://www.ecma-international.org/ecma-262/6.0/#sec-module-environment-records-getthisbinding
            protoCallFrame.init(codeBlock, globalObject, callee, jsUndefined(), nullptr, numberOfArguments + 1, args);
        }

        record->internalField(JSModuleRecord::Field::State).set(vm, record, jsNumber(static_cast<int>(JSModuleRecord::State::Executing)));
    }

    // Execute the code:
    throwScope.release();
    ASSERT(jitCode == executable->generatedJITCode().ptr());
    return JSValue::decode(vmEntryToJavaScript(jitCode->addressForCall(), &vm, &protoCallFrame));
}

NEVER_INLINE void Interpreter::debug(CallFrame* callFrame, DebugHookType debugHookType, JSValue data)
{
    VM& vm = this->vm();
    DeferTermination deferScope(vm);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);

    if (Options::debuggerTriggersBreakpointException()) [[unlikely]] {
        if (debugHookType == DidReachDebuggerStatement)
            WTFBreakpointTrap();
    }

    Debugger* debugger = callFrame->lexicalGlobalObject(vm)->debugger();
    if (!debugger)
        return;

    ASSERT(callFrame->codeBlock()->hasDebuggerRequests());
    scope.assertNoException();

    switch (debugHookType) {
        case DidEnterCallFrame:
            debugger->callEvent(callFrame);
            break;
        case WillLeaveCallFrame:
            debugger->returnEvent(callFrame);
            break;
        case WillExecuteStatement:
            debugger->atStatement(callFrame);
            break;
        case WillExecuteExpression:
            debugger->atExpression(callFrame);
            break;
        case WillAwait:
            debugger->willAwait(callFrame, data);
            break;
        case DidAwait:
            debugger->didAwait(callFrame, data);
            break;
        case WillExecuteProgram:
            debugger->willExecuteProgram(callFrame);
            break;
        case DidExecuteProgram:
            debugger->didExecuteProgram(callFrame);
            break;
        case DidReachDebuggerStatement:
            debugger->didReachDebuggerStatement(callFrame);
            break;
    }
    scope.assertNoException();
}

} // namespace JSC

namespace WTF {

void printInternal(PrintStream& out, JSC::DebugHookType type)
{
    switch (type) {
    case JSC::WillExecuteProgram:
        out.print("WillExecuteProgram");
        return;
    case JSC::DidExecuteProgram:
        out.print("DidExecuteProgram");
        return;
    case JSC::DidEnterCallFrame:
        out.print("DidEnterCallFrame");
        return;
    case JSC::DidReachDebuggerStatement:
        out.print("DidReachDebuggerStatement");
        return;
    case JSC::WillLeaveCallFrame:
        out.print("WillLeaveCallFrame");
        return;
    case JSC::WillExecuteStatement:
        out.print("WillExecuteStatement");
        return;
    case JSC::WillExecuteExpression:
        out.print("WillExecuteExpression");
        return;
    case JSC::WillAwait:
        out.print("WillAwait");
        return;
    case JSC::DidAwait:
        out.print("DidAwait");
        return;
    }
}

} // namespace WTF
