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
#include "JSWritableStream.h"
#include "JSWritableStreamDefaultController.h"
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
        JSValue iteratorMethod = object->getIfPropertyExists(globalObject, JSC::Identifiers::asyncIteratorSymbol());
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

extern "C" void ReadableStream__markAsStaticBody(JSC::EncodedJSValue possibleReadableStream)
{
    if (auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream)))
        stream->m_isStaticBody = true;
}

// The next six are for streams that stand for those of the static tier (packages/bun-static/runtime/system/streamMirrors.js).
namespace StaticStreamFlag {
static constexpr uint8_t Disturbed = 1 << 0;
static constexpr uint8_t Locked = 1 << 1;
static constexpr uint8_t Consumed = 1 << 2;
static constexpr uint8_t Readable = 1 << 3;
static constexpr uint8_t WantsMore = 1 << 4;
static constexpr uint8_t HasController = 1 << 5;
static constexpr uint8_t Failing = 1 << 6;
static constexpr uint8_t Idle = 1 << 7;
static constexpr uint16_t Full = 1 << 8;
static constexpr uint16_t ReadWhole = 1 << 9;
}
// Any more chunks wait in the static queue, where they take far less memory.
static constexpr size_t maxChunksOfStaticSource = 256;

// The static source tracks its own start and pulls, so this also leaves a readable's controller ready to call pull() again.
extern "C" uint16_t WebStream__pollForStaticTier(JSC::EncodedJSValue possibleStream)
{
    using namespace StaticStreamFlag;
    if (auto* stream = dynamicDowncast<JSWritableStream>(JSValue::decode(possibleStream))) {
        if (stream->m_state != WritableStreamState::Writable)
            return stream->m_state == WritableStreamState::Closed ? 0 : Failing;
        return isWritableStreamLocked(stream) || writableStreamCloseQueuedOrInFlight(stream) || !stream->m_controller->m_queue.isEmpty() ? 0 : Idle;
    }
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleStream));
    if (!stream)
        return 0;
    uint8_t flags = (stream->m_disturbed ? Disturbed : 0) | (isReadableStreamLocked(stream) ? Locked : 0) | (stream->m_state == ReadableStreamState::Readable ? Readable : 0);
    auto poll = [&](auto* controller, auto shouldCallPull) -> uint16_t {
        controller->m_started = true;
        controller->m_pulling = false;
        controller->m_pullAgain = false;
        return flags | HasController | (shouldCallPull(controller) ? WantsMore : 0) | (controller->m_queue.size() >= maxChunksOfStaticSource ? Full : 0) | (stream->m_isReadWhole ? ReadWhole : 0);
    };
    if (stream->m_controllerKind == ControllerKind::Default)
        return poll(uncheckedDowncast<JSReadableStreamDefaultController>(stream->m_controller.get()), readableStreamDefaultControllerShouldCallPull);
    if (stream->m_controllerKind == ControllerKind::Byte)
        return poll(uncheckedDowncast<JSReadableByteStreamController>(stream->m_controller.get()), readableByteStreamControllerShouldCallPull);
    return flags;
}

// The text stream of a static body counts, since that of any other body has a native source.
extern "C" bool ReadableStream__mayHaveNativeSource(JSC::EncodedJSValue possibleReadableStream)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    if (!stream || (stream->m_nativePtr.get() && stream->m_nativePtr.get().isCell()))
        return true;
    return stream->m_controllerKind == ControllerKind::Default && uncheckedDowncast<JSReadableStreamDefaultController>(stream->m_controller.get())->m_algorithms.kind == SourceKind::TextDecode;
}

extern "C" void ReadableStream__showStaticUse(JSC::EncodedJSValue possibleReadableStream, uint8_t flags)
{
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    if (!stream)
        return;
    stream->m_lockedWithoutReader = flags & StaticStreamFlag::Locked;
    if (flags & StaticStreamFlag::Disturbed)
        stream->m_disturbed = true;
    if (flags & StaticStreamFlag::Consumed)
        stream->markConsumedAsBody();
}

// Empties the queue of an open, unlocked stream, and returns each chunk followed by its size. Undefined if the queue has to stay.
extern "C" JSC::EncodedJSValue ReadableStream__takeQueueForStaticSource(JSC::JSGlobalObject* globalObject, JSC::EncodedJSValue possibleReadableStream)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleReadableStream));
    if (!stream || stream->m_state != ReadableStreamState::Readable || isReadableStreamLocked(stream))
        return JSValue::encode(jsUndefined());
    if (stream->m_controllerKind == ControllerKind::Byte) {
        auto* controller = uncheckedDowncast<JSReadableByteStreamController>(stream->m_controller.get());
        if (!controller->m_pendingPullIntos.isEmpty())
            return JSValue::encode(jsUndefined());
        auto& queue = controller->m_queue;
        auto* items = constructEmptyArray(globalObject, nullptr, 2 * queue.size());
        RETURN_IF_EXCEPTION(scope, {});
        controller->m_closeRequested = false;
        for (unsigned i = 0; !queue.isEmpty();) {
            auto [buffer, offset, length] = queue.first();
            auto* structure = globalObject->typedArrayStructure(TypeUint8, buffer->isResizableOrGrowableShared());
            auto* chunk = JSUint8Array::create(globalObject, structure, WTF::move(buffer), offset, length);
            RETURN_IF_EXCEPTION(scope, {});
            for (JSValue item : { JSValue(chunk), jsNumber(length) }) {
                items->putDirectIndex(globalObject, i++, item);
                RETURN_IF_EXCEPTION(scope, {});
            }
            queue.removeFirst(WTF::Locker { controller->cellLock() });
            queue.adjustTotalSize(-static_cast<double>(length));
        }
        return JSValue::encode(items);
    }
    if (stream->m_controllerKind != ControllerKind::Default)
        return JSValue::encode(jsUndefined());
    auto* controller = uncheckedDowncast<JSReadableStreamDefaultController>(stream->m_controller.get());
    auto& queue = controller->m_queue;
    auto* items = constructEmptyArray(globalObject, nullptr, 2 * queue.size());
    RETURN_IF_EXCEPTION(scope, {});
    controller->m_closeRequested = false;
    for (unsigned i = 0; !queue.isEmpty();) {
        for (JSValue item : { queue.peekQueueValue(), jsNumber(queue.first().size) }) {
            items->putDirectIndex(globalObject, i++, item);
            RETURN_IF_EXCEPTION(scope, {});
        }
        queue.dequeueValue(WTF::Locker { controller->cellLock() });
    }
    return JSValue::encode(items);
}

extern "C" JSC::EncodedJSValue WebStream__closedPromise(JSC::JSGlobalObject* globalObject, JSC::EncodedJSValue possibleStream)
{
    if (auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(possibleStream)))
        return JSValue::encode(webStreamClosedPromise(globalObject, stream));
    if (auto* stream = dynamicDowncast<JSWritableStream>(JSValue::decode(possibleStream)))
        return JSValue::encode(webStreamClosedPromise(globalObject, stream));
    return JSValue::encode(jsUndefined());
}

// For a new stream, with nothing in its queue, whose start() never settles.
extern "C" void WritableStream__markAsStarted(JSC::EncodedJSValue possibleWritableStream)
{
    if (auto* stream = dynamicDowncast<JSWritableStream>(JSValue::decode(possibleWritableStream)))
        stream->m_controller->m_started = true;
}

// Empty unless the stream is erroring or errored.
extern "C" JSC::EncodedJSValue WritableStream__storedError(JSC::EncodedJSValue possibleWritableStream)
{
    auto* stream = dynamicDowncast<JSWritableStream>(JSValue::decode(possibleWritableStream));
    if (!stream || (stream->m_state != WritableStreamState::Erroring && stream->m_state != WritableStreamState::Errored))
        return JSValue::encode({});
    return JSValue::encode(stream->m_storedError.get());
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
