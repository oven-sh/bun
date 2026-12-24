// For fileReader.js, and for sharing the stream of stdin with the engine.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include "GeneratedBlob.h"
#include "BunProcess.h"
#include "streams/JSReadableStream.h"
#include "streams/JSReadableStreamDefaultController.h"
#include "streams/WebStreamsInternals.h"
#include "ZigGlobalObject.h"
#include <fcntl.h>
#include <poll.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/uio.h>

namespace Bun::StaticTier::Natives::Input {

extern "C" int open_as_nonblocking_tty(int fd, int mode);

// A descriptor of its own for a standard stream, which the program may close.
static int openInput(int standard)
{
    int fd = isatty(standard) ? open_as_nonblocking_tty(standard, O_RDONLY) : -1;
    return fd >= 0 ? fd : std::max(fcntl(standard, F_DUPFD_CLOEXEC, 3), standard);
}
// An errno, its mode and its size.
static List statusOfInput(int fd)
{
    struct stat status {};
    return { fstat(fd, &status) ? -errno : 0, status.st_mode, status.st_size };
}
static bool isNonblocking(int fd) { return fcntl(fd, F_GETFL) & O_NONBLOCK; }
// Zero if a read would have to wait.
static int inputEvents(int fd)
{
    pollfd now { fd, POLLIN, 0 };
    return checked([&] { return poll(&now, 1, 0); }) == 1 ? now.revents : 0;
}
// The number of bytes, or an errno.
static int queuedInput(int fd)
{
    int count = 0;
    return ioctl(fd, FIONREAD, &count) ? -errno : count;
}
// Only a file has a position.
static int64_t readInto(int fd, Bytes room, double position, bool isSocket)
{
    if (position >= 0)
        return checked([&] { return pread(fd, room.data(), room.size(), position); });
    if (isSocket)
        return checked([&] { return recv(fd, room.data(), room.size(), MSG_DONTWAIT); });
    // Another process may have taken what was announced.
    iovec whole { room.data(), room.size() };
    int64_t count = checked([&] { return syscall(SYS_preadv2, fd, &whole, 1, -1l, -1l, RWF_NOWAIT); });
    if (count == -ENOTSUP || count == -ENOSYS || count == -EPERM || count == -EACCES || count == -EINVAL)
        return checked([&] { return read(fd, room.data(), room.size()); });
    return count;
}

// For reads that are short, or whose size is not known. Most of it is seldom touched. In the heap, all of it would count as live.
constexpr size_t spareSize = 256 << 10, usualPipe = 64 << 10;
static uint8_t* spare;
static size_t untakenSize;
Bytes untaken() { return { spare, untakenSize }; }
void dropUntaken()
{
    if (std::exchange(untakenSize, 0) > usualPipe)
        madvise(spare, spareSize, MADV_DONTNEED);
}
// Without room, "takeInput" has to fetch the bytes.
static int64_t readInput(int fd, Bytes room, size_t most, double position, bool isSocket)
{
    if (!room.empty())
        return readInto(fd, room.first(std::min(most, room.size())), position, isSocket);
    if (!spare) {
        void* pages = mmap(nullptr, spareSize, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
        if (pages == MAP_FAILED)
            return -errno;
        // It might be joined to a neighbor.
        madvise(pages, spareSize, MADV_NOHUGEPAGE);
        spare = static_cast<uint8_t*>(pages);
    }
    int64_t count = readInto(fd, { spare, std::min(most, spareSize) }, position, isSocket);
    untakenSize = std::max<int64_t>(count, 0);
    return count;
}

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(openInput), STATIC_NATIVE(statusOfInput), STATIC_NATIVE(isNonblocking), STATIC_NATIVE(inputEvents), STATIC_NATIVE(queuedInput), STATIC_NATIVE(readInput) };
    return natives;
}

JSC::JSValue claim(JSC::JSGlobalObject* realm)
{
    auto& vm = realm->vm();
    auto* process = defaultGlobalObject(realm)->processObject();
    auto name = JSC::Identifier::fromString(vm, "stdin"_s);
    if (JSC::JSValue made = process->getDirect(vm, name))
        return made.isObject() ? made : JSC::jsUndefined();
    // Even a definition of the property would make the stream first.
    process->putDirect(vm, name, JSC::jsUndefined());
    return JSC::jsUndefined();
}

JSC::JSValue lend(JSC::JSGlobalObject* realm, JSC::JSValue getStream)
{
    auto* global = defaultGlobalObject(realm);
    auto* blob = downcast<Bindgen::Generated::JSBlob>(global->m_bunStdin.getInitializedOnMainThread(global));
    if (JSC::JSValue made = blob->m_stream.get()) {
        if (auto* stream = dynamicDowncast<WebCore::JSReadableStream>(made))
            stream->m_isStaticInput = true;
        return made.isCallable() ? JSC::jsUndefined() : made;
    }
    blob->m_stream.set(realm->vm(), blob, getStream);
    return JSC::jsUndefined();
}

JSC::JSValue handleOf(JSC::JSValue value)
{
    auto* stream = dynamicDowncast<WebCore::JSReadableStream>(value);
    return (stream ? stream->nativePtrForJS() : JSC::JSValue()) ?: JSC::jsUndefined();
}

JSC::JSValue continueStream(JSC::JSGlobalObject* realm, JSC::CallFrame* frame)
{
    auto scope = DECLARE_THROW_SCOPE(realm->vm());
    auto* stream = dynamicDowncast<WebCore::JSReadableStream>(frame->argument(0));
    if (!stream)
        return JSC::throwTypeError(realm, scope), JSC::JSValue();
    stream->m_disturbed = frame->argument(1).isTrue();
    stream->m_isStaticInput = true;
    for (size_t n = 2; n < frame->argumentCount() && stream->m_controllerKind == WebStreams::ControllerKind::Default; n++) {
        auto* controller = uncheckedDowncast<WebCore::JSReadableStreamDefaultController>(stream->m_controller.get());
        WebStreams::readableStreamDefaultControllerEnqueue(realm, controller, frame->argument(n));
        RETURN_IF_EXCEPTION(scope, {});
    }
    return handleOf(stream);
}

} // namespace Bun::StaticTier::Natives::Input

#endif
