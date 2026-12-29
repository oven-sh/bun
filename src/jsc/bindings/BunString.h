#pragma once

#include "root.h"

#include <optional>
#include <wtf/text/WTFString.h>
#include <wtf/text/CString.h>

namespace JSC {
class JSGlobalObject;
class ThrowScope;
}

namespace Bun {
// UTF-8 bytes for a consumer that takes a pointer and a length. No NUL terminator: a `const char*` consumer needs `tryGetUTF8()`, which always copies.
class UTF8View {
public:
    // std::nullopt when the string does not convert: 2^30 Latin-1 characters or more, or a UTF-8 form of 2^31 bytes or more.
    static std::optional<UTF8View> tryCreate(WTF::StringView view LIFETIME_BOUND)
    {
        UTF8View result;
        if (view.is8Bit() && view.containsOnlyASCII()) {
            result.m_borrowed = view;
            return result;
        }
        auto utf8 = tryMakeUTF8CString(view);
        if (!utf8) [[unlikely]]
            return std::nullopt;
        result.m_converted = WTF::move(utf8.value());
        result.m_isConverted = true;
        return result;
    }

    // The same, and throws `RangeError: Out of memory` when the conversion fails.
    static std::optional<UTF8View> tryCreate(JSC::JSGlobalObject*, JSC::ThrowScope&, WTF::StringView view LIFETIME_BOUND);

    std::span<const uint8_t> bytes() const LIFETIME_BOUND { return byteCast<uint8_t>(span()); }

    std::span<const char> span() const LIFETIME_BOUND
    {
        if (m_isConverted)
            return byteCast<char>(m_converted.span());
        return byteCast<char>(m_borrowed.span8());
    }

private:
    UTF8View() = default;

    WTF::StringView m_borrowed {};
    WTF::UTF8CString m_converted {};
    bool m_isConverted { false };
};

// Node.js's `EXTERN_APEX`. A longer string is external and does not count toward the heap limit.
static constexpr size_t externalStringThreshold = 0xFBEE9;
RefPtr<WTF::StringImpl> tryCreateUninitializedExternalString(size_t length, std::span<Latin1Character>&);
RefPtr<WTF::StringImpl> tryCreateUninitializedExternalString(size_t length, std::span<char16_t>&);
ALWAYS_INLINE RefPtr<WTF::StringImpl> tryCreateUninitializedStringForBytes(size_t length, auto& characters)
{
    if (length > externalStringThreshold) [[unlikely]]
        return tryCreateUninitializedExternalString(length, characters);
    return WTF::StringImpl::tryCreateUninitialized(length, characters);
}

// Pre-hashed, and no symbol or substring. Any number of threads may hold the result and use it as a property key, which can make it an atom in place. Copies only atoms, symbols and substrings.
Ref<WTF::StringImpl> makeThreadShareable(WTF::StringImpl&);
// A message copies a shorter one. It is likely to become a name.
constexpr size_t minBytesOfSharedString = 256;
// Latin-1, or UTF-16 at any alignment. Null if there is no memory.
RefPtr<WTF::StringImpl> tryCopyCharacters(std::span<const uint8_t>, bool is8Bit);
// A new string with a copy of the characters; null stays null. String::isolatedCopy() returns the same string.
Ref<WTF::StringImpl> copyCharacters(const WTF::StringImpl&);
WTF::String copyCharacters(const WTF::String&);

}
