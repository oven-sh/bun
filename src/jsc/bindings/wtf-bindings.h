#pragma once

#include "root.h"
#include <wtf/FailureAction.h>
#include <wtf/text/ASCIIFastPath.h>

namespace JSC {
class VM;
}

namespace Bun {
size_t toISOString(JSC::VM& vm, double date, char buffer[64]);
}
