#include "root.h"
#include "BunClientData.h"

#include <atomic>

#include <JavaScriptCore/VM.h>
#include <JavaScriptCore/Heap.h>
#include <JavaScriptCore/VMGroup.h>

// bun_core::Timespec
struct TimeoutOfLoop {
    int64_t sec;
    int64_t nsec;
};
extern "C" bool Bun__JSThreads__tryWaitForLoop(void* _Nonnull loop, const TimeoutOfLoop* _Nullable timeout);

static NEVER_INLINE bool tryWaitForLoopOfThread(void* _Nonnull loop, long long waitNs)
{
    if (waitNs < 0)
        return Bun__JSThreads__tryWaitForLoop(loop, nullptr);
    TimeoutOfLoop wide { waitNs / 1000000000, waitNs % 1000000000 };
    return Bun__JSThreads__tryWaitForLoop(loop, &wide);
}

// Rust-side `AtomicI32` static (src/jsc/VirtualMachine.rs). Same layout as a plain
// int32_t, but Rust writes it (env parsing) while this thread reads it, so read
// it as an atomic rather than through a plain `int`.
extern "C" std::atomic<int32_t> Bun__defaultRemainingRunsUntilSkipReleaseAccess;

extern "C" size_t Bun__EventLoop__queuedTaskCount();

extern "C" void JSC__VM__sanitizeStack(JSC::VM* _Nonnull vm)
{
    JSC::sanitizeStackForVM(*vm);
}

static NEVER_INLINE void acquireHeapAccessWithThreads(JSC::VM& vm)
{
    vm.group()->acquireAccess(vm);
    // For spawnSync().
    JSC::BlockingScope::didCall(vm);
}

extern "C" void Bun__JSC_acquireHeapAccessAfterWait(JSC::VM* _Nonnull vm)
{
    if (JSC::threadsEnabled()) [[unlikely]]
        return acquireHeapAccessWithThreads(*vm);
    vm->heap.acquireAccess();
}

// `releasedHeapAccess` is set when this gave up
// heap access for the wait, in which case Bun__JSC_acquireHeapAccessAfterWait must run before anything touches the JS
// heap. It does that while an idle collection GarbageCollectionController requested is unfinished
// (JSVMClientData::idleCollectionsPending): a requested collection only advances at this thread's safepoints while this
// thread holds the collector's conn, and a parked thread has none; without access, the conn goes to the collector thread,
// which finishes the collection while this one sleeps.
//
// Returns whether a finalizer queued a task, in which case the wait must not block.
// `hasWaited` is set when this has done the waiting, for a Thread that shares its VM.
extern "C" bool Bun__JSC_onBeforeWait(JSC::VM* _Nonnull vm, int* _Nonnull releasedHeapAccess, void* _Nonnull loop, long long waitNs, bool* _Nonnull hasWaited)
{
    ASSERT(vm);
    const size_t queuedTasks = Bun__EventLoop__queuedTaskCount();
    // Any other thread can need a collection while this one sleeps.
    if (JSC::threadsEnabled()) [[unlikely]] {
        *hasWaited = tryWaitForLoopOfThread(loop, waitNs);
        if (!*hasWaited)
            *releasedHeapAccess = JSC::BlockingScope::enter() != nullptr;
        return Bun__EventLoop__queuedTaskCount() > queuedTasks;
    }
    const bool previouslyHadAccess = vm->heap.hasAccess();
    // sanity check for debug builds to ensure we're not doing a
    // use-after-free here
    ASSERT(vm->refCount() > 0);
    if (previouslyHadAccess) {

        // Releasing heap access is a balance between:
        // 1. CPU usage
        // 2. Memory usage
        //
        // Not releasing heap access causes benchmarks like
        // https://github.com/oven-sh/bun/pull/14885 to regress due to
        // finalizers not being called quickly enough.
        //
        // Releasing heap access too often causes high idle CPU usage.
        //
        // For the following code:
        // ```
        // setTimeout(() => {}, 10 * 1000)
        // ```
        //
        // command time -v when with defaultRemainingRunsUntilSkipReleaseAccess = 0:
        //
        //   Involuntary context switches: 605
        //
        // command time -v when with defaultRemainingRunsUntilSkipReleaseAccess = 5:
        //
        //   Involuntary context switches: 350
        //
        // command time -v when with defaultRemainingRunsUntilSkipReleaseAccess = 10:
        //
        //   Involuntary context switches: 241
        //
        // Also comapre the #14885 benchmark with different values.
        //
        // The idea here is if you entered JS "recently", running any
        // finalizers that might've been waiting to be run is a good idea.
        // But if you haven't, like if the process is just waiting on I/O
        // then don't bother.
        const int defaultRemainingRunsUntilSkipReleaseAccess = Bun__defaultRemainingRunsUntilSkipReleaseAccess.load(std::memory_order_relaxed);

        static thread_local int remainingRunsUntilSkipReleaseAccess = 0;

        // Note: usage of `didEnterVM` in JSC::VM conflicts with Options::validateDFGClobberize
        // We don't need to use that option, so it should be fine.
        if (vm->didEnterVM) {
            vm->didEnterVM = false;
            remainingRunsUntilSkipReleaseAccess = defaultRemainingRunsUntilSkipReleaseAccess;
        }

        if (remainingRunsUntilSkipReleaseAccess-- > 0) {
            // Constellation:
            // > If you are not moving a VM to the different thread, then you can aquire the access and do not need to release
            vm->heap.stopIfNecessary();
            vm->didEnterVM = false;
        }
    }
    if (previouslyHadAccess && WebCore::clientData(*vm)->idleCollectionsPending.load()) {
        // If the collector handed the conn back for a stop-the-world phase while this thread was awake, run that phase
        // now rather than at the next time JS happens to run; then park without access so the rest goes on without us.
        vm->heap.stopIfNecessary();
        vm->heap.releaseAccess();
        *releasedHeapAccess = 1;
    }
    return Bun__EventLoop__queuedTaskCount() > queuedTasks;
}
