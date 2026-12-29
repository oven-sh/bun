/**
 * This source code is licensed under the terms found in the LICENSE file in
 * node-jsc's root directory.
 */

#include "config.h"
#include "CallSite.h"

#include "CallSitePrototype.h"
#include "JavaScriptCore/CallData.h"
#include "NodeVM.h"
#include "helpers.h"
#include "wtf/text/OrdinalNumber.h"

#include <JavaScriptCore/JSCInlines.h>
#include <optional>

using namespace JSC;
using namespace WebCore;

namespace Zig {

const JSC::ClassInfo CallSite::s_info = { "CallSite"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(CallSite) };

static JSC_DECLARE_HOST_FUNCTION(callSiteConstructor);
JSC_DEFINE_HOST_FUNCTION(callSiteConstructor, (JSC::JSGlobalObject * globalObject, JSC::CallFrame*))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    return JSC::throwVMError(globalObject, scope, "Not supported"_s);
}

void initCallSiteClassStructure(JSC::LazyClassStructure::Initializer& init)
{
    auto* prototype = CallSitePrototype::create(init.vm, CallSitePrototype::createStructure(init.vm, init.global, init.global->objectPrototype()), init.global);
    auto* structure = CallSite::createStructure(init.vm, init.global, prototype);
    auto* constructor = JSC::JSFunction::create(init.vm, init.global, 0, "CallSite"_s, callSiteConstructor, JSC::ImplementationVisibility::Public, JSC::NoIntrinsic, callSiteConstructor);
    constructor->putDirect(init.vm, JSC::Identifiers::prototypeAtom(), prototype, JSC::PropertyAttribute::DontEnum | JSC::PropertyAttribute::DontDelete | JSC::PropertyAttribute::ReadOnly);
    init.setPrototype(prototype);
    init.setStructure(structure);
    init.setConstructor(constructor);
}

static JSC::JSFunction* calleeFunction(JSC::JSCell* callee)
{
    return callee ? dynamicDowncast<JSC::JSFunction>(callee) : nullptr;
}

static bool isUserFunction(JSC::JSCell* callee)
{
    auto* function = calleeFunction(callee);
    if (!function || function->isHostFunction() || function->isBuiltinFunction()) {
        return false;
    }

    // A generator or async body function takes JSC-internal arguments: a call from JS corrupts memory.
    return !JSC::isGeneratorOrAsyncFunctionBodyParseMode(function->jsExecutable()->parseMode());
}

void CallSite::finishCreation(VM& vm, JSCStackFrame& stackFrame, bool encounteredStrictFrame)
{
    Base::finishCreation(vm);

    /* From v8's "Stack Trace API" (https://github.com/v8/v8/wiki/Stack-Trace-API):
     * "To maintain restrictions imposed on strict mode functions, frames that have a
     * strict mode function and all frames below (its caller etc.) are not allow to access
     * their receiver and function objects. For those frames, getFunction() and getThis()
     * will return undefined.".
     * Thus, if we've already encountered a strict frame, we'll treat our frame as strict too. */

    bool isStrictFrame = encounteredStrictFrame;
    JSC::JSCell* callee = stackFrame.callee();
    JSC::ScriptExecutable* executable = stackFrame.executable();
    if (!isStrictFrame) {
        if (executable) {
            isStrictFrame = executable->isInStrictContext();
        }
    }

    const JSC::StackFrame& frame = stackFrame.stackFrame();
    bool isCompiled = frame.isCompiledFrame();
    bool isCompiledHostFunction = isCompiled && frame.representsHostFunction();
    bool isCompiledHiddenBuiltin = isCompiled && !isCompiledHostFunction && frame.isBuiltinFunction();
#if ENABLE(AOT)
    if (isCompiled && !isStrictFrame && !isCompiledHiddenBuiltin && !isCompiledHostFunction) {
        isStrictFrame = JSC::AOT::FunctionDescription(frame.compiledFrame().function).isStrict();
    }
#endif

    // The receiver of a frame serves its names only: getThis() is always undefined.
    m_thisValue.set(vm, this, JSC::jsUndefined());
    if (isStrictFrame) {
        m_flags |= static_cast<unsigned int>(Flags::IsStrict);
    }
    // Hiding a callee must not set IsStrict: that cascades to the callers, and JSC shows host frames that V8 omits.
    // A context's call sites give only its own functions. Node hides fewer: those below the strict frames of lib/vm.js.
    if (isStrictFrame || !isUserFunction(callee) || Bun::NodeVM::isOutsideOfContext(realm(), asObject(callee))) {
        m_function.set(vm, this, JSC::jsUndefined());
    } else {
        m_function.set(vm, this, callee);
    }
    // isToplevel() needs the real callee: m_function is undefined when the callee is hidden.
    if (!isStrictFrame) {
        auto* function = calleeFunction(callee);
        if (isCompiled ? !isCompiledHostFunction && frame.codeType() == JSC::FunctionCode : function && !function->isHostFunction()) {
            m_flags |= static_cast<unsigned int>(Flags::IsSloppyFunctionCall);
        }
    }

    m_functionName.set(vm, this, stackFrame.functionName());
    m_sourceURL.set(vm, this, stackFrame.sourceURL());
    if (JSC::Options::useV8StackTraces()) [[unlikely]] {
        auto names = frameNames(vm, frame);
        auto stringOrNull = [&](const String& string) { return string.isEmpty() ? jsNull() : JSValue(jsString(vm, string.impl())); };
        m_typeName.set(vm, this, stringOrNull(names.typeName));
        m_methodName.set(vm, this, stringOrNull(names.methodName));
        m_displayName.set(vm, this, jsString(vm, names.displayName.impl()));
        m_isEngineBuiltin = names.isEngineBuiltin;
        if (!frame.codeBlock() && !names.promiseIndex && names.typeName.isNull())
            m_functionName.set(vm, this, jsString(vm, names.displayName.impl()));
        m_promiseIndex = names.promiseIndex;
        if (!names.evalOrigin.isNull()) {
            m_evalOrigin.set(vm, this, jsString(vm, names.evalOrigin.impl()));
            m_flags |= static_cast<unsigned int>(Flags::IsEval);
            if (names.displayName == "eval"_s)
                m_functionName.set(vm, this, m_displayName.get());
        } else if (!names.sourceURL.isNull()) {
            m_sourceURL.set(vm, this, jsString(vm, names.sourceURL.impl()));
            m_hasExplicitSourceURL = true;
        }
        if (names.promiseIndex) {
            m_functionName.set(vm, this, m_methodName.get());
            m_flags |= static_cast<unsigned int>(Flags::IsAsync);
        }
    }
    m_sourceID = stackFrame.sourceID();
#if ENABLE(AOT)
    m_compiledModule = stackFrame.compiledModule();
#endif

    const auto* sourcePositions = stackFrame.getSourcePositions();
    if (sourcePositions) {
        m_lineNumber = sourcePositions->line;
        m_columnNumber = sourcePositions->column;
    }

    if (stackFrame.isEval()) {
        m_flags |= static_cast<unsigned int>(Flags::IsEval);
    } else if (stackFrame.isFunctionOrEval()) {
        m_flags |= static_cast<unsigned int>(Flags::IsFunction);
    }
    if (stackFrame.isConstructor()) {
        m_flags |= static_cast<unsigned int>(Flags::IsConstructor);
    }
    if (isCompiled ? isCompiledHiddenBuiltin || !frame.hasLineAndColumnInfo() : !executable && !m_promiseIndex) {
        m_flags |= static_cast<unsigned int>(Flags::IsNative);
    }
    if (stackFrame.isAsync()) {
        m_flags |= static_cast<unsigned int>(Flags::IsAsync);
    }
}

template<typename Visitor>
void CallSite::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    CallSite* thisCallSite = uncheckedDowncast<CallSite>(cell);
    Base::visitChildren(thisCallSite, visitor);
    visitor.append(thisCallSite->m_thisValue);
    visitor.append(thisCallSite->m_function);
    visitor.append(thisCallSite->m_functionName);
    visitor.append(thisCallSite->m_typeName);
    visitor.append(thisCallSite->m_methodName);
    visitor.append(thisCallSite->m_displayName);
    visitor.append(thisCallSite->m_evalOrigin);
    visitor.append(thisCallSite->m_sourceURL);
}
JSC_DEFINE_HOST_FUNCTION(nativeFrameForTesting, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    return JSValue::encode(JSC::call(globalObject, callFrame->argument(0), JSC::ArgList(), "nativeFrameForTesting needs a function to call"_s));
}

JSValue createNativeFrameForTesting(Zig::GlobalObject* globalObject)
{
    VM& vm = globalObject->vm();

    return JSC::JSFunction::create(vm, globalObject, 1, "nativeFrameForTesting"_s, nativeFrameForTesting, ImplementationVisibility::Public);
}

void CallSite::formatAsString(JSC::VM& vm, JSC::JSGlobalObject* globalObject, WTF::StringBuilder& sb, bool shouldNameAnonymousFunctions)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue thisValue = jsUndefined();
    if (m_thisValue) {
        thisValue = m_thisValue.get();
    }

    JSString* myFunctionName = functionName().toStringOrNull(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    JSString* mySourceURL = sourceURL().toStringOrNull(globalObject);
    RETURN_IF_EXCEPTION(scope, );

    String functionName;
    if (myFunctionName && myFunctionName->length() > 0) {
        functionName = myFunctionName->getString(globalObject);
        RETURN_IF_EXCEPTION(scope, );
    } else if (m_flags & (static_cast<unsigned int>(Flags::IsFunction) | static_cast<unsigned int>(Flags::IsEval))) {
        if (shouldNameAnonymousFunctions || isConstructor() || isNative() || thisValue.isObject())
            functionName = "<anonymous>"_s;
    }

    std::optional<OrdinalNumber> column = columnNumber().zeroBasedInt() >= 0 ? std::optional(columnNumber()) : std::nullopt;
    std::optional<OrdinalNumber> line = lineNumber().zeroBasedInt() >= 0 ? std::optional(lineNumber()) : std::nullopt;

    if (m_displayName) [[unlikely]] {
        functionName = m_displayName->getString(globalObject);
        RETURN_IF_EXCEPTION(scope, );
        if (isAsync() && !m_promiseIndex)
            sb.append("async "_s);
        sb.append(functionName);
        if (m_promiseIndex) {
            sb.append(" (index "_s, *m_promiseIndex, ')');
            return;
        }
        if (m_isEngineBuiltin) {
            sb.append(functionName.isEmpty() ? "<anonymous>"_s : " (<anonymous>)"_s);
            return;
        }
    } else if (functionName.length() > 0) {

        if (isConstructor()) {
            sb.append("new "_s);
        }

        if (auto* object = thisValue.getObject()) {
            auto topExceptionScope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
            String className = object->calculatedClassName(object);
            if (topExceptionScope.exception()) {
                (void)topExceptionScope.tryClearException();
            }

            if (className.length() > 0) {
                sb.append(className);
                sb.append('.');
            }
        }

        sb.append(functionName);
    }

    if (isNative() && !m_hasExplicitSourceURL) {
        if (functionName.length() > 0) {
            sb.append(" ("_s);
        }
        sb.append("native"_s);
        if (functionName.length() > 0) {
            sb.append(')');
        }
    } else {
        if (functionName.length() > 0) {
            sb.append(" ("_s);
        }
        if (m_evalOrigin) [[unlikely]] {
            String origin = m_evalOrigin->getString(globalObject);
            RETURN_IF_EXCEPTION(scope, );
            sb.append(origin, ", <anonymous>"_s);
        } else if (!mySourceURL || mySourceURL->length() == 0) {
            sb.append("unknown"_s);
        } else {
            String url = mySourceURL->getString(globalObject);
            RETURN_IF_EXCEPTION(scope, );
#if ENABLE(AOT)
            if (m_compiledModule)
                url = JSC::AOT::displayPathOf(m_compiledModule);
            else if (Zig::hasExternalSourceMap() && url == Zig::externalSourceMapFileURL())
                url = Zig::externalSourceMapDisplayPath();
#endif
            sb.append(url);
        }

        if (line && column) {
            sb.append(':');
            sb.append(line.value().oneBasedInt());
            sb.append(':');
            sb.append(column.value().oneBasedInt());
        } else if (line) {
            sb.append(':');
            sb.append(line.value().oneBasedInt());
        }

        if (functionName.length() > 0) {
            sb.append(')');
        }
    }
}

DEFINE_VISIT_CHILDREN(CallSite);
}
