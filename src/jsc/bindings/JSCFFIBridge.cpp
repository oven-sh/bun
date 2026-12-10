
#include "root.h"

#include <JavaScriptCore/BunFFI.h>
#include <JavaScriptCore/FFICallHost.h>
#include <JavaScriptCore/FFIConversions.h>
#include <JavaScriptCore/FFISignature.h>
#include <JavaScriptCore/FFIStubs.h>
#include <JavaScriptCore/FFIType.h>
#include <JavaScriptCore/FFIContext.h>
#include <JavaScriptCore/JSFFICallback.h>
#include <JavaScriptCore/JSFFIFunction.h>
#include <JavaScriptCore/JSNativeStdFunction.h>
#include <JavaScriptCore/JSArrayBuffer.h>
#include "GeneratedDomContext.h"
#include <JavaScriptCore/JSCJSValueInlines.h>
#include <JavaScriptCore/JSCast.h>
#include <JavaScriptCore/JSObject.h>
#include <wtf/text/MakeString.h>

#include "CodeGenerationFromStrings.h"
#include "ZigGlobalObject.h"
#include "headers-handwritten.h"
#include "napi.h"
#include "napi_handle_scope.h"

#if defined(BUN_DISABLE_FFI)

static JSC::EncodedJSValue throwBuiltWithoutFFI(JSC::JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    JSC::throwTypeError(globalObject, scope, "bun:ffi: this build of Bun does not call native functions"_s);
    return {};
}

extern "C" JSC::EncodedJSValue Bun__CreateJSCFFIFunction(Zig::GlobalObject* globalObject, const EncodedSlice*, const uint8_t*, unsigned, uint8_t, void*, JSC::EncodedJSValue, JSC::NativeFunction::Ptr)
{
    return throwBuiltWithoutFFI(globalObject);
}

extern "C" JSC::EncodedJSValue Bun__FFI__callSlowly(JSC::JSGlobalObject* globalObject, JSC::CallFrame*)
{
    return throwBuiltWithoutFFI(globalObject);
}

extern "C" JSC::EncodedJSValue Bun__FFI__valueOfResult(JSC::JSGlobalObject* globalObject, JSC::CallFrame*, uint64_t)
{
    return throwBuiltWithoutFFI(globalObject);
}

extern "C" JSC::EncodedJSValue Bun__CreateJSCFFIFunctionWithNapiEnv(Zig::GlobalObject* globalObject, napi_env, const EncodedSlice*, const uint8_t*, unsigned, uint8_t, void*)
{
    return throwBuiltWithoutFFI(globalObject);
}

extern "C" JSC::EncodedJSValue Bun__CreateJSCFFICallback(Zig::GlobalObject* globalObject, JSC::EncodedJSValue, const uint8_t*, unsigned, uint8_t, bool)
{
    return throwBuiltWithoutFFI(globalObject);
}

extern "C" void Bun__JSCFFICallbackClose(JSC::EncodedJSValue)
{
}

extern "C" uint64_t Bun__FFI__jsValueToSlotSlow(JSC::JSGlobalObject* globalObject, int32_t, bool* threw, JSC::EncodedJSValue)
{
    throwBuiltWithoutFFI(globalObject);
    *threw = true;
    return 0;
}

#else

static_assert(static_cast<uint8_t>(JSC::FFI::Type::Char) == 0, "FFI::Type tag drift");
static_assert(static_cast<uint8_t>(JSC::FFI::Type::Int64) == 7, "FFI::Type tag drift");
static_assert(static_cast<uint8_t>(JSC::FFI::Type::Uint64) == 8, "FFI::Type tag drift");
static_assert(static_cast<uint8_t>(JSC::FFI::Type::Pointer) == 12, "FFI::Type tag drift");
static_assert(static_cast<uint8_t>(JSC::FFI::Type::CString) == 14, "FFI::Type tag drift");
static_assert(static_cast<uint8_t>(JSC::FFI::Type::Int64Fast) == 15, "FFI::Type tag drift");
static_assert(static_cast<uint8_t>(JSC::FFI::Type::Uint64Fast) == 16, "FFI::Type tag drift");
static_assert(static_cast<uint8_t>(JSC::FFI::Type::Function) == 17, "FFI::Type tag drift");
static_assert(static_cast<uint8_t>(JSC::FFI::Type::JSValue) == 19, "FFI::Type tag drift");
static_assert(static_cast<uint8_t>(JSC::FFI::Type::Buffer) == 20, "FFI::Type tag drift");
static_assert(static_cast<uint8_t>(JSC::FFI::Type::BufferLength) == 21, "FFI::Type tag drift");

extern "C" JSC::EncodedJSValue Bun__CreateJSCFFIFunction(
    Zig::GlobalObject* globalObject,
    const EncodedSlice* symbolName,
    const uint8_t* argTypes,
    unsigned argCount,
    uint8_t returnType,
    void* target,
    JSC::EncodedJSValue ownerValue,
    JSC::NativeFunction::Ptr hostFunction)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    Vector<JSC::FFI::Type, 8> arguments;
    arguments.reserveInitialCapacity(argCount);
    for (unsigned i = 0; i < argCount; ++i)
        arguments.append(static_cast<JSC::FFI::Type>(argTypes[i]));

    RefPtr<JSC::FFI::Signature> signature = JSC::FFI::Signature::tryCreate(arguments.span(), static_cast<JSC::FFI::Type>(returnType));
    if (!signature) {
        JSC::throwTypeError(globalObject, scope, "bun:ffi: unsupported signature"_s);
        RELEASE_AND_RETURN(scope, {});
    }

    JSC::JSObject* owner = JSC::JSValue::decode(ownerValue).getObject();

    WTF::String name = symbolName ? Zig::toStringCopy(*symbolName) : WTF::String();
    JSC::JSFFIFunction* function = JSC::JSFFIFunction::create(vm, globalObject, globalObject->ffiFunctionStructure(), signature.releaseNonNull(), target, name, owner, nullptr, hostFunction);
    RETURN_IF_EXCEPTION(scope, {});
    if (!function)
        RELEASE_AND_RETURN(scope, {});

    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(function));
}

// For src/cc/entries.h, which follows the calling convention of the system.
extern "C" JSC::EncodedJSValue Bun__FFI__callSlowly(JSC::JSGlobalObject* globalObject, JSC::CallFrame* callFrame)
{
    return JSC::FFI::ffiHostCall(globalObject, callFrame);
}

extern "C" JSC::EncodedJSValue Bun__FFI__valueOfResult(JSC::JSGlobalObject* globalObject, JSC::CallFrame* callFrame, uint64_t result)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    RETURN_IF_EXCEPTION(scope, {});
    auto type = uncheckedDowncast<JSC::JSFFIFunction>(callFrame->jsCallee())->signature().returnType();
    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(JSC::FFI::jsValueFromSlot(globalObject, globalObject->ffiContext(), type, result)));
}

// The caller in JavaScript does not pass a `napi_env`.
extern "C" JSC::EncodedJSValue Bun__CreateJSCFFIFunctionWithNapiEnv(
    Zig::GlobalObject* globalObject,
    napi_env env,
    const EncodedSlice* symbolName,
    const uint8_t* argTypes,
    unsigned argCount,
    uint8_t returnType,
    void* target)
{
    using namespace JSC::FFI;
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    static_assert(Signature::maxArguments <= 32);
    uint32_t isEnv = 0;
    Vector<Type, 8> arguments(argCount, [&](size_t i) {
        auto type = static_cast<Type>(argTypes[i]);
        if (type != Type::RESERVED_WasNapiEnv)
            return type;
        isEnv |= 1u << i;
        return Type::Pointer;
    });

    RefPtr<Signature> signature = Signature::tryCreate(arguments.span(), static_cast<Type>(returnType));
    if (!signature)
        return JSC::throwVMTypeError(globalObject, scope, "bun:ffi: unsupported signature"_s);

    auto call = [env, signature = signature.releaseNonNull(), isEnv, target](JSC::JSGlobalObject* globalObject, JSC::CallFrame* callFrame) -> JSC::EncodedJSValue {
        auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
        FFIContext& context = globalObject->ffiContext();
        StringArena::Scope arenaScope(context);

        unsigned count = signature->argumentCount();
        uint64_t slots[Signature::maxArguments + 1];
        for (unsigned i = 0, next = 0; i < count; ++i) {
            if (isEnv >> i & 1) {
                slots[i] = std::bit_cast<uintptr_t>(env);
                continue;
            }
            writeSlotFromJSValue(globalObject, context, signature->argumentType(i), callFrame->argument(next++), slots[i], &context.stringArena());
            RETURN_IF_EXCEPTION(scope, {});
        }
        slots[count] = 0;

        Bun::NapiHandleScope handleScope(env->globalObject());
        if (const Stubs* stubs = Stubs::current())
            invokeThroughStub(stubs->invoke(), signature.get(), target, slots);
        else if (auto thunk = signature->invokeThunk())
            thunk.taggedPtr<InvokeThunkFunction>()(target, slots);
        else {
            JSC::throwOutOfMemoryError(globalObject, scope);
            return {};
        }
        env->throwPendingException();
        RETURN_IF_EXCEPTION(scope, {});

        JSC::JSValue result = jsValueFromSlot(globalObject, context, signature->returnType(), slots[count]);
        RETURN_IF_EXCEPTION(scope, {});
        return JSC::JSValue::encode(result ? result : JSC::jsUndefined());
    };
    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(JSC::JSNativeStdFunction::create(vm, globalObject, argCount - std::popcount(isEnv), Zig::toStringCopy(*symbolName), WTF::move(call))));
}

static void Bun__jscFFIThreadsafeDispatch(JSC::FFI::ThreadsafeInvocation& invocation)
{
    static_assert(sizeof(WebCore::ScriptExecutionContextIdentifier) <= sizeof(void*));
    auto contextId = static_cast<WebCore::ScriptExecutionContextIdentifier>(reinterpret_cast<uintptr_t>(invocation.embedderContext()));
    WebCore::ScriptExecutionContext::postTaskTo(contextId, [protectedInvocation = Ref { invocation }](WebCore::ScriptExecutionContext&) mutable { JSC::FFI::runThreadsafeInvocation(protectedInvocation.get()); });
}

extern "C" JSC::EncodedJSValue Bun__CreateJSCFFICallback(
    Zig::GlobalObject* globalObject,
    JSC::EncodedJSValue callableValue,
    const uint8_t* argTypes,
    unsigned argCount,
    uint8_t returnType,
    bool threadsafe)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (threadsafe) {
        static std::once_flag registerDispatch;
        std::call_once(registerDispatch, [] {
            JSC::FFI::FFIContext::setThreadsafeDispatch(Bun__jscFFIThreadsafeDispatch);
        });
    }

    JSC::JSObject* callable = JSC::JSValue::decode(callableValue).getObject();
    if (!callable || !callable->isCallable()) [[unlikely]] {
        JSC::throwTypeError(globalObject, scope, "bun:ffi: JSCallback requires a function"_s);
        RELEASE_AND_RETURN(scope, {});
    }

    Vector<JSC::FFI::Type, 8> arguments;
    arguments.reserveInitialCapacity(argCount);
    for (unsigned i = 0; i < argCount; ++i)
        arguments.append(static_cast<JSC::FFI::Type>(argTypes[i]));

    RefPtr<JSC::FFI::Signature> signature = JSC::FFI::Signature::tryCreate(arguments.span(), static_cast<JSC::FFI::Type>(returnType));
    if (!signature) {
        JSC::throwTypeError(globalObject, scope, "bun:ffi: unsupported callback signature"_s);
        RELEASE_AND_RETURN(scope, {});
    }

    void* embedderContext = nullptr;
    if (threadsafe) {
        auto* scriptExecutionContext = globalObject->scriptExecutionContext();
        if (!scriptExecutionContext) [[unlikely]] {
            JSC::throwTypeError(globalObject, scope, "bun:ffi: no script execution context for a threadsafe JSCallback"_s);
            RELEASE_AND_RETURN(scope, {});
        }
        embedderContext = reinterpret_cast<void*>(static_cast<uintptr_t>(scriptExecutionContext->identifier()));
    }
    JSC::JSFFICallback* callback = JSC::FFI::createCallback(globalObject, signature.releaseNonNull(), callable, threadsafe, embedderContext);
    RETURN_IF_EXCEPTION(scope, {});
    if (!callback)
        RELEASE_AND_RETURN(scope, {});

    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(callback));
}

extern "C" void Bun__JSCFFICallbackClose(JSC::EncodedJSValue callbackValue)
{
    if (auto* callback = dynamicDowncast<JSC::JSFFICallback>(JSC::JSValue::decode(callbackValue)))
        callback->close();
}

// Implements JSVALUE_TO_SLOT_SLOW in src/runtime/ffi/FFI.h. Converts a cc() wrapper's arguments the way dlopen() does.
extern "C" uint64_t Bun__FFI__jsValueToSlotSlow(JSC::JSGlobalObject* globalObject, int32_t abiType, bool* threw, JSC::EncodedJSValue encodedValue)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto type = static_cast<JSC::FFI::Type>(abiType);
    JSC::JSValue value = JSC::JSValue::decode(encodedValue);

    // The wrapper already holds raw pointers into the buffers of earlier arguments, and JS could free those buffers.
    // writeSlotFromJSValue runs JS to get `ptr` or a number from an object, so read `ptr` here without running a getter.
    bool isPointer = type == JSC::FFI::Type::Pointer || type == JSC::FFI::Type::CString || type == JSC::FFI::Type::Function;
    bool asksObjects = type != JSC::FFI::Type::Bool && type != JSC::FFI::Type::Buffer;
    if (auto* object = value.getObject(); asksObjects && object && !(isPointer && (object->inherits<JSC::JSArrayBuffer>() || object->inherits<JSC::JSFFICallback>()))) {
        value = isPointer ? object->getDirect(vm, JSC::Identifier::fromString(vm, "ptr"_s)) : JSC::JSValue();
        if (!value || !(value.isNumber() || value.isBigInt())) {
            JSC::throwTypeError(globalObject, scope, makeString("bun:ffi cannot convert argument to '"_s, JSC::FFI::name(type), '\''));
            *threw = true;
            return 0;
        }
    }

    uint64_t slot = 0;
    // Nothing could free a transcoded `cstring` after the call, so pass a null arena, which makes a JS string throw.
    JSC::FFI::writeSlotFromJSValue(globalObject, globalObject->ffiContext(), type, value, slot, nullptr);
    if (scope.exception()) [[unlikely]] {
        *threw = true;
        return 0;
    }
    return slot;
}

#endif // defined(BUN_DISABLE_FFI)

extern "C" JSC::EncodedJSValue Bun__CreateFunctionForNapiCallback(napi_env env, const EncodedSlice* symbolName, napi_callback callback)
{
    return JSC::JSValue::encode(Zig::NapiClass::create(env->vm(), env, Zig::toStringCopy(*symbolName), callback, nullptr, 0, nullptr));
}

extern "C" bool Bun__FFI__copyShortText(JSC::JSCell* cell, char* into, size_t room)
{
    auto* string = dynamicDowncast<JSC::JSString>(cell);
    auto* impl = string ? string->tryGetValueImpl() : nullptr;
    if (!impl || !impl->is8Bit() || impl->length() >= room || !charactersAreAllASCII(impl->span8()))
        return false;
    memcpy(into, impl->span8().data(), impl->length());
    into[impl->length()] = 0;
    return true;
}

extern "C" bool Bun__FFI__isDisabled()
{
#if defined(BUN_DISABLE_FFI)
    return true;
#else
    return false;
#endif
}

extern "C" void Bun__FFI__throwIfOnlyStaticCodeRuns(JSC::JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    THROW_AND_RETURN_IF_CODE_GENERATION_FROM_STRINGS_IS_STRICT(globalObject, scope, );
}

extern "C" void Bun__FFI__throwIfDisabled(JSC::JSGlobalObject* globalObject)
{
#if defined(BUN_DISABLE_FFI)
    throwBuiltWithoutFFI(globalObject);
#else
    UNUSED_PARAM(globalObject);
#endif
}
