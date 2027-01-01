#pragma once

#include "root.h"
#include "Bindgen/OwningThread.h"
#include <JavaScriptCore/ThreadLocks.h>

namespace Bun {

// RefCounted, for what JavaScript threads share. Without them the count is not atomic.
template<typename T>
class SharedRefCounted {
    WTF_MAKE_NONCOPYABLE(SharedRefCounted);
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(SharedRefCounted);

public:
    void ref() const
    {
        if (JSC::threadsEnabled()) [[unlikely]]
            __atomic_fetch_add(&m_refCount, 1, __ATOMIC_RELAXED);
        else
            ++m_refCount;
    }

    void deref() const
    {
        if (!(JSC::threadsEnabled() ? __atomic_sub_fetch(&m_refCount, 1, __ATOMIC_ACQ_REL) : --m_refCount))
            delete static_cast<const T*>(this);
    }

    uint32_t refCount() const { return __atomic_load_n(&m_refCount, __ATOMIC_RELAXED); }
    bool hasOneRef() const { return refCount() == 1; }

protected:
    SharedRefCounted() = default;
    ~SharedRefCounted() = default;

private:
    mutable uint32_t m_refCount { 1 };
};

// The lock is not the wrapper's, because iterators and native code get here without one.
template<typename T>
class SharedNative : public SharedRefCounted<T> {
public:
    const JSC::SharedStateLock& threadLock() const { return m_threadLock; }

private:
    JSC::SharedStateLock m_threadLock;
};

class NativeLocker : JSC::SharedStateLocker {
public:
    template<typename T>
    ALWAYS_INLINE explicit NativeLocker(const T& native)
        : SharedStateLocker(native.threadLock())
    {
    }

    using SharedStateLocker::unlockEarly;
};

// Locks what a WebIDL wrapper wraps, if that has a lock.
template<typename Wrapper>
ALWAYS_INLINE auto lockWrapped(Wrapper& wrapper)
{
    if constexpr (requires { wrapper.wrapped().threadLock(); })
        return NativeLocker { wrapper.wrapped() };
    else
        return nullptr;
}

using Bindgen::belongsToAnotherThread;
using Bindgen::isInHeapOfAnotherVM;

ALWAYS_INLINE bool isSpawnedThread(JSC::VM& vm)
{
    return JSC::threadsEnabled() && vm.isThreadVM();
}

bool hasSpawnedThreadsSlow();

// Whether two passes over the bytes of a buffer or a view can see different values.
template<typename Buffer>
ALWAYS_INLINE bool hasRacyBytes(Buffer* buffer)
{
    return buffer->isShared() || (JSC::threadsEnabled() && hasSpawnedThreadsSlow());
}

bool throwIfOfAnotherThreadSlow(JSC::JSGlobalObject*, JSC::JSValue);
bool throwIfSpawnedThreadSlow(JSC::JSGlobalObject*, ASCIILiteral what);

// These return true if they have thrown a ConcurrentAccessError. A primitive, or the empty value, belongs to every thread.
[[nodiscard]] ALWAYS_INLINE bool throwIfOfAnotherThread(JSC::JSGlobalObject* globalObject, JSC::JSValue value)
{
    return JSC::threadsEnabled() && throwIfOfAnotherThreadSlow(globalObject, value);
}

[[nodiscard]] ALWAYS_INLINE bool throwIfSpawnedThread(JSC::JSGlobalObject* globalObject, ASCIILiteral what)
{
    return JSC::threadsEnabled() && throwIfSpawnedThreadSlow(globalObject, what);
}

// Bindgen::takeOwnership(), of a cell that postToThreadOf() may be given.
void markAsOfThisThread(JSC::JSGlobalObject*, JSC::JSCell*);
void postToThreadOf(JSC::JSCell*, WTF::Function<void()>&&);
// Also from a native thread that has no VM.
void postToOwner(Bindgen::Owner, WTF::Function<void()>&&);

// Makes the same call again, from a task of the thread that made the cell. Gives a promise for the result.
JSC::EncodedJSValue repeatCallOnThreadOf(JSC::JSCell*, JSC::JSGlobalObject*, JSC::CallFrame*);
void callOnThreadOf(JSC::JSCell*, JSC::JSGlobalObject*, JSC::JSObject* callee, JSC::JSValue thisValue, const JSC::ArgList&, JSC::JSPromise* result);

// A finalizer runs on the thread whose heap has the cell. For a cell of another thread this gives one of this thread's, which
// dies with it.
JSC::JSCell* standInOnThisThreadSlow(JSC::JSGlobalObject*, JSC::JSCell*);
JSC::JSCell* cellOfStandInSlow(JSC::JSCell*);
ALWAYS_INLINE JSC::JSCell* standInOnThisThread(JSC::JSGlobalObject* globalObject, JSC::JSCell* cell)
{
    return JSC::threadsEnabled() ? standInOnThisThreadSlow(globalObject, cell) : cell;
}

ALWAYS_INLINE JSC::JSCell* cellOfStandIn(JSC::JSCell* cell)
{
    return JSC::threadsEnabled() ? cellOfStandInSlow(cell) : cell;
}

} // namespace Bun
