#pragma once

#include "root.h"
#include <JavaScriptCore/ArgList.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/WriteBarrier.h>
#include <wtf/Locker.h>
#include <wtf/Vector.h>

namespace JSC {
class JSWeakSet;
}

namespace Bun {

// Zig::GlobalObject::m_aboutToBeNotifiedRejectedPromises. Only the JS thread writes, under owner->cellLock(); the GC thread visits.
class RejectedPromiseQueue {
    struct Entry;

public:
    void append(JSC::VM&, JSC::JSCell* owner, JSC::JSPromise*, JSC::JSObject* rejectionOwner, JSC::JSValue asyncContext);
    // The promise got its first handler. True if markReported() saw it: it is owed 'rejectionHandled'.
    bool didHandle(JSC::JSCell* owner, JSC::JSPromise*);
    // Move every entry that still has no handler out (index-aligned; jsNull() owner for the global object's) and clear.
    void drainTo(JSC::JSCell* owner, JSC::MarkedArgumentBuffer& promises, JSC::MarkedArgumentBuffer& rejectionOwners, JSC::MarkedArgumentBuffer& asyncContexts);
    // Sets every entry aside, so that a drain before release() sees only what is rejected from now on. Calls can nest.
    size_t hold(JSC::JSCell* owner);
    // Puts back, as the oldest entries, what the hold() that returned `mark` set aside and still has no handler.
    void release(JSC::JSCell* owner, size_t mark);
    // The holds of Threads that share a VM do not nest, so each takes its own along. The caller keeps the result alive.
    WTF::Vector<Entry> exchangeHeld(JSC::VM&, JSC::JSCell* owner, WTF::Vector<Entry>&&);
    bool hasHeld() const { return !m_held.isEmpty(); }
    // Right before a drained promise is reported as unhandled. False if another thread has given it a handler or reported it first.
    bool markReported(JSC::JSGlobalObject* owner, JSC::JSPromise*);
    bool wasReported(JSC::JSPromise*);
    template<typename Visitor> void visit(JSC::JSCell* owner, Visitor&);
    bool isEmpty() const { return m_entries.isEmpty(); }

private:
    struct Entry {
        JSC::WriteBarrier<JSC::Unknown> promise; // JSPromise
        JSC::WriteBarrier<JSC::Unknown> rejectionOwner; // JSModuleGraph or null
        JSC::WriteBarrier<JSC::Unknown> asyncContext; // the one it was rejected in
    };
    static bool isHandled(const Entry& entry) { return static_cast<JSC::JSPromise*>(entry.promise.get().asCell())->isHandled(); }
    void makeRoom();

    // In rejection order. A handled promise stays until it is at the end, makeRoom() runs, or the drain.
    WTF::Vector<Entry> m_entries;
    WTF::Vector<Entry> m_held;
    // Promises reported as unhandled. Weak: a reported promise that dies leaves it.
    JSC::WriteBarrier<JSC::JSWeakSet> m_reported;
};

// Inlined into promiseRejectionTracker, their one caller.
ALWAYS_INLINE void RejectedPromiseQueue::append(JSC::VM& vm, JSC::JSCell* owner, JSC::JSPromise* promise, JSC::JSObject* rejectionOwner, JSC::JSValue asyncContext)
{
    WTF::Locker locker { owner->cellLock() };
    if (m_entries.size() == m_entries.capacity()) [[unlikely]]
        makeRoom();
    m_entries.unsafeAppendWithoutCapacityCheck(Entry {});
    m_entries.last().promise.set(vm, owner, promise);
    m_entries.last().rejectionOwner.set(vm, owner, rejectionOwner ? JSC::JSValue(rejectionOwner) : JSC::jsNull());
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
