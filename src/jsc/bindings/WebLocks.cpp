#include "WebLocks.h"

#include "BunClientData.h"
#include "GeneratedGlobalScope.h"
#include "InternalModuleRegistry.h"
#include "JSDOMExceptionHandling.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/JSCInlines.h>
#include <wtf/HashSet.h>
#include <wtf/Lock.h>
#include <wtf/NeverDestroyed.h>

// https://github.com/nodejs/node/blob/v26.12.1/src/node_locks.cc
// The locks of all threads are here. The callbacks and promises are in internal/locks.ts, by the id of the request.

namespace Bun {

using namespace JSC;
using WebCore::ScriptExecutionContext;
using ContextID = WebCore::ScriptExecutionContextIdentifier;

namespace {

struct LockRequest {
    uint64_t id;
    ContextID context;
    String name;
    String clientId;
    bool shared;
    bool steal;
    bool ifAvailable;
};

// Same values in internal/locks.ts.
enum class Decision : uint8_t {
    Granted,
    Unavailable,
    Stolen,
};

using Wakeups = HashSet<ContextID>;

struct LockManager {
    Lock lock;
    uint64_t lastId WTF_GUARDED_BY_LOCK(lock) { 0 };
    Vector<LockRequest> pending WTF_GUARDED_BY_LOCK(lock);
    HashMap<String, Vector<LockRequest>> held WTF_GUARDED_BY_LOCK(lock);
    // Taken from their holder, which does not know yet.
    Vector<LockRequest> stolen WTF_GUARDED_BY_LOCK(lock);

    bool isGrantable(const LockRequest& request) WTF_REQUIRES_LOCK(lock)
    {
        if (request.steal)
            return true;
        auto holders = held.find(request.name);
        return holders == held.end() || (request.shared && holders->value.first().shared);
    }

    // Calls `visit(index, isGrantable)` for the requests that can make progress, until it returns true.
    void forEachRunnableRequest(NOESCAPE const auto& visit) WTF_REQUIRES_LOCK(lock)
    {
        HashMap<String, bool> allSharedByName;
        for (size_t i = 0; i < pending.size(); i++) {
            auto& request = pending[i];
            auto allShared = allSharedByName.add(request.name, true);
            allShared.iterator->value &= request.shared;
            bool isBlockedByEarlierRequest = !allShared.isNewEntry && !allShared.iterator->value;
            bool grantable = !isBlockedByEarlierRequest && isGrantable(request);
            if ((grantable || request.ifAvailable) && visit(i, grantable))
                return;
        }
    }
};

}

static std::atomic<bool> s_wasUsed { false };

static LockManager& lockManager()
{
    static LazyNeverDestroyed<LockManager> manager;
    static std::once_flag once;
    std::call_once(once, [] { manager.construct(); });
    return manager;
}

static void wake(const Wakeups& wakeups)
{
    for (auto id : wakeups) {
        ScriptExecutionContext::postTaskTo(id, [](ScriptExecutionContext& context) {
            auto* globalObject = defaultGlobalObject(context.globalObject());
            auto scope = DECLARE_TOP_EXCEPTION_SCOPE(globalObject->vm());
            JSValue processQueue = BUN_REQUIRE_INTERNAL_MODULE(globalObject, InternalLocks, "navigator.locks", "processQueue"_s);
            if (!scope.exception())
                JSC::call(globalObject, processQueue, JSC::getCallData(processQueue), jsUndefined(), ArgList());
            if (auto* exception = scope.exception(); exception && scope.tryClearException())
                WebCore::reportException(globalObject, exception);
        });
    }
}

static ScriptExecutionContext& webLocksContext(JSGlobalObject* globalObject)
{
    return *defaultGlobalObject(globalObject)->scriptExecutionContext();
}

// (name, clientId, shared, steal, ifAvailable) => id
JSC_DEFINE_HOST_FUNCTION(jsFunctionWebLocksEnqueue, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    String name = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    String clientId = callFrame->argument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto& context = webLocksContext(globalObject);

    s_wasUsed.store(true);
    auto& manager = lockManager();
    Locker locker { manager.lock };
    uint64_t id = ++manager.lastId;
    LockRequest request {
        id,
        context.identifier(),
        name.isolatedCopy(),
        clientId.isolatedCopy(),
        callFrame->argument(2).isTrue(),
        callFrame->argument(3).isTrue(),
        callFrame->argument(4).isTrue(),
    };
    manager.pending.insert(request.steal ? 0 : manager.pending.size(), WTF::move(request));
    return JSValue::encode(jsNumber(id));
}

// () => id * 4 + Decision for the next request of this thread that is decided, or 0
JSC_DEFINE_HOST_FUNCTION(jsFunctionWebLocksTakeDecision, (JSGlobalObject * globalObject, CallFrame*))
{
    ContextID context = webLocksContext(globalObject).identifier();
    auto& manager = lockManager();
    Wakeups wakeups;
    uint64_t answer = 0;
    {
        Locker locker { manager.lock };
        size_t stolenIndex = manager.stolen.findIf([&](auto& request) { return request.context == context; });
        if (stolenIndex != notFound) {
            answer = manager.stolen[stolenIndex].id * 4 + static_cast<uint8_t>(Decision::Stolen);
            manager.stolen.removeAt(stolenIndex);
            return JSValue::encode(jsNumber(answer));
        }

        size_t chosen = notFound;
        bool isGranted = false;
        manager.forEachRunnableRequest([&](size_t index, bool grantable) WTF_IGNORES_THREAD_SAFETY_ANALYSIS {
            auto& request = manager.pending[index];
            if (request.context != context) {
                wakeups.add(request.context);
                return false;
            }
            chosen = index;
            isGranted = grantable;
            return true;
        });
        if (chosen != notFound) {
            LockRequest request = WTF::move(manager.pending[chosen]);
            manager.pending.removeAt(chosen);
            answer = request.id * 4 + static_cast<uint8_t>(isGranted ? Decision::Granted : Decision::Unavailable);
            if (isGranted) {
                if (request.steal) {
                    for (auto& holder : manager.held.take(request.name)) {
                        wakeups.add(holder.context);
                        manager.stolen.append(WTF::move(holder));
                    }
                }
                manager.held.add(request.name.isolatedCopy(), Vector<LockRequest> {}).iterator->value.append(WTF::move(request));
            }
        }
    }
    wakeups.remove(context);
    wake(wakeups);
    return JSValue::encode(jsNumber(answer));
}

// (name, id) => whether the lock was still held
JSC_DEFINE_HOST_FUNCTION(jsFunctionWebLocksRelease, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    String name = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    double id = callFrame->argument(1).toNumber(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    auto& manager = lockManager();
    Locker locker { manager.lock };
    auto holders = manager.held.find(name);
    if (holders == manager.held.end() || !holders->value.removeFirstMatching([&](auto& holder) { return holder.id == id; }))
        return JSValue::encode(jsBoolean(false));
    if (holders->value.isEmpty())
        manager.held.remove(holders);
    return JSValue::encode(jsBoolean(true));
}

// () => [held, pending], each a flat list of name, shared, clientId
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunctionWebLocksQuery, __attribute__((minsize)), (JSGlobalObject * globalObject, CallFrame*))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    ContextID context = webLocksContext(globalObject).identifier();

    struct Info {
        String name;
        String clientId;
        bool shared;
    };
    Vector<Info> lists[2];
    {
        auto& manager = lockManager();
        Locker locker { manager.lock };
        auto append = [&](Vector<Info>& list, const Vector<LockRequest>& requests) {
            for (auto& request : requests) {
                if (request.context == context)
                    list.append({ request.name.isolatedCopy(), request.clientId.isolatedCopy(), request.shared });
            }
        };
        for (auto& holders : manager.held.values())
            append(lists[0], holders);
        append(lists[1], manager.pending);
    }

    MarkedArgumentBuffer arrays;
    for (auto& list : lists) {
        MarkedArgumentBuffer values;
        for (auto& info : list) {
            values.append(jsString(vm, info.name));
            values.append(jsBoolean(info.shared));
            values.append(jsString(vm, info.clientId));
        }
        if (values.hasOverflowed()) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
        JSArray* array = constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), values);
        RETURN_IF_EXCEPTION(scope, {});
        arrays.append(array);
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), arrays)));
}

// `threadId` of node:worker_threads
JSC_DEFINE_HOST_FUNCTION(jsFunctionWebLocksThreadId, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(jsNumber(Bindgen::Generated::JSGlobalScope::threadId(globalObject)));
}

static void releaseContextWebLocks(ContextID context)
{
    if (!s_wasUsed.load())
        return;
    auto& manager = lockManager();
    Wakeups wakeups;
    {
        Locker locker { manager.lock };
        auto belongsToContext = [&](auto& request) { return request.context == context; };
        manager.pending.removeAllMatching(belongsToContext);
        manager.stolen.removeAllMatching(belongsToContext);
        manager.held.removeIf([&](auto& entry) {
            entry.value.removeAllMatching(belongsToContext);
            return entry.value.isEmpty();
        });
        manager.forEachRunnableRequest([&](size_t index, bool) WTF_IGNORES_THREAD_SAFETY_ANALYSIS {
            wakeups.add(manager.pending[index].context);
            return false;
        });
    }
    wake(wakeups);
}

} // namespace Bun

void WebCore::ScriptExecutionContext::releaseWebLocks(uint32_t identifier)
{
    Bun::releaseContextWebLocks(identifier);
}
