#include "root.h"
#include "napi.h"
#include <wtf/TZoneMallocInlines.h>

namespace Zig {

WTF_MAKE_TZONE_ALLOCATED_IMPL(NapiRef);
WTF_MAKE_TZONE_ALLOCATED_IMPL(NapiRefList);

Ref<NapiRefList> NapiRefList::create(JSC::VM& vm)
{
    Ref list = adoptRef(*new NapiRefList);
    list->ref(); // Balanced in willDestroyVM().
    WebCore::clientData(vm)->addClient(list);
    return list;
}

void NapiRefList::add(NapiRef& ref)
{
    Locker locker { m_lock };
    m_refs.append(&ref);
}

void NapiRefList::remove(NapiRef& ref)
{
    // The VM cannot go away while this is held.
    Locker locker { m_lock };
    if (ref.isOnList())
        ref.remove();
    ref.strongRef.clear();
    ref.weakValueRef.clear();
}

void NapiRefList::willDestroyVM()
{
    Ref protectedThis = adoptRef(*this);
    Locker locker { m_lock };
    m_refs.forEach([](NapiRef* ref) {
        ref->remove();
        ref->strongRef.clear();
        ref->weakValueRef.clear();
        ref->wasStrongAtTeardown = std::exchange(ref->refCount, 0) > 0;
    });
}

void NapiRef::ref()
{
    // Node's Reference::Ref(): once the value is gone, the count stays at 0.
    if (refCount == 0 && !weakValueRef.get()) {
        NAPI_LOG("ref %p (value released)", this);
        return;
    }
    NAPI_LOG("ref %p %u -> %u", this, refCount, refCount + 1);
    ++refCount;
    if (refCount == 1) {
        strongRef.set(env->vm(), weakValueRef.get());

        // We should not clear the weakValueRef here because we need to keep it if we call NapiRef::unref()
        // so we can call the finalizer
    }
}

void NapiRef::unref()
{
    NAPI_LOG("unref %p %u -> %u", this, refCount, refCount - 1);
    bool clear = refCount == 1;
    refCount = refCount > 0 ? refCount - 1 : 0;
    if (clear && !m_isEternal) {
        // we still dont clean weakValueRef so we can ref it again using NapiRef::ref() if the GC didn't collect it
        // and use it to call the finalizer when GC'd
        strongRef.clear();
    }
}

void NapiRef::callFinalizerFromGC()
{
    if (!finalizer.callback()) {
        return;
    }
    if (!env->mustDeferFinalizers() || !env->inGC()) {
        callFinalizer();
        return;
    }
    NAPI_LOG("queue finalizer of ref %p", this);
    env->enqueueRefFinalizer(this);
}

}

void NapiEnv::drainOneRefFinalizer(napi_env env, void*, void*)
{
    if (env->m_pendingRefFinalizers.isEmpty()) {
        return;
    }
    Zig::NapiRef* ref = env->m_pendingRefFinalizers.takeFirst();
    if (!env->m_pendingRefFinalizers.isEmpty()) {
        Bun__napi_enqueue_finalizer(env, drainOneRefFinalizer, env, nullptr);
    }
    // May delete `ref` and enqueue or delete other refs.
    ref->callFinalizer();
}
