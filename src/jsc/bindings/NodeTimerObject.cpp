
#include "root.h"

#include "JavaScriptCore/InternalFieldTuple.h"
#include "JavaScriptCore/ArgList.h"
#include "JavaScriptCore/JSCast.h"
#include "JavaScriptCore/JSObject.h"
#include "JavaScriptCore/Heap.h"
#include "ZigGlobalObject.h"
#include "BunClientData.h"

#include <JavaScriptCore/JSBoundFunction.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include "JavaScriptCore/JSCJSValue.h"
#include "AsyncContextFrame.h"
#include "TryEnterCode.h"

namespace Bun {
using namespace JSC;

static ALWAYS_INLINE void callFunction(JSGlobalObject* globalObject, JSObject* function, const CallData& callData, JSValue timerObject, const MarkedArgumentBuffer& args)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    std::optional<JSValue> returned;
    // tryEnterCode() checks this only after it has entered the VM, which is not cheap from the event loop.
    auto* codeBlock = callData.type == CallData::Type::JS ? callData.js.functionExecutable->codeBlockForCall() : nullptr;
    if (codeBlock && codeBlock->numParameters() <= 1 + args.size()) {
        if (args.isEmpty())
            returned = WebCore::tryEnterCode<vmEntryToJavaScriptWith0Arguments>(globalObject, scope, function, callData, JSValue::encode(timerObject));
        else if (args.size() == 1)
            returned = WebCore::tryEnterCode<vmEntryToJavaScriptWith1Arguments>(globalObject, scope, function, callData, JSValue::encode(timerObject), JSValue::encode(args.at(0)));
    }
    scope.release();
    if (!returned)
        JSC::profiledCall(globalObject, ProfilingReason::API, function, callData, timerObject, args);
}

static bool call(JSGlobalObject* globalObject, JSValue timerObject, JSValue callbackValue, JSValue argumentsValue, EncodedJSValue* thrown)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);

    JSValue restoreAsyncContext {};
    JSC::InternalFieldTuple* asyncContextData = nullptr;

    if (auto* wrapper = dynamicDowncast<AsyncContextFrame>(callbackValue)) {
        callbackValue = wrapper->callback.get();
        asyncContextData = globalObject->m_asyncContextData.get();
        restoreAsyncContext = asyncContextData->getInternalField(0);
        asyncContextData->putInternalField(vm, 0, wrapper->context.get());
    }

    if (auto* promise = dynamicDowncast<JSPromise>(callbackValue)) {
        // This was a Bun.sleep() call
        promise->fulfill(vm, jsUndefined());
    } else {
        auto callData = JSC::getCallDataInline(callbackValue);
        if (callData.type == CallData::Type::None) {
            auto notAFunction = JSValue::encode(createNotAFunctionError(globalObject, callbackValue));
            if (thrown)
                *thrown = notAFunction;
            else
                Bun__reportUnhandledError(globalObject, notAFunction);
            return true;
        }

        // Made for every call, which zeroes what an earlier timer left in it. Those words would keep its arguments alive.
        MarkedArgumentBuffer args;
        if (auto* butterfly = dynamicDowncast<JSCellButterfly>(argumentsValue)) {
            //  If it's a JSCellButterfly, it holds the arguments.
            unsigned length = butterfly->length();
            args.ensureCapacity(length);
            for (unsigned i = 0; i < length; ++i) {
                args.appendWithCrashOnOverflow(butterfly->get(i));
            }
        } else if (!argumentsValue.isUndefined()) {
            // Otherwise, it's a single argument.
            args.append(argumentsValue);
        }

        callFunction(globalObject, asObject(callbackValue), callData, timerObject, args);
    }

    bool hadException = false;

    if (scope.exception()) [[unlikely]] {
        auto* exception = scope.exception();
        (void)scope.tryClearException();
        if (vm.isTerminationException(exception))
            Bun__VM__takeTerminationOutsideScript(globalObject);
        else if (thrown)
            *thrown = JSValue::encode(exception->value());
        else
            Bun__reportUnhandledError(globalObject, JSValue::encode(exception));
        hadException = true;
    }

    if (asyncContextData) {
        asyncContextData->putInternalField(vm, 0, restoreAsyncContext);
    } else if (hadException) {
        // The next immediate is called with no microtask checkpoint in between.
        defaultGlobalObject(globalObject)->dropAsyncContextAtEventLoop();
    }

    return hadException;
}

extern "C" bool Bun__JSTimeout__isUserCallback(EncodedJSValue callbackValue)
{
    JSValue callback = JSValue::decode(callbackValue);
    if (auto* wrapper = dynamicDowncast<AsyncContextFrame>(callback))
        callback = wrapper->callback.get();
    while (auto* bound = dynamicDowncast<JSBoundFunction>(callback))
        callback = bound->targetFunction();
    auto* function = dynamicDowncast<JSFunction>(callback);
    return !function || !function->isHostOrBuiltinFunction();
}

// Returns true if an exception was thrown.
extern "C" bool Bun__JSTimeout__call(JSGlobalObject* globalObject, EncodedJSValue timerObject, EncodedJSValue callbackValue, EncodedJSValue argumentsValue, EncodedJSValue* thrown)
{
    auto& vm = globalObject->vm();
    if (vm.hasPendingTerminationException() || WebCore::clientData(vm)->isStoppingOrStopped(vm)) [[unlikely]] {
        return true;
    }

    return call(globalObject, JSValue::decode(timerObject), JSValue::decode(callbackValue), JSValue::decode(argumentsValue), thrown);
}

}
