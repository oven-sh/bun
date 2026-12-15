#include "root.h"
#include "HeldVectors.h"

#include <JavaScriptCore/ArrayBuffer.h>
#include <wtf/HashMap.h>
#include <wtf/SharedTask.h>

namespace Bun::HeldVectors {

// JSC has no accessor for it. An explicit instantiation may name private members, and does not compile if they change.
JSC::ArrayBufferDestructorFunction& contentsDestructor(JSC::ArrayBuffer&);
template<auto contents, auto destructor> struct DestructorAccessor {
    friend JSC::ArrayBufferDestructorFunction& contentsDestructor(JSC::ArrayBuffer& buffer) { return (buffer.*contents).*destructor; }
};
template struct DestructorAccessor<&JSC::ArrayBuffer::m_contents, &JSC::ArrayBufferContents::m_destructor>;

// The contents of an ArrayBuffer have one reference, and can go to any thread. The hold has the other.
class FreeWithLastReference final : public SharedTask<void(void*)> {
public:
    explicit FreeWithLastReference(void* vector)
        : m_vector(vector)
    {
    }
    ~FreeWithLastReference() { JSC::ArrayBuffer::primitiveGigacageDestructor()->run(m_vector); }

private:
    void run(void*) final {}

    void* m_vector;
};

struct Hold {
    size_t jobs { 0 };
    JSC::ArrayBufferDestructorFunction destructor;
};

// Not of the VM: a finalizer releases a hold when it can no longer reach the VM through the view.
static constinit thread_local HashMap<void*, Hold>* s_holds;

extern "C" void Bun__HeldVectors__hold(void* vector)
{
    if (!s_holds) [[unlikely]]
        s_holds = new HashMap<void*, Hold>;
    s_holds->add(vector, Hold {}).iterator->value.jobs++;
}

extern "C" void Bun__HeldVectors__release(void* vector)
{
    // What outlives the VM has nothing left to release.
    if (!s_holds) [[unlikely]]
        return;
    auto hold = s_holds->find(vector);
    ASSERT(hold != s_holds->end());
    if (hold != s_holds->end() && !--hold->value.jobs)
        s_holds->remove(hold);
}

void willBeDetachable(JSC::ArrayBuffer& buffer)
{
    if (!s_holds || s_holds->isEmpty() || !buffer.data()) [[likely]]
        return;
    auto hold = s_holds->find(buffer.data());
    if (hold == s_holds->end())
        return;
    // Another destructor is this one already, or that of a buffer that does not own the address (bun:ffi makes those).
    auto& destructor = contentsDestructor(buffer);
    if (destructor != JSC::ArrayBuffer::primitiveGigacageDestructor().ptr())
        return;
    hold->value.destructor = adoptRef(*new FreeWithLastReference(buffer.data()));
    destructor = hold->value.destructor;
}

void didDestroyVM()
{
    delete std::exchange(s_holds, nullptr);
}

}
