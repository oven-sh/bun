#pragma once

#include "config.h"
#include "ZigGlobalObject.h"
#include <wtf/PlatformCallingConventions.h>

namespace Bun {

JSC_DECLARE_HOST_FUNCTION(jsSetAsyncHooksEnabled);
JSC_DECLARE_HOST_FUNCTION(jsSetAsyncHooksSink);
JSC_DECLARE_HOST_FUNCTION(jsSetPromiseHooks);
JSC_DECLARE_HOST_FUNCTION(jsGetPromiseHooks);
JSC_DECLARE_HOST_FUNCTION(jsWatchCollectedResources);
JSC_DECLARE_HOST_FUNCTION(jsEnqueueUntrackedMicrotask);
void beginTrackingAsyncContexts(JSC::JSGlobalObject*);

class JSModuleGraph;

// Around the text of a file that the module loader runs. `graph`: the Bun.ModuleGraph whose file it is, if any.
class FileOfLoaderScope {
    WTF_MAKE_NONCOPYABLE(FileOfLoaderScope);

public:
    FileOfLoaderScope(Zig::GlobalObject*, JSModuleGraph* graph);
    ~FileOfLoaderScope();

private:
    bool m_wasInFileOfLoader;
};

void forgetAsyncContextOfLoadedFile();
// Keep in sync with internal/async_hooks.ts and VirtualMachine.rs.
enum class AsyncHooksEvent : uint8_t {
    TimeoutInit,
    ImmediateInit,
    TimeoutBefore,
    ImmediateBefore,
    TimerAfter,
    TimerDestroy,
    Microtask,
    SignalInit,
    SignalBefore,
    SignalAfter,
    SignalDestroy,
    // These answer the callback to keep in place of the one they are given.
    Argon2Request,
    CheckPrimeRequest,
    DeriveBitsRequest,
    KeyGenRequest,
    KeyPairGenRequest,
    PBKDF2Request,
    RandomBytesRequest,
    RandomPrimeRequest,
    ScryptRequest,
    SignRequest,
    HTTPIncomingMessageInit,
    HTTPClientRequestInit,
    WrapCallback,
    WrapDestroy,
    EntryPointStart,
    EntryPointEnd,
    UncaughtException,
    UncaughtExceptionHandled,
    UncaughtExceptionUnhandled,
    BeforeExit,
    MessagePortInit,
    MessagePortBefore,
    MessagePortDestroy,
    RejectionBefore,
    RejectionAfter,
    ManyResourcesCollected,
    // The result of ScriptStart is the argument of ScriptTerminated.
    ScriptStart,
    ScriptTerminated,
};

// Leaves no exception but a termination, for which it answers an empty value.
JSC::JSValue emitAsyncHooksEventSlow(Zig::GlobalObject*, AsyncHooksEvent, JSC::JSValue, JSC::JSValue second = JSC::jsUndefined());

// Empty while node:async_hooks tracks no resources.
ALWAYS_INLINE JSC::JSValue emitAsyncHooksEvent(Zig::GlobalObject* globalObject, AsyncHooksEvent event, JSC::JSValue value = JSC::jsUndefined())
{
    if (!globalObject->diagnosticsHook(DiagnosticsHook::AsyncHooks)) [[likely]]
        return {};
    return emitAsyncHooksEventSlow(globalObject, event, value);
}

}
