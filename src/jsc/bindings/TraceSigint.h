#pragma once

#include "root.h"

namespace Bun {

void handleTracedSigint(JSC::VM&);
void stopTracingSigint();
#if !OS(WINDOWS)
void resumeTracingSigint();
#endif
JSC_DECLARE_HOST_FUNCTION(jsFunctionSetTraceSigint);

}
