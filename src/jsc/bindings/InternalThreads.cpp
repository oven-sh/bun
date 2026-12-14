#include "root.h"
#include "InternalThreads.h"

#include "BunClientData.h"
#include "GeneratedBlob.h"
#include "JSNextTickQueue.h"
#include "RemovableFeatures.h"
#include "SharedNative.h"
#include "streams/JSReadableStream.h"
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSThread.h>
#include <JavaScriptCore/ProxyObject.h>
#include <JavaScriptCore/StrongInlines.h>
#include <JavaScriptCore/ThreadSynchronization.h>
#include <JavaScriptCore/VMGroup.h>

namespace Bun {

using namespace JSC;

JSC_DEFINE_HOST_FUNCTION(jsIsOnSpawnedThread, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(jsBoolean(globalObject->vm().isThreadVM()));
}

JSC_DEFINE_HOST_FUNCTION(jsIsOfAnotherThread, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    JSValue value = callFrame->argument(0);
    if (!threadsEnabled() || !value.isObject())
        return JSValue::encode(jsBoolean(false));
    VM& vm = globalObject->vm();
    JSValue owningThread = callFrame->argument(1);
    if (!owningThread.isNumber())
        return JSValue::encode(jsBoolean(!Bindgen::isCurrentThread(vm, Bindgen::ownerOf(value.asCell()))));
    // Zero is the main thread, and no two others have the same number.
    uint64_t id = static_cast<uint64_t>(owningThread.asNumber());
    return JSValue::encode(jsBoolean(!!id != vm.isThreadVM() || !Bindgen::isCurrentThread(vm, { vm, id })));
}

JSC_DEFINE_HOST_FUNCTION(jsBecomeOwner, (JSGlobalObject * globalObject, CallFrame*))
{
    VM& vm = globalObject->vm();
    return JSValue::encode(jsNumber(vm.isThreadVM() ? Bindgen::becomeOwner(vm) : 0));
}

JSC_DEFINE_HOST_FUNCTION(jsTakeOwnership, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    if (JSObject* object = callFrame->argument(0).getObject())
        Bindgen::takeOwnership(globalObject, object);
    return encodedJSUndefined();
}

JSC_DEFINE_HOST_FUNCTION(jsMarkAsOfThisThread, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    if (JSObject* object = callFrame->argument(0).getObject())
        markAsOfThisThread(globalObject, object);
    return encodedJSUndefined();
}

JSC_DEFINE_HOST_FUNCTION(jsCallOnThreadOf, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto* arrival = JSPromise::create(vm, globalObject->promiseStructure());
    arrival->performPromiseThenWithContext(vm, globalObject, callFrame->argument(1), jsUndefined(), JSPromise::create(vm, globalObject->promiseStructure()), jsUndefined());
    JSObject* object = callFrame->argument(0).getObject();
    postToThreadOf(object ? object : arrival, [arrival = Strong<JSPromise>(vm, arrival)] {
        arrival.get()->fulfill(arrival->vm(), jsUndefined());
    });
    return encodedJSUndefined();
}

JSC_DEFINE_HOST_FUNCTION(jsThrowConcurrentAccessError, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    String message = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (!threadsEnabled())
        return throwVMError(globalObject, scope, createError(globalObject, "ConcurrentAccessError does not exist without threads"_s));
    JSC::throwConcurrentAccessError(globalObject, scope, message);
    return {};
}

// Undefined for a Blob that keeps no stream yet. Null if it cannot tell.
JSC_DEFINE_HOST_FUNCTION(jsSourceOfOpenedStream, (JSGlobalObject*, CallFrame* callFrame))
{
    auto* blob = dynamicDowncast<Bindgen::Generated::JSBlob>(callFrame->argument(0));
    if (!blob)
        return JSValue::encode(jsNull());
    CellLocker locker { blob };
    if (!blob->m_stream)
        return encodedJSUndefined();
    auto* stream = dynamicDowncast<WebCore::JSReadableStream>(blob->m_stream.get());
    return JSValue::encode(stream && stream->m_nativePtr ? stream->m_nativePtr.get() : jsNull());
}

JSC_DEFINE_HOST_FUNCTION(jsUnrefStreamWhenOpened, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    if (auto* blob = dynamicDowncast<Bindgen::Generated::JSBlob>(callFrame->argument(0)))
        blob->putDirect(vm, WebCore::builtinNames(vm).opensUnrefedPrivateName(), jsBoolean(true));
    return encodedJSUndefined();
}

extern "C" bool Bun__opensStreamUnrefed(JSGlobalObject* globalObject, EncodedJSValue blob)
{
    VM& vm = globalObject->vm();
    return !!asObject(JSValue::decode(blob))->getDirect(vm, WebCore::builtinNames(vm).opensUnrefedPrivateName());
}

JSC_DEFINE_HOST_FUNCTION(jsCreateTickQueue, (JSGlobalObject * globalObject, CallFrame*))
{
    auto* queue = JSNextTickQueue::create(globalObject);
    queue->discard(globalObject->vm());
    return JSValue::encode(queue);
}

JSC_DEFINE_HOST_FUNCTION(jsAsyncContextOfMainThread, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(globalObject->m_asyncContextData.get());
}

JSC_DEFINE_HOST_FUNCTION(jsAsyncContextOfThisThread, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(globalObject->asyncContextData());
}

JSC_DEFINE_HOST_FUNCTION(jsThreadBehindStandIn, (JSGlobalObject*, CallFrame* callFrame))
{
    auto* thread = dynamicDowncast<JSThread>(callFrame->argument(0));
    return JSValue::encode(thread ? thread->threadBehind() : callFrame->argument(0));
}

JSC_DEFINE_HOST_FUNCTION(jsLockForBuiltinModule, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    if (threadsEnabled())
        LibraryLock::lock(globalObject->vm(), callFrame->argument(0));
    return encodedJSUndefined();
}

JSC_DEFINE_HOST_FUNCTION(jsUnlockForBuiltinModule, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    if (threadsEnabled())
        LibraryLock::unlock(globalObject->vm(), callFrame->argument(0));
    return encodedJSUndefined();
}

// Nothing if a read or a store of the property could run code of the program.
static std::optional<JSValue> dataPropertyOf(JSObject* object, PropertyName name)
{
    VM& vm = object->vm();
    for (;;) {
        const TypeInfo& type = object->structure()->typeInfo();
        bool isKnown = object->type() == JSFunctionType || object->type() == CompiledObjectType;
        if (!isKnown && (type.overridesGetOwnPropertySlot() || type.overridesPut() || type.overridesGetPrototype()))
            return std::nullopt;
        unsigned attributes = 0;
        if (JSValue value = object->getDirect(vm, name, attributes)) {
            if (attributes & (PropertyAttribute::Accessor | PropertyAttribute::CustomAccessorOrValue))
                return std::nullopt;
            return value;
        }
        JSValue prototype = object->getPrototypeDirect();
        if (!prototype.isObject())
            return jsUndefined();
        object = asObject(prototype);
    }
}

// Whether what internal/shared_events does to the listeners of `type`, a primitive, runs no code of the program.
JSC_DEFINE_HOST_FUNCTION(jsKeepsListenersInPlainProperties, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Identifier type = callFrame->argument(1).toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto keepsToData = [&] {
        JSObject* emitter = callFrame->argument(0).getObject();
        const auto& names = WebCore::builtinNames(vm);
        if (!emitter)
            return true;
        if (!dataPropertyOf(emitter, names._eventsCountPublicName()))
            return false;
        auto events = dataPropertyOf(emitter, names._eventsPublicName());
        if (!events)
            return false;
        JSObject* listeners = events->getObject();
        if (!listeners)
            return true;
        if (!dataPropertyOf(listeners, names.newListenerPublicName()) || !dataPropertyOf(listeners, names.removeListenerPublicName()))
            return false;
        std::optional<JSValue> existing;
        if (auto index = parseIndex(type)) {
            if (listeners->anyObjectInChainMayInterceptIndexedAccesses())
                return false;
            existing = listeners->getDirectIndex(globalObject, *index);
        } else
            existing = dataPropertyOf(listeners, type);
        if (!existing)
            return false;
        if (!*existing || existing->isUndefined() || existing->isCallable())
            return true;
        auto* list = dynamicDowncast<JSArray>(*existing);
        return list && !list->structure()->mayInterceptIndexedAccesses();
    };
    return JSValue::encode(jsBoolean(keepsToData()));
}

JSC_DEFINE_HOST_FUNCTION(jsTargetOfProxy, (JSGlobalObject*, CallFrame* callFrame))
{
    JSValue object = callFrame->argument(0);
    for (auto* proxy = dynamicDowncast<ProxyObject>(object); proxy && !proxy->isRevoked(); proxy = dynamicDowncast<ProxyObject>(object))
        object = proxy->target();
    return JSValue::encode(object);
}

JSC_DEFINE_HOST_FUNCTION(jsCreateLock, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(JSThreadLock::create(globalObject->vm(), globalObject->threadClassStructure(ThreadClass::Lock)));
}

JSC_DEFINE_HOST_FUNCTION(jsHoldLock, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    JSValue function = callFrame->argument(1);
    return JSValue::encode(uncheckedDowncast<JSThreadLock>(callFrame->argument(0))->hold(globalObject, function, getCallData(function)));
}

extern "C" bool Bun__JSThreads__isAnyExiting(void* bunVM);

JSC_DEFINE_HOST_FUNCTION(jsIsAnyThreadExiting, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(jsBoolean(Bun__JSThreads__isAnyExiting(WebCore::clientData(globalObject->vm())->bunVM)));
}

// Only a Worker gets here, and an executable that can start one keeps MessageChannel.
extern "C" void Bun__WorkerThreads__shareOutput(JSGlobalObject*, bool isStderr, EncodedJSValue port);
extern "C" EncodedJSValue Bun__WorkerThreads__sendOutput(JSGlobalObject*, bool isStderr, EncodedJSValue chunks);

JSC_DEFINE_HOST_FUNCTION(jsShareOutputOfWorker, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    callRemovable<Feature::MessageChannel, RemovedFeatureStub::Abort, Bun__WorkerThreads__shareOutput>(globalObject, callFrame->argument(0).isTrue(), JSValue::encode(callFrame->argument(1)));
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsSendOutputOfWorker, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return callRemovable<Feature::MessageChannel, RemovedFeatureStub::Abort, Bun__WorkerThreads__sendOutput>(globalObject, callFrame->argument(0).isTrue(), JSValue::encode(callFrame->argument(1)));
}

}
