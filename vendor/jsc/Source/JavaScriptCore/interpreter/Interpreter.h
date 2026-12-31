/*
 * Copyright (C) 2008-2025 Apple Inc. All rights reserved.
 * Copyright (C) 2012 Research In Motion Limited. All rights reserved.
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

#pragma once

#include <JavaScriptCore/BytecodeIndex.h>
#include <JavaScriptCore/ExecutableInfo.h>
#include <JavaScriptCore/JSCJSValue.h>
#include <JavaScriptCore/MacroAssemblerCodeRef.h>
#include <JavaScriptCore/SourceOrigin.h>
#include <JavaScriptCore/VMEntryRecord.h>
#include <JavaScriptCore/VariableEnvironment.h>
#include <optional>
#include <span>
#include <wtf/BitVector.h>
#include <wtf/HashMap.h>
#include <wtf/Platform.h>
#include <wtf/ScopedLambda.h>
#include <wtf/TZoneMalloc.h>


namespace JSC {

enum OpcodeID : unsigned;
#if ENABLE(COMPUTED_GOTO_OPCODES)
using Opcode = void*;
#else
using Opcode = OpcodeID;
#endif

class CallLinkInfo;
namespace AOT {
class CompiledFrameIterator;
struct CompiledFrameExit;
struct CompiledHandler;
}
#if ENABLE(WEBASSEMBLY)
namespace Wasm {
class Callee;
struct HandlerInfo;
}
#endif

template<typename> struct BaseInstruction;
struct JSOpcodeTraits;
using JSInstruction = BaseInstruction<JSOpcodeTraits>;

using JSOrWasmInstruction = Variant<const JSInstruction*, uintptr_t /* IPIntOffset */>;

    class ArgList;
    class CachedCall;
    class MicrotaskCall;
    class CodeBlock;
    class DirectEvalCodeCache;
    class EvalExecutable;
    class Exception;
    class FunctionExecutable;
    class VM;
    class JSBoundFunction;
    class JSFunction;
    class JSGlobalObject;
    class JSModuleEnvironment;
    class JSModuleRecord;
    class LLIntOffsetsExtractor;
    class ProgramExecutable;
    class ModuleProgramExecutable;
    class Register;
    class JSAsyncFunctionGenerator;
    class JSPromise;
    class JSGenerator;
    class JSObject;
    class JSScope;
    class SourceCode;
    class StackFrame;
    class StackVisitor;
#if USE(BUN_JSC_ADDITIONS)
    class UnlinkedProgramCodeBlock;
#endif
    enum class HandlerType : uint8_t;
    struct HandlerInfo;
    struct ProtoCallFrame;

    enum DebugHookType {
        WillExecuteProgram,
        DidExecuteProgram,
        DidEnterCallFrame,
        DidReachDebuggerStatement,
        WillLeaveCallFrame,
        WillExecuteStatement,
        WillExecuteExpression,
        WillAwait,
        DidAwait,
    };

    enum StackFrameCodeType {
        StackFrameGlobalCode,
        StackFrameEvalCode,
        StackFrameModuleCode,
        StackFrameFunctionCode,
        StackFrameNativeCode
    };

    struct CatchInfo {
        CatchInfo() = default;

        CatchInfo(const HandlerInfo*, CodeBlock*);
#if ENABLE(AOT)
        CatchInfo(const AOT::CompiledHandler&);
#endif
#if ENABLE(WEBASSEMBLY)
        CatchInfo(const Wasm::HandlerInfo*, const Wasm::Callee*);
#endif

        bool m_valid { false };
        HandlerType m_type;
#if ENABLE(CODE_GENERATION)
        CodePtr<ExceptionHandlerPtrTag> m_nativeCode;
        CodePtr<ExceptionHandlerPtrTag> m_nativeCodeForDispatchAndCatch;
#endif
        JSOrWasmInstruction m_catchPCForInterpreter;
        uintptr_t m_catchMetadataPCForInterpreter { 0 };
        uint32_t m_tryDepthForThrow { 0 };
    };

    typedef uint8_t LexicallyScopedFeatures;

    class Interpreter {
        WTF_MAKE_TZONE_NON_HEAP_ALLOCATABLE(Interpreter);
        friend class CachedCall;
        friend class MicrotaskCall;
        friend class LLIntOffsetsExtractor;
        friend class JIT;
        friend class VM;

    public:
        Interpreter();
        ~Interpreter();

        static inline JSC::Opcode getOpcode(OpcodeID);

        static inline OpcodeID getOpcodeID(JSC::Opcode);

#if ASSERT_ENABLED
        static bool isOpcode(Opcode);
#endif

#if USE(BUN_JSC_ADDITIONS)
        // precompiled: see ProgramExecutable::initializeGlobalProperties().
        JSValue executeProgram(const SourceCode&, JSGlobalObject*, JSObject* thisObj, UnlinkedProgramCodeBlock* precompiled = nullptr);
#else
        JSValue executeProgram(const SourceCode&, JSGlobalObject*, JSObject* thisObj);
#endif
        JSValue executeModuleProgram(JSModuleRecord*, ModuleProgramExecutable*, JSGlobalObject*, JSModuleEnvironment*, JSValue sentValue, JSValue resumeMode);
        JSValue executeCall(JSObject* function, const CallData&, JSValue thisValue, JSCell* context, const ArgList&);
        JSObject* executeConstruct(JSObject* function, const CallData&, const ArgList&, JSValue newTarget);
        JSValue executeConstructAllowingPrimitiveResult(JSObject* function, const CallData&, const ArgList&, JSValue newTarget);
        JSValue executeEval(EvalExecutable*, JSValue thisValue, JSScope*);

        void getArgumentsData(CallFrame*, JSFunction*&, ptrdiff_t& firstParameterIndex, Register*& argv, int& argc);

        NEVER_INLINE CatchInfo unwind(VM&, CallFrame*&, Exception*);
        void notifyDebuggerOfExceptionToBeThrown(VM&, JSGlobalObject*, CallFrame*, Exception*);
        NEVER_INLINE void debug(CallFrame*, DebugHookType, JSValue data);
        static String stackTraceAsString(VM&, const Vector<StackFrame>&);
        JS_EXPORT_PRIVATE static void appendAsyncStackFrame(VM&, JSCell* owner, Vector<StackFrame>& results, JSAsyncFunctionGenerator*);
        JS_EXPORT_PRIVATE static void appendAsyncStackFrame(VM&, JSCell* owner, Vector<StackFrame>& results, JSCell* awaiter);
        JS_EXPORT_PRIVATE static JSCell* asyncFunctionIn(JSValue context);
        JS_EXPORT_PRIVATE static JSPromise* asyncFunctionPromise(JSCell* awaiter);
        JS_EXPORT_PRIVATE static JSCell* appendDirectAsyncCallers(VM&, JSCell* owner, Vector<StackFrame>& results, JSCell* awaiter, size_t maxStackSize);
        JS_EXPORT_PRIVATE static JSCell* findAsyncCaller(JSCell* awaiter);

        // Says of each frame on the stack whether it goes into the results. A frame that it refuses does not count against maxStackSize.
        using StackFrameFilter = ScopedLambda<bool(const StackFrame&)>;
        void getStackTrace(JSCell* owner, Vector<StackFrame>& results, size_t framesToSkip = 0, size_t maxStackSize = std::numeric_limits<size_t>::max(), JSCell* caller = nullptr, JSCell* ownerOfCallLinkInfo = nullptr, CallLinkInfo* = nullptr, const StackFrameFilter* = nullptr);
        struct StackTraceStart {
            CallFrame* callFrame { nullptr };
            const AOT::CompiledFrameExit* compiledFrameExit { nullptr };
            EntryFrame* entryFrameOfFramesAbove { nullptr };
            size_t numberOfFramesAbove { 0 };
            size_t framesToSkip { 0 };
            JSCell* caller { nullptr };
            const StackFrameFilter* filter { nullptr };
            // If set, the walk ends at the first compiled frame that is shown and hands it over, unless frames of suspended async functions belong above it.
            std::optional<AOT::CompiledFrameIterator>* compiledFramesBelow { nullptr };
        };
        JS_EXPORT_PRIVATE void appendStackTrace(JSCell* owner, Vector<StackFrame>& results, const StackTraceStart&, size_t maxStackSize);
        void getAsyncStackTrace(JSCell* owner, Vector<StackFrame>& results, JSCell* awaiter, size_t maxStackSize);
        bool isExceptionCaughtByUserCatchClause();
        bool isCaughtByInterpretedTopFrame();

    private:
        void getAsyncStackTrace(JSCell* owner, Vector<StackFrame>& results, JSAsyncFunctionGenerator* initialGenerator, size_t maxStackSize);
        enum ExecutionFlag { Normal, InitializeAndReturn };

        CodeBlock* prepareForCachedCall(CachedCall&, JSFunction*);
        CodeBlock* prepareForMicrotaskCall(MicrotaskCall&, JSFunction*);

        JSValue executeCachedCall(CachedCall&);
        JSValue executeBoundCall(VM&, JSBoundFunction*, JSCell*, const ArgList&);
        JSValue executeCallImpl(VM&, JSObject*, const CallData&, JSValue, JSCell*, const ArgList&);

    public:
#if (CPU(ARM64) || CPU(X86_64)) && CPU(ADDRESS64) && !ENABLE(C_LOOP)
        template<typename... Args> requires (std::is_convertible_v<Args, JSValue> && ...)
        JSValue tryCallWithArguments(CachedCall&, JSValue, Args...);
#endif
    private:
        inline VM& vm();

#if ENABLE(COMPUTED_GOTO_OPCODES)
#if !ENABLE(LLINT_EMBEDDED_OPCODE_ID) || ASSERT_ENABLED
        static HashMap<Opcode, OpcodeID>& opcodeIDTable(); // Maps Opcode => OpcodeID.
#endif // !ENABLE(LLINT_EMBEDDED_OPCODE_ID) || ASSERT_ENABLED
#endif // ENABLE(COMPUTED_GOTO_OPCODES)
    };

    JSValue eval(CallFrame*, JSValue thisValue, JSScope*, CodeBlock* callerBaselineCodeBlock, BytecodeIndex, LexicallyScopedFeatures);

    struct DirectEvalCaller {
        CallFrame* callFrame;
        JSScope* scope;
        JSValue thisValue;
        SourceOrigin sourceOrigin;
        LexicallyScopedFeatures lexicallyScopedFeatures;
        DerivedContextType derivedContextType;
        EvalContextType evalContextType;
        NeedsClassFieldInitializer needsClassFieldInitializer;
        PrivateBrandRequirement privateBrandRequirement;
        bool isArrowFunctionContext;
        bool isInsideOrdinaryFunction;
        const PrivateNameEnvironment* privateNames { nullptr };
        CodeBlock* codeBlockWithCache { nullptr };
        DirectEvalCodeCache* cache { nullptr };
        JSCell* cacheOwner { nullptr };
        BytecodeIndex callSite;
    };
    JSValue evaluateDirectEval(JSGlobalObject*, JSValue program, const DirectEvalCaller&);

    inline CallFrame* calleeFrameForVarargs(CallFrame*, unsigned numUsedStackSlots, unsigned argumentCountIncludingThis);

    unsigned sizeOfVarargs(JSGlobalObject*, JSValue arguments, uint32_t firstVarArgOffset);
    static constexpr unsigned maxArguments = 0x100000;
    unsigned sizeFrameForVarargs(JSGlobalObject*, CallFrame*, VM&, JSValue arguments, unsigned numUsedStackSlots, uint32_t firstVarArgOffset);
    unsigned sizeFrameForVarargsWithSpread(JSGlobalObject*, CallFrame*, VM&, JSValue* values, unsigned argc, const BitVector&, unsigned numUsedStackSlots);
    unsigned sizeFrameForForwardArguments(JSGlobalObject*, CallFrame*, VM&, unsigned numUsedStackSlots);
    void loadVarargs(JSGlobalObject*, JSValue* firstElementDest, JSValue source, uint32_t offset, uint32_t length);
    void setupVarargsFrame(JSGlobalObject*, CallFrame* execCaller, CallFrame* execCallee, JSValue arguments, uint32_t firstVarArgOffset, uint32_t length);
    void setupVarargsFrameAndSetThis(JSGlobalObject*, CallFrame* execCaller, CallFrame* execCallee, JSValue thisValue, JSValue arguments, uint32_t firstVarArgOffset, uint32_t length);
    void setupVarargsFrameWithSpread(JSGlobalObject*, CallFrame* execCaller, CallFrame* execCallee, JSValue* values, unsigned argc, const BitVector&, unsigned length);
    void setupVarargsFrameWithSpreadAndSetThis(JSGlobalObject*, CallFrame* execCaller, CallFrame* execCallee, JSValue thisValue, JSValue* values, unsigned argc, const BitVector&, unsigned length);
    unsigned sizeFrameForVarargsWithSpreadBuffer(JSGlobalObject*, CallFrame*, VM&, JSValue* buffer, unsigned argc, unsigned numUsedStackSlots);
    void setupVarargsFrameWithSpreadBuffer(JSGlobalObject*, CallFrame* execCaller, CallFrame* execCallee, JSValue* buffer, unsigned argc, unsigned length);
    void setupForwardArgumentsFrame(JSGlobalObject*, CallFrame* execCaller, CallFrame* execCallee, uint32_t length);
    void setupForwardArgumentsFrameAndSetThis(JSGlobalObject*, CallFrame* execCaller, CallFrame* execCallee, JSValue thisValue, uint32_t length);

    class UnwindFunctorBase {
    protected:
        inline UnwindFunctorBase(VM&);

        void copyCalleeSavesToEntryFrameCalleeSavesBuffer(StackVisitor&) const;
        void notifyDebuggerOfUnwinding(JSGlobalObject*, CallFrame*) const;

        VM& m_vm;
#if ENABLE(ASSEMBLER)
        std::span<const int8_t> m_vmCalleeSaveBufferSlotsByRegIndex;
        VMEntryRecord* m_vmEntryRecord;
#endif
    };
} // namespace JSC

namespace WTF {

class PrintStream;

void printInternal(PrintStream&, JSC::DebugHookType);

} // namespace WTF
