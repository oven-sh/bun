/*
 * Copyright (C) 2026 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#if ENABLE(LIB_JSC_TOOLS)

#include <errno.h>
#include <limits.h>
#include <stdlib.h>
#include <string_view>
#include <sys/types.h>
#include <wtf/ASCIICType.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace Mya {

// A lexer over a null-terminated string. Parsing methods skip leading
// whitespace and advance past whatever they consume; a failed parse leaves the
// position where it was. A Lexer is essentially made up of a position in the
// string. So copying one is how you look ahead without committing.
class Lexer {
public:
    explicit Lexer(const char* text)
        : m_at(text)
    {
    }

    void skipWhitespace()
    {
        while (isTabOrSpace(*m_at))
            ++m_at;
    }

    // True if only whitespace remains.
    bool atEnd()
    {
        skipWhitespace();
        return !*m_at;
    }

    // The next non-whitespace character, or '\0' at end of input.
    char peek()
    {
        skipWhitespace();
        return *m_at;
    }

    // Consumes and returns the next whitespace-delimited token, which is empty
    // at end of input.
    std::string_view nextToken()
    {
        skipWhitespace();
        const char* start = m_at;
        while (*m_at && !isTabOrSpace(*m_at))
            ++m_at;
        return std::string_view(start, static_cast<size_t>(m_at - start));
    }

    // Consumes the next token only if it matches word.
    bool consumeToken(const char* word)
    {
        Lexer probe = *this;
        if (probe.nextToken() != word)
            return false;
        *this = probe;
        return true;
    }

    // Consumes the next non-whitespace character only if it matches c.
    bool consumeChar(char c)
    {
        skipWhitespace();
        if (*m_at != c)
            return false;
        ++m_at;
        return true;
    }

    // Consumes a positive number from the specified `minimum` upwards, but capped at INT_MAX.
    template<long minimum = 0, typename T>
    bool consumeUint32(T& out)
    {
        skipWhitespace();
        if (!isASCIIDigit(*m_at))
            return false; // Rejects cases like -0, -1, +3, which strtol allows.
        errno = 0;
        char* end = nullptr;
        long value = strtol(m_at, &end, 10);
        if (end == m_at || errno || value < minimum || value > INT_MAX)
            return false;
        m_at = end;
        out = static_cast<T>(value);
        return true;
    }

    bool consumePID(pid_t& pid) { return consumeUint32<1>(pid); }

private:
    const char* m_at;
};

} // namespace Mya

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(LIB_JSC_TOOLS)
