#pragma once

#include "root.h"
#include "BunClientData.h"
#include <JavaScriptCore/CallData.h>
#include <wtf/Noncopyable.h>

class AsyncContextFrame : public JSC::JSNonFinalObject {
public:
    using Base = JSC::JSNonFinalObject;
    static constexpr unsigned StructureFlags = Base::StructureFlags;

    static AsyncContextFrame* create(JSC::VM& vm, JSC::Structure* structure, JSC::JSValue callback, JSC::JSValue context);
    static AsyncContextFrame* create(JSC::JSGlobalObject* global, JSC::JSValue callback, JSC::JSValue context);

    static JSC::Structure* createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject);

    // When given a JSFunction that you want to call later, wrap it with this function
    static JSC::JSValue withAsyncContextIfNeeded(JSC::JSGlobalObject* globalObject, JSC::JSValue callback);

    // For a handler script sets on something long-lived whose events arrive from the event loop (a
    // socket's ondata, a client's onconnect): it continues the Bun.ModuleGraph whose script set it,
    // and nothing else of that moment. Outside any graph the callback is returned as it is, so it
    // runs in nobody's async context, as node's does.
    static JSC::JSValue withGraphContextIfNeeded(JSC::JSGlobalObject* globalObject, JSC::JSValue callback);

    // The following is JSC::call but
    // - it unwraps AsyncContextFrame
    // - does not take a CallData, because JSC::getCallData(AsyncContextFrame) -> not callable
    static JSC::JSValue call(JSC::JSGlobalObject*, JSC::JSValue functionObject, JSC::JSValue thisValue, const JSC::ArgList&);

    // Alias of call.
    static JSC::JSValue profiledCall(JSC::JSGlobalObject*, JSC::JSValue functionObject, JSC::JSValue thisValue, const JSC::ArgList&);

    // Puts `previous` back after a call. If the call threw, the exception keeps the context that is left.
    static ALWAYS_INLINE void leave(JSC::JSGlobalObject* globalObject, JSC::JSValue previous)
    {
        auto& vm = globalObject->vm();
        if (auto* exception = vm.exceptionForInspection()) [[unlikely]]
            noteContextLeftBy(globalObject, exception);
        globalObject->m_asyncContextData->putInternalField(vm, 0, previous);
    }
    static void noteContextLeftBy(JSC::JSGlobalObject*, JSC::Exception*);
    // Where Node reports the exception: in the callback's context, out of every run() inside it. Empty if leave() did not see it.
    static JSC::JSValue contextLeftBy(JSC::Exception*);
    static JSC::JSValue contextOfFirstThrow(JSC::Exception*);

    DECLARE_INFO;
    DECLARE_VISIT_CHILDREN;

    mutable JSC::WriteBarrier<JSC::Unknown> callback;
    mutable JSC::WriteBarrier<JSC::Unknown> context;

    template<typename, JSC::SubspaceAccess mode>
    static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        if constexpr (mode == JSC::SubspaceAccess::Concurrently)
            return nullptr;
        return WebCore::subspaceForImpl<AsyncContextFrame, WebCore::UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForAsyncContextFrame, m_subspaceForAsyncContextFrame));
    }

    AsyncContextFrame(JSC::VM& vm, JSC::Structure* structure, JSC::JSValue callback_, JSC::JSValue context_)
        : JSNonFinalObject(vm, structure)
        , callback(callback_, JSC::WriteBarrierEarlyInit)
        , context(context_, JSC::WriteBarrierEarlyInit)
    {
    }
};

// Makes `snapshot` the current async context for the scope's lifetime. No-op if `snapshot` is empty, undefined or null.
class AsyncContextScope {
    WTF_MAKE_NONCOPYABLE(AsyncContextScope);

public:
    AsyncContextScope(JSC::JSGlobalObject*, JSC::JSValue snapshot);
    ~AsyncContextScope();

private:
    JSC::JSGlobalObject* m_globalObject { nullptr };
    JSC::JSValue m_previous;
};
