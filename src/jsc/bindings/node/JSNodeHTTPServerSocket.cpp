#include "JSNodeHTTPServerSocket.h"
#include "JSNodeHTTPServerSocketPrototype.h"
#include "AsyncContextFrame.h"
#include "ZigGlobalObject.h"
#include "DOMIsoSubspaces.h"
#include "ScriptExecutionContext.h"
#include "helpers.h"
#include "JSBuffer.h"
#include <JavaScriptCore/TopExceptionScope.h>
#include <JavaScriptCore/JSCJSValueInlines.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/VMTrapsInlines.h>
#include <wtf/Scope.h>
#include <wtf/text/WTFString.h>
#include <bun-uws/src/HttpResponse.h>

extern "C" bool uws_res_prepare_destroy(us_socket_t*);
extern "C" void uws_res_set_reads_paused(us_socket_t*, bool paused);
extern "C" void uws_res_set_raw_reads(us_socket_t*, bool enabled);
extern "C" void uws_res_leave_after_body(us_socket_t*);
extern "C" void uws_res_stop_parsing(us_socket_t*);
extern "C" void uws_res_detach_parser(us_socket_t*, bool restOfReadTaken);
extern "C" bool uws_res_defer_shutdown(us_socket_t*);
extern "C" bool uws_res_close_behind_deferred_shutdown(us_socket_t*);
extern "C" bool uws_res_mark_half_closed(us_socket_t*);
extern "C" void uws_res_half_close(us_socket_t*);
extern "C" bool uws_res_close_if_idle(us_socket_t*);
extern "C" bool uws_res_is_request_timed_out(us_socket_t*, uint64_t headersTimeoutMs, uint64_t requestTimeoutMs);
extern "C" bool uws_res_finish_parsing(us_socket_t*);
extern "C" bool uws_res_notify_when_read_parsed(us_socket_t*);
extern "C" void uws_res_unpark_if_bytes_are_unsent(us_socket_t*);
extern "C" void uws_res_start_queued_response(us_socket_t*, uint32_t requestState);
extern "C" void uws_res_uncork(us_socket_t*);
extern "C" uint64_t uws_res_buffered_amount(us_socket_t*);
extern "C" bool uws_res_has_fully_drained(us_socket_t*);

extern "C" void Bun__NodeHTTPResponse_setClosed(void* zigResponse);
extern "C" void Bun__NodeHTTPResponse_onReadParsed(void* zigResponse);
extern "C" void Bun__NodeHTTPResponse_spillPendingWrite(void* zigResponse);
extern "C" uint64_t Bun__NodeHTTPResponse_bufferedAmount(void* zigResponse);
extern "C" void Bun__NodeHTTPResponse_updateParked(void* zigResponse);
extern "C" void Bun__NodeHTTPResponse_onClose(void* zigResponse, JSC::EncodedJSValue jsValue);
extern "C" void Bun__EventLoop__enter(Zig::GlobalObject*);
extern "C" void Bun__EventLoop__exit(Zig::GlobalObject*);
extern "C" void* Bun__NodeHTTPSocket__create(const void* handlers, us_socket_t* socket, bool ssl, bool rejectUnauthorized);
extern "C" void Bun__NodeHTTPSocket__onOpen(void* handle, bool ssl);
extern "C" void Bun__NodeHTTPSocket__onHandshake(void* handle, int success, us_bun_verify_error_t verifyError);
extern "C" void Bun__NodeHTTPSocket__onData(void* handle, bool ssl, const char* data, size_t length);
extern "C" void Bun__NodeHTTPSocket__onEnd(void* handle, bool ssl);
extern "C" void Bun__NodeHTTPSocket__onWritable(void* handle, bool ssl);
extern "C" void Bun__NodeHTTPSocket__forgetConnection(void* handle, bool ssl);
extern "C" void Bun__NodeHTTPSocket__forgetWebSocket(void* handle, bool ssl, bool sentEverything);
extern "C" void Bun__NodeHTTPSocket__onClose(void* handle, bool ssl, int readError, bool runScript);
extern "C" void Bun__NodeHTTPSocket__leaveHttp(void* handle, bool ssl, us_socket_t* socket, bool restOfReadTaken, uint64_t responseBytesWritten);
extern "C" Zig::GlobalObject* Bun__NodeHTTPSocket__globalObject(void* handle, bool ssl);

namespace Bun {

using namespace JSC;
using namespace WebCore;

static void*& socketDataOf(us_socket_t* socket)
{
    return reinterpret_cast<uWS::HttpResponse*>(socket)->getHttpResponseData()->socketData;
}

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

void JSNodeHTTPServerSocket::close()
{
    // uws is parsing this socket: it delivers the rest of the message, then closes.
    if (isClosed() || uws_res_prepare_destroy(socket)) {
        return;
    }
    // Forceful: code 0 defers the fd close until a close_notify reply that a half-open peer never sends.
    us_socket_close(socket, LIBUS_SOCKET_CLOSE_CODE_FAST_SHUTDOWN, nullptr);
}

void JSNodeHTTPServerSocket::setRawReads(bool enabled)
{
    if (!isClosed()) {
        uws_res_set_raw_reads(socket, enabled);
    }
}

void JSNodeHTTPServerSocket::leaveHttpAfterBody()
{
    if (!isClosed()) {
        uws_res_leave_after_body(socket);
    }
}

void JSNodeHTTPServerSocket::detachParser(bool restOfReadTaken)
{
    if (!isClosed()) {
        uws_res_detach_parser(socket, restOfReadTaken);
    }
}

bool JSNodeHTTPServerSocket::isClosed() const
{
    return !socket || us_socket_is_closed(socket);
}

bool JSNodeHTTPServerSocket::shutdownAfterResponseDrains()
{
    if (!socket || us_socket_is_closed(socket) || us_socket_is_shut_down(socket)) {
        return false;
    }
    flushResponseBytesAhead();
    return uws_res_defer_shutdown(socket);
}

void JSNodeHTTPServerSocket::halfClose()
{
    if (!isClosed()) {
        uws_res_half_close(socket);
    }
}

bool JSNodeHTTPServerSocket::finSent() const
{
    return ended && !isClosed() && us_socket_is_shut_down(socket);
}

bool JSNodeHTTPServerSocket::mayCloseLate() const
{
    return is_ssl && !isClosed() && !(us_socket_is_shut_down(socket) && uws_res_has_fully_drained(socket));
}

bool JSNodeHTTPServerSocket::closeIfIdle()
{
    return !isClosed() && uws_res_close_if_idle(socket);
}

bool JSNodeHTTPServerSocket::isRequestTimedOut(uint64_t headersTimeoutMs, uint64_t requestTimeoutMs)
{
    return !isClosed() && uws_res_is_request_timed_out(socket, headersTimeoutMs, requestTimeoutMs);
}

JSNodeHTTPServerSocket::~JSNodeHTTPServerSocket()
{
    // A VM that ends drops the task that onClose() posted without running it.
    closeSocketHandle(false);
    if (socket) {
        socketDataOf(socket) = nullptr;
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
    Bun__NodeHTTPSocket__onEnd(m_socketHandle, is_ssl);
    return true;
}

bool JSNodeHTTPServerSocket::finishParsing()
{
    return !isClosed() && uws_res_finish_parsing(socket);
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
        Bun__NodeHTTPSocket__onClose(handle, is_ssl, closeReadError, runScript);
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

void JSNodeHTTPServerSocket::detachParserIfDue()
{
    if (detachesParserAfterRead) {
        detachParser(false);
    }
}

void JSNodeHTTPServerSocket::detachParserAfterRead()
{
    if (!ended && socket && uws_res_notify_when_read_parsed(socket)) {
        detachesParserAfterRead = true;
    } else {
        detachParser(false);
    }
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
    uws_res_start_queued_response(socket, requestState);
    return true;
}

void JSNodeHTTPServerSocket::stopHTTPParsing()
{
    if (!isClosed()) {
        uws_res_stop_parsing(socket);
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

void JSNodeHTTPServerSocket::onClose(int readError, bool peerEnded)
{
    this->socket = nullptr;
    if (m_socketHandle) {
        Bun__NodeHTTPSocket__forgetConnection(m_socketHandle, is_ssl);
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
    uws_res_uncork(socket);
}

void JSNodeHTTPServerSocket::updateParked()
{
    if (isClosed()) {
        return;
    }
    uws_res_unpark_if_bytes_are_unsent(socket);
    if (auto* res = currentResponse()) {
        Bun__NodeHTTPResponse_updateParked(res->wrapped());
    }
}

void JSNodeHTTPServerSocket::onDrain()
{
    if (m_socketHandle) {
        Bun__NodeHTTPSocket__onWritable(m_socketHandle, is_ssl);
    }
}

void JSNodeHTTPServerSocket::onRawRead(const char* data, int length)
{
    if (m_socketHandle) {
        Bun__NodeHTTPSocket__onData(m_socketHandle, is_ssl, data, length);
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

static JSNodeHTTPServerSocket* getNodeHTTPServerSocket(us_socket_t* socket)
{
    return reinterpret_cast<JSNodeHTTPServerSocket*>(socketDataOf(socket));
}

extern "C" JSC::EncodedJSValue Bun__getNodeHTTPServerSocketThisValue(us_socket_t* socket)
{
    return JSValue::encode(getNodeHTTPServerSocket(socket));
}

void JSNodeHTTPServerSocket::onHandshake(int success, us_bun_verify_error_t verifyError)
{
    if (m_socketHandle) {
        Bun__NodeHTTPSocket__onHandshake(m_socketHandle, success, verifyError);
    }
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
    Bun__NodeHTTPSocket__leaveHttp(handle, is_ssl, leaving, restOfReadTaken, responseBytesWritten);
    detach();
    return true;
}

// The WebSocket's close handler runs right behind this, and ws.ts has to hear it before the socket's 'close'.
extern "C" NEVER_INLINE void Bun__NodeHTTPSocket__onWebSocketClosed(void* handle, bool ssl, bool sentEverything)
{
    BUN_REMOVABLE_DEFINITION(NodeHttp, Bun__NodeHTTPSocket__onWebSocketClosed);
    Bun__NodeHTTPSocket__forgetWebSocket(handle, ssl, sentEverything);
    auto* globalObject = Bun__NodeHTTPSocket__globalObject(handle, ssl);
    auto* context = globalObject->scriptExecutionContext();
    auto closeSilently = makeScopeExit([handle, ssl] { Bun__NodeHTTPSocket__onClose(handle, ssl, 0, false); });
    if (!context || globalObject->isShuttingDown()) {
        return;
    }
    context->postTask([handle, ssl, ifUnrun = WTF::move(closeSilently)](ScriptExecutionContext& context) mutable {
        ifUnrun.release();
        auto* globalObject = defaultGlobalObject(context.globalObject());
        Bun__NodeHTTPSocket__onClose(handle, ssl, 0, globalObject->scriptExecutionStatus(globalObject, globalObject) == ScriptExecutionStatus::Running);
    });
}

static JSNodeHTTPServerSocket* openServerSocket(us_socket_t* socket)
{
    auto* serverSocket = getNodeHTTPServerSocket(socket);
    return serverSocket && !serverSocket->isClosed() ? serverSocket : nullptr;
}

extern "C" bool Bun__NodeHTTP__startResponse(us_socket_t* socket, JSC::EncodedJSValue encodedResponse)
{
    auto* response = uncheckedDowncast<JSNodeHTTPResponse>(JSValue::decode(encodedResponse));
    auto* serverSocket = openServerSocket(socket);
    return serverSocket && serverSocket->startResponse(response->vm(), response);
}

// The functions below are InternalSocket::UwsHttp in src/uws_sys/socket.rs: what req.socket._handle asks of a connection that uWS owns.
extern "C" NEVER_INLINE void Bun__NodeHTTPServerSocket__write(us_socket_t* socket, const char* data, size_t length)
{
    BUN_REMOVABLE_DEFINITION(NodeHttp, Bun__NodeHTTPServerSocket__write);
    auto* serverSocket = openServerSocket(socket);
    if (!serverSocket || serverSocket->ended) {
        return;
    }
    serverSocket->flushResponseBytesAhead();
    // uWS buffers what the kernel doesn't take.
    reinterpret_cast<uWS::HttpResponse*>(socket)->writeRaw({ data, length });
    serverSocket->updateParked();
}

extern "C" NEVER_INLINE void Bun__NodeHTTPServerSocket__shutdown(us_socket_t* socket)
{
    BUN_REMOVABLE_DEFINITION(NodeHttp, Bun__NodeHTTPServerSocket__shutdown);
    auto* serverSocket = openServerSocket(socket);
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

extern "C" NEVER_INLINE void Bun__NodeHTTPServerSocket__close(us_socket_t* socket, int code)
{
    BUN_REMOVABLE_DEFINITION(NodeHttp, Bun__NodeHTTPServerSocket__close);
    auto* serverSocket = openServerSocket(socket);
    if (!serverSocket) {
        return;
    }
    if (code == LIBUS_SOCKET_CLOSE_CODE_CONNECTION_RESET) {
        us_socket_close(socket, LIBUS_SOCKET_CLOSE_CODE_CONNECTION_RESET, nullptr);
        return;
    }
    // destroySoon(), in the writable event that sent the bytes the FIN waited for. The response hears of it first.
    if (uws_res_close_behind_deferred_shutdown(socket)) {
        return;
    }
    serverSocket->close();
}

extern "C" NEVER_INLINE uint64_t Bun__NodeHTTPServerSocket__responseBytesWritten(us_socket_t* socket)
{
    BUN_REMOVABLE_DEFINITION(NodeHttp, Bun__NodeHTTPServerSocket__responseBytesWritten);
    auto* serverSocket = getNodeHTTPServerSocket(socket);
    auto* res = serverSocket ? serverSocket->currentResponse() : nullptr;
    return res ? Bun__NodeHTTPResponse_bytesWritten(res->wrapped()) : 0;
}

extern "C" NEVER_INLINE uint64_t Bun__NodeHTTPServerSocket__writeQueueSize(us_socket_t* socket)
{
    BUN_REMOVABLE_DEFINITION(NodeHttp, Bun__NodeHTTPServerSocket__writeQueueSize);
    auto* serverSocket = getNodeHTTPServerSocket(socket);
    auto* res = serverSocket ? serverSocket->currentResponse() : nullptr;
    uint64_t buffered = uws_res_buffered_amount(socket);
    // The response adds the tail that it still sends from the caller's buffer, and says 0 once it is complete.
    uint64_t ofResponse = res ? Bun__NodeHTTPResponse_bufferedAmount(res->wrapped()) : 0;
    return (ofResponse > buffered ? ofResponse : buffered) + us_socket_ssl_spill_pending(socket);
}

extern "C" NEVER_INLINE void Bun__NodeHTTPServerSocket__setReadsPaused(us_socket_t* socket, bool paused)
{
    BUN_REMOVABLE_DEFINITION(NodeHttp, Bun__NodeHTTPServerSocket__setReadsPaused);
    auto* serverSocket = openServerSocket(socket);
    if (!serverSocket) {
        return;
    }
    uws_res_set_reads_paused(socket, paused);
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

void JSNodeHTTPServerSocket::halfCloseAfterDrain()
{
    const bool peerEnded = uws_res_mark_half_closed(socket);
    halfClose();
    // Both sides have ended, so no later event would close the socket.
    if (peerEnded && !isClosed()) {
        close();
    }
}

// What src/uws_sys/http1/node.rs reports.
extern "C" void Bun__NodeHTTPServerSocket__onClose(JSNodeHTTPServerSocket* socket, int readError, bool peerEnded) { socket->onClose(readError, peerEnded); }
extern "C" void Bun__NodeHTTPServerSocket__onDrain(JSNodeHTTPServerSocket* socket) { socket->onDrain(); }
extern "C" void Bun__NodeHTTPServerSocket__onRawRead(JSNodeHTTPServerSocket* socket, const char* data, int length) { socket->onRawRead(data, length); }
extern "C" void Bun__NodeHTTPServerSocket__onReadParsed(JSNodeHTTPServerSocket* socket) { socket->onReadParsed(); }
extern "C" void Bun__NodeHTTPServerSocket__onParseFailed(JSNodeHTTPServerSocket* socket) { socket->detachParserIfDue(); }
extern "C" void Bun__NodeHTTPServerSocket__onUnheardRead(JSNodeHTTPServerSocket* socket) { socket->onUnheardRead(); }
extern "C" void Bun__NodeHTTPServerSocket__onUpgradeBodyEnded(JSNodeHTTPServerSocket* socket, const uint8_t* head, size_t length) { socket->onUpgradeBodyEnded({ head, length }); }
extern "C" void Bun__NodeHTTPServerSocket__onHandshake(JSNodeHTTPServerSocket* socket, int success, us_bun_verify_error_t verifyError) { socket->onHandshake(success, verifyError); }
extern "C" bool Bun__NodeHTTPServerSocket__onPeerEnded(JSNodeHTTPServerSocket* socket) { return socket->onPeerEnded(); }
extern "C" void Bun__NodeHTTPServerSocket__halfCloseAfterDrain(JSNodeHTTPServerSocket* socket) { socket->halfCloseAfterDrain(); }

// Returns the JSNodeHTTPServerSocket already attached to this raw socket, or
// creates (and attaches) one. Used for connections that have not produced a
// parsed request yet: the 'clientError' path and the connection-accept path.
extern "C" JSC::EncodedJSValue Bun__getOrCreateNodeHTTPServerSocket(bool isSSL, us_socket_t* us_socket, Zig::GlobalObject* globalObject, const void* socketHandlers)
{
    auto& vm = globalObject->vm();

    if (auto* existing = getNodeHTTPServerSocket(us_socket)) {
        return JSValue::encode(existing);
    }
    // socket without response because is not valid http
    JSNodeHTTPServerSocket* socket = JSNodeHTTPServerSocket::create(
        vm,
        globalObject->m_JSNodeHTTPServerSocketStructure.getInitializedOnMainThread(globalObject),
        us_socket,
        isSSL, nullptr);
    socketDataOf(us_socket) = socket;
    if (socket) {
        socket->strongThis.set(vm, socket);
        if (socketHandlers) {
            socket->m_socketHandle = Bun__NodeHTTPSocket__create(socketHandlers, us_socket, isSSL, isSSL && us_socket_rejects_unauthorized(us_socket));
            // node:net's accept path, which emits 'connection'. A listener can close the connection.
            Bun__NodeHTTPSocket__onOpen(socket->m_socketHandle, isSSL);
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
