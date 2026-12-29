#include "root.h"

#include "StructuredCloneBinding.h"

#include "BunClientData.h"
#include "ErrorStackTrace.h"
#include "InternalModuleRegistry.h"
#include "ZigGlobalObject.h"
#include "streams/JSReadableStream.h"
#include "streams/JSTransformStream.h"
#include "streams/JSWritableStream.h"
#include <JavaScriptCore/AOTCompiledCallee.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/ProxyObject.h>
#include <JavaScriptCore/SymbolObject.h>

namespace Bun {

using namespace JSC;
using namespace WebCore;

// As in transferable.rs.
static constexpr int32_t transferableMode = 1;

// The modules that implement the protocol are not exposed to native code in an executable that is compiled ahead of time.
extern "C" EncodedJSValue JSC__JSObject__transferMode(JSObject* object, JSGlobalObject* globalObject)
{
    auto& vm = globalObject->vm();
    if (vm.hasCompiledCode())
        return encodedJSUndefined();
    if (object->type() != FinalObjectType) {
        if (object->inherits<JSReadableStream>() || object->inherits<JSWritableStream>() || object->classInfo() == JSTransformStream::info())
            return JSValue::encode(jsNumber(transferableMode));
    }
    if (!defaultGlobalObject(globalObject)->hasJSTransferables)
        return encodedJSUndefined();
    // A class is marked through its prototype.
    for (JSObject* link = object; link && link != globalObject->objectPrototype() && link->type() != ProxyObjectType; link = link->getPrototypeDirect().getObject()) {
        if (!link->structure()->hasNonEnumerableProperties())
            continue;
        if (JSValue mode = link->getDirect(vm, builtinNames(vm).transferModePrivateName()); mode && (mode.isInt32() || link == object))
            return JSValue::encode(mode);
    }
    return encodedJSUndefined();
}

// (object, mode). `mode` is a mask, or the MessagePort that the object stands for in a vm context.
JSC_DEFINE_HOST_FUNCTION(jsFunctionMarkTransferMode, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = globalObject->vm();
    auto* object = callFrame->argument(0).getObject();
    if (!object || object->type() == WebAssemblyGCObjectType || vm.hasCompiledCode())
        return encodedJSUndefined();
    defaultGlobalObject(globalObject)->hasJSTransferables = true;
    object->putDirect(vm, builtinNames(vm).transferModePrivateName(), callFrame->argument(1), PropertyAttribute::DontEnum | 0);
    return encodedJSUndefined();
}

// (stream, readable, writable)
JSC_DEFINE_HOST_FUNCTION(jsFunctionSetTransformStreamSides, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto* stream = dynamicDowncast<JSTransformStream>(callFrame->argument(0));
    auto* readable = dynamicDowncast<JSReadableStream>(callFrame->argument(1));
    auto* writable = dynamicDowncast<JSWritableStream>(callFrame->argument(2));
    if (stream && readable && writable) {
        stream->m_readable.set(globalObject->vm(), stream, readable);
        stream->m_writable.set(globalObject->vm(), stream, writable);
    }
    return encodedJSUndefined();
}

extern "C" JSObject* JSC__JSGlobalObject__transferHooks(JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue hooks = DeclaredModuleLoad::requireNamedAtRunTime(defaultGlobalObject(globalObject), InternalModuleRegistry::InternalWorkerTransferHooks, ErrorCode::MODULE_NOT_FOUND);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return asObject(hooks);
}

static JSValue dataPropertyWithoutSideEffects(JSGlobalObject& globalObject, JSObject& object, PropertyName name)
{
    PropertySlot slot(&object, PropertySlot::InternalMethodType::VMInquiry, &globalObject.vm());
    if (object.getPropertySlot(&globalObject, name, slot) && !slot.isTaintedByOpaqueObject() && slot.isValue())
        return slot.getValue(&globalObject, name);
    return jsUndefined();
}

// May throw.
static String messageForUncloneableValue(JSGlobalObject& globalObject, JSValue value)
{
    static constexpr auto unsupportedTypeMessage = "Cannot clone object of unsupported type."_s;
    auto& vm = globalObject.vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto makeCloneErrorMessage = [](auto... description) { return Zig::makeStringWithFallback(unsupportedTypeMessage, description..., " could not be cloned."_s); };

    if (value.isSymbol())
        return makeCloneErrorMessage(asSymbol(value)->tryGetDescriptiveString().value_or("Symbol()"_s));

    JSObject* object = asObject(value);
    if (object->isCallable()) {
        while (auto* proxy = dynamicDowncast<ProxyObject>(object))
            object = proxy->target();
        if (auto* function = dynamicDowncast<JSFunction>(object)) {
            auto* source = function->toString(&globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            String text = source->value(&globalObject)->get();
            RETURN_IF_EXCEPTION(scope, {});
            return makeCloneErrorMessage(text);
        }
#if ENABLE(AOT)
        if (isCompiledCalleeType(object->type())) {
            JSValue source = JSC::AOT::CompiledCallee::sourceText(&globalObject, object);
            RETURN_IF_EXCEPTION(scope, {});
            String text = source.toWTFString(&globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            return makeCloneErrorMessage(text);
        }
#endif
        return makeCloneErrorMessage("function "_s, getCalculatedDisplayName(vm, object), "() { [native code] }"_s);
    }

    switch (object->type()) {
    case ProxyObjectType:
    case GlobalObjectType:
    case GlobalProxyType:
    case DirectArgumentsType:
    case ScopedArgumentsType:
    case ClonedArgumentsType:
        return makeCloneErrorMessage("#<Object>"_s);
    default:
        break;
    }

    JSValue tagValue = dataPropertyWithoutSideEffects(globalObject, *object, JSC::Identifiers::toStringTagSymbol());
    RETURN_IF_EXCEPTION(scope, {});
    String tag = tagValue.isString() ? tagValue.toWTFString(&globalObject) : "Object"_s;
    RETURN_IF_EXCEPTION(scope, {});

    bool isEngineObject = (object->type() != ObjectType && object->type() <= LastJSCObjectType) || object->inherits<SymbolObject>()
        || tag.startsWith("Intl."_s) || tag.startsWith("Temporal."_s) || tag.startsWith("WebAssembly."_s) || tag == "WeakRef"_s || tag == "FinalizationRegistry"_s;
    if (!isEngineObject)
        return unsupportedTypeMessage;

    JSValue toString = dataPropertyWithoutSideEffects(globalObject, *object, JSC::Identifiers::toStringAtom());
    RETURN_IF_EXCEPTION(scope, {});
    if (auto* realm = object->realmMayBeNull(); realm && toString == realm->objectProtoToStringFunction()) {
        JSValue constructor = dataPropertyWithoutSideEffects(globalObject, *object, JSC::Identifiers::constructorAtom());
        RETURN_IF_EXCEPTION(scope, {});
        if (constructor.isCallable() && constructor != realm->objectConstructor()) {
            if (String name = getCalculatedDisplayName(vm, asObject(constructor)); !name.isEmpty())
                return makeCloneErrorMessage("#<"_s, name, '>');
        }
    }
    return makeCloneErrorMessage("[object "_s, tag, ']');
}

extern "C" JSString* JSC__JSValue__describeAsUncloneable(EncodedJSValue value, JSGlobalObject* globalObject)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    String message = messageForUncloneableValue(*globalObject, JSValue::decode(value));
    RETURN_IF_EXCEPTION(scope, nullptr);
    return jsString(vm, message.releaseImpl());
}

}
