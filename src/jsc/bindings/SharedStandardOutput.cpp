#include "root.h"
#include "BunJSThreads.h"
#include "SharedStandardOutput.h"

#include "BindingsOfThread.h"
#include "EventLoopTask.h"
#include "helpers.h"
#include <JavaScriptCore/FrameTracers.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/StrongInlines.h>
#include <JavaScriptCore/ThreadLocks.h>
#include <JavaScriptCore/ThreadScheduler.h>
#include <JavaScriptCore/VMGroup.h>
#include <wtf/Box.h>
#include <wtf/Condition.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/Threading.h>
#include <wtf/threads/BinarySemaphore.h>

#if OS(LINUX)
#include <sys/wait.h>
#endif

extern "C" int32_t bun_stdio_tty[3];
extern "C" void Bun__ConsoleObject__lockStream(bool isStderr);
extern "C" void Bun__ConsoleObject__unlockStream(bool isStderr);
extern "C" void Bun__VmHandle__postTaskTo(const BunVmHandleRef*, const void* addressee, WebCore::EventLoopTask*);
#if !OS(WINDOWS)
extern "C" ptrdiff_t Bun__Process__writeToStdioWithoutWaiting(int fd, bool isSocket, const char* bytes, size_t length);
#endif

namespace Bun {

static void settleQueuedOutput(JSC::VM& vm, int fd)
{
    auto& unsettled = BindingsOfThread::ofEventLoop(vm).unsettledOutput[fd == 2];
    while (!unsettled.isEmpty() && unsettled.first().output->isDone) {
        auto [output, promise] = unsettled.takeFirst();
        Bun__VmHandle__refKeepAliveOf(output->writer.get(), output->addressee, -1);
        if (output->error)
            promise->reject(vm, createSystemError(promise->realm(), "write"_s, output->error));
        else
            promise->fulfill(vm, JSC::jsNumber(output->written));
    }
}

// Zero, or the number of the error. EAGAIN if there is no room for the bytes behind `written`.
static int writeWhatFits(int fd, [[maybe_unused]] StandardOutputKind kind, std::span<const char> bytes, size_t& written)
{
#if !OS(WINDOWS)
    if (kind != StandardOutputKind::Synchronous) {
        while (written < bytes.size()) {
            auto rest = bytes.subspan(written);
            ptrdiff_t result = Bun__Process__writeToStdioWithoutWaiting(fd, kind == StandardOutputKind::Socket, rest.data(), rest.size());
            if (result <= 0)
                return result ? static_cast<int>(-result) : EAGAIN;
            written += result;
        }
        return 0;
    }
#endif
    return writeToStandardDescriptor(fd, bytes.subspan(std::exchange(written, bytes.size())));
}

// What waits for a descriptor, and the thread that writes it. It only grows under the console's lock of that descriptor.
// Like a FileSink it advances when its writer's event loop turns, unless somebody else is waiting behind it.
class OutputBacklog {
public:
    static OutputBacklog& of(int fd)
    {
        static LazyNeverDestroyed<std::array<OutputBacklog, 2>> backlogs;
        static std::once_flag once;
        std::call_once(once, [] { backlogs.construct(); });
        return backlogs.get()[fd == 2];
    }

    JSC::ThreadScheduler::Lane lane;

    bool isEmpty()
    {
        Locker locker { m_lock };
        return m_queue.isEmpty();
    }

    void waitUntilEmpty()
    {
        Locker locker { m_lock };
        if (m_queue.isEmpty())
            return;
        m_isAwaitedByOthers = true;
        m_didChange.notifyAll();
        while (!m_queue.isEmpty())
            m_didChange.wait(m_lock);
    }

    bool tryExtend(QueuedOutput& output, std::span<const char> bytes)
    {
        Locker locker { m_lock };
        // The first one is being written.
        return m_queue.size() > 1 && m_queue.last().ptr() == &output && output.bytes.tryAppend(bytes);
    }

    void append(int fd, StandardOutputKind kind, Ref<QueuedOutput>&& output)
    {
        Locker locker { m_lock };
        m_isAwaitedByOthers = !m_queue.isEmpty() && (m_isAwaitedByOthers || !output->writer || m_queue.last()->writer != output->writer || m_queue.last()->addressee != output->addressee);
        m_queue.append(WTF::move(output));
        if (!std::exchange(m_hasThread, true))
            WTF::Thread::create("Standard output"_s, [this, fd, kind] { run(fd, kind); })->detach();
        m_didChange.notifyAll();
    }

    void setWriter(int fd, QueuedOutput& output, JSC::VM& vm)
    {
        const void* addressee = Bun__VmHandle__addressee(WebCore::clientData(vm)->bunVM);
        Locker locker { m_lock };
        output.writer = WebCore::clientData(vm)->vmHandle;
        output.addressee = addressee;
        m_didChange.notifyAll();
        tellWriterIfDone(fd, output);
    }

private:
    static void tellWriterIfDone(int fd, QueuedOutput& output)
    {
        if (!output.writer || !output.isDone)
            return;
        Bun__VmHandle__postTaskTo(output.writer.get(), output.addressee, new WebCore::EventLoopTask([fd](WebCore::ScriptExecutionContext&) {
            settleQueuedOutput(*JSC::VMGroup::currentVM(), fd);
        }));
    }

    void run(int fd, StandardOutputKind kind)
    {
        for (;;) {
            Ref output = waitForFirst();
            auto bytes = std::exchange(output->bytes, {});
            while (output->written < bytes.size() && !output->error) {
#if !OS(WINDOWS)
                waitUntilWritable(fd);
#endif
                waitForTurnOfWriter(output);
                if (int error = writeWhatFits(fd, kind, bytes.span(), output->written); error != EAGAIN)
                    output->error = error;
            }
            Locker locker { m_lock };
            m_queue.removeFirst();
            m_didChange.notifyAll();
            output->isDone = true;
            tellWriterIfDone(fd, output);
        }
    }

    void waitForTurnOfWriter(QueuedOutput& output)
    {
        Locker locker { m_lock };
        while (!output.writer && !m_isAwaitedByOthers)
            m_didChange.wait(m_lock);
        if (m_isAwaitedByOthers)
            return;
        m_hasWriterTurned = false;
        Bun__VmHandle__postTaskTo(output.writer.get(), output.addressee, new WebCore::EventLoopTask([this](WebCore::ScriptExecutionContext&) {
            Locker locker { m_lock };
            m_hasWriterTurned = true;
            m_didChange.notifyAll();
        }));
        while (!m_hasWriterTurned && !m_isAwaitedByOthers)
            m_didChange.wait(m_lock);
    }

    Ref<QueuedOutput> waitForFirst()
    {
        Locker locker { m_lock };
        while (m_queue.isEmpty())
            m_didChange.wait(m_lock);
        return m_queue.first();
    }

    Lock m_lock;
    Condition m_didChange;
    Deque<Ref<QueuedOutput>> m_queue;
    bool m_hasThread { false };
    bool m_hasWriterTurned { false };
    bool m_isAwaitedByOthers { false };
};

static bool tryWriteElsewhere(JSC::VM& vm, JSC::ThreadScheduler::Lane* lane, const ScopedLambda<void()>& function, Seconds patience = patienceWithBriefCall)
{
    // The console prints what it has formatted before an exception.
    std::optional<JSC::SuspendExceptionScope> suspended;
    if (vm.exceptionForInspection() && !vm.hasPendingTerminationException())
        suspended.emplace(vm);
    return JSC::ThreadScheduler::mayLetOtherThreadsRunHere(vm) && JSC::ThreadScheduler::tryRunElsewhere(vm, function, patience, lane);
}

static JSC::VM* sharedVM()
{
    JSC::VM* vm = JSC::VMGroup::currentVM();
    return vm && vm->isThreadVM() && vm->groupMember()->thread && vm->group()->isRunning(*vm) && JSC::ThreadScheduler::hasOtherThreads(*vm) ? vm : nullptr;
}

static void runWrite(Seconds patience, const auto& write)
{
    JSC::VM* vm = sharedVM();
    if (!vm || !tryWriteElsewhere(*vm, nullptr, write, patience))
        JSC::BlockingScope::run(JSC::WhileBlocked::ChangeAnything, write);
}

extern "C" void Bun__SharedStandardOutput__runWriteOfFileSink(void* function, void (*call)(void*))
{
    runWrite(patienceWithBriefCall, [&] { call(function); });
}

// The other Threads of the VM could exit ahead of the error, so they are held back for longer.
extern "C" void Bun__SharedStandardOutput__runWriteOfError(void* function, void (*call)(void*))
{
    // An exit waits for the error of a listener of `process` by the emitter's lock, which blocking would let go.
    if (JSC::ThreadLocks::holdsAny())
        return call(function);
    runWrite(1_s, [&] {
        // Or a later, shorter error would end the process first.
        static Lock lock;
        Locker locker { lock };
        call(function);
    });
}

// Not on a helper of the pool: a child inherits the priority and the sandbox of its parent thread, whose end also triggers PR_SET_PDEATHSIG.
extern "C" void Bun__SharedStandardOutput__runSpawn(void* function, int32_t (*call)(void*))
{
    auto didSpawn = WTF::Box<BinarySemaphore>::create();
    auto spawn = [=] {
        [[maybe_unused]] int32_t pid = call(function);
        didSpawn->signal();
#if OS(LINUX)
        siginfo_t info;
        while (pid && waitid(P_PID, pid, &info, WEXITED | WNOWAIT) && errno == EINTR) {
        }
#endif
    };
    RefPtr<WTF::Thread> parent;
    if (sharedVM())
        parent = WTF::Thread::tryCreate("JS Spawn"_s, WTF::move(spawn));
    if (!parent)
        return JSC::BlockingScope::run(JSC::WhileBlocked::ChangeAnything, [&] { call(function); });
    parent->detach();
    runWrite(patienceWithBriefCall, [&] { didSpawn->wait(); });
}

// The function may be called on another native thread, while the other Threads of this VM run, or not at all if they are terminated.
static void withLockOfStream(int fd, const ScopedLambda<void()>& function)
{
    auto locked = [&] {
        Bun__ConsoleObject__lockStream(fd == 2);
        function();
        Bun__ConsoleObject__unlockStream(fd == 2);
    };
    JSC::VM* vm = sharedVM();
    bool mayKeepOthersWaiting = vm && (bun_stdio_tty[fd] || kindOfStandardOutput(*vm, fd) != StandardOutputKind::Synchronous);
    if (!mayKeepOthersWaiting || !tryWriteElsewhere(*vm, &OutputBacklog::of(fd).lane, locked))
        JSC::BlockingScope::run(JSC::WhileBlocked::ChangeAnything, locked);
}

static void behindBacklog(int fd, const ScopedLambda<void()>& function)
{
    withLockOfStream(fd, [&] {
        OutputBacklog::of(fd).waitUntilEmpty();
        function();
    });
}

extern "C" void Bun__SharedStandardOutput__runBehindBacklog(bool isStderr, void* function, void (*call)(void*))
{
    behindBacklog(isStderr ? 2 : 1, [&] { call(function); });
}

void writeAllToSharedStandardError(std::span<const char> bytes)
{
    behindBacklog(2, [&] { writeToStandardDescriptor(2, bytes); });
}

JSC::JSValue writeToSharedStandardOutput(JSC::JSGlobalObject* globalObject, int fd, StandardOutputKind kind, std::span<const char> data)
{
    JSC::VM& vm = globalObject->vm();
    auto fail = [&](int error) {
        return JSC::JSPromise::rejectedPromise(globalObject, createSystemError(globalObject, "write"_s, error));
    };

    // Another thread may detach the buffer while this one waits.
    Vector<char> bytes;
    if (!bytes.tryAppend(data))
        return fail(ENOMEM);

    auto& backlog = OutputBacklog::of(fd);
    // A Thread without an event loop can have another one after the write.
    auto unsettled = [&]() -> auto& { return BindingsOfThread::ofEventLoop(vm).unsettledOutput[fd == 2]; };
    RefPtr<QueuedOutput> previous;
    JSC::JSPromise* promiseOfPrevious = nullptr;
    // `bun test --isolate` and ShadowRealm give a thread more than one realm.
    if (auto& all = unsettled(); !all.isEmpty() && all.last().promise->realm() == globalObject) {
        previous = all.last().output.ptr();
        promiseOfPrevious = all.last().promise.get();
    }
    RefPtr<QueuedOutput> queued;
    int error = 0;
    withLockOfStream(fd, [&] {
        size_t written = 0;
        error = backlog.isEmpty() ? writeWhatFits(fd, kind, bytes.span(), written) : EAGAIN;
        if (error == EAGAIN && !(previous && backlog.tryExtend(*previous, bytes.subspan(written)))) {
            queued = adoptRef(new QueuedOutput);
            queued->bytes = WTF::move(bytes);
            queued->written = written;
            if (previous) {
                queued->writer = previous->writer;
                queued->addressee = previous->addressee;
            }
            backlog.append(fd, kind, *queued);
        }
    });

    if (queued) {
        if (!previous)
            backlog.setWriter(fd, *queued, vm);
        Bun__VmHandle__refKeepAliveOf(queued->writer.get(), queued->addressee, 1);
        auto* promise = JSC::JSPromise::create(vm, globalObject->promiseStructure());
        unsettled().append({ queued.releaseNonNull(), JSC::Strong<JSC::JSPromise>(vm, promise) });
        return promise;
    }
    if (error && error != EAGAIN)
        return fail(error);
    // Also for bytes that have been written: callbacks come in the order of their writes.
    return previous ? JSC::JSValue(promiseOfPrevious) : JSC::jsNumber(data.size());
}

}
