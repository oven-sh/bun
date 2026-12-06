#pragma once

#include "root.h"
#include <JavaScriptCore/JSCJSValue.h>

namespace Zig {
class GlobalObject;
}

namespace Bun {

class NodeVMGlobalObject;

void inspectorDidCreateVMContext(NodeVMGlobalObject*);
void inspectorWillRunInVMContext(NodeVMGlobalObject*, JSC::SourceID);
void inspectorDidDestroyVMContext(JSC::VM&, unsigned identifier);

extern std::atomic<bool> mayPauseOnNextModule;
void inspectorWillEvaluateModule(JSC::JSGlobalObject*, JSC::JSValue moduleRecord);
void inspectorWillRunEntryPointScript(JSC::JSGlobalObject*);

void interruptForInspectorMessages(JSC::VM&);

// Sessions with another thread: internal/inspector/cdp.ts
JSC::JSValue createInspectorThreadsBinding(Zig::GlobalObject*);

// node:inspector's inspector.open() / close() / waitForDebugger(), backed by
// the debugger-thread WebSocket server in src/js/internal/debugger.ts.
JSC_DECLARE_HOST_FUNCTION(jsFunction_openNodeInspector);
JSC_DECLARE_HOST_FUNCTION(jsFunction_waitForNodeInspectorConnection);
JSC_DECLARE_HOST_FUNCTION(jsFunction_postNodeInspectorControl);
JSC_DECLARE_HOST_FUNCTION(jsFunction_closeNodeInspector);
JSC_DECLARE_HOST_FUNCTION(jsFunction_dispatchInProcessInspectorMessage);
JSC_DECLARE_HOST_FUNCTION(jsFunction_drainInProcessInspectorMessages);
JSC_DECLARE_HOST_FUNCTION(jsFunction_disconnectInProcessInspector);
JSC_DECLARE_HOST_FUNCTION(jsFunction_getNodeInspectorUrl);
bool isNodeInspectorListening(JSC::JSGlobalObject*);

// The methods of node:inspector's `inspector.console`, mirrored by
// InspectorConsoleMethod in src/js/node/inspector.ts. Keep both in sync.
enum class InspectorConsoleMethod : uint32_t {
    Log = 0,
    Info,
    Debug,
    Warn,
    Error,
    Dir,
    DirXML,
    Table,
    Trace,
    Clear,
    Assert,
    Group,
    GroupCollapsed,
    GroupEnd,
    Count,
    CountReset,
    Profile,
    ProfileEnd,
    Time,
    TimeLog,
    TimeEnd,
    TimeStamp,
};
static constexpr uint32_t kLastInspectorConsoleMethod = static_cast<uint32_t>(InspectorConsoleMethod::TimeStamp);

JSC_DECLARE_HOST_FUNCTION(jsFunction_inspectorConsoleCall);
JSC_DECLARE_HOST_FUNCTION(jsFunction_isInspectable);
JSC_DECLARE_HOST_FUNCTION(jsFunction_noteInspectorAsyncTask);

} // namespace Bun
