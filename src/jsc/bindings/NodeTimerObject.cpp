
#include "root.h"

#include "JavaScriptCore/InternalFieldTuple.h"
#include "JavaScriptCore/ArgList.h"
#include "JavaScriptCore/JSCast.h"
#include "JavaScriptCore/JSObject.h"
#include "JavaScriptCore/Heap.h"
#include "ZigGlobalObject.h"
#include "BunClientData.h"

#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include "JavaScriptCore/JSCJSValue.h"
#include "AsyncContextFrame.h"
#include "BunStaticTierLikeness.h"

extern "C" bool Bun__StaticTier__runTimer(JSC::EncodedJSValue callback, JSC::EncodedJSValue, JSC::EncodedJSValue);

namespace Bun {
using namespace JSC;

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
        auto callData = JSC::getCallData(callbackValue);
        if (callData.type == CallData::Type::None) {
            auto notAFunction = JSValue::encode(createNotAFunctionError(globalObject, callbackValue));
            if (thrown)
                *thrown = notAFunction;
            else
                Bun__reportUnhandledError(globalObject, notAFunction);
            return true;
        }

        MarkedArgumentBuffer args;
        if (auto* butterfly = dynamicDowncast<JSCellButterfly>(argumentsValue)) {
            //  If it's a JSCellButterfly, there is more than 1 argument.
            unsigned length = butterfly->length();
            args.ensureCapacity(length);
            for (unsigned i = 0; i < length; ++i) {
                args.appendWithCrashOnOverflow(butterfly->get(i));
            }
        } else if (!argumentsValue.isUndefined()) {
            // Otherwise, it's a single argument.
            args.append(argumentsValue);
        }

        if (args.isEmpty() || !Bun__StaticTier__isRunning() || !Bun__StaticTier__runTimer(JSValue::encode(callbackValue), JSValue::encode(args.at(0)), JSValue::encode(ArgList(args).at(1)))) [[likely]]
            JSC::profiledCall(globalObject, ProfilingReason::API, callbackValue, callData, timerObject, args);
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
