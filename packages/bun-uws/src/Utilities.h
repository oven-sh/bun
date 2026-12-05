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

#ifndef UWS_UTILITIES_H
#define UWS_UTILITIES_H

#include <string_view>

/* Various common utilities */

#include <cstddef>
#include <cstdint>
#include <limits>

namespace uWS {

static inline bool asciiIEquals(std::string_view a, const char *lower) {
    for (size_t i = 0; i < a.size(); i++) if ((a[i] | 0x20) != lower[i]) return false;
    return true;
}

/* What a request without a Content-Length has for one. */
static constexpr uint64_t NO_CONTENT_LENGTH = UINT64_MAX;

/* The response fields that the layer framing a response has to know. RFC 9113 §8.2.2 and RFC 9114 §4.2 forbid the last three kinds. */
enum class ResponseField : uint8_t { Other, Date, ContentLength, Connection, TransferEncoding, HopByHop };
static inline ResponseField classifyResponseField(std::string_view name, std::string_view value) {
    switch (name.size()) {
    case 2: if (asciiIEquals(name, "te") && !(value.size() == 8 && asciiIEquals(value, "trailers"))) return ResponseField::HopByHop; break;
    case 4: if (asciiIEquals(name, "date")) return ResponseField::Date; break;
    case 7: if (asciiIEquals(name, "upgrade")) return ResponseField::HopByHop; break;
    case 10: if (asciiIEquals(name, "connection")) return ResponseField::Connection; if (asciiIEquals(name, "keep-alive")) return ResponseField::HopByHop; break;
    case 14: if (asciiIEquals(name, "content-length")) return ResponseField::ContentLength; break;
    case 16: if (asciiIEquals(name, "proxy-connection")) return ResponseField::HopByHop; break;
    case 17: if (asciiIEquals(name, "transfer-encoding")) return ResponseField::TransferEncoding; break;
    }
    return ResponseField::Other;
}

namespace utils {

/* Decimal digits in the largest uint64_t (18446744073709551615). Sizes the
 * buffers u64toa and std::to_chars write into; neither appends a terminator. */
static constexpr size_t U64_MAX_DIGITS = std::numeric_limits<uint64_t>::digits10 + 1;

inline int u64toa(uint64_t value, char *dst) {
    char temp[U64_MAX_DIGITS];
    char *p = temp;
    do {
        *p++ = (char) ((value % 10) + '0');
        value /= 10;
    } while (value > 0);

    int ret = (int) (p - temp);

    do {
        *dst++ = *--p;
    } while (p != temp);

    return ret;
}

}
}

#endif // UWS_UTILITIES_H
