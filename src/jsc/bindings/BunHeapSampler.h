#pragma once

#include "root.h"

namespace Bun {

// False if the VM is being sampled already.
bool startSamplingHeap(JSC::VM&, size_t intervalBytes, unsigned stackDepth);
// The profile so far, in the format of a .heapprofile. Null if the VM is not being sampled.
WTF::String samplingHeapProfile(JSC::VM&);
void stopSamplingHeap(JSC::VM&);

JSC_DECLARE_HOST_FUNCTION(jsFunctionStartSamplingHeap);
JSC_DECLARE_HOST_FUNCTION(jsFunctionGetSamplingHeapProfile);
JSC_DECLARE_HOST_FUNCTION(jsFunctionStopSamplingHeap);

} // namespace Bun
