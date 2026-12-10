#include "root.h"
#include "OwningThread.h"

#include "BunClientData.h"
#include "GeneratedEventTarget.h"
#include "GeneratedPerformance.h"
#include <JavaScriptCore/DeferGCInlines.h>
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

// Each thread has its own connection behind Bun.redis. A pointer, so that a program without it links none of its code.
using CreateStandIn = JSC::JSCell* (*)(JSC::JSGlobalObject*);
static std::atomic<CreateStandIn> createDefaultRedisClient;

extern "C" void Bun__Bindgen__didCreateDefaultRedisClient(JSC::JSObject* client, CreateStandIn create)
{
    JSC::VM& vm = client->vm();
    createDefaultRedisClient = create;
    client->putDirect(vm, WebCore::builtinNames(vm).internalPrivateName(), JSC::jsBoolean(true));
}

JSC::JSCell* forThisThreadSlow(JSC::JSCell* cell)
{
    JSC::VM& vm = cell->vm();
    if (&cell->owningVM() == &vm) [[likely]]
        return cell;

    auto* signal = dynamicDowncast<Generated::JSAbortSignal>(cell);
    bool isPerformance = cell->inherits<Generated::JSPerformance>();
    bool isDefaultRedisClient = !signal && !isPerformance && createDefaultRedisClient && cell->type() == static_cast<JSC::JSType>(WebCore::JSDOMWrapperType)
        && JSC::asObject(cell)->getDirect(vm, WebCore::builtinNames(vm).internalPrivateName());
    if (!signal && !isPerformance && !isDefaultRedisClient)
        return nullptr;

    // To its callers this is a cast.
    JSC::DeferGCForAWhile deferGC(vm);
    JSC::JSGlobalObject* realm = JSC::asObject(cell)->realm();
    JSC::JSWeakMap* standIns = standInsOfThisThread(realm);
    JSC::JSValue standIn = standIns->get(cell);
    if (standIn.isUndefined()) {
        if (isDefaultRedisClient)
            standIn = createDefaultRedisClient.load()(realm);
        else
            standIn = signal ? signal->createStandIn(realm) : Generated::JSPerformance::createForRealm(realm);
        if (!standIn)
            return nullptr;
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
