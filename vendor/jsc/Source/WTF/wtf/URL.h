/*
 * Copyright (C) 2003-2021 Apple Inc. All rights reserved.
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

#include <wtf/text/WTFString.h>

#if USE(GLIB)
#include <wtf/glib/GRefPtr.h>
#endif

#if USE(CF)
typedef const struct __CFURL* CFURLRef;
#endif

#if USE(FOUNDATION)
OBJC_CLASS NSURL;
#endif

namespace WTF {

class PrintStream;
class TextStream;

class URLTextEncoding {
public:
    virtual Vector<uint8_t> encodeForURLParsing(StringView) const = 0;
protected:
    virtual ~URLTextEncoding() = default;
};

class URL {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(URL);
public:
    // Generates a URL which contains a null string.
    URL() { invalidate(); }

    explicit URL(HashTableDeletedValueType);
    bool isHashTableDeletedValue() const { return m_string.isHashTableDeletedValue(); }

    // Resolves the relative URL with the given base URL. If provided, the
    // URLTextEncoding is used to encode non-ASCII characters. The base URL can be
    // null or empty, in which case the relative URL will be interpreted as absolute.
    WTF_EXPORT_PRIVATE URL(const URL& base, StringImpl* relative, const URLTextEncoding* = nullptr);
    URL(const URL& base, ASCIILiteral relative, const URLTextEncoding* encoding = nullptr)
        : URL(base, StringImpl::create(relative).ptr(), encoding)
    {
    }

    // Parses the input string as an absolute URL. If you need to parse a relative URL, call the constructor above
    // taking a base URL and a relative URL string.
    WTF_EXPORT_PRIVATE explicit URL(RefPtr<StringImpl>&& absoluteURL, const URLTextEncoding* = nullptr);
    explicit URL(StringImpl* absoluteURL, const URLTextEncoding* encoding = nullptr)
        : URL(RefPtr<StringImpl> { absoluteURL }, encoding)
    {
    }

    URL(const URL&) = default;
    URL& operator=(const URL&) = default;

    URL(URL&& other)
        : m_string(WTF::move(other.m_string))
        , m_isValid(other.m_isValid)
        , m_protocolIsInHTTPFamily(other.m_protocolIsInHTTPFamily)
        , m_hasOpaquePath(other.m_hasOpaquePath)
        , m_portLength(other.m_portLength)
        , m_schemeEnd(other.m_schemeEnd)
        , m_userStart(other.m_userStart)
        , m_userEnd(other.m_userEnd)
        , m_passwordEnd(other.m_passwordEnd)
        , m_hostEnd(other.m_hostEnd)
        , m_pathAfterLastSlash(other.m_pathAfterLastSlash)
        , m_pathEnd(other.m_pathEnd)
        , m_queryEnd(other.m_queryEnd)
    {
        other.m_isValid = false;
    }

    URL& operator=(URL&& other)
    {
        m_string = WTF::move(other.m_string);
        m_isValid = other.m_isValid;
        other.m_isValid = false;
        m_protocolIsInHTTPFamily = other.m_protocolIsInHTTPFamily;
        m_hasOpaquePath = other.m_hasOpaquePath;
        m_portLength = other.m_portLength;
        m_schemeEnd = other.m_schemeEnd;
        m_userStart = other.m_userStart;
        m_userEnd = other.m_userEnd;
        m_passwordEnd = other.m_passwordEnd;
        m_hostEnd = other.m_hostEnd;
        m_pathAfterLastSlash = other.m_pathAfterLastSlash;
        m_pathEnd = other.m_pathEnd;
        m_queryEnd = other.m_queryEnd;

        return *this;
    }

    WTF_EXPORT_PRIVATE static URL fakeURLWithRelativePart(StringView);
    WTF_EXPORT_PRIVATE static URL fileURLWithFileSystemPath(StringView);

    struct StripResult {
        RefPtr<StringImpl> string;
        bool stripped { false };
    };
    WTF_EXPORT_PRIVATE StripResult strippedForUseAsReferrer() const;
    WTF_EXPORT_PRIVATE StripResult strippedForUseAsReferrerWithExplicitPort() const;

    // Similar to strippedForUseAsReferrer except we also remove the query component.
    WTF_EXPORT_PRIVATE RefPtr<StringImpl> strippedForUseAsReport() const;

    bool isNull() const;
    bool isEmpty() const;
    bool isValid() const;

    // Since we overload operator NSURL * we have this to prevent accidentally using that operator
    // when placing a URL in an if statement.
    operator bool() const = delete;

    StringImpl* string() const & LIFETIME_BOUND { return m_string.get(); }
    RefPtr<StringImpl> string() && { m_isValid = false; return WTF::move(m_string); }
    // FIXME: (rdar://193738426) Remove once Swift can call string(), which returns a reference, without unsafe.
    RefPtr<StringImpl> stringCopy() const { return m_string; }
    WTF_EXPORT_PRIVATE RefPtr<StringImpl> stringCenterEllipsizedToLength(unsigned length = 1024) const;

    NODELETE WTF_EXPORT_PRIVATE StringView protocol() const LIFETIME_BOUND;
    NODELETE WTF_EXPORT_PRIVATE StringView username() const LIFETIME_BOUND;
    NODELETE WTF_EXPORT_PRIVATE StringView password() const LIFETIME_BOUND;
    NODELETE WTF_EXPORT_PRIVATE StringView host() const LIFETIME_BOUND;
    WTF_EXPORT_PRIVATE std::optional<uint16_t> port() const;
    NODELETE WTF_EXPORT_PRIVATE StringView path() const LIFETIME_BOUND;
    NODELETE WTF_EXPORT_PRIVATE StringView lastPathComponent() const LIFETIME_BOUND;
    NODELETE WTF_EXPORT_PRIVATE StringView query() const LIFETIME_BOUND;
    NODELETE WTF_EXPORT_PRIVATE StringView fragmentIdentifier() const LIFETIME_BOUND;

    NODELETE WTF_EXPORT_PRIVATE StringView queryWithLeadingQuestionMark() const LIFETIME_BOUND;
    NODELETE WTF_EXPORT_PRIVATE StringView fragmentIdentifierWithLeadingNumberSign() const LIFETIME_BOUND;
    NODELETE WTF_EXPORT_PRIVATE StringView viewWithoutQueryOrFragmentIdentifier() const LIFETIME_BOUND;
    NODELETE WTF_EXPORT_PRIVATE StringView viewWithoutFragmentIdentifier() const LIFETIME_BOUND;
    WTF_EXPORT_PRIVATE RefPtr<StringImpl> stringWithoutFragmentIdentifier() const;

    WTF_EXPORT_PRIVATE RefPtr<StringImpl> protocolHostAndPort() const;
    WTF_EXPORT_PRIVATE RefPtr<StringImpl> hostAndPort() const;
    WTF_EXPORT_PRIVATE RefPtr<StringImpl> decodedUsername() const;
    WTF_EXPORT_PRIVATE RefPtr<StringImpl> decodedPassword() const;
    WTF_EXPORT_PRIVATE RefPtr<StringImpl> fileSystemPath() const;

    WTF_EXPORT_PRIVATE URL truncatedForUseAsBase() const;

    bool hasQuery() const;
    bool hasFragmentIdentifier() const;
    bool hasPath() const;

    bool hasCredentials() const;

    // Returns true if the current URL's protocol is the same as the null-
    // terminated ASCII argument. The argument must be lower-case.
    NODELETE WTF_EXPORT_PRIVATE bool protocolIs(StringView) const;
    bool protocolIsAbout() const { return protocolIs("about"_s); }
    bool protocolIsBlob() const { return protocolIs("blob"_s); }
    bool protocolIsData() const { return protocolIs("data"_s); }
    bool protocolIsFile() const { return protocolIs("file"_s); }
    WTF_EXPORT_PRIVATE bool protocolIsJavaScript() const;
    bool protocolIsInFTPFamily() const { return protocolIs("ftp"_s) || protocolIs("ftps"_s); }
    bool protocolIsInHTTPFamily() const { return m_protocolIsInHTTPFamily; }
    bool protocolIsInHTTPFamilyOrBlob() const { return protocolIsInHTTPFamily() || protocolIsBlob(); }
    WTF_EXPORT_PRIVATE bool protocolIsSecure() const;
    bool hasOpaquePath() const { return m_hasOpaquePath; }

    WTF_EXPORT_PRIVATE bool isAboutBlank() const;
    WTF_EXPORT_PRIVATE bool isAboutSrcDoc() const;

    NODELETE WTF_EXPORT_PRIVATE bool isMatchingDomain(StringView) const;

    WTF_EXPORT_PRIVATE bool setProtocol(StringView);
    WTF_EXPORT_PRIVATE bool setHost(StringView);

    WTF_EXPORT_PRIVATE void setPort(std::optional<uint16_t>);

    // Input is like "foo.com" or "foo.com:8000".
    WTF_EXPORT_PRIVATE void setHostAndPort(StringView);
    WTF_EXPORT_PRIVATE void removeHostAndPort();

    WTF_EXPORT_PRIVATE void setUser(StringView);
    WTF_EXPORT_PRIVATE void setPassword(StringView);
    WTF_EXPORT_PRIVATE void removeCredentials();

    // If you pass an empty path for HTTP or HTTPS URLs, the resulting path will be "/".
    WTF_EXPORT_PRIVATE void setPath(StringView);

    // The query may begin with a question mark, or, if not, one will be added
    // for you. Setting the query to the empty string will leave a "?" in the
    // URL (with nothing after it). To clear the query, pass a null string.
    WTF_EXPORT_PRIVATE void setQuery(StringView);

    WTF_EXPORT_PRIVATE void setFragmentIdentifier(StringView);
    WTF_EXPORT_PRIVATE void removeFragmentIdentifier();
    WTF_EXPORT_PRIVATE RefPtr<StringImpl> consumeFragmentDirective();
    WTF_EXPORT_PRIVATE void removeQueryAndFragmentIdentifier();

    WTF_EXPORT_PRIVATE static bool hostIsIPAddress(StringView);
    NODELETE WTF_EXPORT_PRIVATE static bool isIPv6Address(StringView);

    NODELETE WTF_EXPORT_PRIVATE unsigned pathStart() const;
    unsigned pathEnd() const;
    unsigned pathAfterLastSlash() const;

#if USE(CF)
    WTF_EXPORT_PRIVATE URL(CFURLRef);
    WTF_EXPORT_PRIVATE RetainPtr<CFURLRef> createCFURL() const;
    WTF_EXPORT_PRIVATE static RetainPtr<CFURLRef> createCFURL(StringImpl*);
#endif

#if USE(FOUNDATION)
    WTF_EXPORT_PRIVATE URL(NSURL *);
    WTF_EXPORT_PRIVATE RetainPtr<NSURL> createNSURL() const;
    WTF_EXPORT_PRIVATE static NSURL *emptyNSURL();
#endif

#if USE(GLIB)
    WTF_EXPORT_PRIVATE URL(GUri*);
    WTF_EXPORT_PRIVATE GRefPtr<GUri> createGUri() const;
#endif

    WTF_EXPORT_PRIVATE void dump(PrintStream&) const;

    WTF_EXPORT_PRIVATE bool hasSpecialScheme() const;
    WTF_EXPORT_PRIVATE bool hasLocalScheme() const;
    WTF_EXPORT_PRIVATE bool hasFetchScheme() const;

private:
    friend class URLParser;

    void invalidate();
    NODELETE unsigned hostStart() const;
    NODELETE unsigned credentialsEnd() const;
    void remove(unsigned start, unsigned length);
    void parse(String&&);
    void parseAllowingC0AtEnd(String&&);

    friend WTF_EXPORT_PRIVATE bool protocolHostAndPortAreEqual(const URL&, const URL&);

#if USE(CF)
    static CFURLRef emptyCFURL();
#endif

    RefPtr<StringImpl> m_string;

    unsigned m_isValid : 1;
    unsigned m_protocolIsInHTTPFamily : 1;
    unsigned m_hasOpaquePath : 1;

    // This is out of order to align the bits better. The port is after the host.
    unsigned m_portLength : 3;
    static constexpr unsigned maxPortLength = (1 << 3) - 1;

    static constexpr unsigned maxSchemeLength = (1 << 26) - 1;
    unsigned m_schemeEnd : 26;
    unsigned m_userStart;
    unsigned m_userEnd;
    unsigned m_passwordEnd;
    unsigned m_hostEnd;
    unsigned m_pathAfterLastSlash;
    unsigned m_pathEnd;
    unsigned m_queryEnd;
};

static_assert(sizeof(URL) == sizeof(RefPtr<StringImpl>) + 8 * sizeof(unsigned), "URL should stay small");

bool operator==(const URL&, const URL&);
bool operator==(const URL&, StringImpl*);

NODELETE WTF_EXPORT_PRIVATE bool equalIgnoringFragmentIdentifier(const URL&, const URL&);
WTF_EXPORT_PRIVATE bool protocolHostAndPortAreEqual(const URL&, const URL&);
WTF_EXPORT_PRIVATE Vector<KeyValuePair<RefPtr<StringImpl>, RefPtr<StringImpl>>> differingQueryParameters(const URL&, const URL&);
WTF_EXPORT_PRIVATE Vector<KeyValuePair<RefPtr<StringImpl>, RefPtr<StringImpl>>> queryParameters(const URL&);
NODELETE WTF_EXPORT_PRIVATE bool isEqualIgnoringQueryAndFragments(const URL&, const URL&);

// Returns the parameters that were removed (including duplicates), in the order that they appear in the URL.
WTF_EXPORT_PRIVATE Vector<RefPtr<StringImpl>> removeQueryParameters(URL&, const HashSet<RefPtr<StringImpl>>&);
WTF_EXPORT_PRIVATE Vector<RefPtr<StringImpl>> removeQueryParameters(URL&, NOESCAPE const Function<bool(StringImpl* key, StringImpl* value, StringView rawParameter)>&);

NODELETE WTF_EXPORT_PRIVATE const URL& aboutBlankURL();
NODELETE WTF_EXPORT_PRIVATE const URL& aboutSrcDocURL();

WTF_EXPORT_PRIVATE bool isValidJavaScriptURL(StringView url);

// Functions to do URL operations on strings.
// These are operations that aren't faster on a parsed URL.
// These are also different from the WTF::URL functions in that they don't require the string to be a valid and parsable URL.

NODELETE WTF_EXPORT_PRIVATE bool protocolIs(StringView url, ASCIILiteral protocol);
NODELETE WTF_EXPORT_PRIVATE bool protocolIsInHTTPFamily(StringView url);

WTF_EXPORT_PRIVATE std::optional<uint16_t> defaultPortForProtocol(StringView protocol);
WTF_EXPORT_PRIVATE bool isDefaultPortForProtocol(uint16_t port, StringView protocol);
WTF_EXPORT_PRIVATE bool portAllowed(const URL&); // Disallow ports that should never be used for Web resources.

WTF_EXPORT_PRIVATE void registerDefaultPortForProtocolForTesting(uint16_t port, StringImpl* protocol);
WTF_EXPORT_PRIVATE void clearDefaultPortForProtocolMapForTesting();

WTF_EXPORT_PRIVATE RefPtr<StringImpl> mimeTypeFromDataURL(StringView dataURL);

// FIXME: This needs a new, more specific name. The general thing named here can't be implemented correctly, since different parts of a URL need different escaping.
WTF_EXPORT_PRIVATE RefPtr<StringImpl> encodeWithURLEscapeSequences(StringImpl*);
WTF_EXPORT_PRIVATE RefPtr<StringImpl> percentEncodeFragmentDirectiveSpecialCharacters(StringImpl*);

#ifdef __OBJC__

WTF_EXPORT_PRIVATE RetainPtr<id> makeNSArrayElement(const URL&);
WTF_EXPORT_PRIVATE std::optional<URL> makeVectorElement(const URL*, id);

#endif

template<> struct DefaultHash<URL>;
template<> struct HashTraits<URL>;

// Function template and inline function definitions.

inline bool operator==(const URL& a, const URL& b)
{
    return equal(a.string(), b.string());
}

inline bool operator==(const URL& a, StringImpl* b)
{
    return equal(a.string(), b);
}

// The conversion that printf-style logging and formatting macros apply to a URL. See wtf/Assertions.h.
inline UTF8CString printfStorage(const URL& url)
{
    return makeUTF8CString(url.string());
}

inline URL::URL(HashTableDeletedValueType)
    : m_string(HashTableDeletedValue)
{
}

inline void URL::invalidate()
{
    m_isValid = false;
    m_protocolIsInHTTPFamily = false;
    m_hasOpaquePath = false;
    m_portLength = 0;
    m_schemeEnd = 0;
    m_userStart = 0;
    m_userEnd = 0;
    m_passwordEnd = 0;
    m_hostEnd = 0;
    m_pathAfterLastSlash = 0;
    m_pathEnd = 0;
    m_queryEnd = 0;
}

inline bool URL::isNull() const
{
    return !m_string;
}

inline bool URL::isEmpty() const
{
    return WTF::isEmpty(m_string);
}

inline bool URL::isValid() const
{
    return m_isValid;
}

inline bool URL::hasPath() const
{
    return m_pathEnd > pathStart();
}

inline bool URL::hasCredentials() const
{
    return m_passwordEnd > m_userStart;
}

inline bool URL::hasQuery() const
{
    return m_queryEnd > m_pathEnd;
}

inline bool URL::hasFragmentIdentifier() const
{
    return m_isValid && length(m_string) > m_queryEnd;
}

inline unsigned URL::pathEnd() const
{
    return m_pathEnd;
}

inline unsigned URL::pathAfterLastSlash() const
{
    return m_pathAfterLastSlash;
}

} // namespace WTF

using WTF::aboutBlankURL;
using WTF::aboutSrcDocURL;
