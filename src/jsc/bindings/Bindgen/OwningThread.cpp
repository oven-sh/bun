#include "root.h"
#include "OwningThread.h"

#include "BindingsOfThread.h"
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
#include <JavaScriptCore/VMGroup.h>

namespace Bun::Bindgen {

bool belongsToAnotherThreadSlow(const JSC::JSCell* cell)
{
    return &cell->owningVM() != &cell->vm();
}

// A timeline ends with its Thread. What listens to a signal is told even after that.
static JSC::JSWeakMap* standInsOfThisThread(JSC::VM& vm, JSC::JSGlobalObject* realm, bool outliveThread)
{
    if (JSC::JSThread* thread = vm.groupMember()->thread; thread && !outliveThread)
        return thread->locals(vm);
    Bun__JSThreads__willUseEventLoop();
    auto& standIns = BindingsOfThread::ofEventLoop(vm).standInsOfClasses;
    if (!standIns)
        standIns.set(vm, JSC::JSWeakMap::create(vm, realm->weakMapStructure()));
    return uncheckedDowncast<JSC::JSWeakMap>(standIns.get());
}

// Each thread has its own connection behind Bun.redis. A pointer, so that a program without it links none of its code.
using CreateStandIn = JSC::JSCell* (*)(JSC::JSGlobalObject*);
static std::atomic<CreateStandIn> createDefaultRedisClient;
static std::atomic<const JSC::ClassInfo*> classOfRedisClient;

static bool isDefaultRedisClient(JSC::JSCell* cell)
{
    const JSC::ClassInfo* info = classOfRedisClient;
    return info && cell->classInfo() == info && JSC::asObject(cell)->getDirect(cell->vm(), WebCore::builtinNames(cell->vm()).internalPrivateName());
}

extern "C" void Bun__Bindgen__didCreateDefaultRedisClient(JSC::JSObject* client, CreateStandIn create)
{
    JSC::VM& vm = client->vm();
    createDefaultRedisClient = create;
    classOfRedisClient = client->classInfo();
    client->putDirect(vm, WebCore::builtinNames(vm).internalPrivateName(), JSC::jsBoolean(true));
}

static JSC::JSCell* standInForInstance(JSC::JSCell* cell)
{
    JSC::VM& vm = cell->vm();
    auto* signal = dynamicDowncast<Generated::JSAbortSignal>(cell);
    bool isPerformance = cell->inherits<Generated::JSPerformance>();
    bool isRedisClient = isDefaultRedisClient(cell);
    if (!signal && !isPerformance && !isRedisClient)
        return nullptr;

    // To its callers this is a cast.
    JSC::DeferGCForAWhile deferGC(vm);
    JSC::JSGlobalObject* realm = JSC::asObject(cell)->realm();
    JSC::JSWeakMap* standIns = standInsOfThisThread(vm, realm, signal);
    JSC::JSValue standIn = standIns->get(cell);
    if (standIn.isUndefined()) {
        if (isRedisClient)
            standIn = createDefaultRedisClient.load()(realm);
        else
            standIn = signal ? signal->createStandIn(realm) : Generated::JSPerformance::createForRealm(realm);
        if (!standIn)
            return nullptr;
        standIns->set(vm, cell, standIn);
    }
    return standIn.asCell();
}

// The thread that happens to create `performance` needs a stand-in too, or the next Thread on its VM would inherit its timeline.
static bool isPerformanceOfRealm(JSC::JSCell* cell)
{
    auto* realm = cell->vm().isThreadVM() && cell->isObject() ? JSC::asObject(cell)->realmMayBeNull() : nullptr;
    return realm && defaultGlobalObject(realm)->m_performanceObject.getConcurrently() == cell;
}

JSC::JSCell* forThisThreadSlow(JSC::JSCell* cell)
{
    if (!belongsToAnotherThreadSlow(cell) && !isPerformanceOfRealm(cell) && !(isDefaultRedisClient(cell) && cell->vm().isThreadVM())) [[likely]]
        return cell;
    return JSC::callRemovable<JSC::RemovableFeature::Threads, JSC::RemovedFeatureStub::Abort, standInForInstance>(cell);
}

JSC::EncodedJSValue throwBelongsToAnotherThread(JSC::JSGlobalObject* globalObject, const JSC::JSCell* cell)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    JSC::throwConcurrentAccessError(globalObject, scope, makeString("This "_s, cell->classInfo()->className, " belongs to another thread"_s));
    return {};
}

JSC::EncodedJSValue forwardToOwningThread(JSC::JSGlobalObject* globalObject, JSC::JSCell* cell, JSC::NativeFunction method)
{
    JSC::VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* answer = JSC::JSPromise::create(vm, globalObject->promiseStructure());
    answer->markAsHandled();
    // The frame that compiled code makes for a method has no callee.
    auto* callee = JSC::JSFunction::create(vm, globalObject, 0, emptyString(), method, JSC::ImplementationVisibility::Private);
    callOnThreadOf(cell, globalObject, callee, cell, JSC::ArgList(), answer);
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
    JSC::ThreadLocks::resume(token);
}

}
