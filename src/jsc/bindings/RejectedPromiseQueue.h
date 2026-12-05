#pragma once

#include "root.h"
#include <JavaScriptCore/ArgList.h>
#include <JavaScriptCore/AsyncContextSwapScope.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/WriteBarrier.h>
#include <wtf/Locker.h>
#include <wtf/Vector.h>

namespace JSC {
class JSWeakSet;
}

namespace Zig {
class GlobalObject;
}

namespace Bun {

class RejectionHandlersScope;
class OutsideRejectionHandlersScope;

// Zig::GlobalObject::m_aboutToBeNotifiedRejectedPromises. Only the JS thread writes, under owner->cellLock(); the GC thread visits.
class RejectedPromiseQueue {
public:
    // Keeps the async context that is current with the promise: its handlers run in it.
    void append(JSC::VM&, JSC::JSGlobalObject* owner, JSC::JSPromise*);
    // The promise got its first handler. True if markReported() saw it: it is owed 'rejectionHandled'.
    bool didHandle(JSC::JSCell* owner, JSC::JSPromise*);
    // Move every entry that still has no handler out (index-aligned) and clear.
    void drainTo(JSC::JSCell* owner, JSC::MarkedArgumentBuffer& promises, JSC::MarkedArgumentBuffer& asyncContexts);
    // Sets every entry aside, so that a drain before release() sees only what is rejected from now on. Calls can nest.
    size_t hold(JSC::JSCell* owner);
    // Puts back, as the oldest entries, what the hold() that returned `mark` set aside and still has no handler.
    void release(JSC::JSCell* owner, size_t mark);
    // Right before a drained promise is reported as unhandled.
    void markReported(JSC::JSGlobalObject* owner, JSC::JSPromise*);
    template<typename Visitor> void visit(JSC::JSCell* owner, Visitor&);
    bool isEmpty() const { return m_entries.isEmpty(); }

private:
    struct Entry {
        JSC::WriteBarrier<JSC::Unknown> promise; // JSPromise
        JSC::WriteBarrier<JSC::Unknown> asyncContext; // what m_asyncContextData held when it was rejected
    };
    static_assert(sizeof(Entry) == 2 * sizeof(JSC::EncodedJSValue), "a rejection with no handler yet is two words in the queue");
    static bool isHandled(const Entry& entry) { return static_cast<JSC::JSPromise*>(entry.promise.get().asCell())->isHandled(); }
    bool wasReported(JSC::JSPromise*);
    void makeRoom();

    // In rejection order. A handled promise stays until it is at the end, makeRoom() runs, or the drain.
    WTF::Vector<Entry> m_entries;
    WTF::Vector<Entry> m_held;
    // Promises reported as unhandled. Weak: a reported promise that dies leaves it.
    JSC::WriteBarrier<JSC::JSWeakSet> m_reported;

    friend class RejectionHandlersScope;
    friend class OutsideRejectionHandlersScope;
    // The innermost one on the stack; null outside handleRejectedPromises()'s calls of a rejection's handlers.
    RejectionHandlersScope* m_handlersScope { nullptr };
};

// handleRejectedPromises(): the handlers of an unhandled rejection ('unhandledRejection', and what the
// --unhandled-rejections mode adds) run in the async context the promise was rejected in, as node's do.
// What a handler leaves there (enterWith()) ends with the scope.
// They nest: a handler that calls bun:test's expect(fn).toThrow() drains the queue from inside one.
class RejectionHandlersScope {
    WTF_MAKE_NONCOPYABLE(RejectionHandlersScope);
    WTF_FORBID_HEAP_ALLOCATION;

public:
    RejectionHandlersScope(Zig::GlobalObject*, JSC::JSValue asyncContext);
    ~RejectionHandlersScope();

private:
    friend class OutsideRejectionHandlersScope;
    Zig::GlobalObject* m_globalObject;
    RejectionHandlersScope* m_outer;
    JSC::JSValue m_previous;
};

// For reporting what one of those handlers threw, from inside a RejectionHandlersScope: the report
// is made in the async context that scope puts back (node puts it back before the throw gets to
// 'uncaughtException'). Nothing outside one.
class OutsideRejectionHandlersScope {
    WTF_MAKE_NONCOPYABLE(OutsideRejectionHandlersScope);
    WTF_FORBID_HEAP_ALLOCATION;

public:
    explicit OutsideRejectionHandlersScope(JSC::JSGlobalObject*);
    ~OutsideRejectionHandlersScope();

private:
    Zig::GlobalObject* m_globalObject { nullptr };
    RejectionHandlersScope* m_handlersScope { nullptr };
    JSC::JSValue m_handlersContext;
};

// Inlined into promiseRejectionTracker, their one caller.
ALWAYS_INLINE void RejectedPromiseQueue::append(JSC::VM& vm, JSC::JSGlobalObject* owner, JSC::JSPromise* promise)
{
    JSC::JSValue asyncContext = JSC::AsyncContextSwapScope::current(vm, owner);
    WTF::Locker locker { owner->cellLock() };
    if (m_entries.size() == m_entries.capacity()) [[unlikely]]
        makeRoom();
    m_entries.unsafeAppendWithoutCapacityCheck(Entry {});
    m_entries.last().promise.set(vm, owner, promise);
    m_entries.last().asyncContext.set(vm, owner, asyncContext);
}

ALWAYS_INLINE bool RejectedPromiseQueue::didHandle(JSC::JSCell* owner, JSC::JSPromise* promise)
{
    if (!m_entries.isEmpty() && m_entries.last().promise.get().asCell() == promise) {
        WTF::Locker locker { owner->cellLock() };
        m_entries.removeLast();
        while (!m_entries.isEmpty() && isHandled(m_entries.last()))
            m_entries.removeLast();
        return false;
    }
    return m_reported && wasReported(promise);
}

} // namespace Bun
