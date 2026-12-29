#include "config.h"
#include "JSStreamPipeToOperation.h"

#include "DOMClientIsoSubspaces.h"
#include "DOMIsoSubspaces.h"
#include "GeneratedEventTarget.h"
#include "JSDOMBinding.h"
#include "JSDOMGlobalObject.h"
#include "JSReadRequest.h"
#include "JSReadableStream.h"
#include "JSReadableStreamDefaultReader.h"
#include "ErrorCode.h"
#include "JSStreamsRuntime.h"
#include "JSWritableStream.h"
#include "JSWritableStreamDefaultWriter.h"
#include "WebStreamsHeapAnalyzer.h"
#include "WebStreamsInternals.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/Error.h>
#include <JavaScriptCore/JSBoundFunction.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSCast.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/MicrotaskQueue.h>
#include <JavaScriptCore/SlotVisitorMacros.h>
#include <JavaScriptCore/SourceCode.h>
#include <JavaScriptCore/SubspaceInlines.h>

namespace WebCore {

using namespace JSC;
using namespace Bun::WebStreams;

static void pipeToLoopStep(JSGlobalObject*, JSStreamPipeToOperation*);
static void performPipeShutdownAction(JSGlobalObject*, JSStreamPipeToOperation*);

const ClassInfo JSStreamPipeToOperation::s_info = { "StreamPipeToOperation"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSStreamPipeToOperation) };

JSStreamPipeToOperation::JSStreamPipeToOperation(VM& vm, Structure* structure)
    : Base(vm, structure)
{
}

void JSStreamPipeToOperation::finishCreation(VM& vm)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
}

JSStreamPipeToOperation* JSStreamPipeToOperation::create(VM& vm, Structure* structure)
{
    auto* cell = new (NotNull, allocateCell<JSStreamPipeToOperation>(vm)) JSStreamPipeToOperation(vm, structure);
    cell->finishCreation(vm);
    return cell;
}

Structure* JSStreamPipeToOperation::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(ObjectType, StructureFlags), info());
}

GCClient::IsoSubspace* JSStreamPipeToOperation::subspaceForImpl(VM& vm)
{
    return WebCore::subspaceForImpl<JSStreamPipeToOperation, UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForStreamPipeToOperation, m_subspaceForStreamPipeToOperation));
}

DEFINE_VISIT_CHILDREN(JSStreamPipeToOperation);

template<typename Visitor>
void JSStreamPipeToOperation::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSStreamPipeToOperation>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    visitInternalFieldsHidden(thisObject, visitor);
}

void JSStreamPipeToOperation::analyzeHeap(JSCell* cell, HeapAnalyzer& analyzer)
{
    auto* thisObject = uncheckedDowncast<JSStreamPipeToOperation>(cell);
    auto& vm = cell->vm();
    Base::analyzeHeap(cell, analyzer);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::Source), "source"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::Destination), "destination"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::Reader), "reader"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::Writer), "writer"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::Signal), "signal"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::Promise), "promise"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::CurrentWrite), "currentWrite"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::ShutdownActionPromise), "shutdownActionPromise"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->internalField(Field::ShutdownError), "shutdownError"_s);
}

static JSValue pipeShutdownError(JSStreamPipeToOperation* op)
{
    if (!op->m_hasShutdownError)
        return jsUndefined();
    JSValue error = op->shutdownError();
    return error ? error : jsUndefined();
}

static void registerPipeReaction(JSGlobalObject* globalObject, JSPromise* promise, JSFunction* onFulfilled, JSFunction* onRejected, JSObject* context)
{
    auto& vm = getVM(globalObject);
    // With no result capability, JSC requires BOTH handlers to be callable: a non-callable
    // handler routes the settlement through PromiseResolveWithoutHandlerJob, which does an
    // unconditional [[Get]] on the (here undefined) capability. Substitute the shared no-op.
    auto* runtime = JSStreamsRuntime::from(globalObject);
    promise->performPromiseThenWithContext(vm, globalObject, onFulfilled ? onFulfilled : runtime->onReturnUndefined(), onRejected ? onRejected : runtime->onReturnUndefined(), jsUndefined(), context);
}

// [reaction-convention] deferral: runs job(value, context) as its own microtask,
// carrying the current async context, without allocating a promise.
static void queuePipeReactionJob(JSGlobalObject* globalObject, JSStreamsRuntime::Job job, JSValue value, JSValue context)
{
    JSValue asyncContext = globalObject->m_asyncContextData.get()->getInternalField(0);
    if (asyncContext.isEmpty())
        asyncContext = jsUndefined();
    JSStreamsRuntime::from(globalObject)->queueJob(globalObject, job, value, context, asyncContext);
}

// The shutdown paths wait for currentWrite. A failure reaches the pipe through the writer's closed promise.
static void pipeWriteChunk(JSGlobalObject* globalObject, JSStreamPipeToOperation* op, JSValue chunk)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    // A chunk that was read is still written if a shutdown has merely begun.
    if (op->m_finalized)
        return;
    auto* writePromise = writableStreamDefaultWriterWrite(globalObject, op->writer(), chunk);
    RETURN_IF_EXCEPTION(scope, );
    op->setCurrentWrite(vm, writePromise);
    // The rejection tracker already knows of a rejected promise, and only a reaction takes that back.
    if (writePromise->status() == JSPromise::Status::Rejected) [[unlikely]]
        RELEASE_AND_RETURN(scope, registerPipeReaction(globalObject, writePromise, nullptr, nullptr, op));
    markPromiseAsHandled(vm, writePromise);
}

// One tick of the read/write loop: backpressure first, then at most one read.
static void pipeToLoopStep(JSGlobalObject* globalObject, JSStreamPipeToOperation* op)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (op->m_shuttingDown || op->m_finalized || op->m_readInFlight)
        return;
    auto* writer = op->writer();
    auto desiredSize = writableStreamDefaultWriterGetDesiredSize(writer);
    // null: the destination is erroring/errored; the backward error observer shuts the pipe down.
    if (!desiredSize)
        return;
    auto* runtime = JSStreamsRuntime::from(globalObject);
    if (*desiredSize <= 0) {
        registerPipeReaction(globalObject, writer->readyPromise(globalObject), runtime->onPipeWriterReadyFulfilled(), nullptr, op);
        RETURN_IF_EXCEPTION(scope, );
        return;
    }
    auto* readRequest = JSReadRequest::create(vm, runtime->readRequestStructure(defaultGlobalObject(globalObject)), ReadRequestKind::PipeTo, op);
    op->m_readInFlight = true;
    readableStreamDefaultReaderRead(globalObject, op->reader(), readRequest);
    RETURN_IF_EXCEPTION(scope, );
}

// Writes `firstChunk`, if not empty, then what the source has queued while the destination has room: no
// read request and no microtask per chunk. The dequeue and the write both run user JS.
static void pipeWriteChunks(JSGlobalObject* globalObject, JSStreamPipeToOperation* op, JSValue firstChunk)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    if (firstChunk) {
        pipeWriteChunk(globalObject, op, firstChunk);
        RETURN_IF_EXCEPTION(scope, );
    }
    while (!op->m_finalized && !op->m_shuttingDown) {
        auto desiredSize = writableStreamDefaultWriterGetDesiredSize(op->writer());
        if (!desiredSize || *desiredSize <= 0)
            break;
        JSValue chunk = readableStreamDefaultReaderTryReadFromQueue(globalObject, op->reader());
        RETURN_IF_EXCEPTION(scope, );
        if (!chunk)
            break;
        pipeWriteChunk(globalObject, op, chunk);
        RETURN_IF_EXCEPTION(scope, );
    }
}

// Only for the pipe's own microtasks, since the sink must not run inside pipeTo() or enqueue().
static void pipeWriteChunksAndContinue(JSGlobalObject* globalObject, JSStreamPipeToOperation* op, JSValue firstChunk)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    auto abortBoth = [&](JSValue error) { op->shutdownWithAction(globalObject, JSStreamPipeToOperation::ShutdownAction::AbortBoth, error, true); };
    // The user JS can drain microtasks, and so run a shutdown.
    op->m_holdsChunk = true;
    atStreamsBoundary(globalObject, [&] { pipeWriteChunks(globalObject, op, firstChunk); }, abortBoth);
    op->m_holdsChunk = false;
    RETURN_IF_EXCEPTION(scope, );
    if (op->m_shutdownAwaitsChunk)
        RELEASE_AND_RETURN(scope, op->onWritesFinishedForShutdown(globalObject));
    RELEASE_AND_RETURN(scope, atStreamsBoundary(globalObject, [&] { pipeToLoopStep(globalObject, op); }, abortBoth));
}

// The pipe's signal abort algorithm: START both actions back-to-back, then wait for ALL of
// them. The wait-for-all latch is `op->m_pendingShutdownActions`; the last settlement
// proceeds, and the FIRST rejection finalizes with its reason (finalize is idempotent).
static void startPipeAbortBothActions(JSC::VM& vm, JSGlobalObject* globalObject, JSStreamPipeToOperation* op, JSValue error)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSPromise* actions[2] = { nullptr, nullptr };
    unsigned actionCount = 0;
    if (!op->m_preventAbort) {
        auto* destination = op->destination();
        if (destination->m_state == WritableStreamState::Writable)
            actions[actionCount] = writableStreamAbort(globalObject, destination, error);
        else
            actions[actionCount] = promiseFulfilledWith(globalObject, JSC::jsUndefined());
        RETURN_IF_EXCEPTION(scope, );
        actionCount++;
    }
    if (!op->m_preventCancel) {
        // The per-action state guard is evaluated when the action is invoked (after the abort).
        auto* source = op->source();
        if (source->m_state == ReadableStreamState::Readable)
            actions[actionCount] = readableStreamCancel(globalObject, source, error);
        else
            actions[actionCount] = promiseFulfilledWith(globalObject, JSC::jsUndefined());
        RETURN_IF_EXCEPTION(scope, );
        actionCount++;
    }
    if (!actionCount)
        RELEASE_AND_RETURN(scope, op->finalize(globalObject));
    op->setShutdownActionPromise(vm, actions[0]);
    op->m_pendingShutdownActions = static_cast<uint8_t>(actionCount);
    auto* runtime = JSStreamsRuntime::from(globalObject);
    for (unsigned i = 0; i < actionCount; i++)
        registerPipeReaction(globalObject, actions[i], runtime->onPipeShutdownActionFulfilled(), runtime->onPipeShutdownActionRejected(), op);
}

// spec "shutdown with an action" step 4: perform the pending action exactly once.
static void performPipeShutdownAction(JSGlobalObject* globalObject, JSStreamPipeToOperation* op)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (op->m_finalized || op->shutdownActionPromise())
        return;
    JSValue error = pipeShutdownError(op);
    JSPromise* actionPromise = nullptr;
    switch (op->m_pendingShutdownAction) {
    case JSStreamPipeToOperation::ShutdownAction::None:
        RELEASE_AND_RETURN(scope, op->finalize(globalObject));
    case JSStreamPipeToOperation::ShutdownAction::AbortDestination:
        actionPromise = writableStreamAbort(globalObject, op->destination(), error);
        break;
    case JSStreamPipeToOperation::ShutdownAction::CancelSource:
        actionPromise = readableStreamCancel(globalObject, op->source(), error);
        break;
    case JSStreamPipeToOperation::ShutdownAction::CloseDestinationWithErrorPropagation:
        actionPromise = writableStreamDefaultWriterCloseWithErrorPropagation(globalObject, op->writer());
        break;
    case JSStreamPipeToOperation::ShutdownAction::AbortBoth:
        RELEASE_AND_RETURN(scope, startPipeAbortBothActions(vm, globalObject, op, error));
    }
    RETURN_IF_EXCEPTION(scope, );
    op->setShutdownActionPromise(vm, actionPromise);
    auto* runtime = JSStreamsRuntime::from(globalObject);
    registerPipeReaction(globalObject, actionPromise, runtime->onPipeShutdownActionFulfilled(), runtime->onPipeShutdownActionRejected(), op);
}

void JSStreamPipeToOperation::checkErrorsMustBePropagatedForward(JSGlobalObject* globalObject)
{
    const auto* source = this->source();
    if (source->m_state != ReadableStreamState::Errored)
        return;
    JSValue storedError = source->m_storedError.get();
    if (!storedError)
        storedError = jsUndefined();
    if (!m_preventAbort)
        shutdownWithAction(globalObject, ShutdownAction::AbortDestination, storedError, true);
    else
        shutdown(globalObject, storedError, true);
}

void JSStreamPipeToOperation::checkErrorsMustBePropagatedBackward(JSGlobalObject* globalObject)
{
    const auto* destination = this->destination();
    if (destination->m_state != WritableStreamState::Errored)
        return;
    JSValue storedError = destination->m_storedError.get();
    if (!storedError)
        storedError = jsUndefined();
    if (!m_preventCancel)
        shutdownWithAction(globalObject, ShutdownAction::CancelSource, storedError, true);
    else
        shutdown(globalObject, storedError, true);
}

void JSStreamPipeToOperation::checkClosingMustBePropagatedForward(JSGlobalObject* globalObject)
{
    if (source()->m_state != ReadableStreamState::Closed)
        return;
    if (!m_preventClose)
        shutdownWithAction(globalObject, ShutdownAction::CloseDestinationWithErrorPropagation, jsUndefined(), false);
    else
        shutdown(globalObject, jsUndefined(), false);
}

void JSStreamPipeToOperation::checkClosingMustBePropagatedBackward(JSGlobalObject* globalObject)
{
    auto* destination = this->destination();
    if (!writableStreamCloseQueuedOrInFlight(destination) && destination->m_state != WritableStreamState::Closed)
        return;
    JSValue destClosed = Bun::createError(globalObject, Bun::ErrorCode::ERR_INVALID_STATE_TypeError, "The destination WritableStream closed before all of the data could be piped to it"_s);
    if (!m_preventCancel)
        shutdownWithAction(globalObject, ShutdownAction::CancelSource, destClosed, true);
    else
        shutdown(globalObject, destClosed, true);
}

void JSStreamPipeToOperation::shutdownWithAction(JSGlobalObject* globalObject, ShutdownAction action, JSValue error, bool hasError)
{
    if (m_shuttingDown)
        return;
    auto& vm = getVM(globalObject);
    m_shuttingDown = true;
    m_pendingShutdownAction = action;
    if (hasError) {
        m_hasShutdownError = true;
        setShutdownError(vm, error);
    }
    auto* destination = this->destination();
    if (destination->m_state == WritableStreamState::Writable && !writableStreamCloseQueuedOrInFlight(destination)) {
        if (auto* currentWrite = this->currentWrite(); currentWrite && currentWrite->status() == JSPromise::Status::Pending) {
            onWritesFinishedForShutdown(globalObject);
            return;
        }
        // Step 3.2's write-drain wait is ALWAYS a reaction ("In parallel"): with no pending
        // write, defer so no shutdown effect is observable inside the pipeTo() call.
        queuePipeReactionJob(globalObject, JSStreamsRuntime::Job::onPipeWritesFinishedForShutdown, jsUndefined(), this);
        return;
    }
    performPipeShutdownAction(globalObject, this);
}

void JSStreamPipeToOperation::shutdown(JSGlobalObject* globalObject, JSValue error, bool hasError)
{
    shutdownWithAction(globalObject, ShutdownAction::None, error, hasError);
}

void JSStreamPipeToOperation::finalize(JSGlobalObject* globalObject)
{
    if (m_finalized)
        return;
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    m_finalized = true;
    auto* writer = this->writer();
    auto* reader = this->reader();
    // Unconditional obligations first (back-edges, abort-algorithm removal, the promise and
    // error to settle with) so a throwing release cannot skip them.
    writer->m_pipeOperation.clear();
    reader->m_pipeOperation.clear();
    if (m_abortAlgorithmId) {
        downcast<Bun::Bindgen::Generated::JSAbortSignal>(this->signal())->removeAbortAlgorithm(globalObject, m_abortAlgorithmId);
        m_abortAlgorithmId = 0;
    }
    auto* promise = this->promise();
    bool hasShutdownError = m_hasShutdownError;
    JSValue shutdownError = pipeShutdownError(this);
    writableStreamDefaultWriterRelease(globalObject, writer);
    RETURN_IF_EXCEPTION(scope, );
    readableStreamDefaultReaderRelease(globalObject, reader);
    RETURN_IF_EXCEPTION(scope, );
    if (hasShutdownError)
        RELEASE_AND_RETURN(scope, rejectPromise(globalObject, promise, shutdownError));
    RELEASE_AND_RETURN(scope, resolvePromise(globalObject, promise, jsUndefined()));
}

void JSStreamPipeToOperation::onSourceClosedFulfilled(JSGlobalObject* globalObject)
{
    if (m_finalized)
        return;
    checkClosingMustBePropagatedForward(globalObject);
}

void JSStreamPipeToOperation::onSourceClosedRejected(JSGlobalObject* globalObject, JSValue)
{
    if (m_finalized)
        return;
    checkErrorsMustBePropagatedForward(globalObject);
}

void JSStreamPipeToOperation::onDestClosedFulfilled(JSGlobalObject* globalObject)
{
    if (m_finalized)
        return;
    checkClosingMustBePropagatedBackward(globalObject);
}

void JSStreamPipeToOperation::onDestClosedRejected(JSGlobalObject* globalObject, JSValue)
{
    if (m_finalized)
        return;
    checkErrorsMustBePropagatedBackward(globalObject);
}

void JSStreamPipeToOperation::onWriterReadyFulfilled(JSGlobalObject* globalObject)
{
    pipeWriteChunksAndContinue(globalObject, this, JSValue());
}

void JSStreamPipeToOperation::onChunkDeferredWrite(JSGlobalObject* globalObject, JSValue chunk)
{
    pipeWriteChunksAndContinue(globalObject, this, chunk);
}

// "Wait until every chunk that has been read has been written": re-checks the CURRENT
// write each time (a chunk read before shutdown may start one more write meanwhile).
void JSStreamPipeToOperation::onWritesFinishedForShutdown(JSGlobalObject* globalObject)
{
    if (m_finalized)
        return;
    m_shutdownAwaitsChunk = m_holdsChunk;
    if (m_shutdownAwaitsChunk)
        return;
    if (auto* currentWrite = this->currentWrite(); currentWrite && currentWrite->status() == JSPromise::Status::Pending) {
        auto* handler = JSStreamsRuntime::from(globalObject)->onPipeWritesFinishedForShutdown();
        registerPipeReaction(globalObject, currentWrite, handler, handler, this);
        return;
    }
    performPipeShutdownAction(globalObject, this);
}

void JSStreamPipeToOperation::onShutdownActionFulfilled(JSGlobalObject* globalObject)
{
    if (m_finalized)
        return;
    finalize(globalObject);
}

void JSStreamPipeToOperation::onShutdownActionRejected(JSGlobalObject* globalObject, JSValue error)
{
    if (m_finalized)
        return;
    auto& vm = getVM(globalObject);
    m_hasShutdownError = true;
    setShutdownError(vm, error);
    finalize(globalObject);
}

void JSStreamPipeToOperation::onSignalAbort(JSGlobalObject* globalObject, JSValue reason)
{
    if (m_finalized)
        return;
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    // The AbortError of the node: modules becomes a DOMException, as in Node.js.
    if (auto* error = dynamicDowncast<ErrorInstance>(reason)) {
        auto dataProperty = [&](PropertyName name) -> String {
            PropertySlot slot(error, PropertySlot::InternalMethodType::VMInquiry, &vm);
            bool found = error->getPropertySlot(globalObject, name, slot);
            slot.disallowVMEntry.reset();
            RETURN_IF_EXCEPTION(scope, {});
            if (!found || !slot.isValue())
                return {};
            JSValue value = slot.getPureResult();
            RELEASE_AND_RETURN(scope, value.isString() ? value.toWTFString(globalObject) : String());
        };
        String code = dataProperty(builtinNames(vm).codePublicName());
        RETURN_IF_EXCEPTION(scope, );
        if (code == "ABORT_ERR"_s) {
            String message = dataProperty(JSC::Identifiers::messageAtom());
            RETURN_IF_EXCEPTION(scope, );
            reason = createDOMExceptionObject(globalObject, ExceptionCode::AbortError, message);
            RETURN_IF_EXCEPTION(scope, );
        }
    }
    RELEASE_AND_RETURN(scope, shutdownWithAction(globalObject, ShutdownAction::AbortBoth, reason, true));
}

#define WEB_STREAMS_DEFINE_PIPE_REACTION_TRAMPOLINE(name, method)                                                \
    JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_##name, (JSGlobalObject * globalObject, CallFrame * callFrame)) \
    {                                                                                                            \
        auto& vm = getVM(globalObject);                                                                          \
        auto scope = DECLARE_THROW_SCOPE(vm);                                                                    \
        JSValue contextValue = callFrame->argument(1);                                                           \
        auto* op = dynamicDowncast<JSStreamPipeToOperation>(contextValue);                                       \
        if (!op) [[unlikely]]                                                                                    \
            return JSValue::encode(jsUndefined());                                                               \
        op->method(globalObject);                                                                                \
        RETURN_IF_EXCEPTION(scope, {});                                                                          \
        return JSValue::encode(jsUndefined());                                                                   \
    }
#define WEB_STREAMS_DEFINE_PIPE_REACTION_TRAMPOLINE_WITH_VALUE(name, method)                                     \
    JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_##name, (JSGlobalObject * globalObject, CallFrame * callFrame)) \
    {                                                                                                            \
        auto& vm = getVM(globalObject);                                                                          \
        auto scope = DECLARE_THROW_SCOPE(vm);                                                                    \
        JSValue contextValue = callFrame->argument(1);                                                           \
        auto* op = dynamicDowncast<JSStreamPipeToOperation>(contextValue);                                       \
        if (!op) [[unlikely]]                                                                                    \
            return JSValue::encode(jsUndefined());                                                               \
        op->method(globalObject, callFrame->argument(0));                                                        \
        RETURN_IF_EXCEPTION(scope, {});                                                                          \
        return JSValue::encode(jsUndefined());                                                                   \
    }

WEB_STREAMS_DEFINE_PIPE_REACTION_TRAMPOLINE(onPipeSourceClosedFulfilled, onSourceClosedFulfilled)
WEB_STREAMS_DEFINE_PIPE_REACTION_TRAMPOLINE_WITH_VALUE(onPipeSourceClosedRejected, onSourceClosedRejected)
WEB_STREAMS_DEFINE_PIPE_REACTION_TRAMPOLINE(onPipeDestClosedFulfilled, onDestClosedFulfilled)
WEB_STREAMS_DEFINE_PIPE_REACTION_TRAMPOLINE_WITH_VALUE(onPipeDestClosedRejected, onDestClosedRejected)
WEB_STREAMS_DEFINE_PIPE_REACTION_TRAMPOLINE(onPipeWriterReadyFulfilled, onWriterReadyFulfilled)

#undef WEB_STREAMS_DEFINE_PIPE_REACTION_TRAMPOLINE
#undef WEB_STREAMS_DEFINE_PIPE_REACTION_TRAMPOLINE_WITH_VALUE

void webStreamsJob_onPipeChunkDeferredWrite(JSGlobalObject* globalObject, JSValue chunk, JSValue context)
{
    if (auto* op = dynamicDowncast<JSStreamPipeToOperation>(context)) [[likely]]
        op->onChunkDeferredWrite(globalObject, chunk);
}

void webStreamsJob_onPipeWritesFinishedForShutdown(JSGlobalObject* globalObject, JSValue, JSValue context)
{
    if (auto* op = dynamicDowncast<JSStreamPipeToOperation>(context)) [[likely]]
        op->onWritesFinishedForShutdown(globalObject);
}

// [reaction-convention] shutdown-action settlement. The context is the op cell; the
// AbortBoth wait-for-all is the op's m_pendingShutdownActions counter.
JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_onPipeShutdownActionFulfilled, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* op = dynamicDowncast<JSStreamPipeToOperation>(callFrame->argument(1));
    if (!op) [[unlikely]]
        return JSValue::encode(jsUndefined());
    if (op->m_pendingShutdownActions > 1) {
        op->m_pendingShutdownActions--;
        return JSValue::encode(jsUndefined());
    }
    op->m_pendingShutdownActions = 0;
    op->onShutdownActionFulfilled(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

// The wait-for-all rejects immediately with the FIRST rejection's reason; finalize is
// idempotent, so the other action's later settlement is a no-op.
JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_onPipeShutdownActionRejected, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* op = dynamicDowncast<JSStreamPipeToOperation>(callFrame->argument(1));
    if (!op) [[unlikely]]
        return JSValue::encode(jsUndefined());
    op->m_pendingShutdownActions = 0;
    op->onShutdownActionRejected(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

// [bound-convention]: (pipeOpCell, reason).
JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_boundPipeAbortAlgorithm, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue contextValue = callFrame->argument(0);
    auto* op = dynamicDowncast<JSStreamPipeToOperation>(contextValue);
    if (!op) [[unlikely]]
        return JSValue::encode(jsUndefined());
    op->onSignalAbort(globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

} // namespace WebCore

namespace Bun {
namespace WebStreams {

using namespace JSC;

void startPipeToOperation(JSGlobalObject* globalObject, JSStreamPipeToOperation* op)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* runtime = JSStreamsRuntime::from(globalObject);

    if (JSObject* signalObject = op->signal()) {
        auto* signal = downcast<Bindgen::Generated::JSAbortSignal>(signalObject);
        if (signal->isAborted()) {
            JSValue reason = signal->abortReason(globalObject);
            RETURN_IF_EXCEPTION(scope, );
            RELEASE_AND_RETURN(scope, op->onSignalAbort(globalObject, reason));
        }
        MarkedArgumentBuffer boundArguments;
        boundArguments.append(op);
        ASSERT(!boundArguments.hasOverflowed());
        auto sourceCode = makeSource("pipeToAbortAlgorithm"_s, SourceOrigin(), SourceTaintedOrigin::Untainted);
        auto* boundAlgorithm = JSBoundFunction::create(vm, globalObject, runtime->boundPipeAbortAlgorithm(), jsUndefined(), ArgList(boundArguments), 1, nullptr, sourceCode);
        RETURN_IF_EXCEPTION(scope, );
        JSValue algorithmId = signal->addAbortAlgorithm(globalObject, boundAlgorithm);
        RETURN_IF_EXCEPTION(scope, );
        op->m_abortAlgorithmId = algorithmId.asNumber();
    }

    const auto* reader = op->reader();
    const auto* writer = op->writer();
    WebCore::registerPipeReaction(globalObject, reader->m_closedPromise.get(), runtime->onPipeSourceClosedFulfilled(), runtime->onPipeSourceClosedRejected(), op);
    WebCore::registerPipeReaction(globalObject, writer->m_closedPromise.get(), runtime->onPipeDestClosedFulfilled(), runtime->onPipeDestClosedRejected(), op);

    op->checkErrorsMustBePropagatedForward(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    op->checkErrorsMustBePropagatedBackward(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    op->checkClosingMustBePropagatedForward(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    op->checkClosingMustBePropagatedBackward(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    RELEASE_AND_RETURN(scope, WebCore::pipeToLoopStep(globalObject, op));
}

// The PipeTo read request's steps (JSReadRequest.cpp dispatches its PipeTo arm here).
// No {value,done} object and no read promise: the chunk goes straight into the writer.
void pipeToReadRequestChunkSteps(JSGlobalObject* globalObject, JSStreamPipeToOperation* op, JSValue chunk)
{
    op->m_readInFlight = false;
    if (op->m_finalized)
        return;
    // The sink write is deferred by one microtask so an enqueue() inside the source never
    // synchronously reenters the destination's write algorithm.
    op->m_holdsChunk = true;
    queuePipeReactionJob(globalObject, JSStreamsRuntime::Job::onPipeChunkDeferredWrite, chunk, op);
}

void pipeToReadRequestCloseSteps(JSGlobalObject* globalObject, JSStreamPipeToOperation* op)
{
    op->m_readInFlight = false;
    if (op->m_finalized)
        return;
    op->checkClosingMustBePropagatedForward(globalObject);
}

void pipeToReadRequestErrorSteps(JSGlobalObject* globalObject, JSStreamPipeToOperation* op, JSValue)
{
    op->m_readInFlight = false;
    if (op->m_finalized)
        return;
    op->checkErrorsMustBePropagatedForward(globalObject);
}

} // namespace WebStreams
} // namespace Bun
