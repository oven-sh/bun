#pragma once

#include "root.h"

// The native half of src/js/internal/threads.ts.
namespace Bun {

// Whether it comes from the closing of an unref'd socket, at the end of a Thread. The main thread would have exited instead,
// so on a Thread it is never uncaught.
extern "C" bool Bun__JSThreads__isExcusedError(JSC::EncodedJSValue errorOrException);

JSC_DECLARE_HOST_FUNCTION(jsIsOnSpawnedThread);
JSC_DECLARE_HOST_FUNCTION(jsIsThreadEnding);
JSC_DECLARE_HOST_FUNCTION(jsExcuseError);
JSC_DECLARE_HOST_FUNCTION(jsIsOfAnotherThread);
JSC_DECLARE_HOST_FUNCTION(jsTakeOwnership);
JSC_DECLARE_HOST_FUNCTION(jsMarkAsOfThisThread);
JSC_DECLARE_HOST_FUNCTION(jsCallOnThreadOf);
JSC_DECLARE_HOST_FUNCTION(jsThrowConcurrentAccessError);
JSC_DECLARE_HOST_FUNCTION(jsBecomeOwner);
JSC_DECLARE_HOST_FUNCTION(jsIsAnyThreadExiting);
JSC_DECLARE_HOST_FUNCTION(jsShareOutputOfWorker);
JSC_DECLARE_HOST_FUNCTION(jsSendOutputOfWorker);
JSC_DECLARE_HOST_FUNCTION(jsSourceOfOpenedStream);
JSC_DECLARE_HOST_FUNCTION(jsUnrefStreamWhenOpened);
JSC_DECLARE_HOST_FUNCTION(jsCreateTickQueue);
JSC_DECLARE_HOST_FUNCTION(jsWillQueueFirstTick);
JSC_DECLARE_HOST_FUNCTION(jsAsyncContextOfMainThread);
JSC_DECLARE_HOST_FUNCTION(jsAsyncContextOfThisThread);
JSC_DECLARE_HOST_FUNCTION(jsThreadBehindStandIn);
JSC_DECLARE_HOST_FUNCTION(jsLockForBuiltinModule);
JSC_DECLARE_HOST_FUNCTION(jsUnlockForBuiltinModule);

}
