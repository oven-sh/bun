#include "root.h"
#include "OwningThread.h"

#include "BunClientData.h"
#include "GeneratedEventTarget.h"
#include "GeneratedPerformance.h"
#include "SharedNative.h"
#include <JavaScriptCore/DeferGCInlines.h>
#include <JavaScriptCore/DeferredWorkTimer.h>
#include <JavaScriptCore/JSNativeStdFunction.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSThread.h>
#include <JavaScriptCore/JSWeakMapInlines.h>

namespace Bun::Bindgen {

bool belongsToAnotherThreadSlow(const JSC::JSCell* cell)
{
    return &cell->owningVM() != &cell->vm();
}

// Next to the values of ThreadLocals: a stand-in lasts as long as both its original and the Thread.
static JSC::JSWeakMap* standInsOfThisThread(JSC::JSGlobalObject* realm)
{
    return JSC::JSThread::current(realm)->locals(realm);
}

JSC::JSCell* forThisThreadSlow(JSC::JSCell* cell)
{
    JSC::VM& vm = cell->vm();
    if (&cell->owningVM() == &vm) [[likely]]
        return cell;

    auto* signal = dynamicDowncast<Generated::JSAbortSignal>(cell);
    if (!signal && !cell->inherits<Generated::JSPerformance>())
        return nullptr;

    // To its callers this is a cast.
    JSC::DeferGCForAWhile deferGC(vm);
    JSC::JSGlobalObject* realm = JSC::asObject(cell)->realm();
    JSC::JSWeakMap* standIns = standInsOfThisThread(realm);
    JSC::JSValue standIn = standIns->get(cell);
    if (standIn.isUndefined()) {
        standIn = signal ? signal->createStandIn(realm) : Generated::JSPerformance::createForRealm(realm);
        standIns->set(vm, cell, standIn);
    }
    return standIn.asCell();
}

JSC::EncodedJSValue throwBelongsToAnotherThread(JSC::JSGlobalObject* globalObject, const JSC::JSCell* cell)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    JSC::throwConcurrentAccessError(globalObject, scope, makeString("This "_s, cell->classInfo()->className, " belongs to another thread"_s));
    return {};
}

JSC::EncodedJSValue forwardToOwningThread(JSC::JSGlobalObject* globalObject, JSC::JSCell* cell, JSC::CallFrame* callFrame)
{
    JSC::VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* answer = JSC::JSPromise::create(vm, globalObject->promiseStructure());
    answer->markAsHandled();
    repeatCallOnThreadOf(cell, globalObject, callFrame, answer);
    RETURN_IF_EXCEPTION(scope, {});

    auto* result = JSC::JSPromise::create(vm, globalObject->promiseStructure());
    auto ticket = vm.deferredWorkTimer->addPendingWork(JSC::DeferredWorkTimer::WorkType::ImminentlyScheduled, vm, result, { answer });
    auto* didAnswer = JSC::JSNativeStdFunction::create(vm, globalObject, 0, String(), [&vm, ticket, answer, result](JSC::JSGlobalObject*, JSC::CallFrame*) {
        vm.deferredWorkTimer->scheduleWorkSoonIfActive(ticket, [&vm, answer, result](auto&) {
            if (answer->status() == JSC::JSPromise::Status::Fulfilled)
                result->fulfill(vm, answer->result());
            else
                result->reject(vm, answer->result());
        });
        return JSC::encodedJSUndefined();
    });
    answer->performPromiseThenWithContext(vm, globalObject, didAnswer, didAnswer, JSC::jsUndefined(), JSC::jsUndefined());
    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(result));
}

extern "C" void Bun__Bindgen__throwBelongsToAnotherThread(JSC::JSGlobalObject* globalObject, JSC::EncodedJSValue cell)
{
    throwBelongsToAnotherThread(globalObject, JSC::JSValue::decode(cell).asCell());
}

extern "C" JSC::JSCell* Bun__Bindgen__forThisThread(JSC::JSCell* cell)
{
    return forThisThreadSlow(cell);
}

extern "C" const BunVmHandleRef* Bun__Bindgen__retainOwningThread(JSC::JSCell* cell)
{
    return RefPtr { WebCore::clientData(cell->owningVM())->vmHandle }.leakRef();
}

extern "C" unsigned Bun__Bindgen__suspendLocks()
{
    return JSC::ThreadLocks::suspend();
}

extern "C" void Bun__Bindgen__resumeLocks(unsigned token)
{
    if (token)
        JSC::ThreadLocks::resume(token);
}

}
