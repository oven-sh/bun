#pragma once

#include "root.h"

namespace Bun {

// Adds nodeTiming, timerify and eventLoopUtilization, which load internal/perf/performance when first read.
void finishPerformancePrototype(JSC::VM&, JSC::JSObject* prototype);

// The formatter leaves these out, so printing `performance` needs no module in a compiled or trimmed executable.
bool isUnloadedPerformanceMember(const JSC::PropertySlot&);

} // namespace Bun
