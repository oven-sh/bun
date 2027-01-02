/**
 * This source code is licensed under the terms found in the LICENSE file in
 * node-jsc's root directory.
 */

#include "config.h"
#include "ErrorStackTrace.h"
#include "JSCommonJSModule.h"
#include "NodeVMScript.h"
#include <JavaScriptCore/GetterSetter.h>
#include <JavaScriptCore/JSGenerator.h>
#include <JavaScriptCore/StructureInlines.h>
#include "JavaScriptCore/CallData.h"
#include "JavaScriptCore/CodeType.h"
#include "JavaScriptCore/Error.h"
#include "JavaScriptCore/ExecutableBase.h"
#include "JavaScriptCore/JSType.h"
#include "wtf/text/OrdinalNumber.h"

#include <JavaScriptCore/TopExceptionScope.h>
#include <JavaScriptCore/DebuggerPrimitives.h>
#include <JavaScriptCore/Exception.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/ErrorInstance.h>
#include <JavaScriptCore/StackVisitor.h>
#include <JavaScriptCore/NativeCallee.h>
#include <JavaScriptCore/Interpreter.h>
#include <JavaScriptCore/VMEntryRecord.h>
#include <wtf/IterationStatus.h>
#include <wtf/ScopedLambda.h>
#include <JavaScriptCore/CodeBlock.h>
#include <JavaScriptCore/FunctionCodeBlock.h>

#include "ErrorStackFrame.h"

#include <array>
#include <bit>

using namespace JSC;
using namespace WebCore;

namespace Zig {

static ImplementationVisibility getImplementationVisibility(JSC::CodeBlock* codeBlock)
{

    if (auto* executable = codeBlock->ownerExecutable()) {
        return executable->implementationVisibility();
    }

    return ImplementationVisibility::Public;
}

bool isImplementationVisibilityPrivate(JSC::StackVisitor& visitor)
{
    ImplementationVisibility implementationVisibility = [&]() -> ImplementationVisibility {
        if (visitor->callee().isCell()) {
            if (auto* callee = visitor->callee().asCell()) {
                if (auto* jsFunction = dynamicDowncast<JSFunction>(callee)) {
                    if (auto* executable = jsFunction->executable())
                        return executable->implementationVisibility();
                }
            }
        }

        if (auto* codeBlock = visitor->codeBlock()) {
            return getImplementationVisibility(codeBlock);
        }

#if ENABLE(WEBASSEMBLY)
        if (visitor->isNativeCalleeFrame())
            return visitor->callee().asNativeCallee()->implementationVisibility();
#endif

        return ImplementationVisibility::Public;
    }();

    return implementationVisibility != ImplementationVisibility::Public;
}

bool isImplementationVisibilityPrivate(const JSC::StackFrame& frame)
{
    ImplementationVisibility implementationVisibility = [&]() -> ImplementationVisibility {

#if ENABLE(WEBASSEMBLY)
        if (frame.isWasmFrame())
            return ImplementationVisibility::Public;
#endif

#if ENABLE(AOT)
        // The walk over compiled code lists the frames that are shown. The function object that names such a frame enters compiled code through an executable that is shown nowhere.
        if (frame.isCompiledFrame())
            return ImplementationVisibility::Public;
#endif

        if (auto* callee = frame.callee()) {
            if (auto* jsFunction = dynamicDowncast<JSFunction>(callee)) {
                if (auto* executable = jsFunction->executable())
                    return executable->implementationVisibility();
            }
        }

        if (auto* codeBlock = frame.codeBlock()) {
            return getImplementationVisibility(codeBlock);
        }

        return ImplementationVisibility::Public;
    }();

    return implementationVisibility != ImplementationVisibility::Public;
}

JSCStackTrace JSCStackTrace::fromExisting(JSC::VM& vm, const WTF::Vector<JSC::StackFrame>& existingFrames)
{
    WTF::Vector<JSCStackFrame> newFrames;

    size_t frameCount = existingFrames.size();
    if (0 == frameCount) {
        return JSCStackTrace();
    }

    newFrames.reserveInitialCapacity(frameCount);
    for (size_t i = 0; i < frameCount; i++) {
        if (JSC::Options::useV8StackTraces() && (isTimerDispatchFrame(existingFrames[i]) || isFrameOmittedByV8(vm, existingFrames, i))) [[unlikely]]
            continue;
        if (!isImplementationVisibilityPrivate(existingFrames.at(i))) {
            newFrames.constructAndAppend(vm, existingFrames.at(i));
        }
    }

    return JSCStackTrace(newFrames);
}

// Which entry into the VM the frames of suspended async functions follow is decided
// among all entries that resumed one. A walk that ends early decides alike if there
// is no second one.
static bool severalEntriesResumedAsyncFunctions(JSC::VM& vm)
{
    bool hasFoundOne = false;
    for (JSC::EntryFrame* entryFrame = vm.topEntryFrame; entryFrame; entryFrame = vmEntryRecord(entryFrame)->prevTopEntryFrame()) {
        if (!JSC::Interpreter::asyncFunctionIn(vmEntryRecord(entryFrame)->m_context))
            continue;
        if (hasFoundOne)
            return true;
        hasFoundOne = true;
    }
    return false;
}

static bool isGeneratorOrAsyncBody(JSC::JSCell* callee, JSValue);

void JSCStackTrace::getFramesForCaller(JSC::VM& vm, JSC::CallFrame* callFrame, JSC::JSCell* owner, JSC::JSValue caller, WTF::Vector<JSC::StackFrame>& stackTrace, size_t stackTraceLimit)
{
    UNUSED_PARAM(callFrame);

    JSC::JSObject* callerObject = caller.getObject();
    // Made at the first frame that is not the caller's by identity.
    std::optional<WTF::String> nameOfCaller;

    // A deep stack holds the same few functions over and over, and their names take
    // longer to make than to compare.
    struct FunctionOfFrame {
        const void* callee { nullptr };
        uintptr_t code { 0 };
        bool operator==(const FunctionOfFrame&) const = default;
    };
    std::array<FunctionOfFrame, 8> functionsWithOtherNames;

    // We match by cell identity first, then by name — name matching is needed
    // because a resumed async function's frame callee is the generator's `next`
    // function (a different cell) but Zig::functionName still reports the
    // original async function's name.
    auto isFrameOfCaller = [&](const JSC::StackFrame& frame) {
        if (frame.callee() == callerObject)
            return true;
        FunctionOfFrame function { frame.callee(), std::bit_cast<uintptr_t>(frame.codeBlock()) };
#if ENABLE(AOT)
        if (frame.isCompiledFrame()) {
            const auto& compiledFrame = frame.compiledFrame();
            function.code = static_cast<uintptr_t>(compiledFrame.function.index()) << 2 | 1;
        }
#endif
        auto& functionWithOtherName = functionsWithOtherNames[((std::bit_cast<uintptr_t>(function.callee) >> 4) + (function.code >> 2)) % functionsWithOtherNames.size()];
        if (functionWithOtherName == function)
            return false;
#if ENABLE(AOT)
        if (frame.isCompiledFrame()) {
            if (JSC::AOT::isClosureOf(callerObject, frame.compiledFrame().function))
                return true;
        }
#endif
        if (JSC::Options::useV8StackTraces() && frame.callee() && isGeneratorOrAsyncBody(frame.callee(), caller)) [[unlikely]]
            return true;
        if (!nameOfCaller)
            nameOfCaller = Zig::functionName(vm, callerObject);
        const WTF::String& callerName = *nameOfCaller;
        if (callerName.isEmpty())
            return false;
        if (Zig::functionName(vm, frame, nullptr) == callerName)
            return true;
        functionWithOtherName = function;
        return false;
    };

    // stackTraceLimit must apply to visible frames AFTER Bun's filter and AFTER
    // caller removal, not to raw frames from JSC, so both are decided while JSC
    // walks: the walk ends at the last frame that is shown, however deep the stack is.
    //
    // JSC's getStackTrace uses StackVisitor::isImplementationVisibilityPrivate
    // which differs from Bun's helper — filter to keep behavior consistent
    // with new Error() stack formatting.
    //
    // The frame of the caller is kept until the walk is over. It tells whether the
    // frames of suspended async functions come in front of the caller or behind it.
    bool hasFoundCaller = false;
    auto isWanted = [&](const JSC::StackFrame& frame) {
        if (isImplementationVisibilityPrivate(frame))
            return false;
        if (!hasFoundCaller)
            hasFoundCaller = isFrameOfCaller(frame);
        return hasFoundCaller;
    };
    JSC::Interpreter::StackFrameFilter filter = isWanted;

    constexpr size_t everyFrame = std::numeric_limits<size_t>::max();
    size_t framesToCollect = stackTraceLimit == everyFrame || !callerObject ? stackTraceLimit : stackTraceLimit + 1;
    for (;; framesToCollect = everyFrame) {
        // Delegate to Interpreter::getStackTrace which includes async stack frames
        // (from the await chain via getAsyncStackTrace). The previous hand-rolled
        // StackVisitor::visit walk only collected synchronous frames.
        //
        // We always collect with framesToSkip=1 (to drop Error.captureStackTrace
        // itself) and without the caller argument, because Interpreter::getStackTrace's
        // built-in caller filtering skips entry-frame tracking during the skip phase,
        // which loses async frames when the caller is the innermost sync frame.
        hasFoundCaller = !callerObject;
        stackTrace.shrink(0);
        vm.interpreter.getStackTrace(owner, stackTrace, 1, framesToCollect, nullptr, nullptr, nullptr, &filter);

        // Match V8: if the caller is not found anywhere in the sync portion of the
        // stack, remove everything.
        if (!hasFoundCaller) {
            stackTrace.shrink(0);
            return;
        }

        bool hasEveryFrame = stackTrace.size() < framesToCollect;
        if (hasEveryFrame)
            break;
        stackTrace.shrink(framesToCollect);
        bool hasAsyncFrame = false;
        bool hasPrivateAsyncFrame = false;
        for (const auto& frame : stackTrace) {
            if (!frame.isAsyncFrame())
                continue;
            hasAsyncFrame = true;
            hasPrivateAsyncFrame |= isImplementationVisibilityPrivate(frame);
        }
        if (!hasPrivateAsyncFrame && !(hasAsyncFrame && severalEntriesResumedAsyncFunctions(vm)))
            break;
    }

    stackTrace.removeAllMatching([](const JSC::StackFrame& frame) {
        return frame.isAsyncFrame() && isImplementationVisibilityPrivate(frame);
    });

    // Match V8: remove all frames up to and including the caller.
    if (callerObject) {
        if (stackTrace.first().isAsyncFrame()) {
            stackTrace.shrink(0);
            return;
        }
        stackTrace.removeAt(0);
    }

    if (stackTrace.size() > stackTraceLimit)
        stackTrace.shrink(stackTraceLimit);
}

static bool isVisibleBuiltinFunction(JSC::ScriptExecutable* executable)
{
    return executable && !Zig::sourceURL(executable->source()).isEmpty();
}

JSC::FunctionExecutable* suspendedFunctionWithoutCode(const JSC::StackFrame& frame)
{
    if (!frame.isAsyncFrameWithoutCodeBlock())
        return nullptr;
    auto* function = dynamicDowncast<JSC::JSFunction>(frame.callee());
    return function && !function->isHostFunction() ? function->jsExecutable() : nullptr;
}

JSC::LineColumn lineAndColumn(const JSC::StackFrame& frame)
{
    if (auto* executable = suspendedFunctionWithoutCode(frame)) [[unlikely]]
        return { static_cast<unsigned>(executable->firstLine()), executable->startColumn() };
    if (JSC::Options::useV8StackTraces() && frame.codeBlock() && frame.hasBytecodeIndex()) [[unlikely]] {
        auto position = Bun::getAdjustedPositionForBytecode(frame.codeBlock(), frame.bytecodeIndex());
        return { static_cast<unsigned>(position.line().oneBasedInt()), static_cast<unsigned>(position.column().oneBasedInt()) };
    }
    return frame.computeLineAndColumn();
}

String evalOrigin(const JSC::StackFrame& frame)
{
    auto* provider = frame.codeBlock() ? frame.codeBlock()->source().provider() : nullptr;
    return provider && !provider->evalOrigin().isNull() && provider->sourceURLDirective().isEmpty() ? provider->evalOrigin() : String();
}

JSCStackFrame::JSCStackFrame(JSC::VM& vm, const JSC::StackFrame& frame)
    : m_vm(vm)
    , m_stackFrame(&frame)
    , m_codeBlock(nullptr)
    , m_bytecodeIndex(JSC::BytecodeIndex())
    , m_sourceURL()
    , m_functionName()
    , m_isWasmFrame(false)
    , m_isAsync(frame.isAsyncFrame())
    , m_sourcePositionsState(SourcePositionsState::NotCalculated)
{
    m_callee = frame.callee();

    // Based on JSC's GetStackTraceFunctor (Interpreter.cpp)
    if (frame.isWasmFrame()) {
        m_wasmFunctionIndexOrName = frame.wasmFunctionIndexOrName();
        m_isWasmFrame = true;
    } else if (auto* codeBlock = frame.codeBlock()) {
        auto* unlinkedCodeBlock = codeBlock->unlinkedCodeBlock();
        if (!unlinkedCodeBlock->isBuiltinFunction() || isVisibleBuiltinFunction(codeBlock->ownerExecutable())) {
            m_codeBlock = codeBlock;
            m_executable = codeBlock->ownerExecutable();
            m_bytecodeIndex = frame.bytecodeIndex();
        }

        auto codeType = codeBlock->codeType();
        if (codeType == JSC::FunctionCode || codeType == JSC::EvalCode) {
            m_isFunctionOrEval = true;
        }
    } else if (auto* executable = suspendedFunctionWithoutCode(frame)) {
        if (!executable->isBuiltinFunction() || isVisibleBuiltinFunction(executable))
            m_executable = executable;
        m_isFunctionOrEval = true;
#if ENABLE(AOT)
    } else if (frame.isCompiledFrame()) {
        m_isAOTCompiled = true;
        if (auto position = frame.compiledPosition(); position && frame.hasLineAndColumnInfo()) {
            m_sourcePositions = { OrdinalNumber::fromOneBasedInt(position->startOfExpression().line), OrdinalNumber::fromOneBasedInt(position->startOfExpression().column) };
            m_sourcePositionsState = SourcePositionsState::Calculated;
            m_isFunctionOrEval = frame.codeType() == JSC::FunctionCode || frame.codeType() == JSC::EvalCode;
            if (!JSC::AOT::FunctionDescription(frame.compiledFrame().function).isHelperOfCompiler() && !position->isInEvaluatedString)
                m_compiledModule = position->source;
        }
        return;
#endif
    }

    if (!m_codeBlock && hasSourcePosition(frame)) {
        auto lineColumn = lineAndColumn(frame);
        m_sourcePositions = { OrdinalNumber::fromOneBasedInt(lineColumn.line), OrdinalNumber::fromOneBasedInt(lineColumn.column) };
        m_sourcePositionsState = SourcePositionsState::Calculated;
    }
}

intptr_t JSCStackFrame::sourceID() const
{
    return m_executable ? m_executable->sourceID() : JSC::noSourceID;
}

JSC::JSString* JSCStackFrame::sourceURL()
{
    if (!m_sourceURL) {
        m_sourceURL = retrieveSourceURL();
    }

    return jsString(this->m_vm, m_sourceURL.impl());
}

JSC::JSString* JSCStackFrame::functionName()
{
    if (!m_functionName) {
        m_functionName = retrieveFunctionName();
    }

    return jsString(this->m_vm, m_functionName.impl());
}

JSCStackFrame::SourcePositions* JSCStackFrame::getSourcePositions()
{
    if (SourcePositionsState::NotCalculated == m_sourcePositionsState) {
        m_sourcePositionsState = calculateSourcePositions() ? SourcePositionsState::Calculated : SourcePositionsState::Failed;
    }

    return (SourcePositionsState::Calculated == m_sourcePositionsState) ? &m_sourcePositions : nullptr;
}

ALWAYS_INLINE String JSCStackFrame::retrieveSourceURL()
{
    static const auto sourceURLWasmString = MAKE_STATIC_STRING_IMPL("[wasm code]");

    if (m_isWasmFrame) {
        return String(sourceURLWasmString);
    }

    auto url = m_isAOTCompiled ? Zig::sourceURL(m_vm, *m_stackFrame) : Zig::sourceURL(m_codeBlock);
    if (!url.isEmpty()) {
        return url;
    }

    if (m_callee && m_callee->isObject()) {
        if (auto* jsFunction = dynamicDowncast<JSFunction>(m_callee)) {
            WTF::String url = Zig::sourceURL(m_vm, jsFunction);
            if (!url.isEmpty()) {
                return url;
            }
        }
    }

    // BUGFIX: Don't return empty string which breaks the 'bindings' npm package
    // The bindings package uses Error.prepareStackTrace to find the calling module
    // but empty filenames cause it to use the wrong module root directory
    // Instead, try to get some identifying information for this frame

    // Try to use sourceID if available
    if (m_codeBlock) {
        auto sourceID = m_codeBlock->ownerExecutable()->sourceID();
        if (sourceID != JSC::noSourceID) {
            // Use a placeholder that includes the sourceID to make frames distinguishable
            return makeString("[source:"_s, sourceID, "]"_s);
        }
    }

    // Last resort: return a distinguishable placeholder instead of empty string
    return "[unknown]"_s;
}

ALWAYS_INLINE String JSCStackFrame::retrieveFunctionName()
{

    if (m_isWasmFrame) {
        return JSC::Wasm::makeString(m_wasmFunctionIndexOrName);
    }

    if (m_callee) {
        auto* calleeObject = m_callee->getObject();
        if (calleeObject) {
            return Zig::functionName(m_vm, calleeObject);
        }
    }

    if (m_codeBlock) {
        auto functionName = Zig::functionName(m_vm, m_codeBlock);
        if (!functionName.isEmpty()) {
            return functionName;
        }
    }

    if (m_isAOTCompiled)
        return Zig::functionName(m_vm, *m_stackFrame, nullptr);

    return emptyString();
}

// General flow here is based on JSC's appendSourceToError (ErrorInstance.cpp)
bool JSCStackFrame::calculateSourcePositions()
{
    if (!m_codeBlock) {
        return false;
    }
    if (!hasBytecodeIndex()) {
        return false;
    }

    auto location = Bun::getAdjustedPositionForBytecode(m_codeBlock, m_bytecodeIndex);
    m_sourcePositions.line = location.line();
    m_sourcePositions.column = location.column();

    return true;
}

String sourceURL(const JSC::SourceOrigin& origin)
{
    if (origin.isNull()) {
        return String();
    }

    // What node:vm makes of an empty file name.
    const String& string = origin.string();
    return string == "file:///"_s ? String() : string;
}

String sourceURL(JSC::SourceProvider* sourceProvider)
{
    if (!sourceProvider) [[unlikely]] {
        return String();
    }

    String url = sourceProvider->sourceURLDirective();
    if (!url.isEmpty()) {
        return url;
    }

    url = sourceProvider->sourceURL();
    if (!url.isEmpty()) {
        return url;
    }

    const auto& origin = sourceProvider->sourceOrigin();
    return sourceURL(origin);
}

String sourceURL(const JSC::SourceCode& sourceCode)
{
    return sourceURL(sourceCode.provider());
}

String sourceURL(JSC::CodeBlock& codeBlock)
{
    if (!codeBlock.ownerExecutable()) {
        return String();
    }

    const auto& source = codeBlock.source();
    return sourceURL(source);
}

String sourceURL(JSC::CodeBlock* codeBlock)
{
    if (!codeBlock) [[unlikely]] {
        return String();
    }

    return Zig::sourceURL(*codeBlock);
}

#if ENABLE(AOT)
String externalSourceMapFileURL()
{
#if OS(WINDOWS)
    static const auto url = MAKE_STATIC_STRING_IMPL("B:\\~BUN\\root\\compiled.js");
#else
    static const auto url = MAKE_STATIC_STRING_IMPL("/$bunfs/root/compiled.js");
#endif
    return String(url);
}

String externalSourceMapDisplayPath()
{
    static const auto path = MAKE_STATIC_STRING_IMPL(AOT_BUILD_FOLDER_PREFIX "compiled.js");
    return String(path);
}

static bool hasFileInExternalSourceMap(const JSC::AOT::FunctionDescription& function)
{
    return hasExternalSourceMap() && function.isOfProgram();
}

String sourceURL(const JSC::AOT::TraceFrame& frame, const JSC::AOT::SourcePosition& position)
{
    JSC::AOT::FunctionDescription function(frame.function);
    if (function.isHelperOfCompiler()) [[unlikely]]
        return JSC::AOT::compilerHelpersModule;
    if (position.source)
        return JSC::AOT::sourceURLOf(position);
    return hasFileInExternalSourceMap(function) ? externalSourceMapFileURL() : String();
}

String displayPath(const JSC::AOT::TraceFrame& frame, const JSC::AOT::SourcePosition& position)
{
    JSC::AOT::FunctionDescription function(frame.function);
    if (function.isHelperOfCompiler()) [[unlikely]]
        return JSC::AOT::compilerHelpersModule;
    if (position.source)
        return JSC::AOT::displayPathOf(position);
    return hasFileInExternalSourceMap(function) ? externalSourceMapDisplayPath() : String();
}
#endif

String sourceURL(JSC::VM& vm, const JSC::StackFrame& frame)
{
    if (frame.isWasmFrame()) {
        return "[wasm code]"_s;
    }

    if (!frame.hasLineAndColumnInfo()) [[unlikely]] {
        if (auto* executable = suspendedFunctionWithoutCode(frame))
            return sourceURL(executable->source());
        return "[native code]"_s;
    }

#if ENABLE(AOT)
    if (frame.isCompiledFrame()) [[unlikely]] {
        auto position = frame.compiledPosition();
        return position ? sourceURL(frame.compiledFrame(), *position) : String();
    }
#endif

    return sourceURL(frame.codeBlock());
}

String displayPath(JSC::VM& vm, const JSC::StackFrame& frame)
{
#if ENABLE(AOT)
    if (frame.isCompiledFrame() && frame.hasLineAndColumnInfo()) [[unlikely]] {
        auto position = frame.compiledPosition();
        return position ? displayPath(frame.compiledFrame(), *position) : String();
    }
#endif

    return sourceURL(vm, frame);
}

String sourceURL(JSC::StackVisitor& visitor)
{
    switch (visitor->codeType()) {
    case JSC::StackVisitor::Frame::Eval:
    case JSC::StackVisitor::Frame::Module:
    case JSC::StackVisitor::Frame::Function:
    case JSC::StackVisitor::Frame::Global: {
#if ENABLE(AOT)
        if (visitor->isCompiledFrame())
            return hasFileInExternalSourceMap(JSC::AOT::FunctionDescription(visitor->compiledFrame().function)) ? externalSourceMapFileURL() : visitor->compiledFrame().sourceURL();
#endif
        return sourceURL(visitor->codeBlock());
    }
    case JSC::StackVisitor::Frame::Native:
        return "[native code]"_s;
    case JSC::StackVisitor::Frame::Wasm:
        return "[wasm code]"_s;
    }

    RELEASE_ASSERT_NOT_REACHED();
}

String sourceURL(JSC::VM& vm, JSC::JSFunction* function)
{
    auto* executable = function->executable();
    if (!executable || executable->isHostFunction()) {
        return String();
    }

    return Zig::sourceURL(function->jsExecutable()->source());
}

String functionName(JSC::VM& vm, JSC::CodeBlock* codeBlock)
{
    auto codeType = codeBlock->codeType();

    auto* executable = codeBlock->ownerExecutable();
    if (!executable) {
        return String();
    }

    if (codeType == JSC::FunctionCode) {
        return uncheckedDowncast<JSC::FunctionExecutable>(executable)->ecmaNameWithoutGC();
    }

    return String();
}

String functionName(JSC::VM& vm, JSC::JSObject* object)
{
    WTF::String functionName;
    auto jstype = object->type();
    if (jstype == JSC::ProxyObjectType) return {};

    // First try the "name" property, if it is a plain data property. This also names frames at the
    // end of a collection, where nothing may be allocated in the heap and no script may run, and a
    // stack must read the same whenever it is formatted, so nothing here or below does either.
    {
        unsigned attributes;
        PropertyOffset offset = object->structure()->getConcurrently(JSC::Identifiers::nameAtom().impl(), attributes);
        if (offset != invalidOffset && !(attributes & (PropertyAttribute::Accessor | PropertyAttribute::CustomAccessorOrValue))) {
            JSValue functionNameValue = object->getDirect(offset);
            if (functionNameValue && functionNameValue.isString()) {
                auto name = asString(functionNameValue)->tryGetValueWithoutGC();
                if (!isEmpty(name))
                    return String { name->get() };
            }
        }
    }

    {
        // Then try the "displayName" property (what this does internally)
        auto topExceptionScope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        functionName = JSC::getCalculatedDisplayName(vm, object);
        if (topExceptionScope.exception()) [[unlikely]] {
            (void)topExceptionScope.tryClearException();
        }
    }

    {
        if (functionName.isEmpty()) {
            if (jstype == JSC::JSFunctionType) {
                auto* function = uncheckedDowncast<JSC::JSFunction>(object);
                functionName = function->nameWithoutGC(vm);
                if (functionName.isEmpty() && !function->isHostFunction()) {
                    functionName = function->jsExecutable()->ecmaNameWithoutGC();
                }
            } else if (jstype == JSC::InternalFunctionType) {
                functionName = uncheckedDowncast<JSC::InternalFunction>(object)->name();
            }
        }
    }

    // The accessors of built-in modules read as they do in Node.js.
    if (jstype == JSC::JSFunctionType && !functionName.isEmpty()) {
        auto* function = uncheckedDowncast<JSC::JSFunction>(object);
        if (function->isBuiltinFunction()) {
            auto parseMode = function->jsExecutable()->parseMode();
            if (parseMode == SourceParseMode::GetterMode)
                return makeStringWithFallback(functionName, "get "_s, functionName);
            if (parseMode == SourceParseMode::SetterMode)
                return makeStringWithFallback(functionName, "set "_s, functionName);
        }
    }

    return functionName;
}

#if ENABLE(AOT)
static String compiledFunctionName(JSC::VM& vm, const JSC::StackFrame& frame)
{
    JSC::AOT::FunctionDescription description(frame.compiledFrame().function);
    if (frame.isAsyncFrame() || frame.compiledFrame().isAtFailedTailCall)
        return description.name(vm);
    return description.stackTraceName(vm);
}

static String functionNameOfCompiledFrame(JSC::VM& vm, const JSC::StackFrame& frame, unsigned int* flags)
{
    if (!frame.hasLineAndColumnInfo())
        return compiledFunctionName(vm, frame);

    auto codeType = frame.codeType();
    if (flags && (codeType == JSC::CodeType::FunctionCode || codeType == JSC::CodeType::EvalCode)) {
        *flags |= static_cast<unsigned int>(codeType == JSC::CodeType::EvalCode ? FunctionNameFlags::Eval : FunctionNameFlags::Function);
        // As below: only a frame that has its function object is marked.
        if (frame.isBuiltinFunction() && !frame.compiledFrame().isAtFailedTailCall)
            *flags |= static_cast<unsigned int>(FunctionNameFlags::Builtin);
    }

    WTF::String functionName;
    if (codeType == JSC::CodeType::FunctionCode && !(frame.isAsyncFrame() && JSC::AOT::FunctionDescription(frame.compiledFrame().function).isNamedByOwner()))
        functionName = compiledFunctionName(vm, frame);
    // `bun run` evaluates a module of the library as a function that has the name of the module.
    else if (codeType == JSC::CodeType::ModuleCode && JSC::AOT::FunctionDescription(frame.compiledFrame().function).isInRuntimeModule())
        functionName = sourceURL(vm, frame);

    if ((flags && (*flags & static_cast<unsigned int>(FunctionNameFlags::AddNewKeyword))) && frame.isConstructor() && !functionName.isEmpty())
        return makeStringWithFallback(functionName, "new "_s, functionName);

    return functionName;
}
#endif

String functionName(JSC::VM& vm, const JSC::StackFrame& frame, unsigned int* flags)
{
#if ENABLE(AOT)
    if (frame.isCompiledFrame()) [[unlikely]]
        return functionNameOfCompiledFrame(vm, frame, flags);
#endif

    bool isConstructor = false;
    WTF::String functionName;
    JSC::JSObject* callee = frame.callee() ? frame.callee()->getObject() : nullptr;

    if (frame.hasLineAndColumnInfo()) {
        auto* codeblock = frame.codeBlock();
        if (codeblock->isConstructor()) {
            isConstructor = true;
        }

        auto codeType = codeblock->codeType();
        switch (codeType) {
        case JSC::CodeType::FunctionCode:
        case JSC::CodeType::EvalCode: {
            if (flags) {
                if (codeType == JSC::CodeType::EvalCode) {
                    *flags |= static_cast<unsigned int>(FunctionNameFlags::Eval);
                } else {
                    *flags |= static_cast<unsigned int>(FunctionNameFlags::Function);
                }
            }
            if (callee) {
                functionName = Zig::functionName(vm, callee);

                if (flags && codeblock->unlinkedCodeBlock()->isBuiltinFunction()) {
                    *flags |= static_cast<unsigned int>(FunctionNameFlags::Builtin);
                }
            }
            break;
        }
        default: {
            break;
        }
        }

        if (functionName.isEmpty()) {
            functionName = Zig::functionName(vm, codeblock);
        }
    } else if (callee) {
        functionName = Zig::functionName(vm, callee);
        if (auto* executable = suspendedFunctionWithoutCode(frame); executable && flags)
            *flags |= FunctionNameFlags::Function | (executable->isBuiltinFunction() ? FunctionNameFlags::Builtin : FunctionNameFlags::None);
    }

    if ((flags && (*flags & static_cast<unsigned int>(FunctionNameFlags::AddNewKeyword))) && isConstructor && !functionName.isEmpty()) {
        return makeStringWithFallback(functionName, "new "_s, functionName);
    }

    return functionName;
}

// Bounds the objects, properties and characters that naming one frame looks at.
static constexpr unsigned maxFrameNameLookupSteps = 256;

static JSC::JSObject* nextInPrototypeChain(JSC::JSObject* object, unsigned& steps)
{
    if (object->type() == JSC::ProxyObjectType || ++steps >= maxFrameNameLookupSteps)
        return nullptr;
    return object->getPrototypeDirect().getObject();
}

static JSValue dataPropertyWithoutGC(JSC::JSObject* object, JSC::PropertyName name)
{
    for (unsigned steps = 0; object; object = nextInPrototypeChain(object, steps)) {
        unsigned attributes;
        PropertyOffset offset = object->structure()->getConcurrently(name.uid(), attributes);
        if (offset != invalidOffset)
            return attributes & (PropertyAttribute::Accessor | PropertyAttribute::CustomAccessorOrValue) ? JSValue() : object->getDirect(offset);
    }
    return {};
}

static String receiverTypeName(JSC::VM& vm, JSValue receiver)
{
    if (receiver.isString())
        return "String"_s;
    if (receiver.isNumber())
        return "Number"_s;
    if (receiver.isBoolean())
        return "Boolean"_s;
    if (receiver.isSymbol())
        return "Symbol"_s;
    if (receiver.isBigInt())
        return "BigInt"_s;
    JSC::JSObject* object = asObject(receiver);
    if (object->type() == JSC::ProxyObjectType)
        return "Proxy"_s;
    if (object->isCallable()) {
        auto* function = dynamicDowncast<JSC::JSFunction>(object);
        bool isClass = !function || function->isHostOrBuiltinFunction() || function->jsExecutable()->isClassConstructorFunction();
        String name = isClass ? functionName(vm, object) : String();
        return name.isEmpty() ? "Function"_s : name;
    }
    if (auto* generator = dynamicDowncast<JSC::JSGenerator>(object)) {
        JSValue body = generator->internalField(static_cast<unsigned>(JSC::JSGenerator::Field::Next)).get();
        if (String name = body.isObject() ? functionName(vm, asObject(body)) : String(); !name.isEmpty())
            return name;
    }
    // What the functions of node:fs are bound to.
    if (object->classInfo()->className == "NodeJSFS"_s)
        return "Object"_s;
    JSValue constructor = dataPropertyWithoutGC(object, JSC::Identifiers::constructorAtom());
    String name = constructor && constructor.isObject() ? functionName(vm, asObject(constructor)) : String();
    if (!name.isEmpty() && name != "Object"_s)
        return name;
    if (JSValue tag = dataPropertyWithoutGC(object, JSC::Identifiers::toStringTagSymbol()); tag && tag.isString())
        return asString(tag)->tryGetValueWithoutGC()->get();
    return "Object"_s;
}

// JSC compiles the body of an async function or a generator as a separate function.
static NEVER_INLINE bool isGeneratorOrAsyncBody(JSC::JSCell* callee, JSValue value)
{
    BUN_REMOVABLE_DEFINITION(Tools, isGeneratorOrAsyncBody);
    auto* body = dynamicDowncast<JSC::JSFunction>(callee);
    auto* function = value ? dynamicDowncast<JSC::JSFunction>(value) : nullptr;
    if (!body || !function || body->isHostFunction() || function->isHostFunction() || !isGeneratorOrAsyncFunctionBodyParseMode(body->jsExecutable()->parseMode()))
        return false;
    auto& source = function->jsExecutable()->source();
    if (source.provider() != body->jsExecutable()->source().provider() || source.endOffset() != body->jsExecutable()->source().endOffset())
        return false;
    for (JSC::JSScope* scope = body->scope(); scope; scope = scope->next()) {
        if (scope == function->scope())
            return true;
    }
    return false;
}

static String calleeMethodName(JSC::JSObject* receiver, JSC::JSCell* callee, StringView functionName)
{
    if (functionName.startsWith("get "_s) || functionName.startsWith("set "_s))
        functionName = functionName.substring(4);
    auto holdsCallee = [&](JSC::JSObject* object, PropertyOffset offset, unsigned attributes) {
        JSValue value = object->getDirect(offset);
        if (attributes & PropertyAttribute::Accessor) {
            auto* accessor = uncheckedDowncast<JSC::GetterSetter>(value);
            return accessor->getterConcurrently() == callee || accessor->setterConcurrently() == callee;
        }
        return value == JSValue(callee) || (!(attributes & PropertyAttribute::CustomAccessorOrValue) && isGeneratorOrAsyncBody(callee, value));
    };
    unsigned steps = 0;
    if (RefPtr key = functionName.toExistingAtomString().releaseImpl()) {
        for (JSC::JSObject* object = receiver; object; object = nextInPrototypeChain(object, steps)) {
            unsigned attributes;
            PropertyOffset offset = object->structure()->getConcurrently(key.get(), attributes);
            if (offset != invalidOffset && holdsCallee(object, offset, attributes))
                return functionName.toString();
        }
    }
    String found;
    bool isAmbiguous = false;
    for (JSC::JSObject* object = receiver; object && !isAmbiguous; object = nextInPrototypeChain(object, steps)) {
        object->structure()->forEachPropertyConcurrently([&](const PropertyTableEntry& entry) {
            if (++steps >= maxFrameNameLookupSteps)
                return false;
            if (entry.key()->isSymbol() || (entry.attributes() & PropertyAttribute::DontEnum) || !holdsCallee(object, entry.offset(), entry.attributes()))
                return true;
            isAmbiguous = !found.isNull();
            found = entry.key();
            return !isAmbiguous;
        });
    }
    return isAmbiguous ? String() : found;
}

static bool isIdentifierName(StringView name)
{
    if (isASCIIDigit(name[0]))
        return false;
    for (auto character : name.codeUnits()) {
        if (isASCII(character) && !isASCIIAlphanumeric(character) && character != '_' && character != '$')
            return false;
    }
    return true;
}

// FuncNameInferrer, for `a.b.c = function () {}`.
static String inferredName(JSC::FunctionExecutable* executable)
{
    StringView source = executable->source().provider()->source();
    unsigned end = executable->functionStart();
    unsigned lowest = end - std::min(end, maxFrameNameLookupSteps);
    auto skipSpaces = [&] {
        while (end > lowest && isASCIIWhitespace(source[end - 1]))
            end--;
    };
    skipSpaces();
    if (end < 2 || source[end - 1] != '=' || StringView("=!<>"_s).contains(source[end - 2]))
        return {};
    end--;
    skipSpaces();
    unsigned start = end;
    while (start > lowest && (isASCIIAlphanumeric(source[start - 1]) || source[start - 1] == '_' || source[start - 1] == '$' || source[start - 1] == '.'))
        start--;
    StringView path = source.substring(start, end - start);
    if (path.startsWith("this."_s))
        path = path.substring(5);
    if (path.startsWith('.'))
        path = path.substring(1);
    return makeStringByReplacingAll(path.toString(), ".prototype."_s, "."_s);
}

static bool isRequire(JSC::JSCell* callee)
{
    auto* function = callee ? dynamicDowncast<JSC::JSFunction>(callee) : nullptr;
    if (!function || !function->isHostFunction())
        return false;
    return function->nativeFunction() == JSC::toTagged(Bun::jsFunctionRequireCommonJS) || function->nativeFunction() == JSC::toTagged(Bun::jsFunctionRequireNativeModule);
}

NEVER_INLINE bool isFrameOmittedByV8(JSC::VM& vm, const WTF::Vector<JSC::StackFrame>& frames, size_t index)
{
    BUN_REMOVABLE_DEFINITION(Tools, isFrameOmittedByV8);
    auto& frame = frames[index];
    // hideFromStack(), which is hideStackFrames() in Node.js.
    if (auto* codeBlock = frame.codeBlock())
        return codeBlock->unlinkedCodeBlock()->isBuiltinFunction() && functionName(vm, frame, nullptr) == "::bunternal::"_s;
    // What putDirectNativeFunction() names a function under a private name.
    if (!frame.isWasmFrame() && !isRequire(frame.callee()) && functionName(vm, frame, nullptr) == "anonymous"_s)
        return true;
    auto* caller = index + 1 < frames.size() ? frames[index + 1].codeBlock() : nullptr;
    if (!caller || !frame.callee())
        return false;
    if (caller->instructionAt(frames[index + 1].bytecodeIndex())->opcodeID() == op_call_direct_eval)
        return functionName(vm, frame, nullptr) == "eval"_s;
    bool isNodeVMBinding = frame.callee()->inherits<Bun::NodeVMScriptConstructor>() || functionName(vm, frame, nullptr).startsWith("runIn"_s);
    return isNodeVMBinding && sourceURL(vm, frames[index + 1]) == "node:vm"_s;
}

// JSC calls this only while the stack is below its limit.
void appendTimerDispatchFrame(JSC::VM& vm, JSC::JSCell* owner, WTF::Vector<JSC::StackFrame>& frames, size_t)
{
    // The inspector lists every frame of a JSC::Exception, which is no object.
    if (frames.isEmpty() || !owner || !owner->isObject())
        return;
    JSValue receiver = frames.last().thisValue();
    auto* codeBlock = frames.last().codeBlock();
    if (!codeBlock || !receiver || !receiver.isObject())
        return;
    auto className = asObject(receiver)->classInfo()->className;
    bool isTimeout = className == "Timeout"_s;
    if (!isTimeout && className != "Immediate"_s)
        return;
    // What follows an `await` is called by the microtask queue.
    if (isGeneratorOrAsyncFunctionBodyParseMode(codeBlock->unlinkedCodeBlock()->parseMode()))
        return;
    frames.append(JSC::StackFrame());
    frames.last().setThisValue(vm, owner, jsBoolean(isTimeout));
}

// The positions are those of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/timers.js
ASCIILiteral timerDispatchLine(const JSC::StackFrame& frame)
{
    bool isTimeout = frame.thisValue().asBoolean();
    return isTimeout ? "\n    at listOnTimeout (node:internal/timers:685:17)"_s : "\n    at process.processImmediate (node:internal/timers:574:21)"_s;
}

static bool endsWithWord(StringView name, StringView word)
{
    if (!name.endsWith(word))
        return false;
    unsigned start = name.length() - word.length();
    return !start || name[start - 1] == '.' || name[start - 1] == ' ';
}

NEVER_INLINE FrameNames frameNames(JSC::VM& vm, const JSC::StackFrame& frame)
{
    BUN_REMOVABLE_DEFINITION(Tools, frameNames);
    FrameNames names;
    unsigned flags = 0;
    String name = functionName(vm, frame, &flags);
    JSC::CodeBlock* codeBlock = frame.codeBlock();
    JSC::JSCell* callee = frame.callee();
    JSValue receiver = frame.thisValue();
    names.isEngineBuiltin = !frame.isWasmFrame() && (!hasSourcePosition(frame) || ((flags & FunctionNameFlags::Builtin) && sourceURL(vm, frame).isEmpty()));

    if (callee && callee->inherits<JSC::JSPromise>()) {
        static constexpr std::array combinators { "all"_s, "allSettled"_s, "any"_s };
        auto packed = static_cast<uint64_t>(receiver.asNumber());
        names.promiseIndex = packed / 4;
        names.typeName = "Promise"_s;
        names.methodName = combinators[packed % 4];
        names.displayName = makeString("async Promise."_s, names.methodName);
        return names;
    }
    if (isRequire(callee)) {
        names.displayName = "require"_s;
        return names;
    }
    if (names.isEngineBuiltin && name == "processTicksAndRejections"_s) {
        names.isEngineBuiltin = false;
        names.displayName = "process.processTicksAndRejections"_s;
        names.sourceURL = "node:internal/process/task_queues"_s;
        return names;
    }
    if (String url = (flags & FunctionNameFlags::Builtin) ? sourceURL(vm, frame) : String(); url.startsWith("internal:"_s))
        names.sourceURL = makeString("node:internal/"_s, StringView(url).substring(9));

    names.evalOrigin = evalOrigin(frame);
    if (!names.evalOrigin.isNull()) {
        names.sourceURL = makeStringWithFallback(names.evalOrigin, names.evalOrigin, ", <anonymous>"_s);
        if (name.isEmpty() || name == "anonymous"_s)
            name = "eval"_s;
    }
    if (auto* executable = codeBlock ? dynamicDowncast<JSC::FunctionExecutable>(codeBlock->ownerExecutable()) : nullptr) {
        if (name.isEmpty())
            name = inferredName(executable);
        else if ((executable->isGetter() || executable->isSetter()) && !name.contains(' '))
            name = makeStringWithFallback(name, executable->isGetter() ? "get "_s : "set "_s, name);
    }

    bool isConstructor = codeBlock ? codeBlock->isConstructor() : callee && callee->inherits<JSC::InternalFunction>() && receiver && receiver.isObject() && asObject(receiver)->isCallable();
    if (isConstructor) {
        names.displayName = makeStringWithFallback(name, "new "_s, name.isEmpty() ? "<anonymous>"_s : name);
        return names;
    }
    if (flags & FunctionNameFlags::Eval) {
        names.displayName = "eval"_s;
        return names;
    }
    if (!receiver || receiver.isUndefinedOrNull() || (receiver.isObject() && (asObject(receiver)->type() == JSC::GlobalProxyType || asObject(receiver)->isGlobalObject()))) {
        names.displayName = WTF::move(name);
        return names;
    }

    names.typeName = receiverTypeName(vm, receiver);
    if (receiver.isObject())
        names.methodName = names.typeName == "Timeout"_s && !(flags & FunctionNameFlags::Builtin) && codeBlock ? "_onTimeout"_s : calleeMethodName(asObject(receiver), callee, name);
    if (name.isEmpty()) {
        names.displayName = makeStringWithFallback(names.typeName, names.typeName, '.', names.methodName.isEmpty() ? "<anonymous>"_s : names.methodName);
        return names;
    }
    bool showsType = isIdentifierName(name) && !name.startsWith(names.typeName);
    bool showsMethod = !names.methodName.isEmpty() && !endsWithWord(name, names.methodName);
    names.displayName = makeStringWithFallback(name, showsType ? names.typeName : String(), showsType ? "."_s : ""_s, name, showsMethod ? " [as "_s : ""_s, showsMethod ? names.methodName : String(), showsMethod ? "]"_s : ""_s);
    return names;
}
}
