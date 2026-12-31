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

// Each cell that becomes the current Thread's comes by here. Returns what names the owner: see js_threads/owners.rs.
uint64_t becomeOwner(JSC::VM&);
uint64_t becomeOwnerThatTakesTasks(JSC::VM&);
// Except for a cell that any thread can use in full. On another VM its maker is just such a thread.
uint64_t becomeOwnerThatMayMove(JSC::VM&);

struct Owner {
    JSC::VM& vm;
    // 0 stands for every Thread of the VM.
    uint64_t id;
};
Owner ownerOf(const JSC::JSCell*);
// For a cell of the engine. Does nothing if it has an owner, as all that the main thread has allocated do.
Owner takeOwnership(JSC::JSGlobalObject*, JSC::JSCell*);
bool isCurrentThread(JSC::VM&, Owner);
// The current thread reports the rejection of this promise, in place of the Thread that made it.
void takeOverRejection(JSC::JSObject* promise);
bool hasTakenOverRejection(JSC::JSObject* promise);

// See read_for_script() in abort_across_threads.rs.
JSC_THREADS_CALL uint16_t abortWindow(JSC::JSGlobalObject*);
JSC_THREADS_CALL uint16_t abortWindowIfInsideRead(JSC::JSGlobalObject*);
void didEndAsyncHold(JSC::VM&);
JSC::JSValue getWithoutDeliveringAbort(JSC::JSGlobalObject*, JSC::PropertySlot&, JSC::PropertyName);

// The cells of a heap are destroyed by whichever Thread has its VM.
JSC_THREADS_CALL bool isInHeapOfAnotherVMSlow(const JSC::JSCell*);
ALWAYS_INLINE bool isInHeapOfAnotherVM(const JSC::JSCell* cell)
{
    if (JSC::threadsEnabled()) [[unlikely]]
        return isInHeapOfAnotherVMSlow(cell);
    return false;
}

// An instance of one of Bun's classes belongs to the Thread that allocated it.
ALWAYS_INLINE bool belongsToAnotherThread(const JSC::JSCell* cell)
{
    if (JSC::threadsEnabled()) [[unlikely]]
        return belongsToAnotherThreadSlow(cell);
    return false;
}

namespace Generated {
class JSAbortSignal;
class JSPerformance;
class JSRedisClient;
}

// The classes of standInForInstance(), and those that could be their bases.
template<typename T>
constexpr bool mayHaveStandIn = !std::is_final_v<T> || std::is_same_v<T, Generated::JSAbortSignal> || std::is_same_v<T, Generated::JSPerformance> || std::is_same_v<T, Generated::JSRedisClient>;

// Whether this thread may use the object. If it is another thread's and has a stand-in, the pointer becomes that.
template<typename T>
ALWAYS_INLINE bool useOnThisThread(T*& object)
{
    if (!JSC::threadsEnabled()) [[likely]]
        return true;
    if constexpr (!mayHaveStandIn<T>)
        return !belongsToAnotherThreadSlow(object);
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
