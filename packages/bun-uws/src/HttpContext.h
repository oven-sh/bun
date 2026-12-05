// clang-format off
/*
 * Authored by Alex Hultman, 2018-2020.
 * Intellectual property of third-party.

 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at

 *     http://www.apache.org/licenses/LICENSE-2.0

 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

#pragma once

/* This class defines the main behavior of HTTP and emits various events */

#include "Loop.h"
#include "HttpContextData.h"
#include "HttpResponseData.h"
#include "AsyncSocket.h"
#include "SocketKinds.h"

#include <string>
#include <string_view>
#include "MoveOnlyFunction.h"
#include "HttpParser.h"
#include "Utilities.h"
#include <span>
#include <array>
#include <mutex>
#include <utility>
#include <openssl/ssl.h>


namespace uWS {

namespace detail {

template <typename T, typename... Args>
[[nodiscard]] constexpr auto makeArray(T&& el0, Args&&... values) noexcept {
    return std::array<std::decay_t<T>, 1 + sizeof...(Args)>{
        std::forward<T>(el0), std::forward<Args>(values)...
    };
}

static constexpr auto supportedHttpMethods = makeArray<std::string_view>(
    "ACL",
    "BIND",
    "CHECKOUT",
    "CONNECT",
    "COPY",
    "DELETE",
    "GET",
    "HEAD",
    "LINK",
    "LOCK",
    "M-SEARCH",
    "MERGE",
    "MKACTIVITY",
    "MKADDRESSBOOK",
    "MKCALENDAR",
    "MKCOL",
    "MOVE",
    "NOTIFY",
    "OPTIONS",
    "PATCH",
    "POST",
    "PROPFIND",
    "PROPPATCH",
    "PURGE",
    "PUT",
    "QUERY",
    "REBIND",
    "REPORT",
    "SEARCH",
    "SOURCE",
    "SUBSCRIBE",
    "TRACE",
    "UNBIND",
    "UNLINK",
    "UNLOCK",
    "UNSUBSCRIBE"
);

} // namespace detail

template<bool> struct HttpResponse;

/* Real heap-allocated owner of one HTTP server's socket group + router state.
 * Replaces the old reinterpret_cast over us_socket_context_t — `group.ext`
 * points back to `this` so socket handlers recover the typed context via
 * `(HttpContext<SSL>*) us_socket_group_ext(us_socket_group(s))`. */
template <bool SSL>
struct HttpContext {
    template<bool> friend struct TemplatedApp;
    template<bool> friend struct HttpResponse;
private:
    /* Embedded list-head for accepted sockets. The vtable is `httpVTable` below;
     * SSL_CTX comes from the listener, not from here. */
    us_socket_group_t group{};
    HttpContextData<SSL> data;

    /* Not constexpr — the ordinals are linked from `src/uws_sys/SocketKind.rs`
     * so a reorder there can't silently mis-route us. Only ever read
     * at runtime (listen/adopt). */
    static unsigned char socketKind() { return SSL ? US_SOCKET_KIND_UWS_HTTP_TLS : US_SOCKET_KIND_UWS_HTTP; }

public:
    /* Seconds a node:http connection stays open after a parse error whose 'clientError' listener kept the socket. */
    static constexpr uint8_t NODE_PARSE_ERROR_TIMEOUT_S = 10;

    /* Such a socket no longer has an HttpResponseData. */
    static bool isClosedOrUpgraded(us_socket_t *s) {
        return us_socket_is_closed(s) || us_socket_kind(s) != socketKind();
    }

    us_socket_group_t *getSocketGroup() {
        return &group;
    }

    HttpContextData<SSL> *getSocketContextData() {
        return &data;
    }

    static HttpContext<SSL> *fromSocket(us_socket_t *s) {
        return (HttpContext<SSL> *) us_socket_group_ext(us_socket_group(s));
    }

    static HttpContextData<SSL> *getSocketContextDataS(us_socket_t *s) {
        return &fromSocket(s)->data;
    }

private:
    /* From accept until the TLS handshake has to be done. */
    static constexpr unsigned int HANDSHAKE_TIMEOUT_SECONDS = 10;

    /* ── vtable handlers ─────────────────────────────────────────────────── */

    static void onHandshake(us_socket_t *s, int success, struct us_bun_verify_error_t verify_error, void * /*custom_data*/) {
        // if we are closing or already closed, we don't need to do anything
        if (!us_socket_is_closed(s)) {
            HttpContextData<SSL> *httpContextData = getSocketContextDataS(s);
            // Set per-socket authorization status
            auto *httpResponseData = reinterpret_cast<HttpResponseData<SSL> *>(us_socket_ext(s));
            auto tellNodeHttp = [&]() {
                if (httpResponseData->socketData) {
                    httpContextData->nodeHttpHooks->onHandshake(httpResponseData->socketData, success, verify_error);
                }
            };
            /* Opened already: this reports the failure of the established session, and usockets closes behind it. */
            if (httpResponseData->filteredOpen) {
                tellNodeHttp();
                return;
            }
            if (us_socket_rejects_unauthorized(s)) {
                if(!success || verify_error.error != 0) {
                    tellNodeHttp();
                    // we failed to handshake, close the socket
                    if (!us_socket_is_closed(s)) {
                        us_socket_close_now(s);
                    }
                    return;
                }
            }
            /* Any connected socket should timeout until it has a request */
            ((HttpResponse<SSL> *) s)->resetTimeout();

            /* Call filter */
            httpResponseData->filteredOpen = true;
            httpResponseData->isIdle = fromSocket(s)->isNodeHttp();
            for (auto &f : httpContextData->filterHandlers) {
                f((HttpResponse<SSL> *) s, 1);
            }

            /* Last: a 'secureConnection' listener can close the server, which closes the connections that count as idle. */
            if (!us_socket_is_closed(s)) {
                tellNodeHttp();
            }

            if (httpContextData->onHttp2 && !us_socket_is_closed(s) && us_socket_alpn_is_h2(s)) {
                httpContextData->onHttp2(httpContextData->http2Context, s, nullptr, 0, 0);
            }
        }
    }

    template <bool IsNodeHttp>
    static us_socket_t *onOpen(us_socket_t *s, int /*is_client*/, char * /*ip*/, int /*ip_length*/) {
        /* Init socket ext. IsNodeHttp contexts carry the bigger
         * HttpResponseData<SSL, true> block; the listen socket was sized for it
         * (see socketExtSize()) and this handler instantiation was installed by
         * enableNodeHttpCompat(). */
        if constexpr (IsNodeHttp) {
            new (us_socket_ext(s)) HttpResponseData<SSL, true>;
        } else {
            new (us_socket_ext(s)) HttpResponseData<SSL>;
        }
        HttpContextData<SSL> *httpContextData = getSocketContextDataS(s);

        /* Any connected socket should timeout until it has a request */
        ((HttpResponse<SSL> *) s)->setTimeout(httpContextData->idleTimeout);

        /* node:http compat: the headers/request timeout window opens at accept
         * (mirrors the parser-initialize timestamp in Node's ConnectionsList),
         * so a client that connects and never sends anything still expires. */
        if constexpr (IsNodeHttp) {
            ((HttpResponseData<SSL, true> *) us_socket_ext(s))->lastMessageStartMs = nodeCompatMonotonicMs();
        }

        /* A pause for backed-up responses, parked requests or an unread body lifts when response bytes
         * drain, and after a hangup they never do. Node.js destroys the socket on the failed write. */
        s->hangup_closes_unsent = 1;

        /* A peer FIN must not tear the connection down at the loop level:
         * onEnd() below decides whether to close right away (idle, or a
         * response the application is still producing) or to keep writing
         * response bytes already handed to uWS. Without this flag the loop
         * (and openssl.cpp us_internal_ssl_on_end for TLS) force-closes the
         * socket right after dispatching onEnd, discarding those bytes.
         * onEnd's defer and onWritable's close gate use hasFullyDrained(),
         * which accounts for the TLS ciphertext spill, so they are accurate
         * for both transports. */
        s->flags.allow_half_open = 1;

        /* onHandshake arms the idle timeout. node:https has the handshakeTimeout of its socket. */
        if constexpr (SSL) {
            us_socket_timeout(s, IsNodeHttp ? 0 : HANDSHAKE_TIMEOUT_SECONDS);
        }

        /* Call filter: accepted (both transports)... */
        ((AsyncSocketData<SSL> *) us_socket_ext(s))->filteredAccept = true;
        for (auto &f : httpContextData->filterHandlers) {
            f((HttpResponse<SSL> *) s, 2);
        }
        /* ...and open (TLS: once the handshake completes, in onHandshake) */
        if(!SSL) {
            ((AsyncSocketData<SSL> *) us_socket_ext(s))->filteredOpen = true;
            /* node:http: a connection that has received nothing is idle (nodejs/node 417aacbc365). */
            ((AsyncSocketData<SSL> *) us_socket_ext(s))->isIdle = IsNodeHttp;
            for (auto &f : httpContextData->filterHandlers) {
                f((HttpResponse<SSL> *) s, 1);
            }
        }

        return s;
    }

    /* The application still owes the response, or the rest of a body that it streams. */
    static bool isResponseUndetermined(uint32_t state) {
        return (state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING)
            && !(state & (HttpResponseData<SSL>::HTTP_END_CALLED | HttpResponseData<SSL>::HTTP_FIXED_LENGTH_FILE_BODY));
    }

    /* No close_notify, which says that the stream is whole, over a response that isn't finished or isn't sent. The second close drops what TLS still holds. */
    static us_socket_t *closeOverUnfinishedResponse(us_socket_t *s) {
        if (((HttpResponse<SSL> *) s)->isCloseDelimitedAndUnfinished()) {
            return us_socket_close(s, LIBUS_SOCKET_CLOSE_CODE_CONNECTION_RESET, nullptr);
        }
        us_socket_close(s, LIBUS_SOCKET_CLOSE_CODE_FAST_SHUTDOWN, nullptr);
        return us_socket_close(s, LIBUS_SOCKET_CLOSE_CODE_FAST_SHUTDOWN, nullptr);
    }

    /* Closes a socket that JavaScript destroyed during its parse. The bit goes first: a TLS socket with spilled ciphertext defers its own close, and a second close would drop the spill. */
    static void closeDestroyedNodeHttpSocket(us_socket_t *s, HttpResponseData<SSL> *httpResponseData) {
        httpResponseData->state &= ~HttpResponseData<SSL>::HTTP_NODE_CLOSE_AFTER_MESSAGE;
        httpResponseData->state |= HttpResponseData<SSL>::HTTP_NODE_PARSING_STOPPED;
        us_socket_close(s, LIBUS_SOCKET_CLOSE_CODE_FAST_SHUTDOWN, nullptr);
    }

    template <bool IsNodeHttp>
    static us_socket_t *onClose(us_socket_t *s, int code, void * /*reason*/) {
        ((AsyncSocket<SSL> *)s)->uncorkWithoutSending();

        /* Get socket ext */
        auto *httpResponseData = reinterpret_cast<HttpResponseData<SSL> *>(us_socket_ext(s));


        /* Call filter */
        HttpContextData<SSL> *httpContextData = getSocketContextDataS(s);

        /* No end of its own is left for the body of a Bun.serve CONNECT, or of a node:http Upgrade request that waits to leave HTTP. */
        /* Bun.serve ends it from onAborted, once that is set. */
        bool endBody = httpResponseData->isConnectRequest && !httpResponseData->onAborted;
        if constexpr (IsNodeHttp) endBody = (httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_LEAVE_AFTER_BODY) != 0;
        if (endBody && httpResponseData->inStream) {
            httpResponseData->inStream(reinterpret_cast<HttpResponse<SSL> *>(s), "", 0, true, httpResponseData->userData);
            httpResponseData->inStream = nullptr;
        }

        ((HttpResponse<SSL> *) s)->reportGone();

        if (httpResponseData->socketData) {
            /* Above FAST_SHUTDOWN the code is the error of the failed read (a peer RST). */
            int readError = code > LIBUS_SOCKET_CLOSE_CODE_FAST_SHUTDOWN ? code : 0;
            httpContextData->nodeHttpHooks->onClosed(httpResponseData->socketData, readError, (httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_PEER_ENDED) != 0);
        }
        ((HttpResponse<SSL> *) s)->abortRequest();

        /* A write from one of the callbacks corks again. */
        ((AsyncSocket<SSL> *)s)->uncorkWithoutSending();

        /* Destruct the type onOpen<IsNodeHttp> constructed */
        if constexpr (IsNodeHttp) {
            ((HttpResponseData<SSL, true> *) httpResponseData)->~HttpResponseData<SSL, true>();
        } else {
            httpResponseData->~HttpResponseData<SSL>();
        }

        return s;
    }

    /* http1: false with HTTP/2 attached: an HTTP/1.x client gets one 505. */
    static us_socket_t *rejectHttp1(us_socket_t *s) {
        static const char response[] = "HTTP/1.1 505 HTTP Version Not Supported\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
        us_socket_write(s, response, sizeof(response) - 1);
        us_socket_shutdown(s);
        return us_socket_close(s, 0, nullptr);
    }

    /* A TLS send that the kernel rejected ends the write side too, and the next writable event closes the socket.
     * Like Node, node:https still dispatches the requests that came with this read. */
    template <bool IsNodeHttp>
    static bool isShutDownByOwner(us_socket_t *s) {
        if constexpr (SSL && IsNodeHttp) {
            if (us_socket_rejected_send_error(s) && !(SSL_get_shutdown((const ssl_st *) us_socket_get_native_handle(s)) & SSL_SENT_SHUTDOWN)) {
                return false;
            }
        }
        return us_socket_is_shut_down(s);
    }

    /* Not for the body of an accepted Upgrade request: a socket that is shut down can't leave HTTP behind it. */
    static bool readsBodyBehindOwnFin(HttpResponseData<SSL> *httpResponseData) {
        return (httpResponseData->state & (HttpResponseData<SSL>::HTTP_NODE_HALF_CLOSED | HttpResponseData<SSL>::HTTP_NODE_LEAVE_AFTER_BODY)) == HttpResponseData<SSL>::HTTP_NODE_HALF_CLOSED
            && httpResponseData->inStream != nullptr;
    }

    template <bool IsNodeHttp>
    static us_socket_t *onData(us_socket_t *s, char *data, int length) {
        return parseRead<IsNodeHttp>(s, data, length);
    }

    /* node:http: parses what the program pushed and parseHeard() left for a time when no script is running. Returns false if the socket is no HTTP connection any more. */
    static bool parseParkedHeardBytes(us_socket_t *s) {
        auto *httpResponseData = reinterpret_cast<HttpResponseData<SSL> *>(us_socket_ext(s));
        if (httpResponseData->parkedRequestBytes.isEmpty()) [[likely]] {
            return true;
        }
        WTF::Vector<char> parked = std::exchange(httpResponseData->parkedRequestBytes, {});
        std::string padded = withReadPadding({parked.span().data(), parked.size()});
        parseRead<true>(s, padded.data() + LIBUS_RECV_BUFFER_PADDING, (int) parked.size(), true);
        return !isClosedOrUpgraded(s);
    }

    static std::string withReadPadding(std::string_view bytes) {
        std::string padded(bytes.length() + LIBUS_RECV_BUFFER_PADDING * 2, 0);
        memcpy(padded.data() + LIBUS_RECV_BUFFER_PADDING, bytes.data(), bytes.length());
        return padded;
    }

    static void parkHeardBytes(us_socket_t *s, const char *data, size_t length) {
        auto *httpResponseData = reinterpret_cast<HttpResponseData<SSL> *>(us_socket_ext(s));
        httpResponseData->parkedRequestBytes.append(std::span<const char>(data, length));
        httpResponseData->isIdle = false;
        us_socket_request_writable(s);
    }

    template <bool IsNodeHttp>
    static us_socket_t *parseRead(us_socket_t *s, char *data, int length, bool isHeard = false, bool isUnderScript = false) {
        // total overhead is about 210k down to 180k
        // ~210k req/sec is the original perf with write in data
        // ~200k req/sec is with cork and formatting
        // ~190k req/sec is with http parsing
        // ~180k - 190k req/sec is with varying routing

        HttpContextData<SSL> *httpContextData = getSocketContextDataS(s);
        HttpResponseData<SSL> *httpResponseData = (HttpResponseData<SSL> *) us_socket_ext(s);

        if constexpr (IsNodeHttp) {
            ((HttpResponseData<SSL, true> *) httpResponseData)->bytesRead += isHeard ? 0 : (unsigned int) length;
            /* The FIN waited for the response, so the kernel can still hold its end. A timeout that closes under these bytes resets it. */
            constexpr uint32_t finFollowedDrain = HttpResponseData<SSL>::HTTP_NODE_SHUTDOWN_AFTER_DRAIN | HttpResponseData<SSL>::HTTP_NODE_HALF_CLOSED;
            if ((httpResponseData->state & finFollowedDrain) == finFollowedDrain && httpResponseData->socketData) [[unlikely]] {
                httpContextData->nodeHttpHooks->onUnheardRead(httpResponseData->socketData);
                if (us_socket_is_closed(s)) {
                    return s;
                }
            }
        }

        /* Do not accept any data while in shutdown state. node:http is half-open: the socket of 'connect' or 'upgrade' and the body of the request in flight still read after socket.end(). */
        if (us_socket_is_shut_down((us_socket_t *) s) && !(IsNodeHttp && httpResponseData->isParserDetached()) && !readsBodyBehindOwnFin(httpResponseData)) {
            return s;
        }

        /* HTTP/2: a cleartext connection that opens with the prior-knowledge
         * preface (RFC 9113 §3.3) moves to the Http2Context before the
         * HTTP/1 parser ever sees "PRI * HTTP/2.0". Decided on the first
         * bytes; a read too short to decide (< 4 bytes of matching prefix) is
         * held back and counted in h2PrefaceMatched until one can. */
        std::string replay;
        if constexpr (!SSL && !IsNodeHttp) {
            unsigned char matched = httpResponseData->h2PrefaceMatched;
            if (httpContextData->onHttp2 && matched != HttpResponseData<SSL>::PROTOCOL_DECIDED) {
                static const char preface[] = "PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n";
                unsigned int n = (unsigned int) length < 24u - matched ? (unsigned int) length : 24u - matched;
                bool isPrefix = memcmp(data, preface + matched, n) == 0;
                if (isPrefix && matched + n >= 4) {
                    return httpContextData->onHttp2(httpContextData->http2Context, s, data, length, matched);
                }
                if (isPrefix) {
                    httpResponseData->h2PrefaceMatched = (unsigned char) (matched + n);
                    return s;
                }
                httpResponseData->h2PrefaceMatched = HttpResponseData<SSL>::PROTOCOL_DECIDED;
                if (!httpContextData->allowHttp1) {
                    return rejectHttp1(s);
                }
                if (matched) {
                    /* Not HTTP/2 after all: give the HTTP/1 parser the bytes we held back. */
                    replay.reserve(matched + (size_t) length);
                    replay.append(preface, matched);
                    replay.append(data, (size_t) length);
                    data = replay.data();
                    length += matched;
                }
            }
        }
        if constexpr (SSL && !IsNodeHttp) {
            if (httpContextData->onHttp2 && httpResponseData->h2PrefaceMatched != HttpResponseData<SSL>::PROTOCOL_DECIDED) {
                httpResponseData->h2PrefaceMatched = HttpResponseData<SSL>::PROTOCOL_DECIDED;
                if (!httpContextData->allowHttp1) {
                    return rejectHttp1(s);
                }
            }
        }

        if constexpr (IsNodeHttp) {
            if ((httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_RAW_READS) && httpResponseData->socketData && !isHeard) [[unlikely]] {
                typename HttpContextData<SSL>::RawRead rawRead{s, data, length, httpContextData->rawRead};
                httpContextData->rawRead = &rawRead;
                httpContextData->nodeHttpHooks->onRawRead(httpResponseData->socketData, data, length);
                httpContextData->rawRead = rawRead.outer;
                /* That ran JavaScript: a closed or upgraded socket no longer has an HttpResponseData. */
                if (rawRead.isParsed) {
                    if (rawRead.left == 0 || us_socket_is_closed(s)) {
                        return s;
                    }
                    data += length - rawRead.left;
                    length = rawRead.left;
                    if (us_socket_kind(s) != socketKind()) {
                        return us_socket_is_shut_down(s) ? s : us_dispatch_data(s, data, length);
                    }
                    if (us_socket_is_shut_down(s) && !httpResponseData->isParserDetached()) {
                        return s;
                    }
                } else if (isClosedOrUpgraded(s)) {
                    return s;
                } else {
                    ((HttpResponseData<SSL, true> *) httpResponseData)->bytesParsedAhead += (unsigned int) (length - std::min(rawRead.heard, length));
                }
            }
            if (!isHeard && !parseParkedHeardBytes(s)) [[unlikely]] {
                return us_socket_is_closed(s) || us_socket_is_shut_down(s) ? s : us_dispatch_data(s, data, length);
            }
        }

        /* node:http compat: HTTP parsing stopped on this connection (a parse error
         * was already delivered to 'clientError', or the JS layer freed the
         * parser); ignore further request bytes. */
        if constexpr (IsNodeHttp) {
            if (httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_PARSING_STOPPED) {
                /* Like llhttp, a failed parser reports its error again for every read a 'clientError' listener lets through. */
                HttpParserError parseError = ((HttpResponseData<SSL, true> *) httpResponseData)->parseError;
                if (parseError != HTTP_PARSER_ERROR_NONE && httpContextData->onClientError && !httpResponseData->isParserDetached()) {
                    httpContextData->onClientError(SSL, s, parseError, data, length);
                }
                return s;
            }
        }
        if constexpr (!IsNodeHttp) {
            httpResponseData->state &= ~HttpResponseData<SSL>::HTTP_PEER_SENT_ALL;
        }
        /* Nor is anything parsed behind a complete response that closes the connection, while that response drains (onWritable closes then). */
        if (httpResponseData->isDrainingBeforeClose() && !httpResponseData->isConnectRequest) [[unlikely]] {
            return s;
        }

        /* Cork this socket */
        ((AsyncSocket<SSL> *) s)->cork();

        /* Mark that we are inside the parser now */
        typename HttpContextData<SSL>::Parse thisParse{s, httpContextData->parsing, data + length, false, isUnderScript};
        httpContextData->parsing = &thisParse;
        const bool wasIdle = httpResponseData->isIdle;
        httpResponseData->isIdle = false;

        /* Bun.serve: a connection has one response slot. While it's taken, the parser parks the next request instead of parsing it. */
        if constexpr (!IsNodeHttp) {
            httpResponseData->updateParkAtNextBoundary();
        } else {
            httpResponseData->parkAtNextBoundary = false;
        }

        /* node:http compat: maintain the headers/request timeout window (see
         * the two handlers and the post-parse check). */
        constexpr bool trackNodeHttpTimings = IsNodeHttp;

        /* node:http answers a request without Host itself, in its turn, like Node's parserOnIncoming. */
        const http1::Options options = {httpContextData->maxHeaderSize, httpContextData->maxHeadersCount, !IsNodeHttp,
            httpContextData->flags.useInsecureHTTPParser, httpContextData->flags.useLenientTransferEncoding};

        http1::Socket socket = {httpResponseData, s, [](void *s, const http1::Request *parsed) -> void * {

            HttpRequest request(parsed), *httpRequest = &request;
            HttpContextData<SSL> *httpContextData = getSocketContextDataS((us_socket_t *) s);
            HttpResponseData<SSL> *httpResponseData = (HttpResponseData<SSL> *) us_socket_ext((us_socket_t *) s);

            /* node:http parses on behind a complete response that closes the connection, like llhttp, and stops at the next request. */
            if constexpr (IsNodeHttp) {
                /* The HTTP part of this read ends with the body of an Upgrade request, so what waits for that end runs ahead of it. */
                if ((httpResponseData->state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING) && httpResponseData->socketData && httpRequest->isUpgradeWithBody()) [[unlikely]] {
                    httpResponseData->state &= ~HttpResponseData<SSL>::HTTP_NODE_NOTIFY_READ_PARSED;
                    httpContextData->nodeHttpHooks->onReadParsed(httpResponseData->socketData);
                    if (isClosedOrUpgraded((us_socket_t *) s) || isShutDownByOwner<IsNodeHttp>((us_socket_t *) s)) {
                        return nullptr;
                    }
                }
                if (httpResponseData->isDrainingBeforeClose()) [[unlikely]] {
                    return stopBehindClosingResponse((us_socket_t *) s, httpResponseData);
                }
                /* TLS holds the FIN of socket.end() back behind unsent ciphertext. As behind the FIN, no request follows: no onWritable would end its pause. */
                if ((httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_HALF_CLOSED) && !us_socket_is_shut_down((us_socket_t *) s)) [[unlikely]] {
                    httpResponseData->state |= HttpResponseData<SSL>::HTTP_NODE_PARSING_STOPPED;
                    ((HttpResponseData<SSL, true> *) httpResponseData)->lastMessageStartMs = 0;
                    httpResponseData->isIdle = !(httpResponseData->state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING) && httpResponseData->nodeHttpQueuedPipelinedCount == 0;
                    return stopBehindClosingResponse((us_socket_t *) s, httpResponseData);
                }
            }

            /* Every request starts from the server's idle timeout. */
            /* Warning: if we are in shutdown state, resetting the timer is a security issue! */
            ((HttpResponse<SSL> *) s)->setTimeout(httpContextData->idleTimeout);

            /* node:http compat: the JS layer stopped HTTP processing on this
             * connection (the user emitted 'close' on the socket - Node frees
             * the parser there); abandon the rest of the buffer. */
            if constexpr (IsNodeHttp) {
                if (httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_PARSING_STOPPED) {
                    return nullptr;
                }
            }

            /* node:http compat: the request head has been fully parsed, so only
             * requestTimeout (not headersTimeout) applies from here on. A
             * pipelined request whose head sits mid-buffer never went through
             * onData with an idle connection, so open its window here too. */
            if constexpr (IsNodeHttp) {
                auto *nodeHttpResponseData = (HttpResponseData<SSL, true> *) httpResponseData;
                if (nodeHttpResponseData->lastMessageStartMs == 0) {
                    nodeHttpResponseData->lastMessageStartMs = nodeCompatMonotonicMs();
                }
                nodeHttpResponseData->headersCompleted = true;
            }

            bool isResponseOwed = httpResponseData->state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING;
            if constexpr (IsNodeHttp) {
                /* A response that has ended keeps the connection until onWritable has told it that its bytes are out. */
                isResponseOwed = isResponseOwed || httpResponseData->nodeHttpQueuedPipelinedCount > 0 || httpResponseData->onWritable != nullptr;
                /* Node's flood prevention. The rest of this read is still parsed: the pause holds from the next read until onWritable has sent these bytes, or the tail of a res.write(). */
                if (((AsyncSocket<SSL> *) s)->getBufferedAmount() > 0 || httpResponseData->onWritable != nullptr) [[unlikely]] {
                    ((HttpResponse<SSL> *) s)->pauseReads(HttpResponseData<SSL>::READ_PAUSE_FLOOD);
                }
            }
            if (isResponseOwed) [[unlikely]] {
                if constexpr (!IsNodeHttp) {
                    /* The parser parks a request that arrives while a response is pending, so this
                     * only guards against interleaved responses. Responses that completed earlier in
                     * this read can still sit in the cork buffer. close() sends them first. */
                    ASSERT_NOT_REACHED();
                    ((AsyncSocket<SSL> *) s)->close();
                    return nullptr;
                } else {
                    /* Like Node, the request is dispatched now. The state stays with the response in flight, and this one holds what it writes until its turn. */
                    httpResponseData->nodeHttpQueuedPipelinedCount++;
                    httpResponseData->isIdle = false;
                }
            } else {
                [[maybe_unused]] const bool isFirstRequest = !(httpResponseData->state & HttpResponseData<SSL>::HTTP_STATUS_CALLED);
                httpResponseData->beginResponse(httpResponseData->stateForRequest(httpRequest->isAncient()));

                httpResponseData->requestBodyBudget = UINT64_MAX;
                if (declaresBodyOverLimit(httpRequest->getContentLength(), httpContextData->maxRequestBodySize)) [[unlikely]] {
                    httpResponseData->state |= HttpResponseData<SSL>::HTTP_REQUEST_BODY_TOO_LARGE;
                }

                /* The parser treats everything after a CONNECT as tunnel data, and Bun.serve has no tunnel to give it to. A stopped server takes no request behind this one. */
                if constexpr (!IsNodeHttp) {
                    if (httpResponseData->isConnectRequest || (httpResponseData->state & HttpResponseData<SSL>::HTTP_CLOSE_WHEN_IDLE)) [[unlikely]] {
                        httpResponseData->state |= HttpResponseData<SSL>::HTTP_CONNECTION_CLOSE;
                    }
                    if (isFirstRequest && httpResponseData->sawConnectionClose && !httpResponseData->isConnectRequest) [[unlikely]] {
                        httpResponseData->state |= HttpResponseData<SSL>::HTTP_ONLY_REQUEST | (httpRequest->endsWithRead() ? HttpResponseData<SSL>::HTTP_PEER_SENT_ALL : 0);
                    }
                }

                /* Per-response trailer fields must not leak into the next response
                 * on this keep-alive connection (the flag itself was cleared above). */
                if constexpr (IsNodeHttp) {
                    ((HttpResponseData<SSL, true> *) httpResponseData)->nodeHttpResponseTrailers.clear();
                }
            }

            /* Bun.serve: every request of this read is dispatched corked, not only
             * the first. A response to an earlier request can release the cork
             * taken above (a response that JavaScript produced, a body larger
             * than the cork buffer, the sendfile path). The handler writes the
             * status line, each header and the body as separate writes, and
             * without the cork each of them is one send(). node:http corks in its
             * own write calls. */
            if constexpr (!IsNodeHttp) {
                ((AsyncSocket<SSL> *) s)->cork();
            }

            /* Route the method and URL */
            httpContextData->router.getUserData() = {(HttpResponse<SSL> *) s, httpRequest};
            std::string_view path = httpRequest->getUrlForRouting();
            if constexpr (IsNodeHttp) {
                /* `CONNECT ?x`. The answer below would not wait for the responses ahead of it. */
                if (path.empty()) {
                    path = "/";
                }
            }
            if (!httpContextData->router.route(httpRequest->getCaseSensitiveMethod(), path)) {
                /* Same answers as HTTP/2 and HTTP/3. No handler reads this request's body, so the connection closes after the response. */
                bool knownMethod = isKnownMethod(httpRequest->getCaseSensitiveMethod());
                ((HttpResponse<SSL> *) s)->writeStatus(knownMethod ? "404 Not Found" : "501 Not Implemented")->end({}, true);
            }

            /* We differ between closed and upgraded below */
            if (isClosedOrUpgraded((us_socket_t *) s)) {
                return nullptr;
            }

            /* We absolutely have to terminate parsing if shutdown */
            if (isShutDownByOwner<IsNodeHttp>((us_socket_t *) s) && !readsBodyBehindOwnFin(httpResponseData)) {
                return nullptr;
            }

            /* Returning from a request handler without responding or attaching an onAborted handler is ill-use */
            if (!((HttpResponse<SSL> *) s)->hasResponded() && !httpResponseData->onAborted && !httpResponseData->socketData) {
                std::terminate();
            }

            /* If we have not responded and we have a data handler, we need to timeout to enfore client sending the data */
            if (!((HttpResponse<SSL> *) s)->hasResponded() && httpResponseData->inStream) {
                ((HttpResponse<SSL> *) s)->resetTimeout();
            }

            if constexpr (!IsNodeHttp) {
                if (httpResponseData->isDrainingBeforeClose()) [[unlikely]] {
                    return stopBehindClosingResponse((us_socket_t *) s, httpResponseData);
                }
            }

            /* Continue parsing */
            return s;

        }, [](void *user, http1::Bytes data, bool fin) -> void * {

            HttpContextData<SSL> *httpContextData = getSocketContextDataS((us_socket_t *) user);
            HttpResponseData<SSL> *httpResponseData = (HttpResponseData<SSL> *) us_socket_ext((us_socket_t *) user);

            /* node:http: the body of an accepted Upgrade request is complete. Once the request has this chunk, the connection leaves HTTP. */
            bool leaveAfterThisChunk = false;
            if constexpr (IsNodeHttp) {
                leaveAfterThisChunk = fin && (httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_LEAVE_AFTER_BODY);
            }

            /* node:http compat: the request message (head + body) has been fully
             * received - the connection is idle for the headers/request timeout
             * sweeps until the next message starts. */
            if constexpr (IsNodeHttp) {
                if (fin) {
                    auto *nodeHttpResponseData = (HttpResponseData<SSL, true> *) httpResponseData;
                    nodeHttpResponseData->lastMessageStartMs = 0;
                    nodeHttpResponseData->headersCompleted = false;
                    nodeHttpResponseData->requestTimeoutReported = false;
                    /* The response ended before this body did: markDone() marked the connection idle, and the read of the rest of the body cleared that. */
                    if (!leaveAfterThisChunk && !(httpResponseData->state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING)
                        && httpResponseData->nodeHttpQueuedPipelinedCount == 0) {
                        httpResponseData->isIdle = true;
                    }
                }
            }

            if constexpr (!IsNodeHttp) {
                if (fin && data.length && (httpResponseData->state & HttpResponseData<SSL>::HTTP_ONLY_REQUEST) && data.data + data.length == httpContextData->parsing->endOfRead) [[unlikely]] {
                    httpResponseData->state |= HttpResponseData<SSL>::HTTP_PEER_SENT_ALL;
                }
            }

            if (leaveAfterThisChunk) {
                httpResponseData->state &= ~HttpResponseData<SSL>::HTTP_NODE_LEAVE_AFTER_BODY;
            }
            /* We always get an empty chunk even if there is no data */
            if (httpResponseData->inStream) {
                if (data.length > httpResponseData->requestBodyBudget) [[unlikely]] {
                    ((HttpResponse<SSL> *) user)->refuseRequestBody();
                    return us_socket_is_closed((us_socket_t *) user) ? nullptr : stopBehindClosingResponse((us_socket_t *) user, httpResponseData);
                }
                httpResponseData->requestBodyBudget -= data.length;

                /* Todo: can this handle timeout for non-post as well? */
                if (fin) {
                    /* If we just got the last chunk (or empty chunk), disable timeout. Keep it while a Bun.serve response write is blocked. */
                    if (!IsNodeHttp && ((struct us_socket_t *) user)->flags.last_write_failed) [[unlikely]] {
                        ((HttpResponse<SSL> *) user)->resetTimeout();
                    } else {
                        us_socket_timeout((struct us_socket_t *) user, 0);
                    }
                } else {
                    /* We still have some more data coming in later, so reset timeout */
                    /* Only reset timeout if we got enough bytes (16kb/sec) since last time we reset here */
                    httpResponseData->received_bytes_per_timeout += (unsigned int) data.length;
                    if (httpResponseData->received_bytes_per_timeout >= HTTP_MIN_THROUGHPUT_BYTES_PER_SECOND * httpResponseData->idleTimeout) {
                        ((HttpResponse<SSL> *) user)->resetTimeout();
                        httpResponseData->received_bytes_per_timeout = 0;
                    }
                }

                /* We might respond in the handler, so do not change timeout after this */
                httpResponseData->inStream(static_cast<HttpResponse<SSL>*>(user), data.data, data.length, fin, httpResponseData->userData);

                /* The body handler can upgrade too (ws.handleUpgrade in req 'end'). */
                if (isClosedOrUpgraded((struct us_socket_t *) user)) {
                    return nullptr;
                }

                /* We absolutely have to terminate parsing if shutdown */
                if (isShutDownByOwner<IsNodeHttp>((us_socket_t *) user) && (fin || !readsBodyBehindOwnFin(httpResponseData))) {
                    if constexpr (IsNodeHttp) {
                        if (fin) {
                            httpResponseData->inStream = nullptr;
                        }
                    }
                    return nullptr;
                }

                /* If we were given the last data chunk, reset data handler to ensure following
                 * requests on the same socket won't trigger any previously registered behavior */
                if (fin) {
                    httpResponseData->inStream = nullptr;
                }
            }
            /* JavaScript destroyed this socket earlier in this read: its message is delivered, so close before the next request is parsed. */
            if constexpr (IsNodeHttp) {
                if (fin && !us_socket_is_closed((us_socket_t *) user)
                    && (httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_CLOSE_AFTER_MESSAGE)) {
                    closeDestroyedNodeHttpSocket((us_socket_t *) user, httpResponseData);
                    return nullptr;
                }
            }
            if constexpr (IsNodeHttp) {
                if (leaveAfterThisChunk && httpResponseData->socketData) {
                    httpContextData->nodeHttpHooks->onUpgradeBodyEnded(httpResponseData->socketData);
                    if (isClosedOrUpgraded((struct us_socket_t *) user)) {
                        return nullptr;
                    }
                    /* A socket whose write side is shut down stays, with its parser detached. The rest of this read isn't HTTP either. */
                    ((AsyncSocket<SSL> *) user)->uncork();
                    return nullptr;
                }
            }
            /* Every request gets a fin, with or without a body. The handler can complete the response from this callback. */
            if constexpr (!IsNodeHttp) {
                if (httpResponseData->isDrainingBeforeClose()) [[unlikely]] {
                    return stopBehindClosingResponse((us_socket_t *) user, httpResponseData);
                }
                if (fin) {
                    httpResponseData->updateParkAtNextBoundary();
                }
            } else {
                httpResponseData->parkAtNextBoundary = fin && httpContextData->parsing->isUnderScript;
            }
            return user;
        }};

        auto result = (IsNodeHttp ? http1::Bun__RequestParser__readForNode : http1::Bun__RequestParser__read)(&socket, data, (size_t) length, &options);

        if (result.isParked) [[unlikely]] {
            if constexpr (!IsNodeHttp) {
                httpResponseData->parkRequestBytes(data + result.consumed, (unsigned int) ((size_t) length - result.consumed));
            } else if (auto *rawRead = httpContextData->rawRead; rawRead && rawRead->data == data) {
                rawRead->left = (int) ((size_t) length - result.consumed);
            } else {
                parkHeardBytes(s, data + result.consumed, (size_t) length - result.consumed);
            }
        }

        /* Mark that we are no longer parsing Http */
        httpContextData->parsing = thisParse.outer;
        if (result.error) {
            /* node:http compat: parse errors surface as the server's 'clientError'
             * event and the JS layer (the user's listener or the default handler)
             * decides whether to write an error response and when to tear the
             * connection down, exactly like Node. The native layer only stops
             * parsing further requests on this connection. */
            if (IsNodeHttp && httpContextData->onClientError) {
                httpResponseData->state |= HttpResponseData<SSL>::HTTP_NODE_PARSING_STOPPED;
                ((HttpResponseData<SSL, true> *) httpResponseData)->parseError = result.error;
                httpContextData->onClientError(SSL, s, result.error, data, length);
                if (!isClosedOrUpgraded(s) && httpResponseData->socketData) {
                    httpContextData->nodeHttpHooks->onParseFailed(httpResponseData->socketData);
                }
                if (!isClosedOrUpgraded(s)) {
                    /* JavaScript destroyed the socket earlier in this read: run the deferred close now. */
                    if (httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_CLOSE_AFTER_MESSAGE) {
                        closeDestroyedNodeHttpSocket(s, httpResponseData);
                        return s;
                    }
                    /* The listener kept the socket. No request can follow, so unless a response still owns the connection only this timer closes it. */
                    if (!(httpResponseData->state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING) && httpResponseData->nodeHttpQueuedPipelinedCount == 0) {
                        ((HttpResponse<SSL> *) s)->setTimeout(NODE_PARSE_ERROR_TIMEOUT_S);
                    }
                }
                /* Flush anything the 'clientError' handler wrote (uncorking a
                 * closed socket is a no-op). */
                ((AsyncSocket<SSL> *) s)->uncork();
                /* A close that was deferred to the after-parse gate must still run when the parse ends in an error. */
                if (!isClosedOrUpgraded(s) && !us_socket_is_shut_down(s)) {
                    ((HttpResponse<SSL> *) s)->closeIfDoneAndMarked(httpResponseData);
                }
                return s;
            }
            if(httpContextData->onClientError) {
                httpContextData->onClientError(SSL, s, result.error, data, length);
            }
            /* The error response below bypasses the cork buffer. Responses to
             * valid requests earlier in this read can still sit there, so send
             * them first. */
            ((AsyncSocket<SSL> *) s)->uncork();
            /* For errors, we only deliver them "at most once". We don't care if they get halfways delivered or not. */
            us_socket_write(s, result.errorResponse.data, (int) result.errorResponse.length);
            /* Close any socket on HTTP errors */
            constexpr uint32_t halfSent = HttpResponseData<SSL>::HTTP_STATUS_CALLED | HttpResponseData<SSL>::HTTP_RESPONSE_PENDING;
            if (SSL && !us_socket_is_closed(s) && ((httpResponseData->state & halfSent) == halfSent || ((AsyncSocket<SSL> *) s)->getBufferedAmount())) {
                ((AsyncSocket<SSL> *) s)->close(true);
            } else {
                ((HttpResponse<SSL> *) s)->closeAfterLastByte();
            }
        }

        /* The answer to the data of a tunnel does not stop the parser. */
        void *returnedData = result.isStopped || isClosedOrUpgraded(s) ? nullptr : s;

        /* JavaScript destroyed the socket and its message did not complete in this read: close now, unless the read made this socket a WebSocket. */
        if constexpr (IsNodeHttp) {
            if (!isClosedOrUpgraded(s)
                && (httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_CLOSE_AFTER_MESSAGE)) {
                closeDestroyedNodeHttpSocket(s, httpResponseData);
                returnedData = nullptr;
            }
        }

        /* We need to uncork in all cases, except for nullptr (closed socket, or upgraded socket) */
        if (returnedData != nullptr) {
            if constexpr (IsNodeHttp) {
                if (httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_NOTIFY_READ_PARSED) {
                    httpResponseData->state &= ~HttpResponseData<SSL>::HTTP_NODE_NOTIFY_READ_PARSED;
                    httpContextData->nodeHttpHooks->onReadParsed(httpResponseData->socketData);
                    /* That ran JavaScript. */
                    if (isClosedOrUpgraded((us_socket_t *) returnedData)) {
                        ((AsyncSocket<SSL> *) returnedData)->uncork();
                        return (us_socket_t *) returnedData;
                    }
                }
            }

            /* node:http compat: a partial request head was left in the parser's
             * buffer by this read (either fresh bytes on an idle connection or a
             * pipelined request after the previous message completed) - its
             * headers timeout window opens now. */
            if constexpr (IsNodeHttp) {
                auto *nodeHttpResponseData = (HttpResponseData<SSL, true> *) httpResponseData;
                if (trackNodeHttpTimings && nodeHttpResponseData->lastMessageStartMs == 0
                    && httpResponseData->hasBufferedPartialRequestHeaders()) {
                    nodeHttpResponseData->lastMessageStartMs = nodeCompatMonotonicMs();
                    nodeHttpResponseData->headersCompleted = false;
                }
                if (httpResponseData->hasBufferedPartialRequestHeaders() && httpResponseData->socketData) [[unlikely]] {
                    httpContextData->nodeHttpHooks->onUnheardRead(httpResponseData->socketData);
                    if (isClosedOrUpgraded((us_socket_t *) returnedData)) {
                        ((AsyncSocket<SSL> *) returnedData)->uncork();
                        return (us_socket_t *) returnedData;
                    }
                }
            }

            /* A read that started no message (empty lines, RFC 9112 2.2) leaves an idle connection idle. */
            if (wasIdle && !(IsNodeHttp && result.isParked) && !(httpResponseData->state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING) && httpResponseData->nodeHttpQueuedPipelinedCount == 0
                && !httpResponseData->hasIncompleteRequestBody() && !httpResponseData->hasBufferedPartialRequestHeaders()) {
                httpResponseData->isIdle = true;
            }

            /* Timeout on uncork failure */
            auto [written, failed] = ((AsyncSocket<SSL> *) returnedData)->uncork();
            if (written > 0 || failed) {
                /* All Http sockets timeout by this, and this behavior match the one in HttpResponse::cork */
                ((HttpResponse<SSL> *) s)->resetTimeout();
            }

            /* markDone() requests the replay, unless the response completed before the park. */
            if constexpr (!IsNodeHttp) {
                if (!httpResponseData->parkedRequestBytes.isEmpty()) [[unlikely]] {
                    /* Keep reading until a read's worth is parked, so the peer's FIN still reaches onEnd and aborts the pending response. */
                    if (httpResponseData->parkedRequestBytes.size() - httpResponseData->parkedRequestBytesStart >= LIBUS_RECV_BUFFER_LENGTH) {
                        /* Nothing would end a pause behind a response that may never come. */
                        if (isResponseUndetermined(httpResponseData->state)) {
                            return closeOverUnfinishedResponse(s);
                        }
                        ((HttpResponse<SSL> *) s)->pauseReads(HttpResponseData<SSL>::READ_PAUSE_PARKED);
                    }
                    if ((httpResponseData->state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING) == 0) {
                        us_socket_request_writable(s);
                    }
                }
            }

            ((HttpResponse<SSL> *) s)->closeIfDoneAndMarked(httpResponseData);
            return (us_socket_t *) returnedData;
        }

        /* If we upgraded, check here (differ between nullptr close and nullptr upgrade) */
        if (us_socket_kind(s) != socketKind()) {
            /* Uncork here as well (note: what if we failed to uncork and we then pub/sub before we even upgraded?) */
            ((AsyncSocket<SSL> *) s)->uncork();

            /* Frames that a client sent without waiting for the 101 (RFC 6455 4.1) follow the
             * request head in this read, and the HTTP parser stopped there. Give them to the
             * WebSocket now, as the loop would have for a read of its own. If the request declared
             * a body, the parser counts the whole read as consumed, so what this read holds of the
             * body is not taken for frames. Nothing remembers the rest: a later read is all frames. */
            unsigned int consumed = (unsigned int) result.consumed;
            if (result.isStopped && consumed < (unsigned int) length && !thisParse.restOfReadTaken
                && !us_socket_is_closed(s) && !us_socket_is_shut_down(s)) {
                return us_dispatch_data(s, data + consumed, (int) ((unsigned int) length - consumed));
            }

            return s;
        }

        /* It is okay to uncork a closed socket and we need to */
        ((AsyncSocket<SSL> *) s)->uncork();

        /* We cannot return nullptr to the underlying stack in any case */
        return s;
    }

    /* RFC 9112 9.6: nothing behind a complete response that closes the connection is a request. Ends the parse of this read and runs onData's tail. onData drops later reads. */
    static void *stopBehindClosingResponse(us_socket_t *s, HttpResponseData<SSL> *httpResponseData) {
        ((AsyncSocket<SSL> *) s)->uncork();
        ((HttpResponse<SSL> *) s)->closeIfDoneAndMarked(httpResponseData);
        return nullptr;
    }

    template <bool IsNodeHttp>
    static us_socket_t *onWritable(us_socket_t *s) {
        if constexpr (IsNodeHttp) {
            if (!parseParkedHeardBytes(s)) [[unlikely]] {
                return s;
            }
        }
        auto *asyncSocket = reinterpret_cast<AsyncSocket<SSL> *>(s);
        auto *httpResponseData = reinterpret_cast<HttpResponseData<SSL> *>(asyncSocket->getAsyncSocketData());

        /* Attempt to drain the socket buffer before triggering onWritable callback */
        size_t bufferedAmount = asyncSocket->getBufferedAmount();
        if (bufferedAmount > 0) {
            /* Try to flush pending data from the socket's buffer to the network */
            size_t flushed = asyncSocket->flush();
            /* Check if there's still data waiting to be sent after flush attempt */
            if (asyncSocket->getBufferedAmount() > 0) {
                /* onEnd deferred close for these bytes; a writable event that
                 * moves nothing (EPIPE) means the peer is gone and this would
                 * otherwise spin the writable dispatch until idle timeout.
                 * Except on Windows, where a stale SEND completion can move
                 * nothing on a healthy socket; there the kernel is asked. */
                if (flushed == 0
                    && (httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_RECEIVED_FIN)
                    && us_socket_stalled_write_means_peer_gone((us_socket_t *) asyncSocket)) {
                    return asyncSocket->close();
                }
                /* Socket buffer is not completely empty yet
                * - Reset the timeout to prevent premature connection closure
                * - This allows time for another writable event or new request
                * - Return the socket to indicate we're still processing
                */
                reinterpret_cast<HttpResponse<SSL> *>(s)->resetTimeout();
                return s;
            }
            /* If bufferedAmount is now 0, we've successfully flushed everything
            * and will fall through to the next section of code
            */
        }

        auto *httpContextData = getSocketContextDataS(s);

        if (httpResponseData->socketData) {
            /* A write callback can close the connection, or end the response that kept it in HTTP. */
            httpContextData->nodeHttpHooks->onDrain(httpResponseData->socketData);
            if (isClosedOrUpgraded(s)) {
                return s;
            }
        }
        /* Ask the developer to write data and return success (true) or failure (false), OR skip sending anything and return success (true). */
        if (httpResponseData->onWritable) {
            /* We are now writable, so hang timeout again, the user does not have to do anything so we should hang until end or tryEnd rearms timeout */
            us_socket_timeout(s, 0);

            [[maybe_unused]] uint64_t offsetBefore = httpResponseData->offset;

            /* We expect the developer to return whether or not write was successful (true).
             * If write was never called, the developer should still return true so that we may drain. */
            bool success = httpResponseData->callOnWritable(reinterpret_cast<HttpResponse<SSL> *>(asyncSocket), httpResponseData->offset);

            /* The callback runs application code, which may have closed or upgraded this socket. */
            if (isClosedOrUpgraded(s)) {
                return s;
            }

            if constexpr (!IsNodeHttp) {
                /* Bun.serve: onEnd deferred close for a tryEnd tail (offset < total,
                 * nothing in AsyncSocketData::buffer). A retry that moves zero bytes
                 * after the peer's FIN is EPIPE; close instead of spinning. Except
                 * on Windows, where the retry can stall while the TLS layer's spill
                 * is still blocked on a healthy socket; there the kernel is asked.
                 * A file body never moves offset. Its failed sendfile() or write() closes the socket. */
                if ((httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_RECEIVED_FIN)
                    && (httpResponseData->state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING)
                    && (httpResponseData->state & HttpResponseData<SSL>::HTTP_END_CALLED)
                    && httpResponseData->offset == offsetBefore
                    && asyncSocket->hasFullyDrained()
                    && us_socket_stalled_write_means_peer_gone((us_socket_t *) asyncSocket)) {
                    return asyncSocket->close();
                }
            }

            /* The developer indicated that their onWritable failed. */
            if (!success) {
                /* Skip testing if we can drain anything since that might perform an extra syscall */
                return s;
            }

            /* We need to drain any remaining buffered data if success == true*/
        }

        /* Drain any socket buffer, this might empty our backpressure and thus finish the request */
        asyncSocket->flush();

        if constexpr (IsNodeHttp) {
            reinterpret_cast<HttpResponse<SSL> *>(s)->endFloodPauseIfDrained();
        }

        /* Should we close this connection after a response - and is this response really done? */
        if (httpResponseData->shouldCloseConnection()) {
            bool responseDone = (httpResponseData->state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING) == 0;
            if constexpr (IsNodeHttp) {
                /* Node's socketOnEnd (!httpAllowHalfOpen) issues socket.end():
                 * once already-queued bytes have drained the connection shuts
                 * down regardless of whether res.end() was ever called. A
                 * re-armed onWritable (a 'drain' listener wrote again) means a
                 * fresh pinned write that bufferedAmount does not count. */
                if ((httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_RECEIVED_FIN)
                    && !httpContextData->flags.httpAllowHalfOpen
                    && httpResponseData->onWritable == nullptr) {
                    responseDone = true;
                }
                /* socket.destroySoon() issued while bytes were queued: Node's
                 * destroy() on 'finish' closes once they are out, whether or
                 * not the response in flight ever ends. */
                if (httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_CLOSE_AFTER_DRAIN) {
                    responseDone = true;
                }
                /* socket.end() issued while bytes were queued: Node's FIN follows them and the socket stays open for the peer's.
                 * A re-armed onWritable means a fresh pinned write, as above. */
                if ((httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_SHUTDOWN_AFTER_DRAIN)
                    && httpResponseData->onWritable == nullptr
                    && !us_socket_is_shut_down(s)
                    && asyncSocket->hasFullyDrained()) {
                    httpContextData->nodeHttpHooks->halfCloseAfterDrain(httpResponseData->socketData);
                    return s;
                }
            }
            if (responseDone && asyncSocket->hasFullyDrained()) {
                reinterpret_cast<HttpResponse<SSL> *>(s)->closeAfterLastByte();
                return s;
            }
        }

        /* Expect another writable event, or another request within the timeout */
        reinterpret_cast<HttpResponse<SSL> *>(s)->resetTimeout();

        if constexpr (!IsNodeHttp) {
            return replayParkedRequestBytes(s);
        }
        return s;
    }

    /* Bun.serve: once the response ahead has completed and drained, parses the requests parked behind it.
     * Runs at the end of onWritable, where nothing of that response is on the stack and the close gate has run. */
    static us_socket_t *replayParkedRequestBytes(us_socket_t *s) {
        if (us_socket_is_closed(s) || us_socket_is_shut_down(s)) {
            return s;
        }
        auto *httpResponseData = reinterpret_cast<HttpResponseData<SSL> *>(us_socket_ext(s));
        if (httpResponseData->parkedRequestBytes.isEmpty()
            || (httpResponseData->state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING)
            || !reinterpret_cast<AsyncSocket<SSL> *>(s)->hasFullyDrained()) {
            return s;
        }
        reinterpret_cast<HttpResponse<SSL> *>(s)->resumeReads(HttpResponseData<SSL>::READ_PAUSE_PARKED);
        /* This frame owns the buffer during the parse, because a dispatch can close or upgrade the socket and destruct httpResponseData. */
        WTF::Vector<char> replayed = std::exchange(httpResponseData->parkedRequestBytes, {});
        size_t start = std::exchange(httpResponseData->parkedRequestBytesStart, 0);
        size_t length = replayed.size() - start;
        httpResponseData->replayedRequestBytes = &replayed;
        const bool peerEnded = (httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_RECEIVED_FIN) != 0;
        us_socket_t *returned = onData<false>(s, replayed.mutableSpan().data() + start, (int) length);
        if (!isClosedOrUpgraded(s)) {
            httpResponseData->replayedRequestBytes = nullptr;
            /* What was parked can be less than a head. */
            if (httpResponseData->state & HttpResponseData<SSL>::HTTP_CLOSE_WHEN_IDLE) {
                reinterpret_cast<HttpResponse<SSL> *>(s)->closeWhenIdle();
            }
        }
        /* The peer's FIN came during the response ahead. These requests, or the WebSocket that one of them became, get it now. */
        if (peerEnded && !us_socket_is_closed(s)) {
            return us_dispatch_end(s);
        }
        return returned;
    }

    template <bool IsNodeHttp>
    static us_socket_t *onEnd(us_socket_t *s) {
        auto *asyncSocket = reinterpret_cast<AsyncSocket<SSL> *>(s);

        /* node:http compat: an EOF in the middle of a request head is a parse error.
         * Node calls parser.finish() when the socket ends and surfaces it as
         * HPE_INVALID_EOF_STATE through 'clientError'; the JS layer decides what
         * (if anything) to write and when to destroy the connection. */
        if constexpr (IsNodeHttp) {
            if (!parseParkedHeardBytes(s)) [[unlikely]] {
                return us_socket_is_closed(s) ? s : us_dispatch_end(s);
            }
            HttpContextData<SSL> *httpContextData = getSocketContextDataS(s);
            HttpResponseData<SSL> *httpResponseData = (HttpResponseData<SSL> *) us_socket_ext(s);

            /* The socket that 'connect' or 'upgrade' got is half-open, like Node's: the FIN ends its readable side, and its owner decides when to end it. */
            const bool leaveAfterBody = (httpResponseData->state & HttpResponseData<SSL>::HTTP_NODE_LEAVE_AFTER_BODY) != 0;
            if (httpResponseData->isParserDetached() || leaveAfterBody) {
                httpResponseData->state |= HttpResponseData<SSL>::HTTP_NODE_PEER_ENDED;
                if (httpResponseData->socketData) {
                    httpContextData->nodeHttpHooks->onPeerEnded(httpResponseData->socketData);
                }
                /* No more of that body can come. A request that still waits for it holds the event loop, so end it like onClose does. */
                if (leaveAfterBody && !isClosedOrUpgraded(s)) {
                    httpResponseData->state &= ~HttpResponseData<SSL>::HTTP_NODE_LEAVE_AFTER_BODY;
                    if (httpResponseData->inStream) {
                        httpResponseData->inStream((HttpResponse<SSL> *) s, "", 0, true, httpResponseData->userData);
                        if (!isClosedOrUpgraded(s)) {
                            httpResponseData->inStream = nullptr;
                        }
                    }
                    if (!isClosedOrUpgraded(s) && httpResponseData->socketData) {
                        httpContextData->nodeHttpHooks->onUpgradeBodyEnded(httpResponseData->socketData);
                    }
                }
                return s;
            }

            bool finishedInScript = false;
            /* Before the body fin and onClientError below, whose listeners can destroy the socket. Not once this
             * side shut down: TLS delivers the peer's answer to our close_notify here as an EOF. */
            if (!us_socket_is_shut_down(s)) {
                httpResponseData->state |= HttpResponseData<SSL>::HTTP_NODE_PEER_ENDED;
                if (httpResponseData->socketData) {
                    finishedInScript = httpContextData->nodeHttpHooks->onPeerEnded(httpResponseData->socketData);
                    if (isClosedOrUpgraded(s)) {
                        return s;
                    }
                }
            }

            /* A request body with no framing (HttpParser::nodeHttpBodyUntilEof) ends
             * here: the FIN completes the message, like Node's parser.finish() on
             * socketOnEnd. Deliver the fin the data handler in onData would. */
            if (!finishedInScript && ((HttpResponse<SSL> *) s)->finishParsing() && httpContextData->onClientError) {
                httpContextData->onClientError(SSL, s, HTTP_PARSER_ERROR_INVALID_EOF, nullptr, 0);
            }
            if (isClosedOrUpgraded(s)) {
                return s;
            }

            /* Node's socketOnEnd: with httpAllowHalfOpen, in-flight and queued
             * responses keep writing (Node marks the last one `_last` so
             * resOnFinish destroySoon()s after it). Without it, Node does
             * `socket.end()`, which drains bytes already handed to the socket
             * before FIN. Either way, response bytes already queued
             * (AsyncSocketData::buffer, or a pinned write an onWritable
             * callback is still draining) must not be discarded by the close()
             * below; the connection shuts down from the shouldCloseConnection()
             * gates once they have flushed. */
            bool hasQueuedOutgoing = !asyncSocket->hasFullyDrained()
                || httpResponseData->onWritable != nullptr;
            bool responseInFlight = httpResponseData->nodeHttpQueuedPipelinedCount > 0
                || (httpResponseData->state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING);
            if (hasQueuedOutgoing || (httpContextData->flags.httpAllowHalfOpen && responseInFlight)) {
                httpResponseData->state |= HttpResponseData<SSL>::HTTP_NODE_RECEIVED_FIN;
                return s;
            }
        } else {
            /* Bun.serve: response bytes already handed to uWS must drain before
             * the connection shuts down (from the existing shouldCloseConnection()
             * gates), not be discarded by the close() below. Only a response that
             * is fully determined qualifies: a tryEnd tail (content-length path
             * sets HTTP_END_CALLED while offset < total keeps HTTP_RESPONSE_PENDING),
             * a file body (HTTP_FIXED_LENGTH_FILE_BODY), or a completed response
             * that has not fully drained. A streaming body the application is still
             * producing (neither bit, HTTP_RESPONSE_PENDING set) closes here so
             * onAborted / request.signal fires on client disconnect. */
            HttpResponseData<SSL> *httpResponseData = (HttpResponseData<SSL> *) us_socket_ext(s);
            uint32_t state = httpResponseData->state;
            bool determinedTail = (state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING) && !isResponseUndetermined(state);
            bool doneButBuffered = !(state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING)
                && !asyncSocket->hasFullyDrained();
            if (determinedTail || doneButBuffered) {
                httpResponseData->state |= HttpResponseData<SSL>::HTTP_NODE_RECEIVED_FIN;
                return s;
            }
            /* The peer may have ended only its own side. */
            if (((HttpResponse<SSL> *) s)->isCloseDelimitedAndUnfinished()) {
                return closeOverUnfinishedResponse(s);
            }
        }

        asyncSocket->uncorkWithoutSending();

        /* We do not care for half closed sockets */
        return asyncSocket->close(!IsNodeHttp && (((HttpResponseData<SSL> *) us_socket_ext(s))->state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING));
    }

    static us_socket_t *onTimeout(us_socket_t *s) {
        /* Force close rather than gracefully shutdown and risk confusing the client with a complete download */
        AsyncSocket<SSL> *asyncSocket = reinterpret_cast<AsyncSocket<SSL> *>(s);
        if (HttpResponseData<SSL> *data = (HttpResponseData<SSL> *) asyncSocket->getAsyncSocketData(); data->idleTimer.rearmIfPeerStillReads(s, data->idleTimeout)) {
            return s;
        }
        // Node.js by default closes the connection but they emit the timeout event before that
        HttpResponseData<SSL> *httpResponseData = reinterpret_cast<HttpResponseData<SSL> *>(asyncSocket->getAsyncSocketData());

        if (httpResponseData->onTimeout) {
            httpResponseData->onTimeout((HttpResponse<SSL> *)s, httpResponseData->userData);
            if (isClosedOrUpgraded(s)) {
                return s;
            }
        }
        asyncSocket->uncork();
        if ((httpResponseData->state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING) || !asyncSocket->hasFullyDrained()) {
            return closeOverUnfinishedResponse(s);
        }
        return us_socket_close_now(s);
    }

    /* Static .rodata vtables — one per (SSL, IsNodeHttp), shared by every
     * HttpContext. The IsNodeHttp=true set is swapped in by enableNodeHttpCompat()
     * before listen(), so a Bun.serve context's handler instantiations contain
     * no node:http code at all. */
    template <bool IsNodeHttp>
    static inline const us_socket_vtable_t httpVTable = {
        /* on_open */         &onOpen<IsNodeHttp>,
        /* on_data */         &onData<IsNodeHttp>,
        /* on_fd */           nullptr,
        /* on_writable */     &onWritable<IsNodeHttp>,
        /* on_close */        &onClose<IsNodeHttp>,
        /* on_timeout */      &onTimeout,
        /* on_end */          &onEnd<IsNodeHttp>,
        /* on_connect_error */nullptr,
        /* on_connecting_error */ nullptr,
        /* on_handshake */    SSL ? &onHandshake : nullptr,
    };

public:
    /* node:http: the JS socket emitted 'data'. It's a read of the connection, or something that the program pushed.
     * A response that has ended keeps the JS socket until the tick of its 'finish'. */
    static void parseHeard(us_socket_t *s, std::string_view chunk, bool socketHasResponse) {
        HttpContextData<SSL> *httpContextData = getSocketContextDataS(s);
        auto *httpResponseData = (HttpResponseData<SSL, true> *) us_socket_ext(s);
        size_t parsed = (size_t) std::min<uint64_t>(httpResponseData->bytesParsedAhead, chunk.length());
        httpResponseData->bytesParsedAhead -= parsed;
        chunk.remove_prefix(parsed);
        if (chunk.empty() || chunk.length() > INT_MAX) {
            return;
        }
        if (httpContextData->isParsing(s)) {
            return;
        }
        const bool waits = !httpResponseData->parkedRequestBytes.isEmpty()
            || (socketHasResponse && !(httpResponseData->state & HttpResponseData<SSL>::HTTP_RESPONSE_PENDING) && !httpResponseData->hasIncompleteRequestBody());
        auto *rawRead = httpContextData->rawRead;
        if (rawRead && rawRead->socket != s) {
            rawRead = nullptr;
        }
        if (rawRead && !rawRead->isParsed) {
            if (rawRead->heard == 0 && chunk.length() == (size_t) rawRead->length && !waits) {
                rawRead->isParsed = true;
                parseRead<true>(s, rawRead->data, rawRead->length, true, true);
            } else {
                rawRead->heard += (int) std::min<size_t>(chunk.length(), (size_t) (rawRead->length - rawRead->heard));
            }
            return;
        }
        if (rawRead && rawRead->left) {
            parkHeardBytes(s, rawRead->data + rawRead->length - rawRead->left, (size_t) rawRead->left);
            rawRead->left = 0;
            return parkHeardBytes(s, chunk.data(), chunk.length());
        }
        if (waits) {
            return parkHeardBytes(s, chunk.data(), chunk.length());
        }
        std::string padded = withReadPadding(chunk);
        parseRead<true>(s, padded.data() + LIBUS_RECV_BUFFER_PADDING, (int) chunk.length(), true, true);
    }

    /* Construct a new HttpContext using specified loop. SSL_CTX is built and
     * owned by TemplatedApp; we only learn about it at listen() time. */
    explicit HttpContext(Loop *loop) {
        us_socket_group_init(&group, (us_loop_t *) loop, &httpVTable<false>, this);
    }

    ~HttpContext() {
        us_socket_group_deinit(&group);
    }

    void filter(MoveOnlyFunction<void(HttpResponse<SSL> *, int)> &&filterHandler) {
        getSocketContextData()->filterHandlers.emplace_back(std::move(filterHandler));
    }

    /* Register an HTTP route handler acording to URL pattern */
    void onHttp(std::string_view method, std::string_view pattern, MoveOnlyFunction<void(HttpResponse<SSL> *, HttpRequest *)> &&handler, bool upgrade = false) {
        HttpContextData<SSL> *httpContextData = getSocketContextData();

        std::span<const std::string_view> methods;
        std::string method_buffer;
        std::string_view method_sv_buffer;
        if (method == "*") {
            methods = detail::supportedHttpMethods;
        } else {
            method_buffer = std::string(method);
            method_sv_buffer = std::string_view(method_buffer);
            methods = {&method_sv_buffer, 1};
        }

        uint32_t priority = method == "*" ? httpContextData->router.LOW_PRIORITY : (upgrade ? httpContextData->router.HIGH_PRIORITY : httpContextData->router.MEDIUM_PRIORITY);

        /* If we are passed nullptr then remove this */
        if (!handler) {
            for (const auto &method : methods) {
                httpContextData->router.remove(method, pattern, priority);
            }
            return;
        }

        httpContextData->router.add(methods, pattern, [handler = std::move(handler), httpContextData](auto *r) mutable {
            auto user = r->getUserData();
            user.httpRequest->setYield(false);
            user.httpRequest->setParameters(r->getParameters());

            /* Middleware? Automatically respond to expectations. RFC 9110 10.1.1: not in HTTP/1.0, and with the final status alone when the head already decides it. */
            if (!httpContextData->flags.usingCustomExpectHandler && isExpect100Continue(user.httpRequest->getHeader("expect")) && !user.httpRequest->isAncient()) {
                if (user.httpResponse->getHttpResponseData()->state & HttpResponseData<SSL>::HTTP_REQUEST_BODY_TOO_LARGE) {
                    /* The client may send the body or skip it, so the next byte can't be framed. */
                    user.httpResponse->markCloseConnection(true);
                } else {
                    user.httpResponse->writeContinue();
                }
            }

            handler(user.httpResponse, user.httpRequest);

            /* If any handler yielded, the router will keep looking for a suitable handler. */
            if (user.httpRequest->getYield()) {
                return false;
            }
            return true;
        }, priority);
    }

    /* Whether this context runs the node:http compat instantiation. The installed
     * vtable is the mode: enableNodeHttpCompat() swaps in the IsNodeHttp=true handler
     * set, so the choice of template instantiation is the single source of truth
     * and there is no separate flag to keep in sync with it. The few paths that
     * are not templated on IsNodeHttp (socketExtSize, HttpResponse::leaveHttp - the
     * type the C API casts to from a runtime `int ssl`) read it back from here. */
    bool isNodeHttp() const {
        return group.vtable == &httpVTable<true>;
    }

    /* The per-socket ext block this context's connections need: node:http
     * compat contexts (enableNodeHttpCompat, called before listen) carry the
     * bigger HttpResponseData<SSL, true>; onOpen<IsNodeHttp> constructs the
     * same type. */
    unsigned int socketExtSize() {
        return (unsigned int) (isNodeHttp() ? sizeof(HttpResponseData<SSL, true>) : sizeof(HttpResponseData<SSL>));
    }

    /* Switch this context (and every socket it accepts from now on) into node:http
     * compat mode by installing the IsNodeHttp=true handler instantiations; listen()
     * sizes the ext block from the vtable that is in place. Called before listen(),
     * so no socket exists yet. There is no way back: a context whose sockets were
     * sized and constructed for one instantiation cannot be handed to the other. */
    void enableNodeHttpCompat(const NodeHttpSocketHooks *hooks) {
        data.nodeHttpHooks = hooks;
        /* Idempotent: a reload of an existing node:http server (server.reload(),
         * `bun --hot`) re-runs set_routes and lands here again on a context that is
         * already listening - same layout, same vtable, nothing to do. The no-socket
         * precondition below only applies to a real switch. */
        if (isNodeHttp()) {
            return;
        }
        /* Swapping the group vtable retargets dispatch for every socket in the
         * group, and the ext block of an already-accepted socket was sized and
         * constructed by the other instantiation. */
        ASSERT(group.head_sockets == nullptr && group.head_listen_sockets == nullptr);
        group.vtable = &httpVTable<true>;
    }

    /* HTTP clients always send first (the request, or ClientHello for TLS), so defer
     * accept() until data arrives and dispatch the read immediately after accept. */
    static int tcpListenOptions(int options) {
        return options | LIBUS_LISTEN_DEFER_ACCEPT;
    }

    /* Listen to port using this HttpContext. ssl_ctx may be nullptr for plain HTTP. */
    us_listen_socket_t *listen(struct ssl_ctx_st *sslCtx, const char *host, int port, int options, int *error, int *dnsError) {
        return us_socket_group_listen(&group, socketKind(), sslCtx, host, port, tcpListenOptions(options), socketExtSize(), error, dnsError);
    }

    /* Listen to unix domain socket using this HttpContext */
    us_listen_socket_t *listen_unix(struct ssl_ctx_st *sslCtx, const char *path, size_t pathlen, int options, int *error) {
        return us_socket_group_listen_unix(&group, socketKind(), sslCtx, path, pathlen, options, socketExtSize(), error);
    }

    /* Listen on a descriptor the caller already bound. On failure the caller keeps it and *error holds the errno. */
    us_listen_socket_t *listen_fd(struct ssl_ctx_st *sslCtx, LIBUS_SOCKET_DESCRIPTOR fd, int options, int *error) {
        /* 511 is Node's default backlog: node:http's listen({ fd }) is the one caller. */
        return us_socket_group_listen_fd(&group, socketKind(), sslCtx, fd, 511, tcpListenOptions(options), socketExtSize(), error);
    }
};

}
