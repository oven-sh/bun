#pragma once

#include "root.h"
#include <JavaScriptCore/ArrayBuffer.h>

// The live external buffers of addons, by ArrayBuffer::destructorOfData(). Only with threads.
// Any cleanup hook or finalizer of a library can free their bytes, when the Threads have only been asked to end.
namespace Bun::AddonBuffers {

struct Owner {
    JSC::VM* vm { nullptr };
    const void* library { nullptr };
    bool operator==(const Owner&) const = default;
};

void add(const void* destructor, Owner);
void remove(const void* destructor);
bool hasAny(Owner);
bool mayThreadUse(Owner);

bool isForeignToThreadSlow(const JSC::ArrayBuffer&);
// On a Thread, a pin does not keep their bytes.
inline bool isForeignToThread(const JSC::ArrayBuffer& buffer)
{
    return JSC::threadsEnabled() && buffer.destructorOfData() && isForeignToThreadSlow(buffer);
}

}
