/*
 * Copyright (C) 2012 Google Inc. All rights reserved.
 * Copyright (C) 2012 Intel Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are
 * met:
 *
 *     * Redistributions of source code must retain the above copyright
 * notice, this list of conditions and the following disclaimer.
 *     * Redistributions in binary form must reproduce the above
 * copyright notice, this list of conditions and the following disclaimer
 * in the documentation and/or other materials provided with the
 * distribution.
 *     * Neither the name of Google Inc. nor the names of its
 * contributors may be used to endorse or promote products derived from
 * this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
 * "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
 * LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
 * A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
 * OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
 * SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
 * LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
 * DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
 * THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include "PerformanceEntry.h"
#include "SerializedScriptValue.h"
#include <wtf/Ref.h>
#include <wtf/text/WTFString.h>

namespace WebCore {

// In the order of toJSON().
#define FOR_EACH_RESOURCE_TIMING_ATTRIBUTE(macro)                                                                   \
    macro(initiatorType)                                                                                            \
        macro(nextHopProtocol)                                                                                      \
            macro(workerStart)                                                                                      \
                macro(redirectStart)                                                                                \
                    macro(redirectEnd)                                                                              \
                        macro(fetchStart)                                                                           \
                            macro(domainLookupStart)                                                                \
                                macro(domainLookupEnd)                                                              \
                                    macro(connectStart)                                                             \
                                        macro(connectEnd)                                                           \
                                            macro(secureConnectionStart)                                            \
                                                macro(requestStart)                                                 \
                                                    macro(finalResponseHeadersStart)                                \
                                                        macro(firstInterimResponseStart)                            \
                                                            macro(responseStart)                                    \
                                                                macro(responseEnd)                                  \
                                                                    macro(transferSize)                             \
                                                                        macro(encodedBodySize)                      \
                                                                            macro(decodedBodySize)                  \
                                                                                macro(deliveryType)                 \
                                                                                    macro(responseStatus)           \
                                                                                        macro(renderBlockingStatus) \
                                                                                            macro(contentType)      \
                                                                                                macro(contentEncoding)

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/perf/resource_timing.js
class PerformanceResourceTiming final : public PerformanceEntry {
public:
    // performance.markResourceTiming() does not validate what it is given, and the attributes answer it as is.
    using Value = Variant<std::monostate, double, String, Ref<SerializedScriptValue>>;

    struct Attributes {
#define DECLARE_ATTRIBUTE(name) Value name;
        FOR_EACH_RESOURCE_TIMING_ATTRIBUTE(DECLARE_ATTRIBUTE)
#undef DECLARE_ATTRIBUTE
    };

    static Ref<PerformanceResourceTiming> create(const String& url, double startTime, double endTime, Attributes&&);
    ~PerformanceResourceTiming();

    const Attributes& attributes() const { return m_attributes; }

    size_t memoryCost() const { return sizeof(PerformanceResourceTiming); }

    Type performanceEntryType() const override { return Type::Resource; }
    ASCIILiteral entryType() const override { return "resource"_s; }

private:
    PerformanceResourceTiming(const String& url, double startTime, double endTime, Attributes&&);

    Attributes m_attributes;
};

} // namespace WebCore
