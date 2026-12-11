#ifndef UWS_H2CONTEXT_H
#define UWS_H2CONTEXT_H

// clang-format off

/* HTTP/2 (RFC 9113) server transport for Bun.serve.
 *
 * Connections arrive here from HttpContext<SSL> once ALPN selected "h2" (or a
 * cleartext client sent the prior-knowledge preface); the us_socket_t is
 * adopted into this context's group in place and its ext block repointed at a
 * heap Http2Connection. Each request stream is an Http2Response, which
 * exposes the same method surface as HttpResponse<SSL> / Http3Response so the
 * layers above stay transport-agnostic.
 *
 * Lifetime rule: an Http2Response* handed to a route handler stays valid
 * until its onAborted fires. Streams retire (both directions closed or reset)
 * into a per-connection pendingFree list and are only deleted from
 * loop-driven frames — socket event epilogues and the embedder's deferred
 * drain pass (scheduleDrain -> drain()) — never from inside an API call, so a
 * caller's own pointer can't die under it. */

#include "libusockets.h"
#include "bun-usockets/src/internal/internal.h"
#include "Loop.h"
#include "HttpRouter.h"
#include "HttpContextData.h"
#include "HttpParser.h"
#include "Utilities.h"
#include "HttpResponse.h"
#include "SocketKinds.h"
#include "Hpack.h"
#include "Http2ResponseData.h"
#include "Http3Request.h"

#include <algorithm>
#include <charconv>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <ranges>
#include <span>
#include <string_view>
#include <utility>
#include <vector>

namespace uWS {

using Http2Request = Http3Request;

namespace http2 {


enum FrameType : uint8_t {
    DATA = 0, HEADERS = 1, PRIORITY = 2, RST_STREAM = 3, SETTINGS = 4,
    PUSH_PROMISE = 5, PING = 6, GOAWAY = 7, WINDOW_UPDATE = 8, CONTINUATION = 9,
};

enum Flag : uint8_t {
    END_STREAM = 0x1, ACK = 0x1, END_HEADERS = 0x4, PADDED = 0x8, PRIORITY_FLAG = 0x20,
};

enum ErrorCode : uint32_t {
    ERR_NO_ERROR = 0, ERR_PROTOCOL_ERROR = 1, ERR_INTERNAL_ERROR = 2, ERR_FLOW_CONTROL_ERROR = 3,
    ERR_SETTINGS_TIMEOUT = 4, ERR_STREAM_CLOSED = 5, ERR_FRAME_SIZE_ERROR = 6, ERR_REFUSED_STREAM = 7,
    ERR_CANCEL = 8, ERR_COMPRESSION_ERROR = 9, ERR_CONNECT_ERROR = 10, ERR_ENHANCE_YOUR_CALM = 11,
    ERR_INADEQUATE_SECURITY = 12, ERR_HTTP_1_1_REQUIRED = 13,
};

enum SettingId : uint16_t {
    SETTINGS_HEADER_TABLE_SIZE = 1, SETTINGS_ENABLE_PUSH = 2, SETTINGS_MAX_CONCURRENT_STREAMS = 3,
    SETTINGS_INITIAL_WINDOW_SIZE = 4, SETTINGS_MAX_FRAME_SIZE = 5, SETTINGS_MAX_HEADER_LIST_SIZE = 6,
    /* RFC 8441 §3 */
    SETTINGS_ENABLE_CONNECT_PROTOCOL = 8,
};

static constexpr uint32_t FRAME_HEADER_SIZE = 9;
static constexpr int32_t DEFAULT_WINDOW_SIZE = 65535;
static constexpr int64_t MAX_WINDOW_SIZE = 0x7fffffff;
/* What we accept per frame. Kept at the protocol minimum so a full frame
 * always fits the per-connection reassembly buffer cheaply. */
static constexpr uint32_t LOCAL_MAX_FRAME_SIZE = 16384;
/* Per-stream and per-connection receive windows we advertise. Request
 * bodies are handed to the application as they arrive (and it can pause a
 * stream), so these bound how far a peer can run ahead of the reader. */
/* Advertised per-stream window before the handler asks for the body; grown
 * to LOCAL_STREAM_WINDOW_SIZE by growReceiveWindow() once it does, so peers
 * multiplexing many uploads can't park a full body per stream up front. */
static constexpr uint32_t LOCAL_INITIAL_WINDOW_SIZE = 64 * 1024;
static constexpr uint32_t LOCAL_STREAM_WINDOW_SIZE = 1u << 20;
static constexpr uint32_t LOCAL_CONNECTION_WINDOW_SIZE = 1u << 24;
static constexpr uint32_t LOCAL_MAX_CONCURRENT_STREAMS = 256;
/* Same cap as the HTTP/1 parser (UWS_HTTP_MAX_HEADERS_COUNT). */
static constexpr size_t MAX_HEADER_FIELDS = 200;
static constexpr unsigned MAX_SETTINGS_PER_FRAME = 32;
/* A header block may span this many CONTINUATION frames (the byte cap alone
 * doesn't bound a flood of empty ones). */
static constexpr unsigned MAX_CONTINUATION_FRAMES = 32;
/* A header block (HEADERS + CONTINUATIONs, and its decoded form) may be at
 * most this multiple of SETTINGS_MAX_HEADER_LIST_SIZE before the connection
 * is closed rather than the stream answered 431. */
static constexpr unsigned HEADER_BLOCK_HARD_CAP_FACTOR = 2;
static constexpr uint32_t DEFAULT_MAX_HEADER_LIST_SIZE = 64 * 1024;
/* Stop generating DATA frames once this much is queued on the socket; the
 * remainder waits for on_writable like an HttpResponse<SSL> would. */
static constexpr size_t SOCKET_BACKPRESSURE_HIGH_WATER = 256 * 1024;
/* A peer that keeps sending frames we must answer (PING, SETTINGS, frames on
 * closed streams) while never reading lets `out` grow past what DATA
 * throttling allows; beyond this it is flooding (CVE-2019-9512/9515 class). */
/* Control frames the peer made us queue (PING/SETTINGS ACKs, RST_STREAM and
 * WINDOW_UPDATE for its frames) that it hasn't read; our own responses don't
 * count — those are bounded by SOCKET_BACKPRESSURE_HIGH_WATER per drain. */
static constexpr size_t MAX_QUEUED_CONTROL = 1u << 20;
/* RST_STREAM token bucket (CVE-2023-44487 class): burst, refill per second. */
static constexpr double RESET_BURST = 1000;
static constexpr double RESET_REFILL_PER_SEC = 33;
/* How often a connection looks at the deadlines of its tunnels: the granularity of a socket timeout. */
static constexpr unsigned TUNNEL_DEADLINE_TICK_S = 4;

static constexpr char CLIENT_PREFACE[] = "PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n";
static constexpr uint32_t CLIENT_PREFACE_LEN = 24;

static inline void writeFrameHeader(char *p, uint32_t length, uint8_t type, uint8_t flags, uint32_t streamId) {
    p[0] = (char)(length >> 16);
    p[1] = (char)(length >> 8);
    p[2] = (char) length;
    p[3] = (char) type;
    p[4] = (char) flags;
    p[5] = (char)((streamId >> 24) & 0x7f);
    p[6] = (char)(streamId >> 16);
    p[7] = (char)(streamId >> 8);
    p[8] = (char) streamId;
}

static inline uint32_t readU32BE(const unsigned char *p) {
    return ((uint32_t) p[0] << 24) | ((uint32_t) p[1] << 16) | ((uint32_t) p[2] << 8) | (uint32_t) p[3];
}

static inline void writeU32BE(char *p, uint32_t v) {
    p[0] = (char)(v >> 24); p[1] = (char)(v >> 16); p[2] = (char)(v >> 8); p[3] = (char) v;
}

}

struct Http2Connection;
struct Http2Context;

/* One request/response stream. */
struct Http2Response {
    Http2Connection *conn;
    uint32_t id;
    int32_t sendWindow;
    /* DATA bytes consumed on this stream not yet returned via WINDOW_UPDATE. */
    uint32_t unackedReceive = 0;
    uint32_t receiveWindow = http2::LOCAL_INITIAL_WINDOW_SIZE;
    bool wide = false;
    uint64_t declaredContentLength = NO_CONTENT_LENGTH;
    uint64_t receivedBodyBytes = 0;

    /* END_STREAM received / sent. A reset (either direction) closes both. */
    bool remoteClosed = false;
    bool localClosed = false;
    bool reset = false;
    /* inStream has been given its fin=true call. */
    bool finDelivered = false;
    bool paused = false;
    /* Linked in conn->writable. */
    bool wantsWrite = false;
    /* setTimeout(): this stream's idle budget in seconds; 0 = never time
     * out, 255 = use the context default. The connection applies the most
     * permissive value among its open streams. */
    uint8_t timeoutS = 255;
    uint8_t pausedTimeoutS = 255;
    /* Retired: out of conn->streams, waiting in pendingFree for deletion. */
    bool dead = false;
    /* The request is an Extended CONNECT for "websocket" (RFC 8441 §4). */
    bool websocketConnect = false;
    /* acceptTunnel() answered it: DATA is the tunnel's in both directions, and either side ends its half on its own. */
    bool tunnel = false;
    bool tunnelDeadlineArmed = false;
    /* Listed in conn->readRequests. */
    bool readRequested = false;
    std::chrono::steady_clock::time_point tunnelDeadline;

    Http2ResponseData data;

    Http2Response(Http2Connection *c, uint32_t streamId, int32_t window) : conn(c), id(streamId), sendWindow(window) {}

    Http2ResponseData *getHttpResponseData() { return &data; }

    /* ── HttpResponse<SSL>-shaped surface ─────────────────────────────── */

    Http2Response *writeStatus(std::string_view status) {
        if (data.state & Http2ResponseData::HTTP_STATUS_CALLED) return this;
        data.state |= Http2ResponseData::HTTP_STATUS_CALLED;
        std::string_view code = status.size() >= 3 ? status.substr(0, 3) : std::string_view{"200"};
        data.appendHeader(":status", 7, code.data(), (unsigned) code.size());
        return this;
    }

    Http2Response *writeHeader(std::string_view key, std::string_view value) {
        writeStatus("200");
        switch (classifyResponseField(key, value)) {
        case ResponseField::Other: break;
        case ResponseField::Date: data.state |= Http2ResponseData::HTTP_WROTE_DATE_HEADER; break;
        /* The body that is sent decides the length, and §8.2.2 forbids the connection-specific fields. */
        default: return this;
        }
        data.appendHeader(key.data(), (unsigned) key.size(), value.data(), (unsigned) value.size());
        return this;
    }

    /* As content-length it declares the length of the body. */
    Http2Response *writeHeader(std::string_view key, uint64_t value) {
        writeStatus("200");
        if (key.size() == 14 && asciiIEquals(key, "content-length")) data.state |= Http2ResponseData::HTTP_WROTE_CONTENT_LENGTH_HEADER;
        char buf[utils::U64_MAX_DIGITS];
        auto r = std::to_chars(buf, buf + sizeof(buf), value);
        data.appendHeader(key.data(), (unsigned) key.size(), buf, (unsigned) (r.ptr - buf));
        return this;
    }

    inline void writeMark();
    inline Http2Response *writeContinue();
    inline void flushHeaders(bool immediately = false);
    inline bool write(std::string_view chunk, size_t *writtenPtr = nullptr);
    /* Both parts in one DATA frame if they fit what may be sent now, else one after the other. False if some of it waits. */
    inline bool writeTunnelFrame(std::string_view head, std::string_view payload);
    void end(std::string_view body = {}, bool closeConnection = false) {
        internalEnd(body, body.length(), false, closeConnection);
    }
    std::pair<bool, bool> tryEnd(std::string_view body, uint64_t total = 0, bool closeConnection = false) {
        bool ok = internalEnd(body, total, true, closeConnection);
        return {ok, ok || hasResponded()};
    }
    inline void endWithoutBody();
    /* See HttpResponse. A refusal ends this stream and leaves the connection's other streams alone. */
    inline bool acceptRequestBody();
    inline void refuseRequestBody();
    inline bool sendTerminatingChunk(bool closeConnection = false);

    bool hasResponded() { return !(data.state & Http2ResponseData::HTTP_RESPONSE_PENDING); }
    size_t getBufferedAmount() { return data.backpressure.length(); }

    inline Http2Response *pause();
    inline Http2Response *resume();
    /* The handler started consuming the body: widen this stream's window. */
    inline void growReceiveWindow();
    inline Http2Response *cork(MoveOnlyFunction<void()> &&fn);
    /* RST_STREAM: the transport-level equivalent of dropping an
     * HTTP/1 socket mid-response. */
    /* RST_STREAM (unless already closed both ways) and retire. */
    inline void close(http2::ErrorCode code = http2::ERR_CANCEL);
    inline void setTimeout(uint8_t seconds);
    inline void resetTimeout();
    /* An Extended CONNECT for "websocket" that is unanswered, with both sides open. */
    bool canAcceptTunnel() const {
        return websocketConnect && !tunnel && !dead && !localClosed && !remoteClosed && !(data.state & Http2ResponseData::HTTP_WRITE_CALLED);
    }
    /* Answers the Extended CONNECT with 200 and the headers written so far. */
    inline void acceptTunnel();
    /* onTimeout runs once, that long from now to within half of TUNNEL_DEADLINE_TICK_S. 0 for no deadline. */
    inline void setTunnelDeadline(uint16_t seconds);
    /* inStream runs with no bytes once the handler that is running now has returned, for bytes that were kept from it. */
    inline void requestRead();

    Http2Response *onWritable(void *userData, Http2ResponseData::OnWritableCallback h) {
        data.writableUserData = userData; data.onWritable = h; return this;
    }
    Http2Response *clearOnWritable() { data.onWritable = nullptr; data.writableUserData = nullptr; return this; }
    Http2Response *onAborted(void *userData, Http2ResponseData::OnAbortedCallback h) {
        data.userData = userData; data.onAborted = h; return this;
    }
    Http2Response *clearOnAborted() { data.onAborted = nullptr; return this; }
    Http2Response *onTimeout(void *userData, Http2ResponseData::OnTimeoutCallback h) {
        data.onTimeout = h; if (h) data.userData = userData; return this;
    }
    Http2Response *clearOnTimeout() { data.onTimeout = nullptr; return this; }
    void onData(void *userData, Http2ResponseData::OnDataCallback h) {
        data.inStream = h;
        if (h) data.userData = userData;
    }
    /* Same contract as Http3Response: leave onAborted armed so the deferred
     * free can tell the holder its pointer is about to die. */
    Http2Response *clearOnWritableAndAborted() { data.onWritable = nullptr; return this; }

    /* The stream/connection window reopened or the socket drained. Returns
     * false while still blocked. */
    inline bool drain();

private:
    inline bool internalEnd(std::string_view body, uint64_t totalSize, bool optional, bool closeConnection);
    inline void markDone();
    inline void refuseTunnel();
};

/* Per-connection state; the socket ext block holds a pointer to this. */
struct Http2Connection {
    us_socket_t *s;
    Http2Context *ctx;
    Hpack hpack;

    /* Inbound: partial frame reassembly, and HEADERS+CONTINUATION block. */
    BackPressure in;
    BackPressure headerBlock;
    uint32_t headerBlockStream = 0;
    uint8_t headerBlockFlags = 0;
    bool expectingContinuation = false;
    unsigned continuationFrames = 0;
    uint8_t prefaceOffset = 0;
    bool settingsReceived = false;

    size_t queuedControl = 0;
    /* Bytes from the head of `out` that must leave before every queued control frame has. */
    size_t controlEnd = 0;
    /* Set when response HEADERS/DATA were queued since the last flush. */
    bool wroteStreamBytes = false;
    /* Set by frames that make progress on a stream during onData. */
    bool progressed = false;
    /* Per-stream byte budget for the current drainWritable() pass; 0 = none. */
    size_t drainSlice = 0;
    /* Outbound bytes not yet accepted by the socket. */
    /* Pending output. Inside a socket event `out` points at the context's
     * loop-shared buffer (one allocation reused by every connection, like
     * HTTP/1's cork buffer); whatever the kernel doesn't take by the end of
     * the event is moved into ownOut. Outside an event it is ownOut. */
    BackPressure ownOut;
    BackPressure *out = &ownOut;

    uint32_t peerMaxFrameSize = 16384;
    int32_t peerInitialWindowSize = http2::DEFAULT_WINDOW_SIZE;
    int64_t connSendWindow = http2::DEFAULT_WINDOW_SIZE;
    uint32_t connUnackedReceive = 0;

    /* Highest client stream id seen (protocol checks) vs. highest one handed
     * to a handler (what GOAWAY reports as possibly acted upon, §6.8). */
    uint32_t lastStreamId = 0;
    uint32_t lastProcessedStreamId = 0;
    bool goawaySent = false;
    bool goawayReceived = false;
    bool peerEnabledConnectProtocol = false;
    double resetTokens = http2::RESET_BURST;
    std::chrono::steady_clock::time_point resetRefilledAt = std::chrono::steady_clock::now();

    /* Carried over from the HttpResponseData we replaced so the app's
     * connection filter sees a balanced close. */
    bool filteredOpen = false;
    bool filteredAccept = false;

    /* Held by a frame that dispatches into user code, or by the sweep list. The last one frees a closed connection. */
    struct Pin {
        explicit Pin(Http2Connection *connection) : conn(connection) { conn->busy++; }
        Pin(Pin &&other) noexcept : conn(std::exchange(other.conn, nullptr)) {}
        ~Pin() { if (conn && --conn->busy == 0 && conn->closed) delete conn; }

        Http2Connection *get() const { return conn; }
        Http2Connection *operator->() const { return conn; }
        bool isOutermost() const { return conn->busy == 1; }

    private:
        Http2Connection *conn;
    };

private:
    int busy = 0;

public:
    bool closed = false;
    bool inSweepList = false;

    WTF::Vector<std::unique_ptr<Http2Response>> streams;
    std::vector<Http2Response *> drainedAgain;
    /* Streams we sent RST_STREAM on; frames for them may still be in flight
     * and are ignored (§5.1 closed). Anything else on a closed id is an error. */
    uint32_t resetByUs[http2::LOCAL_MAX_CONCURRENT_STREAMS] = {};
    unsigned resetByUsNext = 0;
    bool headerBlockSelfDependent = false;
    uint32_t resetByPeer[http2::LOCAL_MAX_CONCURRENT_STREAMS] = {};
    unsigned resetByPeerNext = 0;
    void noteResetByUs(uint32_t id) { resetByUs[resetByUsNext++ % http2::LOCAL_MAX_CONCURRENT_STREAMS] = id; }
    bool wasResetByUs(uint32_t id) const { for (uint32_t r : resetByUs) if (r == id) return true; return false; }
    void noteResetByPeer(uint32_t id) { resetByPeer[resetByPeerNext++ % http2::LOCAL_MAX_CONCURRENT_STREAMS] = id; }
    bool wasResetByPeer(uint32_t id) const { for (uint32_t r : resetByPeer) if (r == id) return true; return false; }
    std::vector<Http2Response *> writable;
    std::vector<Http2Response *> draining;
    WTF::Vector<std::unique_ptr<Http2Response>> pendingFree;
    /* Seconds of silence before onTimeout; recomputed when a stream sets a
     * timeout or retires (see Http2Response::timeoutS). */
    unsigned idleTimeoutS = 0;
    /* An open stream has a timeout of its own, so idleTimeoutS depends on which streams are open. */
    bool customTimeouts = false;
    IdleTimeout idleTimer;
    /* Streams with tunnelDeadlineArmed. While there are any, the socket timeout is their tick. */
    unsigned tunnelDeadlines = 0;
    /* That tick is set. Traffic must not put it off, as it does the idle timeout. */
    bool tunnelTickArmed = false;
    /* Streams with readRequested. */
    std::vector<Http2Response *> readRequests;

    Http2Connection(us_socket_t *socket, Http2Context *context) : s(socket), ctx(context) {}

    Http2Response *openStream(uint32_t id) {
        streams.append(std::make_unique<Http2Response>(this, id, peerInitialWindowSize));
        return streams.last().get();
    }

    Http2Response *findStream(uint32_t id) {
        /* Newest streams are the busy ones. */
        for (auto &stream : streams | std::views::reverse) if (stream->id == id) return stream.get();
        return nullptr;
    }

    /* ── outbound ─────────────────────────────────────────────────────── */

    void writeFrame(uint8_t type, uint8_t flags, uint32_t streamId, const char *payload, uint32_t length) {
        char header[http2::FRAME_HEADER_SIZE];
        http2::writeFrameHeader(header, length, type, flags, streamId);
        out->reserve(out->length() + http2::FRAME_HEADER_SIZE + length);
        out->append(header, http2::FRAME_HEADER_SIZE);
        out->append(payload, length);
    }

    /* A control frame the peer's input obliged us to send; see MAX_QUEUED_CONTROL. */
    void writeControlFrame(uint8_t type, uint8_t flags, uint32_t streamId, const char *payload, uint32_t length) {
        queuedControl += http2::FRAME_HEADER_SIZE + length;
        writeFrame(type, flags, streamId, payload, length);
        controlEnd = out->length();
    }

    inline void writeSettings();

    void writeWindowUpdate(uint32_t streamId, uint32_t increment) {
        char payload[4];
        http2::writeU32BE(payload, increment & 0x7fffffff);
        queuedControl += http2::FRAME_HEADER_SIZE + 4;
        writeFrame(http2::WINDOW_UPDATE, 0, streamId, payload, 4);
        controlEnd = out->length();
    }

    void writeRstStream(uint32_t streamId, http2::ErrorCode code) {
        queuedControl += http2::FRAME_HEADER_SIZE + 4;
        noteResetByUs(streamId);
        char payload[4];
        http2::writeU32BE(payload, code);
        writeFrame(http2::RST_STREAM, 0, streamId, payload, 4);
        controlEnd = out->length();
    }

    void writeGoaway(http2::ErrorCode code) {
        char payload[8];
        http2::writeU32BE(payload, lastProcessedStreamId);
        http2::writeU32BE(payload + 4, code);
        writeFrame(http2::GOAWAY, 0, 0, payload, 8);
        goawaySent = true;
    }

    inline uint32_t maxHeaderListSize();
    inline void writeHeaderBlock(Http2Response *stream, bool endStream);
    inline void writeInformational(Http2Response *stream, std::string_view status);

    /* How many body bytes `stream` may put on the wire right now: the
     * smaller of both windows, and no more than tops `out` up to the
     * high-water mark (so a large body is framed incrementally as the socket
     * drains rather than copied wholesale). */
    size_t sendAllowance(Http2Response *stream) {
        if (out->length() >= http2::SOCKET_BACKPRESSURE_HIGH_WATER) return 0;
        int64_t w = std::min<int64_t>(stream->sendWindow, connSendWindow);
        if (w <= 0) return 0;
        size_t n = std::min<size_t>((size_t) w, http2::SOCKET_BACKPRESSURE_HIGH_WATER - out->length());
        /* Inside a drain pass each stream is limited to its slice. */
        if (drainSlice) n = std::min(n, drainSlice);
        return n;
    }

    /* Frame up to the current allowance of `body` as DATA. END_STREAM rides on
     * the last frame only when everything fit. Returns bytes consumed. */
    size_t writeData(Http2Response *stream, const char *body, size_t length, bool endStream) {
        size_t allowed = std::min(length, sendAllowance(stream));
        if (length && !allowed) return 0;
        out->reserve(out->length() + allowed + http2::FRAME_HEADER_SIZE * (allowed / peerMaxFrameSize + 1));
        size_t sent = 0;
        do {
            uint32_t chunk = (uint32_t) std::min<size_t>(allowed - sent, peerMaxFrameSize);
            bool last = sent + chunk == length;
            writeFrame(http2::DATA, (last && endStream) ? http2::END_STREAM : 0, stream->id, body + sent, chunk);
            sent += chunk;
        } while (sent < allowed);
        stream->sendWindow -= (int32_t) sent;
        connSendWindow -= (int64_t) sent;
        if (sent) wroteStreamBytes = true;
        if (endStream && sent == length) stream->localClosed = true;
        return sent;
    }

    /* `first` and `second` as one DATA frame, or nothing if the windows, the frame size or the socket don't take both now. */
    bool writeDataPair(Http2Response *stream, std::string_view first, std::string_view second) {
        size_t length = first.length() + second.length();
        if (length > peerMaxFrameSize || length > sendAllowance(stream)) return false;
        char header[http2::FRAME_HEADER_SIZE];
        http2::writeFrameHeader(header, (uint32_t) length, http2::DATA, 0, stream->id);
        out->reserve(out->length() + http2::FRAME_HEADER_SIZE + length);
        out->append(header, http2::FRAME_HEADER_SIZE);
        out->append(first.data(), first.length());
        out->append(second.data(), second.length());
        stream->sendWindow -= (int32_t) length;
        connSendWindow -= (int64_t) length;
        if (length) wroteStreamBytes = true;
        return true;
    }

    void writeEndStream(Http2Response *stream) {
        writeFrame(http2::DATA, http2::END_STREAM, stream->id, nullptr, 0);
        stream->localClosed = true;
    }

    void markWantsWrite(Http2Response *stream) {
        if (stream->wantsWrite || stream->dead) return;
        stream->wantsWrite = true;
        writable.push_back(stream);
    }

    void flush() {
        bool wrote = false;
        while (out->length() && !closed) {
            int chunk = (int) std::min<size_t>(out->length(), 1u << 30);
            int written = us_socket_write(s, out->data(), chunk);
            if (written <= 0) break;
            /* The shared buffer keeps its allocation; a connection's own one
             * is given back once drained. */
            if (out == &ownOut) out->erase((size_t) written);
            else out->consume((size_t) written);
            if ((size_t) written >= controlEnd) { controlEnd = 0; queuedControl = 0; }
            else controlEnd -= (size_t) written;
            wrote = true;
        }
        /* Only response HEADERS/DATA leaving count as activity; a PING ACK
         * going out must not keep a stalled connection alive. */
        if (wrote && wroteStreamBytes && !closed) touch();
        if (out->length() == 0) wroteStreamBytes = false;
    }

    /* Use the context's shared buffer for this event if nothing of ours is
     * pending and no other connection holds it. */
    inline void borrowSharedOut();
    /* Give it back: flush, then move any remainder into ownOut. */
    inline void returnSharedOut();

    bool wantsDrain() {
        return !closed && !writable.empty() && connSendWindow > 0 &&
               out->length() < http2::SOCKET_BACKPRESSURE_HIGH_WATER;
    }

    /* flush, and while the socket keeps accepting everything, keep framing
     * what blocked streams have queued (a socket that never backs up never
     * raises on_writable). Calls out to onWritable handlers. */
    void pump() {
        flush();
        while (out->length() == 0 && wantsDrain()) {
            drainWritable();
            if (closed || out->length() == 0) break;
            flush();
        }
    }

    /* API calls arriving outside a socket event (a JS stream pull, a settled
     * promise) are flushed by the deferred pass; inside one, by its epilogue.
     * Streams still blocked on the high-water mark are pumped from the loop
     * hook rather than here, so a caller is never re-entered through another
     * stream's onWritable. */
    inline void scheduleFlush();

    bool drainedAfterGoaway() {
        return !closed && !us_socket_is_shut_down(s) && streams.isEmpty() && (goawaySent || goawayReceived) && out->length() == 0;
    }

    /* The graceful close, once drainedAfterGoaway() holds. The kernel may still hold the end of a response, and
     * close(2) would drop it as soon as another frame (a WINDOW_UPDATE, say) arrives. No frame is read or written after it. */
    /* The connection counts as open until the peer has answered: a program that exits once stop() resolves would reset what the kernel hasn't delivered. */
    void finish() {
        us_socket_close_lingering(s);
    }

    bool takeResetToken() {
        auto now = std::chrono::steady_clock::now();
        double elapsed = std::chrono::duration<double>(now - resetRefilledAt).count();
        resetRefilledAt = now;
        resetTokens = std::min(http2::RESET_BURST, resetTokens + elapsed * http2::RESET_REFILL_PER_SEC);
        if (resetTokens < 1) return false;
        resetTokens -= 1;
        return true;
    }

    inline void drainWritable();
    inline void streamMaybeClosed(Http2Response *stream);
    inline void retireStream(Http2Response *stream, bool abortNow);
    inline void recomputeIdleTimeout();
    inline void touch();
    /* Runs onTimeout for the tunnels whose deadline has passed. */
    inline void expireTunnelDeadlines();
    /* Runs inStream for the streams that asked for it with requestRead(). */
    inline void runReadRequests();
    inline void replenishStreamWindow(Http2Response *stream, uint32_t bytes);

    /* ── inbound ──────────────────────────────────────────────────────── */

    inline void onData(const char *data, size_t length);
    /* false: the connection reads no more. */
    inline bool parse(const char *data, size_t length);
    inline bool handleFrame(uint8_t type, uint8_t flags, uint32_t streamId, const unsigned char *payload, uint32_t length);
    inline bool handleHeaderBlock(uint32_t streamId, uint8_t flags, const unsigned char *block, size_t length);
    /* `flowLength` is the whole frame payload (padding counts against the
     * window); body/bodyLength is the data with padding already stripped. */
    inline bool handleData(Http2Response *stream, bool fin, uint32_t flowLength, const unsigned char *body, uint32_t bodyLength);
    inline bool handleSettings(uint8_t flags, const unsigned char *payload, uint32_t length);
    inline bool connectionError(http2::ErrorCode code);
    /* false: the connection was closed (re-entrancy, or the peer ran out of
     * reset tokens — a stream it forced us to reset counts like one it reset). */
    inline bool streamError(uint32_t streamId, Http2Response *stream, http2::ErrorCode code);
};

struct Http2Context {
    template <bool> friend struct TemplatedApp;

    /* group.ext == this; sockets recover us via us_socket_group_ext(). */
    us_socket_group_t group{};

    struct RouterData {
        Http2Response *httpResponse;
        Http2Request *httpRequest;
    };
    HttpRouter<RouterData> router;

    Loop *loop = nullptr;
    /* The HttpContextData<SSL> we take connections from: its filter handlers
     * count our connections too, and its flags/limits apply to us. */
    void *parent = nullptr;
    HttpFlags *parentFlags = nullptr;
    uint64_t *parentMaxHeaderSize = nullptr;
    void (*notifyParentClosed)(void *parent, us_socket_t *s, bool filteredOpen, bool filteredAccept) = nullptr;
    void (*detachFromParent)(void *parent, Http2Context *ctx) = nullptr;
    /* Seconds without traffic in either direction before a connection is
     * dropped (streams in flight are aborted); 0 disables. */
    unsigned idleTimeoutS = 0;
    uint64_t maxRequestBodySize = UINT64_MAX;
    /* A graceful stop ran. A connection adopted after it (its TLS handshake or
     * cleartext preface was pending) sends GOAWAY with its first stream. */
    bool stopping = false;

    /* Output buffer lent to whichever connection is inside a socket event;
     * see Http2Connection::out. */
    BackPressure sharedOut;
    Http2Connection *sharedOutHolder = nullptr;

    /* Scratch shared by every connection on this context. */
    HpackBuffer decodeBuffer;
    HpackBuffer encodeBuffer;

    std::vector<Http2Connection::Pin> sweepList;

    static Http2Connection *connection(us_socket_t *s) {
        return *(Http2Connection **) us_socket_ext(s);
    }

    uint32_t maxHeaderListSize() {
        uint64_t v = parentMaxHeaderSize && *parentMaxHeaderSize ? *parentMaxHeaderSize : (BUN_DEFAULT_MAX_HTTP_HEADER_SIZE ? BUN_DEFAULT_MAX_HTTP_HEADER_SIZE : http2::DEFAULT_MAX_HEADER_LIST_SIZE);
        return v > 0xffffff ? 0xffffff : (uint32_t) v;
    }

    Http2Context(Loop *loop, unsigned idleTimeoutS, uint64_t maxRequestBodySize) : loop(loop), idleTimeoutS(idleTimeoutS), maxRequestBodySize(maxRequestBodySize) {
        us_socket_group_init(&group, (us_loop_t *) loop, &vtable, this);
    }

    ~Http2Context() {
        closeAll(0);
        if (parent && detachFromParent) detachFromParent(parent, this);
        us_socket_group_deinit(&group);
    }

    /* Hook into an HttpContext<SSL>'s data so its connections can migrate here. */
    template <bool SSL>
    void attach(HttpContextData<SSL> *data, bool allowHttp1) {
        parent = data;
        parentFlags = &data->flags;
        parentMaxHeaderSize = &data->maxHeaderSize;
        data->http2Context = this;
        data->allowHttp1 = allowHttp1;
        detachFromParent = [](void *p, Http2Context *ctx) { ctx->detach((HttpContextData<SSL> *) p); };
        data->onHttp2 = [](void *ctx, us_socket_t *s, char *initialData, int initialLength, unsigned prefaceConsumed) {
            if (us_socket_is_closed(s) || us_socket_is_shut_down(s)) return s;
            HttpResponseData<SSL> *rd = (HttpResponseData<SSL> *) us_socket_ext(s);
            bool filteredOpen = rd->filteredOpen, filteredAccept = rd->filteredAccept;
            ((AsyncSocket<SSL> *) s)->uncorkWithoutSending();
            rd->~HttpResponseData<SSL>();
            return ((Http2Context *) ctx)->adopt(s, filteredOpen, filteredAccept, initialData, initialLength, prefaceConsumed);
        };
        notifyParentClosed = [](void *p, us_socket_t *s, bool filteredOpen, bool filteredAccept) {
            HttpContextData<SSL> *d = (HttpContextData<SSL> *) p;
            if (filteredOpen) for (auto &f : d->filterHandlers) f((HttpResponse<SSL> *) s, -1);
            if (filteredAccept) for (auto &f : d->filterHandlers) f((HttpResponse<SSL> *) s, -2);
        };
    }

    /* Either side may be destroyed first; whichever goes clears the links. */
    template <bool SSL>
    void detach(HttpContextData<SSL> *data) {
        if (data->http2Context == this) {
            data->http2Context = nullptr;
            data->onHttp2 = nullptr;
            data->allowHttp1 = true;
        }
        parent = nullptr;
        parentFlags = nullptr;
        parentMaxHeaderSize = nullptr;
        notifyParentClosed = nullptr;
        detachFromParent = nullptr;
    }

    /* Take over `s`, whose previous ext has already been destructed. Bytes
     * that arrived with the preface are fed straight in; `prefaceConsumed`
     * preface bytes were already matched by the caller. */
    us_socket_t *adopt(us_socket_t *s, bool filteredOpen, bool filteredAccept, const char *initialData, int initialLength, unsigned prefaceConsumed) {
        us_socket_adopt(s, &group, US_SOCKET_KIND_DYNAMIC, -1, -1);
        Http2Connection *conn = new Http2Connection(s, this);
        conn->filteredOpen = filteredOpen;
        conn->filteredAccept = filteredAccept;
        conn->prefaceOffset = (uint8_t) prefaceConsumed;
        *(Http2Connection **) us_socket_ext(s) = conn;
        s->flags.allow_half_open = 0;
        conn->idleTimeoutS = idleTimeoutS;
        /* The first stream arms the connection's own timeout. */
        conn->idleTimer.arm(s, stopping ? timeoutAfterStop(idleTimeoutS) : idleTimeoutS);
        conn->writeSettings();
        if (initialLength > 0) {
            conn->onData(initialData, (size_t) initialLength);
            return s;
        }
        conn->flush();
        return s;
    }

    void onHttp(std::string_view method, std::string_view pattern,
                MoveOnlyFunction<void(Http2Response *, Http2Request *)> &&handler) {
        std::span<const std::string_view> methods = method == "*" ? std::span<const std::string_view>(router.ANY_METHOD_TREES) : std::span<const std::string_view>(&method, 1);
        router.add(methods, pattern, [handler = std::move(handler)](auto *r) mutable {
            /* Copy out: the handler may reload routes, replacing `router`
             * (and its user data) while we're inside it. */
            Http2Request *req = r->getUserData().httpRequest;
            Http2Response *res = r->getUserData().httpResponse;
            req->setYield(false);
            req->setParameters(r->getParameters());
            handler(res, req);
            return !req->getYield();
        }, method == "*" ? router.LOW_PRIORITY : router.MEDIUM_PRIORITY);
    }

    /* server.reload(): drop all routes. Safe from inside a handler: the
     * route lambda copied what it needs and returns straight after. */
    void clearRoutes() { router = decltype(router){}; }

    /* fn may close connections (and run JS that closes others), so snapshot
     * the group's list first and pin each entry across the call. */
    template <typename F> void forEachConnection(F &&fn) {
        std::vector<Http2Connection::Pin> list;
        for (us_socket_t *s = group.head_sockets; s; s = s->next) {
            Http2Connection *conn = connection(s);
            if (!conn->closed) list.emplace_back(conn);
        }
        for (auto &entry : list) {
            Http2Connection::Pin conn = std::move(entry);
            if (!conn->closed) fn(conn.get());
        }
    }

    /* GOAWAY every connection and close it. Streams still in flight get
     * onAborted, as TemplatedApp::close() does for HTTP/1 sockets. */
    void closeAll(int thread_ends) {
        forEachConnection([thread_ends](Http2Connection *conn) {
            if (!conn->goawaySent) conn->writeGoaway(http2::ERR_NO_ERROR);
            conn->flush();
            thread_ends ? us_socket_close(conn->s, LIBUS_SOCKET_CLOSE_CODE_FAST_SHUTDOWN, nullptr) : us_socket_close_now(conn->s);
        });
    }

    void reportGone(Http2Connection *conn) {
        if (notifyParentClosed) {
            notifyParentClosed(parent, conn->s, std::exchange(conn->filteredOpen, false), std::exchange(conn->filteredAccept, false));
        }
    }

    /* Close connections with nothing in flight (after a GOAWAY). With
     * `closeWhenIdle`, busy connections also get GOAWAY so no new streams
     * start and they close once their last stream retires (graceful stop);
     * without it they are left alone. A connection with unsent bytes closes
     * from the epilogue of the writable event that drains them. */
    size_t closeIdle(bool closeWhenIdle) {
        if (closeWhenIdle) stopping = true;
        size_t closedNow = 0;
        forEachConnection([&](Http2Connection *conn) {
            if (!conn->streams.isEmpty() && !closeWhenIdle) return;
            if (!us_socket_is_shut_down(conn->s)) {
                if (!conn->goawaySent) conn->writeGoaway(http2::ERR_NO_ERROR);
                conn->flush();
                if (!conn->drainedAfterGoaway()) return;
                conn->finish();
                closedNow++;
            }
            /* Only the graceful stop waits for the peer's answer. */
            if (!closeWhenIdle) reportGone(conn);
        });
        return closedNow;
    }

    /* Installed by the embedder: arrange for sweep() to run soon, outside the
     * current call stack (Bun posts it to the event loop's deferred task
     * queue, which runs after the current JS task and its microtasks). */
    void (*scheduleDrain)(void *user, Http2Context *ctx) = nullptr;
    void *scheduleDrainUser = nullptr;

    bool drainScheduled = false;

    void scheduleSweep(Http2Connection *conn) {
        if (conn->inSweepList || conn->closed) return;
        conn->inSweepList = true;
        sweepList.emplace_back(conn);
        if (!drainScheduled && scheduleDrain) {
            drainScheduled = true;
            scheduleDrain(scheduleDrainUser, this);
        }
    }

    /* The embedder's deferred callback: returns whether more work is queued
     * (so a repeating task can stay registered). */
    bool drain() {
        /* Stay "scheduled" across sweep() so re-queues from inside it don't
         * call the hook re-entrantly; whatever is queued afterwards keeps the
         * embedder's task alive via the return value. */
        drainScheduled = true;
        sweep();
        drainScheduled = !sweepList.empty();
        return drainScheduled;
    }

    /* Pump connections whose streams are parked on the high-water mark and
     * free retired streams. Runs from the embedder's deferred queue (see
     * scheduleDrain) and after every socket event on that connection. */
    void sweep() {
        std::vector<Http2Connection::Pin> batch;
        batch.swap(sweepList);
        for (auto &entry : batch) {
            Http2Connection::Pin conn = std::move(entry);
            conn->inSweepList = false;
            if (conn->closed) continue;
            /* Inside its own socket event (the deferred queue runs after every
             * JS callback): the event's epilogue flushes once for the whole
             * batch and frees retired streams. Flushing here would be one
             * write() per response. */
            if (!conn.isOutermost()) continue;
            conn->borrowSharedOut();
            conn->runReadRequests();
            if (conn->closed) continue;
            conn->pump();
            conn->returnSharedOut();
            if (!sweepConnection(conn)) continue;
            if (!conn->readRequests.empty()) scheduleSweep(conn.get());
            if (conn->drainedAfterGoaway()) conn->finish();
        }
    }

    /* Delete retired streams, telling each holder first. Returns false if the connection closed meanwhile. */
    static bool sweepConnection(const Http2Connection::Pin &conn) {
        if (!conn.isOutermost()) {
            /* The sweep list holds it too, so sweep() gets to it. */
            return !conn->closed;
        }
        while (!conn->pendingFree.isEmpty() && !conn->closed) {
            std::unique_ptr<Http2Response> stream = conn->pendingFree.takeLast();
            if (stream->data.onAborted) {
                auto cb = stream->data.onAborted;
                stream->data.onAborted = nullptr;
                cb(stream.get(), stream->data.userData);
            }
        }
        return !conn->closed;
    }

private:
    /* ── socket vtable ────────────────────────────────────────────────── */

    static us_socket_t *onData(us_socket_t *s, char *data, int length) {
        Http2Connection *conn = connection(s);
        if (us_socket_is_shut_down(s)) return s;
        conn->borrowSharedOut();
        conn->onData(data, (size_t) length);
        return s;
    }

    static us_socket_t *onWritable(us_socket_t *s) {
        Http2Connection::Pin conn(connection(s));
        conn->flush();
        conn->borrowSharedOut();
        if (!conn->closed) conn->drainWritable();
        return epilogue(conn, s);
    }

    static us_socket_t *onClose(us_socket_t *s, int, void *) {
        Http2Connection::Pin conn(connection(s));
        Http2Context *ctx = conn->ctx;
        conn->closed = true;
        if (ctx->sharedOutHolder == conn.get()) { ctx->sharedOut.clear(); ctx->sharedOutHolder = nullptr; conn->out = &conn->ownOut; }
        for (auto &stream : conn->streams) {
            stream->dead = true;
            conn->pendingFree.append(std::move(stream));
        }
        conn->streams.clear();
        conn->writable.clear();
        conn->draining.clear();
        conn->readRequests.clear();
        /* Every holder learns its Http2Response* is going away. The objects
         * themselves are deleted with the connection once no frame of ours
         * is still running (~Http2Connection). */
        for (auto &stream : conn->pendingFree) {
            if (stream->data.onAborted) {
                auto cb = stream->data.onAborted;
                stream->data.onAborted = nullptr;
                cb(stream.get(), stream->data.userData);
            }
        }
        ctx->reportGone(conn.get());
        return s;
    }

    /* No traffic either way for idleTimeoutS (or a drained going-away
     * connection): streams in flight are aborted through onClose. */
    static us_socket_t *onTimeout(us_socket_t *s) {
        Http2Connection::Pin conn(connection(s));
        if (conn->tunnelDeadlines) {
            /* A tunnel keeps its connection from idling out (acceptTunnel), so this is only the tick for the deadlines. */
            conn->tunnelTickArmed = false;
            conn->borrowSharedOut();
            conn->expireTunnelDeadlines();
            if (!conn->closed) conn->touch();
            return epilogue(conn, s);
        }
        if (conn->idleTimer.rearmIfPeerStillReads(s, conn->idleTimeoutS)) return s;
        auto open = WTF::map(conn->streams, [](auto &stream) { return stream.get(); });
        for (Http2Response *stream : open) {
            if (!stream->dead && stream->data.onTimeout) stream->data.onTimeout(stream, stream->data.userData);
        }
        if (conn->closed) return s;
        if (!conn->goawaySent) conn->writeGoaway(http2::ERR_NO_ERROR);
        conn->flush();
        /* With no stream to abort, a TLS close can wait for the peer's close_notify, so a request that crosses the GOAWAY isn't reset. */
        if (conn->streams.isEmpty()) return us_socket_close(s, 0, nullptr);
        return us_socket_close_now(s);
    }

    static us_socket_t *onEnd(us_socket_t *s) {
        Http2Connection *conn = connection(s);
        conn->flush();
        return us_socket_close(s, 0, nullptr);
    }

    /* After user code ran from a socket event: push bytes out, free what
     * retired, finish a drained going-away connection. */
    static us_socket_t *epilogue(const Http2Connection::Pin &conn, us_socket_t *s) {
        if (conn->closed) {
            conn->returnSharedOut();
            return s;
        }
        conn->runReadRequests();
        if (conn->closed) {
            conn->returnSharedOut();
            return s;
        }
        conn->pump();
        conn->returnSharedOut();
        if (!sweepConnection(conn)) return s;
        if (!conn->readRequests.empty()) conn->ctx->scheduleSweep(conn.get());
        if (conn->drainedAfterGoaway()) conn->finish();
        return s;
    }

    static inline const us_socket_vtable_t vtable = {
        /* on_open */             nullptr,
        /* on_data */             &onData,
        /* on_fd */               nullptr,
        /* on_writable */         &onWritable,
        /* on_close */            &onClose,
        /* on_timeout */          &onTimeout,
        /* on_end */              &onEnd,
        /* on_connect_error */    nullptr,
        /* on_connecting_error */ nullptr,
        /* on_handshake */        nullptr,
    };

    friend struct Http2Connection;
};

/* ─── Http2Connection out-of-line ─────────────────────────────────────────── */

inline uint32_t Http2Connection::maxHeaderListSize() { return ctx->maxHeaderListSize(); }

inline void Http2Connection::writeSettings() {
    char payload[6 * 5];
    char *p = payload;
    auto put = [&](uint16_t id, uint32_t value) {
        p[0] = (char)(id >> 8); p[1] = (char) id; http2::writeU32BE(p + 2, value); p += 6;
    };
    put(http2::SETTINGS_MAX_CONCURRENT_STREAMS, http2::LOCAL_MAX_CONCURRENT_STREAMS);
    put(http2::SETTINGS_INITIAL_WINDOW_SIZE, http2::LOCAL_INITIAL_WINDOW_SIZE);
    put(http2::SETTINGS_MAX_FRAME_SIZE, http2::LOCAL_MAX_FRAME_SIZE);
    put(http2::SETTINGS_MAX_HEADER_LIST_SIZE, maxHeaderListSize());
    put(http2::SETTINGS_ENABLE_CONNECT_PROTOCOL, 1);
    writeFrame(http2::SETTINGS, 0, 0, payload, (uint32_t)(p - payload));
    writeWindowUpdate(0, http2::LOCAL_CONNECTION_WINDOW_SIZE - http2::DEFAULT_WINDOW_SIZE);
}

inline void Http2Connection::touch() {
    if (us_socket_is_shut_down(s)) return;
    if (!tunnelDeadlines) {
        tunnelTickArmed = false;
        idleTimer.arm(s, idleTimeoutS);
    } else if (!tunnelTickArmed) {
        tunnelTickArmed = true;
        us_socket_timeout(s, http2::TUNNEL_DEADLINE_TICK_S);
    }
}

inline void Http2Connection::expireTunnelDeadlines() {
    /* A socket timeout is as coarse as the tick, so a deadline is met by the tick that is nearest to it. */
    auto now = std::chrono::steady_clock::now() + std::chrono::seconds(http2::TUNNEL_DEADLINE_TICK_S) / 2;
    /* A handler may retire any stream. */
    std::vector<Http2Response *> due;
    for (auto &stream : streams) {
        if (stream->tunnelDeadlineArmed && stream->tunnelDeadline <= now) due.push_back(stream.get());
    }
    for (Http2Response *stream : due) {
        if (closed) return;
        if (stream->dead || !stream->tunnelDeadlineArmed || stream->tunnelDeadline > now) continue;
        stream->setTunnelDeadline(0);
        if (stream->data.onTimeout) stream->data.onTimeout(stream, stream->data.userData);
    }
}

inline void Http2Connection::runReadRequests() {
    /* A handler may retire any stream, which takes it off the list. */
    while (!readRequests.empty() && !closed) {
        Http2Response *stream = readRequests.back();
        readRequests.pop_back();
        stream->readRequested = false;
        if (stream->data.inStream) stream->data.inStream(stream, "", 0, false, stream->data.userData);
    }
}

inline void Http2Connection::recomputeIdleTimeout() {
    /* Most permissive among open streams (0 = never); a stream that never
     * asked counts as the context default, as does a connection with none. */
    unsigned t = streams.isEmpty() ? ctx->idleTimeoutS : 0;
    bool never = streams.isEmpty() && ctx->idleTimeoutS == 0;
    customTimeouts = false;
    for (auto &stream : streams) {
        customTimeouts |= stream->timeoutS != 255;
        unsigned s = stream->timeoutS == 255 ? ctx->idleTimeoutS : stream->timeoutS;
        never |= s == 0;
        t = std::max(t, s);
    }
    idleTimeoutS = never ? 0 : t;
    touch();
}

inline void Http2Connection::borrowSharedOut() {
    if (ownOut.length() != 0 || ctx->sharedOutHolder || closed) return;
    ctx->sharedOutHolder = this;
    out = &ctx->sharedOut;
}

inline void Http2Connection::returnSharedOut() {
    if (out == &ownOut) return;
    if (!closed) flush();
    if (out->length()) ownOut.append(out->data(), out->length());
    out->consume(out->length());
    /* Don't keep a huge shared buffer around after one outsized burst. */
    if (out->totalLength() > 4 * http2::SOCKET_BACKPRESSURE_HIGH_WATER) out->clear();
    ctx->sharedOutHolder = nullptr;
    out = &ownOut;
}

inline void Http2Connection::scheduleFlush() {
    /* Never write from under an API call. Inside a socket event its epilogue
     * flushes the whole batch; outside one (a JS pull, a settled promise, a
     * timer) the deferred pass does, once per connection per event-loop turn
     * — the same place HTTP/1 uncorks. */
    if (busy) return;
    ctx->scheduleSweep(this);
}

inline void Http2Connection::writeHeaderBlock(Http2Response *stream, bool endStream) {
    wroteStreamBytes = true;
    Http2ResponseData *d = &stream->data;
    std::span<const char> block = hpack.encode(ctx->encodeBuffer, d->hdrBuf.span(), d->hdrs.span(), Hpack::Indexing::Allowed);
    d->hdrBuf.shrink(0);
    d->hdrs.shrink(0);

    /* HEADERS then CONTINUATIONs, each ≤ the peer's frame size. No other
     * frame may interleave, which holds since the block is appended at once. */
    size_t total = block.size();
    size_t off = 0;
    bool first = true;
    do {
        uint32_t chunk = (uint32_t) std::min<size_t>(total - off, peerMaxFrameSize);
        bool last = off + chunk == total;
        uint8_t flags = (last ? http2::END_HEADERS : 0) | (first && endStream ? http2::END_STREAM : 0);
        writeFrame(first ? http2::HEADERS : http2::CONTINUATION, flags, stream->id, block.data() + off, chunk);
        off += chunk;
        first = false;
    } while (off < total);
    if (endStream) stream->localClosed = true;
}

inline void Http2Connection::writeInformational(Http2Response *stream, std::string_view status) {
    char field[10] = {':', 's', 't', 'a', 't', 'u', 's', '1', '0', '0'};
    memcpy(field + 7, status.data(), std::min<size_t>(status.size(), 3));
    const HeaderRef ref{0, 7, 7, 3};
    std::span<const char> block = hpack.encode(ctx->encodeBuffer, field, {&ref, 1}, Hpack::Indexing::Without);
    writeFrame(http2::HEADERS, http2::END_HEADERS, stream->id, block.data(), (uint32_t) block.size());
}

inline void Http2Connection::replenishStreamWindow(Http2Response *stream, uint32_t bytes) {
    stream->unackedReceive += bytes;
    /* A stream not yet granted the wide window keeps only its initial
     * allowance: that is what bounds body bytes parked per stream. */
    if (stream->wide && !stream->paused && stream->unackedReceive >= stream->receiveWindow / 2) {
        writeWindowUpdate(stream->id, stream->unackedReceive);
        stream->unackedReceive = 0;
    }
}

inline void Http2Connection::drainWritable() {
    /* Streams may re-arm or retire while we call out; iterate a snapshot.
     * Each stream gets at most one slice per pass and the ones that didn't
     * finish re-queue at the back, so a large download can't starve small
     * responses queued behind it. */
    draining.clear();
    draining.swap(writable);
    for (Http2Response *stream : draining) stream->wantsWrite = false;
    size_t i = 0;
    drainSlice = std::max<size_t>(peerMaxFrameSize, (http2::SOCKET_BACKPRESSURE_HIGH_WATER - std::min<size_t>(out->length(), http2::SOCKET_BACKPRESSURE_HIGH_WATER)) / std::max<size_t>(draining.size(), 1));
    for (; i < draining.size(); i++) {
        if (closed) { drainSlice = 0; return; }
        if (out->length() >= http2::SOCKET_BACKPRESSURE_HIGH_WATER || connSendWindow <= 0) break;
        Http2Response *stream = draining[i];
        if (stream->dead || stream->wantsWrite) continue;
        if (stream->sendWindow <= 0) { markWantsWrite(stream); continue; }
        if (!stream->drain()) markWantsWrite(stream);
        else streamMaybeClosed(stream);
    }
    /* Rotate: whatever re-queued itself during this pass (had its slice and
     * wants more) goes behind the streams that didn't get a turn at all. */
    if (i < draining.size()) {
        drainedAgain.clear();
        drainedAgain.swap(writable);
        for (; i < draining.size(); i++) markWantsWrite(draining[i]);
        for (Http2Response *stream : drainedAgain) { stream->wantsWrite = false; if (!stream->dead) markWantsWrite(stream); }
        drainedAgain.clear();
    }
    draining.clear();
    drainSlice = 0;
}

inline void Http2Connection::retireStream(Http2Response *stream, bool abortNow) {
    if (stream->dead) return;
    stream->dead = true;
    size_t index = streams.findIf([&](auto &open) { return open.get() == stream; });
    std::unique_ptr<Http2Response> retired = std::move(streams[index]);
    streams.removeAt(index);
    if (stream->wantsWrite) {
        auto wit = std::find(writable.begin(), writable.end(), stream);
        if (wit != writable.end()) writable.erase(wit);
        stream->wantsWrite = false;
    }
    stream->data.onWritable = nullptr;
    stream->data.inStream = nullptr;
    if (stream->tunnelDeadlineArmed) {
        stream->tunnelDeadlineArmed = false;
        tunnelDeadlines--;
    }
    if (stream->readRequested) {
        stream->readRequested = false;
        std::erase(readRequests, stream);
    }
    if (abortNow && stream->data.onAborted) {
        auto cb = stream->data.onAborted;
        stream->data.onAborted = nullptr;
        cb(stream, stream->data.userData);
    }
    pendingFree.append(std::move(retired));
    if (closed) return;
    /* Freed (and a drained going-away connection closed) after the current
     * socket event, or from the deferred pass if we're outside one; never
     * under the API call that got us here. */
    if (busy == 0) ctx->scheduleSweep(this);
    if (customTimeouts) recomputeIdleTimeout();
    else touch();
}

inline void Http2Connection::streamMaybeClosed(Http2Response *stream) {
    if (stream->dead) return;
    bool localDone = stream->localClosed || stream->reset;
    bool remoteDone = stream->remoteClosed || stream->reset;
    if (localDone && !remoteDone && !stream->tunnel) {
        /* Response complete while the request body is still coming: tell
         * the peer to stop (RFC 9113 §8.1) rather than sink unread bytes. */
        writeRstStream(stream->id, http2::ERR_NO_ERROR);
        stream->reset = true;
        remoteDone = true;
    }
    if (localDone && remoteDone) retireStream(stream, false);
}

inline bool Http2Connection::connectionError(http2::ErrorCode code) {
    if (!goawaySent) writeGoaway(code);
    flush();
    us_socket_shutdown(s);
    us_socket_close(s, 0, nullptr);
    return false;
}

inline bool Http2Connection::streamError(uint32_t streamId, Http2Response *stream, http2::ErrorCode code) {
    writeRstStream(streamId, code);
    scheduleFlush();
    if (stream) {
        stream->reset = true;
        retireStream(stream, true);
        if (closed) return false;
        if (!takeResetToken()) return connectionError(http2::ERR_ENHANCE_YOUR_CALM);
    }
    return true;
}

inline void Http2Connection::onData(const char *data, size_t length) {
    Pin pin(this);
    if (parse(data, length)) {
        /* Only frames that move a stream count as activity: a peer holding
         * streams open at a zero window can't keep the connection alive on PINGs.
         * After a graceful stop, neither can a peer with no stream. */
        if (progressed || (streams.isEmpty() && !ctx->stopping)) touch();
        progressed = false;
    }
    Http2Context::epilogue(pin, s);
}

inline bool Http2Connection::parse(const char *data, size_t length) {
    if (prefaceOffset < http2::CLIENT_PREFACE_LEN) {
        size_t n = std::min<size_t>(http2::CLIENT_PREFACE_LEN - prefaceOffset, length);
        if (memcmp(data, http2::CLIENT_PREFACE + prefaceOffset, n) != 0) return connectionError(http2::ERR_PROTOCOL_ERROR);
        prefaceOffset += (uint8_t) n;
        data += n;
        length -= n;
    }

    const unsigned char *p;
    size_t avail;
    bool buffered = in.length() != 0;
    if (buffered) {
        in.append(data, length);
        p = (const unsigned char *) in.data();
        avail = in.length();
    } else {
        p = (const unsigned char *) data;
        avail = length;
    }

    size_t consumed = 0;
    while (avail - consumed >= http2::FRAME_HEADER_SIZE) {
        const unsigned char *h = p + consumed;
        uint32_t flen = ((uint32_t) h[0] << 16) | ((uint32_t) h[1] << 8) | h[2];
        uint8_t type = h[3], flags = h[4];
        uint32_t streamId = http2::readU32BE(h + 5) & 0x7fffffff;
        if (flen > http2::LOCAL_MAX_FRAME_SIZE) return connectionError(http2::ERR_FRAME_SIZE_ERROR);
        if (avail - consumed < http2::FRAME_HEADER_SIZE + flen) break;
        if (!handleFrame(type, flags, streamId, h + http2::FRAME_HEADER_SIZE, flen) || closed || us_socket_is_shut_down(s)) return false;
        consumed += http2::FRAME_HEADER_SIZE + flen;
    }

    if (buffered) {
        in.erase(consumed);
    } else if (consumed < avail) {
        in.append((const char *) p + consumed, avail - consumed);
    }
    return true;
}

inline bool Http2Connection::handleSettings(uint8_t flags, const unsigned char *payload, uint32_t length) {
    if (flags & http2::ACK) {
        return length == 0 ? true : connectionError(http2::ERR_FRAME_SIZE_ERROR);
    }
    if (length % 6 != 0) return connectionError(http2::ERR_FRAME_SIZE_ERROR);
    /* nghttp2's cap: each INITIAL_WINDOW_SIZE entry walks every open stream. */
    if (length / 6 > http2::MAX_SETTINGS_PER_FRAME) return connectionError(http2::ERR_ENHANCE_YOUR_CALM);
    for (uint32_t off = 0; off < length; off += 6) {
        uint16_t id = (uint16_t)((payload[off] << 8) | payload[off + 1]);
        uint32_t value = http2::readU32BE(payload + off + 2);
        switch (id) {
        case http2::SETTINGS_HEADER_TABLE_SIZE:
            hpack.setPeerTableSize(value);
            break;
        case http2::SETTINGS_ENABLE_PUSH:
            if (value > 1) return connectionError(http2::ERR_PROTOCOL_ERROR);
            break;
        case http2::SETTINGS_ENABLE_CONNECT_PROTOCOL:
            /* RFC 8441 §3: 0 or 1, and never 0 after 1. */
            if (value > 1 || (peerEnabledConnectProtocol && value == 0)) return connectionError(http2::ERR_PROTOCOL_ERROR);
            peerEnabledConnectProtocol = value == 1;
            break;
        case http2::SETTINGS_INITIAL_WINDOW_SIZE: {
            if (value > (uint32_t) http2::MAX_WINDOW_SIZE) return connectionError(http2::ERR_FLOW_CONTROL_ERROR);
            int64_t delta = (int64_t) value - peerInitialWindowSize;
            peerInitialWindowSize = (int32_t) value;
            for (auto &stream : streams) {
                int64_t w = (int64_t) stream->sendWindow + delta;
                if (w > http2::MAX_WINDOW_SIZE) return connectionError(http2::ERR_FLOW_CONTROL_ERROR);
                stream->sendWindow = (int32_t) w;
                if (delta > 0) markWantsWrite(stream.get());
            }
            break;
        }
        case http2::SETTINGS_MAX_FRAME_SIZE:
            if (value < 16384 || value > 16777215) return connectionError(http2::ERR_PROTOCOL_ERROR);
            peerMaxFrameSize = value;
            break;
        default:
            /* MAX_CONCURRENT_STREAMS / MAX_HEADER_LIST_SIZE bound what *we*
             * may initiate; a server that never pushes has nothing to
             * enforce. Unknown settings are ignored (§6.5.2). */
            break;
        }
    }
    settingsReceived = true;
    writeControlFrame(http2::SETTINGS, http2::ACK, 0, nullptr, 0);
    return true;
}

inline bool Http2Connection::handleFrame(uint8_t type, uint8_t flags, uint32_t streamId, const unsigned char *payload, uint32_t length) {
    if (!settingsReceived && type != http2::SETTINGS) return connectionError(http2::ERR_PROTOCOL_ERROR);
    if (queuedControl > http2::MAX_QUEUED_CONTROL) return connectionError(http2::ERR_ENHANCE_YOUR_CALM);
    if (expectingContinuation && (type != http2::CONTINUATION || streamId != headerBlockStream)) {
        return connectionError(http2::ERR_PROTOCOL_ERROR);
    }

    switch (type) {
    case http2::DATA: {
        if (streamId == 0) return connectionError(http2::ERR_PROTOCOL_ERROR);
        /* Connection-level flow control counts every DATA byte, delivered or not. */
        if (length > http2::LOCAL_CONNECTION_WINDOW_SIZE - connUnackedReceive) return connectionError(http2::ERR_FLOW_CONTROL_ERROR);
        connUnackedReceive += length;
        if (connUnackedReceive >= http2::LOCAL_CONNECTION_WINDOW_SIZE / 4) {
            writeWindowUpdate(0, connUnackedReceive);
            connUnackedReceive = 0;
        }
        const unsigned char *body = payload;
        uint32_t bodyLength = length;
        if (flags & http2::PADDED) {
            if (length < 1 || 1u + payload[0] > length) return connectionError(http2::ERR_PROTOCOL_ERROR);
            body = payload + 1;
            bodyLength = length - 1 - payload[0];
        }
        Http2Response *stream = findStream(streamId);
        if (!stream || stream->remoteClosed) {
            if (streamId > lastStreamId || (streamId & 1) == 0) return connectionError(http2::ERR_PROTOCOL_ERROR);
            if (stream) return streamError(streamId, stream, http2::ERR_STREAM_CLOSED);
            /* §5.1 closed: after the peer's RST_STREAM, more frames are a
             * stream error; frames racing an RST_STREAM we sent are ignored;
             * anything else is DATA on a stream the peer ended itself. */
            if (wasResetByPeer(streamId)) return streamError(streamId, nullptr, http2::ERR_STREAM_CLOSED);
            if (wasResetByUs(streamId)) return true;
            return connectionError(http2::ERR_STREAM_CLOSED);
        }
        return handleData(stream, (flags & http2::END_STREAM) != 0, length, body, bodyLength);
    }

    case http2::HEADERS: {
        if (streamId == 0 || (streamId & 1) == 0) return connectionError(http2::ERR_PROTOCOL_ERROR);
        uint32_t pad = 0, skip = 0;
        if (flags & http2::PADDED) {
            if (length < 1) return connectionError(http2::ERR_FRAME_SIZE_ERROR);
            pad = payload[0];
            skip = 1;
        }
        if (flags & http2::PRIORITY_FLAG) skip += 5;
        if (skip + pad > length) return connectionError(http2::ERR_PROTOCOL_ERROR);
        headerBlockSelfDependent = (flags & http2::PRIORITY_FLAG) && (http2::readU32BE(payload + ((flags & http2::PADDED) ? 1 : 0)) & 0x7fffffff) == streamId;
        const unsigned char *fragment = payload + skip;
        uint32_t fragmentLength = length - skip - pad;
        if (flags & http2::END_HEADERS) {
            return handleHeaderBlock(streamId, flags, fragment, fragmentLength);
        }
        headerBlock.clear();
        headerBlock.append((const char *) fragment, fragmentLength);
        headerBlockStream = streamId;
        headerBlockFlags = flags;
        continuationFrames = 0;
        expectingContinuation = true;
        return true;
    }

    case http2::CONTINUATION: {
        if (!expectingContinuation) return connectionError(http2::ERR_PROTOCOL_ERROR);
        if (++continuationFrames > http2::MAX_CONTINUATION_FRAMES) return connectionError(http2::ERR_ENHANCE_YOUR_CALM);
        if (headerBlock.length() + length > std::max<size_t>((size_t) maxHeaderListSize() * http2::HEADER_BLOCK_HARD_CAP_FACTOR, http2::LOCAL_MAX_FRAME_SIZE)) return connectionError(http2::ERR_ENHANCE_YOUR_CALM);
        headerBlock.append((const char *) payload, length);
        if (!(flags & http2::END_HEADERS)) return true;
        expectingContinuation = false;
        bool ok = handleHeaderBlock(headerBlockStream, headerBlockFlags, (const unsigned char *) headerBlock.data(), headerBlock.length());
        headerBlock.clear();
        return ok;
    }

    case http2::PRIORITY:
        if (streamId == 0) return connectionError(http2::ERR_PROTOCOL_ERROR);
        if (length != 5) return connectionError(http2::ERR_FRAME_SIZE_ERROR);
        /* Ignored, except that depending on itself is malformed (§5.3.1). */
        if ((http2::readU32BE(payload) & 0x7fffffff) == streamId) return streamError(streamId, findStream(streamId), http2::ERR_PROTOCOL_ERROR);
        return true;

    case http2::RST_STREAM: {
        if (streamId == 0 || streamId > lastStreamId || (streamId & 1) == 0) return connectionError(http2::ERR_PROTOCOL_ERROR);
        if (length != 4) return connectionError(http2::ERR_FRAME_SIZE_ERROR);
        noteResetByPeer(streamId);
        Http2Response *stream = findStream(streamId);
        if (stream) {
            stream->reset = true;
            retireStream(stream, true);
            if (closed) return false;
            if (!takeResetToken()) return connectionError(http2::ERR_ENHANCE_YOUR_CALM);
        }
        return true;
    }

    case http2::SETTINGS:
        if (streamId != 0) return connectionError(http2::ERR_PROTOCOL_ERROR);
        return handleSettings(flags, payload, length);

    case http2::PUSH_PROMISE:
        return connectionError(http2::ERR_PROTOCOL_ERROR);

    case http2::PING:
        if (streamId != 0) return connectionError(http2::ERR_PROTOCOL_ERROR);
        if (length != 8) return connectionError(http2::ERR_FRAME_SIZE_ERROR);
        if (!(flags & http2::ACK)) writeControlFrame(http2::PING, http2::ACK, 0, (const char *) payload, 8);
        return true;

    case http2::GOAWAY:
        if (streamId != 0) return connectionError(http2::ERR_PROTOCOL_ERROR);
        if (length < 8) return connectionError(http2::ERR_FRAME_SIZE_ERROR);
        goawayReceived = true;
        return true;

    case http2::WINDOW_UPDATE: {
        if (length != 4) return connectionError(http2::ERR_FRAME_SIZE_ERROR);
        uint32_t increment = http2::readU32BE(payload) & 0x7fffffff;
        if (streamId == 0) {
            if (increment == 0) return connectionError(http2::ERR_PROTOCOL_ERROR);
            if (connSendWindow + increment > http2::MAX_WINDOW_SIZE) return connectionError(http2::ERR_FLOW_CONTROL_ERROR);
            if (connSendWindow <= 0) progressed = true;
            connSendWindow += increment;
            return true;
        }
        Http2Response *stream = findStream(streamId);
        if (!stream) {
            if (streamId > lastStreamId || (streamId & 1) == 0) return connectionError(http2::ERR_PROTOCOL_ERROR);
            /* Closed stream: still answer the two things that are errors in
             * any state (§6.9, §6.9.1); an RST on a closed stream is harmless. */
            if (increment == 0) return streamError(streamId, nullptr, http2::ERR_PROTOCOL_ERROR);
            if ((int64_t) peerInitialWindowSize + increment > http2::MAX_WINDOW_SIZE) return streamError(streamId, nullptr, http2::ERR_FLOW_CONTROL_ERROR);
            return true;
        }
        if (increment == 0) return streamError(streamId, stream, http2::ERR_PROTOCOL_ERROR);
        if ((int64_t) stream->sendWindow + increment > http2::MAX_WINDOW_SIZE) {
            return streamError(streamId, stream, http2::ERR_FLOW_CONTROL_ERROR);
        }
        if (stream->sendWindow <= 0 && stream->sendWindow + (int32_t) increment > 0) progressed = true;
        stream->sendWindow += (int32_t) increment;
        /* Drained once per socket read by the epilogue's pump(), so a peer
         * dribbling 1-byte updates can't drive a drain pass per frame. */
        if (stream->wantsWrite || stream->data.backpressure.length() || stream->data.onWritable) markWantsWrite(stream);
        return true;
    }

    default:
        /* Unknown frame types are ignored (§5.5). */
        return true;
    }
}

inline bool Http2Connection::handleData(Http2Response *stream, bool fin, uint32_t length, const unsigned char *body, uint32_t bodyLength) {
    /* A frame with no body bytes (empty, or all padding) moves nothing. */
    if (bodyLength > 0 || fin) progressed = true;
    /* §6.9.1: the peer may not send beyond what we advertised for this stream. */
    if (length > stream->receiveWindow - stream->unackedReceive) return streamError(stream->id, stream, http2::ERR_FLOW_CONTROL_ERROR);
    stream->receivedBodyBytes += bodyLength;
    if (stream->declaredContentLength != NO_CONTENT_LENGTH &&
        (stream->receivedBodyBytes > stream->declaredContentLength ||
         (fin && stream->receivedBodyBytes != stream->declaredContentLength))) {
        return streamError(stream->id, stream, http2::ERR_PROTOCOL_ERROR);
    }
    if (fin) stream->remoteClosed = true;
    else if (length) replenishStreamWindow(stream, length);

    if (stream->data.inStream) {
        if (bodyLength > stream->data.requestBodyBudget) {
            stream->refuseRequestBody();
            return !closed;
        }
        stream->data.requestBodyBudget -= bodyLength;
        if (fin) stream->finDelivered = true;
        stream->data.inStream(stream, (const char *) body, bodyLength, fin, stream->data.userData);
        if (closed) return false;
        if (stream->dead) return true;
        if (fin) stream->data.inStream = nullptr;
    }
    if (fin) streamMaybeClosed(stream);
    return true;
}

inline bool Http2Connection::handleHeaderBlock(uint32_t streamId, uint8_t flags, const unsigned char *block, size_t length) {
    bool endStream = (flags & http2::END_STREAM) != 0;
    Http2Response *existing = findStream(streamId);

    /* Decode first whatever we decide about the stream: the HPACK dynamic
     * table is connection state and must see every block. */
    uint32_t limit = maxHeaderListSize();
    size_t hardCap = std::max<size_t>((size_t) limit * http2::HEADER_BLOCK_HARD_CAP_FACTOR, http2::LOCAL_MAX_FRAME_SIZE);
    if (length > hardCap) return connectionError(http2::ERR_ENHANCE_YOUR_CALM);
    /* Past the 431 thresholds decoding goes on only to keep HPACK state in
     * sync; a block that expands far beyond them is an attack, not a request. */
    auto [list, status] = hpack.decode(ctx->decodeBuffer, {block, length}, {limit, http2::MAX_HEADER_FIELDS, hardCap, http2::MAX_HEADER_FIELDS * 2});
    if (status == Hpack::Status::Malformed) return connectionError(http2::ERR_COMPRESSION_ERROR);
    if (status == Hpack::Status::OverHardLimit) return connectionError(http2::ERR_ENHANCE_YOUR_CALM);
    bool tooLarge = status == Hpack::Status::OverLimit;
    bool selfDependent = headerBlockSelfDependent;
    headerBlockSelfDependent = false;

    if (existing) {
        /* A later HEADERS on an open stream is the trailer section: it must
         * end the stream, and trailers aren't surfaced. */
        if (existing->remoteClosed) return streamError(streamId, existing, http2::ERR_STREAM_CLOSED);
        /* A tunnel has no trailer section. */
        if (existing->tunnel || !endStream || tooLarge || !Http2Request::validTrailers(list.data(), list.size())) {
            return streamError(streamId, existing, http2::ERR_PROTOCOL_ERROR);
        }
        existing->remoteClosed = true;
        if (existing->declaredContentLength != NO_CONTENT_LENGTH && existing->receivedBodyBytes != existing->declaredContentLength) {
            return streamError(streamId, existing, http2::ERR_PROTOCOL_ERROR);
        }
        if (existing->data.inStream && !existing->finDelivered) {
            existing->finDelivered = true;
            existing->data.inStream(existing, "", 0, true, existing->data.userData);
            if (closed) return false;
            if (existing->dead) return true;
            existing->data.inStream = nullptr;
        }
        streamMaybeClosed(existing);
        return true;
    }

    if (streamId <= lastStreamId) {
        /* HEADERS racing our RST_STREAM is ignored; otherwise the peer is
         * reusing a closed stream or going backwards (§5.1.1). */
        if (wasResetByPeer(streamId)) return streamError(streamId, nullptr, http2::ERR_STREAM_CLOSED);
        if (wasResetByUs(streamId)) return true;
        return connectionError(streamId == lastStreamId ? http2::ERR_STREAM_CLOSED : http2::ERR_PROTOCOL_ERROR);
    }
    lastStreamId = streamId;

    if (goawaySent) {
        /* We told the peer where we stopped; later streams and their DATA
         * are ignored as if we had refused them. */
        noteResetByUs(streamId);
        return true;
    }
    if (streams.size() >= http2::LOCAL_MAX_CONCURRENT_STREAMS) {
        return streamError(streamId, nullptr, http2::ERR_REFUSED_STREAM);
    }
    lastProcessedStreamId = streamId;
    if (ctx->stopping) writeGoaway(http2::ERR_NO_ERROR);
    if (tooLarge) {
        Http2Response *stream = openStream(streamId);
        stream->remoteClosed = endStream;
        stream->writeStatus("431")->end();
        return !closed;
    }

    Http2Request req(list.data(), (unsigned) list.size());
    const uint64_t contentLength = req.getContentLength();
    if (req.isMalformed() || selfDependent || (endStream && contentLength != 0 && contentLength != NO_CONTENT_LENGTH)) {
        return streamError(streamId, nullptr, http2::ERR_PROTOCOL_ERROR);
    }

    Http2Response *stream = openStream(streamId);
    /* What follows the HEADERS of an Extended CONNECT is not a body that a Content-Length describes. */
    stream->declaredContentLength = req.getProtocol().empty() ? contentLength : NO_CONTENT_LENGTH;
    stream->websocketConnect = req.isWebSocketConnect();
    stream->remoteClosed = endStream;
    progressed = true;
    if (!isKnownMethod(req.getCaseSensitiveMethod())) {
        /* RFC 9110 §15.6.2. The router would dispatch it to the "any" handler,
         * which cannot represent the method and would report GET. */
        stream->writeStatus("501 Not Implemented")->end();
        return !closed;
    }
    if (declaresBodyOverLimit(contentLength, ctx->maxRequestBodySize)) {
        stream->data.state |= Http2ResponseData::HTTP_REQUEST_BODY_TOO_LARGE;
    } else if (req.getExpectsContinue() && !(ctx->parentFlags && ctx->parentFlags->usingCustomExpectHandler)) {
        stream->writeContinue();
    }
    ctx->router.getUserData() = {stream, &req};
    /* The handshake of a WebSocket is a GET in HTTP/1.1, and that is the route it is registered on. The request keeps its method. */
    bool routed = ctx->router.route(stream->websocketConnect ? std::string_view("get") : req.getMethod(), req.getUrl());
    if (closed) return false;
    if (!routed && !stream->dead) {
        stream->writeStatus("404 Not Found")->end();
    }
    if (stream->dead) return true;
    /* A request whose HEADERS carried END_STREAM has no body; a handler that
     * armed onData is waiting for the terminating call, so deliver it now. */
    if (stream->remoteClosed && stream->data.inStream && !stream->finDelivered) {
        stream->finDelivered = true;
        stream->data.inStream(stream, "", 0, true, stream->data.userData);
        if (closed) return false;
        if (stream->dead) return true;
        stream->data.inStream = nullptr;
    }
    streamMaybeClosed(stream);
    return true;
}

/* ─── Http2Response out-of-line ───────────────────────────────────────────── */

inline void Http2Response::writeMark() {
    if (data.state & Http2ResponseData::HTTP_WROTE_DATE_HEADER) return;
    LoopData *ld = (LoopData *) us_loop_ext(us_socket_group_loop(us_socket_group(conn->s)));
    writeHeader("date", std::string_view{ld->date, 29});
}

inline Http2Response *Http2Response::writeContinue() {
    if (dead || localClosed) return this;
    conn->writeInformational(this, "100");
    conn->scheduleFlush();
    return this;
}

inline void Http2Response::flushHeaders(bool) {
    if (dead) return;
    if (!(data.state & Http2ResponseData::HTTP_WRITE_CALLED)) {
        writeStatus("200");
        writeMark();
        refuseTunnel();
        conn->writeHeaderBlock(this, false);
        data.state |= Http2ResponseData::HTTP_WRITE_CALLED;
        conn->scheduleFlush();
    }
}

inline bool Http2Response::write(std::string_view chunk, size_t *writtenPtr) {
    if (writtenPtr) *writtenPtr = 0;
    if (dead || localClosed) return false;
    flushHeaders();
    if (data.backpressure.length() != 0) {
        data.backpressure.append(chunk.data(), chunk.length());
        conn->markWantsWrite(this);
        conn->scheduleFlush();
        return false;
    }
    size_t w = conn->writeData(this, chunk.data(), chunk.length(), false);
    data.offset += w;
    if (writtenPtr) *writtenPtr = w;
    if (w < chunk.length()) {
        data.backpressure.append(chunk.data() + w, chunk.length() - w);
        conn->markWantsWrite(this);
    }
    conn->scheduleFlush();
    return w == chunk.length();
}

inline void Http2Response::endWithoutBody() {
    if (dead) return;
    if (data.state & Http2ResponseData::HTTP_WRITE_CALLED) {
        if (data.backpressure.length() != 0) {
            /* Body bytes still parked behind the window: END_STREAM follows them. */
            data.endAfterDrain = true;
            conn->markWantsWrite(this);
        } else if (!localClosed) {
            conn->writeEndStream(this);
        }
    } else {
        writeStatus("200");
        writeMark();
        refuseTunnel();
        conn->writeHeaderBlock(this, true);
        data.state |= Http2ResponseData::HTTP_WRITE_CALLED;
    }
    markDone();
    Http2Connection *c = conn;
    c->streamMaybeClosed(this);
    c->scheduleFlush();
}

inline bool Http2Response::acceptRequestBody() {
    if (data.state & Http2ResponseData::HTTP_REQUEST_BODY_TOO_LARGE) {
        writeStatus("413");
        endWithoutBody();
        return false;
    }
    data.requestBodyBudget = conn->ctx->maxRequestBodySize;
    return true;
}

inline void Http2Response::refuseRequestBody() {
    data.state |= Http2ResponseData::HTTP_REQUEST_BODY_TOO_LARGE;
    data.inStream = nullptr;
    if (auto onAborted = std::exchange(data.onAborted, nullptr)) onAborted(this, data.userData);
    if (dead || conn->closed) return;
    if (data.state & Http2ResponseData::HTTP_STATUS_CALLED) {
        close(http2::ERR_INTERNAL_ERROR);
        return;
    }
    writeStatus("413");
    endWithoutBody();
}

inline bool Http2Response::sendTerminatingChunk(bool) {
    if (dead) return true;
    flushHeaders();
    if (data.backpressure.length() != 0) {
        data.endAfterDrain = true;
        conn->markWantsWrite(this);
        return false;
    }
    if (!localClosed) conn->writeEndStream(this);
    markDone();
    Http2Connection *c = conn;
    c->streamMaybeClosed(this);
    c->scheduleFlush();
    return true;
}

inline bool Http2Response::internalEnd(std::string_view body, uint64_t totalSize, bool optional, bool) {
    if (dead || localClosed) return !optional;
    Http2Connection *c = conn;

    if (!(data.state & Http2ResponseData::HTTP_WRITE_CALLED)) {
        writeStatus("200");
        writeMark();
        if (!(data.state & Http2ResponseData::HTTP_WROTE_CONTENT_LENGTH_HEADER)) {
            writeHeader("content-length", totalSize);
        }
        refuseTunnel();
        if (body.empty() && data.offset >= totalSize) {
            c->writeHeaderBlock(this, true);
            data.state |= Http2ResponseData::HTTP_WRITE_CALLED;
            markDone();
            c->streamMaybeClosed(this);
            c->scheduleFlush();
            return true;
        }
        c->writeHeaderBlock(this, false);
        data.state |= Http2ResponseData::HTTP_WRITE_CALLED;
    }

    if (data.backpressure.length() != 0) {
        if (!optional) {
            data.backpressure.append(body.data(), body.length());
            data.endAfterDrain = true;
        }
        c->markWantsWrite(this);
        c->scheduleFlush();
        return false;
    }

    bool finishes = data.offset + body.length() >= totalSize;
    size_t w = c->writeData(this, body.data(), body.length(), finishes);
    data.offset += w;
    if (w < body.length()) {
        if (!optional) {
            data.backpressure.append(body.data() + w, body.length() - w);
            data.endAfterDrain = true;
        }
        c->markWantsWrite(this);
        c->scheduleFlush();
        return false;
    }
    if (finishes) {
        if (!localClosed) c->writeEndStream(this);
        markDone();
        c->streamMaybeClosed(this);
        c->scheduleFlush();
        return true;
    }
    /* tryEnd with more to come: the caller continues from onWritable. */
    c->markWantsWrite(this);
    c->scheduleFlush();
    return false;
}

inline void Http2Response::markDone() {
    data.onWritable = nullptr;
    data.inStream = nullptr;
    /* onAborted stays armed: the stream is freed once both sides are done
     * and the sweep uses it to tell the holder (see the lifetime rule up top). */
    data.state |= Http2ResponseData::HTTP_END_CALLED;
    data.state &= ~Http2ResponseData::HTTP_RESPONSE_PENDING;
}

inline bool Http2Response::drain() {
    /* One slice per drain pass (see drainWritable); the onWritable handler
     * below is likewise bounded through sendAllowance. */
    size_t budget = conn->drainSlice ? conn->drainSlice : SIZE_MAX;
    size_t before = data.backpressure.length();
    while (data.backpressure.length() != 0) {
        bool last = data.endAfterDrain;
        size_t w = budget ? conn->writeData(this, data.backpressure.data(), std::min(data.backpressure.length(), budget), last && data.backpressure.length() <= budget) : 0;
        if (w == 0) {
            /* A tunnel counts every byte that leaves as activity, not only the last one. */
            if (tunnel && data.backpressure.length() < before && data.onWritable) data.onWritable(this, data.offset, data.writableUserData);
            return false;
        }
        data.offset += w;
        data.backpressure.erase(w);
        budget -= w;
    }
    if (data.endAfterDrain) {
        data.endAfterDrain = false;
        if (!localClosed) conn->writeEndStream(this);
        markDone();
        return true;
    }
    if (data.onWritable) {
        return data.onWritable(this, data.offset, data.writableUserData);
    }
    return true;
}

inline Http2Response *Http2Response::pause() {
    if (paused) return this;
    paused = true;
    /* A request the app has paused doesn't idle out. */
    pausedTimeoutS = timeoutS;
    timeoutS = 0;
    conn->recomputeIdleTimeout();
    return this;
}

inline Http2Response *Http2Response::resume() {
    if (!paused) return this;
    paused = false;
    timeoutS = pausedTimeoutS;
    conn->recomputeIdleTimeout();
    if (!dead && !remoteClosed && unackedReceive) {
        conn->writeWindowUpdate(id, unackedReceive);
        unackedReceive = 0;
        conn->scheduleFlush();
    }
    return this;
}

inline void Http2Response::growReceiveWindow() {
    if (dead || remoteClosed || wide) return;
    wide = true;
    conn->writeWindowUpdate(id, http2::LOCAL_STREAM_WINDOW_SIZE - receiveWindow + unackedReceive);
    receiveWindow = http2::LOCAL_STREAM_WINDOW_SIZE;
    unackedReceive = 0;
    conn->scheduleFlush();
}

inline Http2Response *Http2Response::cork(MoveOnlyFunction<void()> &&fn) {
    Http2Connection::Pin c(conn);
    fn();
    /* Outermost holder outside a socket event: whatever fn() queued (bytes
     * in out, retired streams) goes to the deferred pass. */
    if (!c->closed && c.isOutermost()) c->ctx->scheduleSweep(c.get());
    return this;
}

inline void Http2Response::setTimeout(uint8_t seconds) {
    if (dead) return;
    uint8_t v = seconds == 255 ? 254 : seconds;
    /* While paused the timeout is suspended; the new value applies on resume. */
    if (paused) { pausedTimeoutS = v; return; }
    timeoutS = v;
    conn->recomputeIdleTimeout();
}

inline void Http2Response::resetTimeout() {
    if (!dead) conn->touch();
}

/* A 2xx response to CONNECT says that the tunnel is open (RFC 9110 §9.3.6), and what follows it would be read as the
 * tunnel's bytes. Only acceptTunnel() opens one. */
inline void Http2Response::refuseTunnel() {
    if (!websocketConnect || tunnel || data.hdrs.isEmpty()) return;
    const HeaderRef &status = data.hdrs[0];
    char *code = data.hdrBuf.mutableSpan().data() + status.valueOff;
    if (status.valueLen == 3 && code[0] == '2') memcpy(code, "501", 3);
}

inline void Http2Response::acceptTunnel() {
    if (!canAcceptTunnel()) return;
    tunnel = true;
    /* The deadlines of a tunnel are its own (setTunnelDeadline), and it reads at its own pace. */
    timeoutS = pausedTimeoutS = 0;
    conn->recomputeIdleTimeout();
    flushHeaders();
    growReceiveWindow();
}

inline bool Http2Response::writeTunnelFrame(std::string_view head, std::string_view payload) {
    if (dead || localClosed) return false;
    if (data.backpressure.length() == 0 && conn->writeDataPair(this, head, payload)) {
        data.offset += head.length() + payload.length();
        conn->scheduleFlush();
        return true;
    }
    write(head);
    return write(payload);
}

inline void Http2Response::setTunnelDeadline(uint16_t seconds) {
    if (dead) return;
    bool wasTicking = conn->tunnelDeadlines != 0;
    if (tunnelDeadlineArmed != (seconds != 0)) {
        tunnelDeadlineArmed = seconds != 0;
        conn->tunnelDeadlines += tunnelDeadlineArmed ? 1 : -1;
    }
    if (seconds) tunnelDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(seconds);
    if (wasTicking != (conn->tunnelDeadlines != 0)) conn->touch();
}

inline void Http2Response::requestRead() {
    if (dead || readRequested) return;
    readRequested = true;
    conn->readRequests.push_back(this);
    conn->scheduleFlush();
}

inline void Http2Response::close(http2::ErrorCode code) {
    if (dead) return;
    Http2Connection *c = conn;
    if (!reset && !(localClosed && remoteClosed)) {
        c->writeRstStream(id, code);
        reset = true;
    }
    c->retireStream(this, false);
    c->scheduleFlush();
}

}

#endif
