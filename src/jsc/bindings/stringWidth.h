#pragma once

#include "root.h"
#include <algorithm>
#include <span>

namespace Bun {

// `Bun.stringWidth(input, { countAnsiEscapeCodes, ambiguousIsNarrow })`
JSC_DECLARE_HOST_FUNCTION(jsFunctionBunStringWidth);

namespace StringWidth {

// Fields of the packed classification byte of a codepoint (the banner of stringWidthTables.h has the layout).
static constexpr uint8_t kFusedClassMask = 0x1F;
static constexpr uint8_t kFusedWidthShift = 5;
static constexpr uint8_t kFusedWidthMask = 0x3;
static constexpr uint8_t kFusedWidthAmbiguous = 3;
static constexpr uint8_t kFusedEmojiBit = 0x80;

// Packed classification byte of a codepoint (cp <= 0x10FFFF).
uint8_t classifyCodepoint(char32_t cp);

// Terminal column width from a packed classification byte.
static constexpr uint8_t widthFromFused(uint8_t packed, bool ambiguousAsWide)
{
    const uint8_t width = (packed >> kFusedWidthShift) & kFusedWidthMask;
    if (width == kFusedWidthAmbiguous)
        return ambiguousAsWide ? 2 : 1;
    return width;
}

// Grapheme break property, without Control, CR and LF. The ordinals must match stage 3 of stringWidthTables.h.
enum class GraphemeBreakClass : uint8_t {
    Other,
    Prepend,
    RegionalIndicator,
    SpacingMark,
    L,
    V,
    T,
    Lv,
    Lvt,
    Zwj,
    Zwnj,
    ExtendedPictographic,
    EmojiModifierBase,
    EmojiModifier,
    IndicConjunctBreakExtend,
    IndicConjunctBreakLinker,
    IndicConjunctBreakConsonant,
};
static constexpr size_t kGraphemeBreakClassCount = 17;
static_assert(kGraphemeBreakClassCount <= kFusedClassMask + 1);

static constexpr GraphemeBreakClass graphemeBreakClassFromFused(uint8_t packed)
{
    return static_cast<GraphemeBreakClass>(packed & kFusedClassMask);
}

// Terminal column width of a single codepoint (0, 1 or 2).
uint8_t visibleCodepointWidth(char32_t cp, bool ambiguousAsWide);

// Grapheme break test between two consecutive codepoints. `state` must be
// zero-initialized and carried between sequential calls.
bool graphemeBreak(char32_t cp1, char32_t cp2, uint8_t& state);

// The terminal width of one grapheme cluster. Leading Prepends (GB9b) add their own width, and the codepoint after them is the base.
struct GraphemeState {
    char32_t baseCp = 0;
    uint16_t nonEmojiWidth = 0; // accumulated width from the base on (of the Prepends while there is no base), saturates at 1023
    uint16_t prependWidth = 0; // accumulated width of the Prepends before the base
    uint8_t basePacked = 0; // classification byte of the base
    uint8_t baseWidth = 0; // width of the base (0, 1 or 2)
    bool joined = false; // a codepoint joined the base
    bool keycap = false;
    bool regionalIndicator = false;
    bool skinTone = false;
    bool zwj = false;
    bool vs15 = false;
    bool vs16 = false;

    static bool isRegionalIndicator(char32_t cp) { return cp >= 0x1F1E6 && cp <= 0x1F1FF; }
    static bool isSkinToneModifier(char32_t cp) { return cp >= 0x1F3FB && cp <= 0x1F3FF; }

    void reset(char32_t cp, uint8_t packed, bool ambiguousAsWide)
    {
        // Fast path for ASCII - no emoji complexity, simple width calculation
        if (cp < 0x80) {
            const uint8_t w = (cp >= 0x20 && cp < 0x7F) ? 1 : 0;
            *this = GraphemeState {};
            baseCp = cp;
            baseWidth = w;
            nonEmojiWidth = w;
            return;
        }
        resetFromPacked(cp, packed, ambiguousAsWide);
    }

    // reset() with no branch on ASCII, which mispredicts in mixed text. The widths are the same (asserted in stringWidth.cpp).
    void resetFromPacked(char32_t cp, uint8_t packed, bool ambiguousAsWide)
    {
        const uint8_t w = widthFromFused(packed, ambiguousAsWide);
        baseCp = cp;
        nonEmojiWidth = w;
        prependWidth = 0;
        basePacked = packed;
        baseWidth = w;
        joined = false;
        keycap = (cp == 0x20E3);
        regionalIndicator = isRegionalIndicator(cp);
        skinTone = isSkinToneModifier(cp);
        zwj = (cp == 0x200D);
        vs15 = false;
        vs16 = false;
    }

    void add(char32_t cp, uint8_t packed, bool ambiguousAsWide)
    {
        if (holdsOnlyPrepends()) [[unlikely]] {
            addToPrepends(cp, packed, ambiguousAsWide);
            return;
        }
        addAfterBase(cp, packed, ambiguousAsWide);
    }

    // add() for a caller that knows the cluster has a base.
    void addAfterBase(char32_t cp, uint8_t packed, bool ambiguousAsWide)
    {
        ASSERT(!holdsOnlyPrepends());
        joined = true;
        keycap = keycap || (cp == 0x20E3);
        regionalIndicator = regionalIndicator || isRegionalIndicator(cp);
        skinTone = skinTone || isSkinToneModifier(cp);
        zwj = zwj || (cp == 0x200D);
        vs15 = vs15 || (cp == 0xFE0E);
        vs16 = vs16 || (cp == 0xFE0F);

        // Zero-width codepoints contribute nothing here.
        const uint32_t newWidth = static_cast<uint32_t>(nonEmojiWidth) + widthFromFused(packed, ambiguousAsWide);
        nonEmojiWidth = static_cast<uint16_t>(std::min<uint32_t>(newWidth, 1023));
    }

    // True while the cluster holds only Prepends. A Prepend joins only after another Prepend, so the base decides.
    bool holdsOnlyPrepends() const { return graphemeBreakClassFromFused(basePacked) == GraphemeBreakClass::Prepend; }

    size_t width() const { return prependWidth + widthFromBase(); }

private:
    // Another Prepend adds to the one saturating width of the Prepends. Any other codepoint becomes the base.
    NEVER_INLINE void addToPrepends(char32_t cp, uint8_t packed, bool ambiguousAsWide)
    {
        if (graphemeBreakClassFromFused(packed) == GraphemeBreakClass::Prepend) {
            const uint32_t newWidth = static_cast<uint32_t>(nonEmojiWidth) + widthFromFused(packed, ambiguousAsWide);
            nonEmojiWidth = static_cast<uint16_t>(std::min<uint32_t>(newWidth, 1023));
            return;
        }
        const uint16_t prepends = nonEmojiWidth;
        reset(cp, packed, ambiguousAsWide);
        prependWidth = prepends;
    }

    size_t widthFromBase() const
    {
        // Regional indicator pair (flag emoji) → width 2
        if (regionalIndicator && joined)
            return 2;
        // Keycap sequence → width 2
        if (keycap)
            return 2;
        // Single regional indicator → width 1
        if (regionalIndicator)
            return 1;
        // Emoji with skin tone or ZWJ → width 2
        const bool emojiBase = basePacked & kFusedEmojiBit;
        if (emojiBase && (skinTone || zwj))
            return 2;

        // VS16 widens only an Emoji base ((c) and (R) have no emoji bit). Any other base keeps its own width under VS15/VS16.
        if (vs15 || vs16) {
            if (baseWidth == 2 || (vs16 && (emojiBase || baseCp == 0xA9 || baseCp == 0xAE)))
                return 2;
            return baseWidth;
        }

        return nonEmojiWidth;
    }
};

// Visible width of Latin-1 text, counting ANSI escape sequences as visible.
size_t visibleLatin1Width(std::span<const uint8_t> input);

// Visible width of Latin-1 text, treating ANSI escape sequences as zero-width.
size_t visibleLatin1WidthExcludeANSI(std::span<const uint8_t> input);

// Same as the pair above, with East Asian Ambiguous codepoints counted as wide.
size_t visibleLatin1WidthAmbiguousAsWide(std::span<const uint8_t> input);
size_t visibleLatin1WidthExcludeANSIAmbiguousAsWide(std::span<const uint8_t> input);

// Visible width of UTF-16 text (grapheme-cluster aware). `excludeAnsiColors`
// treats ANSI escape sequences as zero-width.
size_t visibleUTF16Width(std::span<const char16_t> input, bool excludeAnsiColors, bool ambiguousAsWide);

// Visible width of UTF-8 text, treating ANSI escape sequences as zero-width.
// Sums codepoint widths (no grapheme clustering) — used for console.table
// column sizing and the markdown ANSI renderer.
size_t visibleUTF8WidthExcludeANSI(std::span<const uint8_t> input);

// Byte index of the longest prefix of UTF-8 `input` whose visible width is
// <= `maxWidth`. ANSI escapes are zero-width and always included. Never
// splits a multi-byte codepoint.
size_t utf8IndexAtWidthExcludeANSI(std::span<const uint8_t> input, size_t maxWidth);

} // namespace StringWidth

} // namespace Bun
