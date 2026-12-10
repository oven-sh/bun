#pragma once

#include "root.h"
#include "headers-handwritten.h"

#include "JavaScriptCore/JSCInlines.h"
#include "BunClientData.h"
#include <JavaScriptCore/JSInternalFieldObjectImpl.h>

#include "ZigGlobalObject.h"

namespace Bun {
using namespace JSC;

class JSNextTickQueue : public JSC::JSInternalFieldObjectImpl<3> {
public:
    using Base = JSC::JSInternalFieldObjectImpl<3>;

    template<typename, JSC::SubspaceAccess mode> static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm);

    JS_EXPORT_PRIVATE static JSNextTickQueue* create(VM&, Structure*);
    static JSNextTickQueue* create(JSC::JSGlobalObject* globalObject);
    static Structure* createStructure(VM&, JSGlobalObject*, JSValue);

    // Null before the first use. A thread that `new Thread` started keeps its own next to its async context, and ends with it.
    static JSNextTickQueue* ofCurrentThread(Zig::GlobalObject* globalObject)
    {
        if (auto* state = globalObject->threadRealmState()) [[unlikely]]
            return ofSpawnedThread(*state);
        return globalObject->m_nextTickQueue.get();
    }
    static JSNextTickQueue* ofSpawnedThread(JSC::ThreadRealmState&);

    DECLARE_EXPORT_INFO;
    DECLARE_VISIT_CHILDREN;

    JSNextTickQueue(JSC::VM&, JSC::Structure*);
    void finishCreation(JSC::VM&);

    // Field 0 is the scheduled flag: 1 from process.nextTick(), 0 from processTicksAndRejections when the queue is empty. Another encoding of zero reads as not empty, which only costs a call into JS.
    bool isEmpty()
    {
        JSValue scheduled = internalField(0).get();
        return !scheduled || scheduled == jsNumber(0);
    }
    void drain(JSC::VM& vm, JSC::JSGlobalObject* globalObject);
    // Teardown: whatever was queued no longer runs (field 0 = scheduled flag, field 2 = the JS
    // drain function). The queued callbacks go with the heap.
    void discard(JSC::VM& vm);
};

// For internal/threads.
JSC_DECLARE_HOST_FUNCTION(jsFunctionTickQueueOfSpawnedThread);
JSC_DECLARE_HOST_FUNCTION(jsFunctionAsyncContextOfMainThread);
JSC_DECLARE_HOST_FUNCTION(jsFunctionCallExclusively);

}
