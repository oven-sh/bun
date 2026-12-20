#pragma once

#include "root.h"

namespace Bun {

// Adds nodeTiming, timerify and eventLoopUtilization, which load internal/perf/performance when first read.
void finishPerformancePrototype(JSC::VM&, JSC::JSObject* prototype);

// The formatter leaves these out until they are read or node:perf_hooks loads, so printing `performance` loads no module.
bool isUnloadedPerformanceMember(const JSC::PropertySlot&);

} // namespace Bun
