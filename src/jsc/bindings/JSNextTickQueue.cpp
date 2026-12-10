#include "root.h"

#include "JavaScriptCore/JSCJSValueInlines.h"
#include "JavaScriptCore/JSPromise.h"
#include "JavaScriptCore/LazyPropertyInlines.h"
#include <JavaScriptCore/Weak.h>
#include <JavaScriptCore/GetterSetter.h>
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/VMGroup.h>
#include <wtf/RecursiveLockAdapter.h>

#include "JSNextTickQueue.h"
#include <JavaScriptCore/JSGlobalObject.h>
#include <JavaScriptCore/Structure.h>
#include <JavaScriptCore/JSInternalFieldObjectImplInlines.h>
#include "ExtendedDOMClientIsoSubspaces.h"
#include "ExtendedDOMIsoSubspaces.h"
#include "BunClientData.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/TopExceptionScope.h>

namespace Bun {

using namespace JSC;

const JSC::ClassInfo JSNextTickQueue::s_info = { "NextTickQueue"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSNextTickQueue) };

template<typename, JSC::SubspaceAccess mode>
JSC::GCClient::IsoSubspace* JSNextTickQueue::subspaceFor(JSC::VM& vm)
{
    return WebCore::subspaceForImpl<JSNextTickQueue, WebCore::UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForJSNextTickQueue, m_subspaceForJSNextTickQueue));
}

JSNextTickQueue* JSNextTickQueue::create(VM& vm, Structure* structure)
{
    JSNextTickQueue* mod = new (NotNull, allocateCell<JSNextTickQueue>(vm)) JSNextTickQueue(vm, structure);
    mod->finishCreation(vm);
    return mod;
}
Structure* JSNextTickQueue::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(ObjectType, StructureFlags), info());
}

JSNextTickQueue::JSNextTickQueue(VM& vm, Structure* structure)
    : Base(vm, structure)
{
}

void JSNextTickQueue::finishCreation(VM& vm)
{
    Base::finishCreation(vm);
}

template<typename Visitor>
void JSNextTickQueue::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSNextTickQueue>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
}

DEFINE_VISIT_CHILDREN(JSNextTickQueue);

JSNextTickQueue* JSNextTickQueue::create(JSC::JSGlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto* obj = create(vm, createStructure(vm, globalObject, jsNull()));
    return obj;
}

JSNextTickQueue* JSNextTickQueue::ofSpawnedThread(JSC::ThreadRealmState& state)
{
    JSValue queue = state.asyncContextData->getInternalField(1);
    return queue.isCell() ? uncheckedDowncast<JSNextTickQueue>(queue.asCell()) : nullptr;
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionTickQueueOfSpawnedThread, (JSGlobalObject * globalObject, CallFrame*))
{
    auto* state = globalObject->threadRealmState();
    if (!state)
        return encodedJSUndefined();
    auto* queue = JSNextTickQueue::ofSpawnedThread(*state);
    if (!queue) [[unlikely]] {
        auto& vm = JSC::getVM(globalObject);
        queue = JSNextTickQueue::create(globalObject);
        queue->internalField(1).set(vm, queue, jsUndefined());
        queue->discard(vm);
        state->asyncContextData->putInternalField(vm, 1, queue);
    }
    return JSValue::encode(queue);
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionAsyncContextOfMainThread, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(globalObject->m_asyncContextData.get());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionCallExclusively, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    static constinit RecursiveLock lock;
    if (!lock.tryLock()) {
        JSC::BlockingScope blocking;
        lock.lock();
    }
    Locker locker { AdoptLock, lock };
    return JSValue::encode(JSC::call(globalObject, callFrame->argument(0), jsUndefined(), ArgList(), "Expected a function"_s));
}

void JSNextTickQueue::discard(JSC::VM& vm)
{
    internalField(0).set(vm, this, jsNumber(0));
    internalField(2).set(vm, this, jsUndefined());
}

void JSNextTickQueue::drain(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (isEmpty()) {
        RETURN_IF_EXCEPTION(scope, );
        vm.drainMicrotasks();
        RETURN_IF_EXCEPTION(scope, );
    }

    if (isEmpty())
        return;

    // processTicksAndRejections does not catch: a tick that throws ends that call with the
    // exception as it was thrown and the tick's async context still current. It is reported here,
    // inside that context; then the async context is put back to what each tick is entered from
    // (the one current now), and the call is made again for the ticks queued after it.
    auto* asyncContextData = globalObject->asyncContextData();
    JSValue asyncContextBetweenTicks = asyncContextData->getInternalField(0);
    for (;;) {
        RETURN_IF_EXCEPTION(scope, );
        auto* drainFn = internalField(2).get().getObject();
        if (!drainFn)
            return; // discarded at teardown
        MarkedArgumentBuffer drainArgs;
        JSC::call(globalObject, drainFn, drainArgs, "Failed to drain next tick queue"_s);
        auto* exception = scope.exception();
        if (!exception) {
            if (!JSC::threadsEnabled() || !vm.isThreadVM()) [[likely]]
                return;
            // The function of internal/process/thread_ticks leaves the microtasks to its caller.
            vm.drainMicrotasks();
            RETURN_IF_EXCEPTION(scope, );
            if (isEmpty())
                return;
            continue;
        }
        // A termination stays pending for the caller.
        if (!scope.tryClearException())
            return;
        Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(globalObject, exception);
        asyncContextData->putInternalField(vm, 0, asyncContextBetweenTicks);
    }
}

}
