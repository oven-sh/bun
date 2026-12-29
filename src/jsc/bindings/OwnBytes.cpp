#include "root.h"
#include "OwnBytes.h"

namespace Bun {

class DeferredBytesDestructor final : public SharedTask<void(void*)> {
public:
    explicit DeferredBytesDestructor(Ref<SharedTask>&& destructor)
        : m_destructor(WTF::move(destructor))
    {
    }

    ~DeferredBytesDestructor() final { m_destructor->run(m_bytes); }

private:
    void run(void* bytes) final { m_bytes = bytes; }

    const Ref<SharedTask> m_destructor;
    void* m_bytes { nullptr };
};

NEVER_INLINE JSC::ArrayBufferDestructorFunction deferToLastReference(SharedTask<void(void*)>& destructor)
{
    return adoptRef(*new DeferredBytesDestructor(adoptRef(destructor)));
}

} // namespace Bun
