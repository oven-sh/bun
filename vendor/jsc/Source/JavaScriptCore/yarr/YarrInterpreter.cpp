/*
 * Copyright (C) 2009-2025 Apple Inc. All rights reserved.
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

#include "config.h"
#include "YarrInterpreter.h"

#include "AOTRemovableFeature.h"
#include "ConcurrentJSLock.h"
#include "Options.h"
#include "SuperSampler.h"
#include "Yarr.h"
#include "YarrCanonicalize.h"
#include <array>
#include <numeric>
#include <wtf/BitVector.h>
#include <wtf/BumpPointerAllocator.h>
#include <wtf/CheckedArithmetic.h>
#include <wtf/DataLog.h>
#include <wtf/SetForScope.h>
#include <wtf/StackCheck.h>
#include <wtf/TZoneMallocInlines.h>

#if HAVE(MUST_TAIL_CALL)
#define YARR_INTERPRETER_PRESERVE_NONE PRESERVE_NONE
#else
#define YARR_INTERPRETER_PRESERVE_NONE
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::Yarr {

WTF_MAKE_TZONE_ALLOCATED_IMPL(BytecodePattern);
WTF_MAKE_TZONE_ALLOCATED_IMPL(ByteDisjunction);

class ByteTermDumper {
public:
    ByteTermDumper(YarrPattern* pattern = nullptr)
        : m_pattern(pattern)
    {
        if (pattern)
            m_compileMode = pattern->compileMode();
    }

    ByteTermDumper(CompileMode compileMode)
        : m_compileMode(compileMode)
    {
    }

    void dumpTerm(size_t idx, ByteTerm);
    void dumpDisjunction(ByteDisjunction*, unsigned nesting = 0);
    bool unicode() const { return m_compileMode == CompileMode::Unicode; }
    bool unicodeSets() const { return m_compileMode == CompileMode::UnicodeSets; }
    bool eitherUnicode() const { return unicode() || unicodeSets(); }

private:
    YarrPattern* m_pattern { nullptr };
    unsigned m_nesting { 0 };
    unsigned m_lineIndent { 0 };
    CompileMode m_compileMode { CompileMode::Legacy };
    bool m_recursiveDump { false };
};

template<typename CharType>
class Interpreter {
public:
    static constexpr bool verbose = false;
    static constexpr char32_t errorCodePoint = 0xFFFFFFFFu;

    struct ParenthesesDisjunctionContext;

    struct BackTrackInfoParentheses {
        uintptr_t begin;
        uintptr_t matchAmount;
        ParenthesesDisjunctionContext* lastContext;
    };

    NODELETE static inline void appendParenthesesDisjunctionContext(BackTrackInfoParentheses* backTrack, ParenthesesDisjunctionContext* context)
    {
        context->next = backTrack->lastContext;
        backTrack->lastContext = context;
        ++backTrack->matchAmount;
    }

    NODELETE static inline void popParenthesesDisjunctionContext(BackTrackInfoParentheses* backTrack)
    {
        RELEASE_ASSERT(backTrack->matchAmount);
        RELEASE_ASSERT(backTrack->lastContext);
        backTrack->lastContext = backTrack->lastContext->next;
        --backTrack->matchAmount;
    }

    struct DisjunctionContext
    {
        DisjunctionContext() = default;

        NODELETE void* operator new(size_t, void* where)
        {
            return where;
        }

        static size_t allocationSize(unsigned numberOfFrames)
        {
            constexpr size_t alignment = std::max(alignof(DisjunctionContext), sizeof(uintptr_t));
            size_t rawSize = sizeof(DisjunctionContext) - sizeof(uintptr_t) + Checked<size_t>(numberOfFrames) * sizeof(uintptr_t);
            size_t roundedSize = roundUpToMultipleOf<alignment>(rawSize);
            RELEASE_ASSERT(roundedSize >= rawSize);
            return roundedSize;
        }

        int term { 0 };
        unsigned matchBegin;
        unsigned matchEnd;
#if ASSERT_ENABLED
        constexpr static uint64_t magicNumber = 0x01aabbccddeeff01;
        uint64_t m_magicNumber { magicNumber };
#endif
        uintptr_t frame[1];
    };

    DisjunctionContext* allocDisjunctionContext(ByteDisjunction* disjunction)
    {
        size_t size = DisjunctionContext::allocationSize(disjunction->m_frameSize);
        auto* newAllocatorPool = allocatorPool->ensureCapacity(size);
        if (!newAllocatorPool) [[unlikely]]
            return nullptr;
        allocatorPool = newAllocatorPool;
        return new (allocatorPool->alloc(size)) DisjunctionContext();
    }

    NODELETE void freeDisjunctionContext(DisjunctionContext* context)
    {
#if ASSERT_ENABLED
        ASSERT(context->m_magicNumber == DisjunctionContext::magicNumber);
        context->m_magicNumber = 0;
#endif
        static_assert(std::is_trivially_destructible_v<DisjunctionContext>);
        allocatorPool = allocatorPool->dealloc(context);
    }

    struct ParenthesesDisjunctionContext
    {
        ParenthesesDisjunctionContext(BytecodePattern* pattern, unsigned* output, ByteTerm& term, unsigned numDuplicateNamedGroups, BitVector& duplicateNamedGroups)
            : m_pattern(pattern)
            , m_numNestedSubpatterns(term.atom.parenthesesDisjunction->m_numSubpatterns)
            , m_duplicateNamedGroups(duplicateNamedGroups)

        {
            m_numBackupIds = m_numNestedSubpatterns * 2 + numDuplicateNamedGroups;
            unsigned firstSubpatternId = term.subpatternId();

            for (unsigned i = 0; i < (m_numNestedSubpatterns << 1); ++i) {
                subpatternAndGroupIdBackup[i] = output[(firstSubpatternId << 1) + i];
                output[(firstSubpatternId << 1) + i] = offsetNoMatch;
            }

            unsigned nameGroupIdx = 0;
            for (unsigned duplicateNamedGroupId : m_duplicateNamedGroups) {
                subpatternAndGroupIdBackup[backupOffsetForDuplicateNamedGroup(nameGroupIdx)] = output[m_pattern->offsetForDuplicateNamedGroupId(duplicateNamedGroupId)];
                output[pattern->offsetForDuplicateNamedGroupId(duplicateNamedGroupId)] = 0;
                ++nameGroupIdx;
            }

            new (getDisjunctionContext()) DisjunctionContext();
        }

        NODELETE void* operator new(size_t, void* where)
        {
            return where;
        }

        void restoreOutput(unsigned* output, unsigned firstSubpatternId)
        {
            for (unsigned i = 0; i < (m_numNestedSubpatterns << 1); ++i)
                output[(firstSubpatternId << 1) + i] = subpatternAndGroupIdBackup[i];

            unsigned nameGroupIdx = 0;
            for (unsigned duplicateNamedGroupId : m_duplicateNamedGroups) {
                output[m_pattern->offsetForDuplicateNamedGroupId(duplicateNamedGroupId)] = subpatternAndGroupIdBackup[backupOffsetForDuplicateNamedGroup(nameGroupIdx)];
                ++nameGroupIdx;
            }
        }

        DisjunctionContext* getDisjunctionContext()
        {
            return std::bit_cast<DisjunctionContext*>(std::bit_cast<uintptr_t>(this) + allocationSize(m_numBackupIds));
        }

        NODELETE unsigned backupOffsetForDuplicateNamedGroup(unsigned duplicateNamedGroup)
        {
            unsigned offset = (m_numNestedSubpatterns << 1) + duplicateNamedGroup;
            ASSERT(offset < m_numBackupIds);
            return offset;
        }

        static size_t allocationSize(unsigned numberOfSubpatterns, unsigned numDuplicateNamedGroups)
        {
            Checked<size_t> numBackupIds = (Checked<size_t>(numberOfSubpatterns) * 2U) + Checked<size_t>(numDuplicateNamedGroups);
            return allocationSize(numBackupIds.value());
        }

        static size_t allocationSize(unsigned numBackupIds)
        {
            constexpr size_t alignment = std::max(alignof(ParenthesesDisjunctionContext), sizeof(unsigned));
            size_t rawSize = sizeof(ParenthesesDisjunctionContext) + Checked<size_t>(numBackupIds) * sizeof(unsigned);
            size_t roundedSize = roundUpToMultipleOf<alignment>(rawSize);
            RELEASE_ASSERT(roundedSize >= rawSize);
            return roundedSize;
        }

        ParenthesesDisjunctionContext* next { nullptr };
        BytecodePattern* m_pattern;
        unsigned m_numNestedSubpatterns;
        size_t m_numBackupIds;
        BitVector m_duplicateNamedGroups;
#if ASSERT_ENABLED
        constexpr static uint64_t magicNumber = 0x02aabbccddeeff02;
        uint64_t m_magicNumber { magicNumber };
#endif
        unsigned subpatternAndGroupIdBackup[1];
    };

    ParenthesesDisjunctionContext* allocParenthesesDisjunctionContext(ByteDisjunction* disjunction, unsigned* output, ByteTerm& term)
    {
        BitVector duplicateNamedCaptureGroups;
        unsigned firstSubpatternId = term.subpatternId();
        unsigned numNestedSubpatterns = term.atom.parenthesesDisjunction->m_numSubpatterns;
        unsigned numDuplicateNamedGroups = 0;

        if (pattern->hasDuplicateNamedCaptureGroups()) {
            for (unsigned i = 0; i < numNestedSubpatterns; ++i) {
                unsigned subpatternId = firstSubpatternId + i;
                unsigned duplicateNamedGroup = pattern->m_duplicateNamedGroupForSubpatternId[subpatternId];
                if (duplicateNamedGroup)
                    duplicateNamedCaptureGroups.set(duplicateNamedGroup);
            }

            numDuplicateNamedGroups = duplicateNamedCaptureGroups.bitCount();
        }

        size_t size = Checked<size_t>(ParenthesesDisjunctionContext::allocationSize(numNestedSubpatterns, numDuplicateNamedGroups)) + DisjunctionContext::allocationSize(disjunction->m_frameSize);
        auto* newAllocatorPool = allocatorPool->ensureCapacity(size);
        if (!newAllocatorPool) [[unlikely]]
            return nullptr;
        allocatorPool = newAllocatorPool;
        return new (allocatorPool->alloc(size)) ParenthesesDisjunctionContext(pattern, output, term, numDuplicateNamedGroups, duplicateNamedCaptureGroups);
    }

    void freeParenthesesDisjunctionContext(ParenthesesDisjunctionContext* context)
    {
#if ASSERT_ENABLED
        ASSERT(context->m_magicNumber == ParenthesesDisjunctionContext::magicNumber);
        context->m_magicNumber = 0;
#endif
        context->~ParenthesesDisjunctionContext();
        allocatorPool = allocatorPool->dealloc(context);
    }

    class InputStream {
    public:
        InputStream(std::span<const CharType> input, unsigned start, bool decodeSurrogatePairs)
            : input(input.data())
            , pos(start)
            , length(input.size())
            , decodeSurrogatePairs(decodeSurrogatePairs)
        {
        }

        std::span<const CharType> span() const { return { input, length }; }

        NODELETE void next()
        {
            ++pos;
        }

        NODELETE void rewind(unsigned amount)
        {
            // pos is unsigned: a rewind past the start wraps to a huge position, which
            // every read from then on treats as valid. Stop here instead.
            RELEASE_ASSERT(pos >= amount);
            pos -= amount;
        }

        NODELETE char32_t read()
        {
            ASSERT(pos < length);
            if (pos < length)
                return input[pos];
            return errorCodePoint;
        }

        NODELETE char32_t readChecked(unsigned negativePositionOffest)
        {
            RELEASE_ASSERT(pos >= negativePositionOffest);
            unsigned p = pos - negativePositionOffest;
            ASSERT(p < length);
            auto result = input[p];
            if (U16_IS_LEAD(result) && decodeSurrogatePairs && p + 1 < length && U16_IS_TRAIL(input[p + 1])) {
                if (atEnd())
                    return errorCodePoint;
                next();
                return U16_GET_SUPPLEMENTARY(result, input[p + 1]);
            } else if (decodeSurrogatePairs && p > 0 && U16_IS_TRAIL(result) && U16_IS_LEAD(input[p - 1]))
                return errorCodePoint;
            return result;
        }

        NODELETE char32_t readCheckedDontAdvance(unsigned negativePositionOffest)
        {
            RELEASE_ASSERT(pos >= negativePositionOffest);
            unsigned p = pos - negativePositionOffest;
            ASSERT(p < length);
            auto result = input[p];
            if (U16_IS_LEAD(result) && decodeSurrogatePairs && p + 1 < length && U16_IS_TRAIL(input[p + 1]))
                return U16_GET_SUPPLEMENTARY(result, input[p + 1]);
            if (U16_IS_TRAIL(result) && decodeSurrogatePairs && p > 0 && U16_IS_LEAD(input[p - 1]))
                return errorCodePoint;
            return result;
        }

        // readForCharacterDump() is only for use by dumpCurrentCharacter().
        // We don't want any side effects like the next() in readChecked() above.
        NODELETE char32_t readForCharacterDump(unsigned negativePositionOffest)
        {
            RELEASE_ASSERT(pos >= negativePositionOffest);
            unsigned p = pos - negativePositionOffest;
            ASSERT(p < length);
            auto result = input[p];
            if (U16_IS_LEAD(result) && decodeSurrogatePairs && p + 1 < length && U16_IS_TRAIL(input[p + 1])) {
                if (atEnd())
                    return errorCodePoint;
                return U16_GET_SUPPLEMENTARY(result, input[p + 1]);
            }
            return result;
        }
        
        char32_t LEGACY_NODELETE tryReadBackward(unsigned negativePositionOffest)
        {
            if (pos < negativePositionOffest)
                return errorCodePoint;
            unsigned p = pos - negativePositionOffest;
            ASSERT(p < length);
            auto result = input[p];
            if (U16_IS_TRAIL(result) && decodeSurrogatePairs && p > 0 && U16_IS_LEAD(input[p - 1])) {
                rewind(1);
                return U16_GET_SUPPLEMENTARY(input[p - 1], result);
            }
            return result;
        }

        NODELETE char32_t readSurrogatePairChecked(unsigned negativePositionOffset)
        {
            RELEASE_ASSERT(pos >= negativePositionOffset);
            unsigned p = pos - negativePositionOffset;
            ASSERT(p < length);
            if (p + 1 >= length)
                return errorCodePoint;
            auto first = input[p];
            auto second = input[p + 1];
            if (U16_IS_LEAD(first) && U16_IS_TRAIL(second))
                return U16_GET_SUPPLEMENTARY(first, second);
            return errorCodePoint;
        }

        NODELETE char32_t reread(unsigned from)
        {
            ASSERT(from < length);
            auto result = input[from];
            if (decodeSurrogatePairs) {
                if (U16_IS_LEAD(result) && from + 1 < length && U16_IS_TRAIL(input[from + 1]))
                    return U16_GET_SUPPLEMENTARY(result, input[from + 1]);
                if (U16_IS_TRAIL(result) && from > 0 && U16_IS_LEAD(input[from - 1]))
                    return errorCodePoint;
            }
            return result;
        }

        char32_t prev()
        {
            ASSERT(!(pos > length));
            if (pos && length)
                return input[pos - 1];
            return errorCodePoint;
        }

        NODELETE unsigned getPos()
        {
            return pos;
        }

        NODELETE void setPos(unsigned p)
        {
            pos = p;
        }

        bool atStart()
        {
            return pos == 0;
        }

        NODELETE bool atEnd()
        {
            return pos == length;
        }

        NODELETE unsigned end()
        {
            return length;
        }

        NODELETE bool checkInput(unsigned count)
        {
            if (((pos + count) <= length) && ((pos + count) >= pos)) {
                pos += count;
                return true;
            }
            return false;
        }

        NODELETE void uncheckInput(unsigned count)
        {
            RELEASE_ASSERT(pos >= count);
            pos -= count;
        }

        NODELETE bool tryUncheckInput(unsigned count)
        {
            if (count > pos)
                return false;
            pos -= count;
            return true;
        }

        NODELETE bool atStart(unsigned negativePositionOffset)
        {
            return pos == negativePositionOffset;
        }

        NODELETE bool atEnd(unsigned negativePositionOffest)
        {
            RELEASE_ASSERT(pos >= negativePositionOffest);
            return (pos - negativePositionOffest) == length;
        }

        NODELETE bool isAvailableInput(unsigned offset)
        {
            return (((pos + offset) <= length) && ((pos + offset) >= pos));
        }

        NODELETE bool isValidNegativeInputOffset(unsigned offset)
        {
            return (pos >= offset) && ((pos - offset) < length);
        }

        void dump(PrintStream& out) const
        {
            const unsigned maxPrintLen = 50;

            out.print(sizeof(CharType) == 1 ? "8bit" : "16bit", " len: ", length, " \"");
            unsigned printLen = std::min(length, maxPrintLen);
            for (unsigned i = 0; i < printLen; ++i)
                out.print(CharacterDump(input[i]));
            if (length > maxPrintLen)
                out.print("...");
            out.print("\"");
        }

    private:
        const CharType* input;
        unsigned pos;
        unsigned length;
        bool decodeSurrogatePairs;
    };

    bool testCharacterClass(CharacterClass* characterClass, char32_t ch)
    {
        auto linearSearchMatches = [ch](const Vector<char32_t>& matches) {
            for (unsigned i = 0; i < matches.size(); ++i) {
                if (ch == matches[i])
                    return true;
            }

            return false;
        };

        auto binarySearchMatches = [ch](const Vector<char32_t>& matches) {
            size_t low = 0;
            size_t high = matches.size() - 1;

            while (low <= high) {
                size_t mid = std::midpoint(low, high);
                int diff = ch - matches[mid];
                if (!diff)
                    return true;

                if (diff < 0) {
                    if (mid == low)
                        return false;
                    high = mid - 1;
                } else
                    low = mid + 1;
            }
            return false;
        };

        auto linearSearchRanges = [ch](const Vector<CharacterRange>& ranges) {
            for (unsigned i = 0; i < ranges.size(); ++i) {
                if ((ch >= ranges[i].begin) && (ch <= ranges[i].end))
                    return true;
            }

            return false;
        };

        auto binarySearchRanges = [ch](const Vector<CharacterRange>& ranges) {
            size_t low = 0;
            size_t high = ranges.size() - 1;

            while (low <= high) {
                size_t mid = std::midpoint(low, high);
                int rangeBeginDiff = ch - ranges[mid].begin;
                if (rangeBeginDiff >= 0 && ch <= ranges[mid].end)
                    return true;

                if (rangeBeginDiff < 0) {
                    if (mid == low)
                        return false;
                    high = mid - 1;
                } else
                    low = mid + 1;
            }
            return false;
        };

        if (characterClass->m_anyCharacter)
            return true;

        if (characterClass->m_table && ch < CharacterClass::tableSize)
            return static_cast<bool>(characterClass->m_table[ch] & (1 << characterClass->m_tableBit));

        if (characterClass->m_latin1Table && isLatin1(ch))
            return static_cast<bool>(characterClass->m_latin1Table->data[ch]);

        const size_t thresholdForBinarySearch = 6;

        if (!isLatin1(ch)) {
            if (characterClass->m_matches32.size()) {
                if (characterClass->m_matches32.size() > thresholdForBinarySearch) {
                    if (binarySearchMatches(characterClass->m_matches32))
                        return true;
                } else if (linearSearchMatches(characterClass->m_matches32))
                    return true;
            }

            if (characterClass->m_ranges32.size()) {
                if (characterClass->m_ranges32.size() > thresholdForBinarySearch) {
                    if (binarySearchRanges(characterClass->m_ranges32))
                        return true;
                } else if (linearSearchRanges(characterClass->m_ranges32))
                    return true;
            }
        } else {
            if (characterClass->m_matches8.size()) {
                if (characterClass->m_matches8.size() > thresholdForBinarySearch) {
                    if (binarySearchMatches(characterClass->m_matches8))
                        return true;
                } else if (linearSearchMatches(characterClass->m_matches8))
                    return true;
            }

            if (characterClass->m_ranges8.size()) {
                if (characterClass->m_ranges8.size() > thresholdForBinarySearch) {
                    if (binarySearchRanges(characterClass->m_ranges8))
                        return true;
                } else if (linearSearchRanges(characterClass->m_ranges8))
                    return true;
            }
        }

        return false;
    }

    NODELETE bool checkCharacter(ByteTerm& term, unsigned negativeInputOffset)
    {
        ASSERT(term.isCharacterType());
        if (term.matchDirection() == Forward)
            return term.atom.patternCharacter == static_cast<char32_t>(input.readChecked(negativeInputOffset));

        return term.atom.patternCharacter == static_cast<char32_t>(input.tryReadBackward(negativeInputOffset));
    }

    NODELETE bool checkSurrogatePair(ByteTerm& term, unsigned negativeInputOffset)
    {
        ASSERT(term.isCharacterType());
        return term.atom.patternCharacter == static_cast<char32_t>(input.readSurrogatePairChecked(negativeInputOffset));
    }

    NODELETE bool checkCasedCharacter(ByteTerm& term, unsigned negativeInputOffset)
    {
        ASSERT(term.isCasedCharacterType());
        char32_t ch = term.matchDirection() == Forward ? input.readChecked(negativeInputOffset) : input.tryReadBackward(negativeInputOffset);
        return (term.atom.casedCharacter.lo == ch) || (term.atom.casedCharacter.hi == ch);
    }

    bool checkCharacterClass(ByteTerm& term, unsigned negativeInputOffset)
    {
        ASSERT(term.isCharacterClass());

        auto inputChar = term.matchDirection() == Forward ? input.readChecked(negativeInputOffset) : input.tryReadBackward(negativeInputOffset);
        if (inputChar == errorCodePoint)
            return false;

        bool match = testCharacterClass(term.atom.characterClass, static_cast<char32_t>(inputChar));
        return term.invert() ? !match : match;
    }
    
    bool checkCharacterClassDontAdvanceInputForNonBMP(ByteTerm& term, unsigned negativeInputOffset)
    {
        ASSERT(term.isCharacterClass());
        CharacterClass* characterClass = term.atom.characterClass;

        if (term.matchDirection() == Backward && negativeInputOffset > input.getPos())
            return false;

        auto readCharacter = characterClass->hasOnlyNonBMPCharacters() ? input.readSurrogatePairChecked(negativeInputOffset) :  input.readChecked(negativeInputOffset);

        if (readCharacter == errorCodePoint)
            return false;

        return testCharacterClass(characterClass, static_cast<char32_t>(readCharacter));
    }

    NODELETE bool tryConsumeBackReference(int matchBegin, int matchEnd, ByteTerm& term)
    {
        unsigned matchSize = (unsigned)(matchEnd - matchBegin);

        if (term.matchDirection() == Forward) {
            if (!input.checkInput(matchSize))
                return false;
        }

        unsigned savedPos = input.getPos();

        for (unsigned i = 0; i < matchSize; ++i) {
            unsigned negativeInputOffset = term.inputPosition + matchSize - i;
            if (term.matchDirection() == Backward && negativeInputOffset > input.getPos()) {
                input.setPos(savedPos);
                return false;
            }

            char32_t oldCh = input.reread(matchBegin + i);
            char32_t ch;
            if (!U_IS_BMP(oldCh)) {
                ch = input.readSurrogatePairChecked(negativeInputOffset);
                ++i;
            } else
                ch = term.matchDirection() == Forward ? input.readCheckedDontAdvance(negativeInputOffset) : input.tryReadBackward(negativeInputOffset);

            if (oldCh != errorCodePoint && ch != errorCodePoint) {
                if (oldCh == ch)
                    continue;

                if (term.ignoreCase()) {
                    // See ES 6.0, 21.2.2.8.2 for the definition of Canonicalize(). For non-Unicode
                    // patterns, Unicode values are never allowed to match against ASCII ones.
                    // For Unicode, we need to check all canonical equivalents of a character.
                    if (isEitherUnicodeCompilation()) {
                        if (areUnicodeCanonicallyEquivalent(oldCh, ch))
                            continue;
                    } else if (isASCII(oldCh) || isASCII(ch)) {
                        if (toASCIIUpper(oldCh) == toASCIIUpper(ch))
                            continue;
                    } else {
                        ASSERT(U_IS_BMP(oldCh) && U_IS_BMP(ch));
                        if (areUCS2CanonicallyEquivalent(static_cast<char16_t>(oldCh), static_cast<char16_t>(ch)))
                            continue;
                    }
                }
            }

            if (term.matchDirection() == Forward)
                input.uncheckInput(matchSize);
            else
                input.setPos(savedPos);

            return false;
        }

        if (term.matchDirection() == Backward)
            input.uncheckInput(matchSize);

        return true;
    }

    bool matchAssertionBOL(ByteTerm& term)
    {
        return (input.atStart(term.inputPosition)) || (term.multiline() && testCharacterClass(pattern->newlineCharacterClass, input.readCheckedDontAdvance(term.inputPosition + 1)));
    }

    bool matchAssertionEOL(ByteTerm& term)
    {
        if (term.inputPosition)
            return (input.atEnd(term.inputPosition)) || (term.multiline() && testCharacterClass(pattern->newlineCharacterClass, input.readCheckedDontAdvance(term.inputPosition)));

        return (input.atEnd()) || (term.multiline() && testCharacterClass(pattern->newlineCharacterClass, input.read()));
    }

    bool matchAssertionWordBoundary(ByteTerm& term)
    {
        unsigned inputOffset = term.inputPosition;

        auto boundaryCharacterClass = term.ignoreCase() ? pattern->ignoreCaseWordcharCharacterClass : pattern->wordcharCharacterClass;

        bool prevIsWordchar = !input.atStart(inputOffset) && testCharacterClass(boundaryCharacterClass, input.readCheckedDontAdvance(inputOffset + 1));
        bool readIsWordchar;
        if (inputOffset)
            readIsWordchar = !input.atEnd(inputOffset) && testCharacterClass(boundaryCharacterClass, input.readCheckedDontAdvance(inputOffset));
        else
            readIsWordchar = !input.atEnd() && testCharacterClass(boundaryCharacterClass, input.read());

        bool wordBoundary = prevIsWordchar != readIsWordchar;
        return term.invert() ? !wordBoundary : wordBoundary;
    }

    ALWAYS_INLINE bool LEGACY_NODELETE backtrackPatternCharacter(ByteTerm& term, DisjunctionContext* context)
    {
        BackTrackInfoPatternCharacter* backTrack = reinterpret_cast<BackTrackInfoPatternCharacter*>(context->frame + term.frameLocation);

        switch (term.atom.quantityType) {
        case QuantifierType::FixedCount:
            break;

        case QuantifierType::Greedy:
            if (backTrack->matchAmount) {
                --backTrack->matchAmount;
                if (term.matchDirection() == Forward)
                    input.uncheckInput(U16_LENGTH(term.atom.patternCharacter));
                else {
                    if (!input.checkInput(U16_LENGTH(term.atom.patternCharacter)))
                        break;
                }
                return true;
            }
            break;

        case QuantifierType::NonGreedy:
            if (term.matchDirection() == Forward) {
                if ((backTrack->matchAmount < term.atom.quantityMaxCount) && input.checkInput(1)) {
                    ++backTrack->matchAmount;
                    if (checkCharacter(term, term.inputPosition + 1))
                        return true;
                }
                input.setPos(backTrack->begin);
                break;
            }
            // matchDirection Backward
            unsigned position = input.getPos();

            if (position < term.inputPosition)
                break;

            if ((backTrack->matchAmount < term.atom.quantityMaxCount) && input.tryUncheckInput(1)) {
                ++backTrack->matchAmount;
                if (checkCharacter(term, term.inputPosition))
                    return true;
            }
            input.setPos(backTrack->begin);
            break;

        }

        return false;
    }

    ALWAYS_INLINE bool LEGACY_NODELETE backtrackPatternCasedCharacter(ByteTerm& term, DisjunctionContext* context)
    {
        BackTrackInfoPatternCharacter* backTrack = reinterpret_cast<BackTrackInfoPatternCharacter*>(context->frame + term.frameLocation);

        switch (term.atom.quantityType) {
        case QuantifierType::FixedCount:
            break;

        case QuantifierType::Greedy:
            if (backTrack->matchAmount) {
                --backTrack->matchAmount;
                if (term.matchDirection() == Forward)
                    input.uncheckInput(1);
                else {
                    if (!input.checkInput(1))
                        break;
                }
                return true;
            }
            break;

        case QuantifierType::NonGreedy:
            if (term.matchDirection() == Forward) {
                if ((backTrack->matchAmount < term.atom.quantityMaxCount) && input.checkInput(1)) {
                    ++backTrack->matchAmount;
                    if (checkCasedCharacter(term, term.inputPosition + 1))
                        return true;
                }
                input.uncheckInput(backTrack->matchAmount);
                break;
            }
            // matchDirection Backward
            unsigned position = input.getPos();

            if (position < term.inputPosition)
                break;

            if ((backTrack->matchAmount < term.atom.quantityMaxCount) && input.tryUncheckInput(1)) {
                ++backTrack->matchAmount;
                if (checkCasedCharacter(term, term.inputPosition))
                    return true;
            }
            input.setPos(backTrack->begin);
            break;
        }

        return false;
    }

    ALWAYS_INLINE bool matchCharacterClass(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::CharacterClass);
        BackTrackInfoCharacterClass* backTrack = reinterpret_cast<BackTrackInfoCharacterClass*>(context->frame + term.frameLocation);

        switch (term.atom.quantityType) {
        case QuantifierType::FixedCount: {
            if (term.matchDirection() == Forward) {
                if (isEitherUnicodeCompilation()) {
                    backTrack->begin = input.getPos();
                    unsigned matchAmount = 0;
                    for (matchAmount = 0; matchAmount < term.atom.quantityMaxCount; ++matchAmount) {
                        if (term.invert()) {
                            if (!checkCharacterClass(term, term.inputPosition - matchAmount)) {
                                input.setPos(backTrack->begin);
                                return false;
                            }
                        } else {
                            unsigned matchOffset = matchAmount * (term.atom.characterClass->hasOnlyNonBMPCharacters() ? 2 : 1);
                            if (!checkCharacterClassDontAdvanceInputForNonBMP(term, term.inputPosition - matchOffset)) {
                                input.setPos(backTrack->begin);
                                return false;
                            }
                        }
                    }

                    return true;
                }

                for (unsigned matchAmount = 0; matchAmount < term.atom.quantityMaxCount; ++matchAmount) {
                    if (!checkCharacterClass(term, term.inputPosition - matchAmount))
                        return false;
                }
                return true;
            }

            // matchDirection is Backward
            if (isEitherUnicodeCompilation()) {
                backTrack->begin = input.getPos();
                bool pairsOnly = !term.invert() && term.atom.characterClass->hasOnlyNonBMPCharacters();
                for (unsigned matchAmount = 0; matchAmount < term.atom.quantityMaxCount; ++matchAmount) {
                    unsigned matchOffset = term.atom.quantityMaxCount - 1 - matchAmount;
                    if (pairsOnly) {
                        if (!checkCharacterClassDontAdvanceInputForNonBMP(term, term.inputPosition - 2 * matchOffset)) {
                            input.setPos(backTrack->begin);
                            return false;
                        }
                    } else if (!checkCharacterClass(term, term.inputPosition - matchOffset)) {
                        input.setPos(backTrack->begin);
                        return false;
                    }
                }

                return true;
            }

            if (input.getPos() < term.inputPosition)
                return false;

            for (unsigned matchAmount = 0; matchAmount < term.atom.quantityMaxCount; ++matchAmount) {
                if (!checkCharacterClass(term, term.inputPosition - term.atom.quantityMaxCount + matchAmount + 1))
                    return false;
            }
            return true;
        }

        case QuantifierType::Greedy: {
            unsigned position = input.getPos();
            unsigned matchAmount = 0;
            if (term.matchDirection() == Forward) {
                while ((matchAmount < term.atom.quantityMaxCount) && input.checkInput(1)) {
                    if (!checkCharacterClass(term, term.inputPosition + 1)) {
                        input.setPos(position);
                        break;
                    }
                    ++matchAmount;
                    position = input.getPos();
                }
                backTrack->matchAmount = matchAmount;
                return true;
            }

            // matchDirection = Backward
            if (input.getPos() < term.inputPosition)
                return false;

            backTrack->begin = position;
            while ((matchAmount < term.atom.quantityMaxCount) && input.tryUncheckInput(1)) {
                if (!checkCharacterClass(term, term.inputPosition)) {
                    input.setPos(position);
                    break;
                }
                ++matchAmount;
                position = input.getPos();
            }
            backTrack->matchAmount = matchAmount;
            return true;
        }

        case QuantifierType::NonGreedy:
            backTrack->begin = input.getPos();
            backTrack->matchAmount = 0;
            return true;
        }

        RELEASE_ASSERT_NOT_REACHED();
        return false;
    }

    ALWAYS_INLINE bool backtrackCharacterClass(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::CharacterClass);
        BackTrackInfoCharacterClass* backTrack = reinterpret_cast<BackTrackInfoCharacterClass*>(context->frame + term.frameLocation);

        switch (term.atom.quantityType) {
        case QuantifierType::FixedCount:
            if (isEitherUnicodeCompilation())
                input.setPos(backTrack->begin);
            break;

        case QuantifierType::Greedy:
            if (backTrack->matchAmount) {
                if (isEitherUnicodeCompilation()) {
                    // Unmatch one codepoint
                    if (term.matchDirection() == Forward) {
                        --backTrack->matchAmount;
                        input.uncheckInput(1);
                        input.tryReadBackward(term.inputPosition);
                        return true;
                    }
                    // matchDirection Backwards
                    --backTrack->matchAmount;
                    if (!backTrack->matchAmount) {
                        input.setPos(backTrack->begin);
                        return true;
                    }
                    input.readChecked(term.inputPosition);
                    input.checkInput(1);
                    return true;
                }
                --backTrack->matchAmount;
                if (term.matchDirection() == Forward)
                    input.uncheckInput(1);
                else
                    input.checkInput(1);
                return true;
            }
            break;

        case QuantifierType::NonGreedy:
            if (term.matchDirection() == Forward) {
                if ((backTrack->matchAmount < term.atom.quantityMaxCount) && input.checkInput(1)) {
                    ++backTrack->matchAmount;
                    if (checkCharacterClass(term, term.inputPosition + 1))
                        return true;
                }
                input.setPos(backTrack->begin);
                break;
            }
            // matchDirection Backward
            if ((backTrack->matchAmount < term.atom.quantityMaxCount) && input.tryUncheckInput(1)) {
                ++backTrack->matchAmount;
                if (checkCharacterClass(term, term.inputPosition))
                    return true;
            }
            input.setPos(backTrack->begin);
            break;
        }

        return false;
    }

    bool matchBackReference(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::BackReference);
        BackTrackInfoBackReference* backTrack = reinterpret_cast<BackTrackInfoBackReference*>(context->frame + term.frameLocation);

        // Initialize backtracking info first before we check for possible null matches.
        switch (term.atom.quantityType) {
        case QuantifierType::NonGreedy:
            backTrack->matchAmount = 0;
            [[fallthrough]];

        case QuantifierType::FixedCount:
            backTrack->begin = input.getPos();
            break;

        case QuantifierType::Greedy:
            backTrack->matchAmount = 0;
            break;
        }

        unsigned subpatternId;

        if (auto duplicateNamedGroupId = term.duplicateNamedGroupId()) {
            subpatternId = output[pattern->offsetForDuplicateNamedGroupId(duplicateNamedGroupId)];
            if (subpatternId < 1) {
                // If we don't have a subpattern that matched, then the string to match is empty.
                return true;
            }
        } else
            subpatternId = term.subpatternId();

        unsigned matchBegin = output[(subpatternId << 1)];
        unsigned matchEnd = output[(subpatternId << 1) + 1];

        // If the end position of the referenced match hasn't set yet then the backreference in the same parentheses where it references to that.
        // In this case the result of match is empty string like when it references to a parentheses with zero-width match.
        // Eg.: /(a\1)/
        if (matchEnd == offsetNoMatch)
            return true;

        if (matchBegin == offsetNoMatch)
            return true;

        ASSERT(matchBegin <= matchEnd);

        if (matchBegin == matchEnd)
            return true;

        switch (term.atom.quantityType) {
        case QuantifierType::FixedCount: {
            for (unsigned matchAmount = 0; matchAmount < term.atom.quantityMaxCount; ++matchAmount) {
                if (!tryConsumeBackReference(matchBegin, matchEnd, term)) {
                    input.setPos(backTrack->begin);
                    return false;
                }
            }
            return true;
        }

        case QuantifierType::Greedy: {
            unsigned matchAmount = 0;
            while ((matchAmount < term.atom.quantityMaxCount) && tryConsumeBackReference(matchBegin, matchEnd, term))
                ++matchAmount;
            backTrack->matchAmount = matchAmount;
            // Every repetition took this many characters, and nothing else reaches the
            // capture while this loop runs. Record it: by the time this term backtracks
            // the capture can say something else, and the backtrack gives back what was
            // taken here. The JIT keeps the same value in the same slot.
            backTrack->backReferenceSize = matchEnd - matchBegin;
            return true;
        }

        case QuantifierType::NonGreedy:
            return true;
        }

        RELEASE_ASSERT_NOT_REACHED();
        return false;
    }

    NODELETE bool backtrackBackReference(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::BackReference);
        BackTrackInfoBackReference* backTrack = reinterpret_cast<BackTrackInfoBackReference*>(context->frame + term.frameLocation);

        // The capture this term read is not the capture it reads now. A backreference to
        // a duplicate named group reads whichever group of that name matched last, and a
        // group that holds this term writes its own when it completes, so what output[]
        // says here can differ in length from what this term took, or say nothing at all.
        // What this term took is in its frame, so undo the frame, not the capture.
        switch (term.atom.quantityType) {
        case QuantifierType::FixedCount:
            // for quantityMaxCount == 1, could rewind.
            input.setPos(backTrack->begin);
            return false;

        case QuantifierType::Greedy:
            if (backTrack->matchAmount) {
                // Give one repetition back. Each of them took backReferenceSize characters.
                --backTrack->matchAmount;
                if (term.matchDirection() == Backward)
                    return input.checkInput(backTrack->backReferenceSize);
                input.rewind(backTrack->backReferenceSize);
                return true;
            }
            return false;

        case QuantifierType::NonGreedy:
            break;
        }

        // A non-greedy backreference took nothing when it matched. Each backtrack asks it
        // for one more repetition, which it takes from the capture as it stands now.
        unsigned subpatternId;

        if (auto duplicateNamedGroupId = term.duplicateNamedGroupId()) {
            subpatternId = output[pattern->offsetForDuplicateNamedGroupId(duplicateNamedGroupId)];
            if (subpatternId < 1) {
                // If we don't have a subpattern that matched, then the string to match is empty.
                input.setPos(backTrack->begin);
                return false;
            }
        } else
            subpatternId = term.subpatternId();

        unsigned matchBegin = output[(subpatternId << 1)];
        unsigned matchEnd = output[(subpatternId << 1) + 1];

        // An empty repetition would end where it starts, so there is no further way to
        // match: give back the repetitions this term took and fail, as the JIT does.
        if (matchBegin == offsetNoMatch || matchEnd == offsetNoMatch || matchBegin == matchEnd) {
            input.setPos(backTrack->begin);
            return false;
        }

        ASSERT(matchBegin <= matchEnd);

        if ((backTrack->matchAmount < term.atom.quantityMaxCount) && tryConsumeBackReference(matchBegin, matchEnd, term)) {
            ++backTrack->matchAmount;
            return true;
        }

        input.setPos(backTrack->begin);
        return false;
    }

    ALWAYS_INLINE bool matchPatternCharacterFixed(ByteTerm& term)
    {
        if (term.matchDirection() == Forward) {
            if (isEitherUnicodeCompilation()) {
                if (!U_IS_BMP(term.atom.patternCharacter)) {
                    for (unsigned matchAmount = 0; matchAmount < term.atom.quantityMaxCount; ++matchAmount) {
                        if (!checkSurrogatePair(term, term.inputPosition - 2 * matchAmount))
                            return false;
                    }
                    return true;
                }
            }

            unsigned position = input.getPos(); // May need to back out reading a surrogate pair.

            for (unsigned matchAmount = 0; matchAmount < term.atom.quantityMaxCount; ++matchAmount) {
                if (!checkCharacter(term, term.inputPosition - matchAmount)) {
                    input.setPos(position);
                    return false;
                }
            }
        } else {
            if (isEitherUnicodeCompilation()) {
                if (!U_IS_BMP(term.atom.patternCharacter)) {
                    for (unsigned matchAmount = 0; matchAmount < term.atom.quantityMaxCount; ++matchAmount) {
                        auto inputPosition = term.inputPosition - 2 * matchAmount;
                        if (input.getPos() < inputPosition)
                            return false;
                        if (!checkSurrogatePair(term, inputPosition))
                            return false;
                    }
                    return true;
                }
            }

            if (input.getPos() < term.inputPosition)
                return false;

            unsigned position = input.getPos(); // May need to back out reading a surrogate pair.

            for (unsigned matchAmount = 0; matchAmount < term.atom.quantityMaxCount; ++matchAmount) {
                if (!checkCharacter(term, term.inputPosition + matchAmount + 1 - term.atom.quantityMaxCount)) {
                    input.setPos(position);
                    return false;
                }
            }
        }
        return true;
    }

    ALWAYS_INLINE bool matchPatternCharacterGreedy(ByteTerm& term, DisjunctionContext* context)
    {
        BackTrackInfoPatternCharacter* backTrack = reinterpret_cast<BackTrackInfoPatternCharacter*>(context->frame + term.frameLocation);
        unsigned matchAmount = 0;
        unsigned position = input.getPos(); // May need to back out reading a surrogate pair.
        if (term.matchDirection() == Forward) {
            while ((matchAmount < term.atom.quantityMaxCount) && input.checkInput(1)) {
                if (!checkCharacter(term, term.inputPosition + 1)) {
                    input.setPos(position);
                    break;
                }
                ++matchAmount;
                position = input.getPos();
            }
        } else {
            if (input.getPos() < term.inputPosition)
                return false;

            while ((matchAmount < term.atom.quantityMaxCount) && input.tryUncheckInput(1)) {
                if (!checkCharacter(term, term.inputPosition)) {
                    input.setPos(position);
                    break;
                }
                ++matchAmount;
                position = input.getPos();
            }
        }
        backTrack->matchAmount = matchAmount;

        return true;
    }

    ALWAYS_INLINE bool matchPatternCasedCharacterFixed(ByteTerm& term)
    {
        if (isEitherUnicodeCompilation()) {
            // Case insensitive matching of unicode characters is handled as Type::CharacterClass.
            ASSERT(U_IS_BMP(term.atom.patternCharacter));

            unsigned position = input.getPos(); // May need to back out reading a surrogate pair.

            if (term.matchDirection() == Forward) {
                for (unsigned matchAmount = 0; matchAmount < term.atom.quantityMaxCount; ++matchAmount) {
                    if (!checkCasedCharacter(term, term.inputPosition - matchAmount)) {
                        input.setPos(position);
                        return false;
                    }
                }
            } else {
                if (input.getPos() < term.inputPosition)
                    return false;

                for (unsigned matchAmount = 0; matchAmount < term.atom.quantityMaxCount; ++matchAmount) {
                    if (!checkCasedCharacter(term, term.inputPosition - term.atom.quantityMaxCount + matchAmount + 1)) {
                        input.setPos(position);
                        return false;
                    }
                }
            }
            return true;
        }

        for (unsigned matchAmount = 0; matchAmount < term.atom.quantityMaxCount; ++matchAmount) {
            if (!checkCasedCharacter(term, term.inputPosition - matchAmount))
                return false;
        }
        return true;
    }

    ALWAYS_INLINE bool matchPatternCasedCharacterGreedy(ByteTerm& term, DisjunctionContext* context)
    {
        BackTrackInfoPatternCharacter* backTrack = reinterpret_cast<BackTrackInfoPatternCharacter*>(context->frame + term.frameLocation);

        // Case insensitive matching of unicode characters is handled as Type::CharacterClass.
        ASSERT(!isEitherUnicodeCompilation() || U_IS_BMP(term.atom.patternCharacter));

        if (term.matchDirection() == Forward) {
            unsigned matchAmount = 0;
            while ((matchAmount < term.atom.quantityMaxCount) && input.checkInput(1)) {
                if (!checkCasedCharacter(term, term.inputPosition + 1)) {
                    input.uncheckInput(1);
                    break;
                }
                ++matchAmount;
            }
            backTrack->matchAmount = matchAmount;

            return true;
        } else {
            if (input.getPos() < term.inputPosition)
                return false;

            unsigned position = input.getPos();
            unsigned matchAmount = 0;
            while ((matchAmount < term.atom.quantityMaxCount) && input.tryUncheckInput(1)) {
                if (!checkCasedCharacter(term, term.inputPosition)) {
                    input.setPos(position);
                    break;
                }

                ++matchAmount;
                position = input.getPos();
            }
            backTrack->matchAmount = matchAmount;

            return true;
        }
    }

    void recordParenthesesMatch(ByteTerm& term, ParenthesesDisjunctionContext* context)
    {
        if (term.capture()) {
            unsigned subpatternId = term.subpatternId();
            // For Backward matches, the captured indexes are recorded end then start.
            output[(subpatternId << 1) + term.matchDirection()] = context->getDisjunctionContext()->matchBegin - term.inputPosition;
            output[(subpatternId << 1) + 1 - term.matchDirection()] = context->getDisjunctionContext()->matchEnd - term.inputPosition;

            if (term.duplicateNamedGroupId()) {
                // Record which of the duplicate named subpatterns matched.
                output[pattern->offsetForDuplicateNamedGroupId(term.duplicateNamedGroupId())] = subpatternId;
            }
        }
    }
    void resetMatches(ByteTerm& term, ParenthesesDisjunctionContext* context)
    {
        unsigned firstSubpatternId = term.subpatternId();
        context->restoreOutput(output, firstSubpatternId);
    }

    JSRegExpResult parenthesesDoBacktrack(ByteTerm& term, BackTrackInfoParentheses* backTrack)
    {
        while (backTrack->matchAmount) {
            ParenthesesDisjunctionContext* context = backTrack->lastContext;

            JSRegExpResult result = matchDisjunction(term.atom.parenthesesDisjunction, context->getDisjunctionContext(), /* btrack= */ true);
            if (result == JSRegExpResult::Match)
                return JSRegExpResult::Match;

            resetMatches(term, context);
            popParenthesesDisjunctionContext(backTrack);
            freeParenthesesDisjunctionContext(context);

            if (result != JSRegExpResult::NoMatch)
                return result;
        }

        return JSRegExpResult::NoMatch;
    }

    NODELETE bool matchParenthesesOnceBegin(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::ParenthesesSubpatternOnceBegin);
        ASSERT(term.atom.quantityMaxCount == 1);

        BackTrackInfoParenthesesOnce* backTrack = reinterpret_cast<BackTrackInfoParenthesesOnce*>(context->frame + term.frameLocation);

        switch (term.atom.quantityType) {
        case QuantifierType::Greedy: {
            // set this speculatively; if we get to the parens end this will be true.
            backTrack->begin = input.getPos();
            break;
        }
        case QuantifierType::NonGreedy: {
            backTrack->begin = notFound;
            context->term += term.atom.parenthesesWidth;
            return true;
        }
        case QuantifierType::FixedCount:
            break;
        }

        if (term.capture()) {
            unsigned subpatternId = term.subpatternId();
            // For Backward matches, the captured indexes are recorded end then start.
            output[(subpatternId << 1) + term.matchDirection()] = input.getPos() - term.inputPosition;
        }

        return true;
    }

    NODELETE bool matchParenthesesOnceEnd(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::ParenthesesSubpatternOnceEnd);
        ASSERT(term.atom.quantityMaxCount == 1);

        if (term.capture()) {
            unsigned subpatternId = term.subpatternId();
            // For Backward matches, the captured indexes are recorded end then start.
            output[(subpatternId << 1) + 1 - term.matchDirection()] = input.getPos() - term.inputPosition;

            if (term.duplicateNamedGroupId()) {
                // Record which of the duplicate named subpatterns matched.
                output[pattern->offsetForDuplicateNamedGroupId(term.duplicateNamedGroupId())] = subpatternId;
            }
        }

        if (term.atom.quantityType == QuantifierType::FixedCount)
            return true;

        BackTrackInfoParenthesesOnce* backTrack = reinterpret_cast<BackTrackInfoParenthesesOnce*>(context->frame + term.frameLocation);
        return backTrack->begin != input.getPos();
    }

    bool backtrackParenthesesOnceBegin(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::ParenthesesSubpatternOnceBegin);
        ASSERT(term.atom.quantityMaxCount == 1);

        BackTrackInfoParenthesesOnce* backTrack = reinterpret_cast<BackTrackInfoParenthesesOnce*>(context->frame + term.frameLocation);

        if (term.capture()) {
            unsigned subpatternId = term.subpatternId();
            output[(subpatternId << 1)] = offsetNoMatch;
            output[(subpatternId << 1) + 1] = offsetNoMatch;

            if (term.duplicateNamedGroupId()) {
                // Clear matching subpatternId.
                output[pattern->offsetForDuplicateNamedGroupId(term.duplicateNamedGroupId())] = 0;
            }
        }

        switch (term.atom.quantityType) {
        case QuantifierType::Greedy:
            // if we backtrack to this point, there is another chance - try matching nothing.
            ASSERT(backTrack->begin != notFound);
            backTrack->begin = notFound;
            context->term += term.atom.parenthesesWidth;
            return true;
        case QuantifierType::NonGreedy:
            ASSERT(backTrack->begin != notFound);
            [[fallthrough]];
        case QuantifierType::FixedCount:
            break;
        }

        return false;
    }

    bool backtrackParenthesesOnceEnd(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::ParenthesesSubpatternOnceEnd);
        ASSERT(term.atom.quantityMaxCount == 1);

        BackTrackInfoParenthesesOnce* backTrack = reinterpret_cast<BackTrackInfoParenthesesOnce*>(context->frame + term.frameLocation);

        switch (term.atom.quantityType) {
        case QuantifierType::Greedy:
            if (backTrack->begin == notFound) {
                context->term -= term.atom.parenthesesWidth;
                return false;
            }
            [[fallthrough]];
        case QuantifierType::NonGreedy:
            if (backTrack->begin == notFound) {
                backTrack->begin = input.getPos();
                if (term.capture()) {
                    // Technically this access to inputPosition should be accessing the begin term's
                    // inputPosition, but for repeats other than fixed these values should be
                    // the same anyway! (We don't pre-check for greedy or non-greedy matches.)
                    ASSERT((&term - term.atom.parenthesesWidth)->type == ByteTerm::Type::ParenthesesSubpatternOnceBegin);
                    ASSERT((&term - term.atom.parenthesesWidth)->inputPosition == term.inputPosition);
                    unsigned subpatternId = term.subpatternId();
                    // For Backward matches, the captured indexes are recorded end then start.
                    output[(subpatternId << 1) + term.matchDirection()] = input.getPos() - term.inputPosition;
                }
                context->term -= term.atom.parenthesesWidth;
                return true;
            }
            [[fallthrough]];
        case QuantifierType::FixedCount:
            break;
        }

        return false;
    }

    NODELETE bool matchParenthesesTerminalBegin(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::ParenthesesSubpatternTerminalBegin);
        ASSERT(term.atom.quantityType == QuantifierType::Greedy);
        ASSERT(!term.atom.quantityMinCount || term.atom.quantityMinCount == 1);
        ASSERT(term.atom.quantityMaxCount == quantifyInfinite);
        ASSERT(!term.capture());

        BackTrackInfoParenthesesTerminal* backTrack = reinterpret_cast<BackTrackInfoParenthesesTerminal*>(context->frame + term.frameLocation);
        backTrack->begin = input.getPos();
        backTrack->entryPosition = input.getPos();
        return true;
    }

    NODELETE bool matchParenthesesTerminalEnd(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::ParenthesesSubpatternTerminalEnd);
        ASSERT(!term.atom.quantityMinCount || term.atom.quantityMinCount == 1);

        BackTrackInfoParenthesesTerminal* backTrack = reinterpret_cast<BackTrackInfoParenthesesTerminal*>(context->frame + term.frameLocation);
        if (backTrack->begin == input.getPos()) {
            // An empty iteration cannot be repeated, so it is only ever acceptable as the single
            // iteration a minimum of one demands, and only before anything has been consumed.
            // Clearing entryPosition both records that the minimum is now met and rejects any
            // further empty iteration.
            if (!term.atom.quantityMinCount || backTrack->entryPosition != input.getPos())
                return false;
            backTrack->entryPosition = notFound;
        }

        backTrack->begin = input.getPos();

        // Successful match! Okay, what's next? - loop around and try to match more!
        // Loop back to the body's first term rather than to ParenthesesSubpatternTerminalBegin,
        // whose stores initialize the whole group and must not run again per iteration.
        context->term -= term.atom.parenthesesWidth;
        return true;
    }

    NODELETE bool backtrackParenthesesTerminalBegin(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::ParenthesesSubpatternTerminalBegin);
        ASSERT(term.atom.quantityType == QuantifierType::Greedy);
        ASSERT(!term.atom.quantityMinCount || term.atom.quantityMinCount == 1);
        ASSERT(term.atom.quantityMaxCount == quantifyInfinite);
        ASSERT(!term.capture());

        // If we backtrack to this point, we have failed to match this iteration of the parens.
        // Nothing follows a terminal group, so an already satisfied minimum makes that failure an
        // acceptable end of the match; an unsatisfied one fails the match.
        if (term.atom.quantityMinCount) {
            BackTrackInfoParenthesesTerminal* backTrack = reinterpret_cast<BackTrackInfoParenthesesTerminal*>(context->frame + term.frameLocation);
            if (backTrack->entryPosition == input.getPos())
                return false;
        }

        context->term += term.atom.parenthesesWidth;
        return true;
    }

    NODELETE bool backtrackParenthesesTerminalEnd(ByteTerm&, DisjunctionContext*)
    {
        // 'Terminal' parentheses are at the end of the regex, and as such a match past end
        // should always be returned as a successful match - we should never backtrack to here.
        RELEASE_ASSERT_NOT_REACHED();
        return false;
    }

    NODELETE bool matchParentheticalAssertionBegin(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::ParentheticalAssertionBegin);
        ASSERT(term.atom.quantityMaxCount == 1);

        BackTrackInfoParentheticalAssertion* backTrack = reinterpret_cast<BackTrackInfoParentheticalAssertion*>(context->frame + term.frameLocation);

        backTrack->begin = input.getPos();

        return true;
    }

    NODELETE bool matchParentheticalAssertionEnd(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::ParentheticalAssertionEnd);
        ASSERT(term.atom.quantityMaxCount == 1);

        BackTrackInfoParentheticalAssertion* backTrack = reinterpret_cast<BackTrackInfoParentheticalAssertion*>(context->frame + term.frameLocation);

        input.setPos(backTrack->begin);

        // We've reached the end of the parens; if they are inverted, this is failure.
        if (term.invert()) {
            if (term.containsAnyCaptures()) {
                for (unsigned subpattern = term.subpatternId(); subpattern <= term.lastSubpatternId(); subpattern++) {
                    output[subpattern << 1] = offsetNoMatch;
                    output[(subpattern << 1) + 1] = offsetNoMatch;
                }
            }
            context->term -= term.atom.parenthesesWidth;
            return false;
        }

        return true;
    }

    NODELETE bool backtrackParentheticalAssertionBegin(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::ParentheticalAssertionBegin);
        ASSERT(term.atom.quantityMaxCount == 1);

        if (term.matchDirection() == Backward) {
            BackTrackInfoParentheticalAssertion* backTrack = reinterpret_cast<BackTrackInfoParentheticalAssertion*>(context->frame + term.frameLocation);
            input.setPos(backTrack->begin);
        }

        // We've failed to match parens; if they are inverted, this is win!
        if (term.invert()) {
            context->term += term.atom.parenthesesWidth;
            return true;
        }

        return false;
    }

    NODELETE bool backtrackParentheticalAssertionEnd(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::ParentheticalAssertionEnd);
        ASSERT(term.atom.quantityMaxCount == 1);

        BackTrackInfoParentheticalAssertion* backTrack = reinterpret_cast<BackTrackInfoParentheticalAssertion*>(context->frame + term.frameLocation);

        input.setPos(backTrack->begin);

        if (term.containsAnyCaptures()) {
            for (unsigned subpattern = term.subpatternId(); subpattern <= term.lastSubpatternId(); subpattern++) {
                output[subpattern << 1] = offsetNoMatch;
                output[(subpattern << 1) + 1] = offsetNoMatch;
            }
        }

        context->term -= term.atom.parenthesesWidth;
        return false;
    }

    JSRegExpResult matchParentheses(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::ParenthesesSubpattern);

        BackTrackInfoParentheses* backTrack = reinterpret_cast<BackTrackInfoParentheses*>(context->frame + term.frameLocation);
        ByteDisjunction* disjunctionBody = term.atom.parenthesesDisjunction;

        backTrack->begin = input.getPos();
        backTrack->matchAmount = 0;
        backTrack->lastContext = nullptr;

        ASSERT(term.atom.quantityType != QuantifierType::FixedCount || term.atom.quantityMinCount == term.atom.quantityMaxCount);

        unsigned minimumMatchCount = term.atom.quantityMinCount;

        // Handle fixed matches and the minimum part of a variable length match.
        if (minimumMatchCount) {
            // Match the mandatory iterations, backtracking earlier ones as needed.
            JSRegExpResult result = keepsContextsOfFirstAndLastTurn(term) ? matchTurnsWithoutChoices(term, backTrack, disjunctionBody) : refillParenthesesContextsToMinCount(term, backTrack, disjunctionBody);
            if (result != JSRegExpResult::Match)
                return result;

            ParenthesesDisjunctionContext* context = backTrack->lastContext;
            recordParenthesesMatch(term, context);
        }

        switch (term.atom.quantityType) {
        case QuantifierType::FixedCount: {
            ASSERT(backTrack->matchAmount == term.atom.quantityMaxCount);
            return JSRegExpResult::Match;
        }

        case QuantifierType::Greedy: {
            JSRegExpResult result = extendParenthesesContextsToMaxCount(term, backTrack, disjunctionBody);
            if (result != JSRegExpResult::Match)
                return result;

            if (backTrack->matchAmount) {
                ParenthesesDisjunctionContext* context = backTrack->lastContext;
                recordParenthesesMatch(term, context);
            }
            return JSRegExpResult::Match;
        }

        case QuantifierType::NonGreedy:
            return JSRegExpResult::Match;
        }

        RELEASE_ASSERT_NOT_REACHED();
        return JSRegExpResult::ErrorNoMatch;
    }

    // Rules for backtracking differ depending on whether this is greedy or non-greedy.
    //
    // Greedy matches never should try just adding more - you should already have done
    // the 'more' cases.  Always backtrack, at least a leetle bit.  However cases where
    // you backtrack an item off the list needs checking, since we'll never have matched
    // the one less case.  Tracking forwards, still add as much as possible.
    //
    // Non-greedy, we've already done the one less case, so don't match on popping.
    // We haven't done the one more case, so always try to add that.
    //
    JSRegExpResult backtrackParentheses(ByteTerm& term, DisjunctionContext* context)
    {
        ASSERT(term.type == ByteTerm::Type::ParenthesesSubpattern);

        BackTrackInfoParentheses* backTrack = reinterpret_cast<BackTrackInfoParentheses*>(context->frame + term.frameLocation);
        ByteDisjunction* disjunctionBody = term.atom.parenthesesDisjunction;

        switch (term.atom.quantityType) {
        case QuantifierType::FixedCount: {
            ASSERT(backTrack->matchAmount == term.atom.quantityMaxCount);
            ASSERT(term.atom.quantityMinCount == term.atom.quantityMaxCount);

            if (keepsContextsOfFirstAndLastTurn(term)) {
                undoTurnsWithoutChoices(term, backTrack);
                return JSRegExpResult::NoMatch;
            }

            JSRegExpResult result = parenthesesDoBacktrack(term, backTrack);
            if (result != JSRegExpResult::Match)
                return result;

            // For FixedCount min == max, so refilling to min refills to max; the
            // helper handles the inner content-backtrack-on-failure loop too.
            result = refillParenthesesContextsToMinCount(term, backTrack, disjunctionBody);
            if (result != JSRegExpResult::Match)
                return result;

            ASSERT(backTrack->matchAmount == term.atom.quantityMaxCount);
            ParenthesesDisjunctionContext* context = backTrack->lastContext;
            recordParenthesesMatch(term, context);
            return JSRegExpResult::Match;
        }

        case QuantifierType::Greedy: {
            if (!backTrack->matchAmount)
                return JSRegExpResult::NoMatch;

            ParenthesesDisjunctionContext* context = backTrack->lastContext;
            // Per RepeatMatcher, only iterations beyond the mandatory minimum must be
            // non-empty; a mandatory iteration (count <= min) may match zero-length, so
            // retry its content allowing an empty match in that case.
            JSRegExpResult result = (backTrack->matchAmount <= term.atom.quantityMinCount)
                ? matchDisjunction(disjunctionBody, context->getDisjunctionContext(), /* btrack= */ true)
                : matchNonZeroDisjunction(disjunctionBody, context->getDisjunctionContext(), /* btrack= */ true);
            if (result == JSRegExpResult::Match) {
                result = extendParenthesesContextsToMaxCount(term, backTrack, disjunctionBody);
                if (result != JSRegExpResult::Match)
                    return result;
            } else {
                resetMatches(term, context);
                popParenthesesDisjunctionContext(backTrack);
                freeParenthesesDisjunctionContext(context);

                if (result != JSRegExpResult::NoMatch)
                    return result;

                // When matchAmount falls below the minimum, do not give up immediately:
                // try parenthesesDoBacktrack on the remaining contexts to find an
                // alternative match distribution that allows us to reach min, then
                // refill back up to min.
                //
                // For example, /((a+){2,3}){2,3}$/  matched against  "aaaaaa",
                // `a+` will drain all input and this makes {2,3}'s `2` count failed.
                // But instead of immediately saying "this is failed", we should backtrack `a+`,
                // reducing drained count of `a`, and then the parentheses succeeds.
                if (backTrack->matchAmount < term.atom.quantityMinCount) {
                    result = parenthesesDoBacktrack(term, backTrack);
                    if (result != JSRegExpResult::Match)
                        return result;

                    // Now content-backtracking succeeded. Refill back up to min-count.
                    result = refillParenthesesContextsToMinCount(term, backTrack, disjunctionBody);
                    if (result != JSRegExpResult::Match)
                        return result;

                    // And now we should expand the matching up to max count, then we can say Greedy is fully backtracked.
                    result = extendParenthesesContextsToMaxCount(term, backTrack, disjunctionBody);
                    if (result != JSRegExpResult::Match)
                        return result;
                }
            }

            if (backTrack->matchAmount) {
                ParenthesesDisjunctionContext* context = backTrack->lastContext;
                recordParenthesesMatch(term, context);
            }
            return JSRegExpResult::Match;
        }

        case QuantifierType::NonGreedy: {
            // If we've not reached the limit, try to add one more match.
            if (backTrack->matchAmount < term.atom.quantityMaxCount) {
                ParenthesesDisjunctionContext* context = allocParenthesesDisjunctionContext(disjunctionBody, output, term);
                if (!context) [[unlikely]]
                    return JSRegExpResult::ErrorNoMemory;
                JSRegExpResult result = matchNonZeroDisjunction(disjunctionBody, context->getDisjunctionContext(), /* btrack= */ false);
                if (result == JSRegExpResult::Match) {
                    appendParenthesesDisjunctionContext(backTrack, context);
                    recordParenthesesMatch(term, context);
                    return JSRegExpResult::Match;
                }

                resetMatches(term, context);
                freeParenthesesDisjunctionContext(context);

                if (result != JSRegExpResult::NoMatch)
                    return result;
            }

            // Nope - okay backtrack looking for an alternative.
            while (backTrack->matchAmount) {
                ParenthesesDisjunctionContext* context = backTrack->lastContext;
                // Mandatory iterations (count <= min) may match zero-length; only extra
                // iterations must be non-empty (RepeatMatcher).
                JSRegExpResult result = (backTrack->matchAmount <= term.atom.quantityMinCount)
                    ? matchDisjunction(disjunctionBody, context->getDisjunctionContext(), /* btrack= */ true)
                    : matchNonZeroDisjunction(disjunctionBody, context->getDisjunctionContext(), /* btrack= */ true);
                if (result == JSRegExpResult::Match) {
                    // A successful content backtrack may have left us below the mandatory
                    // minimum (we popped iterations above while searching for an alternative).
                    // NonGreedy still requires at least min iterations, so refill back up to
                    // min before accepting — mirroring the Greedy case. Without this the
                    // interpreter would return a match with fewer than quantityMinCount
                    // iterations (e.g. /(?:xy|x){2,3}?yxw/ wrongly matching "xyxw").
                    result = refillParenthesesContextsToMinCount(term, backTrack, disjunctionBody);
                    if (result != JSRegExpResult::Match)
                        return result;

                    // successful backtrack! we're back in the game!
                    if (backTrack->matchAmount) {
                        context = backTrack->lastContext;
                        recordParenthesesMatch(term, context);
                    }
                    return JSRegExpResult::Match;
                }

                // pop a match off the stack
                resetMatches(term, context);
                popParenthesesDisjunctionContext(backTrack);
                freeParenthesesDisjunctionContext(context);

                if (result != JSRegExpResult::NoMatch)
                    return result;
            }

            return JSRegExpResult::NoMatch;
        }
        }

        RELEASE_ASSERT_NOT_REACHED();
        return JSRegExpResult::ErrorNoMatch;
    }

    JSRegExpResult refillParenthesesContextsToMinCount(ByteTerm& term, BackTrackInfoParentheses* backTrack, ByteDisjunction* disjunctionBody)
    {
        while (backTrack->matchAmount < term.atom.quantityMinCount) {
            ParenthesesDisjunctionContext* context = allocParenthesesDisjunctionContext(disjunctionBody, output, term);
            if (!context) [[unlikely]]
                return JSRegExpResult::ErrorNoMemory;
            JSRegExpResult result = matchDisjunction(disjunctionBody, context->getDisjunctionContext(), /* btrack= */ false);
            if (result == JSRegExpResult::Match) {
                appendParenthesesDisjunctionContext(backTrack, context);
                continue;
            }
            resetMatches(term, context);
            freeParenthesesDisjunctionContext(context);
            if (result != JSRegExpResult::NoMatch)
                return result;
            result = parenthesesDoBacktrack(term, backTrack);
            if (result != JSRegExpResult::Match)
                return result;
        }
        return JSRegExpResult::Match;
    }

    // The JIT keeps no context for a group that is repeated a fixed number of times and has nothing to go back into: see jitCountsTurnsOf().
    bool keepsContextsOfFirstAndLastTurn(const ByteTerm& term) const
    {
        return pattern->m_countsWhatJITCounts && term.atom.quantityType == QuantifierType::FixedCount && term.atom.quantityMaxCount > 1 && !term.atom.parenthesesDisjunction->m_jitCountsTurns;
    }

    // The context of the first turn holds what the captures were in front of the group, that of the last turn where it matched. A group without captures keeps neither.
    JSRegExpResult matchTurnsWithoutChoices(ByteTerm& term, BackTrackInfoParentheses* backTrack, ByteDisjunction* disjunctionBody)
    {
        bool hasCaptures = term.capture() || disjunctionBody->m_numSubpatterns;
        while (backTrack->matchAmount < term.atom.quantityMaxCount) {
            if (hasCaptures && backTrack->matchAmount > 1) {
                ParenthesesDisjunctionContext* previous = backTrack->lastContext;
                backTrack->lastContext = previous->next;
                freeParenthesesDisjunctionContext(previous);
            }
            ParenthesesDisjunctionContext* context = allocParenthesesDisjunctionContext(disjunctionBody, output, term);
            if (!context) [[unlikely]]
                return JSRegExpResult::ErrorNoMemory;
            unsigned turnBegin = input.getPos();
            JSRegExpResult result = matchDisjunction(disjunctionBody, context->getDisjunctionContext(), /* btrack= */ false);
            // The turn behind one that takes no input begins where that began, without captures as that did, and so ends as that ended: so does every turn that is left.
            unsigned turnsMade = result == JSRegExpResult::Match && input.getPos() == turnBegin ? term.atom.quantityMaxCount - backTrack->matchAmount : 1;
            if (result == JSRegExpResult::Match && hasCaptures) {
                appendParenthesesDisjunctionContext(backTrack, context);
                backTrack->matchAmount += turnsMade - 1;
                continue;
            }
            resetMatches(term, context);
            freeParenthesesDisjunctionContext(context);
            if (result == JSRegExpResult::Match) {
                backTrack->matchAmount += turnsMade;
                continue;
            }
            undoTurnsWithoutChoices(term, backTrack);
            return result;
        }
        return JSRegExpResult::Match;
    }

    void undoTurnsWithoutChoices(ByteTerm& term, BackTrackInfoParentheses* backTrack)
    {
        while (ParenthesesDisjunctionContext* context = backTrack->lastContext) {
            resetMatches(term, context);
            backTrack->lastContext = context->next;
            freeParenthesesDisjunctionContext(context);
        }
        backTrack->matchAmount = 0;
        input.setPos(backTrack->begin);
    }

    // Greedy extension appends as many additional iterations as possible up
    // to quantityMaxCount, each required to match at least one character.
    JSRegExpResult extendParenthesesContextsToMaxCount(ByteTerm& term, BackTrackInfoParentheses* backTrack, ByteDisjunction* disjunctionBody)
    {
        while (backTrack->matchAmount < term.atom.quantityMaxCount) {
            ParenthesesDisjunctionContext* context = allocParenthesesDisjunctionContext(disjunctionBody, output, term);
            if (!context) [[unlikely]]
                return JSRegExpResult::ErrorNoMemory;
            JSRegExpResult result = matchNonZeroDisjunction(disjunctionBody, context->getDisjunctionContext(), /* btrack= */ false);
            if (result == JSRegExpResult::Match) {
                appendParenthesesDisjunctionContext(backTrack, context);
                continue;
            }
            resetMatches(term, context);
            freeParenthesesDisjunctionContext(context);
            if (result != JSRegExpResult::NoMatch)
                return result;
            break;
        }
        return JSRegExpResult::Match;
    }

    bool matchDotStarEnclosure(ByteTerm& term, DisjunctionContext* context)
    {
        auto isNewline = [&](unsigned position) {
            return testCharacterClass(pattern->newlineCharacterClass, input.reread(position));
        };
        // A leading ^ holds at position 0, or under /m just past a line terminator.
        auto isLineStart = [&](unsigned position) {
            return !position || (term.multiline() && isNewline(position - 1));
        };
        // [startOffset, noNewlineBefore) is known to hold no line terminator. It only grows during
        // a match, so an enclosure rejected for want of a line start (a /g RegExp resumed mid-line)
        // does not rescan that span for every later occurrence of the wrapped expression. Without
        // /m a ^ rejected once stays rejected (later occurrences begin no earlier), recorded as
        // bolUnsatisfiable so those fail at once instead of re-walking their line.
        ASSERT(noNewlineBefore >= startOffset || noNewlineBefore == bolUnsatisfiable);
        if (noNewlineBefore == bolUnsatisfiable)
            return false;
        auto rejectForBOL = [&]() {
            if (!term.multiline())
                noNewlineBefore = bolUnsatisfiable;
            return false;
        };
        unsigned expressionBegin = context->matchBegin;

        if (term.dotAll()) {
            // Under /s the leading .* reaches back to where matching began and the trailing
            // .* runs to the end. A leading ^ must still hold at the match start: the start
            // offset itself, or under /m the first line start after it that does not pass
            // the wrapped expression.
            unsigned matchBegin = startOffset;
            if (term.anchors.m_bol && !isLineStart(matchBegin)) {
                if (!term.multiline())
                    return rejectForBOL();
                matchBegin = std::max(matchBegin, noNewlineBefore);
                while (matchBegin < expressionBegin && !isNewline(matchBegin))
                    ++matchBegin;
                if (matchBegin >= expressionBegin) {
                    noNewlineBefore = std::max(noNewlineBefore, expressionBegin);
                    return false; // no line start in [startOffset, expression]; a later occurrence may have one
                }
                ++matchBegin; // just past the newline
            }
            context->matchBegin = matchBegin;
            context->matchEnd = input.end();
            return true;
        }

        // Walk back from the expression to the start of its line, but not into the span already
        // known to be newline-free.
        unsigned matchBegin = expressionBegin;
        unsigned bound = std::max(startOffset, noNewlineBefore);
        if (matchBegin > bound) {
            for (matchBegin--; true; matchBegin--) {
                if (isNewline(matchBegin)) {
                    ++matchBegin;
                    break;
                }

                if (matchBegin == bound) {
                    noNewlineBefore = expressionBegin;
                    matchBegin = startOffset;
                    break;
                }
            }
        } else
            matchBegin = startOffset;

        // The walk back stopped just past a newline or at the start offset; the latter is a
        // line start only at 0 or (under /m) when the character before it is a newline, so a
        // /g RegExp resumed mid-line ("bxxaxx" from lastIndex 3) does not satisfy ^ there.
        if (term.anchors.m_bol && !isLineStart(matchBegin))
            return rejectForBOL();

        unsigned matchEnd = input.getPos();

        for (; (matchEnd != input.end()) && !isNewline(matchEnd); matchEnd++) { }

        if (term.anchors.m_eol && matchEnd != input.end() && !term.multiline())
            return false;

        context->matchBegin = matchBegin;
        context->matchEnd = matchEnd;
        return true;
    }

#define DUMP_EXTRA(...) \
{ \
    dataLogIf(verbose, " ", __VA_ARGS__); \
}

#define DUMP_EXTRA_IF(predicate, ...) \
{ \
    dataLogIf(verbose && predicate, " ", __VA_ARGS__); \
}

    // Every term type has one handler for matching and one for backtracking. A handler moves the
    // term cursor and then tail-calls the handler of the next term, so there is no single large
    // dispatch function whose frame and register pressure every term has to pay for. The cursor is
    // passed in a register; context->term is only written where a helper or a caller reads it.
    // Without guaranteed tail calls, the handlers are instead inlined into one dispatch loop.
#if HAVE(MUST_TAIL_CALL)
    using HandlerResult = JSRegExpResult;
#else
    enum class Continuation : uint8_t {
        Match,
        Backtrack,
        Return,
    };
    struct HandlerResult {
        ByteTerm* term;
        Continuation continuation;
        JSRegExpResult result;
    };
#endif
    using TermHandler = HandlerResult (YARR_INTERPRETER_PRESERVE_NONE *)(Interpreter*, ByteDisjunction*, DisjunctionContext*, ByteTerm*);
    static constexpr size_t numberOfTermTypes = static_cast<size_t>(ByteTerm::Type::DotStarEnclosure) + 1;

#if HAVE(MUST_TAIL_CALL)
    // A power of two so that dispatch masks the type instead of bounds-checking it. The bounds check
    // would add a call to a trap, which forces every small handler to build a frame.
    static constexpr size_t termDispatchTableSize = roundUpToPowerOfTwo(numberOfTermTypes);
    using TermDispatchTable = std::array<TermHandler, termDispatchTableSize>;

#define YARR_CONTINUE_MATCHING() MUST_TAIL_CALL return nextHandler(s_matchHandlers, self, disjunction, term)(self, disjunction, context, term)
#define YARR_CONTINUE_BACKTRACKING() MUST_TAIL_CALL return nextHandler(s_backtrackHandlers, self, disjunction, term)(self, disjunction, context, term)
#define YARR_RETURN(result) do { \
        context->term = termIndex(disjunction, term); \
        return (result); \
    } while (false)
#define YARR_TERM_HANDLER(name) static YARR_INTERPRETER_PRESERVE_NONE HandlerResult name(Interpreter* self, ByteDisjunction* disjunction, DisjunctionContext* context, ByteTerm* term)
#else
#define YARR_CONTINUE_MATCHING() do { \
        UNUSED_PARAM(self); \
        UNUSED_PARAM(disjunction); \
        UNUSED_PARAM(context); \
        return HandlerResult { term, Continuation::Match, JSRegExpResult::NoMatch }; \
    } while (false)
#define YARR_CONTINUE_BACKTRACKING() do { \
        UNUSED_PARAM(self); \
        UNUSED_PARAM(disjunction); \
        UNUSED_PARAM(context); \
        return HandlerResult { term, Continuation::Backtrack, JSRegExpResult::NoMatch }; \
    } while (false)
#define YARR_RETURN(result) do { \
        context->term = termIndex(disjunction, term); \
        return HandlerResult { term, Continuation::Return, (result) }; \
    } while (false)
#define YARR_TERM_HANDLER(name) ALWAYS_INLINE static HandlerResult name(Interpreter* self, ByteDisjunction* disjunction, DisjunctionContext* context, ByteTerm* term)
#endif

#define YARR_MATCH_NEXT() do { \
        self->traceMatch(); \
        ++term; \
        YARR_CONTINUE_MATCHING(); \
    } while (false)

#define YARR_BACKTRACK() do { \
        self->traceBacktrack(); \
        --term; \
        YARR_CONTINUE_BACKTRACKING(); \
    } while (false)

    ALWAYS_INLINE static ByteTerm* termAt(ByteDisjunction* disjunction, int index)
    {
        ASSERT(static_cast<unsigned>(index) < disjunction->terms.size());
        return disjunction->terms.mutableSpan().data() + index;
    }

    ALWAYS_INLINE static int termIndex(ByteDisjunction* disjunction, const ByteTerm* term)
    {
        return static_cast<int>(term - disjunction->terms.span().data());
    }

#if HAVE(MUST_TAIL_CALL)
    ALWAYS_INLINE static TermHandler nextHandler(const TermDispatchTable& table, Interpreter* self, ByteDisjunction* disjunction, ByteTerm* term)
    {
        ASSERT(static_cast<unsigned>(termIndex(disjunction, term)) < disjunction->terms.size());
        if constexpr (verbose)
            self->dumpTerm(termIndex(disjunction, term), *term);
        return table.data()[static_cast<size_t>(term->type) & (termDispatchTableSize - 1)];
    }
#endif

    void dumpTerm(int index, const ByteTerm& term)
    {
        ByteTermDumper termDumper(compileMode);
        termDumper.dumpTerm(index, term);
        dataLog(" pos:", input.getPos());
    }

    void dumpCurrentCharacter(ByteTerm& term)
    {
        unsigned offset = term.inputPosition;
        if (term.matchDirection() == Backward && term.atom.quantityType == QuantifierType::FixedCount)
            offset -= term.atom.quantityMaxCount - 1;
        dataLog(" off:", offset, " got:'");
        char32_t ch = errorCodePoint;
        if (input.isValidNegativeInputOffset(offset))
            ch = input.readForCharacterDump(offset);
        if (ch == errorCodePoint)
            dataLog("<illegal>");
        else if (ch < 0x10000 && (ch < 0xd800 || ch > 0xdfff))
            dataLog(static_cast<char16_t>(ch));
        else
            SAFE_DATALOGF("\\u{%x}", ch);
        dataLog("'");
    }

    ALWAYS_INLINE void traceMatch()
    {
        if constexpr (verbose) {
            dataLog(" - Match\n");
            if (m_traceBacktracking) {
                dataLog("  Matching\n");
                m_traceBacktracking = false;
            }
        }
    }

    ALWAYS_INLINE void traceBacktrack()
    {
        if constexpr (verbose) {
            dataLog(" - Backtrack\n");
            if (!m_traceBacktracking) {
                dataLog("  Backtracking\n");
                m_traceBacktracking = true;
            }
        }
    }

    YARR_TERM_HANDLER(matchNext)
    {
        YARR_MATCH_NEXT();
    }

    YARR_TERM_HANDLER(backtrackPrevious)
    {
        YARR_BACKTRACK();
    }

    YARR_TERM_HANDLER(unreachableTerm)
    {
        UNUSED_PARAM(self);
        UNUSED_PARAM(disjunction);
        UNUSED_PARAM(context);
        UNUSED_PARAM(term);
        RELEASE_ASSERT_NOT_REACHED();
    }

    template<bool (Interpreter::*matcher)(ByteTerm&), bool dumpsCharacter = false>
    YARR_TERM_HANDLER(matchNextOrBacktrack)
    {
        if constexpr (verbose && dumpsCharacter)
            self->dumpCurrentCharacter(*term);
        if ((self->*matcher)(*term))
            YARR_MATCH_NEXT();
        YARR_BACKTRACK();
    }

    template<bool (Interpreter::*matcher)(ByteTerm&, DisjunctionContext*), bool dumpsCharacter = false>
    YARR_TERM_HANDLER(matchNextOrBacktrackWithContext)
    {
        if constexpr (verbose && dumpsCharacter)
            self->dumpCurrentCharacter(*term);
        if ((self->*matcher)(*term, context))
            YARR_MATCH_NEXT();
        YARR_BACKTRACK();
    }

    // For the parentheses and assertion helpers, which skip over a whole group by moving context->term.
    template<bool (Interpreter::*matcher)(ByteTerm&, DisjunctionContext*)>
    YARR_TERM_HANDLER(matchNextOrBacktrackSyncingTerm)
    {
        context->term = termIndex(disjunction, term);
        bool matched = (self->*matcher)(*term, context);
        term = termAt(disjunction, context->term);
        if (matched)
            YARR_MATCH_NEXT();
        YARR_BACKTRACK();
    }

    template<bool isCased>
    YARR_TERM_HANDLER(matchNonGreedyCharacter)
    {
        // Case insensitive matching of unicode characters is handled as Type::CharacterClass.
        if constexpr (isCased)
            ASSERT(!self->isEitherUnicodeCompilation() || U_IS_BMP(term->atom.patternCharacter));
        if constexpr (verbose)
            self->dumpCurrentCharacter(*term);
        BackTrackInfoPatternCharacter* backTrack = reinterpret_cast<BackTrackInfoPatternCharacter*>(context->frame + term->frameLocation);
        backTrack->begin = self->input.getPos();
        backTrack->matchAmount = 0;
        YARR_MATCH_NEXT();
    }

    YARR_TERM_HANDLER(matchSubpatternBegin)
    {
        DUMP_EXTRA_IF(term->capture(), "id:", term->subpatternId());
        YARR_MATCH_NEXT();
    }

    YARR_TERM_HANDLER(matchSubpatternEnd)
    {
        DUMP_EXTRA_IF(term->capture(), "id:", term->subpatternId(), " - Return Match\n");
        context->matchEnd = self->input.getPos();
        YARR_RETURN(JSRegExpResult::Match);
    }

    YARR_TERM_HANDLER(matchBodyAlternativeEnd)
    {
        context->matchEnd = self->input.getPos();
        DUMP_EXTRA("- Return Match\n");
        YARR_RETURN(JSRegExpResult::Match);
    }

    YARR_TERM_HANDLER(matchAlternativeEnd)
    {
        int offset = term->alternative.end;
        BackTrackInfoAlternative* backTrack = reinterpret_cast<BackTrackInfoAlternative*>(context->frame + term->frameLocation);
        backTrack->offset = offset;
        term += offset;
        YARR_MATCH_NEXT();
    }

    YARR_TERM_HANDLER(matchParenthesesSubpattern)
    {
        DUMP_EXTRA("\n");
        JSRegExpResult result = self->matchParentheses(*term, context);
        if (result == JSRegExpResult::Match) {
            DUMP_EXTRA("     ParenthesesSubpattern");
            YARR_MATCH_NEXT();
        }
        if (result != JSRegExpResult::NoMatch)
            YARR_RETURN(result);
        DUMP_EXTRA("     ParenthesesSubpattern");
        YARR_BACKTRACK();
    }

    YARR_TERM_HANDLER(matchCheckInput)
    {
        DUMP_EXTRA("count:", term->checkInputCount);
        if (self->input.checkInput(term->checkInputCount))
            YARR_MATCH_NEXT();
        YARR_BACKTRACK();
    }

    YARR_TERM_HANDLER(matchUncheckInput)
    {
        DUMP_EXTRA("count:", term->checkInputCount);
        self->input.uncheckInput(term->checkInputCount);
        YARR_MATCH_NEXT();
    }

    YARR_TERM_HANDLER(matchHaveCheckedInput)
    {
        DUMP_EXTRA("count:", term->checkInputCount);
        if (self->input.isValidNegativeInputOffset(term->checkInputCount))
            YARR_MATCH_NEXT();
        YARR_BACKTRACK();
    }

    YARR_TERM_HANDLER(matchDotStarEnclosureTerm)
    {
        if (self->matchDotStarEnclosure(*term, context)) {
            DUMP_EXTRA("- Return Match\n");
            YARR_RETURN(JSRegExpResult::Match);
        }
        YARR_BACKTRACK();
    }

    YARR_TERM_HANDLER(backtrackSubpatternBegin)
    {
        DUMP_EXTRA("id:", term->subpatternId(), " - Return NoMatch\n");
        UNUSED_PARAM(self);
        YARR_RETURN(JSRegExpResult::NoMatch);
    }

    YARR_TERM_HANDLER(backtrackBodyAlternative)
    {
        int offset = term->alternative.next;
        term += offset;
        if (offset > 0)
            YARR_MATCH_NEXT();

        if (self->input.atEnd() || self->pattern->sticky()) {
            DUMP_EXTRA("- Return NoMatch\n");
            YARR_RETURN(JSRegExpResult::NoMatch);
        }

        self->input.next();
        if (!self->moveToStartWithRequiredTexts()) {
            DUMP_EXTRA("- Return NoMatch\n");
            YARR_RETURN(JSRegExpResult::NoMatch);
        }

        context->matchBegin = self->input.getPos();
        // Nothing backtracks into a lookaround that has matched, so the contexts of the groups in it are still there.
        self->allocatorPool = self->allocatorPool->dealloc(reinterpret_cast<char*>(context) + DisjunctionContext::allocationSize(disjunction->m_frameSize));

        while (term->alternative.onceThrough) {
            int next = term->alternative.next;
            if (next <= 0) {
                DUMP_EXTRA("- Return NoMatch\n");
                YARR_RETURN(JSRegExpResult::NoMatch);
            }
            term += next;
        }

        YARR_MATCH_NEXT();
    }

    YARR_TERM_HANDLER(backtrackAlternative)
    {
        int offset = term->alternative.next;
        term += offset;
        if (offset > 0)
            YARR_MATCH_NEXT();
        YARR_BACKTRACK();
    }

    YARR_TERM_HANDLER(backtrackAlternativeEnd)
    {
        BackTrackInfoAlternative* backTrack = reinterpret_cast<BackTrackInfoAlternative*>(context->frame + term->frameLocation);
        unsigned offset = backTrack->offset;
        term -= offset;
        YARR_BACKTRACK();
    }

    YARR_TERM_HANDLER(backtrackParenthesesSubpattern)
    {
        JSRegExpResult result = self->backtrackParentheses(*term, context);
        if (result == JSRegExpResult::Match)
            YARR_MATCH_NEXT();
        if (result != JSRegExpResult::NoMatch)
            YARR_RETURN(result);
        YARR_BACKTRACK();
    }

    YARR_TERM_HANDLER(backtrackCheckInput)
    {
        DUMP_EXTRA("count:", term->checkInputCount);
        self->input.uncheckInput(term->checkInputCount);
        YARR_BACKTRACK();
    }

    YARR_TERM_HANDLER(backtrackUncheckInput)
    {
        DUMP_EXTRA("count:", term->checkInputCount);
        self->input.checkInput(term->checkInputCount);
        YARR_BACKTRACK();
    }

    YARR_TERM_HANDLER(backtrackHaveCheckedInput)
    {
        DUMP_EXTRA("count:", term->checkInputCount);
        YARR_BACKTRACK();
    }

    static constexpr TermHandler matchHandlerFor(ByteTerm::Type type)
    {
        switch (type) {
        case ByteTerm::Type::SubpatternBegin:
            return &matchSubpatternBegin;
        case ByteTerm::Type::SubpatternEnd:
            return &matchSubpatternEnd;
        case ByteTerm::Type::BodyAlternativeBegin:
        case ByteTerm::Type::AlternativeBegin:
            return &matchNext;
        case ByteTerm::Type::BodyAlternativeDisjunction:
        case ByteTerm::Type::BodyAlternativeEnd:
            return &matchBodyAlternativeEnd;
        case ByteTerm::Type::AlternativeDisjunction:
        case ByteTerm::Type::AlternativeEnd:
            return &matchAlternativeEnd;
        case ByteTerm::Type::AssertionBOL:
            return &matchNextOrBacktrack<&Interpreter::matchAssertionBOL>;
        case ByteTerm::Type::AssertionEOL:
            return &matchNextOrBacktrack<&Interpreter::matchAssertionEOL>;
        case ByteTerm::Type::AssertionWordBoundary:
            return &matchNextOrBacktrack<&Interpreter::matchAssertionWordBoundary>;
        case ByteTerm::Type::PatternCharacterOnce:
        case ByteTerm::Type::PatternCharacterFixed:
            return &matchNextOrBacktrack<&Interpreter::matchPatternCharacterFixed, true>;
        case ByteTerm::Type::PatternCharacterGreedy:
            return &matchNextOrBacktrackWithContext<&Interpreter::matchPatternCharacterGreedy, true>;
        case ByteTerm::Type::PatternCharacterNonGreedy:
            return &matchNonGreedyCharacter<false>;
        case ByteTerm::Type::PatternCasedCharacterOnce:
        case ByteTerm::Type::PatternCasedCharacterFixed:
            return &matchNextOrBacktrack<&Interpreter::matchPatternCasedCharacterFixed, true>;
        case ByteTerm::Type::PatternCasedCharacterGreedy:
            return &matchNextOrBacktrackWithContext<&Interpreter::matchPatternCasedCharacterGreedy, true>;
        case ByteTerm::Type::PatternCasedCharacterNonGreedy:
            return &matchNonGreedyCharacter<true>;
        case ByteTerm::Type::CharacterClass:
            return &matchNextOrBacktrackWithContext<&Interpreter::matchCharacterClass, true>;
        case ByteTerm::Type::BackReference:
            return &matchNextOrBacktrackWithContext<&Interpreter::matchBackReference>;
        case ByteTerm::Type::ParenthesesSubpattern:
            return &matchParenthesesSubpattern;
        case ByteTerm::Type::ParenthesesSubpatternOnceBegin:
            return &matchNextOrBacktrackSyncingTerm<&Interpreter::matchParenthesesOnceBegin>;
        case ByteTerm::Type::ParenthesesSubpatternOnceEnd:
            return &matchNextOrBacktrackSyncingTerm<&Interpreter::matchParenthesesOnceEnd>;
        case ByteTerm::Type::ParenthesesSubpatternTerminalBegin:
            return &matchNextOrBacktrackSyncingTerm<&Interpreter::matchParenthesesTerminalBegin>;
        case ByteTerm::Type::ParenthesesSubpatternTerminalEnd:
            return &matchNextOrBacktrackSyncingTerm<&Interpreter::matchParenthesesTerminalEnd>;
        case ByteTerm::Type::ParentheticalAssertionBegin:
            return &matchNextOrBacktrackSyncingTerm<&Interpreter::matchParentheticalAssertionBegin>;
        case ByteTerm::Type::ParentheticalAssertionEnd:
            return &matchNextOrBacktrackSyncingTerm<&Interpreter::matchParentheticalAssertionEnd>;
        case ByteTerm::Type::CheckInput:
            return &matchCheckInput;
        case ByteTerm::Type::UncheckInput:
            return &matchUncheckInput;
        case ByteTerm::Type::HaveCheckedInput:
            return &matchHaveCheckedInput;
        case ByteTerm::Type::DotStarEnclosure:
            return &matchDotStarEnclosureTerm;
        }
        return nullptr;
    }

    static constexpr TermHandler backtrackHandlerFor(ByteTerm::Type type)
    {
        switch (type) {
        case ByteTerm::Type::SubpatternBegin:
            return &backtrackSubpatternBegin;
        case ByteTerm::Type::SubpatternEnd:
        case ByteTerm::Type::BodyAlternativeEnd:
        case ByteTerm::Type::DotStarEnclosure:
            return &unreachableTerm;
        case ByteTerm::Type::BodyAlternativeBegin:
        case ByteTerm::Type::BodyAlternativeDisjunction:
            return &backtrackBodyAlternative;
        case ByteTerm::Type::AlternativeBegin:
        case ByteTerm::Type::AlternativeDisjunction:
            return &backtrackAlternative;
        case ByteTerm::Type::AlternativeEnd:
            return &backtrackAlternativeEnd;
        case ByteTerm::Type::AssertionBOL:
        case ByteTerm::Type::AssertionEOL:
        case ByteTerm::Type::AssertionWordBoundary:
            return &backtrackPrevious;
        case ByteTerm::Type::PatternCharacterOnce:
        case ByteTerm::Type::PatternCharacterFixed:
        case ByteTerm::Type::PatternCharacterGreedy:
        case ByteTerm::Type::PatternCharacterNonGreedy:
            return &matchNextOrBacktrackWithContext<&Interpreter::backtrackPatternCharacter>;
        case ByteTerm::Type::PatternCasedCharacterOnce:
        case ByteTerm::Type::PatternCasedCharacterFixed:
        case ByteTerm::Type::PatternCasedCharacterGreedy:
        case ByteTerm::Type::PatternCasedCharacterNonGreedy:
            return &matchNextOrBacktrackWithContext<&Interpreter::backtrackPatternCasedCharacter>;
        case ByteTerm::Type::CharacterClass:
            return &matchNextOrBacktrackWithContext<&Interpreter::backtrackCharacterClass>;
        case ByteTerm::Type::BackReference:
            return &matchNextOrBacktrackWithContext<&Interpreter::backtrackBackReference>;
        case ByteTerm::Type::ParenthesesSubpattern:
            return &backtrackParenthesesSubpattern;
        case ByteTerm::Type::ParenthesesSubpatternOnceBegin:
            return &matchNextOrBacktrackSyncingTerm<&Interpreter::backtrackParenthesesOnceBegin>;
        case ByteTerm::Type::ParenthesesSubpatternOnceEnd:
            return &matchNextOrBacktrackSyncingTerm<&Interpreter::backtrackParenthesesOnceEnd>;
        case ByteTerm::Type::ParenthesesSubpatternTerminalBegin:
            return &matchNextOrBacktrackSyncingTerm<&Interpreter::backtrackParenthesesTerminalBegin>;
        case ByteTerm::Type::ParenthesesSubpatternTerminalEnd:
            return &matchNextOrBacktrackSyncingTerm<&Interpreter::backtrackParenthesesTerminalEnd>;
        case ByteTerm::Type::ParentheticalAssertionBegin:
            return &matchNextOrBacktrackSyncingTerm<&Interpreter::backtrackParentheticalAssertionBegin>;
        case ByteTerm::Type::ParentheticalAssertionEnd:
            return &matchNextOrBacktrackSyncingTerm<&Interpreter::backtrackParentheticalAssertionEnd>;
        case ByteTerm::Type::CheckInput:
            return &backtrackCheckInput;
        case ByteTerm::Type::UncheckInput:
            return &backtrackUncheckInput;
        case ByteTerm::Type::HaveCheckedInput:
            return &backtrackHaveCheckedInput;
        }
        return nullptr;
    }

#if HAVE(MUST_TAIL_CALL)
    static consteval TermDispatchTable makeTermDispatchTable(bool backtracking)
    {
        TermDispatchTable table { };
        for (size_t i = 0; i < termDispatchTableSize; ++i) {
            if (i >= numberOfTermTypes) {
                table[i] = &unreachableTerm;
                continue;
            }
            auto type = static_cast<ByteTerm::Type>(i);
            table[i] = backtracking ? backtrackHandlerFor(type) : matchHandlerFor(type);
            if (!table[i])
                return { };
        }
        return table;
    }

    static constexpr TermDispatchTable s_matchHandlers = makeTermDispatchTable(false);
    static constexpr TermDispatchTable s_backtrackHandlers = makeTermDispatchTable(true);
#endif

#undef YARR_TERM_HANDLER
#undef YARR_BACKTRACK
#undef YARR_MATCH_NEXT
#undef YARR_RETURN
#undef YARR_CONTINUE_BACKTRACKING
#undef YARR_CONTINUE_MATCHING
#undef DUMP_EXTRA_IF
#undef DUMP_EXTRA

#if !HAVE(MUST_TAIL_CALL)
    template<TermHandler handler>
    ALWAYS_INLINE HandlerResult invokeHandler(ByteDisjunction* disjunction, DisjunctionContext* context, ByteTerm* term)
    {
        return handler(this, disjunction, context, term);
    }

    template<bool backtracking, size_t type>
    ALWAYS_INLINE HandlerResult callHandler(ByteDisjunction* disjunction, DisjunctionContext* context, ByteTerm* term)
    {
        constexpr TermHandler handler = backtracking ? backtrackHandlerFor(static_cast<ByteTerm::Type>(type)) : matchHandlerFor(static_cast<ByteTerm::Type>(type));
        return invokeHandler<handler>(disjunction, context, term);
    }

    // Expands to a switch over the term types with every handler inlined at its case.
    template<bool backtracking, size_t... types>
    ALWAYS_INLINE HandlerResult dispatchInlined(std::index_sequence<types...>, ByteDisjunction* disjunction, DisjunctionContext* context, ByteTerm* term)
    {
        ASSERT(static_cast<unsigned>(termIndex(disjunction, term)) < disjunction->terms.size());
        if constexpr (verbose)
            dumpTerm(termIndex(disjunction, term), *term);
        HandlerResult result { };
        size_t type = static_cast<size_t>(term->type);
        bool dispatched = ((type == types && (result = callHandler<backtracking, types>(disjunction, context, term), true)) || ...);
        RELEASE_ASSERT(dispatched);
        return result;
    }
#endif

    JSRegExpResult runTerms(ByteDisjunction* disjunction, DisjunctionContext* context, bool btrack)
    {
        ByteTerm* term;
        if (btrack) {
            traceBacktrack();
            term = termAt(disjunction, context->term - 1);
        } else {
            context->matchBegin = input.getPos();
            term = termAt(disjunction, 0);
        }

#if HAVE(MUST_TAIL_CALL)
        const TermDispatchTable& table = btrack ? s_backtrackHandlers : s_matchHandlers;
        return nextHandler(table, this, disjunction, term)(this, disjunction, context, term);
#else
        bool backtracking = btrack;
        while (true) {
            HandlerResult step = backtracking
                ? dispatchInlined<true>(std::make_index_sequence<numberOfTermTypes>(), disjunction, context, term)
                : dispatchInlined<false>(std::make_index_sequence<numberOfTermTypes>(), disjunction, context, term);
            if (step.continuation == Continuation::Return)
                return step.result;
            backtracking = step.continuation == Continuation::Backtrack;
            term = step.term;
        }
#endif
    }

    JSRegExpResult matchDisjunction(ByteDisjunction* disjunction, DisjunctionContext* context, bool btrack)
    {
        if (!isSafeToRecurse()) [[unlikely]]
            return JSRegExpResult::ErrorNoMemory;

        if (countsTowardMatchLimit(disjunction, btrack) && !--remainingMatchCount) {
            dataLogLnIf(verbose, "      Reached match limit - Returning ErrorHitLimit");
            return JSRegExpResult::ErrorHitLimit;
        }

        if constexpr (verbose) {
            SetForScope traceScope(m_traceBacktracking, btrack);
            return runTerms(disjunction, context, btrack);
        }
        return runTerms(disjunction, context, btrack);
    }

    JSRegExpResult matchNonZeroDisjunction(ByteDisjunction* disjunction, DisjunctionContext* context, bool btrack)
    {
        JSRegExpResult result = matchDisjunction(disjunction, context, btrack);

        if (result == JSRegExpResult::Match) {
            while (context->matchBegin == context->matchEnd) {
                result = matchDisjunction(disjunction, context, /* btrack= */ true);
                if (result != JSRegExpResult::Match)
                    return result;
            }
            return JSRegExpResult::Match;
        }

        return result;
    }

    // WTF_IGNORES_THREAD_SAFETY_ANALYSIS because this function does conditional locking.
    unsigned interpret() WTF_IGNORES_THREAD_SAFETY_ANALYSIS
    {
        // FIXME: https://bugs.webkit.org/show_bug.cgi?id=195970
        // [Yarr Interpreter] The interpreter doesn't have checks for stack overflow due to deep recursion
        if (!input.isAvailableInput(0))
            return offsetNoMatch;

        if (pattern->hasEndAnchoredFixedSize() && input.end() >= pattern->m_endAnchoredFixedSize)
            input.setPos(std::max(input.getPos(), input.end() - pattern->m_endAnchoredFixedSize));

        if (!moveToStartWithRequiredTexts())
            return offsetNoMatch;

        ConcurrentJSLocker locker(pattern->m_lock);

        for (unsigned i = 0; i < pattern->m_body->m_numSubpatterns + 1; ++i)
            output[i << 1] = offsetNoMatch;

        for (unsigned i = pattern->m_offsetVectorBaseForNamedCaptures; i < pattern->m_offsetsSize; ++i)
            output[i] = 0;

        allocatorPool = pattern->m_allocator->startAllocator(Options::maxRegExpStackSize());
        RELEASE_ASSERT(allocatorPool);

        DisjunctionContext* context = allocDisjunctionContext(pattern->m_body.get());
        if (!context) [[unlikely]] {
            m_result = JSRegExpResult::ErrorNoMemory;
            return offsetNoMatch;
        }

        dataLogLnIf(verbose, "  Interpret input: ", input, "\n  Matching");

        JSRegExpResult result = matchDisjunction(pattern->m_body.get(), context, /* btrack= */ false);
        m_result = result;
        if (result == JSRegExpResult::Match) {
            // Every consumer of a match takes these two as a span of the subject and reads
            // it. Nothing below checks them, so a term that moved the cursor out of the
            // subject would be answered with a read outside the string. Stop here instead.
            RELEASE_ASSERT(startOffset <= context->matchBegin && context->matchBegin <= context->matchEnd && context->matchEnd <= input.end(),
                startOffset, context->matchBegin, context->matchEnd, input.end());
            output[0] = context->matchBegin;
            output[1] = context->matchEnd;
        }

        freeDisjunctionContext(context);

        // Keep a few overflow pools mapped between matches: patterns whose backtracking contexts
        // outgrow the head page would otherwise map and unmap them around every match.
        static constexpr size_t retainedAllocatorOverflowBytes = 64 * KB;
        pattern->m_allocator->stopAllocator(retainedAllocatorOverflowBytes);

        ASSERT((result == JSRegExpResult::Match) == (output[0] != offsetNoMatch));

        return output[0];
    }

    JSRegExpResult result() const { return m_result; }
    unsigned remainingTurns() const { return remainingMatchCount; }

    Interpreter(BytecodePattern* pattern, unsigned* output, std::span<const CharType> input, unsigned start, bool triesEveryPlace = false)
        : pattern(pattern)
        , compileMode(pattern->compileMode())
        , output(output)
        , input(input, start, pattern->eitherUnicode())
        , startOffset(start)
        , noNewlineBefore(start)
        , remainingMatchCount(matchLimit)
        , m_usesRequiredTexts(!triesEveryPlace && !pattern->m_requiredTexts.isEmpty())
    {
    }

private:
    NODELETE inline bool isLegacyCompilation() const { return compileMode == CompileMode::Legacy; }
    NODELETE inline bool isUnicodeCompilation() const { return compileMode == CompileMode::Unicode; }
    NODELETE inline bool isUnicodeSetsCompilation() const { return compileMode == CompileMode::UnicodeSets; }
    NODELETE inline bool isEitherUnicodeCompilation() const { return isUnicodeCompilation() || isUnicodeSetsCompilation(); }

    inline bool isSafeToRecurse() { return m_stackCheck.isSafeToRecurse(); }

    // False: no match can begin here or farther on.
    ALWAYS_INLINE bool moveToStartWithRequiredTexts()
    {
        if (!m_usesRequiredTexts) [[likely]]
            return true;
        unsigned start = nextStartWithRequiredTexts(pattern->m_requiredTexts, input.span(), input.getPos(), m_requiredTextPlaces);
        if (start > input.end())
            return false;
        input.setPos(start);
        return true;
    }

    // The JIT takes one off matchLimit for each turn that a repeated group begins (YarrGenerator::allocateParenContext()), and nothing for going back into a turn.
    inline bool countsTowardMatchLimit(const ByteDisjunction* disjunction, bool btrack) const
    {
        if (!pattern->m_countsWhatJITCounts) [[likely]]
            return true;
        return !btrack && disjunction->m_jitCountsTurns;
    }

    BytecodePattern* pattern;
    CompileMode compileMode;
    unsigned* output;
    InputStream input;
    StackCheck m_stackCheck;
    WTF::BumpPointerPool* allocatorPool { nullptr };
    unsigned startOffset;
    static constexpr unsigned bolUnsatisfiable = std::numeric_limits<unsigned>::max();
    unsigned noNewlineBefore; // see matchDotStarEnclosure
    unsigned remainingMatchCount;
    JSRegExpResult m_result { JSRegExpResult::NoMatch };
    RequiredTextPlaces m_requiredTextPlaces { };
    bool m_usesRequiredTexts;
    bool m_traceBacktracking { false };
};

class ByteCompiler {
    struct ParenthesesStackEntry {
        unsigned beginTerm;
        unsigned savedAlternativeIndex;
        ParenthesesStackEntry(unsigned beginTerm, unsigned savedAlternativeIndex/*, unsigned subpatternId, bool capture = false*/)
            : beginTerm(beginTerm)
            , savedAlternativeIndex(savedAlternativeIndex)
        {
        }
    };

public:
    // See BytecodePattern::m_countsWhatJITCounts.
    enum class Counts : bool { WhatBytecodeCounts, WhatJITCounts };

    ByteCompiler(YarrPattern& pattern, Counts counts = Counts::WhatBytecodeCounts)
        : m_pattern(pattern)
        , m_currentFlags(pattern.m_flags)
        , m_countsWhatJITCounts(counts == Counts::WhatJITCounts)
    {
    }

    std::unique_ptr<BytecodePattern> compile(BumpPointerAllocator* allocator, ConcurrentJSLock* lock, ErrorCode& errorCode)
    {
        if (!isSafeToRecurse()) [[unlikely]] {
            errorCode = ErrorCode::TooManyDisjunctions;
            return nullptr;
        }

        regexBegin(m_pattern.m_numSubpatterns, m_pattern.m_body->m_callFrameSize, m_pattern.m_body->m_alternatives[0]->onceThrough());
        if (auto error = emitDisjunction(m_pattern.m_body, 0, 0)) {
            errorCode = error.value();
            return nullptr;
        }
        regexEnd();

#ifdef ASSERT_ENABLED
        if (Options::dumpCompiledRegExpPatterns())
            ByteTermDumper(&m_pattern).dumpDisjunction(m_bodyDisjunction.get());
#endif

        auto bytecode = makeUnique<BytecodePattern>(WTF::move(m_bodyDisjunction), m_allParenthesesInfo, m_pattern, allocator, lock, m_pattern.offsetVectorBaseForNamedCaptures(), m_pattern.offsetsSize());
        bytecode->m_countsWhatJITCounts = m_countsWhatJITCounts;
        return bytecode;
    }

    void checkInput(unsigned count)
    {
        m_bodyDisjunction->terms.append(ByteTerm::CheckInput(count, { }));
    }

    void uncheckInput(unsigned count)
    {
        m_bodyDisjunction->terms.append(ByteTerm::UncheckInput(count, { }));
    }

    void haveCheckedInput(unsigned count)
    {
        m_bodyDisjunction->terms.append(ByteTerm::HaveCheckedInput(count, { }));
    }

    void assertionBOL(unsigned inputPosition, OptionSet<Flags> flags)
    {
        m_bodyDisjunction->terms.append(ByteTerm::BOL(inputPosition, flags));
    }

    void assertionEOL(unsigned inputPosition, OptionSet<Flags> flags)
    {
        m_bodyDisjunction->terms.append(ByteTerm::EOL(inputPosition, flags));
    }

    void assertionWordBoundary(bool invert, MatchDirection matchDirection, unsigned inputPosition, OptionSet<Flags> flags)
    {
        m_bodyDisjunction->terms.append(ByteTerm::WordBoundary(invert, matchDirection, inputPosition, flags));
    }

    void atomPatternCharacter(char32_t ch, MatchDirection matchDirection, unsigned inputPosition, unsigned frameLocation, Checked<unsigned> quantityMaxCount, QuantifierType quantityType, OptionSet<Flags> flags)
    {
        // For case-insesitive compares, non-ascii characters that have different
        // upper & lower case representations are converted to a character class.
        ASSERT(!flags.contains(Flags::IgnoreCase) || isASCIIAlpha(ch) || (m_pattern.eitherUnicode() ? isUnicodeCanonicallyUnique(ch) : (U_IS_BMP(ch) && isUCS2CanonicallyUnique(static_cast<char16_t>(ch)))));
        if (flags.contains(Flags::IgnoreCase) && isASCIIAlpha(ch)) {
            auto lo = toASCIILower(static_cast<Latin1Character>(ch));
            auto hi = toASCIIUpper(static_cast<Latin1Character>(ch));
            if (lo != hi) {
                m_bodyDisjunction->terms.append(ByteTerm(lo, hi, inputPosition, frameLocation, quantityMaxCount, quantityType, flags));
                m_bodyDisjunction->terms.last().m_matchDirection = matchDirection;
                return;
            }
        }

        m_bodyDisjunction->terms.append(ByteTerm(ch, inputPosition, frameLocation, quantityMaxCount, quantityType, flags));
        m_bodyDisjunction->terms.last().m_matchDirection = matchDirection;
    }

    void atomCharacterClass(CharacterClass* characterClass, bool invert, MatchDirection matchDirection, unsigned inputPosition, unsigned frameLocation, Checked<unsigned> quantityMaxCount, QuantifierType quantityType, OptionSet<Flags> flags)
    {
        m_bodyDisjunction->terms.append(ByteTerm(characterClass, invert, inputPosition, flags));

        if (quantityType != QuantifierType::FixedCount)
            m_bodyDisjunction->terms.last().atom.quantityMinCount = 0;
        m_bodyDisjunction->terms.last().atom.quantityMaxCount = quantityMaxCount;
        m_bodyDisjunction->terms.last().atom.quantityType = quantityType;
        m_bodyDisjunction->terms.last().frameLocation = frameLocation;
        m_bodyDisjunction->terms.last().m_matchDirection = matchDirection;
    }

    void atomBackReference(bool isNamed, unsigned subpatternId, MatchDirection matchDirection, unsigned inputPosition, unsigned frameLocation, Checked<unsigned> quantityMaxCount, QuantifierType quantityType, OptionSet<Flags> flags)
    {
        ASSERT(subpatternId);

        m_bodyDisjunction->terms.append(ByteTerm::BackReference(subpatternId, matchDirection, inputPosition, flags));

        if (isNamed && m_pattern.hasDuplicateNamedCaptureGroups()) {
            auto duplicateNamedGroupId = m_pattern.m_duplicateNamedGroupForSubpatternId[subpatternId];
            if (duplicateNamedGroupId)
                m_bodyDisjunction->terms.last().atom.parenIds.duplicateNamedGroupId = duplicateNamedGroupId;
        }

        m_bodyDisjunction->terms.last().atom.quantityMaxCount = quantityMaxCount;
        m_bodyDisjunction->terms.last().atom.quantityType = quantityType;
        m_bodyDisjunction->terms.last().frameLocation = frameLocation;
    }

    void atomParenthesesOnceBegin(unsigned subpatternId, MatchDirection matchDirection, bool capture, unsigned inputPosition, unsigned frameLocation, unsigned alternativeFrameLocation)
    {
        unsigned beginTerm = m_bodyDisjunction->terms.size();

        m_bodyDisjunction->terms.append(ByteTerm(ByteTerm::Type::ParenthesesSubpatternOnceBegin, subpatternId, capture, false, matchDirection, inputPosition, m_currentFlags));
        m_bodyDisjunction->terms.last().frameLocation = frameLocation;
        m_bodyDisjunction->terms.append(ByteTerm::AlternativeBegin(m_currentFlags));
        m_bodyDisjunction->terms.last().frameLocation = alternativeFrameLocation;

        m_parenthesesStack.append(ParenthesesStackEntry(beginTerm, m_currentAlternativeIndex));
        m_currentAlternativeIndex = beginTerm + 1;
    }

    void atomParenthesesTerminalBegin(unsigned subpatternId, MatchDirection matchDirection, bool capture, unsigned inputPosition, unsigned frameLocation, unsigned alternativeFrameLocation)
    {
        unsigned beginTerm = m_bodyDisjunction->terms.size();

        m_bodyDisjunction->terms.append(ByteTerm(ByteTerm::Type::ParenthesesSubpatternTerminalBegin, subpatternId, capture, false, matchDirection, inputPosition, m_currentFlags));
        m_bodyDisjunction->terms.last().frameLocation = frameLocation;
        m_bodyDisjunction->terms.append(ByteTerm::AlternativeBegin(m_currentFlags));
        m_bodyDisjunction->terms.last().frameLocation = alternativeFrameLocation;

        m_parenthesesStack.append(ParenthesesStackEntry(beginTerm, m_currentAlternativeIndex));
        m_currentAlternativeIndex = beginTerm + 1;
    }

    void atomParenthesesSubpatternBegin(unsigned subpatternId, MatchDirection matchDirection, bool capture, unsigned inputPosition, unsigned frameLocation, unsigned alternativeFrameLocation)
    {
        // Errrk! - this is a little crazy, we initially generate as a Type::ParenthesesSubpatternOnceBegin,
        // then fix this up at the end! - simplifying this should make it much clearer.
        // https://bugs.webkit.org/show_bug.cgi?id=50136

        unsigned beginTerm = m_bodyDisjunction->terms.size();

        m_bodyDisjunction->terms.append(ByteTerm(ByteTerm::Type::ParenthesesSubpatternOnceBegin, subpatternId, capture, false, matchDirection, inputPosition, m_currentFlags));
        m_bodyDisjunction->terms.last().frameLocation = frameLocation;
        m_bodyDisjunction->terms.append(ByteTerm::AlternativeBegin(m_currentFlags));
        m_bodyDisjunction->terms.last().frameLocation = alternativeFrameLocation;

        m_parenthesesStack.append(ParenthesesStackEntry(beginTerm, m_currentAlternativeIndex));
        m_currentAlternativeIndex = beginTerm + 1;
    }

    void atomParentheticalAssertionBegin(unsigned subpatternId, bool invert, MatchDirection matchDirection, unsigned frameLocation, unsigned alternativeFrameLocation)
    {
        unsigned beginTerm = m_bodyDisjunction->terms.size();

        m_bodyDisjunction->terms.append(ByteTerm::ParentheticalAssertionBegin(subpatternId, invert, matchDirection, m_currentFlags));
        m_bodyDisjunction->terms.last().frameLocation = frameLocation;
        m_bodyDisjunction->terms.append(ByteTerm::AlternativeBegin(m_currentFlags));
        m_bodyDisjunction->terms.last().frameLocation = alternativeFrameLocation;

        m_parenthesesStack.append(ParenthesesStackEntry(beginTerm, m_currentAlternativeIndex));
        m_currentAlternativeIndex = beginTerm + 1;
    }

    void atomParentheticalAssertionEnd(unsigned lastSubpatternId, unsigned frameLocation, Checked<unsigned> quantityMaxCount, QuantifierType quantityType)
    {
        unsigned beginTerm = popParenthesesStack();
        closeAlternative(beginTerm + 1);
        unsigned endTerm = m_bodyDisjunction->terms.size();

        ASSERT(m_bodyDisjunction->terms[beginTerm].type == ByteTerm::Type::ParentheticalAssertionBegin);

        bool invert = m_bodyDisjunction->terms[beginTerm].invert();
        MatchDirection matchDirection = m_bodyDisjunction->terms[beginTerm].matchDirection();
        unsigned subpatternId = m_bodyDisjunction->terms[beginTerm].subpatternId();

        m_bodyDisjunction->terms.append(ByteTerm::ParentheticalAssertionEnd(subpatternId, lastSubpatternId, invert, matchDirection, m_currentFlags));
        m_bodyDisjunction->terms[beginTerm].atom.parenthesesWidth = endTerm - beginTerm;
        m_bodyDisjunction->terms[endTerm].atom.parenthesesWidth = endTerm - beginTerm;
        m_bodyDisjunction->terms[endTerm].frameLocation = frameLocation;

        m_bodyDisjunction->terms[beginTerm].atom.quantityMaxCount = quantityMaxCount;
        m_bodyDisjunction->terms[beginTerm].atom.quantityType = quantityType;
        m_bodyDisjunction->terms[endTerm].atom.quantityMaxCount = quantityMaxCount;
        m_bodyDisjunction->terms[endTerm].atom.quantityType = quantityType;
    }

    void assertionDotStarEnclosure(bool bolAnchored, bool eolAnchored)
    {
        m_bodyDisjunction->terms.append(ByteTerm::DotStarEnclosure(bolAnchored, eolAnchored, m_currentFlags));
    }

    NODELETE unsigned popParenthesesStack()
    {
        ASSERT(m_parenthesesStack.size());
        unsigned beginTerm = m_parenthesesStack.last().beginTerm;
        m_currentAlternativeIndex = m_parenthesesStack.last().savedAlternativeIndex;
        m_parenthesesStack.removeLast();

        ASSERT(beginTerm < m_bodyDisjunction->terms.size());
        ASSERT(m_currentAlternativeIndex < m_bodyDisjunction->terms.size());

        return beginTerm;
    }

    void closeAlternative(unsigned beginTerm)
    {
        unsigned origBeginTerm = beginTerm;
        ASSERT(m_bodyDisjunction->terms[beginTerm].type == ByteTerm::Type::AlternativeBegin);
        unsigned endIndex = m_bodyDisjunction->terms.size();

        unsigned frameLocation = m_bodyDisjunction->terms[beginTerm].frameLocation;

        if (!m_bodyDisjunction->terms[beginTerm].alternative.next)
            m_bodyDisjunction->terms.removeAt(beginTerm);
        else {
            while (m_bodyDisjunction->terms[beginTerm].alternative.next) {
                beginTerm += m_bodyDisjunction->terms[beginTerm].alternative.next;
                ASSERT(m_bodyDisjunction->terms[beginTerm].type == ByteTerm::Type::AlternativeDisjunction);
                m_bodyDisjunction->terms[beginTerm].alternative.end = endIndex - beginTerm;
                m_bodyDisjunction->terms[beginTerm].frameLocation = frameLocation;
            }

            m_bodyDisjunction->terms[beginTerm].alternative.next = origBeginTerm - beginTerm;

            m_bodyDisjunction->terms.append(ByteTerm::AlternativeEnd(m_currentFlags));
            m_bodyDisjunction->terms[endIndex].frameLocation = frameLocation;
        }
    }

    void closeBodyAlternative()
    {
        unsigned beginTerm = 0;
        unsigned origBeginTerm = 0;
        ASSERT(m_bodyDisjunction->terms[beginTerm].type == ByteTerm::Type::BodyAlternativeBegin);
        unsigned endIndex = m_bodyDisjunction->terms.size();

        unsigned frameLocation = m_bodyDisjunction->terms[beginTerm].frameLocation;

        while (m_bodyDisjunction->terms[beginTerm].alternative.next) {
            beginTerm += m_bodyDisjunction->terms[beginTerm].alternative.next;
            ASSERT(m_bodyDisjunction->terms[beginTerm].type == ByteTerm::Type::BodyAlternativeDisjunction);
            m_bodyDisjunction->terms[beginTerm].alternative.end = endIndex - beginTerm;
            m_bodyDisjunction->terms[beginTerm].frameLocation = frameLocation;
        }

        m_bodyDisjunction->terms[beginTerm].alternative.next = origBeginTerm - beginTerm;

        m_bodyDisjunction->terms.append(ByteTerm::BodyAlternativeEnd(m_currentFlags));
        m_bodyDisjunction->terms[endIndex].frameLocation = frameLocation;
    }

    void atomParenthesesSubpatternEnd(unsigned lastSubpatternId, unsigned inputPosition, unsigned frameLocation, Checked<unsigned> quantityMinCount, Checked<unsigned> quantityMaxCount, QuantifierType quantityType, unsigned callFrameSize = 0)
    {
        unsigned beginTerm = popParenthesesStack();
        closeAlternative(beginTerm + 1);
        unsigned endTerm = m_bodyDisjunction->terms.size();

        ASSERT(m_bodyDisjunction->terms[beginTerm].type == ByteTerm::Type::ParenthesesSubpatternOnceBegin);

        ByteTerm& parenthesesBegin = m_bodyDisjunction->terms[beginTerm];

        auto parenthesesMatchDirection = parenthesesBegin.matchDirection();
        bool capture = parenthesesBegin.capture();
        unsigned subpatternId = parenthesesBegin.subpatternId();

        unsigned numSubpatterns = lastSubpatternId - subpatternId + 1;
        auto parenthesesDisjunction = makeUnique<ByteDisjunction>(numSubpatterns, callFrameSize);

        unsigned firstTermInParentheses = beginTerm + 1;
        parenthesesDisjunction->terms.reserveInitialCapacity(endTerm - firstTermInParentheses + 2);

        parenthesesDisjunction->terms.append(ByteTerm::SubpatternBegin(m_currentFlags));
        for (unsigned termInParentheses = firstTermInParentheses; termInParentheses < endTerm; ++termInParentheses)
            parenthesesDisjunction->terms.append(m_bodyDisjunction->terms[termInParentheses]);
        parenthesesDisjunction->terms.append(ByteTerm::SubpatternEnd(m_currentFlags));

        m_bodyDisjunction->terms.shrink(beginTerm);

        m_bodyDisjunction->terms.append(ByteTerm(ByteTerm::Type::ParenthesesSubpattern, subpatternId, parenthesesDisjunction.get(), capture, inputPosition, m_currentFlags));
        m_bodyDisjunction->terms.last().m_matchDirection = parenthesesMatchDirection;
        m_allParenthesesInfo.append(WTF::move(parenthesesDisjunction));

        if (m_pattern.hasDuplicateNamedCaptureGroups() && capture) {
            auto duplicateNamedGroupId = m_pattern.m_duplicateNamedGroupForSubpatternId[subpatternId];
            if (duplicateNamedGroupId)
                m_bodyDisjunction->terms[beginTerm].atom.parenIds.duplicateNamedGroupId = duplicateNamedGroupId;
        }

        m_bodyDisjunction->terms[beginTerm].atom.quantityMinCount = quantityMinCount;
        m_bodyDisjunction->terms[beginTerm].atom.quantityMaxCount = quantityMaxCount;
        m_bodyDisjunction->terms[beginTerm].atom.quantityType = quantityType;
        m_bodyDisjunction->terms[beginTerm].frameLocation = frameLocation;
    }

    void atomParenthesesOnceEnd(unsigned inputPosition, unsigned frameLocation, Checked<unsigned> quantityMinCount, Checked<unsigned> quantityMaxCount, QuantifierType quantityType)
    {
        unsigned beginTerm = popParenthesesStack();
        closeAlternative(beginTerm + 1);
        unsigned endTerm = m_bodyDisjunction->terms.size();

        ASSERT(m_bodyDisjunction->terms[beginTerm].type == ByteTerm::Type::ParenthesesSubpatternOnceBegin);

        bool capture = m_bodyDisjunction->terms[beginTerm].capture();
        unsigned subpatternId = m_bodyDisjunction->terms[beginTerm].subpatternId();

        m_bodyDisjunction->terms.append(ByteTerm(ByteTerm::Type::ParenthesesSubpatternOnceEnd, subpatternId, capture, false, inputPosition, m_currentFlags));
        if (m_bodyDisjunction->terms[beginTerm].matchDirection() == Backward) {
            // Swap input positions for backward captures.
            m_bodyDisjunction->terms[endTerm].inputPosition = m_bodyDisjunction->terms[beginTerm].inputPosition;
            m_bodyDisjunction->terms[beginTerm].inputPosition = inputPosition;
        }

        if (m_pattern.hasDuplicateNamedCaptureGroups() && m_bodyDisjunction->terms[beginTerm].capture()) {
            auto duplicateNamedGroupId = m_pattern.m_duplicateNamedGroupForSubpatternId[subpatternId];
            if (duplicateNamedGroupId) {
                m_bodyDisjunction->terms[endTerm].atom.parenIds.duplicateNamedGroupId = duplicateNamedGroupId;
                m_bodyDisjunction->terms[beginTerm].atom.parenIds.duplicateNamedGroupId = duplicateNamedGroupId;
            }
        }

        m_bodyDisjunction->terms[beginTerm].atom.parenthesesWidth = endTerm - beginTerm;
        m_bodyDisjunction->terms[endTerm].atom.parenthesesWidth = endTerm - beginTerm;
        m_bodyDisjunction->terms[endTerm].frameLocation = frameLocation;
        m_bodyDisjunction->terms[endTerm].m_matchDirection = m_bodyDisjunction->terms[beginTerm].matchDirection();

        m_bodyDisjunction->terms[beginTerm].atom.quantityMinCount = quantityMinCount;
        m_bodyDisjunction->terms[beginTerm].atom.quantityMaxCount = quantityMaxCount;
        m_bodyDisjunction->terms[beginTerm].atom.quantityType = quantityType;
        m_bodyDisjunction->terms[endTerm].atom.quantityMinCount = quantityMinCount;
        m_bodyDisjunction->terms[endTerm].atom.quantityMaxCount = quantityMaxCount;
        m_bodyDisjunction->terms[endTerm].atom.quantityType = quantityType;
    }

    void atomParenthesesTerminalEnd(unsigned inputPosition, unsigned frameLocation, Checked<unsigned> quantityMinCount, Checked<unsigned> quantityMaxCount, QuantifierType quantityType)
    {
        unsigned beginTerm = popParenthesesStack();
        closeAlternative(beginTerm + 1);
        unsigned endTerm = m_bodyDisjunction->terms.size();

        ASSERT(m_bodyDisjunction->terms[beginTerm].type == ByteTerm::Type::ParenthesesSubpatternTerminalBegin);

        if (m_bodyDisjunction->terms[beginTerm].matchDirection() == Backward)
            inputPosition = 0;
        bool capture = m_bodyDisjunction->terms[beginTerm].capture();
        unsigned subpatternId = m_bodyDisjunction->terms[beginTerm].subpatternId();

        m_bodyDisjunction->terms.append(ByteTerm(ByteTerm::Type::ParenthesesSubpatternTerminalEnd, subpatternId, capture, false, inputPosition, m_currentFlags));
        m_bodyDisjunction->terms[beginTerm].atom.parenthesesWidth = endTerm - beginTerm;
        m_bodyDisjunction->terms[endTerm].atom.parenthesesWidth = endTerm - beginTerm;
        m_bodyDisjunction->terms[endTerm].frameLocation = frameLocation;

        if (m_pattern.hasDuplicateNamedCaptureGroups() && m_bodyDisjunction->terms[beginTerm].capture()) {
            auto duplicateNamedGroupId = m_pattern.m_duplicateNamedGroupForSubpatternId[subpatternId];
            if (duplicateNamedGroupId) {
                m_bodyDisjunction->terms[endTerm].atom.parenIds.duplicateNamedGroupId = duplicateNamedGroupId;
                m_bodyDisjunction->terms[beginTerm].atom.parenIds.duplicateNamedGroupId = duplicateNamedGroupId;
            }
        }

        m_bodyDisjunction->terms[beginTerm].atom.quantityMinCount = quantityMinCount;
        m_bodyDisjunction->terms[beginTerm].atom.quantityMaxCount = quantityMaxCount;
        m_bodyDisjunction->terms[beginTerm].atom.quantityType = quantityType;
        m_bodyDisjunction->terms[endTerm].atom.quantityMinCount = quantityMinCount;
        m_bodyDisjunction->terms[endTerm].atom.quantityMaxCount = quantityMaxCount;
        m_bodyDisjunction->terms[endTerm].atom.quantityType = quantityType;
    }

    void regexBegin(unsigned numSubpatterns, unsigned callFrameSize, bool onceThrough)
    {
        m_bodyDisjunction = makeUnique<ByteDisjunction>(numSubpatterns, callFrameSize);
        m_bodyDisjunction->terms.append(ByteTerm::BodyAlternativeBegin(onceThrough, m_currentFlags));
        m_bodyDisjunction->terms[0].frameLocation = 0;
        m_currentAlternativeIndex = 0;
    }

    void regexEnd()
    {
        closeBodyAlternative();
    }

    void alternativeBodyDisjunction(bool onceThrough)
    {
        unsigned newAlternativeIndex = m_bodyDisjunction->terms.size();
        m_bodyDisjunction->terms[m_currentAlternativeIndex].alternative.next = newAlternativeIndex - m_currentAlternativeIndex;
        m_bodyDisjunction->terms.append(ByteTerm::BodyAlternativeDisjunction(onceThrough, m_currentFlags));

        m_currentAlternativeIndex = newAlternativeIndex;
    }

    void alternativeDisjunction()
    {
        unsigned newAlternativeIndex = m_bodyDisjunction->terms.size();
        m_bodyDisjunction->terms[m_currentAlternativeIndex].alternative.next = newAlternativeIndex - m_currentAlternativeIndex;
        m_bodyDisjunction->terms.append(ByteTerm::AlternativeDisjunction(m_currentFlags));

        m_currentAlternativeIndex = newAlternativeIndex;
    }

    [[nodiscard]] std::optional<ErrorCode> emitDisjunction(PatternDisjunction* disjunction, CheckedUint32 inputCountAlreadyChecked, unsigned parenthesesInputCountAlreadyChecked, MatchDirection matchDirection = Forward)
    {
        if (!isSafeToRecurse()) [[unlikely]]
            return ErrorCode::TooManyDisjunctions;

        for (unsigned alt = 0; alt < disjunction->m_alternatives.size(); ++alt) {
            auto currentCountAlreadyChecked = inputCountAlreadyChecked;

            PatternAlternative* alternative = disjunction->m_alternatives[alt].get();

            if (alt) {
                if (disjunction == m_pattern.m_body)
                    alternativeBodyDisjunction(alternative->onceThrough());
                else
                    alternativeDisjunction();
            }

            unsigned minimumSize = alternative->m_minimumSize;
            ASSERT(matchDirection == Backward || minimumSize >= parenthesesInputCountAlreadyChecked);

            unsigned countToCheck = 0;
            unsigned backwardUncheckAmount = 0;

            if (matchDirection == Forward)
                countToCheck = minimumSize - parenthesesInputCountAlreadyChecked;
            else {
                // Backward case
                unsigned minAlreadyChecked = std::min(disjunction->m_minimumSize, parenthesesInputCountAlreadyChecked);
                if (minimumSize > minAlreadyChecked) {
                    countToCheck = minimumSize - minAlreadyChecked;
                    auto checkedInput = countToCheck + currentCountAlreadyChecked;
                    if (checkedInput.hasOverflowed())
                        return ErrorCode::OffsetTooLarge;
                    haveCheckedInput(checkedInput);

                    if (minimumSize > disjunction->m_minimumSize)
                        backwardUncheckAmount = countToCheck;
                    else
                        backwardUncheckAmount = minimumSize;
                }
            }

            if (countToCheck) {
                if (matchDirection == Forward)
                    checkInput(countToCheck);

                currentCountAlreadyChecked += countToCheck;
                if (currentCountAlreadyChecked.hasOverflowed())
                    return ErrorCode::OffsetTooLarge;
            }

            auto termCount = alternative->m_terms.size();
            for (unsigned i = 0; i < termCount; ++i) {
                unsigned termIndex = matchDirection == Forward ? i : termCount - 1 - i;
                auto& term = alternative->m_terms[termIndex];

                switch (term.type) {
                case PatternTerm::Type::AssertionBOL: {
                    auto currentInputPosition = currentCountAlreadyChecked - term.inputPosition;
                    if (currentInputPosition.hasOverflowed())
                        return ErrorCode::OffsetTooLarge;
                    assertionBOL(currentInputPosition, term.m_currentFlags);
                    break;
                }

                case PatternTerm::Type::AssertionEOL: {
                    auto currentInputPosition = currentCountAlreadyChecked - term.inputPosition;
                    if (currentInputPosition.hasOverflowed())
                        return ErrorCode::OffsetTooLarge;
                    assertionEOL(currentInputPosition, term.m_currentFlags);
                    break;
                }

                case PatternTerm::Type::AssertionWordBoundary: {
                    auto currentInputPosition = currentCountAlreadyChecked - term.inputPosition;
                    if (currentInputPosition.hasOverflowed())
                        return ErrorCode::OffsetTooLarge;
                    assertionWordBoundary(term.invert(), matchDirection, currentInputPosition, term.m_currentFlags);
                    break;
                }

                case PatternTerm::Type::PatternCharacter: {
                    auto currentInputPosition = currentCountAlreadyChecked - term.inputPosition;
                    if (currentInputPosition.hasOverflowed())
                        return ErrorCode::OffsetTooLarge;

                    atomPatternCharacter(term.patternCharacter, matchDirection, currentInputPosition, term.frameLocation, term.quantityMaxCount, term.quantityType, term.m_currentFlags);
                    break;
                }

                case PatternTerm::Type::CharacterClass: {
                    auto currentInputPosition = currentCountAlreadyChecked - term.inputPosition;
                    if (currentInputPosition.hasOverflowed())
                        return ErrorCode::OffsetTooLarge;
                    atomCharacterClass(term.characterClass, term.invert(), matchDirection, currentInputPosition, term.frameLocation, term.quantityMaxCount, term.quantityType, term.m_currentFlags);
                    break;
                }

                case PatternTerm::Type::NumberedBackReference:
                case PatternTerm::Type::NamedBackReference: {
                    auto currentInputPosition = currentCountAlreadyChecked - term.inputPosition;
                    if (currentInputPosition.hasOverflowed())
                        return ErrorCode::OffsetTooLarge;
                    atomBackReference(term.type == PatternTerm::Type::NamedBackReference, term.backReferenceSubpatternId, matchDirection, currentInputPosition, term.frameLocation, term.quantityMaxCount, term.quantityType, term.m_currentFlags);
                    break;
                }

                case PatternTerm::Type::NumberedForwardReference:
                case PatternTerm::Type::NamedForwardReference:
                    break;

                case PatternTerm::Type::ParenthesesSubpattern: {
                    unsigned disjunctionAlreadyCheckedCount = 0;
                    if (term.quantityMaxCount == 1 && !term.parentheses.isCopy) {
                        unsigned alternativeFrameLocation = term.frameLocation;
                        // For QuantifierType::FixedCount we pre-check the minimum size; for greedy/non-greedy we reserve a slot in the frame.
                        if (term.quantityType == QuantifierType::FixedCount)
                            disjunctionAlreadyCheckedCount = term.parentheses.disjunction->m_minimumSize;
                        else
                            alternativeFrameLocation += YarrStackSpaceForBackTrackInfoParenthesesOnce;
                        auto delegateEndInputOffset = currentCountAlreadyChecked - term.inputPosition;
                        if (delegateEndInputOffset.hasOverflowed())
                            return ErrorCode::OffsetTooLarge;
                        atomParenthesesOnceBegin(term.parentheses.subpatternId, matchDirection, term.capture(), disjunctionAlreadyCheckedCount + delegateEndInputOffset, term.frameLocation, alternativeFrameLocation);
                        if (auto error = emitDisjunction(term.parentheses.disjunction, currentCountAlreadyChecked, disjunctionAlreadyCheckedCount, matchDirection))
                            return error;
                        atomParenthesesOnceEnd(delegateEndInputOffset, term.frameLocation, term.quantityMinCount, term.quantityMaxCount, term.quantityType);
                    } else if (term.parentheses.isTerminal) {
                        auto delegateEndInputOffset = currentCountAlreadyChecked - term.inputPosition;
                        if (delegateEndInputOffset.hasOverflowed())
                            return ErrorCode::OffsetTooLarge;
                        atomParenthesesTerminalBegin(term.parentheses.subpatternId, matchDirection, term.capture(), disjunctionAlreadyCheckedCount + delegateEndInputOffset, term.frameLocation, term.frameLocation + YarrStackSpaceForBackTrackInfoParenthesesTerminal);
                        if (auto error = emitDisjunction(term.parentheses.disjunction, currentCountAlreadyChecked, disjunctionAlreadyCheckedCount, matchDirection))
                            return error;
                        atomParenthesesTerminalEnd(delegateEndInputOffset, term.frameLocation, term.quantityMinCount, term.quantityMaxCount, term.quantityType);
                    } else {
                        auto delegateEndInputOffset = currentCountAlreadyChecked - term.inputPosition;
                        if (delegateEndInputOffset.hasOverflowed())
                            return ErrorCode::OffsetTooLarge;
                        atomParenthesesSubpatternBegin(term.parentheses.subpatternId, matchDirection, term.capture(), disjunctionAlreadyCheckedCount + delegateEndInputOffset, term.frameLocation, 0);
                        unsigned inputOffset = 0;
                        if (auto error = emitDisjunction(term.parentheses.disjunction, currentCountAlreadyChecked, inputOffset, matchDirection))
                            return error;
                        atomParenthesesSubpatternEnd(term.parentheses.lastSubpatternId, delegateEndInputOffset, term.frameLocation, term.quantityMinCount, term.quantityMaxCount, term.quantityType, term.parentheses.disjunction->m_callFrameSize);
                        if (m_countsWhatJITCounts)
                            m_allParenthesesInfo.last()->m_jitCountsTurns = jitCountsTurnsOf(term, m_knownBacktrackableContent);
                    }
                    break;
                }

                case PatternTerm::Type::ParentheticalAssertion: {
                    unsigned alternativeFrameLocation = term.frameLocation + YarrStackSpaceForBackTrackInfoParentheticalAssertion;
                    auto positiveInputOffset = currentCountAlreadyChecked - term.inputPosition;
                    if (positiveInputOffset.hasOverflowed())
                        return ErrorCode::OffsetTooLarge;
                    if (term.matchDirection() == Forward) {
                        unsigned uncheckAmount = 0;
                        if (positiveInputOffset > term.parentheses.disjunction->m_minimumSize) {
                            uncheckAmount = positiveInputOffset - term.parentheses.disjunction->m_minimumSize;
                            uncheckInput(uncheckAmount);
                            currentCountAlreadyChecked -= uncheckAmount;
                            if (currentCountAlreadyChecked.hasOverflowed())
                                return ErrorCode::OffsetTooLarge;
                        }

                        atomParentheticalAssertionBegin(term.parentheses.subpatternId, term.invert(), term.matchDirection(), term.frameLocation, alternativeFrameLocation);
                        if (auto error = emitDisjunction(term.parentheses.disjunction, currentCountAlreadyChecked, positiveInputOffset - uncheckAmount, term.matchDirection()))
                            return error;
                        atomParentheticalAssertionEnd(term.parentheses.lastSubpatternId, term.frameLocation, term.quantityMaxCount, term.quantityType);
                        if (uncheckAmount) {
                            checkInput(uncheckAmount);
                            currentCountAlreadyChecked += uncheckAmount;
                            if (currentCountAlreadyChecked.hasOverflowed())
                                return ErrorCode::OffsetTooLarge;
                        }
                    } else { // Backward
                        CheckedUint32 checkedCountForLookbehind = currentCountAlreadyChecked;
                        ASSERT(checkedCountForLookbehind >= term.inputPosition);
                        checkedCountForLookbehind -= term.inputPosition;
                        if (checkedCountForLookbehind.hasOverflowed())
                            return ErrorCode::OffsetTooLarge;
                        auto minimumSize = term.parentheses.disjunction->m_minimumSize;
                        if (minimumSize) {
                            checkedCountForLookbehind += minimumSize;
                            if (checkedCountForLookbehind.hasOverflowed())
                                return ErrorCode::OffsetTooLarge;
                            if (checkedCountForLookbehind > currentCountAlreadyChecked && !term.invert()) {
                                // Do a quick check for what is required for the lookbehind.
                                // An inverted lookbehind can "match" without processing any input.
                                haveCheckedInput(checkedCountForLookbehind);
                            }
                        }
                        atomParentheticalAssertionBegin(term.parentheses.subpatternId, term.invert(), term.matchDirection(), term.frameLocation, alternativeFrameLocation);

                        if (auto error = emitDisjunction(term.parentheses.disjunction, checkedCountForLookbehind, positiveInputOffset + minimumSize, term.matchDirection()))
                            return error;
                        atomParentheticalAssertionEnd(term.parentheses.lastSubpatternId, term.frameLocation, term.quantityMaxCount, term.quantityType);
                    }
                    break;
                }

                case PatternTerm::Type::DotStarEnclosure:
                    assertionDotStarEnclosure(term.anchors.bolAnchor, term.anchors.eolAnchor);
                    break;
                }
            }

            if (matchDirection == Backward && backwardUncheckAmount)
                uncheckInput(backwardUncheckAmount);
        }
        return std::nullopt;
    }

private:
    inline bool isSafeToRecurse() { return m_stackCheck.isSafeToRecurse(); }

    YarrPattern& m_pattern;
    std::unique_ptr<ByteDisjunction> m_bodyDisjunction;
    StackCheck m_stackCheck;
    unsigned m_currentAlternativeIndex { 0 };
    Vector<ParenthesesStackEntry> m_parenthesesStack;
    Vector<std::unique_ptr<ByteDisjunction>> m_allParenthesesInfo;
    OptionSet<Flags> m_currentFlags;
    const bool m_countsWhatJITCounts;
    KnownBacktrackableContent m_knownBacktrackableContent;
};

void ByteTermDumper::dumpTerm(size_t idx, ByteTerm term)
{
    PrintStream& out = WTF::dataFile();

    auto outputTermIndexAndNest = [&](size_t index, unsigned termNesting) {
        if (!m_recursiveDump)
            termNesting = 1;

        for (unsigned lineIndent = 0; lineIndent < m_lineIndent; lineIndent++)
            out.print(" ");
        out.printf("%4zu", index);
        for (unsigned nestingDepth = 0; nestingDepth < termNesting; nestingDepth++)
            out.print("  ");
    };

    auto dumpQuantity = [&](ByteTerm& term) {
        if (term.atom.quantityType == QuantifierType::FixedCount) {
            if (term.atom.quantityMaxCount > 1)
                out.print(" {", term.atom.quantityMaxCount, "}");
            return;
        }

        out.print(" {", term.atom.quantityMinCount);
        if (term.atom.quantityMaxCount == UINT_MAX)
            out.print(",inf");
        else
            out.print(",", term.atom.quantityMaxCount);
        out.print("}");

        if (term.atom.quantityType == QuantifierType::Greedy)
            out.print(" greedy");
        else if (term.atom.quantityType == QuantifierType::NonGreedy)
            out.print(" non-greedy");
    };

    auto dumpCaptured = [&](ByteTerm& term) {
        if (term.capture())
            out.print(" captured (#", term.subpatternId(), ")");
    };

    auto dumpInverted = [&](ByteTerm& term) {
        if (term.invert())
            out.print(" inverted");
    };

    auto dumpMatchDirection = [&](ByteTerm& term) {
        if (term.matchDirection() == Backward) {
            if (term.type == ByteTerm::Type::ParentheticalAssertionBegin
                || term.type == ByteTerm::Type::ParentheticalAssertionEnd) {
                out.print(" lookbehind");
            } else
                out.print(" backward");
        }
    };

    auto dumpInputPosition = [&](ByteTerm& term) {
        out.printf(" inputPosition %u", term.inputPosition);
    };

    auto dumpFrameLocation = [&](ByteTerm& term) {
        out.printf(" frameLocation %u", term.frameLocation);
    };

    auto dumpCharacter = [&](ByteTerm& term) {
        out.print(" ");
        dumpChar32(out, term.atom.patternCharacter);
    };

    auto dumpCharClass = [&](ByteTerm& term) {
        out.print(" ");
        dumpCharacterClass(out, m_pattern, term.atom.characterClass);
    };

    switch (term.type) {
    case ByteTerm::Type::BodyAlternativeBegin:
        outputTermIndexAndNest(idx, m_nesting++);
        out.print("BodyAlternativeBegin");
        if (term.alternative.onceThrough)
            out.print(" onceThrough");
        break;
    case ByteTerm::Type::BodyAlternativeDisjunction:
        outputTermIndexAndNest(idx, m_nesting - 1);
        out.print("BodyAlternativeDisjunction");
        break;
    case ByteTerm::Type::BodyAlternativeEnd:
        outputTermIndexAndNest(idx, --m_nesting);
        out.print("BodyAlternativeEnd");
        break;
    case ByteTerm::Type::AlternativeBegin:
        outputTermIndexAndNest(idx, m_nesting++);
        out.print("AlternativeBegin");
        dumpFrameLocation(term);
        break;
    case ByteTerm::Type::AlternativeDisjunction:
        outputTermIndexAndNest(idx, m_nesting - 1);
        out.print("AlternativeDisjunction");
        dumpFrameLocation(term);
        break;
    case ByteTerm::Type::AlternativeEnd:
        outputTermIndexAndNest(idx, --m_nesting);
        out.print("AlternativeEnd");
        dumpFrameLocation(term);
        break;
    case ByteTerm::Type::SubpatternBegin:
        outputTermIndexAndNest(idx, m_nesting++);
        out.print("SubpatternBegin");
        dumpMatchDirection(term);
        break;
    case ByteTerm::Type::SubpatternEnd:
        outputTermIndexAndNest(idx, --m_nesting);
        out.print("SubpatternEnd");
        dumpMatchDirection(term);
        break;
    case ByteTerm::Type::AssertionBOL:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("AssertionBOL");
        break;
    case ByteTerm::Type::AssertionEOL:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("AssertionEOL");
        break;
    case ByteTerm::Type::AssertionWordBoundary:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("AssertionWordBoundary");
        dumpInverted(term);
        dumpMatchDirection(term);
        break;
    case ByteTerm::Type::PatternCharacterOnce:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("PatternCharacterOnce");
        dumpInverted(term);
        dumpInputPosition(term);
        dumpCharacter(term);
        dumpQuantity(term);
        dumpMatchDirection(term);
        break;
    case ByteTerm::Type::PatternCharacterFixed:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("PatternCharacterFixed");
        dumpInverted(term);
        dumpInputPosition(term);
        dumpFrameLocation(term);
        dumpCharacter(term);
        out.print(" {", term.atom.quantityMinCount, "}");
        dumpMatchDirection(term);
        break;
    case ByteTerm::Type::PatternCharacterGreedy:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("PatternCharacterGreedy");
        dumpInverted(term);
        dumpInputPosition(term);
        dumpFrameLocation(term);
        dumpCharacter(term);
        dumpQuantity(term);
        dumpMatchDirection(term);
        break;
    case ByteTerm::Type::PatternCharacterNonGreedy:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("PatternCharacterNonGreedy");
        dumpInverted(term);
        dumpInputPosition(term);
        dumpFrameLocation(term);
        dumpCharacter(term);
        dumpQuantity(term);
        dumpMatchDirection(term);
        break;
    case ByteTerm::Type::PatternCasedCharacterOnce:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("PatternCasedCharacterOnce");
        dumpMatchDirection(term);
        break;
    case ByteTerm::Type::PatternCasedCharacterFixed:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("PatternCasedCharacterFixed");
        dumpMatchDirection(term);
        break;
    case ByteTerm::Type::PatternCasedCharacterGreedy:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("PatternCasedCharacterGreedy");
        dumpMatchDirection(term);
        break;
    case ByteTerm::Type::PatternCasedCharacterNonGreedy:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("PatternCasedCharacterNonGreedy");
        dumpMatchDirection(term);
        break;
    case ByteTerm::Type::CharacterClass:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("CharacterClass");
        dumpInverted(term);
        dumpInputPosition(term);
        if (term.atom.quantityType != QuantifierType::FixedCount || eitherUnicode())
            dumpFrameLocation(term);
        dumpCharClass(term);
        dumpQuantity(term);
        dumpMatchDirection(term);
        break;
    case ByteTerm::Type::BackReference:
        //  Need to update this for named capture group back references
        outputTermIndexAndNest(idx, m_nesting);
        out.print("BackReference #", term.subpatternId());
        dumpInputPosition(term);
        dumpQuantity(term);
        break;
    case ByteTerm::Type::ParenthesesSubpattern:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("ParenthesesSubpattern");
        dumpCaptured(term);
        dumpInverted(term);
        dumpMatchDirection(term);
        dumpInputPosition(term);
        dumpFrameLocation(term);
        dumpQuantity(term);
        if (m_recursiveDump) {
            out.print("\n");
            dumpDisjunction(term.atom.parenthesesDisjunction, m_nesting);
        }
        break;
    case ByteTerm::Type::ParenthesesSubpatternOnceBegin:
        outputTermIndexAndNest(idx, m_nesting++);
        out.print("ParenthesesSubpatternOnceBegin");
        dumpCaptured(term);
        dumpInverted(term);
        dumpMatchDirection(term);
        dumpInputPosition(term);
        dumpFrameLocation(term);
        break;
    case ByteTerm::Type::ParenthesesSubpatternOnceEnd:
        outputTermIndexAndNest(idx, --m_nesting);
        out.print("ParenthesesSubpatternOnceEnd");
        dumpCaptured(term);
        dumpInverted(term);
        dumpMatchDirection(term);
        dumpInputPosition(term);
        dumpFrameLocation(term);
        break;
    case ByteTerm::Type::ParenthesesSubpatternTerminalBegin:
        outputTermIndexAndNest(idx, m_nesting++);
        out.print("ParenthesesSubpatternTerminalBegin");
        dumpInverted(term);
        dumpMatchDirection(term);
        dumpInputPosition(term);
        dumpFrameLocation(term);
        break;
    case ByteTerm::Type::ParenthesesSubpatternTerminalEnd:
        outputTermIndexAndNest(idx, --m_nesting);
        out.print("ParenthesesSubpatternTerminalEnd");
        dumpInverted(term);
        dumpMatchDirection(term);
        dumpInputPosition(term);
        dumpFrameLocation(term);
        break;
    case ByteTerm::Type::ParentheticalAssertionBegin:
        outputTermIndexAndNest(idx, m_nesting++);
        out.print("ParentheticalAssertionBegin");
        dumpInverted(term);
        dumpMatchDirection(term);
        dumpInputPosition(term);
        dumpFrameLocation(term);
        break;
    case ByteTerm::Type::ParentheticalAssertionEnd:
        outputTermIndexAndNest(idx, --m_nesting);
        out.print("ParentheticalAssertionEnd");
        dumpInverted(term);
        dumpMatchDirection(term);
        dumpInputPosition(term);
        dumpFrameLocation(term);
        break;
    case ByteTerm::Type::CheckInput:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("CheckInput ", term.checkInputCount);
        break;
    case ByteTerm::Type::UncheckInput:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("UncheckInput ", term.checkInputCount);
        break;
    case ByteTerm::Type::HaveCheckedInput:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("HaveCheckedInput ", term.checkInputCount);
        break;
    case ByteTerm::Type::DotStarEnclosure:
        outputTermIndexAndNest(idx, m_nesting);
        out.print("DotStarEnclosure");
        break;
    }
}

void ByteTermDumper::dumpDisjunction(ByteDisjunction* disjunction, unsigned nesting)
{
    PrintStream& out = WTF::dataFile();

    unsigned savedLineIndent = m_lineIndent;
    if (!nesting) {
        out.printf("ByteDisjunction(%p):\n", disjunction);
        m_recursiveDump = true;
        m_nesting = 1;
    } else
        m_lineIndent = nesting - 1;

    for (size_t idx = 0; idx < disjunction->terms.size(); ++idx) {
        ByteTerm term = disjunction->terms[idx];

        dumpTerm(idx, term);

        if (term.type != ByteTerm::Type::ParenthesesSubpattern)
            out.print("\n");
    }

    m_lineIndent = savedLineIndent;
}

NEVER_INLINE std::unique_ptr<BytecodePattern> byteCompile(YarrPattern& pattern, BumpPointerAllocator* allocator, ErrorCode& errorCode, ConcurrentJSLock* lock, const String& source, bool countsWhatJITCounts)
{
    JSC_REMOVABLE_DEFINITION(RegExp, byteCompile);
    if (pattern.m_analysis != PatternAnalysis::Performed)
        return ByteCompiler(pattern).compile(allocator, lock, errorCode);

    RequiredTexts requiredTexts = findRequiredTexts(pattern);
    std::optional<RequiredText> textOfEveryMatch = findTextOfEveryMatch(pattern);
    // This has to come first: the bytecode compiler takes m_userCharacterClasses out of the pattern.
    auto flatProgram = compileFlatProgram(pattern);
    if (!flatProgram) {
        dataLogLnIf(Options::dumpCompiledRegExpPatterns() || Options::verboseRegExpCompilation(), "Runs in the bytecode interpreter: ", description(flatProgram.error()));
        auto bytecode = ByteCompiler(pattern, countsWhatJITCounts ? ByteCompiler::Counts::WhatJITCounts : ByteCompiler::Counts::WhatBytecodeCounts).compile(allocator, lock, errorCode);
        if (bytecode) {
            bytecode->m_flatProgramDecline = flatProgram.error();
            if (!requiredTexts.isEmpty())
                dataLogLnIf(Options::verboseRegExpCompilation(), "Searches for ", requiredTexts.size(), " texts that every match holds");
            bytecode->m_requiredTexts = WTF::move(requiredTexts);
        }
        return bytecode;
    }
    if (!requiredTexts.isEmpty()) {
        bool hasSelectiveStartScan = (*flatProgram)->hasSelectiveStartScan();
        RequiredTexts textsBehindRuns;
        requiredTexts.removeAllMatching([&](const RequiredText& required) {
            bool isLeftOut = !required.isAllThatMatchesAtEndHold && (hasSelectiveStartScan || (*flatProgram)->startScanCovers(required));
            if (isLeftOut && !required.text.isEmpty() && required.greatestDistance == RequiredText::unbounded)
                textsBehindRuns.append(required);
            return isLeftOut;
        });
        if (requiredTexts.isEmpty() && !textsBehindRuns.isEmpty()) {
            dataLogLnIf(Options::verboseRegExpCompilation(), "Searches for ", textsBehindRuns.size(), " texts that every match holds once its attempts have come far");
            (*flatProgram)->setRequiredTextsAskedLate(textsBehindRuns);
            if (auto& program = (*flatProgram)->programThatStepsBackwardByCharacter)
                program->setRequiredTextsAskedLate(textsBehindRuns);
        }
    }
    if (!requiredTexts.isEmpty()) {
        dataLogLnIf(Options::verboseRegExpCompilation(), "Searches for ", requiredTexts.size(), " texts that every match holds");
        (*flatProgram)->setRequiredTexts(requiredTexts);
        if (auto& program = (*flatProgram)->programThatStepsBackwardByCharacter)
            program->setRequiredTexts(requiredTexts);
    }
    if (textOfEveryMatch && ((*flatProgram)->triesOnlyOnce || textOfEveryMatch->isForFirstAttemptOnly) && !(*flatProgram)->isEnteredOutOfLine && !(*flatProgram)->jitCountsTurns && textOfEveryMatch->greatestDistance == RequiredText::unbounded && !textOfEveryMatch->knowsUnitsInFront) {
        // An attempt that comes to the text at a known place fails there sooner than a search ends.
        dataLogLnIf(Options::verboseRegExpCompilation(), "Looks for a text that every match holds, first or once the attempt has gone back often");
        (*flatProgram)->setTextOfEveryMatch(WTF::move(*textOfEveryMatch));
    }

    dataLogLnIf(Options::dumpCompiledRegExpPatterns() || Options::verboseRegExpCompilation(), "Runs on a flat program");
    if (Options::validateRegExpFlatProgram()) [[unlikely]] {
        ErrorCode ignoredErrorCode { ErrorCode::NoError };
        if (auto bytecode = ByteCompiler(pattern, ByteCompiler::Counts::WhatJITCounts).compile(allocator, lock, ignoredErrorCode)) {
            bytecode->m_flatProgram = WTF::move(*flatProgram);
            bytecode->m_source = source;
            bytecode->m_requiredTexts = WTF::move(requiredTexts);
            return bytecode;
        }
    }
    auto bytecode = makeUnique<BytecodePattern>(WTF::move(*flatProgram), pattern, allocator, lock, source);
    bytecode->m_requiredTexts = WTF::move(requiredTexts);
    return bytecode;
}

static unsigned interpretBytecode(BytecodePattern* bytecode, StringView input, unsigned start, unsigned* output, JSRegExpResult& result, unsigned& remainingTurns, bool triesEveryPlace = false)
{
    if (input.is8Bit()) {
        Interpreter<Latin1Character> interpreter(bytecode, output, input.span8(), start, triesEveryPlace);
        unsigned matchStart = interpreter.interpret();
        result = interpreter.result();
        remainingTurns = interpreter.remainingTurns();
        return matchStart;
    }
    Interpreter<char16_t> interpreter(bytecode, output, input.span16(), start, triesEveryPlace);
    unsigned matchStart = interpreter.interpret();
    result = interpreter.result();
    remainingTurns = interpreter.remainingTurns();
    return matchStart;
}

// Not for where time matters: there the second match is made in interpretBehindFlatProgram().
static JSRegExpResult matchFlatProgramWithSurrogates(const FlatProgram& program, StringView input, unsigned start, unsigned* output, FlatMatchPolicy policy = FlatMatchPolicy::HandsOverEarly)
{
    unsigned remainingTurns = program.remainingTurns;
    JSRegExpResult result = matchFlatProgram(program, input, start, output, policy);
    if (result != JSRegExpResult::JITCodeFailure)
        return result;
    program.remainingTurns = remainingTurns;
    return matchFlatProgramBehindSurrogate(program, input, start, output, policy);
}

// Answers nothing where the pattern has no such program, or the program has given up before the turns ran out.
static std::optional<JSRegExpResult> matchCountingTurns(BytecodePattern* bytecode, StringView input, unsigned start, unsigned* output, unsigned& remainingTurns)
{
    ConcurrentJSLocker locker(bytecode->m_lock);
    if (!bytecode->m_hasAskedForFlatProgramThatCountsTurns) {
        bytecode->m_hasAskedForFlatProgramThatCountsTurns = true;
        if (bytecode->m_source.isNull())
            return std::nullopt;
        // The analysis puts alternatives in another order. This has to make the search of the bytecode that stands behind it: see interpretBehindFlatProgram().
        auto analysis = bytecode->m_body ? PatternAnalysis::Performed : PatternAnalysis::Skipped;
        ErrorCode errorCode { ErrorCode::NoError };
        YarrPattern pattern(bytecode->m_source, bytecode->m_flags, errorCode, ExecutionMode::IncludeSubpatterns, analysis);
        if (hasError(errorCode))
            return std::nullopt;
        // It makes an attempt at every place, as the JIT does, which may run out of turns at a place that holds no match.
        if (auto program = compileFlatProgram(pattern, FlatProgramForm::CountsTurns)) {
            dataLogLnIf(Options::verboseRegExpCompilation(), "Counts turns on a second flat program");
            bytecode->m_flatProgramThatCountsTurns = WTF::move(*program);
        }
    }
    FlatProgram* program = bytecode->m_flatProgramThatCountsTurns.get();
    if (!program)
        return std::nullopt;
    program->remainingTurns = matchLimit;
    JSRegExpResult result = matchFlatProgramWithSurrogates(*program, input, start, output);
    remainingTurns = program->remainingTurns;
    if (result == JSRegExpResult::ErrorNoMemory || result == JSRegExpResult::JITCodeFailure || (result == JSRegExpResult::ErrorHitLimit && remainingTurns))
        return std::nullopt;
    return result;
}

static bool hasGivenUp(JSRegExpResult);

// Answers nothing where the pattern has no such program, or it has given up too.
static std::optional<JSRegExpResult> matchDroppingFrames(BytecodePattern* bytecode, StringView input, unsigned start, unsigned* output)
{
    FlatProgram* program { nullptr };
    {
        ConcurrentJSLocker locker(bytecode->m_lock);
        if (!bytecode->m_triedFrameDroppingProgram) {
            bytecode->m_triedFrameDroppingProgram = true;
            if (bytecode->m_source.isNull())
                return std::nullopt;
            ErrorCode errorCode { ErrorCode::NoError };
            YarrPattern pattern(bytecode->m_source, bytecode->m_flags, errorCode, ExecutionMode::IncludeSubpatterns, PatternAnalysis::Performed);
            if (hasError(errorCode))
                return std::nullopt;
            if (auto made = compileFlatProgram(pattern, FlatProgramForm::DropsEmptyTurnFrames))
                bytecode->m_frameDroppingProgram = WTF::move(*made);
        }
        program = bytecode->m_frameDroppingProgram.get();
    }
    if (!program)
        return std::nullopt;
    JSRegExpResult result = matchFlatProgramWithSurrogates(*program, input, start, output);
    if (hasGivenUp(result))
        return std::nullopt;
    return result;
}

static void validateFlatProgram(BytecodePattern* bytecode, const FlatProgram& program, StringView input, unsigned start, JSRegExpResult flatResult, const unsigned* output)
{
    JSRegExpResult bytecodeResult { JSRegExpResult::NoMatch };
    unsigned bytecodeRemainingTurns { 0 };
    Vector<unsigned, 32> bytecodeOutput(FillWith { }, bytecode->m_offsetsSize, offsetNoMatch);
    interpretBytecode(bytecode, input, start, bytecodeOutput.mutableSpan().data(), bytecodeResult, bytecodeRemainingTurns, program.jitCountsTurns);
    validateFlatProgramResult(program, input, start, { flatResult, output }, { bytecodeResult, bytecodeOutput.span().data() });
    if (flatResult == JSRegExpResult::JITCodeFailure) {
        Vector<unsigned, 32> secondOutput(FillWith { }, bytecode->m_offsetsSize, offsetNoMatch);
        JSRegExpResult secondResult = matchFlatProgramBehindSurrogate(program, input, start, secondOutput.mutableSpan().data());
        validateFlatProgramResult(program, input, start, { secondResult, secondOutput.span().data() }, { bytecodeResult, bytecodeOutput.span().data() });
    }

    Vector<unsigned, 32> memoOutput(FillWith { }, bytecode->m_offsetsSize, offsetNoMatch);
    JSRegExpResult memoResult = matchFlatProgramWithSurrogates(program, input, start, memoOutput.mutableSpan().data(), FlatMatchPolicy::RemembersFromStart);
    validateFlatProgramResult(program, input, start, { memoResult, memoOutput.span().data() }, { bytecodeResult, bytecodeOutput.span().data() });

    Vector<unsigned, 32> droppingOutput(FillWith { }, bytecode->m_offsetsSize, offsetNoMatch);
    if (auto droppingResult = matchDroppingFrames(bytecode, input, start, droppingOutput.mutableSpan().data()))
        validateFlatProgramResult(program, input, start, { *droppingResult, droppingOutput.span().data() }, { bytecodeResult, bytecodeOutput.span().data() });

    for (const FlatProgram* second : { program.programThatFindsEndsOfRuns.get(), program.programThatStepsBackwardByCharacter.get() }) {
        if (!second)
            continue;
        for (FlatMatchPolicy policy : { FlatMatchPolicy::HandsOverEarly, FlatMatchPolicy::RemembersFromStart }) {
            Vector<unsigned, 32> secondOutput(FillWith { }, bytecode->m_offsetsSize, offsetNoMatch);
            JSRegExpResult secondResult = matchFlatProgramWithSurrogates(*second, input, start, secondOutput.mutableSpan().data(), policy);
            validateFlatProgramResult(*second, input, start, { secondResult, secondOutput.span().data() }, { bytecodeResult, bytecodeOutput.span().data() });
        }
    }

    unsigned remainingTurns { 0 };
    Vector<unsigned, 32> countingOutput(FillWith { }, bytecode->m_offsetsSize, offsetNoMatch);
    auto countingResult = matchCountingTurns(bytecode, input, start, countingOutput.mutableSpan().data(), remainingTurns);
    if (!countingResult || bytecodeResult == JSRegExpResult::ErrorNoMemory)
        return;
    validateFlatProgramResult(program, input, start, { *countingResult, countingOutput.span().data() }, { bytecodeResult, bytecodeOutput.span().data() });
    // In a lookbehind the JIT and the flat program test whether an alternative has room before it begins, and so begin fewer turns than the bytecode, which finds out term by term.
    bool hasLookbehind = bytecode->m_source.contains("(?<="_s) || bytecode->m_source.contains("(?<!"_s);
    if (remainingTurns != bytecodeRemainingTurns && !hasLookbehind) {
        dataLogLn("validateRegExpFlatProgram: turns differ at start ", start, ": flat program ", matchLimit - remainingTurns, " interpreter ", matchLimit - bytecodeRemainingTurns);
        dataLogLn("  pattern: ", bytecode->m_source);
        dataLogLn("  subject: ", input);
        CRASH();
    }
}

// A flat program keeps a frame for each turn of a repeated group, and gives up where they pass Options::maxRegExpStackSize(). Where the JIT counts turns
// it counts every frame that it resumes, and gives up at matchLimit, which the JIT reaches later. Neither is an answer: the match is made again in a form that gives it up only where the JIT does.
static bool hasGivenUp(JSRegExpResult flatResult)
{
    return flatResult == JSRegExpResult::ErrorNoMemory || flatResult == JSRegExpResult::ErrorHitLimit || flatResult == JSRegExpResult::JITCodeFailure;
}

// The steps of a program that keeps a table are no measure of those of the JIT, so they are not counted against its limit.
static NEVER_INLINE unsigned matchRememberingFailedSearches(const FlatProgram& program, StringView input, unsigned start, unsigned* output)
{
    if (!program.memoRows)
        return offsetNoMatch;
    JSRegExpResult result = matchFlatProgramWithSurrogates(program, input, start, output, FlatMatchPolicy::RemembersBehindMatchLimit);
    return result == JSRegExpResult::Match ? output[0] : offsetNoMatch;
}

bool remembersFailedSearches(const BytecodePattern& bytecode)
{
    return bytecode.m_flatProgram && bytecode.m_flatProgram->memoRows;
}

NEVER_INLINE unsigned interpretBehindMatchLimit(BytecodePattern* bytecode, StringView input, unsigned start, unsigned* output)
{
    JSC_REMOVABLE_DEFINITION(RegExp, interpretBehindMatchLimit);
    return bytecode->m_flatProgram ? matchRememberingFailedSearches(*bytecode->m_flatProgram, input, start, output) : offsetNoMatch;
}

static NEVER_INLINE unsigned interpretBehindFlatProgram(BytecodePattern* bytecode, const FlatProgram& program, StringView input, unsigned start, unsigned* output, JSRegExpResult flatResult)
{
    if (flatResult == JSRegExpResult::JITCodeFailure) {
        flatResult = matchFlatProgramBehindSurrogate(program, input, start, output);
        if (!hasGivenUp(flatResult))
            return flatResult == JSRegExpResult::Match ? output[0] : offsetNoMatch;
    }
    if (flatResult == JSRegExpResult::ErrorHitLimit) {
        unsigned remainingTurns { 0 };
        if (auto result = matchCountingTurns(bytecode, input, start, output, remainingTurns)) {
            if (*result == JSRegExpResult::ErrorHitLimit)
                return matchRememberingFailedSearches(program, input, start, output);
            return *result == JSRegExpResult::Match ? output[0] : offsetNoMatch;
        }
    }
    if (flatResult == JSRegExpResult::ErrorNoMemory) {
        if (auto result = matchDroppingFrames(bytecode, input, start, output))
            return *result == JSRegExpResult::Match ? output[0] : offsetNoMatch;
    }
    if (!bytecode->m_body) {
        if (!bytecode->m_bytecodeBehindFlatProgram) {
            if (bytecode->m_source.isNull())
                return offsetNoMatch;
            ErrorCode errorCode { ErrorCode::NoError };
            YarrPattern pattern(bytecode->m_source, bytecode->m_flags, errorCode);
            if (hasError(errorCode))
                return offsetNoMatch;
            bytecode->m_bytecodeBehindFlatProgram = ByteCompiler(pattern, ByteCompiler::Counts::WhatJITCounts).compile(bytecode->m_allocator, bytecode->m_lock, errorCode);
            if (!bytecode->m_bytecodeBehindFlatProgram)
                return offsetNoMatch;
            bytecode->m_bytecodeBehindFlatProgram->m_requiredTexts = bytecode->m_requiredTexts;
        }
        bytecode = bytecode->m_bytecodeBehindFlatProgram.get();
    }
    JSRegExpResult result { JSRegExpResult::NoMatch };
    unsigned remainingTurns { 0 };
    unsigned matchStart = interpretBytecode(bytecode, input, start, output, result, remainingTurns, program.jitCountsTurns);
    if (result == JSRegExpResult::ErrorHitLimit)
        return matchRememberingFailedSearches(program, input, start, output);
    return matchStart;
}

static NEVER_INLINE unsigned interpretFlatProgram(BytecodePattern* bytecode, StringView input, unsigned start, unsigned* output)
{
    JSRegExpResult flatResult = matchFlatProgram(*bytecode->m_flatProgram, input, start, output);
    if (bytecode->m_body) [[unlikely]]
        validateFlatProgram(bytecode, *bytecode->m_flatProgram, input, start, flatResult, output);
    if (flatResult == JSRegExpResult::Match)
        return output[0];
    if (hasGivenUp(flatResult)) [[unlikely]]
        return interpretBehindFlatProgram(bytecode, *bytecode->m_flatProgram, input, start, output, flatResult);
    return offsetNoMatch;
}

// The bytecode's answer without the attempts that the texts rule out, and with them.
static void validateRequiredTexts(BytecodePattern* bytecode, StringView input, unsigned start)
{
    if (!bytecode->m_body || bytecode->m_requiredTexts.isEmpty())
        return;
    auto answer = [&](Vector<unsigned, 32>& output, bool triesEveryPlace) {
        JSRegExpResult result { JSRegExpResult::NoMatch };
        unsigned remainingTurns { 0 };
        interpretBytecode(bytecode, input, start, output.mutableSpan().data(), result, remainingTurns, triesEveryPlace);
        return result;
    };
    Vector<unsigned, 32> output(FillWith { }, bytecode->m_offsetsSize, offsetNoMatch);
    JSRegExpResult result = answer(output, false);
    Vector<unsigned, 32> outputOfEveryAttempt(FillWith { }, bytecode->m_offsetsSize, offsetNoMatch);
    JSRegExpResult resultOfEveryAttempt = answer(outputOfEveryAttempt, true);
    if (resultOfEveryAttempt != JSRegExpResult::Match && resultOfEveryAttempt != JSRegExpResult::NoMatch)
        return;
    bool isSame = result == resultOfEveryAttempt;
    for (unsigned i = 0; isSame && result == JSRegExpResult::Match && i <= bytecode->m_body->m_numSubpatterns; ++i)
        isSame = output[i << 1] == outputOfEveryAttempt[i << 1] && (output[i << 1] == offsetNoMatch || output[(i << 1) + 1] == outputOfEveryAttempt[(i << 1) + 1]);
    if (isSame)
        return;
    dataLogLn("validateRegExpFlatProgram: the text that every match holds changes the answer at start ", start, ": ", static_cast<int>(result), " at ", static_cast<int>(output[0]), ", without it ", static_cast<int>(resultOfEveryAttempt), " at ", static_cast<int>(outputOfEveryAttempt[0]));
    dataLogLn("  pattern: ", bytecode->m_source);
    dataLogLn("  subject: ", input);
    CRASH();
}

bool collectMatchesOfOneSetOrRun(BytecodePattern* bytecode, StringView input, Vector<unsigned, 128>& matches)
{
    // bytecode->m_body: the checking mode, which compares every match.
    const FlatProgram* program = bytecode->m_flatProgram.get();
    return program && program->isOneSetOrRun && !bytecode->m_body && collectMatchesOfOneSetOrRun(*program, input, matches);
}

NEVER_INLINE unsigned interpret(BytecodePattern* bytecode, StringView input, unsigned start, unsigned* output)
{
    JSC_REMOVABLE_DEFINITION(RegExp, interpret);
    SuperSamplerScope superSamplerScope(false);
    if (Options::validateRegExpFlatProgram()) [[unlikely]]
        validateRequiredTexts(bytecode, input, start);
    if (bytecode->m_flatProgram) [[unlikely]]
        return interpretFlatProgram(bytecode, input, start, output);
    if (input.is8Bit())
        return Interpreter<Latin1Character>(bytecode, output, input.span8(), start).interpret();
    return Interpreter<char16_t>(bytecode, output, input.span16(), start).interpret();
}

// These should be the same for both char16_t & Latin1Character.
static_assert(sizeof(BackTrackInfoPatternCharacter) == (YarrStackSpaceForBackTrackInfoPatternCharacter * sizeof(uintptr_t)));
static_assert(sizeof(BackTrackInfoCharacterClass) == (YarrStackSpaceForBackTrackInfoCharacterClass * sizeof(uintptr_t)));
static_assert(sizeof(BackTrackInfoBackReference) == (YarrStackSpaceForBackTrackInfoBackReference * sizeof(uintptr_t)));
static_assert(sizeof(BackTrackInfoAlternative) == (YarrStackSpaceForBackTrackInfoAlternative * sizeof(uintptr_t)));
static_assert(sizeof(BackTrackInfoParentheticalAssertion) == (YarrStackSpaceForBackTrackInfoParentheticalAssertion * sizeof(uintptr_t)));
static_assert(sizeof(BackTrackInfoParenthesesOnce) == (YarrStackSpaceForBackTrackInfoParenthesesOnce * sizeof(uintptr_t)));
static_assert(sizeof(BackTrackInfoParenthesesTerminal) == (YarrStackSpaceForBackTrackInfoParenthesesTerminal * sizeof(uintptr_t)));
static_assert(sizeof(Interpreter<char16_t>::BackTrackInfoParentheses) <= (YarrStackSpaceForBackTrackInfoParentheses * sizeof(uintptr_t)));

}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
