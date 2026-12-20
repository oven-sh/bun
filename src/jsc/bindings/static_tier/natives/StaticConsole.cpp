// The parts of Bun's console that look at no value.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include <wtf/text/StringBuilder.h>

namespace Bun::StaticTier::Natives::Console {

template<typename T> struct Span {
    const T* start;
    size_t length;
};

// In src/runtime/cli/static_tier_console.rs.
extern "C" {
bool Bun__StaticTier__hasColors(bool isStandardError);
void Bun__StaticTier__printFrames(const StringView& stack, bool hasColors, String*, void (*)(String*, const char*, size_t));
void Bun__StaticTier__printDifference(const Span<char16_t> (&texts)[2], const Span<char> (&colors)[4], bool byLines, bool ignoresCommas, Value*, void (*)(Value*, const char16_t*, size_t, bool));
}

static bool consoleHasColors(int fd) { return Bun__StaticTier__hasColors(fd == 2); }
// The lines that follow the message of an error with this "stack".
static String consoleFrames(StringView stack, bool hasColors)
{
    String lines;
    Bun__StaticTier__printFrames(stack, hasColors, &lines, [](String* to, const char* text, size_t length) { *to = decode({ text, length }); });
    return lines;
}
// For the message of a failed assertion: the text and whether lines were skipped. Undefined if it is too long.
static Value consoleDifference(StringView actual, StringView expected, bool byLines, bool ignoresCommas, std::string green, std::string red, std::string white, std::string blue)
{
    auto first = actual.upconvertedCharacters(), second = expected.upconvertedCharacters();
    auto spanOf = [](const std::string& color) { return Span<char> { color.data(), color.size() }; };
    Value result;
    Bun__StaticTier__printDifference({ { first, actual.length() }, { second, expected.length() } }, { spanOf(green), spanOf(red), spanOf(white), spanOf(blue) }, byLines, ignoresCommas, &result,
        [](Value* to, const char16_t* text, size_t length, bool hasSkipped) { *to = List { String(std::span(text, length)), hasSkipped }; });
    return result;
}

static bool floatsAreEqual(Bytes a, Bytes b, bool areDoubles)
{
    auto areEqualAs = [&]<typename T>(T) { return std::ranges::equal(spanReinterpretCast<const T>(a), spanReinterpretCast<const T>(b)); };
    return areDoubles ? areEqualAs(0.0) : areEqualAs(0.0f);
}

// In highway_strings.cpp.
extern "C" size_t highway_index_of_html_escape_char8(const uint8_t*, size_t);
extern "C" size_t highway_index_of_html_escape_char16(const uint16_t*, size_t);
// Undefined if there is nothing to escape.
static Value escapedHTML(StringView text)
{
    StringBuilder out;
    while (true) {
        size_t at = text.is8Bit() ? highway_index_of_html_escape_char8(static_cast<const uint8_t*>(text.rawCharacters()), text.length())
                                  : highway_index_of_html_escape_char16(static_cast<const uint16_t*>(text.rawCharacters()), text.length());
        if (at == text.length())
            return out.isEmpty() ? Value() : (out.append(text), Value(String(out.toString())));
        constexpr ASCIILiteral entities[] = { "&quot;"_s, "&amp;"_s, "&#x27;"_s, "&lt;"_s, "&gt;"_s };
        out.append(text.left(at), entities[std::string_view("\"&'<>").find(text[at])]);
        text = text.substring(at + 1);
    }
}

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(consoleHasColors), STATIC_NATIVE(consoleFrames), STATIC_NATIVE(consoleDifference), STATIC_NATIVE(floatsAreEqual), STATIC_NATIVE(escapedHTML) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Console

#endif
