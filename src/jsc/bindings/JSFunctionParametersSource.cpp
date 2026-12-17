#include "root.h"

#include "AsyncContextFrame.h"
#include "headers-handwritten.h"
#include <JavaScriptCore/AOTHost.h>
#include <JavaScriptCore/FunctionExecutable.h>
#include <JavaScriptCore/FunctionPrototype.h>
#include <JavaScriptCore/JSBoundFunction.h>
#include <JavaScriptCore/JSFunction.h>
#include <JavaScriptCore/ObjectPrototype.h>
#include <JavaScriptCore/ProxyObject.h>

// What a `toString` other than that of Function.prototype or Object.prototype returns, or undefined if the function has none.
extern "C" [[ZIG_EXPORT(zero_is_throw)]] JSC::EncodedJSValue Bun__JSFunction__overriddenSource(JSC::JSGlobalObject* globalObject, JSC::EncodedJSValue encodedValue)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSC::JSValue value = JSC::JSValue::decode(encodedValue);
    if (auto* frame = dynamicDowncast<AsyncContextFrame>(value))
        value = frame->callback.get();
    JSC::JSObject* function = value.getObject();
    if (!function)
        return JSC::JSValue::encode(JSC::jsUndefined());
    JSC::PropertySlot slot(function, JSC::PropertySlot::InternalMethodType::Get);
    bool hasToString = function->getPropertySlot(globalObject, vm.propertyNames->toString, slot);
    RETURN_IF_EXCEPTION(scope, {});
    if (!hasToString || slot.slotBase()->inherits<JSC::FunctionPrototype>() || slot.slotBase()->inherits<JSC::ObjectPrototype>())
        return JSC::JSValue::encode(JSC::jsUndefined());
    JSC::JSValue toString = slot.getValue(globalObject, vm.propertyNames->toString);
    RETURN_IF_EXCEPTION(scope, {});
    auto callData = JSC::getCallData(toString);
    if (callData.type == JSC::CallData::Type::None)
        return JSC::JSValue::encode(JSC::jsUndefined());
    JSC::JSValue returned = JSC::call(globalObject, toString, callData, function, JSC::ArgList());
    RETURN_IF_EXCEPTION(scope, {});
    JSC::JSString* text = returned.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSC::JSValue::encode(text);
}

extern "C" JSC::EncodedJSValue Bun__JSFunction__behindBindingsAndProxies(JSC::EncodedJSValue encodedValue)
{
    JSC::JSValue value = JSC::JSValue::decode(encodedValue);
    if (auto* frame = dynamicDowncast<AsyncContextFrame>(value))
        value = frame->callback.get();
    while (true) {
        if (auto* bound = dynamicDowncast<JSC::JSBoundFunction>(value))
            value = bound->targetFunction();
        else if (auto* proxy = dynamicDowncast<JSC::ProxyObject>(value))
            value = proxy->target();
        else
            return JSC::JSValue::encode(value);
    }
}

// JSC's source for a function starts at its parameter list, not at `function` or its name.
extern "C" BunString Bun__JSFunction__sourceFromParameters(JSC::EncodedJSValue encodedValue, bool* isArrowFunction)
{
    JSC::JSValue value = JSC::JSValue::decode(encodedValue);
    if (auto* frame = dynamicDowncast<AsyncContextFrame>(value))
        value = frame->callback.get();
    auto* function = dynamicDowncast<JSC::JSFunction>(value);
    if (!function)
        return { BunStringTag::Dead };
    const JSC::SourceCode* source = function->sourceCode();
    if (!source || function->jsExecutable()->isClass())
        return { BunStringTag::Dead };
    *isArrowFunction = JSC::isArrowFunctionParseMode(function->jsExecutable()->parseMode());
    return Bun::toStringRef(source->view().toString()).leak();
}

// A function that `bun test --aot` compiled has no executable. Its text is the whole function, as toString() gives it.
extern "C" BunString Bun__JSFunction__compiledSource(JSC::EncodedJSValue encodedValue, bool* isTextLeftOut)
{
    JSC::JSValue value = JSC::JSValue::decode(encodedValue);
    if (auto* frame = dynamicDowncast<AsyncContextFrame>(value))
        value = frame->callback.get();
    JSC::JSObject* callee = value.getObject();
    if (!callee || !callee->vm().hasCompiledCode() || !JSC::AOT::CompiledCallee::isCompiledCallee(callee))
        return { BunStringTag::Dead };
    auto kind = JSC::AOT::CompiledCallee::kind(callee);
    if (kind == JSC::AOT::CompiledCallee::FunctionKind::Class || kind == JSC::AOT::CompiledCallee::FunctionKind::Builtin)
        return { BunStringTag::Dead };
    JSC::JSGlobalObject* globalObject = callee->globalObject();
    JSC::VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSC::JSValue shown = JSC::AOT::CompiledCallee::sourceText(globalObject, callee);
    if (scope.exception()) [[unlikely]] {
        (void)scope.tryClearException();
        return { BunStringTag::Dead };
    }
    // Without the text it shows "[native code]".
    JSC::JSString* text = JSC::AOT::CompiledCallee::sourceStringIfCreated(vm, callee);
    if (!text || text != shown.asCell()) {
        *isTextLeftOut = true;
        return { BunStringTag::Dead };
    }
    WTF::String string = text->value(globalObject);
    if (scope.exception()) [[unlikely]] {
        (void)scope.tryClearException();
        return { BunStringTag::Dead };
    }
    return Bun::toStringRef(string).leak();
}
