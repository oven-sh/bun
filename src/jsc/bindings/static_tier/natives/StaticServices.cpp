// For packages/bun-static/runtime/spelled. Undefined leaves the call to the engine.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include <openssl/evp.h>
#include <unicode/ucol.h>
#include <unicode/unumberformatter.h>
#include <unicode/upluralrules.h>
#include <unicode/ustring.h>
#include <wtf/PreciseSum.h>
#include <wtf/unicode/icu/ICUHelpers.h>

extern "C" void Bun__ensureICUDefaultLocale();

namespace Bun::StaticTier::Natives::Services {

static Value textFrom(auto f)
{
    Vector<char16_t, 64> out(64);
    UErrorCode error = U_ZERO_ERROR;
    int32_t length = f(out.mutableSpan().data(), out.size(), &error);
    if (error == U_BUFFER_OVERFLOW_ERROR && out.tryGrow(length))
        length = f(out.mutableSpan().data(), length, &(error = U_ZERO_ERROR));
    return U_SUCCESS(error) ? Value(String(StringImpl::create8BitIfPossible(out.span().first(length)))) : Value();
}
static UErrorCode prepareICU()
{
#ifdef BUN_SYSTEM_ICU
    [[maybe_unused]] static bool isDone = (Bun__ensureICUDefaultLocale(), true);
#endif
    return U_ZERO_ERROR;
}

static Value icuChangeCase(StringView text, std::string locale, bool isUpper)
{
    if (!WTF::isValidCapacityForVector<char16_t>(text.length()))
        return {};
    return textFrom([&](char16_t* to, int32_t room, UErrorCode* error) { return (isUpper ? u_strToUpper : u_strToLower)(to, room, text.upconvertedCharacters(), text.length(), locale.c_str(), error); });
}

// These stay open, and the prelude asks for each only once.
static Value icuOpenPlurals(std::string locale, bool isOrdinal)
{
    UErrorCode error = prepareICU();
    auto* rules = uplrules_openForType(locale.c_str(), isOrdinal ? UPLURAL_TYPE_ORDINAL : UPLURAL_TYPE_CARDINAL, &error);
    return U_SUCCESS(error) ? Value(Handles<UPluralRules*>::add(std::make_unique<UPluralRules*>(rules))) : Value();
}
static Value icuPlural(uint64_t id, double x)
{
    auto* rules = Handles<UPluralRules*>::get(id);
    UErrorCode status = U_ZERO_ERROR;
    static auto* format = unumf_openForSkeletonAndLocale(u"rounding-mode-half-up .###", -1, "en", &status);
    static auto* number = unumf_openResult(&status);
    if (unumf_formatDouble(format, x, number, &status); !rules || U_FAILURE(status))
        return {};
    return textFrom([&](char16_t* to, int32_t room, UErrorCode* error) { return uplrules_selectFormatted(*rules, number, to, room, error); });
}
// The data may lack the rules that a collator was made from.
static bool hasOrderOfRoot(UCollator* collator)
{
    UErrorCode error = U_ZERO_ERROR;
    if (ucol_getAttribute(collator, UCOL_FRENCH_COLLATION, &error) != UCOL_OFF || ucol_getAttribute(collator, UCOL_ALTERNATE_HANDLING, &error) != UCOL_NON_IGNORABLE || ucol_getReorderCodes(collator, nullptr, 0, &error))
        return false;
    std::unique_ptr<USet, ICUDeleter<uset_close>> tailored(ucol_getTailoredSet(collator, &error));
    return U_SUCCESS(error) && !uset_getItemCount(tailored.get());
}
// The sensitivity is variant, base, accent or case. The first case is none, upper or lower. A negative "ignoresPunctuation" is up to the locale.
// Where that sorts as English does, the result is the complement of the options of str_collate.
static Value icuOpenCollator(std::string locale, unsigned sensitivity, bool isNumeric, unsigned firstCase, int ignoresPunctuation)
{
    UErrorCode error = prepareICU();
    auto* collator = ucol_open(locale.c_str(), &error);
    if (U_FAILURE(error))
        return {};
    ucol_setAttribute(collator, UCOL_STRENGTH, std::array { UCOL_TERTIARY, UCOL_PRIMARY, UCOL_SECONDARY, UCOL_PRIMARY }[sensitivity & 3], &error);
    ucol_setAttribute(collator, UCOL_CASE_LEVEL, sensitivity == 3 ? UCOL_ON : UCOL_OFF, &error);
    ucol_setAttribute(collator, UCOL_CASE_FIRST, std::array { UCOL_OFF, UCOL_UPPER_FIRST, UCOL_LOWER_FIRST }[firstCase % 3], &error);
    ucol_setAttribute(collator, UCOL_NUMERIC_COLLATION, isNumeric ? UCOL_ON : UCOL_OFF, &error);
    ucol_setAttribute(collator, UCOL_NORMALIZATION_MODE, UCOL_ON, &error);
    if (ignoresPunctuation >= 0)
        ucol_setAttribute(collator, UCOL_ALTERNATE_HANDLING, ignoresPunctuation ? UCOL_SHIFTED : UCOL_NON_IGNORABLE, &error);
    int32_t ownRules = 0;
    ucol_getRules(collator, &ownRules);
    if (!ownRules && !firstCase && ignoresPunctuation < 1 && hasOrderOfRoot(collator)) {
        ucol_close(collator);
        return ~static_cast<int>(sensitivity | isNumeric << 2);
    }
    return Handles<UCollator*>::add(std::make_unique<UCollator*>(collator));
}
static Value icuCollate(uint64_t id, StringView a, StringView b)
{
    auto* collator = Handles<UCollator*>::get(id);
    if (collator && !WTF::isValidCapacityForVector<char16_t>(std::max(a.length(), b.length()))) [[unlikely]] {
        std::u16string first(a.length(), 0), second(b.length(), 0);
        a.getCharacters(std::span(first));
        b.getCharacters(std::span(second));
        return static_cast<int>(ucol_strcoll(*collator, first.data(), a.length(), second.data(), b.length()));
    }
    return collator ? Value(static_cast<int>(ucol_strcoll(*collator, a.upconvertedCharacters(), a.length(), b.upconvertedCharacters(), b.length()))) : Value();
}

static double preciseSum(Bytes doubles)
{
    WTF::PreciseSum sum;
    for (size_t at = 0; at + 8 <= doubles.size(); at += 8)
        sum.add(WTF::unalignedLoad<double>(&doubles[at]));
    return sum.compute();
}

static Value stretchKey(std::string digest, Password password, Bytes salt, uint32_t rounds, uint16_t size)
{
    Buffer out(size);
    auto* type = EVP_get_digestbyname(digest.c_str());
    bool isDone = type && PKCS5_PBKDF2_HMAC(reinterpret_cast<const char*>(password.data()), password.size(), salt.data(), salt.size(), rounds, type, size, out.mutableSpan().data());
    return isDone ? Value(std::move(out)) : Value();
}

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(icuChangeCase), STATIC_NATIVE(icuOpenPlurals), STATIC_NATIVE(icuPlural), STATIC_NATIVE(icuOpenCollator),
        STATIC_NATIVE(icuCollate), STATIC_NATIVE(preciseSum), STATIC_NATIVE(stretchKey) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Services

#endif
