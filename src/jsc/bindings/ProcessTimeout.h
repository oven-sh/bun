#pragma once

#include "root.h"

#include "GeneratedDomContext.h"

namespace Zig {
class GlobalObject;
}

namespace Bun {

struct RunningWorker {
    WebCore::ScriptExecutionContextIdentifier context;
    WTF::String name;
    bool keepsParentAlive;
};
// Those that this thread has started.
Vector<RunningWorker> runningWorkers(Zig::GlobalObject*);

bool hasProcessTimeout();
void handleProcessTimeoutIfExpired(JSC::VM&);
bool didWorkerRespondToProcessTimeout(WebCore::ScriptExecutionContextIdentifier);
void writeReportOfProcessTimeout(Zig::GlobalObject*, const WTF::String& stack);

}
