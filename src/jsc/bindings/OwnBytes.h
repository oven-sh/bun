#pragma once

#include "root.h"

#include <JavaScriptCore/ArrayBuffer.h>

namespace Bun {

// Adopts the reference.
JSC::ArrayBufferDestructorFunction deferToLastReference(SharedTask<void(void*)>&);

// For bytes that Bun has allocated. With threads, a native call keeps them past a detach by holding their destructor.
// Not for a user's deallocator or finalizer, which that call may be waiting for.
ALWAYS_INLINE JSC::ArrayBufferDestructorFunction destructorForOwnBytes(Ref<SharedTask<void(void*)>>&& freeOnAnyThread)
{
    if (JSC::threadsEnabled()) [[unlikely]]
        return deferToLastReference(freeOnAnyThread.leakRef());
    return WTF::move(freeOnAnyThread);
}

} // namespace Bun
