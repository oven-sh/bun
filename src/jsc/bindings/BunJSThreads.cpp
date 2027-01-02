#include "root.h"
#include "BunJSThreads.h"

#include "Bindgen/OwningThread.h"
#include "BindingsOfThread.h"
#include "BunCompiledModules.h"
#include "EventLoopTask.h"
#include "FFIPointerRoots.h"
#include "InternalThreads.h"
#include "FormatStackTraceForJS.h"
#include "GeneratedDomContext.h"
#include "ModuleGraph.h"
#include "SharedNative.h"
#include "headers-handwritten.h"
#include <JavaScriptCore/AOTInstance.h>
#include <JavaScriptCore/ErrorInstanceInlines.h>
#include <JavaScriptCore/FrameTracers.h>
#include <JavaScriptCore/JSNativeStdFunction.h>
#include <JavaScriptCore/JSThread.h>
#include <JavaScriptCore/ModuleThreads.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/SimpleMarkingConstraint.h>
#include <JavaScriptCore/ThreadMemory.h>
#include <JavaScriptCore/ThreadScheduler.h>
#include <JavaScriptCore/VMGroup.h>

namespace Bun {

void setLoadsOfThreadAside(const ScopedLambda<void()>&); // BunCompiledModules.cpp
bool areLoadsOfThreadAtRest(); // BunCompiledModules.cpp
void setEntriesWithoutTrackingAside(JSC::VM&, const ScopedLambda<void()>&); // NodeAsyncHooks.cpp
bool waitsForMicrotasksThatBeganWithoutAsyncContextTracking(); // NodeAsyncHooks.cpp

using namespace JSC;

extern "C" bool Bun__JSThreads__areEnabled()
{
    return threadsEnabled();
}

static constexpr uint64_t blockingDidReleaseHeapAccess = 1ull << 32;

extern "C" NEVER_INLINE uint64_t Bun__JSThreads__enterBlocking()
{
    uint64_t token = ThreadLocks::suspend();
    return BlockingScope::enter() ? token | blockingDidReleaseHeapAccess : token;
}

extern "C" NEVER_INLINE void Bun__JSThreads__leaveBlocking(uint64_t token)
{
    // The caller has yet to read the error of its system call.
    int error = errno;
#if OS(WINDOWS)
    DWORD lastError = GetLastError();
#endif
    if (token & blockingDidReleaseHeapAccess)
        BlockingScope::leave(*VMGroup::currentVM());
    if (unsigned locks = static_cast<unsigned>(token))
        ThreadLocks::resume(locks);
#if OS(WINDOWS)
    SetLastError(lastError);
#endif
    errno = error;
}

extern "C" void Bun__JSThreads__runBlocking(void* function, void (*call)(void*))
{
    BlockingScope::runCall([&] { call(function); });
}

#if !OS(WINDOWS)
extern "C" void Bun__JSThreads__runAllowingCollection(void* function, void (*call)(void*))
{
    BlockingScope::run(WhileBlocked::Collect, [&] { call(function); });
}

extern "C" void Bun__JSThreads__runWithoutLocks(void* function, void (*call)(void*))
{
    SuspendLocksScope suspendLocks;
    call(function);
}
#endif

extern "C" NEVER_INLINE ThreadLocks::Word* Bun__JSThreads__lockCell(EncodedJSValue encodedValue, bool shared)
{
    JSValue value = JSValue::decode(encodedValue);
    if (!value || !value.isCell())
        return nullptr;
    auto& word = ThreadLocks::wordOf(value.asCell());
    if (shared)
        ThreadLocks::lockCellShared(word);
    else
        ThreadLocks::lockCell(word);
    return &word;
}

extern "C" void Bun__JSThreads__lockWord(ThreadLocks::Word* word)
{
    ThreadLocks::lock(*word, ThreadLocks::Kind::Engine);
}

extern "C" void Bun__JSThreads__unlockWord(ThreadLocks::Word* word)
{
    ThreadLocks::unlock(*word);
}

extern "C" NEVER_INLINE EncodedJSValue Bun__JSThreads__createConcurrentAccessError(JSGlobalObject* globalObject, const BunString* message)
{
    return JSValue::encode(ErrorInstance::create(globalObject->vm(), globalObject->threadClassStructure(ThreadClass::ConcurrentAccessError), message->toWTFString().impl(), JSValue()));
}

extern "C" bool Bun__JSThreads__isConcurrentAccessError(EncodedJSValue value)
{
    auto* error = dynamicDowncast<ErrorInstance>(JSValue::decode(value));
    return error && error->getPrototypeDirect() == error->realm()->threadClassStructure(ThreadClass::ConcurrentAccessError)->storedPrototype();
}

extern "C" void Bun__JSThreads__releasePages(void* start, size_t length)
{
    ThreadMemory::releasePages({ static_cast<uint8_t*>(start), length });
}

extern "C" const void* Bun__JSThreads__willStartThread(void* bunVM);
extern "C" void Bun__JSThreads__didFinishThread(const void* group);
extern "C" void Bun__JSThreads__runNativeThread(const void* group, const ScopedLambda<void()>*);
extern "C" uint32_t Bun__JSThreads__contextIdentifier(void* bunVM);
extern "C" void Bun__JSThreads__attachGlobal(void* bunVM, JSGlobalObject*);
extern "C" void Bun__JSThreads__didCreateVM(void* bunVM);
extern "C" void Bun__JSThreads__willRunThread(void* bunVM);
extern "C" uint64_t Bun__JSThreads__stateOfEventLoop(void* bunVM);
extern "C" void Bun__JSThreads__assertIsAtRest(void* bunVM);
extern "C" void Bun__JSThreads__performCheckpoint(void* bunVM);
extern "C" void Bun__JSThreads__runEventLoop(void* bunVM);
extern "C" void* Bun__JSThreads__claimEventLoop(ThreadMailbox*, JSThread*, uint64_t threadID);
extern "C" void Bun__JSThreads__becomeHeir();
extern "C" uint64_t Bun__JSThreads__ownerOfSeat();
extern "C" void Bun__JSThreads__switchToEventLoop(void* seat);
#if OS(WINDOWS)
extern "C" bool Bun__JSThreads__tryWatchLoop(void* loop, JSC::ThreadMailbox*);
extern "C" void Bun__JSThreads__stopWatchingLoop(void* loop);
#endif
extern "C" uint32_t Bun__JSThreads__newContextIdentifier();
extern "C" void Bun__JSThreads__setThreadAside(const ScopedLambda<void()>*);
extern "C" WTF::StackBounds* Bun__StackCheck__bounds();
extern "C" void Bun__JSThreads__didRequestTermination(void* bunVM);
extern "C" void Bun__JSThreads__willDestroyVM(void* bunVM);
extern "C" void Bun__JSThreads__reportUnjoined(JSC::JSGlobalObject*, JSC::EncodedJSValue exception);
extern "C" void Bun__VmHandle__postTask(const BunVmHandleRef*, WebCore::EventLoopTask*);
extern "C" void Bun__JSThreads__releaseEmptyPools(void* bunVM);
extern "C" void Bun__JSThreads__swapStateOfThread();
extern "C" void uws_for_each_unused_buffer(void (*)(void* start, size_t length));
extern "C" void Bun__JSThreads__didWakeDormantThreads(const void* group);
extern "C" bool Bun__JSThreads__wouldErrorBeFatal(void* bunVM, bool isRejection);
extern "C" bool Bun__JSThreads__rejectionsOnlySetExitCode(void* bunVM);
extern "C" bool isBunTest;
extern "C" uint32_t Bun__JSThreads__versionOfInput();
extern "C" bool Bun__JSThreads__isInTimer();
extern "C" bool Bun__hasJobsForCheckpoint(Zig::GlobalObject*);
extern "C" bool Bun__JSThreads__hasErrorsForTestRunner(const void* group);
extern "C" bool Bun__JSThreads__mayWakeThread(void* bunVM);
extern "C" bool Bun__JSThreads__onlyWaitsForThreads(void* bunVM, uint32_t asyncJoins);
extern "C" bool Bun__hasAnySignalListener();
extern "C" void* Bun__getVM();
void willCreateVM();
void requireCellCage(VM&);
void leaveCellCage();

static thread_local ThreadState* stateOfThisThread;

// src/jsc/js_threads/runner.rs is the other half.
class ThreadHost final : public ThreadScheduler::Client {
    void willStartThreads(VM& vm, JSGlobalObject*) final
    {
        // It belongs to the context of the thread that makes it, which has to be the one that lasts.
        defaultGlobalObject(vm)->processObject();
        const void* group = Bun__JSThreads__willStartThread(WebCore::clientData(vm)->bunVM);
        if (!m_group)
            m_group = group;
    }

    void didFinishThreads() final
    {
        Bun__JSThreads__didFinishThread(m_group);
    }

    bool mayWakeThreadByItself() final
    {
        return numberOfInterruptibleRuns.load() || Bun__JSThreads__mayWakeThread(Bun__getVM());
    }

    bool onlyWaitsForThreads(VM& vm) final
    {
        auto* clientData = WebCore::clientData(vm);
        // The ticket of an asyncJoin() has the Thread and the promise.
        unsigned asyncJoins = clientData->deferredWorkTimer.countWorkKeepingEventLoopAlive([](DeferredWorkTimer::Ticket& ticket) {
            return ticket.dependencies().size() == 2 && ticket.dependencies()[0]->inherits<JSThread>();
        });
        return !Bun__hasAnySignalListener() && Bun__JSThreads__onlyWaitsForThreads(clientData->bunVM, asyncJoins);
    }

    void reportDeadlock(VM& vm, const String& message) final
    {
        auto* globalObject = defaultGlobalObject(vm);
        Bun__JSThreads__reportUnjoined(globalObject, JSValue::encode(createError(globalObject, message.impl())));
    }

    bool runsTests() final { return isBunTest; }
    bool mayAnswerRequests() final { return false; }
    uint32_t versionOfInput() final { return Bun__JSThreads__versionOfInput(); }
    bool isInTimer() final { return Bun__JSThreads__isInTimer(); }

    TriState wouldErrorBeFatal(JSGlobalObject* realm, bool isRejection) final
    {
        if (!Bun__JSThreads__wouldErrorBeFatal(Bun__getVM(), isRejection))
            return TriState::False;
        // The onError of a graph may take a failure. A rejection comes with its owner.
        bool mayGoOn = isRejection ? Bun__JSThreads__rejectionsOnlySetExitCode(Bun__getVM()) : defaultGlobalObject(realm)->hasModuleGraphs();
        return mayGoOn ? TriState::Indeterminate : TriState::True;
    }

    bool hasErrorsForTestRunner() final { return Bun__JSThreads__hasErrorsForTestRunner(m_group); }

    TriState mayJoinHoldUpError(JSGlobalObject* realm) final
    {
        auto* globalObject = defaultGlobalObject(realm);
        if (isBunTest || globalObject->hasRejectedPromisesToReport())
            return TriState::True;
        return Bun__hasJobsForCheckpoint(globalObject) ? TriState::Indeterminate : TriState::False;
    }

    void callForWholeRealm(JSGlobalObject* realm, const ScopedLambda<void()>& function) final
    {
        if (realm->vm().isThreadVM() || !defaultGlobalObject(realm)->hasModuleGraphs())
            return function();
        ModuleGraphContextScope scope { defaultGlobalObject(realm) };
        function();
    }

    void didWakeDormantThreads() final
    {
        Bun__JSThreads__didWakeDormantThreads(m_group);
    }

    void runNativeThread(const ScopedLambda<void()>& body) final
    {
        willCreateVM();
        auto bodyWithState = [&] {
            ThreadState state;
            SetForScope setState { stateOfThisThread, &state };
            body();
        };
        ScopedLambda<void()> lambda { bodyWithState };
        Bun__JSThreads__runNativeThread(m_group, &lambda);
    }

    void didCreateVM(VM& vm, JSGlobalObject*) final
    {
        ASSERT(vm.runLoop().kind() == WTF::RunLoop::Kind::Bun);
        vm.heap.disableStopIfNecessaryTimer();
        requireCellCage(vm);
        vm.setOnComputeErrorInfo(computeErrorInfoWrapperToString);
        vm.setOnComputeErrorInfoJSValue(computeErrorInfoWrapperToJSValue);
        vm.setComputeLineColumnWithSourcemap(computeLineColumnWithSourcemap);

        auto* root = WebCore::clientData(vm.rootVM());
        auto workerKind = WorkerKind::None;
        if (root->isWorkerVM())
            workerKind = root->isNodeWorkerVM() ? WorkerKind::Node : WorkerKind::Web;
        WebCore::JSVMClientData::create(&vm, Bun__getVM(), workerKind);
        auto* clientData = WebCore::clientData(vm);
        clientData->threadState = stateOfThisThread;

        vm.heap.addMarkingConstraint(makeUnique<SimpleMarkingConstraint>(
            "Bts"_s, "Bun ThreadState"_s,
            MAKE_MARKING_CONSTRAINT_EXECUTOR_PAIR(([clientData](auto& visitor) {
                ThreadState& state = *clientData->threadState;
                if (!state.ownerOfRejectedPromises)
                    return;
                SetRootMarkReasonScope rootScope(visitor, RootMarkReason::StrongHandles);
                visitor.appendUnbarriered(clientData->defaultGlobalObject);
                visitor.appendUnbarriered(state.ownerOfRejectedPromises);
                state.rejectedPromises.visit(state.ownerOfRejectedPromises, visitor);
            })),
            ConstraintVolatility::GreyedByExecution));

        takeGlobalObjectOfRoot(vm);
        Bun__JSThreads__didCreateVM(clientData->bunVM);
        // These 850 KB are rarely used, but the allocator prefers memory that is resident.
        releaseMemoryOfIdleThread(vm);
    }

    void releaseMemoryOfIdleThread(VM& vm) final
    {
        Bun__JSThreads__releaseEmptyPools(WebCore::clientData(vm)->bunVM);
        // A Thread can be waiting inside the callback of a socket.
        if (!stateOfThisThread->numberOfEventLoops)
            uws_for_each_unused_buffer(Bun__JSThreads__releasePages);
    }

    void willActAsCollector() final { Bun__JSThreads__swapStateOfThread(); }
    void didActAsCollector() final { Bun__JSThreads__swapStateOfThread(); }

    // `bun test --isolate` gives the root a new one for each file.
    static NEVER_INLINE void takeGlobalObjectOfRoot(VM& vm)
    {
        auto* clientData = WebCore::clientData(vm);
        JSGlobalObject* globalObject = WebCore::clientData(vm.rootVM())->defaultGlobalObject;
        ThreadState& state = *clientData->threadState;
        if (state.context) {
            destroyOtherContexts(clientData->defaultGlobalObject);
            state.context->prepareForDestruction(clientData->defaultGlobalObject);
            state.context->globalObjectDestroyed();
        }
        DeferGCForAWhile deferGC(vm);
        clientData->defaultGlobalObject = globalObject;
        state.ownerOfRejectedPromises = constructEmptyObject(globalObject);
        state.context = WebCore::ScriptExecutionContext::createForRealm(globalObject, Bun__JSThreads__contextIdentifier(clientData->bunVM));
        Bun__JSThreads__attachGlobal(clientData->bunVM, globalObject);
    }

    StackBounds* stackBoundsOfCurrentThread() final { return Bun__StackCheck__bounds(); }

    void willRunThread(VM& vm) final
    {
        auto* clientData = WebCore::clientData(vm);
        if (clientData->defaultGlobalObject != WebCore::clientData(vm.rootVM())->defaultGlobalObject) [[unlikely]]
            takeGlobalObjectOfRoot(vm);
        Bun__JSThreads__willRunThread(clientData->bunVM);
    }

    static bool hasFFIPointerRoots(VM& vm)
    {
        auto* roots = WebCore::clientData(vm)->ffiPointerRootsIfExists();
        return roots && roots->currentThreadHasRoots();
    }

    // Asking for a checkpoint also makes a switch go through setThreadAside(), and keeps the frames at their addresses.
    State state(VM& vm) final
    {
        auto* clientData = WebCore::clientData(vm);
        return { Bun__JSThreads__stateOfEventLoop(clientData->bunVM), !clientData->threadState->rejectedPromises.isEmpty() || hasFFIPointerRoots(vm) };
    }

    void performCheckpoint(VM& vm) final
    {
        Bun__JSThreads__performCheckpoint(WebCore::clientData(vm)->bunVM);
    }

    void runEventLoop(VM& vm) final
    {
        ++stateOfThisThread->numberOfEventLoops;
        Bun__JSThreads__runEventLoop(WebCore::clientData(vm)->bunVM);
        --stateOfThisThread->numberOfEventLoops;
    }

    void* claimEventLoop(VM& vm, ThreadMailbox& mailbox) final { return Bun__JSThreads__claimEventLoop(&mailbox, vm.groupMember()->thread, vm.groupMember()->threadID); }
    void switchToEventLoop(VM&, void* seat) final { Bun__JSThreads__switchToEventLoop(seat); }

#if OS(WINDOWS)
    bool tryWatch(intptr_t loop, ThreadMailbox& mailbox) final { return Bun__JSThreads__tryWatchLoop(std::bit_cast<void*>(loop), &mailbox); }
    void stopWatching(intptr_t loop) final { Bun__JSThreads__stopWatchingLoop(std::bit_cast<void*>(loop)); }
#endif

    static void destroyOtherContexts(JSGlobalObject* globalObject)
    {
        for (auto& context : std::exchange(stateOfThisThread->otherContexts, {})) {
            if (!context)
                continue;
            context->prepareForDestruction(globalObject);
            context->globalObjectDestroyed();
        }
    }

    void setThreadAside(VM& vm, const ScopedLambda<void(JSValue)>& keep, const ScopedLambda<void()>& function) final
    {
        if (hasFFIPointerRoots(vm)) [[unlikely]]
            return WebCore::clientData(vm)->ffiPointerRootsIfExists()->setAside(keep, [&] { setThreadAside(vm, keep, function); });
        if (stateOfThisThread->rejectedPromises.isEmpty() && !stateOfThisThread->rejectedPromises.hasHeld())
            return setCallsAside(vm, function);
        auto rejections = takeRejections(keep);
        auto held = stateOfThisThread->rejectedPromises.exchangeHeld(vm, stateOfThisThread->ownerOfRejectedPromises, {});
        for (auto& entry : held) {
            keep(entry.promise.get());
            keep(entry.rejectionOwner.get());
            keep(entry.asyncContext.get());
        }
        setCallsAside(vm, function);
        auto leftByOthers = stateOfThisThread->rejectedPromises.exchangeHeld(vm, stateOfThisThread->ownerOfRejectedPromises, WTF::move(held));
        ASSERT_UNUSED(leftByOthers, leftByOthers.isEmpty());
        for (auto [promise, owner, asyncContext] : rejections)
            stateOfThisThread->rejectedPromises.append(vm, stateOfThisThread->ownerOfRejectedPromises, promise, owner, asyncContext);
    }

    // The first Thread to unwind clears the VM's termination. The engine only fires the trap again, which a DeferTermination does not go by.
    class TerminationSetAside {
    public:
        explicit TerminationSetAside(VM& vm)
            : m_vm(vm)
            , m_needsRequest(vm.hasPendingTerminationException() || vm.hasTerminationRequest())
        {
            if (vm.hasPendingTerminationException())
                m_exception.emplace(vm);
        }

        ~TerminationSetAside()
        {
            if (m_needsRequest)
                m_vm.setHasTerminationRequest();
        }

    private:
        VM& m_vm;
        bool m_needsRequest;
        std::optional<SuspendExceptionScope> m_exception;
    };

    // A thread-local variable or a member of the VM that is set around a call to script belongs here.
    static void setCallsAside(VM& vm, const ScopedLambda<void()>& function)
    {
        SetForScope isPreparingStackTrace { BindingsOfThread::of(vm).isInsideErrorPrepareStackTraceCallback, false };
        SetForScope isResolvingImport { Zig::BunPlugin::OnResolve::isResolvingImportStatement, false };
        auto rest = [&] {
            TerminationSetAside termination { vm };
            setChainHandlersAside(vm, vm.aotState().instances.span(), [&] {
                setEntriesWithoutTrackingAside(vm, [&] {
                    setLoadsOfThreadAside([&] { Bun__JSThreads__setThreadAside(&function); });
                });
            });
        };
        if (auto* setRunsAside = stateOfThisThread->setRunsOfNodeVMAside)
            return setRunsAside(rest);
        rest();
    }

#if ASSERT_ENABLED
    void assertIsAtRest(VM& vm) final
    {
        ASSERT(!BindingsOfThread::of(vm).isInsideErrorPrepareStackTraceCallback);
        ASSERT(!Zig::BunPlugin::OnResolve::isResolvingImportStatement);
        ASSERT(stateOfThisThread->rejectedPromises.isEmpty());
        ASSERT(!waitsForMicrotasksThatBeganWithoutAsyncContextTracking());
        ASSERT(areLoadsOfThreadAtRest());
        Bun__JSThreads__assertIsAtRest(WebCore::clientData(vm)->bunVM);
    }
#endif

    // A handler in a compiled chain of then() has its closure in the Instance, and can be preempted before it has read its captures.
    static void setChainHandlersAside(VM& vm, std::span<AOT::Instance* const> instances, const ScopedLambda<void()>& function)
    {
        if (instances.empty())
            return function();
        AOT::Instance* instance = instances[0];
        // Not on the stack, where the captures of a finished handler would stay alive. A running one has its chain for that.
        Vector<uint64_t> closure { std::span<const uint64_t> { instance->coroutines.handlerOfReactionChain } };
        setChainHandlersAside(vm, instances.subspan(1), function);
        if (vm.aotState().instances.contains(instance))
            std::ranges::copy(closure, instance->coroutines.handlerOfReactionChain);
    }

    bool holdsForeignLock(VM& vm) final
    {
        return stateOfThisThread->mayHaveSharedCacheOfSQLite && std::ranges::any_of(std::array { stateOfThisThread->isInTransactionOfBunSQLite, stateOfThisThread->isInTransactionOfNodeSQLite }, [&](auto* test) {
            return test && test(vm);
        });
    }

    static NEVER_INLINE Vector<std::tuple<JSPromise*, JSObject*, JSValue>> takeRejections(const ScopedLambda<void(JSValue)>& keep)
    {
        MarkedArgumentBuffer promises;
        MarkedArgumentBuffer owners;
        MarkedArgumentBuffer asyncContexts;
        stateOfThisThread->rejectedPromises.drainTo(stateOfThisThread->ownerOfRejectedPromises, promises, owners, asyncContexts);
        RELEASE_ASSERT(!promises.hasOverflowed() && !owners.hasOverflowed() && !asyncContexts.hasOverflowed());
        Vector<std::tuple<JSPromise*, JSObject*, JSValue>> rejections;
        for (size_t i = 0; i < promises.size(); ++i) {
            keep(promises.at(i));
            keep(owners.at(i));
            keep(asyncContexts.at(i));
            rejections.append({ uncheckedDowncast<JSPromise>(promises.at(i)), owners.at(i).getObject(), asyncContexts.at(i) });
        }
        return rejections;
    }

    void didTerminateThread(VM&) final {}

    void didRequestTermination(VM& vm) final
    {
        Bun__JSThreads__didRequestTermination(WebCore::clientData(vm)->bunVM);
    }

    JSGlobalObject* realmToResumeIn(VM& vm) final
    {
        return WebCore::clientData(vm)->defaultGlobalObject;
    }

    JSObject* functionOfRequestedThread(VM& vm) final
    {
        return JSNativeStdFunction::create(vm, realmToResumeIn(vm), 0, emptyString(), [](JSGlobalObject* realm, CallFrame*) {
            Bun__JSThreads__becomeHeir();
            Bindgen::becomeOwnerThatTakesTasks(realm->vm());
            return encodedJSUndefined();
        });
    }

    uint64_t inheritedOwner(VM&) final
    {
        return Bun__JSThreads__ownerOfSeat();
    }

    void didJoinRejectedPromise(VM&, JSPromise* promise) final
    {
        Bindgen::takeOverRejection(promise);
    }

    bool dropsWorkOf(JSGlobalObject* realm, JSValue asyncContext) final
    {
        return !realm->vm().isThreadVM() && shouldDropCallbackOfStoppedModuleGraph(defaultGlobalObject(realm), asyncContext);
    }

    void postTask(VM& vm, void (*function)(VM&)) final
    {
        Bun__VmHandle__postTask(WebCore::clientData(vm)->vmHandle.get(), new WebCore::EventLoopTask([&vm, function](WebCore::ScriptExecutionContext&) {
            function(vm);
        }));
    }

    void willTakeTasks(VM& vm) final
    {
        ThreadScheduler::willUseEventLoop(vm);
    }

    bool tryPostToOwner(VM& vm, uint64_t owner, Function<void()>&& task) final
    {
        postToOwner({ vm, owner }, WTF::move(task));
        return true;
    }

    void reportUncaughtException(JSGlobalObject* realm, JSC::Exception* exception) final
    {
        if (Bun__JSThreads__isExcusedError(JSValue::encode(exception), realm->vm().group()->scheduler().reportedThread()->id()))
            return;
        Bun__JSThreads__reportUnjoined(defaultGlobalObject(realm->vm()), JSValue::encode(exception));
    }

    void willDestroyVM(VM& vm) final
    {
        auto* clientData = WebCore::clientData(vm);
        Bun__JSThreads__willDestroyVM(clientData->bunVM);
        destroySavedResolutions();
        destroyOtherContexts(clientData->defaultGlobalObject);
        leaveCellCage();
        clientData->threadState->context->globalObjectDestroyed();
        clientData->threadState->ownerOfRejectedPromises = nullptr;
    }

    const void* m_group { nullptr };
};

void hostThreadsOf(VM& vm)
{
    vm.group()->scheduler().setClient(makeUnique<ThreadHost>());
}

extern "C" void Bun__JSThreads__call(const ScopedLambda<void()>* function)
{
    (*function)();
}

extern "C" void Bun__JSThreads__willUseEventLoop()
{
    if (VM* vm = VMGroup::currentVM(); vm && vm->isThreadVM())
        ThreadScheduler::willUseEventLoop(*vm);
}

extern "C" void Bun__JSThreads__switchContext(VM* vm, uint32_t from, uint32_t to)
{
    ThreadState& state = *stateOfThisThread;
    while (state.otherContexts.size() <= std::max(from, to))
        state.otherContexts.append(nullptr);
    state.otherContexts[from] = std::exchange(state.context, WTF::move(state.otherContexts[to]));
    if (!state.context)
        state.context = WebCore::ScriptExecutionContext::createForRealm(WebCore::clientData(*vm)->defaultGlobalObject, Bun__JSThreads__newContextIdentifier());
}

extern "C" bool Bun__JSThreads__waitForEvents(VM* vm, intptr_t descriptor, double seconds)
{
    bool didWait = ThreadScheduler::waitForEvents(*vm, descriptor, Seconds { seconds });
    if (vm->hasPendingTerminationException()) [[unlikely]] {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(*vm);
        Bun::takeTerminationOutsideScript(*vm, scope);
    }
    return didWait;
}

extern "C" bool Bun__JSThreads__isStillAwaiting(VM* vm)
{
    return ThreadScheduler::isStillAwaiting(*vm);
}

extern "C" void Bun__JSThreads__waitWhileDormant(VM* vm, ThreadScheduler::UnrefedWork work, void (*wait)())
{
    ThreadScheduler::waitWhileDormant(*vm, work, [&] { wait(); });
}

extern "C" bool Bun__JSThreads__areAllDormant(VM* vm)
{
    return vm->group()->scheduler().areAllThreadsDormant();
}

extern "C" void Bun__JSThreads__endDormant(VM* vm)
{
    vm->group()->scheduler().endDormantThreads();
}

extern "C" bool Bun__JSThreads__hasTurnToEnd(VM* vm)
{
    return !vm->entryScope && callRemovable<RemovableFeature::Threads, RemovedFeatureStub::Abort, DeferredErrors::hasTurnToEnd>(*vm);
}

extern "C" bool Bun__JSThreads__judgeDeferredErrors(VM* vm, bool runsReactions)
{
    return callRemovable<RemovableFeature::Threads, RemovedFeatureStub::Abort, DeferredErrors::judgeAllNow>(*vm, runsReactions);
}

extern "C" EncodedJSValue Bun__JSThreads__takeOverdueErrors(JSGlobalObject* globalObject, bool isExit)
{
    String text = callRemovable<RemovableFeature::Threads, RemovedFeatureStub::Abort, DeferredErrors::takeOverdue>(globalObject->vm(), isExit);
    return JSValue::encode(text.isNull() ? jsUndefined() : jsString(globalObject->vm(), makeString("Unhandled on a thread that is blocked or busy: "_s, text).releaseImpl()));
}

extern "C" void Bun__JSThreads__willEndLastTestFile(VM* vm)
{
    callRemovable<RemovableFeature::Threads, RemovedFeatureStub::Abort, DeferredErrors::willEndLastTestFile>(*vm);
}

extern "C" void Bun__JSThreads__didEndTestFile(VM* vm, bool wasSlow, bool wasLast)
{
    callRemovable<RemovableFeature::Threads, RemovedFeatureStub::Abort, DeferredErrors::didEndTestFile>(*vm, wasSlow, wasLast);
}

extern "C" bool Bun__JSThreads__mayEarlierErrorCome(Zig::GlobalObject* globalObject)
{
    return callRemovable<RemovableFeature::Threads, RemovedFeatureStub::Abort, DeferredErrors::mayEarlierErrorCome>(globalObject->vm()) || globalObject->hasRejectedPromisesToReport();
}

extern "C" bool Bun__JSThreads__isAnyErrorStillToJudge(VM* vm)
{
    return callRemovable<RemovableFeature::Threads, RemovedFeatureStub::Abort, DeferredErrors::isAnyStillToJudge>(*vm);
}

static void leaveToTestRunner(JSGlobalObject* globalObject, EncodedJSValue error, bool (*addToQueue)(JSGlobalObject*, EncodedJSValue))
{
    DeferredErrors::leaveToTestRunner(globalObject, JSValue::decode(error), [&] { return addToQueue(globalObject, error); });
}

extern "C" void Bun__JSThreads__leaveToTestRunner(JSGlobalObject* globalObject, EncodedJSValue error, bool (*addToQueue)(JSGlobalObject*, EncodedJSValue))
{
    callRemovable<RemovableFeature::Threads, RemovedFeatureStub::Abort, leaveToTestRunner>(globalObject, error, addToQueue);
}

extern "C" bool Bun__JSThreads__warnOfErrorsOfWorkers(VM* vm)
{
    return callRemovable<RemovableFeature::Threads, RemovedFeatureStub::Abort, DeferredErrors::warnOfThoseOfOtherGroups>(*vm);
}

static bool mayBeReportingForThread(VM& vm)
{
    return vm.group()->scheduler().reportedThread() || DeferredErrors::isInReaction(vm);
}

extern "C" bool Bun__JSThreads__mayBeReportingForThread(VM* vm)
{
    return callRemovable<RemovableFeature::Threads, RemovedFeatureStub::Abort, mayBeReportingForThread>(*vm);
}

extern "C" void Bun__JSThreads__keepTurnsOfSenders(VM* vm)
{
    callRemovable<RemovableFeature::Threads, RemovedFeatureStub::Abort, DeferredErrors::keepTurnsOfSenders>(*vm);
}

extern "C" void Bun__JSThreads__reportAllFailures(VM* vm)
{
    callRemovable<RemovableFeature::Threads, RemovedFeatureStub::Abort, ThreadScheduler::reportAllFailures>(*vm);
}

extern "C" bool Bun__JSThreads__warnOfDeferredErrors(VM* vm, bool haveThreadsEnded)
{
    return callRemovable<RemovableFeature::Threads, RemovedFeatureStub::Abort, DeferredErrors::warnOfAll>(*vm, haveThreadsEnded);
}

extern "C" bool Bun__JSThreads__tryCallWhenErrorsAreJudged(JSGlobalObject* globalObject, void (*function)(JSGlobalObject*, const void*), const void* key)
{
    return callRemovable<RemovableFeature::Threads, RemovedFeatureStub::Abort, DeferredErrors::tryCallWhenJudged>(globalObject, [=] { function(globalObject, key); });
}

extern "C" void Bun__JSThreads__willWake(ThreadMailbox* mailbox)
{
    ThreadScheduler::willWake(*mailbox);
}

extern "C" bool Bun__JSThreads__isBeingTerminated(VM* vm)
{
    return vm->hasPendingTermination() || vm->groupMember()->isTerminated.load();
}

extern "C" bool Bun__JSThreads__trySetTimerOfVM(VM* vm, double seconds)
{
    return ThreadScheduler::trySetTimerOfVM(*vm, Seconds { seconds });
}

extern "C" void Bun__JSThreads__ring(ThreadMailbox* mailbox)
{
    ThreadScheduler::ring(*mailbox);
}

extern "C" uint64_t Bun__JSThreads__currentID(VM* vm)
{
    return vm->groupMember()->threadID;
}

extern "C" bool Bun__JSThreads__sharesVM()
{
    VM* vm = VMGroup::currentVM();
    return vm && ThreadScheduler::hasOtherThreads(*vm);
}

extern "C" void Bun__JSThreads__runElsewhere(void* function, void (*call)(void*), bool isLikelyBrief)
{
    if (!ThreadScheduler::tryRunElsewhere(*VMGroup::currentVM(), [&] { call(function); }, isLikelyBrief ? Bun::patienceWithBriefCall : 0_ms))
        Bun__JSThreads__runBlocking(function, call);
}

extern "C" void Bun__JSThreads__keepCurrentThreadOnVM()
{
    if (VM* vm = VMGroup::currentVM())
        ThreadScheduler::keepCurrentThreadOnVM(*vm);
}

extern "C" bool Bun__JSThreads__hasRejectedPromises()
{
    return !stateOfThisThread->rejectedPromises.isEmpty();
}

extern "C" void Bun__JSThreads__sleep(VM* vm, double milliseconds)
{
    ThreadScheduler::sleep(*vm, Seconds::fromMilliseconds(milliseconds));
}

extern "C" void Bun__JSThreads__waitWithLocksSetAside(VM* vm, void (*wait)())
{
    ThreadScheduler::waitWithLocksSetAside(*vm, [&] { wait(); });
}

extern "C" void Bun__JSThreads__terminate(VM* vm)
{
    vm->group()->scheduler().terminateThreads();
}

extern "C" void Bun__JSThreads__endScriptAfterCalls(VM* vm)
{
    vm->group()->endScriptAfterCalls();
}

extern "C" bool Bun__JSThreads__areTerminating(VM* vm)
{
    return vm->group()->scheduler().isTerminatingThreads();
}

extern "C" void Bun__JSThreads__terminateAndWait(VM* vm)
{
    vm->group()->scheduler().terminateThreadsAndWait();
}

extern "C" uint32_t Bun__JSThreads__countAwaitedImports(VM* vm)
{
    return AwaitedImports::count(*vm);
}

extern "C" bool Bun__JSThreads__findDeadlockOfImports(VM* vm, uint32_t count)
{
    return AwaitedImports::sleepAndFindDeadlock(*vm, count);
}

extern "C" void Bun__JSThreads__giveUpLatestImport(VM* vm)
{
    AwaitedImports::giveUpLatest(*vm);
}

extern "C" void Bun__JSThreads__resume(VM* vm)
{
    vm->group()->scheduler().resumeThread(*vm);
}

extern "C" void Bun__JSThreads__wakeWhenSettled(JSGlobalObject* globalObject, EncodedJSValue promise)
{
    VM& vm = globalObject->vm();
    Bun__JSThreads__willUseEventLoop();
    auto* addressee = Bun__VmHandle__addressee(WebCore::clientData(vm)->bunVM);
    auto* wake = JSNativeStdFunction::create(vm, globalObject, 0, emptyString(), [handle = WebCore::clientData(vm)->vmHandle, addressee](JSGlobalObject*, CallFrame*) {
        // This wakes it.
        Bun__VmHandle__refKeepAliveOf(handle.get(), addressee, 0);
        return encodedJSUndefined();
    });
    uncheckedDowncast<JSPromise>(JSValue::decode(promise))->performPromiseThenWithContext(vm, globalObject, wake, wake, jsUndefined(), jsNull());
}

extern "C" EncodedJSValue Bun__JSThreads__stayFor(JSGlobalObject* globalObject, EncodedJSValue promise)
{
    return JSValue::encode(settleOnCurrentThread(globalObject, uncheckedDowncast<JSPromise>(JSValue::decode(promise))));
}

extern "C" void Bun__JSThreads__abandonLocks()
{
    ThreadLocks::suspend();
}

extern "C" void Bun__JSThreads__shutDown(VM* vm)
{
    vm->group()->scheduler().shutDownThreads();
}

extern "C" bool Bun__JSThreads__tryGiveEventLoopTo(VM* vm, uint64_t threadID)
{
    return ThreadScheduler::tryGiveEventLoopTo(*vm, threadID);
}

extern "C" void Bun__JSThreads__requestThread(VM* vm)
{
    ThreadScheduler::requestThread(*vm);
}

extern "C" WebCore::EventLoopTask* Bun__JSThreads__createTask(JSGlobalObject* globalObject, EncodedJSValue value, void (*run)(JSGlobalObject*, EncodedJSValue, const void*), const void* function)
{
    return new WebCore::EventLoopTask([value = Strong<Unknown>(globalObject->vm(), JSValue::decode(value)), run, function](WebCore::ScriptExecutionContext& context) {
        run(context.globalObject(), JSValue::encode(value.get()), function);
    });
}

} // namespace Bun
