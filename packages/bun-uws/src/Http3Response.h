#ifndef UWS_H3RESPONSE_H
#define UWS_H3RESPONSE_H

#include "quic.h"
#include "Http3ContextData.h"
#include "Http3ResponseData.h"
#include "HttpResponseData.h"
#include "Utilities.h"

#include <charconv>
#include <chrono>
#include <optional>
#include <string_view>
#include <vector>

namespace uWS {

/* API mirror of HttpResponse<SSL>. Http3Response is a zero-member overlay on
 * us_quic_stream_t; per-stream state lives in Http3ResponseData stored in the
 * stream's ext. */
struct Http3Response {

    Http3ResponseData *getHttpResponseData() {
        return (Http3ResponseData *) us_quic_stream_ext((us_quic_stream_t *) this);
    }

    Http3Response *writeStatus(std::string_view status) {
        Http3ResponseData *d = getHttpResponseData();
        if (d->state & Http3ResponseData::HTTP_STATUS_CALLED) return this;
        d->state |= Http3ResponseData::HTTP_STATUS_CALLED;
        /* Zig hands us "200 OK"; HTTP/3 wants only the 3-digit code. */
        std::string_view code = status.size() >= 3 ? status.substr(0, 3) : std::string_view{"200"};
        appendHeader(d, ":status", code);
        return this;
    }

    Http3Response *writeHeader(std::string_view key, std::string_view value) {
        Http3ResponseData *d = getHttpResponseData();
        switch (classifyResponseField(key, value)) {
        case ResponseField::Other: break;
        case ResponseField::Date: d->state |= Http3ResponseData::HTTP_WROTE_DATE_HEADER; break;
        /* The body that is sent decides the length, and RFC 9114 §4.2 forbids the connection-specific fields. */
        default: return this;
        }
        writeStatus("200 OK");
        appendHeader(d, key, value);
        return this;
    }

    /* As content-length it declares the length of the body. */
    Http3Response *writeHeader(std::string_view key, uint64_t value) {
        Http3ResponseData *d = getHttpResponseData();
        if (key.size() == 14 && asciiIEquals(key, "content-length")) d->state |= Http3ResponseData::HTTP_WROTE_CONTENT_LENGTH_HEADER;
        char buf[utils::U64_MAX_DIGITS];
        auto r = std::to_chars(buf, buf + sizeof(buf), value);
        writeStatus("200 OK");
        appendHeader(d, key, std::string_view{buf, (size_t)(r.ptr - buf)});
        return this;
    }

    void writeMark() {
        Http3ResponseData *d = getHttpResponseData();
        if (d->state & Http3ResponseData::HTTP_WROTE_DATE_HEADER) return;
        LoopData *ld = (LoopData *) us_loop_ext(
            (us_loop_t *) us_quic_socket_context_loop(us_quic_stream_context((us_quic_stream_t *) this)));
        writeHeader("date", std::string_view{ld->date, 29});
    }

    /* RFC 9114 §4.1: a 1xx response is its own HEADERS frame with no body and
     * doesn't consume the final-response slot. */
    Http3Response *writeContinue() {
        us_quic_stream_send_informational((us_quic_stream_t *) this, "100");
        return this;
    }

    void flushHeaders(bool /*immediately*/ = false) {
        Http3ResponseData *d = getHttpResponseData();
        if (!(d->state & Http3ResponseData::HTTP_WRITE_CALLED)) {
            writeStatus("200 OK");
            writeMark();
            sendBufferedHeaders(d, false);
            d->state |= Http3ResponseData::HTTP_WRITE_CALLED;
        }
    }

    bool write(std::string_view data, size_t *writtenPtr = nullptr) {
        Http3ResponseData *d = getHttpResponseData();
        flushHeaders();
        if (d->headersDeferred || d->backpressure.length() != 0) {
            d->backpressure.append(data.data(), data.length());
            if (writtenPtr) *writtenPtr = 0;
            wantWrite();
            return false;
        }
        int w = us_quic_stream_write((us_quic_stream_t *) this, data.data(), (unsigned) data.length());
        if (w < 0) {
            failStream();
            if (writtenPtr) *writtenPtr = 0;
            return false;
        }
        d->offset += (uint64_t) w;
        if (writtenPtr) *writtenPtr = (size_t) w;
        if ((size_t) w < data.length()) {
            d->backpressure.append(data.data() + w, data.length() - (size_t) w);
            wantWrite();
            return false;
        }
        return true;
    }

    void end(std::string_view data = {}, bool /*closeConnection*/ = false) {
        internalEnd(data, data.length(), false);
    }

    std::pair<bool, bool> tryEnd(std::string_view data, uint64_t totalSize = 0, bool /*closeConnection*/ = false) {
        bool ok = internalEnd(data, totalSize, true);
        return {ok, ok || hasResponded()};
    }

    void endWithoutBody() {
        Http3ResponseData *d = getHttpResponseData();
        if (d->headersDeferred) {
            d->endAfterDrain = true;
        } else if (d->state & Http3ResponseData::HTTP_WRITE_CALLED) {
            us_quic_stream_shutdown((us_quic_stream_t *) this);
        } else {
            writeStatus("200 OK");
            writeMark();
            sendBufferedHeaders(d, true);
        }
        markDone(d);
    }

    /* See HttpResponse. A refusal ends this stream and leaves the connection's other streams alone. */
    bool acceptRequestBody() {
        Http3ResponseData *d = getHttpResponseData();
        if (d->state & Http3ResponseData::HTTP_REQUEST_BODY_TOO_LARGE) {
            writeStatus("413");
            endWithoutBody();
            return false;
        }
        d->requestBodyBudget = ((Http3ContextData *) us_quic_socket_context_ext(us_quic_stream_context((us_quic_stream_t *) this)))->maxRequestBodySize;
        return true;
    }

    void refuseRequestBody() {
        Http3ResponseData *d = getHttpResponseData();
        d->state |= Http3ResponseData::HTTP_REQUEST_BODY_TOO_LARGE;
        d->inStream = nullptr;
        if (auto onAborted = std::exchange(d->onAborted, nullptr)) onAborted(this, d->userData);
        if (d->state & Http3ResponseData::HTTP_STATUS_CALLED) {
            us_quic_stream_reset((us_quic_stream_t *) this, US_QUIC_H3_INTERNAL_ERROR);
            return;
        }
        writeStatus("413");
        endWithoutBody();
    }

    bool sendTerminatingChunk(bool /*closeConnection*/ = false) {
        Http3ResponseData *d = getHttpResponseData();
        flushHeaders();
        if (d->headersDeferred || d->backpressure.length() != 0) {
            d->endAfterDrain = true;
            wantWrite();
            return false;
        }
        us_quic_stream_shutdown((us_quic_stream_t *) this);
        markDone(d);
        return true;
    }

    bool hasResponded() {
        return !(getHttpResponseData()->state & Http3ResponseData::HTTP_RESPONSE_PENDING);
    }

    /* An Extended CONNECT for "websocket" that is unanswered, with both sides open. */
    bool canAcceptTunnel() {
        Http3ResponseData *d = getHttpResponseData();
        return d->websocketConnect && !d->tunnel && !d->remoteFin
            && !(d->state & (Http3ResponseData::HTTP_WRITE_CALLED | Http3ResponseData::HTTP_END_CALLED));
    }

    /* Answers the Extended CONNECT with 200 and the headers written so far. */
    void acceptTunnel() {
        if (!canAcceptTunnel()) return;
        Http3ResponseData *d = getHttpResponseData();
        d->tunnel = true;
        d->requestBodyBudget = UINT64_MAX;
        contextData()->tunnels.push_back(this);
        flushHeaders();
    }

    /* Both parts, one after the other. False if some of it waits. */
    bool writeTunnelFrame(std::string_view head, std::string_view payload) {
        Http3ResponseData *d = getHttpResponseData();
        if (!d->tunnel || d->endAfterDrain || (d->state & Http3ResponseData::HTTP_END_CALLED)) return false;
        write(head);
        return write(payload);
    }

    /* onTimeout runs once, that long from now. 0 for no deadline. */
    void setTunnelDeadline(uint16_t seconds) {
        Http3ResponseData *d = getHttpResponseData();
        if (!d->tunnel) return;
        Http3ContextData *cd = contextData();
        if (d->tunnelDeadlineArmed != (seconds != 0)) {
            d->tunnelDeadlineArmed = seconds != 0;
            cd->tunnelDeadlines += d->tunnelDeadlineArmed ? 1 : -1;
        }
        if (!seconds) return;
        d->tunnelDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(seconds);
        /* See Http3Context::runTunnels. */
        if (cd->tunnelDeadlines == 1 || d->tunnelDeadline < cd->nextTunnelTick) cd->nextTunnelTick = d->tunnelDeadline;
    }

    /* inStream runs with no bytes once the handler that is running now has returned, for bytes that were kept from it. */
    void requestRead() {
        Http3ResponseData *d = getHttpResponseData();
        if (!d->tunnel || d->readRequested) return;
        d->readRequested = true;
        contextData()->readRequests.push_back(this);
        us_quic_socket_context_request_pass(us_quic_stream_context((us_quic_stream_t *) this));
    }

    /* Ends both sides of a tunnel now, without what is buffered. on_stream_close follows from a later pass. */
    void cancelTunnel() {
        Http3ResponseData *d = getHttpResponseData();
        if (!d->tunnel) return;
        forgetTunnel();
        d->onWritable = nullptr;
        d->inStream = nullptr;
        d->backpressure.clear();
        d->endAfterDrain = false;
        d->state |= Http3ResponseData::HTTP_END_CALLED;
        d->state &= ~Http3ResponseData::HTTP_RESPONSE_PENDING;
        us_quic_stream_reset((us_quic_stream_t *) this, US_QUIC_H3_REQUEST_CANCELLED);
    }

    /* The stream is a tunnel no more: nothing of it is due, and its writes do nothing. */
    void forgetTunnel() {
        Http3ResponseData *d = getHttpResponseData();
        if (!d->tunnel) return;
        Http3ContextData *cd = contextData();
        d->tunnel = false;
        std::erase(cd->tunnels, this);
        if (d->tunnelDeadlineArmed) {
            d->tunnelDeadlineArmed = false;
            cd->tunnelDeadlines--;
        }
        if (d->readRequested) {
            d->readRequested = false;
            std::erase(cd->readRequests, this);
        }
    }

    size_t getBufferedAmount() { return getHttpResponseData()->backpressure.length(); }

    Http3Response *pause() { us_quic_stream_hold_window((us_quic_stream_t *) this, 1); return this; }
    Http3Response *resume() { us_quic_stream_hold_window((us_quic_stream_t *) this, 0); return this; }

    Http3Response *cork(MoveOnlyFunction<void()> &&fn) { fn(); return this; }

    Http3Response *onWritable(void *userData, Http3ResponseData::OnWritableCallback h) {
        Http3ResponseData *d = getHttpResponseData();
        d->writableUserData = userData; d->onWritable = h; return this;
    }
    Http3Response *clearOnWritable() {
        Http3ResponseData *d = getHttpResponseData();
        d->onWritable = nullptr; d->writableUserData = nullptr; return this;
    }
    Http3Response *onAborted(void *userData, Http3ResponseData::OnAbortedCallback h) {
        Http3ResponseData *d = getHttpResponseData();
        d->userData = userData; d->onAborted = h; return this;
    }
    Http3Response *clearOnAborted() { getHttpResponseData()->onAborted = nullptr; return this; }
    Http3Response *onTimeout(void *userData, Http3ResponseData::OnTimeoutCallback h) {
        Http3ResponseData *d = getHttpResponseData();
        d->onTimeout = h;
        if (h) d->userData = userData;
        return this;
    }
    Http3Response *clearOnTimeout() { getHttpResponseData()->onTimeout = nullptr; return this; }
    void onData(void *userData, Http3ResponseData::OnDataCallback h) {
        Http3ResponseData *d = getHttpResponseData();
        d->inStream = h;
        if (h) d->userData = userData;
    }
    Http3Response *clearOnWritableAndAborted() {
        /* Unlike HttpResponse<SSL>, leave onAborted armed — the QUIC stream is
         * freed after FIN and on_stream_close needs it to notify the holder.
         * Name kept for parity with the H1 C wrapper. */
        Http3ResponseData *d = getHttpResponseData();
        d->onWritable = nullptr; return this;
    }

    /* Called from Http3Context's on_stream_writable. */
    bool drain() {
        Http3ResponseData *d = getHttpResponseData();
        if (d->headersDeferred) {
            d->headersDeferred = false;
            sendBufferedHeaders(d, false);
            if (d->headersDeferred) return false;
        }
        size_t before = d->backpressure.length();
        while (d->backpressure.length() != 0) {
            int w = us_quic_stream_write((us_quic_stream_t *) this,
                d->backpressure.data(), (unsigned) d->backpressure.length());
            if (w < 0) {
                failStream();
                return true;
            }
            if (w == 0) {
                /* A tunnel counts every byte that leaves as activity, not only the last one. */
                if (d->tunnel && d->backpressure.length() < before && d->onWritable) d->onWritable(this, d->offset, d->writableUserData);
                return false;
            }
            d->offset += (uint64_t) w;
            d->backpressure.erase((unsigned) w);
        }
        if (d->endAfterDrain) {
            d->endAfterDrain = false;
            us_quic_stream_shutdown((us_quic_stream_t *) this);
            markDone(d);
            return true;
        }
        /* A tunnel only hears of bytes that left. */
        if (d->onWritable && (before || !d->tunnel)) {
            return d->onWritable(this, d->offset, d->writableUserData);
        }
        return true;
    }

private:
    Http3ContextData *contextData() {
        return (Http3ContextData *) us_quic_socket_context_ext(us_quic_stream_context((us_quic_stream_t *) this));
    }

    void appendHeader(Http3ResponseData *d, std::string_view name, std::string_view value) {
        d->appendHeader(name.data(), (unsigned) name.size(), value.data(), (unsigned) value.size());
    }

    void sendBufferedHeaders(Http3ResponseData *d, bool endStream) {
        /* A 2xx response to CONNECT says that the tunnel is open (RFC 9110 §9.3.6), and what follows it would be read
         * as the tunnel's bytes. Only acceptTunnel() opens one. */
        if (d->websocketConnect && !d->tunnel && !d->hdrs.isEmpty()) {
            const us_quic_header_t &status = d->hdrs[0];
            char *code = d->hdrBuf.mutableSpan().data() + (uintptr_t) status.value;
            if (status.value_len == 3 && code[0] == '2') memcpy(code, "501", 3);
        }
        const char *base = d->hdrBuf.span().data();
        for (auto &h : d->hdrs) {
            h.name = base + (uintptr_t) h.name;
            h.value = base + (uintptr_t) h.value;
        }
        int r = us_quic_stream_send_headers((us_quic_stream_t *) this,
            d->hdrs.mutableSpan().data(), (unsigned) d->hdrs.size(), endStream);
        if (r == US_QUIC_SEND_HEADERS_RETRY) {
            /* Back to offsets: hdrBuf can still grow before drain() resends the block. */
            for (auto &h : d->hdrs) {
                h.name = (const char *) (uintptr_t) (h.name - base);
                h.value = (const char *) (uintptr_t) (h.value - base);
            }
            d->headersDeferred = true;
            /* endStream is only a shutdown after the send. */
            if (endStream) d->endAfterDrain = true;
            wantWrite();
            return;
        }
        d->hdrBuf.shrink(0);
        d->hdrs.shrink(0);
        if (r != 0) failStream();
    }

    /* A -1 from lsquic isn't backpressure: the send half is gone for good and no
     * on_stream_writable follows. on_stream_close reports the abort, as it does
     * for a reset by the peer. */
    void failStream() {
        Http3ResponseData *d = getHttpResponseData();
        d->backpressure.clear();
        d->endAfterDrain = false;
        us_quic_stream_reset((us_quic_stream_t *) this, US_QUIC_H3_INTERNAL_ERROR);
    }

    /* lsquic refuses once it has answered the peer's STOP_SENDING with RESET_STREAM. */
    void wantWrite() {
        if (us_quic_stream_want_write((us_quic_stream_t *) this) < 0) failStream();
    }

    bool internalEnd(std::string_view data, uint64_t totalSize, bool optional) {
        Http3ResponseData *d = getHttpResponseData();

        if (!(d->state & Http3ResponseData::HTTP_WRITE_CALLED)) {
            writeStatus("200 OK");
            writeMark();
            if (!(d->state & Http3ResponseData::HTTP_WROTE_CONTENT_LENGTH_HEADER) && totalSize) {
                writeHeader("content-length", totalSize);
            }
            if (data.empty() && d->offset == totalSize) {
                sendBufferedHeaders(d, true);
                markDone(d);
                return true;
            }
            sendBufferedHeaders(d, false);
            d->state |= Http3ResponseData::HTTP_WRITE_CALLED;
        }

        if (d->headersDeferred || d->backpressure.length() != 0) {
            if (optional) return false;
            d->backpressure.append(data.data(), data.length());
            d->endAfterDrain = true;
            wantWrite();
            return false;
        }

        int w = data.empty() ? 0
            : us_quic_stream_write((us_quic_stream_t *) this, data.data(), (unsigned) data.length());
        if (w < 0) {
            failStream();
            if (optional) return false;
            markDone(d);
            return true;
        }
        d->offset += (uint64_t) w;
        if ((size_t) w < data.length()) {
            if (optional) {
                wantWrite();
                return false;
            }
            d->backpressure.append(data.data() + w, data.length() - (size_t) w);
            d->endAfterDrain = true;
            wantWrite();
            return false;
        }

        if (d->offset >= totalSize) {
            us_quic_stream_shutdown((us_quic_stream_t *) this);
            markDone(d);
            return true;
        }
        wantWrite();
        return false;
    }

    void markDone(Http3ResponseData *d) {
        d->onWritable = nullptr;
        if (d->tunnel) {
            /* Only our side of a tunnel has ended. The peer ends its side by itself, after its answer to a Close frame. */
            d->state |= Http3ResponseData::HTTP_END_CALLED;
            d->state &= ~Http3ResponseData::HTTP_RESPONSE_PENDING;
            return;
        }
        d->inStream = nullptr;
        /* Leave onAborted armed: unlike an HTTP/1 socket, the QUIC stream
         * is freed once both sides FIN, so on_stream_close fires it for
         * completed responses too — that's how the holder learns the
         * pointer is about to die. */
        d->state |= Http3ResponseData::HTTP_END_CALLED;
        d->state &= ~Http3ResponseData::HTTP_RESPONSE_PENDING;
        /* The handler has committed a response; if it returned without
         * consuming the request body, STOP_SENDING tells the client to
         * abort its upload instead of pushing bytes the app will never
         * read (RFC 9114 §4.1.1). lsquic only emits the frame when the
         * client's FIN/RST hasn't already arrived, so this is a no-op for
         * the fully-consumed case. */
        us_quic_stream_shutdown_read((us_quic_stream_t *) this);
        /* H1's closeConnection means "Connection: close + FIN the socket".
         * H3 has no per-response equivalent (RFC 9114 §4.1); the bit is set
         * by AnyResponse callers that are correct for H1, so honoring it
         * here would CONNECTION_CLOSE every sibling stream on the conn. The
         * stream FIN above is the H3 termination — leave the conn alone. */
    }
};

}

#endif
