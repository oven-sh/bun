#include "config.h"
#include "WebStreamsInternals.h"

#include "ErrorCode.h"
#include "ExceptionCode.h"
#include "JSDOMExceptionHandling.h"
#include "JSDOMGlobalObject.h"
#include "JSDOMWrapperCache.h"
#include "JSReadableByteStreamController.h"
#include "JSReadableStream.h"
#include "JSReadableStreamDefaultController.h"
#include "JSReadableStreamDefaultReader.h"
#include "JSStreamPipeToOperation.h"
#include "JSStreamTeeState.h"
#include "JSTransformStream.h"
#include "JSWritableStream.h"
#include "JSWritableStreamDefaultWriter.h"
#include "WebCoreJSBuiltins.h"
#include "GeneratedReadableStream.h"
#include "ZigGlobalObject.h"

#include <JavaScriptCore/CallData.h>
#include <JavaScriptCore/FunctionExecutable.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSFunction.h>
#include <JavaScriptCore/JSPromise.h>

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

// The tag and native source of a stream in any state. Pure: no scope, no traps, no script.
static int32_t tagOfSource(JSReadableStream* stream, void** ptr)
{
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

// The same for who reads the stream.
static int32_t tagOfStream(JSReadableStream* stream, void** ptr)
{
    // An errored stream reads as a JS stream: its readers get the stored error, which the native source does not have.
    return stream->m_state == ReadableStreamState::Errored ? 0 : tagOfSource(stream, ptr);
}

// For who feeds the stream.
extern "C" int32_t ReadableStreamTag__source(JSC::EncodedJSValue value, void** ptr)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(value));
    return stream ? tagOfSource(stream, ptr) : -1;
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

extern "C" [[ZIG_EXPORT(check_slow)]] void ReadableStream__error(JSC::EncodedJSValue possibleReadableStream, Zig::GlobalObject* globalObject, JSC::EncodedJSValue reason)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    if (!stream) [[unlikely]]
        return;

    Bun::WebStreams::webStreamControllerError(globalObject, stream, JSValue::decode(reason));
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

// Empty unless the stream has failed.
extern "C" JSC::EncodedJSValue ReadableStream__storedError(JSC::EncodedJSValue possibleReadableStream)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    if (!stream || stream->m_state != ReadableStreamState::Errored)
        return JSValue::encode({});
    return JSValue::encode(stream->m_storedError.get());
}

static JSReadableStream* streamBefore(const SourceAlgorithmSlots& algorithms)
{
    JSCell* context = algorithms.algorithmContext.get();
    if (!context)
        return nullptr;
    switch (algorithms.kind) {
    case SourceKind::TeeBranch:
    case SourceKind::ByteTeeBranch:
        return uncheckedDowncast<JSStreamTeeState>(context)->stream();
    case SourceKind::TextDecode:
        return uncheckedDowncast<JSReadableStreamDefaultReader>(context)->m_stream.get();
    case SourceKind::Transform: {
        auto* writable = uncheckedDowncast<JSTransformStream>(context)->m_writable.get();
        auto* writer = writable ? writable->m_writer.get() : nullptr;
        auto* pipe = writer ? writer->m_pipeOperation.get() : nullptr;
        return pipe ? pipe->source() : nullptr;
    }
    case SourceKind::JavaScript:
    case SourceKind::Nothing:
    case SourceKind::FromIterable:
    case SourceKind::CrossRealm:
    case SourceKind::Native:
        return nullptr;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

// The stream that tee(), clone(), textStream() or pipeThrough() makes this one from. Empty for any other.
extern "C" JSC::EncodedJSValue ReadableStream__streamBefore(JSC::EncodedJSValue possibleReadableStream)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    JSReadableStream* before = nullptr;
    if (stream && stream->m_controllerKind == ControllerKind::Default)
        before = streamBefore(uncheckedDowncast<JSReadableStreamDefaultController>(stream->m_controller.get())->m_algorithms);
    else if (stream && stream->m_controllerKind == ControllerKind::Byte)
        before = streamBefore(uncheckedDowncast<JSReadableByteStreamController>(stream->m_controller.get())->m_algorithms);
    return JSValue::encode(before ? JSValue(before) : JSValue());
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

// The `lockedStream` slot (ReadableStream.bind.ts): the only way from a natively locked stream's source back to the stream.
static WriteBarrier<Unknown>* lockedStreamSlot(JSCell* handle)
{
    if (auto* bytesSource = dynamicDowncast<JSBytesInternalReadableStreamSource>(handle))
        return &bytesSource->m_lockedStream;
    if (auto* fileSource = dynamicDowncast<JSFileInternalReadableStreamSource>(handle))
        return &fileSource->m_lockedStream;
    return nullptr;
}

static void lockNative(JSC::VM& vm, JSReadableStream* stream)
{
    stream->m_disturbed = true;
    stream->m_lockedWithoutReader = true;
    JSValue handle = stream->m_nativePtr.get();
    if (handle.isEmpty() || !handle.isCell())
        return;
    if (auto* slot = lockedStreamSlot(handle.asCell()))
        slot->set(vm, handle.asCell(), stream);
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

// The source of a stream that ReadableStream__tryLockNative locked dropped its sink: error the stream with `reason`, or close it if `reason` is empty.
extern "C" [[ZIG_EXPORT(check_slow)]] void Bun__NativeStreamSource__endLockedStream(JSC::EncodedJSValue encodedHandle, Zig::GlobalObject* globalObject, JSC::EncodedJSValue reason)
{
    auto* slot = lockedStreamSlot(JSValue::decode(encodedHandle).asCell());
    if (!slot || !slot->get())
        return;
    auto* stream = uncheckedDowncast<JSReadableStream>(slot->get());
    slot->clear();

    JSValue error = JSValue::decode(reason);
    if (error.isEmpty())
        readableStreamCloseIfPossible(globalObject, stream);
    else
        Bun::WebStreams::webStreamControllerError(globalObject, stream, error);
}

extern "C" JSC::EncodedJSValue ReadableStream__empty(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = createReadableStream(globalObject, SourceKind::Nothing, nullptr, jsUndefined());
    RETURN_IF_EXCEPTION(scope, {});
    stream->m_isEmptyNativeStream = true;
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
    stream->m_isEmptyNativeStream = true;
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
