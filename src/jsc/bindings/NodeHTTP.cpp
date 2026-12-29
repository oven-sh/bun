#include "root.h"
#include "JSDOMGlobalObjectInlines.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/GlobalObjectMethodTable.h>
#include "helpers.h"
#include "BunClientData.h"

#include <JavaScriptCore/AggregateError.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/JSFunction.h>
#include "HTTPLatin1String.h"
#include "_libusockets.h"
#include <bun-uws/src/App.h>
#include "GeneratedDomContext.h"
#include "AsyncContextFrame.h"
#include <JavaScriptCore/LazyPropertyInlines.h>
#include <JavaScriptCore/VMTrapsInlines.h>
#include "JSSocketAddressDTO.h"
#include "node/JSNodeHTTPServerSocket.h"
#include "node/JSNodeHTTPServerSocketPrototype.h"
#include "GeneratedHwExports.h"
#include "wtf/SIMDUTF.h"
namespace Bun {

using namespace JSC;
using namespace WebCore;
using namespace std::string_view_literals;

using RequestArguments = MarkedArgumentBufferWithSize<16>;

static JSString* jsStringFromUTF8(VM& vm, std::string_view text)
{
    return jsString(vm, String::fromUTF8ReplacingInvalidSequences({ reinterpret_cast<const Latin1Character*>(text.data()), text.length() }).releaseImpl());
}

extern "C" void Bun__NodeHTTPSocket__runHeldCheckpoint();

static constexpr uWS::NodeHttpSocketHooks nodeHttpSocketHooks = {
    .onClosed = [](void* socketData, int readError, bool peerEnded) { reinterpret_cast<JSNodeHTTPServerSocket*>(socketData)->onClose(readError, peerEnded); },
    .onDrain = [](void* socketData) { reinterpret_cast<JSNodeHTTPServerSocket*>(socketData)->onDrain(); },
    .onRawRead = [](void* socketData, const char* data, int length, bool holdsCheckpoint) { reinterpret_cast<JSNodeHTTPServerSocket*>(socketData)->onRawRead(data, length, holdsCheckpoint); },
    .runHeldCheckpoint = Bun__NodeHTTPSocket__runHeldCheckpoint,
    .onReadParsed = [](void* socketData) { reinterpret_cast<JSNodeHTTPServerSocket*>(socketData)->onReadParsed(); },
    .onParseFailed = [](void* socketData) { reinterpret_cast<JSNodeHTTPServerSocket*>(socketData)->detachParserIfDue(); },
    .onUnheardRead = [](void* socketData) { reinterpret_cast<JSNodeHTTPServerSocket*>(socketData)->onUnheardRead(); },
    .onUpgradeBodyEnded = [](void* socketData, const char* head, size_t headLength) { reinterpret_cast<JSNodeHTTPServerSocket*>(socketData)->onUpgradeBodyEnded({ reinterpret_cast<const uint8_t*>(head), headLength }); },
    .onHandshake = [](void* socketData, int success, us_bun_verify_error_t verifyError) { reinterpret_cast<JSNodeHTTPServerSocket*>(socketData)->onHandshake(success, verifyError); },
    .onPeerEnded = [](void* socketData) { return reinterpret_cast<JSNodeHTTPServerSocket*>(socketData)->onPeerEnded(); },
    .halfCloseAfterDrain = [](void* socketData) { reinterpret_cast<JSNodeHTTPServerSocket*>(socketData)->halfCloseAfterDrain(); },
};

extern "C" void NodeHTTP_assignOnNodeJSCompat(bool is_ssl, void* uws_app)
{
    if (is_ssl) {
        reinterpret_cast<uWS::TemplatedApp<true>*>(uws_app)->enableNodeHttpCompat(&nodeHttpSocketHooks);
    } else {
        reinterpret_cast<uWS::TemplatedApp<false>*>(uws_app)->enableNodeHttpCompat(&nodeHttpSocketHooks);
    }
}

extern "C" void NodeHTTP_setUsingCustomExpectHandler(const uws_any_app_t* app, bool value)
{
    if (app->ssl) {
        reinterpret_cast<uWS::TemplatedApp<true>*>(app->app)->setUsingCustomExpectHandler(value);
    } else {
        reinterpret_cast<uWS::TemplatedApp<false>*>(app->app)->setUsingCustomExpectHandler(value);
    }
}

extern "C" EncodedJSValue NodeHTTPResponse__createForJS(size_t any_server, JSC::JSGlobalObject* globalObject, bool* hasBody, bool* handsOffHead, uint32_t* dispatchBits, uWS::HttpRequest* request, int isSSL, void* response_ptr, bool isCurrent, void** nodeHttpResponsePtr);

template<bool isSSL>
static EncodedJSValue NodeHTTPServer__onRequest(
    size_t any_server,
    Zig::GlobalObject* globalObject,
    JSValue callback,
    JSValue methodString,
    uWS::HttpRequest* request,
    uWS::HttpResponse<isSSL>* response,
    void** nodeHttpResponsePtr)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSObject* callbackObject = uncheckedDowncast<JSObject>(callback);
    RequestArguments args;
    args.append(jsStringFromUTF8(vm, request->getFullUrl()));
    args.append(methodString.isUndefinedOrNull() ? jsStringFromUTF8(vm, request->getCaseSensitiveMethod()) : methodString);

    auto* httpResponseData = response->getHttpResponseData();
    // uWS has counted this request if it has to wait, and every request waits while one does.
    const bool isPipelinedDispatch = httpResponseData->nodeHttpQueuedPipelinedCount > 0;

    bool hasBody = false, handsOffHead = false;
    uint32_t dispatchBits = 0;
    JSNodeHTTPResponse* nodeHTTPResponseObject = uncheckedDowncast<JSNodeHTTPResponse>(JSValue::decode(NodeHTTPResponse__createForJS(any_server, globalObject, &hasBody, &handsOffHead, &dispatchBits, request, isSSL, response, !isPipelinedDispatch, nodeHttpResponsePtr)));

    args.append(jsNumber(dispatchBits));
    args.append(nodeHTTPResponseObject);
    args.append(jsBoolean(hasBody));

    auto* currentSocketDataPtr = reinterpret_cast<JSC::JSCell*>(httpResponseData->socketData);

    if (currentSocketDataPtr) {
        auto* thisSocket = uncheckedDowncast<JSNodeHTTPServerSocket>(currentSocketDataPtr);
        if (isPipelinedDispatch) {
            thisSocket->appendPipelinedResponse(vm, nodeHTTPResponseObject, httpResponseData->stateForRequest(request->isAncient()));
        } else {
            thisSocket->setCurrentResponse(vm, nodeHTTPResponseObject);
        }
        args.append(thisSocket);
        args.append(jsBoolean(false));
        if (thisSocket->m_duplex) {
            args.append(thisSocket->m_duplex.get());
        } else {
            args.append(jsUndefined());
        }
    } else {
        JSNodeHTTPServerSocket* socket = JSNodeHTTPServerSocket::create(vm, globalObject->m_JSNodeHTTPServerSocketStructure.getInitializedOnMainThread(globalObject), (us_socket_t*)response, isSSL, nodeHTTPResponseObject);

        socket->strongThis.set(vm, socket);

        response->getHttpResponseData()->socketData = socket;

        args.append(socket);
        args.append(jsBoolean(true));
        args.append(jsUndefined());
    }
    args.append(jsBoolean(request->isAncient()));

    // Pass pipelined data (head buffer) for Node.js compat (connect/upgrade events)
    if (auto head = request->getBytesAfterHead(); handsOffHead && !head.empty()) {
        JSC::JSUint8Array* headBuffer = WebCore::createBuffer(globalObject, std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(head.data()), head.size()));
        RETURN_IF_EXCEPTION(scope, {});
        args.append(headBuffer);
    } else {
        args.append(jsUndefined());
    }

    args.append(jsBoolean(isPipelinedDispatch));

    JSValue returnValue = AsyncContextFrame::profiledCall(globalObject, callbackObject, jsUndefined(), args);
    RETURN_IF_EXCEPTION(scope, {});

    return JSValue::encode(returnValue);
}

// Auto-header bits (kAutoHeader* in src/js/node/_http_server.ts - keep in
// sync). The JS side passes these instead of pushing the corresponding
// framework headers into the flat array, so the per-request cost is two
// integers instead of up to six string conversions.
static constexpr uint32_t kAutoHeaderDate = 1 << 0;
static constexpr uint32_t kAutoHeaderConnKeepAlive = 1 << 1;
static constexpr uint32_t kAutoHeaderConnClose = 1 << 2;
static constexpr uint32_t kAutoHeaderKeepAliveTimeout = 1 << 3;
// Node's _storeHeader emits chunked Transfer-Encoding after Connection/Keep-Alive, so it
// cannot ride in the flat array (written first). Carry as an auto-header bit, rendered last.
static constexpr uint32_t kAutoHeaderTransferEncodingChunked = 1 << 4;
// Bits 5 and 6, no header line: how JS framed the body, in uWS's numbering. 0 leaves it to uWS.
static constexpr uint32_t kAutoHeaderBodyShift = 5;

// "Date: <IMF-fixdate>\r\n", rebuilt at most once per second. Hand-rolled
// (not strftime) so the day/month names are locale-independent.
static std::string_view cachedDateHeaderLine()
{
    static thread_local time_t cachedSecond = 0;
    static thread_local char buf[48];
    static thread_local size_t len = 0;
    time_t now = time(nullptr);
    if (now != cachedSecond) {
        cachedSecond = now;
        struct tm t;
#ifdef _WIN32
        gmtime_s(&t, &now);
#else
        gmtime_r(&now, &t);
#endif
        static constexpr const char days[7][4] = { "Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat" };
        static constexpr const char months[12][4] = { "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec" };
        len = static_cast<size_t>(snprintf(buf, sizeof(buf), "Date: %s, %02d %s %04d %02d:%02d:%02d GMT\r\n",
            days[t.tm_wday], t.tm_mday, months[t.tm_mon], t.tm_year + 1900, t.tm_hour, t.tm_min, t.tm_sec));
    }
    return { buf, len };
}

// "Connection: keep-alive\r\nKeep-Alive: timeout=N\r\n" as one buffer write;
// N is a per-server constant, so cache the rendered blob by value.
static std::string_view keepAliveHeaderBlob(uint32_t timeoutSecs)
{
    static thread_local uint32_t cachedTimeout = ~0u;
    static thread_local char buf[64];
    static thread_local size_t len = 0;
    if (timeoutSecs != cachedTimeout) {
        cachedTimeout = timeoutSecs;
        len = static_cast<size_t>(snprintf(buf, sizeof(buf), "Connection: keep-alive\r\nKeep-Alive: timeout=%u\r\n", timeoutSecs));
    }
    return { buf, len };
}

static std::string_view autoConnectionHeaders(uint32_t autoHeaderBits, uint32_t keepAliveTimeoutSecs)
{
    if (autoHeaderBits & kAutoHeaderConnKeepAlive) {
        if (autoHeaderBits & kAutoHeaderKeepAliveTimeout)
            return keepAliveHeaderBlob(keepAliveTimeoutSecs);
        return "Connection: keep-alive\r\n"sv;
    }
    if (autoHeaderBits & kAutoHeaderConnClose)
        return "Connection: close\r\n"sv;
    return {};
}

// The status line and the header lines, without the empty line: uWS ends the section once it knows how the body is sent.
class ResponseHead {
public:
    using Data = uWS::HttpResponseData<false>;

    ALWAYS_INLINE ResponseHead(std::string_view status, uint32_t autoHeaderBits, uint32_t keepAliveTimeoutSecs)
        : m_status(status)
        , m_autoHeaderBits(autoHeaderBits)
        , m_keepAliveTimeoutSecs(keepAliveTimeoutSecs)
    {
        static_assert(Data::HTTP_BODY_UNTIL_CLOSE == 2 * Data::HTTP_BODY_CHUNKED && Data::HTTP_BODY_NONE == 3 * Data::HTTP_BODY_CHUNKED);
        // What JS decided replaces what the status says. 0 is undecided.
        uint32_t framing = ((autoHeaderBits >> kAutoHeaderBodyShift) & 3) * Data::HTTP_BODY_CHUNKED;
        if (!framing && uWS::isStatusWithoutBody(status))
            framing = Data::HTTP_BODY_NONE;
        if (framing)
            m_state |= framing | Data::HTTP_FRAMING_DECIDED;
    }

    // `pairs` is a flat [name, value, ...] array, so that a repeated name (Set-Cookie) gets one line per value. Returns false if it holds anything but resolved Latin-1 strings.
    ALWAYS_INLINE bool tryAddInPlace(JSC::JSArray* pairs)
    {
        unsigned length = pairs->length() & ~1u;
        for (unsigned i = 0; i < length; ++i) {
            JSValue value = pairs->tryGetIndexQuickly(i);
            if (!value || !value.isString())
                return false;
            const WTF::StringImpl* impl = asString(value)->tryGetValueImpl();
            if (!impl || !impl->is8Bit())
                return false;
            m_texts.append(viewOf(*impl));
        }
        return true;
    }

    // Can run JavaScript and throw.
    void add(JSC::JSGlobalObject* globalObject, JSValue headers)
    {
        auto* pairs = dynamicDowncast<JSC::JSArray>(headers);
        if (!pairs || tryAddInPlace(pairs))
            return;
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        m_texts.shrink(0);
        unsigned length = pairs->length() & ~1u;
        for (unsigned i = 0; i < length; ++i) {
            JSValue value = pairs->getIndex(globalObject, i);
            RETURN_IF_EXCEPTION(scope, void());
            String text = value.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, void());
            if (!text.is8Bit())
                text = String(byteCast<Latin1Character>(std::span(HTTPLatin1String(text).view())));
            m_texts.append(viewOf(*text.impl()));
            m_converted.append(WTF::move(text));
        }
    }

    // Once every header is added, and with no JavaScript between this and render(). Returns the size.
    ALWAYS_INLINE size_t measure()
    {
        size_t size = "HTTP/1.1 \r\n"sv.length() + m_status.length();
        for (size_t i = 0; i < m_texts.size(); i += 2) {
            switch (uWS::classifyResponseField(m_texts[i], m_texts[i + 1])) {
            case uWS::ResponseField::ContentLength:
                m_state |= Data::HTTP_WROTE_CONTENT_LENGTH_HEADER;
                break;
            case uWS::ResponseField::TransferEncoding:
                m_state |= Data::HTTP_WROTE_TRANSFER_ENCODING_HEADER;
                break;
            default:
                break;
            }
            size += m_texts[i].length() + m_texts[i + 1].length() + ": \r\n"sv.length();
        }
        if (m_autoHeaderBits & kAutoHeaderDate)
            m_date = cachedDateHeaderLine();
        m_connection = autoConnectionHeaders(m_autoHeaderBits, m_keepAliveTimeoutSecs);
        if (m_autoHeaderBits & kAutoHeaderTransferEncodingChunked)
            m_encoding = "Transfer-Encoding: chunked\r\n"sv;
        return size + m_date.length() + m_connection.length() + m_encoding.length();
    }

    // What HttpResponseData::state gains with this head. Valid after measure().
    uint32_t state() const { return m_state; }

    // Returns the end of what it wrote.
    ALWAYS_INLINE char* render(char* at) const
    {
        at = append(at, "HTTP/1.1 "sv);
        at = append(at, m_status);
        at = append(at, "\r\n"sv);
        for (size_t i = 0; i < m_texts.size(); i += 2) {
            at = append(at, m_texts[i]);
            at = append(at, ": "sv);
            at = append(at, m_texts[i + 1]);
            at = append(at, "\r\n"sv);
        }
        at = append(at, m_date);
        at = append(at, m_connection);
        return append(at, m_encoding);
    }

    static ALWAYS_INLINE char* append(char* at, std::string_view text)
    {
        if (!text.empty())
            memcpy(at, text.data(), text.length());
        return at + text.length();
    }

private:
    static ALWAYS_INLINE std::string_view viewOf(const WTF::StringImpl& impl)
    {
        auto span = impl.span8();
        return { reinterpret_cast<const char*>(span.data()), span.size() };
    }

    std::string_view m_status;
    uint32_t m_autoHeaderBits;
    uint32_t m_keepAliveTimeoutSecs;
    // ServerResponse decides the Date and Connection headers, so uWS adds none.
    uint32_t m_state { Data::HTTP_STATUS_CALLED | Data::HTTP_WROTE_DATE_HEADER | Data::HTTP_WROTE_CONNECTION_HEADER };
    std::string_view m_date;
    std::string_view m_connection;
    std::string_view m_encoding;
    WTF::Vector<std::string_view, 32> m_texts;
    WTF::Vector<String> m_converted;
};

enum class BodyPart : uint8_t { Whole,
    First };

template<BodyPart part, bool isSSL>
static bool tryWriteHeadAndBody(uWS::HttpResponse<isSSL>* response, std::string_view status, JSC::JSArray* pairs, uint32_t autoHeaderBits, uint32_t keepAliveTimeoutSecs, std::string_view body)
{
    using Data = uWS::HttpResponseData<isSSL>;
    ResponseHead head(status, autoHeaderBits, keepAliveTimeoutSecs);
    if (!head.tryAddInPlace(pairs))
        return false;
    size_t size = head.measure() + "\r\n"sv.length() + body.length();

    auto* httpResponseData = response->getHttpResponseData();
    uint32_t state = httpResponseData->state | head.state();
    constexpr uint32_t framedOtherwise = Data::HTTP_WRITE_CALLED | Data::HTTP_END_CALLED | Data::HTTP_CONNECTION_CLOSE | Data::HTTP_WROTE_TRANSFER_ENCODING_HEADER | Data::HTTP_ANCIENT_REQUEST
        | Data::HTTP_FRAMING_DECIDED | Data::HTTP_NODE_HAS_RESPONSE_TRAILERS;
    if ((state & framedOtherwise) || httpResponseData->offset)
        return false;
    // Without a Content-Length, the parts of a body are chunks.
    if constexpr (part == BodyPart::First) {
        if (!(state & Data::HTTP_WROTE_CONTENT_LENGTH_HEADER))
            return false;
        state |= Data::HTTP_WRITE_CALLED;
    }

    char digits[uWS::utils::U64_MAX_DIGITS];
    std::string_view contentLength;
    if (!(state & Data::HTTP_WROTE_CONTENT_LENGTH_HEADER)) {
        contentLength = { digits, static_cast<size_t>(uWS::utils::u64toa(body.length(), digits)) };
        size += "Content-Length: \r\n"sv.length() + contentLength.length();
    }

    char* at = response->uWS::template AsyncSocket<isSSL>::reserveInCorkBuffer(size);
    if (!at)
        return false;
    httpResponseData->state = state | Data::HTTP_WROTE_CONTENT_LENGTH_HEADER;
    response->setFraming(Data::HTTP_BODY_LENGTH);

    at = head.render(at);
    if (!contentLength.empty()) {
        at = ResponseHead::append(at, "Content-Length: "sv);
        at = ResponseHead::append(at, contentLength);
        at = ResponseHead::append(at, "\r\n"sv);
    }
    at = ResponseHead::append(at, "\r\n"sv);
    ResponseHead::append(at, body);
    if constexpr (part == BodyPart::First)
        response->resetTimeout();
    return true;
}

extern "C" bool NodeHTTPServer__bytesOfChunk(EncodedJSValue encodedChunk, const uint8_t** bytes, size_t* length)
{
    JSValue chunk = JSValue::decode(encodedChunk);
    std::span<const uint8_t> found;
    if (chunk.isString()) {
        const WTF::StringImpl* impl = asString(chunk)->tryGetValueImpl();
        if (!impl || !impl->is8Bit())
            return false;
        found = byteCast<uint8_t>(impl->span8());
        bool isAllASCII = found.size() < 64 ? WTF::charactersAreAllASCII(impl->span8()) : simdutf::validate_ascii(reinterpret_cast<const char*>(found.data()), found.size());
        if (!isAllASCII)
            return false;
    } else if (auto* view = dynamicDowncast<JSC::JSUint8Array>(chunk))
        found = view->span();
    else
        return false;
    if (found.empty())
        return false;
    *bytes = found.data();
    *length = found.size();
    return true;
}

template<BodyPart part>
static bool writeHeadAndBody(bool isSSL, void* response, const char* status, size_t statusLength, EncodedJSValue headers, uint32_t autoHeaderBits, uint32_t keepAliveTimeoutSecs, const char* body, size_t bodyLength)
{
    auto* pairs = dynamicDowncast<JSC::JSArray>(JSValue::decode(headers));
    if (!pairs)
        return false;
    std::string_view statusText(status, statusLength);
    std::string_view bodyText = bodyLength ? std::string_view(body, bodyLength) : std::string_view();
    if (isSSL)
        return tryWriteHeadAndBody<part, true>(reinterpret_cast<uWS::HttpResponse<true>*>(response), statusText, pairs, autoHeaderBits, keepAliveTimeoutSecs, bodyText);
    return tryWriteHeadAndBody<part, false>(reinterpret_cast<uWS::HttpResponse<false>*>(response), statusText, pairs, autoHeaderBits, keepAliveTimeoutSecs, bodyText);
}

extern "C" bool NodeHTTPServer__writeWholeResponse(bool isSSL, void* response, const char* status, size_t statusLength, EncodedJSValue headers, uint32_t autoHeaderBits, uint32_t keepAliveTimeoutSecs, const char* body, size_t bodyLength)
{
    return writeHeadAndBody<BodyPart::Whole>(isSSL, response, status, statusLength, headers, autoHeaderBits, keepAliveTimeoutSecs, body, bodyLength);
}

extern "C" bool NodeHTTPServer__writeFirstChunk(bool isSSL, void* response, const char* status, size_t statusLength, EncodedJSValue headers, uint32_t autoHeaderBits, uint32_t keepAliveTimeoutSecs, const char* body, size_t bodyLength)
{
    return writeHeadAndBody<BodyPart::First>(isSSL, response, status, statusLength, headers, autoHeaderBits, keepAliveTimeoutSecs, body, bodyLength);
}

template<bool isSSL>
static bool finishWholeResponse(uWS::HttpResponse<isSSL>* response, size_t bodyLength)
{
    response->finishResponseInCorkBuffer(bodyLength);
    return !us_socket_is_closed(reinterpret_cast<us_socket_t*>(response)) && !response->hasFullyDrained();
}

extern "C" bool NodeHTTPServer__finishWholeResponse(bool isSSL, void* response, size_t bodyLength)
{
    if (isSSL)
        return finishWholeResponse<true>(reinterpret_cast<uWS::HttpResponse<true>*>(response), bodyLength);
    return finishWholeResponse<false>(reinterpret_cast<uWS::HttpResponse<false>*>(response), bodyLength);
}

template<bool isSSL>
static void sendHead(uWS::HttpResponse<isSSL>* response, std::span<const char> head, uint32_t state)
{
    response->getHttpResponseData()->state |= state;
    response->uWS::template AsyncSocket<isSSL>::write(head.data(), head.size());
}

template<bool isSSL>
static void NodeHTTPServer__writeHead(
    JSC::JSGlobalObject* globalObject,
    const char* statusMessage,
    size_t statusMessageLength,
    JSValue headersObjectValue,
    uint32_t autoHeaderBits,
    uint32_t keepAliveTimeoutSecs,
    uWS::HttpResponse<isSSL>* response)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    ResponseHead head({ statusMessage, statusMessageLength }, autoHeaderBits, keepAliveTimeoutSecs);
    head.add(globalObject, headersObjectValue);
    RETURN_IF_EXCEPTION(scope, void());
    if (us_socket_is_closed(reinterpret_cast<us_socket_t*>(response)) || (response->getHttpResponseData()->state & ResponseHead::Data::HTTP_STATUS_CALLED)) [[unlikely]]
        return;
    size_t size = head.measure();

    if (!response->uWS::template AsyncSocket<isSSL>::isCorked() && response->getBufferedAmount() == 0) {
        response->uWS::template AsyncSocket<isSSL>::cork();
    }
    if (char* at = response->uWS::template AsyncSocket<isSSL>::reserveInCorkBuffer(size)) [[likely]] {
        response->getHttpResponseData()->state |= head.state();
        head.render(at);
        return;
    }
    WTF::Vector<char, 1024> rendered(size);
    head.render(rendered.mutableSpan().data());
    sendHead(response, rendered.span(), head.state());
}

// For a response that waits for the connection. Returns the `state` for NodeHTTPServer__sendHead().
extern "C" uint32_t NodeHTTPServer__renderHead(JSC::JSGlobalObject* globalObject, const char* status, size_t statusLength, EncodedJSValue headers, uint32_t autoHeaderBits, uint32_t keepAliveTimeoutSecs, void* bytes, char* (*reserve)(void* bytes, size_t))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    ResponseHead head({ status, statusLength }, autoHeaderBits, keepAliveTimeoutSecs);
    head.add(globalObject, JSValue::decode(headers));
    RETURN_IF_EXCEPTION(scope, 0);
    head.render(reserve(bytes, head.measure()));
    return head.state();
}

extern "C" void NodeHTTPServer__sendHead(bool isSSL, void* response, const char* head, size_t length, uint32_t state)
{
    if (isSSL)
        sendHead(reinterpret_cast<uWS::HttpResponse<true>*>(response), { head, length }, state);
    else
        sendHead(reinterpret_cast<uWS::HttpResponse<false>*>(response), { head, length }, state);
}

extern "C" void NodeHTTPServer__writeHead_http(
    JSC::JSGlobalObject* globalObject,
    const char* statusMessage,
    size_t statusMessageLength,
    JSValue headersObjectValue,
    uint32_t autoHeaderBits,
    uint32_t keepAliveTimeoutSecs,
    uWS::HttpResponse<false>* response)
{
    NodeHTTPServer__writeHead<false>(globalObject, statusMessage, statusMessageLength, headersObjectValue, autoHeaderBits, keepAliveTimeoutSecs, response);
}

extern "C" void NodeHTTPServer__writeHead_https(
    JSC::JSGlobalObject* globalObject,
    const char* statusMessage,
    size_t statusMessageLength,
    JSValue headersObjectValue,
    uint32_t autoHeaderBits,
    uint32_t keepAliveTimeoutSecs,
    uWS::HttpResponse<true>* response)
{
    NodeHTTPServer__writeHead<true>(globalObject, statusMessage, statusMessageLength, headersObjectValue, autoHeaderBits, keepAliveTimeoutSecs, response);
}

extern "C" EncodedJSValue NodeHTTPServer__onRequest_http(
    size_t any_server,
    Zig::GlobalObject* globalObject,
    EncodedJSValue callback,
    EncodedJSValue methodString,
    uWS::HttpRequest* request,
    uWS::HttpResponse<false>* response,
    void** nodeHttpResponsePtr)
{
    return NodeHTTPServer__onRequest<false>(
        any_server,
        globalObject,
        JSValue::decode(callback),
        JSValue::decode(methodString),
        request,
        response,
        nodeHttpResponsePtr);
}

extern "C" EncodedJSValue NodeHTTPServer__onRequest_https(
    size_t any_server,
    Zig::GlobalObject* globalObject,
    EncodedJSValue callback,
    EncodedJSValue methodString,
    uWS::HttpRequest* request,
    uWS::HttpResponse<true>* response,
    void** nodeHttpResponsePtr)
{
    return NodeHTTPServer__onRequest<true>(
        any_server,
        globalObject,
        JSValue::decode(callback),
        JSValue::decode(methodString),
        request,
        response,
        nodeHttpResponsePtr);
}

JSValue createNodeHTTPInternalBinding(Zig::GlobalObject* globalObject)
{
    auto* obj = constructEmptyObject(globalObject);
    VM& vm = globalObject->vm();
    obj->putDirectNativeFunction(
        vm, globalObject, JSC::PropertyName(JSC::Identifier::fromString(vm, "drainMicrotasks"_s)),
        0, Bun::Bindgen::Generated::HwExports::jsDrainMicrotasks, ImplementationVisibility::Public, Intrinsic::NoIntrinsic, 0);

    return obj;
}

} // namespace Bun
