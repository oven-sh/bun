#pragma once
// clang-format off

/* What C++ sees of src/uws_sys/http1. */

#include "libusockets.h"

#include <cstddef>
#include <cstdint>
#include <string_view>

namespace uWS {

/* The start of Connection. */
struct HttpResponseData {
    /* State in src/uws_sys/Response.rs. */
    enum : uint32_t {
        HTTP_STATUS_CALLED = 1,
        HTTP_WRITE_CALLED = 2,
        HTTP_END_CALLED = 4,
        HTTP_CONNECTION_CLOSE = 16,
        HTTP_WROTE_CONTENT_LENGTH_HEADER = 32,
        HTTP_WROTE_DATE_HEADER = 64,
        HTTP_ANCIENT_REQUEST = 1 << 8,
        HTTP_BODY_CHUNKED = 1 << 9,
        HTTP_BODY_UNTIL_CLOSE = 2 << 9,
        HTTP_BODY_NONE = 3 << 9,
        HTTP_FRAMING_DECIDED = 1 << 13,
        HTTP_NODE_HAS_RESPONSE_TRAILERS = 1 << 16,
        HTTP_WROTE_CONNECTION_HEADER = 1 << 27,
        HTTP_WROTE_TRANSFER_ENCODING_HEADER = 1 << 28,
    };

    void *socketData;
    unsigned char unsent[40];
    uint32_t state;
    uint32_t queuedResponses;
};
static_assert(offsetof(HttpResponseData, state) == 48 && offsetof(HttpResponseData, queuedResponses) == 52);

struct HttpResponse;

extern "C" void uws_res_write_raw(HttpResponse *, const char *data, size_t length);
extern "C" void uws_res_write_header(HttpResponse *, const char *key, size_t keyLength, const char *value, size_t valueLength);
extern "C" uint32_t uws_res_state_for_request(HttpResponse *, bool isHttp10);
extern "C" void uws_res_cork_unless_buffered(HttpResponse *);
extern "C" char *uws_res_reserve_in_cork(HttpResponse *, size_t length);

struct HttpResponse {
    /* As write_status_line in src/uws_sys/http1/response.rs. */
    static bool isStatusWithoutBody(std::string_view status) {
        return status.length() >= 3 && (status.length() == 3 || status[3] == ' ')
            && (status[0] == '1' || (status[0] == '2' && status[1] == '0' && status[2] == '4'));
    }

    HttpResponseData *getHttpResponseData() { return (HttpResponseData *) us_socket_ext((us_socket_t *) this); }
    void writeRaw(std::string_view data) { uws_res_write_raw(this, data.data(), data.size()); }
    void writeHeader(std::string_view key, std::string_view value) { uws_res_write_header(this, key.data(), key.size(), value.data(), value.size()); }
    /* What the head that was just parsed says about its response. */
    uint32_t stateForRequest(bool isHttp10) { return uws_res_state_for_request(this, isHttp10); }
    void corkUnlessBuffered() { uws_res_cork_unless_buffered(this); }
    /* The caller fills them before it uses a socket. Null if they cannot be corked. */
    char *reserveInCorkBuffer(size_t length) { return uws_res_reserve_in_cork(this, length); }
};

}
