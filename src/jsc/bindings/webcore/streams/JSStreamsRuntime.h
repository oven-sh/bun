// JSStreamsRuntime — the ONE per-global container holding every piece of per-global Web
// Streams state: the two CLOSED handler-function lists, the per-realm queuing-strategy
// `size` functions, and the cached Structures of every internal (prototype-less) cell class.
// Not a GC cell: a plain struct held BY VALUE on Zig::GlobalObject (visited via
// `JSStreamsRuntime::visit` from the global's visitChildren) and reached through
// `globalObject->streamsRuntime()`; do NOT add per-function fields to ZigGlobalObject. Every
// handler / size function / Structure is a LazyProperty<JSGlobalObject, T> materialized on
// first use.
//
// THE TWO CALLABLE MECHANISMS — the ONLY two. Anything else (a per-stream JSFunction, ANY
// capturing JSNativeStdFunction) is FORBIDDEN in this subsystem.
//
// [reaction-convention] — FOR_EACH_WEB_STREAMS_REACTION_HANDLER. Registered ONLY through
//   `promise->performPromiseThenWithContext(vm, global, onFulfilled, onRejected,
//    resultPromiseOrJSUndefined, contextCell)`. The handler is invoked as
//        handler(resolutionValue, contextCell)          // context at argument(1)
//   with `this` = undefined. The SAME convention is used for the native
//   `queueMicrotask(handler, value, contextCell)` deferrals, so a reaction handler is
//   reusable as a microtask job. Every handler is a BOUNDARY: it must convert any internal
//   failure into the spec action and never return with a pending exception.
//
// [bound-convention] — FOR_EACH_WEB_STREAMS_BOUND_HANDLER_TARGET. The shared function is
//   NEVER called directly; it is wrapped per use-site in
//   `JSC::JSBoundFunction::create(vm, global, target, jsUndefined(), {contextCell}, ...)`
//   and STORED ON an object we do not control (the native source handle).
//   `boundFunctionCall` PREPENDS the bound args, so the target receives
//        handler(contextCell, ...callArgs)              // context at argument(0)
//   — the OPPOSITE position.
//
// [method-convention] — FOR_EACH_WEB_STREAMS_METHOD_HANDLER. The shared function is stored
//   as the pull / cancel / close of an internal JSDirectStreamSource whose `this` is the
//   context cell, so it is invoked as
//        handler.call(contextCell, ...callArgs)         // context at thisValue()
//   with no per-stream wrapper at all.
//
// A function may belong to EXACTLY ONE of the three lists. All are CLOSED: adding a handler
// requires a new macro entry here plus a JSC_DEFINE_HOST_FUNCTION in the owner .cpp; it
// changes no signature.
#pragma once

#include "root.h"
#include "StreamsForward.h"

#include <JavaScriptCore/JSFunction.h>
#include <JavaScriptCore/LazyProperty.h>
#include <JavaScriptCore/Structure.h>
#include <utility>

namespace JSC {
class JSMicrotaskDispatcher;
}

namespace WebCore {

// [reaction-convention] handlers, grouped by the .cpp that OWNS the body.
// Signature of every entry:  name(JSC::JSValue resolutionValue, contextCell at argument(1)).

// owner: WebStreamsMisc.cpp — the shared "fulfillment step that returns undefined" / no-op
// reaction (readableStreamCancel, tee's reader-closed watch). context: unused.
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_MISC(V) \
    V(onReturnUndefined)

// owner: JSReadableStreamDefaultController.cpp. context = JSReadableStreamDefaultController.
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_RS_DEFAULT_CONTROLLER(V) \
    V(onRSDefaultControllerStartFulfilled)                             \
    V(onRSDefaultControllerStartRejected)                              \
    V(onRSDefaultControllerPullFulfilled)                              \
    V(onRSDefaultControllerPullRejected)

// owner: JSReadableByteStreamController.cpp. context = JSReadableByteStreamController.
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_RS_BYTE_CONTROLLER(V) \
    V(onRSByteControllerStartFulfilled)                             \
    V(onRSByteControllerStartRejected)                              \
    V(onRSByteControllerPullFulfilled)                              \
    V(onRSByteControllerPullRejected)

// owner: ReadableStreamOperations.cpp.
//   FromIterable: context = the JSReadableStreamDefaultController (its algorithmContext is
//     the JSStreamFromIterableContext).
//   Tee: context = the JSStreamTeeState, except onByteTeeReaderClosedRejected whose context
//     is an InternalFieldTuple{teeState, thisReader}.
//   The two *Microtask entries are the tee chunk-steps "queue a microtask" jobs.
//   onTextDecodeCancelDeferred: context = an InternalFieldTuple{source reader, result promise}.
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_RS_OPERATIONS(V) \
    V(onFromIterablePullFulfilled)                             \
    V(onFromIterableCancelFulfilled)                           \
    V(onDefaultTeeReadChunkMicrotask)                          \
    V(onDefaultTeeReaderClosedRejected)                        \
    V(onByteTeeReadChunkMicrotask)                             \
    V(onByteTeeReadIntoChunkMicrotask)                         \
    V(onByteTeeReaderClosedRejected)                           \
    V(onTeeCancelDeferred)                                     \
    V(onTextDecodeCancelDeferred)

// owner: JSReadRequest.cpp. context = the JSReadRequest / JSReadIntoRequest whose steps run again.
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_READ_REQUEST(V) \
    V(onReadRequestCloseStepsDeferred)                        \
    V(onReadRequestErrorStepsDeferred)                        \
    V(onReadIntoRequestCloseStepsDeferred)

// owner: BunAsyncIterableSource.cpp. context = the JSAsyncIteratorSourceOperation, EXCEPT
// onAsyncIterableSourceErrorRethrow, whose context is
// an InternalFieldTuple{op, originalError} (registered on the error tail's iter.return() settlement).
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_ASYNC_ITERABLE_SOURCE(V) \
    V(onAsyncIterableSourceNextFulfilled)                              \
    V(onAsyncIterableSourceNextRejected)                               \
    V(onAsyncIterableSourceFlushFulfilled)                             \
    V(onAsyncIterableSourceErrored)                                    \
    V(onAsyncIterableSourceEndFulfilled)                               \
    V(onAsyncIterableSourceCleanupSettled)                             \
    V(onAsyncIterableSourceErrorRethrow)

// owner: JSReadableStreamAsyncIterator.cpp. context = the JSReadableStreamAsyncIterator,
// EXCEPT onAsyncIteratorReturnAfterOngoingSettled and onAsyncIteratorCancelFulfilled, whose
// context is an InternalFieldTuple{iterator, value} (the return()/cancel value may be null/undefined).
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_ASYNC_ITERATOR(V) \
    V(onAsyncIteratorNextAfterOngoingSettled)                   \
    V(onAsyncIteratorReturnAfterOngoingSettled)                 \
    V(onAsyncIteratorCancelFulfilled)                           \
    V(onAsyncIteratorResolveMicrotask)                          \
    V(onAsyncIteratorRejectMicrotask)

// owner: JSStreamPipeToOperation.cpp. context = the JSStreamPipeToOperation.
// onPipeChunkDeferredWrite's argument is the chunk (the pipe's deferred sink write job).
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_PIPE(V) \
    V(onPipeChunkDeferredWrite)                       \
    V(onPipeSourceClosedFulfilled)                    \
    V(onPipeSourceClosedRejected)                     \
    V(onPipeDestClosedFulfilled)                      \
    V(onPipeDestClosedRejected)                       \
    V(onPipeWriterReadyFulfilled)                     \
    V(onPipeWritesFinishedForShutdown)                \
    V(onPipeShutdownActionFulfilled)                  \
    V(onPipeShutdownActionRejected)

// owner: WritableStreamOperations.cpp. context = the JSWritableStream.
// (WritableStreamFinishErroring's reaction to the [[AbortSteps]] promise.)
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_WS_OPERATIONS(V) \
    V(onWSAbortStepsFulfilled)                                 \
    V(onWSAbortStepsRejected)

// owner: JSWritableStreamDefaultController.cpp. context = JSWritableStreamDefaultController.
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_WS_CONTROLLER(V) \
    V(onWSControllerStartFulfilled)                            \
    V(onWSControllerStartRejected)                             \
    V(onWSSinkCloseFulfilled)                                  \
    V(onWSSinkCloseRejected)                                   \
    V(onWSSinkWriteFulfilled)                                  \
    V(onWSSinkWriteRejected)

// owner: TransformStreamOperations.cpp. context = the JSTransformStream, EXCEPT
// onTSSinkAbortCancel{Fulfilled,Rejected} and onTSSourceCancel{Fulfilled,Rejected},
// whose context is an InternalFieldTuple{transformStream, reason}.
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_TS_OPERATIONS(V) \
    V(onTSSinkWriteBackpressureChangeFulfilled)                \
    V(onTSSinkAbortCancelFulfilled)                            \
    V(onTSSinkAbortCancelRejected)                             \
    V(onTSSinkCloseFlushFulfilled)                             \
    V(onTSSinkCloseFlushRejected)                              \
    V(onTSSourceCancelFulfilled)                               \
    V(onTSSourceCancelRejected)

// owner: JSTransformStreamDefaultController.cpp. context = JSTransformStreamDefaultController.
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_TS_CONTROLLER(V) \
    V(onTSPerformTransformRejected)

// owner: CrossRealmTransform.cpp (transferable streams are not implemented; the handler may
// assert-not-reached). context = the JSCrossRealmTransformState.
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_CROSS_REALM(V) \
    V(onCrossRealmWritableBackpressureFulfilled)

// owner: BunStreamSource.cpp.
//   onNativePull*: context = the JSNativeStreamSourceAdapter.
//   onNativeSourceCallCloseMicrotask: the native source's `queueMicrotask(callClose)` job;
//     context = the adapter.
//   onNativeSourceHandleClosedMicrotask: the native handle reported close (ReadableStream.rs on_close); context = the adapter.
//   onReadDirectStreamPull{Fulfilled,Rejected}: readDirectStream's pull() settled. context = the native sink controller.
//   onReadStreamIntoSink*: context = the JSReadStreamIntoSinkOperation.
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_BUN_SOURCE(V) \
    V(onNativePullFulfilled)                                \
    V(onNativePullRejected)                                 \
    V(onNativeSourceCallCloseMicrotask)                     \
    V(onNativeSourceHandleClosedMicrotask)                  \
    V(onReadDirectStreamPullFulfilled)                      \
    V(onReadDirectStreamPullRejected)                       \
    V(onReadStreamIntoSinkReadManyFulfilled)                \
    V(onReadStreamIntoSinkChunk)                            \
    V(onReadStreamIntoSinkClose)                            \
    V(onReadStreamIntoSinkRejected)

// owner: JSDirectStreamController.cpp. context = the JSDirectStreamController.
//   onDirectEndOfTickFlush: the end-of-tick auto-flush job, scheduled via
//     process.nextTick(handler, undefined, controller) — it still uses the
//     reaction-convention context position (argument 1).
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_DIRECT_CONTROLLER(V) \
    V(onDirectPullFulfilled)                                       \
    V(onDirectPullRejected)                                        \
    V(onDirectEndOfTickFlush)

// owner: JSReadableStreamDefaultReader.cpp (readMany). context = the reader.
//   onReadManyPullFulfilled: controller.$pull()'s fulfillment.
//   onReadManyDirectPullFulfilled: the Direct (not-yet-started) controller branch: maps
//     directController->onPull()'s {done,value} into the readMany {value,size,done} result
//     shape (a DIFFERENT mapping from onReadManyPullFulfilled's).
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_READER(V) \
    V(onReadManyPullFulfilled)                          \
    V(onReadManyDirectPullFulfilled)

// owner: BunStreamConsumers.cpp.
//   onBufferedFastPath*: context = the JSReadableStream (the fast path's catch/finally pair).
//   onReadableStreamTo*Fulfilled: the generic-path promise chains
//     (toArrayBuffer/toBytes/toBlob: value = the chunk array; toJSON: value = the text;
//      toFormData: value = the Blob, context = the contentType JSString).
//   onReadableStreamToBodyBlobFulfilled: value = the Blob; context = an InternalFieldTuple{stream, contentType}.
//   onIntoArrayReadMany*: readableStreamIntoArray's readMany() continuation (readMany may
//     return a Promise); context = an InternalFieldTuple{reader, resultArray}.
//   onDirectConsumeLoopRead*: the readableStreamTo{Text,Array}Direct read loop;
//     context = an InternalFieldTuple{stream, reader}.
//   onConsumeDirectToArrayBufferPull*: the one-shot pull's settlement; context = the
//     JSOneShotDirectSink cell (it roots the stream, the ArrayBufferSink, the capability
//     promise, and the closed flag — see JSOneShotDirectSink.h).
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER_BUN_CONSUMERS(V)                                               \
    V(onBufferedFastPathRejected)                                                                            \
    V(onBufferedFastPathSettled)                                                                             \
    V(onReadableStreamToArrayBufferFulfilled)                                                                \
    V(onReadableStreamToBytesFulfilled)                                                                      \
    V(onReadableStreamToTextChunksFulfilled)                                                                 \
    V(onReadableStreamToJSONFulfilled)                                                                       \
    V(onReadableStreamToBlobFulfilled)                                                                       \
    V(onReadableStreamToBodyBlobFulfilled)                                                                   \
    V(onReadableStreamToFormDataFulfilled)                                                                   \
    V(onIntoArrayReadManyFulfilled) /* append value; !done => readMany() again; done => release + resolve */ \
    V(onIntoArrayReadManyRejected) /* release the reader, reject the result promise */                       \
    V(onIntoArrayReadFulfilled) /* persistent-op pump: append the read chunk, keep filling */                \
    V(onIntoArrayReadRejected) /* persistent-op pump: release the reader, reject the result */               \
    V(onDirectConsumeLoopReadFulfilled)                                                                      \
    V(onDirectConsumeLoopReadRejected)                                                                       \
    V(onConsumeDirectToArrayBufferPullFulfilled)                                                             \
    V(onConsumeDirectToArrayBufferPullRejected)

// THE closed [reaction-convention] list.
#define FOR_EACH_WEB_STREAMS_REACTION_HANDLER(V)                   \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_MISC(V)                  \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_RS_DEFAULT_CONTROLLER(V) \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_RS_BYTE_CONTROLLER(V)    \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_RS_OPERATIONS(V)         \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_READ_REQUEST(V)          \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_ASYNC_ITERATOR(V)        \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_ASYNC_ITERABLE_SOURCE(V) \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_PIPE(V)                  \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_WS_OPERATIONS(V)         \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_WS_CONTROLLER(V)         \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_TS_OPERATIONS(V)         \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_TS_CONTROLLER(V)         \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_CROSS_REALM(V)           \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_BUN_SOURCE(V)            \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_DIRECT_CONTROLLER(V)     \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_READER(V)                \
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER_BUN_CONSUMERS(V)

// [bound-convention] targets, grouped by the .cpp that OWNS the body.
// Signature of every entry:  name(contextCell at argument(0), ...callArgs).

// owner: JSDirectStreamController.cpp — the FIVE detachable own methods of the direct
// controller: `end` and `close` are two bound cells over the ONE boundDirectClose target.
#define FOR_EACH_WEB_STREAMS_BOUND_HANDLER_TARGET_DIRECT_CONTROLLER(V) \
    V(boundDirectWrite)                                                \
    V(boundDirectClose)                                                \
    V(boundDirectFlush)                                                \
    V(boundDirectError)

// owner: BunStreamConsumers.cpp — the one-shot direct consumer's throwaway controller
// (consumeDirectStreamToArrayBuffer). Its {start, write, end, close, flush} are OWN
// JSBoundFunctions over these; context (argument 0) = the JSOneShotDirectSink cell. This
// path deliberately does NOT reuse boundDirect* / JSDirectStreamController.
#define FOR_EACH_WEB_STREAMS_BOUND_HANDLER_TARGET_ONE_SHOT(V)                                   \
    V(boundOneShotStart) /* `start` is bound to this no-op target that returns undefined */     \
    V(boundOneShotDirectWrite)                                                                  \
    V(boundOneShotDirectClose) /* `end` and `close` are two bound cells over this one target */ \
    V(boundOneShotDirectFlush)

// owner: JSStreamPipeToOperation.cpp — the pipe's AbortSignal abort algorithm.
// `readableStreamPipeTo({signal})` registers it through
// JSAbortSignal::addAbortAlgorithm, which takes ONE JSObject* callback invoked
// as `(reason)` with no context slot — so the callable MUST be a JSBoundFunction over this
// target with the op cell bound at argument 0: boundPipeAbortAlgorithm(pipeOpCell, reason).
#define FOR_EACH_WEB_STREAMS_BOUND_HANDLER_TARGET_PIPE(V) \
    V(boundPipeAbortAlgorithm)

// THE closed [bound-convention] list.
#define FOR_EACH_WEB_STREAMS_BOUND_HANDLER_TARGET(V)               \
    FOR_EACH_WEB_STREAMS_BOUND_HANDLER_TARGET_DIRECT_CONTROLLER(V) \
    FOR_EACH_WEB_STREAMS_BOUND_HANDLER_TARGET_ONE_SHOT(V)          \
    FOR_EACH_WEB_STREAMS_BOUND_HANDLER_TARGET_PIPE(V)

// [method-convention] handlers. Signature of every entry: name(...callArgs), context at thisValue().

// owner: BunAsyncIterableSource.cpp — the async-iterable direct source's pull(controller) /
// cancel(reason) / close(). `this` = the JSAsyncIteratorSourceOperation.
#define FOR_EACH_WEB_STREAMS_METHOD_HANDLER(V) \
    V(asyncIterableSourcePull)                 \
    V(asyncIterableSourceCancel)               \
    V(asyncIterableSourceClose)

// The native trampolines behind every handler. Each is DEFINED (JSC_DEFINE_HOST_FUNCTION)
// in its owner .cpp above; JSStreamsRuntime.cpp only wraps them in shared JSFunctions.
#define WEB_STREAMS_DECLARE_HANDLER_HOST_FUNCTION(name) \
    JSC_DECLARE_HOST_FUNCTION(jsWebStreamsHandler_##name);
FOR_EACH_WEB_STREAMS_REACTION_HANDLER(WEB_STREAMS_DECLARE_HANDLER_HOST_FUNCTION)
FOR_EACH_WEB_STREAMS_BOUND_HANDLER_TARGET(WEB_STREAMS_DECLARE_HANDLER_HOST_FUNCTION)
FOR_EACH_WEB_STREAMS_METHOD_HANDLER(WEB_STREAMS_DECLARE_HANDLER_HOST_FUNCTION)
#undef WEB_STREAMS_DECLARE_HANDLER_HOST_FUNCTION

// The reaction handlers that queueJob() runs without a call frame. The owner defines
// webStreamsJob_<name>, and JSStreamsRuntime.cpp defines the trampoline.
#define FOR_EACH_WEB_STREAMS_JOB(V)       \
    V(onRSDefaultControllerPullFulfilled) \
    V(onRSByteControllerPullFulfilled)    \
    V(onAsyncIteratorResolveMicrotask)    \
    V(onWSSinkWriteFulfilled)             \
    V(onPipeChunkDeferredWrite)           \
    V(onPipeWritesFinishedForShutdown)

#define WEB_STREAMS_DECLARE_JOB(name) \
    void webStreamsJob_##name(JSC::JSGlobalObject*, JSC::JSValue value, JSC::JSValue context);
FOR_EACH_WEB_STREAMS_JOB(WEB_STREAMS_DECLARE_JOB)
#undef WEB_STREAMS_DECLARE_JOB

// The per-realm queuing-strategy size functions (owner: WebStreamsMisc.cpp).
JSC_DECLARE_HOST_FUNCTION(jsWebStreamsByteLengthQueuingStrategySize);
JSC_DECLARE_HOST_FUNCTION(jsWebStreamsCountQueuingStrategySize);

// The internal (prototype-less) cell classes whose per-global Structure is cached here.
// V(memberName, ClassName)
#define FOR_EACH_WEB_STREAMS_INTERNAL_STRUCTURE(V)                           \
    V(readRequestStructure, JSReadRequest)                                   \
    V(readIntoRequestStructure, JSReadIntoRequest)                           \
    V(pullIntoDescriptorStructure, JSPullIntoDescriptor)                     \
    V(pipeToOperationStructure, JSStreamPipeToOperation)                     \
    V(teeStateStructure, JSStreamTeeState)                                   \
    V(crossRealmTransformStateStructure, JSCrossRealmTransformState)         \
    V(fromIterableContextStructure, JSStreamFromIterableContext)             \
    V(directStreamControllerStructure, JSDirectStreamController)             \
    V(directStreamSourceStructure, JSDirectStreamSource)                     \
    V(nativeStreamSourceAdapterStructure, JSNativeStreamSourceAdapter)       \
    V(asyncIteratorSourceOperationStructure, JSAsyncIteratorSourceOperation) \
    V(readStreamIntoSinkOperationStructure, JSReadStreamIntoSinkOperation)   \
    V(standaloneTextSinkStructure, JSBunStandaloneTextSink)                  \
    V(oneShotDirectSinkStructure, JSOneShotDirectSink)                       \
    V(intoArrayOperationStructure, JSReadableStreamIntoArrayOperation)

class JSStreamsRuntime final {
    WTF_MAKE_NONCOPYABLE(JSStreamsRuntime);

public:
#define WEB_STREAMS_STRUCTURE_INDEX_ENTRY(memberName, ClassName) memberName,
    enum class InternalStructure : uint8_t {
        FOR_EACH_WEB_STREAMS_INTERNAL_STRUCTURE(WEB_STREAMS_STRUCTURE_INDEX_ENTRY)
            Count
    };
#undef WEB_STREAMS_STRUCTURE_INDEX_ENTRY

    // Index of every handler in m_handlers, in macro order (all three lists).
    // clang-format off
#define WEB_STREAMS_HANDLER_INDEX_ENTRY(name) name,
    enum class Handler : uint8_t {
        FOR_EACH_WEB_STREAMS_REACTION_HANDLER(WEB_STREAMS_HANDLER_INDEX_ENTRY)
        FOR_EACH_WEB_STREAMS_BOUND_HANDLER_TARGET(WEB_STREAMS_HANDLER_INDEX_ENTRY)
        FOR_EACH_WEB_STREAMS_METHOD_HANDLER(WEB_STREAMS_HANDLER_INDEX_ENTRY)
        Count
    };
#undef WEB_STREAMS_HANDLER_INDEX_ENTRY

#define WEB_STREAMS_JOB_INDEX_ENTRY(name) name = static_cast<uint8_t>(Handler::name),
    enum class Job : uint8_t {
        FOR_EACH_WEB_STREAMS_JOB(WEB_STREAMS_JOB_INDEX_ENTRY)
    };
#undef WEB_STREAMS_JOB_INDEX_ENTRY
    // clang-format on

    JSStreamsRuntime() = default;
    void initialize(Zig::GlobalObject*);

    // The one accessor everything uses: `defaultGlobalObject(global)->streamsRuntime()`
    // behind a free function so streams .cpp files do not include ZigGlobalObject.h.
    static JSStreamsRuntime* from(JSC::JSGlobalObject*);

    // Called from Zig::GlobalObject::visitChildren. MUST visit EVERY handler
    // LazyProperty (both macro lists), the two size-function LazyProperties, and every
    // LazyProperty in FOR_EACH_WEB_STREAMS_INTERNAL_STRUCTURE. Safe on a
    // default-constructed instance (LazyProperty::visit is a no-op for m_pointer == 0).
    template<typename Visitor>
    void visit(Visitor&);

    // The shared handler functions. Each LazyProperty materializes the JSFunction on FIRST
    // use; the global is the owner passed to `init.owner`.
#define WEB_STREAMS_DECLARE_HANDLER_ACCESSOR(name) \
    JSC::JSFunction* name() const { return m_handlers[static_cast<size_t>(Handler::name)].getInitializedOnMainThread(m_globalObject); }
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER(WEB_STREAMS_DECLARE_HANDLER_ACCESSOR)
    FOR_EACH_WEB_STREAMS_BOUND_HANDLER_TARGET(WEB_STREAMS_DECLARE_HANDLER_ACCESSOR)
    FOR_EACH_WEB_STREAMS_METHOD_HANDLER(WEB_STREAMS_DECLARE_HANDLER_ACCESSOR)
#undef WEB_STREAMS_DECLARE_HANDLER_ACCESSOR

    JSC::JSFunction* handlerOf(Job job) const { return m_handlers[static_cast<size_t>(job)].getInitializedOnMainThread(m_globalObject); }

    // Runs job(value, context) as a microtask, in `asyncContext` unless that is empty.
    void queueJob(JSC::JSGlobalObject*, Job, JSC::JSValue value, JSC::JSValue context, JSC::JSValue asyncContext = {});

    // The per-realm queuing-strategy size functions (spec: same function object per realm;
    // %ByteLengthQueuingStrategy%.prototype.size / %CountQueuingStrategy%.prototype.size).
    JSC::JSFunction* byteLengthQueuingStrategySizeFunction(const Zig::GlobalObject*);
    JSC::JSFunction* countQueuingStrategySizeFunction(const Zig::GlobalObject*);

    // The cached Structures of the internal cells.
#define WEB_STREAMS_DECLARE_STRUCTURE_ACCESSOR(memberName, ClassName) \
    JSC::Structure* memberName(const Zig::GlobalObject*);
    FOR_EACH_WEB_STREAMS_INTERNAL_STRUCTURE(WEB_STREAMS_DECLARE_STRUCTURE_ACCESSOR)
#undef WEB_STREAMS_DECLARE_STRUCTURE_ACCESSOR

    // The readMany `{value, size, done}` result shape, so results are built with
    // putDirectOffset instead of three transitioning putDirects.
    JSC::Structure* readManyResultStructure(const Zig::GlobalObject*);
    static constexpr JSC::PropertyOffset readManyResultValueOffset = 0;
    static constexpr JSC::PropertyOffset readManyResultSizeOffset = 1;
    static constexpr JSC::PropertyOffset readManyResultDoneOffset = 2;

    // `{ done, value }` of a readMany() result: the slots while `result` has readManyResultStructure, else `get(done)` then `get(value)` (both empty if either throws).
    std::pair<JSC::JSValue, JSC::JSValue> readManyResult(JSC::JSGlobalObject*, JSC::JSObject* result) const;

private:
    JSC::JSGlobalObject* m_globalObject { nullptr };

    JSC::LazyProperty<JSC::JSGlobalObject, JSC::JSFunction> m_handlers[static_cast<size_t>(Handler::Count)];
    JSC::WriteBarrier<JSC::JSMicrotaskDispatcher> m_jobDispatcher;

    JSC::LazyProperty<JSC::JSGlobalObject, JSC::JSFunction> m_byteLengthQueuingStrategySizeFunction;
    JSC::LazyProperty<JSC::JSGlobalObject, JSC::JSFunction> m_countQueuingStrategySizeFunction;

    JSC::LazyProperty<JSC::JSGlobalObject, JSC::Structure> m_internalStructures[static_cast<size_t>(InternalStructure::Count)];
    JSC::LazyProperty<JSC::JSGlobalObject, JSC::Structure> m_readManyResultStructure;
};

inline std::pair<JSC::JSValue, JSC::JSValue> JSStreamsRuntime::readManyResult(JSC::JSGlobalObject* globalObject, JSC::JSObject* result) const
{
    if (result->structureID() == m_readManyResultStructure.getInitializedOnMainThread(m_globalObject)->id()) [[likely]]
        return { result->getDirect(readManyResultDoneOffset), result->getDirect(readManyResultValueOffset) };

    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSC::JSValue done = result->get(globalObject, JSC::Identifiers::doneAtom());
    RETURN_IF_EXCEPTION(scope, {});
    JSC::JSValue value = result->get(globalObject, JSC::Identifiers::valueAtom());
    RETURN_IF_EXCEPTION(scope, {});
    return { done, value };
}

} // namespace WebCore
