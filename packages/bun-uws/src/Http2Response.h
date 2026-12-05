#ifndef UWS_H2RESPONSE_H
#define UWS_H2RESPONSE_H

// clang-format off

/* What C++ sees of src/uws_sys/h2.rs. */

#include <cstddef>
#include <string_view>

namespace uWS {

struct Http2Response;

extern "C" void uws_h2_res_write_header(Http2Response *, const char *key, size_t keyLength, const char *value, size_t valueLength);

struct Http2Response {
    void writeHeader(std::string_view key, std::string_view value) { uws_h2_res_write_header(this, key.data(), key.size(), value.data(), value.size()); }
};

}

#endif
