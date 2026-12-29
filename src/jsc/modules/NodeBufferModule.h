#pragma once

#include "root.h"

#include "../bindings/JSBuffer.h"
#include "ErrorCode.h"
#include "GeneratedBlob.h"
#include "GeneratedObjectURLRegistry.h"
#include "JavaScriptCore/PageCount.h"
#include "NodeValidator.h"
#include "_NativeModule.h"
#include "wtf/SIMDUTF.h"
#include <limits>

namespace Zig {
using namespace WebCore;
using namespace JSC;

// A detached buffer is empty.
template<bool (*validate)(const char*, size_t) noexcept>
static JSC::EncodedJSValue validateBytes(JSC::JSGlobalObject* lexicalGlobalObject, JSValue input)
{
    auto throwScope = DECLARE_THROW_SCOPE(lexicalGlobalObject->vm());
    const void* ptr;
    size_t byteLength;
    if (auto* view = dynamicDowncast<JSC::JSArrayBufferView>(input); view && view->type() != DataViewType) {
        ptr = view->vector();
        byteLength = view->byteLength();
    } else if (auto* arrayBuffer = dynamicDowncast<JSC::JSArrayBuffer>(input)) {
        ptr = arrayBuffer->impl()->data();
        byteLength = arrayBuffer->impl()->byteLength();
    } else {
        return Bun::ERR::INVALID_ARG_INSTANCE(throwScope, lexicalGlobalObject, "input"_s, "ArrayBuffer, Buffer, or TypedArray"_s, input);
    }
    return JSValue::encode(jsBoolean(!byteLength || validate(static_cast<const char*>(ptr), byteLength)));
}

JSC_DEFINE_HOST_FUNCTION(jsBufferConstructorFunction_isUtf8, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callframe))
{
    return validateBytes<simdutf::validate_utf8>(lexicalGlobalObject, callframe->argument(0));
}

JSC_DEFINE_HOST_FUNCTION(jsBufferConstructorFunction_isAscii, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callframe))
{
    return validateBytes<simdutf::validate_ascii>(lexicalGlobalObject, callframe->argument(0));
}

JSC_DEFINE_HOST_FUNCTION(jsBufferConstructorFunction_isLatin1, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callframe))
{
    auto throwScope = DECLARE_THROW_SCOPE(lexicalGlobalObject->vm());
    JSValue input = callframe->argument(0);
    Bun::V::validateString(throwScope, lexicalGlobalObject, input, "input"_s);
    RETURN_IF_EXCEPTION(throwScope, {});
    auto view = asString(input)->view(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(throwScope, {});
    return JSValue::encode(jsBoolean(view->is8Bit() || WTF::charactersAreAllLatin1(view->span16())));
}

BUN_DECLARE_HOST_FUNCTION(jsBufferTranscode);

JSC_DEFINE_CUSTOM_GETTER(jsGetter_INSPECT_MAX_BYTES, (JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, PropertyName propertyName))
{
    auto globalObject = static_cast<Zig::GlobalObject*>(lexicalGlobalObject);
    return JSValue::encode(jsNumber(globalObject->INSPECT_MAX_BYTES));
}

JSC_DEFINE_CUSTOM_SETTER(jsSetter_INSPECT_MAX_BYTES, (JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, JSC::EncodedJSValue value, PropertyName propertyName))
{
    auto globalObject = static_cast<Zig::GlobalObject*>(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto val = JSValue::decode(value);
    Bun::V::validateNumber(scope, globalObject, val, jsString(vm, String("INSPECT_MAX_BYTES"_s).releaseImpl()), jsNumber(0), jsUndefined());
    RETURN_IF_EXCEPTION(scope, {});
    globalObject->INSPECT_MAX_BYTES = val.asNumber();
    return JSValue::encode(jsUndefined());
}

DEFINE_NATIVE_MODULE(NodeBuffer)
{
    INIT_NATIVE_MODULE(NodeBuffer, 13);
    auto scope = DECLARE_THROW_SCOPE(vm);

    put(JSC::Identifier::fromString(vm, "Buffer"_s), globalObject->JSBufferConstructor());

    auto* slowBuffer = JSC::JSFunction::create(vm, globalObject, 0, "SlowBuffer"_s, WebCore::constructSlowBuffer, ImplementationVisibility::Public, NoIntrinsic, WebCore::constructSlowBuffer);
    slowBuffer->putDirect(vm, JSC::Identifiers::prototypeAtom(), globalObject->JSBufferPrototype(), JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::DontEnum | JSC::PropertyAttribute::DontDelete);
    put(JSC::Identifier::fromString(vm, "SlowBuffer"_s), slowBuffer);
    auto blobIdent = JSC::Identifier::fromString(vm, "Blob"_s);

    JSValue blobValue = Bun::Bindgen::constructorForClass<Bun::Bindgen::Generated::JSBlob>(globalObject);
    put(blobIdent, blobValue);

    put(JSC::Identifier::fromString(vm, "File"_s), globalObject->JSDOMFileConstructor());

    {
        auto name = Identifier::fromString(vm, "INSPECT_MAX_BYTES"_s);
        auto value = JSC::CustomGetterSetter::create(vm, jsGetter_INSPECT_MAX_BYTES, jsSetter_INSPECT_MAX_BYTES);
        auto attributes = PropertyAttribute::DontDelete | PropertyAttribute::CustomAccessor;
        if (!defaultObjectWasCached)
            defaultObject->putDirectCustomAccessor(vm, name, value, (unsigned)attributes);
        exportNames.append(name);
        // We cannot assign a custom getter/setter to ESM exports.
        exportValues.append(jsNumber(defaultGlobalObject(lexicalGlobalObject)->INSPECT_MAX_BYTES));
        __NATIVE_MODULE_ASSERT_INCR;
    }

    put(JSC::Identifier::fromString(vm, "kMaxLength"_s), JSC::jsNumber(Bun::Buffer::kMaxLength));
    put(JSC::Identifier::fromString(vm, "kStringMaxLength"_s), JSC::jsNumber(Bun::Buffer::kStringMaxLength));

    JSC::JSObject* constants = JSC::constructEmptyObject(lexicalGlobalObject, globalObject->objectPrototype(), 2);
    Bun::putDirectNamed(vm, constants, "MAX_LENGTH"_s, JSC::jsNumber(Bun::Buffer::MAX_LENGTH));
    Bun::putDirectNamed(vm, constants, "MAX_STRING_LENGTH"_s, JSC::jsNumber(Bun::Buffer::MAX_STRING_LENGTH));

    put(JSC::Identifier::fromString(vm, "constants"_s), constants);

    JSC::Identifier atobI = JSC::Identifier::fromString(vm, "atob"_s);
    JSC::JSValue atobV = lexicalGlobalObject->get(globalObject, PropertyName(atobI));
    RETURN_IF_EXCEPTION(scope, );

    JSC::Identifier btoaI = JSC::Identifier::fromString(vm, "btoa"_s);
    JSC::JSValue btoaV = lexicalGlobalObject->get(globalObject, PropertyName(btoaI));
    RETURN_IF_EXCEPTION(scope, );

    put(atobI, atobV);
    put(btoaI, btoaV);

    auto* transcode = JSC::JSFunction::create(vm, globalObject, 3, "transcode"_s, jsBufferTranscode, ImplementationVisibility::Public, NoIntrinsic);

    put(JSC::Identifier::fromString(vm, "transcode"_s), transcode);

    auto* resolveObjectURL = JSC::JSFunction::create(vm, globalObject, 1, "resolveObjectURL"_s, Bun::Bindgen::Generated::ObjectURLRegistry::jsResolveObjectURL, ImplementationVisibility::Public, NoIntrinsic);

    put(JSC::Identifier::fromString(vm, "resolveObjectURL"_s), resolveObjectURL);

    put(JSC::Identifier::fromString(vm, "isAscii"_s), JSC::JSFunction::create(vm, globalObject, 1, "isAscii"_s, jsBufferConstructorFunction_isAscii, ImplementationVisibility::Public, NoIntrinsic));

    put(JSC::Identifier::fromString(vm, "isLatin1"_s), JSC::JSFunction::create(vm, globalObject, 1, "isLatin1"_s, jsBufferConstructorFunction_isLatin1, ImplementationVisibility::Public, NoIntrinsic));

    put(JSC::Identifier::fromString(vm, "isUtf8"_s), JSC::JSFunction::create(vm, globalObject, 1, "isUtf8"_s, jsBufferConstructorFunction_isUtf8, ImplementationVisibility::Public, NoIntrinsic));
}

} // namespace Zig
