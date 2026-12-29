#include "AddonBuffers.h"

#include <JavaScriptCore/VMGroup.h>
#include <wtf/NeverDestroyed.h>

namespace Bun::AddonBuffers {

static Lock s_lock;
// Set before script gets the first, so that a program without one takes no lock.
static std::atomic<bool> s_hasHadAny;

static HashMap<const void*, Owner>& owners() WTF_REQUIRES_LOCK(s_lock)
{
    static NeverDestroyed<HashMap<const void*, Owner>> owners;
    return owners;
}

static Owner ownerOf(const void* destructor)
{
    Locker locker { s_lock };
    return owners().get(destructor);
}

void add(const void* destructor, Owner owner)
{
    Locker locker { s_lock };
    owners().add(destructor, owner);
    s_hasHadAny.store(true);
}

void remove(const void* destructor)
{
    Locker locker { s_lock };
    owners().remove(destructor);
}

bool hasAny(Owner owner)
{
    Locker locker { s_lock };
    for (Owner& each : owners().values()) {
        if (each == owner)
            return true;
    }
    return false;
}

bool mayThreadUse(Owner owner)
{
    return owner.vm->group()->mayThreadUseData([&](const void* destructor) { return ownerOf(destructor) == owner; });
}

bool isForeignToThreadSlow(const JSC::ArrayBuffer& buffer)
{
    return s_hasHadAny.load() && JSC::VMGroup::currentVM()->isThreadVM() && ownerOf(buffer.destructorOfData()).vm;
}

}
