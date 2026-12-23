#include "NodeWASI.h"

#include <JavaScriptCore/JSTypedArrays.h>
#include <JavaScriptCore/JSGenericTypedArrayViewInlines.h>

#if !OS(WINDOWS)
#include <errno.h>
#include <poll.h>
#endif

namespace Bun {

using namespace JSC;

// pollFileDescriptors() in node/wasi.ts. Returns how many are ready, 0 after a timeout or a signal, -1 after an error.
JSC_DEFINE_HOST_FUNCTION(jsFunctionWASIPoll, (JSGlobalObject*, CallFrame* callFrame))
{
#if OS(WINDOWS)
    UNUSED_PARAM(callFrame);
    return JSValue::encode(jsNumber(-1));
#else
    auto* view = dynamicDowncast<JSInt32Array>(callFrame->argument(0));
    if (!view || !callFrame->argument(1).isInt32AsAnyInt())
        return JSValue::encode(jsNumber(-1));
    auto pairs = view->typedSpan();
    int timeout = callFrame->argument(1).asInt32AsAnyInt();

#if defined(POLLRDHUP)
    constexpr short peerClosed = POLLRDHUP;
#else
    constexpr short peerClosed = 0;
#endif

    Vector<struct pollfd, 8> fds;
    fds.reserveInitialCapacity(pairs.size() / 2);
    for (size_t i = 0; i + 1 < pairs.size(); i += 2)
        fds.append({ pairs[i], static_cast<short>((pairs[i + 1] ? POLLOUT : POLLIN) | peerClosed), 0 });

    int count = poll(fds.mutableSpan().data(), fds.size(), timeout);
    if (count < 0 && errno == EINTR)
        count = 0;

    for (size_t i = 0; i < fds.size(); i++) {
        short events = count > 0 ? fds[i].revents : 0;
        pairs[i * 2 + 1] = (events ? 1 : 0) | (events & (POLLHUP | peerClosed) ? 2 : 0) | (events & POLLERR ? 4 : 0) | (events & POLLNVAL ? 8 : 0);
    }
    return JSValue::encode(jsNumber(count));
#endif
}

} // namespace Bun
