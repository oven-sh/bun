/*
 * Copyright (C) 2014-2020 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 *
 * 1.  Redistributions of source code must retain the above copyright
 *     notice, this list of conditions and the following disclaimer.
 * 2.  Redistributions in binary form must reproduce the above copyright
 *     notice, this list of conditions and the following disclaimer in the
 *     documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE AND ITS CONTRIBUTORS "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL APPLE OR ITS CONTRIBUTORS BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
 * THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "URLDecomposition.h"

#include "NodeURLHelpers.h"
#include "StringSizeLimit.h"
#include <wtf/text/StringToIntegerConversion.h>

namespace WebCore {

// Like the URL constructor (DOMURL.cpp), reject special-scheme hosts whose
// xn-- labels fail UTS #46; the WHATWG setters fail silently, so refuse the
// commit instead of throwing.
static bool hasAcceptableHost(const WTF::URL& url)
{
    return Bun::hasValidPunycodeHost(url.host()) || !url.hasSpecialScheme();
}

ALWAYS_INLINE ExceptionOr<void> URLDecomposition::setFullURLUnlessTooLong(bool fits, const URL& fullURL)
{
    if (!fits) [[unlikely]]
        return Exception { OutOfMemoryError };
    return setFullURL(fullURL);
}

String URLDecomposition::origin() const
{
    auto& fullURL = this->fullURLIgnoringSearchParams();

    if (fullURL.protocolIsInHTTPFamily() or fullURL.protocolIsInFTPFamily() or fullURL.protocolIs("ws"_s) or fullURL.protocolIs("wss"_s))
        return fullURL.protocolHostAndPort();
    if (fullURL.protocolIsBlob()) {
        // A URL that is too long for a String is not valid: it has the origin of a URL that does not parse.
        const String& path = fullURL.path().toString();
        const URL subUrl { URL {}, path };
        if (subUrl.isValid()) {
            if (subUrl.protocolIsInHTTPFamily() or subUrl.protocolIsInFTPFamily() or subUrl.protocolIs("ws"_s) or subUrl.protocolIs("wss"_s) or subUrl.protocolIsFile())
                return subUrl.protocolHostAndPort();
        }
    }
    return "null"_s;
}

String URLDecomposition::protocol() const
{
    auto& fullURL = this->fullURLIgnoringSearchParams();
    if (fullURL.protocolIsJavaScript())
        return "javascript:"_s;
    return makeString(fullURL.protocol(), ':');
}

ExceptionOr<void> URLDecomposition::setProtocol(StringView value)
{
    auto* currentURL = this->fullURL();
    if (!currentURL) [[unlikely]]
        return Exception { OutOfMemoryError };
    URL copy = *currentURL;
    return setFullURLUnlessTooLong(copy.setProtocol(value) != URL::SetterResult::TooLong, copy);
}

String URLDecomposition::username() const
{
    return fullURLIgnoringSearchParams().encodedUser().toString();
}

ExceptionOr<void> URLDecomposition::setUsername(StringView user)
{
    auto* currentURL = this->fullURL();
    if (!currentURL) [[unlikely]]
        return Exception { OutOfMemoryError };
    URL fullURL = *currentURL;
    if (fullURL.host().isEmpty() || fullURL.protocolIsFile())
        return {};
    return setFullURLUnlessTooLong(fullURL.setUser(user), fullURL);
}

String URLDecomposition::password() const
{
    return fullURLIgnoringSearchParams().encodedPassword().toString();
}

ExceptionOr<void> URLDecomposition::setPassword(StringView password)
{
    auto* currentURL = this->fullURL();
    if (!currentURL) [[unlikely]]
        return Exception { OutOfMemoryError };
    URL fullURL = *currentURL;
    if (fullURL.host().isEmpty() || fullURL.protocolIsFile())
        return {};
    return setFullURLUnlessTooLong(fullURL.setPassword(password), fullURL);
}

String URLDecomposition::host() const
{
    return fullURLIgnoringSearchParams().hostAndPort();
}

static unsigned countASCIIDigits(StringView string)
{
    unsigned length = string.length();
    for (unsigned count = 0; count < length; ++count) {
        if (!isASCIIDigit(string[count]))
            return count;
    }
    return length;
}

ExceptionOr<void> URLDecomposition::setHost(StringView value)
{
    auto* currentURL = this->fullURL();
    if (!currentURL) [[unlikely]]
        return Exception { OutOfMemoryError };
    URL fullURL = *currentURL;
    if (value.isEmpty() && !fullURL.protocolIsFile() && fullURL.hasSpecialScheme())
        return {};

    size_t separator = value.reverseFind(':');
    if (!separator)
        return {};

    if (fullURL.hasOpaquePath())
        return {};

    // No port if no colon or rightmost colon is within the IPv6 section.
    size_t ipv6Separator = value.reverseFind(']');
    URL::SetterResult result;
    if (separator == notFound || (ipv6Separator != notFound && ipv6Separator > separator))
        result = fullURL.setHost(value);
    else {
        // Multiple colons are acceptable only in case of IPv6.
        if (value.find(':') != separator && ipv6Separator == notFound)
            return {};
        unsigned portLength = countASCIIDigits(value.substring(separator + 1));
        if (!portLength) {
            result = fullURL.setHost(value.left(separator));
        } else {
            auto portNumber = parseInteger<uint16_t>(value.substring(separator + 1, portLength));
            if (portNumber && WTF::isDefaultPortForProtocol(*portNumber, fullURL.protocol()))
                result = fullURL.setHostAndPort(value.left(separator));
            else
                result = fullURL.setHostAndPort(value.left(separator + 1 + portLength));
        }
    }
    if (result == URL::SetterResult::TooLong) [[unlikely]]
        return Exception { OutOfMemoryError };
    if (fullURL.isValid() && hasAcceptableHost(fullURL))
        return setFullURL(fullURL);
    return {};
}

String URLDecomposition::hostname() const
{
    return fullURLIgnoringSearchParams().host().toString();
}

ExceptionOr<void> URLDecomposition::setHostname(StringView host)
{
    auto* currentURL = this->fullURL();
    if (!currentURL) [[unlikely]]
        return Exception { OutOfMemoryError };
    URL fullURL = *currentURL;
    if (host.isEmpty() && !fullURL.protocolIsFile() && fullURL.hasSpecialScheme())
        return {};
    if (fullURL.hasOpaquePath())
        return {};
    if (fullURL.setHost(host) == URL::SetterResult::TooLong) [[unlikely]]
        return Exception { OutOfMemoryError };
    if (fullURL.isValid() && hasAcceptableHost(fullURL))
        return setFullURL(fullURL);
    return {};
}

String URLDecomposition::port() const
{
    auto port = fullURLIgnoringSearchParams().port();
    if (!port)
        return emptyString();
    return String::number(*port);
}

// Outer optional is whether we could parse at all. Inner optional is "no port specified".
std::optional<std::optional<uint16_t>> URLDecomposition::parsePort(StringView string, StringView protocol)
{
    // https://url.spec.whatwg.org/#port-state with state override given.
    uint32_t port { 0 };
    bool foundDigit = false;
    for (size_t i = 0; i < string.length(); ++i) {
        auto c = string[i];
        // https://infra.spec.whatwg.org/#ascii-tab-or-newline
        if (c == 0x0009 || c == 0x000A || c == 0x000D)
            continue;
        if (isASCIIDigit(c)) {
            port = port * 10 + c - '0';
            foundDigit = true;
            if (port > std::numeric_limits<uint16_t>::max())
                return std::nullopt;
            continue;
        }
        if (!foundDigit)
            return std::nullopt;
        break;
    }
    if (!foundDigit || WTF::isDefaultPortForProtocol(static_cast<uint16_t>(port), protocol))
        return std::optional<uint16_t> { std::nullopt };
    return { { static_cast<uint16_t>(port) } };
}

ExceptionOr<void> URLDecomposition::setPort(StringView value)
{
    auto* currentURL = this->fullURL();
    if (!currentURL) [[unlikely]]
        return Exception { OutOfMemoryError };
    URL fullURL = *currentURL;
    if (fullURL.host().isEmpty() || fullURL.protocolIsFile())
        return {};
    auto port = parsePort(value, fullURL.protocol());
    if (!port)
        return {};
    return setFullURLUnlessTooLong(fullURL.setPort(*port), fullURL);
}

// WTF::URL::setQuery() can change the path too ("sc://u@h" gets a "/"), so this takes the query of the searchParams first if it fits.
String URLDecomposition::pathname() const
{
    auto* fullURL = this->fullURL();
    return (fullURL ? *fullURL : fullURLIgnoringSearchParams()).path().toString();
}

ExceptionOr<void> URLDecomposition::setPathname(StringView value)
{
    auto* currentURL = this->fullURL();
    if (!currentURL) [[unlikely]]
        return Exception { OutOfMemoryError };
    URL fullURL = *currentURL;
    if (fullURL.hasOpaquePath())
        return {};
    return setFullURLUnlessTooLong(fullURL.setPath(value), fullURL);
}

String URLDecomposition::search() const
{
    auto* fullURL = this->fullURL();
    if (!fullURL) [[unlikely]]
        return {};
    return fullURL->query().isEmpty() ? emptyString() : fullURL->queryWithLeadingQuestionMark().toString();
}

// makeStringByReplacingAll() aborts if what it builds is too long for a String. WTF::URL::setQuery() returns false for
// that, but it does not read the limit that a test lowers for the string that it joins.
static bool fitsInURLWithNumberSignsEscaped(const URL& url, const String& value)
{
    // More than setQuery() can build: all of the old URL, and three characters for each one of the value.
    if (!Bun::exceedsURLLengthLimit(url.string().length() + 1 + 3 * static_cast<size_t>(value.length()))) [[likely]]
        return true;
    // What setQuery() builds from a value without a '#'. Each '#' is two characters more.
    size_t length = url.pathEnd() + (value.startsWith('?') ? 0 : 1) + static_cast<size_t>(value.length()) + url.fragmentIdentifierWithLeadingNumberSign().length();
    auto countNumberSigns = [](auto characters) {
        size_t count = 0;
        for (auto character : characters)
            count += character == '#';
        return count;
    };
    size_t numberSigns = value.is8Bit() ? countNumberSigns(value.span8()) : countNumberSigns(value.span16());
    return !Bun::exceedsURLLengthLimit(length + 2 * numberSigns);
}

// The new query replaces the one the searchParams have, so this does not serialize them first.
ExceptionOr<void> URLDecomposition::setSearch(const String& value)
{
    URL fullURL = this->fullURLIgnoringSearchParams();
    bool fits;
    if (value.isEmpty()) {
        // If the given value is the empty string, set url's query to null.
        fits = fullURL.setQuery({});
    } else {
        // Make sure that '#' in the query does not leak to the hash.
        if (!fitsInURLWithNumberSignsEscaped(fullURL, value)) [[unlikely]]
            return Exception { OutOfMemoryError };
        fits = fullURL.setQuery(makeStringByReplacingAll(value, '#', "%23"_s));
    }
    if (!fits) [[unlikely]]
        return Exception { OutOfMemoryError };
    return setFullURLWithNewQuery(fullURL);
}

String URLDecomposition::hash() const
{
    auto& fullURL = this->fullURLIgnoringSearchParams();
    return fullURL.fragmentIdentifier().isEmpty() ? emptyString() : fullURL.fragmentIdentifierWithLeadingNumberSign().toString();
}

ExceptionOr<void> URLDecomposition::setHash(StringView value)
{
    auto* currentURL = this->fullURL();
    if (!currentURL) [[unlikely]]
        return Exception { OutOfMemoryError };
    URL fullURL = *currentURL;
    if (value.isEmpty()) {
        fullURL.removeFragmentIdentifier();
        return setFullURL(fullURL);
    }
    return setFullURLUnlessTooLong(fullURL.setFragmentIdentifier(value.startsWith('#') ? value.substring(1) : value), fullURL);
}

}
