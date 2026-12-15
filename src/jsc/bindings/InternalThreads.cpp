#include "root.h"
#include "InternalThreads.h"

#include "BunClientData.h"
#include "BunJSThreads.h"
#include "GeneratedBlob.h"
#include "GeneratedEventTarget.h"
#include "JSNextTickQueue.h"
#include "RemovableFeatures.h"
#include "SharedNative.h"
#include "streams/JSReadableStream.h"
#include <JavaScriptCore/AOTCompiledCallee.h>
#include <JavaScriptCore/AOTFunctionDescription.h>
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/JSBoundFunction.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSThread.h>
#include <JavaScriptCore/JSWeakMapInlines.h>
#include <JavaScriptCore/StrongInlines.h>
#include <JavaScriptCore/ThreadSynchronization.h>
#include <JavaScriptCore/VMGroup.h>

namespace Bun {

using namespace JSC;

JSC_DEFINE_HOST_FUNCTION(jsIsOnSpawnedThread, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(jsBoolean(globalObject->vm().isThreadVM()));
}

extern "C" bool Bun__JSThreads__isEnding(void* bunVM);

JSC_DEFINE_HOST_FUNCTION(jsIsThreadEnding, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(jsBoolean(Bun__JSThreads__isEnding(WebCore::clientData(globalObject->vm())->bunVM)));
}

extern "C" bool Bun__Node__ProcessNoWarnings;
extern "C" bool Bun__NODE_NO_WARNINGS();

// Not process.emitWarning(), because compiled code counts on a timer to run no built-in module on a Thread.
extern "C" NEVER_INLINE void Bun__JSThreads__warnOfDroppedTimeout(EncodedJSValue callback, uint32_t milliseconds)
{
    static constinit std::atomic<bool> hasWarned { false };
    if (hasWarned.load() || Bun__Node__ProcessNoWarnings || Bun__NODE_NO_WARNINGS())
        return;
    JSValue value = JSValue::decode(callback);
    while (auto* bound = dynamicDowncast<JSBoundFunction>(value))
        value = bound->targetFunction();
    if (!value.isCallable())
        return;
    String file;
    if (auto* function = dynamicDowncast<JSFunction>(value); function && !function->isHostFunction()) {
        if (function->isBuiltinFunction())
            return;
        file = function->jsExecutable()->sourceURL();
    }
#if ENABLE(AOT)
    if (auto compiled = AOT::CompiledCallee::isCompiledCallee(value.asCell()) ? AOT::functionOf(value.asCell()) : std::nullopt) {
        if (!AOT::FunctionDescription(*compiled).isOfProgram())
            return;
        file = AOT::declaringFilePath(value.asCell());
    }
#endif
    if (!hasWarned.exchange(true))
        dataLogLn("warn: A Thread has ended, so its unref'd timeout of ", milliseconds, " ms will never fire", file.isEmpty() ? emptyString() : makeString("\n    at "_s, file));
}

extern "C" NEVER_INLINE void Bun__JSThreads__excuseError(JSGlobalObject* globalObject, EncodedJSValue encodedError)
{
    VM& vm = globalObject->vm();
    JSObject* error = JSValue::decode(encodedError).getObject();
    if (!error || !vm.isThreadVM() || &error->owningVM() != &vm)
        return;
    auto& slot = threadState(vm)->excusedErrors;
    JSWeakMap* errors = slot;
    if (!errors) {
        vm.heap.protect(errors = JSWeakMap::create(vm, globalObject->weakMapStructure()));
        slot = errors;
    }
    CellLocker locker { errors };
    errors->set(vm, error, jsNumber(Bindgen::becomeOwnerThatMayMove(vm)));
}

extern "C" NEVER_INLINE bool Bun__JSThreads__isExcusedError(EncodedJSValue errorOrException, uint64_t failedThreadID)
{
    JSValue value = JSValue::decode(errorOrException);
    if (!value)
        return false;
    auto* exception = dynamicDowncast<JSC::Exception>(value);
    JSObject* error = (exception ? exception->value() : value).getObject();
    if (!error || !error->owningVM().isThreadVM())
        return false;
    JSWeakMap* errors = threadState(error->owningVM())->excusedErrors;
    JSValue ending = errors ? errors->get(error) : jsUndefined();
    if (!ending.isNumber())
        return false;
    uint64_t id = static_cast<uint64_t>(ending.asNumber());
    return failedThreadID ? id == failedThreadID : Bindgen::isCurrentThread(error->vm(), { error->owningVM(), id });
}

JSC_DEFINE_HOST_FUNCTION(jsExcuseError, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    if (threadsEnabled())
        Bun__JSThreads__excuseError(globalObject, JSValue::encode(callFrame->argument(0)));
    return encodedJSUndefined();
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

extern "C" JSThread* Bun__JSThreads__threadOfOwner(void* bunVM, uint64_t id);

JSC_DEFINE_HOST_FUNCTION(jsIsOfEndedThread, (JSGlobalObject*, CallFrame* callFrame))
{
    JSObject* object = callFrame->argument(0).getObject();
    if (!threadsEnabled() || !object)
        return JSValue::encode(jsBoolean(false));
    auto owner = Bindgen::ownerOf(object);
    JSThread* thread = Bun__JSThreads__threadOfOwner(WebCore::clientData(owner.vm)->bunVM, owner.id);
    return JSValue::encode(jsBoolean(owner.id && (!thread || thread->id() != owner.id)));
}

JSC_DEFINE_HOST_FUNCTION(jsFollowSignal, (JSGlobalObject*, CallFrame* callFrame))
{
    auto* signal = dynamicDowncast<Bindgen::Generated::JSAbortSignal>(callFrame->argument(0));
    if (threadsEnabled() && signal)
        Bindgen::forThisThreadSlow(signal);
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
