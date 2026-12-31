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
#include "StackFrame.h"

#include "CodeBlock.h"
#include "DebuggerPrimitives.h"
#include "FunctionExecutable.h"
#include "JSCellInlines.h"
#include "JSFunctionInlines.h"
#include <wtf/text/MakeString.h>
#include <wtf/text/StringBuilder.h>

#include "AOTFunctionDescription.h"
#include "AOTStackTrace.h"

namespace JSC {

StackFrame::StackFrame(VM& vm, JSCell* owner, JSCell* callee)
    : m_frameData(JSFrameData {
        WriteBarrier<JSCell>(vm, owner, callee),
        WriteBarrier<CodeBlock>(),
        BytecodeIndex()
    })
{
}

StackFrame::StackFrame(VM& vm, JSCell* owner, JSCell* callee, CodeBlock* codeBlock, BytecodeIndex bytecodeIndex)
    : m_frameData(JSFrameData {
        WriteBarrier<JSCell>(vm, owner, callee),
        WriteBarrier<CodeBlock>(vm, owner, codeBlock),
        bytecodeIndex
    })
{
}

StackFrame::StackFrame(VM& vm, JSCell* owner, JSCell* callee, CodeBlock* codeBlock, BytecodeIndex bytecodeIndex, bool isAsyncFrame)
    : m_frameData(JSFrameData {
        WriteBarrier<JSCell>(vm, owner, callee),
        WriteBarrier<CodeBlock>(vm, owner, codeBlock),
        bytecodeIndex,
        isAsyncFrame
    })
{
}

StackFrame::StackFrame(VM& vm, JSCell* owner, CodeBlock* codeBlock, BytecodeIndex bytecodeIndex)
    : m_frameData(JSFrameData {
        WriteBarrier<JSCell>(),
        WriteBarrier<CodeBlock>(vm, owner, codeBlock),
        bytecodeIndex
    })
{
}

#if ENABLE(AOT)
void StackFrame::appendCompiledFrames(const AOT::ReturnAddressTrace& trace, Vector<StackFrame>& results)
{
    size_t numberOfFramesInFront = results.size();
    results.reserveCapacity(results.size() + std::min<uint32_t>(trace.limit, trace.numberOfReturnAddresses) + std::min<uint32_t>(trace.limit, trace.numberOfAwaitingCallers));
    AOT::forEachShownFrame(trace, [&](const AOT::TraceFrame& frame) {
        results.constructAndAppend(frame);
    });
    AOT::appendAwaitingCallers(trace, results, numberOfFramesInFront);
}

std::optional<AOT::SourcePosition> StackFrame::compiledPosition() const
{
    return isCompiledFrame() ? AOT::positionOf(compiledFrame()) : std::nullopt;
}


static String compiledFunctionName(VM& vm, const CompiledFrameData& compiledFrame, const AOT::FunctionDescription& description)
{
    if (description.codeType() == ModuleCode)
        return "module code"_s;
    if (description.codeType() == EvalCode)
        return "eval code"_s;
    if (compiledFrame.frame.isAtFailedTailCall)
        return description.name(vm);
    if (!compiledFrame.frame.isAsyncFrame)
        return description.calculatedDisplayName(vm);
    String name = description.name(vm);
    if (name.isEmpty() || description.isNamedByOwner())
        return emptyString();
    return makeString("async "_s, name);
}
#endif

ScriptExecutable* StackFrame::ownerExecutable() const
{
    auto* codeBlock = this->codeBlock();
    return codeBlock ? codeBlock->ownerExecutable() : nullptr;
}

CodeType StackFrame::codeType() const
{
#if ENABLE(AOT)
    if (isCompiledFrame())
        return AOT::FunctionDescription(compiledFrame().function).codeType();
#endif
    return codeBlock()->codeType();
}

bool StackFrame::isConstructor() const
{
#if ENABLE(AOT)
    if (isCompiledFrame()) {
        auto& frame = compiledFrame();
        if (frame.isClassCalledWithoutNew)
            return false;
        AOT::FunctionDescription description(frame.function);
        return frame.isConstructCall || description.isConstructor() || description.builtinKind() == AOT::StackTraceBuiltinKind::JSBuiltinConstructor;
    }
#endif
    return codeBlock()->isConstructor();
}

bool StackFrame::representsHostFunction() const
{
#if ENABLE(AOT)
    if (isCompiledFrame())
        return AOT::FunctionDescription(compiledFrame().function).builtinKind() == AOT::StackTraceBuiltinKind::HostFunction;
#endif
    return false;
}

bool StackFrame::isBuiltinFunction() const
{
#if ENABLE(AOT)
    if (isCompiledFrame())
        return AOT::FunctionDescription(compiledFrame().function).builtinKind() != AOT::StackTraceBuiltinKind::None;
#endif
    return codeBlock()->unlinkedCodeBlock()->isBuiltinFunction();
}

StackFrame::StackFrame(Wasm::IndexOrName indexOrName)
    : m_frameData(WasmFrameData { WTF::move(indexOrName), 0 })
{
}

StackFrame::StackFrame(Wasm::IndexOrName indexOrName, size_t functionIndex)
    : m_frameData(WasmFrameData { WTF::move(indexOrName), functionIndex })
{
}

StackFrame::StackFrame(VM& vm, JSCell* owner, JSCell* callee, bool isAsyncFrame)
    : m_frameData(JSFrameData {
        WriteBarrier<JSCell>(vm, owner, callee),
        WriteBarrier<CodeBlock>(),
        BytecodeIndex(),
        isAsyncFrame
    })
{
}

bool StackFrame::hasBytecodeIndex() const
{
    if (auto* jsFrame = std::get_if<JSFrameData>(&m_frameData))
        return !!jsFrame->bytecodeIndex;
    return false;
}

BytecodeIndex StackFrame::bytecodeIndex() const
{
    ASSERT(hasBytecodeIndex());
    return std::get<JSFrameData>(m_frameData).bytecodeIndex;
}

template<typename Visitor>
void StackFrame::visitAggregate(Visitor& visitor)
{
    WTF::switchOn(m_frameData,
        [&visitor](const JSFrameData& jsFrame) {
            if (jsFrame.callee)
                visitor.append(jsFrame.callee);
            if (jsFrame.codeBlock)
                visitor.append(jsFrame.codeBlock);
        },
        [](const WasmFrameData&) { }
#if ENABLE(AOT)
        , [](const CompiledFrameData&) { }
#endif
    );
}
template void StackFrame::visitAggregate(AbstractSlotVisitor&);
template void StackFrame::visitAggregate(SlotVisitor&);

bool StackFrame::isMarked(VM& vm) const
{
    return WTF::switchOn(m_frameData,
        [&vm](const JSFrameData& jsFrame) {
            return (!jsFrame.callee || vm.heap.isMarked(jsFrame.callee.get())) && (!jsFrame.codeBlock || vm.heap.isMarked(jsFrame.codeBlock.get()));
        },
        [](const WasmFrameData&) { return true; }
#if ENABLE(AOT)
        , [](const CompiledFrameData&) { return true; }
#endif
    );
}

SourceID StackFrame::sourceID() const
{
    if (auto* jsFrame = std::get_if<JSFrameData>(&m_frameData)) {
        if (!jsFrame->codeBlock)
            return noSourceID;
        return jsFrame->codeBlock->ownerExecutable()->sourceID();
    }
    return noSourceID;
}

static String processSourceURL(VM& vm, const JSC::StackFrame& frame, const String& sourceURL, AllowURLOverride allowOverride = AllowURLOverride::Yes)
{
    if (allowOverride == AllowURLOverride::Yes && vm.clientData && (!protocolIsInHTTPFamily(sourceURL) && !protocolIs(sourceURL, "blob"_s))) {
        String overrideURL = vm.clientData->overrideSourceURL(frame, sourceURL);
        if (!overrideURL.isNull())
            return overrideURL;
    }

    if (!sourceURL.isNull())
        return sourceURL;
    return emptyString();
}

String StackFrame::sourceURL(VM& vm, AllowURLOverride allowOverride) const
{
    return WTF::switchOn(m_frameData,
        [&vm, allowOverride, this](const JSFrameData& jsFrame) -> String {
            if (isAsyncFrameWithoutCodeBlock()) {
                ASSERT(jsFrame.callee);
                ASSERT(!jsFrame.codeBlock);
                JSFunction* calleeFn = dynamicDowncast<JSFunction>(jsFrame.callee.get());
                return processSourceURL(vm, *this, calleeFn->jsExecutable()->sourceURL(), allowOverride);
            }

            if (!jsFrame.codeBlock)
                return "[native code]"_s;
            return processSourceURL(vm, *this, jsFrame.codeBlock->ownerExecutable()->sourceURL(), allowOverride);
        },
        [](const WasmFrameData& wasmFrame) -> String {
            const auto& moduleName = wasmFrame.functionIndexOrName.moduleName();
            if (moduleName.isEmpty())
                return makeString("wasm-function["_s, wasmFrame.functionIndex, ']');
            return makeString(moduleName, ":wasm-function["_s, wasmFrame.functionIndex, ']');
        }
#if ENABLE(AOT)
        , [this](const CompiledFrameData&) -> String {
            return representsHostFunction() ? "[native code]"_s : AOT::sourceProviderURLOf(compiledFrame(), compiledPosition());
        }
#endif
    );
}

String StackFrame::sourceURLStripped(VM& vm) const
{
    return WTF::switchOn(m_frameData,
        [&vm, this](const JSFrameData& jsFrame) -> String {
            if (isAsyncFrameWithoutCodeBlock()) {
                ASSERT(jsFrame.callee);
                ASSERT(!jsFrame.codeBlock);
                JSFunction* calleeFn = dynamicDowncast<JSFunction>(jsFrame.callee.get());
                return processSourceURL(vm, *this, calleeFn->jsExecutable()->sourceURLStripped());
            }

            if (!jsFrame.codeBlock)
                return "[native code]"_s;
            return processSourceURL(vm, *this, jsFrame.codeBlock->ownerExecutable()->sourceURLStripped());
        },
        [](const WasmFrameData& wasmFrame) -> String {
            const auto& moduleName = wasmFrame.functionIndexOrName.moduleName();
            if (moduleName.isEmpty())
                return makeString("wasm-function["_s, wasmFrame.functionIndex, ']');
            return makeString(moduleName, ":wasm-function["_s, wasmFrame.functionIndex, ']');
        }
#if ENABLE(AOT)
        , [this](const CompiledFrameData&) -> String {
            return representsHostFunction() ? "[native code]"_s : AOT::sourceProviderURLOf(compiledFrame(), compiledPosition());
        }
#endif
    );
}

String StackFrame::functionName(VM& vm) const
{
    return WTF::switchOn(m_frameData,
        [&vm](const JSFrameData& jsFrame) -> String {
            if (jsFrame.codeBlock) {
                switch (jsFrame.codeBlock->codeType()) {
                case EvalCode:
                    return "eval code"_s;
                case ModuleCode:
                    return "module code"_s;
                case GlobalCode:
                    return "global code"_s;
                case FunctionCode:
                    break;
                }
            }
            String name;
            if (jsFrame.callee && jsFrame.callee->isObject())
                name = getCalculatedDisplayName(vm, uncheckedDowncast<JSObject>(jsFrame.callee.get())).impl();
            else if (jsFrame.codeBlock) {
                if (auto* executable = dynamicDowncast<FunctionExecutable>(jsFrame.codeBlock->ownerExecutable()))
                    name = executable->ecmaNameWithoutGC();
            }

            if (name.isNull())
                return emptyString();

            if (jsFrame.m_isAsyncFrame)
                return makeString("async "_s, name);

            return name;
        },
        [](const WasmFrameData& wasmFrame) -> String {
            if (wasmFrame.functionIndexOrName.isEmpty() || !wasmFrame.functionIndexOrName.nameSection())
                return "wasm-stub"_s;
            if (wasmFrame.functionIndexOrName.isIndex())
                return WTF::toString(wasmFrame.functionIndexOrName.index());
            const String& name = *wasmFrame.functionIndexOrName.name();
            return name.isEmpty() ? emptyString() : name;
        }
#if ENABLE(AOT)
        , [&vm](const CompiledFrameData& compiledFrame) -> String {
            return compiledFunctionName(vm, compiledFrame, AOT::FunctionDescription(compiledFrame.frame.function));
        }
#endif
    );
}

LineColumn StackFrame::computeLineAndColumn() const
{
    if (auto* jsFrame = std::get_if<JSFrameData>(&m_frameData)) {
        if (!jsFrame->codeBlock)
            return { };
        auto lineColumn = jsFrame->codeBlock->lineColumnForBytecodeIndex(jsFrame->bytecodeIndex);

        ScriptExecutable* executable = jsFrame->codeBlock->ownerExecutable();
        if (std::optional<int> overrideLineNumber = executable->overrideLineNumber(jsFrame->codeBlock->vm()))
            lineColumn.line = overrideLineNumber.value();

        return lineColumn;
    }
#if ENABLE(AOT)
    if (auto position = compiledPosition())
        return position->lineColumn;
#endif
    return { };
}

// A `data:` URL is the whole script, so one frame can be tens of thousands of characters long.
// Sentry caps its own stack lines at 1024, so use the same number.
// FIXME: other schemes, and other places that print a source URL, are not capped.
// https://bugs.webkit.org/show_bug.cgi?id=323716
static constexpr unsigned maximumDataURLLengthInStackTrace = 1024;

static StringView truncateLongDataURL(StringView sourceURL)
{
    if (sourceURL.length() <= maximumDataURLLengthInStackTrace)
        return sourceURL;
    if (!protocolIs(sourceURL, "data"_s))
        return sourceURL;

    // Don't cut in the middle of a %XX escape, or the URL won't decode.
    unsigned length = maximumDataURLLengthInStackTrace;
    size_t lastPercent = sourceURL.reverseFind('%', length - 1);
    if (lastPercent != notFound && length - lastPercent < 3)
        length = lastPercent;
    return sourceURL.left(length);
}

template<typename Functor>
ALWAYS_INLINE auto StackFrame::withPartsOfString(VM& vm, const Functor& functor) const
{
    String functionName;
    // sourceURL points into fullSourceURL, so keep fullSourceURL around.
    String fullSourceURL;
    LineColumn lineColumn;
    bool hasLineAndColumnInfo;
#if ENABLE(AOT)
    if (auto* compiledFrame = std::get_if<CompiledFrameData>(&m_frameData)) {
        AOT::FunctionDescription description(compiledFrame->frame.function);
        functionName = compiledFunctionName(vm, *compiledFrame, description);
        if (description.builtinKind() == AOT::StackTraceBuiltinKind::HostFunction)
            return functor(functionName, "@[native code]"_s);
        auto position = AOT::positionOf(compiledFrame->frame);
        fullSourceURL = AOT::sourceProviderURLOf(compiledFrame->frame, position);
        if (!fullSourceURL.isEmpty() && position && position->source)
            fullSourceURL = AOT::displayPathOf(*position);
        hasLineAndColumnInfo = true;
        if (position)
            lineColumn = position->lineColumn;
    } else
#endif
    {
        functionName = this->functionName(vm);
        fullSourceURL = this->sourceURLStripped(vm);
        hasLineAndColumnInfo = this->hasLineAndColumnInfo();
        if (hasLineAndColumnInfo && !fullSourceURL.isEmpty())
            lineColumn = computeLineAndColumn();
    }
    auto sourceURL = truncateLongDataURL(fullSourceURL);

    if (sourceURL.isEmpty() || !hasLineAndColumnInfo)
        return functor(functionName, '@', sourceURL);
    return functor(functionName, '@', sourceURL, ':', lineColumn.line, ':', lineColumn.column);
}

String StackFrame::toString(VM& vm) const
{
    return withPartsOfString(vm, [](const auto&... parts) {
        return makeString(parts...);
    });
}

void StackFrame::appendTo(VM& vm, StringBuilder& builder) const
{
    withPartsOfString(vm, [&](const auto&... parts) {
        builder.append(parts...);
    });
}

} // namespace JSC
