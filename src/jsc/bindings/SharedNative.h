#pragma once

#include "root.h"
#include <JavaScriptCore/SideDataRepository.h>
#include <JavaScriptCore/Strong.h>
#include <JavaScriptCore/ThreadLocks.h>
#include <wtf/Deque.h>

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

ALWAYS_INLINE bool isOfOtherThread(JSC::VM& vm, const JSC::JSCell* cell)
{
    return JSC::threadsEnabled() && &cell->owningVM() != &vm;
}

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

bool throwIfOfOtherThreadSlow(JSC::JSGlobalObject*, const JSC::JSCell*, ASCIILiteral what);
bool throwIfSpawnedThreadSlow(JSC::JSGlobalObject*, ASCIILiteral what);

// Both return true if they have thrown a ConcurrentAccessError. The cell may be null.
[[nodiscard]] ALWAYS_INLINE bool throwIfOfOtherThread(JSC::JSGlobalObject* globalObject, const JSC::JSCell* cell, ASCIILiteral what)
{
    return JSC::threadsEnabled() && throwIfOfOtherThreadSlow(globalObject, cell, what);
}

[[nodiscard]] ALWAYS_INLINE bool throwIfSpawnedThread(JSC::JSGlobalObject* globalObject, ASCIILiteral what)
{
    return JSC::threadsEnabled() && throwIfSpawnedThreadSlow(globalObject, what);
}

void postToThreadOf(JSC::JSCell*, WTF::Function<void()>&&);

// Calls the function in a task of the thread that made the cell. Gives a promise for the result.
JSC::JSValue callOnThreadOf(JSC::JSCell*, JSC::JSGlobalObject*, JSC::JSObject* function, JSC::JSValue first, JSC::JSValue second);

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

class SecureContextCache;

// With threads, what a thread uses in place of a member of Zig::GlobalObject.
struct BindingsOfThread : JSC::SideDataRepository::SideData {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(BindingsOfThread);
    BindingsOfThread();
    ~BindingsOfThread();
    static BindingsOfThread& of(JSC::VM&);

    JSC::Strong<JSC::JSObject> subtleCrypto;
    JSC::Strong<JSC::JSObject> standIns;
    std::unique_ptr<SecureContextCache> secureContextCache;
    bool isInsideErrorPrepareStackTraceCallback { false };
    WTF::Deque<WTF::String> lentStrings;
};

// For characters that are handed to a caller without a reference, from an object that another thread can change as soon as it
// is unlocked. They stay valid until this thread has lent many more.
void keepLentStringSlow(const WTF::String&);
ALWAYS_INLINE void keepLentString(const WTF::String& string)
{
    if (JSC::threadsEnabled()) [[unlikely]]
        keepLentStringSlow(string);
}

} // namespace Bun
