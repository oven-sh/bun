// Text, hashes and formats from Bun's libraries, and ICU. Unless a comment says otherwise, undefined leaves the call to the engine.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include "sliceAnsi.h"
#include "stringWidth.h"
#include "stripANSI.h"
#include "wrapAnsi.h"
#include <JavaScriptCore/IntlObject.h>
#include <unicode/ubrk.h>
#include <unicode/ucal.h>
#include <unicode/udat.h>
#include <unicode/udatpg.h>
#include <unicode/ulistformatter.h>
#include <unicode/unumberformatter.h>
#include <unicode/ureldatefmt.h>
#include <wtf/SIMDUTF.h>
#include <wtf/unicode/icu/ICUHelpers.h>

extern "C" void Bun__ensureICUDefaultLocale();

namespace Bun::StaticTier::Natives::Utilities {

// Terminal text

static size_t textWidth(StringView text, bool countsEscapes, bool isAmbiguousWide, bool isPerCodePoint)
{
    using namespace StringWidth;
    if (isPerCodePoint)
        return perCodePointWidth(text, !countsEscapes, isAmbiguousWide);
    if (!text.is8Bit())
        return visibleUTF16Width(text.span16(), !countsEscapes, isAmbiguousWide);
    auto bytes = byteCast<uint8_t>(text.span8());
    if (isAmbiguousWide)
        return countsEscapes ? visibleLatin1WidthAmbiguousAsWide(bytes) : visibleLatin1WidthExcludeANSIAmbiguousAsWide(bytes);
    return countsEscapes ? visibleLatin1Width(bytes) : visibleLatin1WidthExcludeANSI(bytes);
}
// For these three, undefined is the text itself, and false is a lack of memory.
static Value textStrip(StringView text)
{
    auto result = stripANSIFrom(text);
    if (!result)
        return {};
    return result->isNull() ? Value(false) : Value(*result);
}
static Value textWrap(StringView text, size_t columns, bool isHard, bool wrapsWords, bool trims, bool isAmbiguousNarrow)
{
    auto result = wrapAnsiText(text, columns, isHard, wrapsWords, trims, isAmbiguousNarrow);
    return result ? Value(*result) : Value(false);
}
static Value textSlice(StringView text, double start, double end, StringView ellipsis, bool isAmbiguousWide)
{
    auto result = sliceAnsiText(text, start, end, ellipsis, ellipsis.isEmpty() ? 0 : textWidth(ellipsis, false, isAmbiguousWide, false), isAmbiguousWide);
    if (!result)
        return false;
    return result->isNull() ? Value() : Value(*result);
}

// Bytes

static bool bytesAreText(Bytes bytes, bool isASCII)
{
    auto* data = reinterpret_cast<const char*>(bytes.data());
    return isASCII ? simdutf::validate_ascii(data, bytes.size()) : simdutf::validate_utf8(data, bytes.size());
}
static Value bytesOrder(Bytes a, size_t aFrom, size_t aTo, Bytes b, size_t bFrom, size_t bTo)
{
    if (aFrom > aTo || aTo > a.size() || bFrom > bTo || bTo > b.size())
        return {};
    auto order = compareSpans(a.subspan(aFrom, aTo - aFrom), b.subspan(bFrom, bTo - bFrom));
    return (order > 0) - (order < 0);
}

// As in src/runtime/cli/static_tier_utilities.rs.

struct Units {
    const void* data { u"" };
    size_t length { 0 };
    bool isWide { false };
};
static Units unitsOf(const StringView& text) { return text.isEmpty() ? Units() : Units { text.rawCharacters(), text.length(), !text.is8Bit() }; }
static Units unitsOf(const std::string& text) { return { text.data(), text.size() }; }
struct Sink {
    List* list;
    void (*number)(List*, double) = [](List* list, double x) { list->emplace_back(x); };
    void (*text)(List*, const Units&) = [](List* list, const Units& x) {
        list->emplace_back(x.isWide ? String(std::span(static_cast<const char16_t*>(x.data), x.length)) : decode({ static_cast<const char*>(x.data), x.length }));
    };
};
extern "C" {
uint64_t Bun__StaticTier__hash(uint32_t kind, const Units&, uint64_t seed);
int Bun__StaticTier__semverOrder(const Units&, const Units&);
bool Bun__StaticTier__semverSatisfies(const Units&, const Units&);
bool Bun__StaticTier__diff(uint32_t kind, const Units&, const Units&, bool ignoresCase, bool ignoresSpaces, double maxEdits, double context, const Sink&);
bool Bun__StaticTier__parseYAML(const Units&, const Sink&);
bool Bun__StaticTier__needsQuotesInYAML(const Units&);
void Bun__StaticTier__windowsPath(uint32_t kind, const std::array<Units, 16>&, size_t count, const Sink&);
}

// The result takes the place of the seed.
static void quickHash(uint32_t kind, Argument input, Bytes cell)
{
    StringView text = input.text;
    Units units = input.bytes.empty() ? unitsOf(text) : Units { input.bytes.data(), input.bytes.size() };
    Vector<char, 512> encoded;
    std::string repaired;
    if (!text.is8Bit() || !text.containsOnlyASCII()) {
        encoded.grow(3ul * text.length());
        char* out = encoded.mutableSpan().data();
        size_t length = text.is8Bit() ? simdutf::convert_latin1_to_utf8(static_cast<const char*>(units.data), units.length, out) : simdutf::convert_utf16_to_utf8(text.span16().data(), units.length, out);
        units = length ? Units { out, length } : unitsOf(repaired = input.utf8());
    }
    RELEASE_ASSERT(cell.size() == 8);
    WTF::unalignedStore(cell.data(), Bun__StaticTier__hash(kind, units, WTF::unalignedLoad<uint64_t>(cell.data())));
}
static int semverCompare(Argument a, Argument b, bool isRange)
{
    if (!a.text.containsOnlyASCII() || !b.text.containsOnlyASCII())
        return 0;
    auto first = a.utf8(), second = b.utf8();
    return isRange ? Bun__StaticTier__semverSatisfies(unitsOf(first), unitsOf(second)) : Bun__StaticTier__semverOrder(unitsOf(first), unitsOf(second));
}
// Undefined if there are too many edits.
static Value textDiff(uint32_t kind, StringView before, StringView after, bool ignoresCase, bool ignoresSpaces, double maxEdits, double context)
{
    List out;
    bool isDone;
    onThreadStack([&] { isDone = Bun__StaticTier__diff(kind, unitsOf(before), unitsOf(after), ignoresCase, ignoresSpaces, maxEdits, context, { &out }); });
    return isDone ? Value(std::move(out)) : Value();
}
static Value yamlTokens(std::string text)
{
    List out;
    bool isDone;
    onThreadStack([&] { isDone = text.size() <= INT32_MAX && Bun__StaticTier__parseYAML(unitsOf(text), { &out }); });
    return isDone ? Value(std::move(out)) : Value();
}
static bool yamlNeedsQuotes(StringView text) { return Bun__StaticTier__needsQuotesInYAML(unitsOf(text)); }
static Value windowsPath(Arguments given)
{
    std::array<std::string, maxArguments> texts;
    std::array<Units, 16> parts;
    List out;
    RELEASE_ASSERT(given.size() && given.size() <= parts.size());
    for (size_t n = 1; n < given.size(); n++)
        parts[n - 1] = unitsOf(texts[n] = given[n].utf8());
    Bun__StaticTier__windowsPath(given[0].as<uint32_t>(), parts, given.size() - 1, { &out });
    return out.size() == 1 ? std::move(out[0]) : Value(std::move(out));
}

// ICU

static UErrorCode startICU()
{
#ifdef BUN_SYSTEM_ICU
    [[maybe_unused]] static bool isDone = (Bun__ensureICUDefaultLocale(), true);
#endif
    return U_ZERO_ERROR;
}
// Keeps the latest objects of one kind, so that none needs a finalizer. Null on a failure.
template<auto close> static auto* cached(const String& key, auto open)
{
    UErrorCode error = startICU();
    using Kept = std::unique_ptr<std::remove_pointer_t<decltype(open(&error))>, ICUDeleter<close>>;
    static NeverDestroyed<HashMap<String, Kept>> all;
    if (all->size() > 32 && !all->contains(key))
        all->remove(all->begin());
    auto make = [&] {
        Kept made(open(&error));
        return U_SUCCESS(error) ? std::move(made) : nullptr;
    };
    return all->ensure(key, make).iterator->value.get();
}
static Value produced(auto f, auto... arguments)
{
    Vector<char16_t, 64> out;
    return U_SUCCESS(callBufferProducingFunction(f, arguments..., out)) ? Value(String(StringImpl::create8BitIfPossible(out.span()))) : Value();
}

// Undefined if it is invalid.
static Value icuCanonicalLocale(StringView tag)
{
    String found = (startICU(), JSC::isStructurallyValidLanguageTag(tag)) ? JSC::canonicalizeUnicodeLocaleID(tag) : String();
    return found.isNull() ? Value() : Value(found);
}
static bool icuHasLocale(StringView tag) { return startICU(), !tag.isEmpty() && JSC::intlAvailableLocales().contains(tag.toString()); }
// Undefined if there is no such zone.
static Value icuZoneNamed(StringView name)
{
    auto found = (startICU(), JSC::intlAvailableNamedTimeZone(name));
    return found ? Value(String(found->identifier)) : Value();
}
static Value icuHostZone()
{
    Vector<char16_t, 32> name;
    if (startICU(); U_FAILURE(callBufferProducingFunction(ucal_getHostTimeZone, name)))
        return {};
    Vector<char16_t, 32> canonical;
    bool isValid = U_SUCCESS(callBufferProducingFunction(ucal_getCanonicalTimeZoneID, name.span().data(), name.size(), canonical, nullptr));
    // A mere offset is valid too.
    if (StringView id = canonical.span(); isValid && id != "Etc/Unknown"_s && !id.startsWith("GMT"_s))
        return JSC::toPrimaryIanaTimeZoneIdentifier(name.span());
    // Unlike ICU, Bun ignores the case of TZ.
    auto found = JSC::intlAvailableNamedTimeZone(String::fromLatin1(getenv("TZ") ?: ""));
    return found ? JSC::toPrimaryIanaTimeZoneIdentifier(StringView(found->identifier).upconvertedCharacters().span()) : String("UTC"_s);
}
// As in TimeZone::toICUString: ICU has other rules and no names for the likes of "EST5EDT".
static String zoneForICU(StringView zone)
{
    return zone.endsWith("DT"_s) ? JSC::toPrimaryIanaTimeZoneIdentifier(zone) : zone.toString();
}
static void makeProleptic(const UCalendar* calendar)
{
    UErrorCode ignored = U_ZERO_ERROR;
    ucal_setGregorianChange(const_cast<UCalendar*>(calendar), JSC::prolepticGregorianChangeDate, &ignored);
}
// The offset at a time that is universal or local, and the zone's name then.
static Value icuZoneAt(StringView zone, double time, bool isLocal, bool wantsName)
{
    auto* calendar = cached<ucal_close>(makeString(zone, ' '), [&](UErrorCode* error) {
        String id = zoneForICU(zone);
        return ucal_open(StringView(id).upconvertedCharacters(), id.length(), "", UCAL_DEFAULT, error);
    });
    UErrorCode error = U_ZERO_ERROR;
    int32_t standard = 0, summer = 0;
    if (!calendar)
        return {};
    ucal_setMillis(calendar, time, &error);
    if (isLocal)
        ucal_getTimeZoneOffsetFromLocal(calendar, UCAL_TZ_LOCAL_FORMER, UCAL_TZ_LOCAL_FORMER, &standard, &summer, &error);
    else
        standard = ucal_get(calendar, UCAL_ZONE_OFFSET, &error), summer = ucal_get(calendar, UCAL_DST_OFFSET, &error);
    return wantsName ? produced(ucal_getTimeZoneDisplayName, calendar, summer ? UCAL_DST : UCAL_STANDARD, "en-US") : Value(standard + summer);
}

// For a skeleton, or else for two of UDateFormatStyle.
static Value icuDatePattern(Argument locale, StringView skeleton, int dateStyle, int timeStyle)
{
    if (!skeleton.isEmpty()) {
        auto* generator = cached<udatpg_close>(makeString(locale.text, ' '), [&](UErrorCode* error) { return udatpg_open(locale.utf8().c_str(), error); });
        return generator ? produced(udatpg_getBestPatternWithOptions, generator, skeleton.upconvertedCharacters().get(), skeleton.length(), UDATPG_MATCH_HOUR_FIELD_LENGTH) : Value();
    }
    UErrorCode error = startICU();
    auto style = [](int n) { return static_cast<UDateFormatStyle>(std::clamp<int>(n, UDAT_NONE, UDAT_SHORT)); };
    std::unique_ptr<UDateFormat, ICUDeleter<udat_close>> format(udat_open(style(timeStyle), style(dateStyle), locale.utf8().c_str(), u"UTC", 3, nullptr, -1, &error));
    return U_SUCCESS(error) ? produced(udat_toPattern, format.get(), false) : Value();
}
// The text, and then each field with where it starts and ends.
static Value icuFormatDate(Argument locale, StringView zone, StringView pattern, double time)
{
    auto* format = cached<udat_close>(makeString(locale.text, ' ', zone, ' ', pattern), [&](UErrorCode* error) {
        String id = zoneForICU(zone);
        auto* made = udat_open(UDAT_PATTERN, UDAT_PATTERN, locale.utf8().c_str(), StringView(id).upconvertedCharacters(), id.length(), pattern.upconvertedCharacters(), pattern.length(), error);
        if (U_SUCCESS(*error))
            makeProleptic(udat_getCalendar(made));
        return made;
    });
    auto* fields = cached<ufieldpositer_close>(emptyString(), ufieldpositer_open);
    Vector<char16_t, 64> text;
    if (!format || !fields || U_FAILURE(callBufferProducingFunction(udat_formatForFields, format, time, text, fields)))
        return {};
    std::ranges::replace_if(text, [](char16_t c) { return c == 0x202f || c == 0x2009; }, u' ');
    List out { String(StringImpl::create8BitIfPossible(text.span())) };
    for (int32_t field, from, to; (field = ufieldpositer_next(fields, &from, &to)) >= 0;)
        out.insert(out.end(), { field, from, to });
    return out;
}
static Value icuFormatNumber(Argument locale, StringView skeleton, double x)
{
    auto* format = cached<unumf_close>(makeString(locale.text, ' ', skeleton), [&](UErrorCode* error) { return unumf_openForSkeletonAndLocale(skeleton.upconvertedCharacters(), skeleton.length(), locale.utf8().c_str(), error); });
    auto* result = cached<unumf_closeResult>(emptyString(), unumf_openResult);
    UErrorCode error = U_ZERO_ERROR;
    unumf_formatDouble(format, x, result, &error);
    return U_SUCCESS(error) ? produced(unumf_resultToString, result) : Value();
}
static Value icuFormatRelative(Argument locale, unsigned style, bool isNumeric, double x, unsigned unit)
{
    auto* format = cached<ureldatefmt_close>(makeString(locale.text, ' ', style), [&](UErrorCode* error) {
        // As in IntlRelativeTimeFormat, where -2 leaves it to the locale.
        constexpr std::pair<UNumberFormatAttribute, int32_t> attributes[] = { { UNUM_MIN_INTEGER_DIGITS, 1 }, { UNUM_MIN_FRACTION_DIGITS, 0 }, { UNUM_MAX_FRACTION_DIGITS, 3 },
            { UNUM_GROUPING_USED, 1 }, { UNUM_GROUPING_SIZE, -2 }, { UNUM_SECONDARY_GROUPING_SIZE, -2 }, { UNUM_MINIMUM_GROUPING_DIGITS, -2 } };
        auto* numbers = unum_open(UNUM_DECIMAL, nullptr, 0, locale.utf8().c_str(), nullptr, error);
        for (auto [attribute, value] : std::span(attributes, U_SUCCESS(*error) ? std::size(attributes) : 0))
            unum_setAttribute(numbers, attribute, value);
        return ureldatefmt_open(locale.utf8().c_str(), numbers, static_cast<UDateRelativeDateTimeFormatterStyle>(style % 3), UDISPCTX_CAPITALIZATION_FOR_STANDALONE, error);
    });
    return format ? produced(isNumeric ? ureldatefmt_formatNumeric : ureldatefmt_format, format, x, static_cast<URelativeDateTimeUnit>(unit % 8)) : Value();
}
// A NUL is between the items.
static Value icuFormatList(Argument locale, unsigned type, unsigned width, StringView items)
{
    auto* format = cached<ulistfmt_close>(makeString(locale.text, ' ', type, width), [&](UErrorCode* error) {
        return ulistfmt_openForType(locale.utf8().c_str(), static_cast<UListFormatterType>(type % 3), static_cast<UListFormatterWidth>(width % 3), error);
    });
    std::u16string text(items.upconvertedCharacters().get(), items.length());
    std::vector<const char16_t*> starts { text.c_str() };
    for (const char16_t& c : text) {
        if (!c)
            starts.push_back(&c + 1);
    }
    return format ? produced(ulistfmt_format, format, starts.data(), nullptr, starts.size()) : Value();
}
// Where each word or sentence ends. That is negative unless it is like a word.
static Value icuBreaks(StringView text, bool isWords)
{
    auto* iterator = cached<ubrk_close>(isWords ? "words"_s : "sentences"_s, [&](UErrorCode* error) { return ubrk_open(isWords ? UBRK_WORD : UBRK_SENTENCE, "en-US", nullptr, 0, error); });
    auto characters = text.upconvertedCharacters();
    UErrorCode error = U_ZERO_ERROR;
    if (!iterator || (ubrk_setText(iterator, characters, text.length(), &error), U_FAILURE(error)))
        return {};
    List ends;
    for (int32_t end; (end = ubrk_next(iterator)) > 0;)
        ends.emplace_back(ubrk_getRuleStatus(iterator) >= UBRK_WORD_NONE_LIMIT ? end : -end);
    return ends;
}
static String icuLowerCase(StringView text) { return text.toString().convertToLowercaseWithoutLocale(); }

static void bytesMask(Bytes bytes, Bytes mask)
{
    if (mask.size() != 4)
        return;
    uint32_t word = WTF::unalignedLoad<uint32_t>(mask.data());
    size_t whole = bytes.size() / 4;
    for (size_t n = 0; n < whole; n++)
        WTF::unalignedStore<uint32_t>(bytes.data() + 4 * n, WTF::unalignedLoad<uint32_t>(bytes.data() + 4 * n) ^ word);
    for (size_t n = 4 * whole; n < bytes.size(); n++)
        bytes[n] ^= mask[n & 3];
}

extern "C" void Bun__StaticTier__image(const uint8_t*, size_t, const char* settings, size_t, Value*, void (*)(Value*, uint32_t, uint32_t, const char*, size_t, const uint8_t*, size_t));
static Value imageRun(Bytes input, std::string settings)
{
    Value result;
    Bun__StaticTier__image(input.data(), input.size(), settings.data(), settings.size(), &result, [](Value* to, uint32_t width, uint32_t height, const char* name, size_t length, const uint8_t* bytes, size_t count) {
        if (count >= 1 << 29)
            return;
        List list { width, height, decode({ name, length }) };
        list.push_back(Buffer(std::span(bytes, count)));
        *to = std::move(list);
    });
    return result;
}

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(imageRun), STATIC_NATIVE(bytesMask),
        STATIC_NATIVE(textWidth), STATIC_NATIVE(textStrip), STATIC_NATIVE(textWrap), STATIC_NATIVE(textSlice),
        STATIC_NATIVE(bytesAreText), STATIC_NATIVE(bytesOrder), STATIC_NATIVE(quickHash), STATIC_NATIVE(semverCompare), STATIC_NATIVE(textDiff),
        STATIC_NATIVE(yamlTokens), STATIC_NATIVE(yamlNeedsQuotes), STATIC_NATIVE(windowsPath), STATIC_NATIVE(icuCanonicalLocale), STATIC_NATIVE(icuHasLocale),
        STATIC_NATIVE(icuZoneNamed), STATIC_NATIVE(icuHostZone), STATIC_NATIVE(icuZoneAt), STATIC_NATIVE(icuDatePattern), STATIC_NATIVE(icuFormatDate),
        STATIC_NATIVE(icuFormatNumber), STATIC_NATIVE(icuFormatRelative), STATIC_NATIVE(icuFormatList), STATIC_NATIVE(icuBreaks), STATIC_NATIVE(icuLowerCase) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Utilities

#endif
