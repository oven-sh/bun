// The parts of Bun's console that look at no value.
#include "Natives.h"
#include "escapeHTML.h"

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
    if (!WTF::isValidCapacityForVector<char16_t>(std::max(actual.length(), expected.length())))
        return {};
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

// False if there is nothing to escape, and undefined if there is no room.
static Value escapedHTML(StringView text)
{
    String escaped = escapeHTMLIfNeeded(text);
    return escaped.isNull() ? Value() : escaped.isEmpty() ? Value(false)
                                                          : Value(std::move(escaped));
}

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(consoleHasColors), STATIC_NATIVE(consoleFrames), STATIC_NATIVE(consoleDifference), STATIC_NATIVE(floatsAreEqual), STATIC_NATIVE(escapedHTML) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Console

#endif
