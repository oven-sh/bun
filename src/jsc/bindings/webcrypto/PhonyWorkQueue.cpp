#include "PhonyWorkQueue.h"

#include <wtf/text/ASCIILiteral.h>
#include "EventLoopTaskNoContext.h"

namespace Bun {

Ref<PhonyWorkQueue> PhonyWorkQueue::create(WTF::ASCIILiteral name)
{
    (void)name;
    return adoptRef(*new PhonyWorkQueue);
}

Ref<PhonyWorkQueue> PhonyWorkQueue::createImmediate()
{
    auto queue = adoptRef(*new PhonyWorkQueue);
    queue->m_isImmediate = true;
    return queue;
}

extern "C" void ConcurrentCppTask__createAndRun(JSC::JSGlobalObject*, EventLoopTaskNoContext* task);

void PhonyWorkQueue::dispatch(JSC::JSGlobalObject* globalObject, WTF::Function<void()>&& function)
{
    ConcurrentCppTask__createAndRun(globalObject, new EventLoopTaskNoContext(WTF::move(function)));
}

} // namespace Bun
