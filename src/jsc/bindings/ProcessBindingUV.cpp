#include "ProcessBindingUV.h"
#include "BunProcess.h"
#include "JavaScriptCore/ArrayAllocationProfile.h"
#include "JavaScriptCore/JSCJSValue.h"
#include "JavaScriptCore/ThrowScope.h"
#include "ZigGlobalObject.h"
#include "headers.h"
#include "JavaScriptCore/ObjectConstructor.h"
#include "JavaScriptCore/JSMap.h"
#include "JavaScriptCore/JSMapInlines.h"

#include <uv.h>

extern "C" bool Bun__Node__ProcessPendingDeprecation;

namespace Bun {
namespace ProcessBindingUV {

struct UVErrnoEntry {
    ASCIILiteral name;
    ASCIILiteral description;
    int value;
};

static constexpr UVErrnoEntry uvErrnoEntries[] = {
#define UV_ERRNO_ENTRY(name, desc) { #name ""_s, desc ""_s, UV_##name },
    UV_ERRNO_MAP(UV_ERRNO_ENTRY)
#undef UV_ERRNO_ENTRY
};

JSC_DEFINE_HOST_FUNCTION(jsErrname, (JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);

    if (Bun__Node__ProcessPendingDeprecation) {
        // Node latches DEP0119 per Environment (each worker warns once).
        auto* process = defaultGlobalObject(globalObject)->processObject();
        if (!process->m_warnedErrname) {
            process->m_warnedErrname = true;
            auto scope = DECLARE_THROW_SCOPE(vm);
            Process::emitWarning(globalObject,
                JSC::jsString(vm, WTF::String("Directly calling process.binding('uv').errname(<val>) is being deprecated. Please make sure to use util.getSystemErrorName() instead."_s).releaseImpl()),
                JSC::jsString(vm, WTF::String("DeprecationWarning"_s).releaseImpl()),
                JSC::jsString(vm, WTF::String("DEP0119"_s).releaseImpl()),
                JSC::jsUndefined());
            RETURN_IF_EXCEPTION(scope, {});
        }
    }

    auto arg0 = callFrame->argument(0);

    // Node.js crashes here:
    // However, we should ensure this function never throws
    // That's why we do not call toPrimitive here or throw on invalid input.
    if (!arg0.isInt32AsAnyInt()) [[unlikely]] {
        return JSValue::encode(jsString(vm, String("Unknown system error"_s).releaseImpl()));
    }

    auto err = arg0.asInt32AsAnyInt();
    for (auto& entry : uvErrnoEntries) {
        if (err == entry.value)
            return JSValue::encode(JSC::jsString(vm, String(entry.name).releaseImpl()));
    }

    // node: `Unknown system error ${err}` (no colon), matching util.getSystemErrorName.
    return JSValue::encode(jsString(vm, makeString("Unknown system error "_s, err).releaseImpl()));
}

JSC_DEFINE_HOST_FUNCTION(jsGetErrorMap, (JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto map = JSC::JSMap::create(vm, globalObject->mapStructure());

    for (auto& entry : uvErrnoEntries) {
        auto arr = JSC::constructEmptyArray(globalObject, static_cast<JSC::ArrayAllocationProfile*>(nullptr), 2);
        RETURN_IF_EXCEPTION(scope, {});
        arr->putDirectIndex(globalObject, 0, JSC::jsString(vm, String(entry.name).releaseImpl()));
        RETURN_IF_EXCEPTION(scope, {});
        arr->putDirectIndex(globalObject, 1, JSC::jsString(vm, String(entry.description).releaseImpl()));
        RETURN_IF_EXCEPTION(scope, {});
        JSC__JSMap__set(map, globalObject, JSValue::encode(JSC::jsNumber(entry.value)), JSValue::encode(arr));
        RETURN_IF_EXCEPTION(scope, {});
    }

    return JSValue::encode(map);
}

JSObject* create(VM& vm, JSGlobalObject* globalObject)
{
    // Non-zero inline capacity: a zero-capacity object trips the
    // hasInlineStorage() assertion in JSObject::inlineStorage when JS
    // spreads it ({...process.binding("uv")}).
    auto bindingObject = JSC::constructEmptyObject(globalObject);
    EnsureStillAliveScope ensureStillAlive(bindingObject);
    Bun::putDirectNamed(vm, bindingObject, "errname"_s, JSC::JSFunction::create(vm, globalObject, 1, "errname"_s, jsErrname, ImplementationVisibility::Public));

    for (auto& entry : uvErrnoEntries)
        bindingObject->putDirect(vm, JSC::Identifier::fromString(vm, makeString("UV_"_s, entry.name)), JSC::jsNumber(entry.value), JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::DontDelete);

    Bun::putDirectNamed(vm, bindingObject, "getErrorMap"_s, JSC::JSFunction::create(vm, globalObject, 0, "getErrorMap"_s, jsGetErrorMap, ImplementationVisibility::Public));

    return bindingObject;
}

} // namespace ProcessBindingUV
} // namespace Bun
