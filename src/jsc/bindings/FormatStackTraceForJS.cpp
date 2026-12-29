#include "root.h"

#include "FormatStackTraceForJS.h"
#include "ZigGlobalObject.h"
#include "InternalThreads.h"
#include "helpers.h"

#include "JavaScriptCore/ErrorSettings.h"
#include "JavaScriptCore/ArgList.h"
#include "JavaScriptCore/CallData.h"
#include "JavaScriptCore/DeferTermination.h"
#include "JavaScriptCore/FrameTracers.h"
#include "JavaScriptCore/TopExceptionScope.h"
#include "JavaScriptCore/Error.h"
#include "JavaScriptCore/ErrorInstance.h"
#include "JavaScriptCore/ExceptionScope.h"
#include "JavaScriptCore/Identifier.h"
#include "JavaScriptCore/InternalFieldTuple.h"
#include "JavaScriptCore/JSArray.h"
#include "JavaScriptCore/JSCast.h"
#include "JavaScriptCore/JSCJSValue.h"
#include "JavaScriptCore/JSCustomGetterFunction.h"
#include "JavaScriptCore/JSObject.h"
#include "JavaScriptCore/JSString.h"
#include "JavaScriptCore/StackFrame.h"
#include "JavaScriptCore/ThreadRestriction.h"
#include "JavaScriptCore/VM.h"

#include "BunClientData.h"
#include "CallSite.h"
#include "ErrorStackTrace.h"
#include "NodeVM.h"
#include "ObjectBindings.h"
#include "headers-handwritten.h"
#include "SharedNative.h"
#include "BindingsOfThread.h"

#include <wtf/SetForScope.h>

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

void ensureErrorHasStack(JSC::VM& vm, JSC::JSValue error)
{
    auto* instance = dynamicDowncast<ErrorInstance>(error);
    if (!instance || instance->hasMaterializedErrorInfo() || !instance->realm()->stackTraceLimit())
        return;
    if (auto* frames = instance->stackTrace(); frames && !frames->isEmpty())
        return;
    JSValue messageValue = instance->getDirect(vm, JSC::Identifiers::messageAtom());
    WTF::String message;
    if (messageValue && messageValue.isString())
        message = asString(messageValue)->tryGetValue()->get();
    instance->putDirect(vm, JSC::Identifiers::stackAtom(), jsString(vm, stackTraceHeaderOnly(errorTypeName(instance->errorType()), message).releaseImpl()), JSC::PropertyAttribute::DontEnum | 0);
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
    JSValue nameValue = errorObject->get(lexicalGlobalObject, JSC::Identifiers::nameAtom());
    RETURN_IF_EXCEPTION(scope, {});
    if (nameValue.isUndefined())
        return "Error"_s;
    RELEASE_AND_RETURN(scope, nameValue.toWTFString(lexicalGlobalObject));
}

static WTF::String stackTraceHeaderMessage(JSC::VM& vm, JSC::JSGlobalObject* lexicalGlobalObject, JSC::JSObject* errorObject)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue messageValue = errorObject->get(lexicalGlobalObject, JSC::Identifiers::messageAtom());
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
        return jsString(vm, stackTraceHeaderOnly(name, message).releaseImpl());

    return jsString(vm, sb.toString().impl());
}

// With threads, an error without frames has this tuple in a private property while its lazy getter formats `stack`.
// That can call JavaScript, which lets go of the error's lock, so another thread can replace `stack` meanwhile.
namespace PendingStack {
static constexpr unsigned numberOfGettersField = 0;
static constexpr unsigned lastStoredField = 1; // The tuple itself until one has stored.

static const Identifier& name(JSC::VM& vm) { return builtinNames(vm).lazyPrivateName(); }

static InternalFieldTuple* of(JSC::VM& vm, JSObject* object)
{
    JSValue pending = object->isErrorInstance() ? object->getDirect(vm, name(vm)) : JSValue();
    return pending ? dynamicDowncast<InternalFieldTuple>(pending) : nullptr;
}

// A change of its attributes wraps the getter in a function.
static bool isLazyGetter(JSValue storage)
{
    if (auto* accessor = dynamicDowncast<GetterSetter>(storage)) {
        auto* function = dynamicDowncast<JSCustomGetterFunction>(accessor->getter());
        return function && function->getter() == JSCustomGetterFunction::CustomFunctionPointer(errorInstanceLazyStackCustomGetter);
    }
    return storage.isCustomGetterSetter();
}

// Stores unless `stack` has been replaced. False if the caller is not the pending getter.
static NEVER_INLINE bool offer(JSObject* error, JSValue stack, JSArray* callSites = nullptr)
{
    // Error.captureStackTrace() can give the error frames meanwhile.
    if (callSites && callSites->length())
        return false;
    auto& vm = error->vm();
    JSC::CellLocker locker { error };
    auto* pending = of(vm, error);
    if (!pending)
        return false;
    unsigned attributes = 0;
    JSValue current = error->getDirect(vm, JSC::Identifiers::stackAtom(), attributes);
    JSValue lastStored = pending->getInternalField(lastStoredField);
    if (lastStored == pending && current && isLazyGetter(current))
        attributes = JSC::PropertyAttribute::DontEnum | 0;
    else if (current != lastStored || (attributes & JSC::PropertyAttribute::ReadOnly))
        return true;
    pending->putInternalField(vm, lastStoredField, stack);
    error->putDirect(vm, JSC::Identifiers::stackAtom(), stack, attributes);
    return true;
}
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
        if (!JSC::threadsEnabled() || !PendingStack::offer(errorObject, stackStringValue, callSites)) [[likely]]
            putDirectOrThrow(lexicalGlobalObject, errorObject, JSC::Identifiers::stackAtom(), stackStringValue, JSC::PropertyAttribute::DontEnum | 0);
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

static JSValue storedPrepareStackTrace(Zig::GlobalObject* globalObject)
{
    if (globalObject->m_errorSettings) [[unlikely]]
        return JSC::callRemovable<JSC::RemovableFeature::Threads, JSC::RemovedFeatureStub::Abort, JSC::ErrorSettings::peek>(globalObject, JSC::ErrorSettings::PrepareStackTrace);
    return globalObject->m_errorConstructorPrepareStackTraceValue.get();
}

static JSValue formatStackTraceToJSValueWithoutPrepareStackTrace(JSC::VM& vm, Zig::GlobalObject* globalObject, JSC::JSGlobalObject* lexicalGlobalObject, JSC::JSObject* errorObject, JSC::JSArray* callSites)
{
    JSValue prepareStackTrace = {};
    if (lexicalGlobalObject->inherits<Zig::GlobalObject>()) {
        if (auto prepare = storedPrepareStackTrace(globalObject)) {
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
    JSC::JSObject* errorInstance)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    // The message and each frame's source URL come from JS. Past `String::MaxLength` a default `StringBuilder` calls `CRASH()`.
    WTF::StringBuilder sb { WTF::OverflowPolicy::RecordOverflow };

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
            JSC::CellLocker locker { err };
            if (err->errorType() == ErrorType::SyntaxError && (stackTrace.isEmpty() || stackTrace.at(0).sourceURL(vm) != err->sourceURL())) {
                // There appears to be an off-by-one error.
                // The following reproduces the issue:
                // /* empty comment */
                // "".test(/[a-0]/);
                auto originalLine = WTF::OrdinalNumber::fromOneBasedInt(err->line());

                ZigStackFrame remappedFrame;

                remappedFrame.position.line_zero_based = originalLine.zeroBasedInt();
                remappedFrame.position.column_zero_based = 0;

                String sourceURLForFrame = err->sourceURL();

                // If it's not a Zig::GlobalObject, don't bother source-mapping it.
                if (globalObject && !sourceURLForFrame.isEmpty()) {
                    // https://github.com/oven-sh/bun/issues/3595
                    if (!sourceURLForFrame.isEmpty()) {
                        remappedFrame.source_url = Bun::toStringRef(sourceURLForFrame);
                        Bun__remapStackFramePositions(getBunVM(), &remappedFrame, 1);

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

    sb.append("\n"_s);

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

        originalLineColumns[i] = Zig::lineAndColumn(frame);

        JSC::JSGlobalObject* globalObjectForFrame = lexicalGlobalObject;
        if (auto* callee = frame.callee()) {
            if (auto* object = callee->getObject()) {
                globalObjectForFrame = object->globalObject();
            }
        }

        sourceURLs[i] = Zig::sourceURL(vm, frame);

        bool isDefinitelyNotRunninginNodeVMGlobalObject = globalObject == globalObjectForFrame;
        bool isDefaultGlobalObjectInAFinalizer = (globalObject && !lexicalGlobalObject && !errorInstance);
        if (isDefinitelyNotRunninginNodeVMGlobalObject || isDefaultGlobalObjectInAFinalizer) {
            // https://github.com/oven-sh/bun/issues/3595
            if (!sourceURLs[i].isEmpty()) {
                remappedFrame.position.line_zero_based = OrdinalNumber::fromOneBasedInt(originalLineColumns[i].line).zeroBasedInt();
                remappedFrame.position.column_zero_based = OrdinalNumber::fromOneBasedInt(originalLineColumns[i].column).zeroBasedInt();
                remappedFrame.source_url = Bun::toStringRef(sourceURLs[i]);
                anyRemap = true;
            }
        }
    }

    if (anyRemap) {
        Bun__remapStackFramePositions(getBunVM(), remappedFrames.begin(), remappedFrames.size());
    }

    // Pass 2: format. Everything except (display line/col, source_url) is
    // re-derived from `frame`; only the remap output is read from pass 1.
    for (size_t i = 0; i < framesCount; i++) {
        StackFrame& frame = stackTrace.at(i);
        ZigStackFrame& remappedFrame = remappedFrames[i];
        unsigned int flags = static_cast<unsigned int>(FunctionNameFlags::AddNewKeyword);

        WTF::String functionName = Zig::functionName(vm, frame, &flags);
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

        if (functionName.isEmpty()) {
            if (flags & (static_cast<unsigned int>(FunctionNameFlags::Eval) | static_cast<unsigned int>(FunctionNameFlags::Function))) {
                functionName = "<anonymous>"_s;
            }
        }

        if (sourceURLForFrame.isEmpty()) {
            if (flags & static_cast<unsigned int>(FunctionNameFlags::Builtin)) {
                sourceURLForFrame = "native"_s;
            } else {
                sourceURLForFrame = "unknown"_s;
            }
        }

        // --- actually render the text ---

        sb.append("    at "_s);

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

        if (i != framesCount - 1) {
            sb.append("\n"_s);
        }
    }

    if (sb.hasOverflowed()) [[unlikely]]
        return stackTraceHeaderOnly(name, message);

    return sb.toString();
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
        name = instance->sanitizedNameString(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, {});
        message = instance->sanitizedMessageString(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, {});
    }

    RELEASE_AND_RETURN(scope, Bun::formatStackTrace(vm, globalObject, lexicalGlobalObject, name, message, line, column, sourceURL, stackTrace, errorInstance));
}

static JSArray* createRemappedCallSites(JSC::VM& vm, Zig::GlobalObject* globalObject, JSC::JSGlobalObject* lexicalGlobalObject, Vector<StackFrame>& stackFrames)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSCStackTrace stackTrace = JSCStackTrace::fromExisting(vm, stackFrames);

    // Note: we cannot use tryCreateUninitializedRestricted here because we cannot allocate memory inside initializeIndex()
    MarkedArgumentBuffer callSites;

    // Create the call sites (one per frame)
    Zig::createCallSitesFromFrames(globalObject, lexicalGlobalObject, stackTrace, callSites);
    RETURN_IF_EXCEPTION(scope, (callSites.overflowCheckNotNeeded(), nullptr));
    if (callSites.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(lexicalGlobalObject, scope);
        return {};
    }

    // We need to sourcemap it if it's a GlobalObject.

    const int n = stackTrace.size();
    WTF::Vector<ZigStackFrame, 8> remappedFrames(n);
    WTF::Vector<WTF::String, 8> sourceURLs;
    WTF::Vector<bool, 8> didRemap;
    sourceURLs.grow(n);
    didRemap.grow(n);
    bool anyRemap = false;

    for (int i = 0; i < n; i++) {
        ZigStackFrame& frame = remappedFrames[i];
        JSCStackFrame& visibleFrame = stackTrace.at(i);
        const JSC::StackFrame& stackFrame = visibleFrame.stackFrame();
        sourceURLs[i] = Zig::sourceURL(vm, stackFrame);
        didRemap[i] = false;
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

            if (!sourceURLs[i].isEmpty()) {
                frame.source_url = Bun::toStringRef(sourceURLs[i]);
                didRemap[i] = true;
                anyRemap = true;
            }
        }
    }

    if (anyRemap) {
        Bun__remapStackFramePositions(globalObject->bunVM(), remappedFrames.begin(), remappedFrames.size());
    }

    for (int i = 0; i < n; i++) {
        ZigStackFrame& frame = remappedFrames[i];
        WTF::String sourceURLForFrame = didRemap[i] ? frame.source_url.toWTFString() : sourceURLs[i];

        auto* callsite = uncheckedDowncast<CallSite>(callSites.at(i));

        if (!sourceURLForFrame.isEmpty())
            callsite->setSourceURL(vm, jsString(vm, sourceURLForFrame.impl()));

        if (frame.remapped) {
            callsite->setLineNumber(frame.position.line());
            callsite->setColumnNumber(frame.position.column());
        }
    }

    RELEASE_AND_RETURN(scope, JSC::constructArray(lexicalGlobalObject, lexicalGlobalObject->arrayStructureForIndexingTypeDuringAllocation(JSC::ArrayWithContiguous), callSites));
}

static JSValue computeErrorInfoWithPrepareStackTrace(JSC::VM& vm, Zig::GlobalObject* globalObject, JSC::JSGlobalObject* lexicalGlobalObject, Vector<StackFrame>& stackFrames, OrdinalNumber& line, OrdinalNumber& column, String& sourceURL, JSObject* errorObject, JSObject* prepareStackTrace)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSArray* callSitesArray = createRemappedCallSites(vm, globalObject, lexicalGlobalObject, stackFrames);
    RETURN_IF_EXCEPTION(scope, {});

    RELEASE_AND_RETURN(scope, formatStackTraceToJSValue(vm, globalObject, lexicalGlobalObject, errorObject, callSitesArray, prepareStackTrace));
}

static JSValue computeErrorInfoToJSValueWithoutSkipping(JSC::VM& vm, Vector<StackFrame>& stackTrace, OrdinalNumber& line, OrdinalNumber& column, String& sourceURL, JSObject* errorInstance)
{

    Zig::GlobalObject* globalObject = nullptr;
    JSC::JSGlobalObject* lexicalGlobalObject = nullptr;
    lexicalGlobalObject = errorInstance->globalObject();
    globalObject = dynamicDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto isInsideCallback = [&]() -> bool& {
        return Bun::isInHeapOfAnotherVM(globalObject) ? Bun::BindingsOfThread::of(vm).isInsideErrorPrepareStackTraceCallback : globalObject->isInsideErrorPrepareStackTraceCallback;
    };

    // Error.prepareStackTrace - https://v8.dev/docs/stack-trace-api#customizing-stack-traces
    if (!globalObject) {
        // node:vm will use a different JSGlobalObject
        globalObject = defaultGlobalObject(vm);
        if (!isInsideCallback()) {
            auto* errorConstructor = lexicalGlobalObject->m_errorStructure.constructor(lexicalGlobalObject);
            auto prepareStackTrace = errorConstructor->getIfPropertyExists(lexicalGlobalObject, Identifier::fromString(vm, "prepareStackTrace"_s));
            RETURN_IF_EXCEPTION(scope, {});
            if (prepareStackTrace) {
                if (prepareStackTrace.isCell() && prepareStackTrace.isObject() && prepareStackTrace.isCallable()) {
                    SetForScope insideCallback(isInsideCallback(), true);
                    RELEASE_AND_RETURN(scope, computeErrorInfoWithPrepareStackTrace(vm, globalObject, lexicalGlobalObject, stackTrace, line, column, sourceURL, errorInstance, prepareStackTrace.getObject()));
                }
            }
        }
    } else if (!isInsideCallback()) {
        if (JSValue prepareStackTrace = storedPrepareStackTrace(globalObject)) {
            if (prepareStackTrace) {
                if (prepareStackTrace.isCallable()) {
                    SetForScope insideCallback(isInsideCallback(), true);
                    RELEASE_AND_RETURN(scope, computeErrorInfoWithPrepareStackTrace(vm, globalObject, lexicalGlobalObject, stackTrace, line, column, sourceURL, errorInstance, prepareStackTrace.getObject()));
                }
            }
        }
    }

    String result = computeErrorInfoWithoutPrepareStackTrace(vm, globalObject, lexicalGlobalObject, stackTrace, line, column, sourceURL, errorInstance);
    RETURN_IF_EXCEPTION(scope, {});
    return jsString(vm, result.impl());
}

static void protectFrameCells(JSC::MarkedArgumentBuffer& cells, const Vector<StackFrame>& stackTrace)
{
    cells.ensureCapacity(stackTrace.size() * 2);
    for (auto& frame : stackTrace) {
        if (auto* callee = frame.callee())
            cells.append(callee);
        if (auto* codeBlock = frame.codeBlock())
            cells.append(codeBlock);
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
    OrdinalNumber line = OrdinalNumber::fromOneBasedInt(line_in);
    OrdinalNumber column = OrdinalNumber::fromOneBasedInt(column_in);

    // A termination thrown in here would survive the clear below and be lost to the restore.
    JSC::DeferTerminationForAWhile deferTermination(vm);
    // Runs from the GC end phase while the mutator may have its own pending exception.
    JSC::SuspendExceptionScope suspendExceptionScope(vm);

    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    // The frames only: JavaScriptCore prepends the error's name and message when the stack is read.
    WTF::String result = Bun::formatStackTrace(vm, defaultGlobalObject(vm), nullptr, emptyString(), emptyString(), line, column, sourceURL, stackTrace, nullptr);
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

    Bun__remapStackFramePositions(Bun::vm(vm), &frame, 1);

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

    JSC::CellLocker sourceLocker { source };
    JSC::CellLocker destinationLocker { destination };

    // A destination that is materialized, or is being formatted right now, never renders frames again.
    if (destination->hasMaterializedErrorInfo()) {
        return JSC::JSValue::encode(jsUndefined());
    }

    if (!destination->stackTrace()) {
        destination->captureStackTrace(vm, globalObject, 1);
    }

    if (source->stackTrace()) {
        destination->stackTrace()->appendVector(*source->stackTrace());
        // Frames that a materialized error still has are being formatted, maybe by another thread.
        if (!JSC::threadsEnabled() || !source->hasMaterializedErrorInfo())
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

// Under the error's lock.
static NEVER_INLINE JSValue makeFramelessStackWithThreads(JSGlobalObject* globalObject, ErrorInstance* error)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* pending = PendingStack::of(vm, error);
    auto addGetters = [&](int32_t change) {
        int32_t count = pending->getInternalField(PendingStack::numberOfGettersField).asInt32() + change;
        pending->putInternalField(vm, PendingStack::numberOfGettersField, jsNumber(count));
        error->putDirect(vm, PendingStack::name(vm), count ? JSValue(pending) : jsUndefined(), JSC::PropertyAttribute::DontEnum | 0);
    };
    if (!pending) {
        pending = InternalFieldTuple::create(vm, globalObject->internalFieldTupleStructure(), jsNumber(0), jsUndefined());
        pending->putInternalField(vm, PendingStack::lastStoredField, pending);
    }
    addGetters(1);

    OrdinalNumber line;
    OrdinalNumber column;
    String sourceURL;
    WTF::Vector<JSC::StackFrame> emptyTrace;
    JSValue result = computeErrorInfoToJSValue(vm, emptyTrace, line, column, sourceURL, error);
    if (!scope.exception()) [[likely]]
        PendingStack::offer(error, result);
    addGetters(-1);
    RETURN_IF_EXCEPTION(scope, {});
    return result;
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
    JSC::CellLocker locker { errorObject };
    // Another thread can have replaced this getter with its result, and taken the frames.
    if (JSC::threadsEnabled()) [[unlikely]] {
        throwIfRestrictedToAnotherThread(globalObject, errorObject);
        RETURN_IF_EXCEPTION(scope, {});
        // As a lookup of `stack` does. It formats any frames, and other threads wait for that.
        errorObject->materializeErrorInfoIfNeeded(vm);
        RETURN_IF_EXCEPTION(scope, {});
        unsigned attributes = 0;
        if (JSValue stack = errorObject->getDirect(vm, JSC::Identifiers::stackAtom(), attributes); stack && !(attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue))
            return JSValue::encode(stack);
        if (auto* frames = errorObject->stackTrace(); !frames || frames->isEmpty())
            RELEASE_AND_RETURN(scope, JSValue::encode(makeFramelessStackWithThreads(globalObject, errorObject)));
    }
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
        if (!isBeingMaterialized)
            errorObject->setStackFrames(vm, {});
    }
    RETURN_IF_EXCEPTION(scope, {});
    errorObject->putDirect(vm, JSC::Identifiers::stackAtom(), result, JSC::PropertyAttribute::DontEnum | 0);
    return JSValue::encode(result);
}

static ALWAYS_INLINE bool putLazyStack(JSGlobalObject* globalObject, JSC::EncodedJSValue thisValue, JSC::EncodedJSValue value, PropertyName)
{
    auto& vm = JSC::getVM(globalObject);
    JSValue decodedValue = JSValue::decode(thisValue);
    if (auto* object = decodedValue.getObject()) {
        object->putDirect(vm, JSC::Identifiers::stackAtom(), JSValue::decode(value), JSC::PropertyAttribute::DontEnum | 0);
    }

    return true;
}

JSC_DEFINE_CUSTOM_SETTER(errorInstanceLazyStackCustomSetter, (JSGlobalObject * globalObject, EncodedJSValue thisValue, EncodedJSValue value, PropertyName name))
{
    if (JSC::threadsEnabled()) [[unlikely]]
        return setUnlessRestricted(globalObject, thisValue, value, name, putLazyStack);
    return putLazyStack(globalObject, thisValue, value, name);
}

bool isImportMetaEnvForTests(JSC::JSObject*);

// (limit, below): what Error.prepareStackTrace is handed, without a change to it or to Error.stackTraceLimit, which all threads share once they are redefined.
JSC_DEFINE_HOST_FUNCTION(jsFunctionCaptureCallSites, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    uint32_t limit = callFrame->argument(0).toUInt32(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});

    WTF::Vector<JSC::StackFrame> stackTrace;
    JSCStackTrace::getFramesForCaller(vm, callFrame, callFrame->jsCallee(), callFrame->argument(1), stackTrace, limit);
    RETURN_IF_EXCEPTION(scope, {});
    JSC::MarkedArgumentBuffer cells;
    protectFrameCells(cells, stackTrace);
    if (cells.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(lexicalGlobalObject, scope);
        return {};
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(createRemappedCallSites(vm, defaultGlobalObject(lexicalGlobalObject), lexicalGlobalObject, stackTrace)));
}

// (extraFrames): what `new Error().stack` would be if Error.stackTraceLimit were that much higher.
JSC_DEFINE_HOST_FUNCTION(jsFunctionCaptureStack, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    double extraFrames = callFrame->argument(0).toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    unsigned limit = clampTo<unsigned>(globalObject->stackTraceLimit().value_or(0) + extraFrames);

    auto* error = JSC::ErrorInstance::create(vm, globalObject->errorStructure(), nullptr, JSValue());
    WTF::Vector<JSC::StackFrame> stackTrace;
    vm.interpreter.getStackTrace(error, stackTrace, 1, limit);
    error->setStackFrames(vm, WTF::move(stackTrace));
    RELEASE_AND_RETURN(scope, JSValue::encode(error->get(globalObject, JSC::Identifiers::stackAtom())));
}

JSC_DEFINE_HOST_FUNCTION(errorConstructorFuncCaptureStackTrace, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    Zig::GlobalObject* globalObject = static_cast<Zig::GlobalObject*>(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (JSC::threadsEnabled()) [[unlikely]] {
        // Throws on another thread. The stack is not stored through the method table.
        if (JSC::JSObject* object = callFrame->argument(0).getObject(); object && JSC::isRestrictedToThread(object)) {
            object->isExtensible(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
        }
    }

    JSC::JSValue objectArg = callFrame->argument(0);
    // V8 rejects a Proxy too. JS would never see a `stack` written to the cell's own storage.
    // A WebAssembly GC object can't get a property and its Structure has no global object. V8 rejects it too.
    if (!objectArg.isObject() || asObject(objectArg)->type() == JSC::ProxyObjectType || asObject(objectArg)->type() == JSC::JSType::WebAssemblyGCObjectType || isImportMetaEnvForTests(asObject(objectArg))) {
        return JSC::JSValue::encode(throwTypeError(lexicalGlobalObject, scope, "invalid_argument"_s));
    }

    JSC::JSObject* errorObject = objectArg.asCell()->getObject();
    JSC::JSValue caller = callFrame->argument(1);

    size_t stackTraceLimit = globalObject->stackTraceLimit().value_or(DEFAULT_ERROR_STACK_TRACE_LIMIT);
    if (stackTraceLimit == 0) {
        stackTraceLimit = DEFAULT_ERROR_STACK_TRACE_LIMIT;
    }

    auto* instance = dynamicDowncast<JSC::ErrorInstance>(errorObject);
    JSC::CellLocker locker { instance };
    bool hasReplacedStackTrace = instance && caller.isObject() && !instance->hasMaterializedErrorInfo() && instance->tryReplaceStackTraceByFramesBelow(vm, caller.getObject(), stackTraceLimit);

    WTF::Vector<JSC::StackFrame> stackTrace;
    if (!hasReplacedStackTrace) {
        JSCStackTrace::getFramesForCaller(vm, callFrame, errorObject, caller, stackTrace, stackTraceLimit);
        RETURN_IF_EXCEPTION(scope, {});
    }

    if (instance) {
        if (JSC::threadsEnabled() && instance->hasMaterializedErrorInfo()) [[unlikely]] {
            JSC::MarkedArgumentBuffer protectedFrameCells;
            protectFrameCells(protectedFrameCells, stackTrace);
            if (protectedFrameCells.hasOverflowed()) [[unlikely]] {
                throwOutOfMemoryError(globalObject, scope);
                return {};
            }
            // Waits for a thread that is formatting the old frames, which would store its result over the new one.
            instance->materializeErrorInfoIfNeeded(vm);
            RETURN_IF_EXCEPTION(scope, {});
        }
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
            errorObject->putDirect(vm, JSC::Identifiers::stackAtom(), result, JSC::PropertyAttribute::DontEnum | 0);
        } else {
            // Not yet materialized — safe to install new frames with a lazy getter.
            if (!hasReplacedStackTrace)
                instance->setStackFrames(vm, WTF::move(stackTrace));

            {
                const auto& propertyName = JSC::Identifiers::stackAtom();
                VM::DeletePropertyModeScope deleteScope(vm, VM::DeletePropertyMode::IgnoreConfigurable);
                DeletePropertySlot slot;
                JSObject::deleteProperty(instance, globalObject, propertyName, slot);
            }
            RETURN_IF_EXCEPTION(scope, {});

            // Deleting from a prototype can let go of the lock. Then the stack that another thread has stored is the later one.
            if (JSC::threadsEnabled() && instance->getDirect(vm, JSC::Identifiers::stackAtom())) [[unlikely]]
                return JSC::JSValue::encode(JSC::jsUndefined());

            instance->putDirectCustomAccessor(vm, JSC::Identifiers::stackAtom(), globalObject->m_lazyStackCustomGetterSetter.get(globalObject), JSC::PropertyAttribute::DontEnum | JSC::PropertyAttribute::CustomAccessor | 0);
        }
    } else {
        OrdinalNumber line;
        OrdinalNumber column;
        String sourceURL;
        JSValue result = computeErrorInfoToJSValue(vm, stackTrace, line, column, sourceURL, errorObject);
        RETURN_IF_EXCEPTION(scope, {});
        putDirectOrThrow(globalObject, errorObject, JSC::Identifiers::stackAtom(), result, JSC::PropertyAttribute::DontEnum | 0);
        RETURN_IF_EXCEPTION(scope, {});
    }

    return JSC::JSValue::encode(JSC::jsUndefined());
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
