#include "root.h"
#include "BunJSThreads.h"
#include "SharedStandardOutput.h"

#include "BindingsOfThread.h"
#include "EventLoopTask.h"
#include "helpers.h"
#include <JavaScriptCore/FrameTracers.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/StrongInlines.h>
#include <JavaScriptCore/ThreadScheduler.h>
#include <JavaScriptCore/VMGroup.h>
#include <wtf/Condition.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/Threading.h>
#if OS(WINDOWS)
#include <wtf/threads/BinarySemaphore.h>
#else
#include <fcntl.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <unistd.h>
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
    // Of those under the console's lock, so it is odd during one.
    std::atomic<unsigned> startsAndEndsOfWrites { 0 };
    std::atomic<unsigned> startsAndEndsAtLastCheck { 0 };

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

static bool tryWriteElsewhere(JSC::VM& vm, JSC::ThreadScheduler::Lane* lane, const ScopedLambda<void()>& function)
{
    // The console prints what it has formatted before an exception.
    std::optional<JSC::SuspendExceptionScope> suspended;
    if (vm.exceptionForInspection() && !vm.hasPendingTerminationException())
        suspended.emplace(vm);
    return JSC::ThreadScheduler::mayLetOtherThreadsRunHere(vm) && JSC::ThreadScheduler::tryRunElsewhere(vm, function, patienceWithBriefCall, lane);
}

static JSC::VM* sharedVM()
{
    JSC::VM* vm = JSC::VMGroup::currentVM();
    return vm && vm->isThreadVM() && vm->groupMember()->thread && vm->group()->isRunning(*vm) && JSC::ThreadScheduler::hasOtherThreads(*vm) ? vm : nullptr;
}

#if !OS(WINDOWS)
// A program can close the descriptor, and get its number for something that is never writable.
static bool canHaveReader(int fd)
{
    struct stat status;
    if (fstat(fd, &status) || (fcntl(fd, F_GETFL) & O_ACCMODE) == O_RDONLY)
        return false;
    struct sockaddr_storage peer;
    socklen_t length = sizeof(peer);
    return S_ISFIFO(status.st_mode) || isatty(fd) || !getpeername(fd, reinterpret_cast<struct sockaddr*>(&peer), &length);
}
#endif

extern "C" bool Bun__SharedStandardOutput__isFull()
{
    for (int fd : { 1, 2 }) {
        auto& backlog = OutputBacklog::of(fd);
        unsigned count = backlog.startsAndEndsOfWrites.load();
        bool isInWrite = count % 2;
#if OS(WINDOWS)
        // Asking a synchronous pipe whether it has room would wait behind the write.
        if (isInWrite)
            return true;
#else
        // A reader in splice() blocks writes to a pipe that has room.
        if (isInWrite && backlog.startsAndEndsAtLastCheck.exchange(count) == count)
            return true;
        // poll() does not take a terminal on macOS.
        fd_set writable;
        FD_ZERO(&writable);
        FD_SET(fd, &writable);
        struct timeval noWait = {};
        if (!::select(fd + 1, nullptr, &writable, nullptr, &noWait) && canHaveReader(fd))
            return true;
#endif
    }
    return false;
}

extern "C" void Bun__SharedStandardOutput__runWriteOfFileSink(void* function, void (*call)(void*))
{
    auto write = [&] { call(function); };
    JSC::VM* vm = sharedVM();
    if (!vm || !tryWriteElsewhere(*vm, nullptr, write))
        JSC::BlockingScope::run(JSC::WhileBlocked::ChangeAnything, write);
}

// The function may be called on another native thread, while the other Threads of this VM run, or not at all if they are terminated.
static void withLockOfStream(int fd, const ScopedLambda<void()>& function)
{
    auto locked = [&] {
        Bun__ConsoleObject__lockStream(fd == 2);
        auto& count = OutputBacklog::of(fd).startsAndEndsOfWrites;
        ++count;
        function();
        ++count;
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

// Gives a full stderr one second at most. The process exits next.
extern "C" void Bun__SharedStandardOutput__writeLastWords(const char* bytes, size_t length)
{
    std::span text { bytes, length };
#if OS(WINDOWS)
    auto* isWritten = new BinarySemaphore;
    auto write = [=] {
        writeToStandardDescriptor(2, text);
        isWritten->signal();
    };
    if (WTF::Thread::tryCreate("Standard output"_s, WTF::move(write)))
        isWritten->waitFor(1_s);
#else
    struct stat status;
    if (fstat(2, &status))
        return;
    if (!S_ISFIFO(status.st_mode) && !S_ISSOCK(status.st_mode)) {
        // A terminal has no other way to write without waiting.
        int flags = fcntl(2, F_GETFL);
        fcntl(2, F_SETFL, flags | O_NONBLOCK);
        std::ignore = ::write(2, bytes, length);
        fcntl(2, F_SETFL, flags);
        return;
    }
    auto kind = S_ISSOCK(status.st_mode) ? StandardOutputKind::Socket : StandardOutputKind::Pipe;
    auto deadline = MonotonicTime::now() + 1_s;
    for (size_t written = 0; writeWhatFits(2, kind, text, written) == EAGAIN && MonotonicTime::now() < deadline;)
        WTF::sleep(1_ms);
#endif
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
