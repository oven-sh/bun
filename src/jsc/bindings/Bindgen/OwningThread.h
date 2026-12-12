#pragma once

#include "root.h"
#include <JavaScriptCore/JSCell.h>
#include <JavaScriptCore/NativeFunction.h>

// "Threads" in docs/project/bindgen.mdx.
namespace Bun::Bindgen {

enum class Threads : uint8_t {
    Owner,
    Locked,
    Claimed,
    Any,
};

JSC_THREADS_CALL bool belongsToAnotherThreadSlow(const JSC::JSCell*);
JSC_THREADS_CALL JSC::JSCell* forThisThreadSlow(JSC::JSCell*);

// A cell belongs to the thread that allocated it, which is also the one that destroys it.
ALWAYS_INLINE bool belongsToAnotherThread(const JSC::JSCell* cell)
{
    if (JSC::threadsEnabled()) [[unlikely]]
        return belongsToAnotherThreadSlow(cell);
    return false;
}

// Whether this thread may use the object. If it is another thread's and has a stand-in, the pointer becomes that.
template<typename T>
ALWAYS_INLINE bool useOnThisThread(T*& object)
{
    if (!JSC::threadsEnabled()) [[likely]]
        return true;
    JSC::JSCell* usable = forThisThreadSlow(object);
    if (usable)
        object = static_cast<T*>(usable);
    return usable;
}

// useOnThisThread() for a "claimed" class. The caller holds the lock of the object.
template<typename T>
ALWAYS_INLINE bool useClaimable(T*& object, bool claims)
{
    if (!JSC::threadsEnabled()) [[likely]]
        return true;
    JSC::JSValue owned = object->ownedForm(claims);
    if (!owned)
        return true;
    object = static_cast<T*>(owned.asCell());
    return !belongsToAnotherThreadSlow(object);
}

// In place of JSC::CellLocker, for a class with ownLock.
class OwnLocker : public JSC::ThreadLocker {
public:
    template<typename JSClass>
    ALWAYS_INLINE explicit OwnLocker(JSClass* object)
    {
        if (JSC::threadsEnabled()) [[unlikely]]
            m_word = &lock(object);
    }

private:
    template<typename JSClass>
    JSC_THREADS_CALL static JSC::ThreadLocks::Word& lock(JSClass* object)
    {
        auto& word = object->ownLock().word();
        JSC::ThreadLocks::lock(word, JSC::ThreadLocks::Kind::Engine);
        return word;
    }
};

JSC::EncodedJSValue throwBelongsToAnotherThread(JSC::JSGlobalObject*, const JSC::JSCell*);

// The thread of the cell calls the method on it. This thread stays alive for the promise, and settles it.
JSC::EncodedJSValue forwardToOwningThread(JSC::JSGlobalObject*, JSC::JSCell*, JSC::NativeFunction method);

// Null if it is no instance. If it is another thread's, this also throws.
template<typename JSClass>
ALWAYS_INLINE JSClass* instanceArgument(JSC::JSGlobalObject& globalObject, JSC::JSValue value)
{
    auto* object = dynamicDowncast<JSClass>(value);
    if (!object || !JSC::threadsEnabled()) [[likely]]
        return object;

    bool isUsable = true;
    if constexpr (JSClass::threads == Threads::Owner)
        isUsable = useOnThisThread(object);
    else if constexpr (JSClass::threads == Threads::Claimed) {
        JSC::CellLocker locker { object };
        isUsable = useClaimable(object, true);
    }
    if (isUsable)
        return object;
    throwBelongsToAnotherThread(&globalObject, object);
    return nullptr;
}

}
