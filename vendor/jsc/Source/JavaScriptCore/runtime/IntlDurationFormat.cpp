/*
 * Copyright (C) 2020-2024 Apple Inc. All rights reserved.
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
#include "IntlDurationFormat.h"

#include "AOTRemovableFeature.h"
#include "IntlNumberFormatInlines.h"
#include "IntlObjectInlines.h"
#include "IntlPartObject.h"
#include "IteratorOperations.h"
#include "JSCInlines.h"
#include "ObjectConstructor.h"
#include <wtf/TZoneMallocInlines.h>
#include <wtf/text/MakeString.h>

#ifdef U_HIDE_DRAFT_API
#undef U_HIDE_DRAFT_API
#endif
#include <unicode/unumberformatter.h>
#include <unicode/ures.h>
#define U_HIDE_DRAFT_API 1

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {
namespace IntlDurationFormatInternal {
static constexpr bool verbose = false;
}

static constexpr unsigned fractionalDigitsUndefinedValue = std::numeric_limits<unsigned>::max();

WTF_MAKE_TZONE_ALLOCATED_IMPL(IntlDurationFormat::FormatterCache);

const ClassInfo IntlDurationFormat::s_info = { "Object"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(IntlDurationFormat) };

NEVER_INLINE void IntlDurationFormat::destroy(JSCell* cell)
{
    JSC_REMOVABLE_DEFINITION(IntlNumberFormat, &IntlDurationFormat::destroy);
    static_cast<IntlDurationFormat*>(cell)->IntlDurationFormat::~IntlDurationFormat();
}

IntlDurationFormat* IntlDurationFormat::create(VM& vm, Structure* structure)
{
    auto* object = new (NotNull, allocateCell<IntlDurationFormat>(vm)) IntlDurationFormat(vm, structure);
    object->finishCreation(vm);
    return object;
}

Structure* IntlDurationFormat::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
}

IntlDurationFormat::IntlDurationFormat(VM& vm, Structure* structure)
    : Base(vm, structure)
{
}

template<typename Visitor>
void IntlDurationFormat::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<IntlDurationFormat>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());

    Base::visitChildren(thisObject, visitor);

    if (auto* cache = thisObject->m_formatterCache.get()) {
        for (auto& formatter : cache->m_formatters) {
            if (formatter)
                visitor.reportExtraMemoryVisited(estimatedUNumberFormatterSize);
        }
    }
}

DEFINE_VISIT_CHILDREN(IntlDurationFormat);

enum class StyleListKind : uint8_t { LongShortNarrow, LongShortNarrowNumeric, LongShortNarrowNumericTwoDigit  };
static IntlDurationFormat::UnitData intlDurationUnitOptions(JSGlobalObject* globalObject, JSObject* options, TemporalUnit unit, PropertyName propertyName, PropertyName displayName, IntlDurationFormat::Style baseStyle, StyleListKind styleList, IntlDurationFormat::UnitStyle digitalBase, std::optional<IntlDurationFormat::UnitStyle> prevStyle)
{
    // https://tc39.es/proposal-intl-duration-format/#sec-getdurationunitoptions

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    std::optional<IntlDurationFormat::UnitStyle> styleValue;
    switch (styleList) {
    case StyleListKind::LongShortNarrow: {
        styleValue = intlOption<std::optional<IntlDurationFormat::UnitStyle>>(globalObject, options, propertyName, { { "long"_s, IntlDurationFormat::UnitStyle::Long }, { "short"_s, IntlDurationFormat::UnitStyle::Short }, { "narrow"_s, IntlDurationFormat::UnitStyle::Narrow } }, "style must be either \"long\", \"short\", or \"narrow\""_s, std::nullopt);
        RETURN_IF_EXCEPTION(scope, { });
        break;
    }
    case StyleListKind::LongShortNarrowNumeric: {
        styleValue = intlOption<std::optional<IntlDurationFormat::UnitStyle>>(globalObject, options, propertyName, { { "long"_s, IntlDurationFormat::UnitStyle::Long }, { "short"_s, IntlDurationFormat::UnitStyle::Short }, { "narrow"_s, IntlDurationFormat::UnitStyle::Narrow }, { "numeric"_s, IntlDurationFormat::UnitStyle::Numeric } }, "style must be either \"long\", \"short\", \"narrow\", or \"numeric\""_s, std::nullopt);
        RETURN_IF_EXCEPTION(scope, { });
        break;
    }
    case StyleListKind::LongShortNarrowNumericTwoDigit: {
        styleValue = intlOption<std::optional<IntlDurationFormat::UnitStyle>>(globalObject, options, propertyName, { { "long"_s, IntlDurationFormat::UnitStyle::Long }, { "short"_s, IntlDurationFormat::UnitStyle::Short }, { "narrow"_s, IntlDurationFormat::UnitStyle::Narrow }, { "numeric"_s, IntlDurationFormat::UnitStyle::Numeric }, { "2-digit"_s, IntlDurationFormat::UnitStyle::TwoDigit } }, "style must be either \"long\", \"short\", \"narrow\" or \"numeric\", or \"2-digit\""_s, std::nullopt);
        RETURN_IF_EXCEPTION(scope, { });
        break;
    }
    }

    bool prevStyleIsNumeric = prevStyle && (prevStyle.value() == IntlDurationFormat::UnitStyle::Numeric || prevStyle.value() == IntlDurationFormat::UnitStyle::TwoDigit);

    IntlDurationFormat::Display displayDefault = IntlDurationFormat::Display::Always;
    IntlDurationFormat::UnitStyle style = IntlDurationFormat::UnitStyle::Short;
    if (styleValue)
        style = styleValue.value();
    else {
        if (baseStyle == IntlDurationFormat::Style::Digital) {
            if (unit != TemporalUnit::Hour && unit != TemporalUnit::Minute && unit != TemporalUnit::Second)
                displayDefault = IntlDurationFormat::Display::Auto;
            style = digitalBase;
        } else if (prevStyleIsNumeric) {
            if (unit != TemporalUnit::Minute && unit != TemporalUnit::Second)
                displayDefault = IntlDurationFormat::Display::Auto;
            style = IntlDurationFormat::UnitStyle::Numeric;
        } else {
            displayDefault = IntlDurationFormat::Display::Auto;
            style = static_cast<IntlDurationFormat::UnitStyle>(baseStyle);
        }
    }

    IntlDurationFormat::Display display = intlOption<IntlDurationFormat::Display>(globalObject, options, displayName, { { "auto"_s, IntlDurationFormat::Display::Auto }, { "always"_s, IntlDurationFormat::Display::Always } }, "display name must be either \"auto\" or \"always\""_s, displayDefault);
    RETURN_IF_EXCEPTION(scope, { });

    if (prevStyleIsNumeric) {
        if (style != IntlDurationFormat::UnitStyle::Numeric && style != IntlDurationFormat::UnitStyle::TwoDigit) {
            throwRangeError(globalObject, scope, "style option is inconsistent"_s);
            return { };
        }

        if (unit == TemporalUnit::Minute || unit == TemporalUnit::Second)
            style = IntlDurationFormat::UnitStyle::TwoDigit;
    }

    return { style, display };
}

static constexpr IntlDurationFormat::UnitStyle digitalDefaults[numberOfTemporalUnits] = {
    IntlDurationFormat::UnitStyle::Short,
    IntlDurationFormat::UnitStyle::Short,
    IntlDurationFormat::UnitStyle::Short,
    IntlDurationFormat::UnitStyle::Short,
    IntlDurationFormat::UnitStyle::Numeric,
    IntlDurationFormat::UnitStyle::Numeric,
    IntlDurationFormat::UnitStyle::Numeric,
    IntlDurationFormat::UnitStyle::Numeric,
    IntlDurationFormat::UnitStyle::Numeric,
    IntlDurationFormat::UnitStyle::Numeric,
};

static constexpr StyleListKind styleLists[numberOfTemporalUnits] = {
    StyleListKind::LongShortNarrow,
    StyleListKind::LongShortNarrow,
    StyleListKind::LongShortNarrow,
    StyleListKind::LongShortNarrow,
    StyleListKind::LongShortNarrowNumericTwoDigit,
    StyleListKind::LongShortNarrowNumericTwoDigit,
    StyleListKind::LongShortNarrowNumericTwoDigit,
    StyleListKind::LongShortNarrowNumeric,
    StyleListKind::LongShortNarrowNumeric,
    StyleListKind::LongShortNarrowNumeric,
};

NODELETE static PropertyName displayName(TemporalUnit unit)
{
    switch (unit) {
#define JSC_TEMPORAL_UNIT_PLURAL_PROPERTY_NAME(name, capitalizedName) case TemporalUnit::capitalizedName: return Identifiers::name##sDisplayAtom();
        JSC_TEMPORAL_UNITS(JSC_TEMPORAL_UNIT_PLURAL_PROPERTY_NAME)
#undef JSC_TEMPORAL_UNIT_PLURAL_PROPERTY_NAME
    }

    RELEASE_ASSERT_NOT_REACHED();
}

// https://tc39.es/proposal-intl-duration-format/#sec-Intl.DurationFormat
void IntlDurationFormat::initializeDurationFormat(JSGlobalObject* globalObject, JSValue locales, JSValue optionsValue)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto requestedLocales = canonicalizeLocaleList(globalObject, locales);
    RETURN_IF_EXCEPTION(scope, void());

    JSObject* options = intlGetOptionsObject(globalObject, optionsValue);
    RETURN_IF_EXCEPTION(scope, void());

    ResolveLocaleOptions localeOptions;

    LocaleMatcher localeMatcher = intlOption<LocaleMatcher>(globalObject, options, Identifiers::localeMatcherAtom(), { { "lookup"_s, LocaleMatcher::Lookup }, { "best fit"_s, LocaleMatcher::BestFit } }, "localeMatcher must be either \"lookup\" or \"best fit\""_s, LocaleMatcher::BestFit);
    RETURN_IF_EXCEPTION(scope, void());

    String numberingSystem = intlStringOption(globalObject, options, Identifiers::numberingSystemAtom(), { }, { }, { });
    RETURN_IF_EXCEPTION(scope, void());
    if (!numberingSystem.isNull()) {
        if (!isUnicodeLocaleIdentifierType(numberingSystem)) {
            throwRangeError(globalObject, scope, "numberingSystem is not a well-formed numbering system value"_s);
            return;
        }
        localeOptions[static_cast<unsigned>(RelevantExtensionKey::Nu)] = numberingSystem;
    }

    auto localeData = [](const String& locale, RelevantExtensionKey key) -> Vector<String> {
        ASSERT_UNUSED(key, key == RelevantExtensionKey::Nu);
        return numberingSystemsForLocale(locale);
    };

    const auto& availableLocales = intlDurationFormatAvailableLocales();
    auto resolved = resolveLocale(globalObject, availableLocales, requestedLocales, localeMatcher, localeOptions, { RelevantExtensionKey::Nu }, localeData);

    m_locale = resolved.locale;
    if (m_locale.isEmpty()) {
        throwTypeError(globalObject, scope, "failed to initialize DurationFormat due to invalid locale"_s);
        return;
    }

    m_numberingSystem = resolved.extensions[static_cast<unsigned>(RelevantExtensionKey::Nu)];
    m_dataLocale = resolved.dataLocale;
    m_dataLocaleWithExtensions = m_numberingSystem.isNull() ? makeASCIICString(m_dataLocale) : makeASCIICString(makeString(m_dataLocale, "-u-nu-"_s, m_numberingSystem));

    m_style = intlOption<Style>(globalObject, options, Identifiers::styleAtom(), { { "long"_s, Style::Long }, { "short"_s, Style::Short }, { "narrow"_s, Style::Narrow }, { "digital"_s, Style::Digital } }, "style must be either \"long\", \"short\", \"narrow\", or \"digital\""_s, Style::Short);
    RETURN_IF_EXCEPTION(scope, void());

    std::optional<UnitStyle> prevStyle;
    for (unsigned index = 0; index < numberOfTemporalUnits; ++index) {
        TemporalUnit unit = static_cast<TemporalUnit>(index);
        auto unitData = intlDurationUnitOptions(globalObject, options, unit, temporalUnitPluralPropertyName(unit), displayName(unit), m_style, styleLists[index], digitalDefaults[index], prevStyle);
        RETURN_IF_EXCEPTION(scope, void());
        m_units[index] = unitData;
        switch (unit) {
        case TemporalUnit::Hour:
        case TemporalUnit::Minute:
        case TemporalUnit::Second:
        case TemporalUnit::Millisecond:
        case TemporalUnit::Microsecond:
            prevStyle = unitData.style();
            break;
        default:
            break;
        }
    }

    m_fractionalDigits = intlNumberOption(globalObject, options, Identifiers::fractionalDigitsAtom(), 0, 9, fractionalDigitsUndefinedValue);
    RETURN_IF_EXCEPTION(scope, void());

    {
        auto toListStyle = [](Style style) {
            // 6. Let listStyle be durationFormat.[[Style]].
            // 7. If listStyle is "digital", then
            //     a. Set listStyle to "short".
            // 8. Perform ! CreateDataPropertyOrThrow(lfOpts, "style", listStyle).
            switch (style) {
            case Style::Long:
                return ListFormatter::Style::Long;
            case Style::Short:
            case Style::Digital:
                return ListFormatter::Style::Short;
            case Style::Narrow:
                return ListFormatter::Style::Narrow;
            }
            return ListFormatter::Style::Long;
        };

        // 5. Perform ! CreateDataPropertyOrThrow(lfOpts, "type", "unit").
        m_listFormat = ListFormatter { makeASCIICString(m_locale), ListFormatter::Type::Unit, toListStyle(m_style) };
        if (!m_listFormat) {
            throwTypeError(globalObject, scope, "failed to initialize DurationFormat"_s);
            return;
        }
    }
}

const String& IntlDurationFormat::numberingSystem() const
{
    if (m_numberingSystem.isNull())
        m_numberingSystem = defaultNumberingSystemForLocale(m_dataLocale);
    return m_numberingSystem;
}

static String retrieveSeparator(const ASCIICString& locale, const String& numberingSystem)
{
    ASCIILiteral fallbackTimeSeparator = ":"_s;
    UErrorCode status = U_ZERO_ERROR;

    auto bundle = std::unique_ptr<UResourceBundle, ICUDeleter<ures_close>>(ures_open(nullptr, locale.data(), &status));
    if (U_FAILURE(status))
        return fallbackTimeSeparator;

    auto numberElementsBundle = std::unique_ptr<UResourceBundle, ICUDeleter<ures_close>>(ures_getByKey(bundle.get(), "NumberElements", nullptr, &status));
    if (U_FAILURE(status))
        return fallbackTimeSeparator;

    auto numberingSystemBundle = std::unique_ptr<UResourceBundle, ICUDeleter<ures_close>>(ures_getByKey(numberElementsBundle.get(), makeASCIICString(numberingSystem).data(), nullptr, &status));
    if (U_FAILURE(status))
        return fallbackTimeSeparator;

    auto symbolsBundle = std::unique_ptr<UResourceBundle, ICUDeleter<ures_close>>(ures_getByKey(numberingSystemBundle.get(), "symbols", nullptr, &status));
    if (U_FAILURE(status))
        return fallbackTimeSeparator;

    int32_t length = 0;
    const char16_t* data = ures_getStringByKey(symbolsBundle.get(), "timeSeparator", &length, &status);
    if (U_FAILURE(status))
        return fallbackTimeSeparator;

    return String({ data, static_cast<size_t>(length) });
}

const String& IntlDurationFormat::timeSeparator() const
{
    if (m_timeSeparator.isNull())
        m_timeSeparator = retrieveSeparator(m_dataLocaleWithExtensions, numberingSystem());
    return m_timeSeparator;
}

enum class ElementType : uint8_t {
    Literal,
    Element,
};

struct Element {
    ElementType m_type;
    bool m_valueSignBit;
    TemporalUnit m_unit;
    String m_string;
    std::unique_ptr<UFieldPositionIterator, UFieldPositionIteratorDeleter> m_fieldIterator;
};

enum class DurationSignType : uint8_t {
    Negative,
    Positive,
    Zero,
};

// https://tc39.es/proposal-intl-duration-format/#sec-durationsign
NODELETE static DurationSignType getDurationSign(ISO8601::Duration duration)
{
    for (size_t i = 0; i < numberOfTemporalUnits; ++i) {
        auto value = duration[i];
        if (value < 0)
            return DurationSignType::Negative;
        if (value > 0)
            return DurationSignType::Positive;
    }
    return DurationSignType::Zero;
}

static String int128ToString(Int128 value)
{
    Vector<Latin1Character> resultString;
    bool isNegative = value < 0;
    if (isNegative)
        value = -value;

    do {
        Int128 digit = value % 10;
        resultString.append(static_cast<char>('0' + digit));
        value /= 10;
    } while (value);

    if (isNegative)
        resultString.append('-');

    std::ranges::reverse(resultString);

    return StringImpl::adopt(WTF::move(resultString));
}

static String buildDecimalFormat(TemporalUnit unit, Int128 ns)
{
    ASSERT(unit == TemporalUnit::Second || unit == TemporalUnit::Millisecond || unit == TemporalUnit::Microsecond);

    ASCIILiteral exponent = "E-3"_s;
    if (unit == TemporalUnit::Second)
        exponent = "E-9"_s;
    else if (unit == TemporalUnit::Millisecond)
        exponent = "E-6"_s;

    return makeString(int128ToString(ns), exponent);
}

static void partitionDurationFormatPattern(JSGlobalObject* globalObject, const IntlDurationFormat* durationFormat, ISO8601::Duration duration, NOESCAPE const Invocable<void(bool, TemporalUnit, StringView, UFormattedNumber*)> auto& elementFunctor, NOESCAPE const Invocable<void(bool, TemporalUnit, const String&)> auto& literalFunctor)
{
    // https://tc39.es/proposal-intl-duration-format/#sec-partitiondurationformatpattern

    ASSERT(isValidDuration(duration));

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    UErrorCode status = U_ZERO_ERROR;
    auto formattedNumber = std::unique_ptr<UFormattedNumber, ICUDeleter<unumf_closeResult>>(unumf_openResult(&status));
    if (U_FAILURE(status)) {
        throwTypeError(globalObject, scope, "Failed to format a number."_s);
        return;
    }

    Vector<char16_t, 32> buffer;
    bool done = false;
    bool needsSignDisplay = false;
    std::optional<DurationSignType> durationSign;
    for (unsigned index = 0; index < numberOfTemporalUnits && !done; ++index) {
        TemporalUnit unit = static_cast<TemporalUnit>(index);
        auto unitData = durationFormat->units()[index];
        double value = duration[unit];
        std::optional<Int128> totalNanosecondsValue;

        switch (unit) {
        // 3.j. If unit is "seconds", "milliseconds", or "microseconds", then
        case TemporalUnit::Second:
        case TemporalUnit::Millisecond:
        case TemporalUnit::Microsecond: {
            if (durationFormat->units()[index + 1].style() == IntlDurationFormat::UnitStyle::Numeric) {
                if (unit == TemporalUnit::Second)
                    totalNanosecondsValue = duration.totalNanoseconds<TemporalUnit::Second>();
                else if (unit == TemporalUnit::Millisecond)
                    totalNanosecondsValue = duration.totalNanoseconds<TemporalUnit::Millisecond>();
                else {
                    ASSERT(unit == TemporalUnit::Microsecond);
                    totalNanosecondsValue = duration.totalNanoseconds<TemporalUnit::Microsecond>();
                }
                ASSERT(totalNanosecondsValue);
                done = true;
            }
            break;
        }
        default:
            break;
        }

        auto style = unitData.style();

        // 3.l. If value is not 0 or display is not "auto", then
        value = purifyNaN(value);
        bool isZero = totalNanosecondsValue ? !totalNanosecondsValue.value() : !value;
        if (!isZero || unitData.display() != IntlDurationFormat::Display::Auto || style == IntlDurationFormat::UnitStyle::TwoDigit || style ==  IntlDurationFormat::UnitStyle::Numeric) {
            auto formatToString = [&] -> StringView {
                auto scope = DECLARE_THROW_SCOPE(vm);

                auto status = callBufferProducingFunction(unumf_resultToString, formattedNumber.get(), buffer);
                if (U_FAILURE(status)) {
                    throwTypeError(globalObject, scope, "Failed to format a number."_s);
                    return { };
                }

                return buffer.span();
            };

            // Only the first displayed unit shows the sign. Rather than building a sign-never (" +_") skeleton
            // variant per unit, format the absolute value for later units so one formatter per unit suffices.
            bool suppressSign = needsSignDisplay;

            auto adjustSignDisplay = [&]() -> void {
                if (!needsSignDisplay && !value) {
                    if (!durationSign)
                        durationSign = getDurationSign(duration);
                    if (durationSign == DurationSignType::Negative) {
                        value = -0.0;
                        needsSignDisplay = true;
                    }
                }
            };

            auto formatDouble = [&] -> StringView {
                auto scope = DECLARE_THROW_SCOPE(vm);

                auto* numberFormatter = durationFormat->createNumberFormatterIfNecessary(globalObject, unit);
                RETURN_IF_EXCEPTION(scope, { });

                UErrorCode status = U_ZERO_ERROR;
                unumf_formatDouble(numberFormatter, suppressSign ? std::abs(value) : value, formattedNumber.get(), &status);
                if (U_FAILURE(status)) {
                    throwTypeError(globalObject, scope, "Failed to format a number."_s);
                    return { };
                }

                RELEASE_AND_RETURN(scope, formatToString());
            };

            auto formatIntl128AsDecimal = [&] -> StringView {
                ASSERT(totalNanosecondsValue);
                ASSERT(unit == TemporalUnit::Second || unit == TemporalUnit::Millisecond || unit == TemporalUnit::Microsecond);

                auto scope = DECLARE_THROW_SCOPE(vm);

                auto* numberFormatter = durationFormat->createNumberFormatterIfNecessary(globalObject, unit);
                RETURN_IF_EXCEPTION(scope, { });

                UErrorCode status = U_ZERO_ERROR;
                Int128 decimalValue = totalNanosecondsValue.value();
                if (suppressSign && decimalValue < 0)
                    decimalValue = -decimalValue;
                // We need to keep string alive while strSpan is in use.
                auto string = buildDecimalFormat(unit, decimalValue);
                auto strSpan = string.impl()->span8();
                unumf_formatDecimal(numberFormatter, reinterpret_cast<const char*>(strSpan.data()), strSpan.size(), formattedNumber.get(), &status);
                if (U_FAILURE(status)) {
                    throwTypeError(globalObject, scope, "Failed to format a number."_s);
                    return { };
                }

                RELEASE_AND_RETURN(scope, formatToString());
            };

            switch (style) {
            // 3.l.i. If style is "2-digit" or "numeric", then
            case IntlDurationFormat::UnitStyle::TwoDigit:
            case IntlDurationFormat::UnitStyle::Numeric: {
                // https://tc39.es/proposal-intl-duration-format/#sec-formatnumericunits
                ASSERT(unit == TemporalUnit::Hour || unit == TemporalUnit::Minute || unit == TemporalUnit::Second);

                double secondsValue = duration[TemporalUnit::Second];
                if (durationFormat->units()[static_cast<unsigned>(TemporalUnit::Millisecond)].style() == IntlDurationFormat::UnitStyle::Numeric)
                    secondsValue = secondsValue + duration[TemporalUnit::Millisecond] / 1000.0 + duration[TemporalUnit::Microsecond] / 1000000.0 + duration[TemporalUnit::Nanosecond] / 1000000000.0;

                bool needsFormatHours = duration[TemporalUnit::Hour] || durationFormat->units()[static_cast<unsigned>(TemporalUnit::Hour)].display() != IntlDurationFormat::Display::Auto;
                bool needsFormatSeconds = secondsValue || durationFormat->units()[static_cast<unsigned>(TemporalUnit::Second)].display() != IntlDurationFormat::Display::Auto;
                bool needsFormatMinutes = (needsFormatHours && needsFormatSeconds) || duration[TemporalUnit::Minute] || durationFormat->units()[static_cast<unsigned>(TemporalUnit::Minute)].display() != IntlDurationFormat::Display::Auto;

                bool needsFormat = (unit == TemporalUnit::Hour && needsFormatHours) || (unit == TemporalUnit::Minute && needsFormatMinutes) || (unit == TemporalUnit::Second && needsFormatSeconds);
                bool needsSeparator = (unit == TemporalUnit::Hour && needsFormatHours && needsFormatMinutes) || (unit == TemporalUnit::Minute && needsFormatMinutes && needsFormatSeconds);

                if (needsFormat) {
                    adjustSignDisplay();

                    auto formatted = totalNanosecondsValue ? formatIntl128AsDecimal() : formatDouble();
                    RETURN_IF_EXCEPTION(scope, void());

                    elementFunctor(std::signbit(value), unit, formatted, formattedNumber.get());
                    RETURN_IF_EXCEPTION(scope, void());
                }

                if (needsSeparator)
                    literalFunctor(std::signbit(value), unit, durationFormat->timeSeparator());

                break;
            }
            // 3.l.ii. Else
            case IntlDurationFormat::UnitStyle::Long:
            case IntlDurationFormat::UnitStyle::Short:
            case IntlDurationFormat::UnitStyle::Narrow: {
                adjustSignDisplay();

                auto formatted = totalNanosecondsValue ? formatIntl128AsDecimal() : formatDouble();
                RETURN_IF_EXCEPTION(scope, void());

                elementFunctor(std::signbit(value), unit, formatted, formattedNumber.get());
                RETURN_IF_EXCEPTION(scope, void());
                break;
            }
            }
            if (value)
                needsSignDisplay = true;
        }
    }
}

UNumberFormatter* IntlDurationFormat::createNumberFormatterIfNecessary(JSGlobalObject* globalObject, TemporalUnit unit) const
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!m_formatterCache) {
        auto cache = makeUnique<FormatterCache>();
        WTF::storeStoreFence(); // Expose valid struct for concurrent threads including the concurrent GC marker.
        m_formatterCache = WTF::move(cache);
    }

    auto& formatter = m_formatterCache->m_formatters[static_cast<unsigned>(unit)];
    if (formatter)
        return formatter.get();

    StringBuilder skeletonBuilder;

    switch (unit) {
    case TemporalUnit::Second:
    case TemporalUnit::Millisecond:
    case TemporalUnit::Microsecond:
        skeletonBuilder.append("rounding-mode-down"_s);
        if (m_units[static_cast<unsigned>(unit) + 1].style() == UnitStyle::Numeric) {
            // https://github.com/unicode-org/icu/blob/master/docs/userguide/format_parse/numbers/skeletons.md#fraction-precision
            skeletonBuilder.append(" ."_s);

            if (m_fractionalDigits == fractionalDigitsUndefinedValue)
                skeletonBuilder.append("#########"_s);
            else {
                for (unsigned i = 0; i < m_fractionalDigits; ++i)
                    skeletonBuilder.append('0');
            }
        }
        break;
    default:
        skeletonBuilder.append("rounding-mode-half-up"_s);
        break;
    }

    auto style = m_units[static_cast<unsigned>(unit)].style();

    // 3.k. If style is "2-digit", then
    //     i. Perform ! CreateDataPropertyOrThrow(nfOpts, "minimumIntegerDigits", 2F).
    skeletonBuilder.append(" integer-width/*"_s);
    if (style == UnitStyle::TwoDigit)
        skeletonBuilder.append("00"_s);
    else
        skeletonBuilder.append('0');

    // 9. Perform ! CreateDataPropertyOrThrow(nfOpts, "useGrouping", false).
    if (style == UnitStyle::TwoDigit || style == UnitStyle::Numeric)
        skeletonBuilder.append(" group-off"_s);
    else {
        skeletonBuilder.append(" measure-unit/duration-"_s);
        skeletonBuilder.append(String(temporalUnitSingularPropertyName(unit).uid()));
        if (style == UnitStyle::Long)
            skeletonBuilder.append(" unit-width-full-name"_s);
        else if (style == UnitStyle::Short)
            skeletonBuilder.append(" unit-width-short"_s);
        else {
            ASSERT(style == UnitStyle::Narrow);
            skeletonBuilder.append(" unit-width-narrow"_s);
        }
    }

    StringView skeletonView(skeletonBuilder);
    dataLogLnIf(IntlDurationFormatInternal::verbose, skeletonView);
    auto upconverted = skeletonView.upconvertedCharacters();
    UErrorCode status = U_ZERO_ERROR;
    formatter = std::unique_ptr<UNumberFormatter, UNumberFormatterDeleter>(unumf_openForSkeletonAndLocale(upconverted.get(), skeletonView.length(), m_dataLocaleWithExtensions.data(), &status));
    if (U_FAILURE(status)) [[unlikely]] {
        formatter = nullptr;
        throwTypeError(globalObject, scope, "Failed to initialize NumberFormat"_s);
        return nullptr;
    }
    vm.heap.reportExtraMemoryAllocated(this, estimatedUNumberFormatterSize);
    return formatter.get();
}

// https://tc39.es/proposal-intl-duration-format/#sec-Intl.DurationFormat.prototype.format
JSValue IntlDurationFormat::format(JSGlobalObject* globalObject, ISO8601::Duration duration) const
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    Vector<char16_t, 128> buffer;
    Vector<int32_t, numberOfTemporalUnits> stringLengths;
    bool followsLiteral = false;
    auto appendElement = [&](bool, TemporalUnit, StringView string, UFormattedNumber*) {
        append(buffer, string);
        if (followsLiteral)
            stringLengths.last() += string.length();
        else
            stringLengths.append(string.length());
        followsLiteral = false;
    };
    auto appendLiteral = [&](bool, TemporalUnit, const String& separator) {
        append(buffer, separator);
        stringLengths.last() += separator.length();
        followsLiteral = true;
    };
    partitionDurationFormatPattern(globalObject, this, WTF::move(duration), appendElement, appendLiteral);
    RETURN_IF_EXCEPTION(scope, { });

    if (stringLengths.size() <= 1)
        return jsString(vm, StringImpl::create8BitIfPossible(buffer.span()));

    Vector<std::span<const char16_t>, numberOfTemporalUnits> strings;
    size_t offset = 0;
    for (int32_t stringLength : stringLengths) {
        strings.append(buffer.subspan(offset, stringLength));
        offset += stringLength;
    }

    auto result = m_listFormat.format(strings.span());
    if (!result)
        return throwTypeError(globalObject, scope, "failed to format list of strings"_s);

    return jsString(vm, String { WTF::move(*result) }.releaseImpl());
}

// https://tc39.es/proposal-intl-duration-format/#sec-Intl.DurationFormat.prototype.formatToParts
JSValue IntlDurationFormat::formatToParts(JSGlobalObject* globalObject, ISO8601::Duration duration) const
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    Vector<Vector<Element, 1>, 4> groupedElements;
    bool followsLiteral = false;
    auto appendElement = [&](bool valueSignBit, TemporalUnit unit, StringView string, UFormattedNumber* formattedNumber) {
        auto scope = DECLARE_THROW_SCOPE(vm);

        UErrorCode status = U_ZERO_ERROR;
        auto fieldIterator = std::unique_ptr<UFieldPositionIterator, UFieldPositionIteratorDeleter>(ufieldpositer_open(&status));
        if (U_FAILURE(status)) {
            throwTypeError(globalObject, scope, "failed to open field position iterator"_s);
            return;
        }
        unumf_resultGetAllFieldPositions(formattedNumber, fieldIterator.get(), &status);
        if (U_FAILURE(status)) {
            throwTypeError(globalObject, scope, "Failed to format a number."_s);
            return;
        }
        if (!followsLiteral)
            groupedElements.constructAndAppend();
        groupedElements.last().append({ ElementType::Element, valueSignBit, unit, string.toString(), WTF::move(fieldIterator) });
        followsLiteral = false;
    };
    auto appendLiteral = [&](bool valueSignBit, TemporalUnit unit, const String& separator) {
        groupedElements.last().append({ ElementType::Literal, valueSignBit, unit, separator, nullptr });
        followsLiteral = true;
    };
    partitionDurationFormatPattern(globalObject, this, WTF::move(duration), appendElement, appendLiteral);
    RETURN_IF_EXCEPTION(scope, { });

    Vector<String, 4> stringList;
    for (auto& group : groupedElements) {
        if (group.size() == 1)
            stringList.append(group[0].m_string);
        else {
            StringBuilder builder;
            for (auto& element : group)
                builder.append(element.m_string);
            stringList.append(builder.toString());
        }
    }
    ASSERT(stringList.size() == groupedElements.size());

    auto formattedList = m_listFormat.formatToParts(WTF::map(stringList, [](auto& string) { return RefPtr { string.impl() }; }).span());
    if (!formattedList)
        return throwTypeError(globalObject, scope, "failed to format list of strings"_s);

    JSArray* parts = JSArray::tryCreate(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), 0);
    if (!parts)
        return throwOutOfMemoryError(globalObject, scope);

    StringView resultStringView = formattedList->string.get();

    auto literalString = jsNontrivialString(vm, "literal"_s);

    auto createPart = [&](JSString* type, JSString* value) {
        return createIntlPartObject(globalObject, type, value);
    };

    auto pushElements = [&](JSArray* parts, unsigned elementIndex) -> void {
        auto scope = DECLARE_THROW_SCOPE(vm);
        if (elementIndex < groupedElements.size()) {
            auto& elements = groupedElements[elementIndex];
            for (auto& element : elements) {
                switch (element.m_type) {
                case ElementType::Element: {
                    IntlFieldIterator iterator(*element.m_fieldIterator);
                    JSString* type = jsString(vm, String(temporalUnitSingularPropertyName(element.m_unit).uid()).releaseImpl());
                    IntlNumberFormat::formatToPartsInternal(globalObject, IntlNumberFormat::Style::Unit, element.m_valueSignBit, IntlMathematicalValue::NumberType::Integer, element.m_string, iterator, parts, nullptr, type);
                    RETURN_IF_EXCEPTION(scope, void());
                    break;
                }
                case ElementType::Literal: {
                    JSString* value = jsString(vm, element.m_string.impl());
                    JSObject* part = createPart(literalString, value);
                    parts->putDirectIndex(globalObject, parts->length(), part);
                    RETURN_IF_EXCEPTION(scope, void());
                    break;
                }
                }
            }
        }
    };

    unsigned resultLength = resultStringView.length();
    unsigned previousEndIndex = 0;
    unsigned elementIndex = 0;
    for (auto range : formattedList->elementRanges) {
        auto beginIndex = range.begin();
        auto endIndex = range.end();
        if (previousEndIndex < beginIndex) {
            auto value = jsString(vm, resultStringView.substring(previousEndIndex, beginIndex - previousEndIndex));
            JSObject* part = createPart(literalString, value);
            parts->putDirectIndex(globalObject, parts->length(), part);
            RETURN_IF_EXCEPTION(scope, { });
        }
        previousEndIndex = endIndex;
        pushElements(parts, elementIndex++);
        RETURN_IF_EXCEPTION(scope, { });
    }

    ASSERT(previousEndIndex == resultLength);
    if (previousEndIndex < resultLength) {
        auto value = jsString(vm, resultStringView.substring(previousEndIndex, resultLength - previousEndIndex));
        JSObject* part = createPart(literalString, value);
        parts->putDirectIndex(globalObject, parts->length(), part);
        RETURN_IF_EXCEPTION(scope, { });
    }

    return parts;
}

// https://tc39.es/proposal-intl-duration-format/#sec-Intl.DurationFormat.prototype.resolvedOptions
JSObject* IntlDurationFormat::resolvedOptions(JSGlobalObject* globalObject) const
{
    VM& vm = globalObject->vm();
    JSObject* options = constructEmptyObject(globalObject);
    options->putDirect(vm, Identifiers::localeAtom(), jsString(vm, m_locale.impl()));
    options->putDirect(vm, Identifiers::numberingSystemAtom(), jsString(vm, numberingSystem().impl()));
    options->putDirect(vm, Identifiers::styleAtom(), jsNontrivialString(vm, styleString(m_style)));

    for (unsigned index = 0; index < numberOfTemporalUnits; ++index) {
        TemporalUnit unit = static_cast<TemporalUnit>(index);
        UnitData unitData = m_units[index];
        options->putDirect(vm, temporalUnitPluralPropertyName(unit), jsNontrivialString(vm, unitStyleString(unitData.style())));
        options->putDirect(vm, displayName(unit), jsNontrivialString(vm, displayString(unitData.display())));
    }

    if (m_fractionalDigits != fractionalDigitsUndefinedValue)
        options->putDirect(vm, Identifiers::fractionalDigitsAtom(), jsNumber(m_fractionalDigits));
    return options;
}

ASCIILiteral IntlDurationFormat::styleString(Style style)
{
    switch (style) {
    case Style::Long:
        return "long"_s;
    case Style::Short:
        return "short"_s;
    case Style::Narrow:
        return "narrow"_s;
    case Style::Digital:
        return "digital"_s;
    }
    ASSERT_NOT_REACHED();
    return { };
}

ASCIILiteral IntlDurationFormat::unitStyleString(UnitStyle style)
{
    switch (style) {
    case UnitStyle::Long:
        return "long"_s;
    case UnitStyle::Short:
        return "short"_s;
    case UnitStyle::Narrow:
        return "narrow"_s;
    case UnitStyle::Numeric:
        return "numeric"_s;
    case UnitStyle::TwoDigit:
        return "2-digit"_s;
    }
    ASSERT_NOT_REACHED();
    return { };
}

ASCIILiteral IntlDurationFormat::displayString(Display display)
{
    switch (display) {
    case Display::Always:
        return "always"_s;
    case Display::Auto:
        return "auto"_s;
    }
    ASSERT_NOT_REACHED();
    return { };
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
