#include "SharedNative.h"

#include "BunClientData.h"
#include "BunSecureContextCache.h"
#include "EventLoopTask.h"
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSWeakMapInlines.h>
#include <JavaScriptCore/StrongInlines.h>
#include <JavaScriptCore/ThreadAPI.h>
#include <JavaScriptCore/TopExceptionScope.h>
#include <JavaScriptCore/VMGroup.h>
#include <JavaScriptCore/VMInlines.h>
#include <JavaScriptCore/WeakMapImplInlines.h>

extern "C" void Bun__VmHandle__postTask(const BunVmHandleRef*, WebCore::EventLoopTask*);

namespace Bun {

static bool throwConcurrentAccess(JSC::JSGlobalObject* globalObject, ASCIILiteral what, ASCIILiteral where)
{
    // A top scope, because the callers test the result and not the exception.
    auto outerScope = DECLARE_TOP_EXCEPTION_SCOPE(globalObject->vm());
    {
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        JSC::throwConcurrentAccessError(globalObject, scope, makeString(what, " can only be used "_s, where));
    }
    return outerScope.exception();
}

bool hasSpawnedThreadsSlow()
{
    JSC::VM* vm = JSC::VMGroup::currentVM();
    return !vm || (vm->group() && vm->group()->hasThreads());
}

bool throwIfOfOtherThreadSlow(JSC::JSGlobalObject* globalObject, const JSC::JSCell* cell, ASCIILiteral what)
{
    return cell && isOfOtherThread(globalObject->vm(), cell) && throwConcurrentAccess(globalObject, what, "by the thread that created it"_s);
}

bool throwIfSpawnedThreadSlow(JSC::JSGlobalObject* globalObject, ASCIILiteral what)
{
    return globalObject->vm().isThreadVM() && throwConcurrentAccess(globalObject, what, "on the main thread"_s);
}

void postToThreadOf(JSC::JSCell* cell, WTF::Function<void()>&& task)
{
    Bun__VmHandle__postTask(WebCore::clientData(cell->owningVM())->vmHandle.get(), new WebCore::EventLoopTask(WTF::move(task)));
}

JSC::JSValue callOnThreadOf(JSC::JSCell* cell, JSC::JSGlobalObject* globalObject, JSC::JSObject* function, JSC::JSValue first, JSC::JSValue second)
{
    JSC::VM& vm = globalObject->vm();
    auto* arrival = JSC::JSPromise::create(vm, globalObject->promiseStructure());
    auto* result = JSC::JSPromise::create(vm, globalObject->promiseStructure());
    arrival->performPromiseThenWithContext(vm, globalObject, function, JSC::jsUndefined(), result, second);
    // The handles are the other thread's, because they live as long as its task.
    JSC::VM& owner = cell->owningVM();
    postToThreadOf(cell, [arrival = JSC::Strong<JSC::JSPromise>(owner, arrival), first = JSC::Strong<JSC::Unknown>(owner, first)] {
        arrival->fulfill(arrival->vm(), first.get());
    });
    return result;
}

JSC::JSCell* standInOnThisThreadSlow(JSC::JSGlobalObject* globalObject, JSC::JSCell* cell)
{
    JSC::VM& vm = globalObject->vm();
    if (!isOfOtherThread(vm, cell) || !JSC::canBeHeldWeakly(cell))
        return cell;
    auto& standIns = BindingsOfThread::of(vm).standIns;
    if (!standIns)
        standIns.set(vm, JSC::JSWeakMap::create(vm, globalObject->weakMapStructure()));
    auto* map = uncheckedDowncast<JSC::JSWeakMap>(standIns.get());
    JSC::JSValue standIn = map->get(cell);
    if (standIn.isUndefined()) {
        standIn = JSC::InternalFieldTuple::create(vm, globalObject->internalFieldTupleStructure(), cell, JSC::jsUndefined());
        map->set(vm, cell, standIn);
    }
    return standIn.asCell();
}

JSC::JSCell* cellOfStandInSlow(JSC::JSCell* cell)
{
    auto* standIn = dynamicDowncast<JSC::InternalFieldTuple>(cell);
    return standIn ? standIn->getInternalField(0).asCell() : cell;
}

BindingsOfThread::BindingsOfThread() = default;
BindingsOfThread::~BindingsOfThread() = default;

BindingsOfThread& BindingsOfThread::of(JSC::VM& vm)
{
    // Side data is behind a lock of the process.
    static thread_local uint64_t identifierOfCachedVM;
    static thread_local BindingsOfThread* cached;
    if (identifierOfCachedVM != vm.identifier().toUInt64()) {
        static char key;
        cached = &vm.ensureSideData<BindingsOfThread>(&key, [] { return makeUnique<BindingsOfThread>(); });
        identifierOfCachedVM = vm.identifier().toUInt64();
    }
    return *cached;
}

void keepLentStringSlow(const WTF::String& string)
{
    JSC::VM* vm = JSC::VMGroup::currentVM();
    if (!vm || !vm->isInService())
        return;
    auto& strings = BindingsOfThread::of(*vm).lentStrings;
    if (strings.size() == 63)
        strings.removeFirst();
    strings.append(string);
}

} // namespace Bun
