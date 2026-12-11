#include "root.h"
#include "BunJSThreads.h"
#include "SharedStandardOutput.h"

#include "BindingsOfThread.h"
#include "EventLoopTask.h"
#include "helpers.h"
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/StrongInlines.h>
#include <JavaScriptCore/VMGroup.h>
#include <wtf/Condition.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/Scope.h>
#include <wtf/Threading.h>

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
        m_isAwaitedByOthers = !m_queue.isEmpty() && (m_isAwaitedByOthers || m_queue.last()->writer != output->writer || m_queue.last()->addressee != output->addressee);
        m_queue.append(WTF::move(output));
        if (!std::exchange(m_hasThread, true))
            WTF::Thread::create("Standard output"_s, [this, fd, kind] { run(fd, kind); })->detach();
        m_didChange.notifyAll();
    }

private:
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
            {
                Locker locker { m_lock };
                m_queue.removeFirst();
                m_didChange.notifyAll();
            }
            output->isDone = true;
            Bun__VmHandle__postTaskTo(output->writer.get(), output->addressee, new WebCore::EventLoopTask([fd](WebCore::ScriptExecutionContext&) {
                settleQueuedOutput(*JSC::VMGroup::currentVM(), fd);
            }));
        }
    }

    void waitForTurnOfWriter(QueuedOutput& output)
    {
        Locker locker { m_lock };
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

extern "C" void Bun__SharedStandardOutput__waitForBacklog(bool isStderr)
{
    OutputBacklog::of(isStderr ? 2 : 1).waitUntilEmpty();
}

void writeAllToSharedStandardError(std::span<const char> bytes)
{
    JSC::BlockingScope blocking;
    Bun__ConsoleObject__lockStream(true);
    auto unlock = makeScopeExit([] { Bun__ConsoleObject__unlockStream(true); });
    OutputBacklog::of(2).waitUntilEmpty();
    writeToStandardDescriptor(2, bytes);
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
    auto& unsettled = BindingsOfThread::ofEventLoop(vm).unsettledOutput[fd == 2];
    // `bun test --isolate` and ShadowRealm give a thread more than one realm.
    UnsettledOutput* previous = !unsettled.isEmpty() && unsettled.last().promise->realm() == globalObject ? &unsettled.last() : nullptr;
    RefPtr<QueuedOutput> queued;
    int error;
    {
        JSC::BlockingScope blocking;
        Bun__ConsoleObject__lockStream(fd == 2);
        auto unlock = makeScopeExit([&] { Bun__ConsoleObject__unlockStream(fd == 2); });
        size_t written = 0;
        error = backlog.isEmpty() ? writeWhatFits(fd, kind, bytes.span(), written) : EAGAIN;
        if (error == EAGAIN && !(previous && backlog.tryExtend(previous->output, bytes.subspan(written)))) {
            queued = adoptRef(new QueuedOutput);
            queued->bytes = WTF::move(bytes);
            queued->written = written;
            queued->writer = WebCore::clientData(vm)->vmHandle;
            queued->addressee = Bun__VmHandle__addressee(WebCore::clientData(vm)->bunVM);
            backlog.append(fd, kind, *queued);
        }
    }

    if (queued) {
        Bun__VmHandle__refKeepAliveOf(queued->writer.get(), queued->addressee, 1);
        auto* promise = JSC::JSPromise::create(vm, globalObject->promiseStructure());
        unsettled.append({ queued.releaseNonNull(), JSC::Strong<JSC::JSPromise>(vm, promise) });
        return promise;
    }
    if (error && error != EAGAIN)
        return fail(error);
    // Also for bytes that have been written: callbacks come in the order of their writes.
    return previous ? JSC::JSValue(previous->promise.get()) : JSC::jsNumber(data.size());
}

}
