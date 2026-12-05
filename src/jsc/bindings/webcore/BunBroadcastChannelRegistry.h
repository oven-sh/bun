// Process-global subscriber map for BroadcastChannel.
//
// Unlike the WebKit design, which bounces every operation through the main
// thread, this registry is directly thread-safe: subscribe/unsubscribe/post
// take a single lock, and fan-out posts tasks straight to each subscriber's
// own context. There is no MainThreadBridge and no per-context registry —
// one singleton serves the whole process.

#pragma once

#include "ScriptExecutionContext.h"
#include <wtf/Deque.h>
#include <wtf/HashMap.h>
#include <wtf/Lock.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/ThreadSafeWeakPtr.h>
#include <wtf/Vector.h>
#include <wtf/text/StringHash.h>
#include <wtf/text/WTFString.h>

namespace WebCore {

class BroadcastChannel;
class SerializedScriptValue;

// Written by the threads that post, read by the thread of the channel.
class BroadcastChannelInbox : public ThreadSafeRefCounted<BroadcastChannelInbox> {
public:
    static Ref<BroadcastChannelInbox> create() { return adoptRef(*new BroadcastChannelInbox); }
    ~BroadcastChannelInbox();

    // True if the caller has to schedule a drain.
    bool append(Ref<SerializedScriptValue>&&);
    RefPtr<SerializedScriptValue> takeFirst();
    // The number of messages that the drain delivers. What arrives from here on schedules another one.
    size_t beginDrain();

private:
    BroadcastChannelInbox();

    WTF::Lock m_lock;
    Deque<Ref<SerializedScriptValue>> m_messages WTF_GUARDED_BY_LOCK(m_lock);
    bool m_isDrainScheduled WTF_GUARDED_BY_LOCK(m_lock) { false };
};

class BunBroadcastChannelRegistry {
public:
    static BunBroadcastChannelRegistry& singleton();

    void subscribe(const String& name, ScriptExecutionContext&, BroadcastChannel&);
    void unsubscribe(const String& name, BroadcastChannel&);
    void post(const String& name, BroadcastChannel& source, Ref<SerializedScriptValue>&&);

private:
    friend class WTF::NeverDestroyed<BunBroadcastChannelRegistry>;
    BunBroadcastChannelRegistry() = default;

    struct Subscriber {
        ScriptExecutionContextIdentifier ctxId;
        // The loop `ctxId` was running when the channel was created there; deliveries are posted to it.
        BunLoopKind ctxLoopKind;
        ThreadSafeWeakPtr<BroadcastChannel> channel;
        // Raw pointer used only for identity comparison under the lock;
        // never dereferenced.
        BroadcastChannel* identity;
        Ref<BroadcastChannelInbox> inbox;
    };

    void drain(const String& name, ScriptExecutionContextIdentifier, BunLoopKind, ScriptExecutionContext&);

    WTF::Lock m_lock;
    HashMap<String, Vector<Subscriber>> m_subscribers WTF_GUARDED_BY_LOCK(m_lock);
};

} // namespace WebCore
