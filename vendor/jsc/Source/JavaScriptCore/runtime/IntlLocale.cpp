/*
 * Copyright (C) 2020 Sony Interactive Entertainment Inc.
 * Copyright (C) 2021-2023 Apple Inc. All rights reserved.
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
#include "IntlLocale.h"

#include "AOTRemovableFeature.h"
#include "IntlCache.h"
#include "IntlDateTimeFormat.h"
#include "IntlObjectInlines.h"
#include "JSCInlines.h"
#include <unicode/ucal.h>
#include <unicode/ucol.h>
#include <unicode/udatpg.h>
#include <unicode/uloc.h>
#include <unicode/unumsys.h>
#include <wtf/unicode/icu/ICUHelpers.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

const ClassInfo IntlLocale::s_info = { "Object"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(IntlLocale) };

NEVER_INLINE void IntlLocale::destroy(JSCell* cell)
{
    JSC_REMOVABLE_DEFINITION(IntlOther, &IntlLocale::destroy);
    static_cast<IntlLocale*>(cell)->IntlLocale::~IntlLocale();
}

namespace IntlLocaleInternal {
static constexpr bool verbose = false;
}

IntlLocale* IntlLocale::create(VM& vm, Structure* structure)
{
    auto* object = new (NotNull, allocateCell<IntlLocale>(vm)) IntlLocale(vm, structure);
    object->finishCreation(vm);
    return object;
}

Structure* IntlLocale::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
}

IntlLocale::IntlLocale(VM& vm, Structure* structure)
    : Base(vm, structure)
{
}

template<typename Visitor>
void IntlLocale::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<IntlLocale>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());

    Base::visitChildren(thisObject, visitor);
}

DEFINE_VISIT_CHILDREN(IntlLocale);

class LocaleIDBuilder final {
public:
    bool initialize(const String&);
    bool canonicalize();
    ASCIICString toCanonical();

    void overrideLanguageScriptRegionVariants(StringView language, StringView script, StringView region, StringView variants = { });
    bool setKeywordValue(ASCIILiteral key, StringView value);

private:
    Vector<char, 32> m_buffer;
};

bool LocaleIDBuilder::initialize(const String& tag)
{
    if (!isStructurallyValidLanguageTag(tag))
        return false;
    ASSERT(tag.containsOnlyASCII());
    m_buffer = localeIDBufferForLanguageTagWithNullTerminator(makeLossyASCIICString(tag));
    return m_buffer.size();
}

ASCIICString LocaleIDBuilder::toCanonical()
{
    ASSERT(m_buffer.size());

    auto buffer = canonicalizeLocaleIDWithoutNullTerminator(m_buffer.span().data());
    if (!buffer)
        return { };

    return ASCIICString { canonicalizeUnicodeExtensionsAfterICULocaleCanonicalization(WTF::move(buffer.value())).span() };
}

bool LocaleIDBuilder::canonicalize()
{
    ASSERT(m_buffer.size());

    auto buffer = canonicalizeLocaleIDWithoutNullTerminator(m_buffer.span().data());
    if (!buffer)
        return false;

    auto canonicalized = canonicalizeUnicodeExtensionsAfterICULocaleCanonicalization(WTF::move(buffer.value()));
    canonicalized.append('\0');
    m_buffer = WTF::move(canonicalized);
    return true;
}

// Because ICU's C API doesn't have set[Language|Script|Region|Variants] functions...
void LocaleIDBuilder::overrideLanguageScriptRegionVariants(StringView language, StringView script, StringView region, StringView variants)
{
    unsigned length = strlen(m_buffer.span().data());

    StringView localeIDView { m_buffer.span().first(length) };

    auto endOfLanguageScriptRegionVariant = localeIDView.find(ULOC_KEYWORD_SEPARATOR);
    if (endOfLanguageScriptRegionVariant == notFound)
        endOfLanguageScriptRegionVariant = length;

    Vector<StringView> subtags;
    for (auto subtag : localeIDView.left(endOfLanguageScriptRegionVariant).splitAllowingEmptyEntries('_'))
        subtags.append(subtag);

    if (!language.isNull())
        subtags[0] = language;

    bool hasScript = subtags.size() > 1 && subtags[1].length() == 4;
    if (!script.isNull()) {
        if (hasScript)
            subtags[1] = script;
        else {
            subtags.insert(1, script);
            hasScript = true;
        }
    }

    if (!region.isNull()) {
        size_t index = hasScript ? 2 : 1;
        bool hasRegion = subtags.size() > index && subtags[index].length() < 4;
        if (hasRegion)
            subtags[index] = region;
        else
            subtags.insert(index, region);
    }

    if (!variants.isNull()) {
        while (subtags.size() > 1) {
            auto& lastSubtag = subtags.last();
            bool isVariant = (lastSubtag.length() >= 5 && lastSubtag.length() <= 8) || (lastSubtag.length() == 4 && isASCIIDigit(lastSubtag[0]));
            if (!isVariant)
                break;
            subtags.removeLast();
        }
        if (!variants.isEmpty()) {
            for (auto variant : variants.split('-'))
                subtags.append(variant);
        }
    }

    Vector<char, 32> buffer;
    bool hasAppended = false;
    for (auto subtag : subtags) {
        if (hasAppended)
            buffer.append('_');
        else
            hasAppended = true;

        ASSERT(subtag.containsOnlyASCII());
        if (subtag.is8Bit())
            buffer.append(subtag.span8());
        else
            buffer.append(subtag.span16());
    }

    if (endOfLanguageScriptRegionVariant != length) {
        auto rest = localeIDView.right(length - endOfLanguageScriptRegionVariant);

        ASSERT(rest.containsOnlyASCII());
        if (rest.is8Bit())
            buffer.append(rest.span8());
        else
            buffer.append(rest.span16());
    }

    buffer.append('\0');
    m_buffer.swap(buffer);
}

bool LocaleIDBuilder::setKeywordValue(ASCIILiteral key, StringView value)
{
    ASSERT(m_buffer.size());

    ASSERT(value.containsOnlyASCII());
    Vector<char, 32> rawValue(value.length() + 1);
    value.getCharacters(byteCast<Latin1Character>(rawValue.mutableSpan()));
    rawValue[value.length()] = '\0';

    UErrorCode status = U_ZERO_ERROR;
    auto length = uloc_setKeywordValue(key.characters(), rawValue.span().data(), m_buffer.mutableSpan().data(), m_buffer.size(), &status);
    // uloc_setKeywordValue does not set U_STRING_NOT_TERMINATED_WARNING.
    if (needsToGrowToProduceBuffer(status)) {
        m_buffer.grow(length + 1);
        status = U_ZERO_ERROR;
        uloc_setKeywordValue(key.characters(), rawValue.span().data(), m_buffer.mutableSpan().data(), length + 1, &status);
    }
    return U_SUCCESS(status);
}

String IntlLocale::keywordValue(ASCIILiteral key, bool isBoolean) const
{
    UErrorCode status = U_ZERO_ERROR;
    Vector<char, 32> buffer(32);
    auto bufferLength = uloc_getKeywordValue(m_localeID.data(), key.characters(), buffer.mutableSpan().data(), buffer.size(), &status);
    if (needsToGrowToProduceCString(status)) {
        buffer.grow(bufferLength + 1);
        status = U_ZERO_ERROR;
        uloc_getKeywordValue(m_localeID.data(), key.characters(), buffer.mutableSpan().data(), buffer.size(), &status);
    }
    ASSERT(U_SUCCESS(status));
    if (isBoolean)
        return String::fromLatin1(buffer.span().data());
    const char* value = uloc_toUnicodeLocaleType(key.characters(), buffer.span().data());
    if (!value)
        return nullString();
    auto result = String::fromLatin1(value);
    if (result == "true"_s)
        return emptyString();
    return result;
}

// Build an ICU locale ID from the given source, keeping only multi-character
// keywords (Unicode/Transform extensions). Single-character keywords (from
// non-Unicode BCP 47 extensions like -a- or -x-) are stripped because
// uloc_toLanguageTag cannot handle them on some ICU versions.
static Vector<char, 64> buildLocaleIDWithUnicodeKeywords(const char* localeID)
{
    UErrorCode status = U_ZERO_ERROR;
    Vector<char, 32> baseName(32);
    auto baseLen = uloc_getBaseName(localeID, baseName.mutableSpan().data(), baseName.size(), &status);
    if (needsToGrowToProduceCString(status)) {
        baseName.grow(baseLen + 1);
        status = U_ZERO_ERROR;
        uloc_getBaseName(localeID, baseName.mutableSpan().data(), baseName.size(), &status);
    }
    ASSERT(U_SUCCESS(status));

    Vector<char, 64> result;
    result.append(baseName.span().first(baseLen));
    result.append('\0');
    result.grow(std::max<size_t>(result.size(), 64));

    status = U_ZERO_ERROR;
    auto keywords = std::unique_ptr<UEnumeration, ICUDeleter<uenum_close>>(uloc_openKeywords(localeID, &status));
    if (U_SUCCESS(status) && keywords) {
        int32_t keyLen;
        while (const char* key = uenum_next(keywords.get(), &keyLen, &status)) {
            if (U_FAILURE(status))
                break;
            // Skip single-character keywords (non-Unicode BCP 47 extensions).
            if (keyLen <= 1)
                continue;

            UErrorCode valStatus = U_ZERO_ERROR;
            Vector<char, 32> value(32);
            auto valLen = uloc_getKeywordValue(localeID, key, value.mutableSpan().data(), value.size(), &valStatus);
            if (needsToGrowToProduceCString(valStatus)) {
                value.grow(valLen + 1);
                valStatus = U_ZERO_ERROR;
                uloc_getKeywordValue(localeID, key, value.mutableSpan().data(), value.size(), &valStatus);
            }
            if (U_FAILURE(valStatus))
                continue;

            UErrorCode setStatus = U_ZERO_ERROR;
            auto newLen = uloc_setKeywordValue(key, value.span().data(), result.mutableSpan().data(), result.size(), &setStatus);
            if (needsToGrowToProduceBuffer(setStatus)) {
                result.grow(newLen + 1);
                setStatus = U_ZERO_ERROR;
                uloc_setKeywordValue(key, value.span().data(), result.mutableSpan().data(), result.size(), &setStatus);
            }
        }
    }
    return result;
}

// https://tc39.es/ecma402/#sec-Intl.Locale
void IntlLocale::initializeLocale(JSGlobalObject* globalObject, JSValue tagValue, JSValue optionsValue)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    String tag = tagValue.inherits<IntlLocale>() ? uncheckedDowncast<IntlLocale>(tagValue)->toString() : tagValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, void());
    scope.release();
    initializeLocale(globalObject, tag, optionsValue);
}

// https://tc39.es/proposal-intl-locale-info/#sec-weekday-to-string
static StringView weekdayToString(StringView fw)
{
    if (fw == "0"_s)
        return "sun"_s;
    if (fw == "1"_s)
        return "mon"_s;
    if (fw == "2"_s)
        return "tue"_s;
    if (fw == "3"_s)
        return "wed"_s;
    if (fw == "4"_s)
        return "thu"_s;
    if (fw == "5"_s)
        return "fri"_s;
    if (fw == "6"_s)
        return "sat"_s;
    if (fw == "7"_s)
        return "sun"_s;
    return fw;
}

// https://tc39.es/ecma402/#sec-Intl.Locale
void IntlLocale::initializeLocale(JSGlobalObject* globalObject, const String& tag, JSValue optionsValue)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    bool hasNoOptions = optionsValue.isUndefined();
    if (hasNoOptions) {
        if (auto* cached = vm.intlCache().findCachedLocaleWithoutOptions(tag)) {
            m_localeID = cached->localeID;
            m_nonUnicodeExtensions = cached->nonUnicodeExtensions;
            return;
        }
    }

    JSObject* options = intlCoerceOptionsToObject(globalObject, optionsValue);
    RETURN_IF_EXCEPTION(scope, void());

    LocaleIDBuilder localeID;
    if (!localeID.initialize(tag)) {
        throwRangeError(globalObject, scope, "invalid language tag"_s);
        return;
    }

    // Store non-Unicode BCP 47 extensions (like -a- and -x-) for fallback when
    // ICU's uloc_toLanguageTag fails on non-Unicode keywords. Unicode (-u-) and
    // Transform (-t-) extensions are handled as ICU keywords and don't need this.
    m_nonUnicodeExtensions = extractNonUnicodeBCP47Extensions(tag);

    String language = intlStringOption(globalObject, options, vm.propertyNames->language, { }, { }, { });
    RETURN_IF_EXCEPTION(scope, void());
    if (!language.isNull() && !isUnicodeLanguageSubtag(language)) {
        throwRangeError(globalObject, scope, "language is not a well-formed language value"_s);
        return;
    }

    String script = intlStringOption(globalObject, options, vm.propertyNames->script, { }, { }, { });
    RETURN_IF_EXCEPTION(scope, void());
    if (!script.isNull() && !isUnicodeScriptSubtag(script)) {
        throwRangeError(globalObject, scope, "script is not a well-formed script value"_s);
        return;
    }

    String region = intlStringOption(globalObject, options, vm.propertyNames->region, { }, { }, { });
    RETURN_IF_EXCEPTION(scope, void());
    if (!region.isNull() && !isUnicodeRegionSubtag(region)) {
        throwRangeError(globalObject, scope, "region is not a well-formed region value"_s);
        return;
    }

    String variants = intlStringOption(globalObject, options, vm.propertyNames->variants, { }, { }, { });
    RETURN_IF_EXCEPTION(scope, void());
    if (!variants.isNull()) {
        constexpr auto variantsErrorMessage = "variants is not a well-formed variants value"_s;
        if (variants.isEmpty() || variants.startsWith('-') || variants.endsWith('-') || variants.contains("--")) [[unlikely]] {
            throwRangeError(globalObject, scope, variantsErrorMessage);
            return;
        }
        auto variantList = variants.split('-');
        if (variantList.size() == 1) {
            if (!isUnicodeVariantSubtag(variantList[0])) [[unlikely]] {
                throwRangeError(globalObject, scope, variantsErrorMessage);
                return;
            }
        } else {
            HashSet<String> seenVariants;
            for (auto variant : variantList) {
                if (!isUnicodeVariantSubtag(variant)) [[unlikely]] {
                    throwRangeError(globalObject, scope, variantsErrorMessage);
                    return;
                }
                String lowerVariant = variant.convertToASCIILowercase();
                if (seenVariants.contains(lowerVariant)) [[unlikely]] {
                    throwRangeError(globalObject, scope, variantsErrorMessage);
                    return;
                }
                seenVariants.add(lowerVariant);
            }
        }
    }

    if (!language.isNull() || !script.isNull() || !region.isNull() || !variants.isNull()) {
        if (!localeID.canonicalize()) {
            throwTypeError(globalObject, scope, "failed to initialize Locale"_s);
            return;
        }
        localeID.overrideLanguageScriptRegionVariants(language, script, region, variants);
    }

    String calendar = intlStringOption(globalObject, options, vm.propertyNames->calendar, { }, { }, { });
    RETURN_IF_EXCEPTION(scope, void());
    if (!calendar.isNull()) {
        if (!isUnicodeLocaleIdentifierType(calendar) || !localeID.setKeywordValue("calendar"_s, calendar)) {
            throwRangeError(globalObject, scope, "calendar is not a well-formed calendar value"_s);
            return;
        }
    }

    String collation = intlStringOption(globalObject, options, vm.propertyNames->collation, { }, { }, { });
    RETURN_IF_EXCEPTION(scope, void());
    if (!collation.isNull()) {
        if (!isUnicodeLocaleIdentifierType(collation) || !localeID.setKeywordValue("collation"_s, collation)) {
            throwRangeError(globalObject, scope, "collation is not a well-formed collation value"_s);
            return;
        }
    }

    String firstDayOfWeek = intlStringOption(globalObject, options, vm.propertyNames->firstDayOfWeek, { }, { }, { });
    RETURN_IF_EXCEPTION(scope, void());
    if (!firstDayOfWeek.isNull()) {
        auto fw = weekdayToString(firstDayOfWeek);
        if (!isUnicodeLocaleIdentifierType(fw) || !localeID.setKeywordValue("fw"_s, fw)) {
            throwRangeError(globalObject, scope, "firstDayOfWeek is not a well-formed firstDayOfWeek value"_s);
            return;
        }
    }

    String hourCycle = intlStringOption(globalObject, options, vm.propertyNames->hourCycle, { "h11"_s, "h12"_s, "h23"_s, "h24"_s }, "hourCycle must be \"h11\", \"h12\", \"h23\", or \"h24\""_s, { });
    RETURN_IF_EXCEPTION(scope, void());
    if (!hourCycle.isNull()) {
        bool success = localeID.setKeywordValue("hours"_s, hourCycle);
        ASSERT_UNUSED(success, success);
    }

    String caseFirst = intlStringOption(globalObject, options, vm.propertyNames->caseFirst, { "upper"_s, "lower"_s, "false"_s }, "caseFirst must be either \"upper\", \"lower\", or \"false\""_s, { });
    RETURN_IF_EXCEPTION(scope, void());
    if (!caseFirst.isNull()) {
        bool success = localeID.setKeywordValue("colcasefirst"_s, caseFirst);
        ASSERT_UNUSED(success, success);
    }

    TriState numeric = intlBooleanOption(globalObject, options, vm.propertyNames->numeric);
    RETURN_IF_EXCEPTION(scope, void());
    if (numeric != TriState::Indeterminate) {
        bool success = localeID.setKeywordValue("colnumeric"_s, numeric == TriState::True ? "yes"_s : "no"_s);
        ASSERT_UNUSED(success, success);
    }

    String numberingSystem = intlStringOption(globalObject, options, vm.propertyNames->numberingSystem, { }, { }, { });
    RETURN_IF_EXCEPTION(scope, void());
    if (!numberingSystem.isNull()) {
        if (!isUnicodeLocaleIdentifierType(numberingSystem) || !localeID.setKeywordValue("numbers"_s, numberingSystem)) {
            throwRangeError(globalObject, scope, "numberingSystem is not a well-formed numbering system value"_s);
            return;
        }
    }

    m_localeID = localeID.toCanonical();
    if (m_localeID.isNull()) {
        throwTypeError(globalObject, scope, "failed to initialize Locale"_s);
        return;
    }

    if (hasNoOptions)
        vm.intlCache().cacheLocaleWithoutOptions(tag, m_localeID, m_nonUnicodeExtensions);
}

// https://tc39.es/ecma402/#sec-Intl.Locale.prototype.maximize
const String& IntlLocale::maximal()
{
    if (m_maximal.isNull()) {
        // Always maximize only the base name (without keywords/extensions), then
        // merge extensions back. This avoids ICU issues with long locale IDs
        // (ULOC_FULLNAME_CAPACITY limitation) and also works around uloc_toLanguageTag
        // failures with non-Unicode keywords on some ICU versions.
        // FIXME: ICU tracking bug https://unicode-org.atlassian.net/browse/ICU-21639.

        // Extract base name (no keywords).
        UErrorCode status = U_ZERO_ERROR;
        Vector<char, 32> baseNameID(32);
        auto baseLen = uloc_getBaseName(m_localeID.data(), baseNameID.mutableSpan().data(), baseNameID.size(), &status);
        if (needsToGrowToProduceCString(status)) {
            baseNameID.grow(baseLen + 1);
            status = U_ZERO_ERROR;
            uloc_getBaseName(m_localeID.data(), baseNameID.mutableSpan().data(), baseNameID.size(), &status);
        }
        ASSERT(U_SUCCESS(status));

        // Maximize base name.
        status = U_ZERO_ERROR;
        Vector<char, 32> maxBase(32);
        auto maxLen = uloc_addLikelySubtags(baseNameID.span().data(), maxBase.mutableSpan().data(), maxBase.size(), &status);
        if (needsToGrowToProduceCString(status)) {
            maxBase.grow(maxLen + 1);
            status = U_ZERO_ERROR;
            uloc_addLikelySubtags(baseNameID.span().data(), maxBase.mutableSpan().data(), maxBase.size(), &status);
        }
        if (U_FAILURE(status)) {
            m_maximal = toString();
            return m_maximal;
        }

        // If base name didn't change, return original unchanged.
        if (equalSpans(baseNameID.span().first(baseLen), maxBase.span().first(maxLen))) {
            m_maximal = toString();
            return m_maximal;
        }

        // If no keywords, just convert maximized base to BCP 47.
        auto keywordSepPos = WTF::find(m_localeID.span(), ULOC_KEYWORD_SEPARATOR);
        if (keywordSepPos == notFound) {
            m_maximal = languageTagForLocaleID(maxBase.span().data());
            if (m_maximal.isNull())
                m_maximal = toString();
            return m_maximal;
        }

        // Has keywords — merge maximized base with original keywords.
        auto keywords = m_localeID.span().subspan(keywordSepPos);
        Vector<char, 64> merged;
        merged.append(maxBase.span().first(maxLen));
        merged.append(keywords);
        merged.append('\0');

        m_maximal = languageTagForLocaleID(merged.span().data());
        if (m_maximal.isNull()) {
            // uloc_toLanguageTag failed — non-Unicode keywords caused the failure.
            // Strip non-Unicode (single-char) keywords, convert to BCP 47 (preserving
            // Unicode extensions like -u-), then append stored non-Unicode extensions.
            auto cleanID = buildLocaleIDWithUnicodeKeywords(merged.span().data());
            m_maximal = languageTagForLocaleID(cleanID.span().data());
            if (m_maximal.isNull())
                m_maximal = languageTagForLocaleID(maxBase.span().data());
            if (m_maximal.isNull())
                m_maximal = baseName();
            if (!m_nonUnicodeExtensions.isNull())
                m_maximal = makeString(m_maximal, m_nonUnicodeExtensions);
        }
    }
    return m_maximal;
}

// https://tc39.es/ecma402/#sec-Intl.Locale.prototype.minimize
const String& IntlLocale::minimal()
{
    if (m_minimal.isNull()) {
        // Same approach as maximal(): minimize only the base name, then merge extensions.
        // FIXME: ICU tracking bug https://unicode-org.atlassian.net/browse/ICU-21639.

        UErrorCode status = U_ZERO_ERROR;
        Vector<char, 32> baseNameID(32);
        auto baseLen = uloc_getBaseName(m_localeID.data(), baseNameID.mutableSpan().data(), baseNameID.size(), &status);
        if (needsToGrowToProduceCString(status)) {
            baseNameID.grow(baseLen + 1);
            status = U_ZERO_ERROR;
            uloc_getBaseName(m_localeID.data(), baseNameID.mutableSpan().data(), baseNameID.size(), &status);
        }
        ASSERT(U_SUCCESS(status));

        status = U_ZERO_ERROR;
        Vector<char, 32> minBase(32);
        auto minLen = uloc_minimizeSubtags(baseNameID.span().data(), minBase.mutableSpan().data(), minBase.size(), &status);
        if (needsToGrowToProduceCString(status)) {
            minBase.grow(minLen + 1);
            status = U_ZERO_ERROR;
            uloc_minimizeSubtags(baseNameID.span().data(), minBase.mutableSpan().data(), minBase.size(), &status);
        }
        if (U_FAILURE(status)) {
            m_minimal = toString();
            return m_minimal;
        }

        if (equalSpans(baseNameID.span().first(baseLen), minBase.span().first(minLen))) {
            m_minimal = toString();
            return m_minimal;
        }

        auto keywordSepPos = WTF::find(m_localeID.span(), ULOC_KEYWORD_SEPARATOR);
        if (keywordSepPos == notFound) {
            m_minimal = languageTagForLocaleID(minBase.span().data());
            if (m_minimal.isNull())
                m_minimal = toString();
            return m_minimal;
        }

        auto keywords = m_localeID.span().subspan(keywordSepPos);
        Vector<char, 64> merged;
        merged.append(minBase.span().first(minLen));
        merged.append(keywords);
        merged.append('\0');

        m_minimal = languageTagForLocaleID(merged.span().data());
        if (m_minimal.isNull()) {
            auto cleanID = buildLocaleIDWithUnicodeKeywords(merged.span().data());
            m_minimal = languageTagForLocaleID(cleanID.span().data());
            if (m_minimal.isNull())
                m_minimal = languageTagForLocaleID(minBase.span().data());
            if (m_minimal.isNull())
                m_minimal = baseName();
            if (!m_nonUnicodeExtensions.isNull())
                m_minimal = makeString(m_minimal, m_nonUnicodeExtensions);
        }
    }
    return m_minimal;
}

// https://tc39.es/ecma402/#sec-Intl.Locale.prototype.toString
const String& IntlLocale::toString()
{
    if (m_fullString.isNull()) {
        m_fullString = languageTagForLocaleID(m_localeID.data());
        if (m_fullString.isNull()) {
            // uloc_toLanguageTag failed — strip non-Unicode keywords and retry,
            // then append stored non-Unicode BCP 47 extensions.
            auto cleanID = buildLocaleIDWithUnicodeKeywords(m_localeID.data());
            m_fullString = languageTagForLocaleID(cleanID.span().data());
            if (m_fullString.isNull())
                m_fullString = baseName();
            if (!m_nonUnicodeExtensions.isNull())
                m_fullString = makeString(m_fullString, m_nonUnicodeExtensions);
        }
    }
    return m_fullString;
}

// https://tc39.es/ecma402/#sec-Intl.Locale.prototype.baseName
const String& IntlLocale::baseName()
{
    if (m_baseName.isNull()) {
        UErrorCode status = U_ZERO_ERROR;
        Vector<char, 32> buffer(32);
        auto bufferLength = uloc_getBaseName(m_localeID.data(), buffer.mutableSpan().data(), buffer.size(), &status);
        if (needsToGrowToProduceCString(status)) {
            buffer.grow(bufferLength + 1);
            status = U_ZERO_ERROR;
            uloc_getBaseName(m_localeID.data(), buffer.mutableSpan().data(), buffer.size(), &status);
        }
        ASSERT(U_SUCCESS(status));

        m_baseName = languageTagForLocaleID(buffer.span().data());
    }
    return m_baseName;
}

// https://tc39.es/ecma402/#sec-Intl.Locale.prototype.language
const String& IntlLocale::language()
{
    if (m_language.isNull()) {
        Vector<char, 8> buffer;
        auto status = callBufferProducingFunction(uloc_getLanguage, m_localeID.data(), buffer);
        ASSERT_UNUSED(status, U_SUCCESS(status));
        if (!buffer.size())
            m_language = "und"_s;
        else
            m_language = String::fromLatin1(buffer.span());
    }
    return m_language;
}

// https://tc39.es/ecma402/#sec-Intl.Locale.prototype.script
const String& IntlLocale::script()
{
    if (m_script.isNull()) {
        Vector<char, 4> buffer;
        auto status = callBufferProducingFunction(uloc_getScript, m_localeID.data(), buffer);
        ASSERT_UNUSED(status, U_SUCCESS(status));
        m_script = String::fromLatin1(buffer.span());
    }
    return m_script;
}

// https://tc39.es/ecma402/#sec-Intl.Locale.prototype.region
const String& IntlLocale::region()
{
    if (m_region.isNull()) {
        Vector<char, 3> buffer;
        auto status = callBufferProducingFunction(uloc_getCountry, m_localeID.data(), buffer);
        ASSERT_UNUSED(status, U_SUCCESS(status));
        m_region = String::fromLatin1(buffer.span());
    }
    return m_region;
}

// https://tc39.es/ecma402/#sec-Intl.Locale.prototype.variants
const String& IntlLocale::variants()
{
    if (m_variants.isNull()) {
        const String& baseNameValue = baseName();
        Vector<String> variantParts;
        if (!baseNameValue.isEmpty()) {
            auto parts = baseNameValue.split('-');
            for (size_t i = 1; i < parts.size(); i++) {
                const String& part = parts[i];
                if (isUnicodeVariantSubtag(part))
                    variantParts.append(part.convertToASCIILowercase());
            }
        }
        if (variantParts.size() > 0) {
            StringBuilder builder;
            bool first = true;
            for (const auto& variant : variantParts) {
                if (!first)
                    builder.append('-');
                builder.append(variant);
                first = false;
            }
            m_variants = builder.toString();
        } else
            m_variants = emptyString();
    }
    return m_variants;
}

// https://tc39.es/ecma402/#sec-Intl.Locale.prototype.calendar
const String& IntlLocale::calendar()
{
    if (!m_calendar)
        m_calendar = keywordValue("calendar"_s);
    return m_calendar.value();
}

// https://tc39.es/ecma402/#sec-Intl.Locale.prototype.caseFirst
const String& IntlLocale::caseFirst()
{
    if (!m_caseFirst)
        m_caseFirst = keywordValue("colcasefirst"_s);
    return m_caseFirst.value();
}

// https://tc39.es/ecma402/#sec-Intl.Locale.prototype.collation
const String& IntlLocale::collation()
{
    if (!m_collation)
        m_collation = keywordValue("collation"_s);
    return m_collation.value();
}

// https://tc39.es/proposal-intl-locale-info/#sec-Intl.Locale.prototype.firstDayOfWeek
const String& IntlLocale::firstDayOfWeek()
{
    if (!m_firstDayOfWeek)
        m_firstDayOfWeek = keywordValue("fw"_s);
    return m_firstDayOfWeek.value();
}

// https://tc39.es/ecma402/#sec-Intl.Locale.prototype.hourCycle
const String& IntlLocale::hourCycle()
{
    if (!m_hourCycle)
        m_hourCycle = keywordValue("hours"_s);
    return m_hourCycle.value();
}

// https://tc39.es/ecma402/#sec-Intl.Locale.prototype.numberingSystem
const String& IntlLocale::numberingSystem()
{
    if (!m_numberingSystem)
        m_numberingSystem = keywordValue("numbers"_s);
    return m_numberingSystem.value();
}

// https://tc39.es/ecma402/#sec-Intl.Locale.prototype.numeric
TriState IntlLocale::numeric()
{
    constexpr bool isBoolean = true;
    if (m_numeric == TriState::Indeterminate)
        m_numeric = triState(keywordValue("colnumeric"_s, isBoolean) == "yes"_s);
    return m_numeric;
}

JSArray* IntlLocale::calendars(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    Vector<String, 1> elements;

    String preferred = calendar();
    if (!preferred.isEmpty()) {
        elements.append(WTF::move(preferred));
        RELEASE_AND_RETURN(scope, createArrayFromStringVector(globalObject, WTF::move(elements)));
    }

    UErrorCode status = U_ZERO_ERROR;
    constexpr bool commonlyUsed = true;
    auto calendars = std::unique_ptr<UEnumeration, ICUDeleter<uenum_close>>(ucal_getKeywordValuesForLocale("calendar", m_localeID.data(), commonlyUsed, &status));
    if (!U_SUCCESS(status)) {
        throwTypeError(globalObject, scope, "invalid locale"_s);
        return nullptr;
    }

    const char* pointer;
    int32_t length = 0;
    while ((pointer = uenum_next(calendars.get(), &length, &status)) && U_SUCCESS(status)) {
        String calendar = String::fromLatin1(unsafeMakeSpan(pointer, static_cast<size_t>(length)));
        if (auto mapped = mapICUCalendarKeywordToBCP47(calendar))
            calendar = WTF::move(mapped.value());

        // Skip if the obtained calendar code is not meeting Unicode Locale Identifier's `type` definition
        // as whole ECMAScript's i18n is relying on Unicode Local Identifiers.
        if (!isUnicodeLocaleIdentifierType(calendar))
            continue;
        elements.append(WTF::move(calendar));
    }
    if (!U_SUCCESS(status)) {
        throwTypeError(globalObject, scope, "invalid locale"_s);
        return nullptr;
    }

    RELEASE_AND_RETURN(scope, createArrayFromStringVector(globalObject, WTF::move(elements)));
}

JSArray* IntlLocale::collations(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    Vector<String, 1> elements;

    String preferred = collation();
    if (!preferred.isEmpty()) {
        elements.append(WTF::move(preferred));
        RELEASE_AND_RETURN(scope, createArrayFromStringVector(globalObject, WTF::move(elements)));
    }

    UErrorCode status = U_ZERO_ERROR;
    constexpr bool commonlyUsed = true;
    auto enumeration = std::unique_ptr<UEnumeration, ICUDeleter<uenum_close>>(ucol_getKeywordValuesForLocale("collation", m_localeID.data(), commonlyUsed, &status));
    if (!U_SUCCESS(status)) {
        throwTypeError(globalObject, scope, "invalid locale"_s);
        return nullptr;
    }

    const char* pointer;
    int32_t length = 0;
    while ((pointer = uenum_next(enumeration.get(), &length, &status)) && U_SUCCESS(status)) {
        String collation = String::fromLatin1(unsafeMakeSpan(pointer, static_cast<size_t>(length)));
        // 1.1.3 step 4, The values "standard" and "search" must be excluded from list.
        if (collation == "standard"_s || collation == "search"_s)
            continue;
        if (auto mapped = mapICUCollationKeywordToBCP47(collation))
            elements.append(WTF::move(mapped.value()));
        else
            elements.append(WTF::move(collation));
    }
    if (!U_SUCCESS(status)) {
        throwTypeError(globalObject, scope, "invalid locale"_s);
        return nullptr;
    }

    std::ranges::sort(elements.mutableSpan(),
        [](const String& a, const String& b) {
            return WTF::codePointCompare(a, b) < 0;
        });

    RELEASE_AND_RETURN(scope, createArrayFromStringVector(globalObject, WTF::move(elements)));
}

JSArray* IntlLocale::hourCycles(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    Vector<String, 1> elements;

    String preferred = hourCycle();
    if (!preferred.isEmpty()) {
        elements.append(WTF::move(preferred));
        RELEASE_AND_RETURN(scope, createArrayFromStringVector(globalObject, WTF::move(elements)));
    }

    UErrorCode status = U_ZERO_ERROR;
    auto generator = std::unique_ptr<UDateTimePatternGenerator, ICUDeleter<udatpg_close>>(udatpg_open(m_localeID.data(), &status));
    if (U_FAILURE(status)) {
        throwTypeError(globalObject, scope, "invalid locale"_s);
        return nullptr;
    }

    // Use "j" skeleton and parse pattern to retrieve the configured hour-cycle information.
    constexpr const char16_t skeleton[] = { 'j', 0 };
    Vector<char16_t, 32> pattern;
    status = callBufferProducingFunction(udatpg_getBestPatternWithOptions, generator.get(), skeleton, 1, UDATPG_MATCH_HOUR_FIELD_LENGTH, pattern);
    if (!U_SUCCESS(status)) {
        throwTypeError(globalObject, scope, "invalid locale"_s);
        return nullptr;
    }

    dataLogLnIf(IntlLocaleInternal::verbose, "pattern:(", StringView { pattern.span() }, ")");

    switch (IntlDateTimeFormat::hourCycleFromPattern(pattern)) {
    case IntlDateTimeFormat::HourCycle::None:
        break;
    case IntlDateTimeFormat::HourCycle::H11: {
        elements.append("h11"_s);
        RELEASE_AND_RETURN(scope, createArrayFromStringVector(globalObject, WTF::move(elements)));
    }
    case IntlDateTimeFormat::HourCycle::H12: {
        elements.append("h12"_s);
        RELEASE_AND_RETURN(scope, createArrayFromStringVector(globalObject, WTF::move(elements)));
    }
    case IntlDateTimeFormat::HourCycle::H23: {
        elements.append("h23"_s);
        RELEASE_AND_RETURN(scope, createArrayFromStringVector(globalObject, WTF::move(elements)));
    }
    case IntlDateTimeFormat::HourCycle::H24: {
        elements.append("h24"_s);
        RELEASE_AND_RETURN(scope, createArrayFromStringVector(globalObject, WTF::move(elements)));
    }
    }

    RELEASE_AND_RETURN(scope, createArrayFromStringVector(globalObject, WTF::move(elements)));
}

JSArray* IntlLocale::numberingSystems(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    Vector<String, 1> elements;
    String preferred = numberingSystem();
    if (!preferred.isEmpty()) {
        elements.append(WTF::move(preferred));
        RELEASE_AND_RETURN(scope, createArrayFromStringVector(globalObject, WTF::move(elements)));
    }

    UErrorCode status = U_ZERO_ERROR;
    auto numberingSystem = std::unique_ptr<UNumberingSystem, ICUDeleter<unumsys_close>>(unumsys_open(m_localeID.data(), &status));
    if (!U_SUCCESS(status)) {
        throwTypeError(globalObject, scope, "invalid locale"_s);
        return nullptr;
    }
    elements.append(String::fromLatin1(unumsys_getName(numberingSystem.get())));

    RELEASE_AND_RETURN(scope, createArrayFromStringVector(globalObject, WTF::move(elements)));
}

JSValue IntlLocale::timeZones(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    Vector<String, 1> elements;

    // 11.6-3 Let region be the substring of locale corresponding to the unicode_region_subtag production of the unicode_language_id.
    String region = this->region();
    if (region.isEmpty())
        return jsUndefined();

    UErrorCode status = U_ZERO_ERROR;
    auto enumeration = std::unique_ptr<UEnumeration, ICUDeleter<uenum_close>>(ucal_openTimeZoneIDEnumeration(UCAL_ZONE_TYPE_CANONICAL, makeLossyASCIICString(region).data(), nullptr, &status));
    if (!U_SUCCESS(status)) {
        throwTypeError(globalObject, scope, "invalid locale"_s);
        return { };
    }

    int32_t length;
    const char* collation;
    while ((collation = uenum_next(enumeration.get(), &length, &status)) && U_SUCCESS(status))
        elements.append(String::fromLatin1(unsafeMakeSpan(collation, static_cast<size_t>(length))));
    if (!U_SUCCESS(status)) {
        throwTypeError(globalObject, scope, "invalid locale"_s);
        return { };
    }

    std::ranges::sort(elements.mutableSpan(),
        [](const String& a, const String& b) {
            return WTF::codePointCompare(a, b) < 0;
        });

    RELEASE_AND_RETURN(scope, createArrayFromStringVector(globalObject, WTF::move(elements)));
}

JSObject* IntlLocale::textInfo(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    UErrorCode status = U_ZERO_ERROR;
    ULayoutType layout = uloc_getCharacterOrientation(m_localeID.data(), &status);
    if (!U_SUCCESS(status)) {
        throwTypeError(globalObject, scope, "invalid locale"_s);
        return nullptr;
    }

    JSString* layoutString = nullptr;
    switch (layout) {
    default:
    case ULOC_LAYOUT_LTR:
        layoutString = jsNontrivialString(vm, "ltr"_s);
        break;
    case ULOC_LAYOUT_RTL:
        layoutString = jsNontrivialString(vm, "rtl"_s);
        break;
    case ULOC_LAYOUT_TTB:
        layoutString = jsNontrivialString(vm, "ttb"_s);
        break;
    case ULOC_LAYOUT_BTT:
        layoutString = jsNontrivialString(vm, "btt"_s);
        break;
    }

    JSObject* result = constructEmptyObject(globalObject);
    result->putDirect(vm, Identifier::fromString(vm, "direction"_s), layoutString);
    return result;
}

JSObject* IntlLocale::weekInfo(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    UErrorCode status = U_ZERO_ERROR;
    auto calendar = std::unique_ptr<UCalendar, ICUDeleter<ucal_close>>(ucal_open(nullptr, 0, m_localeID.data(), UCAL_DEFAULT, &status));
    if (!U_SUCCESS(status)) {
        throwTypeError(globalObject, scope, "invalid locale"_s);
        return nullptr;
    }

    int32_t firstDayOfWeek = ucal_getAttribute(calendar.get(), UCAL_FIRST_DAY_OF_WEEK);

    auto canonicalizeDayOfWeekType = [](UCalendarWeekdayType type) {
        switch (type) {
        // UCAL_WEEKEND_ONSET is a day that starts as a weekday and transitions to the weekend. It means this is WeekDay.
        case UCAL_WEEKEND_ONSET:
        case UCAL_WEEKDAY:
            return UCAL_WEEKDAY;
        // UCAL_WEEKEND_CEASE is a day that starts as the weekend and transitions to a weekday. It means this is WeekEnd.
        case UCAL_WEEKEND_CEASE:
        case UCAL_WEEKEND:
            return UCAL_WEEKEND;
        default:
            return UCAL_WEEKEND;
        }
    };

    auto convertMondayBasedDayToUCalendarDaysOfWeek = [](int32_t day) -> UCalendarDaysOfWeek {
        // Convert from
        //     Monday => 1
        //     Sunday => 7
        // to
        //     Sunday => 1
        //     Saturday => 7
        static_assert(UCAL_SUNDAY == 1);
        static_assert(UCAL_SATURDAY == 7);
        if (day == 7)
            return UCAL_SUNDAY;
        return static_cast<UCalendarDaysOfWeek>(day + 1);
    };

    auto convertUCalendarDaysOfWeekToMondayBasedDay = [](int32_t day) -> int32_t {
        // Convert from
        //     Sunday => 1
        //     Saturday => 7
        // to
        //     Monday => 1
        //     Sunday => 7
        if (day == UCAL_SUNDAY)
            return 7;
        return day - 1;
    };

    Vector<int32_t, 7> weekend;
    for (int32_t day = 1; day <= 7; ++day) {
        UCalendarWeekdayType type = canonicalizeDayOfWeekType(ucal_getDayOfWeekType(calendar.get(), convertMondayBasedDayToUCalendarDaysOfWeek(day), &status));
        if (!U_SUCCESS(status)) {
            throwTypeError(globalObject, scope, "invalid locale"_s);
            return nullptr;
        }
        switch (type) {
        case UCAL_WEEKDAY:
            break;
        case UCAL_WEEKEND:
            weekend.append(day);
            break;
        default:
            ASSERT_NOT_REACHED();
            break;
        }
    }

    auto* weekendArray = createArrayFromIntVector(globalObject, WTF::move(weekend));
    RETURN_IF_EXCEPTION(scope, { });

    JSObject* result = constructEmptyObject(globalObject);
    result->putDirect(vm, Identifier::fromString(vm, "firstDay"_s), jsNumber(convertUCalendarDaysOfWeekToMondayBasedDay(firstDayOfWeek)));
    result->putDirect(vm, Identifier::fromString(vm, "weekend"_s), weekendArray);
    return result;
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
