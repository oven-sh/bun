// For runtime/system/{mailbox,threadPorts,workers,inWorker,sharedBuffers}.js.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include "BunSignalActions.h"
#include <poll.h>
#include <charconv>
#include <sys/eventfd.h>
#include <sys/resource.h>

#include "StaticWorkers.h"

namespace Bun::StaticTier::Natives::Threads {

// As "atomically" in services.h, for 64 bits. It leaves the old value in the first of the two operands.
static void wideAtomically(uint32_t handle, size_t offset, unsigned operation, Bytes operands)
{
    Bytes block = sharedBlock(handle);
    uint64_t given[2];
    if (offset >= block.size() || offset % 8 || operands.size() != sizeof given)
        return;
    memcpy(given, operands.data(), sizeof given);
    auto& place = *reinterpret_cast<std::atomic<uint64_t>*>(&block[offset]);
    uint64_t old = [&, x = given[0]]() mutable {
        switch (operation) {
        case 0:
            return place.load();
        case 1:
        case 2:
            return place.exchange(x);
        case 3:
            return place.compare_exchange_strong(x, given[1]), x;
        case 4:
            return place.fetch_add(x);
        case 5:
            return place.fetch_sub(x);
        case 6:
            return place.fetch_and(x);
        case 7:
            return place.fetch_or(x);
        }
        return place.fetch_xor(x);
    }();
    memcpy(operands.data(), &old, sizeof old);
}

// Its argument cannot be collected before this call.
static void keepAlive() {}

// The library only calls these if there is an arena.
#define ARENA_NATIVE(name)                                 \
    Native                                                 \
    {                                                      \
        #name, [](Arguments given) { RELEASE_ASSERT(shared); Busy busy; return callNative(name, given); }, kindOfResult(name) \
    }

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(threadRole), STATIC_NATIVE(wideAtomically), STATIC_NATIVE(keepAlive), ARENA_NATIVE(noticeDescriptor), ARENA_NATIVE(takeNotices), ARENA_NATIVE(newPorts),
        ARENA_NATIVE(listenToPort), ARENA_NATIVE(endDrain), ARENA_NATIVE(hasMessage), ARENA_NATIVE(countMessages), ARENA_NATIVE(howOtherIsClosed), ARENA_NATIVE(attachToDraft),
        ARENA_NATIVE(draftHasPortOf), ARENA_NATIVE(sendDraft), ARENA_NATIVE(openMessage), ARENA_NATIVE(closeMessage), ARENA_NATIVE(takeAttachment),
        ARENA_NATIVE(subscribeToChannel), ARENA_NATIVE(broadcastDraft), ARENA_NATIVE(newSharedBlock), ARENA_NATIVE(sizeOfSharedBlock), ARENA_NATIVE(numberOfSharedBlock),
        ARENA_NATIVE(waitForNotify), ARENA_NATIVE(listenForNotify), ARENA_NATIVE(wasNotified), ARENA_NATIVE(notifyWaiters), ARENA_NATIVE(closeHandle),
        ARENA_NATIVE(newThreadId), ARENA_NATIVE(startWorker), ARENA_NATIVE(stopWorker), ARENA_NATIVE(endingOfWorker), ARENA_NATIVE(beginWorker), ARENA_NATIVE(refuseToStop) };
    return natives;
}

void closeSharedBlock(uint32_t handle)
{
    Busy busy;
    closeHandle(handle, Closed::ByRequest);
}

} // namespace Bun::StaticTier::Natives::Threads

#endif
