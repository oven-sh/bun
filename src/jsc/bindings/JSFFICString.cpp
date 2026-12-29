#include "root.h"

#include "JSFFICString.h"

#include "ExistingArrayBuffer.h"
#include "RemovableFeatures.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/FunctionPrototype.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSNativeStdFunction.h>
#include <cmath>

extern "C" JSC::EncodedJSValue Bun__FFI__CString__transcode(JSC::JSGlobalObject*, JSC::EncodedJSValue ptr, JSC::EncodedJSValue byteOffset, JSC::EncodedJSValue byteLength);

namespace Bun {

using namespace JSC;

static JSC_DECLARE_HOST_FUNCTION(callFFICString);
static JSC_DECLARE_HOST_FUNCTION(constructFFICString);

const ClassInfo JSFFICStringConstructor::s_info = { "CString"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSFFICStringConstructor) };

JSFFICStringConstructor::JSFFICStringConstructor(VM& vm, Structure* structure)
    : Base(vm, structure, callFFICString, constructFFICString)
{
}

JSFFICStringConstructor* JSFFICStringConstructor::create(VM& vm, JSGlobalObject* globalObject)
{
    auto* structure = createStructure(vm, globalObject, globalObject->functionPrototype());
    JSFFICStringConstructor* constructor = new (NotNull, allocateCell<JSFFICStringConstructor>(vm)) JSFFICStringConstructor(vm, structure);
    constructor->finishCreation(vm);
    return constructor;
}

void JSFFICStringConstructor::finishCreation(VM& vm)
{
    Base::finishCreation(vm, 3, "CString"_s, PropertyAdditionMode::WithoutStructureTransition);
}

JSC_DEFINE_HOST_FUNCTION(callFFICString, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    BUN_REMOVABLE_HOST_FUNCTION_DEFINITION(Ffi, callFFICString);
    return constructFFICString(globalObject, callFrame);
}

static inline bool isSafeIntegerValue(JSValue value)
{
    if (value.isInt32())
        return true;
    if (!value.isDouble())
        return false;
    double number = value.asDouble();
    return std::isfinite(number) && std::trunc(number) == number && std::abs(number) <= maxSafeInteger();
}

// callFFICString() calls this by name. Out of line, the record of the removable definition stays in this function.
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(constructFFICString, NEVER_INLINE, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    BUN_REMOVABLE_HOST_FUNCTION_DEFINITION(Ffi, constructFFICString);
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue ptrValue = callFrame->argument(0);
    JSValue byteOffset = callFrame->argument(1);
    JSValue byteLength = callFrame->argument(2);

    bool hasPointer = ptrValue.toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (!hasPointer)
        return JSValue::encode(jsEmptyString(vm));

    JSValue offsetArgument = byteOffset.toBoolean(globalObject) ? byteOffset : jsNumber(0);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue lengthArgument = isSafeIntegerValue(byteLength) ? byteLength : jsUndefined();
    JSValue transcoded = JSValue::decode(Bun__FFI__CString__transcode(globalObject, JSValue::encode(ptrValue), JSValue::encode(offsetArgument), JSValue::encode(lengthArgument)));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(transcoded);
}

// The result can point into an argument, which another thread can free as soon as this one runs any JavaScript.
static EncodedJSValue callAndReadCString(JSGlobalObject* globalObject, CallFrame* callFrame, JSValue function)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    ArgList arguments { callFrame };
    // Growing detaches their buffers even during the call.
    Vector<ArrayBuffer::OwnersOfWasmMemory, 1> wasmMemories;
    for (size_t i = 0; i < arguments.size(); ++i) {
        if (auto* buffer = existingArrayBuffer(arguments.at(i)); buffer && buffer->isWasmMemory())
            wasmMemories.append(buffer->ownersOfWasmMemory());
    }

    JSValue pointer = JSC::call(globalObject, function, JSC::getCallData(function), jsUndefined(), arguments);
    RETURN_IF_EXCEPTION(scope, {});
    if (pointer.isNull())
        return JSValue::encode(pointer);
    RELEASE_AND_RETURN(scope, Bun__FFI__CString__transcode(globalObject, JSValue::encode(pointer), encodedJSUndefined(), encodedJSUndefined()));
}

JSC_DEFINE_HOST_FUNCTION(jsReturningCString, (JSGlobalObject * realm, CallFrame* callFrame))
{
    JSValue function = callFrame->argument(0);
    auto call = [function](JSGlobalObject* globalObject, CallFrame* frame) { return callAndReadCString(globalObject, frame, function); };
    return JSValue::encode(JSNativeStdFunction::create(getVM(realm), realm, 0, emptyString(), WTF::move(call), function));
}

}

extern "C" JSC::EncodedJSValue Bun__FFI__CStringConstructor(JSC::JSGlobalObject* globalObject)
{
    return JSC::JSValue::encode(defaultGlobalObject(globalObject)->JSFFICStringConstructor());
}
