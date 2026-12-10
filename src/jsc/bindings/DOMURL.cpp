/*
 * Copyright (C) 1999 Lars Knoll (knoll@kde.org)
 *           (C) 1999 Antti Koivisto (koivisto@kde.org)
 *           (C) 2000 Simon Hausmann <hausmann@kde.org>
 * Copyright (C) 2003, 2006, 2007, 2008, 2009, 2010, 2014 Apple Inc. All rights reserved.
 *           (C) 2006 Graham Dennis (graham.dennis@gmail.com)
 * Copyright (C) 2011 Google Inc. All rights reserved.
 * Copyright (C) 2012 Motorola Mobility Inc.
 *
 * This library is free software; you can redistribute it and/or
 * modify it under the terms of the GNU Library General Public
 * License as published by the Free Software Foundation; either
 * version 2 of the License, or (at your option) any later version.
 *
 * This library is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 * Library General Public License for more details.
 *
 * You should have received a copy of the GNU Library General Public License
 * along with this library; see the file COPYING.LIB.  If not, write to
 * the Free Software Foundation, Inc., 51 Franklin Street, Fifth Floor,
 * Boston, MA 02110-1301, USA.
 */

#include "config.h"
#include "DOMURL.h"

#include "NodeURLHelpers.h"
#include "StringSizeLimit.h"
#include "URLSearchParams.h"
#include <wtf/text/StringCommon.h>

namespace WebCore {

// The WHATWG parser (WebKit) fast-paths all-ASCII hosts without validating
// xn-- labels; Node's ada rejects invalid punycode in special-scheme hosts.
// `input` is the string the host was parsed from (a base URL's host was checked when the base was parsed).
template<typename CharacterType>
static bool containsXNDashDash(std::span<const CharacterType> host)
{
    // "--" is rare in hosts; look for it and check the two characters before it. Special-scheme hosts are lowercase here.
    for (size_t i = WTF::find(host, '-'); i != notFound && i + 1 < host.size(); i = WTF::find(host, '-', i + 1)) {
        if (host[i + 1] == '-' && i >= 2 && host[i - 2] == 'x' && host[i - 1] == 'n')
            return true;
    }
    return false;
}

static bool hasValidParsedHost(const URL& url, const String& input)
{
    auto host = url.host();
    if (host.length() < 4 || !(host.is8Bit() ? containsXNDashDash(host.span8()) : containsXNDashDash(host.span16())))
        return true;
    // Non-special schemes have opaque hosts and skip IDNA entirely.
    if (!url.hasSpecialScheme())
        return true;
    // An xn-- label that ICU produced from a Unicode host is valid by construction; only one that was literally in the
    // input needs checking. If this input supplied the host, it did so from its authority: after the scheme and any
    // slashes, up to the next slash, '?' or '#'. Tabs and newlines are removed anywhere and percent-encoding is decoded
    // in hosts, so either could hide a literal label.
    StringView view(input);
    if (view.find([](char16_t character) { return character == '\t' || character == '\n' || character == '\r'; }) != notFound)
        return Bun::hasValidPunycodeHost(host);
    unsigned start = 0;
    while (start < view.length() && view[start] <= ' ')
        ++start;
    if (start < view.length() && isASCIIAlpha(view[start])) {
        unsigned schemeEnd = start + 1;
        while (schemeEnd < view.length() && (isASCIIAlphanumeric(view[schemeEnd]) || view[schemeEnd] == '+' || view[schemeEnd] == '-' || view[schemeEnd] == '.'))
            ++schemeEnd;
        if (schemeEnd < view.length() && view[schemeEnd] == ':')
            start = schemeEnd + 1;
    }
    while (start < view.length() && (view[start] == '/' || view[start] == '\\'))
        ++start;
    auto authority = view.substring(start);
    authority = authority.left(std::min<size_t>(authority.find([](char16_t character) { return character == '/' || character == '\\' || character == '?' || character == '#'; }), authority.length()));
    if (authority.find('%') == notFound && !authority.containsIgnoringASCIICase("xn--"_s))
        return true;
    return Bun::hasValidPunycodeHost(host);
}

inline DOMURL::DOMURL(URL&& completeURL)
    : m_url(WTF::move(completeURL))
    , m_initialURLCostForGC(static_cast<uint16_t>(std::min<size_t>(m_url.string().impl()->costDuringGC(), std::numeric_limits<uint16_t>::max())))
{
    ASSERT(m_url.isValid());
}

// Every parse of this file. TooLong is a URL that does not fit in a String: WTF::URL gives a URL that is not valid for
// it, and isTooLong() tells it from one that does not parse.
enum class ParseResult : uint8_t {
    Valid,
    NotValid,
    TooLong,
};

// The URL is for use only if `result` is Valid.
static ALWAYS_INLINE URL parseURL(ParseResult& result, const String& input, const URL& base = {})
{
    URL url { base, input };
    if (!url.isValid()) [[unlikely]]
        result = url.isTooLong() ? ParseResult::TooLong : ParseResult::NotValid;
    else if (!hasValidParsedHost(url, input)) [[unlikely]]
        result = ParseResult::NotValid;
    else
        result = ParseResult::Valid;
    return url;
}

// The Exception message carries the input and its extra the raw base string
// (null if none was given); the JS error's message stays "Invalid URL" and
// they surface as `error.input` / `error.base` like Node's ERR_INVALID_URL
// (see createDOMException).
ExceptionOr<Ref<DOMURL>> DOMURL::create(const String& url)
{
    ParseResult result;
    URL completeURL = parseURL(result, url);
    if (result == ParseResult::Valid) [[likely]]
        return adoptRef(*new DOMURL(WTF::move(completeURL)));
    if (result == ParseResult::TooLong)
        return Exception { OutOfMemoryError };
    return Exception { InvalidURLError, url };
}

ExceptionOr<Ref<DOMURL>> DOMURL::create(const String& url, const URL& base, const String& baseInput)
{
    ASSERT(base.isValid() || base.isNull());
    ParseResult result;
    URL completeURL = parseURL(result, url, base);
    if (result == ParseResult::Valid) [[likely]]
        return adoptRef(*new DOMURL(WTF::move(completeURL)));
    if (result == ParseResult::TooLong)
        return Exception { OutOfMemoryError };
    return Exception { InvalidURLError, url, baseInput };
}

// `baseURL` has the base only for Valid. NotValid is a base that does not parse or has an invalid host.
static ParseResult parseBase(URL& baseURL, const String& base, DOMURL::BaseURLCache* cache)
{
    if (cache && cache->input == base) [[likely]] {
        baseURL = cache->url;
        return ParseResult::Valid;
    }
    ParseResult result;
    baseURL = parseURL(result, base);
    if (result == ParseResult::Valid && cache) {
        cache->input = base;
        cache->url = baseURL;
    }
    return result;
}

ExceptionOr<Ref<DOMURL>> DOMURL::create(const String& url, const String& base, BaseURLCache* cache)
{
    URL baseURL;
    if (!base.isNull()) {
        auto result = parseBase(baseURL, base, cache);
        if (result == ParseResult::TooLong) [[unlikely]]
            return Exception { OutOfMemoryError };
        if (result == ParseResult::NotValid) [[unlikely]]
            return Exception { InvalidURLError, url, base };
    }
    return create(url, baseURL, base);
}

DOMURL::~DOMURL() = default;

// A URL that is not valid for one that does not parse, and for one that is too long: URL.canParse() and URL.parse() do
// not throw.
static URL parseInternal(const String& url, const String& base, DOMURL::BaseURLCache* cache)
{
    URL baseURL;
    if (!base.isNull() && parseBase(baseURL, base, cache) != ParseResult::Valid)
        return {};
    ParseResult result;
    URL parsed = parseURL(result, url, baseURL);
    if (result != ParseResult::Valid)
        return {};
    return parsed;
}

RefPtr<DOMURL> DOMURL::parse(const String& url, const String& base, BaseURLCache* cache)
{
    auto completeURL = parseInternal(url, base, cache);
    if (!completeURL.isValid())
        return {};
    return adoptRef(*new DOMURL(WTF::move(completeURL)));
}

bool DOMURL::canParse(const String& url, const String& base, BaseURLCache* cache)
{
    return parseInternal(url, base, cache).isValid();
}

ExceptionOr<void> DOMURL::setHref(const String& url)
{
    ParseResult result;
    URL completeURL = parseURL(result, url);
    if (result == ParseResult::TooLong) [[unlikely]]
        return Exception { OutOfMemoryError };
    if (result == ParseResult::NotValid) [[unlikely]]
        return Exception { InvalidURLError, url };
    m_url = WTF::move(completeURL);
    m_searchParamsDirty = false;
    if (m_searchParams)
        return m_searchParams->updateFromAssociatedURL();
    return {};
}

// A component setter ignores a value that does not give a valid URL, per the URL spec, and throws for a URL that is
// too long. The parse here can be the only one: WTF takes a fragment away without one.
ExceptionOr<void> DOMURL::setFullURL(const URL& fullURL)
{
    ASSERT(!m_searchParamsDirty);
    ParseResult result;
    URL completeURL = parseURL(result, fullURL.string());
    if (result == ParseResult::Valid) [[likely]]
        m_url = WTF::move(completeURL);
    else if (result == ParseResult::TooLong)
        return Exception { OutOfMemoryError };
    return {};
}

ExceptionOr<void> DOMURL::setFullURLWithNewQuery(const URL& fullURL)
{
    ParseResult result;
    URL completeURL = parseURL(result, fullURL.string());
    if (result == ParseResult::TooLong) [[unlikely]]
        return Exception { OutOfMemoryError };
    if (result == ParseResult::NotValid)
        return {};
    if (m_searchParams) {
        // The pairs are decoded first, so a setter that throws changes nothing.
        auto pairs = URLSearchParams::parseURLEncodedForm(completeURL.query());
        if (pairs.hasException())
            return pairs.releaseException();
        m_searchParams->setPairs(pairs.releaseReturnValue());
    }
    m_url = WTF::move(completeURL);
    m_searchParamsDirty = false;
    return {};
}

// The update steps invoked on URLSearchParams::{append,set,delete,sort} set
// m_searchParamsDirty instead of eagerly re-serializing m_url on every call so
// that N appends through url.searchParams stay O(N) instead of O(N^2). The
// readers of the query (href/fullURL) call this first to reconcile.
// Returns false, and changes nothing, if the URL does not fit in a String with the query of the searchParams.
bool DOMURL::flushPendingSearchParamsUpdate() const
{
    ASSERT(m_searchParamsDirty);
    auto* self = const_cast<DOMURL*>(this);
    if (self->m_searchParams) {
        auto serialized = self->m_searchParams->toString();
        if (serialized.hasException()) [[unlikely]]
            return false;
        String query = serialized.releaseReturnValue();
        // The length of what setQuery() parses. The parser escapes no character of the serialized pairs, and adds at most a '/'.
        size_t length = m_url.pathEnd() + (query.isEmpty() ? 0 : 1 + static_cast<size_t>(query.length())) + m_url.fragmentIdentifierWithLeadingNumberSign().length();
        if (Bun::exceedsURLLengthLimit(length)) [[unlikely]]
            return false;
        // False is a URL that does not fit in a String: setQuery() leaves the URL as it was.
        if (!self->m_url.setQuery(query.isEmpty() ? StringView() : StringView(query))) [[unlikely]]
            return false;
        ASSERT(m_url.isValid());
        ASSERT(m_url.string().length() >= length && m_url.string().length() - length <= 1);
    }
    m_searchParamsDirty = false;
    return true;
}

ExceptionOr<URLSearchParams&> DOMURL::searchParams()
{
    if (!m_searchParams) {
        auto searchParams = URLSearchParams::create(m_url.query().isEmpty() ? emptyString() : m_url.queryWithLeadingQuestionMark().toString(), this);
        if (searchParams.hasException())
            return searchParams.releaseException();
        m_searchParams = searchParams.releaseReturnValue();
    }
    return *m_searchParams;
}

} // namespace WebCore
