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
#include <sys/epoll.h>
#include <sys/ioctl.h>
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
// Bun's loop takes one reader of a standard descriptor, and fails the next. Here the readers have copies, and the engine has a loop of its own.
static std::array<bool, 3> isReserved;
static int pollerOfEngine = -1;
static bool reserveInEngine(int standard)
{
    // That ignores an event with no data.
    epoll_event event { EPOLLONESHOT, {} };
    return pollerOfEngine < 0 || !epoll_ctl(pollerOfEngine, EPOLL_CTL_ADD, standard, &event) || errno != EEXIST;
}
// False if a reader of either tier waits for it.
static bool reserveInput(int standard)
{
    return !isReserved.at(standard) && (isReserved[standard] = reserveInEngine(standard));
}
static void releaseInput(int standard)
{
    isReserved.at(standard) = false;
    if (pollerOfEngine >= 0)
        epoll_ctl(pollerOfEngine, EPOLL_CTL_DEL, standard, nullptr);
}
void shareReservations(int poller)
{
    pollerOfEngine = poller;
    for (int standard = 0; standard < 3; standard++) {
        if (isReserved[standard])
            reserveInEngine(standard);
    }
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
static int64_t readInput(int fd, Bytes room, size_t most, double position, bool isSocket)
{
    room = room.first(std::min(most, room.size()));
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

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(openInput), STATIC_NATIVE(reserveInput), STATIC_NATIVE(releaseInput), STATIC_NATIVE(statusOfInput), STATIC_NATIVE(isNonblocking), STATIC_NATIVE(inputEvents), STATIC_NATIVE(queuedInput), STATIC_NATIVE(readInput) };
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
    if (JSC::JSValue made = blob->m_stream.get())
        return made.isCallable() ? JSC::jsUndefined() : made;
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
    for (size_t n = 2; n < frame->argumentCount() && stream->m_controllerKind == WebStreams::ControllerKind::Default; n++) {
        auto* controller = uncheckedDowncast<WebCore::JSReadableStreamDefaultController>(stream->m_controller.get());
        WebStreams::readableStreamDefaultControllerEnqueue(realm, controller, frame->argument(n));
        RETURN_IF_EXCEPTION(scope, {});
    }
    return handleOf(stream);
}

} // namespace Bun::StaticTier::Natives::Input

#endif
