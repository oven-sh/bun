#include "root.h"
#include "InternalThreads.h"

#include "JSNextTickQueue.h"
#include "SharedNative.h"
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/StrongInlines.h>
#include <JavaScriptCore/VMGroup.h>
#include <JavaScriptCore/VMTrapsInlines.h>
#include <wtf/RecursiveLockAdapter.h>

namespace Bun {

using namespace JSC;

JSC_DEFINE_HOST_FUNCTION(jsFunctionIsOnSpawnedThread, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(jsBoolean(globalObject->vm().isThreadVM()));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionIsOfAnotherThread, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    JSValue value = callFrame->argument(0);
    return JSValue::encode(jsBoolean(threadsEnabled() && value.isObject() && !Bindgen::isCurrentThread(globalObject->vm(), Bindgen::ownerOf(value.asCell()))));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionTakeOwnership, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    if (JSObject* object = callFrame->argument(0).getObject())
        Bindgen::takeOwnership(globalObject, object);
    return encodedJSUndefined();
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionMarkAsOfThisThread, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    if (JSObject* object = callFrame->argument(0).getObject())
        markAsOfThisThread(globalObject, object);
    return encodedJSUndefined();
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionCallOnThreadOf, (JSGlobalObject * globalObject, CallFrame* callFrame))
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

JSC_DEFINE_HOST_FUNCTION(jsFunctionThrowConcurrentAccessError, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    String message = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (!threadsEnabled())
        return throwVMError(globalObject, scope, createError(globalObject, "ConcurrentAccessError does not exist without threads"_s));
    JSC::throwConcurrentAccessError(globalObject, scope, message);
    return {};
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionTickQueueOfSpawnedThread, (JSGlobalObject * globalObject, CallFrame*))
{
    auto* state = globalObject->threadRealmState();
    return state ? JSValue::encode(JSNextTickQueue::ensureOfSpawnedThread(globalObject, *state)) : encodedJSUndefined();
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionAsyncContextOfMainThread, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(globalObject->m_asyncContextData.get());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionAsyncContextOfThisThread, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(globalObject->asyncContextData());
}

// The objects of one heap have one lock, so threads that share no objects share no cache line.
static RecursiveLock& builtinModuleLockOf(JSValue value)
{
    struct alignas(128) PaddedLock {
        RecursiveLock lock;
    };
    static constinit PaddedLock ofNoObject;
    static constinit std::array<PaddedLock, 64> ofHeaps;
    if (!value.isObject())
        return ofNoObject.lock;
    VMGroupMember& owner = *value.asCell()->owningVM().groupMember();
    return ofHeaps[(PtrHash<VMGroup*>::hash(&owner.group()) + owner.index()) % ofHeaps.size()].lock;
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionLockForBuiltinModule, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    if (!threadsEnabled())
        return encodedJSUndefined();
    // A termination would skip the `finally` that unlocks.
    globalObject->vm().traps().deferTermination(VMTraps::DeferAction::DeferForAWhile);
    RecursiveLock& lock = builtinModuleLockOf(callFrame->argument(0));
    if (!lock.tryLock()) [[unlikely]] {
        BlockingScope blocking;
        lock.lock();
    }
    return encodedJSUndefined();
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionUnlockForBuiltinModule, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    if (!threadsEnabled())
        return encodedJSUndefined();
    builtinModuleLockOf(callFrame->argument(0)).unlock();
    globalObject->vm().traps().undoDeferTermination(VMTraps::DeferAction::DeferForAWhile);
    return encodedJSUndefined();
}

}
