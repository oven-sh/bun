#include "JSNodeHTTPServerSocket.h"
#include "JSNodeHTTPServerSocketPrototype.h"
#include "AsyncContextFrame.h"
#include "ZigGlobalObject.h"
#include "DOMIsoSubspaces.h"
#include "GeneratedDomContext.h"
#include "helpers.h"
#include "JSBuffer.h"
#include <JavaScriptCore/TopExceptionScope.h>
#include <JavaScriptCore/JSCJSValueInlines.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/VMTrapsInlines.h>
#include <wtf/Scope.h>
#include <wtf/text/WTFString.h>
#include <bun-uws/src/App.h>

extern "C" void Bun__NodeHTTPResponse_setClosed(void* zigResponse);
extern "C" void Bun__NodeHTTPResponse_onReadParsed(void* zigResponse);
extern "C" void Bun__NodeHTTPResponse_spillPendingWrite(void* zigResponse);
extern "C" uint64_t Bun__NodeHTTPResponse_bufferedAmount(void* zigResponse);
extern "C" void Bun__NodeHTTPResponse_updateParked(void* zigResponse);
extern "C" void Bun__NodeHTTPResponse_onClose(void* zigResponse, JSC::EncodedJSValue jsValue);
extern "C" void Bun__EventLoop__enter(Zig::GlobalObject*);
extern "C" void Bun__EventLoop__exit(Zig::GlobalObject*);
extern "C" void* Bun__NodeHTTPSocket__create(const void* handlers, us_socket_t* socket, bool ssl, bool rejectUnauthorized);
extern "C" void Bun__NodeHTTPSocket__onOpen(const SocketHandleRef&);
extern "C" void Bun__NodeHTTPSocket__onHandshake(void* handle, int success, us_bun_verify_error_t verifyError);
extern "C" void Bun__NodeHTTPSocket__onData(const SocketHandleRef&, FfiSlice<char> data, bool holdsCheckpoint);
extern "C" void Bun__NodeHTTPSocket__onEnd(const SocketHandleRef&);
extern "C" void Bun__NodeHTTPSocket__onWritable(const SocketHandleRef&);
extern "C" void Bun__NodeHTTPSocket__forgetConnection(const SocketHandleRef&);
extern "C" void Bun__NodeHTTPSocket__forgetWebSocket(const SocketHandleRef&, bool sentEverything);
extern "C" void Bun__NodeHTTPSocket__onClose(SocketHandleRef, int readError, bool runScript);
extern "C" void Bun__NodeHTTPSocket__leaveHttp(SocketHandleRef, us_socket_t* socket, FfiSlice<char> unsent, bool readsPaused, uint64_t bytesRead, uint64_t responseBytesWritten);
extern "C" Zig::GlobalObject* Bun__NodeHTTPSocket__globalObject(const SocketHandleRef&);

namespace Bun {

using namespace JSC;
using namespace WebCore;

// Calls onclose in the context of the Bun.ModuleGraph whose script set it, if one did, and reports what it throws.
static void callStoredCallback(Zig::GlobalObject* globalObject, JSObject* callback, JSValue thisValue, const ArgList& args)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(globalObject->vm());
    AsyncContextFrame::call(globalObject, callback, thisValue, args);
    if (auto* exception = scope.exception()) {
        (void)scope.tryClearException();
        globalObject->reportUncaughtExceptionAtEventLoop(globalObject, exception);
    }
}

const JSC::ClassInfo JSNodeHTTPServerSocket::s_info = { "NodeHTTPServerSocket"_s, &Base::s_info, nullptr, nullptr,
    CREATE_METHOD_TABLE(JSNodeHTTPServerSocket) };

JSNodeHTTPServerSocket* JSNodeHTTPServerSocket::create(JSC::VM& vm, JSC::Structure* structure, us_socket_t* socket, bool is_ssl, JSNodeHTTPResponse* response)
{
    if (socket && us_socket_is_closed(socket)) {
        // dont attach closed socket because the callback will never be called
        socket = nullptr;
    }
    auto* object = new (JSC::allocateCell<JSNodeHTTPServerSocket>(vm)) JSNodeHTTPServerSocket(vm, structure, socket, is_ssl, response);
    object->finishCreation(vm);
    return object;
}

JSNodeHTTPServerSocket* JSNodeHTTPServerSocket::create(JSC::VM& vm, Zig::GlobalObject* globalObject, us_socket_t* socket, bool is_ssl, JSNodeHTTPResponse* response)
{
    auto* structure = globalObject->m_JSNodeHTTPServerSocketStructure.getInitializedOnMainThread(globalObject);
    return create(vm, structure, socket, is_ssl, response);
}

template<bool SSL>
static void flushPartialResponseBeforeClose(us_socket_t* socket)
{
    auto* httpResponseData = reinterpret_cast<uWS::HttpResponseData<SSL>*>(us_socket_ext(socket));
    // Only flush when an in-flight response wrote part of its body but never
    // ended: Node has already handed those res.write() bytes to the kernel by
    // the time destroy() runs, so they reach the client there. Ended
    // responses keep the old behavior of being discarded with the close.
    if ((httpResponseData->state & uWS::HttpResponseData<SSL>::HTTP_WRITE_CALLED)
        && !(httpResponseData->state & uWS::HttpResponseData<SSL>::HTTP_END_CALLED)) {
        reinterpret_cast<uWS::AsyncSocket<SSL>*>(socket)->uncork();
    }
}

void JSNodeHTTPServerSocket::close()
{
    if (socket) {
        if (!us_socket_is_closed(socket) && !us_socket_is_shut_down(socket)) {
            if (is_ssl) {
                flushPartialResponseBeforeClose<true>(socket);
            } else {
                flushPartialResponseBeforeClose<false>(socket);
            }
        }
        // uws is parsing this socket: it delivers the rest of the read, then closes (HTTP_NODE_CLOSE_AFTER_MESSAGE).
        if (!us_socket_is_closed(socket)) {
            bool deferred = is_ssl
                ? reinterpret_cast<uWS::HttpResponse<true>*>(socket)->closeAfterMessageIfParsing()
                : reinterpret_cast<uWS::HttpResponse<false>*>(socket)->closeAfterMessageIfParsing();
            if (deferred) {
                return;
            }
        }
        // The close can be deferred.
        refuseRequests();
        // Forceful: code 0 defers the fd close until a close_notify reply that a half-open peer never sends.
        us_socket_close(socket, LIBUS_SOCKET_CLOSE_CODE_FAST_SHUTDOWN, nullptr);
    }
}

template<bool SSL>
static void setSocketReadsPaused(us_socket_t* socket, bool paused)
{
    auto* response = reinterpret_cast<uWS::HttpResponse<SSL>*>(socket);
    if (paused) {
        response->pauseReads(uWS::HttpResponseData<SSL>::READ_PAUSE_SOCKET);
    } else {
        response->resumeReads(uWS::HttpResponseData<SSL>::READ_PAUSE_SOCKET);
    }
}

template<bool SSL>
static void setStateBit(us_socket_t* socket, uint32_t bit, bool value)
{
    auto& state = reinterpret_cast<uWS::HttpResponseData<SSL>*>(us_socket_ext(socket))->state;
    state = value ? state | bit : state & ~bit;
}

void JSNodeHTTPServerSocket::setRawReads(bool enabled)
{
    if (!socket || us_socket_is_closed(socket)) {
        return;
    }
    if (is_ssl) {
        setStateBit<true>(socket, uWS::HttpResponseData<true>::HTTP_NODE_RAW_READS, enabled);
    } else {
        setStateBit<false>(socket, uWS::HttpResponseData<false>::HTTP_NODE_RAW_READS, enabled);
    }
}

template<bool SSL>
static void endParserReads(us_socket_t* socket, bool restOfReadTaken)
{
    using Data = uWS::HttpResponseData<SSL>;
    // An Upgrade too: the rest of the read that is being parsed went to the listener as `head`.
    reinterpret_cast<Data*>(us_socket_ext(socket))->isConnectRequest |= restOfReadTaken;
    reinterpret_cast<Data*>(us_socket_ext(socket))->state |= Data::HTTP_NODE_PARSER_DETACHED;
    reinterpret_cast<uWS::HttpResponse<SSL>*>(socket)->resumeReads(Data::READ_PAUSE_BODY | Data::READ_PAUSE_PARKED | Data::READ_PAUSE_FLOOD);
}

void JSNodeHTTPServerSocket::leaveHttpAfterBody()
{
    if (isClosed()) {
        return;
    }
    // The body is the request's, not the socket's.
    setRawReads(false);
    if (is_ssl) {
        setStateBit<true>(socket, uWS::HttpResponseData<true>::HTTP_NODE_LEAVE_AFTER_BODY, true);
    } else {
        setStateBit<false>(socket, uWS::HttpResponseData<false>::HTTP_NODE_LEAVE_AFTER_BODY, true);
    }
}

void JSNodeHTTPServerSocket::detachParser(bool restOfReadTaken)
{
    if (isClosed()) {
        return;
    }
    stopHTTPParsing();
    setRawReads(true);
    is_ssl ? endParserReads<true>(socket, restOfReadTaken) : endParserReads<false>(socket, restOfReadTaken);
}

template<bool SSL>
static void setResponseTrailers(us_socket_t* socket, std::string_view trailers)
{
    auto* httpResponseData = reinterpret_cast<uWS::NodeHttpResponseData<SSL>*>(us_socket_ext(socket));
    httpResponseData->nodeHttpResponseTrailers = trailers;
    httpResponseData->state |= uWS::HttpResponseData<SSL>::HTTP_NODE_HAS_RESPONSE_TRAILERS;
}

// `trailers`: "name: value\r\n" lines, for between the terminating chunk and the final CRLF of the response in flight.
extern "C" void Bun__NodeHTTP__setResponseTrailers(bool ssl, us_socket_t* socket, const char* trailers, size_t length)
{
    ssl ? setResponseTrailers<true>(socket, { trailers, length }) : setResponseTrailers<false>(socket, { trailers, length });
}

bool JSNodeHTTPServerSocket::isClosed() const
{
    return !socket || us_socket_is_closed(socket);
}

void JSNodeHTTPServerSocket::refuseRequests()
{
    if (isClosed() || ended) {
        return;
    }
    if (is_ssl) {
        reinterpret_cast<uWS::NodeHttpResponseData<true>*>(us_socket_ext(socket))->refusesRequests = true;
    } else {
        reinterpret_cast<uWS::NodeHttpResponseData<false>*>(us_socket_ext(socket))->refusesRequests = true;
    }
}

template<bool SSL>
static bool deferShutdownUntilResponseDrains(us_socket_t* socket)
{
    auto* asyncSocket = reinterpret_cast<uWS::AsyncSocket<SSL>*>(socket);
    auto* httpResponseData = reinterpret_cast<uWS::NodeHttpResponseData<SSL>*>(us_socket_ext(socket));
    if (asyncSocket->hasFullyDrained()) {
        /* No response bytes to wait for: the caller ends the write side. */
        httpResponseData->state |= uWS::HttpResponseData<SSL>::HTTP_NODE_HALF_CLOSED;
        return false;
    }
    /* uWS shuts down after the flush. HttpContext dispatches nothing behind a complete response that closes the connection. */
    httpResponseData->state |= uWS::HttpResponseData<SSL>::HTTP_CONNECTION_CLOSE | uWS::HttpResponseData<SSL>::HTTP_NODE_SHUTDOWN_AFTER_DRAIN;
    httpResponseData->refusesRequests = true;
    return true;
}

bool JSNodeHTTPServerSocket::shutdownAfterResponseDrains()
{
    if (!socket || us_socket_is_closed(socket) || us_socket_is_shut_down(socket)) {
        return false;
    }
    flushResponseBytesAhead();
    if (is_ssl) {
        return deferShutdownUntilResponseDrains<true>(socket);
    }
    return deferShutdownUntilResponseDrains<false>(socket);
}

#ifdef LIBUS_USE_KQUEUE
template<bool SSL>
static bool socketReadsPaused(us_socket_t* socket)
{
    return (reinterpret_cast<uWS::HttpResponseData<SSL>*>(us_socket_ext(socket))->readPauseReasons & uWS::HttpResponseData<SSL>::READ_PAUSE_SOCKET) != 0;
}
#endif

// No response arms the keep-alive timeout. headersTimeout closes on a peer that stays, as it does for a request that comes behind the FIN.
template<bool SSL>
static void restartTimeoutAfterRefusal(us_socket_t* socket)
{
    auto* httpResponseData = reinterpret_cast<uWS::NodeHttpResponseData<SSL>*>(us_socket_ext(socket));
    if (httpResponseData->hasRefusedRequest && httpResponseData->lastMessageStartMs == 0) {
        httpResponseData->lastMessageStartMs = uWS::nodeCompatMonotonicMs();
    }
}

void JSNodeHTTPServerSocket::halfClose()
{
    if (isClosed()) {
        return;
    }
    is_ssl ? restartTimeoutAfterRefusal<true>(socket) : restartTimeoutAfterRefusal<false>(socket);
#ifdef LIBUS_USE_KQUEUE
    // A pause and a resume around the shutdown cycle EVFILT_READ, without which macOS 26 does not deliver the peer's close. For a socket that paused its reads, the resume that ends that pause does it.
    const bool cycleReads = !(is_ssl ? socketReadsPaused<true>(socket) : socketReadsPaused<false>(socket));
    if (cycleReads) {
        is_ssl ? setSocketReadsPaused<true>(socket, true) : setSocketReadsPaused<false>(socket, true);
    }
#endif
    us_socket_shutdown(socket);
    // No writable event follows.
    if (!us_socket_is_closed(socket)) {
        is_ssl ? reinterpret_cast<uWS::HttpResponse<true>*>(socket)->endFloodPauseIfDrained() : reinterpret_cast<uWS::HttpResponse<false>*>(socket)->endFloodPauseIfDrained();
    }
#ifdef LIBUS_USE_KQUEUE
    // After the shutdown, so that a W -> R|W -> R step does not delete the one-shot EVFILT_WRITE, which delivers EV_EOF on SHUT_WR.
    if (cycleReads && !us_socket_is_closed(socket)) {
        is_ssl ? setSocketReadsPaused<true>(socket, false) : setSocketReadsPaused<false>(socket, false);
    }
#endif
}

bool JSNodeHTTPServerSocket::finSent() const
{
    return ended && !isClosed() && us_socket_is_shut_down(socket);
}

bool JSNodeHTTPServerSocket::mayCloseLate() const
{
    return is_ssl && !isClosed() && !(us_socket_is_shut_down(socket) && reinterpret_cast<uWS::AsyncSocket<true>*>(socket)->hasFullyDrained());
}

bool JSNodeHTTPServerSocket::closeIfIdle()
{
    if (isClosed()) {
        return false;
    }
    if (is_ssl) {
        return reinterpret_cast<uWS::HttpResponse<true>*>(socket)->closeIfIdle();
    }
    return reinterpret_cast<uWS::HttpResponse<false>*>(socket)->closeIfIdle();
}

template<bool SSL>
static bool isRequestTimedOutImpl(us_socket_t* socket, uint64_t headersTimeoutMs, uint64_t requestTimeoutMs)
{
    /* node:http compat connections always carry the derived ext block. */
    auto* httpResponseData = reinterpret_cast<uWS::NodeHttpResponseData<SSL>*>(us_socket_ext(socket));
    if (httpResponseData->isParserDetached()) {
        // Like Node, which frees the parser of a connection that 'connect' or 'upgrade' got.
        return false;
    }
    if (httpResponseData->requestTimeoutReported) {
        // Report once per message, like Node's ConnectionsList::Expired().
        return false;
    }
    uint64_t start = httpResponseData->lastMessageStartMs;
    if (start == 0) {
        // Idle: no request message is currently being received.
        return false;
    }
    uint64_t now = uWS::nodeCompatMonotonicMs();
    uint64_t elapsed = now > start ? now - start : 0;
    bool expired = (headersTimeoutMs > 0 && !httpResponseData->headersCompleted && elapsed > headersTimeoutMs)
        || (requestTimeoutMs > 0 && elapsed > requestTimeoutMs);
    if (expired) {
        httpResponseData->requestTimeoutReported = true;
    }
    return expired;
}

bool JSNodeHTTPServerSocket::isRequestTimedOut(uint64_t headersTimeoutMs, uint64_t requestTimeoutMs)
{
    if (!socket || us_socket_is_closed(socket)) {
        return false;
    }
    if (is_ssl) {
        return isRequestTimedOutImpl<true>(socket, headersTimeoutMs, requestTimeoutMs);
    }
    return isRequestTimedOutImpl<false>(socket, headersTimeoutMs, requestTimeoutMs);
}

JSNodeHTTPServerSocket::~JSNodeHTTPServerSocket()
{
    // A VM that ends drops the task that onClose() posted without running it.
    closeSocketHandle(false);
    if (socket && is_ssl) {
        reinterpret_cast<uWS::HttpResponseData<true>*>(us_socket_ext(socket))->socketData = nullptr;
    } else if (socket) {
        reinterpret_cast<uWS::HttpResponseData<false>*>(us_socket_ext(socket))->socketData = nullptr;
    }
}

JSNodeHTTPServerSocket::JSNodeHTTPServerSocket(JSC::VM& vm, JSC::Structure* structure, us_socket_t* socket, bool is_ssl, JSNodeHTTPResponse* response)
    : JSC::JSDestructibleObject(vm, structure)
    , socket(socket)
    , is_ssl(is_ssl)
    , m_currentResponse(response, JSC::WriteBarrierEarlyInit)
{
}

bool JSNodeHTTPServerSocket::onPeerEnded()
{
    if (!m_socketHandle) {
        return false;
    }
    Bun__NodeHTTPSocket__onEnd(socketHandleRef());
    return true;
}

bool JSNodeHTTPServerSocket::finishParsing()
{
    if (isClosed()) {
        return false;
    }
    return is_ssl ? reinterpret_cast<uWS::HttpResponse<true>*>(socket)->finishParsing() : reinterpret_cast<uWS::HttpResponse<false>*>(socket)->finishParsing();
}

void JSNodeHTTPServerSocket::onUpgradeBodyEnded(std::span<const uint8_t> head)
{
    if (!m_socketHandle) {
        return;
    }
    auto* globalObject = defaultGlobalObject(this->globalObject());
    EnsureStillAliveScope keepThis(this);
    auto* callback = functionToCallOnClose.get();
    auto* duplex = m_duplex.get();
    MarkedArgumentBuffer args;
    if (duplex) {
        args.append(duplex);
    }
    if (!leaveHttp(false)) {
        if (isClosed()) {
            return;
        }
        // A socket that is ending stays, with its parser detached.
        detachParser(true);
    }
    if (!callback || !duplex || globalObject->scriptExecutionStatus(globalObject, this) != ScriptExecutionStatus::Running) {
        return;
    }
    {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(globalObject->vm());
        auto* headBuffer = WebCore::createBuffer(globalObject, head);
        if (auto* exception = scope.exception()) [[unlikely]] {
            if (scope.tryClearException()) {
                globalObject->reportUncaughtExceptionAtEventLoop(globalObject, exception);
            }
            return;
        }
        args.append(headBuffer);
    }
    // onclose(socket, head): the connection is open, and it's the socket's from here on.
    Bun__EventLoop__enter(globalObject);
    callStoredCallback(globalObject, callback, this, args);
    Bun__EventLoop__exit(globalObject);
}

void JSNodeHTTPServerSocket::closeSocketHandle(bool runScript)
{
    if (void* handle = std::exchange(m_socketHandle, nullptr)) {
        Bun__NodeHTTPSocket__onClose({ !!is_ssl, handle }, closeReadError, runScript);
    }
}

void JSNodeHTTPServerSocket::detach()
{
    closeSocketHandle(false);
    this->m_duplex.clear();
    this->m_currentResponse.clear();
    {
        Locker locker { m_pipelinedResponsesLock };
        this->m_pipelinedResponses.clear();
    }
    this->strongThis.clear();
}

void JSNodeHTTPServerSocket::appendPipelinedResponse(JSC::VM& vm, JSNodeHTTPResponse* response, uint32_t requestState)
{
    Locker locker { m_pipelinedResponsesLock };
    m_pipelinedResponses.append(PipelinedResponse { JSC::WriteBarrier<JSNodeHTTPResponse>(vm, this, response), requestState });
}

/* Called by NodeHTTPResponse::update_parked once reads are paused and nothing is left to send. */
extern "C" void Bun__NodeHTTP__onRequestParked(int ssl, us_socket_t* socket)
{
    if (!socket || us_socket_is_closed(socket)) {
        return;
    }
    if (ssl) {
        reinterpret_cast<uWS::HttpResponse<true>*>(socket)->setParked(true);
    } else {
        reinterpret_cast<uWS::HttpResponse<false>*>(socket)->setParked(true);
    }
}

template<bool SSL>
static bool notifyWhenNodeHttpReadParsed(us_socket_t* socket)
{
    if (!uWS::HttpContext<SSL>::getSocketContextDataS(socket)->isParsing(socket)) {
        return false;
    }
    auto* d = reinterpret_cast<uWS::NodeHttpResponseData<SSL>*>(us_socket_ext(socket));
    d->state |= uWS::HttpResponseData<SSL>::HTTP_NODE_NOTIFY_READ_PARSED;
    return true;
}

// False when no read of this socket is being parsed: its body state is already exact.
extern "C" bool Bun__NodeHTTP__notifyWhenReadParsed(int ssl, us_socket_t* socket)
{
    if (!socket || us_socket_is_closed(socket)) {
        return false;
    }
    return ssl ? notifyWhenNodeHttpReadParsed<true>(socket) : notifyWhenNodeHttpReadParsed<false>(socket);
}

void JSNodeHTTPServerSocket::detachParserIfDue()
{
    if (detachesParserAfterRead) {
        detachParser(false);
    }
}

void JSNodeHTTPServerSocket::detachParserAfterRead()
{
    if (!ended && Bun__NodeHTTP__notifyWhenReadParsed(is_ssl, socket)) {
        detachesParserAfterRead = true;
    } else {
        detachParser(false);
    }
}

template<bool SSL>
static void beginPipelinedResponse(us_socket_t* socket, uint32_t requestState)
{
    auto* httpResponseData = reinterpret_cast<uWS::NodeHttpResponseData<SSL>*>(us_socket_ext(socket));
    httpResponseData->beginResponse(requestState);
    httpResponseData->nodeHttpResponseTrailers.clear();
    httpResponseData->nodeHttpQueuedPipelinedCount--;
}

bool JSNodeHTTPServerSocket::startResponse(JSC::VM& vm, JSNodeHTTPResponse* response)
{
    if (m_pipelinedResponses.isEmpty() || m_pipelinedResponses.first().response.get() != response) {
        return false;
    }
    // Before the state reset: the response in flight leaves its last bytes in the buffer and its handler slots empty.
    setCurrentResponse(vm, response);
    uint32_t requestState;
    {
        Locker locker { m_pipelinedResponsesLock };
        requestState = m_pipelinedResponses.takeFirst().requestState;
    }
    is_ssl ? beginPipelinedResponse<true>(socket, requestState) : beginPipelinedResponse<false>(socket, requestState);
    return true;
}

void JSNodeHTTPServerSocket::stopHTTPParsing()
{
    if (!socket || us_socket_is_closed(socket)) {
        return;
    }
    if (is_ssl) {
        reinterpret_cast<uWS::HttpResponseData<true>*>(us_socket_ext(socket))->state |= uWS::HttpResponseData<true>::HTTP_NODE_PARSING_STOPPED;
    } else {
        reinterpret_cast<uWS::HttpResponseData<false>*>(us_socket_ext(socket))->state |= uWS::HttpResponseData<false>::HTTP_NODE_PARSING_STOPPED;
    }
}

// Tells the current response and every queued one that the connection is gone.
static void notifyResponsesOnClose(JSNodeHTTPServerSocket* socket)
{
    if (auto* res = socket->currentResponse()) {
        Bun__NodeHTTPResponse_onClose(res->wrapped(), JSValue::encode(res));
    }
    // One at a time: the queue roots the rest while onClose runs JavaScript.
    while (!socket->m_pipelinedResponses.isEmpty()) {
        JSNodeHTTPResponse* res;
        {
            Locker locker { socket->m_pipelinedResponsesLock };
            res = socket->m_pipelinedResponses.takeFirst().response.get();
        }
        EnsureStillAliveScope keepResponse(res);
        Bun__NodeHTTPResponse_onClose(res->wrapped(), JSValue::encode(res));
    }
}

extern "C" bool Bun__NodeHTTPServerSocket__hasUnsentBytes(us_socket_t*, bool ssl);

void JSNodeHTTPServerSocket::onClose(int readError, bool peerEnded)
{
    this->drainedAtClose = ended && socket && !Bun__NodeHTTPServerSocket__hasUnsentBytes(socket, is_ssl) && !us_socket_ssl_spill_dropped(socket);
    this->socket = nullptr;
    if (m_socketHandle) {
        Bun__NodeHTTPSocket__forgetConnection(socketHandleRef());
    }
    this->closeReadError = readError;
    this->peer_ended = peerEnded;
    if (auto* res = currentResponse()) {
        Bun__NodeHTTPResponse_setClosed(res->wrapped());
    }
    for (auto& entry : m_pipelinedResponses) {
        Bun__NodeHTTPResponse_setClosed(entry.response->wrapped());
    }

    // This function can be called during GC!
    Zig::GlobalObject* globalObject = static_cast<Zig::GlobalObject*>(this->globalObject());
    if (!functionToCallOnClose) {
        notifyResponsesOnClose(this);
        this->detach();
        return;
    }

    WebCore::ScriptExecutionContext* scriptExecutionContext = globalObject->scriptExecutionContext();

    if (!scriptExecutionContext || globalObject->isShuttingDown()) {
        notifyResponsesOnClose(this);
        this->detach();
        return;
    }

    scriptExecutionContext->postTask([self = this](ScriptExecutionContext& context) {
        auto* globalObject = defaultGlobalObject(context.globalObject());
        auto* thisObject = self;
        auto* callbackObject = thisObject->functionToCallOnClose.get();
        if (!callbackObject) {
            notifyResponsesOnClose(thisObject);
            thisObject->detach();
            return;
        }
        MarkedArgumentBuffer args;
        EnsureStillAliveScope ensureStillAlive(self);

        if (globalObject->scriptExecutionStatus(globalObject, thisObject) == ScriptExecutionStatus::Running) {
            // Notifying the responses runs script; it may leave an exception (a
            // termination arriving meanwhile), and nothing is entered on top of one.
            auto& vm = JSC::getVM(globalObject);
            auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
            notifyResponsesOnClose(thisObject);
            if (!scope.exception()) {
                callStoredCallback(globalObject, callbackObject, thisObject, args);
                RETURN_IF_EXCEPTION(scope, );
                thisObject->closeSocketHandle(true);
            } else if (!vm.hasPendingTerminationException()) {
                auto* ptr = scope.exception();
                scope.clearException();
                globalObject->reportUncaughtExceptionAtEventLoop(globalObject, ptr);
                RETURN_IF_EXCEPTION(scope, );
            }
        }
        thisObject->detach();
    });
}

void JSNodeHTTPServerSocket::flushResponseBytesAhead()
{
    if (isClosed()) {
        return;
    }
    if (auto* res = currentResponse()) {
        Bun__NodeHTTPResponse_spillPendingWrite(res->wrapped());
    }
    if (is_ssl) {
        reinterpret_cast<uWS::AsyncSocket<true>*>(socket)->uncork();
    } else {
        reinterpret_cast<uWS::AsyncSocket<false>*>(socket)->uncork();
    }
}

template<bool SSL>
static void unparkIfBytesAreUnsent(us_socket_t* socket)
{
    if (!reinterpret_cast<uWS::AsyncSocket<SSL>*>(socket)->hasFullyDrained()) {
        reinterpret_cast<uWS::HttpResponse<SSL>*>(socket)->setParked(false);
    }
}

void JSNodeHTTPServerSocket::updateParked()
{
    if (isClosed()) {
        return;
    }
    is_ssl ? unparkIfBytesAreUnsent<true>(socket) : unparkIfBytesAreUnsent<false>(socket);
    if (auto* res = currentResponse()) {
        Bun__NodeHTTPResponse_updateParked(res->wrapped());
    }
}

void JSNodeHTTPServerSocket::onDrain()
{
    if (m_socketHandle) {
        Bun__NodeHTTPSocket__onWritable(socketHandleRef());
    }
}

void JSNodeHTTPServerSocket::onRawRead(const char* data, int length, bool holdsCheckpoint)
{
    if (m_socketHandle) {
        Bun__NodeHTTPSocket__onData(socketHandleRef(), { data, static_cast<size_t>(length) }, holdsCheckpoint);
    }
}

JSC::Structure* JSNodeHTTPServerSocket::createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
{
    auto* structure = JSC::Structure::create(vm, globalObject, globalObject->objectPrototype(), JSC::TypeInfo(JSC::ObjectType, StructureFlags), JSNodeHTTPServerSocketPrototype::info());
    auto* prototype = JSNodeHTTPServerSocketPrototype::create(vm, structure);
    return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(JSC::ObjectType, StructureFlags), info());
}

void JSNodeHTTPServerSocket::finishCreation(JSC::VM& vm)
{
    Base::finishCreation(vm);
}

template<typename Visitor>
void JSNodeHTTPServerSocket::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    JSNodeHTTPServerSocket* fn = uncheckedDowncast<JSNodeHTTPServerSocket>(cell);
    ASSERT_GC_OBJECT_INHERITS(fn, info());
    Base::visitChildren(fn, visitor);

    visitor.append(fn->m_currentResponse);
    visitor.append(fn->functionToCallOnClose);
    visitor.append(fn->m_duplex);
    {
        Locker locker { fn->m_pipelinedResponsesLock };
        for (auto& entry : fn->m_pipelinedResponses) {
            visitor.append(entry.response);
        }
    }
}

DEFINE_VISIT_CHILDREN(JSNodeHTTPServerSocket);

template<bool SSL>
static JSNodeHTTPServerSocket* getNodeHTTPServerSocket(us_socket_t* socket)
{
    auto* httpResponseData = (uWS::HttpResponseData<SSL>*)us_socket_ext(socket);
    return reinterpret_cast<JSNodeHTTPServerSocket*>(httpResponseData->socketData);
}

extern "C" JSC::EncodedJSValue Bun__getNodeHTTPServerSocketThisValue(bool is_ssl, us_socket_t* socket)
{
    if (is_ssl) {
        return JSValue::encode(getNodeHTTPServerSocket<true>(socket));
    }
    return JSValue::encode(getNodeHTTPServerSocket<false>(socket));
}

void JSNodeHTTPServerSocket::onHandshake(int success, us_bun_verify_error_t verifyError)
{
    if (m_socketHandle) {
        Bun__NodeHTTPSocket__onHandshake(m_socketHandle, success, verifyError);
    }
}

extern "C" NEVER_INLINE uint64_t Bun__NodeHTTPServerSocket__bytesRead(us_socket_t* socket, bool ssl)
{
    BUN_REMOVABLE_DEFINITION(NodeHttp, Bun__NodeHTTPServerSocket__bytesRead);
    if (ssl) {
        return reinterpret_cast<uWS::HttpResponseData<true, true>*>(us_socket_ext(socket))->bytesRead;
    }
    return reinterpret_cast<uWS::HttpResponseData<false, true>*>(us_socket_ext(socket))->bytesRead;
}

template<bool SSL>
static void handOverToSocketHandle(us_socket_t* socket, void* handle, bool restOfReadTaken, uint64_t responseBytesWritten)
{
    if (restOfReadTaken) {
        uWS::HttpContext<SSL>::getSocketContextDataS(socket)->markRestOfReadTaken(socket);
    }
    auto left = reinterpret_cast<uWS::HttpResponse<SSL>*>(socket)->leaveHttp();
    Bun__NodeHTTPSocket__leaveHttp({ SSL, handle }, socket, { left.backpressure.data(), left.backpressure.length() }, left.readsPaused, left.bytesRead, responseBytesWritten);
}

bool JSNodeHTTPServerSocket::leaveHttp(bool restOfReadTaken)
{
    if (isClosed() || !m_socketHandle) {
        return false;
    }
    flushResponseBytesAhead();
    if (ended || us_socket_is_closed(socket) || us_socket_is_shut_down(socket)) {
        return false;
    }
    uint64_t responseBytesWritten = 0;
    if (auto* res = currentResponse()) {
        Bun__NodeHTTPResponse_takeBackConnection(res->wrapped(), JSValue::encode(res));
        responseBytesWritten = Bun__NodeHTTPResponse_bytesWritten(res->wrapped());
    }
    // The responses queued behind the one that leaves never get the connection.
    for (auto& entry : m_pipelinedResponses) {
        Bun__NodeHTTPResponse_takeBackConnection(entry.response->wrapped(), JSValue::encode(entry.response.get()));
    }
    us_socket_t* leaving = std::exchange(socket, nullptr);
    void* handle = std::exchange(m_socketHandle, nullptr);
    if (is_ssl) {
        handOverToSocketHandle<true>(leaving, handle, restOfReadTaken, responseBytesWritten);
    } else {
        handOverToSocketHandle<false>(leaving, handle, restOfReadTaken, responseBytesWritten);
    }
    detach();
    return true;
}

// The WebSocket's close handler runs right behind this, and ws.ts has to hear it before the socket's 'close'.
template<bool SSL>
static void onAdoptedWebSocketClosed(void* handle, us_socket_t* socket)
{
    Bun__NodeHTTPSocket__forgetWebSocket({ SSL, handle }, reinterpret_cast<uWS::AsyncSocket<SSL>*>(socket)->hasFullyDrained() && !us_socket_ssl_spill_dropped(socket));
    auto* globalObject = Bun__NodeHTTPSocket__globalObject({ SSL, handle });
    auto* context = globalObject->scriptExecutionContext();
    auto closeSilently = makeScopeExit([handle] { Bun__NodeHTTPSocket__onClose({ SSL, handle }, 0, false); });
    if (!context || globalObject->isShuttingDown()) {
        return;
    }
    context->postTask([handle, ifUnrun = WTF::move(closeSilently)](ScriptExecutionContext& context) mutable {
        ifUnrun.release();
        auto* globalObject = defaultGlobalObject(context.globalObject());
        Bun__NodeHTTPSocket__onClose({ SSL, handle }, 0, globalObject->scriptExecutionStatus(globalObject, globalObject) == ScriptExecutionStatus::Running);
    });
}

// `socket` left HTTP for `handle` (leaveHttp() above), so its block still has the size of a node:http connection's.
extern "C" void Bun__NodeHTTPSocket__prepareForWebSocket(bool ssl, us_socket_t* socket, void* handle)
{
    new (us_socket_ext(socket)) uWS::UpgradedSocketData { {}, handle, ssl ? onAdoptedWebSocketClosed<true> : onAdoptedWebSocketClosed<false> };
}

static JSNodeHTTPServerSocket* openServerSocket(us_socket_t* socket, bool ssl)
{
    auto* serverSocket = ssl ? getNodeHTTPServerSocket<true>(socket) : getNodeHTTPServerSocket<false>(socket);
    return serverSocket && !serverSocket->isClosed() ? serverSocket : nullptr;
}

extern "C" bool Bun__NodeHTTP__startResponse(bool ssl, us_socket_t* socket, JSC::EncodedJSValue encodedResponse)
{
    auto* response = uncheckedDowncast<JSNodeHTTPResponse>(JSValue::decode(encodedResponse));
    auto* serverSocket = openServerSocket(socket, ssl);
    return serverSocket && serverSocket->startResponse(response->vm(), response);
}

// The functions below are InternalSocket::UwsHttp in src/uws_sys/socket.rs: what req.socket._handle asks of a connection that uWS owns.
extern "C" NEVER_INLINE void Bun__NodeHTTPServerSocket__write(us_socket_t* socket, bool ssl, const char* data, size_t length)
{
    BUN_REMOVABLE_DEFINITION(NodeHttp, Bun__NodeHTTPServerSocket__write);
    auto* serverSocket = openServerSocket(socket, ssl);
    if (!serverSocket || serverSocket->ended) {
        return;
    }
    serverSocket->flushResponseBytesAhead();
    // The path of a 1xx line (HttpResponse::writeRawInformational): uWS buffers what the kernel doesn't take.
    ssl ? (void)reinterpret_cast<uWS::AsyncSocket<true>*>(socket)->write(data, length) : (void)reinterpret_cast<uWS::AsyncSocket<false>*>(socket)->write(data, length);
    serverSocket->updateParked();
}

extern "C" NEVER_INLINE void Bun__NodeHTTPServerSocket__shutdown(us_socket_t* socket, bool ssl)
{
    BUN_REMOVABLE_DEFINITION(NodeHttp, Bun__NodeHTTPServerSocket__shutdown);
    auto* serverSocket = openServerSocket(socket, ssl);
    if (!serverSocket || serverSocket->ended) {
        return;
    }
    serverSocket->ended = true;
    // The parse stops at the FIN and reports no end of the read.
    serverSocket->detachParserIfDue();
    if (!serverSocket->shutdownAfterResponseDrains()) {
        serverSocket->halfClose();
    }
}

template<bool SSL>
static bool closeBehindPendingShutdown(us_socket_t* socket)
{
    auto* httpResponseData = reinterpret_cast<uWS::HttpResponseData<SSL>*>(us_socket_ext(socket));
    if (!(httpResponseData->state & uWS::HttpResponseData<SSL>::HTTP_NODE_SHUTDOWN_AFTER_DRAIN) || !reinterpret_cast<uWS::AsyncSocket<SSL>*>(socket)->hasFullyDrained()) {
        return false;
    }
    if (httpResponseData->state & uWS::HttpResponseData<SSL>::HTTP_NODE_HALF_CLOSED) {
        // That writable event is over, and it was the last.
        return us_socket_ssl_close_waits_for_spill(socket);
    }
    httpResponseData->state &= ~uWS::HttpResponseData<SSL>::HTTP_NODE_SHUTDOWN_AFTER_DRAIN;
    httpResponseData->state |= uWS::HttpResponseData<SSL>::HTTP_NODE_CLOSE_AFTER_DRAIN;
    return true;
}

extern "C" NEVER_INLINE void Bun__NodeHTTPServerSocket__close(us_socket_t* socket, bool ssl, int code)
{
    BUN_REMOVABLE_DEFINITION(NodeHttp, Bun__NodeHTTPServerSocket__close);
    auto* serverSocket = openServerSocket(socket, ssl);
    if (!serverSocket) {
        return;
    }
    if (code == LIBUS_SOCKET_CLOSE_CODE_CONNECTION_RESET) {
        us_socket_close(socket, LIBUS_SOCKET_CLOSE_CODE_CONNECTION_RESET, nullptr);
        return;
    }
    // destroySoon(), in the writable event that sent the bytes the FIN waited for. The response hears of it first.
    if (ssl ? closeBehindPendingShutdown<true>(socket) : closeBehindPendingShutdown<false>(socket)) {
        return;
    }
    serverSocket->close();
}

extern "C" NEVER_INLINE uint64_t Bun__NodeHTTPServerSocket__responseBytesWritten(us_socket_t* socket, bool ssl)
{
    BUN_REMOVABLE_DEFINITION(NodeHttp, Bun__NodeHTTPServerSocket__responseBytesWritten);
    auto* serverSocket = ssl ? getNodeHTTPServerSocket<true>(socket) : getNodeHTTPServerSocket<false>(socket);
    auto* res = serverSocket ? serverSocket->currentResponse() : nullptr;
    return res ? Bun__NodeHTTPResponse_bytesWritten(res->wrapped()) : 0;
}

extern "C" NEVER_INLINE uint64_t Bun__NodeHTTPServerSocket__writeQueueSize(us_socket_t* socket, bool ssl)
{
    BUN_REMOVABLE_DEFINITION(NodeHttp, Bun__NodeHTTPServerSocket__writeQueueSize);
    auto* serverSocket = ssl ? getNodeHTTPServerSocket<true>(socket) : getNodeHTTPServerSocket<false>(socket);
    auto* res = serverSocket ? serverSocket->currentResponse() : nullptr;
    uint64_t buffered = ssl ? reinterpret_cast<uWS::AsyncSocket<true>*>(socket)->getBufferedAmount() : reinterpret_cast<uWS::AsyncSocket<false>*>(socket)->getBufferedAmount();
    // The response adds the tail that it still sends from the caller's buffer, and says 0 once it is complete.
    uint64_t ofResponse = res ? Bun__NodeHTTPResponse_bufferedAmount(res->wrapped()) : 0;
    return (ofResponse > buffered ? ofResponse : buffered) + us_socket_ssl_spill_pending(socket);
}

extern "C" NEVER_INLINE bool Bun__NodeHTTPServerSocket__hasUnsentBytes(us_socket_t* socket, bool ssl)
{
    BUN_REMOVABLE_DEFINITION(NodeHttp, Bun__NodeHTTPServerSocket__hasUnsentBytes);
    return ssl ? !reinterpret_cast<uWS::AsyncSocket<true>*>(socket)->hasFullyDrained() : !reinterpret_cast<uWS::AsyncSocket<false>*>(socket)->hasFullyDrained();
}

extern "C" NEVER_INLINE void Bun__NodeHTTPServerSocket__setReadsPaused(us_socket_t* socket, bool ssl, bool paused)
{
    BUN_REMOVABLE_DEFINITION(NodeHttp, Bun__NodeHTTPServerSocket__setReadsPaused);
    auto* serverSocket = openServerSocket(socket, ssl);
    if (!serverSocket) {
        return;
    }
    ssl ? setSocketReadsPaused<true>(socket, paused) : setSocketReadsPaused<false>(socket, paused);
    serverSocket->updateParked();
}

void JSNodeHTTPServerSocket::onReadParsed()
{
    if (isClosed()) {
        return;
    }
    detachParserIfDue();
    if (auto* res = currentResponse()) {
        Bun__NodeHTTPResponse_onReadParsed(res->wrapped());
    }
}

// Every read restarts the socket's inactivity timer, and no listener hears of this one.
void JSNodeHTTPServerSocket::onUnheardRead()
{
    auto* globalObject = defaultGlobalObject(this->globalObject());
    auto* duplex = m_duplex.get();
    if (!duplex || globalObject->scriptExecutionStatus(globalObject, this) != ScriptExecutionStatus::Running) {
        return;
    }
    auto& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    Bun__EventLoop__enter(globalObject);
    JSValue unrefTimer = duplex->get(globalObject, Identifier::fromString(vm, "_unrefTimer"_s));
    if (!scope.exception()) {
        JSC::call(globalObject, unrefTimer, duplex, ArgList(), "socket._unrefTimer is not a function"_s);
    }
    if (auto* exception = scope.exception(); exception && scope.tryClearException()) {
        globalObject->reportUncaughtExceptionAtEventLoop(globalObject, exception);
    }
    Bun__EventLoop__exit(globalObject);
}

template<bool SSL>
static bool markHalfClosed(us_socket_t* socket)
{
    auto* httpResponseData = reinterpret_cast<uWS::HttpResponseData<SSL>*>(us_socket_ext(socket));
    const bool peerEnded = (httpResponseData->state & uWS::HttpResponseData<SSL>::HTTP_NODE_PEER_ENDED) != 0;
    httpResponseData->state |= uWS::HttpResponseData<SSL>::HTTP_NODE_HALF_CLOSED;
    return peerEnded;
}

void JSNodeHTTPServerSocket::halfCloseAfterDrain()
{
    const bool peerEnded = is_ssl ? markHalfClosed<true>(socket) : markHalfClosed<false>(socket);
    halfClose();
    // Both sides have ended, so no later event would close the socket.
    if (peerEnded && !isClosed()) {
        close();
    }
}

// Returns the JSNodeHTTPServerSocket already attached to this raw socket, or
// creates (and attaches) one. Used for connections that have not produced a
// parsed request yet: the 'clientError' path and the connection-accept path.
extern "C" JSC::EncodedJSValue Bun__getOrCreateNodeHTTPServerSocket(bool isSSL, us_socket_t* us_socket, Zig::GlobalObject* globalObject, const void* socketHandlers)
{
    auto& vm = globalObject->vm();

    // `bun --hot` can give a node:http server the listener of a Bun.serve server. Its sockets have no node:http block.
    if (isSSL ? !uWS::HttpContext<true>::fromSocket(us_socket)->isNodeHttp() : !uWS::HttpContext<false>::fromSocket(us_socket)->isNodeHttp()) {
        return JSValue::encode(JSC::jsNull());
    }

    if (isSSL) {
        uWS::HttpResponse<true>* response = reinterpret_cast<uWS::HttpResponse<true>*>(us_socket);
        auto* currentSocketDataPtr = reinterpret_cast<JSC::JSCell*>(response->getHttpResponseData()->socketData);
        if (currentSocketDataPtr) {
            return JSValue::encode(currentSocketDataPtr);
        }
    } else {
        uWS::HttpResponse<false>* response = reinterpret_cast<uWS::HttpResponse<false>*>(us_socket);
        auto* currentSocketDataPtr = reinterpret_cast<JSC::JSCell*>(response->getHttpResponseData()->socketData);
        if (currentSocketDataPtr) {
            return JSValue::encode(currentSocketDataPtr);
        }
    }
    // socket without response because is not valid http
    JSNodeHTTPServerSocket* socket = JSNodeHTTPServerSocket::create(
        vm,
        globalObject->m_JSNodeHTTPServerSocketStructure.getInitializedOnMainThread(globalObject),
        us_socket,
        isSSL, nullptr);
    if (isSSL) {
        uWS::HttpResponse<true>* response = reinterpret_cast<uWS::HttpResponse<true>*>(us_socket);
        response->getHttpResponseData()->socketData = socket;
    } else {
        uWS::HttpResponse<false>* response = reinterpret_cast<uWS::HttpResponse<false>*>(us_socket);
        response->getHttpResponseData()->socketData = socket;
    }
    if (socket) {
        socket->strongThis.set(vm, socket);
        if (socketHandlers) {
            socket->m_socketHandle = Bun__NodeHTTPSocket__create(socketHandlers, us_socket, isSSL, isSSL && us_socket_rejects_unauthorized(us_socket));
            // node:net's accept path, which emits 'connection'. A listener can close the connection.
            Bun__NodeHTTPSocket__onOpen(socket->socketHandleRef());
        }
        return JSValue::encode(socket);
    }

    return JSValue::encode(JSC::jsNull());
}

JSC::Structure* createNodeHTTPServerSocketStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
{
    return JSNodeHTTPServerSocket::createStructure(vm, globalObject);
}

} // namespace Bun
