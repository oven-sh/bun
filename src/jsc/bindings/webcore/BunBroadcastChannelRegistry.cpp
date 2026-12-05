#include "config.h"
#include "BunBroadcastChannelRegistry.h"

#include "BroadcastChannel.h"
#include "SerializedScriptValue.h"
#include "ZigGlobalObject.h"
#include <wtf/Locker.h>
#include <wtf/NeverDestroyed.h>

namespace WebCore {

BroadcastChannelInbox::BroadcastChannelInbox() = default;
BroadcastChannelInbox::~BroadcastChannelInbox() = default;

bool BroadcastChannelInbox::append(Ref<SerializedScriptValue>&& message)
{
    Locker locker { m_lock };
    m_messages.append(WTF::move(message));
    return !std::exchange(m_isDrainScheduled, true);
}

RefPtr<SerializedScriptValue> BroadcastChannelInbox::takeFirst()
{
    Locker locker { m_lock };
    if (m_messages.isEmpty())
        return nullptr;
    return m_messages.takeFirst();
}

size_t BroadcastChannelInbox::beginDrain()
{
    Locker locker { m_lock };
    m_isDrainScheduled = false;
    return m_messages.size();
}

BunBroadcastChannelRegistry& BunBroadcastChannelRegistry::singleton()
{
    static NeverDestroyed<BunBroadcastChannelRegistry> registry;
    return registry.get();
}

void BunBroadcastChannelRegistry::subscribe(const String& name, ScriptExecutionContext& context, BroadcastChannel& channel)
{
    Subscriber subscriber { context.identifier(), context.currentLoopKind(), ThreadSafeWeakPtr<BroadcastChannel> { channel }, &channel, channel.m_inbox.copyRef() };
    Locker locker { m_lock };
    auto& list = m_subscribers.ensure(name.isolatedCopy(), [] { return Vector<Subscriber> {}; }).iterator->value;
    list.append(WTF::move(subscriber));
}

void BunBroadcastChannelRegistry::unsubscribe(const String& name, BroadcastChannel& channel)
{
    Locker locker { m_lock };
    auto it = m_subscribers.find(name);
    if (it == m_subscribers.end())
        return;
    it->value.removeFirstMatching([&](const Subscriber& s) {
        return s.identity == &channel;
    });
    if (it->value.isEmpty())
        m_subscribers.remove(it);
}

void BunBroadcastChannelRegistry::post(const String& name, BroadcastChannel& source, Ref<SerializedScriptValue>&& message)
{
    // postTaskTo takes the contexts-map lock, so it runs outside of ours. No strong reference to a
    // channel is taken here: the last one has to be dropped on the thread of the channel.
    Vector<std::pair<ScriptExecutionContextIdentifier, BunLoopKind>, 4> contexts;
    {
        Locker locker { m_lock };
        auto it = m_subscribers.find(name);
        if (it == m_subscribers.end())
            return;
        for (auto& sub : it->value) {
            if (sub.identity != &source && sub.inbox->append(message.copyRef()))
                contexts.appendIfNotContains(std::pair { sub.ctxId, sub.ctxLoopKind });
        }
    }

    for (auto& [ctxId, ctxLoopKind] : contexts) {
        ScriptExecutionContext::postTaskTo(ctxId, ctxLoopKind, [name = name.isolatedCopy(), ctxId, ctxLoopKind](ScriptExecutionContext& contextOfVM) {
            singleton().drain(name, ctxId, ctxLoopKind, contextOfVM);
        });
    }
}

// As in Node.js: the channels in the order of their creation, each one with everything that it has waiting.
void BunBroadcastChannelRegistry::drain(const String& name, ScriptExecutionContextIdentifier ctxId, BunLoopKind loopKind, ScriptExecutionContext& context)
{
    Vector<ThreadSafeWeakPtr<BroadcastChannel>, 4> channels;
    {
        Locker locker { m_lock };
        auto it = m_subscribers.find(name);
        if (it == m_subscribers.end())
            return;
        for (auto& sub : it->value) {
            if (sub.ctxId == ctxId && sub.ctxLoopKind == loopKind)
                channels.append(sub.channel);
        }
    }

    Ref protectedContext { context };
    for (auto& weakChannel : channels) {
        RefPtr channel = weakChannel.get();
        if (!channel)
            continue;
        for (size_t count = channel->m_inbox->beginDrain(); count; --count) {
            auto message = channel->m_inbox->takeFirst();
            if (!message)
                break;
            channel->dispatchMessage(message.releaseNonNull());
            if (!context.globalObject() || defaultGlobalObject(context.globalObject())->drainMicrotasks())
                return;
        }
    }
}

} // namespace WebCore
