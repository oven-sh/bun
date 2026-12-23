#pragma once

#include <cstdint>

namespace Bun {

// The functions of node:diagnostics_channel that native code publishes through. A realm has one only while somebody is subscribed to
// a channel behind it: see Zig::GlobalObject::diagnosticsHook().
enum class DiagnosticsHook : uint8_t {
    ConsoleLog,
    ConsoleInfo,
    ConsoleDebug,
    ConsoleWarn,
    ConsoleError,
    ModuleRequire,
    ModuleImport,
    ProcessExecve,
    SqliteQuery,
    Request,
    WebSocket,
    // Of node:async_hooks, from when it tracks resources: see NodeAsyncHooks.h.
    AsyncHooks,
    CollectedAsyncResources,
    DestroyCollectedAsyncResources,
    Count,
};

}
