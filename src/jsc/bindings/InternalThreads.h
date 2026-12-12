#pragma once

#include "root.h"

// The native half of src/js/internal/threads.ts.
namespace Bun {

JSC_DECLARE_HOST_FUNCTION(jsFunctionIsOnSpawnedThread);
JSC_DECLARE_HOST_FUNCTION(jsFunctionIsOfAnotherThread);
JSC_DECLARE_HOST_FUNCTION(jsFunctionTakeOwnership);
JSC_DECLARE_HOST_FUNCTION(jsFunctionMarkAsOfThisThread);
JSC_DECLARE_HOST_FUNCTION(jsFunctionCallOnThreadOf);
JSC_DECLARE_HOST_FUNCTION(jsFunctionThrowConcurrentAccessError);
JSC_DECLARE_HOST_FUNCTION(jsFunctionBecomeOwner);
JSC_DECLARE_HOST_FUNCTION(jsFunctionCreateTickQueue);
JSC_DECLARE_HOST_FUNCTION(jsFunctionAsyncContextOfMainThread);
JSC_DECLARE_HOST_FUNCTION(jsFunctionAsyncContextOfThisThread);
JSC_DECLARE_HOST_FUNCTION(jsFunctionLockForBuiltinModule);
JSC_DECLARE_HOST_FUNCTION(jsFunctionUnlockForBuiltinModule);

}
