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
#include <JavaScriptCore/AOTObject.h>
#include <JavaScriptCore/AOTRedefinition.h>
#include <JavaScriptCore/GetterSetter.h>
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/JSMapInlines.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSThread.h>
#include <JavaScriptCore/JSWeakMapInlines.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/StrongInlines.h>
#include <JavaScriptCore/ThreadRestriction.h>
#include <JavaScriptCore/ThreadSynchronization.h>
#include <JavaScriptCore/VMGroup.h>

namespace Bun {

using namespace JSC;

NEVER_INLINE JSValue defineIfStillLazy(JSObject* holder, PropertyName name, JSValue value, unsigned attributes, IsInStaticTable isInStaticTable)
{
    auto& vm = holder->vm();
    CellLocker locker { holder };
    JSValue current = holder->getDirect(vm, name);
    if (current ? !current.isCustomGetterSetter() : isInStaticTable == IsInStaticTable::No)
        return current && !current.isGetterSetter() ? current : value;
    holder->putDirect(vm, name, value, attributes);
    return value;
}

NEVER_INLINE void throwIfRestrictedToAnotherThread(JSGlobalObject* globalObject, JSObject* object)
{
    // Each internal method of such an object checks the thread.
    if (object && isRestrictedToThread(object))
        object->isExtensible(globalObject);
}

NEVER_INLINE bool setUnlessRestricted(JSGlobalObject* globalObject, EncodedJSValue thisValue, EncodedJSValue value, PropertyName name, bool (*set)(JSGlobalObject*, EncodedJSValue, EncodedJSValue, PropertyName))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSObject* object = JSValue::decode(thisValue).getObject();
    CellLocker locker { object };
    throwIfRestrictedToAnotherThread(globalObject, object);
    RETURN_IF_EXCEPTION(scope, false);
    RELEASE_AND_RETURN(scope, set(globalObject, thisValue, value, name));
}

static NEVER_INLINE unsigned hashOfProperty(JSValue current)
{
    auto hash = [](JSValue value) { return WTF::intHash(static_cast<uint64_t>(JSValue::encode(value))); };
    auto* accessor = current ? dynamicDowncast<GetterSetter>(current) : nullptr;
    return accessor ? WTF::pairIntHash(hash(accessor->getter()), hash(accessor->setter())) : hash(current);
}

JSC_DEFINE_HOST_FUNCTION(jsHashOfProperty, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto name = callFrame->argument(1).toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSObject* object = asObject(callFrame->argument(0));
    CellLocker locker { object };
    return JSValue::encode(jsNumber(hashOfProperty(object->getDirect(vm, name))));
}

static NEVER_INLINE void replaceAccessor(JSGlobalObject* globalObject, JSObject* object, PropertyName name, const PropertyDescriptor& descriptor, unsigned hash)
{
    auto& vm = globalObject->vm();
    CellLocker locker { object };
    JSValue current = object->getDirect(vm, name);
    // A value can have come between the lookup of the getter and its hash.
    if ((current && !current.isGetterSetter()) || hashOfProperty(current) != hash)
        return;
#if ENABLE(AOT)
    // A stop lets go of the lock, so the test has to be inside it.
    if (AOT::replacingAccessorStopsOtherThreads(vm, object, name))
        return vm.group()->runWithOtherThreadsStopped(vm, [&] { replaceAccessor(globalObject, object, name, descriptor, hash); });
#endif
    object->methodTable()->defineOwnProperty(object, globalObject, name, descriptor, false);
}

JSC_DEFINE_HOST_FUNCTION(jsDefineIfStillLazy, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto name = callFrame->argument(1).toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    PropertyDescriptor descriptor;
    toPropertyDescriptor(globalObject, callFrame->argument(2), descriptor);
    RETURN_IF_EXCEPTION(scope, {});
    scope.release();
    replaceAccessor(globalObject, asObject(callFrame->argument(0)), name, descriptor, callFrame->argument(3).asNumber());
    return encodedJSUndefined();
}

// Not Atomics.compareExchange(), which needs an own data property and makes the thread drop its own lastIndex of each RegExp.
JSC_DEFINE_HOST_FUNCTION(jsStoreIfEmpty, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue base = callFrame->argument(0);
    JSValue key = callFrame->argument(1);
    if (!key.isSymbol()) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "The key must be a symbol"_s);
    PropertyName name(&asSymbol(key)->uid());
    JSValue empty = callFrame->argument(2);
    JSValue value = callFrame->argument(3);
    JSObject* object = base.getObject();
    CellLocker locker { object };

    // Machine code overwrites a field without the lock.
#if ENABLE(AOT)
    if (auto* compiled = AOT::compiledObjectOrNull(base)) {
        while (auto* field = compiled->writableFieldInSlot(name)) {
            JSValue current = compiled->read(*field);
            if (current != empty)
                return JSValue::encode(current);
            bool isStored = compiled->tryReplaceAtomically(vm, *field, current, value);
            RETURN_IF_EXCEPTION(scope, {});
            if (isStored)
                return JSValue::encode(value);
        }
    }
#endif
    unsigned attributes = 0;
    JSValue current = object ? object->getDirect(vm, name, attributes) : JSValue();
    if (current && !(attributes & PropertyAttribute::ReadOnlyOrAccessorOrCustomAccessorOrValue)) {
        if (current != empty)
            return JSValue::encode(current);
        Structure* structure = object->structure();
        if (structure->classInfoForCells() == JSFinalObject::info() && !structure->mayBePrototype() && !structure->mayHaveImmutableProperties()) {
            PropertyOffset offset = structure->getForLockedObject(vm, name, attributes);
            structure->didReplaceProperty(offset);
            EncodedJSValue found = WTF::atomicCompareExchangeStrong(std::bit_cast<EncodedJSValue*>(object->locationForOffset(offset)->slot()), JSValue::encode(current), JSValue::encode(value));
            vm.writeBarrier(object, value);
            return found == JSValue::encode(current) ? JSValue::encode(value) : found;
        }
    }

    // A setter or a trap runs without the lock.
    PutPropertySlot slot(base, true);
    base.put(globalObject, name, value, slot);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(value);
}

// (key, owner, namespace, requireMap, module). Returns the entry, or `module` if another thread has deleted the key.
JSC_DEFINE_HOST_FUNCTION(jsAddToRequireCacheIfAbsent, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    ModuleLocker moduleLocker;
    JSValue moduleNamespace = JSValue::decode(functionEsmNamespaceForCjs(globalObject, callFrame));
    RETURN_IF_EXCEPTION(scope, {});
    auto* requireMap = dynamicDowncast<JSMap>(callFrame->argument(3));
    JSValue module = callFrame->argument(4);
    if (!threadsEnabled() || !requireMap || moduleNamespace != callFrame->argument(2))
        return JSValue::encode(module);
    RELEASE_AND_RETURN(scope, JSValue::encode(requireMap->getOrInsert<false>(globalObject, callFrame->argument(0), [=] { return module; })));
}

JSC_DEFINE_HOST_FUNCTION(jsIsOnSpawnedThread, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(jsBoolean(globalObject->vm().isThreadVM()));
}

extern "C" void Bun__JSThreads__setCallAfterEnd(void* bunVM, EncodedJSValue callback);

JSC_DEFINE_HOST_FUNCTION(jsSetCallAfterEndOfThread, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    if (threadsEnabled() && globalObject->vm().isThreadVM())
        Bun__JSThreads__setCallAfterEnd(WebCore::clientData(globalObject->vm())->bunVM, JSValue::encode(callFrame->argument(0)));
    return encodedJSUndefined();
}

JSC_DEFINE_HOST_FUNCTION(jsIsThreadEnding, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(jsBoolean(Bun__JSThreads__isEnding(WebCore::clientData(globalObject->vm())->bunVM)));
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

static bool isAnotherThread(VM& vm, JSValue owningThread)
{
    // Zero is the main thread, and no two others have the same number.
    uint64_t id = static_cast<uint64_t>(owningThread.asNumber());
    return !!id != vm.isThreadVM() || !Bindgen::isCurrentThread(vm, { vm, id });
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
    return JSValue::encode(jsBoolean(isAnotherThread(vm, owningThread)));
}

extern "C" NEVER_INLINE bool Bun__JSThreads__isNodeStreamOfAnotherThread(JSGlobalObject* globalObject, EncodedJSValue value)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* object = JSValue::decode(value).getObject();
    if (!object)
        return false;
    JSValue owningThread = object->get(globalObject, WebCore::builtinNames(vm).owningThreadPrivateName());
    RETURN_IF_EXCEPTION(scope, false);
    return owningThread.isNumber() && isAnotherThread(vm, owningThread);
}

JSC_DEFINE_HOST_FUNCTION(jsBecomeOwner, (JSGlobalObject * globalObject, CallFrame*))
{
    VM& vm = globalObject->vm();
    return JSValue::encode(jsNumber(vm.isThreadVM() ? Bindgen::becomeOwner(vm) : 0));
}

JSC_DEFINE_HOST_FUNCTION(jsBecomeOwnerThatMayMove, (JSGlobalObject * globalObject, CallFrame*))
{
    VM& vm = globalObject->vm();
    return JSValue::encode(jsNumber(vm.isThreadVM() ? Bindgen::becomeOwnerThatMayMove(vm) : 0));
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

JSC_DEFINE_HOST_FUNCTION(jsFollowSignal, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto* signal = dynamicDowncast<Bindgen::Generated::JSAbortSignal>(callFrame->argument(0));
    if (!threadsEnabled() || !signal || !Bindgen::useOnThisThread(signal))
        return encodedJSUndefined();
    auto* inner = dynamicDowncast<Bindgen::Generated::JSAbortSignal>(callFrame->argument(1));
    if (inner && !Bindgen::belongsToAnotherThread(inner))
        inner->setOuter(globalObject, signal);
    return encodedJSUndefined();
}

JSC_DEFINE_HOST_FUNCTION(jsIsAbortDue, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto* signal = dynamicDowncast<Bindgen::Generated::JSAbortSignal>(callFrame->argument(0));
    return JSValue::encode(jsBoolean(threadsEnabled() && signal && signal->isAbortDue(globalObject, callFrame->argument(1).isTrue())));
}

JSC_DEFINE_HOST_FUNCTION(jsCallOnThreadOf, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto* arrival = JSPromise::create(vm, globalObject->promiseStructure());
    arrival->performPromiseThenWithContext(vm, globalObject, callFrame->argument(1), jsUndefined(), JSPromise::create(vm, globalObject->promiseStructure()), jsUndefined());
    if (threadsEnabled()) {
        arrival->leaveReactionsToSettler();
        if (JSPromise* awaited = JSPromise::ofResolveFunction(callFrame->argument(1)))
            awaited->leaveReactionsToSettler();
    }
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
    ASCIILiteral advice = ""_s;
    if (JSValue owningThread = callFrame->argument(2); owningThread.isNumber())
        advice = Bindgen::adviceAboutOwner(static_cast<uint64_t>(owningThread.asNumber()));
    else if (JSObject* object = callFrame->argument(1).getObject())
        advice = Bindgen::adviceAboutOwner(Bindgen::ownerOf(object).id);
    JSC::throwConcurrentAccessError(globalObject, scope, makeString(message, advice));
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
