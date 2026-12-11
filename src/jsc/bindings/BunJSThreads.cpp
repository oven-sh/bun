#include "root.h"
#include "BunJSThreads.h"

#include "EventLoopTask.h"
#include "FormatStackTraceForJS.h"
#include "GeneratedDomContext.h"
#include "headers-handwritten.h"
#include <JavaScriptCore/ErrorInstanceInlines.h>
#include <JavaScriptCore/JSNativeStdFunction.h>
#include <JavaScriptCore/ModuleThreads.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/SimpleMarkingConstraint.h>
#include <JavaScriptCore/ThreadMemory.h>
#include <JavaScriptCore/ThreadScheduler.h>
#include <JavaScriptCore/VMGroup.h>

namespace Bun {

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
    BlockingScope::run(WhileBlocked::ChangeAnything, [&] { call(function); });
}

extern "C" NEVER_INLINE ThreadLocks::Word* Bun__JSThreads__lockCell(EncodedJSValue encodedValue, bool shared)
{
    JSValue value = JSValue::decode(encodedValue);
    if (!value || !value.isCell())
        return nullptr;
    auto& word = ThreadLocks::wordOf(value.asCell());
    if (shared)
        ThreadLocks::lockShared(word, value.asCell());
    else
        ThreadLocks::lock(word, ThreadLocks::Kind::Cell);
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

extern "C" NEVER_INLINE bool Bun__JSThreads__isInHeapOfThisThread(EncodedJSValue encodedValue)
{
    JSValue value = JSValue::decode(encodedValue);
    return !value || !value.isCell() || &value.asCell()->owningVM() == &value.asCell()->vm();
}

extern "C" NEVER_INLINE EncodedJSValue Bun__JSThreads__createConcurrentAccessError(JSGlobalObject* globalObject, const BunString* message)
{
    return JSValue::encode(ErrorInstance::create(globalObject->vm(), globalObject->threadClassStructure(ThreadClass::ConcurrentAccessError), message->toWTFString(), JSValue()));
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
extern "C" void Bun__JSThreads__runThread(const ScopedLambda<void()>*);
extern "C" void Bun__JSThreads__didRequestTermination(void* bunVM);
extern "C" void Bun__JSThreads__willDestroyVM(void* bunVM);
extern "C" void Bun__VmHandle__postTask(const BunVmHandleRef*, WebCore::EventLoopTask*);
extern "C" void Bun__JSThreads__releaseEmptyPools(void* bunVM);
extern "C" void Bun__JSThreads__swapStateOfThread();
extern "C" void uws_for_each_unused_buffer(void (*)(void* start, size_t length));
extern "C" void* Bun__getVM();
void willCreateVM();
void requireCellCage(VM&);
void leaveCellCage();

static thread_local ThreadState* stateOfThisThread;

// src/jsc/js_threads/runner.rs is the other half.
class ThreadHost final : public ThreadScheduler::Client {
    void willStartThread(VM& vm, JSGlobalObject*) final
    {
        // It belongs to the context of the thread that makes it, which has to be the one that lasts.
        defaultGlobalObject(vm)->processObject();
        const void* group = Bun__JSThreads__willStartThread(WebCore::clientData(vm)->bunVM);
        if (!m_group)
            m_group = group;
    }

    void didFinishThread(VM&) final
    {
        Bun__JSThreads__didFinishThread(m_group);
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
        // These 850 KB are rarely used, but the allocator prefers memory that is resident.
        releaseMemoryOfIdleThread(vm);
    }

    void releaseMemoryOfIdleThread(VM& vm) final
    {
        Bun__JSThreads__releaseEmptyPools(WebCore::clientData(vm)->bunVM);
        // A Thread can be waiting inside the callback of a socket.
        if (!vm.groupMember()->thread)
            uws_for_each_unused_buffer(Bun__JSThreads__releasePages);
    }

    void willActAsCollector() final { Bun__JSThreads__swapStateOfThread(); }
    void didActAsCollector() final { Bun__JSThreads__swapStateOfThread(); }

    // `bun test --isolate` gives the root a new one for each file.
    static void takeGlobalObjectOfRoot(VM& vm)
    {
        auto* clientData = WebCore::clientData(vm);
        JSGlobalObject* globalObject = WebCore::clientData(vm.rootVM())->defaultGlobalObject;
        if (globalObject == clientData->defaultGlobalObject)
            return;

        ThreadState& state = *clientData->threadState;
        if (state.context) {
            state.context->prepareForDestruction(clientData->defaultGlobalObject);
            state.context->globalObjectDestroyed();
        }
        DeferGCForAWhile deferGC(vm);
        clientData->defaultGlobalObject = globalObject;
        state.ownerOfRejectedPromises = constructEmptyObject(globalObject);
        state.context = WebCore::ScriptExecutionContext::createForRealm(globalObject, Bun__JSThreads__contextIdentifier(clientData->bunVM));
        Bun__JSThreads__attachGlobal(clientData->bunVM, globalObject);
    }

    void runThread(VM& vm, JSGlobalObject*, const ScopedLambda<void()>& callFunction) final
    {
        takeGlobalObjectOfRoot(vm);
        Bun__JSThreads__runThread(&callFunction);
    }

    void didRequestTermination(VM& vm) final
    {
        Bun__JSThreads__didRequestTermination(WebCore::clientData(vm)->bunVM);
    }

    JSGlobalObject* realmToResumeIn(VM& vm) final
    {
        return WebCore::clientData(vm)->defaultGlobalObject;
    }

    void scheduleCheckOfFailedThread(VM& vm) final
    {
        Bun__VmHandle__postTask(WebCore::clientData(vm)->vmHandle.get(), new WebCore::EventLoopTask([&vm](WebCore::ScriptExecutionContext&) {
            vm.group()->scheduler().checkFailedThread(vm);
        }));
    }

    void reportUncaughtException(JSGlobalObject* realm, JSC::Exception* exception) final
    {
        if (threadsRunNoHooks() && exception->value().isObject() && hasListenerForUncaughtErrors(realm))
            warnOfSkippedHook(Hook::ErrorListener);
        Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(defaultGlobalObject(realm->vm()), exception);
    }

    void willDestroyVM(VM& vm) final
    {
        auto* clientData = WebCore::clientData(vm);
        Bun__JSThreads__willDestroyVM(clientData->bunVM);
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

extern "C" void Bun__JSThreads__terminate(VM* vm)
{
    vm->group()->scheduler().terminateThreads();
}

extern "C" void Bun__JSThreads__waitUntilNoneRuns(VM* vm)
{
    vm->group()->scheduler().waitUntilNoThreadRuns();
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
    auto* wake = JSNativeStdFunction::create(vm, globalObject, 0, emptyString(), [handle = WebCore::clientData(vm)->vmHandle](JSGlobalObject*, CallFrame*) {
        Bun__VmHandle__wake(handle.get());
        return encodedJSUndefined();
    });
    uncheckedDowncast<JSPromise>(JSValue::decode(promise))->performPromiseThenWithContext(vm, globalObject, wake, wake, jsUndefined(), jsNull());
}

extern "C" void Bun__JSThreads__shutDown(VM* vm)
{
    vm->group()->scheduler().shutDownThreads();
}

extern "C" void* Bun__JSThreads__ownerOf(EncodedJSValue cell)
{
    return WebCore::clientData(JSValue::decode(cell).asCell()->owningVM())->bunVM;
}

static ASCIILiteral whatIsSkipped(Hook hook)
{
    switch (hook) {
    case Hook::AsyncHook:
        return "A hook of node:async_hooks does not run on threads"_s;
    case Hook::ErrorListener:
        return "A listener for uncaught errors gets a copy of a thread's error, on the main thread"_s;
    case Hook::ExitListener:
        return "An \"exit\" listener runs after a thread's error only if the main thread is not busy"_s;
    case Hook::FetchChannel:
        return "A subscriber of node:diagnostics_channel does not see fetch() on threads"_s;
    case Hook::ModuleGraph:
        return "The onError of a Bun.ModuleGraph does not run on threads"_s;
    case Hook::RejectionHandled:
        return "A \"rejectionHandled\" listener does not run on threads"_s;
    case Hook::StackTrace:
        return "Error.prepareStackTrace does not run on threads"_s;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

// Not an event of the process, which would have to wait for the main thread.
void warnOfSkippedHook(Hook hook)
{
    static constinit std::atomic<unsigned> warned;
    unsigned bit = 1 << static_cast<unsigned>(hook);
    if ((warned.load(std::memory_order_relaxed) & bit) || (warned.fetch_or(bit) & bit))
        return;
    fprintf(stderr, "warn: %s, because the build did not see it being installed. To run hooks on threads, write process.on(\"uncaughtExceptionMonitor\", () => {}) in code that is compiled.\n", whatIsSkipped(hook).characters());
}

namespace {

// Its task owns it. It is on the list until it has been delivered.
struct Report {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(Report);

    static inline Lock lock;
    static Vector<Report*>& list() WTF_REQUIRES_LOCK(lock)
    {
        static NeverDestroyed<Vector<Report*>> reports;
        return reports;
    }
    static size_t firstFor(VM& root) WTF_REQUIRES_LOCK(lock)
    {
        return list().findIf([&](Report* report) { return &report->root == &root; });
    }

    Report(VM& vm, JSValue value, ReportFunction function)
        : root(vm.rootVM())
        , value(vm, value)
        , function(function)
    {
        Locker locker { lock };
        list().append(this);
    }

    ~Report()
    {
        Locker locker { lock };
        list().removeFirst(this);
    }

    VM& root;
    Strong<Unknown> value;
    ReportFunction function;
};

} // namespace

static bool deliverFirstReport(VM& vm)
{
    Locker locker { Report::lock };
    size_t index = Report::firstFor(vm);
    if (index == notFound)
        return false;
    JSValue value = Report::list()[index]->value.get();
    ReportFunction function = Report::list()[index]->function;
    Report::list().removeAt(index);
    locker.unlockEarly();
    function(defaultGlobalObject(vm), JSValue::encode(value));
    return true;
}

static void deliverReports(VM& vm)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    while (!scope.exception() && deliverFirstReport(vm)) { }
}

bool TurnToExit::take(VM& vm)
{
    if (threadsRunNoHooks())
        deliverReports(vm);
    return Bun__JSThreads__takeTurnToExit(WebCore::clientData(vm)->bunVM);
}

void reportToRootThread(VM& vm, JSValue value, ReportFunction function)
{
    Bun__VmHandle__postTask(WebCore::clientData(vm.rootVM())->vmHandle.get(), new WebCore::EventLoopTask([report = makeUnique<Report>(vm, value, function)](WebCore::ScriptExecutionContext&) {
        deliverReports(report->root);
    }));
}

extern "C" void Bun__logUnhandledException(EncodedJSValue);

void leaveFailureToRootThread(JSGlobalObject* globalObject, JSValue failure, ReportFunction function)
{
    Bun__logUnhandledException(JSValue::encode(copyOfFailure(globalObject, failure, false)));
    reportToRootThread(globalObject->vm(), copyOfFailure(globalObject, failure), function);
}

extern "C" void Bun__JSThreads__reportToRoot(VM& vm, EncodedJSValue value, ReportFunction function)
{
    reportToRootThread(vm, JSValue::decode(value), function);
}

extern "C" bool Bun__JSThreads__hasReportsForRoot(VM& vm)
{
    Locker locker { Report::lock };
    return Report::firstFor(vm.rootVM()) != notFound;
}

extern "C" bool Bun__JSThreads__runsNoHooks(VM& vm)
{
    return isThreadWithoutHooks(vm);
}

extern "C" EncodedJSValue Bun__JSThreads__copyOfFailure(JSGlobalObject* globalObject, EncodedJSValue failure, bool hasPrototype)
{
    return JSValue::encode(copyOfFailure(globalObject, JSValue::decode(failure), hasPrototype));
}

extern "C" WebCore::EventLoopTask* Bun__JSThreads__createTask(JSGlobalObject* globalObject, EncodedJSValue value, void (*run)(JSGlobalObject*, EncodedJSValue, const void*), const void* function)
{
    return new WebCore::EventLoopTask([value = Strong<Unknown>(globalObject->vm(), JSValue::decode(value)), run, function](WebCore::ScriptExecutionContext& context) {
        run(context.globalObject(), JSValue::encode(value.get()), function);
    });
}

} // namespace Bun
