/*
 * Copyright (C) 2008-2025 Apple Inc. All rights reserved.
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
#include "CallFrame.h"

#include "AOTCompiledCaller.h"
#include "AOTCompiledFrame.h"
#include "CodeBlock.h"
#include "DebuggerCallFrame.h"
#include "ExecutableAllocator.h"
#include "InlineCallFrame.h"
#include "JSBoundFunction.h"
#include "JSCInlines.h"
#include "JSWebAssemblyInstance.h"
#include "JSWebAssemblyModule.h"
#include "LLIntPCRanges.h"
#include "MicrotaskRealmScope.h"
#include "NativeCallee.h"
#include "VMEntryRecord.h"
#include "VMEntryScopeInlines.h"
#include "WasmContext.h"
#include <wtf/StringPrintStream.h>
#include <wtf/URL.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

bool CallFrame::callSiteBitsAreBytecodeOffset() const
{
    ASSERT(codeBlock());
    switch (codeBlock()->jitType()) {
    case JITType::InterpreterThunk:
    case JITType::BaselineJIT:
        return true;
    case JITType::None:
    case JITType::HostCallThunk:
        RELEASE_ASSERT_NOT_REACHED();
        return false;
    default:
        return false;
    }

    RELEASE_ASSERT_NOT_REACHED();
    return false;
}

bool CallFrame::callSiteBitsAreCodeOriginIndex() const
{
    ASSERT(codeBlock());
    switch (codeBlock()->jitType()) {
    case JITType::DFGJIT:
    case JITType::FTLJIT:
        return true;
    case JITType::None:
    case JITType::HostCallThunk:
        RELEASE_ASSERT_NOT_REACHED();
        return false;
    default:
        return false;
    }

    RELEASE_ASSERT_NOT_REACHED();
    return false;
}

unsigned CallFrame::callSiteAsRawBits() const
{
    return this[static_cast<int>(CallFrameSlot::argumentCountIncludingThis)].highWord();
}

SUPPRESS_ASAN unsigned CallFrame::unsafeCallSiteAsRawBits() const
{
    return this[static_cast<int>(CallFrameSlot::argumentCountIncludingThis)].unsafeHighWord();
}

CallSiteIndex CallFrame::callSiteIndex() const
{
    return CallSiteIndex::fromBits(callSiteAsRawBits());
}

SUPPRESS_ASAN CallSiteIndex CallFrame::unsafeCallSiteIndex() const
{
    return CallSiteIndex::fromBits(unsafeCallSiteAsRawBits());
}

const JSInstruction* CallFrame::currentVPC() const
{
    ASSERT(callSiteBitsAreBytecodeOffset());
    return codeBlock()->instructions().at(callSiteBitsAsBytecodeOffset()).ptr();
}

void CallFrame::setCurrentVPC(const JSInstruction* vpc)
{
    CallSiteIndex callSite(codeBlock()->bytecodeIndex(vpc));
    this[static_cast<int>(CallFrameSlot::argumentCountIncludingThis)].highWord() = callSite.bits();
    ASSERT(currentVPC() == vpc);
}

unsigned CallFrame::callSiteBitsAsBytecodeOffset() const
{
    ASSERT(codeBlock());
    ASSERT(callSiteBitsAreBytecodeOffset());
    return callSiteIndex().bits();
}

BytecodeIndex CallFrame::bytecodeIndex() const
{
    if (callee().isNativeCallee())
        return callSiteIndex().bytecodeIndex();
    if (!codeBlock())
        return BytecodeIndex(0);
#if ENABLE(DFG_JIT)
    if (callSiteBitsAreCodeOriginIndex()) {
        ASSERT(codeBlock());
        CodeOrigin codeOrigin = this->codeOrigin();
        for (InlineCallFrame* inlineCallFrame = codeOrigin.inlineCallFrame(); inlineCallFrame;) {
            codeOrigin = inlineCallFrame->directCaller;
            inlineCallFrame = codeOrigin.inlineCallFrame();
        }
        return codeOrigin.bytecodeIndex();
    }
#endif
    ASSERT(callSiteBitsAreBytecodeOffset());
    return callSiteIndex().bytecodeIndex();
}

CodeOrigin CallFrame::codeOrigin() const
{
    if (!codeBlock())
        return CodeOrigin(BytecodeIndex(0));
#if ENABLE(DFG_JIT)
    if (callSiteBitsAreCodeOriginIndex()) {
        CallSiteIndex index = callSiteIndex();
        ASSERT(codeBlock()->canGetCodeOrigin(index));
        return codeBlock()->codeOrigin(index);
    }
#endif
    return CodeOrigin(callSiteIndex().bytecodeIndex());
}

Register* CallFrame::topOfFrameInternal()
{
    CodeBlock* codeBlock = this->codeBlock();
    ASSERT(codeBlock);
    return registers() + codeBlock->stackPointerOffset();
}

CallFrame* CallFrame::callerFrame(EntryFrame*& currEntryFrame) const
{
    if (callerFrameOrEntryFrame() == currEntryFrame) {
        VMEntryRecord* currVMEntryRecord = vmEntryRecord(currEntryFrame);
        currEntryFrame = currVMEntryRecord->prevTopEntryFrame();
        return currVMEntryRecord->prevTopCallFrame();
    }
    return static_cast<CallFrame*>(callerFrameOrEntryFrame());
}

CallFrame* CallFrame::callerFrameUnlessCompiled(VM& vm, EntryFrame*& entryFrame) const
{
    if (vm.hasCompiledCode() && AOT::isCallerCompiled(vm, this, entryFrame)) [[unlikely]]
        return nullptr;
    return callerFrame(entryFrame);
}

SUPPRESS_ASAN CallFrame* CallFrame::unsafeCallerFrame(EntryFrame*& currEntryFrame) const
{
    if (unsafeCallerFrameOrEntryFrame() == currEntryFrame) {
        // The sampling profiler walks the sampled thread's unsafe state: it can
        // start from a stale vm.topCallFrame, or from a machine frame inside
        // vmEntryToJavaScript's prologue/epilogue, while its vm.topEntryFrame
        // snapshot is null. A walked frame whose caller slot reads null then
        // matches the null entry frame here, and vmEntryRecord(nullptr) faults
        // reading near address zero. Treat a null entry frame as the end of the
        // walk instead.
        if (!currEntryFrame)
            return nullptr;
        VMEntryRecord* currVMEntryRecord = vmEntryRecord(currEntryFrame);
        currEntryFrame = currVMEntryRecord->unsafePrevTopEntryFrame();
        return currVMEntryRecord->unsafePrevTopCallFrame();
    }
    return static_cast<CallFrame*>(unsafeCallerFrameOrEntryFrame());
}

SourceOrigin CallFrame::callerSourceOrigin(VM& vm)
{
    RELEASE_ASSERT(callee().isCell());
    SourceOrigin sourceOrigin;
    bool haveSkippedFirstFrame = false;
    auto findCaller = [&](auto& visitor) {
        if (!std::exchange(haveSkippedFirstFrame, true))
            return IterationStatus::Continue;

#if ENABLE(AOT)
        if constexpr (std::remove_reference_t<decltype(visitor)>::visitsCompiledFrames) {
            if (visitor->isCompiledFrame()) {
                return AOT::findCallerOrigin(visitor.compiledFrames(), sourceOrigin) ? IterationStatus::Done : IterationStatus::Continue;
            }
        }
#endif

        switch (visitor->codeType()) {
        case StackVisitor::Frame::CodeType::Function:
            // Skip the builtin functions since they should not pass the source origin to the dynamic code generation calls.
            // Consider the following code.
            //
            // [ "42 + 44" ].forEach(eval);
            //
            // In the above case, the eval function will be interpreted as the indirect call to eval inside forEach function.
            // At that time, the generated eval code should have the source origin to the original caller of the forEach function
            // instead of the source origin of the forEach function.
            if (static_cast<FunctionExecutable*>(visitor->codeBlock()->ownerExecutable())->isPrivateBuiltinFunction())
                return IterationStatus::Continue;
            [[fallthrough]];

        case StackVisitor::Frame::CodeType::Eval:
        case StackVisitor::Frame::CodeType::Module:
        case StackVisitor::Frame::CodeType::Global:
            sourceOrigin = visitor->codeBlock()->ownerExecutable()->sourceOrigin();
            return IterationStatus::Done;

        case StackVisitor::Frame::CodeType::Native:
            return IterationStatus::Continue;

        case StackVisitor::Frame::CodeType::Wasm:
            // FIXME: Should return the source origin for WASM.
            return IterationStatus::Done;
        }

        RELEASE_ASSERT_NOT_REACHED();
        return IterationStatus::Done;
    };
#if ENABLE(AOT)
    if (vm.hasCompiledCode()) {
        StackVisitor::visitWithCompiledFrames(this, vm, findCaller, false, StackVisitor::CompiledFrameVisit::EachRunOnce);
        return sourceOrigin;
    }
#endif
    StackVisitor::visit(this, vm, findCaller);
    return sourceOrigin;
}

JSGlobalObject* CallFrame::globalObjectOfClosestCodeBlock(VM& vm, CallFrame* callFrame)
{
    // FIXME: We need to handle JSONP interpretation case in ProgramExecutable since it does not have vm.topCallFrame.
    // rdar://83691438
    auto* job = MicrotaskRealmScope::current(vm);
    JSGlobalObject* globalObject = job ? job->realm() : nullptr;
    StackVisitor::visit(callFrame, vm, [&](auto& visitor) {
        if (job && visitor->entryFrame() == job->outerEntryFrame())
            return IterationStatus::Done;
#if ENABLE(AOT)
        if constexpr (std::remove_reference_t<decltype(visitor)>::visitsCompiledFrames) {
            if (visitor->isCompiledFrame()) {
                globalObject = visitor->lexicalGlobalObject(vm);
                return IterationStatus::Done;
            }
        }
#endif
        // Note that this is OK for InlineCache Callee.
        if (visitor->isNativeCalleeFrame()) {
            globalObject = visitor->callFrame()->lexicalGlobalObject(vm);
            return IterationStatus::Done;
        }
        if (auto* codeBlock = visitor->codeBlock()) {
            bool isBuiltin = codeBlock->codeType() == CodeType::FunctionCode && static_cast<FunctionExecutable*>(codeBlock->ownerExecutable())->isBuiltinFunction();
            if (isBuiltin && codeBlock->ownerExecutable()->implementationVisibility() != ImplementationVisibility::Public)
                return IterationStatus::Continue;
            globalObject = codeBlock->globalObject();
            return IterationStatus::Done;
        }
        ASSERT(visitor->codeType() == StackVisitor::Frame::CodeType::Native);
        // A native caller has an execution context too. A Proxy and a bound function do not.
        JSCell* callee = visitor->callee().asCell();
        if (visitor->callFrame() == callFrame || !callee || callee->type() == ProxyObjectType || callee->inherits<JSBoundFunction>())
            return IterationStatus::Continue;
        globalObject = visitor->callFrame()->lexicalGlobalObject(vm);
        return IterationStatus::Done;
    });
    if (globalObject)
        return globalObject;
    if (vm.entryScope)
        return vm.entryScope->globalObject();
    return nullptr;
}

String CallFrame::friendlyFunctionName()
{
    if (this->isNativeCalleeFrame())
        return emptyString();

    CodeBlock* codeBlock = this->codeBlock();
    if (!codeBlock)
        return emptyString();

    switch (codeBlock->codeType()) {
    case EvalCode:
        return "eval code"_s;
    case ModuleCode:
        return "module code"_s;
    case GlobalCode:
        return "global code"_s;
    case FunctionCode:
        if (jsCallee())
            return getCalculatedDisplayName(codeBlock->vm(), jsCallee());
        return emptyString();
    }

    ASSERT_NOT_REACHED();
    return emptyString();
}

void CallFrame::dump(PrintStream& out) const
{
    if (this->isNativeCalleeFrame()) {
        auto* nativeCallee = callee().asNativeCallee();
        switch (nativeCallee->category()) {
        case NativeCallee::Category::Wasm: {
#if ENABLE(WEBASSEMBLY)
            auto* wasmCallee = uncheckedDowncast<Wasm::Callee>(nativeCallee);
            out.print(Wasm::makeString(wasmCallee->indexOrName()), " [", wasmCallee->compilationMode(), " ", RawPointer(callee().rawPtr()), "]");
            out.print("(JSWebAssemblyInstance: ", RawPointer(wasmInstance()), ")");
#else
            out.print(RawPointer(returnPCForInspection()));
#endif
            break;
        }
        case NativeCallee::Category::InlineCache:
            out.print(RawPointer(returnPCForInspection()));
            break;
        }
        return;
    }

    if (CodeBlock* codeBlock = this->codeBlock()) {
        out.print(codeBlock->inferredNameWithHash(), " [", codeBlock->jitType(), " ", bytecodeIndex(), "]");

        out.print("(");
        thisValue().dumpForBacktrace(out);

        for (size_t i = 0; i < argumentCount(); ++i) {
            out.print(", ");
            JSValue value = argument(i);
            value.dumpForBacktrace(out);
        }

        out.print(")");

        String source = codeBlock->ownerExecutable()->sourceURL();
        if (!source.isEmpty()) {
            out.print(" at ");

            URL url = URL(source.impl());
            if (url.hasPath())
                out.print(url.lastPathComponent());
            else
                out.print(source);

            VM& vm = deprecatedVM();

            if (RefPtr<DebuggerCallFrame> currentDebuggerCallFrame = DebuggerCallFrame::create(vm, const_cast<CallFrame*>(this))) {
                int lineNumber = currentDebuggerCallFrame->line() + 1;
                int columnNumber = currentDebuggerCallFrame->column() + 1;
                out.print(":", lineNumber, ":", columnNumber);
            }
        }

        return;
    }

    out.print(RawPointer(returnPCForInspection()));
}

const char* CallFrame::describeFrame()
{
    constexpr size_t bufferSize = 200;
    static char* buffer = static_cast<char*>(fastZeroedMalloc(bufferSize + 1));

    WTF::StringPrintStream stringStream;

    dump(stringStream);

    strncpy(buffer, stringStream.toUTF8CString().legacyCStringPointer(), bufferSize);
    buffer[bufferSize] = '\0';

    return buffer;
}

void CallFrame::convertToZombieFrame(VM& vm, CodeBlock* codeBlockToKeepAliveUntilFrameIsUnwound)
{
    ASSERT(!isEmptyTopLevelCallFrameForDebugger());
    // Wasm frames pass nullptr: their CodeBlock slot holds a JSWebAssemblyInstance, which must not look like a CodeBlock.
    ASSERT(!codeBlockToKeepAliveUntilFrameIsUnwound || codeBlockToKeepAliveUntilFrameIsUnwound->inherits<CodeBlock>());

    // Set before the walk below: with compiled code the walk reads this frame too, and the slot of a wasm frame holds its instance until here.
    setCodeBlock(codeBlockToKeepAliveUntilFrameIsUnwound);

    EntryFrame* entryFrame = vm.topEntryFrame;
    CallFrame* throwOriginFrame = this;
    JSGlobalObject* globalObject = nullptr;
#if ENABLE(AOT)
    if (vm.hasCompiledCode()) [[unlikely]] {
        throwOriginFrame = nullptr;
        StackVisitor::visitWithCompiledFrames(this, vm, [&](StackVisitor& visitor) {
            if (visitor->callFrame() == this || visitor->isNativeCalleeFrame())
                return IterationStatus::Continue;
            globalObject = visitor->lexicalGlobalObject(vm);
            return IterationStatus::Done;
        });
    } else
#endif
    do {
        throwOriginFrame = throwOriginFrame->callerFrame(entryFrame);
    } while (throwOriginFrame && throwOriginFrame->callee().isNativeCallee());

    if (throwOriginFrame)
        globalObject = throwOriginFrame->jsCallee()->realm();
    else if (!globalObject)
        globalObject = vm.entryScope->globalObject();
    JSObject* zombieFrameCallee = globalObject->zombieFrameCallee();

    setCallee(zombieFrameCallee);
    setArgumentCountIncludingThis(0);
}

JSGlobalObject* CallFrame::lexicalGlobalObjectFromNativeCallee(VM& vm) const
{
    auto* nativeCallee = callee().asNativeCallee();
    switch (nativeCallee->category()) {
    case NativeCallee::Category::Wasm: {
#if ENABLE(WEBASSEMBLY)
        return wasmInstance()->realm();
#else
        return nullptr;
#endif
    }
    case NativeCallee::Category::InlineCache: {
        return callerFrame()->lexicalGlobalObject(vm);
    }
    }
    return nullptr;
}

JSCell* CallFrame::codeOwnerCellSlow() const
{
    auto* nativeCallee = callee().asNativeCallee();
    switch (nativeCallee->category()) {
    case NativeCallee::Category::Wasm: {
#if ENABLE(WEBASSEMBLY)
        return wasmInstance()->jsModule();
#else
        return nullptr;
#endif
    }
    case NativeCallee::Category::InlineCache:
        return callerFrame()->codeOwnerCell();
    }
    return nullptr;
}

bool isFromJSCode(void* returnAddress)
{
    UNUSED_PARAM(returnAddress);
#if ENABLE(JIT)
    if (isJITPC(returnAddress))
        return true;
#endif
#if ENABLE(AOT)
    if (AOT::isCompiledCodePC(returnAddress))
        return true;
#endif
#if ENABLE(C_LOOP)
    return true;
#else
    return LLInt::isLLIntPC(returnAddress);
#endif
}

#if ENABLE(WEBASSEMBLY)
JSWebAssemblyInstance* CallFrame::wasmInstance() const
{
    ASSERT(callee().isNativeCallee());
    return uncheckedDowncast<JSWebAssemblyInstance>(this[static_cast<int>(CallFrameSlot::codeBlock)].jsValue());
}
#endif


} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
