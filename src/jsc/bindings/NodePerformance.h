#pragma once

#include "root.h"

namespace Bun {

// Started as `node`: adds nodeTiming, timerify and eventLoopUtilization, which load internal/perf/performance when first read.
void finishPerformancePrototype(JSC::VM&, JSC::JSObject* prototype);

} // namespace Bun
