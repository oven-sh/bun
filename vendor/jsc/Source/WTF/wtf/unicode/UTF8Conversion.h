/*
 * Copyright (C) 2007-2024 Apple Inc. All rights reserved.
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

#pragma once

#include <cstddef>
#include <span>
#include <wtf/ExportMacros.h>
#include <wtf/text/Latin1Character.h>

namespace WTF::Unicode {

enum class ConversionResultCode : uint8_t {
    Success, // conversion successful
    SourceInvalid, // source sequence is invalid/malformed
    TargetExhausted // insufficient room in target for conversion
};

// These convert as many complete code points as fit in the buffer. Those that don't replace
// invalid sequences stop at the first one, and the Latin-1 one also at the first code point it
// can't represent. sourceLength is how much of the source they converted.
template<typename CharacterType> struct ConversionResult {
    ConversionResultCode code { };
    std::span<CharacterType> buffer { };
    size_t sourceLength { };
};

WTF_EXPORT_PRIVATE ConversionResult<char16_t> convert(std::span<const char8_t>, std::span<char16_t>);
WTF_EXPORT_PRIVATE ConversionResult<Latin1Character> convert(std::span<const char8_t>, std::span<Latin1Character>);
WTF_EXPORT_PRIVATE ConversionResult<char8_t> convert(std::span<const char16_t>, std::span<char8_t>);
NODELETE WTF_EXPORT_PRIVATE ConversionResult<char8_t> convert(std::span<const Latin1Character>, std::span<char8_t>);

WTF_EXPORT_PRIVATE ConversionResult<char16_t> convertReplacingInvalidSequences(std::span<const char8_t>, std::span<char16_t>);
NODELETE WTF_EXPORT_PRIVATE ConversionResult<char8_t> convertReplacingUnpairedSurrogates(std::span<const char16_t>, std::span<char8_t>);

// Unpaired surrogates count as replacement characters.
WTF_EXPORT_PRIVATE size_t lengthUTF8(std::span<const Latin1Character>);
WTF_EXPORT_PRIVATE size_t lengthUTF8(std::span<const char16_t>);

// Unlike the conversions above, which convert as much as fits, these rely on the caller to size the buffer.
// convertIntoBuffer() and convertReplacingUnpairedSurrogatesIntoBuffer() need a buffer of exactly lengthUTF8().
// lengthUTF8AssumingWellFormed() is exact if there are no unpaired surrogates, and convertWellFormedIntoBuffer() fails if there are.
WTF_EXPORT_PRIVATE size_t lengthUTF8AssumingWellFormed(std::span<const char16_t>);
NODELETE WTF_EXPORT_PRIVATE void convertIntoBuffer(std::span<const Latin1Character>, std::span<char8_t>);
NODELETE WTF_EXPORT_PRIVATE bool convertWellFormedIntoBuffer(std::span<const char16_t>, std::span<char8_t>);
NODELETE WTF_EXPORT_PRIVATE void convertReplacingUnpairedSurrogatesIntoBuffer(std::span<const char16_t>, std::span<char8_t>);

NODELETE WTF_EXPORT_PRIVATE bool equal(std::span<const char16_t>, std::span<const char8_t>);
NODELETE WTF_EXPORT_PRIVATE bool equal(std::span<const Latin1Character>, std::span<const char8_t>);

// The checkUTF8 function checks the UTF-8 and returns a span of the valid complete
// UTF-8 sequences at the start of the passed-in characters, along with the UTF-16
// length and an indication if all were ASCII.
struct CheckedUTF8 {
    std::span<const char8_t> characters { };
    size_t lengthUTF16 { };
    bool isAllASCII { };
};
WTF_EXPORT_PRIVATE CheckedUTF8 checkUTF8(std::span<const char8_t>);
WTF_EXPORT_PRIVATE std::span<const char8_t> checkUTF8WithoutUTF16Length(std::span<const char8_t>);

} // namespace WTF::Unicode
