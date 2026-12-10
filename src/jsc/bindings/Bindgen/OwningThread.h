#pragma once

#include "root.h"
#include <JavaScriptCore/JSCell.h>

// "Threads" in docs/project/bindgen.mdx.
namespace Bun::Bindgen {

enum class Threads : uint8_t {
    Owner,
    Locked,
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

JSC::EncodedJSValue throwBelongsToAnotherThread(JSC::JSGlobalObject*, const JSC::JSCell*);

// Null if it is no instance. If it is another thread's, this also throws.
template<typename JSClass>
ALWAYS_INLINE JSClass* instanceArgument(JSC::JSGlobalObject& globalObject, JSC::JSValue value)
{
    static_assert(JSClass::threads != Threads::Locked, "No lock is held for an argument: take b.any and cast it");
    auto* object = dynamicDowncast<JSClass>(value);
    if (JSClass::threads == Threads::Owner && object && !useOnThisThread(object)) [[unlikely]] {
        throwBelongsToAnotherThread(&globalObject, object);
        return nullptr;
    }
    return object;
}

}
