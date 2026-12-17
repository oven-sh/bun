#include "root.h"
#include "RejectedPromiseQueue.h"
#include <JavaScriptCore/JSCellInlines.h>
#include <JavaScriptCore/JSGlobalObjectInlines.h>
#include <JavaScriptCore/JSWeakSet.h>
#include <JavaScriptCore/SlotVisitorInlines.h>
#include <JavaScriptCore/WeakMapImplInlines.h>

namespace Bun {

NEVER_INLINE bool RejectedPromiseQueue::wasReported(JSC::JSPromise* promise)
{
    JSC::JSWeakSet* reported = m_reported.get();
    JSC::SharedCellLocker locker { reported };
    return reported && reported->has(promise);
}

// Vector full, cell lock held. Handled promises go first, or a turn that never handles its newest rejection keeps them all until the drain.
NEVER_INLINE void RejectedPromiseQueue::makeRoom()
{
    size_t capacity = m_entries.capacity();
    if (capacity >= 64)
        m_entries.removeAllMatching([](const Entry& entry) { return isHandled(entry); });
    if (!capacity || m_entries.size() > capacity / 2)
        m_entries.reserveCapacity(std::max<size_t>(16, capacity * 2));
}

bool RejectedPromiseQueue::markReported(JSC::JSGlobalObject* owner, JSC::JSPromise* promise)
{
    JSC::VM& vm = owner->vm();
    JSC::CellLocker ownerLocker { owner };
    JSC::JSWeakSet* reported = m_reported.get();
    if (!reported) {
        reported = JSC::JSWeakSet::create(vm, owner->weakSetStructure());
        WTF::Locker locker { owner->cellLock() };
        m_reported.set(vm, owner, reported);
    }
    JSC::CellLocker setLocker { reported };
    JSC::SharedCellLocker promiseLocker { promise };
    if (promise->isHandled())
        return false;
    // It can be in the queues of a joiner and of the thread that rejected it.
    if (JSC::threadsEnabled() && reported->has(promise)) [[unlikely]]
        return false;
    reported->add(vm, promise);
    return true;
}

void RejectedPromiseQueue::drainTo(JSC::JSCell* owner, JSC::MarkedArgumentBuffer& promises, JSC::MarkedArgumentBuffer& rejectionOwners, JSC::MarkedArgumentBuffer& asyncContexts)
{
    WTF::Locker locker { owner->cellLock() };
    for (Entry& entry : m_entries) {
        if (isHandled(entry))
            continue;
        promises.append(entry.promise.get());
        rejectionOwners.append(entry.rejectionOwner.get());
        asyncContexts.append(entry.asyncContext.get());
    }
    m_entries.clear();
}

size_t RejectedPromiseQueue::hold(JSC::JSCell* owner)
{
    WTF::Locker locker { owner->cellLock() };
    size_t mark = m_held.size();
    m_held.appendVector(std::exchange(m_entries, {}));
    return mark;
}

void RejectedPromiseQueue::release(JSC::JSCell* owner, size_t mark)
{
    WTF::Locker locker { owner->cellLock() };
    RELEASE_ASSERT(mark <= m_held.size());
    WTF::Vector<Entry> entries;
    for (size_t i = mark; i < m_held.size(); i++) {
        if (!isHandled(m_held[i]))
            entries.append(m_held[i]);
    }
    entries.appendVector(m_entries);
    m_entries = WTF::move(entries);
    m_held.shrink(mark);
}

auto RejectedPromiseQueue::exchangeHeld(JSC::VM& vm, JSC::JSCell* owner, WTF::Vector<Entry>&& held) -> WTF::Vector<Entry>
{
    WTF::Locker locker { owner->cellLock() };
    auto previous = std::exchange(m_held, WTF::move(held));
    vm.writeBarrier(owner);
    return previous;
}

template<typename Visitor>
void RejectedPromiseQueue::visit(JSC::JSCell* owner, Visitor& visitor)
{
    WTF::Locker locker { owner->cellLock() };
    for (auto* entries : { &m_entries, &m_held }) {
        for (auto& entry : *entries) {
            visitor.append(entry.promise);
            visitor.append(entry.rejectionOwner);
            visitor.append(entry.asyncContext);
        }
    }
    visitor.append(m_reported);
}

template void RejectedPromiseQueue::visit(JSC::JSCell*, JSC::AbstractSlotVisitor&);
template void RejectedPromiseQueue::visit(JSC::JSCell*, JSC::SlotVisitor&);

} // namespace Bun
