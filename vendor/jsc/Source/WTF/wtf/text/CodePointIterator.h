/*
 * Copyright (C) 2020 Apple Inc. All rights reserved.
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

#include <unicode/utypes.h>
#include <wtf/Assertions.h>
#include <wtf/text/Latin1Character.h>
#include <wtf/text/ParsingUtilities.h>

namespace WTF {

template<typename CharacterType>
class WTF_VIEW_TYPE CodePointIterator {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(CodePointIterator);
public:
    ALWAYS_INLINE CodePointIterator() = default;
    ALWAYS_INLINE CodePointIterator(std::span<const CharacterType> data)
        : m_data(data)
    {
    }
    
WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN
    ALWAYS_INLINE CodePointIterator(const CodePointIterator& begin, const CodePointIterator& end)
        : CodePointIterator({ begin.m_data.data(), end.m_data.data() })
    {
        ASSERT(end.m_data.data() >= begin.m_data.data());
    }
WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
    
    ALWAYS_INLINE char32_t operator*() const;
    ALWAYS_INLINE CodePointIterator& operator++();

    ALWAYS_INLINE friend bool operator==(const CodePointIterator& a, const CodePointIterator& b)
    {
        return a.m_data.data() == b.m_data.data() && a.m_data.size() == b.m_data.size();
    }

    ALWAYS_INLINE bool atEnd() const
    {
        return m_data.empty();
    }

    ALWAYS_INLINE const CharacterType* position() const { return m_data.data(); }
    ALWAYS_INLINE std::span<const CharacterType> remainingCodeUnits() const { return m_data; }
    
    ALWAYS_INLINE size_t codeUnitsSince(const CharacterType* reference) const
    {
        ASSERT(m_data.data() >= reference);
        return m_data.data() - reference;
    }

    ALWAYS_INLINE size_t codeUnitsSince(const CodePointIterator& other) const
    {
        return codeUnitsSince(other.m_data.data());
    }

    ALWAYS_INLINE std::span<const CharacterType> span() const LIFETIME_BOUND { return m_data; }

    // Advances by a number of code units. Only safe when the skipped units are
    // known to be single-unit code points (e.g., ASCII), so it never splits a
    // surrogate pair or a UTF-8 sequence.
    ALWAYS_INLINE void advanceBy(size_t codeUnits) { skip(m_data, codeUnits); }

private:
    std::span<const CharacterType> m_data;
};

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

template<>
ALWAYS_INLINE char32_t CodePointIterator<Latin1Character>::operator*() const
{
    ASSERT(!atEnd());
    return *m_data.data();
}

template<>
ALWAYS_INLINE auto CodePointIterator<Latin1Character>::operator++() -> CodePointIterator&
{
    ASSERT(!atEnd());
    m_data = { m_data.data() + 1, m_data.size() - 1 };
    return *this;
}

template<>
ALWAYS_INLINE char32_t CodePointIterator<char16_t>::operator*() const
{
    ASSERT(!atEnd());
    auto* data = m_data.data();
    char32_t c = data[0];
    if (U16_IS_LEAD(c) && m_data.size() > 1 && U16_IS_TRAIL(data[1])) [[unlikely]]
        return U16_GET_SUPPLEMENTARY(c, data[1]);
    return c;
}

template<>
ALWAYS_INLINE auto CodePointIterator<char16_t>::operator++() -> CodePointIterator&
{
    ASSERT(!atEnd());
    auto* data = m_data.data();
    size_t length = 1;
    if (U16_IS_LEAD(data[0]) && m_data.size() > 1 && U16_IS_TRAIL(data[1])) [[unlikely]]
        length = 2;
    m_data = { data + length, m_data.size() - length };
    return *this;
}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

template<typename CharacterType> CodePointIterator(std::span<const CharacterType>) -> CodePointIterator<CharacterType>;

} // namespace WTF
