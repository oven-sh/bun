#include "SharedNative.h"

#include "BindingsOfThread.h"
#include "EventLoopTask.h"
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/JSBoundFunction.h>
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

bool throwIfOfOtherThreadSlow(JSC::JSGlobalObject* globalObject, JSC::JSValue value, ASCIILiteral what)
{
    return value && value.isCell() && !value.isString() && !value.isSymbol() && !value.isHeapBigInt() && isOfOtherThread(globalObject->vm(), value.asCell()) && throwConcurrentAccess(globalObject, what, "by the thread that created it"_s);
}

bool throwIfSpawnedThreadSlow(JSC::JSGlobalObject* globalObject, ASCIILiteral what)
{
    return globalObject->vm().isThreadVM() && throwConcurrentAccess(globalObject, what, "on the main thread"_s);
}

void postToThreadOf(JSC::JSCell* cell, WTF::Function<void()>&& task)
{
    Bun__VmHandle__postTask(WebCore::clientData(cell->owningVM())->vmHandle.get(), new WebCore::EventLoopTask(WTF::move(task)));
}

JSC::EncodedJSValue repeatCallOnThreadOf(JSC::JSCell* cell, JSC::JSGlobalObject* globalObject, JSC::CallFrame* callFrame, JSC::JSPromise* result)
{
    JSC::VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* call = JSC::JSBoundFunction::create(vm, globalObject, callFrame->jsCallee(), callFrame->thisValue(), JSC::ArgList(callFrame), 0, JSC::jsEmptyString(vm), JSC::makeSource(emptyString(), JSC::SourceOrigin(), JSC::SourceTaintedOrigin::Untainted));
    RETURN_IF_EXCEPTION(scope, {});
    // As a reaction it keeps the async context.
    auto* arrival = JSC::JSPromise::create(vm, globalObject->promiseStructure());
    if (!result)
        result = JSC::JSPromise::create(vm, globalObject->promiseStructure());
    arrival->performPromiseThenWithContext(vm, globalObject, call, JSC::jsUndefined(), result, JSC::jsUndefined());
    RETURN_IF_EXCEPTION(scope, {});
    postToThreadOf(cell, [arrival = JSC::Strong<JSC::JSPromise>(vm, arrival)] {
        arrival.get()->fulfill(arrival->vm(), JSC::jsUndefined());
    });
    return JSC::JSValue::encode(result);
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

} // namespace Bun
