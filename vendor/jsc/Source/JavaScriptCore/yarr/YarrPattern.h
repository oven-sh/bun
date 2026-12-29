/*
 * Copyright (C) 2009-2023 Apple Inc. All rights reserved.
 * Copyright (C) 2010 Peter Varga (pvarga@inf.u-szeged.hu), University of Szeged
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
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE. 
 */

#pragma once

#include "Yarr.h"
#include "YarrErrorCode.h"
#include "YarrFirstFollowSets.h"
#include "YarrFlags.h"
#include "YarrUnicodeProperties.h"
#include <array>
#include <limits>
#include <atomic>
#include <wtf/BitSet.h>
#include <wtf/CheckedArithmetic.h>
#include <wtf/FixedVector.h>
#include <wtf/HashMap.h>
#include <wtf/OptionSet.h>
#include <wtf/PrintStream.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/Vector.h>
#include <wtf/text/StringHash.h>

namespace JSC::Yarr {

struct YarrPattern;
struct PatternDisjunction;

// Superset of the Latin-1 bytes that can begin a match (a clear bit guarantees no match begins
// there), or nullopt when no sound filter exists. The filter position is selected from the flags:
// sticky filters at lastIndex; a non-global non-sticky pattern filters at position 0 (only when
// ^-anchored and not multiline); any other pattern has no filter. Safe to call on a compiler thread.
std::optional<WTF::BitSet<256>> computeFirstCharacterBitmap(StringView, OptionSet<Flags>);

enum class CompileMode : uint8_t {
    Legacy,
    Unicode,
    UnicodeSets
};

struct CharacterRange {
    char32_t begin { 0 };
    char32_t end { UCHAR_MAX_VALUE };

    constexpr CharacterRange(char32_t begin, char32_t end)
        : begin(begin)
        , end(end)
    {
    }

    friend bool operator==(const CharacterRange&, const CharacterRange&) = default;
};

enum struct CharacterClassWidths : unsigned char {
    Unknown = 0x0,
    HasBMPChars = 0x1,
    HasNonBMPChars = 0x2,
    HasBothBMPAndNonBMP = HasBMPChars | HasNonBMPChars
};

inline CharacterClassWidths operator|(CharacterClassWidths lhs, CharacterClassWidths rhs)
{
    return static_cast<CharacterClassWidths>(static_cast<unsigned>(lhs) | static_cast<unsigned>(rhs));
}

inline bool operator&(CharacterClassWidths lhs, CharacterClassWidths rhs)
{
    return static_cast<unsigned>(lhs) & static_cast<unsigned>(rhs);
}

inline CharacterClassWidths& operator|=(CharacterClassWidths& lhs, CharacterClassWidths rhs)
{
    lhs = lhs | rhs;
    return lhs;
}

struct CharacterClass {
    WTF_MAKE_TZONE_ALLOCATED(CharacterClass);
public:
    using Table = const char*;
    static constexpr unsigned tableSize = 65536;

    // All CharacterClass instances have to have the full set of matches and ranges,
    // they may have an optional m_table for faster lookups (which must match the
    // specified matches and ranges). All of them share one table, in which each has a bit.
    CharacterClass()
        : m_table(nullptr)
        , m_characterWidths(CharacterClassWidths::Unknown)
        , m_anyCharacter(false)
    {
    }

    CharacterClass(Table table, uint8_t tableBit, bool inverted)
        : m_table(table)
        , m_tableBit(tableBit)
        , m_characterWidths(CharacterClassWidths::Unknown)
        , m_tableInverted(inverted)
        , m_anyCharacter(false)
    {
    }

    CharacterClass(std::initializer_list<char32_t> matches8, std::initializer_list<CharacterRange> ranges8, std::initializer_list<char32_t> matches32, std::initializer_list<CharacterRange> ranges32, CharacterClassWidths widths)
        : m_matches8(matches8)
        , m_ranges8(ranges8)
        , m_matches32(matches32)
        , m_ranges32(ranges32)
        , m_table(nullptr)
        , m_characterWidths(widths)
        , m_tableInverted(false)
        , m_anyCharacter(false)
    {
    }

    CharacterClass(std::initializer_list<Vector<char32_t>> strings, std::initializer_list<char32_t> matches8, std::initializer_list<CharacterRange> ranges8, std::initializer_list<char32_t> matches32, std::initializer_list<CharacterRange> ranges32, CharacterClassWidths widths, bool inCanonicalForm)
        : m_strings(strings)
        , m_matches8(matches8)
        , m_ranges8(ranges8)
        , m_matches32(matches32)
        , m_ranges32(ranges32)
        , m_table(nullptr)
        , m_characterWidths(widths)
        , m_tableInverted(false)
        , m_anyCharacter(false)
        , m_inCanonicalForm(inCanonicalForm)
    {
    }

    NODELETE bool hasNonBMPCharacters() const { return m_characterWidths & CharacterClassWidths::HasNonBMPChars; }

    bool hasOneCharacterSize() const { return m_characterWidths == CharacterClassWidths::HasBMPChars || m_characterWidths == CharacterClassWidths::HasNonBMPChars; }
    bool hasOnlyNonBMPCharacters() const { return m_characterWidths == CharacterClassWidths::HasNonBMPChars; }
    bool hasStrings() const { return !m_strings.isEmpty(); }
    bool hasSingleCharacters() const { return !m_matches8.isEmpty() || !m_ranges8.isEmpty() || !m_matches32.isEmpty() || !m_ranges32.isEmpty(); }

    std::optional<char16_t> hasSharedLeadSurrogate() const;

    size_t estimatedSizeInBytes() const
    {
        size_t size = sizeof(*this) + m_strings.capacity() * sizeof(Vector<char32_t>) + m_matches8.capacity() * sizeof(char32_t) + m_ranges8.capacity() * sizeof(CharacterRange)
            + m_matches32.capacity() * sizeof(char32_t) + m_ranges32.capacity() * sizeof(CharacterRange) + (m_latin1Table ? sizeof(ByteTable) : 0);
        for (auto& string : m_strings)
            size += string.capacity() * sizeof(char32_t);
        return size;
    }

    Vector<Vector<char32_t>> m_strings;
    Vector<char32_t> m_matches8;
    Vector<CharacterRange> m_ranges8;
    Vector<char32_t> m_matches32;
    Vector<CharacterRange> m_ranges32;

    static constexpr unsigned latin1TableSize = 256;
    struct ByteTable {
        WTF_MAKE_TZONE_ALLOCATED(ByteTable);
    public:
        std::array<uint8_t, latin1TableSize> data { { } };
    };
    std::unique_ptr<ByteTable> m_latin1Table;

    Table m_table;
    uint8_t m_tableBit { 0 };
    CharacterClassWidths m_characterWidths;
    bool m_tableInverted : 1;
    bool m_anyCharacter : 1;
    bool m_inCanonicalForm : 1;
};

CharacterClass::Table builtInClassTable();

// A code point c < limit() is in the class iff bit (c & 63) of words()[wordIndices()[c >> 6]] is set.
class CharacterClassBitTable final {
    WTF_MAKE_TZONE_ALLOCATED(CharacterClassBitTable);
    WTF_MAKE_NONCOPYABLE(CharacterClassBitTable);
public:
    static constexpr unsigned wordShift = 6;
    static constexpr char32_t maxLimit = 0x20000;

    explicit CharacterClassBitTable(const CharacterClass&);

    char32_t limit() const { return m_wordIndices.size() << wordShift; }
    std::span<const uint16_t> wordIndices() const LIFETIME_BOUND { return m_wordIndices.span(); }
    std::span<const uint64_t> words() const LIFETIME_BOUND { return m_words.span(); }

    friend bool operator==(const CharacterClassBitTable&, const CharacterClassBitTable&) = default;

private:
    FixedVector<uint16_t> m_wordIndices;
    FixedVector<uint64_t, BufferMalloc> m_words; // (Plain bits.)
};

struct ClassSet : public CharacterClass {
    WTF_MAKE_TZONE_ALLOCATED(ClassSet);
public:
    ClassSet()
        : CharacterClass()
        , m_inCanonicalForm(true)
    {
    }

    ClassSet(const char* table, uint8_t tableBit, bool inverted)
        : CharacterClass(table, tableBit, inverted)
        , m_inCanonicalForm(true)
    {
    }

    ClassSet(std::initializer_list<char32_t> matches8, std::initializer_list<CharacterRange> ranges8, std::initializer_list<char32_t> matches32, std::initializer_list<CharacterRange> ranges32, CharacterClassWidths widths)
        : CharacterClass(matches8, ranges8, matches32, ranges32, widths)
        , m_inCanonicalForm(true)
    {
    }

    ClassSet(std::initializer_list<Vector<char32_t>> strings, std::initializer_list<char32_t> matches8, std::initializer_list<CharacterRange> ranges8, std::initializer_list<char32_t> matches32, std::initializer_list<CharacterRange> ranges32, CharacterClassWidths widths)
        : CharacterClass(matches8, ranges8, matches32, ranges32, widths)
        , m_strings(strings)
        , m_inCanonicalForm(true)
    {
    }

    ClassSet(std::initializer_list<Vector<char32_t>> strings, bool inCanonicalForm)
        : m_strings(strings)
        , m_inCanonicalForm(inCanonicalForm)
    {
    }

    Vector<Vector<char32_t>> m_strings;
    bool m_inCanonicalForm : 1;
};

enum class QuantifierType : uint8_t {
    FixedCount,
    Greedy,
    NonGreedy,
};

enum MatchDirection : uint8_t {
    // The code assumes that Forward is 0 and Backward is 1.
    Forward = 0,
    Backward = 1
};

struct PatternTerm {
    enum class Type : uint8_t {
        AssertionBOL,
        AssertionEOL,
        AssertionWordBoundary,
        PatternCharacter,
        CharacterClass,
        NumberedBackReference,
        NamedBackReference,
        NumberedForwardReference,
        NamedForwardReference,
        ParenthesesSubpattern,
        ParentheticalAssertion,
        DotStarEnclosure,
    };
    Type type;
    OptionSet<Flags> m_currentFlags;
    bool m_capture : 1;
    bool m_invert : 1;
    MatchDirection m_matchDirection : 1;
    QuantifierType quantityType;
    Checked<unsigned> quantityMinCount;
    Checked<unsigned> quantityMaxCount;
    union {
        char32_t patternCharacter;
        CharacterClass* characterClass;
        unsigned backReferenceSubpatternId;
        struct {
            PatternDisjunction* disjunction;
            unsigned subpatternId;
            unsigned lastSubpatternId;
            bool isCopy : 1;
            bool isTerminal : 1;
            bool isTailLoop : 1; // See YarrPatternConstructor::markTailLoops(). Only the JIT looks at it.
            bool isStringList : 1;
            bool isEOLStringList: 1;
        } parentheses;
        struct {
            bool bolAnchor : 1;
            bool eolAnchor : 1;
        } anchors;
    };
    unsigned inputPosition;
    unsigned frameLocation;

    // Set by YarrPattern's auto-possessification pass for a Greedy single-character
    // (PatternCharacter / CharacterClass) term whose following mandatory term can never
    // match a character this term matches. Backtracking into such a term is always futile,
    // so the JIT generates a possessive (no-give-back) backtrack instead of the retry loop.
    // analyzeBacktracking() also sets it, on atoms from their follow set and on groups whose alternatives are deterministic.
    bool m_possessive { false };
    bool m_isNeverBacktrackedInto { false };
    WordCharacterKnowledge m_previousCharacterKnowledge { WordCharacterKnowledge::Unknown };
    WordCharacterKnowledge m_nextCharacterKnowledge { WordCharacterKnowledge::Unknown };
    CharacterSetID m_matchedSet { CharacterSetID::Unknown };
    CharacterSetID m_followSet { CharacterSetID::Unknown };
    // Points into m_terms of a live alternative: no pass after analyzeBacktracking() may move a ParentheticalAssertion term. Code that copies an alternative points each copied reference at the copied lookahead.
    const PatternTerm* m_repeatedLookahead { nullptr };

    PatternTerm(char32_t ch, OptionSet<Flags> currFlags, MatchDirection matchDirection = Forward)
        : type(PatternTerm::Type::PatternCharacter)
        , m_currentFlags(currFlags)
        , m_capture(false)
        , m_invert(false)
        , m_matchDirection(matchDirection)
    {
        patternCharacter = ch;
        quantityType = QuantifierType::FixedCount;
        quantityMinCount = quantityMaxCount = 1;
    }

    PatternTerm(CharacterClass* charClass, bool invert, OptionSet<Flags> currFlags, MatchDirection matchDirection = Forward)
        : type(PatternTerm::Type::CharacterClass)
        , m_currentFlags(currFlags)
        , m_capture(false)
        , m_invert(invert)
        , m_matchDirection(matchDirection)
    {
        characterClass = charClass;
        quantityType = QuantifierType::FixedCount;
        quantityMinCount = quantityMaxCount = 1;
    }

    PatternTerm(Type type, unsigned subpatternId, PatternDisjunction* disjunction, OptionSet<Flags> currFlags, bool capture = false, bool invert = false, MatchDirection matchDirection = Forward)
        : type(type)
        , m_currentFlags(currFlags)
        , m_capture(capture)
        , m_invert(invert)
        , m_matchDirection(matchDirection)
    {
        parentheses.disjunction = disjunction;
        parentheses.subpatternId = subpatternId;
        parentheses.isCopy = false;
        parentheses.isTerminal = false;
        parentheses.isTailLoop = false;
        parentheses.isStringList = false;
        parentheses.isEOLStringList = false;
        quantityType = QuantifierType::FixedCount;
        quantityMinCount = quantityMaxCount = 1;
    }
    
    PatternTerm(Type type, OptionSet<Flags> currFlags, bool invert = false)
        : type(type)
        , m_currentFlags(currFlags)
        , m_capture(false)
        , m_invert(invert)
        , m_matchDirection(Forward)
    {
        quantityType = QuantifierType::FixedCount;
        quantityMinCount = quantityMaxCount = 1;
    }

    PatternTerm(unsigned spatternId, OptionSet<Flags> currFlags)
        : type(Type::NumberedBackReference)
        , m_currentFlags(currFlags)
        , m_capture(false)
        , m_invert(false)
        , m_matchDirection(Forward)
    {
        backReferenceSubpatternId = spatternId;
        quantityType = QuantifierType::FixedCount;
        quantityMinCount = quantityMaxCount = 1;
    }

    PatternTerm(bool bolAnchor, bool eolAnchor, OptionSet<Flags> currFlags)
        : type(Type::DotStarEnclosure)
        , m_currentFlags(currFlags)
        , m_capture(false)
        , m_invert(false)
        , m_matchDirection(Forward)
    {
        anchors.bolAnchor = bolAnchor;
        anchors.eolAnchor = eolAnchor;
        quantityType = QuantifierType::FixedCount;
        quantityMinCount = quantityMaxCount = 1;
    }

    static PatternTerm NamedBackReference(unsigned subpatternId, OptionSet<Flags> currFlags)
    {
        NODELETE PatternTerm term(subpatternId, currFlags);
        ASSERT(term.type == Type::NumberedBackReference);
        term.type = Type::NamedBackReference;
        return term;
    }

    static PatternTerm NumberedForwardReference(OptionSet<Flags> currFlags)
    {
        auto term = PatternTerm(Type::NumberedForwardReference, currFlags);
        term.backReferenceSubpatternId = 0;
        return term;
    }

    static PatternTerm NamedForwardReference(OptionSet<Flags> currFlags)
    {
        auto term = PatternTerm(Type::NamedForwardReference, currFlags);
        term.backReferenceSubpatternId = 0;
        return term;
    }

    static PatternTerm BOL(OptionSet<Flags> currFlags)
    {
        return PatternTerm(Type::AssertionBOL, currFlags);
    }

    static PatternTerm EOL(OptionSet<Flags> currFlags)
    {
        return PatternTerm(Type::AssertionEOL, currFlags);
    }

    static PatternTerm WordBoundary(bool invert, OptionSet<Flags> currFlags)
    {
        return PatternTerm(Type::AssertionWordBoundary, currFlags, invert);
    }

    void convertToNumberedBackreference()
    {
        ASSERT(type == Type::NumberedForwardReference);
        type = Type::NumberedBackReference;
    }

    void convertToNamedBackreference()
    {
        ASSERT(type == Type::NamedForwardReference);
        type = Type::NamedBackReference;
    }

    NODELETE bool invert() const
    {
        return m_invert;
    }

    NODELETE void setMatchDirection(MatchDirection matchDirection)
    {
        m_matchDirection = matchDirection;
    }

    NODELETE MatchDirection matchDirection() const
    {
        return m_matchDirection;
    }

    bool capture() const
    {
        return m_capture;
    }

    bool possessive() const
    {
        return m_possessive;
    }

    NODELETE bool ignoreCase() const
    {
        return m_currentFlags.contains(Flags::IgnoreCase);
    }

    NODELETE bool multiline() const
    {
        return m_currentFlags.contains(Flags::Multiline);
    }

    NODELETE bool dotAll() const
    {
        return m_currentFlags.contains(Flags::DotAll);
    }

    bool isFixedWidthCharacterClass() const
    {
        return type == Type::CharacterClass && characterClass->hasOneCharacterSize() && !invert();
    }

    bool containsAnyCaptures() const
    {
        ASSERT(this->type == Type::ParenthesesSubpattern
            || this->type == Type::ParentheticalAssertion);
        return parentheses.lastSubpatternId && parentheses.lastSubpatternId >= parentheses.subpatternId;
    }

    void quantify(unsigned count, QuantifierType type)
    {
        quantityMinCount = 0;
        quantityMaxCount = count;
        quantityType = type;
    }

    void quantify(unsigned minCount, unsigned maxCount, QuantifierType type)
    {
        // Currently only Parentheses can specify a non-zero min with a different max.
        ASSERT(this->type == Type::ParenthesesSubpattern || !minCount || minCount == maxCount);
        ASSERT(minCount <= maxCount);
        quantityMinCount = minCount;
        quantityMaxCount = maxCount;
        quantityType = type;
    }

    void dumpQuantifier(PrintStream&);
    void dump(PrintStream&, YarrPattern*, unsigned);
};

using PatternTermList = Vector<PatternTerm, 4, CrashOnOverflow, 8>;

struct PatternAlternative {
    WTF_MAKE_TZONE_ALLOCATED(PatternAlternative);
public:
    PatternAlternative(PatternDisjunction* disjunction, unsigned firstSubpatternId, MatchDirection matchDirection = Forward)
        : m_parent(disjunction)
        , m_firstSubpatternId(firstSubpatternId)
        , m_lastSubpatternId(0)
        , m_direction(matchDirection)
        , m_onceThrough(false)
        , m_hasFixedSize(false)
        , m_startsWithBOL(false)
        , m_containsBOL(false)
        , m_isLastAlternative(false)
    {
    }

    unsigned lastTermIndex()
    {
        ASSERT(m_terms.size());
        return m_terms.size() - 1;
    }

    PatternTerm& lastTerm()
    {
        return m_terms[lastTermIndex()];
    }
    
    void removeLastTerm()
    {
        ASSERT(m_terms.size());
        m_terms.shrink(m_terms.size() - 1);
    }
    
    void setOnceThrough()
    {
        m_onceThrough = true;
    }
    
    bool onceThrough()
    {
        return m_onceThrough;
    }

    bool needToCleanupCaptures() const
    {
        return !!m_lastSubpatternId;
    }

    unsigned firstCleanupSubpatternId()
    {
        unsigned firstSubpatternIdToClear = m_firstSubpatternId;

        // We want to clear subpatterns, which start at 1.
        if (!firstSubpatternIdToClear)
            firstSubpatternIdToClear++;
        
        ASSERT(firstSubpatternIdToClear <= m_lastSubpatternId);

        return firstSubpatternIdToClear;
    }

    MatchDirection matchDirection() const
    {
        return m_direction;
    }

    void dump(PrintStream&, YarrPattern*, unsigned);

    PatternTermList m_terms;
    PatternDisjunction* m_parent;
    unsigned m_minimumSize;
    // The frame slots of its terms: [m_firstFrameSlot, m_callFrameSize).
    unsigned m_firstFrameSlot { 0 };
    unsigned m_callFrameSize { 0 };
    unsigned m_firstSubpatternId;
    unsigned m_lastSubpatternId;
    // Bounds the next character without saying that one is consumed: (?=a) has { a }.
    CharacterSetID m_firstSet { CharacterSetID::Unknown };
    MatchDirection m_direction;
    bool m_onceThrough : 1;
    bool m_hasFixedSize : 1;
    bool m_startsWithBOL : 1;
    bool m_containsBOL : 1;
    bool m_isLastAlternative : 1;
};

struct PatternDisjunction {
    WTF_MAKE_TZONE_ALLOCATED(PatternDisjunction);
public:
    PatternDisjunction(PatternAlternative* parent = nullptr)
        : m_parent(parent)
        , m_hasFixedSize(false)
    {
    }
    
    PatternAlternative* addNewAlternative(unsigned firstSubpatternId = 1, MatchDirection matchDirection = Forward)
    {
        m_alternatives.append(makeUnique<PatternAlternative>(this, firstSubpatternId, matchDirection));
        return static_cast<PatternAlternative*>(m_alternatives.last().get());
    }

    void dump(PrintStream&, YarrPattern*, unsigned);

    Vector<std::unique_ptr<PatternAlternative>> m_alternatives;
    PatternAlternative* m_parent;
    unsigned m_minimumSize;
    unsigned m_callFrameSize;
    bool m_hasFixedSize;
};

// You probably don't want to be calling these functions directly
// (please to be calling newlineCharacterClass() et al on your
// friendly neighborhood YarrPattern instance to get the shared
// instances).

std::unique_ptr<CharacterClass> anycharCreate();
std::unique_ptr<CharacterClass> newlineCreate();
std::unique_ptr<CharacterClass> digitsCreate();
std::unique_ptr<CharacterClass> spacesCreate();
std::unique_ptr<CharacterClass> wordcharCreate();
std::unique_ptr<CharacterClass> wordUnicodeIgnoreCaseCharCreate();
std::unique_ptr<CharacterClass> nondigitsCreate();
std::unique_ptr<CharacterClass> nonspacesCreate();
std::unique_ptr<CharacterClass> nonwordcharCreate();
std::unique_ptr<CharacterClass> nonwordUnicodeIgnoreCaseCharCreate();

enum class SharedCharacterClass : uint8_t { AnyChar, Newline, Digits, Spaces, WordChar, WordUnicodeIgnoreCaseChar, NonDigits, NonSpaces, NonWordChar, NonWordUnicodeIgnoreCaseChar };
// Immutable, created once per process on first use from any thread, never destroyed.
CharacterClass* sharedCharacterClass(SharedCharacterClass);
CharacterClass* ensureSharedCharacterClass(std::atomic<CharacterClass*>&, std::unique_ptr<CharacterClass> (*create)());

struct TermChain {
    TermChain(PatternTerm term)
        : term(term)
    {}

    PatternTerm term;
    Vector<TermChain> hotTerms;
};

struct CharacterSetWithRanges;

struct YarrPattern {
    JS_EXPORT_PRIVATE YarrPattern(StringView pattern, OptionSet<Flags>, ErrorCode&, ExecutionMode = ExecutionMode::IncludeSubpatterns, PatternAnalysis = PatternAnalysis::Skipped);
    JS_EXPORT_PRIVATE ~YarrPattern();

    void resetForReparsing()
    {
        m_numSubpatterns = 0;
        m_initialStartValueFrameLocation = 0;
        m_numDuplicateNamedCaptureGroups = 0;
        m_maxParenContextFrameSize = 0;

        m_containsBackreferences = false;
        m_containsBOL = false;
        m_containsLookbehinds = false;
        m_containsUnsignedLengthPattern = false;
        m_hasCopiedParenSubexpressions = false;
        m_hasNamedCaptureGroups = false;
        m_saveInitialStartValue = false;

        m_disjunctions.clear();
        m_userCharacterClasses.clear();
        m_firstFollowSets = { };
        m_captureGroupNames.clear();
        m_namedGroupToParenIndices.clear();
        m_duplicateNamedGroupForSubpatternId.clear();
    }

    bool containsUnsignedLengthPattern() const
    {
        return m_containsUnsignedLengthPattern;
    }

    CharacterClass* anyCharacterClass() const { return sharedCharacterClass(SharedCharacterClass::AnyChar); }
    // The DotStarEnclosure's two frame slots (YarrStackSpaceForDotStarEnclosure): the offset the
    // match started from, and the end of the newline-free span known to follow it.
    unsigned initialStartFrameLocation() const { return m_initialStartValueFrameLocation; }
    unsigned noNewlineBeforeFrameLocation() const { return m_initialStartValueFrameLocation + 1; }

    CharacterClass* newlineCharacterClass() const { return sharedCharacterClass(SharedCharacterClass::Newline); }
    CharacterClass* digitsCharacterClass() const { return sharedCharacterClass(SharedCharacterClass::Digits); }
    CharacterClass* spacesCharacterClass() const { return sharedCharacterClass(SharedCharacterClass::Spaces); }
    CharacterClass* wordcharCharacterClass() const { return sharedCharacterClass(SharedCharacterClass::WordChar); }
    CharacterClass* wordUnicodeIgnoreCaseCharCharacterClass() const { return sharedCharacterClass(SharedCharacterClass::WordUnicodeIgnoreCaseChar); }
    CharacterClass* nondigitsCharacterClass() const { return sharedCharacterClass(SharedCharacterClass::NonDigits); }
    CharacterClass* nonspacesCharacterClass() const { return sharedCharacterClass(SharedCharacterClass::NonSpaces); }
    CharacterClass* nonwordcharCharacterClass() const { return sharedCharacterClass(SharedCharacterClass::NonWordChar); }
    CharacterClass* nonwordUnicodeIgnoreCaseCharCharacterClass() const { return sharedCharacterClass(SharedCharacterClass::NonWordUnicodeIgnoreCaseChar); }
    CharacterClass* unicodeCharacterClassFor(BuiltInCharacterClassID unicodeClassID) const { return sharedUnicodeCharacterClassFor(unicodeClassID); }

    unsigned offsetVectorBaseForNamedCaptures() const
    {
        return (m_numSubpatterns + 1) * 2;
    }

    unsigned offsetsSize() const
    {
        return offsetVectorBaseForNamedCaptures() + m_numDuplicateNamedCaptureGroups;
    }

    unsigned offsetForDuplicateNamedGroupId(unsigned duplicateNamedGroupId) const
    {
        ASSERT(duplicateNamedGroupId);
        return offsetVectorBaseForNamedCaptures() + duplicateNamedGroupId - 1;
    }

    void dumpPatternString(PrintStream& out, StringView patternString) const;
    void dumpPattern(StringView pattern);
    void dumpPattern(PrintStream& out, StringView pattern);

    bool global() const { return m_flags.contains(Flags::Global); }
    bool ignoreCase() const { return m_flags.contains(Flags::IgnoreCase); }
    bool multiline() const { return m_flags.contains(Flags::Multiline); }
    bool hasIndices() const { return m_flags.contains(Flags::HasIndices); }
    bool sticky() const { return m_flags.contains(Flags::Sticky); }
    bool unicode() const { return m_flags.contains(Flags::Unicode); }
    bool unicodeSets() const { return m_flags.contains(Flags::UnicodeSets); }
    bool eitherUnicode() const { return unicode() || unicodeSets(); }
    bool dotAll() const { return m_flags.contains(Flags::DotAll); }

    bool hasDuplicateNamedCaptureGroups() const { return !!m_numDuplicateNamedCaptureGroups; }
    static constexpr unsigned endAnchoredFixedSizeNotSet = std::numeric_limits<unsigned>::max();
    bool hasEndAnchoredFixedSize() const { return m_endAnchoredFixedSize != endAnchoredFixedSizeNotSet; }

    CompileMode compileMode() const
    {
        if (unicode())
            return CompileMode::Unicode;

        if (unicodeSets())
            return CompileMode::UnicodeSets;

        return CompileMode::Legacy;
    }

    bool m_containsBackreferences : 1;
    bool m_containsBOL : 1;
    bool m_containsLookbehinds : 1;
    bool m_containsUnsignedLengthPattern : 1;
    bool m_containsModifiers : 1;
    bool m_hasCopiedParenSubexpressions : 1;
    bool m_hasNamedCaptureGroups : 1;
    bool m_saveInitialStartValue : 1;
    ExecutionMode m_executionMode { ExecutionMode::IncludeSubpatterns };
    PatternAnalysis m_analysis { PatternAnalysis::Skipped };
    OptionSet<Flags> m_flags;
    SpecificPattern m_specificPattern { SpecificPattern::None };
    std::unique_ptr<CharacterSetWithRanges> m_specificCharacterClass;
    unsigned m_endAnchoredFixedSize { endAnchoredFixedSizeNotSet };
    unsigned m_numSubpatterns { 0 };
    unsigned m_initialStartValueFrameLocation { 0 };
    unsigned m_numDuplicateNamedCaptureGroups { 0 };
    // Maximum interior frame size (m_callFrameSize - (base+4)) of any repeating
    // ParenthesesSubpattern term.
    unsigned m_maxParenContextFrameSize { 0 };
    PatternDisjunction* m_body;
    Vector<std::unique_ptr<PatternDisjunction>, 4> m_disjunctions;
    Vector<std::unique_ptr<CharacterClass>> m_userCharacterClasses;
    FirstFollowSets m_firstFollowSets;
    Vector<String> m_captureGroupNames;
    // The contents of the RHS Vector of m_namedGroupToParenIndices depends on whether the String is a
    // duplicate named group or not.
    // For a named group that is only used once in the pattern, the vector size is one and the only entry
    // is the subpatterenId for a non-duplicate named group.
    // For a duplicate named group, the size will be greater than 2. The first vector entry it is the
    // duplicateNamedGroupId. Subsequent vector entries are the subpatternId's for that duplicateNamedGroupId.
    HashMap<String, Vector<unsigned>> m_namedGroupToParenIndices;
    Vector<unsigned> m_duplicateNamedGroupForSubpatternId;
    String m_atom;

private:
    ErrorCode compile(StringView patternString);
};

    void indentForNestingLevel(PrintStream&, unsigned);
    void dumpChar32(PrintStream&, char32_t);
    void dumpCharacterClass(PrintStream&, const YarrPattern*, CharacterClass*);

    struct BackTrackInfoPatternCharacter {
        uintptr_t begin; // Only needed for unicode patterns
        uintptr_t matchAmount;

        static unsigned beginIndex() { return offsetof(BackTrackInfoPatternCharacter, begin) / sizeof(uintptr_t); }
        static unsigned matchAmountIndex() { return offsetof(BackTrackInfoPatternCharacter, matchAmount) / sizeof(uintptr_t); }
    };

    struct BackTrackInfoCharacterClass {
        uintptr_t begin; // Only needed for unicode patterns
        uintptr_t matchAmount;

        static unsigned beginIndex() { return offsetof(BackTrackInfoCharacterClass, begin) / sizeof(uintptr_t); }
        static unsigned matchAmountIndex() { return offsetof(BackTrackInfoCharacterClass, matchAmount) / sizeof(uintptr_t); }
    };

    struct BackTrackInfoBackReference {
        uintptr_t begin; // Not really needed for greedy quantifiers.
        uintptr_t matchAmount; // Not really needed for fixed quantifiers.
        uintptr_t backReferenceSize; // Used by greedy quantifiers to backtrack.
        // A backward (lookbehind) backreference's span lies left of the cursor;
        // this holds that span's left edge across the compare walk (the JIT's
        // forward form gets the equivalent from the moving frontier for free).
        uintptr_t backwardSpanEdge;

        static unsigned beginIndex() { return offsetof(BackTrackInfoBackReference, begin) / sizeof(uintptr_t); }
        static unsigned matchAmountIndex() { return offsetof(BackTrackInfoBackReference, matchAmount) / sizeof(uintptr_t); }
        static unsigned backReferenceSizeIndex() { return offsetof(BackTrackInfoBackReference, backReferenceSize) / sizeof(uintptr_t); }
        static unsigned backwardSpanEdgeIndex() { return offsetof(BackTrackInfoBackReference, backwardSpanEdge) / sizeof(uintptr_t); }
    };

    struct BackTrackInfoAlternative {
        union {
            uintptr_t offset;
        };
    };

    struct BackTrackInfoParentheticalAssertion {
        uintptr_t begin;

        static unsigned beginIndex() { return offsetof(BackTrackInfoParentheticalAssertion, begin) / sizeof(uintptr_t); }
    };

    struct BackTrackInfoParenthesesOnce {
        uintptr_t begin;
        uintptr_t returnAddress;
        // Address of the code that continues a first-character dispatch chain
        // when the alternative just entered fails (see the dispatched-alternatives
        // path in YarrJIT).
        uintptr_t chainResume;

        static unsigned beginIndex() { return offsetof(BackTrackInfoParenthesesOnce, begin) / sizeof(uintptr_t); }
        static unsigned returnAddressIndex() { return offsetof(BackTrackInfoParenthesesOnce, returnAddress) / sizeof(uintptr_t); }
        static unsigned chainResumeIndex() { return offsetof(BackTrackInfoParenthesesOnce, chainResume) / sizeof(uintptr_t); }
    };

    struct BackTrackInfoParenthesesTerminal {
        uintptr_t begin;
        uintptr_t entryPosition;

        static unsigned beginIndex() { return offsetof(BackTrackInfoParenthesesTerminal, begin) / sizeof(uintptr_t); }
        static unsigned entryPositionIndex() { return offsetof(BackTrackInfoParenthesesTerminal, entryPosition) / sizeof(uintptr_t); }
    };

    struct BackTrackInfoParentheses {
        uintptr_t begin;
        uintptr_t returnAddress;
        uintptr_t matchAmount;
        uintptr_t parenContextHead;

        static unsigned beginIndex() { return offsetof(BackTrackInfoParentheses, begin) / sizeof(uintptr_t); }
        static unsigned returnAddressIndex() { return offsetof(BackTrackInfoParentheses, returnAddress) / sizeof(uintptr_t); }
        static unsigned matchAmountIndex() { return offsetof(BackTrackInfoParentheses, matchAmount) / sizeof(uintptr_t); }
        static unsigned parenContextHeadIndex() { return offsetof(BackTrackInfoParentheses, parenContextHead) / sizeof(uintptr_t); }
    };

} // namespace JSC::Yarr

using JSC::Yarr::MatchDirection;
