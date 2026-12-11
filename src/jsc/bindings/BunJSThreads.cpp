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
extern "C" void Bun__JSThreads__didCreateVM(void* bunVM);
extern "C" void Bun__JSThreads__willRunThread(void* bunVM);
extern "C" uint64_t Bun__JSThreads__stateOfEventLoop(void* bunVM);
extern "C" void Bun__JSThreads__performCheckpoint(void* bunVM);
extern "C" void Bun__JSThreads__runEventLoop(void* bunVM);
extern "C" void Bun__JSThreads__setThreadAside(const ScopedLambda<void()>*);
extern "C" WTF::StackBounds* Bun__StackCheck__bounds();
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
        if (!stateOfThisThread->isInEventLoop)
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

    State state(VM& vm) final
    {
        auto* clientData = WebCore::clientData(vm);
        return { Bun__JSThreads__stateOfEventLoop(clientData->bunVM), !clientData->threadState->rejectedPromises.isEmpty() };
    }

    void performCheckpoint(VM& vm) final
    {
        Bun__JSThreads__performCheckpoint(WebCore::clientData(vm)->bunVM);
    }

    void runEventLoop(VM& vm) final
    {
        SetForScope isInEventLoop { stateOfThisThread->isInEventLoop, true };
        Bun__JSThreads__runEventLoop(WebCore::clientData(vm)->bunVM);
    }

    void setThreadAside(VM& vm, const ScopedLambda<void(JSValue)>& keep, const ScopedLambda<void()>& function) final
    {
        if (stateOfThisThread->rejectedPromises.isEmpty())
            return Bun__JSThreads__setThreadAside(&function);
        auto rejections = takeRejections(keep);
        Bun__JSThreads__setThreadAside(&function);
        for (auto [promise, owner] : rejections)
            stateOfThisThread->rejectedPromises.append(vm, stateOfThisThread->ownerOfRejectedPromises, promise, owner);
    }

    static NEVER_INLINE Vector<std::pair<JSPromise*, JSObject*>> takeRejections(const ScopedLambda<void(JSValue)>& keep)
    {
        MarkedArgumentBuffer promises;
        MarkedArgumentBuffer owners;
        stateOfThisThread->rejectedPromises.drainTo(stateOfThisThread->ownerOfRejectedPromises, promises, owners);
        Vector<std::pair<JSPromise*, JSObject*>> rejections;
        for (size_t i = 0; i < promises.size(); ++i) {
            keep(promises.at(i));
            keep(owners.at(i));
            rejections.append({ uncheckedDowncast<JSPromise>(promises.at(i)), owners.at(i).getObject() });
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

    void postTask(VM& vm, void (*function)(VM&)) final
    {
        Bun__VmHandle__postTask(WebCore::clientData(vm)->vmHandle.get(), new WebCore::EventLoopTask([&vm, function](WebCore::ScriptExecutionContext&) {
            function(vm);
        }));
    }

    void reportUncaughtException(JSGlobalObject* realm, JSC::Exception* exception) final
    {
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

extern "C" void Bun__JSThreads__willUseEventLoop()
{
    if (VM* vm = VMGroup::currentVM(); vm && vm->isThreadVM())
        ThreadScheduler::willUseEventLoop(*vm);
}

extern "C" bool Bun__JSThreads__hasRejectedPromises()
{
    return !stateOfThisThread->rejectedPromises.isEmpty();
}

extern "C" void Bun__JSThreads__sleep(VM* vm, double milliseconds)
{
    ThreadScheduler::sleep(*vm, Seconds::fromMilliseconds(milliseconds));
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

extern "C" WebCore::EventLoopTask* Bun__JSThreads__createTask(JSGlobalObject* globalObject, EncodedJSValue value, void (*run)(JSGlobalObject*, EncodedJSValue, const void*), const void* function)
{
    return new WebCore::EventLoopTask([value = Strong<Unknown>(globalObject->vm(), JSValue::decode(value)), run, function](WebCore::ScriptExecutionContext& context) {
        run(context.globalObject(), JSValue::encode(value.get()), function);
    });
}

} // namespace Bun
