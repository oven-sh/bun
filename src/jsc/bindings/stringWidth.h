#pragma once

#include "root.h"
#include <span>

namespace Bun {

// `Bun.stringWidth(input, { countAnsiEscapeCodes, ambiguousIsNarrow })`
JSC_DECLARE_HOST_FUNCTION(jsFunctionBunStringWidth);

namespace StringWidth {

// Terminal column width of a single codepoint (0, 1 or 2).
uint8_t visibleCodepointWidth(char32_t cp, bool ambiguousAsWide);

// Grapheme break test between two consecutive codepoints. `state` must be
// zero-initialized and carried between sequential calls.
bool graphemeBreak(char32_t cp1, char32_t cp2, uint8_t& state);

// True when the codepoint renders as emoji presentation (UCHAR_EMOJI, with
// the same early-outs the width code uses).
bool isEmojiPresentation(char32_t cp);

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

// The first grapheme cluster of UTF-16 `text`, which starts with a codepoint,
// as visibleUTF16Width() walks it: its length in code units, with the escape
// sequences between its codepoints, and its width.
struct Cluster {
    size_t length;
    size_t width;
};
Cluster firstCluster(std::span<const char16_t> text, bool ambiguousAsWide);

// A grapheme cluster of one codepoint: its length in UTF-16 code units, and
// its width, which is visibleCodepointWidth().
struct CodepointCluster {
    uint8_t length;
    uint8_t width;
};

// Measures the grapheme clusters at the start of UTF-16 `text` for as long as
// each is one codepoint that no neighbour can join in visibleUTF16Width(). It
// also stops at an escape sequence and when `clusters` is full. Returns how
// many it measured: 0 where the first cluster takes firstCluster().
size_t leadingCodepointClusters(std::span<const char16_t> text, std::span<CodepointCluster> clusters, bool ambiguousAsWide);

// Visible width of UTF-8 text (grapheme-cluster aware: the width
// visibleUTF16Width() gives the same text), treating ANSI escape sequences as
// zero-width.
size_t visibleUTF8WidthExcludeANSI(std::span<const uint8_t> input);

// Byte index of the longest prefix of UTF-8 `input` whose visible width is
// <= `maxWidth`. ANSI escapes are zero-width and always included. Never
// splits a grapheme cluster.
size_t utf8IndexAtWidthExcludeANSI(std::span<const uint8_t> input, size_t maxWidth);

// The two functions above with every codepoint measured alone, as Node.js
// sizes a console.table cell. Never splits a multi-byte codepoint.
size_t visibleUTF8WidthPerCodePointExcludeANSI(std::span<const uint8_t> input);
size_t utf8IndexAtWidthPerCodePointExcludeANSI(std::span<const uint8_t> input, size_t maxWidth);

// Byte length of the first grapheme cluster of UTF-8 `input`, with the escape
// sequences around it. 0 only for empty input.
size_t utf8FirstClusterEndExcludeANSI(std::span<const uint8_t> input);

} // namespace StringWidth

} // namespace Bun
