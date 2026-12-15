/*
 * Copyright (C) 2020-2023 Apple Inc. All rights reserved.
 * Copyright (C) 2026 Igalia S.L.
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

#include "config.h"
#include "IntlCache.h"

#include "IntlDateTimeFormat.h"
#include "IntlObject.h"
#include <atomic>
#include <mutex>
#include <wtf/Language.h>
#include <wtf/TZoneMallocInlines.h>
#include <wtf/Vector.h>

namespace JSC {

WTF_MAKE_TZONE_ALLOCATED_IMPL(IntlCache);

std::atomic<uint64_t> IntlCache::s_languagesEpoch { 1 };

void IntlCache::ensureLanguageChangeObserver()
{
    static std::once_flag onceKey;
    std::call_once(onceKey, [] {
        WTF::addLanguageChangeObserver(&s_languagesEpoch, [](void*) {
            s_languagesEpoch.fetch_add(1, std::memory_order_release);
        });
    });
}

IntlCache::IntlCache()
    : m_lastSeenLanguagesEpoch(s_languagesEpoch.load(std::memory_order_acquire))
{
}

IntlCache::~IntlCache() = default;

UDateTimePatternGenerator* IntlCache::cacheSharedPatternGenerator(const ASCIICString& locale, UErrorCode& status)
{
    auto generator = std::unique_ptr<UDateTimePatternGenerator, ICUDeleter<udatpg_close>>(udatpg_open(locale.data(), &status));
    if (U_FAILURE(status))
        return nullptr;
    m_cachedDateTimePatternGeneratorLocale = locale;
    m_cachedDateTimePatternGenerator = WTF::move(generator);
    return m_cachedDateTimePatternGenerator.get();
}

Vector<char16_t, 32> IntlCache::getBestDateTimePattern(const ASCIICString& locale, std::span<const char16_t> skeleton, UErrorCode& status)
{
    // Always use ICU date format generator, rather than our own pattern list and matcher.
    auto sharedGenerator = getSharedPatternGenerator(locale, status);
    if (U_FAILURE(status))
        return { };
    Vector<char16_t, 32> patternBuffer;
    status = callBufferProducingFunction(udatpg_getBestPatternWithOptions, sharedGenerator, skeleton.data(), skeleton.size(), UDATPG_MATCH_HOUR_FIELD_LENGTH, patternBuffer);
    if (U_FAILURE(status))
        return { };
    return patternBuffer;
}

Vector<char16_t, 32> IntlCache::getFieldDisplayName(const ASCIICString& locale, UDateTimePatternField field, UDateTimePGDisplayWidth width, UErrorCode& status)
{
    auto sharedGenerator = getSharedPatternGenerator(locale, status);
    if (U_FAILURE(status))
        return { };
    Vector<char16_t, 32> buffer;
    status = callBufferProducingFunction(udatpg_getFieldDisplayName, sharedGenerator, field, width, buffer);
    if (U_FAILURE(status))
        return { };
    return buffer;
}

String IntlCache::canonicalizeUnicodeLocaleID(const String& languageTag)
{
    constexpr unsigned maxCachedTagLength = 100;
    constexpr unsigned maxCacheEntries = 64;

    // A language tag is ASCII, so a tag that is not can never canonicalize.
    if (!languageTag.containsOnlyASCII())
        return { };

    if (languageTag.isEmpty() || languageTag.length() > maxCachedTagLength)
        return JSC::canonicalizeUnicodeLocaleID(makeLossyASCIICString(languageTag));

    auto cached = m_cachedCanonicalizedLocaleIDs.find(languageTag);
    if (cached != m_cachedCanonicalizedLocaleIDs.end())
        return cached->value;

    String canonicalized = JSC::canonicalizeUnicodeLocaleID(makeLossyASCIICString(languageTag));
    if (canonicalized.isNull())
        return canonicalized;

    if (m_cachedCanonicalizedLocaleIDs.size() >= maxCacheEntries)
        m_cachedCanonicalizedLocaleIDs.clear();
    m_cachedCanonicalizedLocaleIDs.add(languageTag, canonicalized);
    return canonicalized;
}

void IntlCache::cacheLocaleWithoutOptions(const String& tag, const ASCIICString& localeID, const String& nonUnicodeExtensions)
{
    constexpr unsigned maxCachedTagLength = 100;
    constexpr unsigned maxCacheEntries = 64;

    if (tag.length() > maxCachedTagLength)
        return;
    if (m_cachedLocalesWithoutOptions.size() >= maxCacheEntries)
        m_cachedLocalesWithoutOptions.clear();
    m_cachedLocalesWithoutOptions.add(tag, LocaleWithoutOptions { localeID, nonUnicodeExtensions });
}

} // namespace JSC
