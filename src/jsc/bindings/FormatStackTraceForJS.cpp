#include "root.h"

#include "FormatStackTraceForJS.h"
#include "ZigGlobalObject.h"
#include "DOMExceptionBinding.h"
#include "helpers.h"

#include "JavaScriptCore/ArgList.h"
#include "JavaScriptCore/CallData.h"
#include "JavaScriptCore/DeferTermination.h"
#include "JavaScriptCore/FrameTracers.h"
#include "JavaScriptCore/TopExceptionScope.h"
#include "JavaScriptCore/Error.h"
#include "JavaScriptCore/ErrorInstance.h"
#include "JavaScriptCore/ObjectConstructor.h"
#include "JavaScriptCore/ExceptionScope.h"
#include "JavaScriptCore/Identifier.h"
#include "JavaScriptCore/JSArray.h"
#include "JavaScriptCore/JSCast.h"
#include "JavaScriptCore/JSCJSValue.h"
#include "JavaScriptCore/JSObject.h"
#include "JavaScriptCore/JSString.h"
#include "JavaScriptCore/StackFrame.h"
#include "JavaScriptCore/VM.h"

#include "BunClientData.h"
#include "CallSite.h"
#include "ErrorStackTrace.h"
#include "NodeVM.h"
#include "ObjectBindings.h"
#include "headers-handwritten.h"

#include "ErrorStackFrame.h"
#include "NodeCommandLine.h"
#include <wtf/Scope.h>
#include <wtf/SetForScope.h>
#include <wtf/Threading.h>

using namespace JSC;
using namespace WebCore;

namespace Bun {

// What `.stack` is when the frames do not fit in one string. It cannot throw: `formatStackTrace` also runs in a GC finalizer.
static WTF::String stackTraceHeaderOnly(const WTF::String& name, const WTF::String& message)
{
    if (name.isEmpty())
        return message;
    if (message.isEmpty())
        return name;
    WTF::String header = tryMakeString(name, ": "_s, message);
    if (header.isNull()) [[unlikely]]
        return message;
    return header;
}

// What the header does with a throw from the error's `name` (a getter, a Symbol, a toString): V8
// propagates it to a caller of the default Error.prepareStackTrace, and describes it in the header of
// the error.stack a prepareStackTrace callback sees.
enum class HeaderThrow : bool { Propagate,
    Describe };

// The two halves of Error.prototype.toString(), which is how V8's default formatter heads the stack.
static WTF::String stackTraceHeaderName(JSC::VM& vm, JSC::JSGlobalObject* lexicalGlobalObject, JSC::JSObject* errorObject)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue nameValue = errorObject->get(lexicalGlobalObject, vm.propertyNames->name);
    RETURN_IF_EXCEPTION(scope, {});
    if (nameValue.isUndefined())
        return "Error"_s;
    RELEASE_AND_RETURN(scope, nameValue.toWTFString(lexicalGlobalObject));
}

static WTF::String stackTraceHeaderMessage(JSC::VM& vm, JSC::JSGlobalObject* lexicalGlobalObject, JSC::JSObject* errorObject)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue messageValue = errorObject->get(lexicalGlobalObject, vm.propertyNames->message);
    RETURN_IF_EXCEPTION(scope, {});
    if (messageValue.isUndefined())
        return emptyString();
    RELEASE_AND_RETURN(scope, messageValue.toWTFString(lexicalGlobalObject));
}

static JSValue formatStackTraceToJSValue(JSC::VM& vm, Zig::GlobalObject* globalObject, JSC::JSGlobalObject* lexicalGlobalObject, JSC::JSObject* errorObject, JSC::JSArray* callSites, HeaderThrow headerThrow)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    // default formatting
    size_t framesCount = callSites->length();

    // The message and the frames come from JS. Past `String::MaxLength` a default `StringBuilder` calls `CRASH()`.
    WTF::StringBuilder sb { WTF::OverflowPolicy::RecordOverflow };

    WTF::String name = stackTraceHeaderName(vm, lexicalGlobalObject, errorObject);
    WTF::String message;
    if (auto* exception = scope.exception()) [[unlikely]] {
        if (headerThrow == HeaderThrow::Propagate)
            return {};
        JSValue thrown = exception->value();
        if (!scope.tryClearException())
            return {};
        // V8 describes what was thrown as it heads a stack, with Error.prototype.toString(): nothing
        // for a value that is not an object, or when describing it throws too.
        WTF::String description;
        if (JSC::JSObject* thrownObject = thrown.getObject()) {
            WTF::String thrownName = stackTraceHeaderName(vm, lexicalGlobalObject, thrownObject);
            WTF::String thrownMessage;
            if (!scope.exception()) [[likely]]
                thrownMessage = stackTraceHeaderMessage(vm, lexicalGlobalObject, thrownObject);
            if (scope.exception()) [[unlikely]] {
                if (!scope.tryClearException())
                    return {};
            } else {
                description = stackTraceHeaderOnly(thrownName, thrownMessage);
            }
        }
        // The description comes from JS: past `String::MaxLength` makeString() calls `CRASH()`.
        if (!description.isNull())
            name = tryMakeString("<error: "_s, description, '>');
        if (description.isNull() || name.isNull())
            name = "<error>"_s;
    } else {
        message = stackTraceHeaderMessage(vm, lexicalGlobalObject, errorObject);
        RETURN_IF_EXCEPTION(scope, {});
    }
    if (!name.isEmpty()) {
        sb.append(name);
        if (!message.isEmpty()) {
            sb.append(": "_s);
            sb.append(message);
        }
    } else if (!message.isEmpty()) {
        sb.append(message);
    }

    for (size_t i = 0; i < framesCount; i++) {
        sb.append("\n    at "_s);

        JSC::JSValue callSiteValue = callSites->getIndex(lexicalGlobalObject, i);
        RETURN_IF_EXCEPTION(scope, {});

        if (CallSite* callSite = dynamicDowncast<CallSite>(callSiteValue)) {
            callSite->formatAsString(vm, lexicalGlobalObject, sb);
            RETURN_IF_EXCEPTION(scope, {});
        } else {
            // This matches Node.js / V8's behavior
            // It can become "at [object Object]" if the object is not a CallSite
            auto* str = callSiteValue.toString(lexicalGlobalObject);
            RETURN_IF_EXCEPTION(scope, {});
            auto value = str->value(lexicalGlobalObject);
            RETURN_IF_EXCEPTION(scope, {});
            sb.append(value.data);
        }
    }

    if (sb.hasOverflowed()) [[unlikely]]
        return jsString(vm, stackTraceHeaderOnly(name, message));

    return jsString(vm, sb.toString());
}

static JSValue formatStackTraceToJSValue(JSC::VM& vm, Zig::GlobalObject* globalObject, JSC::JSGlobalObject* lexicalGlobalObject, JSC::JSObject* errorObject, JSC::JSArray* callSites, JSValue prepareStackTrace)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSC::CallData prepareStackTraceCallData;
    if (prepareStackTrace && prepareStackTrace.isObject())
        prepareStackTraceCallData = JSC::getCallData(prepareStackTrace);
    bool callsPrepareStackTrace = prepareStackTraceCallData.type != JSC::CallData::Type::None;

    auto stackStringValue = formatStackTraceToJSValue(vm, globalObject, lexicalGlobalObject, errorObject, callSites, callsPrepareStackTrace ? HeaderThrow::Describe : HeaderThrow::Propagate);
    RETURN_IF_EXCEPTION(scope, {});

    if (callsPrepareStackTrace) {
        // In Node, if you console.log(error.stack) inside Error.prepareStackTrace
        // it will display the stack as a formatted string, so we have to do the same.
        putDirectOrThrow(lexicalGlobalObject, errorObject, vm.propertyNames->stack, stackStringValue, JSC::PropertyAttribute::DontEnum | 0);
        RETURN_IF_EXCEPTION(scope, {});

        JSC::MarkedArgumentBuffer arguments;
        arguments.append(errorObject);
        arguments.append(callSites);

        JSC::JSValue result = profiledCall(
            lexicalGlobalObject,
            JSC::ProfilingReason::Other,
            prepareStackTrace,
            prepareStackTraceCallData,
            lexicalGlobalObject->m_errorStructure.constructor(globalObject),
            arguments);

        RETURN_IF_EXCEPTION(scope, stackStringValue);

        if (result.isUndefinedOrNull()) {
            result = jsUndefined();
        }

        return result;
    }

    return stackStringValue;
}

// What a program has set `Error.prepareStackTrace` to. It may have deleted or redefined the accessor.
JSValue customPrepareStackTrace(JSC::VM& vm, Zig::GlobalObject* globalObject)
{
    auto* errorConstructor = globalObject->m_errorStructure.constructor(globalObject);
    JSValue property = errorConstructor->getDirect(vm, WebCore::builtinNames(vm).prepareStackTracePublicName());
    if (property && property.isCustomGetterSetter()) [[likely]]
        return globalObject->m_errorConstructorPrepareStackTraceValue.get();
    return property && property.isCallable() ? property : JSValue();
}

static JSValue formatStackTraceToJSValueWithoutPrepareStackTrace(JSC::VM& vm, Zig::GlobalObject* globalObject, JSC::JSGlobalObject* lexicalGlobalObject, JSC::JSObject* errorObject, JSC::JSArray* callSites)
{
    JSValue prepareStackTrace = {};
    if (lexicalGlobalObject->inherits<Zig::GlobalObject>()) {
        if (auto prepare = customPrepareStackTrace(vm, globalObject)) {
            prepareStackTrace = prepare;
        }
    } else {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);

        auto* errorConstructor = lexicalGlobalObject->m_errorStructure.constructor(globalObject);
        prepareStackTrace = errorConstructor->getIfPropertyExists(lexicalGlobalObject, JSC::Identifier::fromString(vm, "prepareStackTrace"_s));
        CLEAR_IF_EXCEPTION(scope);
    }

    return formatStackTraceToJSValue(vm, globalObject, lexicalGlobalObject, errorObject, callSites, prepareStackTrace);
}

// getOriginalSymbolName() of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/source_map/prepare_stack_trace.js
static NEVER_INLINE WTF::String nameInOwnSourceMap(void* bunVM, const StackFrame& frame, const WTF::String& sourceURL, ZigStackFrame* callerInSameFile)
{
    BUN_REMOVABLE_DEFINITION(Tools, nameInOwnSourceMap);
    auto* codeBlock = frame.codeBlock();
    auto* executable = codeBlock ? dynamicDowncast<FunctionExecutable>(codeBlock->ownerExecutable()) : nullptr;
    if (executable && !isCommonJSWrapper(frame)) {
        auto start = codeBlock->source().provider()->documentLineColumnForOffset(executable->functionStart());
        ZigStackFrame enclosing;
        enclosing.position.line_zero_based = OrdinalNumber::fromOneBasedInt(start.line).zeroBasedInt();
        enclosing.position.column_zero_based = OrdinalNumber::fromOneBasedInt(start.column).zeroBasedInt();
        enclosing.source_url = Bun::toStringRef(sourceURL);
        Bun__remapStackFramePositions(bunVM, &enclosing, 1, BunPositionSpace::Original);
        if (auto name = enclosing.function_name.toWTFString(); !name.isEmpty())
            return name;
    }
    return callerInSameFile ? callerInSameFile->function_name.toWTFString() : WTF::String();
}

WTF::String formatStackTrace(
    JSC::VM& vm,
    Zig::GlobalObject* globalObject,
    JSC::JSGlobalObject* lexicalGlobalObject,
    const WTF::String& name,
    const WTF::String& message,
    OrdinalNumber& line,
    OrdinalNumber& column,
    WTF::String& sourceURL,
    Vector<JSC::StackFrame>& stackTrace,
    JSC::JSObject* errorInstance,
    BunPositionSpace space)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    // The message and each frame's source URL come from JS. Past `String::MaxLength` a default `StringBuilder` calls `CRASH()`.
    WTF::StringBuilder sb { WTF::OverflowPolicy::RecordOverflow };
    if (!stackTrace.isEmpty())
        sb.reserveCapacity(512);

    if (!name.isEmpty()) {
        sb.append(name);
        if (!message.isEmpty()) {
            sb.append(": "_s);
            sb.append(message);
        }
    } else if (!message.isEmpty()) {
        sb.append(message);
    }

    // FIXME: why can size == 6 and capacity == 0?
    // https://discord.com/channels/876711213126520882/1174901590457585765/1174907969419350036
    size_t framesCount = stackTrace.size();

    bool hasSet = false;
    void* bunVM = nullptr;
    const auto getBunVM = [&]() -> void* {
        if (!bunVM) {
            bunVM = clientData(vm)->bunVM;
        }
        return bunVM;
    };

    if (errorInstance) {
        if (JSC::ErrorInstance* err = dynamicDowncast<JSC::ErrorInstance>(errorInstance)) {
            if (err->errorType() == ErrorType::SyntaxError && !Bun__pretendsToBeNode && (stackTrace.isEmpty() ? err->line() && err->realm()->stackTraceLimit() != 0u : stackTrace.at(0).sourceURL(vm) != err->sourceURL())) {
                // There appears to be an off-by-one error.
                // The following reproduces the issue:
                // /* empty comment */
                // "".test(/[a-0]/);
                auto originalLine = WTF::OrdinalNumber::fromOneBasedInt(err->line());

                ZigStackFrame remappedFrame;

                remappedFrame.position.line_zero_based = originalLine.zeroBasedInt();
                // The parser gives no column, and the start of a line can belong to the last mapping of the line above.
                remappedFrame.position.column_zero_based = std::numeric_limits<int32_t>::max() - 1;

                String sourceURLForFrame = err->sourceURL();

                // If it's not a Zig::GlobalObject, don't bother source-mapping it.
                if (globalObject && !sourceURLForFrame.isEmpty()) {
                    // https://github.com/oven-sh/bun/issues/3595
                    if (!sourceURLForFrame.isEmpty()) {
                        remappedFrame.source_url = Bun::toStringRef(sourceURLForFrame);
                        // As in Node.js, where a module does not parse is a place in the file that was loaded, also with process.sourceMapsEnabled.
                        Bun__remapStackFramePositions(getBunVM(), &remappedFrame, 1, BunPositionSpace::Loaded);

                        sourceURLForFrame = remappedFrame.source_url.toWTFString();
                    }
                }

                // there is always a newline before each stack frame line, ensuring that the name + message
                // exist on the first line, even if both are empty
                sb.append("\n"_s);

                sb.append("    at <parse> ("_s);

                sb.append(remappedFrame.source_url.toWTFString());

                if (remappedFrame.remapped) {
                    errorInstance->putDirect(vm, builtinNames(vm).originalLinePublicName(), jsNumber(originalLine.oneBasedInt()), PropertyAttribute::DontEnum | 0);
                    hasSet = true;
                    line = remappedFrame.position.line();
                }

                if (remappedFrame.remapped) {
                    sb.append(':');
                    sb.append(remappedFrame.position.line().oneBasedInt());
                } else {
                    sb.append(':');
                    sb.append(originalLine.oneBasedInt());
                }

                sb.append(')');
            }
        }
    }

    if (framesCount == 0) {
        ASSERT(stackTrace.isEmpty());
        if (sb.hasOverflowed()) [[unlikely]]
            return stackTraceHeaderOnly(name, message);
        return sb.toString();
    }

    // Pass 1: collect (line, col, source_url) for frames that should be
    // source-mapped, then batch the remap so the Rust side can resolve each
    // file's map once instead of per frame.
    WTF::Vector<ZigStackFrame, 8> remappedFrames(framesCount);
    WTF::Vector<WTF::String, 8> sourceURLs;
    WTF::Vector<LineColumn, 8> originalLineColumns;
    sourceURLs.grow(framesCount);
    originalLineColumns.grow(framesCount);
    bool anyRemap = false;
#if ENABLE(AOT)
    JSC::AOT::Typed::ModuleID previousCompiledModule;
    size_t previousCompiledFrame = 0;
#endif

    for (size_t i = 0; i < framesCount; i++) {
        StackFrame& frame = stackTrace.at(i);
        ZigStackFrame& remappedFrame = remappedFrames[i];
        // Match `ZigStackFramePosition::INVALID` exactly so the Rust batch loop's
        // `position.isInvalid()` skips frames we never populate (vm-context
        // frames, frames without line/col info). A zero-initialized frame has
        // `line_start_byte = 0` which fails that byte-compare.
        remappedFrame.position.line_zero_based = -1;
        remappedFrame.position.column_zero_based = -1;
        remappedFrame.position.byte_position = -1;
        originalLineColumns[i] = {};

        if (!Zig::hasSourcePosition(frame)) continue;

#if ENABLE(AOT)
        if (frame.isCompiledFrame()) [[unlikely]] {
            if (auto position = frame.compiledPosition()) {
                originalLineColumns[i] = position->lineColumn;
                if (position->source && !position->isInEvaluatedString) {
                    sourceURLs[i] = position->source == previousCompiledModule ? sourceURLs[previousCompiledFrame] : JSC::AOT::displayPathOf(position->source);
                    previousCompiledModule = position->source;
                    previousCompiledFrame = i;
                } else
                    sourceURLs[i] = Zig::displayPath(frame.compiledFrame(), *position);
            }
            continue;
        }
#endif

        bool isInNodeVM = isNodeVMCode(frame.codeBlock());
        if ((Bun__pretendsToBeNode || isInNodeVM) && frame.codeBlock() && frame.hasBytecodeIndex()) [[unlikely]] {
            auto position = getAdjustedPositionForBytecode(frame.codeBlock(), frame.bytecodeIndex());
            originalLineColumns[i] = { static_cast<unsigned>(position.line().oneBasedInt()), static_cast<unsigned>(position.column().oneBasedInt()) };
        } else
            originalLineColumns[i] = Zig::lineAndColumn(frame);

        JSC::JSGlobalObject* globalObjectForFrame = lexicalGlobalObject;
        if (auto* callee = frame.callee()) {
            if (auto* object = callee->getObject()) {
                globalObjectForFrame = object->globalObject();
            }
        }

        sourceURLs[i] = Zig::sourceURL(vm, frame);
        if (isInNodeVM && sourceURLs[i] == "file:///"_s) [[unlikely]]
            sourceURLs[i] = String();

        bool isDefinitelyNotRunninginNodeVMGlobalObject = globalObject == globalObjectForFrame;
        bool isDefaultGlobalObjectInAFinalizer = (globalObject && !lexicalGlobalObject && !errorInstance);
        if (isDefinitelyNotRunninginNodeVMGlobalObject || isDefaultGlobalObjectInAFinalizer) {
            // https://github.com/oven-sh/bun/issues/3595
            if (!sourceURLs[i].isEmpty() && !isNodeVMModuleCode(frame.codeBlock())) {
                remappedFrame.position.line_zero_based = OrdinalNumber::fromOneBasedInt(originalLineColumns[i].line).zeroBasedInt();
                remappedFrame.position.column_zero_based = OrdinalNumber::fromOneBasedInt(originalLineColumns[i].column).zeroBasedInt();
                remappedFrame.source_url = Bun::toStringRef(sourceURLs[i]);
                anyRemap = true;
            }
        }
    }

    if (anyRemap) {
        Bun__remapStackFramePositions(getBunVM(), remappedFrames.begin(), remappedFrames.size(), space);
    }

    // Pass 2: format. Everything except (display line/col, source_url) is
    // re-derived from `frame`; only the remap output is read from pass 1.
    JSC::SourceProvider* sharedURLProvider = nullptr;
    WTF::String sharedURL;
    for (size_t i = 0; i < framesCount; i++) {
        StackFrame& frame = stackTrace.at(i);
        if (Zig::isTimerDispatchFrame(frame)) [[unlikely]] {
            sb.append(Zig::timerDispatchLine(frame));
            continue;
        }
        ZigStackFrame& remappedFrame = remappedFrames[i];
        unsigned int flags = static_cast<unsigned int>(FunctionNameFlags::AddNewKeyword);

        // frameNames() replaces the name. Until then it only matters for a frame without a URL.
        WTF::String functionName;
        if (!JSC::Options::useV8StackTraces() || sourceURLs[i].isEmpty()) [[likely]]
            functionName = Zig::functionName(vm, frame, &flags);
        OrdinalNumber originalLine = {};
        OrdinalNumber originalColumn = {};
        OrdinalNumber displayLine = {};
        OrdinalNumber displayColumn = {};
        WTF::String sourceURLForFrame = sourceURLs[i];
        bool hasPosition = Zig::hasSourcePosition(frame);

        if (hasPosition) {
            originalLine = OrdinalNumber::fromOneBasedInt(originalLineColumns[i].line);
            originalColumn = OrdinalNumber::fromOneBasedInt(originalLineColumns[i].column);
            displayLine = originalLine;
            displayColumn = originalColumn;

            if (remappedFrame.remapped) {
                displayLine = remappedFrame.position.line();
                displayColumn = remappedFrame.position.column();
                sourceURLForFrame = remappedFrame.source_url.toWTFString();
            }

            if (!hasSet) {
                hasSet = true;
                line = displayLine;
                column = displayColumn;
                sourceURL = sourceURLForFrame;

                bool showsSourcePosition = remappedFrame.remapped;
#if ENABLE(AOT)
                showsSourcePosition |= frame.isCompiledFrame() && !frame.isBuiltinFunction() && !sourceURLForFrame.isEmpty();
#endif
                if (showsSourcePosition) {
                    if (errorInstance) {
                        errorInstance->putDirect(vm, builtinNames(vm).originalLinePublicName(), jsNumber(originalLine.oneBasedInt()), PropertyAttribute::DontEnum | 0);
                        errorInstance->putDirect(vm, builtinNames(vm).originalColumnPublicName(), jsNumber(originalColumn.oneBasedInt()), PropertyAttribute::DontEnum | 0);
                    }
                }
            }
        }

        if (Bun__pretendsToBeNode) {
            if (functionName.isEmpty() && !JSC::Options::useV8StackTraces() && isCommonJSWrapper(frame))
                functionName = "Object.<anonymous>"_s;
            else if (sourceURLForFrame.isEmpty() && functionName == "processTicksAndRejections"_s) {
                functionName = "process.processTicksAndRejections"_s;
                sourceURLForFrame = "node:internal/process/task_queues"_s;
            }
            // What --enable-source-maps leads to is named by its path.
            if (sourceURLForFrame.isEmpty())
                sourceURLForFrame = "<anonymous>"_s;
            else if (!remappedFrame.remapped || sourceURLForFrame.impl() == sourceURLs[i].impl() || sourceURLForFrame == sourceURLs[i]) {
                auto providerAt = [&](size_t index) { return index < framesCount && stackTrace.at(index).codeBlock() ? stackTrace.at(index).codeBlock()->source().provider() : nullptr; };
                auto* provider = providerAt(i);
                if (provider && provider == sharedURLProvider)
                    sourceURLForFrame = sharedURL;
                else {
                    sourceURLForFrame = nodeStyleSourceURL(frame, sourceURLForFrame);
                    if (provider && provider == providerAt(i + 1)) {
                        sharedURLProvider = provider;
                        sharedURL = sourceURLForFrame;
                    }
                }
            }
        } else if (isNodeVMCode(frame.codeBlock())) [[unlikely]] {
            if (sourceURLForFrame.isEmpty())
                sourceURLForFrame = "<anonymous>"_s;
        }

        if (JSC::Options::useV8StackTraces()) {
            if (Zig::isFrameOmittedByV8(vm, stackTrace, i))
                continue;
            auto names = Zig::frameNames(vm, frame);
            if (names.isEngineBuiltin && names.displayName.isEmpty())
                continue;
            functionName = WTF::move(names.displayName);
            flags = 0;
            if (!names.sourceURL.isNull())
                sourceURLForFrame = WTF::move(names.sourceURL);
            if (names.promiseIndex)
                sourceURLForFrame = makeString("index "_s, *names.promiseIndex);
            else if (names.isEngineBuiltin || sourceURLForFrame.isEmpty()) {
                sourceURLForFrame = "<anonymous>"_s;
                hasPosition &= !names.isEngineBuiltin;
            }
            if (functionName.isEmpty() && frame.isAsyncFrame())
                sourceURLForFrame = Zig::makeStringWithFallback(sourceURLForFrame, "async "_s, sourceURLForFrame);
        }

        if (functionName.isEmpty() && !Bun__pretendsToBeNode) {
            if (flags & (static_cast<unsigned int>(FunctionNameFlags::Eval) | static_cast<unsigned int>(FunctionNameFlags::Function))) {
                functionName = "<anonymous>"_s;
            }
        }

        // A name is found only at the positions of V8.
        if (Bun__pretendsToBeNode && remappedFrame.uses_own_source_map) [[unlikely]] {
            bool callerIsInSameFile = i + 1 < framesCount && sourceURLs[i + 1] == sourceURLs[i];
            if (auto name = nameInOwnSourceMap(getBunVM(), frame, sourceURLs[i], callerIsInSameFile ? &remappedFrames[i + 1] : nullptr); !name.isEmpty()) {
                unsigned prefixLength = functionName.startsWith("new "_s) ? 4 : functionName.find('.') + 1;
                functionName = Zig::makeStringWithFallback(name, StringView(functionName).left(prefixLength), name);
            } else if (functionName.isEmpty())
                functionName = "<anonymous>"_s;
            sourceURLForFrame = remappedFrame.source_url.toWTFString();
        }

        if (sourceURLForFrame.isEmpty()) {
            if (flags & static_cast<unsigned int>(FunctionNameFlags::Builtin)) {
                sourceURLForFrame = "native"_s;
            } else {
                sourceURLForFrame = "unknown"_s;
            }
        }

        // --- actually render the text ---

        sb.append("\n    at "_s);

        if (!functionName.isEmpty()) {
            if (frame.isAsyncFrame()) {
                sb.append("async "_s);
            }
            sb.append(functionName);
            sb.append(" ("_s);
        }

        if (!sourceURLForFrame.isEmpty()) {
            sb.append(sourceURLForFrame);
            if (hasPosition) {
                sb.append(':');
                sb.append(displayLine.oneBasedInt());
                sb.append(':');
                sb.append(displayColumn.oneBasedInt());
            }
        }

        if (!functionName.isEmpty()) {
            sb.append(')');
        }
    }

    if (sb.hasOverflowed()) [[unlikely]]
        return stackTraceHeaderOnly(name, message);

    return sb.toString();
}

// V8 calls the getters and the toString() methods that the sanitized texts pass over.
static void readStackHeaderWithScript(JSC::VM& vm, JSC::JSGlobalObject* globalObject, ErrorInstance* error, String& name, String& message)
{
    if (vm.disallowVMEntryCount || !vm.isSafeToRecurse())
        return;
    auto scope = DECLARE_THROW_SCOPE(vm);
    String readName = stackTraceHeaderName(vm, globalObject, error);
    String readMessage;
    if (!scope.exception()) [[likely]]
        readMessage = stackTraceHeaderMessage(vm, globalObject, error);
    if (scope.exception()) [[unlikely]] {
        (void)scope.tryClearException();
        return;
    }
    name = WTF::move(readName);
    message = WTF::move(readMessage);
}

// error.stack calls this function
static String computeErrorInfoWithoutPrepareStackTrace(
    JSC::VM& vm,
    Zig::GlobalObject* globalObject,
    JSC::JSGlobalObject* lexicalGlobalObject,
    Vector<StackFrame>& stackTrace,
    OrdinalNumber& line,
    OrdinalNumber& column,
    String& sourceURL,
    JSObject* errorInstance)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    WTF::String name = "Error"_s;
    WTF::String message;

    if (auto* instance = dynamicDowncast<ErrorInstance>(errorInstance)) {
        name = Bun::sanitizedErrorName(lexicalGlobalObject, instance);
        RETURN_IF_EXCEPTION(scope, {});
        message = Bun::sanitizedErrorMessage(lexicalGlobalObject, instance);
        RETURN_IF_EXCEPTION(scope, {});
        if (Bun__pretendsToBeNode) [[unlikely]] {
            if (lexicalGlobalObject == globalObject && !defaultGlobalObject(vm)->readsStackHeaderWithoutScript)
                readStackHeaderWithScript(vm, lexicalGlobalObject, instance, name, message);
            RETURN_IF_EXCEPTION(scope, {});
            name = nodeErrorNameWithCode(vm, instance, name);
        }
    } else if (errorInstance && !defaultGlobalObject(vm)->readsStackHeaderWithoutScript) {
        WTF::String ownName = stackTraceHeaderName(vm, lexicalGlobalObject, errorInstance);
        if (!scope.exception()) [[likely]]
            message = stackTraceHeaderMessage(vm, lexicalGlobalObject, errorInstance);
        if (!scope.exception()) [[likely]]
            name = WTF::move(ownName);
        else if (!scope.tryClearException())
            return {};
    }

    RELEASE_AND_RETURN(scope, Bun::formatStackTrace(vm, globalObject, lexicalGlobalObject, name, message, line, column, sourceURL, stackTrace, errorInstance, BunPositionSpace::Original));
}

// Whether a source map can apply to the frame.
static bool prepareToRemap(Zig::GlobalObject* globalObject, JSC::JSGlobalObject* lexicalGlobalObject, JSCStackFrame& visibleFrame, const String& sourceURL, ZigStackFrame& frame)
{
    const JSC::StackFrame& stackFrame = visibleFrame.stackFrame();
    frame.position.line_zero_based = -1;
    frame.position.column_zero_based = -1;
    frame.position.byte_position = -1;

    // When you use node:vm, the global object can be different on a
    // per-frame basis. We should sourcemap the frames which are in Bun's
    // global object, and not sourcemap the frames which are in a different
    // global object.
    JSGlobalObject* globalObjectForFrame = lexicalGlobalObject;

    if (Zig::hasSourcePosition(stackFrame)) {
        auto* callee = stackFrame.callee();
        // https://github.com/oven-sh/bun/issues/17698
        if (callee) {
            if (auto* object = callee->getObject()) {
                globalObjectForFrame = object->globalObject();
            }
        }
    }

    // A position recorded at build time is already the one in the original source.
    bool isOriginalPosition = Zig::hasOriginalSourcePosition(stackFrame);

    if (globalObjectForFrame == globalObject && !isOriginalPosition) {
        if (JSCStackFrame::SourcePositions* sourcePositions = visibleFrame.getSourcePositions()) {
            frame.position.line_zero_based = sourcePositions->line.zeroBasedInt();
            frame.position.column_zero_based = sourcePositions->column.zeroBasedInt();
        }

        if (!sourceURL.isEmpty() && !isNodeVMModuleCode(stackFrame.codeBlock())) {
            frame.source_url = Bun::toStringRef(sourceURL);
            return true;
        }
    }
    return false;
}

static JSValue computeErrorInfoWithPrepareStackTrace(JSC::VM& vm, Zig::GlobalObject* globalObject, JSC::JSGlobalObject* lexicalGlobalObject, Vector<StackFrame>& stackFrames, OrdinalNumber& line, OrdinalNumber& column, String& sourceURL, JSObject* errorObject, JSObject* prepareStackTrace)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSCStackTrace stackTrace = JSCStackTrace::fromExisting(vm, stackFrames);

    // Note: we cannot use tryCreateUninitializedRestricted here because we cannot allocate memory inside initializeIndex()
    MarkedArgumentBuffer callSites;

    // Create the call sites (one per frame)
    Zig::createCallSitesFromFrames(globalObject, lexicalGlobalObject, stackTrace, callSites);
    RETURN_IF_EXCEPTION(scope, {});

    // We need to sourcemap it if it's a GlobalObject.

    const int n = stackTrace.size();
    WTF::Vector<ZigStackFrame, 8> remappedFrames(n);
    WTF::Vector<WTF::String, 8> sourceURLs;
    WTF::Vector<bool, 8> didRemap;
    sourceURLs.grow(n);
    didRemap.grow(n);
    bool anyRemap = false;

    for (int i = 0; i < n; i++) {
        sourceURLs[i] = Zig::sourceURL(vm, stackTrace.at(i).stackFrame());
        didRemap[i] = prepareToRemap(globalObject, lexicalGlobalObject, stackTrace.at(i), sourceURLs[i], remappedFrames[i]);
        anyRemap |= didRemap[i];
    }

    if (anyRemap) {
        // A CallSite is not mapped through a module's own source map, as in V8: a prepareStackTrace that maps call sites itself goes on from the loaded file.
        Bun__remapStackFramePositions(globalObject->bunVM(), remappedFrames.begin(), remappedFrames.size(), BunPositionSpace::Loaded);
    }

    for (int i = 0; i < n; i++) {
        ZigStackFrame& frame = remappedFrames[i];
        WTF::String sourceURLForFrame = didRemap[i] ? frame.source_url.toWTFString() : sourceURLs[i];

        auto* callsite = uncheckedDowncast<CallSite>(callSites.at(i));

        if (!sourceURLForFrame.isEmpty() && !callsite->hasExplicitSourceURL())
            callsite->setSourceURL(vm, jsString(vm, sourceURLForFrame));

        if (frame.remapped) {
            callsite->setLineNumber(frame.position.line());
            callsite->setColumnNumber(frame.position.column());
        }
    }

    JSArray* callSitesArray = JSC::constructArray(lexicalGlobalObject, lexicalGlobalObject->arrayStructureForIndexingTypeDuringAllocation(JSC::ArrayWithContiguous), callSites);
    RETURN_IF_EXCEPTION(scope, {});

    RELEASE_AND_RETURN(scope, formatStackTraceToJSValue(vm, globalObject, lexicalGlobalObject, errorObject, callSitesArray, prepareStackTrace));
}

// Whether the running function is an init listener of v8.promiseHooks that script of `globalObject` wrote.
static bool isInPromiseInitListener(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
{
    JSObject* hook = vm.promiseHook(VM::PromiseHook::Init);
    auto* function = hook ? dynamicDowncast<JSFunction>(hook) : nullptr;
    if (!function || !vm.topCallFrame || vm.hasCompiledCode())
        return false;
    bool isListener = false;
    // The engine calls a single listener itself, and several through a builtin.
    bool expectsBuiltin = false;
    JSC::StackVisitor::visit(vm.topCallFrame, vm, [&](JSC::StackVisitor& visitor) {
        auto* codeBlock = visitor->codeBlock();
        if (!codeBlock || codeBlock->globalObject() != globalObject || codeBlock->unlinkedCodeBlock()->isBuiltinFunction() != expectsBuiltin)
            return WTF::IterationStatus::Done;
        isListener = visitor->isFrameOf(function);
        return isListener || std::exchange(expectsBuiltin, true) ? WTF::IterationStatus::Done : WTF::IterationStatus::Continue;
    });
    return isListener;
}

static JSValue computeErrorInfoToJSValueWithoutSkipping(JSC::VM& vm, Vector<StackFrame>& stackTrace, OrdinalNumber& line, OrdinalNumber& column, String& sourceURL, JSObject* errorInstance)
{

    Zig::GlobalObject* globalObject = nullptr;
    JSC::JSGlobalObject* lexicalGlobalObject = nullptr;
    lexicalGlobalObject = errorInstance->globalObject();
    globalObject = dynamicDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    // Error.prepareStackTrace - https://v8.dev/docs/stack-trace-api#customizing-stack-traces
    if (!globalObject) {
        // node:vm will use a different JSGlobalObject
        globalObject = defaultGlobalObject(vm);
        if (!globalObject->isInsideErrorPrepareStackTraceCallback) {
            auto* errorConstructor = lexicalGlobalObject->m_errorStructure.constructor(lexicalGlobalObject);
            auto prepareStackTrace = errorConstructor->getIfPropertyExists(lexicalGlobalObject, Identifier::fromString(vm, "prepareStackTrace"_s));
            RETURN_IF_EXCEPTION(scope, {});
            if (prepareStackTrace) {
                if (prepareStackTrace.isCell() && prepareStackTrace.isObject() && prepareStackTrace.isCallable()) {
                    SetForScope insideCallback(globalObject->isInsideErrorPrepareStackTraceCallback, true);
                    RELEASE_AND_RETURN(scope, computeErrorInfoWithPrepareStackTrace(vm, globalObject, lexicalGlobalObject, stackTrace, line, column, sourceURL, errorInstance, prepareStackTrace.getObject()));
                }
            } else if (auto* error = dynamicDowncast<ErrorInstance>(errorInstance); error && isInPromiseInitListener(vm, globalObject)) {
                // Node falls back to the host's for every error. This is enough for the stack queries of Temporal.
                if (JSValue fallback = customPrepareStackTrace(vm, globalObject); fallback && fallback.isCallable()) {
                    // It gets a copy of the error, and only a string goes back.
                    String name = error->sanitizedNameString(lexicalGlobalObject);
                    RETURN_IF_EXCEPTION(scope, {});
                    String message = error->sanitizedMessageString(lexicalGlobalObject);
                    RETURN_IF_EXCEPTION(scope, {});

                    SetForScope insideCallback(globalObject->isInsideErrorPrepareStackTraceCallback, true);
                    auto* copy = ErrorInstance::create(globalObject, WTF::move(message), ErrorType::Error, {}, {}, {});
                    RETURN_IF_EXCEPTION(scope, {});
                    copy->putDirect(vm, vm.propertyNames->name, jsString(vm, name), JSC::PropertyAttribute::DontEnum | 0);
                    // A formatter knows the error of a context by `error.constructor !== Error`.
                    copy->putDirect(vm, vm.propertyNames->constructor, globalObject->objectConstructor(), JSC::PropertyAttribute::DontEnum | 0);

                    JSValue result = computeErrorInfoWithPrepareStackTrace(vm, globalObject, globalObject, stackTrace, line, column, sourceURL, copy, fallback.getObject());
                    if (scope.exception()) [[unlikely]] {
                        if (!scope.tryClearException())
                            return {};
                    } else if (result.isString())
                        return result;
                }
            }
        }
    } else if (!globalObject->isInsideErrorPrepareStackTraceCallback) {
        if (JSValue prepareStackTrace = customPrepareStackTrace(vm, globalObject)) {
            if (prepareStackTrace) {
                if (prepareStackTrace.isCallable()) {
                    SetForScope insideCallback(globalObject->isInsideErrorPrepareStackTraceCallback, true);
                    RELEASE_AND_RETURN(scope, computeErrorInfoWithPrepareStackTrace(vm, globalObject, lexicalGlobalObject, stackTrace, line, column, sourceURL, errorInstance, prepareStackTrace.getObject()));
                }
            }
        }
    }

    String result = computeErrorInfoWithoutPrepareStackTrace(vm, globalObject, lexicalGlobalObject, stackTrace, line, column, sourceURL, errorInstance);
    RETURN_IF_EXCEPTION(scope, {});
    return jsString(vm, result);
}

static void protectFrameCells(JSC::MarkedArgumentBuffer& cells, const Vector<StackFrame>& stackTrace)
{
    cells.ensureCapacity(stackTrace.size() * 3);
    for (auto& frame : stackTrace) {
        if (auto* callee = frame.callee())
            cells.append(callee);
        if (auto* codeBlock = frame.codeBlock())
            cells.append(codeBlock);
        if (JSValue thisValue = frame.thisValue())
            cells.append(thisValue);
    }
}

static JSValue computeErrorInfoToJSValue(JSC::VM& vm, Vector<StackFrame>& stackTrace, OrdinalNumber& line, OrdinalNumber& column, String& sourceURL, JSObject* errorInstance)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    // Formatting can collect. ErrorInstance holds its frames weakly, and the code of a suspended async function can be dropped for old age.
    JSC::MarkedArgumentBuffer protectedFrameCells;
    protectFrameCells(protectedFrameCells, stackTrace);
    if (protectedFrameCells.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(errorInstance->globalObject(), scope);
        return {};
    }

    RELEASE_AND_RETURN(scope, computeErrorInfoToJSValueWithoutSkipping(vm, stackTrace, line, column, sourceURL, errorInstance));
}

WTF::String computeErrorInfoWrapperToString(JSC::VM& vm, Vector<StackFrame>& stackTrace, unsigned int& line_in, unsigned int& column_in, String& sourceURL)
{

    // ErrorInstance::finalizeUnconditionally calls this from Heap::runEndPhase, which nulls
    // the current thread's atom string table and runs on whichever thread conducts the GC.
    // Releasing the last ref of an atom string there crashes in AtomStringImpl::remove(),
    // so install the VM's table for the duration; the mutator is suspended for the whole
    // end phase, so this is race-free (same as JSLock::didAcquireLock).
    // https://github.com/oven-sh/bun/issues/17087
    auto& thread = WTF::Thread::currentSingleton();
    WTF::AtomStringTable* previousAtomStringTable = thread.atomStringTable();
    bool needsVMAtomStringTable = previousAtomStringTable != vm.atomStringTable();
    if (needsVMAtomStringTable) [[unlikely]]
        thread.setCurrentAtomStringTable(vm.atomStringTable());
    auto restoreAtomStringTable = WTF::makeScopeExit([&] {
        if (needsVMAtomStringTable)
            thread.setCurrentAtomStringTable(previousAtomStringTable);
    });

    OrdinalNumber line = OrdinalNumber::fromOneBasedInt(line_in);
    OrdinalNumber column = OrdinalNumber::fromOneBasedInt(column_in);

    // A termination thrown in here would survive the clear below and be lost to the restore.
    JSC::DeferTerminationForAWhile deferTermination(vm);
    // Runs from the GC end phase while the mutator may have its own pending exception.
    JSC::SuspendExceptionScope suspendExceptionScope(vm);

    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    // With an Error.prepareStackTrace installed, a read of the stack gives it call sites, which are in the loaded file. This text stands in for that read.
    JSValue prepareStackTrace = defaultGlobalObject(vm)->m_errorConstructorPrepareStackTraceValue.get();
    auto space = prepareStackTrace && prepareStackTrace.isCallable() ? BunPositionSpace::Loaded : BunPositionSpace::Original;
    // The frames only: JavaScriptCore prepends the error's name and message when the stack is read.
    WTF::String result = Bun::formatStackTrace(vm, defaultGlobalObject(vm), nullptr, emptyString(), emptyString(), line, column, sourceURL, stackTrace, nullptr, space);
    if (scope.exception()) {
        // The onComputeErrorInfo hook cannot propagate a throw.
        (void)scope.tryClearException();
        result = WTF::emptyString();
    }

    line_in = line.oneBasedInt();
    column_in = column.oneBasedInt();

    return result;
}

void computeLineColumnWithSourcemap(JSC::VM& vm, JSC::SourceProvider* _Nonnull sourceProvider, JSC::LineColumn& lineColumn, WTF::String& remappedSourceURL)
{
    auto sourceURL = sourceProvider->sourceURL();
    if (sourceURL.isEmpty()) {
        return;
    }

    OrdinalNumber line = OrdinalNumber::fromOneBasedInt(lineColumn.line);
    OrdinalNumber column = OrdinalNumber::fromOneBasedInt(lineColumn.column);

    ZigStackFrame frame;
    frame.position.line_zero_based = line.zeroBasedInt();
    frame.position.column_zero_based = column.zeroBasedInt();
    frame.source_url = Bun::toStringRef(sourceURL);

    Bun__remapStackFramePositions(Bun::vm(vm), &frame, 1, BunPositionSpace::Loaded);

    if (frame.remapped) {
        lineColumn.line = frame.position.line().oneBasedInt();
        lineColumn.column = frame.position.column().oneBasedInt();
        remappedSourceURL = frame.source_url.toWTFString();
    }
}

JSC::JSValue computeErrorInfoWrapperToJSValue(JSC::VM& vm, Vector<StackFrame>& stackTrace, unsigned int& line_in, unsigned int& column_in, String& sourceURL, JSObject* errorInstance)
{
    OrdinalNumber line = OrdinalNumber::fromOneBasedInt(line_in);
    OrdinalNumber column = OrdinalNumber::fromOneBasedInt(column_in);

    JSValue result = computeErrorInfoToJSValue(vm, stackTrace, line, column, sourceURL, errorInstance);

    line_in = line.oneBasedInt();
    column_in = column.oneBasedInt();

    // materializeErrorInfoIfNeeded putDirect()s this unconditionally; an empty JSValue
    // in property storage crashes the next read. https://github.com/oven-sh/bun/issues/34095
    if (!result) [[unlikely]]
        return jsUndefined();
    return result;
}

JSC_DEFINE_HOST_FUNCTION(errorConstructorFuncAppendStackTrace, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    Zig::GlobalObject* globalObject = static_cast<Zig::GlobalObject*>(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSC::ErrorInstance* source = dynamicDowncast<JSC::ErrorInstance>(callFrame->argument(0));
    JSC::ErrorInstance* destination = dynamicDowncast<JSC::ErrorInstance>(callFrame->argument(1));

    if (!source || !destination) {
        throwTypeError(lexicalGlobalObject, scope, "First & second argument must be an Error object"_s);
        return {};
    }

    // appendVector() can't append a vector to itself, and the clear() below would drop the trace.
    if (source == destination) {
        return JSC::JSValue::encode(jsUndefined());
    }

    // A destination that is materialized, or is being formatted right now, never renders frames again.
    if (destination->hasMaterializedErrorInfo()) {
        return JSC::JSValue::encode(jsUndefined());
    }

    if (!destination->stackTrace()) {
        destination->captureStackTrace(vm, globalObject, 1);
    }

    if (source->stackTrace()) {
        destination->stackTrace()->appendVector(*source->stackTrace());
        source->stackTrace()->clear();
    }

    return JSC::JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionDefaultErrorPrepareStackTrace, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);

    // Any object, as in Node: a callback passes on the target of Error.captureStackTrace(). https://github.com/oven-sh/bun/issues/41151
    auto* errorObject = callFrame->argument(0).getObject();
    auto callSites = dynamicDowncast<JSC::JSArray>(callFrame->argument(1));
    if (!errorObject) {
        throwTypeError(lexicalGlobalObject, scope, "Error.prepareStackTrace requires the first argument be an object"_s);
        return {};
    }
    if (!callSites) {
        callSites = JSArray::create(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(JSC::ArrayWithContiguous), 0);
    }

    JSValue result = formatStackTraceToJSValue(vm, globalObject, lexicalGlobalObject, errorObject, callSites, jsUndefined());

    RETURN_IF_EXCEPTION(scope, {});

    return JSC::JSValue::encode(result);
}

JSC_DEFINE_CUSTOM_GETTER(errorInstanceLazyStackCustomGetter, (JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, PropertyName))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* errorObject = dynamicDowncast<ErrorInstance>(JSValue::decode(thisValue));

    // This shouldn't be possible.
    if (!errorObject) {
        return JSValue::encode(jsUndefined());
    }

    OrdinalNumber line;
    OrdinalNumber column;
    String sourceURL;
    auto stackTrace = errorObject->stackTrace();

    JSValue result;
    if (stackTrace == nullptr) {
        WTF::Vector<JSC::StackFrame> emptyTrace;
        result = computeErrorInfoToJSValue(vm, emptyTrace, line, column, sourceURL, errorObject);
    } else {
        // Re-entered from materializeErrorInfoIfNeeded's formatter, which still reads *stackTrace: copy, do not move.
        bool isBeingMaterialized = errorObject->hasMaterializedErrorInfo();
        auto ownedStackTrace = isBeingMaterialized
            ? makeUnique<WTF::Vector<JSC::StackFrame>>(*stackTrace)
            : makeUnique<WTF::Vector<JSC::StackFrame>>(WTF::move(*stackTrace));
        result = computeErrorInfoToJSValue(vm, *ownedStackTrace, line, column, sourceURL, errorObject);
        if (!isBeingMaterialized) {
            errorObject->setStackFrames(vm, {});
            // Or the next lookup formats the empty trace over the result.
            errorObject->setStackPropertyProvidedByCapturedStackTrace();
            errorObject->materializeErrorInfoIfNeeded(vm);
        }
    }
    RETURN_IF_EXCEPTION(scope, {});
    errorObject->putDirect(vm, vm.propertyNames->stack, result, JSC::PropertyAttribute::DontEnum | 0);
    return JSValue::encode(result);
}

JSC_DEFINE_CUSTOM_SETTER(errorInstanceLazyStackCustomSetter, (JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::EncodedJSValue value, PropertyName))
{
    auto& vm = JSC::getVM(globalObject);
    JSValue decodedValue = JSValue::decode(thisValue);
    if (auto* object = decodedValue.getObject()) {
        object->putDirect(vm, vm.propertyNames->stack, JSValue::decode(value), JSC::PropertyAttribute::DontEnum | 0);
    }

    return true;
}

bool isImportMetaEnvForTests(JSC::JSObject*);

static String formatStackHeader(JSGlobalObject* globalObject, JSObject* object)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    String name = stackTraceHeaderName(vm, globalObject, object);
    RETURN_IF_EXCEPTION(scope, {});
    String message = stackTraceHeaderMessage(vm, globalObject, object);
    RETURN_IF_EXCEPTION(scope, {});
    if (name.isEmpty())
        return message;
    return message.isEmpty() ? name : tryMakeString(name, ": "_s, message);
}

// V8 reads the name and the message of the object when its stack is first read.
JSC_DEFINE_CUSTOM_GETTER(capturedObjectStackGetter, (JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, PropertyName))
{
    BUN_REMOVABLE_DEFINITION(Tools, capturedObjectStackGetter);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* object = asObject(JSValue::decode(thisValue));
    JSValue frames = object->getDirect(vm, WebCore::builtinNames(vm).capturedFramesPrivateName());
    String header = formatStackHeader(globalObject, object);
    if (scope.exception()) [[unlikely]] {
        if (!scope.tryClearException())
            return {};
        header = "Error"_s;
    }
    JSValue stack = jsString(globalObject, jsString(vm, header.isNull() ? emptyString() : header), asString(frames));
    RETURN_IF_EXCEPTION(scope, {});
    unsigned attributes = 0;
    if (isValidOffset(object->getDirectOffset(vm, vm.propertyNames->stack, attributes)) && (attributes & PropertyAttribute::CustomValue))
        object->putDirect(vm, vm.propertyNames->stack, stack, attributes & ~static_cast<unsigned>(PropertyAttribute::CustomValue));
    return JSValue::encode(stack);
}

JSC_DEFINE_CUSTOM_GETTER(resolveMessageStackGetter, (JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, PropertyName name))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* object = asObject(JSValue::decode(thisValue));
    JSValue stack = jsUndefined();
    if (JSObject* prototype = object->getPrototypeDirect().getObject()) {
        PropertySlot slot(object, PropertySlot::InternalMethodType::Get);
        bool isFound = prototype->getPropertySlot(globalObject, name, slot);
        RETURN_IF_EXCEPTION(scope, {});
        if (isFound)
            stack = slot.getValue(globalObject, name);
        RETURN_IF_EXCEPTION(scope, {});
    }
    JSValue captured = object->getDirect(vm, WebCore::builtinNames(vm).capturedFramesPrivateName()).get(globalObject, name);
    RETURN_IF_EXCEPTION(scope, {});
    if (stack.isString() && captured.isString()) {
        String text = captured.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (size_t frames = text.find("\n    at "_s); frames != notFound) {
            stack = jsString(globalObject, asString(stack), jsString(vm, text.substring(frames)));
            RETURN_IF_EXCEPTION(scope, {});
        }
    }
    unsigned attributes = 0;
    if (isValidOffset(object->getDirectOffset(vm, name, attributes)) && (attributes & PropertyAttribute::CustomValue))
        object->putDirect(vm, name, stack, attributes & ~static_cast<unsigned>(PropertyAttribute::CustomValue));
    return JSValue::encode(stack);
}

extern "C" [[ZIG_EXPORT(nothrow)]] NEVER_INLINE void Bun__captureResolveMessageFrames(JSC::JSGlobalObject* globalObject, JSC::EncodedJSValue encoded)
{
    BUN_REMOVABLE_DEFINITION(Tools, Bun__captureResolveMessageFrames);
    auto& vm = JSC::getVM(globalObject);
    JSObject* object = JSValue::decode(encoded).getObject();
    if (!object || !vm.entryScope)
        return;
    object->putDirect(vm, WebCore::builtinNames(vm).capturedFramesPrivateName(), createError(globalObject, "-"_s));
    object->putDirectCustomAccessor(vm, vm.propertyNames->stack, CustomGetterSetter::create(vm, resolveMessageStackGetter, errorInstanceLazyStackCustomSetter), PropertyAttribute::DontEnum | PropertyAttribute::CustomValue);
}

bool throwIfStackCannotBeDefined(JSC::JSGlobalObject* globalObject, JSC::ThrowScope& scope, JSC::JSObject* object)
{
    auto& vm = JSC::getVM(globalObject);
    auto type = object->type();
    bool isExtensible;
    bool hasStack;
    unsigned attributes = 0;
    if (type == JSC::CompiledObjectType || type == JSC::SlimClosureType || type == JSC::SlimClosureWithPropertiesType) {
        // Their Structure doesn't tell.
        isExtensible = object->methodTable()->isExtensible(object, globalObject);
        RETURN_IF_EXCEPTION(scope, true);
        JSC::PropertySlot slot(object, JSC::PropertySlot::InternalMethodType::GetOwnProperty);
        hasStack = object->methodTable()->getOwnPropertySlot(object, globalObject, vm.propertyNames->stack, slot);
        RETURN_IF_EXCEPTION(scope, true);
        attributes = hasStack ? slot.attributes() : 0;
    } else {
        isExtensible = object->isStructureExtensible() || type == JSC::GlobalProxyType;
        hasStack = isValidOffset(object->getDirectOffset(vm, vm.propertyNames->stack, attributes));
    }
    if (!isExtensible) [[unlikely]] {
        throwTypeError(globalObject, scope, "Cannot define property stack, object is not extensible"_s);
        return true;
    }
    if (hasStack && (attributes & JSC::PropertyAttribute::DontDelete)) [[unlikely]] {
        throwTypeError(globalObject, scope, "Cannot redefine property: stack"_s);
        return true;
    }
    return false;
}

JSC_DEFINE_HOST_FUNCTION(errorConstructorFuncCaptureStackTrace, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    Zig::GlobalObject* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSC::JSValue objectArg = callFrame->argument(0);
    // V8 rejects a Proxy too. JS would never see a `stack` written to the cell's own storage.
    // A WebAssembly GC object can't get a property and its Structure has no global object. V8 rejects it too.
    if (!objectArg.isObject() || asObject(objectArg)->type() == JSC::ProxyObjectType || asObject(objectArg)->type() == JSC::JSType::WebAssemblyGCObjectType || isImportMetaEnvForTests(asObject(objectArg))) {
        return JSC::JSValue::encode(throwTypeError(lexicalGlobalObject, scope, "invalid_argument"_s));
    }

    JSC::JSObject* errorObject = objectArg.asCell()->getObject();
    JSC::JSValue caller = callFrame->argument(1);
    if (throwIfStackCannotBeDefined(lexicalGlobalObject, scope, errorObject)) [[unlikely]]
        return {};

    auto stackTraceLimit = lexicalGlobalObject->stackTraceLimit();
    if (!stackTraceLimit) [[unlikely]] {
        scope.release();
        errorObject->methodTable()->defineOwnProperty(errorObject, lexicalGlobalObject, vm.propertyNames->stack, PropertyDescriptor(jsUndefined(), JSC::PropertyAttribute::DontEnum | 0), true);
        return JSC::JSValue::encode(JSC::jsUndefined());
    }

    auto* instance = dynamicDowncast<JSC::ErrorInstance>(errorObject);
    bool hasReplacedStackTrace = *stackTraceLimit && instance && caller.isObject() && !instance->hasMaterializedErrorInfo() && instance->tryReplaceStackTraceByFramesBelow(vm, caller.getObject(), *stackTraceLimit);

    WTF::Vector<JSC::StackFrame> stackTrace;
    if (*stackTraceLimit && !hasReplacedStackTrace) {
        JSCStackTrace::getFramesForCaller(vm, callFrame, errorObject, caller, stackTrace, *stackTraceLimit);
        RETURN_IF_EXCEPTION(scope, {});
    }

    // The frame of a function that awaits is not on the machine stack.
    JSC::MarkedArgumentBuffer protectedFrameCells;
    if (vm.m_hookedAwait || stackTrace.containsIf([](auto& frame) { return frame.isAsyncFrame(); }))
        protectFrameCells(protectedFrameCells, stackTrace);
    if (protectedFrameCells.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(lexicalGlobalObject, scope);
        return {};
    }

    if (instance) {
        if (instance->hasMaterializedErrorInfo()) {
            // Error info was already materialized (e.g. .stack was previously accessed).
            // Don't call setStackFrames — it would leave m_errorInfoMaterialized=true with
            // a non-null m_stackTrace, causing ASSERT(!m_errorInfoMaterialized) in
            // computeErrorInfo when GC's finalizeUnconditionally finds unmarked frames.
            // Eagerly compute and set the .stack property instead.
            OrdinalNumber line;
            OrdinalNumber column;
            String sourceURL;
            JSValue result = computeErrorInfoToJSValue(vm, stackTrace, line, column, sourceURL, errorObject);
            RETURN_IF_EXCEPTION(scope, {});
            errorObject->putDirect(vm, vm.propertyNames->stack, result, JSC::PropertyAttribute::DontEnum | 0);
        } else {
            // Not yet materialized — safe to install new frames with a lazy getter.
            if (!hasReplacedStackTrace)
                instance->setStackFrames(vm, WTF::move(stackTrace));

            {
                const auto& propertyName = vm.propertyNames->stack;
                VM::DeletePropertyModeScope deleteScope(vm, VM::DeletePropertyMode::IgnoreConfigurable);
                DeletePropertySlot slot;
                JSObject::deleteProperty(instance, globalObject, propertyName, slot);
            }
            RETURN_IF_EXCEPTION(scope, {});

            instance->putDirectCustomAccessor(vm, vm.propertyNames->stack, globalObject->m_lazyStackCustomGetterSetter.get(globalObject), JSC::PropertyAttribute::DontEnum | JSC::PropertyAttribute::CustomAccessor | 0);
        }
    } else {
        bool defersHeader = false;
        if (Bun__pretendsToBeNode && errorObject->type() == FinalObjectType && lexicalGlobalObject == globalObject && errorObject->globalObject() == globalObject && errorObject->isStructureExtensible()) [[unlikely]] {
            JSValue prepareStackTrace = customPrepareStackTrace(vm, globalObject);
            defersHeader = !prepareStackTrace || !prepareStackTrace.isCallable() || globalObject->isInsideErrorPrepareStackTraceCallback;
        }
        OrdinalNumber line;
        OrdinalNumber column;
        String sourceURL;
        SetForScope stackHeaderScope(globalObject->readsStackHeaderWithoutScript, globalObject->readsStackHeaderWithoutScript || errorObject->globalObject() != lexicalGlobalObject);
        JSValue result;
        if (defersHeader)
            result = jsString(vm, Bun::formatStackTrace(vm, globalObject, globalObject, "Error"_s, String(), line, column, sourceURL, stackTrace, errorObject, BunPositionSpace::Original));
        else if (lexicalGlobalObject != globalObject && errorObject->globalObject() != lexicalGlobalObject) [[unlikely]] {
            String text = computeErrorInfoWithoutPrepareStackTrace(vm, globalObject, lexicalGlobalObject, stackTrace, line, column, sourceURL, errorObject);
            RETURN_IF_EXCEPTION(scope, {});
            result = jsString(vm, text);
        } else
            result = computeErrorInfoToJSValue(vm, stackTrace, line, column, sourceURL, errorObject);
        RETURN_IF_EXCEPTION(scope, {});
        // Deleting a property that is not enumerable makes a new Structure every time.
        bool addsOnlyAccessor = defersHeader && !errorObject->structure()->mayHaveImmutableProperties() && !errorObject->getDirect(vm, vm.propertyNames->stack);
        if (!addsOnlyAccessor) {
            putDirectOrThrow(lexicalGlobalObject, errorObject, vm.propertyNames->stack, result, JSC::PropertyAttribute::DontEnum | 0);
            RETURN_IF_EXCEPTION(scope, {});
        }
        if (defersHeader) [[unlikely]] {
            constexpr unsigned defaultHeaderLength = "Error"_s.length();
            JSString* frames = jsSubstring(globalObject, asString(result), defaultHeaderLength, asString(result)->length() - defaultHeaderLength);
            RETURN_IF_EXCEPTION(scope, {});
            DeletePropertySlot slot;
            bool isDeleted = JSObject::deleteProperty(errorObject, globalObject, vm.propertyNames->stack, slot);
            RETURN_IF_EXCEPTION(scope, {});
            if (!isDeleted)
                return JSC::JSValue::encode(JSC::jsUndefined());
            errorObject->putDirect(vm, WebCore::builtinNames(vm).capturedFramesPrivateName(), frames);
            errorObject->putDirectCustomAccessor(vm, vm.propertyNames->stack, CustomGetterSetter::create(vm, capturedObjectStackGetter, errorInstanceLazyStackCustomSetter), PropertyAttribute::DontEnum | PropertyAttribute::CustomValue);
        }
    }

    return JSC::JSValue::encode(JSC::jsUndefined());
}

bool isPathInsideNodeModules(const String& path)
{
    return path.contains("/node_modules/"_s) || path.contains("\\node_modules\\"_s) || path.contains("/node_modules\\"_s) || path.contains("\\node_modules/"_s);
}

// IsInsideNodeModules in https://github.com/nodejs/node/blob/v26.12.1/src/node_util.cc
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsInsideNodeModules, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    Zig::GlobalObject* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue limit = callFrame->argument(0);
    // Nothing below allocates a cell, so the frames need no root.
    Vector<StackFrame> frames;
    JSCStackTrace::getFramesForCaller(vm, callFrame, globalObject, jsUndefined(), frames, limit.isUInt32() ? limit.asUInt32() : DEFAULT_ERROR_STACK_TRACE_LIMIT);
    RETURN_IF_EXCEPTION(scope, {});

    auto isInternal = [](const String& path) { return path.startsWith("node:"_s) || path.startsWith("internal:"_s) || path == "native"_s; };
    JSCStackTrace stackTrace = JSCStackTrace::fromExisting(vm, frames);
    for (size_t i = 0; i < stackTrace.size(); i++) {
        JSCStackFrame& frame = stackTrace.at(i);
        if (frame.isNative() || (JSC::Options::useV8StackTraces() && !Zig::evalOrigin(frame.stackFrame()).isNull()))
            continue;
        String path = Zig::sourceURL(vm, frame.stackFrame());
        // The source map of a bundle tells which of its code came from a package.
        if (ZigStackFrame remapped; !isInternal(path) && prepareToRemap(globalObject, lexicalGlobalObject, frame, path, remapped)) {
            Bun__remapStackFramePositions(globalObject->bunVM(), &remapped, 1, BunPositionSpace::Loaded);
            if (String source = remapped.source_url.toWTFString(); !source.isEmpty() && source != path) {
                // The source map of an executable has relative names.
                if (source.startsWith("node_modules/"_s) || source.startsWith("node_modules\\"_s))
                    return JSValue::encode(jsBoolean(true));
                path = source;
            }
        }
        if (!path.isEmpty() && !isInternal(path))
            return JSValue::encode(jsBoolean(isPathInsideNodeModules(path)));
    }
    return JSValue::encode(jsBoolean(false));
}

} // namespace Bun

namespace Zig {

void createCallSitesFromFrames(Zig::GlobalObject* globalObject, JSC::JSGlobalObject* lexicalGlobalObject, JSCStackTrace& stackTrace, MarkedArgumentBuffer& callSites)
{
    /* From v8's "Stack Trace API" (https://github.com/v8/v8/wiki/Stack-Trace-API):
     * "To maintain restrictions imposed on strict mode functions, frames that have a
     * strict mode function and all frames below (its caller etc.) are not allow to access
     * their receiver and function objects. For those frames, getFunction() and getThis()
     * will return undefined."." */
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    bool encounteredStrictFrame = false;

    auto* context = dynamicDowncast<Bun::NodeVMGlobalObject>(lexicalGlobalObject);
    JSC::Structure* callSiteStructure = context ? context->callSiteStructure() : globalObject->callSiteStructure();
    size_t framesCount = stackTrace.size();

    for (size_t i = 0; i < framesCount; i++) {
        CallSite* callSite = CallSite::create(lexicalGlobalObject, callSiteStructure, stackTrace.at(i), encounteredStrictFrame);
        RETURN_IF_EXCEPTION(scope, );

        if (!encounteredStrictFrame) {
            encounteredStrictFrame = callSite->isStrict();
        }

        callSites.append(callSite);
    }
}

} // namespace Zig
