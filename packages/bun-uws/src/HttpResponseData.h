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
// clang-format off
#pragma once

/* This data belongs to the HttpResponse */

#include "HttpParser.h"
#include "AsyncSocketData.h"
#include "HttpContext.h"

#include "MoveOnlyFunction.h"

#include <span>
#include <string>
#include <wtf/Vector.h>

namespace uWS {

template <bool SSL>
struct HttpContext;

/* Minimum allowed throughput, either way: a client that uploads, or takes a blocked response, at less than 16 kB per second gets dropped. */
static constexpr uint64_t HTTP_MIN_THROUGHPUT_BYTES_PER_SECOND = 16 * 1024;

/* How long a graceful stop waits for the request of a connection that has none in flight. */
static constexpr uint8_t timeoutAfterStop(unsigned int idleTimeout) {
    return idleTimeout && idleTimeout < 10 ? (uint8_t) idleTimeout : 10;
}

/* The idle timeout of an HTTP/1 or HTTP/2 connection. It tells a peer that reads a blocked response slowly from one that stopped reading. */
struct IdleTimeout {
    /* The kernel drains a blocked write at the peer's pace, and a writable event only comes once a good part of the send buffer is free. */
    void arm(us_socket_t *s, unsigned int seconds) {
        us_socket_timeout(s, seconds);
        if (s->flags.last_write_failed) [[unlikely]] {
            if (!seconds || us_socket_delivered_bytes(s, &deliveredBytes) != 0) {
                deliveredBytes = UINT64_MAX;
            }
        }
    }

    /* For on_timeout. Returns true, armed again, if the peer took enough of a blocked write since arm(). */
    bool rearmIfPeerStillReads(us_socket_t *s, unsigned int seconds) {
        if (!s->flags.last_write_failed || !us_socket_delivered_since(s, &deliveredBytes, HTTP_MIN_THROUGHPUT_BYTES_PER_SECOND * seconds)) {
            return false;
        }
        us_socket_timeout(s, seconds);
        return true;
    }

private:
    /* us_socket_delivered_bytes() at the last arm() with a write blocked. UINT64_MAX, which no count reaches, if there is none. */
    uint64_t deliveredBytes = UINT64_MAX;
};

/* IsNodeHttp defaults to false; the default lives on the declaration in
 * HttpParser.h (the common include of this header and HttpContext.h). */
template <bool SSL, bool IsNodeHttp>
struct HttpResponseData : AsyncSocketData<SSL>, HttpParser {
    template <bool> friend struct HttpResponse;
    template <bool> friend struct HttpContext;
    public:
    using OnWritableCallback = bool (*)(uWS::HttpResponse<SSL>*, uint64_t, void*);
    using OnAbortedCallback = void (*)(uWS::HttpResponse<SSL>*, void*);
    using OnTimeoutCallback = void (*)(uWS::HttpResponse<SSL>*, void*);
    using OnDataCallback = void (*)(uWS::HttpResponse<SSL>* response, const char* chunk, size_t chunk_length, bool, void*);

    /* Must free every allocation: onClose calls this instead of the destructor. */
    void releaseBuffers() {
        this->buffer.clear();
        HttpParser::releaseBuffers();
        parkedRequestBytes.clear();
        parkedRequestBytesStart = 0;
    }

    /* When we are done with a response we mark it like so */
    void markDone(uWS::HttpResponse<SSL> *uwsRes) {
        onAborted = nullptr;
        /* Also remove onWritable so that we do not emit when draining behind the scenes. */
        onWritable = nullptr;
        writableUserData = nullptr;
        /* Ignore data after this point. node:http clears its own slot: a request body outlives its response there. */
        if (!HttpContext<SSL>::fromSocket((us_socket_t *) uwsRes)->isNodeHttp()) {
            inStream = nullptr;
        }

        // Ensure we don't call a timeout callback
        onTimeout = nullptr;

        /* We are done with this request */
        this->state &= ~HttpResponseData<SSL>::HTTP_RESPONSE_PENDING;

        HttpResponseData<SSL> *httpResponseData = uwsRes->getHttpResponseData();
        /* A queued pipelined response (node:http) still owes output on this
         * connection, and a parked request (Bun.serve) is still owed a dispatch,
         * so it is not idle between the responses. */
        httpResponseData->isIdle = httpResponseData->nodeHttpQueuedPipelinedCount == 0 && this->parkedRequestBytes.isEmpty();

        /* HttpContext::onWritable replays the parked requests. Every caller of markDone() is still tearing this response down. */
        if (!this->parkedRequestBytes.isEmpty()) [[unlikely]] {
            us_socket_request_writable((us_socket_t *) uwsRes);
        }
    }

    /* Caller of onWritable. It is possible onWritable calls markDone so we need to borrow it. */
    bool callOnWritable(uWS::HttpResponse<SSL>* response, uint64_t offset) {
        /* Borrow real onWritable */
        auto* borrowedOnWritable = std::move(onWritable);

        /* Set onWritable to placeholder */
        onWritable = [](uWS::HttpResponse<SSL>*, uint64_t, void*) {return true;};

        /* Run borrowed onWritable */
        bool ret = borrowedOnWritable(response, offset, writableUserData);

        /* The callback runs application code; if it upgraded the socket, this object is destructed. */
        if (HttpContext<SSL>::isClosedOrUpgraded((us_socket_t *) response)) {
            return ret;
        }

        /* If we still have onWritable (the placeholder) then move back the real one */
        if (onWritable) {
            /* We haven't reset onWritable, so give it back */
            onWritable = std::move(borrowedOnWritable);
        }

        return ret;
    }
    /* Bits of status */
    enum  : uint32_t {
        HTTP_STATUS_CALLED = 1, // used
        HTTP_WRITE_CALLED = 2, // used
        HTTP_END_CALLED = 4, // used
        HTTP_RESPONSE_PENDING = 8, // used
        HTTP_CONNECTION_CLOSE = 16, // used
        HTTP_WROTE_CONTENT_LENGTH_HEADER = 32, // used
        HTTP_WROTE_DATE_HEADER = 64, // used
        /* The request body is longer than maxRequestBodySize: by its Content-Length, or by what has arrived for a handler that reads it. */
        HTTP_REQUEST_BODY_TOO_LARGE = 128,

        /* The request was HTTP/1.0 or older: no keep-alive and no chunked
         * framing, so a body without Content-Length is delimited by close. */
        HTTP_ANCIENT_REQUEST = 1 << 8,
        /* How the response body is delimited (RFC 9112 6.3). Valid once HTTP_FRAMING_DECIDED is set. */
        HTTP_BODY_LENGTH = 0 << 9, // raw bytes, counted by Content-Length
        HTTP_BODY_CHUNKED = 1 << 9,
        HTTP_BODY_UNTIL_CLOSE = 2 << 9, // raw bytes, ended by closing the connection
        HTTP_BODY_NONE = 3 << 9, // no bytes: the response ends at the blank line
        HTTP_BODY_MASK = 3 << 9,

        /* The node:http bits below are only ever set on a node:http compat
         * connection, but they live in the shared word (rather than in
         * NodeHttpResponseData) because they are read on shared code paths:
         * request reset, response end, shouldCloseConnection(). */

        /* The JS layer stopped HTTP processing on this connection (Node frees the
         * parser when 'close' is emitted on the socket); any further request data
         * in the buffer is not parsed. */
        HTTP_NODE_PARSING_STOPPED = 1 << 12,
        /* See isParserDetached(). */
        HTTP_NODE_PARSER_DETACHED = 1 << 11,
        /* HttpResponse::terminateHeaders() decides the framing, unless the status (1xx, 204) or node:http did before it. */
        HTTP_FRAMING_DECIDED = 1 << 13,
        /* An accepted Upgrade request with a body. The body is parsed and delivered through the request as usual. Behind its last chunk the connection leaves HTTP (NodeHttpSocketHooks::onUpgradeBodyEnded). */
        HTTP_NODE_LEAVE_AFTER_BODY = 1 << 14,
        /* The peer half-closed (FIN) while there was still something to flush
         * before teardown: buffered/pinned response bytes, or (with
         * httpAllowHalfOpen) an in-flight or queued pipelined response. The
         * connection is shut down from the shouldCloseConnection()/onWritable
         * gates once those have drained. Without httpAllowHalfOpen, onWritable
         * forces the close as soon as the buffer has flushed (Node's
         * socketOnEnd -> socket.end()). */
        HTTP_NODE_RECEIVED_FIN = 1 << 15,
        /* NodeHttpResponseData::nodeHttpResponseTrailers is non-empty. Mirrored
         * into the shared word so the shared response-end path (internalEnd) never
         * has to touch the node-only field. */
        HTTP_NODE_HAS_RESPONSE_TRAILERS = 1 << 16,
        /* Close this connection the next time it is idle (no request being
         * received, no response in flight or queued). Set by
         * App::closeIdle(true) on connections that were busy during a graceful
         * shutdown sweep; the shouldCloseConnection() gates act on it once the
         * in-flight work completes. */
        HTTP_CLOSE_WHEN_IDLE = 1 << 17,
        /* Bun.serve handed this request to user JavaScript. The response is sent
         * when it completes, also on the socket onData is parsing: JavaScript
         * that runs after it (microtasks, the request body callback) can block,
         * reset the connection or end the process. */
        HTTP_SEND_WHEN_COMPLETE = 1 << 18,
        /* node:http: JavaScript destroyed this socket during its parse. Closed at the current message's last body chunk, or when the read is consumed, like Node's parser. */
        HTTP_NODE_CLOSE_AFTER_MESSAGE = 1 << 20,
        /* node:http socket.destroySoon() with outgoing bytes still queued: close when they have flushed, whether or not the response in flight has ended. */
        HTTP_NODE_CLOSE_AFTER_DRAIN = 1 << 21,
        /* node:http: the peer sent its FIN first (HTTP_NODE_RECEIVED_FIN only covers a
         * deferred close). NodeHttpSocketHooks::onClosed reports it so the JS socket emits 'end'. */
        HTTP_NODE_PEER_ENDED = 1 << 22,
        /* node:http socket.end() or destroySoon() ended the write side. Until the socket closes, the request in flight still gets its body. */
        HTTP_NODE_HALF_CLOSED = 1 << 23,
        /* Bun.serve is sending a file of known length itself (sendfile(), or read() and write()). uWS never holds
         * the rest of the body, so onEnd needs this bit to let the response finish after the peer's FIN. */
        HTTP_FIXED_LENGTH_FILE_BODY = 1 << 24,
        /* node:http: the JS socket has a 'data' or 'readable' listener, so it gets every read before the parser does. */
        HTTP_NODE_RAW_READS = 1 << 25,
        /* node:http: socket.end() found outgoing bytes still queued. The FIN follows them, even if the response in flight never ends. */
        HTTP_NODE_SHUTDOWN_AFTER_DRAIN = 1 << 26,
        /* The caller wrote this response's Connection header (a Response or route header, node:http's writeHead, the 101 of upgrade()), so uWS adds none. */
        HTTP_WROTE_CONNECTION_HEADER = 1 << 27,
        HTTP_WROTE_TRANSFER_ENCODING_HEADER = 1 << 28,
        /* Bun.serve: the request is the first of the connection and says that it is the last. */
        HTTP_ONLY_REQUEST = 1 << 29,
        /* The last read ended where that request ends. */
        HTTP_PEER_SENT_ALL = 1 << 30,
        /* node:http: see HttpResponse::joinNextChunk(). */
        HTTP_NODE_JOINS_NEXT_CHUNK = 1u << 31,

        /* Bits that describe the connection rather than the response in flight.
         * There is one HttpResponseData per socket, reused by every request on a
         * keep-alive connection, so starting a new response clears the rest of the
         * word (beginResponse) - these have to survive that. */
        /* node:http: call NodeHttpSocketHooks::onReadParsed once the read being parsed is consumed. */
        HTTP_NODE_NOTIFY_READ_PARSED = 1 << 19,

        HTTP_CONNECTION_SCOPED = HTTP_NODE_PARSING_STOPPED | HTTP_NODE_PARSER_DETACHED
            | HTTP_NODE_LEAVE_AFTER_BODY | HTTP_NODE_RECEIVED_FIN | HTTP_CLOSE_WHEN_IDLE
            | HTTP_NODE_CLOSE_AFTER_MESSAGE | HTTP_NODE_CLOSE_AFTER_DRAIN | HTTP_NODE_PEER_ENDED
            | HTTP_NODE_HALF_CLOSED | HTTP_NODE_RAW_READS | HTTP_NODE_SHUTDOWN_AFTER_DRAIN
            | HTTP_NODE_NOTIFY_READ_PARSED,
    };

    /* Why reads are paused. HttpResponse::pauseReads() and resumeReads() keep the socket paused while any reason is set. */
    enum : uint8_t {
        /* The request body's reader is full: Bun.serve's high-water mark, node:http's req.pause(). */
        READ_PAUSE_BODY = 1,
        /* Bun.serve: a read's worth of pipelined requests is parked behind the pending response. */
        READ_PAUSE_PARKED = 2,
        /* node:http: responses are backed up, so no further request is read (Node's flood prevention). */
        READ_PAUSE_FLOOD = 4,
        /* node:http: the JS socket stopped reading. */
        READ_PAUSE_SOCKET = 8,
    };

    /* What the head that was just parsed says about its response: HTTP/1.0 gets no keep-alive and no chunked framing, `Connection: close` no keep-alive. */
    uint32_t stateForRequest(bool isAncient) const {
        if (isAncient) {
            return HTTP_ANCIENT_REQUEST | HTTP_CONNECTION_CLOSE;
        }
        return this->sawConnectionClose ? HTTP_CONNECTION_CLOSE : 0;
    }

    /* Begin a new response on this connection. Clearing the word in one go is
     * what keeps a previous response's framing or
     * trailers from leaking into the next request on a
     * keep-alive socket; only the connection-scoped bits are carried over. */
    void beginResponse(uint32_t requestState) {
        offset = 0;
        state = (state & HTTP_CONNECTION_SCOPED) | HTTP_RESPONSE_PENDING | requestState;
        this->isIdle = false;
    }

    /* node:http: 'connect' or 'upgrade' has the socket, and responses ahead of that request are still owed. Nothing is parsed, and the socket's handle gets every read. */
    bool isParserDetached() const {
        return state & HTTP_NODE_PARSER_DETACHED;
    }

    /* Shared context pointer for onAborted/onTimeout/onData */
    void* userData = nullptr;
    /* onWritable can be owned by a different object (the streaming body
     * writer, e.g. Bun's HTTPServerWritable sink) than the one owning
     * onAborted/onTimeout/onData (the RequestContext), and it can be armed
     * mid-response when tryEnd() reports backpressure. Keep its context
     * pointer in its own slot so arming it does not redirect the other
     * callbacks to the wrong object. Mirrors Http3ResponseData. */
    void* writableUserData = nullptr;
    void* socketData = nullptr;

    /* Per socket event handlers */
    OnWritableCallback onWritable = nullptr;
    OnAbortedCallback onAborted = nullptr;
    OnDataCallback inStream = nullptr;
    OnTimeoutCallback onTimeout = nullptr;
    /* Outgoing offset */
    uint64_t offset = 0;
    IdleTimeout idleTimer;
    /* How much more request body the handler may get. Unlimited until HttpResponse::acceptRequestBody(). */
    uint64_t requestBodyBudget = UINT64_MAX;

    /* Let's track number of bytes since last timeout reset in data handler */
    unsigned int received_bytes_per_timeout = 0;

    /* Current state (content-length sent, status sent, write called, etc */
    uint32_t state = 0;
    /* HttpContextData::idleTimeout, until HttpResponse::setTimeout() overrides it. The next request starts from the context's value again. */
    uint8_t idleTimeout = 0;
    uint8_t readPauseReasons = 0;
    /* Cleartext HTTP/2 preface sniffing: bytes of "PRI * HTTP/2.0..." matched
     * and held back so far (0-3) while the first read(s) were too short to
     * decide; PROTOCOL_DECIDED once this connection is known to be HTTP/1. */
    static constexpr unsigned char PROTOCOL_DECIDED = 255;
    unsigned char h2PrefaceMatched = 0;

    /* Bun.serve: what the parser left for later (parkAtNextBoundary), from parkedRequestBytesStart on. */
    unsigned int parkedRequestBytesStart = 0;
    WTF::Vector<char> parkedRequestBytes;
    /* The buffer HttpContext::replayParkedRequestBytes is parsing, or nullptr. */
    WTF::Vector<char> *replayedRequestBytes = nullptr;

    void parkRequestBytes(char *data, unsigned int length) {
        /* A replay parks the tail of its own buffer. Take the buffer back and move the start, so N parked requests don't cost N copies. */
        if (WTF::Vector<char> *replayed = std::exchange(replayedRequestBytes, nullptr)) {
            if (length >= replayed->size() / 2) {
                parkedRequestBytesStart = (unsigned int) (data - replayed->mutableSpan().data());
                replayed->shrink(parkedRequestBytesStart + length);
                parkedRequestBytes = std::exchange(*replayed, {});
                return;
            }
        }
        /* Drops what a replay has consumed, or the vector would grow for as long as a client keeps the queue from emptying. */
        parkedRequestBytes.removeAt(0, std::exchange(parkedRequestBytesStart, 0));
        parkedRequestBytes.append(std::span<const char>(data, length));
    }

    /* Bytes that arrive while others are parked queue behind them. */
    void updateParkAtNextBoundary() {
        this->parkAtNextBoundary = (state & HTTP_RESPONSE_PENDING) || !parkedRequestBytes.isEmpty();
    }

    /* node:http: requests that were dispatched and whose responses wait for the connection (JSNodeHTTPServerSocket::startResponse). */
    uint32_t nodeHttpQueuedPipelinedCount = 0;
    /* Names and values that HttpResponse::writeHeader() wrote since the connection opened. */
    uint32_t headerBytes = 0;

    /* Whether the connection should be torn down once the in-flight response (if
     * any) has completed and all buffered outgoing data has been flushed. A peer
     * that sent its FIN still gets answers to the requests it sent before it. */
    bool shouldCloseConnection() const {
        return (state & (HTTP_CONNECTION_CLOSE | HTTP_NODE_CLOSE_AFTER_DRAIN))
            || ((state & HTTP_NODE_RECEIVED_FIN) && nodeHttpQueuedPipelinedCount == 0 && this->parkedRequestBytes.isEmpty())
            || ((state & HTTP_CLOSE_WHEN_IDLE) && this->isIdle);
    }

    /* The response that closes this connection (Connection: close, HTTP/1.0, a
     * close-delimited body) is complete; the socket only stays open until its
     * buffered bytes drain. Nothing received from here on is a request this
     * connection may answer (RFC 9112 9.6), and after a close-delimited body the
     * peer would read whatever we send as more body. */
    bool isDrainingBeforeClose() const {
        return (state & (HTTP_CONNECTION_CLOSE | HTTP_RESPONSE_PENDING)) == HTTP_CONNECTION_CLOSE;
    }
};

/* Per-connection state that only node:http compat servers need.
 * HttpResponseData<SSL, true> is the IsNodeHttp=true specialization: a context
 * created for node:http (enableNodeHttpCompat, called before listen()) sizes its
 * sockets' ext block for it and installs the IsNodeHttp=true socket handlers
 * (see HttpContext<SSL>::enableNodeHttpCompat), so plain Bun.serve connections
 * never allocate or touch any of it and their handler instantiations contain
 * none of the node code. It inherits the primary (rather than being an
 * unrelated instantiation) because HttpResponse<SSL> is not templated on
 * IsNodeHttp - it is the type the C API casts to from a runtime `int ssl` -
 * and it must be able to address the shared fields of either kind through an
 * HttpResponseData<SSL>*. */
template <bool SSL>
struct HttpResponseData<SSL, true> : HttpResponseData<SSL, false> {
    /* lastMessageStartMs: when the request currently being received started
     * arriving (or when the connection was accepted, before its first
     * request); 0 once the message has been fully received (idle).
     * headersCompleted: whether that request's head has been fully parsed.
     * Mirrors last_message_start_/headers_completed_ in Node's http parser
     * ConnectionsList, which back server.headersTimeout/requestTimeout. */
    uint64_t lastMessageStartMs = 0;
    /* socket.bytesRead: bytes read from the connection, after TLS decryption. */
    uint64_t bytesRead = 0;
    /* Trailer fields set via response.addTrailers(), pre-rendered as
     * "name: value\r\n" lines. Written between the terminating 0 chunk and the
     * final CRLF of a chunked response (RFC 9112 7.1.2); non-empty also forces
     * chunked framing for the response body. HTTP_NODE_HAS_RESPONSE_TRAILERS in
     * the shared flags word mirrors !empty(). */
    std::string nodeHttpResponseTrailers;
    bool headersCompleted = false;
    /* Timeout sweep already reported this message; reset when it completes. */
    bool requestTimeoutReported = false;
    /* socket.end() or destroy() was called, and its shutdown or close waits behind bytes that the peer has yet to take. */
    bool refusesRequests = false;
    bool hasRefusedRequest = false;
    /* Fewer are all read: a close over unread requests resets the connection, and the peer loses the rest of its reply. */
    static constexpr uint16_t REFUSED_REQUESTS_BEFORE_PAUSE = 1024;
    uint16_t refusedRequestCount = 0;
    /* It refuses requests, and none of its unsent bytes belong to a response. */
    bool isRefusingWithoutResponse() const {
        return refusesRequests && !(this->state & (HttpResponseData<SSL>::HTTP_STATUS_CALLED | HttpResponseData<SSL>::HTTP_RESPONSE_PENDING));
    }
    /* The parse error that set HTTP_NODE_PARSING_STOPPED, if one did. */
    HttpParserError parseError = HTTP_PARSER_ERROR_NONE;

    void releaseBuffers() {
        HttpResponseData<SSL, false>::releaseBuffers();
        std::string().swap(nodeHttpResponseTrailers);
        this->state &= ~HttpResponseData<SSL>::HTTP_NODE_HAS_RESPONSE_TRAILERS;
    }
};

/* Readable name for the IsNodeHttp=true specialization (used by the node:http
 * bindings). */
template <bool SSL>
using NodeHttpResponseData = HttpResponseData<SSL, true>;

}
