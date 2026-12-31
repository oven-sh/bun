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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include <wtf/URLEscapeSequences.h>

#include <wtf/Borrow.h>
#include <wtf/text/StringBuilder.h>

namespace WTF {

NODELETE static std::optional<Latin1Character> decodeEscapeSequence(StringView input, unsigned index, unsigned length)
{
    if (index + 3 > length || input[index] != '%')
        return std::nullopt;
    auto digit1 = input[index + 1];
    auto digit2 = input[index + 2];
    if (!isASCIIHexDigit(digit1) || !isASCIIHexDigit(digit2))
        return std::nullopt;
    return toASCIIHexValue(digit1, digit2);
}

RefPtr<StringImpl> decodeURLEscapeSequences(StringView input)
{
    if (!input.contains('%'))
        return input.toString().releaseImpl();

    StringBuilder result;
    auto length = input.length();
    unsigned decodedPosition = 0;
    for (unsigned i = 0; i < length; ) {
        if (!decodeEscapeSequence(input, i, length)) {
            ++i;
            continue;
        }
        result.append(input.substring(decodedPosition, i - decodedPosition));
        Vector<Latin1Character, 100> bytes;
        while (auto decodedCharacter = decodeEscapeSequence(input, i, length)) {
            bytes.append(*decodedCharacter);
            i += 3;
        }
        result.append(String::fromUTF8ReplacingInvalidSequences(borrow(bytes)->span()));
        decodedPosition = i;
    }
    result.append(input.substring(decodedPosition));
    return result.releaseStringImpl();
}

Vector<uint8_t> decodeURLEscapeSequencesAsData(StringView input)
{
    ASSERT(input.containsOnlyASCII());

    auto length = input.length();
    Vector<uint8_t> result(ReserveCapacityTag { }, length);
    for (unsigned i = 0; i < length; ) {
        if (auto decodedCharacter = decodeEscapeSequence(input, i, length)) {
            result.append(*decodedCharacter);
            i += 3;
        } else {
            result.append(input[i]);
            ++i;
        }
    }
    return result;
}

} // namespace WTF
