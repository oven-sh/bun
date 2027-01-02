// Numbers, plurals, order and names in a locale. These call ICU as JavaScriptCore's Intl does, and return undefined on a failure.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include "StaticICU.h"
#include <JavaScriptCore/IntlObject.h>
#include <unicode/ucol.h>
#include <unicode/udatpg.h>
#include <unicode/uldnames.h>
#include <unicode/unumberformatter.h>
#include <unicode/upluralrules.h>

namespace Bun::StaticTier::Natives::Intl {

// Locales

static bool intlHasCollation(StringView tag) { return startICU(), !tag.isEmpty() && JSC::intlCollatorAvailableLocales().contains(tag.toString()); }
static String intlNumberingSystem(StringView locale) { return startICU(), JSC::defaultNumberingSystemForLocale(locale.toString()); }
static String intlCalendar(StringView locale) { return startICU(), JSC::defaultCalendarForLocale(locale.toString()); }
// The first day, and then those of the weekend. Monday is 1.
static Value intlWeek(std::string id)
{
    UErrorCode error = U_ZERO_ERROR;
    startICU();
    std::unique_ptr<UCalendar, ICUDeleter<ucal_close>> calendar(ucal_open(nullptr, 0, id.c_str(), UCAL_DEFAULT, &error));
    if (U_FAILURE(error))
        return {};
    List days;
    days.emplace_back((ucal_getAttribute(calendar.get(), UCAL_FIRST_DAY_OF_WEEK) + 5) % 7 + 1);
    for (int32_t day = 1; day <= 7; day++) {
        auto type = ucal_getDayOfWeekType(calendar.get(), static_cast<UCalendarDaysOfWeek>(day % 7 + UCAL_SUNDAY), &error);
        if (type == UCAL_WEEKEND || type == UCAL_WEEKEND_CEASE)
            days.emplace_back(day);
    }
    return U_SUCCESS(error) ? Value(std::move(days)) : Value();
}
// The argument is in ICU's form, and the result is a tag.
static Value intlLikelyTag(std::string id, bool isMaximal)
{
    Vector<char, 32> found;
    if (startICU(), U_FAILURE(callBufferProducingFunction(isMaximal ? uloc_addLikelySubtags : uloc_minimizeSubtags, id.c_str(), found)))
        return {};
    found.append('\0');
    return JSC::languageTagForLocaleID(found.span().data());
}
static Value intlSkeletonOf(StringView pattern)
{
    return produced(udatpg_getSkeleton, nullptr, pattern.upconvertedCharacters().get(), pattern.length());
}

// Numbers

// That of the digits, or of the number if there are none. It lasts until the next call.
static UFormattedNumber* formatted(const Argument& locale, StringView skeleton, double x, const std::string& digits)
{
    auto* format = cached<unumf_close>({ locale.text, skeleton }, [&](UErrorCode* error) { return unumf_openForSkeletonAndLocale(skeleton.upconvertedCharacters(), skeleton.length(), locale.utf8().c_str(), error); });
    static auto* result = cached<unumf_closeResult>(emptyString(), unumf_openResult);
    UErrorCode error = U_ZERO_ERROR;
    if (digits.empty())
        unumf_formatDouble(format, std::isnan(x) ? JSC::PNaN : x, result, &error);
    else
        unumf_formatDecimal(format, digits.data(), digits.size(), result, &error);
    return U_SUCCESS(error) ? result : nullptr;
}
static Value intlFormatNumber(Argument locale, StringView skeleton, double x, std::string digits)
{
    auto* result = formatted(locale, skeleton, x, digits);
    return result ? produced(unumf_resultToString, result) : Value();
}
// The text, and then each field with where it starts and ends.
static Value intlNumberFields(Argument locale, StringView skeleton, double x, std::string digits)
{
    auto* result = formatted(locale, skeleton, x, digits);
    auto* fields = cached<ufieldpositer_close>(emptyString(), ufieldpositer_open);
    UErrorCode error = U_ZERO_ERROR;
    unumf_resultGetAllFieldPositions(result, fields, &error);
    if (U_FAILURE(error))
        return {};
    List out { produced(unumf_resultToString, result) };
    for (int32_t field, from, to; (field = ufieldpositer_next(fields, &from, &to)) >= 0;)
        out.insert(out.end(), { field, from, to });
    return out;
}

static UPluralRules* pluralRules(const Argument& locale, bool isOrdinal)
{
    return cached<uplrules_close>({ locale.text, isOrdinal ? "+"_s : ""_s }, [&](UErrorCode* error) { return uplrules_openForType(locale.utf8().c_str(), isOrdinal ? UPLURAL_TYPE_ORDINAL : UPLURAL_TYPE_CARDINAL, error); });
}
static Value intlPluralOf(Argument locale, bool isOrdinal, StringView skeleton, double x)
{
    auto* rules = pluralRules(locale, isOrdinal);
    auto* result = formatted(locale, skeleton, x, {});
    return rules && result ? produced(uplrules_selectFormatted, rules, result) : Value();
}
static Value intlPlurals(Argument locale, bool isOrdinal)
{
    UErrorCode error = U_ZERO_ERROR;
    std::unique_ptr<UEnumeration, ICUDeleter<uenum_close>> names(uplrules_getKeywords(pluralRules(locale, isOrdinal), &error));
    List out;
    while (const char* name = uenum_next(names.get(), nullptr, &error))
        out.push_back(String::fromLatin1(name));
    return U_SUCCESS(error) ? Value(std::move(out)) : Value();
}

// Text

// The options are a digit each: the places of "sensitivity", "caseFirst", "numeric" and "ignorePunctuation" in the lists of collation.js.
static Value intlCompare(Argument locale, StringView options, StringView a, StringView b)
{
    if (options.length() != 4 || !WTF::isValidCapacityForVector<char16_t>(std::max(a.length(), b.length())))
        return {};
    auto* collator = cached<ucol_close>({ options, locale.text }, [&](UErrorCode* error) {
        auto* made = ucol_open(locale.utf8().c_str(), error);
        ucol_setAttribute(made, UCOL_STRENGTH, std::array { UCOL_TERTIARY, UCOL_PRIMARY, UCOL_SECONDARY, UCOL_PRIMARY }[options[0] % 4], error);
        ucol_setAttribute(made, UCOL_CASE_LEVEL, options[0] == '3' ? UCOL_ON : UCOL_OFF, error);
        ucol_setAttribute(made, UCOL_CASE_FIRST, std::array { UCOL_OFF, UCOL_LOWER_FIRST, UCOL_UPPER_FIRST }[options[1] % 3], error);
        ucol_setAttribute(made, UCOL_NUMERIC_COLLATION, options[2] == '1' ? UCOL_ON : UCOL_OFF, error);
        if (options[3] != '0')
            ucol_setAttribute(made, UCOL_ALTERNATE_HANDLING, options[3] == '2' ? UCOL_SHIFTED : UCOL_NON_IGNORABLE, error);
        ucol_setAttribute(made, UCOL_NORMALIZATION_MODE, UCOL_ON, error);
        return made;
    });
    return collator ? Value(static_cast<int>(ucol_strcoll(collator, a.upconvertedCharacters(), a.length(), b.upconvertedCharacters(), b.length()))) : Value();
}

// Empty if it has no name.
static Value intlNameOf(Argument locale, StringView type, bool isShort, bool isOfDialect, std::string code)
{
    auto* names = cached<uldn_close>(makeString(locale.text, isShort ? '+' : ' ', isOfDialect ? '+' : ' '), [&](UErrorCode* error) {
        UDisplayContext contexts[] = { isOfDialect ? UDISPCTX_DIALECT_NAMES : UDISPCTX_STANDARD_NAMES, UDISPCTX_CAPITALIZATION_FOR_STANDALONE,
            isShort ? UDISPCTX_LENGTH_SHORT : UDISPCTX_LENGTH_FULL, UDISPCTX_NO_SUBSTITUTE };
        return uldn_openForContext(locale.utf8().c_str(), contexts, std::size(contexts), error);
    });
    if (!names)
        return {};
    auto find = uldn_localeDisplayName;
    if (type != "language"_s)
        find = type == "region"_s ? uldn_regionDisplayName : uldn_scriptDisplayName;
    Vector<char16_t, 32> name;
    UErrorCode error = callBufferProducingFunction(find, names, code.c_str(), name);
    if (error == U_ILLEGAL_ARGUMENT_ERROR)
        return String(emptyString());
    return U_SUCCESS(error) ? Value(String(StringImpl::create8BitIfPossible(name.span()))) : Value();
}

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(intlHasCollation), STATIC_NATIVE(intlNumberingSystem), STATIC_NATIVE(intlCalendar), STATIC_NATIVE(intlWeek),
        STATIC_NATIVE(intlLikelyTag), STATIC_NATIVE(intlSkeletonOf), STATIC_NATIVE(intlFormatNumber), STATIC_NATIVE(intlNumberFields),
        STATIC_NATIVE(intlPluralOf), STATIC_NATIVE(intlPlurals), STATIC_NATIVE(intlCompare), STATIC_NATIVE(intlNameOf) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Intl

#endif
