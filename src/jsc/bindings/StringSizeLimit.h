#pragma once

#include "root.h"
#include <wtf/text/StringImpl.h>

extern "C" size_t Bun__stringSyntheticAllocationLimit;

namespace Bun {

// True if a string of this length can't be allocated. Tests can lower the bound with the synthetic limit.
inline bool exceedsStringLimit(size_t length)
{
    return length > Bun__stringSyntheticAllocationLimit || length > WTF::StringImpl::MaxLength;
}

// True if a URL of this length can be too long for a String: a 16-bit String holds 12 characters fewer than an 8-bit one.
// WTF::URL reports a URL that is too long itself (URL::isTooLong(), and the result of a setter). This is for a length
// that is known before, and for the limit that a test lowers, which WTF::URL reads only for what its parser writes.
inline bool exceedsURLLengthLimit(size_t length)
{
    constexpr size_t margin = 12;
    static_assert(WTF::StringImpl::isValidLength<char16_t>(WTF::StringImpl::MaxLength - margin));
    return exceedsStringLimit(length + margin);
}

// A StringBuilder doubles its reserved capacity at the first 16-bit character, so cap it at half the max 16-bit string length.
inline unsigned cappedStringBuilderReserve(size_t length)
{
    constexpr size_t max16BitLength = (std::numeric_limits<unsigned>::max() - sizeof(WTF::StringImpl)) / sizeof(char16_t);
    static_assert(WTF::StringImpl::isValidLength<char16_t>(max16BitLength));
    static_assert(!WTF::StringImpl::isValidLength<char16_t>(max16BitLength + 1));
    return static_cast<unsigned>(std::min(length, max16BitLength / 2));
}

} // namespace Bun
