// Text, hashes and formats from Bun's libraries, and ICU. Unless a comment says otherwise, undefined leaves the call to the engine.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include "StaticICU.h"
#include "sliceAnsi.h"
#include "stringWidth.h"
#include "stripANSI.h"
#include "wrapAnsi.h"
#include <JavaScriptCore/IntlObject.h>
#include <JavaScriptCore/JSGenericTypedArrayViewConstructor.h>
#include <unicode/ubrk.h>
#include <unicode/ucal.h>
#include <unicode/udat.h>
#include <unicode/udatpg.h>
#include <unicode/ulistformatter.h>
#include <unicode/unumberformatter.h>
#include <unicode/ureldatefmt.h>
#include <wtf/SIMDUTF.h>
#include <wtf/text/Base64.h>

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
void* Bun__StaticTier__parseDocument(size_t format, const Units&, bool hasAliases);
Document::Node Bun__StaticTier__nextNode(void*);
void Bun__StaticTier__freeDocument(void*);
void Bun__StaticTier__markdownToHTML(const Units&, uint32_t given, uint32_t on, const Sink&);
bool Bun__StaticTier__isNameInJSON5(const Units&);
bool Bun__StaticTier__globMatches(const Units& pattern, const Units& path);
bool Bun__StaticTier__needsQuotesInYAML(const Units&);
void Bun__StaticTier__windowsPath(uint32_t kind, const std::array<Units, 16>&, size_t count, const Sink&);
}

uint64_t quickHash(uint32_t kind, const Argument& input, uint64_t seed)
{
    StringView text = input.text;
    Units units = input.bytes.empty() ? unitsOf(text) : Units { input.bytes.data(), input.bytes.size() };
    Vector<char, 512> encoded;
    std::string repaired;
    if (!text.is8Bit() || !text.containsOnlyASCII()) {
        if (!encoded.tryGrow(3ul * text.length()))
            return Bun__StaticTier__hash(kind, unitsOf(input.utf8()), seed);
        char* out = encoded.mutableSpan().data();
        size_t length = text.is8Bit() ? simdutf::convert_latin1_to_utf8(static_cast<const char*>(units.data), units.length, out) : simdutf::convert_utf16_to_utf8(text.span16().data(), units.length, out);
        units = length ? Units { out, length } : unitsOf(repaired = input.utf8());
    }
    return Bun__StaticTier__hash(kind, units, seed);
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
static void runParser(size_t length, auto parse)
{
    if (length < 1 << 20 || !Memory::runtime) [[likely]]
        onThreadStack(parse);
    else
        Memory::runtime->runParser(length, [&] { onThreadStack(parse); });
}
static std::string documentOf(const Argument& input)
{
    auto& text = input.text;
    if (text.length() < 256)
        return input.utf8();
    auto* narrow = text.is8Bit() ? reinterpret_cast<const char*>(text.span8().data()) : nullptr;
    if (!narrow && !simdutf::validate_utf16(text.span16().data(), text.length()))
        return input.utf8();
    std::string out(narrow ? simdutf::utf8_length_from_latin1(narrow, text.length()) : simdutf::utf8_length_from_utf16(text.span16().data(), text.length()), 0);
    out.resize(narrow ? simdutf::convert_latin1_to_utf8(narrow, text.length(), out.data()) : simdutf::convert_utf16_to_utf8(text.span16().data(), text.length(), out.data()));
    return out;
}
Document::Document(size_t format, const Argument& input)
{
    constexpr size_t yaml = 0, xml = 4;
    Units text = input.text.length() && (format == xml || (input.text.is8Bit() && input.text.containsOnlyASCII())) ? unitsOf(input.text) : unitsOf(m_copy = documentOf(input));
    hasAliases = format == yaml && memchr(text.data, '*', text.length);
    if (text.length <= INT32_MAX)
        runParser(text.length, [&] { m_tree = Bun__StaticTier__parseDocument(format, text, hasAliases); });
}
Document::~Document()
{
    if (m_tree)
        Bun__StaticTier__freeDocument(m_tree);
}
Document::Node Document::next() { return m_tree ? Bun__StaticTier__nextNode(m_tree) : Node {}; }
static bool yamlNeedsQuotes(StringView text) { return Bun__StaticTier__needsQuotesInYAML(unitsOf(text)); }
static List markdownToHTML(std::string text, uint32_t given, uint32_t on)
{
    List out;
    runParser(text.size(), [&] { Bun__StaticTier__markdownToHTML(unitsOf(text), given, on, { &out }); });
    return out;
}
static bool json5IsName(StringView text) { return Bun__StaticTier__isNameInJSON5(unitsOf(text)); }
static bool globMatches(Bytes pattern, const Argument& path)
{
    bool isAscii = path.text.is8Bit() && path.text.containsOnlyASCII();
    return Bun__StaticTier__globMatches(pattern.empty() ? Units() : Units { pattern.data(), pattern.size() }, isAscii ? unitsOf(path.text) : unitsOf(path.utf8()));
}
// Where the value at the start ends. If there is none, the complement of how far JavaScriptCore reads before it gives up.
template<typename Unit> static int64_t endOfValue(std::span<const Unit> text)
{
    size_t at = 0;
    auto peek = [&](size_t n = 0) -> char16_t { return at + n < text.size() ? text[at + n] : 0; };
    auto isOneOf = [](char16_t c, std::string_view list) { return c < 128 && std::ranges::find(list, c) != list.end(); };
    auto take = [&](std::string_view word) { return text.size() - at >= word.size() && std::ranges::equal(word, text.subspan(at, word.size())) && (at += word.size()); };
    auto skip = [&](auto test) {
        while (test(peek()))
            at++;
    };
    auto isDigit = [](char16_t c) { return isASCIIDigit(c); };
    // A mark, a quote for a string, '0' for another scalar, and 0 for anything else.
    auto next = [&]() -> char {
        skip([](char16_t c) { return c == ' ' || c == '\n' || c == '\r' || c == '\t'; });
        char16_t c = peek();
        if (c == '"') {
            for (at++;;) {
                skip([](char16_t c) { return c >= ' ' && c != '"' && c != '\\'; });
                if (peek() != '\\')
                    return peek() == '"' ? (at++, '"') : 0;
                if (isOneOf(peek(1), "\"\\/bfnrt"))
                    at += 2;
                else if (peek(1) == 'u' && isASCIIHexDigit(peek(2)) && isASCIIHexDigit(peek(3)) && isASCIIHexDigit(peek(4)) && isASCIIHexDigit(peek(5)))
                    at += 6;
                else
                    return at += at + 1 == text.size(), 0;
            }
        }
        if (c == ',' || c == ':' || c == '[' || c == ']' || c == '{' || c == '}')
            return at++, c;
        if (at += c == '-'; isDigit(peek())) {
            if (!take("0"))
                skip(isDigit);
            if (take(".")) {
                if (!isDigit(peek()))
                    return 0;
                skip(isDigit);
            }
            if (size_t n = 1 + isOneOf(peek(1), "+-"); isOneOf(peek(), "eE") && isDigit(peek(n)))
                at += n, skip(isDigit);
            return '0';
        }
        if (c == '-')
            return 0;
        if (take("true") || take("false") || take("null"))
            return '0';
        isOneOf(c, ".()=;") ? void(at++) : skip([](char16_t c) { return isASCIIAlphanumeric(c) || c == '_' || c == '$'; });
        return 0;
    };
    std::string closers;
    constexpr char value = 'v';
    for (char wanted = value, mayClose = false;;) {
        char token = next();
        if (bool closes = std::exchange(mayClose, false) && token == closers.back(); closes || (wanted == value && (token == '0' || token == '"'))) {
            if (closes)
                closers.pop_back();
            if (closers.empty())
                return at;
            wanted = ',', mayClose = true;
        } else if (token == wanted)
            wanted = token == '"' ? ':' : (token == ',' && closers.back() == '}' ? '"' : value);
        else if (wanted != value || (token != '[' && token != '{'))
            return ~at;
        else
            closers += token == '[' ? ']' : '}', wanted = token == '[' ? value : '"', mayClose = true;
    }
}
static int64_t jsonEndOfValue(const Argument& source, size_t from)
{
    if (source.text.is8Bit()) {
        std::span<const uint8_t> bytes = source.text.isNull() ? source.bytes : byteCast<uint8_t>(source.text.span8());
        return endOfValue(bytes.subspan(std::min(from, bytes.size())));
    }
    return endOfValue(source.text.span16().subspan(std::min<size_t>(from, source.text.length())));
}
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
    Vector<char16_t, 32> name, canonical;
    auto canonicalize = [&] { return U_SUCCESS(callBufferProducingFunction(ucal_getCanonicalTimeZoneID, name.span().data(), name.size(), canonical, nullptr)); };
    // As in set_time_zone_from_env, a valid TZ comes before what ICU makes of it.
    name.append(byteCast<Latin1Character>(unsafeSpan(getenv("TZ") ?: "")));
    bool isValid = (startICU(), canonicalize());
    if (!isValid) {
        name.clear();
        canonical.clear();
        if (U_FAILURE(callBufferProducingFunction(ucal_getHostTimeZone, name)))
            return {};
        isValid = canonicalize();
    }
    String primary = JSC::toPrimaryIanaTimeZoneIdentifier(name.span());
    // This saves making the table of zones, which lacks mere offsets and the zones of System V.
    if (StringView id = canonical.span(); isValid && id != "Etc/Unknown"_s && !id.startsWith("GMT"_s) && !id.startsWith("SystemV/"_s))
        return primary;
    // As in retrieveTimeZoneInformation. Unlike ICU, the table ignores the case, and an alias that only it finds stays one.
    auto found = JSC::intlAvailableNamedTimeZone(primary);
    return found ? String(found->identifier) : String("UTC"_s);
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
    auto* calendar = cached<ucal_close>({ zone }, [&](UErrorCode* error) {
        String id = zoneForICU(zone);
        return ucal_open(StringView(id).upconvertedCharacters(), id.length(), "", UCAL_DEFAULT, error);
    });
    UErrorCode error = U_ZERO_ERROR;
    int32_t standard = 0, summer = 0;
    // The engine knows the language that native code has chosen.
    if (!calendar || (wantsName && strcmp(setlocale(LC_CTYPE, nullptr), "C")))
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
static Value icuFormatDate(Argument locale, StringView zone, StringView pattern, double time, bool isOnlyText)
{
    auto* format = cached<udat_close>({ locale.text, zone, pattern }, [&](UErrorCode* error) {
        String id = zoneForICU(zone);
        auto* made = udat_open(UDAT_PATTERN, UDAT_PATTERN, locale.utf8().c_str(), StringView(id).upconvertedCharacters(), id.length(), pattern.upconvertedCharacters(), pattern.length(), error);
        if (U_SUCCESS(*error))
            makeProleptic(udat_getCalendar(made));
        return made;
    });
    static auto* fields = cached<ufieldpositer_close>(emptyString(), ufieldpositer_open);
    Vector<char16_t, 64> text;
    if (!format || !fields || U_FAILURE(isOnlyText ? callBufferProducingFunction(udat_format, format, time, text, nullptr) : callBufferProducingFunction(udat_formatForFields, format, time, text, fields)))
        return {};
    std::ranges::replace_if(text, [](char16_t c) { return c == 0x202f || c == 0x2009; }, u' ');
    String whole = StringImpl::create8BitIfPossible(text.span());
    if (isOnlyText)
        return whole;
    List out;
    out.reserve(32);
    out.emplace_back(std::move(whole));
    for (int32_t field, from, to; (field = ufieldpositer_next(fields, &from, &to)) >= 0;) {
        for (int32_t number : { field, from, to })
            out.emplace_back(number);
    }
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
    if (!WTF::isValidCapacityForVector<char16_t>(2ul * items.length()))
        return {};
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
    if (text.is8Bit() && !WTF::isValidCapacityForVector<char16_t>(text.length()))
        return {};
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

// What Uint8Array's own functions call. Undefined and -1 mean that the text is invalid, and what came before that is written.
static auto decodeBase64(Bytes out, StringView text, bool isURL, uint8_t lastChunk, WTF::OutputSizeIsMaxLength isBounded)
{
    auto handling = std::min(static_cast<WTF::LastChunkHandling>(lastChunk), WTF::LastChunkHandling::StopBeforePartial);
    auto [fails, read, written] = WTF::fromBase64(text, out, isURL ? WTF::Alphabet::Base64URL : WTF::Alphabet::Base64, handling, isBounded);
    return std::tuple(fails == WTF::FromBase64ShouldThrowError::No, read, written);
}
static Value setFromBase64(Bytes out, StringView text, bool isURL, uint8_t lastChunk)
{
    auto [isValid, read, written] = decodeBase64(out, text, isURL, lastChunk, WTF::OutputSizeIsMaxLength::Yes);
    return isValid ? Value(List { read, written }) : Value();
}
static Value bytesFromBase64(StringView text, bool isURL, uint8_t lastChunk)
{
    Buffer out(WTF::maxLengthFromBase64(text));
    auto [isValid, read, written] = decodeBase64(out.mutableSpan(), text, isURL, lastChunk, WTF::OutputSizeIsMaxLength::No);
    if (!isValid)
        return {};
    out.shrink(written);
    return out;
}
static double setFromHex(Bytes out, StringView text)
{
    size_t count = std::min<size_t>(text.length() / 2, out.size());
    auto decode = [&](auto digits) { return JSC::decodeHex(digits.first(2 * count), out.first(count)); };
    return (text.is8Bit() ? decode(text.span8()) : decode(text.span16())) == notFound ? count : -1.0;
}

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(setFromBase64), STATIC_NATIVE(bytesFromBase64), STATIC_NATIVE(setFromHex), STATIC_NATIVE(imageRun), STATIC_NATIVE(bytesMask),
        STATIC_NATIVE(textWidth), STATIC_NATIVE(textStrip), STATIC_NATIVE(textWrap), STATIC_NATIVE(textSlice),
        STATIC_NATIVE(bytesAreText), STATIC_NATIVE(bytesOrder), STATIC_NATIVE(semverCompare), STATIC_NATIVE(textDiff),
        STATIC_NATIVE(markdownToHTML), STATIC_NATIVE(json5IsName), STATIC_NATIVE(jsonEndOfValue), STATIC_NATIVE(globMatches),
        STATIC_NATIVE(yamlNeedsQuotes), STATIC_NATIVE(windowsPath), STATIC_NATIVE(icuCanonicalLocale), STATIC_NATIVE(icuHasLocale),
        STATIC_NATIVE(icuZoneNamed), STATIC_NATIVE(icuHostZone), STATIC_NATIVE(icuZoneAt), STATIC_NATIVE(icuDatePattern), STATIC_NATIVE(icuFormatDate),
        STATIC_NATIVE(icuFormatNumber), STATIC_NATIVE(icuFormatRelative), STATIC_NATIVE(icuFormatList), STATIC_NATIVE(icuBreaks), STATIC_NATIVE(icuLowerCase) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Utilities

#endif
