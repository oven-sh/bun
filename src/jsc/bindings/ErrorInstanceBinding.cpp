#include "root.h"

#include <JavaScriptCore/DeferGCInlines.h>
#include <JavaScriptCore/ErrorInstance.h>
#include <JavaScriptCore/JSCInlines.h>

namespace Bun {

using namespace JSC;

static_assert(std::ranges::equal(std::array { ErrorType::Error, ErrorType::EvalError, ErrorType::RangeError, ErrorType::ReferenceError, ErrorType::SyntaxError, ErrorType::TypeError, ErrorType::URIError }, std::views::iota(0, 7), {}, [](ErrorType type) { return static_cast<int>(type); }), "as in ErrorInstance.rs");

extern "C" void JSC__ErrorInstance__materialize(ErrorInstance* error, JSGlobalObject* globalObject) { error->materializeErrorInfoIfNeeded(globalObject->vm()); }

extern "C" void JSC__JSObject__addErrorInfo(JSObject* object, JSGlobalObject* globalObject)
{
    RELEASE_ASSERT(object->type() != WebAssemblyGCObjectType);
    DeferGC deferGC(globalObject->vm());
    addErrorInfo(globalObject, object, true);
}

extern "C" ErrorInstance* JSC__ErrorInstance__createFromParts(JSGlobalObject* globalObject, ErrorType type, JSString* message, uint32_t line, uint32_t column, JSString* sourceURL, JSString* stack)
{
    auto valueOf = [](JSString* stringOrNull) { return stringOrNull ? RefPtr<StringImpl> { stringOrNull->tryGetValue() } : nullptr; };
    return ErrorInstance::create(globalObject, valueOf(message), type, { line, column }, valueOf(sourceURL), valueOf(stack));
}

}
