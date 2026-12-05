#include "root.h"
#include "RejectedPromiseQueue.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/JSCellInlines.h>
#include <JavaScriptCore/JSGlobalObjectInlines.h>
#include <JavaScriptCore/JSWeakSet.h>
#include <JavaScriptCore/SlotVisitorInlines.h>
#include <JavaScriptCore/WeakMapImplInlines.h>

namespace Bun {

NEVER_INLINE bool RejectedPromiseQueue::wasReported(JSC::JSPromise* promise)
{
    return m_reported->has(promise);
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

void RejectedPromiseQueue::markReported(JSC::JSGlobalObject* owner, JSC::JSPromise* promise)
{
    JSC::VM& vm = owner->vm();
    JSC::JSWeakSet* reported = m_reported.get();
    if (!reported) {
        reported = JSC::JSWeakSet::create(vm, owner->weakSetStructure());
        WTF::Locker locker { owner->cellLock() };
        m_reported.set(vm, owner, reported);
    }
    reported->add(vm, promise);
}

void RejectedPromiseQueue::drainTo(JSC::JSCell* owner, JSC::MarkedArgumentBuffer& promises, JSC::MarkedArgumentBuffer& asyncContexts)
{
    WTF::Locker locker { owner->cellLock() };
    for (Entry& entry : m_entries) {
        if (isHandled(entry))
            continue;
        promises.append(entry.promise.get());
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
    WTF::Vector<Entry> entries;
    for (size_t i = mark; i < m_held.size(); i++) {
        if (!isHandled(m_held[i]))
            entries.append(m_held[i]);
    }
    entries.appendVector(m_entries);
    m_entries = WTF::move(entries);
    m_held.shrink(mark);
}

template<typename Visitor>
void RejectedPromiseQueue::visit(JSC::JSCell* owner, Visitor& visitor)
{
    WTF::Locker locker { owner->cellLock() };
    for (auto* entries : { &m_entries, &m_held }) {
        for (auto& entry : *entries) {
            visitor.append(entry.promise);
            visitor.append(entry.asyncContext);
        }
    }
    visitor.append(m_reported);
}

template void RejectedPromiseQueue::visit(JSC::JSCell*, JSC::AbstractSlotVisitor&);
template void RejectedPromiseQueue::visit(JSC::JSCell*, JSC::SlotVisitor&);

RejectionHandlersScope::RejectionHandlersScope(Zig::GlobalObject* globalObject, JSC::JSValue asyncContext)
    : m_globalObject(globalObject)
    , m_outer(globalObject->rejectedPromises().m_handlersScope)
    , m_previous(globalObject->m_asyncContextData.get()->getInternalField(0))
{
    globalObject->m_asyncContextData.get()->putInternalField(globalObject->vm(), 0, asyncContext);
    globalObject->rejectedPromises().m_handlersScope = this;
}

RejectionHandlersScope::~RejectionHandlersScope()
{
    m_globalObject->rejectedPromises().m_handlersScope = m_outer;
    m_globalObject->m_asyncContextData.get()->putInternalField(m_globalObject->vm(), 0, m_previous);
}

OutsideRejectionHandlersScope::OutsideRejectionHandlersScope(JSC::JSGlobalObject* lexicalGlobalObject)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto* handlersScope = globalObject->rejectedPromises().m_handlersScope;
    if (!handlersScope) [[likely]]
        return;
    m_globalObject = globalObject;
    m_handlersScope = handlersScope;
    auto* asyncContextData = globalObject->m_asyncContextData.get();
    m_handlersContext = asyncContextData->getInternalField(0);
    asyncContextData->putInternalField(globalObject->vm(), 0, handlersScope->m_previous);
    // What the report runs is not one of the rejection's handlers.
    globalObject->rejectedPromises().m_handlersScope = nullptr;
}

OutsideRejectionHandlersScope::~OutsideRejectionHandlersScope()
{
    if (!m_globalObject) [[likely]]
        return;
    m_globalObject->rejectedPromises().m_handlersScope = m_handlersScope;
    m_globalObject->m_asyncContextData.get()->putInternalField(m_globalObject->vm(), 0, m_handlersContext);
}

} // namespace Bun
