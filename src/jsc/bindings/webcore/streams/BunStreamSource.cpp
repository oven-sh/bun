#include "BunClientData.h"
#include "config.h"
#include "BunStreamSource.h"

#include "BunStandaloneTextSink.h"
#include "DOMClientIsoSubspaces.h"
#include "DOMIsoSubspaces.h"
#include "ErrorCode.h"
#include "JSDOMBinding.h"
#include "JSDOMGlobalObject.h"
#include "JSDOMWrapperCache.h"
#include "JSDirectStreamSource.h"
#include "JSPullIntoDescriptor.h"
#include "JSReadRequest.h"
#include "JSReadStreamIntoSinkOperation.h"
#include "JSReadableStream.h"
#include "JSReadableStreamDefaultController.h"
#include "JSReadableStreamDefaultReader.h"
#include "JSTransformStream.h"
#include "JSTransformStreamDefaultController.h"
#include "JSStreamsRuntime.h"
#include "WebStreamsHeapAnalyzer.h"
#include "WebStreamsInternals.h"
#include "GeneratedReadableStream.h"
#include "GeneratedSink.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/ArgList.h>
#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/JSArrayBufferView.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSInternalFieldObjectImplInlines.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSTypedArrays.h>
#include <JavaScriptCore/Microtask.h>
#include <JavaScriptCore/MicrotaskQueue.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/SlotVisitorMacros.h>
#include <JavaScriptCore/SourceCode.h>
#include <JavaScriptCore/SubspaceInlines.h>
#include <wtf/text/MakeString.h>

namespace WebCore {

using namespace JSC;
using Bun::WebStreams::analyzeBarrierEdge;
using Bun::WebStreams::visitInternalFieldsHidden;

const ClassInfo JSNativeStreamSourceAdapter::s_info = { "NativeStreamSourceAdapter"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSNativeStreamSourceAdapter) };

JSNativeStreamSourceAdapter::JSNativeStreamSourceAdapter(VM& vm, Structure* structure)
    : Base(vm, structure)
{
}

void JSNativeStreamSourceAdapter::finishCreation(VM& vm)
{
    Base::finishCreation(vm);
    auto values = initialValues();
    for (unsigned i = 0; i < numberOfInternalFields; ++i)
        Base::internalField(i).set(vm, this, values[i]);
    ASSERT(inherits(info()));
}

JSNativeStreamSourceAdapter* JSNativeStreamSourceAdapter::create(VM& vm, Structure* structure)
{
    auto* cell = new (NotNull, allocateCell<JSNativeStreamSourceAdapter>(vm)) JSNativeStreamSourceAdapter(vm, structure);
    cell->finishCreation(vm);
    return cell;
}

Structure* JSNativeStreamSourceAdapter::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(ObjectType, StructureFlags), info());
}

GCClient::IsoSubspace* JSNativeStreamSourceAdapter::subspaceForImpl(VM& vm)
{
    return WebCore::subspaceForImpl<JSNativeStreamSourceAdapter, UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForNativeStreamSourceAdapter, m_subspaceForNativeStreamSourceAdapter));
}

template<typename Visitor>
void JSNativeStreamSourceAdapter::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSNativeStreamSourceAdapter>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    visitInternalFieldsHidden(thisObject, visitor);
}

DEFINE_VISIT_CHILDREN(JSNativeStreamSourceAdapter);

void JSNativeStreamSourceAdapter::analyzeHeap(JSCell* cell, HeapAnalyzer& analyzer)
{
    auto* thisObject = uncheckedDowncast<JSNativeStreamSourceAdapter>(cell);
    auto& vm = cell->vm();
    Base::analyzeHeap(cell, analyzer);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::Handle), "handle"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::PendingView), "pendingView"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::Closer), "closer"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::DrainValue), "drainValue"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::Controller), "controller"_s);
}

const ClassInfo JSReadStreamIntoSinkOperation::s_info = { "ReadStreamIntoSinkOperation"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSReadStreamIntoSinkOperation) };

JSReadStreamIntoSinkOperation::JSReadStreamIntoSinkOperation(VM& vm, Structure* structure)
    : Base(vm, structure)
{
}

void JSReadStreamIntoSinkOperation::finishCreation(VM& vm, JSReadableStream* stream, JSReadableStreamDefaultReader* reader, JSReadableSinkController* sink, JSPromise* result)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    internalField(Field::Stream).set(vm, this, stream);
    internalField(Field::Reader).set(vm, this, reader);
    internalField(Field::Sink).set(vm, this, sink);
    internalField(Field::Result).set(vm, this, result);
}

JSReadStreamIntoSinkOperation* JSReadStreamIntoSinkOperation::create(VM& vm, Structure* structure, JSReadableStream* stream, JSReadableStreamDefaultReader* reader, JSReadableSinkController* sink, JSPromise* result)
{
    auto* cell = new (NotNull, allocateCell<JSReadStreamIntoSinkOperation>(vm)) JSReadStreamIntoSinkOperation(vm, structure);
    cell->finishCreation(vm, stream, reader, sink, result);
    return cell;
}

Structure* JSReadStreamIntoSinkOperation::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(ObjectType, StructureFlags), info());
}

GCClient::IsoSubspace* JSReadStreamIntoSinkOperation::subspaceForImpl(VM& vm)
{
    return WebCore::subspaceForImpl<JSReadStreamIntoSinkOperation, UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForReadStreamIntoSinkOperation, m_subspaceForReadStreamIntoSinkOperation));
}

template<typename Visitor>
void JSReadStreamIntoSinkOperation::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSReadStreamIntoSinkOperation>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    visitInternalFieldsHidden(thisObject, visitor);
}

DEFINE_VISIT_CHILDREN(JSReadStreamIntoSinkOperation);

void JSReadStreamIntoSinkOperation::analyzeHeap(JSCell* cell, HeapAnalyzer& analyzer)
{
    auto* thisObject = uncheckedDowncast<JSReadStreamIntoSinkOperation>(cell);
    auto& vm = cell->vm();
    Base::analyzeHeap(cell, analyzer);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::Stream), "stream"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::Reader), "reader"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::Sink), "sink"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::Result), "result"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::PendingBatch), "pendingBatch"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::NativeTransform), "nativeTransform"_s);
}

} // namespace WebCore

namespace Bun {
namespace WebStreams {

using namespace JSC;
using Bindgen::Generated::JSBlobInternalReadableStreamSource;
using Bindgen::Generated::JSBytesInternalReadableStreamSource;
using Bindgen::Generated::JSFileInternalReadableStreamSource;
using WebCore::JSBunStandaloneTextSink;

// What a byte stream pulls into until a chunk needs more: one TLS record. An event stream rarely does.
static constexpr size_t nativeSourceFirstSlabSize = 16 * 1024;
static constexpr size_t nativeSourceMinChunkSize = 64 * 1024;
static constexpr size_t nativeSourceDefaultChunkSize = 256 * 1024;
static constexpr size_t nativeSourceMaxChunkSize = 2 * 1024 * 1024;

// The native source wrapper's `closeAdapter` slot: what `NewSource::on_close` (ReadableStream.rs) notifies, and the GC edge that keeps the adapter alive for it.
static void setNativeSourceCloseAdapter(JSC::VM& vm, JSObject* handle, JSValue adapter)
{
    if (auto* source = dynamicDowncast<JSBytesInternalReadableStreamSource>(handle))
        source->m_closeAdapter.set(vm, source, adapter);
    else if (auto* source = dynamicDowncast<JSFileInternalReadableStreamSource>(handle))
        source->m_closeAdapter.set(vm, source, adapter);
    else if (auto* source = dynamicDowncast<JSBlobInternalReadableStreamSource>(handle))
        source->m_closeAdapter.set(vm, source, adapter);
    else
        ASSERT_NOT_REACHED();
}

extern "C" void Bun__FileReader__resume(void* source);
extern "C" void Bun__ByteStream__onReaderLockChanged(void* source, bool locked);

void resumeNativeSource(JSReadableStream* stream)
{
    JSValue handle = stream->m_nativePtr.get();
    if (handle.isEmpty() || !handle.isCell())
        return;
    if (auto* file = dynamicDowncast<JSFileInternalReadableStreamSource>(handle.asCell()))
        Bun__FileReader__resume(file->wrapped());
    else if (auto* bytes = dynamicDowncast<JSBytesInternalReadableStreamSource>(handle.asCell()))
        Bun__ByteStream__onReaderLockChanged(bytes->wrapped(), true);
}

void nativeSourceReaderReleased(JSObject* handle)
{
    if (auto* bytes = dynamicDowncast<JSBytesInternalReadableStreamSource>(handle))
        Bun__ByteStream__onReaderLockChanged(bytes->wrapped(), false);
}

// object.<name>(...args) with a real [[Get]], as the replaced builtins did.
static JSValue invokeMethod(JSC::VM& vm, JSGlobalObject* globalObject, JSObject* object, const Identifier& name, const MarkedArgumentBuffer& args)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue method = object->get(globalObject, name);
    RETURN_IF_EXCEPTION(scope, {});
    if (!method.isCallable()) [[unlikely]] {
        throwTypeError(globalObject, scope, makeString(name.string(), " is not a function"_s));
        return {};
    }
    RELEASE_AND_RETURN(scope, call(globalObject, method, getCallData(method), object, args));
}

// The native-handle cancel protocol shared by nativeSourceCancel / cancelPendingNativeSource.
static void invokeNativeHandleCancel(JSC::VM& vm, JSGlobalObject* globalObject, JSObject* handle, JSValue reason)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    MarkedArgumentBuffer updateRefArgs;
    updateRefArgs.append(jsBoolean(false));
    ASSERT(!updateRefArgs.hasOverflowed());
    invokeMethod(vm, globalObject, handle, builtinNames(vm).updateRefPublicName(), updateRefArgs);
    RETURN_IF_EXCEPTION(scope, );
    MarkedArgumentBuffer cancelArgs;
    cancelArgs.append(reason);
    ASSERT(!cancelArgs.hasOverflowed());
    scope.release();
    invokeMethod(vm, globalObject, handle, builtinNames(vm).cancelPublicName(), cancelArgs);
}

// `source` is notified when the sink closes: a JSDirectStreamSource, or a JSReadStreamIntoSinkOperation, which is also notified when the sink is ready.
static void setSinkControllerSource(JSC::VM& vm, JSGlobalObject* globalObject, JSReadableSinkController* sinkController, JSReadableStream* stream, JSCell* source)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (sinkController->isDetached()) [[unlikely]] {
        throwTypeError(globalObject, scope, "Cannot start stream with closed controller"_s);
        return;
    }
    sinkController->m_readableStream.set(vm, sinkController, stream);
    sinkController->m_source.set(vm, sinkController, source);
}

static void clearStreamControllerSlots(JSReadableStream* stream)
{
    stream->m_controller.clear();
    stream->m_controllerKind = ControllerKind::None;
    stream->m_directSource.clear();
}

//                       SourceKind::Native — the lazily materialized native source

static void nativeStorePendingView(JSC::VM& vm, JSNativeStreamSourceAdapter* adapter, JSValue newView)
{
    if (JSObject* object = newView.getObject())
        adapter->setPendingView(vm, object);
    else
        adapter->clearPendingView(vm);
}

// Text mode: decode `bytes` against `state` and enqueue the resulting string
// (empty strings are skipped; an empty non-flush decode re-arms the pull loop).
static void nativeEnqueueTextChunk(JSGlobalObject* globalObject, JSReadableStreamDefaultController* controller, StreamingUTF8DecodeState& state, std::span<const uint8_t> bytes, bool flush)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    auto* decoded = streamingUTF8Decode(globalObject, bytes, state, flush);
    RETURN_IF_EXCEPTION(scope, void());
    if (!controller)
        return;
    if (!decoded || !decoded->length()) {
        if (!flush)
            RELEASE_AND_RETURN(scope, readableStreamDefaultControllerCallPullIfNeeded(globalObject, controller));
        return;
    }
    readableStreamDefaultControllerEnqueue(globalObject, controller, decoded);
    RETURN_IF_EXCEPTION(scope, void());
}

static bool nativeCloserFlag(JSC::VM& vm, JSGlobalObject* globalObject, JSNativeStreamSourceAdapter* adapter)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* closer = uncheckedDowncast<JSArray>(adapter->closer());
    JSValue flag = closer->getIndex(globalObject, 0);
    RETURN_IF_EXCEPTION(scope, false);
    return flag.toBoolean(globalObject);
}

// Terminal severing: the handle edge, the pending view, and the handle's closeAdapter slot.
static void nativeSourceSever(JSGlobalObject* globalObject, JSNativeStreamSourceAdapter* adapter)
{
    auto& vm = getVM(globalObject);
    JSObject* handle = adapter->handle();
    adapter->clearHandle(vm);
    adapter->clearPendingView(vm);
    if (handle)
        setNativeSourceCloseAdapter(vm, handle, jsUndefined());
}

// The reads that wait for bytes end here too.
static void nativeByteControllerClose(JSGlobalObject* globalObject, JSReadableByteStreamController* controller)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSReadableStream* stream = controller->m_stream.get();
    if (controller->m_closeRequested || stream->m_state != ReadableStreamState::Readable)
        return;
    readableByteStreamControllerClose(globalObject, controller);
    if (scope.exception()) [[unlikely]] {
        // The bytes ended inside an element of the reader's view. The stream is errored, which is how the reader learns of it.
        TRY_CLEAR_EXCEPTION(scope, );
        return;
    }
    if (stream->m_state == ReadableStreamState::Closed && !controller->m_pendingPullIntos.isEmpty())
        RELEASE_AND_RETURN(scope, readableByteStreamControllerRespond(globalObject, controller, 0));
}

// The queued callClose job body (run from its own microtask, which reports what this throws):
// sever, then close the controller if the consumer is still alive.
static void nativeSourceCallClose(JSC::VM& vm, JSGlobalObject* globalObject, JSNativeStreamSourceAdapter* adapter)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    const JSValue consumer = adapter->internalField(JSNativeStreamSourceAdapter::Field::Controller).get();
    auto* controller = dynamicDowncast<JSReadableStreamDefaultController>(consumer);
    adapter->clearController(vm);
    nativeSourceSever(globalObject, adapter);
    RETURN_IF_EXCEPTION(scope, );
    if (!controller) {
        if (auto* byteController = dynamicDowncast<JSReadableByteStreamController>(consumer))
            RELEASE_AND_RETURN(scope, nativeByteControllerClose(globalObject, byteController));
        return;
    }
    if (!readableStreamDefaultControllerCanCloseOrEnqueue(controller))
        return;
    if (adapter->m_textMode) {
        nativeEnqueueTextChunk(globalObject, controller, adapter->m_textState, {}, /* flush */ true);
        RETURN_IF_EXCEPTION(scope, );
    }
    RELEASE_AND_RETURN(scope, readableStreamDefaultControllerClose(globalObject, controller));
}

static void scheduleNativeSourceCallClose(JSGlobalObject* globalObject, JSNativeStreamSourceAdapter* adapter)
{
    queueStreamsMicrotask(globalObject, WebCore::JSStreamsRuntime::from(globalObject)->onNativeSourceCallCloseMicrotask(), jsUndefined(), adapter);
}

// Sizes the next slab to what the source actually delivers: one doubling when a pull fills the slab (files),
// and a shrink to the read size when it does not (pipes and sockets top out at 64-128 KiB per read), so that
// steady-state fills are whole and the slab is handed over rather than copied out of.
static void nativeAdjustChunkSize(JSNativeStreamSourceAdapter* adapter, size_t resultBytes, size_t slabBytes)
{
    const size_t chunkSize = adapter->m_chunkSize;
    if (resultBytes >= slabBytes) {
        if (!adapter->m_hasResized) {
            adapter->m_hasResized = true;
            adapter->m_chunkSize = std::min<size_t>(chunkSize * 2, nativeSourceMaxChunkSize);
        }
        return;
    }
    if (resultBytes > 0 && resultBytes < chunkSize) {
        adapter->m_hasResized = true;
        adapter->m_chunkSize = std::max<size_t>(WTF::roundUpToPowerOfTwo(resultBytes), nativeSourceMinChunkSize);
    }
}

extern "C" size_t Bun__ByteBlobLoader__remaining(void* source);
extern "C" void Bun__ByteStream__setNextPullLimit(void* source, size_t limit);

// A slab the size of what a blob has left is filled whole and handed over uncopied; one byte finds out that nothing is left.
static size_t nativeSlabSize(JSNativeStreamSourceAdapter* adapter)
{
    if (auto* blob = dynamicDowncast<JSBlobInternalReadableStreamSource>(adapter->handle()))
        return std::min(adapter->m_chunkSize, std::max<size_t>(Bun__ByteBlobLoader__remaining(blob->wrapped()), 1));
    return adapter->m_usesFirstSlab ? nativeSourceFirstSlabSize : adapter->m_chunkSize;
}

// The pending slab is only ever handed to JS whole, so it is reused as long as it is still big enough; the
// bytes are written by the source before anything reads them, so it need not be zeroed.
static JSC::JSUint8Array* nativeGetInternalBuffer(JSC::VM& vm, JSGlobalObject* globalObject, JSNativeStreamSourceAdapter* adapter)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    const size_t chunkSize = nativeSlabSize(adapter);
    if (JSObject* pending = adapter->pendingView()) {
        auto* view = uncheckedDowncast<JSC::JSUint8Array>(pending);
        if (!view->isDetached() && view->length() == chunkSize)
            return view;
    }
    auto* fresh = JSC::JSUint8Array::createUninitialized(globalObject, globalObject->typedArrayStructure(JSC::TypeUint8, false), chunkSize);
    RETURN_IF_EXCEPTION(scope, nullptr);
    adapter->setPendingView(vm, fresh);
    return fresh;
}

// Decodes one pull result. Returns the value to store as the pending view (a view or undefined).
static JSValue nativeDecodePullResult(JSC::VM& vm, JSGlobalObject* globalObject, JSNativeStreamSourceAdapter* adapter, JSReadableStreamDefaultController* controller, JSValue result, JSC::JSUint8Array* view, bool isClosed, bool isDrained = false)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (result.isNumber()) {
        double written = result.asNumber();
        // The first slab stands in for one of m_chunkSize, which this would not have filled.
        const bool isFirstSlab = adapter->m_usesFirstSlab;
        if (written >= nativeSourceFirstSlabSize)
            adapter->m_usesFirstSlab = false;
        if (!isClosed)
            nativeAdjustChunkSize(adapter, written > 0 ? static_cast<size_t>(written) : 0, view && !isFirstSlab ? view->length() : adapter->m_chunkSize);
        if (adapter->m_textMode) {
            if (written > 0 && view) {
                size_t count = std::min(static_cast<size_t>(written), static_cast<size_t>(view->length()));
                nativeEnqueueTextChunk(globalObject, controller, adapter->m_textState, view->span().first(count), /* flush */ false);
                RETURN_IF_EXCEPTION(scope, {});
            }
            if (isClosed) {
                scheduleNativeSourceCallClose(globalObject, adapter);
                return jsUndefined();
            }
            // The whole view is free to reuse next pull (bytes were copied out).
            return view ? JSValue(view) : jsUndefined();
        }
        JSValue newView = view ? JSValue(view) : jsUndefined();
        if (written > 0 && view) {
            size_t count = std::min(static_cast<size_t>(written), static_cast<size_t>(view->length()));
            JSC::JSArrayBufferView* toEnqueue = view;
            if (count < view->length() || isFirstSlab) {
                // A partial fill (pipes, sockets, the tail of a file) is copied out right-sized and the
                // whole slab is reused for the next pull: no subarray views, and the slab is never adopted
                // into an ArrayBuffer (which only full collections reclaim). A full fill hands over the slab.
                auto* chunk = JSC::JSUint8Array::createUninitialized(globalObject, globalObject->typedArrayStructure(JSC::TypeUint8, false), count);
                RETURN_IF_EXCEPTION(scope, {});
                memcpy(chunk->typedVector(), view->typedVector(), count);
                toEnqueue = chunk;
            } else
                newView = jsUndefined();
            if (controller) {
                readableStreamDefaultControllerEnqueue(globalObject, controller, toEnqueue);
                RETURN_IF_EXCEPTION(scope, {});
            }
        }
        if (isClosed) {
            scheduleNativeSourceCallClose(globalObject, adapter);
            return jsUndefined();
        }
        return newView;
    }
    if (result.isBoolean()) {
        scheduleNativeSourceCallClose(globalObject, adapter);
        return jsUndefined();
    }
    if (auto* chunk = dynamicDowncast<JSC::JSArrayBufferView>(result)) {
        const bool outgrewFirstSlab = adapter->m_usesFirstSlab && !isDrained;
        const bool isFull = chunk->byteLength() >= adapter->m_chunkSize;
        if (outgrewFirstSlab)
            adapter->m_usesFirstSlab = false;
        if (!isClosed && (isFull || outgrewFirstSlab))
            nativeAdjustChunkSize(adapter, chunk->byteLength(), isFull ? chunk->byteLength() : adapter->m_chunkSize);
        if (chunk->byteLength() > 0) {
            if (adapter->m_textMode) {
                nativeEnqueueTextChunk(globalObject, controller, adapter->m_textState, chunk->span(), /* flush */ false);
                RETURN_IF_EXCEPTION(scope, {});
            } else if (controller) {
                readableStreamDefaultControllerEnqueue(globalObject, controller, chunk);
                RETURN_IF_EXCEPTION(scope, {});
            }
        }
        if (isClosed) {
            scheduleNativeSourceCallClose(globalObject, adapter);
            return jsUndefined();
        }
        // As after a slab that was handed over: what is left comes by pulls, a slab at a time.
        if (outgrewFirstSlab && isFull && !adapter->m_textMode)
            return jsUndefined();
        return view ? JSValue(view) : jsUndefined();
    }
    Bun::ERR::INVALID_STATE(scope, globalObject, "Internal error: invalid result from pull. This is a bug in Bun. Please report it."_s);
    return {};
}

// For a default reader that comes after a BYOB reader.
static constexpr uint64_t nativeByteControllerChunkSize = 64 * 1024;

static JSReadableByteStreamController* createNativeByteController(JSC::VM& vm, JSGlobalObject* globalObject, SourceKind kind, JSC::JSCell* adapter)
{
    auto* controller = WebCore::JSReadableByteStreamController::create(vm, WebCore::getDOMStructure<WebCore::JSReadableByteStreamController>(vm, *defaultGlobalObject(globalObject)));
    controller->m_algorithms.kind = kind;
    if (adapter)
        controller->m_algorithms.algorithmContext.set(vm, controller, adapter);
    return controller;
}

static void nativeByteControllerEnqueue(JSGlobalObject* globalObject, JSReadableByteStreamController* controller, JSValue chunk)
{
    auto* view = dynamicDowncast<JSC::JSArrayBufferView>(chunk);
    if (view && view->byteLength() > 0)
        readableByteStreamControllerEnqueue(globalObject, controller, view);
}

template<NativeControllerKind controllerKind>
static void materializeNativeSourceAs(JSGlobalObject* globalObject, JSReadableStream* stream)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (stream->nativeHandleDetached())
        return;
    // No chunk can come out of a stream that was errored or cancelled first, so its source stays unstarted.
    if (stream->m_state != ReadableStreamState::Readable)
        return;
    JSObject* handle = stream->m_nativePtr.get().getObject();
    if (!handle)
        return;
    auto* domGlobalObject = defaultGlobalObject(globalObject);
    auto* runtime = WebCore::JSStreamsRuntime::from(globalObject);

    size_t autoAllocateChunkSize = stream->m_autoAllocateChunkSize ? static_cast<size_t>(stream->m_autoAllocateChunkSize) : nativeSourceDefaultChunkSize;

    MarkedArgumentBuffer startArgs;
    startArgs.append(jsNumber(static_cast<double>(autoAllocateChunkSize)));
    ASSERT(!startArgs.hasOverflowed());
    JSValue startResult = invokeMethod(vm, globalObject, handle, builtinNames(vm).startPublicName(), startArgs);
    if (scope.exception()) [[unlikely]] {
        // The source did not open and cannot be started again, so this counts as a read.
        stream->m_disturbed = true;
        return;
    }

    double chunkSize = 0;
    JSValue drainValue;
    if (dynamicDowncast<JSC::JSArrayBufferView>(startResult))
        drainValue = startResult;
    else {
        chunkSize = startResult.toNumber(globalObject);
        RETURN_IF_EXCEPTION(scope, );
        MarkedArgumentBuffer noArgs;
        drainValue = invokeMethod(vm, globalObject, handle, builtinNames(vm).drainPublicName(), noArgs);
        RETURN_IF_EXCEPTION(scope, );
    }

    constexpr bool isForBYOB = controllerKind == NativeControllerKind::Byte;

    // Fully-buffered fast path: no adapter, no further native round-trips.
    if (isForBYOB && chunkSize == 0) {
        auto* controller = createNativeByteController(vm, globalObject, SourceKind::Nothing, nullptr);
        setUpReadableByteStreamController(globalObject, stream, controller, jsUndefined(), 0, nativeByteControllerChunkSize);
        RETURN_IF_EXCEPTION(scope, );
        nativeByteControllerEnqueue(globalObject, controller, drainValue);
        RETURN_IF_EXCEPTION(scope, );
        RELEASE_AND_RETURN(scope, readableByteStreamControllerClose(globalObject, controller));
    }
    if (chunkSize == 0) {
        auto* controller = WebCore::JSReadableStreamDefaultController::create(vm, WebCore::getDOMStructure<WebCore::JSReadableStreamDefaultController>(vm, *domGlobalObject));
        controller->m_algorithms.kind = SourceKind::Nothing;
        setUpReadableStreamDefaultController(globalObject, stream, controller, jsUndefined(), 1);
        RETURN_IF_EXCEPTION(scope, );
        auto* drainView = dynamicDowncast<JSC::JSArrayBufferView>(drainValue);
        if (drainView && drainView->byteLength() > 0) {
            if (stream->m_nativeTextMode) {
                StreamingUTF8DecodeState state;
                nativeEnqueueTextChunk(globalObject, controller, state, drainView->span(), /* flush */ true);
            } else {
                readableStreamDefaultControllerEnqueue(globalObject, controller, drainView);
            }
            RETURN_IF_EXCEPTION(scope, );
        }
        readableStreamDefaultControllerClose(globalObject, controller);
        RETURN_IF_EXCEPTION(scope, );
        return;
    }

    auto* adapter = WebCore::JSNativeStreamSourceAdapter::create(vm, runtime->nativeStreamSourceAdapterStructure(domGlobalObject));
    adapter->setHandle(vm, handle);
    adapter->m_textMode = stream->m_nativeTextMode;
    adapter->m_chunkSize = std::max(static_cast<size_t>(chunkSize), autoAllocateChunkSize);
    adapter->m_usesFirstSlab = adapter->m_chunkSize > nativeSourceFirstSlabSize && dynamicDowncast<JSBytesInternalReadableStreamSource>(handle);
    auto* closer = JSC::constructEmptyArray(globalObject, nullptr, 1);
    RETURN_IF_EXCEPTION(scope, );
    closer->putDirectIndex(globalObject, 0, jsBoolean(false));
    RETURN_IF_EXCEPTION(scope, );
    adapter->setCloser(vm, closer);
    if (!drainValue.isUndefined() && !isForBYOB)
        adapter->setDrainValue(vm, drainValue);

    setNativeSourceCloseAdapter(vm, handle, adapter);

    if (isForBYOB) {
        adapter->m_usesFirstSlab = false;
        auto* controller = createNativeByteController(vm, globalObject, SourceKind::Native, adapter);
        adapter->setController(vm, controller);
        // Nothing is pulled ahead of a read: the bytes go into the reader's buffer without a copy.
        setUpReadableByteStreamController(globalObject, stream, controller, jsUndefined(), 0, nativeByteControllerChunkSize);
        RETURN_IF_EXCEPTION(scope, );
        RELEASE_AND_RETURN(scope, nativeByteControllerEnqueue(globalObject, controller, drainValue));
    }

    auto* controller = WebCore::JSReadableStreamDefaultController::create(vm, WebCore::getDOMStructure<WebCore::JSReadableStreamDefaultController>(vm, *domGlobalObject));
    controller->m_algorithms.kind = SourceKind::Native;
    controller->m_algorithms.algorithmContext.set(vm, controller, adapter);
    setUpReadableStreamDefaultController(globalObject, stream, controller, jsUndefined(), 1);
    RETURN_IF_EXCEPTION(scope, );
    nativeSourceStart(globalObject, controller);
    RETURN_IF_EXCEPTION(scope, );
}

void materializeNativeSource(JSGlobalObject* globalObject, JSReadableStream* stream, NativeControllerKind controllerKind)
{
    if (controllerKind == NativeControllerKind::Byte) [[unlikely]]
        return materializeNativeSourceAs<NativeControllerKind::Byte>(globalObject, stream);
    materializeNativeSourceAs<NativeControllerKind::Default>(globalObject, stream);
}

// A default reader has had the stream before: its controller gives way to a byte controller, which takes over the queue and a pull that is under way.
static void replaceDefaultController(JSGlobalObject* globalObject, JSReadableStream* stream)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* old = uncheckedDowncast<JSReadableStreamDefaultController>(stream->m_controller.get());
    ASSERT(old->m_algorithms.kind == SourceKind::Native || old->m_algorithms.kind == SourceKind::Nothing);

    MarkedArgumentBuffer chunks;
    {
        WTF::Locker locker { old->cellLock() };
        for (size_t i = 0, count = old->m_queue.size(); i < count; ++i) {
            chunks.append(old->m_queue.first().value.get());
            old->m_queue.removeFirst(locker);
        }
        old->m_queue.resetQueue(locker);
    }
    if (chunks.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return;
    }
    const bool isCloseRequested = old->m_closeRequested;
    auto* adapter = old->m_algorithms.kind == SourceKind::Native ? uncheckedDowncast<JSNativeStreamSourceAdapter>(old->m_algorithms.algorithmContext.get()) : nullptr;
    auto* controller = createNativeByteController(vm, globalObject, old->m_algorithms.kind, adapter);

    // What still reacts to the old controller's start or pull finds it closed.
    old->m_closeRequested = true;
    old->m_algorithms.kind = SourceKind::Nothing;
    old->m_algorithms.algorithmContext.clear();
    stream->m_controller.clear();
    stream->m_controllerKind = ControllerKind::None;

    setUpReadableByteStreamController(globalObject, stream, controller, jsUndefined(), 0, nativeByteControllerChunkSize);
    RETURN_IF_EXCEPTION(scope, );
    if (adapter)
        adapter->setController(vm, controller);
    for (size_t i = 0, count = chunks.size(); i < count; ++i) {
        nativeByteControllerEnqueue(globalObject, controller, chunks.at(i));
        RETURN_IF_EXCEPTION(scope, );
    }
    if (isCloseRequested)
        RELEASE_AND_RETURN(scope, readableByteStreamControllerClose(globalObject, controller));
}

void prepareNativeSourceForBYOB(JSGlobalObject* globalObject, JSReadableStream* stream)
{
    if (!stream->isNativeByteStream() || isReadableStreamLocked(stream))
        return;
    if (stream->m_bunMode == BunStreamMode::NativePending)
        return stream->materializeForBYOB(globalObject);
    if (stream->m_controllerKind == ControllerKind::Default)
        replaceDefaultController(globalObject, stream);
}

JSValue nativeSourceStart(JSGlobalObject* globalObject, JSReadableStreamDefaultController* controller)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* adapter = uncheckedDowncast<JSNativeStreamSourceAdapter>(controller->m_algorithms.algorithmContext.get());
    JSValue drainValue = adapter->drainValue();
    if (!drainValue.isUndefined()) {
        adapter->clearDrainValue(vm);
        if (!adapter->controller())
            adapter->setController(vm, controller);
        if (adapter->m_textMode) {
            if (auto* drainView = dynamicDowncast<JSC::JSArrayBufferView>(drainValue))
                nativeEnqueueTextChunk(globalObject, controller, adapter->m_textState, drainView->span(), /* flush */ false);
        } else {
            readableStreamDefaultControllerEnqueue(globalObject, controller, drainValue);
        }
        RETURN_IF_EXCEPTION(scope, {});
    }
    return jsUndefined();
}

static JSPromise* nativeSourcePullImpl(JSC::VM& vm, JSGlobalObject* globalObject, JSNativeStreamSourceAdapter* adapter, JSReadableStreamDefaultController* controller)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!adapter->controller())
        adapter->setController(vm, controller);

    JSObject* handle = adapter->handle();
    if (!handle || adapter->m_closed) {
        adapter->m_closed = true;
        scheduleNativeSourceCallClose(globalObject, adapter);
        nativeSourceSever(globalObject, adapter);
        RETURN_IF_EXCEPTION(scope, nullptr);
        return nullptr;
    }

    auto* closer = uncheckedDowncast<JSArray>(adapter->closer());
    closer->putDirectIndex(globalObject, 0, jsBoolean(false));
    RETURN_IF_EXCEPTION(scope, nullptr);

    if (JSObject* pendingObject = adapter->pendingView()) {
        MarkedArgumentBuffer noArgs;
        JSValue drained = invokeMethod(vm, globalObject, handle, builtinNames(vm).drainPublicName(), noArgs);
        RETURN_IF_EXCEPTION(scope, nullptr);
        bool isTruthy = drained.toBoolean(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (isTruthy) {
            bool isClosed = nativeCloserFlag(vm, globalObject, adapter);
            RETURN_IF_EXCEPTION(scope, nullptr);
            JSValue newView = nativeDecodePullResult(vm, globalObject, adapter, controller, drained, uncheckedDowncast<JSC::JSUint8Array>(pendingObject), isClosed, /* isDrained */ true);
            RETURN_IF_EXCEPTION(scope, nullptr);
            nativeStorePendingView(vm, adapter, newView);
            return nullptr;
        }
    }

    auto* view = nativeGetInternalBuffer(vm, globalObject, adapter);
    RETURN_IF_EXCEPTION(scope, nullptr);

    if (adapter->m_usesFirstSlab)
        Bun__ByteStream__setNextPullLimit(uncheckedDowncast<JSBytesInternalReadableStreamSource>(handle)->wrapped(), adapter->m_chunkSize);

    MarkedArgumentBuffer pullArgs;
    pullArgs.append(view);
    pullArgs.append(closer);
    ASSERT(!pullArgs.hasOverflowed());
    JSValue result = invokeMethod(vm, globalObject, handle, builtinNames(vm).pullPublicName(), pullArgs);
    RETURN_IF_EXCEPTION(scope, nullptr);

    if (auto* pullPromise = dynamicDowncast<JSPromise>(result)) {
        adapter->m_fillsPendingView = true;
        auto* runtime = WebCore::JSStreamsRuntime::from(globalObject);
        pullPromise->performPromiseThenWithContext(vm, globalObject, runtime->onNativePullFulfilled(), runtime->onNativePullRejected(), jsUndefined(), adapter);
        return pullPromise;
    }

    bool isClosed = nativeCloserFlag(vm, globalObject, adapter);
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSValue newView = nativeDecodePullResult(vm, globalObject, adapter, controller, result, view, isClosed);
    RETURN_IF_EXCEPTION(scope, nullptr);
    nativeStorePendingView(vm, adapter, newView);
    if (adapter->m_closed)
        adapter->clearPendingView(vm);
    return nullptr;
}

// The pull and cancel algorithms return a promise (promiseFromSteps): a throw is its rejection.
JSPromise* nativeSourcePull(JSGlobalObject* globalObject, JSReadableStreamDefaultController* controller)
{
    return promiseFromSteps(globalObject, [&] -> JSPromise* {
        auto& vm = getVM(globalObject);
        auto scope = DECLARE_THROW_SCOPE(vm);
        auto* adapter = uncheckedDowncast<JSNativeStreamSourceAdapter>(controller->m_algorithms.algorithmContext.get());
        JSPromise* asyncResult = nativeSourcePullImpl(vm, globalObject, adapter, controller);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (asyncResult)
            return asyncResult;
        RELEASE_AND_RETURN(scope, promiseFulfilledWith(globalObject, JSC::jsUndefined()));
    });
}

JSPromise* nativeSourceCancel(JSGlobalObject* globalObject, JSC::JSCell* algorithmContext, JSValue reason)
{
    return promiseFromSteps(globalObject, [&] -> JSPromise* {
        auto& vm = getVM(globalObject);
        auto scope = DECLARE_THROW_SCOPE(vm);
        auto* adapter = uncheckedDowncast<JSNativeStreamSourceAdapter>(algorithmContext);
        adapter->clearPendingView(vm);
        adapter->clearController(vm);
        if (JSObject* handle = adapter->handle()) {
            invokeNativeHandleCancel(vm, globalObject, handle, reason);
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
        nativeSourceSever(globalObject, adapter);
        RETURN_IF_EXCEPTION(scope, nullptr);
        RELEASE_AND_RETURN(scope, promiseFulfilledWith(globalObject, JSC::jsUndefined()));
    });
}

JSPromise* cancelPendingNativeSource(JSGlobalObject* globalObject, JSReadableStream* stream, JSValue reason)
{
    return promiseFromSteps(globalObject, [&] -> JSPromise* {
        auto& vm = getVM(globalObject);
        auto scope = DECLARE_THROW_SCOPE(vm);
        ASSERT(stream->m_bunMode == BunStreamMode::NativePending);
        ASSERT(stream->m_controllerKind == ControllerKind::None);
        stream->m_bunMode = BunStreamMode::Default;
        JSObject* handle = stream->nativeHandleDetached() ? nullptr : stream->m_nativePtr.get().getObject();
        if (handle) {
            invokeNativeHandleCancel(vm, globalObject, handle, reason);
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
        RELEASE_AND_RETURN(scope, promiseFulfilledWith(globalObject, JSC::jsUndefined()));
    });
}

// What a pull brought: bytes written into the first read's buffer, bytes of its own, or the end.
static void nativeByteDecodePullResult(JSC::VM& vm, JSGlobalObject* globalObject, JSNativeStreamSourceAdapter* adapter, JSReadableByteStreamController* controller, JSValue result, bool isClosed)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSReadableStream* stream = controller->m_stream.get();
    if (controller->m_closeRequested || stream->m_state != ReadableStreamState::Readable)
        return;
    if (result.isNumber()) {
        const double written = result.asNumber();
        if (written > 0 && !controller->m_pendingPullIntos.isEmpty())
            readableByteStreamControllerRespond(globalObject, controller, static_cast<uint64_t>(written));
    } else if (result.isBoolean())
        isClosed = true;
    else if (dynamicDowncast<JSC::JSArrayBufferView>(result))
        nativeByteControllerEnqueue(globalObject, controller, result);
    else
        Bun::ERR::INVALID_STATE(scope, globalObject, "Internal error: invalid result from pull. This is a bug in Bun. Please report it."_s);
    RETURN_IF_EXCEPTION(scope, );
    if (isClosed)
        scheduleNativeSourceCallClose(globalObject, adapter);
}

// The bytes that a pull wrote into the pending view, as a chunk for the controller's queue.
static JSValue nativeTakePendingView(JSC::VM& vm, JSGlobalObject* globalObject, JSNativeStreamSourceAdapter* adapter, JSValue result)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* pending = adapter->pendingView();
    adapter->clearPendingView(vm);
    if (!result.isNumber() || !pending)
        return result;
    auto* view = uncheckedDowncast<JSC::JSUint8Array>(pending);
    const size_t count = std::min(static_cast<size_t>(std::max(result.asNumber(), 0.0)), static_cast<size_t>(view->length()));
    if (count == view->length())
        return view;
    auto* chunk = JSC::JSUint8Array::createUninitialized(globalObject, globalObject->typedArrayStructure(JSC::TypeUint8, false), count);
    RETURN_IF_EXCEPTION(scope, {});
    memcpy(chunk->typedVector(), view->typedVector(), count);
    return chunk;
}

static JSPromise* nativeBytePullImpl(JSC::VM& vm, JSGlobalObject* globalObject, JSNativeStreamSourceAdapter* adapter, JSReadableByteStreamController* controller)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* handle = adapter->handle();
    if (!handle || adapter->m_closed) {
        adapter->m_closed = true;
        scheduleNativeSourceCallClose(globalObject, adapter);
        nativeSourceSever(globalObject, adapter);
        return nullptr;
    }
    // A pull that began for the default controller asks again when it ends.
    if (adapter->m_fillsPendingView || controller->m_pendingPullIntos.isEmpty())
        return nullptr;

    auto* closer = uncheckedDowncast<JSArray>(adapter->closer());
    closer->putDirectIndex(globalObject, 0, jsBoolean(false));
    RETURN_IF_EXCEPTION(scope, nullptr);

    const JSPullIntoDescriptor* descriptor = controller->m_pendingPullIntos.first().get();
    const size_t bytesFilled = descriptor->m_bytesFilled;
    const size_t bytesWanted = descriptor->m_byteLength - bytesFilled;
    // Each pull of a file is a read of its own. Small reads of the stream share one, through the controller's queue.
    const bool isShared = bytesWanted <= nativeByteControllerChunkSize / 4 && dynamicDowncast<JSFileInternalReadableStreamSource>(handle);
    auto* structure = globalObject->typedArrayStructure(JSC::TypeUint8, false);
    auto* view = isShared
        ? JSC::JSUint8Array::createUninitialized(globalObject, structure, nativeByteControllerChunkSize)
        : JSC::JSUint8Array::create(globalObject, structure, RefPtr { descriptor->m_buffer }, descriptor->m_byteOffset + bytesFilled, bytesWanted);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (isShared)
        adapter->setPendingView(vm, view);

    MarkedArgumentBuffer pullArgs;
    pullArgs.append(view);
    pullArgs.append(closer);
    ASSERT(!pullArgs.hasOverflowed());
    JSValue result = invokeMethod(vm, globalObject, handle, builtinNames(vm).pullPublicName(), pullArgs);
    RETURN_IF_EXCEPTION(scope, nullptr);

    if (auto* pullPromise = dynamicDowncast<JSPromise>(result)) {
        adapter->m_fillsPendingView = isShared;
        auto* runtime = WebCore::JSStreamsRuntime::from(globalObject);
        pullPromise->performPromiseThenWithContext(vm, globalObject, runtime->onNativePullFulfilled(), runtime->onNativePullRejected(), jsUndefined(), adapter);
        return pullPromise;
    }

    const bool isClosed = nativeCloserFlag(vm, globalObject, adapter);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (isShared) {
        result = nativeTakePendingView(vm, globalObject, adapter, result);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    nativeByteDecodePullResult(vm, globalObject, adapter, controller, result, isClosed);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return nullptr;
}

JSPromise* nativeBytePull(JSGlobalObject* globalObject, JSReadableByteStreamController* controller)
{
    return promiseFromSteps(globalObject, [&] -> JSPromise* {
        auto& vm = getVM(globalObject);
        auto scope = DECLARE_THROW_SCOPE(vm);
        auto* adapter = uncheckedDowncast<JSNativeStreamSourceAdapter>(controller->m_algorithms.algorithmContext.get());
        JSPromise* asyncResult = nativeBytePullImpl(vm, globalObject, adapter, controller);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (asyncResult)
            return asyncResult;
        RELEASE_AND_RETURN(scope, promiseFulfilledWith(globalObject, JSC::jsUndefined()));
    });
}

static void nativeBytePullFulfilled(JSC::VM& vm, JSGlobalObject* globalObject, JSNativeStreamSourceAdapter* adapter, JSReadableByteStreamController* controller, JSValue result, bool filledPendingView)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    const bool isClosed = nativeCloserFlag(vm, globalObject, adapter);
    RETURN_IF_EXCEPTION(scope, );
    if (!filledPendingView)
        RELEASE_AND_RETURN(scope, nativeByteDecodePullResult(vm, globalObject, adapter, controller, result, isClosed));

    // The pull is shared by small reads, or began before the BYOB reader came.
    result = nativeTakePendingView(vm, globalObject, adapter, result);
    RETURN_IF_EXCEPTION(scope, );
    nativeByteDecodePullResult(vm, globalObject, adapter, controller, result, isClosed);
    RETURN_IF_EXCEPTION(scope, );
    if (!isClosed && adapter->byteController() == controller)
        RELEASE_AND_RETURN(scope, readableByteStreamControllerCallPullIfNeeded(globalObject, controller));
}

// The native handle closed (Bun__NativeStreamSourceAdapter__onClose, run from its microtask).
static void nativeSourceOnClose(JSGlobalObject* globalObject, JSNativeStreamSourceAdapter* adapter)
{
    adapter->m_closed = true;
    if (adapter->hasController())
        scheduleNativeSourceCallClose(globalObject, adapter);
    nativeSourceSever(globalObject, adapter);
}

static void nativeSourcePullFulfilled(JSC::VM& vm, JSGlobalObject* globalObject, JSNativeStreamSourceAdapter* adapter, JSValue result)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* controller = adapter->controller();
    const bool filledPendingView = adapter->m_fillsPendingView;
    adapter->m_fillsPendingView = false;
    if (!controller) {
        if (auto* byteController = adapter->byteController())
            RELEASE_AND_RETURN(scope, nativeBytePullFulfilled(vm, globalObject, adapter, byteController, result, filledPendingView));
    }
    JSC::JSUint8Array* view = nullptr;
    if (JSObject* pendingObject = adapter->pendingView())
        view = uncheckedDowncast<JSC::JSUint8Array>(pendingObject);
    bool isClosed = nativeCloserFlag(vm, globalObject, adapter);
    RETURN_IF_EXCEPTION(scope, );
    JSValue newView = nativeDecodePullResult(vm, globalObject, adapter, controller, result, view, isClosed);
    RETURN_IF_EXCEPTION(scope, );
    nativeStorePendingView(vm, adapter, newView);
    if (adapter->m_closed)
        adapter->clearPendingView(vm);
}

static void nativeSourcePullRejected(JSC::VM& vm, JSGlobalObject* globalObject, JSNativeStreamSourceAdapter* adapter, JSValue error)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    adapter->clearPendingView(vm);
    adapter->m_closed = true;
    adapter->m_fillsPendingView = false;
    auto* controller = adapter->controller();
    auto* byteController = controller ? nullptr : adapter->byteController();
    adapter->clearController(vm);
    if (controller) {
        readableStreamDefaultControllerError(globalObject, controller, error);
        RETURN_IF_EXCEPTION(scope, );
    } else if (byteController) {
        readableByteStreamControllerError(globalObject, byteController, error);
        RETURN_IF_EXCEPTION(scope, );
    }
    RELEASE_AND_RETURN(scope, nativeSourceSever(globalObject, adapter));
}

//                       The native-sink path

// The direct stream's sink closed: state first, then the parts that can throw (sink end(), user cancel()).
static void directStreamOnClose(JSC::VM& vm, JSGlobalObject* globalObject, JSReadableSinkController* sinkController, JSDirectStreamSource* source, JSPromise* closePromise, JSReadableStream* stream, JSValue reason, bool sinkClosed)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (stream) {
        clearStreamControllerSlots(stream);
        stream->m_reader.clear();
        stream->m_lockedWithoutReader = false;
        // This path writes the terminal state directly (the controller and reader slots are
        // already torn down), so it settles the closed promise itself.
        if (reason.toBoolean(globalObject)) {
            stream->m_state = ReadableStreamState::Errored;
            stream->m_storedError.set(vm, stream, reason);
            rejectStreamClosedPromise(vm, stream, reason);
        } else {
            stream->m_state = ReadableStreamState::Closed;
            resolveStreamClosedPromise(vm, stream);
        }
    }
    if (closePromise) {
        // Only the sink's owner sees this promise, and it can close the sink before it subscribes: never an unhandled rejection.
        if (reason.toBoolean(globalObject))
            closePromise->rejectAsHandled(vm, reason);
        else
            resolvePromise(globalObject, closePromise, jsUndefined());
        RETURN_IF_EXCEPTION(scope, );
    }

    // end() detaches the controller cell from the native sink so a later GC of the cell cannot release a reference it does not own.
    sinkController->end(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    // Only a sink that closed underneath the source (peer abort, write error) cancels it, not its own end()/close().
    if (source && sinkClosed) {
        JSObject* cancelFunction = source->cancelFunction();
        if (!cancelFunction)
            return;
        std::optional<StreamAsyncContextScope> asyncContext;
        if (stream)
            asyncContext.emplace(globalObject, stream);
        MarkedArgumentBuffer cancelArgs;
        cancelArgs.append(reason);
        JSValue cancelResult = call(globalObject, cancelFunction, getCallData(cancelFunction), source->thisValue(), cancelArgs);
        RETURN_IF_EXCEPTION(scope, );
        if (auto* cancelPromise = dynamicDowncast<JSPromise>(cancelResult))
            markPromiseAsHandled(vm, cancelPromise);
    }
}

// Returns undefined or a promise.
static JSValue readDirectStream(JSGlobalObject* globalObject, JSReadableStream* stream, JSReadableSinkController* sinkController, JSDirectStreamSource* source)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* runtime = WebCore::JSStreamsRuntime::from(globalObject);

    stream->m_directSource.clear();
    stream->m_bunMode = BunStreamMode::Default;

    JSObject* pull = source->pullFunction();
    if (!pull) {
        sinkController->end(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        return jsUndefined();
    }

    stream->m_controller.set(vm, stream, sinkController);
    stream->m_controllerKind = ControllerKind::NativeSink;

    double rawHighWaterMark = stream->m_bunHighWaterMark;
    double highWaterMark = (std::isnan(rawHighWaterMark) || rawHighWaterMark < 64) ? 64 : rawHighWaterMark;
    sinkController->startWithHighWaterMark(globalObject, highWaterMark);
    RETURN_IF_EXCEPTION(scope, {});

    // A direct stream takes no onReady: `pull` runs once to completion below, so a backpressure drain must not re-enter it.
    setSinkControllerSource(vm, globalObject, sinkController, stream, source);
    RETURN_IF_EXCEPTION(scope, {});

    stream->m_lockedWithoutReader = true;
    // The sink consumes the stream as a body: it stays locked after directStreamOnClose drops the pump's lock.
    stream->markConsumedAsBody();

    MarkedArgumentBuffer pullArgs;
    pullArgs.append(sinkController);
    ASSERT(!pullArgs.hasOverflowed());
    JSValue maybePromise = call(globalObject, pull, getCallData(pull), source->thisValue(), pullArgs);
    RETURN_IF_EXCEPTION(scope, {});

    // The owner hears the controller close, not pull() return: a pull() reaction only closes a controller that an async pull() left open.
    if (auto* pullPromise = dynamicDowncast<JSPromise>(maybePromise))
        pullPromise->performPromiseThenWithContext(vm, globalObject, runtime->onReadDirectStreamPullFulfilled(), runtime->onReadDirectStreamPullRejected(), jsUndefined(), sinkController);
    // pull() already called close(error).
    if (JSValue failed = sinkController->m_failReason.get()) {
        // Every caller is a native sink owner that reads the promise's state instead of attaching a reaction.
        return promiseRejectedWithAsHandled(globalObject, failed);
    }
    if (stream->m_state == ReadableStreamState::Readable) {
        auto* closePromise = JSPromise::create(vm, globalObject->promiseStructure());
        sinkController->m_closePromise.set(vm, sinkController, closePromise);
        return closePromise;
    }
    return jsUndefined();
}

//                       readStreamIntoSink — the generic pump

using WebCore::JSReadStreamIntoSinkOperation;

static void rsisIssueRead(JSGlobalObject*, JSReadStreamIntoSinkOperation*);
static void rsisFinish(JSGlobalObject*, JSReadStreamIntoSinkOperation*);
static void rsisAbrupt(JSC::VM&, JSGlobalObject*, JSReadStreamIntoSinkOperation*, JSValue error);

static JSValue rsisSinkWrite(JSGlobalObject* globalObject, JSReadStreamIntoSinkOperation* op, JSValue chunk)
{
    if (auto* view = dynamicDowncast<JSArrayBufferView>(chunk))
        return op->sink()->writeBytes(globalObject, view->span());
    return op->sink()->write(globalObject, chunk);
}

// Detach the native byte transform from this sink. Called BEFORE sink end()/close()
// so a re-entrant transform write finds no sink. Idempotent.
static void rsisDetachNativeTransform(JSGlobalObject* globalObject, JSReadStreamIntoSinkOperation* op)
{
    auto* ts = op->nativeTransform();
    if (!ts)
        return;
    ts->m_nativeSinkController.clear();
    if (auto* ready = ts->m_nativeSinkReadyPromise.get()) {
        ts->m_nativeSinkReadyPromise.clear();
        resolvePromise(globalObject, ready, jsUndefined());
    }
    nativeCodecAbandon(globalObject, ts);
    op->clearNativeTransform();
}

// The pump's `finally`: release the reader (unless the throw path orphaned it) and detach.
static void rsisFinally(JSC::VM& vm, JSGlobalObject* globalObject, JSReadStreamIntoSinkOperation* op)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (auto* reader = op->reader()) {
        reader->m_pipeOperation.clear();
        op->clearReader();
        readableStreamDefaultReaderRelease(globalObject, reader);
        RETURN_IF_EXCEPTION(scope, );
    }
    rsisDetachNativeTransform(globalObject, op);
    op->clearSink();
    op->clearPendingBatch();
    op->m_waitingOnSink = false;
    auto* stream = op->stream();
    if (!stream)
        return;
    ReadableStreamState state = stream->m_state;
    clearStreamControllerSlots(stream);
    if (!op->m_didThrow && state != ReadableStreamState::Closed && state != ReadableStreamState::Errored) {
        readableStreamCloseIfPossible(globalObject, stream);
        RETURN_IF_EXCEPTION(scope, );
    }
    op->clearStream();
}

static void rsisFinish(JSGlobalObject* globalObject, JSReadStreamIntoSinkOperation* op)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    op->m_didClose = true;
    auto* result = op->result();
    rsisDetachNativeTransform(globalObject, op);
    JSValue endResult = op->sink()->end(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    rsisFinally(vm, globalObject, op);
    RETURN_IF_EXCEPTION(scope, );
    RELEASE_AND_RETURN(scope, resolvePromise(globalObject, result, endResult));
}

// The pump's `catch (e)` + `finally`, delivered at a boundary (the enterStreams `deliver` of the host
// functions driving the pump, or the read's rejection reaction): reject the result, tear down, then
// cancel the source and close the sink with the error. The result is settled before anything else,
// so a throw from them propagates without leaving the pump unsettled. The reader is deliberately
// orphaned, never released.
static void rsisAbrupt(JSC::VM& vm, JSGlobalObject* globalObject, JSReadStreamIntoSinkOperation* op, JSValue error)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    op->m_didThrow = true;
    auto* reader = op->reader();
    if (reader)
        reader->m_pipeOperation.clear();
    op->clearReader();
    auto* result = op->result();
    auto* sink = op->m_didClose ? nullptr : op->sink();
    op->m_didClose = true;
    JSReadableStream* stream = op->stream();
    rejectPromise(globalObject, result, error);
    RETURN_IF_EXCEPTION(scope, );
    // The orphaned reader keeps the stream locked. Cancel before rsisFinally clears the
    // controller slots, so the source's cancel(reason) runs.
    if (reader && stream) {
        auto* cancelPromise = readableStreamCancel(globalObject, stream, error);
        RETURN_IF_EXCEPTION(scope, );
        markPromiseAsHandled(vm, cancelPromise);
    }
    rsisFinally(vm, globalObject, op);
    RETURN_IF_EXCEPTION(scope, );
    if (sink)
        RELEASE_AND_RETURN(scope, sink->closeWithError(globalObject, error));
}

// Fails a pump that never acquired the stream. Its lazy start or its acquire threw, so there's no
// operation yet. This must not write to a stream that another consumer has locked.
static void rsisFailBeforeAcquire(JSC::VM& vm, JSGlobalObject* globalObject, JSReadableStream* stream, JSReadableSinkController* sink, JSPromise* result, JSValue error)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    rejectPromise(globalObject, result, error);
    RETURN_IF_EXCEPTION(scope, );
    if (!isReadableStreamLocked(stream)) {
        // The stream is unlocked, so its lazy start threw before creating a controller. The pump was its only consumer, so cancel it.
        auto* cancelPromise = readableStreamCancel(globalObject, stream, error);
        RETURN_IF_EXCEPTION(scope, );
        markPromiseAsHandled(vm, cancelPromise);
    } else {
        // Clear the pipe slot first. Otherwise the sink's owner would end the stream when the sink closes (FileSink's on_close and handle_reject_stream).
        sink->clearPipeStream();
    }
    RELEASE_AND_RETURN(scope, sink->closeWithError(globalObject, error));
}

// One sink.write(chunk). wrote<0 = backpressure: stash tail on m_pendingBatch, suspend; onReady resumes.
static std::optional<bool> rsisWriteChunk(JSC::VM& vm, JSGlobalObject* globalObject, JSReadStreamIntoSinkOperation* op, JSValue chunk, JSObject* batchValues, unsigned nextIndex, unsigned length)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue wrote = rsisSinkWrite(globalObject, op, chunk);
    RETURN_IF_EXCEPTION(scope, std::nullopt);
    bool shouldSuspend = wrote.isNumber() && wrote.asNumber() < 0;
    if (auto* wrotePromise = dynamicDowncast<JSPromise>(wrote)) {
        markPromiseAsHandled(vm, wrotePromise);
        if (wrotePromise->status() == JSPromise::Status::Rejected) {
            throwException(globalObject, scope, wrotePromise->result());
            return std::nullopt;
        }
        shouldSuspend = wrotePromise->status() == JSPromise::Status::Pending;
    }
    if (shouldSuspend) {
        if (batchValues && nextIndex < length) {
            auto* tail = constructEmptyArray(globalObject, nullptr, 0);
            RETURN_IF_EXCEPTION(scope, std::nullopt);
            unsigned tailIndex = 0;
            for (unsigned i = nextIndex; i < length; i++) {
                JSValue rest = batchValues->getIndex(globalObject, i);
                RETURN_IF_EXCEPTION(scope, std::nullopt);
                tail->putDirectIndex(globalObject, tailIndex++, rest);
                RETURN_IF_EXCEPTION(scope, std::nullopt);
            }
            op->setPendingBatch(vm, tail);
        } else {
            op->clearPendingBatch();
        }
        op->m_waitingOnSink = true;
        return false;
    }
    return true;
}

// Writes values[0..length); false = suspended on backpressure (or an exception is pending).
static bool rsisWriteChunkArray(JSC::VM& vm, JSGlobalObject* globalObject, JSReadStreamIntoSinkOperation* op, JSObject* values, unsigned length)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    for (unsigned i = 0; i < length; i++) {
        JSValue chunk = values->getIndex(globalObject, i);
        RETURN_IF_EXCEPTION(scope, false);
        auto step = rsisWriteChunk(vm, globalObject, op, chunk, values, i + 1, length);
        RETURN_IF_EXCEPTION(scope, false);
        if (!step.value_or(false))
            return false;
    }
    return true;
}

static void rsisAfterBatch(JSGlobalObject* globalObject, JSReadStreamIntoSinkOperation* op)
{
    const auto* stream = op->stream();
    if (op->m_didClose || (stream && stream->m_state == ReadableStreamState::Closed)) {
        rsisFinish(globalObject, op);
        return;
    }
    rsisIssueRead(globalObject, op);
}

// onReady fired: drain stashed batch tail then resume the read loop.
static void rsisContinueAfterReady(JSC::VM& vm, JSGlobalObject* globalObject, JSReadStreamIntoSinkOperation* op)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (op->m_didClose) {
        op->clearPendingBatch();
        RELEASE_AND_RETURN(scope, rsisFinish(globalObject, op));
    }
    auto* tail = dynamicDowncast<JSArray>(op->pendingBatch());
    op->clearPendingBatch();
    if (!tail) {
        RELEASE_AND_RETURN(scope, rsisIssueRead(globalObject, op));
    }
    bool completed = rsisWriteChunkArray(vm, globalObject, op, tail, tail->length());
    RETURN_IF_EXCEPTION(scope, );
    if (!completed)
        return;
    RELEASE_AND_RETURN(scope, rsisAfterBatch(globalObject, op));
}

static void rsisRegisterAndStart(JSC::VM& vm, JSGlobalObject* globalObject, JSReadStreamIntoSinkOperation* op)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    {
        auto* stream = op->stream();
        setSinkControllerSource(vm, globalObject, op->sink(), stream, op);
        RETURN_IF_EXCEPTION(scope, );
        double rawHighWaterMark = stream->m_bunHighWaterMark;
        op->sink()->startWithHighWaterMark(globalObject, std::isnan(rawHighWaterMark) ? 0 : rawHighWaterMark);
        RETURN_IF_EXCEPTION(scope, );
    }
    op->m_started = true;
}

static void rsisContinueWithMany(JSC::VM& vm, JSGlobalObject* globalObject, JSReadStreamIntoSinkOperation* op, JSValue many)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* manyObject = many.getObject();
    if (!manyObject) [[unlikely]] {
        throwTypeError(globalObject, scope, "readMany() returned an invalid result"_s);
        return;
    }
    auto [done, valuesValue] = WebCore::JSStreamsRuntime::from(globalObject)->readManyResult(globalObject, manyObject);
    RETURN_IF_EXCEPTION(scope, );
    bool isDone = done.toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    if (isDone) {
        RELEASE_AND_RETURN(scope, rsisFinish(globalObject, op));
    }
    if (!op->m_started) {
        rsisRegisterAndStart(vm, globalObject, op);
        RETURN_IF_EXCEPTION(scope, );
    }
    JSObject* values = valuesValue.getObject();
    unsigned length = 0;
    if (auto* valuesArray = dynamicDowncast<JSArray>(values)) {
        length = valuesArray->length();
    } else if (values) {
        JSValue lengthValue = values->get(globalObject, vm.propertyNames->length);
        RETURN_IF_EXCEPTION(scope, );
        length = lengthValue.toUInt32(globalObject);
        RETURN_IF_EXCEPTION(scope, );
    }
    if (length) {
        bool completed = rsisWriteChunkArray(vm, globalObject, op, values, length);
        RETURN_IF_EXCEPTION(scope, );
        if (!completed)
            return;
    }
    RELEASE_AND_RETURN(scope, rsisAfterBatch(globalObject, op));
}

static void rsisIssueRead(JSGlobalObject* globalObject, JSReadStreamIntoSinkOperation* op)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* domGlobalObject = defaultGlobalObject(globalObject);
    auto* runtime = WebCore::JSStreamsRuntime::from(globalObject);
    auto* readRequest = WebCore::JSReadRequest::create(vm, runtime->readRequestStructure(domGlobalObject), ReadRequestKind::ReadStreamIntoSink, op);
    RELEASE_AND_RETURN(scope, readableStreamDefaultReaderRead(globalObject, op->reader(), readRequest));
}

static void rsisHandleChunk(JSC::VM& vm, JSGlobalObject* globalObject, JSReadStreamIntoSinkOperation* op, JSValue chunk)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto step = rsisWriteChunk(vm, globalObject, op, chunk, nullptr, 0, 0);
    RETURN_IF_EXCEPTION(scope, );
    if (!step.value_or(false))
        return;
    // write() runs user code that may close the sink; re-check before the next read.
    RELEASE_AND_RETURN(scope, rsisAfterBatch(globalObject, op));
}

// `stream` is the readable half of a byte-producing native JSTransformStream subclass
// (Compression/Decompression/TextEncoder) → that transform; otherwise null.
static JSTransformStream* nativeByteTransformBehind(JSReadableStream* stream)
{
    if (stream->m_controllerKind != ControllerKind::Default)
        return nullptr;
    auto* defCtrl = uncheckedDowncast<JSReadableStreamDefaultController>(stream->m_controller.get());
    if (!defCtrl || defCtrl->m_algorithms.kind != SourceKind::Transform)
        return nullptr;
    auto* ts = dynamicDowncast<JSTransformStream>(defCtrl->m_algorithms.algorithmContext.get());
    if (!ts || !ts->m_controller)
        return nullptr;
    switch (ts->m_controller->m_transformerKind) {
    case TransformerKind::Compression:
    case TransformerKind::Decompression:
    case TransformerKind::TextEncoder:
        return ts;
    default:
        return nullptr;
    }
}

// Sets `op` once the pump has acquired the reader. `op` is still null if this throws before that.
static void rsisBegin(JSC::VM& vm, JSGlobalObject* globalObject, JSReadableStream* stream, JSReadableSinkController* sink, JSPromise* result, JSReadStreamIntoSinkOperation*& op)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    stream->materializeIfNeeded(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    auto* reader = acquireReadableStreamDefaultReader(globalObject, stream);
    RETURN_IF_EXCEPTION(scope, );
    // The sink consumes the stream as a body: it stays locked after rsisFinally releases the pump's reader.
    stream->markConsumedAsBody();
    auto* runtime = WebCore::JSStreamsRuntime::from(globalObject);
    op = JSReadStreamIntoSinkOperation::create(vm, runtime->readStreamIntoSinkOperationStructure(defaultGlobalObject(globalObject)), stream, reader, sink, result);
    reader->m_pipeOperation.set(vm, reader, op);
    // Byte-producing native transform + native sink: attach the sink to the transform so its
    // transform arms write coder output straight to the sink (no JSUint8Array per chunk). The
    // pump below still runs to drain any already-queued chunk, wait for done, and call end().
    // Attached only after the reader is acquired so a failed second attempt (stream already
    // locked) cannot overwrite the first pump's attachment.
    if (auto* ts = nativeByteTransformBehind(stream); ts && !ts->m_nativeSinkController && !sink->isDetached()) {
        ts->m_nativeSinkController.set(vm, ts, sink);
        op->setNativeTransform(vm, ts);
    }
    JSValue many = readableStreamDefaultReaderReadMany(globalObject, reader);
    RETURN_IF_EXCEPTION(scope, );
    if (auto* manyPromise = dynamicDowncast<JSPromise>(many)) {
        // The sink may abort before readMany settles (#6758): start it now.
        rsisRegisterAndStart(vm, globalObject, op);
        RETURN_IF_EXCEPTION(scope, );
        manyPromise->performPromiseThenWithContext(vm, globalObject, runtime->onReadStreamIntoSinkReadManyFulfilled(), runtime->onReadStreamIntoSinkRejected(), jsUndefined(), op);
        return;
    }
    RELEASE_AND_RETURN(scope, rsisContinueWithMany(vm, globalObject, op, many));
}

static JSPromise* readStreamIntoSink(JSGlobalObject* globalObject, JSReadableStream* stream, JSReadableSinkController* sink)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* result = JSPromise::create(vm, globalObject->promiseStructure());
    JSReadStreamIntoSinkOperation* op = nullptr;
    // This returns the pump's promise, so a throw while starting the pump is its rejection.
    atStreamsBoundary(globalObject, [&] { rsisBegin(vm, globalObject, stream, sink, result, op); }, [&](JSValue error) {
        if (op)
            rsisAbrupt(vm, globalObject, op, error);
        else
            rsisFailBeforeAcquire(vm, globalObject, stream, sink, result, error); });
    RETURN_IF_EXCEPTION(scope, nullptr);
    return result;
}

// The pump's sink closed. onClose routes a throw from here into rsisAbrupt, so m_result always settles.
static void pumpOnClose(JSC::VM& vm, JSGlobalObject* globalObject, JSReadableSinkController* sinkController, JSReadStreamIntoSinkOperation* op, JSReadableStream* stream, JSValue reason)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    const bool wasClosed = op->m_didThrow || op->m_didClose;
    op->m_didClose = true;
    rsisDetachNativeTransform(globalObject, op);
    // end() FIRST, before the fallible cancel below, so the controller cell always detaches from the native sink (collecting it attached would release the sink again).
    sinkController->end(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    if (!wasClosed) {
        if (stream && stream->m_state != ReadableStreamState::Closed) {
            auto* cancelPromise = readableStreamCancel(globalObject, stream, reason);
            RETURN_IF_EXCEPTION(scope, );
            // The sink initiated this cancel (peer abort / sink close); the source's
            // cancel() rejection has no consumer, so keep it out of unhandledRejection.
            if (cancelPromise)
                markPromiseAsHandled(vm, cancelPromise);
        }
    }
    // end() dropped the onReady signal; drive a parked pump to completion so m_result settles.
    if (op->m_waitingOnSink) {
        op->m_waitingOnSink = false;
        RELEASE_AND_RETURN(scope, rsisContinueAfterReady(vm, globalObject, op));
    }
}

static void pumpOnReady(JSC::VM& vm, JSGlobalObject* globalObject, JSReadStreamIntoSinkOperation* op)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    // A native transform arm may be parked on m_nativeSinkReadyPromise without the pump itself being suspended; resolve it regardless of m_waitingOnSink.
    if (auto* ts = op->nativeTransform()) {
        if (auto* ready = ts->m_nativeSinkReadyPromise.get()) {
            ts->m_nativeSinkReadyPromise.clear();
            resolvePromise(globalObject, ready, jsUndefined());
            scope.assertNoException();
        } else if (ts->m_codecPromise) {
            nativeCodecContinue(globalObject, ts);
            RETURN_IF_EXCEPTION(scope, );
        }
    }
    if (!op->m_waitingOnSink)
        return;
    op->m_waitingOnSink = false;
    RELEASE_AND_RETURN(scope, rsisContinueAfterReady(vm, globalObject, op));
}

} // namespace WebStreams

namespace Bindgen::Generated {

using namespace JSC;
using namespace WebStreams;

// A failure is returned as its Exception cell, never left pending on the VM.
JSValue JSReadableSinkController::assignToStream(JSGlobalObject* globalObject, JSValue possibleReadableStream)
{
    auto& vm = getVM(globalObject);
    auto* stream = dynamicDowncast<JSReadableStream>(possibleReadableStream);
    if (!stream) [[unlikely]]
        return JSC::Exception::create(vm, createTypeError(globalObject, "Expected a ReadableStream"_s));
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    auto* directSource = stream->m_directSource.get();
    JSValue result = stream->m_bunMode == BunStreamMode::DirectPending && directSource
        ? readDirectStream(globalObject, stream, this, directSource)
        : readStreamIntoSink(globalObject, stream, this);
    if (auto* exception = scope.exception()) [[unlikely]] {
        // A termination that has left script is taken (the caller stands down on the cell); beneath script it stays for JSC to unwind.
        scope.clearExceptionExceptTermination();
        Bun__VM__takeTerminationOutsideScript(globalObject);
        return exception;
    }
    return result;
}

// `sinkClosed`: the sink closed underneath the source (peer abort, write error), not by the source's own end() or close().
void JSReadableSinkController::onClose(JSGlobalObject* globalObject, JSValue reason, bool sinkClosed)
{
    auto& vm = getVM(globalObject);
    auto* source = m_source.get();
    auto* closePromise = m_closePromise.get();
    auto* stream = m_readableStream.get();
    JSC::EnsureStillAliveScope keepSource(source);
    JSC::EnsureStillAliveScope keepClosePromise(closePromise);
    JSC::EnsureStillAliveScope keepStream(stream);
    m_source.clear();
    m_closePromise.clear();
    m_readableStream.clear();
    // Re-entering JS on a terminated worker trips executeCallImpl's assertNoException().
    if (vm.hasPendingTerminationException() || WebCore::clientData(vm)->isStoppingOrStopped(vm)) [[unlikely]]
        return;
    if (auto* directSource = dynamicDowncast<JSDirectStreamSource>(source))
        return directStreamOnClose(vm, globalObject, this, directSource, closePromise, stream, reason, sinkClosed);
    auto* op = dynamicDowncast<JSReadStreamIntoSinkOperation>(source);
    if (!op)
        return;
    std::optional<StreamAsyncContextScope> asyncContext;
    if (stream)
        asyncContext.emplace(globalObject, stream);
    atStreamsBoundary(globalObject, [&] { pumpOnClose(vm, globalObject, this, op, stream, reason); }, [&](JSValue error) { rsisAbrupt(vm, globalObject, op, error); });
}

// The sink can take more: resumes a pump, and does nothing for a direct stream.
void JSReadableSinkController::onReady(JSGlobalObject* globalObject)
{
    auto* op = dynamicDowncast<JSReadStreamIntoSinkOperation>(m_source.get());
    if (!op)
        return;
    auto& vm = getVM(globalObject);
    if (vm.hasPendingTerminationException() || WebCore::clientData(vm)->isStoppingOrStopped(vm)) [[unlikely]]
        return;
    std::optional<StreamAsyncContextScope> asyncContext;
    if (auto* stream = m_readableStream.get())
        asyncContext.emplace(globalObject, stream);
    atStreamsBoundary(globalObject, [&] { pumpOnReady(vm, globalObject, op); }, [&](JSValue error) { rsisAbrupt(vm, globalObject, op, error); });
}

void JSReadableSinkController::setPipe(JSValue stream, JSValue done)
{
    m_pipeStream.setMayBeNull(vm(), this, dynamicDowncast<JSReadableStream>(stream));
    setPipeDone(done);
}

// The stream the pipe holds, else the one the close handler still holds: they are the same stream.
JSValue JSReadableSinkController::pipeStream()
{
    auto* stream = m_pipeStream ? m_pipeStream.get() : m_readableStream.get();
    return stream ? JSValue(stream) : JSValue();
}

void JSReadableSinkController::clearPipeStream()
{
    m_pipeStream.clear();
}

void JSReadableSinkController::setPipeDone(JSValue done)
{
    m_pipeDone.setMayBeNull(vm(), this, dynamicDowncast<JSPromise>(done));
}

JSValue JSReadableSinkController::pipeDone()
{
    auto* done = m_pipeDone.get();
    return done ? JSValue(done) : JSValue();
}

JSValue JSReadableSinkController::takePipeDone()
{
    auto* done = m_pipeDone.get();
    m_pipeDone.clear();
    return done ? JSValue(done) : JSValue();
}

// The first reason wins. A PipeCell keeps its error here too: close(error) stores the same value, and every other writer runs after pull() settled.
void JSReadableSinkController::setFailReason(JSValue reason)
{
    if (!m_failReason)
        m_failReason.set(vm(), this, reason);
}

} // namespace Bindgen::Generated
} // namespace Bun

//                       The shared handler bodies (JSStreamsRuntime targets)

namespace WebCore {

using namespace JSC;
using namespace Bun::WebStreams;

// [reaction-convention]: handler(resolutionValue, contextCell).

JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_onNativePullFulfilled, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto* adapter = uncheckedDowncast<JSNativeStreamSourceAdapter>(callFrame->argument(1));
    JSValue result = callFrame->argument(0);
    // A decode/enqueue failure while delivering the pull result errors the stream (the spec's "upon
    // rejection of pullPromise"); an already-gone consumer has nothing left to error.
    return enterStreams(globalObject, [&] { Bun::WebStreams::nativeSourcePullFulfilled(vm, globalObject, adapter, result); }, [&](JSValue error) {
        if (auto* controller = adapter->controller())
            readableStreamDefaultControllerError(globalObject, controller, error); });
}

JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_onNativePullRejected, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* adapter = uncheckedDowncast<JSNativeStreamSourceAdapter>(callFrame->argument(1));
    Bun::WebStreams::nativeSourcePullRejected(vm, globalObject, adapter, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_onNativeSourceCallCloseMicrotask, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* adapter = uncheckedDowncast<JSNativeStreamSourceAdapter>(callFrame->argument(1));
    Bun::WebStreams::nativeSourceCallClose(vm, globalObject, adapter);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_onReadStreamIntoSinkReadManyFulfilled, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto* op = uncheckedDowncast<JSReadStreamIntoSinkOperation>(callFrame->argument(1));
    JSValue many = callFrame->argument(0);
    // A read queued before the pump failed can still be delivered afterwards; the op is torn down.
    if (op->m_didThrow)
        return JSValue::encode(jsUndefined());
    return enterStreams(globalObject, [&] { Bun::WebStreams::rsisContinueWithMany(vm, globalObject, op, many); }, [&](JSValue error) { Bun::WebStreams::rsisAbrupt(vm, globalObject, op, error); });
}

JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_onReadStreamIntoSinkChunk, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto* op = uncheckedDowncast<JSReadStreamIntoSinkOperation>(callFrame->argument(1));
    JSValue chunk = callFrame->argument(0);
    // A read queued before the pump failed can still be delivered afterwards; the op is torn down.
    if (op->m_didThrow)
        return JSValue::encode(jsUndefined());
    return enterStreams(globalObject, [&] { Bun::WebStreams::rsisHandleChunk(vm, globalObject, op, chunk); }, [&](JSValue error) { Bun::WebStreams::rsisAbrupt(vm, globalObject, op, error); });
}

JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_onReadStreamIntoSinkClose, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto* op = uncheckedDowncast<JSReadStreamIntoSinkOperation>(callFrame->argument(1));
    // A read queued before the pump failed can still be delivered afterwards; the op is torn down.
    if (op->m_didThrow)
        return JSValue::encode(jsUndefined());
    return enterStreams(globalObject, [&] { Bun::WebStreams::rsisFinish(globalObject, op); }, [&](JSValue error) { Bun::WebStreams::rsisAbrupt(vm, globalObject, op, error); });
}

JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_onReadStreamIntoSinkRejected, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* op = uncheckedDowncast<JSReadStreamIntoSinkOperation>(callFrame->argument(1));
    if (op->m_didThrow)
        return JSValue::encode(jsUndefined());
    Bun::WebStreams::rsisAbrupt(vm, globalObject, op, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_onNativeSourceHandleClosedMicrotask, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto* adapter = uncheckedDowncast<JSNativeStreamSourceAdapter>(callFrame->argument(1));
    Bun::WebStreams::nativeSourceOnClose(globalObject, adapter);
    return JSValue::encode(jsUndefined());
}

extern "C" void Bun__NativeStreamSourceAdapter__onClose(JSGlobalObject* globalObject, JSC::EncodedJSValue adapter)
{
    // Deferred: the native side may report close from inside a pull() or off any JS frame.
    Bun::WebStreams::queueStreamsMicrotask(globalObject, WebCore::JSStreamsRuntime::from(globalObject)->onNativeSourceHandleClosedMicrotask(), jsUndefined(), JSValue::decode(adapter));
}

// A pull() reaction that closes the controller settles the owner's promise in place of that close: with what end() throws, or pull()'s own reason. Null: it closed earlier.
static JSPromise* takeClosePromise(JSReadableSinkController* sinkController)
{
    auto* closePromise = sinkController->m_closePromise.get();
    sinkController->m_closePromise.clear();
    return closePromise;
}

// [reaction-convention] pull() runs once for a native sink: its promise resolving without close()/end() ends the sink (a no-op once detached).
JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_onReadDirectStreamPullFulfilled, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto* sinkController = uncheckedDowncast<JSReadableSinkController>(callFrame->argument(1));
    auto* closePromise = takeClosePromise(sinkController);
    JSC::EnsureStillAliveScope keepAlive(closePromise);
    return enterStreams(globalObject, [&] {
        auto scope = DECLARE_THROW_SCOPE(vm);
        sinkController->end(globalObject);
        RETURN_IF_EXCEPTION(scope, );
        if (closePromise)
            resolvePromise(globalObject, closePromise, jsUndefined()); }, [&](JSValue error) {
        if (closePromise)
            closePromise->rejectAsHandled(vm, error); });
}

// ... and its promise rejecting is close(reason): the source failed, so fail the sink from this side (no cancel()) and pass the rejection on to the sink's owner.
JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_onReadDirectStreamPullRejected, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    JSValue reason = callFrame->argument(0);
    auto* sinkController = uncheckedDowncast<JSReadableSinkController>(callFrame->argument(1));
    // close()/end(), close(error) or a peer abort closed it first and the owner heard that: nothing left to fail.
    if (sinkController->isDetached())
        return JSValue::encode(jsUndefined());
    auto* closePromise = takeClosePromise(sinkController);
    JSC::EnsureStillAliveScope keepAlive(closePromise);
    return enterStreams(globalObject, [&] {
        auto scope = DECLARE_THROW_SCOPE(vm);
        sinkController->close(globalObject, reason.toBoolean(globalObject) ? reason : JSValue(createError(globalObject, "pull() rejected"_s)));
        RETURN_IF_EXCEPTION(scope, );
        if (closePromise)
            closePromise->rejectAsHandled(vm, reason); }, [&](JSValue error) {
        if (closePromise)
            closePromise->rejectAsHandled(vm, error); });
}

} // namespace WebCore
