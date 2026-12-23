#include "config.h"
#include "JSReadableStreamReaderBase.h"

#include "ErrorCode.h"
#include "JSReadableStreamBYOBReader.h"
#include "WebStreamsInternals.h"
#include <JavaScriptCore/JSCInlines.h>

namespace WebCore {

bool JSReadableStreamReaderBase::isBYOB() const
{
    return classInfo() == JSReadableStreamBYOBReader::info();
}

JSC::JSObject* JSReadableStreamReaderBase::createReleasedError(JSC::JSGlobalObject* globalObject)
{
    return Bun::createError(globalObject, Bun::ErrorCode::ERR_INVALID_STATE_TypeError, "Invalid state: Reader released"_s);
}

JSC::JSPromise* JSReadableStreamReaderBase::closedPromise(JSC::JSGlobalObject* globalObject)
{
    if (auto* closed = m_closedPromise.get())
        return closed;
    auto& vm = JSC::getVM(globalObject);
    auto* closed = m_stream
        ? JSC::JSPromise::create(vm, globalObject->promiseStructure())
        : Bun::WebStreams::promiseRejectedWithAsHandled(globalObject, createReleasedError(globalObject));
    m_closedPromise.set(vm, this, closed);
    return closed;
}

} // namespace WebCore
