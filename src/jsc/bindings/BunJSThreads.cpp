#include "root.h"

#include "headers-handwritten.h"
#include <JavaScriptCore/ErrorInstanceInlines.h>
#include <JavaScriptCore/VMGroup.h>

namespace Bun {

using namespace JSC;

extern "C" bool Bun__JSThreads__areEnabled()
{
    return threadsEnabled();
}

static constexpr uint64_t blockingDidReleaseHeapAccess = 1ull << 32;

extern "C" uint64_t Bun__JSThreads__enterBlocking()
{
    uint64_t token = ThreadLocks::suspend();
    return BlockingScope::enter() ? token | blockingDidReleaseHeapAccess : token;
}

extern "C" void Bun__JSThreads__leaveBlocking(uint64_t token)
{
    // The caller has yet to read the error of its system call.
    int error = errno;
#if OS(WINDOWS)
    DWORD lastError = GetLastError();
#endif
    if (token & blockingDidReleaseHeapAccess)
        BlockingScope::leave(*VMGroup::currentVM());
    if (unsigned locks = static_cast<unsigned>(token))
        ThreadLocks::resume(locks);
#if OS(WINDOWS)
    SetLastError(lastError);
#endif
    errno = error;
}

extern "C" ThreadLocks::Word* Bun__JSThreads__lockCell(EncodedJSValue encodedValue, bool shared)
{
    JSValue value = JSValue::decode(encodedValue);
    if (!value || !value.isCell())
        return nullptr;
    auto& word = ThreadLocks::wordOf(value.asCell());
    if (shared)
        ThreadLocks::lockShared(word, value.asCell());
    else
        ThreadLocks::lock(word, ThreadLocks::Kind::Cell);
    return &word;
}

extern "C" void Bun__JSThreads__lockWord(ThreadLocks::Word* word)
{
    ThreadLocks::lock(*word, ThreadLocks::Kind::Engine);
}

extern "C" void Bun__JSThreads__unlockWord(ThreadLocks::Word* word)
{
    ThreadLocks::unlock(*word);
}

extern "C" bool Bun__JSThreads__isInHeapOfThisThread(EncodedJSValue encodedValue)
{
    JSValue value = JSValue::decode(encodedValue);
    return !value || !value.isCell() || &value.asCell()->owningVM() == &value.asCell()->vm();
}

extern "C" EncodedJSValue Bun__JSThreads__createConcurrentAccessError(JSGlobalObject* globalObject, const BunString* message)
{
    return JSValue::encode(ErrorInstance::create(globalObject->vm(), globalObject->threadClassStructure(ThreadClass::ConcurrentAccessError), message->toWTFString(), JSValue()));
}

} // namespace Bun
