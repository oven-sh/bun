#include "PhonyWorkQueue.h"

#include <wtf/text/ASCIILiteral.h>
#include "EventLoopTaskNoContext.h"

namespace Bun {

Ref<PhonyWorkQueue> PhonyWorkQueue::create(WTF::ASCIILiteral name)
{
    (void)name;
    return adoptRef(*new PhonyWorkQueue(false));
}

Ref<PhonyWorkQueue> PhonyWorkQueue::createForKeyDerivation()
{
    return adoptRef(*new PhonyWorkQueue(true));
}

extern "C" void ConcurrentCppTask__createAndRun(JSC::JSGlobalObject*, EventLoopTaskNoContext* task, bool derivesKey);

void PhonyWorkQueue::dispatch(JSC::JSGlobalObject* globalObject, WTF::Function<void()>&& function)
{
    ConcurrentCppTask__createAndRun(globalObject, new EventLoopTaskNoContext(WTF::move(function)), m_derivesKeys);
}

} // namespace Bun
