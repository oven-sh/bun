#pragma once

#include "root.h"
#include <wtf/RefCounted.h>
#include <wtf/Ref.h>

namespace Bun {

// Work queue which really uses CppTask.Concurrent in Bun's event loop (which enqueues into a WorkPool).
// Maintained so that SubtleCrypto functions can pretend they're using a WorkQueue, even though
// WTF::WorkQueue doesn't work and we need to use Bun's equivalent.
class PhonyWorkQueue : public WTF::RefCounted<PhonyWorkQueue> {
public:
    static Ref<PhonyWorkQueue> create(WTF::ASCIILiteral name);
    // For a caller without a VM: dispatchAndReply() does everything before it returns, and never looks at the context.
    static Ref<PhonyWorkQueue> createImmediate();

    void dispatch(JSC::JSGlobalObject* globalObject, Function<void()>&&);

    // Runs `work` in the pool, and passes its result to `reply` on the thread of the ScriptExecutionContext.
    template<typename Context, typename Work, typename Reply>
    void dispatchAndReply(Context& context, Work work, Reply reply)
    {
        if (m_isImmediate)
            return reply(work());
        dispatch(context.globalObject(), [work = WTF::move(work), reply = WTF::move(reply), contextIdentifier = context.identifier()]() mutable {
            Context::postTaskTo(contextIdentifier, [result = work(), reply = WTF::move(reply)](auto&) mutable {
                reply(WTF::move(result));
            });
        });
    }

private:
    bool m_isImmediate { false };
};

}; // namespace Bun
