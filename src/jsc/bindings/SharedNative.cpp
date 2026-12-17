#include "SharedNative.h"

#include "BindingsOfThread.h"
#include "EventLoopTask.h"
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/JSBoundFunction.h>
#include <JavaScriptCore/JSFunctionInlines.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSWeakMapInlines.h>
#include <JavaScriptCore/StrongInlines.h>
#include <JavaScriptCore/ThreadAPI.h>
#include <JavaScriptCore/ThreadScheduler.h>
#include <JavaScriptCore/TopExceptionScope.h>
#include <JavaScriptCore/VMGroup.h>
#include <JavaScriptCore/VMInlines.h>
#include <JavaScriptCore/WeakMapImplInlines.h>

extern "C" void Bun__JSThreads__postToOwner(const BunVmHandleRef* adopted, uint64_t owner, WebCore::EventLoopTask*);

namespace Bun {

NEVER_INLINE bool hasSpawnedThreadsSlow()
{
    JSC::VM* vm = JSC::VMGroup::currentVM();
    return !vm || (vm->group() && vm->group()->hasThreads());
}

// Top scopes, because the callers test the result and not the exception.
NEVER_INLINE bool throwIfOfAnotherThreadSlow(JSC::JSGlobalObject* globalObject, JSC::JSValue value)
{
    if (!value || !value.isCell() || value.isString() || value.isSymbol() || value.isHeapBigInt() || !belongsToAnotherThread(value.asCell()))
        return false;
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(globalObject->vm());
    Bindgen::throwBelongsToAnotherThread(globalObject, value.asCell());
    return scope.exception();
}

NEVER_INLINE bool throwIfSpawnedThreadSlow(JSC::JSGlobalObject* globalObject, ASCIILiteral what)
{
    JSC::VM& vm = globalObject->vm();
    if (!vm.isThreadVM())
        return false;
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    {
        auto throwScope = DECLARE_THROW_SCOPE(vm);
        JSC::throwConcurrentAccessError(globalObject, throwScope, makeString(what, " can only be used on the main thread"_s));
    }
    return scope.exception();
}

void markAsOfThisThread(JSC::JSGlobalObject* globalObject, JSC::JSCell* cell)
{
    Bun__JSThreads__willUseEventLoop();
    Bindgen::takeOwnership(globalObject, cell);
}

void postToThreadOf(JSC::JSCell* cell, WTF::Function<void()>&& task)
{
    postToOwner(Bindgen::ownerOf(cell), WTF::move(task));
}

void postToOwner(Bindgen::Owner owner, WTF::Function<void()>&& task)
{
    Bun__JSThreads__postToOwner(RefPtr { WebCore::clientData(owner.vm)->vmHandle }.leakRef(), owner.id, new WebCore::EventLoopTask(WTF::move(task)));
}

extern "C" WebCore::EventLoopTask* Bun__JSThreads__createEmptyTask()
{
    return new WebCore::EventLoopTask([](WebCore::ScriptExecutionContext&) {});
}

extern "C" void Bun__JSThreads__wakeOwnerWhenReadable(JSC::VM* vm, uint64_t owner, int descriptor)
{
    JSC::ThreadScheduler::callWhenReadable(descriptor, [handle = RefPtr { WebCore::clientData(*vm)->vmHandle }, owner]() mutable {
        Bun__JSThreads__postToOwner(handle.leakRef(), owner, Bun__JSThreads__createEmptyTask());
    });
}

void callOnThreadOf(JSC::JSCell* cell, JSC::JSGlobalObject* globalObject, JSC::JSObject* callee, JSC::JSValue thisValue, const JSC::ArgList& arguments, JSC::JSPromise* result)
{
    JSC::VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* call = JSC::JSBoundFunction::create(vm, globalObject, callee, thisValue, arguments, 0, JSC::jsEmptyString(vm), JSC::makeSource(emptyString(), JSC::SourceOrigin(), JSC::SourceTaintedOrigin::Untainted));
    RETURN_IF_EXCEPTION(scope, void());
    // As a reaction it keeps the async context.
    auto* arrival = JSC::JSPromise::create(vm, globalObject->promiseStructure());
    arrival->performPromiseThenWithContext(vm, globalObject, call, JSC::jsUndefined(), result, JSC::jsUndefined());
    RETURN_IF_EXCEPTION(scope, void());
    arrival->leaveReactionsToSettler();
    postToThreadOf(cell, [arrival = JSC::Strong<JSC::JSPromise>(vm, arrival)] {
        arrival.get()->fulfill(arrival->vm(), JSC::jsUndefined());
    });
}

JSC::EncodedJSValue repeatCallOnThreadOf(JSC::JSCell* cell, JSC::JSGlobalObject* globalObject, JSC::CallFrame* callFrame)
{
    JSC::VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* result = JSC::JSPromise::create(vm, globalObject->promiseStructure());
    callOnThreadOf(cell, globalObject, callFrame->jsCallee(), callFrame->thisValue(), JSC::ArgList(callFrame), result);
    RETURN_IF_EXCEPTION(scope, {});
    return JSC::JSValue::encode(result);
}

// `this` is the function to call.
static JSC_DECLARE_HOST_FUNCTION(jsCallOnThreadOfThis);
JSC_DEFINE_HOST_FUNCTION(jsCallOnThreadOfThis, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    JSC::JSObject* function = JSC::asObject(callFrame->thisValue());
    if (belongsToAnotherThread(function))
        return repeatCallOnThreadOf(function, globalObject, callFrame);
    return JSC::JSValue::encode(JSC::call(globalObject, function, JSC::getCallData(function), JSC::jsUndefined(), JSC::ArgList(callFrame)));
}

extern "C" JSC::EncodedJSValue Bun__JSThreads__keepToThisThread(JSC::JSGlobalObject* globalObject, JSC::EncodedJSValue encodedFunction)
{
    if (!JSC::threadsEnabled())
        return encodedFunction;
    JSC::VM& vm = globalObject->vm();
    auto* function = downcast<JSC::JSFunction>(JSC::JSValue::decode(encodedFunction).asCell());
    markAsOfThisThread(globalObject, function);
    auto* forward = JSC::JSFunction::create(vm, globalObject, 0, emptyString(), jsCallOnThreadOfThis, JSC::ImplementationVisibility::Private);
    return JSC::JSValue::encode(JSC::JSBoundFunction::create(vm, globalObject, forward, function, JSC::ArgList(), function->originalLength(vm), JSC::jsString(vm, function->name(vm)), JSC::makeSource(emptyString(), JSC::SourceOrigin(), JSC::SourceTaintedOrigin::Untainted)));
}

JSC::JSCell* standInOnThisThreadSlow(JSC::JSGlobalObject* globalObject, JSC::JSCell* cell)
{
    JSC::VM& vm = globalObject->vm();
    if (!isInHeapOfAnotherVM(cell) || !JSC::canBeHeldWeakly(cell))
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
