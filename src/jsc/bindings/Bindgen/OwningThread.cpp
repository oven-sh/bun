#include "root.h"
#include "OwningThread.h"

#include "BindingsOfThread.h"
#include "BunClientData.h"
#include "BunJSThreads.h"
#include "GeneratedEventTarget.h"
#include "GeneratedPerformance.h"
#include "SharedNative.h"
#include <JavaScriptCore/AOTCompiledFrame.h>
#include <JavaScriptCore/AOTFunctionDescription.h>
#include <JavaScriptCore/CodeBlock.h>
#include <JavaScriptCore/DeferGCInlines.h>
#include <JavaScriptCore/DeferredWorkTimer.h>
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/IsoSubspaceInlines.h>
#include <JavaScriptCore/JSNativeStdFunction.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSThread.h>
#include <JavaScriptCore/JSWeakMapInlines.h>
#include <JavaScriptCore/MicrotaskQueueInlines.h>
#include <JavaScriptCore/StackVisitor.h>
#include <JavaScriptCore/ThreadScheduler.h>
#include <JavaScriptCore/ThreadSynchronization.h>
#include <JavaScriptCore/VMGroup.h>

namespace Bun::Bindgen {

extern "C" uint64_t Bun__JSThreads__ownerOfSeat();
extern "C" JSC::JSThread* Bun__JSThreads__threadOfOwner(void* bunVM, uint64_t id);

uint64_t becomeOwnerThatMayMove(JSC::VM& vm)
{
    return Bun__JSThreads__ownerOfSeat() ?: JSC::JSThread::currentID(vm);
}

uint64_t becomeOwner(JSC::VM& vm)
{
    JSC::ThreadScheduler::keepCurrentThreadOnVM(vm);
    return becomeOwnerThatMayMove(vm);
}

uint64_t becomeOwnerThatTakesTasks(JSC::VM& vm)
{
    Bun__JSThreads__willUseEventLoop();
    return becomeOwner(vm);
}

static Owner decodeOwner(JSC::VM& vmOfCell, JSC::JSValue value)
{
    if (auto* box = dynamicDowncast<JSC::InternalFieldTuple>(value))
        return decodeOwner(box->owningVM(), box->getInternalField(0));
    return { vmOfCell, value.isNumber() ? static_cast<uint64_t>(value.asNumber()) : 0 };
}

Owner ownerOf(const JSC::JSCell* cell)
{
    JSC::VM& vm = cell->owningVM();
    if (!vm.isThreadVM())
        return { vm, 0 };
    if (auto* stamp = JSC::IsoSubspace::stampOf(cell))
        return { vm, stamp->load(std::memory_order_relaxed) };
    JSC::JSWeakMap* owners = threadState(vm)->ownersOfCells;
    return decodeOwner(vm, owners ? owners->get(const_cast<JSC::JSCell*>(cell)) : JSC::jsUndefined());
}

Owner takeOwnership(JSC::JSGlobalObject* globalObject, JSC::JSCell* cell)
{
    if (Owner owner = ownerOf(cell); owner.id || !owner.vm.isThreadVM() || JSC::IsoSubspace::stampOf(cell))
        return owner;
    JSC::VM& vm = globalObject->vm();
    JSC::VM& vmOfCell = cell->owningVM();
    JSC::JSValue owner = JSC::jsNumber(vm.isThreadVM() ? becomeOwner(vm) : 0);
    if (&vm != &vmOfCell)
        owner = JSC::InternalFieldTuple::create(vm, globalObject->internalFieldTupleStructure(), owner, JSC::jsUndefined());

    auto& slot = threadState(vmOfCell)->ownersOfCells;
    JSC::JSWeakMap* owners = slot;
    if (!owners) [[unlikely]] {
        auto* created = JSC::JSWeakMap::create(vm, globalObject->weakMapStructure());
        if (slot.compare_exchange_strong(owners, created))
            vm.heap.protect(owners = created);
    }
    JSC::CellLocker locker { owners };
    if (JSC::JSValue earlier = owners->get(cell); !earlier.isUndefined())
        return decodeOwner(vmOfCell, earlier);
    owners->set(vm, cell, owner);
    return decodeOwner(vmOfCell, owner);
}

bool isCurrentThread(JSC::VM& vm, Owner owner)
{
    // A VM also sweeps, and is torn down, with no Thread.
    uint64_t current = JSC::JSThread::currentID(vm);
    return &owner.vm == &vm && (owner.id == current || !owner.id || !current || owner.id == Bun__JSThreads__ownerOfSeat());
}

static JSC_THREADS_CALL bool ownerIsCurrentThread(const JSC::JSCell* cell)
{
    return isCurrentThread(cell->vm(), ownerOf(cell));
}

static ALWAYS_INLINE bool belongsToThisThread(const JSC::JSCell* cell)
{
    JSC::VM& vm = cell->owningVM();
    auto hasStampOfThisThread = [&] {
        auto* stamp = JSC::IsoSubspace::stampOf(cell);
        return stamp && stamp->load(std::memory_order_relaxed) == JSC::JSThread::currentID(vm);
    };
    if (&vm == JSC::VMGroup::currentVM() && (!vm.isThreadVM() || hasStampOfThisThread())) [[likely]] {
        ASSERT(ownerIsCurrentThread(cell));
        return true;
    }
    return ownerIsCurrentThread(cell);
}

// A request of node:http comes here 14 times. An ordinary call in here would make it save every register.
bool belongsToAnotherThreadSlow(const JSC::JSCell* cell)
{
    return !belongsToThisThread(cell);
}

bool isInHeapOfAnotherVMSlow(const JSC::JSCell* cell)
{
    return &cell->owningVM() != &cell->vm();
}

// What listens to a signal is told even after its Thread has ended. So the signal keeps a list of the stand-ins of this VM alive,
// and one that nothing follows any more goes to the next Thread.
static JSC::JSValue standInForSignal(JSC::VM& vm, JSC::JSGlobalObject* realm, Generated::JSAbortSignal* signal)
{
    uint64_t owner = becomeOwnerThatTakesTasks(vm);
    auto& all = BindingsOfThread::of(vm).standInsOfSignals;
    if (!all)
        all.set(vm, JSC::JSWeakMap::create(vm, realm->weakMapStructure()));
    auto* lists = uncheckedDowncast<JSC::JSWeakMap>(all.get());
    JSC::JSValue standIn = signal->findStandIn(realm);
    if (standIn.isCell()) {
        if (auto* stamp = JSC::IsoSubspace::stampOf(standIn.asCell()))
            stamp->store(owner, std::memory_order_relaxed);
        return standIn;
    }
    standIn = signal->createStandIn(realm);
    lists->set(vm, signal, JSC::InternalFieldTuple::create(vm, realm->internalFieldTupleStructure(), standIn, lists->get(signal)));
    return standIn;
}

static JSC::JSWeakMap* standInsOfThisThread(JSC::VM& vm, JSC::JSGlobalObject* realm)
{
    if (JSC::JSThread* thread = vm.groupMember()->thread)
        return thread->locals(vm);
    auto& standIns = BindingsOfThread::of(vm).standInsOfClasses;
    if (!standIns)
        standIns.set(vm, JSC::JSWeakMap::create(vm, realm->weakMapStructure()));
    return uncheckedDowncast<JSC::JSWeakMap>(standIns.get());
}

extern "C" JSC::EncodedJSValue Bun__Bindgen__standInIfAny(JSC::JSObject* object)
{
    JSC::VM& vm = object->vm();
    JSC::JSThread* thread = vm.groupMember()->thread;
    auto* standIns = thread ? thread->localsIfAny() : static_cast<JSC::JSWeakMap*>(BindingsOfThread::of(vm).standInsOfClasses.get());
    return JSC::JSValue::encode(standIns ? standIns->get(object) : JSC::jsUndefined());
}

extern "C" bool Bun__Bindgen__isCalledByBuiltinModule(JSC::JSGlobalObject* globalObject)
{
    JSC::VM& vm = globalObject->vm();
    bool result = false;
    JSC::StackVisitor::visit(vm.topCallFrame, vm, [&](JSC::StackVisitor& visitor) {
        if (visitor->isCompiledFrame()) {
            if (!JSC::AOT::FunctionDescription(visitor->compiledFrame().function).isInRuntimeModule())
                return IterationStatus::Done;
        } else if (!visitor->codeBlock())
            return IterationStatus::Continue;
        else if (!visitor->codeBlock()->unlinkedCodeBlock()->isBuiltinFunction())
            return IterationStatus::Done;
        // A function of the language, such as Reflect.get(), has none, and acts for its caller.
        result = !visitor->sourceURL().isEmpty();
        return result ? IterationStatus::Done : IterationStatus::Continue;
    });
    return result;
}

uint16_t abortWindow(JSC::JSGlobalObject* globalObject)
{
    return Generated::JSAbortSignal::abortWindow(globalObject);
}

uint16_t abortWindowIfInsideRead(JSC::JSGlobalObject* globalObject)
{
    return Generated::JSAbortSignal::isAbortingInsideRead(globalObject) ? abortWindow(globalObject) : 0;
}

// Whether a listener can do here what it could in a task. The holder of a LibraryLock defers termination.
extern "C" bool Bun__Bindgen__mayDeliverAbort(JSC::JSGlobalObject* globalObject)
{
    constexpr uintptr_t stackForListeners = 128 * KB;
    JSC::VM& vm = globalObject->vm();
    return !vm.disallowVMEntryCount
        && !vm.traps().isDeferringTermination()
        && !JSC::JSThreadLock::isAnyHeldByCurrentThread(vm)
        && std::bit_cast<uintptr_t>(currentStackPointer()) > std::bit_cast<uintptr_t>(vm.softStackLimit()) + stackForListeners;
}

extern "C" void Bun__Bindgen__queueDeliveryOfSeenAborts(JSC::JSGlobalObject* globalObject)
{
    JSC::VM& vm = globalObject->vm();
    auto* function = JSC::JSNativeStdFunction::create(vm, globalObject, 0, String(), [](JSC::JSGlobalObject* globalObject, JSC::CallFrame*) {
        Generated::JSAbortSignal::deliverSeenAborts(globalObject);
        return JSC::encodedJSUndefined();
    });
    vm.queueMicrotask(JSC::QueuedTask { nullptr, JSC::InternalMicrotask::BunPerformMicrotaskJob, 0, globalObject, function, JSC::jsUndefined(), JSC::jsUndefined(), JSC::jsUndefined() });
}

void didEndAsyncHold(JSC::VM&)
{
    if (auto* globalObject = defaultGlobalObject(); Generated::JSAbortSignal::hasSeenAborts(globalObject))
        Bun__Bindgen__queueDeliveryOfSeenAborts(globalObject);
}

JSC::JSValue getWithoutDeliveringAbort(JSC::JSGlobalObject* globalObject, JSC::PropertySlot& slot, JSC::PropertyName name)
{
    std::optional<JSC::DisallowVMEntry> noScript;
    if (slot.isCustom() && slot.domAttribute() && slot.domAttribute()->classInfo == Generated::JSAbortSignal::info() && slot.thisValue().inherits<Generated::JSAbortSignal>())
        noScript.emplace(globalObject->vm());
    return slot.getValue(globalObject, name);
}

void takeOverRejection(JSC::JSObject* promise)
{
    JSC::VM& vm = promise->vm();
    // The sharing analysis counts on the root to report the promises that it has made.
    if (promise->owningVM().isThreadVM() || !vm.isThreadVM())
        standInsOfThisThread(vm, promise->realm())->set(vm, promise, JSC::jsBoolean(true));
}

NEVER_INLINE bool hasTakenOverRejection(JSC::JSObject* promise)
{
    return promise->owningVM().isThreadVM() && standInsOfThisThread(promise->vm(), promise->realm())->get(promise).isTrue();
}

extern "C" bool Bun__JSThreads__hasTakenOverRejection(JSC::EncodedJSValue promise)
{
    return hasTakenOverRejection(JSC::asObject(JSC::JSValue::decode(promise)));
}

// On the root. The promise is the result of a Thread, or has got an error that one has made, as by asyncJoin().then().
extern "C" bool Bun__JSThreads__isRejectedForThread(JSC::EncodedJSValue value)
{
    auto* promise = uncheckedDowncast<JSC::JSPromise>(JSC::JSValue::decode(value));
    JSC::JSObject* reason = promise->result().getObject();
    return (reason && reason->owningVM().isThreadVM()) || standInsOfThisThread(promise->vm(), promise->realm())->get(promise).isTrue();
}

// Each thread has its own connection behind Bun.redis. A pointer, so that a program without it links none of its code.
using CreateStandIn = JSC::JSCell* (*)(JSC::JSGlobalObject*);
static std::atomic<CreateStandIn> createDefaultRedisClient;
static std::atomic<const JSC::ClassInfo*> classOfRedisClient;

static JSC_THREADS_CALL bool isMarkedAsDefault(JSC::JSObject* client)
{
    return !!client->getDirect(client->vm(), WebCore::builtinNames(client->vm()).internalPrivateName());
}

static ALWAYS_INLINE bool isDefaultRedisClient(JSC::JSCell* cell)
{
    const JSC::ClassInfo* info = classOfRedisClient;
    return info && cell->classInfo() == info && isMarkedAsDefault(JSC::asObject(cell));
}

extern "C" void Bun__Bindgen__didCreateDefaultRedisClient(JSC::JSObject* client, CreateStandIn create)
{
    JSC::VM& vm = client->vm();
    createDefaultRedisClient = create;
    classOfRedisClient = client->classInfo();
    client->putDirect(vm, WebCore::builtinNames(vm).internalPrivateName(), JSC::jsBoolean(true));
}

// A class that is added here has to be added to mayHaveStandIn.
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
    JSC::JSWeakMap* standIns = standInsOfThisThread(vm, realm);
    JSC::JSValue standIn = standIns->get(cell);
    if (standIn.isUndefined()) {
        // Performance has ownerMayMove for the sake of the realm's instance.
        becomeOwner(vm);
        if (isRedisClient)
            standIn = createDefaultRedisClient.load()(realm);
        else
            standIn = signal ? standInForSignal(vm, realm, signal) : Generated::JSPerformance::createForRealm(realm);
        if (!standIn)
            return nullptr;
        standIns->set(vm, cell, standIn);
    }
    return standIn.asCell();
}

// The thread that happens to create `performance` needs a stand-in too, or the next Thread on its VM would inherit its timeline.
static ALWAYS_INLINE bool isPerformanceOfRealm(JSC::JSCell* cell)
{
    auto* realm = cell->isObject() ? dynamicDowncast<Zig::GlobalObject>(JSC::asObject(cell)->realmMayBeNull()) : nullptr;
    return realm && realm->m_performanceObject.getConcurrently() == cell;
}

static JSC_THREADS_CALL JSC::JSCell* standInIfAny(JSC::JSCell* cell)
{
    return JSC::callRemovable<JSC::RemovableFeature::Threads, JSC::RemovedFeatureStub::Abort, standInForInstance>(cell);
}

JSC::JSCell* forThisThreadSlow(JSC::JSCell* cell)
{
    if (belongsToThisThread(cell) && !(cell->owningVM().isThreadVM() && (isPerformanceOfRealm(cell) || isDefaultRedisClient(cell)))) [[likely]]
        return cell;
    return standInIfAny(cell);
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
    auto* result = JSC::JSPromise::create(vm, globalObject->promiseStructure());
    auto ticket = vm.deferredWorkTimer->addPendingWork(JSC::DeferredWorkTimer::WorkType::ImminentlyScheduled, vm, result, { answer });
    // Once given up, the call can still be made. Its answer then counts for nothing, and the body may have been used.
    auto settle = [&vm, ticket, answer, result, name = cell->classInfo()->className](bool isGivenUp) {
        vm.deferredWorkTimer->scheduleWorkSoonIfActive(ticket, [&vm, answer, result, name, isGivenUp](auto&) {
            if (isGivenUp)
                return result->reject(vm, JSC::createError(result->realm(), makeString("Deadlock: the thread that has this "_s, name, " is waiting for this thread to end. Use asyncJoin() instead of join()"_s).impl()));
            if (answer->status() == JSC::JSPromise::Status::Fulfilled)
                return result->fulfill(vm, answer->result());
            result->reject(vm, answer->result());
        });
    };
    Owner owner = ownerOf(cell);
    Ref awaited = JSC::AwaitedAnswer::add(vm, owner.vm, [owner] { return Bun__JSThreads__threadOfOwner(WebCore::clientData(owner.vm)->bunVM, owner.id); }, [settle] { settle(true); });
    auto giveUpAfterException = [&] {
        // The ticket would keep the thread alive, and nobody gets the promise.
        result->markAsHandled();
        if (awaited->tryEnd())
            settle(true);
        return JSC::EncodedJSValue {};
    };
    auto* didAnswer = JSC::JSNativeStdFunction::create(vm, globalObject, 0, String(), [awaited, settle](JSC::JSGlobalObject*, JSC::CallFrame*) {
        if (awaited->tryEnd())
            settle(false);
        return JSC::encodedJSUndefined();
    });
    answer->performPromiseThenWithContext(vm, globalObject, didAnswer, didAnswer, JSC::jsUndefined(), JSC::jsUndefined());
    if (scope.exception()) [[unlikely]]
        return giveUpAfterException();
    answer->leaveReactionsToSettler();

    // The owner skips a call that has been given up, unless it has begun the read.
    auto* callee = JSC::JSNativeStdFunction::create(vm, globalObject, 0, String(), [awaited, method](JSC::JSGlobalObject* globalObject, JSC::CallFrame* callFrame) {
        return awaited->isOver() ? JSC::encodedJSUndefined() : method(globalObject, callFrame);
    });
    callOnThreadOf(cell, globalObject, callee, cell, JSC::ArgList(), answer);
    if (scope.exception()) [[unlikely]]
        return giveUpAfterException();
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

extern "C" NEVER_INLINE bool Bun__Bindgen__belongsToAnotherThread(JSC::EncodedJSValue encodedValue)
{
    JSC::JSValue value = JSC::JSValue::decode(encodedValue);
    return value && value.isCell() && belongsToAnotherThreadSlow(value.asCell());
}

extern "C" void Bun__Bindgen__takeOwnership(JSC::JSGlobalObject* globalObject, JSC::JSCell* cell)
{
    takeOwnership(globalObject, cell);
}

extern "C" void* Bun__Bindgen__ownerOf(JSC::JSCell* cell, uint64_t* id)
{
    Owner owner = ownerOf(cell);
    *id = owner.id;
    return WebCore::clientData(owner.vm)->bunVM;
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
