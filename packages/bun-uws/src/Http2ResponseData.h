#ifndef UWS_H2RESPONSEDATA_H
#define UWS_H2RESPONSEDATA_H

#include "AsyncSocketData.h"
#include "Hpack.h"

#include <wtf/Vector.h>
#include <cstdint>
#include <cstring>
#include <memory>

namespace uWS {

struct Http2Response;

/* Fields buffered until they go out as one HEADERS frame. Names are
 * lowercased on append (RFC 9113 §8.2.1). */
struct Http2FieldSection {
    WTF::Vector<char, 256> buf;
    WTF::Vector<HeaderRef, 16> refs;

    void append(const char *name, unsigned nlen, const char *value, unsigned vlen) {
        size_t off = buf.size();
        buf.grow(off + nlen + vlen);
        char *dst = buf.mutableSpan().data() + off;
        for (unsigned i = 0; i < nlen; i++) {
            char c = name[i];
            dst[i] = (char)(c | ((unsigned char)(c - 'A') < 26 ? 0x20 : 0));
        }
        memcpy(dst + nlen, value, vlen);
        refs.append({(uint32_t) off, nlen, (uint32_t)(off + nlen), vlen});
    }
};

/* Per-stream response state. Same shape and bit values as
 * Http3ResponseData / HttpResponseData so the C ABI and uws_res_state()
 * consumers are transport-agnostic. */
struct Http2ResponseData {
    using OnWritableCallback = bool (*)(Http2Response *, uint64_t, void *);
    using OnAbortedCallback = void (*)(Http2Response *, void *);
    using OnTimeoutCallback = void (*)(Http2Response *, void *);
    using OnDataCallback = void (*)(Http2Response *, const char *, size_t, bool, void *);

    enum : uint8_t {
        HTTP_STATUS_CALLED = 1,
        HTTP_WRITE_CALLED = 2,
        HTTP_END_CALLED = 4,
        HTTP_RESPONSE_PENDING = 8,
        HTTP_CONNECTION_CLOSE = 16,
        HTTP_WROTE_CONTENT_LENGTH_HEADER = 32,
        HTTP_WROTE_DATE_HEADER = 64,
        HTTP_REQUEST_BODY_TOO_LARGE = 128,
    };

    void *userData = nullptr;
    /* See Http3ResponseData: the body writer (sink) and the RequestContext arm
     * onWritable and onAborted/onData concurrently with different owners. */
    void *writableUserData = nullptr;
    OnWritableCallback onWritable = nullptr;
    OnAbortedCallback onAborted = nullptr;
    OnDataCallback inStream = nullptr;
    OnTimeoutCallback onTimeout = nullptr;

    /* Sent by the first body write/end. */
    Http2FieldSection headers;
    /* If there are any, they carry END_STREAM. */
    std::unique_ptr<Http2FieldSection> trailers;

    /* Body bytes the stream/connection window or socket couldn't take yet. */
    BackPressure backpressure;
    bool endAfterDrain = false;

    uint64_t offset = 0;
    /* See HttpResponseData::requestBodyBudget. */
    uint64_t requestBodyBudget = UINT64_MAX;
    uint8_t state = HTTP_RESPONSE_PENDING;
    bool statusWithoutBody = false;
};

}

#endif
