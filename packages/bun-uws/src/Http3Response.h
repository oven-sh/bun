#ifndef UWS_H3RESPONSE_H
#define UWS_H3RESPONSE_H

#include "quic.h"
#include "Http3ContextData.h"
#include "Http3ResponseData.h"
#include "HttpResponseData.h"
#include "Utilities.h"

#include <charconv>
#include <optional>
#include <string_view>

namespace uWS {

/* API mirror of HttpResponse<SSL>. Http3Response is a zero-member overlay on
 * us_quic_stream_t; per-stream state lives in Http3ResponseData stored in the
 * stream's ext. */
struct Http3Response {
    friend struct Http3Context;

    Http3ResponseData *getHttpResponseData() {
        return (Http3ResponseData *) us_quic_stream_ext((us_quic_stream_t *) this);
    }

    Http3Response *writeStatus(std::string_view status) {
        Http3ResponseData *d = getHttpResponseData();
        if (d->state & Http3ResponseData::HTTP_STATUS_CALLED) return this;
        d->state |= Http3ResponseData::HTTP_STATUS_CALLED;
        d->statusWithoutBody = isStatusWithoutBody(status);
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
        writeStatus("200 OK");
        if (key.size() == 14 && asciiIEquals(key, "content-length")) {
            d->state |= Http3ResponseData::HTTP_WROTE_CONTENT_LENGTH_HEADER;
            if (d->statusWithoutBody) return this;
        }
        char buf[utils::U64_MAX_DIGITS];
        auto r = std::to_chars(buf, buf + sizeof(buf), value);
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
        if (w > 0) armTimeout(d);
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
            close(US_QUIC_H3_INTERNAL_ERROR);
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

    size_t getBufferedAmount() { return getHttpResponseData()->backpressure.length(); }

    Http3Response *pause() {
        us_quic_stream_hold_window((us_quic_stream_t *) this, 1);
        getHttpResponseData()->paused = true;
        return this;
    }
    /* The end of a pause is progress. The pause is not: the timeout keeps running, as in HttpResponse::pauseReads(). */
    Http3Response *resume() {
        Http3ResponseData *d = getHttpResponseData();
        us_quic_stream_hold_window((us_quic_stream_t *) this, 0);
        if (std::exchange(d->paused, false)) armTimeout(d);
        return this;
    }

    /* The idle timeout of this request: after `seconds` without progress, Http3Context resets the stream and calls
     * onTimeout. The connection and its other streams stay. 0 is no timeout. Progress is a response body byte that the
     * stream takes, a part of the request body or its end, the end of a pause, and the handler's return without a
     * complete response. The deadline is counted in the loop's timeout sweeps, as a socket's is. */
    void setTimeout(uint8_t seconds) {
        Http3ResponseData *d = getHttpResponseData();
        d->idleTimeout = seconds;
        armTimeout(d);
    }
    /* The handler has output that it has not written yet. That is no progress while earlier output waits for the peer. */
    void resetTimeout() {
        Http3ResponseData *d = getHttpResponseData();
        if (!d->headersDeferred && d->backpressure.length() == 0) armTimeout(d);
    }
    /* Takes the deadline off until the next progress, or the next setTimeout(). */
    void suspendTimeout() { getHttpResponseData()->timeoutTick = LIBUS_NO_TIMEOUT; }

    /* RESET_STREAM. on_stream_close ends the request, which can be passes later: it has no deadline until then. */
    void close(uint64_t code) {
        unlinkTimeout(getHttpResponseData());
        us_quic_stream_reset((us_quic_stream_t *) this, code);
    }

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
        while (d->backpressure.length() != 0) {
            int w = us_quic_stream_write((us_quic_stream_t *) this,
                d->backpressure.data(), (unsigned) d->backpressure.length());
            if (w < 0) {
                failStream();
                return true;
            }
            if (w == 0) return false;
            d->offset += (uint64_t) w;
            d->backpressure.erase((unsigned) w);
            armTimeout(d);
        }
        if (d->endAfterDrain) {
            d->endAfterDrain = false;
            us_quic_stream_shutdown((us_quic_stream_t *) this);
            markDone(d);
            return true;
        }
        if (d->onWritable) {
            return d->onWritable(this, d->offset, d->writableUserData);
        }
        return true;
    }

private:
    void appendHeader(Http3ResponseData *d, std::string_view name, std::string_view value) {
        d->appendHeader(name.data(), (unsigned) name.size(), value.data(), (unsigned) value.size());
    }

    Http3ContextData *getContextData() {
        return (Http3ContextData *) us_quic_socket_context_ext(us_quic_stream_context((us_quic_stream_t *) this));
    }

    /* For on_stream_open. The deadline comes from the sweep count alone, which can put it a sweep later than
     * armTimeout() does: a request that is answered at once never reads the clock. */
    void startTimeout(Http3ResponseData *d) {
        Http3ContextData *cd = getContextData();
        d->idleTimeout = cd->idleTimeout;
        d->timeoutNext = cd->timeoutHead;
        if (cd->timeoutHead) cd->timeoutHead->getHttpResponseData()->timeoutPrev = this;
        cd->timeoutHead = this;
        d->inTimeoutList = true;
        if (d->idleTimeout) {
            d->timeoutTick = cd->loop->data.sweep_tick + 1 + (d->idleTimeout + LIBUS_TIMEOUT_GRANULARITY - 1) / LIBUS_TIMEOUT_GRANULARITY;
        }
    }

    void armTimeout(Http3ResponseData *d) {
        if (d->inTimeoutList) d->timeoutTick = us_internal_timeout_tick(getContextData()->loop, d->idleTimeout);
    }

    void unlinkTimeout(Http3ResponseData *d) {
        if (!d->inTimeoutList) return;
        Http3ContextData *cd = getContextData();
        if (cd->timeoutIterator == this) cd->timeoutIterator = d->timeoutNext;
        if (d->timeoutPrev) d->timeoutPrev->getHttpResponseData()->timeoutNext = d->timeoutNext;
        else cd->timeoutHead = d->timeoutNext;
        if (d->timeoutNext) d->timeoutNext->getHttpResponseData()->timeoutPrev = d->timeoutPrev;
        d->timeoutPrev = d->timeoutNext = nullptr;
        d->inTimeoutList = false;
        d->timeoutTick = LIBUS_NO_TIMEOUT;
    }

    void sendBufferedHeaders(Http3ResponseData *d, bool endStream) {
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
        close(US_QUIC_H3_INTERNAL_ERROR);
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
        /* Not for a response that this completes: it has no timeout left. */
        if (w > 0 && ((size_t) w < data.length() || d->offset < totalSize)) armTimeout(d);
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
        d->inStream = nullptr;
        /* A response that is complete has nothing to time out, unless its header block still waits in hdrBuf for drain(). */
        if (!d->headersDeferred) unlinkTimeout(d);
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
