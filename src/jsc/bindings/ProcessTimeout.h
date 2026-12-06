#pragma once

#include "root.h"

#include "ScriptExecutionContext.h"

namespace Zig {
class GlobalObject;
}

namespace Bun {

// --process-timeout
bool hasProcessTimeout();
void handleProcessTimeoutIfExpired(JSC::VM&);
bool didWorkerRespondToProcessTimeout(WebCore::ScriptExecutionContextIdentifier);
void writeReportOfProcessTimeout(Zig::GlobalObject*, const WTF::String& stack);

}
