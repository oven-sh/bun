
#include "root.h"

#include <JavaScriptCore/BunFFI.h>
#include <JavaScriptCore/FFICallHost.h>
#include <JavaScriptCore/FFIConversions.h>
#include <JavaScriptCore/FFISignature.h>
#include <JavaScriptCore/FFIType.h>
#include <JavaScriptCore/FFIContext.h>
#include <JavaScriptCore/JSFFICallback.h>
#include <JavaScriptCore/JSFFIFunction.h>
#include <JavaScriptCore/JSArrayBuffer.h>
#include "GeneratedDomContext.h"
#include <JavaScriptCore/JSCJSValueInlines.h>
#include <JavaScriptCore/JSCast.h>
#include <JavaScriptCore/JSObject.h>
#include <JavaScriptCore/ThreadRestriction.h>
#include <wtf/text/MakeString.h>

#include "BunClientData.h"
#include "SharedNative.h"
#include "ZigGlobalObject.h"
#include "headers-handwritten.h"

#if defined(BUN_DISABLE_FFI)

static JSC::EncodedJSValue throwBuiltWithoutFFI(JSC::JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    JSC::throwTypeError(globalObject, scope, "bun:ffi: this build of Bun does not call native functions"_s);
    return {};
}

extern "C" JSC::EncodedJSValue Bun__CreateJSCFFIFunction(Zig::GlobalObject* globalObject, const EncodedSlice*, const uint8_t*, unsigned, uint8_t, void*, JSC::EncodedJSValue)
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
static_assert(static_cast<uint8_t>(JSC::FFI::Type::Uint32) == 6, "FFI::Type tag drift");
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
    JSC::EncodedJSValue ownerValue)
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
    JSC::JSFFIFunction* function = JSC::JSFFIFunction::create(vm, globalObject, globalObject->ffiFunctionStructure(), signature.releaseNonNull(), target, name, owner, nullptr);
    RETURN_IF_EXCEPTION(scope, {});
    if (!function)
        RELEASE_AND_RETURN(scope, {});

    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(function));
}

// Of a root VM and its Threads. One that is collected without `close()` stays counted: what it is for may still call it.
static std::atomic<unsigned>& openThreadsafeCallbacks(JSC::VM& vm)
{
    return WebCore::clientData(vm.rootVM())->openThreadsafeFFICallbacks;
}

static void Bun__jscFFIThreadsafeDispatch(JSC::FFI::ThreadsafeInvocation& invocation)
{
    if (JSC::threadsEnabled() && invocation.callback()->owningVM().isThreadVM()) [[unlikely]] {
        Bun::Bindgen::Owner owner { invocation.callback()->owningVM(), reinterpret_cast<uintptr_t>(invocation.embedderContext()) };
        return Bun::postToOwner(owner, [protectedInvocation = Ref { invocation }] { JSC::FFI::runThreadsafeInvocation(protectedInvocation.get()); });
    }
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
    if (threadsafe && vm.isThreadVM()) {
        // The context of a Thread goes on to the next one.
        embedderContext = reinterpret_cast<void*>(Bun::Bindgen::becomeOwnerThatTakesTasks(vm));
    } else if (threadsafe) {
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
    if (threadsafe)
        ++openThreadsafeCallbacks(vm);

    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(callback));
}

extern "C" void Bun__JSCFFICallbackClose(JSC::EncodedJSValue callbackValue)
{
    if (auto* callback = dynamicDowncast<JSC::JSFFICallback>(JSC::JSValue::decode(callbackValue))) {
        JSC::CellLocker locker { callback };
        if (callback->isThreadsafe() && !callback->isClosed())
            --openThreadsafeCallbacks(callback->vm());
        callback->close();
    }
}

// Implements JSVALUE_TO_SLOT_SLOW in src/runtime/ffi/FFI.h. Converts a cc() wrapper's arguments the way dlopen() does.
extern "C" uint64_t Bun__FFI__jsValueToSlotSlow(JSC::JSGlobalObject* globalObject, int32_t abiType, bool* threw, JSC::EncodedJSValue encodedValue)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto type = static_cast<JSC::FFI::Type>(abiType);
    JSC::JSValue value = JSC::JSValue::decode(encodedValue);

    // The wrapper already holds raw pointers into the buffers of earlier arguments, and JS could free those buffers.
    // writeSlotFromJSValue only runs JS to get `ptr` from an object, so read it here without running a getter.
    bool isPointer = type == JSC::FFI::Type::Pointer || type == JSC::FFI::Type::CString || type == JSC::FFI::Type::Function;
    if (auto* object = value.getObject(); isPointer && object && !object->inherits<JSC::JSArrayBuffer>() && !object->inherits<JSC::JSFFICallback>()) {
        // Throws on another thread. getDirect() does not go through the method table.
        if (JSC::isRestrictedToThread(object)) [[unlikely]] {
            object->isExtensible(globalObject);
            if (scope.exception()) {
                *threw = true;
                return 0;
            }
        }
        value = object->getDirect(vm, JSC::Identifier::fromString(vm, "ptr"_s));
        if (!value || !(value.isNumber() || value.isBigInt())) {
            JSC::throwTypeError(globalObject, scope, makeString("bun:ffi cannot convert argument to '"_s, JSC::FFI::name(type), '\'').impl());
            *threw = true;
            return 0;
        }
    }

    // Converting an object to a small integer would call its valueOf().
    if (type <= JSC::FFI::Type::Uint32 && value.isObject()) {
        JSC::throwTypeError(globalObject, scope, makeString("bun:ffi cannot convert argument to '"_s, JSC::FFI::name(type), '\'').impl());
        *threw = true;
        return 0;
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

// Making the context stops the other threads, and one of them can detach a buffer first.
// So Bun__FFI__jsValueToSlotSlow must find it made: its caller holds pointers into buffers that are not pinned yet.
extern "C" void Bun__FFI__ensureContext([[maybe_unused]] JSC::JSGlobalObject* globalObject)
{
#if !defined(BUN_DISABLE_FFI)
    globalObject->ffiContext();
#endif
}

extern "C" JSC::EncodedJSValue Bun__FFI__CString__transcode(JSC::JSGlobalObject*, JSC::EncodedJSValue ptr, JSC::EncodedJSValue byteOffset, JSC::EncodedJSValue byteLength);

// With threads, replaces the cstring result of a cc() function with its JSValue. It can point into a buffer, so no poll may come before the copy.
extern "C" void Bun__FFI__encodeCString([[maybe_unused]] JSC::CallFrame* callFrame, [[maybe_unused]] JSC::EncodedJSValue* result)
{
#if !defined(BUN_DISABLE_FFI)
    auto* globalObject = callFrame->jsCallee()->realm();
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    uintptr_t address = *result;
    *result = JSC::JSValue::encode(address ? JSC::jsDoubleNumber(address) : JSC::jsNull());
    RETURN_IF_EXCEPTION(scope, );
    // A call of `.native` gives the address. See jsReturningCString().
    JSC::JSValue receiver = callFrame->thisValue();
    if (!address || !receiver.isSymbol() || !asSymbol(receiver)->uid().isPrivate())
        return;
    scope.release();
    *result = Bun__FFI__CString__transcode(globalObject, *result, JSC::encodedJSUndefined(), JSC::encodedJSUndefined());
#endif
}

extern "C" void Bun__FFI__callWithThreads([[maybe_unused]] JSC::CallFrame* callFrame, [[maybe_unused]] void (*invoke)(void*), [[maybe_unused]] void* call, [[maybe_unused]] JSC::EncodedJSValue* cstringResult)
{
#if !defined(BUN_DISABLE_FFI)
    auto encodeResult = [&] { Bun__FFI__encodeCString(callFrame, cstringResult); };
    ScopedLambda<void()> didReturn { encodeResult };
    JSC::FFI::callWithThreads(callFrame, [&] { invoke(call); }, cstringResult ? &didReturn : nullptr);
#endif
}

// Another thread can call one at any time, and none of them keeps the event loop alive.
extern "C" [[ZIG_EXPORT(nothrow)]] bool Bun__FFI__hasThreadsafeCallbacks()
{
#if defined(BUN_DISABLE_FFI)
    return false;
#else
    return openThreadsafeCallbacks(defaultGlobalObject()->vm());
#endif
}

extern "C" void Bun__FFI__throwIfDisabled(JSC::JSGlobalObject* globalObject)
{
#if defined(BUN_DISABLE_FFI)
    throwBuiltWithoutFFI(globalObject);
#else
    UNUSED_PARAM(globalObject);
#endif
}
