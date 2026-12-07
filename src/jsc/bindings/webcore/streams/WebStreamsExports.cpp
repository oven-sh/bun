#include "config.h"
#include "WebStreamsInternals.h"

#include "ErrorCode.h"
#include "ExceptionCode.h"
#include "JSDOMExceptionHandling.h"
#include "JSDOMGlobalObject.h"
#include "JSDOMWrapperCache.h"
#include "JSReadableStream.h"
#include "JSReadableStreamDefaultController.h"
#include "ModuleGraph.h"
#include "WebCoreJSBuiltins.h"
#include "GeneratedReadableStream.h"
#include "ZigGlobalObject.h"

#include <JavaScriptCore/CallData.h>
#include <JavaScriptCore/FunctionExecutable.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSFunction.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/MicrotaskQueue.h>

// The extern "C" / Rust FFI surface. Every symbol name, signature, and ReadableStreamTag
// discriminant (Invalid=-1, JavaScript=0, Blob=1, File=2, Bytes=4)
// is frozen by ReadableStream.rs's assert_ffi_discr!.

namespace Bun {
namespace WebStreams {

using namespace JSC;
using WebCore::JSReadableStream;

// Shared brand check of every consumer entry point; throws ERR_INVALID_ARG_TYPE.
static JSReadableStream* toReadableStream(Zig::GlobalObject* globalObject, ThrowScope& scope, EncodedJSValue encodedStream)
{
    JSValue streamValue = JSValue::decode(encodedStream);
    auto* stream = dynamicDowncast<JSReadableStream>(streamValue);
    if (!stream) [[unlikely]]
        Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "stream"_s, "ReadableStream"_s, streamValue);
    return stream;
}

} // namespace WebStreams
} // namespace Bun

using namespace JSC;
using namespace WebCore;
using namespace Bun::WebStreams;
using Bun::Bindgen::Generated::JSBlobInternalReadableStreamSource;
using Bun::Bindgen::Generated::JSBytesInternalReadableStreamSource;
using Bun::Bindgen::Generated::JSFileInternalReadableStreamSource;

// A JSReadableStream's tag and native source. Pure: no scope, no traps, no script.
static int32_t tagOfStream(JSReadableStream* stream, void** ptr)
{
    // An errored stream reads as a JS stream: its readers get the stored error, which the native source does not have.
    if (stream->m_state == ReadableStreamState::Errored)
        return 0;
    // The RAW handle slot, not nativePtrForJS(): a transferred stream still tags.
    JSValue handle = stream->m_nativePtr.get();
    if (handle.isEmpty() || !handle.isCell())
        return 0;
    JSCell* handleCell = handle.asCell();
    if (auto* blobSource = dynamicDowncast<JSBlobInternalReadableStreamSource>(handleCell)) {
        *ptr = blobSource->wrapped();
        return 1;
    }
    if (auto* fileSource = dynamicDowncast<JSFileInternalReadableStreamSource>(handleCell)) {
        *ptr = fileSource->wrapped();
        return 2;
    }
    if (auto* bytesSource = dynamicDowncast<JSBytesInternalReadableStreamSource>(handleCell)) {
        *ptr = bytesSource->wrapped();
        return 4;
    }
    return 0;
}

// Re-tag a value known to be a stream (one a Strong/Weak handle holds). -1, `*ptr` untouched, if it is not one after all.
extern "C" int32_t ReadableStreamTag__taggedStream(JSC::EncodedJSValue value, void** ptr)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(value));
    return stream ? tagOfStream(stream, ptr) : -1;
}

// The tag for a consumer that would read the native source itself. A stream that was started or locked reads as a JS stream.
extern "C" int32_t ReadableStreamTag__unstarted(JSC::EncodedJSValue value, void** ptr)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(value));
    if (!stream)
        return -1;
    return stream->hasPendingNativeSource() ? tagOfStream(stream, ptr) : 0;
}

extern "C" int32_t ReadableStreamTag__tagged(Zig::GlobalObject* globalObject, JSC::EncodedJSValue* possibleReadableStream, void** ptr)
{
    JSValue value = JSValue::decode(*possibleReadableStream);
    if (!value.isCell())
        return -1;
    JSObject* object = value.getObject();
    if (!object)
        return -1;

    auto& vm = JSC::getVM(globalObject);

    if (auto* stream = dynamicDowncast<JSReadableStream>(object))
        return tagOfStream(stream, ptr);

    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!isNonHostAsyncGeneratorFunction(object)) {
        JSValue iteratorMethod = object->getIfPropertyExists(globalObject, vm.propertyNames->asyncIteratorSymbol);
        RETURN_IF_EXCEPTION(scope, -1);
        if (!iteratorMethod || !iteratorMethod.isCallable())
            return -1;
    }

    auto* stream = readableStreamFromAsyncIterator(globalObject, object);
    RETURN_IF_EXCEPTION(scope, -1);
    *possibleReadableStream = JSValue::encode(stream);
    return 0;
}

extern "C" bool ReadableStream__tee(JSC::EncodedJSValue possibleReadableStream, Zig::GlobalObject* globalObject, JSC::EncodedJSValue* possibleReadableStream1, JSC::EncodedJSValue* possibleReadableStream2)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    if (!stream) [[unlikely]]
        return false;

    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    // Both bodies share each chunk on purpose. The spec's copy (cloneForBranch2) costs the size of the body for each clone (whatwg/streams#1156).
    auto branches = readableStreamTee(globalObject, stream, /* isBodyClone */ true);
    RETURN_IF_EXCEPTION(scope, false);

    *possibleReadableStream1 = JSValue::encode(branches.first);
    *possibleReadableStream2 = JSValue::encode(branches.second);
    return true;
}

extern "C" bool ReadableStream__is(JSC::EncodedJSValue value)
{
    return !!dynamicDowncast<JSReadableStream>(JSValue::decode(value));
}

extern "C" bool ReadableStream__isDisturbed(JSC::EncodedJSValue possibleReadableStream, Zig::GlobalObject*)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    return stream && stream->m_disturbed;
}

extern "C" bool ReadableStream__isLocked(JSC::EncodedJSValue possibleReadableStream, Zig::GlobalObject*)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    return stream && isReadableStreamLocked(stream);
}

// cancel / cancelWithReason / error: the source's own cancel failure is the cancel promise's rejection
// (marked handled); anything thrown synchronously is left pending for the Rust wrapper (check_slow).
extern "C" [[ZIG_EXPORT(check_slow)]] void ReadableStream__cancel(JSC::EncodedJSValue possibleReadableStream, Zig::GlobalObject* globalObject)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    if (!stream) [[unlikely]]
        return;
    // A direct/native consumer locks the stream without a reader; its teardown is owned by
    // the controller close/detach path, never by readableStreamCancel.
    if (!stream->m_reader)
        return;

    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue reason = WebCore::createDOMException(globalObject, WebCore::ExceptionCode::AbortError);
    RETURN_IF_EXCEPTION(scope, );
    auto* result = readableStreamCancel(globalObject, stream, reason);
    RETURN_IF_EXCEPTION(scope, );
    markPromiseAsHandled(vm, result);
}

extern "C" [[ZIG_EXPORT(check_slow)]] void ReadableStream__cancelWithReason(JSC::EncodedJSValue possibleReadableStream, Zig::GlobalObject* globalObject, JSC::EncodedJSValue reason)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    if (!stream) [[unlikely]]
        return;

    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* result = readableStreamCancel(globalObject, stream, JSValue::decode(reason));
    RETURN_IF_EXCEPTION(scope, );
    markPromiseAsHandled(vm, result);
}

// `destroyer` of internal/streams/destroy, read off internal/streams/native-readable: under --aot an export that native code reads is out of sight of compiled code, and no library code reads this one.
static JSValue nodeStreamDestroyer(Zig::GlobalObject* globalObject)
{
    return BUN_REQUIRE_INTERNAL_MODULE(globalObject, InternalStreamsNativeReadable, "native:NewCppFunction:streams/BunStreamConsumers.cpp:jsFunctionTransferToNativeReadableStream", "destroyer"_s);
}

// The `sinkOwner` slot of the source of a transferred stream holds the node:stream Readable that took it. A File source takes none.
WriteBarrier<Unknown>* Bun::WebStreams::nativeSourceConsumerSlot(JSCell* handle)
{
    if (auto* bytesSource = dynamicDowncast<JSBytesInternalReadableStreamSource>(handle))
        return &bytesSource->m_sinkOwner;
    if (auto* blobSource = dynamicDowncast<JSBlobInternalReadableStreamSource>(handle))
        return &blobSource->m_sinkOwner;
    return nullptr;
}

// Returns whether this call errored the stream: false for one that had already closed or errored. The Readable that took the stream is then failed by destroyer(), in a job queued here so that it runs before the rejection of a pull that waits.
extern "C" [[ZIG_EXPORT(check_slow)]] bool ReadableStream__error(JSC::EncodedJSValue possibleReadableStream, Zig::GlobalObject* globalObject, JSC::EncodedJSValue reason)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    if (!stream || stream->m_state != ReadableStreamState::Readable)
        return false;

    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue error = JSValue::decode(reason);
    // Erroring the stream clears its async context. For a transferred stream whose handle takes a consumer it is the one of the Readable.fromWeb() call, and the job below runs in it.
    JSValue asyncContext = stream->m_asyncContext.get();
    Bun::WebStreams::webStreamControllerError(globalObject, stream, error);
    RETURN_IF_EXCEPTION(scope, false);
    ASSERT(stream->m_state == ReadableStreamState::Errored);
    if (!stream->m_transferred)
        return true;

    auto* slot = nativeSourceConsumerSlot(stream->m_nativePtr.get().asCell());
    JSValue consumer = slot ? slot->get() : JSValue();
    if (!consumer || !consumer.isObject())
        return true;
    if (!asyncContext)
        asyncContext = jsUndefined();
    // A Bun.ModuleGraph that was disposed hears nothing more. The microtask queue drops the job of a realm that `bun test --isolate` retired.
    if (Bun::shouldDropCallbackOfStoppedModuleGraph(globalObject, asyncContext)) [[unlikely]]
        return true;
    JSValue destroyer = nodeStreamDestroyer(globalObject);
    RETURN_IF_EXCEPTION(scope, true);
    ASSERT(destroyer.isCallable());
    // Nothing in the build checks that native-readable.ts still exports `destroyer`.
    if (!destroyer.isCallable()) [[unlikely]]
        return true;
    QueuedTask task { nullptr, InternalMicrotask::BunPerformMicrotaskJob, 0, globalObject, destroyer, asyncContext, consumer, error };
    vm.queueMicrotask(WTF::move(task));
    return true;
}

extern "C" uint8_t ReadableStream__bodyFacts(JSC::EncodedJSValue possibleReadableStream)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    return stream ? stream->m_bodyFacts : 0;
}

extern "C" void ReadableStream__setBodyFacts(JSC::EncodedJSValue possibleReadableStream, uint8_t facts)
{
    if (auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream)))
        stream->m_bodyFacts = facts;
}

// Closed with nothing ever read or attached: the queue was empty at close, so no byte can come out.
extern "C" bool ReadableStream__isClosedUnread(JSC::EncodedJSValue possibleReadableStream, Zig::GlobalObject*)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    return stream && stream->m_state == ReadableStreamState::Closed && !stream->m_disturbed && !isReadableStreamLocked(stream);
}

// A Body consumer took this stream's contents; its spec reader is never released.
extern "C" void ReadableStream__markConsumedAsBody(JSC::EncodedJSValue possibleReadableStream, Zig::GlobalObject*)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    if (!stream) [[unlikely]]
        return;
    stream->markConsumedAsBody();
}

// markConsumedAsBody for Rust `to_any_blob`, which took the payload of a stream nothing started: no reader exists to close it.
extern "C" void ReadableStream__closeConsumedAsBody(JSC::EncodedJSValue possibleReadableStream, Zig::GlobalObject* globalObject)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    if (!stream) [[unlikely]]
        return;
    stream->markConsumedAsBody();
    ASSERT(!stream->m_reader);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(JSC::getVM(globalObject));
    readableStreamCloseIfPossible(globalObject, stream);
    scope.assertNoExceptionExceptTermination();
}

// The `lockedStream` slot (ReadableStream.bind.ts): the only way from the source of a natively locked or transferred stream back to the stream.
static WriteBarrier<Unknown>* nativeSourceLockedStreamSlot(JSCell* handle)
{
    if (auto* bytesSource = dynamicDowncast<JSBytesInternalReadableStreamSource>(handle))
        return &bytesSource->m_lockedStream;
    if (auto* fileSource = dynamicDowncast<JSFileInternalReadableStreamSource>(handle))
        return &fileSource->m_lockedStream;
    if (auto* blobSource = dynamicDowncast<JSBlobInternalReadableStreamSource>(handle))
        return &blobSource->m_lockedStream;
    return nullptr;
}

extern "C" void Bun__ByteBlobLoader__lockedStreamFilled(void* source);
extern "C" void Bun__FileReader__lockedStreamFilled(void* source);
extern "C" void Bun__ByteStream__lockedStreamFilled(void* source);

// The one place that fills a `lockedStream` slot: the Rust source looks for a stream to end only once it was told here that its handle holds one.
void Bun::WebStreams::fillNativeSourceLockedStream(JSC::VM& vm, JSCell* handle, JSReadableStream* stream)
{
    if (auto* bytesSource = dynamicDowncast<JSBytesInternalReadableStreamSource>(handle)) {
        bytesSource->m_lockedStream.set(vm, bytesSource, stream);
        Bun__ByteStream__lockedStreamFilled(bytesSource->wrapped());
    } else if (auto* fileSource = dynamicDowncast<JSFileInternalReadableStreamSource>(handle)) {
        fileSource->m_lockedStream.set(vm, fileSource, stream);
        Bun__FileReader__lockedStreamFilled(fileSource->wrapped());
    } else if (auto* blobSource = dynamicDowncast<JSBlobInternalReadableStreamSource>(handle)) {
        blobSource->m_lockedStream.set(vm, blobSource, stream);
        Bun__ByteBlobLoader__lockedStreamFilled(blobSource->wrapped());
    }
}

static void lockNative(JSC::VM& vm, JSReadableStream* stream)
{
    stream->m_disturbed = true;
    stream->m_lockedWithoutReader = true;
    JSValue handle = stream->m_nativePtr.get();
    if (handle.isEmpty() || !handle.isCell())
        return;
    fillNativeSourceLockedStream(vm, handle.asCell(), stream);
}

// Locks the stream for a native sink about to attach to its source. Returns false, changing nothing, if it was started or locked: the caller reads it through a reader.
extern "C" bool ReadableStream__tryLockNative(JSC::EncodedJSValue possibleReadableStream, Zig::GlobalObject* globalObject)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    if (!stream || !stream->hasPendingNativeSource())
        return false;
    lockNative(JSC::getVM(globalObject), stream);
    return true;
}

// Ends the stream in the handle's `lockedStream` slot, once: a stream that ReadableStream__tryLockNative locked or jsFunctionTransferToNativeReadableStream transferred. Errors it with `reason`, or closes it if `reason` is empty.
extern "C" [[ZIG_EXPORT(check_slow)]] void Bun__NativeStreamSource__endLockedStream(JSC::EncodedJSValue encodedHandle, Zig::GlobalObject* globalObject, JSC::EncodedJSValue reason)
{
    auto* slot = nativeSourceLockedStreamSlot(JSValue::decode(encodedHandle).asCell());
    if (!slot || !slot->get())
        return;
    auto* stream = uncheckedDowncast<JSReadableStream>(slot->get());
    slot->clear();
    // A close leaves the async context of a stream that has no controller. After the transfer of a Blob or Bytes source that is the one of the Readable.fromWeb() call, which a held stream would pin.
    readableStreamClearSourceBarriers(stream);

    JSValue error = JSValue::decode(reason);
    if (error.isEmpty())
        readableStreamCloseIfPossible(globalObject, stream);
    else
        Bun::WebStreams::webStreamControllerError(globalObject, stream, error);
}

// The stored error of the errored stream in the handle's `lockedStream` slot. Empty if the slot is, or if that stream is not errored.
extern "C" JSC::EncodedJSValue Bun__NativeStreamSource__lockedStreamError(JSC::EncodedJSValue encodedHandle)
{
    auto* slot = nativeSourceLockedStreamSlot(JSValue::decode(encodedHandle).asCell());
    if (!slot || !slot->get())
        return {};
    auto* stream = uncheckedDowncast<JSReadableStream>(slot->get());
    if (stream->m_state != ReadableStreamState::Errored)
        return {};
    return JSValue::encode(stream->m_storedError.get());
}

// For a source that lets go of its consumer and does not end the stream in the handle's `lockedStream` slot: that stream drops the async context it kept for the consumer. `release` empties the slot too, for a stream that nothing will end.
extern "C" void Bun__NativeStreamSource__dropLockedStreamContext(JSC::EncodedJSValue encodedHandle, bool release)
{
    auto* slot = nativeSourceLockedStreamSlot(JSValue::decode(encodedHandle).asCell());
    if (!slot || !slot->get())
        return;
    readableStreamClearSourceBarriers(uncheckedDowncast<JSReadableStream>(slot->get()));
    if (release)
        slot->clear();
}

extern "C" JSC::EncodedJSValue ReadableStream__empty(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = createReadableStream(globalObject, SourceKind::Nothing, nullptr, jsUndefined());
    RETURN_IF_EXCEPTION(scope, {});
    readableStreamClose(globalObject, stream);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(stream);
}

// A locked stand-in for a body's stream. `consumed`: the body was read to its end (closed, disturbed), not still being read.
extern "C" JSC::EncodedJSValue ReadableStream__used(Zig::GlobalObject* globalObject, bool consumed)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = createReadableStream(globalObject, SourceKind::Nothing, nullptr, jsUndefined());
    RETURN_IF_EXCEPTION(scope, {});
    if (consumed) {
        stream->m_disturbed = true;
        readableStreamClose(globalObject, stream);
        RETURN_IF_EXCEPTION(scope, {});
    }
    acquireReadableStreamDefaultReader(globalObject, stream);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(stream);
}

extern "C" JSC::EncodedJSValue ReadableStream__errored(Zig::GlobalObject* globalObject, JSC::EncodedJSValue reason)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = createReadableStream(globalObject, SourceKind::Nothing, nullptr, jsUndefined());
    RETURN_IF_EXCEPTION(scope, {});
    readableStreamError(globalObject, stream, JSValue::decode(reason));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(stream);
}

extern "C" JSC::EncodedJSValue ZigGlobalObject__createNativeReadableStream(Zig::GlobalObject* globalObject, JSC::EncodedJSValue nativePtr)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = JSReadableStream::create(vm, WebCore::getDOMStructure<JSReadableStream>(vm, *globalObject));
    RETURN_IF_EXCEPTION(scope, {});
    initializeReadableStream(stream);
    // Nothing native runs until a consumer materializes the stream.
    stream->m_bunMode = BunStreamMode::NativePending;
    stream->m_nativePtr.set(vm, stream, JSValue::decode(nativePtr));
    return JSValue::encode(stream);
}

extern "C" JSC::EncodedJSValue ZigGlobalObject__createNativeTextReadableStream(Zig::GlobalObject* globalObject, JSC::EncodedJSValue nativePtr)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = JSReadableStream::create(vm, WebCore::getDOMStructure<JSReadableStream>(vm, *globalObject));
    RETURN_IF_EXCEPTION(scope, {});
    initializeReadableStream(stream);
    stream->m_bunMode = BunStreamMode::NativePending;
    stream->m_nativeTextMode = true;
    stream->m_nativePtr.set(vm, stream, JSValue::decode(nativePtr));
    return JSValue::encode(stream);
}

extern "C" JSC::EncodedJSValue ReadableStream__fromDecodedText(Zig::GlobalObject* globalObject, JSC::EncodedJSValue string)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = createReadableStream(globalObject, SourceKind::Nothing, nullptr, jsUndefined());
    RETURN_IF_EXCEPTION(scope, {});
    auto* controller = uncheckedDowncast<JSReadableStreamDefaultController>(stream->m_controller.get());
    JSValue chunk = JSValue::decode(string);
    if (chunk.isString() && asString(chunk)->length()) {
        readableStreamDefaultControllerEnqueue(globalObject, controller, chunk);
        RETURN_IF_EXCEPTION(scope, {});
    }
    readableStreamDefaultControllerClose(globalObject, controller);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(stream);
}

extern "C" JSC::EncodedJSValue ReadableStream__textDecodeFrom(Zig::GlobalObject* globalObject, JSC::EncodedJSValue sourceValue)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* source = dynamicDowncast<JSReadableStream>(JSValue::decode(sourceValue));
    if (!source) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "Expected a ReadableStream"_s);
    auto* stream = readableStreamTextDecodeFrom(globalObject, source);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(stream);
}

extern "C" JSC::EncodedJSValue ZigGlobalObject__readableStreamToArrayBuffer(Zig::GlobalObject* globalObject, JSC::EncodedJSValue streamValue)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = toReadableStream(globalObject, scope, streamValue);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(readableStreamToArrayBuffer(globalObject, stream)));
}

extern "C" JSC::EncodedJSValue ZigGlobalObject__readableStreamToBytes(Zig::GlobalObject* globalObject, JSC::EncodedJSValue streamValue)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = toReadableStream(globalObject, scope, streamValue);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(readableStreamToBytes(globalObject, stream)));
}

extern "C" JSC::EncodedJSValue ZigGlobalObject__readableStreamToText(Zig::GlobalObject* globalObject, JSC::EncodedJSValue streamValue)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = toReadableStream(globalObject, scope, streamValue);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(readableStreamToText(globalObject, stream)));
}

extern "C" JSC::EncodedJSValue ZigGlobalObject__readableStreamToJSON(Zig::GlobalObject* globalObject, JSC::EncodedJSValue streamValue)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = toReadableStream(globalObject, scope, streamValue);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(readableStreamToJSON(globalObject, stream)));
}

extern "C" JSC::EncodedJSValue ZigGlobalObject__readableStreamToBodyBlob(Zig::GlobalObject* globalObject, JSC::EncodedJSValue streamValue, JSC::EncodedJSValue contentType)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = toReadableStream(globalObject, scope, streamValue);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(readableStreamToBodyBlob(globalObject, stream, JSValue::decode(contentType))));
}

extern "C" JSC::EncodedJSValue ZigGlobalObject__readableStreamToFormData(Zig::GlobalObject* globalObject, JSC::EncodedJSValue streamValue, JSC::EncodedJSValue contentType)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = toReadableStream(globalObject, scope, streamValue);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(readableStreamToFormData(globalObject, stream, JSValue::decode(contentType))));
}
