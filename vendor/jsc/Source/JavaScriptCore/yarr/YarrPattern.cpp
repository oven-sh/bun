/*
 * Copyright (C) 2009-2023 Apple Inc. All rights reserved.
 * Copyright (C) 2010 Peter Varga (pvarga@inf.u-szeged.hu), University of Szeged
 * Copyright (C) 2025 Tetsuharu Ohzeki <tetsuharu.ohzeki@gmail.com>.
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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN  IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE. 
 */

#include "config.h"
#include "YarrPattern.h"

#include "Options.h"
#include "Yarr.h"
#include "YarrBacktrackingAnalysis.h"
#include "YarrCanonicalize.h"
#include "YarrCharacterSetBits.h"
#include "YarrFirstFollowSets.h"
#include "YarrParser.h"
#include <array>
#include <limits>
#include <wtf/BitSet.h>
#include <wtf/DataLog.h>
#include <wtf/HashSet.h>
#include <wtf/Hasher.h>
#include <wtf/Lock.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/StackCheck.h>
#include <wtf/TriState.h>
#include <wtf/Vector.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::Yarr {

#include "RegExpJitTables.h"

class CharacterClassConstructor {
public:
    CharacterClassConstructor(bool isCaseInsensitive, CompileMode compileMode)
        : m_isCaseInsensitive(isCaseInsensitive)
        , m_anyCharacter(false)
        , m_mayContainStrings(false)
        , m_invertedStrings(false)
        , m_compileMode(compileMode)
        , m_characterWidths(CharacterClassWidths::Unknown)
    {
    }
    
    void reset()
    {
        m_strings.clear();
        m_matches8.clear();
        m_ranges8.clear();
        m_matches32.clear();
        m_ranges32.clear();
        m_setOp = CharacterClassSetOp::Default;
        m_anyCharacter = false;
        m_mayContainStrings = false;
        m_invertedStrings = false;
        m_characterWidths = CharacterClassWidths::Unknown;
    }

    size_t size() const
    {
        return m_matches8.size() + m_ranges8.size() + m_matches32.size() + m_ranges32.size();
    }

    // Adds the characters of `characterClass` that `excluded` doesn't have, in time proportional to size(). A set operation
    // goes through every code point of both sets: a million steps for [\S].
    void appendDifference(const CharacterClass& characterClass, const CharacterClassConstructor& excluded)
    {
        ASSERT(m_setOp == CharacterClassSetOp::Default);
        ASSERT(!m_isCaseInsensitive);

        // Matches and ranges are each in order. This gives both, by where they begin.
        auto forEachInOrder = [](const Vector<char32_t>& matches, const Vector<CharacterRange>& ranges, auto&& functor) {
            size_t matchesIndex = 0;
            size_t rangesIndex = 0;
            while (matchesIndex < matches.size() || rangesIndex < ranges.size()) {
                if (rangesIndex == ranges.size() || (matchesIndex < matches.size() && matches[matchesIndex] < ranges[rangesIndex].begin)) {
                    functor(matches[matchesIndex], matches[matchesIndex]);
                    ++matchesIndex;
                } else {
                    functor(ranges[rangesIndex].begin, ranges[rangesIndex].end);
                    ++rangesIndex;
                }
            }
        };

        auto appendDifferenceOfTables = [&](const Vector<char32_t>& matches, const Vector<CharacterRange>& ranges,
            const Vector<char32_t>& excludedMatches, const Vector<CharacterRange>& excludedRanges,
            Vector<char32_t>& destMatches, Vector<CharacterRange>& destRanges) {

            // `excluded` isn't coalesced, so a match can be inside a range.
            Vector<CharacterRange> holes;
            forEachInOrder(excludedMatches, excludedRanges, [&](char32_t begin, char32_t end) {
                if (!holes.isEmpty() && begin <= holes.last().end)
                    holes.last().end = std::max(holes.last().end, end);
                else
                    holes.append(CharacterRange(begin, end));
            });

            auto add = [&](char32_t begin, char32_t end) {
                if (begin == end)
                    addSorted(destMatches, begin);
                else
                    addSortedRange(destRanges, begin, end);
            };

            size_t firstHole = 0;
            forEachInOrder(matches, ranges, [&](char32_t begin, char32_t end) {
                while (firstHole < holes.size() && holes[firstHole].end < begin)
                    ++firstHole;
                char32_t next = begin;
                for (size_t i = firstHole; i < holes.size() && holes[i].begin <= end; ++i) {
                    if (holes[i].begin > next)
                        add(next, holes[i].begin - 1);
                    next = std::max<char32_t>(next, holes[i].end + 1);
                }
                if (next <= end)
                    add(next, end);
            });
        };

        appendDifferenceOfTables(characterClass.m_matches8, characterClass.m_ranges8, excluded.m_matches8, excluded.m_ranges8, m_matches8, m_ranges8);
        appendDifferenceOfTables(characterClass.m_matches32, characterClass.m_ranges32, excluded.m_matches32, excluded.m_ranges32, m_matches32, m_ranges32);
    }

    NODELETE void combiningSetOp(CharacterClassSetOp setOp)
    {
        ASSERT(m_setOp == CharacterClassSetOp::Default || m_setOp == setOp);
        m_setOp = setOp;
    }

    void append(const CharacterClass* other)
    {
        if (m_setOp != CharacterClassSetOp::Default) {
            performSetOpWith(other);
            return;
        }

        if (!other->m_strings.isEmpty())
            performSetOpWithStrings(other->m_strings); // a union here: keeps m_strings sorted and repeat-free, as the set operations expect
        for (size_t i = 0; i < other->m_matches8.size(); ++i)
            addSorted(m_matches8, other->m_matches8[i]);
        for (size_t i = 0; i < other->m_ranges8.size(); ++i)
            addSortedRange(m_ranges8, other->m_ranges8[i].begin, other->m_ranges8[i].end);
        for (size_t i = 0; i < other->m_matches32.size(); ++i)
            addSorted(m_matches32, other->m_matches32[i]);
        for (size_t i = 0; i < other->m_ranges32.size(); ++i)
            addSortedRange(m_ranges32, other->m_ranges32[i].begin, other->m_ranges32[i].end);
    }

    void appendInverted(const CharacterClass* other)
    {
        auto addSortedInverted = [&](char32_t min, char32_t max,
            const Vector<char32_t>& srcMatches, const Vector<CharacterRange>& srcRanges,
            Vector<char32_t>& destMatches, Vector<CharacterRange>& destRanges) {

            auto addSortedMatchOrRange = [&](char32_t lo, char32_t hiPlusOne) {
                if (lo < hiPlusOne) {
                    if (lo + 1 == hiPlusOne)
                        addSorted(destMatches, lo);
                    else
                        addSortedRange(destRanges, lo, hiPlusOne - 1);
                }
            };

            char32_t lo = min;
            size_t matchesIndex = 0;
            size_t rangesIndex = 0;
            bool matchesRemaining = matchesIndex < srcMatches.size();
            bool rangesRemaining = rangesIndex < srcRanges.size();

            if (!matchesRemaining && !rangesRemaining) {
                addSortedMatchOrRange(min, max + 1);
                return;
            }

            while (matchesRemaining || rangesRemaining) {
                char32_t hiPlusOne;
                char32_t nextLo;

                if (matchesRemaining
                    && (!rangesRemaining || srcMatches[matchesIndex] < srcRanges[rangesIndex].begin)) {
                    hiPlusOne = srcMatches[matchesIndex];
                    nextLo = hiPlusOne + 1;
                    ++matchesIndex;
                    matchesRemaining = matchesIndex < srcMatches.size();
                } else {
                    hiPlusOne = srcRanges[rangesIndex].begin;
                    nextLo = srcRanges[rangesIndex].end + 1;
                    ++rangesIndex;
                    rangesRemaining = rangesIndex < srcRanges.size();
                }

                addSortedMatchOrRange(lo, hiPlusOne);

                lo = nextLo;
            }

            addSortedMatchOrRange(lo, max + 1);
        };

        if (other->hasStrings()) {
            m_mayContainStrings = true;
            m_invertedStrings = true;
        }

        if (m_setOp != CharacterClassSetOp::Default) {
            // The complement has no strings, so the pending operation has to be applied to the accumulated
            // strings as well (an intersection drops them all, a subtraction keeps them): materialize it and
            // go through append(), which applies m_setOp to both the characters and the strings.
            CharacterClass inverted;
            addSortedInverted(0, 0xff, other->m_matches8, other->m_ranges8, inverted.m_matches8, inverted.m_ranges8);
            addSortedInverted(0x100, UCHAR_MAX_VALUE, other->m_matches32, other->m_ranges32, inverted.m_matches32, inverted.m_ranges32);
            append(&inverted);
            return;
        }

        addSortedInverted(0, 0xff, other->m_matches8, other->m_ranges8, m_matches8, m_ranges8);
        addSortedInverted(0x100, UCHAR_MAX_VALUE, other->m_matches32, other->m_ranges32, m_matches32, m_ranges32);
    }

    void putChar(char32_t ch)
    {
        if (!isUnionSetOp())
            return putCharNonUnion(ch);

        if (!m_isCaseInsensitive) {
            addSorted(ch);
            return;
        }

        if (m_compileMode == CompileMode::Legacy) {
            if (isASCII(ch)) {
                // Handle ASCII cases.
                if (isASCIIAlpha(ch)) {
                    addSorted(m_matches8, toASCIIUpper(ch));
                    addSorted(m_matches8, toASCIILower(ch));
                } else
                    addSorted(m_matches8, ch);
                return;
            }

            ASSERT(U_IS_BMP(ch));
            char16_t ucs2Ch = static_cast<char16_t>(ch);
            const CanonicalizationRange* info = ucs2CanonicalRangeInfoFor(ucs2Ch);
            if (info->type == CanonicalizeUnique)
                addSorted(ucs2Ch);
            else
                putUCS2IgnoreCase(ucs2Ch, info);
            return;
        }

        // Add multiple matches, if necessary.
        const CanonicalizationRange* info = unicodeCanonicalRangeInfoFor(ch);
        if (info->type == CanonicalizeUnique)
            addSorted(ch);
        else
            putUnicodeIgnoreCase(ch, info);
    }

    void putCharNonUnion(char32_t ch)
    {
        ASSERT(m_compileMode == CompileMode::UnicodeSets);

        Vector<char32_t> matches8;
        Vector<char32_t> matches32;
        Vector<CharacterRange> emptyRanges;

        if (m_setOp == CharacterClassSetOp::Intersection)
            m_strings.clear();

        auto addChar = [&] (char32_t ch) {
            if (isLatin1(ch))
                matches8.append(ch);
            else
                matches32.append(ch);
        };

        auto performOp = [&] () {
            performSetOpWithMatches(matches8, emptyRanges, matches32, emptyRanges);
        };

        if (!m_isCaseInsensitive) {
            addChar(ch);
            performOp();
            return;
        }

        // Add multiple matches, if necessary.
        const CanonicalizationRange* info = unicodeCanonicalRangeInfoFor(ch);
        if (info->type == CanonicalizeUnique)
            addChar(ch);
        else {
            if (info->type == CanonicalizeSet) {
                for (auto* set = unicodeCanonicalCharacterSetInfo(info->value); (ch = *set); ++set)
                    addChar(ch);
            } else {
                char32_t canonicalChar = getCanonicalPair(info, ch);
                addChar(std::min(ch, canonicalChar));
                addChar(std::max(ch, canonicalChar));
            }
        }

        performOp();
    }

    void putUCS2IgnoreCase(char16_t ch, const CanonicalizationRange* info)
    {
        ASSERT(m_compileMode == CompileMode::Legacy);
        ASSERT(ch >= info->begin && ch <= info->end);
        ASSERT(info->type != CanonicalizeUnique);
        if (info->type == CanonicalizeSet) {
            for (auto* set = ucs2CanonicalCharacterSetInfo(info->value); *set; ++set)
                addSorted(*set);
        } else {
            addSorted(ch);
            addSorted(getCanonicalPair(info, ch));
        }
    }

    void putUnicodeIgnoreCase(char32_t ch, const CanonicalizationRange* info)
    {
        ASSERT(m_compileMode != CompileMode::Legacy);
        ASSERT(ch >= info->begin && ch <= info->end);
        ASSERT(info->type != CanonicalizeUnique);
        if (info->type == CanonicalizeSet) {
            for (auto* set = unicodeCanonicalCharacterSetInfo(info->value); *set; ++set)
                addSorted(*set);
        } else {
            addSorted(ch);
            addSorted(getCanonicalPair(info, ch));
        }
    }

    void putUCS2Range(char16_t lo, char16_t hi)
    {
        ASSERT(m_compileMode == CompileMode::Legacy);
        ASSERT(lo <= hi);

        // The ASCII case-folding fast path is only valid in UCS2 canonical mode. In Unicode
        // canonical mode, U+212A and U+017F canonicalize into ASCII 'k' and 's', so ASCII
        // ranges must go through the canonicalization table below.
        // This is ASCII-case-folding fast path. So intentionally using isASCII (not isLatin1).
        if (isASCII(lo)) {
            char asciiLo = lo;
            char asciiHi = std::min<char16_t>(hi, 0x7f);
            addSortedRange(lo, asciiHi);

            if (m_isCaseInsensitive) {
                if ((asciiLo <= 'Z') && (asciiHi >= 'A'))
                    addSortedRange(std::max(asciiLo, 'A') + ('a' - 'A'), std::min(asciiHi, 'Z') + ('a' - 'A'));
                if ((asciiLo <= 'z') && (asciiHi >= 'a'))
                    addSortedRange(std::max(asciiLo, 'a') + ('A' - 'a'), std::min(asciiHi, 'z') + ('A' - 'a'));
            }
        }
        if (isASCII(hi))
            return;

        lo = std::max<char16_t>(lo, 0x80);
        addSortedRange(lo, hi);

        if (!m_isCaseInsensitive)
            return;

        addCanonicalizedRange(lo, hi, ucs2CanonicalRangeInfoFor(lo), ucs2CharacterSetInfo);
    }

    void putUnicodeRange(char32_t lo, char32_t hi)
    {
        ASSERT(m_compileMode != CompileMode::Legacy);
        ASSERT(lo <= hi);
        ASSERT(hi <= UCHAR_MAX_VALUE);

        addSortedRange(lo, hi);

        if (!m_isCaseInsensitive)
            return;

        addCanonicalizedRange(lo, hi, unicodeCanonicalRangeInfoFor(lo), unicodeCharacterSetInfo);
    }

    void putRange(char32_t lo, char32_t hi)
    {
        if (m_compileMode == CompileMode::Legacy) {
            ASSERT(lo <= hi && U_IS_BMP(hi));
            putUCS2Range(static_cast<char16_t>(lo), static_cast<char16_t>(hi));
            return;
        }
        putUnicodeRange(lo, hi);
    }

    void atomClassStringDisjunction(Vector<Vector<char32_t>>& disjunctionStrings)
    {
        ASSERT(m_compileMode == CompileMode::UnicodeSets);

        Vector<Vector<char32_t>> utf32Strings;
        Vector<char32_t> matches8;
        Vector<char32_t> matches32;
        Vector<CharacterRange> emptyRanges;

        sort(disjunctionStrings);
        removeRepeatedElements(disjunctionStrings); // \q{ab|ab} is the set {"ab"}; the set-op merges assume no repeats

        auto addCh = [&](char32_t ch) {
            if (isLatin1(ch))
                matches8.append(ch);
            else
                matches32.append(ch);
        };

        for (auto string : disjunctionStrings) {
            if (string.size() == 1) {
                char32_t ch = string[0];
                if (!m_isCaseInsensitive) {
                    addCh(ch);
                    continue;
                }

                // Add multiple matches, if necessary.
                const CanonicalizationRange* info = unicodeCanonicalRangeInfoFor(ch);
                if (info->type == CanonicalizeUnique)
                    addCh(ch);
                else {
                    if (info->type == CanonicalizeSet) {
                        for (auto* set = unicodeCanonicalCharacterSetInfo(info->value); (ch = *set); ++set)
                            addCh(ch);
                    } else {
                        addCh(ch);
                        addCh(getCanonicalPair(info, ch));
                    }
                }
                continue;
            }

            utf32Strings.append(string);
        }

        performSetOpWithStrings(utf32Strings);
        performSetOpWithMatches(matches8, emptyRanges, matches32, emptyRanges);
    }

    void invertMatches()
    {
        if (!m_strings.isEmpty())
            m_invertedStrings = true;

        latin1Invert();
        nonLatin1Invert();
    }

    void performSetOpWith(CharacterClassConstructor* rhs)
    {
        performSetOpWithStrings(rhs->m_strings);
        performSetOpWithMatches(rhs->m_matches8, rhs->m_ranges8, rhs->m_matches32, rhs->m_ranges32);
    }

    void performSetOpWith(const CharacterClass* rhs)
    {
        performSetOpWithStrings(rhs->m_strings);
        performSetOpWithMatches(rhs->m_matches8, rhs->m_ranges8, rhs->m_matches32, rhs->m_ranges32);
    }

    void performSetOpWithStrings(const Vector<Vector<char32_t>>& utf32Strings)
    {
        if (m_compileMode != CompileMode::UnicodeSets)
            return;

        switch (m_setOp) {
        case CharacterClassSetOp::Default:
        case CharacterClassSetOp::Union:
            unionStrings(utf32Strings);
            break;

        case CharacterClassSetOp::Intersection:
            intersectionStrings(utf32Strings);
            break;

        case CharacterClassSetOp::Subtraction:
            subtractionStrings(utf32Strings);
            break;
        }
    }

    void performSetOpWithMatches(const Vector<char32_t>& rhsMatches8, const Vector<CharacterRange>& rhsRanges8, const Vector<char32_t>& rhsMatches32, const Vector<CharacterRange>& rhsRanges32)
    {
        if (m_compileMode != CompileMode::UnicodeSets)
            return;

        latin1Op(rhsMatches8, rhsRanges8);
        // Sort the incoming non-Latin-1 matches, since Unicode case folding canonicalization may cause
        // characters to be added to rhsMatches32 out of code point order.
        Vector<char32_t> rhsSortedMatches32(rhsMatches32);
        std::ranges::sort(rhsSortedMatches32);

        nonLatin1OpSorted(rhsSortedMatches32, rhsRanges32);
    }

    NODELETE bool hasInvertedStrings()
    {
        return m_invertedStrings;
    }

    NODELETE static ALWAYS_INLINE int compareUTF32Strings(const Vector<char32_t>& a, const Vector<char32_t>& b)
    {
        // Longer strings before shorter.
        if (a.size() > b.size())
            return -1;

        if (a.size() < b.size())
            return 1;

        // Lexically sort for same length strings.
        for (unsigned i = 0; i < a.size(); ++i) {
            if (a[i] != b[i])
                return (a[i] < b[i]) ? -1 : 1;
        }

        return 0;
    }

    static void sort(Vector<Vector<char32_t>>& utf32Strings)
    {
        std::ranges::sort(utf32Strings, [](const auto& a, const auto& b) {
            return compareUTF32Strings(a, b) < 0;
        });
    }

    std::unique_ptr<CharacterClass> charClass()
    {
        coalesceTables();

        if (!m_strings.isEmpty())
            sort(m_strings);

        auto characterClass = makeUnique<CharacterClass>();

        characterClass->m_strings.swap(m_strings);
        characterClass->m_matches8.swap(m_matches8);
        characterClass->m_ranges8.swap(m_ranges8);
        characterClass->m_matches32.swap(m_matches32);
        characterClass->m_ranges32.swap(m_ranges32);
        characterClass->m_anyCharacter = anyCharacter();
        characterClass->m_characterWidths = computeCharacterWidths(*characterClass);

        buildLatin1TableIfBeneficial(*characterClass);

        m_anyCharacter = false;
        m_characterWidths = CharacterClassWidths::Unknown;

        return characterClass;
    }

    NODELETE void setIsCaseInsensitive(bool ignoreCase)
    {
        m_isCaseInsensitive = ignoreCase;
    }

    static void buildLatin1TableIfBeneficial(CharacterClass& characterClass)
    {
        if (!characterClass.m_strings.isEmpty() || characterClass.m_anyCharacter || characterClass.m_table)
            return;

        const auto& matches = characterClass.m_matches8;
        const auto& ranges = characterClass.m_ranges8;

        // A single range is already one subtract + one compare in the JIT, so a table would not help.
        unsigned entryCount = matches.size() + ranges.size();
        if (entryCount < 2)
            return;

        constexpr char32_t maxLatin1 = CharacterClass::latin1TableSize - 1;
        char32_t low = !ranges.isEmpty() ? ranges.first().begin : matches.first();
        char32_t high = !ranges.isEmpty() ? ranges.last().end : matches.last();
        if (!matches.isEmpty()) {
            low = std::min<char32_t>(low, matches.first());
            high = std::max<char32_t>(high, matches.last());
        }
        ASSERT_UNUSED(maxLatin1, low <= maxLatin1 && high <= maxLatin1);
        constexpr char32_t bitTestFootprint = 64;
        if (high - low < bitTestFootprint)
            return;

        auto table = makeUnique<CharacterClass::ByteTable>();
        for (auto match : matches) {
            ASSERT(match <= maxLatin1);
            table->data[match] = 1;
        }
        for (auto range : ranges) {
            ASSERT(range.end <= maxLatin1);
            for (char32_t ch = range.begin; ch <= range.end; ++ch)
                table->data[ch] = 1;
        }
        characterClass.m_latin1Table = WTF::move(table);
    }

private:
    // Should not be used directly - only via putUCS2Range() or putUnicodeRange().
    void addCanonicalizedRange(char32_t lo, char32_t hi, const CanonicalizationRange* info, const char32_t* const* characterSetInfo)
    {
        while (true) {
            // Handle the range [lo .. end]
            char32_t end = std::min<char32_t>(info->end, hi);

            switch (info->type) {
            case CanonicalizeUnique:
                // Nothing to do - no canonical equivalents.
                break;
            case CanonicalizeSet: {
                for (auto* set = characterSetInfo[info->value]; *set; ++set)
                    addSorted(*set);
                break;
            }
            case CanonicalizeRangeLo:
                addSortedRange(lo + info->value, end + info->value);
                break;
            case CanonicalizeRangeHi:
                addSortedRange(lo - info->value, end - info->value);
                break;
            case CanonicalizeAlternatingAligned:
                // Use addSortedRange since there is likely an abutting range to combine with.
                if (lo & 1)
                    addSortedRange(lo - 1, lo - 1);
                if (!(end & 1))
                    addSortedRange(end + 1, end + 1);
                break;
            case CanonicalizeAlternatingUnaligned:
                // Use addSortedRange since there is likely an abutting range to combine with.
                if (!(lo & 1))
                    addSortedRange(lo - 1, lo - 1);
                if (end & 1)
                    addSortedRange(end + 1, end + 1);
                break;
            }

            if (hi == end)
                return;

            ++info;
            lo = info->begin;
        }
    }

    void addSorted(char32_t ch)
    {
        addSorted(isLatin1(ch) ? m_matches8 : m_matches32, ch);
    }

    void addSorted(Vector<char32_t>& matches, char32_t ch)
    {
        unsigned pos = 0;
        unsigned range = matches.size();

        m_characterWidths |= (U_IS_BMP(ch) ? CharacterClassWidths::HasBMPChars : CharacterClassWidths::HasNonBMPChars);

        // binary chop, find position to insert char.
        while (range) {
            unsigned index = range >> 1;

            int val = matches[pos+index] - ch;
            if (!val)
                return;
            else if (val > 0) {
                if (val == 1) {
                    char32_t lo = ch;
                    char32_t hi = ch + 1;
                    matches.removeAt(pos + index);
                    if (pos + index > 0 && matches[pos + index - 1] == ch - 1) {
                        lo = ch - 1;
                        matches.removeAt(pos + index - 1);
                    }
                    addSortedRange(isLatin1(ch) ? m_ranges8 : m_ranges32, lo, hi);
                    return;
                }
                range = index;
            } else {
                if (val == -1) {
                    char32_t lo = ch - 1;
                    char32_t hi = ch;
                    matches.removeAt(pos + index);
                    if (pos + index + 1 < matches.size() && matches[pos + index + 1] == ch + 1) {
                        hi = ch + 1;
                        matches.removeAt(pos + index + 1);
                    }
                    addSortedRange(isLatin1(ch) ? m_ranges8 : m_ranges32, lo, hi);
                    return;
                }
                pos += (index+1);
                range -= (index+1);
            }
        }
        
        if (pos == matches.size())
            matches.append(ch);
        else
            matches.insert(pos, ch);
    }

    void addSortedRange(Vector<CharacterRange>& ranges, char32_t lo, char32_t hi)
    {
        if (U_IS_BMP(lo))
            m_characterWidths |= CharacterClassWidths::HasBMPChars;
        if (!U_IS_BMP(hi))
            m_characterWidths |= CharacterClassWidths::HasNonBMPChars;

        auto iter = std::lower_bound(ranges.begin(), ranges.end(), lo,
            [](const CharacterRange& range, char32_t value) {
                return static_cast<uint64_t>(range.end) + 1 < value;
            });
        if (iter == ranges.end()) {
            // CharacterRange comes after all existing ranges.
            ranges.append(CharacterRange(lo, hi));
            return;
        }

        ASSERT(lo <= (iter->end + 1));

        // does the new range fall before the current position in the array
        if (hi < iter->begin) {
            // Concatenate appending ranges.
            if (hi == (iter->begin - 1)) {
                iter->begin = lo;
                return;
            }
            ranges.insert(iter - ranges.begin(), CharacterRange(lo, hi));
            return;
        }

        // If the new range start at or before the end of the last range, then the overlap (if it starts one after the
        // end of the last range they concatenate, which is just as good.
        // found an intersect! we'll replace this entry in the array.
        iter->begin = std::min(iter->begin, lo);
        iter->end = std::max(iter->end, hi);
        mergeRangesFrom(ranges, iter - ranges.begin());
    }

    void addSortedRange(char32_t lo, char32_t hi)
    {
        if (lo == hi) {
            addSorted(lo);
            return;
        }

        if (isLatin1(lo)) {
            auto latin1Hi = std::min<char32_t>(hi, 0xff);
            if (lo == latin1Hi)
                addSorted(m_matches8, lo);
            else
                addSortedRange(m_ranges8, lo, latin1Hi);

            if (isLatin1(hi))
                return;
            lo = 0x100;
            if (lo == hi) {
                addSorted(m_matches32, hi);
                return;
            }
        }
        addSortedRange(m_ranges32, lo, hi);
    }

    void mergeRangesFrom(Vector<CharacterRange>& ranges, size_t index)
    {
        unsigned next = index + 1;

        // each iteration of the loop we will either remove something from the list, or break out of the loop.
        while (next < ranges.size()) {
            if (ranges[next].begin <= (ranges[index].end + 1)) {
                // the next entry now overlaps / concatenates with this one.
                ranges[index].end = std::max(ranges[index].end, ranges[next].end);
                ranges.removeAt(next);
            } else
                break;
        }
    }

    void unionStrings(const Vector<Vector<char32_t>>& rhsStrings)
    {
        // result should include strings in either the LHS or RHS
        Vector<Vector<char32_t>> result;
        size_t lhsIndex = 0;
        size_t rhsIndex = 0;

        while (lhsIndex < m_strings.size() && rhsIndex < rhsStrings.size()) {
            auto lhsString = m_strings[lhsIndex];
            auto rhsString = rhsStrings[rhsIndex];

            auto strCompare = compareUTF32Strings(lhsString, rhsString);
            if (strCompare <= 0) {
                result.append(lhsString);
                lhsIndex++;
                if (!strCompare)
                    rhsIndex++;
            } else {
                result.append(rhsString);
                rhsIndex++;
            }
        }

        // One of LHS or RHS has been exhausted, add the remaining strings.
        while (lhsIndex < m_strings.size())
            result.append(m_strings[lhsIndex++]);

        while (rhsIndex < rhsStrings.size())
            result.append(rhsStrings[rhsIndex++]);

        m_strings.swap(result);
        m_mayContainStrings = !m_strings.isEmpty();
    }

    void intersectionStrings(const Vector<Vector<char32_t>>& rhsStrings)
    {
        // result should include strings that are in both the LHS and RHS.
        Vector<Vector<char32_t>> result;
        size_t lhsIndex = 0;
        size_t rhsIndex = 0;

        while (lhsIndex < m_strings.size() && rhsIndex < rhsStrings.size()) {
            auto lhsString = m_strings[lhsIndex];
            auto rhsString = rhsStrings[rhsIndex];

            auto strCompare = compareUTF32Strings(lhsString, rhsString);
            if (!strCompare) {
                result.append(lhsString);
                lhsIndex++;
                rhsIndex++;
            } else if (strCompare < 0)
                lhsIndex++;
            else
                rhsIndex++;
        }

        m_strings.swap(result);
        m_mayContainStrings = !m_strings.isEmpty();
    }

    void subtractionStrings(const Vector<Vector<char32_t>>& rhsStrings)
    {
        // result should include strings in LHS that are not in RHS.
        Vector<Vector<char32_t>> result;
        size_t lhsIndex = 0;
        size_t rhsIndex = 0;

        while (lhsIndex < m_strings.size() && rhsIndex < rhsStrings.size()) {
            auto lhsString = m_strings[lhsIndex];
            auto rhsString = rhsStrings[rhsIndex];

            auto strCompare = compareUTF32Strings(lhsString, rhsString);
            if (!strCompare) {
                lhsIndex++;
                rhsIndex++;
            } else if (strCompare < 0) {
                result.append(lhsString);
                lhsIndex++;
            } else
                rhsIndex++;
        }

        // Add any remaining LHS strings.
        while (lhsIndex < m_strings.size())
            result.append(m_strings[lhsIndex++]);

        m_strings.swap(result);
        m_mayContainStrings = !m_strings.isEmpty();
    }

    void latin1Op(const Vector<char32_t>& rhsMatches, const Vector<CharacterRange>& rhsRanges)
    {
        Vector<char32_t> resultMatches;
        Vector<CharacterRange> resultRanges;
        WTF::BitSet<0x100> lhsLatin1BitSet;
        WTF::BitSet<0x100> rhsLatin1BitSet;

        for (auto match : m_matches8)
            lhsLatin1BitSet.set(match);

        for (auto range : m_ranges8) {
            for (char32_t ch = range.begin; ch <= range.end; ch++)
                lhsLatin1BitSet.set(ch);
        }

        for (auto match : rhsMatches)
            rhsLatin1BitSet.set(match);

        for (auto range : rhsRanges) {
            for (char32_t ch = range.begin; ch <= range.end; ch++)
                rhsLatin1BitSet.set(ch);
        }

        switch (m_setOp) {
        case CharacterClassSetOp::Default:
        case CharacterClassSetOp::Union:
            lhsLatin1BitSet.merge(rhsLatin1BitSet);
            break;

        case CharacterClassSetOp::Intersection:
            lhsLatin1BitSet.filter(rhsLatin1BitSet);
            break;

        case CharacterClassSetOp::Subtraction:
            lhsLatin1BitSet.exclude(rhsLatin1BitSet);
            break;
        }

        bool firstCharUnset = true;
        char32_t lo = 0;
        char32_t hi = 0;

        auto addCharToResults = [&]() {
            if (lo == hi)
                resultMatches.append(lo);
            else
                resultRanges.append(CharacterRange(lo, hi));
        };

        for (auto setVal : lhsLatin1BitSet) {
            char32_t ch = setVal;
            if (firstCharUnset) {
                lo = hi = ch;
                firstCharUnset = false;
            } else {
                if (ch == hi + 1)
                    hi = ch;
                else {
                    addCharToResults();
                    lo = hi = ch;
                }
            }
        }

        if (!firstCharUnset)
            addCharToResults();

        m_matches8.swap(resultMatches);
        m_ranges8.swap(resultRanges);
    }

    void latin1Invert()
    {
        Vector<char32_t> resultMatches;
        Vector<CharacterRange> resultRanges;
        WTF::BitSet<0x100> latin1BitSet;

        for (auto match : m_matches8)
            latin1BitSet.set(match);

        for (auto range : m_ranges8) {
            for (char32_t ch = range.begin; ch <= range.end; ch++)
                latin1BitSet.set(ch);
        }

        latin1BitSet.invert();

        bool firstCharUnset = true;
        char32_t lo = 0;
        char32_t hi = 0;

        auto addCharToResults = [&]() {
            if (lo == hi)
                resultMatches.append(lo);
            else
                resultRanges.append(CharacterRange(lo, hi));
        };

        for (auto setVal : latin1BitSet) {
            char32_t ch = setVal;
            if (firstCharUnset) {
                lo = hi = ch;
                firstCharUnset = false;
            } else {
                if (ch == hi + 1)
                    hi = ch;
                else {
                    addCharToResults();
                    lo = hi = ch;
                }
            }
        }

        if (!firstCharUnset)
            addCharToResults();

        m_matches8.swap(resultMatches);
        m_ranges8.swap(resultRanges);
    }

    void nonLatin1OpSorted(const Vector<char32_t>& rhsMatches32, const Vector<CharacterRange>& rhsRanges32)
    {
        Vector<char32_t> resultMatches;
        Vector<CharacterRange> resultRanges;

        constexpr size_t chunkSize = 2048;
        WTF::BitSet<chunkSize> lhsChunkBitSet;
        WTF::BitSet<chunkSize> rhsChunkBitSet;

        char32_t chunkLo = INT_MAX, chunkHi;

        size_t lhsMatchIndex = 0;
        size_t lhsRangeIndex = 0;
        size_t rhsMatchIndex = 0;
        size_t rhsRangeIndex = 0;

        auto lhsHasMore = [&] {
            return lhsMatchIndex < m_matches32.size() || lhsRangeIndex < m_ranges32.size();
        };
        auto rhsHasMore = [&] {
            return rhsMatchIndex < rhsMatches32.size() || rhsRangeIndex < rhsRanges32.size();
        };
        auto canProduceMore = [&] {
            switch (m_setOp) {
            case CharacterClassSetOp::Default:
            case CharacterClassSetOp::Union:
                return lhsHasMore() || rhsHasMore();
            case CharacterClassSetOp::Intersection:
                return lhsHasMore() && rhsHasMore();
            case CharacterClassSetOp::Subtraction:
                return lhsHasMore();
            }
            RELEASE_ASSERT_NOT_REACHED();
            return false;
        };

        if (!m_matches32.isEmpty())
            chunkLo = std::min(chunkLo, m_matches32[0]);

        if (!m_ranges32.isEmpty())
            chunkLo = std::min(chunkLo, m_ranges32[0].begin);

        if (!rhsMatches32.isEmpty())
            chunkLo = std::min(chunkLo, rhsMatches32[0]);

        if (!rhsRanges32.isEmpty())
            chunkLo = std::min(chunkLo, rhsRanges32[0].begin);

        while (canProduceMore()) {
            chunkHi = chunkLo + chunkSize - 1;

            for (; lhsMatchIndex < m_matches32.size(); ++lhsMatchIndex) {
                char32_t ch = m_matches32[lhsMatchIndex];
                if (ch > chunkHi)
                    break;

                ASSERT(ch >= chunkLo);
                lhsChunkBitSet.set(ch - chunkLo);
            }

            for (; lhsRangeIndex < m_ranges32.size(); ++lhsRangeIndex) {
                auto range = m_ranges32[lhsRangeIndex];
                if (range.begin > chunkHi)
                    break;

                auto begin = std::max(chunkLo, range.begin);
                auto end = std::min(range.end, chunkHi);

                for (char32_t ch = begin; ch <= end; ch++) {
                    ASSERT(ch >= chunkLo);
                    lhsChunkBitSet.set(ch - chunkLo);
                }

                if (range.end > chunkHi)
                    break;
            }

            for (; rhsMatchIndex < rhsMatches32.size(); ++rhsMatchIndex) {
                char32_t ch = rhsMatches32[rhsMatchIndex];
                if (ch > chunkHi)
                    break;

                ASSERT(ch >= chunkLo);
                rhsChunkBitSet.set(ch - chunkLo);
            }

            for (; rhsRangeIndex < rhsRanges32.size(); ++rhsRangeIndex) {
                auto range = rhsRanges32[rhsRangeIndex];
                if (range.begin > chunkHi)
                    break;

                auto begin = std::max(chunkLo, range.begin);
                auto end = std::min(range.end, chunkHi);

                for (char32_t ch = begin; ch <= end; ch++) {
                    ASSERT(ch >= chunkLo);
                    rhsChunkBitSet.set(ch - chunkLo);
                }

                if (range.end > chunkHi)
                    break;
            }

            switch (m_setOp) {
            case CharacterClassSetOp::Default:
            case CharacterClassSetOp::Union:
                lhsChunkBitSet.merge(rhsChunkBitSet);
                break;

            case CharacterClassSetOp::Intersection:
                lhsChunkBitSet.filter(rhsChunkBitSet);
                break;

            case CharacterClassSetOp::Subtraction:
                lhsChunkBitSet.exclude(rhsChunkBitSet);
                break;
            }

            bool firstCharUnset = true;
            char32_t lo = 0;
            char32_t hi = 0;

            auto addCharToResults = [&]() {
                if (lo == hi)
                    resultMatches.append(lo);
                else {
                    // Coalesce the prior range with the new (lo, hi) range if they are adjacent.
                    if (resultRanges.size() > 0) {
                        auto lastIndex = resultRanges.size() - 1;
                        if (resultRanges[lastIndex].end + 1 == lo) {
                            resultRanges[lastIndex].end = hi;
                            return;
                        }
                    }

                    resultRanges.append(CharacterRange(lo, hi));
                }
            };

            for (auto setVal : lhsChunkBitSet) {
                char32_t ch = static_cast<char32_t>(setVal) + chunkLo;
                if (firstCharUnset) {
                    lo = hi = ch;
                    firstCharUnset = false;
                } else {
                    if (ch == hi + 1)
                        hi = ch;
                    else {
                        addCharToResults();
                        lo = hi = ch;
                    }
                }
            }

            if (!firstCharUnset)
                addCharToResults();

            chunkLo = chunkHi + 1;
            lhsChunkBitSet.clearAll();
            rhsChunkBitSet.clearAll();
        }

        m_matches32.swap(resultMatches);
        m_ranges32.swap(resultRanges);
    }

    void nonLatin1Invert()
    {
        auto currentSetOp = m_setOp;
        m_setOp = CharacterClassSetOp::Subtraction;

        Vector<char32_t> matches { };
        Vector<CharacterRange> ranges {
            CharacterRange(0x0100, UCHAR_MAX_VALUE)
        };

        std::swap(m_matches32, matches);
        std::swap(m_ranges32, ranges);

        nonLatin1OpSorted(matches, ranges);

        m_setOp = currentSetOp;
    }

    void coalesceTables()
    {
        auto coalesceMatchesAndRanges = [&](Vector<char32_t>& matches, Vector<CharacterRange>& ranges) {

            size_t matchesIndex = 0;
            size_t rangesIndex = 0;

            while (matchesIndex < matches.size() && rangesIndex < ranges.size()) {
                if (ranges[rangesIndex].begin) {
                    while (matchesIndex < matches.size() && matches[matchesIndex] < ranges[rangesIndex].begin - 1)
                        matchesIndex++;

                    if (matchesIndex < matches.size() && matches[matchesIndex] == ranges[rangesIndex].begin - 1) {
                        ranges[rangesIndex].begin = matches[matchesIndex];
                        matches.removeAt(matchesIndex);
                    }
                }

                // Matches inside the range are redundant; drop them (one removal per run, so this
                // stays linear) so every consumer, notably appendInverted's complement walk, sees
                // disjoint matches and ranges.
                size_t firstInside = matchesIndex;
                while (firstInside < matches.size() && matches[firstInside] < ranges[rangesIndex].begin)
                    firstInside++;
                size_t pastInside = firstInside;
                while (pastInside < matches.size() && matches[pastInside] <= ranges[rangesIndex].end)
                    pastInside++;
                if (pastInside > firstInside)
                    matches.removeAt(firstInside, pastInside - firstInside);
                matchesIndex = firstInside;

                if (matchesIndex < matches.size()) {
                    if (matches[matchesIndex] > ranges[rangesIndex].end + 1) {
                        rangesIndex++;
                        continue;
                    }

                    if (matches[matchesIndex] == ranges[rangesIndex].end + 1) {
                        ranges[rangesIndex].end = matches[matchesIndex];
                        matches.removeAt(matchesIndex);

                        mergeRangesFrom(ranges, rangesIndex);
                    } else
                        matchesIndex++;
                }
            }

            if (ranges.size() > 1) {
                for (auto rangesIndex = ranges.size() - 1; rangesIndex > 0; rangesIndex--) {
                    if (ranges[rangesIndex].begin == ranges[rangesIndex - 1].end + 1) {
                        ranges[rangesIndex - 1].end = ranges[rangesIndex].end;
                        ranges.removeAt(rangesIndex);
                    }
                }
            }
        };

        coalesceMatchesAndRanges(m_matches8, m_ranges8);
        coalesceMatchesAndRanges(m_matches32, m_ranges32);

        if (!m_matches8.size() && !m_matches32.size()
            && m_ranges8.size() == 1 && m_ranges32.size() == 1
            && m_ranges8[0].begin == 0 && m_ranges8[0].end == 0xff
            && m_ranges32[0].begin == 0x100 && m_ranges32[0].end == UCHAR_MAX_VALUE)
            m_anyCharacter = true;
    }

    bool hasNonBMPCharacters()
    {
        return m_characterWidths & CharacterClassWidths::HasNonBMPChars;
    }

    CharacterClassWidths LEGACY_NODELETE characterWidths()
    {
        return m_characterWidths;
    }

    static CharacterClassWidths computeCharacterWidths(const CharacterClass& characterClass)
    {
        CharacterClassWidths widths = CharacterClassWidths::Unknown;
        if (!characterClass.m_matches8.isEmpty() || !characterClass.m_ranges8.isEmpty())
            widths |= CharacterClassWidths::HasBMPChars;
        for (char32_t ch : characterClass.m_matches32)
            widths |= U_IS_BMP(ch) ? CharacterClassWidths::HasBMPChars : CharacterClassWidths::HasNonBMPChars;
        for (auto& range : characterClass.m_ranges32) {
            if (U_IS_BMP(range.begin))
                widths |= CharacterClassWidths::HasBMPChars;
            if (!U_IS_BMP(range.end))
                widths |= CharacterClassWidths::HasNonBMPChars;
        }
        return widths;
    }

    NODELETE bool anyCharacter()
    {
        return m_anyCharacter;
    }

    NODELETE bool isUnionSetOp() { return m_setOp == CharacterClassSetOp::Default || m_setOp == CharacterClassSetOp::Union; }

    bool m_isCaseInsensitive : 1;
    bool m_anyCharacter : 1;
    bool m_mayContainStrings : 1;
    bool m_invertedStrings : 1;

    CharacterClassSetOp m_setOp { CharacterClassSetOp::Default };
    CompileMode m_compileMode;
    CharacterClassWidths m_characterWidths;

    Vector<Vector<char32_t>> m_strings;
    Vector<char32_t> m_matches8;
    Vector<CharacterRange> m_ranges8;
    Vector<char32_t> m_matches32;
    Vector<CharacterRange> m_ranges32;
};

struct CharacterClassContentsHash {
    static unsigned hash(const CharacterClass* characterClass)
    {
        Hasher hasher;
        for (char32_t ch : characterClass->m_matches8)
            add(hasher, ch);
        for (auto& range : characterClass->m_ranges8)
            add(hasher, range.begin, range.end);
        for (char32_t ch : characterClass->m_matches32)
            add(hasher, ch);
        for (auto& range : characterClass->m_ranges32)
            add(hasher, range.begin, range.end);
        return hasher.hash();
    }

    static bool equal(const CharacterClass* a, const CharacterClass* b)
    {
        return a->m_matches8 == b->m_matches8 && a->m_ranges8 == b->m_ranges8 && a->m_matches32 == b->m_matches32 && a->m_ranges32 == b->m_ranges32
            && a->m_characterWidths == b->m_characterWidths && a->m_anyCharacter == b->m_anyCharacter;
    }

    static constexpr bool safeToCompareToEmptyOrDeleted = false;
};

class YarrPatternConstructor {
    class UnresolvedForwardReference {
    public:
        UnresolvedForwardReference(PatternAlternative* alternative, unsigned termIndex)
            : m_alternative(alternative)
            , m_termIndex(termIndex)
            , m_namedGroup(String())
        {
        }

        UnresolvedForwardReference(PatternAlternative* alternative, unsigned termIndex, const String namedGroup)
            : m_alternative(alternative)
            , m_termIndex(termIndex)
            , m_namedGroup(namedGroup)
        {
        }

        PatternTerm* term()
        {
            return &m_alternative->m_terms[m_termIndex];
        }

        PatternAlternative* alternative() const { return m_alternative; }
        unsigned termIndex() const { return m_termIndex; }

        NODELETE bool hasNamedGroup()
        {
            return !m_namedGroup.isNull();
        }

        NODELETE const String namedGroup()
        {
            return m_namedGroup;
        }

    private:
        PatternAlternative* m_alternative;
        unsigned m_termIndex;
        const String m_namedGroup;
    };

public:
    YarrPatternConstructor(YarrPattern& pattern, OptionSet<Flags> flags)
        : m_pattern(pattern)
        , m_baseCharacterClassConstructor(pattern.ignoreCase(), pattern.compileMode())
        , m_initialFlags(flags)
    {
        m_currentCharacterClassConstructor = &m_baseCharacterClassConstructor;
        auto body = makeUnique<PatternDisjunction>();
        m_pattern.m_body = body.get();
        m_alternative = body->addNewAlternative();
        m_pattern.m_disjunctions.append(WTF::move(body));

        m_flags = m_initialFlags;
        m_parenthesisContext.setFlags(m_initialFlags);
    }

    ~YarrPatternConstructor()
    {
    }

    void resetForReparsing()
    {
        m_pattern.resetForReparsing();
        m_baseCharacterClassConstructor.reset();
        m_currentCharacterClassConstructor = &m_baseCharacterClassConstructor;
        m_error = ErrorCode::NoError;
        m_parenthesisContext.reset();
        m_parenthesisContext.setFlags(m_flags);
        m_forwardReferencesInLookbehind.clear();
        m_sharedCharacterClasses.clear();
        m_lastCharacterClassTerm = std::nullopt;
        m_rememberedCharacterClassTerms.clear();
        m_shortCharacterClassTerm = std::nullopt;

        auto body = makeUnique<PatternDisjunction>();
        m_pattern.m_body = body.get();
        m_alternative = body->addNewAlternative();
        m_pattern.m_disjunctions.append(WTF::move(body));

        m_flags = m_initialFlags;
    }

    void addCaptureGroupForName(const String groupName, unsigned subpatternId)
    {
        ASSERT(subpatternId);

        m_pattern.m_hasNamedCaptureGroups = true;

        auto addResult = m_pattern.m_namedGroupToParenIndices.add(groupName, Vector<unsigned>());
        auto& thisGroupNameSubpatternIds = addResult.iterator->value;
        if (addResult.isNewEntry) {
            while (m_pattern.m_captureGroupNames.size() < subpatternId)
                m_pattern.m_captureGroupNames.append(String());
            m_pattern.m_captureGroupNames.append(groupName);

            thisGroupNameSubpatternIds.append(subpatternId);
        } else if (thisGroupNameSubpatternIds.size() == 2) {
            // This named group is now a duplicate.
            thisGroupNameSubpatternIds[0] = ++m_pattern.m_numDuplicateNamedCaptureGroups;
        }

        thisGroupNameSubpatternIds.append(subpatternId);
    }

    // A forward reference inside a lookbehind becomes a backreference as soon as the group it
    // names closes within that lookbehind. Doing this at the group's own close (rather than only
    // when the lookbehind closes) matters when an enclosing group is later quantified: quantifyAtom
    // deep-copies the group, and a copy of a still-unresolved reference would stay a forward
    // reference forever (/(?<=(?:\1(a))+)b/ used to match "xab").
    // A still-pending forward reference that quantifyAtom (or optimizeBOL) deep-copies must be
    // resolved in every copy, so each copy gets its own pending entry.
    void registerCopiedForwardReferences(PatternAlternative* source, PatternAlternative* copy, const Vector<unsigned>& sourceTermIndices)
    {
        if (m_forwardReferencesInLookbehind.isEmpty())
            return;
        Vector<UnresolvedForwardReference> added;
        for (auto& reference : m_forwardReferencesInLookbehind) {
            if (reference.alternative() != source)
                continue;
            for (unsigned copiedIndex = 0; copiedIndex < sourceTermIndices.size(); ++copiedIndex) {
                if (sourceTermIndices[copiedIndex] != reference.termIndex())
                    continue;
                if (reference.hasNamedGroup())
                    added.append(UnresolvedForwardReference(copy, copiedIndex, reference.namedGroup()));
                else
                    added.append(UnresolvedForwardReference(copy, copiedIndex));
            }
        }
        m_forwardReferencesInLookbehind.appendVector(added);
    }

    void resolveForwardReferencesInLookbehindTo(unsigned subpatternId)
    {
        if (m_forwardReferencesInLookbehind.isEmpty())
            return;
        // Whether `name` names this group. The name's entry is [id, id] for a unique name and
        // [duplicateNamedGroupId, id1, id2, ...] for a duplicate one (addCaptureGroupForName), so
        // entry [0] is never compared: it is a repeat of the id or not a subpattern id at all.
        auto namesThisGroup = [&](const String& name) {
            auto indices = m_pattern.m_namedGroupToParenIndices.find(name);
            if (indices == m_pattern.m_namedGroupToParenIndices.end())
                return false;
            auto ids = indices->value.span();
            return ids.size() > 1 && std::ranges::find(ids.subspan(1), subpatternId) != ids.end();
        };
        m_forwardReferencesInLookbehind.removeAllMatching([&](UnresolvedForwardReference& reference) {
            PatternTerm* term = reference.term();
            if (reference.hasNamedGroup()) {
                if (!namesThisGroup(reference.namedGroup()) || term->type != PatternTerm::Type::NamedForwardReference)
                    return false;
                term->backReferenceSubpatternId = subpatternId;
                term->convertToNamedBackreference();
            } else {
                if (term->backReferenceSubpatternId != subpatternId || term->type != PatternTerm::Type::NumberedForwardReference)
                    return false;
                term->convertToNumberedBackreference();
            }
            m_pattern.m_containsBackreferences = true;
            return true;
        });
    }

    void tryConvertingForwardReferencesToBackreferences()
    {
        //  There are forward references that could actually be lookbehind back references.
        for (unsigned i = 0; i < m_forwardReferencesInLookbehind.size(); ++i) {
            UnresolvedForwardReference& unresolvedForwardReference = m_forwardReferencesInLookbehind[i];
            auto term = unresolvedForwardReference.term();
            if (unresolvedForwardReference.hasNamedGroup()) {
                auto namedGroupIndicesIter = m_pattern.m_namedGroupToParenIndices.find(unresolvedForwardReference.namedGroup());
                if (namedGroupIndicesIter == m_pattern.m_namedGroupToParenIndices.end())
                    continue;

                term->backReferenceSubpatternId = namedGroupIndicesIter->value.last();
                term->convertToNamedBackreference();
                m_pattern.m_containsBackreferences = true;
            } else if (term->backReferenceSubpatternId && term->backReferenceSubpatternId <= m_pattern.m_numSubpatterns) {
                term->convertToNumberedBackreference();
                m_pattern.m_containsBackreferences = true;
            }
        }

        m_forwardReferencesInLookbehind.clear();
    }

    void assertionBOL()
    {
        // A ^ anywhere inside a lookbehind (even within a lookahead nested in one)
        // constrains a position BEHIND the match: it never anchors an alternative to
        // the match start, so it must not feed the once-through/loop-copy split.
        if (!m_alternative->m_terms.size() && !parenthesisInvert() && parenthesisMatchDirection() == Forward && !insideLookbehind()) {
            m_alternative->m_startsWithBOL = true;
            m_alternative->m_containsBOL = true;
            m_pattern.m_containsBOL = true;
        }

        auto bolTerm = PatternTerm::BOL(m_flags);
        bolTerm.setMatchDirection(parenthesisMatchDirection());
        m_alternative->m_terms.append(bolTerm);
    }
    void assertionEOL()
    {
        m_alternative->m_terms.append(PatternTerm::EOL(m_flags));
    }
    void assertionWordBoundary(bool invert)
    {
        m_alternative->m_terms.append(PatternTerm::WordBoundary(invert, m_flags));
    }

    void atomPatternCharacter(char32_t ch, bool)
    {
        // We handle case-insensitive checking of unicode characters which do have both
        // cases by handling them as if they were defined using a CharacterClass.
        if (!ignoreCase() || (isASCII(ch) && !m_pattern.eitherUnicode())) {
            m_alternative->m_terms.append(PatternTerm(ch, m_flags, parenthesisMatchDirection()));
            return;
        }

        if (m_pattern.eitherUnicode()) {
            const CanonicalizationRange* info = unicodeCanonicalRangeInfoFor(ch);
            if (info->type == CanonicalizeUnique) {
                m_alternative->m_terms.append(PatternTerm(ch, m_flags, parenthesisMatchDirection()));
                return;
            }
            m_currentCharacterClassConstructor->putUnicodeIgnoreCase(ch, info);
        } else {
            ASSERT(U_IS_BMP(ch));
            char16_t ucs2Ch = static_cast<char16_t>(ch);
            const CanonicalizationRange* info = ucs2CanonicalRangeInfoFor(ucs2Ch);
            if (info->type == CanonicalizeUnique) {
                m_alternative->m_terms.append(PatternTerm(ch, m_flags, parenthesisMatchDirection()));
                return;
            }
            m_currentCharacterClassConstructor->putUCS2IgnoreCase(ucs2Ch, info);
        }

        auto* characterClass = addUserCharacterClass(m_currentCharacterClassConstructor->charClass());
        m_alternative->m_terms.append(PatternTerm(characterClass, false, m_flags, parenthesisMatchDirection()));
    }

    // Case-insensitive Unicode property escapes.
    //
    // Character classes are matched by plain code point membership, and case-insensitivity is
    // handled by building classes that already hold every case variant (putChar / putRange add a
    // character's whole canonical-equivalence group). Property escapes used to be appended
    // verbatim, so /\p{Lu}/iu did not match 'a'. Under /iu the CharacterSetMatcher accepts ch when
    // some member canonicalizes like ch, i.e. the class must be the closure of the property set:
    //   \p{X}   -> closure(X)                       [^\p{X}] -> its complement (the term's invert)
    //   \P{X}   -> closure(complement(X)) = complement(X - closure(closure(X) - X))
    // Under /iv sets are folded first and ch is folded before the membership test, which in
    // membership terms is closure(X) for \p{X} and complement(closure(X)) for \P{X}.
    static void putCodePoints(CharacterClassConstructor& constructor, const CharacterClass& characterClass)
    {
        for (char32_t ch : characterClass.m_matches8)
            constructor.putChar(ch);
        for (auto& range : characterClass.m_ranges8)
            constructor.putRange(range.begin, range.end);
        for (char32_t ch : characterClass.m_matches32)
            constructor.putChar(ch);
        for (auto& range : characterClass.m_ranges32)
            constructor.putRange(range.begin, range.end);
    }

    // These sets depend only on the property, so they are built once per process (patterns are
    // rebuilt several times per RegExp, and \P{L}-sized closures take milliseconds) and shared;
    // the classes are immutable once published.
    struct IgnoreCasePropertyClasses {
        WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(IgnoreCasePropertyClasses);
        std::unique_ptr<CharacterClass> closure; // null: not enumerable
        std::unique_ptr<CharacterClass> invertedCore; // null: not computed or not enumerable
        bool closureComputed { false };
        bool invertedCoreComputed { false };
        bool invertedCoreIsBase { false };
    };
    static Lock& ignoreCasePropertyClassesLock()
    {
        static Lock lock;
        return lock;
    }
    static IgnoreCasePropertyClasses& ignoreCasePropertyClassesFor(BuiltInCharacterClassID classID)
    {
        static NeverDestroyed<HashMap<unsigned, std::unique_ptr<IgnoreCasePropertyClasses>>> map;
        auto& slot = map.get().add(static_cast<unsigned>(classID), nullptr).iterator->value;
        if (!slot)
            slot = makeUnique<IgnoreCasePropertyClasses>();
        return *slot;
    }

    // closure(X) for a property class, or null if the class is not enumerable (table only / strings).
    CharacterClass* ignoreCaseUnicodePropertyClass(BuiltInCharacterClassID classID)
    {
        Locker locker { ignoreCasePropertyClassesLock() };
        auto& entry = ignoreCasePropertyClassesFor(classID);
        if (!entry.closureComputed) {
            CharacterClass* base = m_pattern.unicodeCharacterClassFor(classID);
            if (base->hasSingleCharacters() && !base->hasStrings() && !base->m_anyCharacter) {
                CharacterClassConstructor closed(true, CompileMode::UnicodeSets);
                putCodePoints(closed, *base);
                entry.closure = closed.charClass();
            }
            entry.closureComputed = true;
        }
        return entry.closure.get();
    }

    // K = X - closure(closure(X) - X): \P{X} under /iu is exactly [^K]. Null when not enumerable.
    CharacterClass* ignoreCaseInvertedUnicodePropertyCore(BuiltInCharacterClassID classID)
    {
        CharacterClass* closure = ignoreCaseUnicodePropertyClass(classID);
        CharacterClass* base = m_pattern.unicodeCharacterClassFor(classID);
        Locker locker { ignoreCasePropertyClassesLock() };
        auto& entry = ignoreCasePropertyClassesFor(classID);
        if (entry.invertedCoreComputed)
            return entry.invertedCoreIsBase ? base : entry.invertedCore.get();
        CharacterClass* result = nullptr;
        auto sameSet = [](const CharacterClass& a, const CharacterClass& b) {
            auto sameRanges = [](const Vector<CharacterRange>& x, const Vector<CharacterRange>& y) {
                if (x.size() != y.size())
                    return false;
                for (size_t i = 0; i < x.size(); ++i) {
                    if (x[i].begin != y[i].begin || x[i].end != y[i].end)
                        return false;
                }
                return true;
            };
            return a.m_matches8 == b.m_matches8 && a.m_matches32 == b.m_matches32 && sameRanges(a.m_ranges8, b.m_ranges8) && sameRanges(a.m_ranges32, b.m_ranges32);
        };
        if (closure && sameSet(*closure, *base)) {
            entry.invertedCoreIsBase = true; // closed under case already (Any, ...): [^X] is exact
            result = base;
        } else if (closure) {
            CharacterClassConstructor boundary(false, CompileMode::UnicodeSets); // closure(X) - X
            boundary.append(closure);
            boundary.combiningSetOp(CharacterClassSetOp::Subtraction);
            boundary.append(base);
            auto boundaryClass = boundary.charClass();

            CharacterClassConstructor mixed(true, CompileMode::UnicodeSets); // groups only partly inside X
            putCodePoints(mixed, *boundaryClass);
            auto mixedClass = mixed.charClass();

            CharacterClassConstructor core(false, CompileMode::UnicodeSets); // X minus those groups
            core.append(base);
            core.combiningSetOp(CharacterClassSetOp::Subtraction);
            core.append(mixedClass.get());
            entry.invertedCore = core.charClass();
            result = entry.invertedCore.get();
        }
        entry.invertedCoreComputed = true;
        return result;
    }

    bool isIgnoreCaseUnicodeProperty(BuiltInCharacterClassID classID) const
    {
        return classID >= BuiltInCharacterClassID::BaseUnicodePropertyID && ignoreCase() && m_pattern.eitherUnicode();
    }

    void atomBuiltInCharacterClass(BuiltInCharacterClassID classID, bool invert)
    {
        switch (classID) {
        case BuiltInCharacterClassID::DigitClassID:
            m_alternative->m_terms.append(PatternTerm(m_pattern.digitsCharacterClass(), invert, m_flags, parenthesisMatchDirection()));
            break;
        case BuiltInCharacterClassID::SpaceClassID:
            m_alternative->m_terms.append(PatternTerm(m_pattern.spacesCharacterClass(), invert, m_flags, parenthesisMatchDirection()));
            break;
        case BuiltInCharacterClassID::WordClassID:
            if (m_pattern.eitherUnicode() && ignoreCase())
                m_alternative->m_terms.append(PatternTerm(m_pattern.wordUnicodeIgnoreCaseCharCharacterClass(), invert, m_flags, parenthesisMatchDirection()));
            else
                m_alternative->m_terms.append(PatternTerm(m_pattern.wordcharCharacterClass(), invert, m_flags, parenthesisMatchDirection()));
            break;
        case BuiltInCharacterClassID::DotClassID:
            ASSERT(!invert);
            if (dotAll())
                m_alternative->m_terms.append(PatternTerm(m_pattern.anyCharacterClass(), false, m_flags, parenthesisMatchDirection()));
            else
                m_alternative->m_terms.append(PatternTerm(m_pattern.newlineCharacterClass(), true, m_flags, parenthesisMatchDirection()));
            break;
        default: {
            if (characterClassMayContainStrings(classID)) {
                auto characterClass = m_pattern.unicodeCharacterClassFor(classID);
                if (characterClass->hasStrings()) {
                    ASSERT(!invert);
                    expandClassWithStrings(characterClass);
                    break;
                }
                // Fall through for the case where the characterClass REALLY doesn't have strings.
            }

            if (isIgnoreCaseUnicodeProperty(classID)) {
                if (!invert || m_pattern.unicodeSets()) {
                    if (CharacterClass* closure = ignoreCaseUnicodePropertyClass(classID)) {
                        m_alternative->m_terms.append(PatternTerm(closure, invert, m_flags, parenthesisMatchDirection()));
                        break;
                    }
                } else if (CharacterClass* core = ignoreCaseInvertedUnicodePropertyCore(classID)) {
                    m_alternative->m_terms.append(PatternTerm(core, true, m_flags, parenthesisMatchDirection()));
                    break;
                }
            }
            m_alternative->m_terms.append(PatternTerm(m_pattern.unicodeCharacterClassFor(classID), invert, m_flags, parenthesisMatchDirection()));
            break;
        }
        }
    }

    NODELETE void atomCharacterClassBegin(bool invert = false)
    {
        m_invertCharacterClass = invert;

        // We may have modifiers, so set case sensitivity on the fly
        m_currentCharacterClassConstructor->setIsCaseInsensitive(ignoreCase());
    }

    void atomCharacterClassAtom(char32_t ch)
    {
        m_currentCharacterClassConstructor->putChar(ch);
    }

    void atomCharacterClassRange(char32_t begin, char32_t end)
    {
        m_currentCharacterClassConstructor->putRange(begin, end);
    }

    void atomCharacterClassBuiltIn(BuiltInCharacterClassID classID, bool invert)
    {
        ASSERT(classID != BuiltInCharacterClassID::DotClassID);

        switch (classID) {
        case BuiltInCharacterClassID::DigitClassID:
            m_currentCharacterClassConstructor->append(invert ? m_pattern.nondigitsCharacterClass() : m_pattern.digitsCharacterClass());
            break;
        
        case BuiltInCharacterClassID::SpaceClassID:
            m_currentCharacterClassConstructor->append(invert ? m_pattern.nonspacesCharacterClass() : m_pattern.spacesCharacterClass());
            break;
        
        case BuiltInCharacterClassID::WordClassID:
            if (m_pattern.eitherUnicode() && ignoreCase())
                m_currentCharacterClassConstructor->append(invert ? m_pattern.nonwordUnicodeIgnoreCaseCharCharacterClass() : m_pattern.wordUnicodeIgnoreCaseCharCharacterClass());
            else
                m_currentCharacterClassConstructor->append(invert ? m_pattern.nonwordcharCharacterClass() : m_pattern.wordcharCharacterClass());
            break;
        
        default: {
            CharacterClass* characterClass = m_pattern.unicodeCharacterClassFor(classID);
            if (isIgnoreCaseUnicodeProperty(classID)) {
                if (!invert || m_pattern.unicodeSets()) {
                    if (CharacterClass* closure = ignoreCaseUnicodePropertyClass(classID))
                        characterClass = closure;
                } else if (CharacterClass* core = ignoreCaseInvertedUnicodePropertyCore(classID))
                    characterClass = core; // and still inverted below: [^K] == closure(complement(X))
            }
            if (!invert)
                m_currentCharacterClassConstructor->append(characterClass);
            else
                m_currentCharacterClassConstructor->appendInverted(characterClass);
        }
        }
    }

    void atomClassStringDisjunction(Vector<Vector<char32_t>>& utf32Strings)
    {
        m_currentCharacterClassConstructor->atomClassStringDisjunction(utf32Strings);
    }

    NODELETE void atomCharacterClassSetOp(CharacterClassSetOp setOp)
    {
        m_currentCharacterClassConstructor->combiningSetOp(setOp);
    }

    void atomCharacterClassPushNested(bool invert)
    {
        m_characterClassStack.append(CharacterClassConstructor(ignoreCase(), m_pattern.compileMode()));
        m_currentCharacterClassConstructor = &m_characterClassStack.last();
        m_invertCharacterClass = invert;
    }

    void atomCharacterClassPopNested(bool invert)
    {
        if (m_characterClassStack.isEmpty())
            return;

        if (m_invertCharacterClass)
            m_currentCharacterClassConstructor->invertMatches();

        CharacterClassConstructor* priorCharacterClassConstructor = m_characterClassStack.size() == 1 ? &m_baseCharacterClassConstructor : &m_characterClassStack[m_characterClassStack.size() - 2];
        priorCharacterClassConstructor->performSetOpWith(m_currentCharacterClassConstructor);
        m_characterClassStack.removeLast();
        m_currentCharacterClassConstructor = priorCharacterClassConstructor;
        m_invertCharacterClass = invert;
    }

    void atomCharacterClassEnd()
    {
        if (m_currentCharacterClassConstructor->hasInvertedStrings()) {
            m_error = ErrorCode::NegatedClassSetMayContainStrings;
            return;
        }

        auto newCharacterClass = m_currentCharacterClassConstructor->charClass();
        m_currentCharacterClassConstructor->reset();
        auto hasStrings = newCharacterClass->hasStrings();
        m_lastCharacterClassTerm = std::nullopt;

        auto addCharacterClassTerm = [&] () {
            if (!m_invertCharacterClass && newCharacterClass.get()->m_anyCharacter) {
                m_alternative->m_terms.append(PatternTerm(m_pattern.anyCharacterClass(), false, m_flags));
                return;
            }

            m_alternative->m_terms.append(PatternTerm(addUserCharacterClass(WTF::move(newCharacterClass)), m_invertCharacterClass, m_flags));
        };

        if (!hasStrings) {
            addCharacterClassTerm();
            // Only where classes with the same contents are one class anyway.
            if (m_pattern.m_analysis != PatternAnalysis::Skipped)
                m_lastCharacterClassTerm = m_alternative->m_terms.last();
        } else {
            if (m_invertCharacterClass) {
                m_error = ErrorCode::NegatedClassSetMayContainStrings;
                return;
            }

            m_pattern.m_userCharacterClasses.append(WTF::move(newCharacterClass));
            expandClassWithStrings(m_pattern.m_userCharacterClasses.last().get());
        }
    }

    // The parser gives the last slot to the short classes, of which it keeps one. Most patterns have no other.
    static constexpr unsigned slotOfShortCharacterClass = 16;

    void atomCharacterClassRemembered(unsigned slot)
    {
        if (slot == slotOfShortCharacterClass) {
            m_shortCharacterClassTerm = m_lastCharacterClassTerm;
            return;
        }
        if (m_rememberedCharacterClassTerms.size() <= slot)
            m_rememberedCharacterClassTerms.grow(slot + 1);
        m_rememberedCharacterClassTerms[slot] = m_lastCharacterClassTerm;
    }

    // The text of a class that was added before follows once more. What a class holds depends on its text and on the flags in force.
    bool atomCharacterClassRepeated(unsigned slot)
    {
        if (slot != slotOfShortCharacterClass && slot >= m_rememberedCharacterClassTerms.size())
            return false;
        auto& term = slot == slotOfShortCharacterClass ? m_shortCharacterClassTerm : m_rememberedCharacterClassTerms[slot];
        if (!term || term->m_currentFlags != m_flags)
            return false;
        m_alternative->m_terms.append(*term);
        return true;
    }

    // A class that contains strings matches, at each position, its longest member that matches there
    // (ClassStringDisjunction semantics), then backtracks to shorter ones: one alternative per string,
    // longest first, then the single characters, then the empty member. Prefix factoring
    // (factorAlternatives) later shares common prefixes among those alternatives where that is safe,
    // and the JIT dispatches them on their first code point, so \p{RGI_Emoji}'s ~3,800 alternatives
    // are not tried one after the other. A list long enough to be dispatched sits in a group of
    // its own inside the group the atom's quantifier (if any) applies to, because the dispatcher
    // serves once-through groups only: \p{RGI_Emoji}+ then iterates at the speed \p{RGI_Emoji}
    // matches. (Shorter lists keep the single group, the shape checkForTerminalParentheses can
    // turn into a string list.)
    void expandClassWithStrings(CharacterClass* characterClass)
    {
        // (Only where the JIT could dispatch it -- forward, exact case, no empty member, and past
        // the dispatcher's size floor -- since the extra group otherwise just costs frame slots.)
        size_t stringCount = 0;
        size_t totalStringLength = 0;
        bool hasEmptyMember = false;
        for (auto& string : characterClass->m_strings) {
            hasEmptyMember |= string.isEmpty();
            ++stringCount;
            totalStringLength += string.size();
        }
        bool dispatchGroup = parenthesisMatchDirection() == Forward && !ignoreCase() && !hasEmptyMember
            && stringCount >= alternationDispatchMinAlternatives && totalStringLength >= alternationDispatchMinTotalSize;
        if (dispatchGroup)
            atomParenthesesSubpatternBegin(false);
        atomParenthesesSubpatternBegin(false);
        unsigned alternativeCount = 0;
        bool hasEmptyString = false;
        for (auto& string : characterClass->m_strings) {
            if (string.isEmpty()) {
                hasEmptyString = true;
                continue;
            }
            if (alternativeCount)
                disjunction(CreateDisjunctionPurpose::ForNextAlternative);
            for (auto ch : string)
                atomPatternCharacter(ch, /* hyphenIsRange */ false);
            ++alternativeCount;
        }
        if (characterClass->hasSingleCharacters() || characterClass->m_anyCharacter) {
            if (alternativeCount)
                disjunction(CreateDisjunctionPurpose::ForNextAlternative);
            m_alternative->m_terms.append(PatternTerm(characterClass, false, m_flags, parenthesisMatchDirection()));
            ++alternativeCount;
        }
        if (hasEmptyString && alternativeCount)
            disjunction(CreateDisjunctionPurpose::ForNextAlternative);
        atomParenthesesEnd();
        if (dispatchGroup)
            atomParenthesesEnd();
    }

    void atomParenthesesSubpatternBegin(bool capture, std::optional<String> optGroupName = std::nullopt)
    {
        unsigned subpatternId = m_pattern.m_numSubpatterns + 1;
        if (capture) {
            m_pattern.m_numSubpatterns++;
            if (optGroupName) {
                addCaptureGroupForName(optGroupName.value(), subpatternId);
            }
        } else
            ASSERT(!optGroupName);

        auto parenthesesDisjunction = makeUnique<PatternDisjunction>(m_alternative);
        m_alternative->m_terms.append(PatternTerm(PatternTerm::Type::ParenthesesSubpattern, subpatternId, parenthesesDisjunction.get(), m_flags, capture, false, parenthesisMatchDirection()));
        m_alternative = parenthesesDisjunction->addNewAlternative(m_pattern.m_numSubpatterns, parenthesisMatchDirection());
        pushParenthesisContext();
        m_pattern.m_disjunctions.append(WTF::move(parenthesesDisjunction));
    }

    void atomParentheticalAssertionBegin(bool invert, MatchDirection matchDirection)
    {
        auto parenthesesDisjunction = makeUnique<PatternDisjunction>(m_alternative);
        m_alternative->m_terms.append(PatternTerm(PatternTerm::Type::ParentheticalAssertion, m_pattern.m_numSubpatterns + 1, parenthesesDisjunction.get(), m_flags, false, invert, matchDirection));
        m_alternative = parenthesesDisjunction->addNewAlternative(m_pattern.m_numSubpatterns, matchDirection);
        pushParenthesisContext();
        setParenthesisInvert(invert);
        setParenthesisMatchDirection(matchDirection);
        if (matchDirection == Backward)
            m_pattern.m_containsLookbehinds = true;
        m_pattern.m_disjunctions.append(WTF::move(parenthesesDisjunction));
    }

    void atomParentheticalModifierBegin(OptionSet<Flags> set, OptionSet<Flags> unset)
    {
        auto parenthesesDisjunction = makeUnique<PatternDisjunction>(m_alternative);
        m_alternative->m_terms.append(PatternTerm(PatternTerm::Type::ParenthesesSubpattern, m_pattern.m_numSubpatterns + 1, parenthesesDisjunction.get(), m_flags, false, false, parenthesisMatchDirection()));
        m_alternative = parenthesesDisjunction->addNewAlternative(m_pattern.m_numSubpatterns, parenthesisMatchDirection());
        pushParenthesisContext();
        m_pattern.m_disjunctions.append(WTF::move(parenthesesDisjunction));

        // Mark this context as a modifier, so we restore the flags afterwards
        m_parenthesisContext.setModifier(true);
        // Keep the old flags here, so when we come back up we can get it
        m_parenthesisContext.setFlags(m_flags);
        m_flags.add(set);
        m_flags.remove(unset);
        m_pattern.m_containsModifiers = true;
    }

    void atomParenthesesEnd()
    {
        ASSERT(m_alternative->m_parent);
        ASSERT(m_alternative->m_parent->m_parent);

        PatternDisjunction* parenthesesDisjunction = m_alternative->m_parent;
        m_alternative = m_alternative->m_parent->m_parent;

        PatternTerm& lastTerm = m_alternative->lastTerm();

        unsigned numBOLAnchoredAlts = 0;
        unsigned numParenAlternatives = parenthesesDisjunction->m_alternatives.size();
        ASSERT(numParenAlternatives);

        for (unsigned i = 0; i < numParenAlternatives; i++) {
            // Bubble up BOL flags
            if (parenthesesDisjunction->m_alternatives[i]->m_startsWithBOL)
                numBOLAnchoredAlts++;
        }

        parenthesesDisjunction->m_alternatives.last()->m_isLastAlternative = true;

        if (numBOLAnchoredAlts) {
            m_alternative->m_containsBOL = true;
            // If all the alternatives in parens start with BOL, then so does this one. Optimistic:
            // recomputeStartsWithBOL() redoes this once the terms are final.
            if (numBOLAnchoredAlts == numParenAlternatives)
                m_alternative->m_startsWithBOL = true;
        }

        lastTerm.parentheses.lastSubpatternId = m_pattern.m_numSubpatterns;

        if (lastTerm.type == PatternTerm::Type::ParenthesesSubpattern && lastTerm.capture() && insideLookbehind())
            resolveForwardReferencesInLookbehindTo(lastTerm.parentheses.subpatternId);

        bool shouldTryConvertingForwardReferencesToBackreferences =
            lastTerm.type == PatternTerm::Type::ParentheticalAssertion
            && !m_forwardReferencesInLookbehind.isEmpty()
            && parenthesisMatchDirection() == Backward;

        if (m_parenthesisContext.isModifier())
            m_flags = m_parenthesisContext.flags();

        popParenthesisContext();

        if (shouldTryConvertingForwardReferencesToBackreferences && parenthesisMatchDirection() == Forward)
            tryConvertingForwardReferencesToBackreferences();
    }

    void atomBackReference(unsigned subpatternId)
    {
        ASSERT(subpatternId);
        if (subpatternId > m_pattern.m_numSubpatterns) {
            m_alternative->m_terms.append(PatternTerm::NumberedForwardReference(m_flags));
            if (parenthesisMatchDirection() == Backward) {
                // When matching backwards, this forward reference could actually be
                // a backreference for a captured paren in the lookbehind yet to be parsed.
                PatternTerm& term = m_alternative->lastTerm();
                term.backReferenceSubpatternId = subpatternId;
                term.m_matchDirection = parenthesisMatchDirection();
                m_forwardReferencesInLookbehind.append(UnresolvedForwardReference(m_alternative, m_alternative->lastTermIndex()));
            }
            return;
        }

        PatternAlternative* currentAlternative = m_alternative;
        ASSERT(currentAlternative);

        // Note to self: if we waited until the AST was baked, we could also remove forwards refs 
        while ((currentAlternative = currentAlternative->m_parent->m_parent)) {
            PatternTerm& term = currentAlternative->lastTerm();
            ASSERT((term.type == PatternTerm::Type::ParenthesesSubpattern) || (term.type == PatternTerm::Type::ParentheticalAssertion));

            if ((term.type == PatternTerm::Type::ParenthesesSubpattern) && term.capture() && (subpatternId == term.parentheses.subpatternId)) {
                m_alternative->m_terms.append(PatternTerm::NumberedForwardReference(m_flags));
                return;
            }
        }

        m_alternative->m_terms.append(PatternTerm(subpatternId, m_flags));
        m_pattern.m_containsBackreferences = true;
    }

    void atomNamedBackReference(const String& subpatternName)
    {
        ASSERT(m_pattern.m_namedGroupToParenIndices.find(subpatternName) != m_pattern.m_namedGroupToParenIndices.end());
        auto parenIndices = m_pattern.m_namedGroupToParenIndices.get(subpatternName);

        if (parenIndices.size() == 2) {
            // If this isn't a duplicate group, we need to go through the same analysis as a non-named backreferece to determine if
            // this backreference appears in the capture itself. A duplicate could be satisfied by a prior capture and therefore doesn't
            // need this analysis.
            unsigned subpatternId = parenIndices.last();

            PatternAlternative* currentAlternative = m_alternative;
            ASSERT(currentAlternative);

            while ((currentAlternative = currentAlternative->m_parent->m_parent)) {
                PatternTerm& term = currentAlternative->lastTerm();
                ASSERT((term.type == PatternTerm::Type::ParenthesesSubpattern) || (term.type == PatternTerm::Type::ParentheticalAssertion));

                if ((term.type == PatternTerm::Type::ParenthesesSubpattern) && term.capture() && (subpatternId == term.parentheses.subpatternId)) {
                    m_alternative->m_terms.append(PatternTerm::NamedForwardReference(m_flags));
                    return;
                }
            }
        }

        // parenIndices.last() is the highest subpattern id carrying this name (duplicates included);
        // if even that one closed before the outermost enclosing lookbehind opened, every group of
        // this name lies before it and this is an ordinary (duplicate-aware) named backreference.
        bool capturedBeforeLookbehind = false;
        if (parenthesisMatchDirection() == Backward && parenIndices.size() >= 2) {
            unsigned outermostLookbehindFirstSubpatternId = m_pattern.m_numSubpatterns + 1;
            for (PatternAlternative* ancestor = m_alternative; ancestor->m_parent->m_parent; ancestor = ancestor->m_parent->m_parent) {
                PatternTerm& enclosing = ancestor->m_parent->m_parent->lastTerm();
                if (enclosing.type == PatternTerm::Type::ParentheticalAssertion && enclosing.matchDirection() == Backward)
                    outermostLookbehindFirstSubpatternId = enclosing.parentheses.subpatternId;
            }
            capturedBeforeLookbehind = parenIndices.last() < outermostLookbehindFirstSubpatternId;
        }

        if (parenthesisMatchDirection() == Forward || capturedBeforeLookbehind) {
            m_alternative->m_terms.append(PatternTerm::NamedBackReference(parenIndices.last(), m_flags));
            PatternTerm& lastTerm = m_alternative->lastTerm();
            lastTerm.m_matchDirection = parenthesisMatchDirection();
            m_pattern.m_containsBackreferences = true;
            return;
        }

        // When part of a lookbehind, it could be the case that a prior alternative has a duplicate
        // named capture. Therefore we create a ForwardReference that will be converted to a
        // Backreference when the lookbehind or alternative is closed.
        m_alternative->m_terms.append(PatternTerm::NamedForwardReference(m_flags));
        PatternTerm& term = m_alternative->lastTerm();
        term.m_matchDirection = parenthesisMatchDirection();
        m_forwardReferencesInLookbehind.append(UnresolvedForwardReference(m_alternative, m_alternative->lastTermIndex(), subpatternName));
    }

    void atomNamedForwardReference(const String& subpatternName)
    {
        m_alternative->m_terms.append(PatternTerm::NamedForwardReference(m_flags));

        if (parenthesisMatchDirection() == Backward) {
            PatternTerm& term = m_alternative->lastTerm();
            term.m_matchDirection = parenthesisMatchDirection();
            m_forwardReferencesInLookbehind.append(UnresolvedForwardReference(m_alternative, m_alternative->lastTermIndex(), subpatternName));
        }
    }

    // deep copy the argument disjunction.  If filterStartsWithBOL is true,
    // skip alternatives with m_startsWithBOL set true, and those left impossible by that filtering.
    PatternDisjunction* copyDisjunction(PatternDisjunction* disjunction, bool filterStartsWithBOL)
    {
        if (!isSafeToRecurse()) [[unlikely]] {
            m_error = ErrorCode::PatternTooLarge;
            return nullptr;
        }

        std::unique_ptr<PatternDisjunction> newDisjunction;
        for (unsigned alt = 0; alt < disjunction->m_alternatives.size(); ++alt) {
            PatternAlternative* alternative = disjunction->m_alternatives[alt].get();
            if (filterStartsWithBOL && alternative->m_startsWithBOL && alternative->matchDirection() != Backward)
                continue;

            Vector<unsigned> sourceTermIndices;
            auto copiedTerms = copyTerms(alternative, filterStartsWithBOL, sourceTermIndices);
            if (!copiedTerms)
                continue;

            if (!newDisjunction) {
                newDisjunction = makeUnique<PatternDisjunction>();
                newDisjunction->m_parent = disjunction->m_parent;
            }
            PatternAlternative* newAlternative = newDisjunction->addNewAlternative(alternative->m_firstSubpatternId, alternative->matchDirection());
            newAlternative->m_lastSubpatternId = alternative->m_lastSubpatternId;
            newAlternative->m_terms = WTF::move(*copiedTerms);
            registerCopiedForwardReferences(alternative, newAlternative, sourceTermIndices);
        }

        if (hasError(error())) {
            newDisjunction = nullptr;
            return nullptr;
        }

        if (!newDisjunction)
            return nullptr;

        PatternDisjunction* copiedDisjunction = newDisjunction.get();
        m_pattern.m_disjunctions.append(WTF::move(newDisjunction));
        return copiedDisjunction;
    }
    
    // True when this parenthesis has to participate in every match of its alternative. An optional
    // one can be skipped, and a negative assertion succeeds when its content cannot match.
    static bool parenthesesMustMatch(const PatternTerm& term)
    {
        ASSERT(term.type == PatternTerm::Type::ParenthesesSubpattern || term.type == PatternTerm::Type::ParentheticalAssertion);
        return term.quantityMinCount && !term.invert();
    }

    // Copy the terms of `alternative`, dropping the parentheses copyTerm() filtered out. Returns
    // std::nullopt when one of those has to be matched, i.e. this alternative cannot match at all.
    std::optional<PatternTermList> copyTerms(PatternAlternative* alternative, bool filterStartsWithBOL, Vector<unsigned>& sourceTermIndices)
    {
        PatternTermList copiedTerms(ReserveCapacityTag { }, alternative->m_terms.size());
        for (unsigned termIndex = 0; termIndex < alternative->m_terms.size(); ++termIndex) {
            auto& term = alternative->m_terms[termIndex];
            if (auto copied = copyTerm(term, filterStartsWithBOL)) {
                copiedTerms.append(WTF::move(*copied));
                sourceTermIndices.append(termIndex);
                continue;
            }
            // Every alternative inside this parenthesis was filtered out, so it can only match at
            // the start of the input.
            if (parenthesesMustMatch(term))
                return std::nullopt;
        }
        return copiedTerms;
    }

    std::optional<PatternTerm> copyTerm(PatternTerm& term, bool filterStartsWithBOL)
    {
        if (!isSafeToRecurse()) [[unlikely]] {
            m_error = ErrorCode::PatternTooLarge;
            return PatternTerm(term);
        }

        if ((term.type != PatternTerm::Type::ParenthesesSubpattern) && (term.type != PatternTerm::Type::ParentheticalAssertion))
            return PatternTerm(term);
        
        filterStartsWithBOL = filterStartsWithBOL && !term.invert() && term.matchDirection() == Forward;
        if (filterStartsWithBOL && term.type == PatternTerm::Type::ParentheticalAssertion) {
            if (std::ranges::all_of(term.parentheses.disjunction->m_alternatives, [](auto& alternative) { return alternative->m_startsWithBOL; }))
                return std::nullopt;
            filterStartsWithBOL = false;
        }

        if (auto* newDisjunction = copyDisjunction(term.parentheses.disjunction, filterStartsWithBOL)) {
            PatternTerm termCopy = term;
            termCopy.parentheses.disjunction = newDisjunction;
            m_pattern.m_hasCopiedParenSubexpressions = true;
            return termCopy;
        }
        return std::nullopt;
    }
    
    void quantifyAtom(unsigned min, unsigned max, bool greedy)
    {
        ASSERT(min <= max);
        ASSERT(m_alternative->m_terms.size());

        // A group or assertion that anchored its alternative to the start of input
        // (see atomParenthesesEnd) no longer does so once it may match zero times:
        // the anchor is optional, so the alternative can match anywhere. This must
        // precede the {0} handling below, which removes the term entirely.
        if (!min && m_alternative->m_terms.size() == 1)
            m_alternative->m_startsWithBOL = false;

        if (!max) {
            // In a case of backwards parentheses matching, we may have a forward reference that has
            // been quantified with {0}, meaning that we can elide it. We should check if we added an
            // UnresolvedForwardReference object for this term, and if so, pop it.
            if (parenthesisMatchDirection() == Backward && m_forwardReferencesInLookbehind.size()) {
                UnresolvedForwardReference& mostRecentForwardReference = m_forwardReferencesInLookbehind.last();
                if (mostRecentForwardReference.term() == &m_alternative->lastTerm())
                    m_forwardReferencesInLookbehind.removeLast();
            }
            m_alternative->removeLastTerm();
            return;
        }

        PatternTerm& term = m_alternative->lastTerm();
        ASSERT(term.type > PatternTerm::Type::AssertionWordBoundary);
        ASSERT(term.quantityMinCount == 1 && term.quantityMaxCount == 1 && term.quantityType == QuantifierType::FixedCount);

        if (term.type == PatternTerm::Type::ParentheticalAssertion) {
            // If an assertion is quantified with a minimum count of zero, it can simply be removed.
            // This arises from the RepeatMatcher behaviour in the spec. Matching an assertion never
            // results in any input being consumed, however the continuation passed to the assertion
            // (called in steps, 8c and 9 of the RepeatMatcher definition, ES5.1 15.10.2.5) will
            // reject all zero length matches (see step 2.1). A match from the continuation of the
            // expression will still be accepted regardless (via steps 8a and 11) - the upshot of all
            // this is that matches from the assertion are not required, and won't be accepted anyway,
            // so no need to ever run it.
            if (!min)
                m_alternative->removeLastTerm();
            // We never need to run an assertion more than once. Subsequent interations will be run
            // with the same start index (since assertions are non-capturing) and the same captures
            // (per step 4 of RepeatMatcher in ES5.1 15.10.2.5), and as such will always produce the
            // same result and captures. If the first match succeeds then the subsequent (min - 1)
            // matches will too. Any additional optional matches will fail (on the same basis as the
            // minimum zero quantified assertions, above), but this will still result in a match.
            return;
        }

        if (min == max)
            term.quantify(min, max, QuantifierType::FixedCount);
        else if (!min
            || (term.type == PatternTerm::Type::ParenthesesSubpattern
                && (m_pattern.m_hasCopiedParenSubexpressions || term.matchDirection() == Forward))) {
            // A single quantified term, compiled natively by YarrJIT
            // (opCompileParenthesesSubpattern for groups). Forward parenthesized
            // subpatterns keep this form even with a non-zero minimum; so does any
            // group once the pattern already contains a split copy
            // (m_hasCopiedParenSubexpressions): splitting a body that itself contains
            // a copy re-copies it, so nested min>0 groups (e.g. (?:(?:(?:a)+)+)+, in a
            // lookbehind or forward) would grow the pattern -- and both the JIT's op
            // vector and the interpreter's work -- exponentially in the nesting
            // depth. Only the innermost quantification of such a nest splits. This
            // also avoids the split's other copy costs (OffsetTooLarge / size limits
            // for huge bounds, e.g. (?:x){2147483648,...}).
            term.quantify(min, max, greedy ? QuantifierType::Greedy : QuantifierType::NonGreedy);
        } else {
            // Split X{min,max} into a mandatory FixedCount piece and an optional
            // {0,max-min} copy sharing X's capture ids: reached by non-parenthesis
            // atoms and by the innermost quantified group of a backward (lookbehind)
            // parenthesized subpattern, whose mirrored body runs through the copy
            // machinery. Term order is match
            // order: source order forward, reversed by the mirror for backward
            // bodies. isCopy marks the optional piece; a copy that ran zero
            // iterations must not clear the capture ids it shares with the
            // mandatory piece (see the paren Begin backtrack in YarrJIT).
            if (term.matchDirection() == Forward) {
                term.quantify(min, min, QuantifierType::FixedCount);
                // Unfiltered copies never come back dead; a missing term is the error path.
                auto copied = copyTerm(term, /* filterStartsWithBOL */ false);
                if (!copied) [[unlikely]]
                    return;
                m_alternative->m_terms.append(WTF::move(*copied));
                m_alternative->lastTerm().quantify((max == quantifyInfinite) ? max : max - min, greedy ? QuantifierType::Greedy : QuantifierType::NonGreedy);
                if (m_alternative->lastTerm().type == PatternTerm::Type::ParenthesesSubpattern)
                    m_alternative->lastTerm().parentheses.isCopy = true;
            } else {
                bool isPendingForwardReference = (term.type == PatternTerm::Type::NumberedForwardReference || term.type == PatternTerm::Type::NamedForwardReference)
                    && !m_forwardReferencesInLookbehind.isEmpty()
                    && m_forwardReferencesInLookbehind.last().term() == &term;
                term.quantify((max == quantifyInfinite) ? max : max - min, greedy ? QuantifierType::Greedy : QuantifierType::NonGreedy);
                if (term.type == PatternTerm::Type::ParenthesesSubpattern)
                    term.parentheses.isCopy = true;
                // Unfiltered copies never come back dead; a missing term is the error path.
                auto copied = copyTerm(term, /* filterStartsWithBOL */ false);
                if (!copied) [[unlikely]]
                    return;
                m_alternative->m_terms.append(WTF::move(*copied));
                m_alternative->lastTerm().quantify(min, min, QuantifierType::FixedCount);
                if (m_alternative->lastTerm().type == PatternTerm::Type::ParenthesesSubpattern)
                    m_alternative->lastTerm().parentheses.isCopy = false;
                if (isPendingForwardReference) {
                    auto& pending = m_forwardReferencesInLookbehind.last();
                    if (pending.hasNamedGroup())
                        m_forwardReferencesInLookbehind.append(UnresolvedForwardReference(m_alternative, m_alternative->lastTermIndex(), pending.namedGroup()));
                    else
                        m_forwardReferencesInLookbehind.append(UnresolvedForwardReference(m_alternative, m_alternative->lastTermIndex()));
                }
            }
        }
    }

    void disjunction(CreateDisjunctionPurpose purpose = CreateDisjunctionPurpose::NotForNextAlternative)
    {
        if (purpose == CreateDisjunctionPurpose::ForNextAlternative && !m_alternative->m_parent->m_parent) {
            // Top level alternative, record captured ranges to clear out from prior alternatives.
            m_alternative->m_lastSubpatternId = m_pattern.m_numSubpatterns;
        }

        m_alternative = m_alternative->m_parent->addNewAlternative(m_pattern.m_numSubpatterns, parenthesisMatchDirection());
    }

    NODELETE inline bool abortedDueToError() const
    {
        return hasError(m_error);
    }

    NODELETE inline ErrorCode abortErrorCode() const
    {
        return m_error;
    }

    [[nodiscard]] ErrorCode setupAlternativeOffsets(PatternAlternative* alternative, CheckedUint32 currentCallFrameSize, unsigned initialInputPosition, CheckedUint32& newCallFrameSize)
    {
        if (!isSafeToRecurse()) [[unlikely]]
            return ErrorCode::TooManyDisjunctions;

        ErrorCode error = ErrorCode::NoError;
        alternative->m_hasFixedSize = true;
        alternative->m_firstFrameSlot = currentCallFrameSize.value();
        CheckedUint32 currentInputPosition = initialInputPosition;

        for (unsigned i = 0; i < alternative->m_terms.size(); ++i) {
            PatternTerm& term = alternative->m_terms[i];

            switch (term.type) {
            case PatternTerm::Type::AssertionBOL:
            case PatternTerm::Type::AssertionEOL:
            case PatternTerm::Type::AssertionWordBoundary:
                term.inputPosition = currentInputPosition;
                break;

            case PatternTerm::Type::NumberedBackReference:
            case PatternTerm::Type::NamedBackReference:
                term.inputPosition = currentInputPosition;
                term.frameLocation = currentCallFrameSize;
                currentCallFrameSize += YarrStackSpaceForBackTrackInfoBackReference;
                if (currentCallFrameSize.hasOverflowed())
                    return ErrorCode::FrameTooLarge;
                alternative->m_hasFixedSize = false;
                break;

            case PatternTerm::Type::NumberedForwardReference:
            case PatternTerm::Type::NamedForwardReference:
                break;

            case PatternTerm::Type::PatternCharacter:
                term.inputPosition = currentInputPosition;
                if (term.quantityType != QuantifierType::FixedCount) {
                    term.frameLocation = currentCallFrameSize;
                    currentCallFrameSize += YarrStackSpaceForBackTrackInfoPatternCharacter;
                    if (currentCallFrameSize.hasOverflowed())
                        return ErrorCode::FrameTooLarge;
                    alternative->m_hasFixedSize = false;
                } else if (m_pattern.eitherUnicode()) {
                    CheckedUint32 tempCount = term.quantityMaxCount;
                    tempCount *= U16_LENGTH(term.patternCharacter);
                    if (tempCount.hasOverflowed())
                        return ErrorCode::OffsetTooLarge;
                    currentInputPosition += tempCount;
                } else
                    currentInputPosition += term.quantityMaxCount;
                break;

            case PatternTerm::Type::CharacterClass:
                term.inputPosition = currentInputPosition;
                if (term.quantityType != QuantifierType::FixedCount) {
                    term.frameLocation = currentCallFrameSize;
                    currentCallFrameSize += YarrStackSpaceForBackTrackInfoCharacterClass;
                    if (currentCallFrameSize.hasOverflowed())
                        return ErrorCode::FrameTooLarge;
                    alternative->m_hasFixedSize = false;
                } else if (m_pattern.eitherUnicode()) {
                    term.frameLocation = currentCallFrameSize;
                    currentCallFrameSize += YarrStackSpaceForBackTrackInfoCharacterClass;
                    if (currentCallFrameSize.hasOverflowed())
                        return ErrorCode::FrameTooLarge;
                    if (term.characterClass->hasOneCharacterSize() && !term.invert()) {
                        CheckedUint32 tempCount = term.quantityMaxCount;
                        tempCount *= term.characterClass->hasNonBMPCharacters() ? 2 : 1;
                        if (tempCount.hasOverflowed())
                            return ErrorCode::OffsetTooLarge;
                        currentInputPosition += tempCount;
                    } else {
                        currentInputPosition += term.quantityMaxCount;
                        alternative->m_hasFixedSize = false;
                    }
                } else
                    currentInputPosition += term.quantityMaxCount;
                break;

            case PatternTerm::Type::ParenthesesSubpattern:
                // Note: for fixed once parentheses we will ensure at least the minimum is available; others are on their own.
                term.frameLocation = currentCallFrameSize;
                if (term.quantityMaxCount == 1 && !term.parentheses.isCopy) {
                    currentCallFrameSize += YarrStackSpaceForBackTrackInfoParenthesesOnce;
                    if (currentCallFrameSize.hasOverflowed())
                        return ErrorCode::FrameTooLarge;
                    error = setupDisjunctionOffsets(term.parentheses.disjunction, currentCallFrameSize, currentInputPosition, currentCallFrameSize);
                    if (hasError(error))
                        return error;
                    // If quantity is fixed, then pre-check its minimum size.
                    if (term.quantityType == QuantifierType::FixedCount)
                        currentInputPosition += term.parentheses.disjunction->m_minimumSize;
                    term.inputPosition = currentInputPosition;
                } else if (term.parentheses.isTerminal) {
                    currentCallFrameSize += YarrStackSpaceForBackTrackInfoParenthesesTerminal;
                    if (currentCallFrameSize.hasOverflowed())
                        return ErrorCode::FrameTooLarge;
                    error = setupDisjunctionOffsets(term.parentheses.disjunction, currentCallFrameSize, currentInputPosition, currentCallFrameSize);
                    if (hasError(error))
                        return error;
                    term.inputPosition = currentInputPosition;
                } else {
                    term.inputPosition = currentInputPosition;
                    currentCallFrameSize += YarrStackSpaceForBackTrackInfoParentheses;
                    if (currentCallFrameSize.hasOverflowed())
                        return ErrorCode::FrameTooLarge;
                    error = setupDisjunctionOffsets(term.parentheses.disjunction, currentCallFrameSize, currentInputPosition, currentCallFrameSize);
                    if (hasError(error))
                        return error;
                    // The JIT saves this group's interior frame slots [base+4, m_callFrameSize) into a
                    // ParenContext using indices relative to base+4, so the saved-frame area only needs to
                    // hold the max size across all repeating groups.
                    unsigned innerFrameBase = term.frameLocation + YarrStackSpaceForBackTrackInfoParentheses;
                    ASSERT(term.parentheses.disjunction->m_callFrameSize >= innerFrameBase);
                    m_pattern.m_maxParenContextFrameSize = std::max(m_pattern.m_maxParenContextFrameSize, term.parentheses.disjunction->m_callFrameSize - innerFrameBase);
                }
                // Fixed count of 1 could be accepted, if they have a fixed size *AND* if all alternatives are of the same length.
                alternative->m_hasFixedSize = false;
                break;

            case PatternTerm::Type::ParentheticalAssertion: {
                unsigned disjunctionInitialInputPosition = (term.matchDirection() == Forward) ? currentInputPosition.value() : 0;
                term.inputPosition = currentInputPosition;
                term.frameLocation = currentCallFrameSize;
                currentCallFrameSize += YarrStackSpaceForBackTrackInfoParentheticalAssertion;
                if (currentCallFrameSize.hasOverflowed())
                    return ErrorCode::FrameTooLarge;
                error = setupDisjunctionOffsets(term.parentheses.disjunction, currentCallFrameSize, disjunctionInitialInputPosition, currentCallFrameSize);
                if (hasError(error))
                    return error;
                break;
            }

            case PatternTerm::Type::DotStarEnclosure:
                ASSERT(!m_pattern.m_saveInitialStartValue);
                alternative->m_hasFixedSize = false;
                term.inputPosition = initialInputPosition;
                m_pattern.m_initialStartValueFrameLocation = currentCallFrameSize;
                currentCallFrameSize += YarrStackSpaceForDotStarEnclosure;
                if (currentCallFrameSize.hasOverflowed())
                    return ErrorCode::FrameTooLarge;
                m_pattern.m_saveInitialStartValue = true;
                break;
            }
            if (currentInputPosition.hasOverflowed())
                return ErrorCode::OffsetTooLarge;
        }

        alternative->m_minimumSize = currentInputPosition - initialInputPosition;
        alternative->m_callFrameSize = currentCallFrameSize.value();
        newCallFrameSize = currentCallFrameSize.value();
        return error;
    }

    ErrorCode setupDisjunctionOffsets(PatternDisjunction* disjunction, CheckedUint32 initialCallFrameSize, unsigned initialInputPosition, CheckedUint32& callFrameSize)
    {
        if (!isSafeToRecurse()) [[unlikely]]
            return ErrorCode::TooManyDisjunctions;

        if ((disjunction != m_pattern.m_body) && (disjunction->m_alternatives.size() > 1)) {
            initialCallFrameSize += YarrStackSpaceForBackTrackInfoAlternative;
            if (initialCallFrameSize.hasOverflowed())
                return ErrorCode::FrameTooLarge;
        }

        bool shareOffsets = (disjunction == m_pattern.m_body);

        unsigned minimumInputSize = UINT_MAX;
        unsigned maximumCallFrameSize = 0;
        bool hasFixedSize = true;
        ErrorCode error = ErrorCode::NoError;

        CheckedUint32 perAlternativeInitial = initialCallFrameSize;
        for (unsigned alt = 0; alt < disjunction->m_alternatives.size(); ++alt) {
            PatternAlternative* alternative = disjunction->m_alternatives[alt].get();
            CheckedUint32 currentAlternativeCallFrameSize;
            error = setupAlternativeOffsets(alternative, perAlternativeInitial, initialInputPosition, currentAlternativeCallFrameSize);
            if (hasError(error))
                return error;
            minimumInputSize = std::min(minimumInputSize, alternative->m_minimumSize);
            maximumCallFrameSize = std::max(maximumCallFrameSize, currentAlternativeCallFrameSize.value());
            hasFixedSize &= alternative->m_hasFixedSize;
            if (alternative->m_minimumSize > INT_MAX)
                m_pattern.m_containsUnsignedLengthPattern = true;
            if (!shareOffsets)
                perAlternativeInitial = currentAlternativeCallFrameSize;
        }

        ASSERT(maximumCallFrameSize >= initialCallFrameSize);

        disjunction->m_hasFixedSize = hasFixedSize;
        disjunction->m_minimumSize = minimumInputSize;
        disjunction->m_callFrameSize = maximumCallFrameSize;
        callFrameSize = maximumCallFrameSize;
        return error;
    }

    ErrorCode setupOffsets()
    {
        // FIXME: Yarr should not use the stack to handle subpatterns (rdar://problem/26436314).
        CheckedUint32 ignoredCallFrameSize;
        return setupDisjunctionOffsets(m_pattern.m_body, 0, 0, ignoredCallFrameSize);
    }

    // This optimization identifies sets of parentheses that we will never need to backtrack.
    // In these cases we do not need to store state from prior iterations.
    // We can presently avoid backtracking for:
    //   * where the parens are at the end of the regular expression (last term in any of the
    //     alternatives of the main body disjunction).
    //   * where the parens are non-capturing, and quantified unbounded greedy (*).
    //   * where the parens do not contain any capturing subpatterns.
    //   * Where the parens contains a BOL anchored non-captured subpattern with a single
    //     alternative of fixed strings, e.g. /^(?:foo|bar|baz).
    //     In such a case we can simplify matching a little more by stopping at the first
    //     matched string alternative, without jumping to backtracking doe to fixup offests.
    //     Instead we fixup the offsets, if needed, at the top of the next alternative's
    //     matching JIT code.
    void checkForTerminalParentheses()
    {
        // For match-only patterns capture results are never observed, so the string-list optimization
        // may run even when the pattern declares capturing subpatterns, and a capturing group wrapping
        // a fixed string (e.g. "(t0)") may be treated as that string. Backreferences and named groups
        // can still observe captures even in match-only mode, so keep the conservative bail for them.
        bool ignoreCaptures = !capturesAreObservable();

        auto& alternatives = m_pattern.m_body->m_alternatives;
        bool hasObservableCaptures = m_pattern.m_numSubpatterns && !ignoreCaptures;
        if (!hasObservableCaptures) {
            alternatives.last()->m_isLastAlternative = true;

            if (alternatives.size() == 1 && alternatives[0]->m_startsWithBOL) {
                PatternTermList& terms = alternatives[0]->m_terms;

                bool isStringList = false;

                if (terms.size() >= 2
                    && terms[0].type == PatternTerm::Type::AssertionBOL
                    && terms[1].type == PatternTerm::Type::ParenthesesSubpattern
                    && terms[1].quantityType == QuantifierType::FixedCount
                    && terms[1].quantityMaxCount == 1
                    && !terms[1].parentheses.isCopy
                    && (terms.size() == 2
                        || (terms.size() == 3 && terms[2].type == PatternTerm::Type::AssertionEOL && !m_pattern.multiline()))) {
                    // We start assuming this is a string list and then prove the negative.
                    isStringList = true;

                    PatternTerm& term = terms[1];

                    PatternDisjunction* nestedDisjunction = term.parentheses.disjunction;
                    constexpr unsigned emptyAlternativeNotFound = std::numeric_limits<unsigned>::max();
                    unsigned firstEmptyAlternative = emptyAlternativeNotFound;

                    auto isPureCharacterSequence = [](const PatternTermList& innerTerms) {
                        for (auto& innerTerm : innerTerms) {
                            if (innerTerm.type != PatternTerm::Type::PatternCharacter
                                || innerTerm.quantityType != QuantifierType::FixedCount
                                || innerTerm.quantityMaxCount != 1)
                                return false;
                        }
                        return true;
                    };

                    // When ignoring captures, an alternative that is exactly one once-quantified group
                    // wrapping a pure fixed string (e.g. "(t0)") is equivalent to that string for
                    // matching purposes. Returns the wrapped disjunction so the caller can flatten the
                    // alternative to the group's character terms; nullptr if the shape does not match.
                    auto unwrapSingleGroup = [&](const PatternTermList& innerTerms) -> PatternDisjunction* {
                        if (innerTerms.size() != 1)
                            return nullptr;

                        const PatternTerm& only = innerTerms[0];
                        if (only.type != PatternTerm::Type::ParenthesesSubpattern
                            || only.quantityType != QuantifierType::FixedCount
                            || only.quantityMinCount != 1
                            || only.quantityMaxCount != 1
                            || only.parentheses.isCopy)
                            return nullptr;

                        PatternDisjunction* inner = only.parentheses.disjunction;
                        if (inner->m_alternatives.size() != 1)
                            return nullptr;

                        // Leave an empty capture group (e.g. "()") to the generic path: flattening it to
                        // an empty sequence would hide it from the empty-alternative bookkeeping below,
                        // which scans the pre-flattened terms.
                        if (inner->m_alternatives[0]->m_terms.isEmpty())
                            return nullptr;

                        if (!isPureCharacterSequence(inner->m_alternatives[0]->m_terms))
                            return nullptr;

                        return inner;
                    };

                    // Pass 1: confirm every alternative is a fixed string (possibly after seeing through a
                    // single wrapping group). Do not mutate the tree yet, so a late non-string alternative
                    // never leaves a half-rewritten tree.
                    for (unsigned alt = 0; isStringList && alt < nestedDisjunction->m_alternatives.size(); ++alt) {
                        const auto& innerTerms = nestedDisjunction->m_alternatives[alt]->m_terms;

                        if (innerTerms.isEmpty() && firstEmptyAlternative == emptyAlternativeNotFound)
                            firstEmptyAlternative = alt;

                        if (isPureCharacterSequence(innerTerms))
                            continue;
                        if (ignoreCaptures && unwrapSingleGroup(innerTerms))
                            continue;
                        isStringList = false;
                    }

                    // Pass 2: now that the whole list is confirmed, flatten any wrapped-group alternatives
                    // by replacing the group term with a copy of its character terms.
                    if (isStringList && ignoreCaptures) {
                        for (auto& alternative : nestedDisjunction->m_alternatives) {
                            if (PatternDisjunction* inner = unwrapSingleGroup(alternative->m_terms))
                                alternative->m_terms = inner->m_alternatives[0]->m_terms;
                        }
                    }

                    bool isEOLStringList = terms.size() == 3 && terms[2].type == PatternTerm::Type::AssertionEOL;
                    term.parentheses.isStringList = isStringList;
                    term.parentheses.isEOLStringList = isEOLStringList;

                    // In a non-EOL string list the first empty alternative always matches and ends the match, so later
                    // alternatives are unreachable. Drop them so the empty alternative is last and the JIT can fall through to success.
                    if (isStringList && !isEOLStringList && firstEmptyAlternative != emptyAlternativeNotFound && firstEmptyAlternative + 1 < nestedDisjunction->m_alternatives.size()) {
                        nestedDisjunction->m_alternatives.shrink(firstEmptyAlternative + 1);
                        nestedDisjunction->m_alternatives.last()->m_isLastAlternative = true;
                    }
                }

                if (isStringList)
                    return;
            }
        }

        for (auto& alternative : alternatives) {
            auto& terms = alternative->m_terms;
            if (terms.size()) {
                // Greedy * or + non-capturing parens in the tail position does not need inter-iteration backtracking state.
                // 1. For * case (term.quantityMinCount == 0)
                //
                // Pattern like /(?:AA|A)*/ can never fail, because * succeeds even with zero iterations.
                // And because it is in the tail position, all backtracking are coming from the
                // greedy matching attempt of (?:AA|A). This means that we will never restore the
                // previous iteration's state to explore a different matching. When we failed in the current
                // iteration, we can just say "the matching is complete" because we are at the terminal position.
                //
                // 2. For + case (term.quantityMinCount == 1)
                //
                // Pattern like /(?:AA|A)+/ will need to match at least once. If we failed in this 1st iteration,
                // since this is the initial iteration, we have no context to restore, and we can simply fail.
                // If we matched once and in the second iteration, if we failed to match, then we also do not need
                // to restore to the 1st iteration since we already succeeded the 1st iteration (and + suffices),
                // and since it is a terminal position, we can just say "the matching is complete"
                //
                // As a result, term.quantityMinCount <= 1 cases never require per-iteration ParenContext when
                // we have these greedy patterns at the terminal position. Thus we mark them `isTerminal` to
                // skip ParenContext generation as an optimization.
                //
                // On the other hand, term.quantityMinCount >= 2 cannot work in this way. Let's have a RegExp matching
                // `/(?:AA|A){2,}/.exec("AA")`. The right answer is "AA" since "A" and "A" matches with 2 iterations.
                // But this is achieved by restoring the 1st iteration and taking a different alternative "A" instead of "AA".
                // Thus, inter-iteration backtracking state is necessary for this case.
                PatternTerm& term = terms.last();
                if (term.type == PatternTerm::Type::ParenthesesSubpattern
                    && term.quantityType == QuantifierType::Greedy
                    && term.quantityMinCount <= 1
                    && term.quantityMaxCount == quantifyInfinite
                    && !term.capture()
                    && !term.containsAnyCaptures())
                    term.parentheses.isTerminal = true;
            }
        }
    }

    // (?:[0-9]|[a-z]|_) matches what (?:[0-9a-z_]) matches. Where two of the alternatives match the same character, backtracking
    // from the first to the second only gets to the same state again.
    //
    // Only alternatives next to each other are merged, so the order in which the others are tried stays. A run of nothing but
    // literals is left to the passes that are made for lists of strings.
    //
    // charClass() can take time in proportion to the square of what it is given, so a long run becomes several classes.
    static constexpr size_t maximumSizeOfMergedClass = 1024;

    static size_t sizeOfCharacterClass(const CharacterClass& characterClass)
    {
        return characterClass.m_matches8.size() + characterClass.m_ranges8.size() + characterClass.m_matches32.size() + characterClass.m_ranges32.size();
    }

    void mergeSingleCharacterAlternatives()
    {
        mergeSingleCharacterAlternatives(*m_pattern.m_body);
    }

    void mergeSingleCharacterAlternatives(PatternDisjunction& disjunction)
    {
        if (!isSafeToRecurse()) [[unlikely]]
            return;

        for (auto& alternative : disjunction.m_alternatives) {
            for (auto& term : alternative->m_terms) {
                if (term.type == PatternTerm::Type::ParenthesesSubpattern || term.type == PatternTerm::Type::ParentheticalAssertion)
                    mergeSingleCharacterAlternatives(*term.parentheses.disjunction);
            }
        }

        // How the search for the start of a match is compiled depends on the alternatives of the body.
        if (&disjunction == m_pattern.m_body)
            return;

        auto singleCharacterTerm = [](PatternAlternative& alternative) -> PatternTerm* {
            if (alternative.m_terms.size() != 1)
                return nullptr;
            PatternTerm& term = alternative.m_terms[0];
            if (term.quantityType != QuantifierType::FixedCount || term.quantityMaxCount != 1)
                return nullptr;
            if (term.type == PatternTerm::Type::PatternCharacter)
                return &term;
            if (term.type == PatternTerm::Type::CharacterClass && !term.invert() && !term.characterClass->hasStrings())
                return &term;
            return nullptr;
        };

        auto& alternatives = disjunction.m_alternatives;
        size_t kept = 0;
        for (size_t begin = 0; begin < alternatives.size();) {
            size_t end = begin + 1;
            PatternTerm* first = singleCharacterTerm(*alternatives[begin]);
            bool hasCharacterClass = first && first->type == PatternTerm::Type::CharacterClass;
            if (first) {
                auto sizeOfTerm = [](PatternTerm& term) {
                    return term.type == PatternTerm::Type::CharacterClass ? sizeOfCharacterClass(*term.characterClass) : 1;
                };
                size_t size = sizeOfTerm(*first);
                for (; end < alternatives.size(); ++end) {
                    PatternTerm* term = singleCharacterTerm(*alternatives[end]);
                    if (!term || term->m_currentFlags != first->m_currentFlags || term->matchDirection() != first->matchDirection())
                        break;
                    size += sizeOfTerm(*term);
                    if (size > maximumSizeOfMergedClass)
                        break;
                    hasCharacterClass |= term->type == PatternTerm::Type::CharacterClass;
                }
            }

            bool merges = end - begin > 1 && hasCharacterClass;
            if (merges) {
                CharacterClassConstructor merged(first->ignoreCase(), m_pattern.compileMode());
                for (size_t i = begin; i < end; ++i) {
                    PatternTerm& term = alternatives[i]->m_terms[0];
                    if (term.type == PatternTerm::Type::PatternCharacter)
                        merged.putChar(term.patternCharacter);
                    else
                        merged.append(term.characterClass);
                }
                auto characterClass = merged.charClass();
                CharacterClass* used = characterClass->m_anyCharacter ? m_pattern.anyCharacterClass() : characterClass.get();
                *first = PatternTerm(used, false, first->m_currentFlags, first->matchDirection());
                m_pattern.m_userCharacterClasses.append(WTF::move(characterClass));
            }

            for (size_t i = begin, keptEnd = merges ? begin + 1 : end; i < keptEnd; ++i, ++kept) {
                if (kept != i)
                    alternatives[kept] = WTF::move(alternatives[i]);
            }
            begin = end;
        }
        alternatives.shrink(kept);
        alternatives.last()->m_isLastAlternative = true;
    }

    // checkForTerminalParentheses() explains why a greedy * or + group at the end of the pattern needs no state from earlier
    // iterations: nothing after it can fail, so nothing backtracks into an iteration that has matched. That is as true of the last
    // term of each of its alternatives: what comes after it is the end of the iteration, and then another iteration or none. It
    // is also true of the last term of a group that runs once and is itself in such a position. In
    //     /(?:\w+|(?:\[[^\]]*\])+|:\w+(?:\(|\w|\))*)*/
    // all three groups that repeat are.
    //
    // One thing after such a group can fail: an enclosing group rejects an iteration that matched the empty string. Then this
    // group has matched the empty string too, so none of its iterations has completed, and it has nothing else to try.
    //
    // Unlike isTerminal this does not change the frame, and the interpreter does not look at it. There, backtracking into a
    // terminal group is a crash.
    void markTailLoops()
    {
        for (auto& alternative : m_pattern.m_body->m_alternatives)
            markTailLoops(*alternative);
    }

    void markTailLoops(PatternAlternative& alternative)
    {
        if (!isSafeToRecurse()) [[unlikely]]
            return;
        if (alternative.m_terms.isEmpty())
            return;
        PatternTerm& term = alternative.m_terms.last();
        if (term.type != PatternTerm::Type::ParenthesesSubpattern || term.matchDirection() != Forward || term.parentheses.isCopy || term.parentheses.isStringList)
            return;

        if (term.quantityMaxCount != 1) {
            // A failed iteration leaves the captures it has set. Only a ParenContext puts back those of the iteration before.
            bool hasObservableCaptures = (term.capture() || term.containsAnyCaptures()) && capturesAreObservable();
            if (term.quantityType != QuantifierType::Greedy || term.quantityMinCount > 1 || term.quantityMaxCount != quantifyInfinite || hasObservableCaptures)
                return;
            term.parentheses.isTailLoop = true;
            matchRunsInTailLoop(*term.parentheses.disjunction);
        }

        for (auto& nested : term.parentheses.disjunction->m_alternatives)
            markTailLoops(*nested);
    }

    // In the tail loop /(?:--|[\w-]|\\.)*/, take a character of [\w-] that no earlier alternative can start with: one of \w. There
    // the earlier alternatives fail and [\w-] matches, which is an iteration. So after [\w-] has matched, a run of \w can be matched
    // without going around the loop: /(?:--|[\w-]\w*|\\.)*/. Nothing backtracks into a tail loop, so nothing can tell how many
    // iterations matched the run. (A set of first characters that is too large only makes the run shorter.)
    void matchRunsInTailLoop(PatternDisjunction& disjunction)
    {
        // What the alternatives so far can start with.
        std::optional<CharacterClassConstructor> starts;
        std::optional<OptionSet<Flags>> flags;

        // An alternative costs time in proportion to the sizes of `starts` and of its class. That would be N * N for a loop of N
        // alternatives, and a class like \p{L} is large for its five characters of source. So the pass has this much to spend,
        // about seven times what /(?:--|\p{L}|\p{N}|\\.)*/u takes. The alternatives that are left stay as they were written.
        size_t budget = 1 << 14;

        for (auto& alternative : disjunction.m_alternatives) {
            if (alternative->m_terms.isEmpty())
                return;
            PatternTerm& first = alternative->m_terms[0];
            bool isCharacter = first.type == PatternTerm::Type::PatternCharacter;
            bool isCharacterClass = first.type == PatternTerm::Type::CharacterClass && !first.characterClass->hasStrings();
            if ((!isCharacter && !isCharacterClass) || first.quantityType != QuantifierType::FixedCount || !first.quantityMaxCount || first.matchDirection() != Forward)
                return;
            if (!flags) {
                flags = first.m_currentFlags;
                starts.emplace(first.ignoreCase(), m_pattern.compileMode());
            } else if (*flags != first.m_currentFlags)
                return;

            size_t cost = starts->size() + 1;
            if (isCharacterClass)
                cost += sizeOfCharacterClass(*first.characterClass);
            if (cost > budget)
                return;
            budget -= cost;

            if (isCharacterClass && !first.invert() && alternative->m_terms.size() == 1 && first.quantityMaxCount == 1) {
                // Both sets are closed under case folding already, if the pattern ignores case.
                CharacterClassConstructor run(false, CompileMode::UnicodeSets);
                run.appendDifference(*first.characterClass, *starts);
                auto runClass = run.charClass();
                if (!runClass->m_matches8.isEmpty() || !runClass->m_ranges8.isEmpty() || !runClass->m_matches32.isEmpty() || !runClass->m_ranges32.isEmpty()) {
                    CharacterClass* used = runClass->m_anyCharacter ? m_pattern.anyCharacterClass() : runClass.get();
                    PatternTerm runTerm(used, false, first.m_currentFlags, Forward);
                    runTerm.quantify(quantifyInfinite, QuantifierType::Greedy);
                    starts->append(first.characterClass);
                    alternative->m_terms.append(runTerm); // `first` is gone.
                    m_pattern.m_userCharacterClasses.append(WTF::move(runClass));
                    continue;
                }
            }

            if (isCharacter)
                starts->putChar(first.patternCharacter);
            else if (first.invert())
                starts->appendInverted(first.characterClass);
            else
                starts->append(first.characterClass);
        }
    }

    // Auto-possessification optimization
    //
    // "Possessive Quantifier" is yet another quantifier type supported in non-JS RegExp engines (e.g. PCRE2).
    // https://www.pcre.org/current/doc/html/pcre2syntax.html
    // It is like /a++/, /a*+/. This is different from Greedy quantifier (/a+/, /a*/) in particular it never does backtracking.
    // Once it greedily matches, even if the subsequent pattern fails, we do not do backtracking. For example,
    //
    // /.*+b/ and "textb". In /.*b/ case, .* will do backtrack to spare "b" for the subsequent pattern. But possessive quantifier
    // drains all text input in this case and never doing backtracking, thus match fails.
    //
    // The benefit of possessive quantifier is it can eliminate the cost of backtracking, so failure becomes quick due to removal
    // of backtracking.
    //
    // While JS RegExp does not support possessive quantifiers, we can internally support and convert patterns to possessive quantifier
    // if we can find this term's backtracking never produces the potentially matching cases for the subsequent patterns.
    //
    // Let's show an example. A greedy single-character term `T` immediately followed by a mandatory term `U` whose first character
    // can never be a character that `T` matches is effectively possessive. Once `T` has matched greedily, giving characters back
    // can never let `U` match (a given-back position still holds a `T` character, which `U` rejects), so all of the backtracking the
    // engine would do into `T` is futile. We mark such a `T` so the JIT can skip generating (and running) that dead backtracking.

    struct TermsBehindGroup {
        const PatternAlternative* alternative;
        unsigned index;
        const TermsBehindGroup* outer;
    };
    using TermsInOrder = Vector<const PatternTerm*, 16>;
    static constexpr unsigned maxTermsBehindLazyRun = 64;
    // For all the lazy runs together: many of them can stand in front of the same terms.
    unsigned m_termsLeftToVisitBehindLazyRuns { 1 << 20 };

    bool chargeVisitBehindLazyRun()
    {
        if (!m_termsLeftToVisitBehindLazyRuns)
            return false;
        --m_termsLeftToVisitBehindLazyRuns;
        return true;
    }

    static bool isTakenOnce(const PatternTerm& group)
    {
        return group.quantityType == QuantifierType::FixedCount && group.quantityMinCount == 1 && group.quantityMaxCount == 1 && !group.parentheses.isCopy;
    }

    static bool isOneUnit(const PatternTerm& term)
    {
        return (term.type == PatternTerm::Type::PatternCharacter || term.type == PatternTerm::Type::CharacterClass) && term.matchDirection() == Forward && term.m_matchedSet != CharacterSetID::Unknown;
    }

    static bool isRunWithoutUpperBound(const PatternTerm& term)
    {
        return isOneUnit(term) && term.quantityType != QuantifierType::FixedCount && !term.quantityMinCount && term.quantityMaxCount == quantifyInfinite;
    }

    // The terms that a match goes through from a place on, up to the end of the pattern or of the lookahead. A group that is taken once and has one alternative gives its terms.
    bool collectTermsBehind(const PatternAlternative* alternative, unsigned index, const TermsBehindGroup* outer, TermsInOrder& terms)
    {
        if (!isSafeToRecurse()) [[unlikely]]
            return false;
        for (;;) {
            for (; index < alternative->m_terms.size(); ++index) {
                const PatternTerm& term = alternative->m_terms[index];
                if (!chargeVisitBehindLazyRun())
                    return false;
                if (term.type == PatternTerm::Type::ParenthesesSubpattern && isTakenOnce(term) && term.matchDirection() == Forward && term.parentheses.disjunction->m_alternatives.size() == 1) {
                    TermsBehindGroup behind { alternative, index + 1, outer };
                    return collectTermsBehind(term.parentheses.disjunction->m_alternatives[0].get(), 0, &behind, terms);
                }
                if (terms.size() == maxTermsBehindLazyRun)
                    return false;
                terms.append(&term);
            }
            if (!outer)
                return true;
            if (!chargeVisitBehindLazyRun())
                return false;
            alternative = outer->alternative;
            index = outer->index;
            outer = outer->outer;
        }
    }

    // Whether the search from the term on depends on the position alone, and the JIT counts no turns in it: it gives a match up by their number.
    bool dependsOnPositionAlone(const PatternTerm& term)
    {
        if (!chargeVisitBehindLazyRun() || !isSafeToRecurse())
            return false;
        switch (term.type) {
        case PatternTerm::Type::NumberedBackReference:
        case PatternTerm::Type::NamedBackReference:
        case PatternTerm::Type::DotStarEnclosure:
            return false;
        case PatternTerm::Type::ParenthesesSubpattern:
            if (term.quantityMaxCount != 1 || term.parentheses.isCopy)
                return false;
            [[fallthrough]];
        case PatternTerm::Type::ParentheticalAssertion:
            return std::ranges::all_of(term.parentheses.disjunction->m_alternatives, [&](auto& alternative) {
                return chargeVisitBehindLazyRun() && std::ranges::all_of(alternative->m_terms, [&](const PatternTerm& nested) {
                    return dependsOnPositionAlone(nested);
                });
            });
        default:
            return true;
        }
    }

    static bool isSubset(const CharacterSet& inner, const CharacterSet& outer)
    {
        auto candidate = outer.ranges.begin();
        for (auto [begin, end] : inner.ranges) {
            while (candidate != outer.ranges.end() && candidate->second < begin)
                ++candidate;
            if (candidate == outer.ranges.end() || candidate->first > begin || candidate->second < end)
                return false;
        }
        return true;
    }

    template<typename Functor>
    static void forEachRangeOfDifference(const CharacterSet& set, const CharacterSet& without, const Functor& functor)
    {
        auto cut = without.ranges.begin();
        for (auto [begin, end] : set.ranges) {
            while (cut != without.ranges.end() && cut->second < begin)
                ++cut;
            bool reachesEnd = false;
            for (auto next = cut; next != without.ranges.end() && next->first <= end && !reachesEnd; ++next) {
                if (next->first > begin)
                    functor(begin, next->first - 1);
                reachesEnd = next->second >= end;
                begin = next->second + 1;
            }
            if (!reachesEnd)
                functor(begin, end);
        }
    }

    // .*?\] stops at the first ], as [^\]]*\] does, unless what stands behind the ] fails there and matches behind a later ]. That cannot be
    // - where nothing stands behind it: the pattern, or the lookahead, which is not gone back into, ends there;
    // - where another run without an upper bound stands behind it that takes all the first run takes, and the ]. Entered behind a later ], it has only ends that it had behind the
    //   first, and the search from an end depends on the position alone. Steps of one unit may stand between the two: where one fails, the first run cannot go on, and no earlier step can
    //   take that unit behind a later ], so each step holds the run, the ] and the step in front of it.
    // The run that stops there never goes back, and \[.*?\].*?# no longer walks to the end of the line from every ].
    bool stopsAtFirstEnd(const PatternTerm& run, const TermsInOrder& behind)
    {
        auto& sets = m_pattern.m_firstFollowSets;
        if (behind.isEmpty() || !isOneUnit(*behind[0]) || behind[0]->quantityType != QuantifierType::FixedCount || behind[0]->quantityMaxCount != 1)
            return false;
        if (behind.size() == 1)
            return true;
        const CharacterSet& members = sets.set(run.m_matchedSet);
        const CharacterSet& end = sets.set(behind[0]->m_matchedSet);
        auto holdsRunAndEnd = [&](const PatternTerm& term) {
            return isSubset(members, sets.set(term.m_matchedSet)) && isSubset(end, sets.set(term.m_matchedSet));
        };
        unsigned next = 1;
        while (next < behind.size() && isOneUnit(*behind[next]) && behind[next]->quantityType == QuantifierType::FixedCount)
            ++next;
        if (next == behind.size() || !isRunWithoutUpperBound(*behind[next]) || !holdsRunAndEnd(*behind[next]))
            return false;
        for (unsigned step = 1; step < next; ++step) {
            if (!holdsRunAndEnd(*behind[step]) || !isSubset(sets.set(behind[step]->m_matchedSet), sets.set(behind[next]->m_matchedSet)))
                return false;
            if (step > 1 && !isSubset(sets.set(behind[step - 1]->m_matchedSet), sets.set(behind[step]->m_matchedSet)))
                return false;
        }
        return std::ranges::all_of(behind.span().subspan(next + 1), [&](const PatternTerm* term) {
            return dependsOnPositionAlone(*term);
        });
    }

    bool replaceLazyRunsThatStopAtFirstEnd(PatternDisjunction& disjunction, const TermsBehindGroup* outer)
    {
        if (!isSafeToRecurse()) [[unlikely]]
            return false;
        bool hasReplaced = false;
        auto& sets = m_pattern.m_firstFollowSets;
        for (auto& alternative : disjunction.m_alternatives) {
            for (unsigned i = 0; i < alternative->m_terms.size(); ++i) {
                PatternTerm& term = alternative->m_terms[i];
                if (term.matchDirection() != Forward)
                    continue;
                if (term.type == PatternTerm::Type::ParentheticalAssertion) {
                    hasReplaced |= replaceLazyRunsThatStopAtFirstEnd(*term.parentheses.disjunction, nullptr);
                    continue;
                }
                if (term.type == PatternTerm::Type::ParenthesesSubpattern) {
                    // What stands behind a run in a repeated group depends on the turn.
                    if (isTakenOnce(term)) {
                        TermsBehindGroup behind { alternative.get(), i + 1, outer };
                        hasReplaced |= replaceLazyRunsThatStopAtFirstEnd(*term.parentheses.disjunction, &behind);
                    }
                    continue;
                }
                if (!isRunWithoutUpperBound(term) || term.quantityType != QuantifierType::NonGreedy)
                    continue;
                TermsInOrder behind;
                if (!collectTermsBehind(alternative.get(), i + 1, outer, behind) || !stopsAtFirstEnd(term, behind))
                    continue;
                // The sets hold code points up to 0x10ffff, and putRange() in CompileMode::Legacy takes UTF-16 code units only.
                CharacterClassConstructor membersButEnd(false, CompileMode::UnicodeSets);
                bool hasMembers = false;
                forEachRangeOfDifference(sets.set(term.m_matchedSet), sets.set(behind[0]->m_matchedSet), [&](char32_t begin, char32_t end) {
                    membersButEnd.putRange(begin, end);
                    hasMembers = true;
                });
                if (!hasMembers)
                    continue;
                auto characterClass = membersButEnd.charClass();
                term.type = PatternTerm::Type::CharacterClass;
                term.characterClass = characterClass.get();
                term.m_invert = false;
                term.quantityType = QuantifierType::Greedy;
                m_pattern.m_userCharacterClasses.append(WTF::move(characterClass));
                hasReplaced = true;
            }
        }
        return hasReplaced;
    }

    bool replaceLazyRunsThatStopAtFirstEnd()
    {
        return !m_pattern.eitherUnicode() && replaceLazyRunsThatStopAtFirstEnd(*m_pattern.m_body, nullptr);
    }

    void optimizePossessiveQuantifiers()
    {
        auto termMatchesCharacter = [&](const PatternTerm& term, char32_t ch) -> TriState {
            if (term.type == PatternTerm::Type::PatternCharacter) {
                char32_t pc = term.patternCharacter;
                if (pc == ch)
                    return TriState::True;
                if (term.ignoreCase()) {
                    if (!isASCII(pc) || !isASCII(ch))
                        return TriState::Indeterminate;
                    if (toASCIIUpper(pc) == toASCIIUpper(ch))
                        return TriState::True;
                }
                return TriState::False;
            }

            ASSERT(term.type == PatternTerm::Type::CharacterClass);
            TriState raw = classContainsCodePoint(*term.characterClass, ch);
            if (raw == TriState::Indeterminate)
                return TriState::Indeterminate;
            if (term.invert())
                return raw == TriState::True ? TriState::False : TriState::True;
            return raw;
        };

        // Returns true if and only if `next` (the term right after the greedy term) is mandatory and its
        // first character is provably disjoint from `greedy`'s set.
        auto followerForcesPossessive = [&](const PatternTerm& greedy, const PatternTerm& next) -> bool {
            if (next.type != PatternTerm::Type::PatternCharacter)
                return false;

            if (next.quantityType != QuantifierType::FixedCount || next.quantityMinCount < 1)
                return false;

            // Every character `next` would accept must be rejected by `greedy`.
            char32_t fc = next.patternCharacter;
            if (termMatchesCharacter(greedy, fc) != TriState::False)
                return false;

            if (next.ignoreCase()) {
                if (!isASCII(fc))
                    return false; // Don't reason about non-ASCII case folds.

                if (termMatchesCharacter(greedy, toASCIIUpper(fc)) != TriState::False)
                    return false;

                if (termMatchesCharacter(greedy, toASCIILower(fc)) != TriState::False)
                    return false;
            }
            return true;
        };

        auto isPossessifiableGreedyTerm = [](const PatternTerm& term) -> bool {
            return term.quantityType == QuantifierType::Greedy && (term.type == PatternTerm::Type::PatternCharacter || term.type == PatternTerm::Type::CharacterClass);
        };

        for (auto& disjunction : m_pattern.m_disjunctions) {
            for (auto& alternative : disjunction->m_alternatives) {
                if (alternative->matchDirection() != Forward)
                    continue;

                auto& terms = alternative->m_terms;
                for (unsigned i = 1; i < terms.size(); ++i) {
                    PatternTerm& current = terms[i - 1];
                    PatternTerm& next = terms[i];
                    if (!isPossessifiableGreedyTerm(current))
                        continue;

                    if (!followerForcesPossessive(current, next))
                        continue;

                    current.m_possessive = true;
                }
            }
        }
    }

    // m_startsWithBOL means "every match of this alternative begins at the start of the input", which
    // is what optimizeBOL() turns into onceThrough. This pass is the authoritative source of the flag,
    // so it runs before any consumer of it. Returns true when every alternative of `disjunction` must
    // begin at the start of the input.
    bool recomputeStartsWithBOL(PatternDisjunction* disjunction)
    {
        if (!isSafeToRecurse()) [[unlikely]] {
            m_error = ErrorCode::PatternTooLarge;
            return false;
        }

        bool allAlternativesStartWithBOL = true;
        for (auto& alternativeRef : disjunction->m_alternatives) {
            PatternAlternative* alternative = alternativeRef.get();
            bool startsWithBOL = false;
            for (unsigned index = 0; index < alternative->m_terms.size(); ++index) {
                PatternTerm& term = alternative->m_terms[index];
                bool termStartsWithBOL = false;
                switch (term.type) {
                case PatternTerm::Type::AssertionBOL:
                    termStartsWithBOL = term.matchDirection() == Forward;
                    break;
                case PatternTerm::Type::ParenthesesSubpattern:
                case PatternTerm::Type::ParentheticalAssertion:
                    // Recurse even for a non-leading term, whose result goes unused: nested
                    // alternatives carry their own flag and copyTerms() filters on it at every
                    // nesting depth, so all of them have to be recomputed. Only bubble the flag out
                    // of a parenthesis that copyTerms() would let kill its alternative.
                    termStartsWithBOL = recomputeStartsWithBOL(term.parentheses.disjunction)
                        && term.matchDirection() == Forward
                        && parenthesesMustMatch(term);
                    break;
                default:
                    break;
                }
                // Only the leading term can anchor the alternative. Conservative for cases like
                // /\b^a/, matching what the parser already did.
                if (!index)
                    startsWithBOL = termStartsWithBOL;
            }
            alternative->m_startsWithBOL = startsWithBOL;
            if (!startsWithBOL)
                allAlternativesStartWithBOL = false;
        }
        return allAlternativesStartWithBOL;
    }

    bool capturesAreObservable() const
    {
        return m_pattern.m_executionMode == ExecutionMode::IncludeSubpatterns
            || m_pattern.m_containsBackreferences
            || m_pattern.m_hasNamedCaptureGroups
            || m_pattern.m_numDuplicateNamedCaptureGroups
            || m_pattern.m_containsLookbehinds;
    }

    // Returns true if the disjunction can always match the empty string: some alternative has only
    // terms that may be skipped. An assertion may fail, so it is not such a term.
    bool dropMinimumOfGroupsThatCanAlwaysMatchEmpty(PatternDisjunction& disjunction)
    {
        if (!isSafeToRecurse()) [[unlikely]] {
            m_error = ErrorCode::TooManyDisjunctions; // What setupOffsets() reports for the same pattern.
            return false;
        }

        bool canAlwaysMatchEmpty = false;
        for (auto& alternative : disjunction.m_alternatives) {
            bool allTermsCanBeSkipped = true;
            for (auto& term : alternative->m_terms) {
                bool canBeSkipped = false;
                switch (term.type) {
                case PatternTerm::Type::PatternCharacter:
                case PatternTerm::Type::CharacterClass:
                case PatternTerm::Type::NumberedBackReference:
                case PatternTerm::Type::NamedBackReference:
                    canBeSkipped = !term.quantityMinCount;
                    break;
                case PatternTerm::Type::ParentheticalAssertion:
                    dropMinimumOfGroupsThatCanAlwaysMatchEmpty(*term.parentheses.disjunction);
                    break;
                case PatternTerm::Type::ParenthesesSubpattern: {
                    bool bodyCanAlwaysMatchEmpty = dropMinimumOfGroupsThatCanAlwaysMatchEmpty(*term.parentheses.disjunction);
                    if (bodyCanAlwaysMatchEmpty
                        && term.quantityMinCount
                        && term.quantityMaxCount == quantifyInfinite
                        && term.quantityType == QuantifierType::Greedy
                        && term.matchDirection() == Forward
                        && !((term.capture() || term.containsAnyCaptures()) && capturesAreObservable()))
                        term.quantityMinCount = 0;
                    canBeSkipped = bodyCanAlwaysMatchEmpty || !term.quantityMinCount;
                    break;
                }
                default:
                    break;
                }
                allTermsCanBeSkipped &= canBeSkipped;
            }
            canAlwaysMatchEmpty |= allTermsCanBeSkipped;
        }
        return canAlwaysMatchEmpty;
    }

    // /(?:X)+/ and /(?:X)*/ match the same text when X can always match the empty string. All that
    // the minimum adds is a required iteration that may be empty, and what follows an empty
    // iteration is /(?:X)*/ at the same index. So /(?:X)+/ tries the end positions of /(?:X)*/ in
    // the same order, some of them twice. They differ in the captures that an empty iteration sets,
    // which is why those must not be observable. This does not hold for a non-greedy quantifier,
    // which would rather stop before the first iteration, or for a maximum, which the empty
    // iteration counts against.
    //
    // YarrJIT handles an empty iteration of a group without a minimum. With a minimum it leaves
    // the whole match to the interpreter: see m_abortExecution.
    void dropMinimumOfGroupsThatCanAlwaysMatchEmpty()
    {
        dropMinimumOfGroupsThatCanAlwaysMatchEmpty(*m_pattern.m_body);
    }

    void recomputeStartsWithBOL()
    {
        // No leading `^` anywhere means the parser never set the flag.
        if (m_pattern.m_containsBOL)
            recomputeStartsWithBOL(m_pattern.m_body);
    }

    void optimizeBOL()
    {
        // Look for expressions containing beginning of line (^) anchoring and unroll them.
        // e.g. /^a|^b|c/ becomes /^a|^b|c/ which is executed once followed by /c/ which loops
        // This code relies on recomputeStartsWithBOL() having tagged the alternatives with
        // m_startsWithBOL, and on m_containsBOL from the parsing code.
        // At this point, this is only valid for non-multiline expressions.
        PatternDisjunction* disjunction = m_pattern.m_body;
        
        // We'll start by being safe, since `m` mode could change with modifiers
        if (m_pattern.m_containsModifiers || !m_pattern.m_containsBOL || m_pattern.multiline())
            return;
        
        PatternDisjunction* loopDisjunction = copyDisjunction(disjunction, /* filterStartsWithBOL */ true);

        // Set alternatives in disjunction to "onceThrough"
        for (unsigned alt = 0; alt < disjunction->m_alternatives.size(); ++alt)
            disjunction->m_alternatives[alt]->setOnceThrough();

        if (loopDisjunction) {
            // Move alternatives from loopDisjunction to disjunction
            for (unsigned alt = 0; alt < loopDisjunction->m_alternatives.size(); ++alt)
                disjunction->m_alternatives.append(loopDisjunction->m_alternatives[alt].release());

            loopDisjunction->m_alternatives.clear();
        }
    }

    // Below these alternative counts the plainer code shapes the JIT emits
    // for a short alternation (fused literal compares, the two-alternative
    // SIMD scan, frame-free inlinable groups) beat the rewrites; the transforms
    // pay for themselves only on wide alternations.
    static constexpr size_t alternationFactoringMinRun = 8; // prefix factoring / top-level fold
    static constexpr size_t alternationWrapMinRunWhenFrameFree = 16;

    static bool alternativeNeedsFrame(const PatternAlternative& alternative)
    {
        for (auto& term : alternative.m_terms) {
            switch (term.type) {
            case PatternTerm::Type::AssertionBOL:
            case PatternTerm::Type::AssertionEOL:
            case PatternTerm::Type::AssertionWordBoundary:
                continue;
            case PatternTerm::Type::PatternCharacter:
            case PatternTerm::Type::CharacterClass:
                if (term.quantityType == QuantifierType::FixedCount)
                    continue;
                return true;
            default:
                return true;
            }
        }
        return false;
    }
    static constexpr size_t factoringBudgetBase = 1 << 16;
    static constexpr size_t factoringBudgetPerTerm = 16;
    size_t m_factoringBudget { 0 };

    bool chargeFactoringBudget(size_t cost)
    {
        if (cost > m_factoringBudget) {
            m_factoringBudget = 0;
            return false;
        }
        m_factoringBudget -= cost;
        return true;
    }

    // Alternation prefix factoring.
    //
    // Alternatives are tried leftmost-first, so their order is observable -- but
    // only between alternatives that can match at the same starting position.
    // Two alternatives that must begin with different literal characters have
    // disjoint starting points, so a maximal run of consecutive alternatives
    // that each begin with a (non-optional, case-sensitive) literal character
    // may be stably sorted by that character and then merged on common
    // prefixes:  /aq|bx|ar|by/ becomes /a(?:q|r)|b(?:x|y)/. Stability keeps
    // same-first-character alternatives in source order, and any alternative
    // that does not start with such a character (a class, group, anchor,
    // optional atom, or the empty alternative) is a barrier that no reordering
    // crosses. The rewrite is applied recursively to the factored suffixes. It
    // is a pure pattern-level equivalence, so both the JIT and the interpreter
    // see the factored form.

    // The leading literal character of an alternative, if its first term is a
    // fixed, case-sensitive pattern character that must consume input.
    std::optional<char32_t> firstLiteralCharacter(const PatternAlternative& alternative)
    {
        if (alternative.m_terms.isEmpty())
            return std::nullopt;
        const PatternTerm& term = alternative.m_terms[0];
        if (term.type != PatternTerm::Type::PatternCharacter)
            return std::nullopt;
        if (term.quantityType != QuantifierType::FixedCount || term.quantityMinCount != 1 || term.quantityMaxCount != 1)
            return std::nullopt;
        if (term.ignoreCase() || term.matchDirection() != Forward)
            return std::nullopt;
        return term.patternCharacter;
    }

    // Two leading terms match for prefix purposes only if they are the same
    // fixed, case-sensitive pattern character.
    static bool isSameLiteralTerm(const PatternTerm& a, const PatternTerm& b)
    {
        return a.type == PatternTerm::Type::PatternCharacter
            && b.type == PatternTerm::Type::PatternCharacter
            && a.quantityType == QuantifierType::FixedCount && b.quantityType == QuantifierType::FixedCount
            && a.quantityMinCount == 1 && a.quantityMaxCount == 1
            && b.quantityMinCount == 1 && b.quantityMaxCount == 1
            && !a.ignoreCase() && !b.ignoreCase()
            && a.matchDirection() == Forward && b.matchDirection() == Forward
            && a.patternCharacter == b.patternCharacter;
    }

    // Merge a group of alternatives (already known to share their leading
    // literal term) into a single alternative:  a X | a Y | a Z  ->  a (?: X | Y | Z),
    // with the longest common literal prefix hoisted and the suffixes factored
    // recursively. `members` are removed from their owner and re-parented.
    std::unique_ptr<PatternAlternative> mergeSharedPrefix(Vector<std::unique_ptr<PatternAlternative>>&& members)
    {
        ASSERT(members.size() >= 2);

        // Longest common prefix of literal terms across all members. A member
        // that is a prefix of a longer sibling contributes an empty suffix
        // alternative, which keeps its own position in the (stable) order.
        size_t prefixLength = 1;
        for (;; ++prefixLength) {
            const auto& first = members[0]->m_terms;
            if (prefixLength >= first.size())
                break;
            bool allShare = true;
            for (auto& member : members) {
                if (prefixLength >= member->m_terms.size() || !isSameLiteralTerm(first[prefixLength], member->m_terms[prefixLength])) {
                    allShare = false;
                    break;
                }
            }
            if (!allShare)
                break;
        }

        auto merged = makeUnique<PatternAlternative>(members[0]->m_parent, members[0]->m_firstSubpatternId);
        for (size_t i = 0; i < prefixLength; ++i)
            merged->m_terms.append(members[0]->m_terms[i]);

        // The suffix disjunction holds each member's remaining terms, in the
        // members' (stable, first-character-sorted) order. The group's capture
        // span is computed from the terms (see accumulateCaptureRange).
        auto suffixDisjunction = makeUnique<PatternDisjunction>();
        unsigned firstCaptureId = std::numeric_limits<unsigned>::max();
        unsigned lastCaptureId = 0;
        bool containsBOL = false;
        for (auto& member : members) {
            PatternAlternative* suffix = suffixDisjunction->addNewAlternative(member->m_firstSubpatternId);
            suffix->m_lastSubpatternId = member->m_lastSubpatternId;
            suffix->m_containsBOL = member->m_containsBOL;
            suffix->m_terms.reserveInitialCapacity(member->m_terms.size() - prefixLength);
            for (size_t i = prefixLength; i < member->m_terms.size(); ++i)
                suffix->m_terms.append(WTF::move(member->m_terms[i]));
            chargeFactoringBudget(member->m_terms.size());
            member->m_terms.clear();
            reparentNestedDisjunctions(*suffix);
            clearTerminalMarks(*suffix);
            accumulateCaptureRange(*suffix, firstCaptureId, lastCaptureId);
            containsBOL |= member->m_containsBOL;
        }
        members.clear();
        suffixDisjunction->m_alternatives.last()->m_isLastAlternative = true;

        // Factor the suffixes themselves (a shared second character, and so on).
        factorAlternatives(*suffixDisjunction);

        bool hasCaptures = firstCaptureId <= lastCaptureId;
        merged->m_lastSubpatternId = hasCaptures ? lastCaptureId : 0;
        merged->m_containsBOL = containsBOL;
        PatternTerm group(PatternTerm::Type::ParenthesesSubpattern, hasCaptures ? firstCaptureId : m_pattern.m_numSubpatterns + 1, suffixDisjunction.get(), m_flags, /* capture */ false);
        group.parentheses.lastSubpatternId = hasCaptures ? lastCaptureId : 0;
        merged->m_terms.append(group);
        suffixDisjunction->m_parent = merged.get();
        m_pattern.m_disjunctions.append(WTF::move(suffixDisjunction));
        return merged;
    }

    // A nested group's disjunction points back at its owning alternative; keep
    // that consistent when terms move to a new alternative.
    void reparentNestedDisjunctions(PatternAlternative& alternative)
    {
        for (auto& term : alternative.m_terms) {
            if ((term.type == PatternTerm::Type::ParenthesesSubpattern || term.type == PatternTerm::Type::ParentheticalAssertion) && term.parentheses.disjunction)
                term.parentheses.disjunction->m_parent = &alternative;
        }
    }

    // The [first, last] capture-subpattern ids actually contained in an
    // alternative's terms . Parser bookkeeping on the alternative
    // (m_firstSubpatternId / m_lastSubpatternId) is not reliable enough here:
    // m_lastSubpatternId is only set once a following sibling is parsed, and
    // sorting reorders which alternative comes first.
    static void accumulateCaptureRange(const PatternAlternative& alternative, unsigned& first, unsigned& last)
    {
        // A parenthesis term brackets its own capture (if any) and every capture nested in it as
        // [subpatternId, lastSubpatternId] (a superset after optimizeBOL's copies, which keep their
        // ids; harmless here), so the top-level terms suffice -- no recursion into the nesting.
        for (auto& term : alternative.m_terms) {
            if (term.type != PatternTerm::Type::ParenthesesSubpattern && term.type != PatternTerm::Type::ParentheticalAssertion)
                continue;
            if (!term.containsAnyCaptures())
                continue;
            first = std::min(first, term.parentheses.subpatternId);
            last = std::max(last, term.parentheses.lastSubpatternId);
        }
    }

    // A "terminal" parenthesis is valid only as the last term of a body
    // alternative (nothing after the body can force a backtrack into it). Once
    // an alternative moves inside a nested group that guarantee is gone, so
    // drop the marks (the general once/greedy path is used instead).
    static void clearTerminalMarks(PatternAlternative& alternative)
    {
        for (auto& term : alternative.m_terms) {
            if (term.type == PatternTerm::Type::ParenthesesSubpattern)
                term.parentheses.isTerminal = false;
        }
    }

    // Rewrite `disjunction`'s alternatives in place: sort each barrier-free run
    // by leading literal and merge shared prefixes into nested groups.
    void factorAlternatives(PatternDisjunction& disjunction)
    {
        if (!isSafeToRecurse()) [[unlikely]]
            return;

        auto& alternatives = disjunction.m_alternatives;
        if (!chargeFactoringBudget(alternatives.size()))
            return;
        Vector<std::unique_ptr<PatternAlternative>> result;
        result.reserveInitialCapacity(alternatives.size());

        size_t i = 0;
        while (i < alternatives.size()) {
            // A barrier (no fixed leading literal, or the empty alternative) is
            // copied through untouched and never reordered across.
            if (!firstLiteralCharacter(*alternatives[i]) || alternatives[i]->onceThrough()) {
                result.append(WTF::move(alternatives[i]));
                ++i;
                continue;
            }

            // Gather the maximal run of literal-leading alternatives.
            size_t runStart = i;
            while (i < alternatives.size() && firstLiteralCharacter(*alternatives[i]) && !alternatives[i]->onceThrough())
                ++i;
            size_t runEnd = i;

            // Small alternations are left alone: the sequential JIT path (fused
            // compares, the two-alternative SIMD scan, frame-free inlinable code)
            // is already optimal there, and factoring would forfeit those. The
            // rewrite pays for itself only on large alternations.
            if (runEnd - runStart < alternationFactoringMinRun) {
                for (size_t j = runStart; j < runEnd; ++j)
                    result.append(WTF::move(alternatives[j]));
                continue;
            }

            Vector<std::unique_ptr<PatternAlternative>> run;
            for (size_t j = runStart; j < runEnd; ++j)
                run.append(WTF::move(alternatives[j]));
            std::stable_sort(run.begin(), run.end(), [&](auto& a, auto& b) {
                return *firstLiteralCharacter(*a) < *firstLiteralCharacter(*b);
            });

            // Walk the sorted run, merging each maximal group that shares the
            // leading literal term.
            size_t j = 0;
            while (j < run.size()) {
                size_t groupEnd = j + 1;
                while (groupEnd < run.size() && isSameLiteralTerm(run[j]->m_terms[0], run[groupEnd]->m_terms[0]))
                    ++groupEnd;
                if (groupEnd - j == 1)
                    result.append(WTF::move(run[j]));
                else {
                    Vector<std::unique_ptr<PatternAlternative>> members;
                    for (size_t k = j; k < groupEnd; ++k)
                        members.append(WTF::move(run[k]));
                    auto merged = mergeSharedPrefix(WTF::move(members));
                    merged->m_parent = &disjunction;
                    result.append(WTF::move(merged));
                }
                j = groupEnd;
            }
        }

        // Every alternative was moved into `result`; always reinstall the list
        // (a run that sorted or merged nothing is simply the original order).
        for (auto& alternative : result) {
            alternative->m_parent = &disjunction;
            alternative->m_isLastAlternative = false;
        }
        result.last()->m_isLastAlternative = true;
        alternatives = WTF::move(result);

        // Factor inside pre-existing (source-written) groups too, so that
        // /\b(?:about|above|after)\b/ shares its "a" prefix like a top-level
        // alternation would. Groups synthesized by mergeSharedPrefix were
        // already factored when built; re-running is a harmless no-op. Groups
        // that checkForTerminalParentheses already committed to a specialized
        // code shape (string lists, terminal parentheses) are left alone: that
        // shape is fixed by their alternatives, which restructuring would break.
        //
        // Not beneath a group that can repeat, though: every group factoring creates takes frame
        // slots, sibling alternatives no longer share them (setupDisjunctionOffsets), and a repeating
        // group saves and restores its whole frame span per iteration (and the interpreter sizes
        // its per-iteration context by it) -- a few thousand shared-prefix alternatives under a +
        // turned a 6-slot frame into thousands and ran out of backtracking space after ~6,000
        // iterations. Such groups keep their flat alternatives, as on main.
        for (auto& alternative : alternatives) {
            for (auto& term : alternative->m_terms) {
                if (term.type == PatternTerm::Type::ParenthesesSubpattern && term.parentheses.disjunction && !term.parentheses.isCopy
                    && !term.parentheses.isStringList && !term.parentheses.isTerminal
                    && term.quantityMaxCount == 1
                    && !term.parentheses.disjunction->m_alternatives.isEmpty() && term.matchDirection() == Forward)
                    factorAlternatives(*term.parentheses.disjunction); // (a single alternative has nothing to factor, but its groups may)
            }
        }
    }

    // A large top-level alternation costs one entry attempt per alternative at
    // every candidate position when the alternatives are tried in sequence. Fold
    // the repeated (non-once-through) alternatives into a single alternative
    // holding one non-capturing group -- /X|Y|Z/ is exactly /(?:X|Y|Z)/ -- so
    // that the group's alternatives can be dispatched on their first character.
    // The rewrite itself is engine-neutral; setupOffsets() (which runs after
    // this) lays out the group like any hand-written one.
    void factorAndWrapAlternatives()
    {
        if (!Options::useRegExpAlternationFactoring())
            return;
        m_factoringBudget = factoringBudgetBase;
        for (auto& alternative : m_pattern.m_body->m_alternatives)
            m_factoringBudget += factoringBudgetPerTerm * alternative->m_terms.size();
        factorAlternatives(*m_pattern.m_body);
        wrapAlternativesForDispatch();
    }

    void wrapAlternativesForDispatch()
    {
        PatternDisjunction* body = m_pattern.m_body;
        auto& alternatives = body->m_alternatives;

        // The body is laid out as [onceThrough..., repeated...] (see optimizeBOL).
        size_t firstRepeated = 0;
        while (firstRepeated < alternatives.size() && alternatives[firstRepeated]->onceThrough())
            ++firstRepeated;
        size_t repeatedCount = alternatives.size() - firstRepeated;
        if (repeatedCount < alternationFactoringMinRun)
            return;
        // Every alternative costs the dispatcher at least one entry stub, so a run wider than it
        // accepts (left that wide because factoring could not merge it, e.g. under /i) is never
        // dispatched, and the wrapping group would only add its per-iteration bookkeeping.
        if (repeatedCount > alternationDispatchMaxStubs)
            return;
        if (repeatedCount < alternationWrapMinRunWhenFrameFree) {
            bool needsFrame = false;
            for (size_t i = firstRepeated; i < alternatives.size() && !needsFrame; ++i)
                needsFrame = alternativeNeedsFrame(*alternatives[i]);
            if (!needsFrame)
                return;
        }

        // A DotStarEnclosure records match bounds through the enclosing body
        // alternative; keep such bodies in their existing shape.
        for (size_t i = firstRepeated; i < alternatives.size(); ++i) {
            for (auto& term : alternatives[i]->m_terms) {
                if (term.type == PatternTerm::Type::DotStarEnclosure)
                    return;
            }
        }

        // The group's capture span brackets the captures its alternatives
        // contain, computed from the terms themselves (sorting reorders which
        // alternative is first, and the parser leaves the last body alternative's
        // m_lastSubpatternId unset, so per-alternative bookkeeping is not reliable).
        unsigned firstCaptureId = std::numeric_limits<unsigned>::max();
        unsigned lastCaptureId = 0;
        bool containsBOL = false;
        unsigned startsWithBOLCount = 0;

        auto groupDisjunction = makeUnique<PatternDisjunction>();
        for (size_t i = firstRepeated; i < alternatives.size(); ++i) {
            PatternAlternative* alternative = alternatives[i].get();
            alternative->m_parent = groupDisjunction.get();
            alternative->m_isLastAlternative = false;
            clearTerminalMarks(*alternative);
            accumulateCaptureRange(*alternative, firstCaptureId, lastCaptureId);
            containsBOL |= alternative->m_containsBOL;
            if (alternative->m_startsWithBOL)
                ++startsWithBOLCount;
            groupDisjunction->m_alternatives.append(WTF::move(alternatives[i]));
        }
        groupDisjunction->m_alternatives.last()->m_isLastAlternative = true;
        alternatives.shrink(firstRepeated);

        // With no captures inside, subpatternId > lastSubpatternId makes
        // containsAnyCaptures() false (the convention for capture-free groups).
        bool hasCaptures = firstCaptureId <= lastCaptureId;
        unsigned groupSubpatternId = hasCaptures ? firstCaptureId : m_pattern.m_numSubpatterns + 1;
        unsigned groupLastSubpatternId = hasCaptures ? lastCaptureId : 0;

        PatternAlternative* wrapped = body->addNewAlternative(hasCaptures ? firstCaptureId - 1 : m_pattern.m_numSubpatterns);
        wrapped->m_lastSubpatternId = groupLastSubpatternId;
        wrapped->m_containsBOL = containsBOL;
        wrapped->m_startsWithBOL = startsWithBOLCount == groupDisjunction->m_alternatives.size();
        groupDisjunction->m_parent = wrapped;

        PatternTerm group(PatternTerm::Type::ParenthesesSubpattern, groupSubpatternId, groupDisjunction.get(), m_flags, /* capture */ false);
        group.parentheses.lastSubpatternId = groupLastSubpatternId;
        wrapped->m_terms.append(group);

        m_pattern.m_disjunctions.append(WTF::move(groupDisjunction));
    }

    static bool containsCapturingTerms(PatternAlternative* alternative, size_t firstTermIndex, size_t endIndex)
    {
        PatternTermList& terms = alternative->m_terms;

        ASSERT(endIndex <= terms.size());
        for (size_t termIndex = firstTermIndex; termIndex < endIndex; ++termIndex) {
            PatternTerm& term = terms[termIndex];

            if (term.m_capture)
                return true;

            if ((term.type == PatternTerm::Type::ParenthesesSubpattern || term.type == PatternTerm::Type::ParentheticalAssertion) && term.containsAnyCaptures())
                return true;
        }

        return false;
    }

    // Code point membership of a class (ignoring inversion at the term). Table-backed classes
    // without explicit matches/ranges are answered from the table where the interpreter would
    // (YarrInterpreter's testCharacterClass); an inverted-storage table is Indeterminate.
    static TriState classContainsCodePoint(const CharacterClass& characterClass, char32_t ch)
    {
        if (characterClass.m_anyCharacter)
            return TriState::True;
        if (characterClass.hasStrings())
            return TriState::Indeterminate;
        if (!characterClass.hasSingleCharacters()) {
            if (!characterClass.m_table)
                return TriState::False;
            if (characterClass.m_tableInverted || ch >= CharacterClass::tableSize)
                return TriState::Indeterminate;
            return characterClass.m_table[ch] & (1 << characterClass.m_tableBit) ? TriState::True : TriState::False;
        }
        bool isLatin1Char = isLatin1(ch);
        const auto& matches = isLatin1Char ? characterClass.m_matches8 : characterClass.m_matches32;
        for (auto match : matches) {
            if (match == ch)
                return TriState::True;
        }
        const auto& ranges = isLatin1Char ? characterClass.m_ranges8 : characterClass.m_ranges32;
        for (auto range : ranges) {
            if (ch >= range.begin && ch <= range.end)
                return TriState::True;
        }
        return TriState::False;
    }

    // The ECMAScript LineTerminator code points (what newlineCharacterClass() holds).
    static constexpr char32_t lineTerminators[] = { 0x0a, 0x0d, 0x2028, 0x2029 };
    static bool isLineTerminator(char32_t ch)
    {
        for (char32_t terminator : lineTerminators) {
            if (ch == terminator)
                return true;
        }
        return false;
    }

    static bool characterClassMayMatchNewline(const CharacterClass& characterClass, bool invert)
    {
        for (char32_t ch : lineTerminators) {
            TriState contains = classContainsCodePoint(characterClass, ch);
            if (contains == TriState::Indeterminate || (contains == TriState::True) != invert)
                return true;
        }
        return false;
    }

    // Whether any term in [firstTermIndex, endIndex) could consume a line terminator.
    // Conservative: anything not understood says yes.
    bool termsMayMatchNewline(PatternAlternative* alternative, size_t firstTermIndex, size_t endIndex)
    {
        if (!isSafeToRecurse()) [[unlikely]]
            return true;

        PatternTermList& terms = alternative->m_terms;
        for (size_t termIndex = firstTermIndex; termIndex < endIndex; ++termIndex) {
            PatternTerm& term = terms[termIndex];
            switch (term.type) {
            case PatternTerm::Type::AssertionBOL:
            case PatternTerm::Type::AssertionEOL:
            case PatternTerm::Type::AssertionWordBoundary:
                continue;
            case PatternTerm::Type::PatternCharacter:
                if (!term.quantityMaxCount)
                    continue;
                if (isLineTerminator(term.patternCharacter))
                    return true;
                continue;
            case PatternTerm::Type::CharacterClass:
                if (!term.quantityMaxCount)
                    continue;
                if (characterClassMayMatchNewline(*term.characterClass, term.invert()))
                    return true;
                continue;
            case PatternTerm::Type::ParentheticalAssertion:
                // Lookarounds consume nothing, so they cannot carry the expression's own
                // span across a line terminator (whatever they inspect).
                continue;
            case PatternTerm::Type::ParenthesesSubpattern: {
                PatternDisjunction* nestedDisjunction = term.parentheses.disjunction;
                for (auto& nested : nestedDisjunction->m_alternatives) {
                    if (termsMayMatchNewline(nested.get(), 0, nested->m_terms.size()))
                        return true;
                }
                continue;
            }
            default:
                return true;
            }
        }
        return false;
    }

    // This optimization identifies alternatives in the form of 
    // [^].*[?]<expression>.*[$] for expressions that don't have any 
    // capturing terms. The alternative is changed to <expression> 
    // followed by processing of the dot stars to find and adjust the 
    // beginning and the end of the match.
    void optimizeDotStarWrappedExpressions()
    {
        Vector<std::unique_ptr<PatternAlternative>>& alternatives = m_pattern.m_body->m_alternatives;
        if (alternatives.size() != 1)
            return;

        // A sticky pattern must begin its match exactly at lastIndex, but the enclosure reports the
        // position of the wrapped expression rather than of the leading `.*` it absorbs, so
        // /^.*a.*$/y would fail on "xa" instead of matching the whole string at 0.
        if (m_pattern.sticky())
            return;

        CharacterClass* dotCharacterClass = dotAll() ? m_pattern.anyCharacterClass() : m_pattern.newlineCharacterClass();
        PatternAlternative* alternative = alternatives[0].get();
        PatternTermList& terms = alternative->m_terms;
        if (terms.size() >= 3) {
            bool startsWithBOL = false;
            bool endsWithEOL = false;
            size_t termIndex, firstExpressionTerm;

            termIndex = 0;
            if (terms[termIndex].type == PatternTerm::Type::AssertionBOL) {
                startsWithBOL = true;
                ++termIndex;
            }
            
            PatternTerm& firstNonAnchorTerm = terms[termIndex];
            if (firstNonAnchorTerm.type != PatternTerm::Type::CharacterClass
                || firstNonAnchorTerm.characterClass != dotCharacterClass
                || firstNonAnchorTerm.quantityMinCount
                || firstNonAnchorTerm.quantityMaxCount != quantifyInfinite)
                return;
            
            firstExpressionTerm = termIndex + 1;
            
            termIndex = terms.size() - 1;
            if (terms[termIndex].type == PatternTerm::Type::AssertionEOL) {
                endsWithEOL = true;
                --termIndex;
            }
            
            PatternTerm& lastNonAnchorTerm = terms[termIndex];
            if (lastNonAnchorTerm.type != PatternTerm::Type::CharacterClass
                || lastNonAnchorTerm.characterClass != dotCharacterClass
                || lastNonAnchorTerm.quantityType != QuantifierType::Greedy
                || lastNonAnchorTerm.quantityMinCount
                || lastNonAnchorTerm.quantityMaxCount != quantifyInfinite)
                return;

            size_t endIndex = termIndex;
            if (firstExpressionTerm >= endIndex)
                return;

            // Without /s the enclosure takes the FIRST occurrence of the expression at or
            // after the start and widens it to the enclosing line. Greedy semantics take
            // the LAST split point on that line where the expression matches, which is
            // the same span only if the expression can never itself consume a line
            // terminator: /^.*[e\s].*/ on "eq\n" is "eq\n" (the class takes the \n), not "eq".
            // A trailing non-/m $ pins the end to the input's end regardless, and the start then
            // depends only on the earliest expression start with a newline-free tail, which the
            // enclosure's first-occurrence-then-advance search also finds; keep those (validators
            // like /.*foo\s+bar.*$/) on the fast path.
            if (!dotAll() && !(endsWithEOL && !multiline()) && termsMayMatchNewline(alternative, firstExpressionTerm, endIndex))
                return;

            if (!containsCapturingTerms(alternative, firstExpressionTerm, endIndex)) {
                for (termIndex = terms.size() - 1; termIndex >= endIndex; --termIndex)
                    terms.removeAt(termIndex);

                for (termIndex = firstExpressionTerm; termIndex > 0; --termIndex)
                    terms.removeAt(termIndex - 1);

                terms.append(PatternTerm(startsWithBOL, endsWithEOL, m_flags));

                // The enclosure now carries the anchoring, so the alternative no longer starts with ^.
                alternative->m_startsWithBOL = false;
                m_pattern.m_containsBOL = false;
            }
        }
    }

    void setupNamedCaptures()
    {
        if (!m_pattern.m_hasNamedCaptureGroups)
            return;

        // Finish padding out m_captureGroupNames vector.
        while (m_pattern.m_captureGroupNames.size() <= m_pattern.m_numSubpatterns)
            m_pattern.m_captureGroupNames.append(String());

        for (auto& namedGroupIndicies : m_pattern.m_namedGroupToParenIndices.values()) {
            if (namedGroupIndicies.size() == 2) {
                // Since this named group is only used in one place, i.e. not a duplicate name,
                // make that subpatternId as the only value in the vector.
                ASSERT(namedGroupIndicies[0] == namedGroupIndicies[1]);
                namedGroupIndicies.takeLast();
            }
        }

        if (m_pattern.m_numDuplicateNamedCaptureGroups) {
            m_pattern.m_duplicateNamedGroupForSubpatternId.fill(0, m_pattern.m_numSubpatterns + 1);
            for (auto& namedGroupIndicies : m_pattern.m_namedGroupToParenIndices.values()) {
                if (namedGroupIndicies.size() > 2) {
                    auto duplicateNamedGroupId = namedGroupIndicies[0];
                    for (unsigned i = 1; i < namedGroupIndicies.size(); ++i) {
                        auto subpatternId = namedGroupIndicies[i];
                        ASSERT(!m_pattern.m_duplicateNamedGroupForSubpatternId[subpatternId]);
                        m_pattern.m_duplicateNamedGroupForSubpatternId[subpatternId] = duplicateNamedGroupId;
                    }
                }
            }
        }
    }

    void computeEndAnchoredFixedSize()
    {
        if (m_pattern.multiline() || m_pattern.sticky() || m_pattern.m_containsModifiers || m_pattern.m_containsBOL || m_pattern.m_containsUnsignedLengthPattern || !m_pattern.m_body->m_hasFixedSize || m_pattern.m_saveInitialStartValue)
            return;

        unsigned maximumSize = 0;
        for (auto& alternative : m_pattern.m_body->m_alternatives) {
            if (!alternative->m_hasFixedSize || alternative->m_terms.isEmpty() || alternative->m_terms.last().type != PatternTerm::Type::AssertionEOL)
                return;
            maximumSize = std::max(maximumSize, alternative->m_minimumSize);
        }
        m_pattern.m_endAnchoredFixedSize = maximumSize;
    }

private:
    bool tryExtractCharacterClass()
    {
        auto& alternatives = m_pattern.m_body->m_alternatives;
        if (alternatives.size() != 1)
            return false;

        auto& terms = alternatives[0]->m_terms;
        if (terms.isEmpty() || terms.size() > 2)
            return false;

        for (auto& term : terms) {
            if (term.matchDirection() != Forward)
                return false;
            if (term.type == PatternTerm::Type::CharacterClass) {
                if (term.characterClass->hasStrings())
                    return false;
            } else if (term.type != PatternTerm::Type::PatternCharacter || term.ignoreCase() || term.patternCharacter > 0xffff)
                return false;
        }

        auto& first = terms[0];
        if (first.quantityType != QuantifierType::FixedCount)
            return false;
        if (first.quantityMaxCount != 1)
            return false;

        bool isCharacterClass = first.type == PatternTerm::Type::CharacterClass;
        auto specificPattern = SpecificPattern::CharacterClass;
        if (terms.size() == 1) {
            if (!isCharacterClass)
                return false;
        } else {
            // X+ is X followed by X*.
            auto& second = terms[1];
            if (second.quantityType != QuantifierType::Greedy)
                return false;
            if (second.quantityMinCount)
                return false;
            if (second.quantityMaxCount != quantifyInfinite)
                return false;
            if (second.type != first.type)
                return false;
            if (isCharacterClass) {
                if (second.characterClass != first.characterClass || second.invert() != first.invert())
                    return false;
            } else if (second.patternCharacter != first.patternCharacter)
                return false;
            specificPattern = SpecificPattern::CharacterClassPlus;
        }

        auto set = makeUnique<CharacterSetWithRanges>();
        if (isCharacterClass)
            set->bits = buildCharacterSetBits(*first.characterClass, first.invert(), set->wideRanges);
        else {
            auto character = static_cast<char16_t>(first.patternCharacter);
            set->bits = buildCharacterSetBits(character, character, set->wideRanges);
        }
        m_pattern.m_specificCharacterClass = WTF::move(set);
        m_pattern.m_specificPattern = specificPattern;
        return true;
    }

public:
    void extractSpecificPattern()
    {
        if (m_pattern.m_containsBackreferences)
            return;
        if (m_pattern.m_containsLookbehinds)
            return;
        if (m_pattern.m_containsUnsignedLengthPattern)
            return;
        if (m_pattern.m_containsModifiers)
            return;
        if (m_pattern.m_hasCopiedParenSubexpressions)
            return;
        if (m_pattern.m_hasNamedCaptureGroups)
            return;
        if (m_pattern.m_saveInitialStartValue)
            return;
        if (m_pattern.m_numSubpatterns)
            return;
        if (m_pattern.m_analysis != PatternAnalysis::Skipped && !m_pattern.sticky() && !m_pattern.eitherUnicode() && tryExtractCharacterClass())
            return;
        if (m_pattern.multiline())
            return;
        if (m_pattern.sticky())
            return;
        if (m_pattern.ignoreCase())
            return;

        auto tryExtractAtom = [&]() -> bool {
            if (m_pattern.m_containsBOL)
                return false;
            PatternDisjunction* disjunction = m_pattern.m_body;
            if (!disjunction->m_minimumSize)
                return false;
            auto& alternatives = disjunction->m_alternatives;
            if (alternatives.size() != 1)
                return false;
            StringBuilder builder;
            auto* alternative = alternatives[0].get();
            for (unsigned index = 0; index < alternative->m_terms.size(); ++index) {
                auto& term = alternative->m_terms[index];
                if (term.type != PatternTerm::Type::PatternCharacter)
                    return false;
                if (term.quantityType != QuantifierType::FixedCount)
                    return false;
                if (term.quantityMaxCount != 1)
                    return false;
                if (term.inputPosition != index)
                    return false;
                if (U16_LENGTH(term.patternCharacter) != 1)
                    return false;
                if (m_pattern.eitherUnicode() && U_IS_SURROGATE(term.patternCharacter))
                    return false;
                if (term.m_matchDirection != MatchDirection::Forward)
                    return false;
                builder.append(static_cast<char16_t>(term.patternCharacter));
            }
            String atom = builder.toString();
            if (atom.length() > 0) {
                m_pattern.m_atom = WTF::move(atom);
                m_pattern.m_specificPattern = SpecificPattern::Atom;
                return true;
            }
            return false;
        };

        auto spacesPatternOf = [&](PatternAlternative* alternative) -> SpecificPattern {
            auto& terms = alternative->m_terms;
            if (terms.isEmpty())
                return SpecificPattern::None;

            auto isSpaces = [&](const PatternTerm& term, unsigned inputPosition, QuantifierType quantityType, unsigned minCount, unsigned maxCount) {
                return !term.invert()
                    && term.type == PatternTerm::Type::CharacterClass
                    && term.characterClass == m_pattern.spacesCharacterClass()
                    && term.inputPosition == inputPosition
                    && term.quantityType == quantityType
                    && term.quantityMinCount == minCount
                    && term.quantityMaxCount == maxCount;
            };

            auto& termFirst = terms.first();
            if (!termFirst.invert() && termFirst.type == PatternTerm::Type::AssertionBOL) {
                // ^\s*
                if (terms.size() == 2 && isSpaces(terms[1], 0, QuantifierType::Greedy, 0, quantifyInfinite))
                    return SpecificPattern::LeadingSpacesStar;
                // ^\s+
                if (terms.size() == 3 && isSpaces(terms[1], 0, QuantifierType::FixedCount, 1, 1) && isSpaces(terms[2], 1, QuantifierType::Greedy, 0, quantifyInfinite))
                    return SpecificPattern::LeadingSpacesPlus;
                return SpecificPattern::None;
            }

            auto& termLast = terms.last();
            if (termLast.invert() || termLast.type != PatternTerm::Type::AssertionEOL)
                return SpecificPattern::None;
            // \s*$
            if (terms.size() == 2 && isSpaces(terms[0], 0, QuantifierType::Greedy, 0, quantifyInfinite))
                return SpecificPattern::TrailingSpacesStar;
            // \s+$
            if (terms.size() == 3 && isSpaces(terms[0], 0, QuantifierType::FixedCount, 1, 1) && isSpaces(terms[1], 1, QuantifierType::Greedy, 0, quantifyInfinite))
                return SpecificPattern::TrailingSpacesPlus;
            return SpecificPattern::None;
        };

        auto tryExtractSpaces = [&] -> bool {
            auto& alternatives = m_pattern.m_body->m_alternatives;
            if (alternatives.size() == 1) {
                auto specificPattern = spacesPatternOf(alternatives[0].get());
                if (specificPattern == SpecificPattern::None)
                    return false;
                m_pattern.m_specificPattern = specificPattern;
                return true;
            }

            // optimizeBOL() appends a copy of every alternative that does not start with ^, so ^\s*|\s*$
            // arrives here as the three alternatives ^\s*, \s*$, and \s*$.
            if (alternatives.size() != 3)
                return false;
            auto leading = spacesPatternOf(alternatives[0].get());
            auto trailing = spacesPatternOf(alternatives[1].get());
            if (spacesPatternOf(alternatives[2].get()) != trailing)
                return false;
            if (leading == SpecificPattern::LeadingSpacesStar && trailing == SpecificPattern::TrailingSpacesStar) {
                m_pattern.m_specificPattern = SpecificPattern::LeadingOrTrailingSpacesStar;
                return true;
            }
            if (leading == SpecificPattern::LeadingSpacesPlus && trailing == SpecificPattern::TrailingSpacesPlus) {
                m_pattern.m_specificPattern = SpecificPattern::LeadingOrTrailingSpacesPlus;
                return true;
            }
            return false;
        };

        auto tryExtractNewlines = [&]() -> bool {
            // Detect patterns: \r\n?|\n or \n|\r\n?
            // These patterns match LF (\n), CR (\r), and CRLF (\r\n)

            PatternDisjunction* disjunction = m_pattern.m_body;
            auto& alternatives = disjunction->m_alternatives;

            if (alternatives.size() != 2)
                return false;

            auto isCROptionalLF = [](PatternAlternative* alternative) -> bool {
                if (alternative->m_terms.size() != 2)
                    return false;

                auto& term0 = alternative->m_terms[0];
                if (term0.type != PatternTerm::Type::PatternCharacter)
                    return false;
                if (term0.patternCharacter != '\r')
                    return false;
                if (term0.quantityType != QuantifierType::FixedCount)
                    return false;
                if (term0.quantityMinCount != 1 || term0.quantityMaxCount != 1)
                    return false;

                auto& term1 = alternative->m_terms[1];
                if (term1.type != PatternTerm::Type::PatternCharacter)
                    return false;
                if (term1.patternCharacter != '\n')
                    return false;
                if (term1.quantityType != QuantifierType::Greedy)
                    return false;
                if (term1.quantityMinCount || term1.quantityMaxCount != 1)
                    return false;

                return true;
            };

            auto isLF = [](PatternAlternative* alternative) -> bool {
                if (alternative->m_terms.size() != 1)
                    return false;

                auto& term = alternative->m_terms[0];
                if (term.type != PatternTerm::Type::PatternCharacter)
                    return false;
                if (term.patternCharacter != '\n')
                    return false;
                if (term.quantityType != QuantifierType::FixedCount)
                    return false;
                if (term.quantityMinCount != 1 || term.quantityMaxCount != 1)
                    return false;

                return true;
            };

            auto* alternative1 = alternatives[0].get();
            auto* alternative2 = alternatives[1].get();

            bool matches = (isCROptionalLF(alternative1) && isLF(alternative2))
                || (isLF(alternative1) && isCROptionalLF(alternative2));

            if (matches) {
                m_pattern.m_specificPattern = SpecificPattern::Newlines;
                return true;
            }

            return false;
        };

        auto tryExtractOptionalCRThenLF = [&] -> bool {
            // Detect patterns: \r?\n
            // These patterns match LF (\n) and CRLF (\r\n)

            auto& alternatives = m_pattern.m_body->m_alternatives;
            if (alternatives.size() != 1)
                return false;

            auto* alternative = alternatives[0].get();
            if (alternative->m_terms.size() != 2)
                return false;

            auto& term0 = alternative->m_terms[0];
            if (term0.type != PatternTerm::Type::PatternCharacter)
                return false;
            if (term0.patternCharacter != '\r')
                return false;
            if (term0.quantityType != QuantifierType::Greedy)
                return false;
            if (term0.quantityMinCount || term0.quantityMaxCount != 1)
                return false;

            auto& term1 = alternative->m_terms[1];
            if (term1.type != PatternTerm::Type::PatternCharacter)
                return false;
            if (term1.patternCharacter != '\n')
                return false;
            if (term1.quantityType != QuantifierType::FixedCount)
                return false;
            if (term1.quantityMinCount != 1 || term1.quantityMaxCount != 1)
                return false;

            m_pattern.m_specificPattern = SpecificPattern::OptionalCRThenLF;
            return true;
        };

        if (tryExtractAtom())
            return;

        if (m_pattern.eitherUnicode())
            return;

        if (tryExtractSpaces())
            return;

        if (tryExtractNewlines())
            return;

        if (tryExtractOptionalCRThenLF())
            return;
    }

    NODELETE ErrorCode error() { return m_error; }
    StackCheck& stackCheck() { return m_stackCheck; }

private:
    class ParenthesisContext {
    private:
        class SavedContext {
        public:
            SavedContext(bool isModifier, bool invert, MatchDirection matchDirection, bool insideLookbehind, OptionSet<Flags> flags)
                : m_isModifier(isModifier)
                , m_invert(invert)
                , m_matchDirection(matchDirection)
                , m_insideLookbehind(insideLookbehind)
                , m_flags(flags)
            {
            }

            NODELETE void restore(bool& isModifier, bool& invert, MatchDirection& matchDirection, bool& insideLookbehind, OptionSet<Flags>& flags)
            {
                isModifier = m_isModifier;
                invert = m_invert;
                matchDirection = m_matchDirection;
                insideLookbehind = m_insideLookbehind;
                flags = m_flags;
            }

        private:
            bool m_isModifier { false };
            bool m_invert { false };
            MatchDirection m_matchDirection { Forward };
            bool m_insideLookbehind { false };
            OptionSet<Flags> m_flags;
        };

    public:
        ParenthesisContext()
        {
        }

        void push()
        {
            ASSERT(m_stackDepth < std::numeric_limits<unsigned>::max());

            if (m_stackDepth++ > 0)
                m_backingStack.append(SavedContext(m_isModifier, m_invert, m_matchDirection, m_insideLookbehind, m_flags));

            // isModifier should only apply to one frame at a time. m_insideLookbehind is
            // inherited: a nested parenthesis stays inside any enclosing lookbehind.
            m_isModifier = false;
        }

        NODELETE void pop()
        {
            ASSERT(m_stackDepth > 0);

            if (--m_stackDepth > 0) {
                SavedContext context = m_backingStack.takeLast();
                context.restore(m_isModifier, m_invert, m_matchDirection, m_insideLookbehind, m_flags);
            } else {
                m_isModifier = false;
                m_invert = false;
                m_matchDirection = Forward;
                m_insideLookbehind = false;
                m_flags = { };
            }
        }

        NODELETE void setModifier(bool isMod)
        {
            m_isModifier = isMod;
        }

        NODELETE bool isModifier() const
        {
            return m_isModifier;
        }

        NODELETE void setInvert(bool invert)
        {
            m_invert = invert;
        }

        bool invert() const
        {
            return m_invert;
        }

        void setMatchDirection(MatchDirection matchDirection)
        {
            m_matchDirection = matchDirection;
            // Entering a lookbehind puts every deeper context inside one; the bit is
            // inherited through push() and cleared only when this frame pops.
            if (matchDirection == Backward)
                m_insideLookbehind = true;
        }

        MatchDirection matchDirection() const
        {
            return m_matchDirection;
        }

        // True inside a lookbehind at ANY nesting depth (including within a lookahead
        // nested in a lookbehind), unlike matchDirection(), which is only the innermost
        // assertion's own direction.
        NODELETE bool insideLookbehind() const
        {
            return m_insideLookbehind;
        }

        NODELETE void setFlags(OptionSet<Flags> flags)
        {
            m_flags = flags;
        }

        NODELETE OptionSet<Flags> flags() const
        {
            return m_flags;
        }

        void reset()
        {
            m_backingStack.clear();
            m_stackDepth = 0;

            m_isModifier = false;
            m_invert = false;
            m_matchDirection = Forward;
            m_insideLookbehind = false;
            m_flags = { };
        }

    private:
        Vector<SavedContext, 0> m_backingStack;
        unsigned m_stackDepth { 0 };
        bool m_isModifier { false };
        bool m_invert { false };
        MatchDirection m_matchDirection { Forward };
        bool m_insideLookbehind { false };
        OptionSet<Flags> m_flags;
    };

    void pushParenthesisContext()
    {
        m_parenthesisContext.push();
    }

    NODELETE void popParenthesisContext()
    {
        m_parenthesisContext.pop();
    }

    NODELETE void setParenthesisInvert(bool invert)
    {
        m_parenthesisContext.setInvert(invert);
    }

    NODELETE bool parenthesisInvert() const
    {
        return m_parenthesisContext.invert();
    }

    NODELETE void setParenthesisMatchDirection(MatchDirection matchDirection)
    {
        m_parenthesisContext.setMatchDirection(matchDirection);
    }

    NODELETE MatchDirection parenthesisMatchDirection() const
    {
        return m_parenthesisContext.matchDirection();
    }

    // Inside a lookbehind at any nesting depth (a lookahead nested within a
    // lookbehind still counts).
    bool LEGACY_NODELETE insideLookbehind() const
    {
        return m_parenthesisContext.insideLookbehind();
    }

    bool ignoreCase() const
    {
        return m_flags.contains(Flags::IgnoreCase);
    }

    bool multiline() const
    {
        return m_flags.contains(Flags::Multiline);
    }

    bool dotAll() const
    {
        return m_flags.contains(Flags::DotAll);
    }

    inline bool isSafeToRecurse() { return m_stackCheck.isSafeToRecurse(); }

    CharacterClass* addUserCharacterClass(std::unique_ptr<CharacterClass>&& characterClass)
    {
        ASSERT(!characterClass->hasStrings());
        auto& userCharacterClasses = m_pattern.m_userCharacterClasses;
        if (m_pattern.m_analysis != PatternAnalysis::Skipped && userCharacterClasses.size() >= minimumUserCharacterClassesToShare) {
            if (m_sharedCharacterClasses.isEmpty()) {
                for (auto& existing : userCharacterClasses) {
                    if (!existing->hasStrings())
                        m_sharedCharacterClasses.add(existing.get());
                }
            }
            auto result = m_sharedCharacterClasses.add(characterClass.get());
            if (!result.isNewEntry)
                return *result.iterator;
        }
        userCharacterClasses.append(WTF::move(characterClass));
        return userCharacterClasses.last().get();
    }

    static constexpr unsigned minimumUserCharacterClassesToShare = 16;

    YarrPattern& m_pattern;
    PatternAlternative* m_alternative;
    CharacterClassConstructor m_baseCharacterClassConstructor;
    CharacterClassConstructor* m_currentCharacterClassConstructor;
    Vector<CharacterClassConstructor> m_characterClassStack;
    HashSet<CharacterClass*, CharacterClassContentsHash> m_sharedCharacterClasses;
    std::optional<PatternTerm> m_lastCharacterClassTerm;
    Vector<std::optional<PatternTerm>> m_rememberedCharacterClassTerms;
    std::optional<PatternTerm> m_shortCharacterClassTerm;
    Vector<UnresolvedForwardReference> m_forwardReferencesInLookbehind;
    StackCheck m_stackCheck;
    ErrorCode m_error { ErrorCode::NoError };
    bool m_invertCharacterClass;
    ParenthesisContext m_parenthesisContext;

    OptionSet<Flags> m_initialFlags;
    OptionSet<Flags> m_flags;
};
static_assert(YarrSyntaxCheckable<YarrPatternConstructor>);

ErrorCode YarrPattern::compile(StringView patternString)
{
    YarrPatternConstructor constructor(*this, m_flags);

    {
        ErrorCode error = parse(constructor, patternString, compileMode());
        if (hasError(constructor.error()))
            return constructor.error();

        if (hasError(error))
            return error;
    }

    constructor.dropMinimumOfGroupsThatCanAlwaysMatchEmpty();
    constructor.mergeSingleCharacterAlternatives();
    constructor.recomputeStartsWithBOL();
    constructor.checkForTerminalParentheses();
    constructor.optimizeDotStarWrappedExpressions();
    constructor.optimizeBOL();
    constructor.factorAndWrapAlternatives();
    constructor.optimizePossessiveQuantifiers();
    constructor.markTailLoops();

    if (hasError(constructor.error()))
        return constructor.error();

    if (m_analysis == PatternAnalysis::Performed) {
        computeFirstFollowSets(*this, constructor.stackCheck());
        if (constructor.replaceLazyRunsThatStopAtFirstEnd())
            computeFirstFollowSets(*this, constructor.stackCheck());
        analyzeBacktracking(*this, constructor.stackCheck());
    }

    {
        ErrorCode error = constructor.setupOffsets();
        if (hasError(error))
            return error;
    }

    constructor.computeEndAnchoredFixedSize();
    constructor.setupNamedCaptures();

    constructor.extractSpecificPattern();

    if (Options::dumpCompiledRegExpPatterns()) [[unlikely]]
        dumpPattern(patternString);

    return ErrorCode::NoError;
}

YarrPattern::YarrPattern(StringView pattern, OptionSet<Flags> flags, ErrorCode& error, ExecutionMode executionMode, PatternAnalysis analysis)
    : m_containsBackreferences(false)
    , m_containsBOL(false)
    , m_containsLookbehinds(false)
    , m_containsUnsignedLengthPattern(false)
    , m_containsModifiers(false)
    , m_hasCopiedParenSubexpressions(false)
    , m_hasNamedCaptureGroups(false)
    , m_saveInitialStartValue(false)
    , m_executionMode(executionMode)
    , m_analysis(analysis)
    , m_flags(flags)
{
    ASSERT(m_flags != Flags::DeletedValue);
    error = compile(pattern);
}

YarrPattern::~YarrPattern() = default;

void indentForNestingLevel(PrintStream& out, unsigned nestingDepth)
{
    out.print("    ");
    for (; nestingDepth; --nestingDepth)
        out.print("  ");
}

void dumpChar32(PrintStream& out, char32_t c)
{
    if (c >= ' ' && c <= 0xff)
        out.printf("'%c'", static_cast<char>(c));
    else
        out.printf("0x%04x", c);
}

void dumpCharacterClass(PrintStream& out, const YarrPattern* pattern, CharacterClass* characterClass)
{
    if (pattern) {
        if (characterClass == pattern->anyCharacterClass()) {
            out.print("<any character>");
            return;
        }
        if (characterClass == pattern->newlineCharacterClass()) {
            out.print("<newline>");
            return;
        }
        if (characterClass == pattern->digitsCharacterClass()) {
            out.print("<digits>");
            return;
        }
        if (characterClass == pattern->spacesCharacterClass()) {
            out.print("<whitespace>");
            return;
        }
        if (characterClass == pattern->wordcharCharacterClass()) {
            out.print("<word>");
            return;
        }
        if (characterClass == pattern->wordUnicodeIgnoreCaseCharCharacterClass()) {
            out.print("<unicode word ignore case>");
            return;
        }
        if (characterClass == pattern->nondigitsCharacterClass()) {
            out.print("<non-digits>");
            return;
        }
        if (characterClass == pattern->nonspacesCharacterClass()) {
            out.print("<non-whitespace>");
            return;
        }
        if (characterClass == pattern->nonwordcharCharacterClass()) {
            out.print("<non-word>");
            return;
        }
        if (characterClass == pattern->nonwordUnicodeIgnoreCaseCharCharacterClass()) {
            out.print("<unicode non-word ignore case>");
            return;
        }
    }

    bool needMatchesRangesSeparator = false;

    auto dumpMatches = [&] (const char* prefix, Vector<char32_t> matches) {
        size_t matchesSize = matches.size();
        if (matchesSize) {
            if (needMatchesRangesSeparator)
                out.print(",");
            needMatchesRangesSeparator = true;

            out.print(prefix, ":(");
            for (size_t i = 0; i < matchesSize; ++i) {
                if (i)
                    out.print(",");
                dumpChar32(out, matches[i]);
            }
            out.print(")");
        }
    };

    auto dumpRanges = [&] (const char* prefix, Vector<CharacterRange> ranges) {
        size_t rangeSize = ranges.size();
        if (rangeSize) {
            if (needMatchesRangesSeparator)
                out.print(",");
            needMatchesRangesSeparator = true;

            out.print(prefix, " ranges:(");
            for (size_t i = 0; i < rangeSize; ++i) {
                if (i)
                    out.print(",");
                CharacterRange range = ranges[i];
                out.print("(");
                dumpChar32(out, range.begin);
                out.print("..");
                dumpChar32(out, range.end);
                out.print(")");
            }
            out.print(")");
        }
    };

    out.print("[");
    dumpMatches("Latin1", characterClass->m_matches8);
    dumpRanges("Latin1", characterClass->m_ranges8);
    dumpMatches("NonLatin1", characterClass->m_matches32);
    dumpRanges("NonLatin1", characterClass->m_ranges32);
    out.print("]");
}

void PatternAlternative::dump(PrintStream& out, YarrPattern* thisPattern, unsigned nestingDepth)
{
    out.print("minimum size: ", m_minimumSize);
    if (m_hasFixedSize)
        out.print(",fixed size");
    if (m_onceThrough)
        out.print(",once through");
    if (m_startsWithBOL)
        out.print(",starts with ^");
    if (m_containsBOL)
        out.print(",contains ^");
    if (m_isLastAlternative)
        out.print(", last alternative");
    out.print("\n");

    for (size_t i = 0; i < m_terms.size(); ++i)
        m_terms[i].dump(out, thisPattern, nestingDepth);
}

void PatternTerm::dumpQuantifier(PrintStream& out)
{
    if (quantityType == QuantifierType::FixedCount && quantityMinCount == 1 && quantityMaxCount == 1)
        return;
    out.print(" {", quantityMinCount.value());
    if (quantityMinCount != quantityMaxCount) {
        if (quantityMaxCount == UINT_MAX)
            out.print(",...");
        else
            out.print(",", quantityMaxCount.value());
    }
    out.print("}");
    if (quantityType == QuantifierType::Greedy)
        out.print(" greedy");
    else if (quantityType == QuantifierType::NonGreedy)
        out.print(" non-greedy");
    if (m_possessive)
        out.print(" possessive");
}

void PatternTerm::dump(PrintStream& out, YarrPattern* thisPattern, unsigned nestingDepth)
{
    indentForNestingLevel(out, nestingDepth);

    out.print("<");
    if (m_currentFlags.contains(Flags::IgnoreCase))
        out.print("i");
    else
        out.print(" ");
    if (m_currentFlags.contains(Flags::Multiline))
        out.print("m");
    else
        out.print(" ");
    if (m_currentFlags.contains(Flags::DotAll))
        out.print("s");
    else
        out.print(" ");
    out.print("> ");

    if (type != Type::ParenthesesSubpattern && type != Type::ParentheticalAssertion) {
        if (invert())
            out.print("not ");
    }

    switch (type) {
    case Type::AssertionBOL:
        out.println("BOL");
        break;
    case Type::AssertionEOL:
        out.println("EOL");
        break;
    case Type::AssertionWordBoundary:
        out.println("word boundary");
        break;
    case Type::PatternCharacter:
        out.printf("character ");
        out.printf("inputPosition %u ", inputPosition);
        if (thisPattern->ignoreCase() && isASCIIAlpha(patternCharacter)) {
            dumpChar32(out, toASCIIUpper(patternCharacter));
            out.print("/");
            dumpChar32(out, toASCIILower(patternCharacter));
        } else
            dumpChar32(out, patternCharacter);
        dumpQuantifier(out);
        if (quantityType != QuantifierType::FixedCount)
            out.print(",frame location ", frameLocation);
        out.println();
        break;
    case Type::CharacterClass:
        out.print("character class ");
        out.printf("inputPosition %u ", inputPosition);
        dumpCharacterClass(out, thisPattern, characterClass);
        dumpQuantifier(out);
        if (quantityType != QuantifierType::FixedCount || thisPattern->eitherUnicode())
            out.print(",frame location ", frameLocation);
        out.println();
        break;
    case Type::NumberedBackReference:
    case Type::NamedBackReference:
        out.print(type == Type::NumberedBackReference ? "numbered " : "named ");
        out.print("back reference of subpattern #", backReferenceSubpatternId);
        out.printf(" inputPosition %u", inputPosition);
        out.println();
        break;
    case Type::NumberedForwardReference:
        out.println("numbered forward reference");
        break;
    case Type::NamedForwardReference:
        out.println("named forward reference");
        break;
    case Type::ParenthesesSubpattern:
        if (m_capture)
            out.print("captured ");
        else
            out.print("non-captured ");

        [[fallthrough]];
    case Type::ParentheticalAssertion:
        if (m_matchDirection) {
            if (type == Type::ParenthesesSubpattern)
                out.print("backwards ");
            else
                out.print("lookbehind ");
        }
        out.printf("inputPosition %u ", inputPosition);
        if (m_invert)
            out.print("inverted ");

        if (type == Type::ParenthesesSubpattern)
            out.print("subpattern");
        else if (type == Type::ParentheticalAssertion)
            out.print("assertion");

        if (m_capture)
            out.print(" #", parentheses.subpatternId);

        dumpQuantifier(out);

        if (parentheses.isCopy)
            out.print(",copy");

        if (parentheses.isTerminal)
            out.print(",terminal");

        if (parentheses.isTailLoop)
            out.print(",tail-loop");

        if (parentheses.isStringList)
            out.print(",string-list");

        out.println(",frame location ", frameLocation);

        if (parentheses.disjunction->m_alternatives.size() > 1) {
            indentForNestingLevel(out, nestingDepth + 1);
            unsigned alternativeFrameLocation = frameLocation;
            if (quantityMaxCount == 1 && !parentheses.isCopy)
                alternativeFrameLocation += YarrStackSpaceForBackTrackInfoParenthesesOnce;
            else if (parentheses.isTerminal)
                alternativeFrameLocation += YarrStackSpaceForBackTrackInfoParenthesesTerminal;
            else
                alternativeFrameLocation += YarrStackSpaceForBackTrackInfoParentheses;
            out.println("alternative list,frame location ", alternativeFrameLocation);
        }

        parentheses.disjunction->dump(out, thisPattern, nestingDepth + 1);
        break;
    case Type::DotStarEnclosure:
        out.println(".* enclosure,frame location ", thisPattern->m_initialStartValueFrameLocation);
        break;
    }
}

void PatternDisjunction::dump(PrintStream& out, YarrPattern* thisPattern, unsigned nestingDepth = 0)
{
    unsigned alternativeCount = m_alternatives.size();
    for (unsigned i = 0; i < alternativeCount; ++i) {
        indentForNestingLevel(out, nestingDepth);
        if (alternativeCount > 1)
            out.print("alternative #", i, ": ");
        m_alternatives[i].get()->dump(out, thisPattern, nestingDepth + (alternativeCount > 1));
    }
}

void YarrPattern::dumpPatternString(PrintStream& out, StringView patternString) const
{
    out.print("/", patternString, "/");

    if (global())
        out.print("g");
    if (ignoreCase())
        out.print("i");
    if (multiline())
        out.print("m");
    if (unicode())
        out.print("u");
    if (unicodeSets())
        out.print("v");
    if (sticky())
        out.print("y");
}

void YarrPattern::dumpPattern(StringView patternString)
{
    dumpPattern(WTF::dataFile(), patternString);
}

void YarrPattern::dumpPattern(PrintStream& out, StringView patternString)
{
    out.print("RegExp pattern for ");
    dumpPatternString(out, patternString);

    if (m_flags) {
        bool printSeparator = false;
        out.print(" (");
        if (global()) {
            out.print("global");
            printSeparator = true;
        }
        if (ignoreCase()) {
            if (printSeparator)
                out.print("|");
            out.print("ignore case");
            printSeparator = true;
        }
        if (multiline()) {
            if (printSeparator)
                out.print("|");
            out.print("multiline");
            printSeparator = true;
        }
        if (unicode()) {
            if (printSeparator)
                out.print("|");
            out.print("unicode");
            printSeparator = true;
        }
        if (unicodeSets()) {
            if (printSeparator)
                out.print("|");
            out.print("unicodeSets");
            printSeparator = true;
        }
        if (sticky()) {
            if (printSeparator)
                out.print("|");
            out.print("sticky");
        }
        out.print(")");
    }
    out.print(":\n");
    if (m_specificPattern != SpecificPattern::None)
        out.print("    specific pattern: ", m_specificPattern, "\n");
    if (hasEndAnchoredFixedSize())
        out.print("    end anchored fixed size: ", m_endAnchoredFixedSize, "\n");
    if (m_body->m_callFrameSize)
        out.print("    callframe size: ", m_body->m_callFrameSize, "\n");
    m_body->dump(out, this);
}

std::unique_ptr<CharacterClass> anycharCreate()
{
    auto characterClass = makeUnique<CharacterClass>();
    characterClass->m_ranges8.append(CharacterRange(0x00, 0xff));
    characterClass->m_ranges32.append(CharacterRange(0x0100, UCHAR_MAX_VALUE));
    characterClass->m_characterWidths = CharacterClassWidths::HasBothBMPAndNonBMP;
    characterClass->m_anyCharacter = true;
    return characterClass;
}

CharacterClass* ensureSharedCharacterClass(std::atomic<CharacterClass*>& slot, std::unique_ptr<CharacterClass> (*create)())
{
    if (CharacterClass* existing = slot.load(std::memory_order_acquire))
        return existing;
    std::unique_ptr<CharacterClass> created = create();
    CharacterClass* expected = nullptr;
    if (slot.compare_exchange_strong(expected, created.get(), std::memory_order_acq_rel, std::memory_order_acquire))
        return created.release();
    return expected;
}

static constexpr std::unique_ptr<CharacterClass> (*sharedCharacterClassCreateFunctions[])() = {
    anycharCreate, newlineCreate, digitsCreate, spacesCreate, wordcharCreate, wordUnicodeIgnoreCaseCharCreate,
    nondigitsCreate, nonspacesCreate, nonwordcharCreate, nonwordUnicodeIgnoreCaseCharCreate,
};
static_assert(std::size(sharedCharacterClassCreateFunctions) == static_cast<size_t>(SharedCharacterClass::NonWordUnicodeIgnoreCaseChar) + 1, "one per SharedCharacterClass, in enum order");
static std::array<std::atomic<CharacterClass*>, std::size(sharedCharacterClassCreateFunctions)> sharedCharacterClasses;

CharacterClass* sharedCharacterClass(SharedCharacterClass id)
{
    unsigned index = static_cast<unsigned>(id);
    return ensureSharedCharacterClass(sharedCharacterClasses[index], sharedCharacterClassCreateFunctions[index]);
}

std::optional<char16_t> CharacterClass::hasSharedLeadSurrogate() const
{
    if (!hasOnlyNonBMPCharacters())
        return std::nullopt;
    if (!m_strings.isEmpty())
        return std::nullopt;

    ASSERT(m_matches8.isEmpty());
    ASSERT(m_ranges8.isEmpty());

    std::optional<char16_t> commonLeadSurrogate;
    for (auto cp : m_matches32) {
        ASSERT(!U_IS_BMP(cp));
        char16_t leadSurrogate = U16_LEAD(cp);
        if (!commonLeadSurrogate)
            commonLeadSurrogate = leadSurrogate;
        else if (leadSurrogate != commonLeadSurrogate.value())
            return std::nullopt;
    }

    for (auto& range : m_ranges32) {
        ASSERT(!U_IS_BMP(range.begin));
        ASSERT(!U_IS_BMP(range.end));
        char16_t leadSurrogateBegin = U16_LEAD(range.begin);
        char16_t leadSurrogateEnd = U16_LEAD(range.end);
        if (leadSurrogateBegin != leadSurrogateEnd)
            return std::nullopt;

        if (!commonLeadSurrogate)
            commonLeadSurrogate = leadSurrogateBegin;
        else if (leadSurrogateBegin != commonLeadSurrogate.value())
            return std::nullopt;
    }

    return commonLeadSurrogate;
}

CharacterClassBitTable::CharacterClassBitTable(const CharacterClass& characterClass)
{
    constexpr unsigned bitsPerWord = 1 << wordShift;
    static_assert(!(maxLimit % bitsPerWord));
    static_assert((maxLimit >> wordShift) <= std::numeric_limits<uint16_t>::max());

    Vector<uint64_t> bits(FillWith { }, maxLimit >> wordShift, 0);
    auto addRange = [&](char32_t begin, char32_t end) {
        if (begin >= maxLimit)
            return;
        end = std::min<char32_t>(end, maxLimit - 1);
        unsigned firstWord = begin >> wordShift;
        unsigned lastWord = end >> wordShift;
        for (unsigned word = firstWord; word <= lastWord; ++word) {
            uint64_t mask = ~0ULL;
            if (word == firstWord)
                mask &= ~0ULL << (begin % bitsPerWord);
            if (word == lastWord)
                mask &= ~0ULL >> (bitsPerWord - 1 - end % bitsPerWord);
            bits[word] |= mask;
        }
    };
    for (auto character : characterClass.m_matches8)
        addRange(character, character);
    for (auto range : characterClass.m_ranges8)
        addRange(range.begin, range.end);
    for (auto character : characterClass.m_matches32)
        addRange(character, character);
    for (auto range : characterClass.m_ranges32)
        addRange(range.begin, range.end);
    while (!bits.isEmpty() && !bits.last())
        bits.removeLast();

    Vector<uint64_t> uniqueWords(ReserveCapacityTag { }, bits.size());
    for (size_t i = 0; i < bits.size(); ++i) {
        if (!i || bits[i] != bits[i - 1])
            uniqueWords.append(bits[i]);
    }
    std::ranges::sort(uniqueWords);
    removeRepeatedElements(uniqueWords);

    uint16_t wordIndex = 0;
    m_wordIndices = FixedVector<uint16_t>::createWithSizeFromGenerator(bits.size(), [&](size_t i) {
        if (!i || bits[i] != bits[i - 1])
            wordIndex = std::ranges::lower_bound(uniqueWords, bits[i]) - uniqueWords.begin();
        return wordIndex;
    });
    m_words = decltype(m_words)(WTF::move(uniqueWords));
}

class FirstCharacterBitmapBuilder {
public:
    explicit FirstCharacterBitmapBuilder(WTF::BitSet<256>& bitmap)
        : m_bitmap(bitmap)
    {
    }

    bool build(PatternDisjunction* body)
    {
        addDisjunction(body, 0);
        return !m_gaveUp;
    }

private:
    void setBit(char32_t c)
    {
        if (c <= 0xff)
            m_bitmap.set(c);
    }

    // Collects X's Latin-1 members into `target`. Every entry is clamped to 0..0xff: BitSet::set()
    // is unchecked, so an out-of-range member would be a wild write.
    bool collectLatin1Members(const CharacterClass* cc, WTF::BitSet<256>& target)
    {
        if (cc->m_anyCharacter || !cc->m_strings.isEmpty()) {
            m_gaveUp = true;
            return false;
        }
        for (char32_t c : cc->m_matches8) {
            ASSERT(isLatin1(c));
            if (c <= 0xff)
                target.set(c);
        }
        for (auto& range : cc->m_ranges8) {
            ASSERT(isLatin1(range.begin));
            char32_t end = std::min<char32_t>(range.end, 0xff);
            for (char32_t c = range.begin; c <= end; ++c)
                target.set(c);
        }
        return true;
    }

    void addCharacterClass(const CharacterClass* cc)
    {
        collectLatin1Members(cc, m_bitmap);
    }

    void addInvertedCharacterClass(const CharacterClass* cc)
    {
        // For an 8-bit subject, [^X] matches byte c iff c is not in X. matches8/ranges8 fully
        // describe X's Latin-1 membership even when an m_table is also present, so the complement
        // over 0..0xff is a sound filter.
        WTF::BitSet<256> positive;
        if (!collectLatin1Members(cc, positive))
            return;
        positive.invert();
        m_bitmap.merge(positive);
    }

    // Sets `consumes` when the term definitely consumes >= 1 character, so it fully determines the
    // first character and scanning can stop.
    void addTerm(const PatternTerm& term, bool& consumes, unsigned depth)
    {
        using Type = PatternTerm::Type;
        consumes = false;
        if (m_gaveUp)
            return;
        if (term.m_matchDirection == Backward) {
            m_gaveUp = true;
            return;
        }

        switch (term.type) {
        case Type::AssertionBOL:
        case Type::AssertionEOL:
        case Type::AssertionWordBoundary:
        case Type::ParentheticalAssertion:
            return;
        case Type::PatternCharacter:
            // A case-insensitive literal is always ASCII-alpha here (non-ASCII case-folding characters become character classes).
            if (term.ignoreCase() && isASCIIAlpha(term.patternCharacter)) {
                setBit(toASCIIUpper(term.patternCharacter));
                setBit(toASCIILower(term.patternCharacter));
            } else
                setBit(term.patternCharacter);
            consumes = term.quantityMinCount > 0;
            return;
        case Type::CharacterClass:
            // Classes are already case-folded at construction.
            if (term.invert())
                addInvertedCharacterClass(term.characterClass);
            else
                addCharacterClass(term.characterClass);
            consumes = term.quantityMinCount > 0;
            return;
        case Type::ParenthesesSubpattern: {
            if (depth > 8) {
                m_gaveUp = true;
                return;
            }
            addDisjunction(term.parentheses.disjunction, depth + 1);
            consumes = term.quantityMinCount > 0 && term.parentheses.disjunction->m_minimumSize >= 1;
            return;
        }
        default:
            m_gaveUp = true;
            return;
        }
    }

    // Returns true when the alternative definitely consumes >= 1 character. A false return with
    // m_gaveUp unset means the alternative can complete without consuming anything (matches empty).
    bool addAlternative(PatternAlternative* alternative, unsigned depth)
    {
        bool consumes = false;
        for (auto& term : alternative->m_terms) {
            if (consumes) {
                // The first character is already pinned down, so no later term can add to the
                // bitmap - with one exception. A DotStarEnclosure is the residue left behind by
                // optimizeDotStarWrappedExpressions(), which DELETED a leading `^` and `.*` from
                // this alternative. The surviving first term is therefore not where the match
                // begins, so the bitmap we just built is a lie.
                if (term.type == PatternTerm::Type::DotStarEnclosure) {
                    m_gaveUp = true;
                    return false;
                }
                continue;
            }
            addTerm(term, consumes, depth);
            if (m_gaveUp)
                return false;
        }
        return consumes;
    }

    void addDisjunction(PatternDisjunction* disjunction, unsigned depth)
    {
        for (auto& alternative : disjunction->m_alternatives) {
            bool consumes = addAlternative(alternative.get(), depth);
            if (m_gaveUp)
                return;
            // A top-level alternative that can complete without consuming any character means the
            // pattern can match empty at position 0, so no first-character filter is sound. Nested
            // paren disjunctions are allowed to match empty; the enclosing paren term's own
            // `consumes` flag decides whether it contributes a guaranteed character.
            if (!depth && !consumes) {
                m_gaveUp = true;
                return;
            }
        }
    }

    WTF::BitSet<256>& m_bitmap;
    bool m_gaveUp { false };
};

// Computes the Latin-1 first-character fast-fail bitmap for a pattern. The bitmap content is the
// same in every mode; only the precondition on where it may be applied differs, and that is
// selected from the flags here.
std::optional<WTF::BitSet<256>> computeFirstCharacterBitmap(StringView patternString, OptionSet<Flags> flags)
{
    ErrorCode errorCode = ErrorCode::NoError;
    YarrPattern pattern(patternString, flags, errorCode);
    if (hasError(errorCode) || !pattern.m_body)
        return std::nullopt;
    if (!pattern.sticky()) {
        if (pattern.global())
            return std::nullopt;
        if (pattern.multiline() || pattern.m_containsModifiers)
            return std::nullopt;
        // Check the leading term rather than PatternAlternative::m_startsWithBOL: the parser sets
        // that flag optimistically and recomputeStartsWithBOL() corrects it, but here an over-eager
        // flag is a wrong answer rather than a lost optimization.
        for (auto& alternative : pattern.m_body->m_alternatives) {
            if (alternative->m_terms.isEmpty())
                return std::nullopt;
            const PatternTerm& firstTerm = alternative->m_terms[0];
            if (firstTerm.type != PatternTerm::Type::AssertionBOL || firstTerm.m_matchDirection != Forward)
                return std::nullopt;
        }
    }
    WTF::BitSet<256> bitmap;
    FirstCharacterBitmapBuilder builder(bitmap);
    if (!builder.build(pattern.m_body))
        return std::nullopt;
    return bitmap;
}

} // namespace JSC::Yarr

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
