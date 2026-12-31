#pragma once

#include "root.h"

JSC_DECLARE_HOST_FUNCTION(functionEsmNamespaceForCjs);

// The native half of src/js/internal/threads.ts.
namespace Bun {

// Whether it comes from the closing of an unref'd socket, at the end of a Thread. The main thread would have exited instead,
// so on that Thread it is never uncaught. Zero stands for the current thread.
extern "C" bool Bun__JSThreads__isExcusedError(JSC::EncodedJSValue errorOrException, uint64_t failedThreadID = 0);

// For the getter of a CustomValue, which no program can call by hand. Stores the value, unless another thread has changed the property.
// Returns what the getter should. That can be any value of the property, which its entry in the table of built-ins has to allow for.
enum class IsInStaticTable : bool { No,
    Yes };
JSC::JSValue defineIfStillLazy(JSC::JSObject* holder, JSC::PropertyName, JSC::JSValue, unsigned attributes, IsInStaticTable = IsInStaticTable::No);

// With threads, before it closes: a task is about to error it, for a signal of addAbortSignal() that another thread has aborted.
bool isAbortDueForWebStream(JSC::JSGlobalObject*, JSC::JSObject*);

void throwIfRestrictedToAnotherThread(JSC::JSGlobalObject*, JSC::JSObject*);

// For a setter that calls putDirect(), which does not ask whether another thread has restricted the object.
bool setUnlessRestricted(JSC::JSGlobalObject*, JSC::EncodedJSValue thisValue, JSC::EncodedJSValue, JSC::PropertyName, bool (*set)(JSC::JSGlobalObject*, JSC::EncodedJSValue, JSC::EncodedJSValue, JSC::PropertyName));

// Private globals, because the compiler keeps every export of a module that is passed to any other native function.
JSC_DECLARE_HOST_FUNCTION(jsHashOfProperty);
JSC_DECLARE_HOST_FUNCTION(jsDefineIfStillLazy);

JSC_DECLARE_HOST_FUNCTION(jsStoreIfEmpty);
JSC_DECLARE_HOST_FUNCTION(jsAddToRequireCacheIfAbsent);
JSC_DECLARE_HOST_FUNCTION(jsIsOnSpawnedThread);
JSC_DECLARE_HOST_FUNCTION(jsIsThreadEnding);
JSC_DECLARE_HOST_FUNCTION(jsExcuseError);
JSC_DECLARE_HOST_FUNCTION(jsIsOfAnotherThread);
JSC_DECLARE_HOST_FUNCTION(jsTakeOwnership);
JSC_DECLARE_HOST_FUNCTION(jsMarkAsOfThisThread);
JSC_DECLARE_HOST_FUNCTION(jsIsOfEndedThread);
JSC_DECLARE_HOST_FUNCTION(jsFollowSignal);
JSC_DECLARE_HOST_FUNCTION(jsIsAbortDue);
JSC_DECLARE_HOST_FUNCTION(jsCallOnThreadOf);
JSC_DECLARE_HOST_FUNCTION(jsThrowConcurrentAccessError);
JSC_DECLARE_HOST_FUNCTION(jsBecomeOwner);
JSC_DECLARE_HOST_FUNCTION(jsIsAnyThreadExiting);
JSC_DECLARE_HOST_FUNCTION(jsShareOutputOfWorker);
JSC_DECLARE_HOST_FUNCTION(jsSendOutputOfWorker);
JSC_DECLARE_HOST_FUNCTION(jsSourceOfOpenedStream);
JSC_DECLARE_HOST_FUNCTION(jsUnrefStreamWhenOpened);
JSC_DECLARE_HOST_FUNCTION(jsCreateTickQueue);
JSC_DECLARE_HOST_FUNCTION(jsAsyncContextOfMainThread);
JSC_DECLARE_HOST_FUNCTION(jsAsyncContextOfThisThread);
JSC_DECLARE_HOST_FUNCTION(jsThreadBehindStandIn);
JSC_DECLARE_HOST_FUNCTION(jsLockForBuiltinModule);
JSC_DECLARE_HOST_FUNCTION(jsUnlockForBuiltinModule);

}
