#include "root.h"

#include "DOMExceptionBinding.h"

#include "GeneratedDOMException.h"
#include <JavaScriptCore/ErrorInstanceInlines.h>
#include <JavaScriptCore/SubspaceInlines.h>
#include <wtf/text/MakeString.h>

namespace Bun {

using namespace JSC;
using Bindgen::Generated::JSDOMException;
using Bindgen::Generated::JSQuotaExceededError;

// Runs at the end of a collection too, so it allocates no cell.
static String getOwnStringWithFallback(const JSObject* object, PropertyName name, JSString* otherwise)
{
    unsigned attributes;
    if (PropertyOffset offset = object->structure()->getConcurrently(name.uid(), attributes); isValidOffset(offset)) {
        if (auto* string = dynamicDowncast<JSString>(object->getDirect(offset)); string && !string->isRope())
            return string->tryGetValueImpl();
    }
    return otherwise ? otherwise->tryGetValueImpl() : nullptr;
}

static String nameForDisplay(const JSDOMException* exception)
{
    return getOwnStringWithFallback(exception, JSC::Identifiers::nameAtom(), exception->m_name.get());
}

static String messageForDisplay(const JSDOMException* exception)
{
    return getOwnStringWithFallback(exception, JSC::Identifiers::messageAtom(), exception->m_message.get());
}

static String stackHeader(const JSDOMException* exception)
{
    String name = nameForDisplay(exception);
    String message = messageForDisplay(exception);
    String header = tryMakeString(name, name.isEmpty() || message.isEmpty() ? ""_s : ": "_s, message);
    return header.isNull() ? message : header;
}

void JSDOMException::finish(bool isConstructing)
{
    auto& vm = this->vm();
    if (!captureStack(vm, isConstructing))
        putDirect(vm, JSC::Identifiers::stackAtom(), jsString(vm, stackHeader(this).impl()), static_cast<unsigned>(PropertyAttribute::DontEnum));
}

void JSDOMException::setStack(JSValue stack)
{
    auto& vm = this->vm();
    setErrorInfoForEmbedderError({}, {}, {});
    putDirect(vm, JSC::Identifiers::stackAtom(), stack, static_cast<unsigned>(PropertyAttribute::DontEnum));
}

String sanitizedErrorName(JSGlobalObject* globalObject, ErrorInstance* error)
{
    if (auto* exception = dynamicDowncast<JSDOMException>(error))
        return nameForDisplay(exception);
    return error->sanitizedNameString(globalObject);
}

String sanitizedErrorMessage(JSGlobalObject* globalObject, ErrorInstance* error)
{
    if (auto* exception = dynamicDowncast<JSDOMException>(error))
        return messageForDisplay(exception);
    return error->sanitizedMessageString(globalObject);
}

void reconcileDOMExceptionStacksAtGCEnd(VM& vm, CollectionScope collectionScope)
{
    auto& subspaces = WebCore::clientData(vm)->heapData().subspaces().m_subspaceForBindgenClass;
    for (auto* subspace : { subspaces[JSDOMException::classIndex], subspaces[JSQuotaExceededError::classIndex] }) {
        if (!subspace)
            continue;
        subspace->forEachMarkedCell([&](HeapCell* cell, HeapCell::Kind) {
            auto* exception = static_cast<JSDOMException*>(cell);
            exception->reconcileWeakReferencesAtGCEnd(vm, collectionScope);
            if (exception->lacksStackHeader())
                exception->addStackHeader(stackHeader(exception));
        });
    }
}

}
